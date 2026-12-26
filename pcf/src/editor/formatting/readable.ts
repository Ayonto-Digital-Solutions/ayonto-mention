/**
 * Characters that would be read as signs, though a reader saw them until now.
 *
 * What is typed is there: that holds for the signs of Markdown as well. A
 * backslash at the end of a line breaks it as soon as there is a text below,
 * and in front of a full stop it makes a character of that. A row of number
 * signs at the end of a heading, a line of hyphens below a text and the name of
 * a character like "&amp;" are gone just the same. None of these is what
 * somebody means who types them into formatted text, so they are written as
 * the characters they are.
 */
import { MapMode } from "@codemirror/state";
import type { ChangeSet } from "@codemirror/state";
import type { SyntaxNodeRef } from "@lezer/common";

import { applied } from "./inline";
import { frontOf } from "./unmeant";
import { isInTable, isShownRaw, lineAround, readAs, signsShown } from "./written";
import type { Edit, Span, Written } from "./written";

/** So much of a line is looked at to see what it is. */
const FAR_ENOUGH = 64;

/** Whether there may be anything of that kind in a text, which most have not. */
const POSSIBLE = /[\\&]|#[ \t]*$|^[ \t>]*(?:-+|=+)[ \t]*$/m;

/** What a word may start behind. A backslash there, and an asterisk behind it, are typed by someone who writes Markdown. */
const WORD_START = /(?:^|[\s([{<„“"'‚‘«»‹›|–—])$/;

/**
 * What makes a heading of the text above and is meant to: three hyphens or
 * equals signs, or more. A single hyphen is the sign of an item that is still
 * to come.
 */
const UNDERLINE = /^(?:-|-{3,}|={3,})[ \t]*(?:\n|$)/;

/** The characters of a node that a reader does not see, or null when it has none that anybody could have typed as such. */
function unseenOf({ text }: Written, { name, from, to, node }: SyntaxNodeRef): Span | null {
    if (name === "Escape" || (name === "HardBreak" && text.charAt(from) === "\\")) {
        return { from, to: from + 1 };
    }
    if (name === "HeaderMark" && from > (node.parent?.from ?? from)) {
        return { from, to };
    }
    return name === "Entity" ? { from, to } : null;
}

/** All such characters. A table is shown as it is written, and so is everything in it. */
function unseenIn(written: Written): readonly Span[] {
    const found: Span[] = [];
    if (POSSIBLE.test(written.text)) {
        written.tree.iterate({
            enter(node) {
                const unseen = unseenOf(written, node);
                if (unseen !== null) {
                    found.push(unseen);
                }
                return node.name !== "Table";
            },
        });
    }
    return found;
}

function placesIn({ from, to }: Span): readonly number[] {
    return Array.from({ length: to - from }, (_, index) => from + index);
}

/** The row of backslashes a place is in. */
function rowAround(text: string, at: number): Span {
    let { from, to } = { from: at, to: at };
    while (text.charAt(from - 1) === "\\") {
        from--;
    }
    while (text.charAt(to) === "\\") {
        to++;
    }
    return { from, to };
}

/**
 * What to change so that the characters in stretches that were put in are
 * characters. Each backslash gets another one in front: then none of them comes
 * to break the line, or goes with the character that is typed behind it. So
 * does a bracket, but only where a reader would see more signs otherwise. The
 * parser puts everything between two brackets apart from what is around them,
 * and formatted text that ends there ends no more.
 */
export function charactersOf(text: string, stretches: readonly Span[]): readonly Edit[] {
    const inFrontOf = (characters: RegExp, { from, to }: Span): readonly Edit[] =>
        Array.from(text.slice(from, to).matchAll(characters), ({ index }) => ({ from: from + index, to: from + index, insert: "\\" }));
    // A table that comes in one piece would not be one any more: a backslash keeps a line in its cell.
    const hasTable = stretches.some(({ from, to }) => /\|.*\n/.test(text.slice(from, to)));
    const put = hasTable ? readAs(text) : null;
    const edits = stretches.flatMap((stretch) => inFrontOf(/\\/g, stretch)).filter(({ from }) => put === null || !isInTable(put, from));
    const { changes, after } = applied(text, edits);
    const read = readAs(after);
    // In code and in an address a backslash would be seen itself, as it is in a table. A text that is too long with them is not read at all.
    const kept = edits.filter(({ from }) => {
        const at = changes.mapPos(from, -1);
        return read.tree.resolveInner(at, 1).name === "Escape" && !isInTable(read, at);
    });
    // The brackets of a link that comes in one piece are meant.
    const brackets = stretches.filter(({ from, to }) => !text.slice(from, to).includes("](")).flatMap((stretch) => inFrontOf(/[[\]]/g, stretch));
    const all = [...kept, ...brackets];
    const shownWith = (some: readonly Edit[]): number => signsShown(readAs(applied(text, some).after));
    return brackets.length > 0 && shownWith(all) < shownWith(kept) ? all : kept;
}

/** Backslashes for the places where one makes a character of what is behind it. Right behind an address it would be part of that. */
function backslashesAt(text: string, places: readonly number[]): readonly Edit[] {
    const edits = places.map((at): Edit => ({ from: at, to: at, insert: "\\" }));
    if (edits.length === 0) {
        return edits;
    }
    const { changes, after } = applied(text, edits);
    const { tree } = readAs(after);
    return edits.filter(({ from }) => tree.resolveInner(changes.mapPos(from, -1), 1).name === "Escape");
}

/** Whether a backslash is typed in front of a sign to make a character of it, as in Markdown. In the middle of a path it is part of that. */
function isMarkdown(text: string, { from, to }: Span): boolean {
    return /[*_~=`]/.test(text.charAt(to)) && WORD_START.test(frontOf(text, from));
}

/** What happened to a text: what was asked for, and what the editor made of it. */
export interface Steps {
    readonly asked: ChangeSet;
    readonly made: ChangeSet;
    /** Whether what was put in is text, as it is when it is typed. */
    readonly isText: boolean;
    /** The characters that had a backslash of this editor in front. */
    readonly masks: readonly number[];
}

/** Where a character of a text comes from. */
interface Origin {
    /** Where it stood before, or null when it was not there. */
    readonly was: number | null;
    readonly isTyped: boolean;
}

/** What to write in front of characters so that all stay there that a reader saw, and all are there that were typed. */
export function readable(before: Written, { asked, made, isText, masks }: Steps, after: Written): readonly Edit[] {
    const { text } = after;
    const [back, first] = [made.invertedDesc, asked.invertedDesc];
    const originOf = (at: number): Origin => {
        const place = back.mapPos(at, 1, MapMode.TrackAfter);
        const was = place === null ? null : first.mapPos(place, 1, MapMode.TrackAfter);
        return { was, isTyped: isText && place !== null && was === null };
    };
    let were: ReadonlySet<number> | null = null;
    /** Whether a reader saw a character of the text, or would have to see it now that it was typed. */
    const isMeant = (at: number): boolean => {
        const { was, isTyped } = originOf(at);
        were ??= new Set(unseenIn(before).flatMap(placesIn));
        return isTyped || (was !== null && !were.has(was) && !isShownRaw(before, was));
    };
    const edits = new Map<number, Edit>();
    const places = new Set<number>();
    const others: number[] = [];
    for (const { from, to } of unseenIn(after)) {
        if (text.charAt(from) === "\\") {
            places.add(from);
        } else if (placesIn({ from, to }).some(isMeant) && !UNDERLINE.test(text.slice(from, from + FAR_ENOUGH))) {
            others.push(from);
        }
    }
    for (const edit of backslashesAt(text, others)) {
        edits.set(edit.from, edit);
    }
    const isOwn = (at: number): boolean => {
        const { was, isTyped } = originOf(at);
        return isTyped || (was !== null && masks.includes(was));
    };
    if (isText) {
        asked.iterChangedRanges((_from, _to, _start, to) => {
            // With the third sign a line that was text until now is one of those that are meant.
            const line = lineAround(text, made.mapPos(to, 1));
            const mask = line.from + (/^[ \t>]*/.exec(text.slice(line.from, line.to))?.[0].length ?? 0);
            if (/^\\(?:-{3}|={3})[ \t]*$/.test(text.slice(mask, line.to)) && isOwn(mask + 1)) {
                edits.set(mask, { from: mask, to: mask + 1, insert: "" });
            }
        });
    }
    let done = 0;
    for (const at of places) {
        // All of a row are looked at with the first one: a long row would take forever otherwise.
        if (at < done) {
            continue;
        }
        const { from, to } = rowAround(text, at);
        done = to;
        const row = placesIn({ from, to });
        const seen = row.filter(isMeant).length;
        if (seen === 1 && isOwn(to - 1) && originOf(to).isTyped && isMarkdown(text, { from, to })) {
            edits.set(from, { from, to: to - 1, insert: "" });
            continue;
        }
        // The last one may belong to the character behind the row, and has to go on doing that.
        const isSign = !isMeant(to - 1) && !/^(?:\n|$)/.test(text.slice(to, to + 1));
        const isLost = row.filter((place) => !places.has(place)).length < seen;
        const missing = isLost || isSign ? seen + seen + (isSign ? 1 : 0) - (to - from) : 0;
        if (missing > 0) {
            edits.set(from, { from, to: from, insert: "\\".repeat(missing) });
        }
    }
    return [...edits.values()].sort((left, right) => left.from - right.from);
}
