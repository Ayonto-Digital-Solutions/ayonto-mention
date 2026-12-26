/**
 * Formatting that lost its hold, mended, and links with it.
 *
 * In Markdown a sign is one only where the characters around it let it be. A
 * line break, a blank or a letter somewhere else can turn the asterisks around
 * a bold word into characters, and the brackets of a link need each other and
 * the address behind them. What is here finds the text a change broke this way,
 * and writes the signs again where they hold.
 */
import { MapMode } from "@codemirror/state";
import type { ChangeSet } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { applied, formatInline, insideOf, kindOf } from "./inline";
import type { InlineKind } from "./inline";
import { endOfLink, guardedLabel, wrappedBy, wrappedIn } from "./wrapped";
import type { WrapKind } from "./wrapped";
import { isAsWritten, isInCode, lineAround, readAs, segmentsIn, trimmed } from "./written";
import type { Edit, Span, Written } from "./written";

/** Several changes, one after the other, and the document they lead to. */
export interface Course {
    readonly written: Written;
    readonly changes: ChangeSet | null;
}

/** What a course comes to with one more step, which leads to `after`. */
export function follow(course: Course, next: ChangeSet, after: Written): Course {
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

/** Formatted text or a link a change reaches into, as it is behind that change. */
export interface Reached {
    readonly kind: WrapKind;
    /** What it starts with and what it ends with. */
    readonly sign: string;
    readonly end: string;
    /** What is left of its signs. */
    readonly signs: readonly Span[];
    readonly inside: Span;
    /** False when nothing but signs was deleted, and by a key at the caret: then it is the formatting that was meant. */
    readonly kept: boolean;
    readonly isBroken: boolean;
}

/** A change to a text, and what it is asked about it. */
export interface Change {
    readonly changes: ChangeSet;
    readonly before: Written;
    readonly after: Written;
    readonly inSource: boolean;
    /** Whether a line break is written. */
    readonly breaksLine: boolean;
    /** Whether what is deleted was selected. */
    readonly isSelected: boolean;
}

/** Which formatted text is looked at: what a change touches, also what is inside of that, or what is next to it. */
type Reach = "touched" | "inside" | "beside";

/** Whether a sign is still one, and neither a character of the text nor what a line starts with: "* *" is a list in a list. */
export function isSign({ tree }: Written, { from, to }: Span): boolean {
    for (let at = from; at < to; at++) {
        if (!/^(?:Emphasis|Strikethrough|Highlight|Code|Link)Mark$/.test(tree.resolveInner(at, 1).name)) {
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
        // Not what was typed in place of a sign: that is text.
        const start = changes.mapPos(at, 1, MapMode.TrackAfter);
        const last = left[left.length - 1];
        if (start === null) {
            continue;
        }
        if (last?.to === start) {
            left[left.length - 1] = { from: last.from, to: start + 1 };
        } else {
            left.push({ from: start, to: start + 1 });
        }
    }
    return left;
}

/** So many pieces of formatted text next to each other are looked at on either side. Nobody writes that many. */
const MAX_STEPS = 24;

/** From where to where formatted text stands wall to wall around a change. */
function wallToWall(written: Written, changes: ChangeSet): Span {
    let from = Infinity;
    let to = 0;
    changes.iterChangedRanges((start, end) => {
        from = Math.min(from, start);
        to = Math.max(to, end);
    }, true);
    for (let grown = true, steps = 0; grown && steps < MAX_STEPS; steps++) {
        const zone = { from, to };
        for (const wrapped of wrappedIn(written, zone)) {
            from = Math.min(from, wrapped.from);
            to = Math.max(to, wrapped.to);
        }
        grown = from < zone.from || to > zone.to;
    }
    return { from, to };
}

/** Whether a stretch is the text of a link, all of it. */
function isLinkText(written: Written, { from, to }: Span): boolean {
    return wrappedIn(written, { from, to }).some(({ kind, inside }) => kind === "link" && inside.from === from && inside.to === to);
}

/** Whether a text begins or ends with a line break, whatever the next line starts with and whatever signs are next to it. */
function breaksAtEnd(written: string): boolean {
    const text = written.replace(/^[*_~=`]+|[*_~=`]+$/g, "");
    const last = text.lastIndexOf("\n") + 1;
    const start = last === 0 ? "" : (LINE_START.exec(text.slice(last))?.[0] ?? "");
    return /^[ \t]*\n/.test(text) || (last > 0 && text.slice(last + start.length).trim() === "");
}

/**
 * The formatted text next to a change or around it, when some of it is none any
 * more or would lose its hold with the next line break; otherwise nothing. The
 * same for links. Their text may go on over two lines of a paragraph, but it
 * neither begins nor ends with a line break.
 *
 * All of it, because one hangs on the other: a blank that goes behind the signs
 * of italic text stands in front of those of the bold text around it then.
 *
 * Whoever deletes from the middle of a bold word to behind it deletes one of
 * its signs along the way and means the letters. So does whoever has nothing
 * but such a sign selected, which nobody sees. In the source the signs are what
 * is edited, and there they are left as they are.
 *
 * On request with more than the change reaches: what is inside of that, or what
 * stands wall to wall with it.
 */
export function brokenBy({ changes, before, after, inSource, breaksLine, isSelected }: Change, reach: Reach = "touched"): readonly Reached[] {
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
        enter({ node }) {
            const wrapped = wrappedBy(before, node);
            if (wrapped === null) {
                return;
            }
            const { kind, from, to, inside } = wrapped;
            const isLink = kind === "link";
            const own = before.text.slice(inside.from, inside.to);
            const isReached =
                changes.touchesRange(from, to) !== false ||
                (reach === "inside" && to <= reachedTo) ||
                (zone !== null && from <= zone.to && to >= zone.from);
            // What goes on over a line break is cut where the next line becomes a block of its own, wherever that comes from.
            const isFarOff = !isReached && !inSource && own.includes("\n");
            if ((!isReached && !isFarOff) || (isLink && inSource)) {
                return;
            }
            reachedTo = isReached ? Math.max(reachedTo, to) : reachedTo;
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
            if (text !== "" && isAsWritten(after, start)) {
                // Code now, or HTML. It is read as it stands there, and may be text again with the next key.
                return;
            }
            // Code goes on over a line break, unless what is around it does not.
            const isAround = (outer: Reached): boolean =>
                outer.kind !== "link" && outer.inside.from <= start && end <= outer.inside.to;
            const isCut = text.includes("\n") && (kind !== "code" || found.some(isAround));
            const breaks = breaksLine && (isLink ? breaksAtEnd(text) : isCut || /^[ \t]*\n|\n[ \t]*$/.test(text));
            const isEmpty = text === "" || (text.trim() === "" && own.trim() !== "");
            const holds = isLink ? isLinkText(after, { from: start, to: end }) : signs.every((sign) => isSign(after, sign));
            if (isFarOff && holds) {
                return;
            }
            const broken = hitsOpen || hitsClose || breaks || isEmpty || !holds;
            isBroken = isBroken || broken;
            // Code that is whole is left alone, unless it could meet other code now.
            if (broken || kind !== "code" || reach === "beside") {
                const isMeant =
                    hits.some((range) => range.from >= from && range.to <= inside.from) ||
                    hits.some((range) => range.from >= inside.to && range.to <= to);
                const sign = before.text.slice(from, inside.from);
                found.push({
                    kind,
                    sign,
                    end: isLink ? endOfLink(before, wrapped, text) : sign,
                    signs,
                    inside: { from: start, to: end },
                    // Nobody sees the address of a link, and nobody means to delete it alone.
                    kept: isLink || isSelected || !isMeant,
                    isBroken: broken,
                });
            }
        },
    });
    return isBroken ? found : [];
}

