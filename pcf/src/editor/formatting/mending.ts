/**
 * Formatting that lost its hold, mended.
 *
 * In Markdown a sign is one only where the characters around it let it be. A
 * line break, a blank or a letter somewhere else can turn the asterisks around
 * a bold word into characters. What is here finds the formatted text a change
 * broke, and writes the signs again where they hold.
 */
import type { ChangeSet } from "@codemirror/state";

import { applied, formatInline, insideOf, kindOf } from "./inline";
import type { InlineKind } from "./inline";
import { lineAround, readAs, trimmed } from "./written";
import type { Edit, Span, Written } from "./written";

/** Several changes, one after the other, and the document they lead to. */
export interface Course {
    readonly written: Written;
    readonly changes: ChangeSet | null;
}

function follow(course: Course, next: ChangeSet, after: Written): Course {
    return { written: after, changes: course.changes === null ? next : course.changes.compose(next) };
}

export function edited(course: Course, edits: readonly Edit[]): Course {
    const { changes, after } = applied(course.written.text, edits);
    return changes.empty ? course : follow(course, changes, readAs(after));
}

export function formatted(course: Course, stretch: Span, kind: InlineKind, on: boolean): Course {
    const changes = formatInline(course.written, stretch, kind, on);
    if (changes === null) {
        return course;
    }
    return follow(course, changes, readAs(textAfter(course.written.text, changes)));
}

export function textAfter(text: string, changes: ChangeSet): string {
    let after = "";
    let at = 0;
    changes.iterChanges((from, to, _fromAfter, _toAfter, inserted) => {
        after += text.slice(at, from) + inserted.toString();
        at = to;
    }, true);
    return after + text.slice(at);
}

/** A stretch of the document a course started from, as it is now. */
export function now({ changes }: Course, { from, to }: Span): Span {
    if (changes === null) {
        return { from, to };
    }
    const start = changes.mapPos(from, 1);
    return { from: start, to: Math.max(start, changes.mapPos(to, -1)) };
}

/** Formatted text a change reaches into, as it is behind that change. */
export interface Reached {
    readonly kind: InlineKind;
    readonly sign: string;
    /** What is left of its signs. */
    readonly signs: readonly Span[];
    readonly inside: Span;
    /** False when only its signs were deleted: then it is the formatting that was meant. */
    readonly kept: boolean;
}

/** A change to a text, and what it is asked about it. */
export interface Change {
    readonly changes: ChangeSet;
    readonly before: Written;
    readonly after: Written;
    readonly inSource: boolean;
    /** Whether a line break is written. */
    readonly breaksLine: boolean;
}

/** Which formatted text is looked at: what a change touches, also what is inside of that, or what is next to it. */
type Reach = "touched" | "inside" | "beside";

/** Whether a sign is still one, and not a character of the text. */
export function isSign({ tree }: Written, { from, to }: Span): boolean {
    for (let at = from; at < to; at++) {
        if (!tree.resolveInner(at, 1).name.endsWith("Mark")) {
            return false;
        }
    }
    return true;
}

/**
 * What a change left of a sign. Text typed into the middle of one, which the
 * caret can stand in where several end together, is no part of it.
 */
function leftOf(changes: ChangeSet, { from, to }: Span): readonly Span[] {
    const left: Span[] = [];
    for (let at = from; at < to; at++) {
        const start = changes.mapPos(at, 1);
        const end = changes.mapPos(at + 1, -1);
        const last = left[left.length - 1];
        if (start >= end) {
            continue;
        }
        if (last?.to === start) {
            left[left.length - 1] = { from: last.from, to: end };
        } else {
            left.push({ from: start, to: end });
        }
    }
    return left;
}

/** So many pieces of formatted text next to each other are looked at on either side. Nobody writes that many. */
const MAX_STEPS = 24;

/** From where to where formatted text stands wall to wall around a change. */
function wallToWall({ tree }: Written, changes: ChangeSet): Span {
    let from = Infinity;
    let to = 0;
    changes.iterChangedRanges((start, end) => {
        from = Math.min(from, start);
        to = Math.max(to, end);
    }, true);
    for (let grown = true, steps = 0; grown && steps < MAX_STEPS; steps++) {
        const zone = { from, to };
        tree.iterate({
            ...zone,
            enter(node) {
                if (kindOf(node.name) !== null) {
                    from = Math.min(from, node.from);
                    to = Math.max(to, node.to);
                }
            },
        });
        grown = from < zone.from || to > zone.to;
    }
    return { from, to };
}

