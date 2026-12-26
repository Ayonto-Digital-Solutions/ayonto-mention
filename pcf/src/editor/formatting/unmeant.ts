/**
 * Formatting that comes out of a key, though nobody means it.
 *
 * In Markdown two asterisks belong together wherever they stand. Somebody who
 * writes "Kolleg*innen" in front of "Freund*innen" wrote none for formatting,
 * and would lose both of them to a stretch of italics. So whatever a key does
 * is compared with what was there before. Formatting that is new and that
 * begins in the middle of a word, or takes a sign that stood there as a
 * character or belongs to something else, gets a backslash in front.
 */
import { MapMode } from "@codemirror/state";
import type { ChangeSet } from "@codemirror/state";

import { applied, hasFormat, insideOf, kindOf } from "./inline";
import type { InlineKind } from "./inline";
import { EQUALS } from "./masks";
import { readAs } from "./written";
import type { Edit, Span, Written } from "./written";

/** The end of a word, a number or a sum, with the quotation mark or bracket behind it. */
const WORD = /(?:[\p{L}\p{M}\p{N})\]}%‰€$£°.!?+-]|[^\s([{<„“"'‚‘«»‹›]["'“”‘’«»‹›])$/u;

const OPENING = /[([{„‚]$/;

const TRAILING_SIGNS = /(?:\\?[*_~=])+$/;

/** So much of a text is looked at to see what it ends with. */
const FAR_ENOUGH = 64;

/** What a text up to a place ends with, without the signs of formatting there. */
export function frontOf(text: string, at: number): string {
    return text.slice(Math.max(0, at - FAR_ENOUGH), at).replace(TRAILING_SIGNS, "");
}

/** Whether a text ends in something that nobody begins formatting right behind by hand. */
export function endsWord(text: string, at = text.length): boolean {
    return WORD.test(frontOf(text, at));
}

/** Whether a text ends in a bracket or a quotation mark that opens. */
export function endsOpening(text: string, at: number): boolean {
    return OPENING.test(frontOf(text, at));
}

/** Quotation marks that belong together where only their place says which one opens. */
const QUOTES: ReadonlySet<string> = new Set([`""`, "''", "»«", "«»", "›‹", "‹›", "“”", "‘’"]);

/** Whether signs stand alone in brackets or quotation marks: the asterisk of "(*) mandatory" explains others. */
function isNote(text: string, { from, to }: Span): boolean {
    const next = text.charAt(to);
    if (endsOpening(text, from)) {
        return /^[)\]}"“”‘’'»«›‹]/.test(next);
    }
    const quote = /(?:^|[\s([{])(["'»«›‹“‘])$/.exec(frontOf(text, from))?.[1];
    return quote !== undefined && QUOTES.has(quote + next);
}

/** Whether a sign that would begin something stands for a footnote: nothing begins in front of a bracket that closes. */
function isNumbering(text: string, open: Span, close: Span): boolean {
    if (/^[)\]}]/.test(text.charAt(open.to))) {
        return true;
    }
    // The bracket in front of it ends in the middle of what it would begin: "(*mandatory) Name*".
    return frontOf(text, open.from).endsWith("(") && /^[^()]*\)./.test(text.slice(open.to, close.from));
}

/** The block of running text around a place, or the document where there is none. */
export function blockAround({ tree }: Written, at: number): Span {
    const [left, right] = ([-1, 1] as const).map((side) => {
        let block = tree.resolveInner(at, side);
        while (block.parent?.parent && !/^(?:Paragraph|Task|TableCell|.*Heading\d)$/.test(block.name)) {
            block = block.parent;
        }
        return block;
    });
    // At the edge of a block the other side is outside of it, which is the whole document.
    return left === undefined || right === undefined || left.to - left.from > right.to - right.from ? (right ?? tree.topNode) : left;
}

/** One character that was typed, where it stands in the text it led to. */
export interface OneTyped {
    readonly at: number;
    readonly isSign: boolean;
    /** Whether a sign was typed with the key before. */
    readonly isBehindSign: boolean;
}

/** The signs of formatting nobody means. */
interface Unmeant {
    readonly open: Span;
    readonly close: Span;
    /** Whether it was there before, and is ended by a sign that came with other text. */
    readonly isCut: boolean;
}

/** Where the row begins that a sign stands in. */
function rowAt(text: string, at: number): number {
    let start = at;
    while (start > 0 && /[*_~=]/.test(text.charAt(start - 1))) {
        start--;
    }
    return start;
}

/** Formatting a text got with some changes, though nobody means it. */
export function unmeantIn(before: Written, changes: ChangeSet, after: Written, typed: OneTyped | null, own: readonly Span[] = []): readonly Unmeant[] {
    const { text, tree } = after;
    const zone = { from: text.length, to: 0 };
    changes.iterChangedRanges((_from, _to, from, to) => {
        const [first, last] = [blockAround(after, from), blockAround(after, to)];
        zone.from = Math.min(zone.from, first.from);
        zone.to = Math.max(zone.to, last.to);
    });
    const back = changes.invertedDesc;
    const known = new Set<string>();
    // Every sign that began something, and where that ended.
    const begun = new Map<number, number | null>();
    const signs = new Set<number>();
    before.tree.iterate({
        from: back.mapPos(Math.min(zone.from, zone.to), -1),
        to: back.mapPos(zone.to, 1),
        enter({ name, from, node }) {
            const kind = kindOf(name);
            const inside = kind === null ? null : insideOf(node);
            if (kind !== null && inside !== null) {
                known.add(`${kind} ${String(rowAt(text, changes.mapPos(from, 1)))}`);
                for (let at = from; at < inside.from; at++) {
                    begun.set(changes.mapPos(at, 1), changes.mapPos(inside.to, 1, MapMode.TrackAfter));
                }
                signs.add(changes.mapPos(from, 1)).add(changes.mapPos(inside.to, 1));
            }
        },
    });
    const cameWith = (at: number): boolean => {
        let isIn = false;
        changes.iterChangedRanges((_from, _to, from, to) => {
            isIn = isIn || (from <= at && at < to);
        }, true);
        return isIn;
    };
    const found: Unmeant[] = [];
    tree.iterate({
        ...zone,
        enter({ name, from, to, node }) {
            const kind = kindOf(name);
            const inside = kind === null || kind === "code" ? null : insideOf(node);
            const isOurs = own.some((span) => span.from <= from && from < span.to);
            if (inside === null || isOurs) {
                return;
            }
            const isAround = typed !== null && from < typed.at && typed.at < to;
            // Whoever types on behind a sign did not mean the word that stood there already.
            const isGoingOn = isAround && typed.isBehindSign && !typed.isSign && inside.from === typed.at;
            const [open, close] = [{ from, to: inside.from }, { from: inside.to, to }];
            // Text that is put into italics as a whole ends none of them, whatever is in it. In a row of signs it is all the same which one does.
            const end = typed === null ? begun.get(from) : null;
            if (typeof end === "number" && /[^*_~=]/.test(text.slice(inside.to, end)) && cameWith(inside.to)) {
                found.push({ open: close, close, isCut: true });
                return;
            }
            // In a row of signs they may have changed places: bold in italics, or italics in bold.
            if (!isGoingOn && known.has(`${String(kind)} ${String(rowAt(text, from))}`)) {
                return;
            }
            // The asterisks of "(*) mandatory (*)" are none that belong together, nor is one that is still to get its bracket.
            const isBegunNote = isAround && typed.isSign && to === typed.at + 1 && endsOpening(text, inside.to);
            const isFootnote = isBegunNote || isNote(text, open) || isNote(text, close) || isNumbering(text, open, close);
            // Whoever types a word behind a sign means none that happens to stand further behind.
            // Nor one in the middle of a word. Two asterisks there are the end of a syllable in bold.
            const isTypedNow = typed !== null && inside.to <= typed.at && typed.at < to;
            const isInWord = kind !== "strong" && !isTypedNow && /^[\p{L}\p{N}]{2}$/u.test(text.charAt(inside.to - 1) + text.charAt(to));
            const isTaken = isAround && !typed.isSign && (inside.to !== typed.at + 1 || signs.has(inside.to));
            // Behind a backslash that is a character, a path goes on: "D:\\*.*".
            const isInPath = text.charAt(from - 1) === "\\";
            if (isFootnote || isInWord || isTaken || isInPath || endsWord(text, from)) {
                found.push({ open, close, isCut: false });
            }
        },
    });
    // Where text came in, its own signs are the first to become characters. What stood there may be right again then.
    const [others, came] = [found.filter(({ open }) => !cameWith(open.from)), found.filter(({ open }) => cameWith(open.from))];
    return typed === null ? [...came, ...others] : found;
}

/**
 * Whether formatting that ended at a place goes on behind it now: an asterisk
 * further behind ends it in place of the one that did.
 */
export function goesFurther(before: Written, changes: ChangeSet, after: Written, end: number, kind: InlineKind): boolean {
    const skipped = /^[\s*_~=\\`[]*/.exec(after.text.slice(end, end + FAR_ENOUGH))?.[0].length ?? 0;
    const at = end + skipped;
    const was = changes.invertedDesc.mapPos(at, 1);
    return hasFormat(after, { from: at, to: at + 1 }, kind) && !hasFormat(before, { from: was, to: was + 1 }, kind);
}

/**
 * Where signs stand in the middle of a word or a sum, or alone in brackets or
 * quotation marks, one by one. Written without looking behind in a pattern:
 * a browser that cannot do that would not even load the control.
 */
export function signsInside(text: string): readonly number[] {
    return Array.from(text.matchAll(/(?:\\?[*_~=])+/g)).flatMap(({ index, 0: row }) => {
        const end = index + row.length;
        const [front, next] = [text.slice(Math.max(0, index - 2), index), text.slice(end, end + 2)];
        const isWithin =
            (/[\p{L}\p{M}\p{N})\]}%‰€$£°.!?+-]$/u.test(front) && /^[\p{L}\p{N}([{]/u.test(next)) ||
            (/(?:[([{„‚]|(?:^|[\s([{])["'»«›‹“‘])$/.test(front) && /^[)\]}"'“”‘’»«›‹]/.test(next));
        return isWithin ? Array.from(row.matchAll(/[*_~=]/g), (sign) => index + sign.index) : [];
    });
}

/** Whether a character is one of the address of a link, or of its title, that stands behind the text and is not shown. */
function isInAddress({ tree }: Written, at: number): boolean {
    const node = tree.resolveInner(at, 1);
    const link = node.parent;
    const labelEnd = link !== null && /^(?:Link|Image)$/.test(link.name) ? link.getChildren("LinkMark")[1] : undefined;
    return /^(?:URL|LinkTitle)$/.test(node.name) && labelEnd !== undefined && labelEnd.to <= node.from;
}

/**
 * Whether every sign in the middle of a word or in brackets that was a character
 * is still one, and stands where it stood. Those right at a place are left out: somebody is
 * writing there. So are those in the address of a link, which goes along with its text or goes with it.
 */
export function keepsWords(before: Written, changes: ChangeSet, after: Written, at: number): boolean {
    const isCharacterIn = ({ tree }: Written, place: number): boolean => !tree.resolveInner(place, 1).name.endsWith("Mark");
    const isThere = (place: number): boolean => /^[*_~=\\]*$/.test(before.text.slice(Math.min(place, at), Math.max(place, at)));
    return signsInside(before.text)
        .filter((place) => !isThere(place) && !isInAddress(before, place) && isCharacterIn(before, place))
        .every((place) => {
            const there = changes.mapPos(place, 1, MapMode.TrackAfter);
            const isEntity = after.text.startsWith(EQUALS, changes.mapPos(place, -1));
            return there === null ? isEntity : isCharacterIn(after, there);
        });
}

/** So many of them are made characters with one key. */
const MAX_ROUNDS = 12;

/** Whether a character has a backslash in front that no reader sees. */
export function isEscaped({ tree }: Written, at: number): boolean {
    return tree.resolveInner(at, 1).name === "Escape";
}

/** Whether a character that looks like a sign is one of the text, and has no backslash. */
function isCharacter({ tree }: Written, at: number): boolean {
    return !/Mark$|^Escape$|^URL$/.test(tree.resolveInner(at, 1).name);
}

/**
 * Edits of a text, and more of them until there is no formatting in it that
 * nobody means. Null when there is no way.
 */
export function withoutUnmeant(
    before: Written,
    changes: ChangeSet,
    text: string,
    typed: OneTyped | null,
    edits: readonly Edit[],
): readonly Edit[] | null {
    let all = edits;
    for (let round = 0; round < MAX_ROUNDS; round++) {
        const { changes: made, after } = applied(text, all);
        const read = readAs(after);
        const one = typed === null ? null : { ...typed, at: made.mapPos(typed.at, 1) };
        const [first] = unmeantIn(before, changes.compose(made), read, one);
        if (first === undefined) {
            return all;
        }
        const back = made.invertedDesc;
        // With those in front of it that are left over: of two asterisks one alone would stay.
        let open = first.open.from;
        while (after.charAt(open - 1) === after.charAt(first.open.from) && isCharacter(read, open - 1)) {
            open--;
        }
        // The one that begins it, or in an address, where a backslash is read, the one that ends it.
        const more = [{ from: open, to: first.open.to }, first.close]
            .map(({ from, to }) =>
                Array.from({ length: to - from }, (_, index): Edit => {
                    const at = back.mapPos(from + index, 1);
                    return { from: at, to: at, insert: "\\" };
                }),
            )
            .find((signs) => {
                const tried = applied(text, [...all, ...signs]);
                const then = readAs(tried.after);
                return signs.every(({ from }) => !all.some((edit) => edit.from === from) && isEscaped(then, tried.changes.mapPos(from, -1) + 1));
            });
        if (more === undefined) {
            return null;
        }
        all = [...all, ...more];
    }
    return null;
}