/** Signs may stand between a link and what is in front of it, though never more than a few. */
const FAR_IN_FRONT = 20;

/** What a line of a quote or a list starts with. It is in nobody's formatting. */
export const LINE_START = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/** One line of formatted text or of a link, and what is around it. */
interface Piece extends Span {
    readonly kind: WrapKind;
    readonly sign: string;
    readonly end: string;
}

/** The text without the links in it. A link cannot stand in another one. */
function betweenLinks(text: string, { from, to }: Span): readonly Span[] {
    const parts: Span[] = [];
    let at = from;
    for (const link of wrappedIn(readAs(text.slice(from, to)), { from: 0, to: to - from })) {
        if (link.kind === "link") {
            parts.push({ from: at, to: from + link.from });
            at = from + link.to;
        }
    }
    return [...parts, { from: at, to }];
}

/**
 * Where formatted text is once its signs are taken for nothing: line by line,
 * without the blanks at either end, and in one piece where two pieces have only
 * such signs or blanks between them.
 */
function piecesWithout(written: Written, reached: readonly Reached[]): readonly Piece[] {
    const { text } = written;
    const nothing = new Set<number>();
    for (const { from, to } of reached.flatMap(({ signs }) => signs)) {
        for (let at = from; at < to; at++) {
            nothing.add(at);
        }
    }
    const isNothing = (at: number): boolean => nothing.has(at) || /\s/.test(text.charAt(at));
    const bare = (stretch: Span): readonly Span[] => {
        let { from, to } = stretch;
        while (from < to && isNothing(from)) {
            from++;
        }
        while (to > from && isNothing(to - 1)) {
            to--;
        }
        return from < to ? [{ from, to }] : [];
    };
    const pieces: Piece[] = [];
    const add = (piece: Piece): void => {
        const last = pieces.filter(({ kind, end }) => kind === piece.kind && end === piece.end).pop();
        const between = last === undefined ? [] : Array.from({ length: Math.max(0, piece.from - last.to) }, (_, index) => last.to + index);
        const isBetween = (at: number): boolean => (piece.kind === "link" ? nothing.has(at) : isNothing(at) && text.charAt(at) !== "\n");
        if (last !== undefined && piece.from >= last.to && between.every(isBetween)) {
            pieces.splice(pieces.indexOf(last), 1);
            pieces.push({ ...piece, from: last.from });
        } else {
            pieces.push(piece);
        }
    };
    for (const { kind, sign, end, inside } of reached.filter(({ kept }) => kept)) {
        const segments = segmentsIn(written, inside);
        for (let at = inside.from; at <= inside.to; ) {
            const line = lineAround(text, at);
            const onLine = segments.filter((segment) => segment.from >= line.from && segment.to <= line.to);
            const start = at === line.from && at > inside.from ? at + (LINE_START.exec(text.slice(at, line.to))?.[0].length ?? 0) : at;
            const from = Math.max(start, onLine[0]?.from ?? line.to);
            const to = Math.min(line.to, inside.to, onLine[onLine.length - 1]?.to ?? line.from);
            for (const found of bare({ from, to })) {
                const parts = kind === "link" ? betweenLinks(text, found).flatMap(bare) : [found];
                parts.forEach((part) => {
                    add({ kind, sign, end, ...part });
                });
            }
            at = line.to + 1;
        }
    }
    return uncrossed(pieces).flatMap((piece) => bare(piece).map((part) => ({ ...piece, ...part })));
}