/**
 * The formatted text next to a change or around it, when some of it is none any
 * more or would lose its hold with the next line break; otherwise nothing.
 *
 * All of it, because one hangs on the other: a blank that goes behind the signs
 * of italic text stands in front of those of the bold text around it then.
 *
 * Whoever deletes from the middle of a bold word to behind it deletes one of
 * its signs along the way and means the letters. In the source the signs are
 * what is edited, and there they are left as they are.
 *
 * On request with more than the change reaches: what is inside of that, or what
 * stands wall to wall with it.
 */
export function brokenBy({ changes, before, after, inSource, breaksLine }: Change, reach: Reach = "touched"): readonly Reached[] {
    const zone = reach === "beside" ? wallToWall(before, changes) : null;
    const deleted: Span[] = [];
    changes.iterChangedRanges((from, to) => {
        if (from < to) {
            deleted.push({ from, to });
        }
    }, true);
    const found: Reached[] = [];
    let isBroken = false;
    let reachedTo = -1;
    before.tree.iterate({
        enter({ name, from, to, node }) {
            const kind = kindOf(name);
            const inside = kind === null ? null : insideOf(node);
            const isReached =
                changes.touchesRange(from, to) !== false ||
                (reach === "inside" && to <= reachedTo) ||
                (zone !== null && from <= zone.to && to >= zone.from);
            if (kind === null || inside === null || !isReached) {
                return;
            }
            reachedTo = Math.max(reachedTo, to);
            const hits = deleted.filter((range) => range.from < to && range.to > from);
            const hitsOpen = hits.some((range) => range.from < inside.from);
            const hitsClose = hits.some((range) => range.to > inside.to);
            if ((hitsOpen && hitsClose && changes.touchesRange(from, to) === "cover") || (inSource && (hitsOpen || hitsClose))) {
                return;
            }
            const start = changes.mapPos(inside.from, hitsOpen ? 1 : -1);
            const end = Math.max(start, changes.mapPos(inside.to, 1));
            const signs = [
                ...leftOf(changes, { from, to: inside.from }),
                ...leftOf(changes, { from: inside.to, to }),
            ];
            const text = after.text.slice(start, end);
            const breaks = breaksLine && (kind === "code" ? /\n[ \t]*$/.test(text) : text.includes("\n"));
            const broken = hitsOpen || hitsClose || breaks || text === "" || !signs.every((sign) => isSign(after, sign));
            isBroken = isBroken || broken;
            if (broken || kind !== "code") {
                const isMeant = hits.some((range) => range.from >= from && range.to <= inside.from) ||
                    hits.some((range) => range.from >= inside.to && range.to <= to);
                const sign = before.text.slice(from, inside.from);
                found.push({ kind, sign, signs, inside: { from: start, to: end }, kept: !isMeant });
            }
        },
    });
    return isBroken ? found : [];
}

/** What a line of a quote or a list starts with. It is in nobody's formatting. */
export const LINE_START = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/** One line of formatted text, and the signs around it. */
interface Piece extends Span {
    readonly kind: InlineKind;
    readonly sign: string;
}

/**
 * Where formatted text is once its signs are taken for nothing: line by line,
 * without the blanks at either end, and in one piece where two pieces have only
 * such signs or blanks between them.
 */
function piecesWithout(text: string, reached: readonly Reached[]): readonly Piece[] {
    const nothing = new Set<number>();
    for (const { from, to } of reached.flatMap(({ signs }) => signs)) {
        for (let at = from; at < to; at++) {
            nothing.add(at);
        }
    }
    const isNothing = (at: number): boolean => nothing.has(at) || /\s/.test(text.charAt(at));
    const pieces: Piece[] = [];
    for (const { kind, sign, inside } of reached.filter(({ kept }) => kept)) {
        for (let at = inside.from; at <= inside.to; ) {
            const line = lineAround(text, at);
            let from = at === line.from && at > inside.from ? at + (LINE_START.exec(text.slice(at, line.to))?.[0].length ?? 0) : at;
            let to = Math.min(line.to, inside.to);
            while (from < to && isNothing(from)) {
                from++;
            }
            while (to > from && isNothing(to - 1)) {
                to--;
            }
            const last = pieces.filter((piece) => piece.kind === kind).pop();
            const between = last === undefined ? [] : Array.from({ length: Math.max(0, from - last.to) }, (_, index) => last.to + index);
            if (from < to) {
                if (last !== undefined && from >= last.to && between.every((place) => isNothing(place) && text.charAt(place) !== "\n")) {
                    pieces.splice(pieces.indexOf(last), 1);
                    from = last.from;
                }
                pieces.push({ kind, sign, from, to });
            }
            at = line.to + 1;
        }
    }
    return pieces;
}