/** Formatted text that goes on from the text of a link to what is next to it, cut where the link begins or ends. */
function uncrossed(pieces: readonly Piece[]): readonly Piece[] {
    return pieces
        .filter(({ kind }) => kind === "link")
        .reduce<readonly Piece[]>(
            (all, link) =>
                all.flatMap((piece) => {
                    const { from, to } = piece;
                    const isStarting = from < link.from && link.from < to && to < link.to;
                    const isEnding = link.from < from && from < link.to && link.to < to;
                    const cut = isStarting ? link.from : link.to;
                    return isStarting || isEnding ? [{ ...piece, to: cut }, { ...piece, from: cut }] : [piece];
                }),
            pieces,
        );
}

/** A backslash for an exclamation mark right in front of a link, whose bracket stands there already or not yet. It would make a picture of it. */
function guardInFront(text: string, from: number): readonly Edit[] {
    const row = /(\\*)![[*_~=]*$/.exec(text.slice(Math.max(0, from - FAR_IN_FRONT), from));
    if (row === null || (row[1]?.length ?? 0) % 2 === 1) {
        return [];
    }
    const at = from - row[0].length + (row[1]?.length ?? 0);
    return [{ from: at - from, to: at - from, insert: "\\" }];
}

/** So many links at most are looked after with one key, as each of them takes reading the whole text again. */
const MOST_LINKS = 12;

/** Whether a bracket at a place ends the text of a link, or that of an image. */
function endsTextOf({ tree }: Written, name: string, at: number): boolean {
    const mark = tree.resolveInner(at, 1);
    return mark.name === "LinkMark" && mark.parent?.name === name;
}

/** Where the bracket is that a closing one belongs to, on the same line, or null. */
function openingOf(text: string, end: number): number | null {
    let depth = 0;
    for (let at = end - 1; at >= 0 && text.charAt(at) !== "\n"; at--) {
        const isEscaped = (/\\*$/.exec(text.slice(Math.max(0, at - FAR_IN_FRONT), at))?.[0].length ?? 0) % 2 === 1;
        if (!isEscaped && text.charAt(at) === "[") {
            if (depth === 0) {
                return at;
            }
            depth--;
        } else if (!isEscaped && text.charAt(at) === "]") {
            depth++;
        }
    }
    return null;
}

/**
 * What keeps links and images what they are when something comes to stand right
 * in front of them, or in front of what is left of one. An exclamation mark
 * makes a picture of a link, a backslash makes characters of the brackets, and
 * an address goes on up to the next blank. Where that is not what it takes, as
 * in code, nothing is written. `made` is what the editor wrote itself: in an
 * address a backslash of its own is read, and goes again.
 */
export function apartFromLinks(before: Written, changes: ChangeSet, after: Written, made: ChangeSet): readonly Edit[] {
    const back = made.invertedDesc;
    let edits: readonly Edit[] = [];
    let { changes: put } = applied(after.text, edits);
    let read = after;
    let links = 0;
    before.tree.iterate({
        enter({ name, to, node }) {
            const end = name === "Link" || name === "Image" ? node.getChildren("LinkMark")[1] : undefined;
            if (end === undefined) {
                return;
            }
            const rest = before.text.slice(end.from, to);
            const place = changes.mapPos(end.from, -1);
            // What keeps one link apart may do so for the next ones, as an address in front takes them all.
            if (links === MOST_LINKS || !after.text.startsWith(rest, place) || endsTextOf(read, name, put.mapPos(place, 1)) || isInCode(after, place)) {
                return;
            }
            const bracket = openingOf(after.text, place);
            if (bracket === null) {
                return;
            }
            const start = name === "Image" && after.text.charAt(bracket - 1) === "!" ? bracket - 1 : bracket;
            const isOwn = after.text.slice(0, start).endsWith("\\!") && back.mapPos(start - 2, 1, MapMode.TrackAfter) === null;
            const blank = { from: start, to: start, insert: " " };
            const ways: readonly (readonly Edit[])[] = [
                ...(/[!\\]$/.test(after.text.slice(0, start)) ? [[{ from: start - 1, to: start - 1, insert: "\\" }]] : []),
                ...(isOwn ? [[{ from: start - 2, to: start - 1, insert: "" }, blank]] : []),
                [blank],
            ];
            links++;
            for (const way of ways) {
                const all = [...edits, ...way];
                const next = applied(after.text, all);
                const written = readAs(next.after);
                if (endsTextOf(written, name, next.changes.mapPos(place, 1))) {
                    [edits, put, read] = [all, next.changes, written];
                    return;
                }
            }
        },
    });
    return edits;
}

/**
 * The signs of pieces, in the order they are written: what was opened last is
 * closed first. On request with backslashes for what would end the text of a
 * link too early.
 */
function writtenAround(text: string, pieces: readonly Piece[], isGuarded: boolean): readonly Edit[] {
    const opened = [...pieces].sort((left, right) => left.from - right.from || right.to - left.to);
    const signs = opened.flatMap(({ from, to, kind, sign, end }, index) => [
        { from, to: from, insert: sign, order: index },
        { from: to, to, insert: end, order: -opened.length - index },
        ...(isGuarded && kind === "link" ? [...guardedLabel(text.slice(from, to)), ...guardInFront(text, from)] : []).map((guard) => ({
            from: from + guard.from,
            to: from + guard.to,
            insert: guard.insert,
            order: from + guard.from === to ? -Infinity : Infinity,
        })),
    ]);
    return signs.sort((left, right) => left.from - right.from || (left.order < right.order ? -1 : 1));
}

/** Whether a character stands behind the text of a link, where nobody sees it. */
function isBehindText(written: Written, at: number): boolean {
    return wrappedIn(written, { from: at, to: at + 1 }).some(({ kind, inside, to }) => kind === "link" && inside.to <= at && at < to);
}

/** The document with other signs around the same text, and whether each of them is one. */
function rewritten(course: Course, reached: readonly Reached[], isGuarded: boolean): { readonly next: Course; readonly holds: boolean } {
    const { written } = course;
    const old = reached.flatMap(({ signs }) => signs).map(({ from, to }): Edit => ({ from, to, insert: "" }));
    const pieces = piecesWithout(written, reached);
    const { changes, after } = applied(written.text, [...old, ...writtenAround(written.text, pieces, isGuarded)]);
    if (changes.empty) {
        return { next: course, holds: false };
    }
    const next = follow(course, changes, readAs(after));
    let holds = true;
    next.changes?.iterChanges((_from, _to, from, to) => {
        for (let at = from; at < to; at++) {
            const isOne = isSign(next.written, { from: at, to: at + 1 }) || next.written.tree.resolveInner(at, 1).name === "Escape";
            holds = holds && (isOne || isBehindText(next.written, at));
        }
    }, true);
    return { next, holds: holds && pieces.every((piece) => piece.kind !== "link" || isStillLink(next.written, changes, piece)) };
}

/** Where a place is after some changes: anywhere in what they wrote next to it. */
function around(changes: ChangeSet, at: number): Span {
    const place = { from: changes.mapPos(at, -1), to: changes.mapPos(at, 1) };
    changes.iterChangedRanges((from, to, start, end) => {
        if (from <= at && at <= to) {
            place.from = Math.min(place.from, start);
            place.to = Math.max(place.to, end);
        }
    });
    return place;
}

/** Whether a stretch is the text of a link after some changes, whatever signs came to stand in it or around it. */
function isStillLink(written: Written, changes: ChangeSet, { from, to }: Span): boolean {
    const [first, last] = [around(changes, from), around(changes, to)];
    return wrappedIn(written, { from: first.from, to: last.to }).some(
        ({ kind, inside }) =>
            kind === "link" && inside.from >= first.from && inside.from <= first.to && inside.to >= last.from && inside.to <= last.to,
    );
}

/** The first way of writing signs again in which each of them is one, or null. */
function firstThatHolds(course: Course, reached: readonly Reached[]): Course | null {
    const links = reached.filter(({ kind }) => kind === "link");
    const isWhole = ({ written, changes }: Course): boolean =>
        changes !== null &&
        links
            .filter(({ isBroken }) => !isBroken)
            .every(({ inside }) => isStillLink(written, changes, inside));
    // A link that is one still stays where it is, unless formatted text goes across one of its ends now.
    const moved = reached.filter(({ kind, isBroken }) => kind !== "link" || isBroken);
    const ways = links.length === 0 ? [{ which: reached, isGuarded: false }] : [moved, reached].flatMap((which) => [false, true].map((isGuarded) => ({ which, isGuarded })));
    for (const { which, isGuarded } of ways) {
        const { next, holds } = rewritten(course, which, isGuarded);
        if (holds && (which === reached || isWhole(next))) {
            return next;
        }
    }
    return null;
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

/** The document without the signs of some formatted text. A link stays one: with its brackets its address would be gone. */
export function withoutSigns(course: Course, reached: readonly Reached[]): Course {
    const bare = reached.map((one) => (one.kind === "link" ? one : { ...one, kept: false }));
    return firstThatHolds(course, bare) ?? rewritten(course, bare, true).next;
}

/** Puts signs that lost their hold where they have one: around the text of each line, or nowhere. */
export function mended(course: Course, reached: readonly Reached[]): Course {
    if (reached.length === 0) {
        return course;
    }
    const moved = firstThatHolds(course, reached);
    if (moved !== null) {
        return moved;
    }
    // Next to punctuation a sign can only stand further in. That is found out
    // the way a button does it: from a text that does not have the formatting.
    let current = withoutSigns(course, reached);
    for (const { kind, inside } of reached.filter(({ kept }) => kept).reverse()) {
        current = kind === "link" ? current : formatted(current, now(current, inside), kind, true);
    }
    return current;
}

/**
 * Formatting that goes on over several lines written around each of them, or
 * null where there is none in a stretch. A line can only be made an item or a
 * heading of its own when no sign on it waits for one on the next.
 */
export function onEachLine(written: Written, stretch: Span): ChangeSet | null {
    const found = wrappedIn(written, stretch)
        .map((wrapped): Reached => {
            const { kind, from, to, inside } = wrapped;
            const sign = written.text.slice(from, inside.from);
            const signs = [
                { from, to: inside.from },
                { from: inside.to, to },
            ];
            const end = kind === "link" ? endOfLink(written, wrapped, "") : sign;
            return { kind, sign, end, signs, inside, kept: true, isBroken: true };
        })
        .filter(({ inside }) => written.text.slice(inside.from, inside.to).includes("\n"));
    return mended({ written, changes: null }, found).changes;
}