/** The signs of pieces, in the order they are written: what was opened last is closed first. */
function writtenAround(pieces: readonly Piece[]): readonly Edit[] {
    const opened = [...pieces].sort((left, right) => left.from - right.from || right.to - left.to);
    const signs = opened.flatMap(({ from, to, sign }, index) => [
        { from, to: from, insert: sign, order: index },
        { from: to, to, insert: sign, order: -opened.length - index },
    ]);
    return signs.sort((left, right) => left.from - right.from || left.order - right.order);
}

/** The document with other signs around the same text, or null where one of them would be a character of it. */
function rewritten(course: Course, reached: readonly Reached[]): Course | null {
    const { text } = course.written;
    const old = reached.flatMap(({ signs }) => signs).map(({ from, to }): Edit => ({ from, to, insert: "" }));
    const next = edited(course, [...old, ...writtenAround(piecesWithout(text, reached))]);
    let holds = true;
    next.changes?.iterChanges((_from, _to, from, to) => {
        holds = holds && isSign(next.written, { from, to });
    }, true);
    return holds && next !== course ? next : null;
}

/**
 * What to change so that a stretch of code is none, while what is in front of
 * it and behind it still is: first there, then here. Everything is read as it
 * stands in code, so signs are all it takes.
 */
export function signsOutOfCode({ text, tree }: Written, stretch: Span): readonly Edit[] {
    let edits: readonly Edit[] = [];
    tree.iterate({
        ...stretch,
        enter({ name, from, to, node }) {
            const inside = kindOf(name) === "code" ? insideOf(node) : null;
            if (inside === null || inside.from > stretch.from || inside.to < stretch.to) {
                return;
            }
            const sign = text.slice(from, inside.from);
            const front = trimmed(text, { from: inside.from, to: stretch.from });
            const behind = trimmed(text, { from: stretch.to, to: inside.to });
            edits = [
                front === null ? { from, to: inside.from, insert: "" } : { from: front.to, to: front.to, insert: sign },
                behind === null ? { from: inside.to, to, insert: "" } : { from: behind.from, to: behind.from, insert: sign },
            ];
        },
    });
    return edits;
}

/** The document without the signs of some formatted text. */
export function withoutSigns(course: Course, reached: readonly Reached[]): Course {
    return edited(
        course,
        reached.flatMap(({ signs }) => signs).map(({ from, to }): Edit => ({ from, to, insert: "" })),
    );
}

/** Puts signs that lost their hold where they have one: around the text of each line, or nowhere. */
export function mended(course: Course, reached: readonly Reached[]): Course {
    if (reached.length === 0) {
        return course;
    }
    const moved = rewritten(course, reached);
    if (moved !== null) {
        return moved;
    }
    // Next to punctuation a sign can only stand further in. That is found out
    // the way a button does it: from a text that does not have the formatting.
    let current = withoutSigns(course, reached);
    for (const { kind, inside } of reached.filter(({ kept }) => kept).reverse()) {
        current = formatted(current, now(current, inside), kind, true);
    }
    return current;
}

/**
 * Formatting that goes on over several lines written around each of them, or
 * null where there is none in a stretch. A line can only be made an item or a
 * heading of its own when no sign on it waits for one on the next.
 */
export function onEachLine(written: Written, { from, to }: Span): ChangeSet | null {
    const found: Reached[] = [];
    written.tree.iterate({
        from,
        to,
        enter({ name, from: start, to: end, node }) {
            const kind = kindOf(name);
            const inside = kind === null ? null : insideOf(node);
            if (kind !== null && inside !== null && written.text.slice(inside.from, inside.to).includes("\n")) {
                const signs = [
                    { from: start, to: inside.from },
                    { from: inside.to, to: end },
                ];
                found.push({ kind, sign: written.text.slice(start, inside.from), signs, inside, kept: true });
            }
        },
    });
    return mended({ written, changes: null }, found).changes;
}
