/**
 * Characters that are typed and look like the signs of formatting: the asterisk
 * of "Kolleg*innen" in bold text, a backslash at the end of it, a backtick in
 * code. Read as a sign, such a character ends the formatting or stands somewhere
 * else than it was typed. So it is written as a character.
 *
 * By hand, formatting begins and ends where words do. An asterisk in the middle
 * of one is none, in text that is not formatted either: "Kolleg*innen und
 * Freund*innen" are no words in italics, nor is "*Pflicht für Kolleg*innen".
 *
 * Formatting written by hand inside of formatted text still works. An asterisk
 * behind a blank or a bracket may begin some. Until something ends it, it is
 * written as a character too, because it would break the formatting around it.
 * With the sign that ends it, both are signs.
 */
import type { ChangeSet } from "@codemirror/state";

import { codeSpan } from "../../domain/paste/escape";
import { applied, hasFormat, insideOf, kindOf } from "./inline";
import type { InlineKind } from "./inline";
import { EQUALS } from "./masks";
import type { Masks } from "./masks";
import { lineAround, readAs, signsShown } from "./written";
import type { Edit, Span, Written } from "./written";

/** A character that is typed, and the text without it and with it. */
export interface TypedCharacter {
    readonly before: Written;
    readonly after: Written;
    readonly char: string;
    /** Where it stands. */
    readonly at: number;
    /** The backslashes that may go again, in the text without it. */
    readonly masks: Masks;
}

/** What to change in the text with the character in it. */
type Correction = readonly Edit[];

/** The text with the character written as one. */
export interface AsCharacter {
    readonly changes: ChangeSet;
    /** Where the caret stands behind the character. */
    readonly caret: number;
    /** The characters that got a backslash. */
    readonly masked: readonly number[];
    /** The formatting around it, which goes on behind it. */
    readonly kinds: ReadonlySet<InlineKind>;
}

const SIGN = /^[*_~=]$/;

/** What stands in front of a sign that may begin something. Behind anything else it is a character, or ends something. */
const BEGINS = /(?:^|[\s([{<„“"'‚‘«»‹›:/|–—])$/;

/** The end of a word, a number or a sum, with the quotation mark or bracket behind it. */
const WORD = /(?:[\p{L}\p{M}\p{N})\]}%‰€$£°.!?+-]|[^\s([{<„“"'‚‘«»‹›]["'“”‘’«»‹›])$/u;

const OPENING = /[([{„‚]$/;

const TRAILING_SIGNS = /(?:\\?[*_~=])+$/;

/** Whether a text ends in something that nobody begins formatting right behind by hand. */
export function endsWord(text: string): boolean {
    return WORD.test(text.replace(TRAILING_SIGNS, ""));
}

/** Whether formatting written by hand can begin right behind a text. */
function canBegin(text: string): boolean {
    const front = text.replace(TRAILING_SIGNS, "");
    return BEGINS.test(front) && !WORD.test(front);
}

/** Formatted text around a place. */
interface Around extends Span {
    readonly kind: InlineKind;
    readonly sign: string;
    readonly inside: Span;
}

function formattedAround({ text, tree }: Written, at: number): readonly Around[] {
    const found: Around[] = [];
    tree.iterate({
        from: at,
        to: at,
        enter({ name, from, to, node }) {
            const kind = kindOf(name);
            const inside = kind === null ? null : insideOf(node);
            if (kind !== null && inside !== null && inside.from <= at && at <= inside.to) {
                found.push({ kind, from, to, inside, sign: text.charAt(from) });
            }
        },
    });
    return found;
}

/** Signs around code that fit what is in it now: longer than any row of backticks, and set apart from one at an end. */
function aroundCode({ before, after, char, at }: TypedCharacter, { from, to, inside }: Around): Correction | null {
    // A blank at either end belongs to the signs, unless something is typed on the far side of it.
    const written = before.text.slice(inside.from, inside.to);
    const isPadded = /^ [^]*` $|^ `[^]* $/.test(written) && inside.from < at && at < inside.to;
    if (char !== "`" && !isPadded) {
        return null;
    }
    const start = inside.from + (isPadded ? 1 : 0);
    const end = inside.to + 1 - (isPadded ? 1 : 0);
    const code = after.text.slice(start, end);
    const fresh = codeSpan(code, false);
    const width = (fresh.length - code.length) / 2;
    return [
        { from, to: start, insert: fresh.slice(0, width) },
        { from: end, to: to + 1, insert: fresh.slice(-width) },
    ];
}

/** Where the characters are that a correction puts a backslash in front of. */
function maskedBy(correction: Correction, changes: ChangeSet): readonly number[] {
    return correction.filter(({ insert }) => insert.startsWith("\\")).map(({ from }) => changes.mapPos(from, -1) + 1);
}

/**
 * Whether a correction leaves everything formatted that was, and shows a reader
 * no more signs than so many. A backslash it writes must be one that nobody
 * sees: in an address or in code it is a character of its own.
 */
function holds(typed: TypedCharacter, around: readonly Around[], correction: Correction, shown: number): boolean {
    const { changes, after } = applied(typed.after.text, correction);
    const now = readAs(after);
    return (
        signsShown(now) <= shown &&
        maskedBy(correction, changes).every((at) => now.tree.resolveInner(at, 1).name === "Escape") &&
        around.every(({ kind, inside }) =>
            hasFormat(now, { from: changes.mapPos(inside.from, -1), to: changes.mapPos(inside.to + 1, 1) }, kind),
        )
    );
}

/** Where signs of one kind stand in a row up to a place that this editor made characters of. */
function maskedInFront(text: string, sign: string, to: number, { at: masks }: Masks): readonly number[] {
    const places: number[] = [];
    for (let at = to - 1; text.charAt(at) === sign && masks.includes(at); at -= 2) {
        places.unshift(at - 1);
    }
    return places;
}

/** Signs that began something by hand, and as many of those that end it as there are already. */
interface Begun {
    readonly front: readonly number[];
    readonly behind: readonly number[];
}

/** What a sign at a place would end, or help to end, that was begun by hand further in front on the line. */
export function begunInFront(text: string, char: string, at: number, masks: Masks): Begun | null {
    const behind = maskedInFront(text, char, at, masks);
    const line = lineAround(text, at);
    if (OPENING.test(text.slice(line.from, behind[0] ?? at))) {
        return null;
    }
    for (let to = behind[0] ?? at; to > line.from; to--) {
        const front = maskedInFront(text, char, to, masks);
        const [first] = front;
        // A whole row, and not the first part of one.
        if (first === undefined || front.length <= behind.length || maskedInFront(text, char, to + 2, masks).length > 0) {
            continue;
        }
        if (canBegin(text.slice(line.from, first)) && /[^\s)\]}]/.test(text.charAt(to))) {
            return { front, behind };
        }
    }
    return null;
}

/** What a sign ends that was begun by hand: just as many signs, written as characters because nothing had ended them yet. */
function endingWhatBegan(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { front, behind } = begunInFront(typed.before.text, typed.char, typed.at, typed.masks) ?? { front: [], behind: [] };
    if (front.length !== behind.length + 1) {
        return null;
    }
    const signs = [...front, ...behind];
    const correction = signs.map((from): Edit => ({ from, to: from + 1, insert: "" }));
    return holds(typed, around, correction, signsShown(typed.before) - signs.length) ? correction : null;
}

/**
 * Backslashes of this editor that would be read themselves with the character
 * in the text, because it ends code or an address goes on with it.
 */
function withoutVisible(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { after, at, masks } = typed;
    const visible = masks.at
        .map((place) => (place >= at ? place : place - 1))
        .filter((place) => after.text.charAt(place) === "\\" && after.tree.resolveInner(place, 1).name !== "Escape");
    const correction = visible.map((from): Edit => ({ from, to: from + 1, insert: "" }));
    return visible.length > 0 && holds(typed, around, correction, signsShown(after)) ? correction : null;
}

/** Signs right in front of what is typed that begin something, but nothing ends it yet. */
function withoutEnd(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text } = typed.before;
    const signs: Edit[] = [];
    for (let at = typed.at; SIGN.test(text.charAt(at - 1)) && !around.some(({ inside }) => inside.from === at); at--) {
        signs.unshift({ from: at - 1, to: at - 1, insert: "\\" });
    }
    const shown = signsShown(typed.before);
    return signs.length > 0 && !holds(typed, around, [], shown) && holds(typed, around, signs, shown) ? signs : null;
}

/**
 * The asterisk typed just before ended something begun by hand, and now the
 * word goes on behind it: "*Pflicht für Kolleg*i". So it ended nothing.
 */
function goingOnBehind({ before, char, at, ...rest }: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text, tree } = before;
    const { name, parent } = tree.resolveInner(at - 1, 1);
    const isEnd = rest.masks.typed === at - 1 && name === "EmphasisMark" && parent !== null && parent.from < at - 1;
    if (!isEnd || !/[\p{L}\p{N}]/u.test(char) || !/[\p{L}\p{M}\p{N}]$/u.test(text.slice(0, at - 1))) {
        return null;
    }
    const typed = { before, char, at, ...rest };
    // Of several signs in a row the last one was written by hand, inside of what a button had put there.
    const row = /^\*+/.exec(text.slice(parent.from))?.[0].length ?? 1;
    const end = { from: at - 1, to: at - 1, insert: "\\" };
    const start = { from: parent.from + row - 1, to: parent.from + row - 1, insert: "\\" };
    const outer = around.filter(({ kind, from }) => kind !== "emphasis" || from < parent.from - row || from >= parent.from + row);
    return [[end], [start, end]].find((way) => holds(typed, outer, way, signsShown(before) + 2)) ?? null;
}

/** An equals sign written as a reference, once something stands behind it and it can be written as what it is. */
function plainEquals(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text } = typed.before;
    const signs: Edit[] = [];
    for (let at = typed.at; text.slice(0, at).endsWith(EQUALS); at -= EQUALS.length) {
        signs.unshift({ from: at - EQUALS.length, to: at, insert: "=" });
    }
    const correction = signs.length < 2 ? signs : signs.map((edit) => ({ ...edit, insert: "\\=" }));
    return signs.length > 0 && holds(typed, around, correction, signsShown(typed.before)) ? correction : null;
}

/**
 * A character behind the formatted text it was typed at the end of. In front of
 * a letter there is no other way: the signs cannot end between a character like
 * this and a letter.
 */
function behindFormatted({ char, at }: TypedCharacter, around: readonly Around[]): readonly Correction[] {
    let end = at;
    for (const { inside, to } of [...around].reverse()) {
        end = inside.to === end ? to : end;
    }
    return end === at
        ? []
        : ["\\=", EQUALS].map((way) => [
              { from: at, to: at + 1, insert: "" },
              { from: end + 1, to: end + 1, insert: char === "=" ? way : `\\${char}` },
          ]);
}

/** Where a character starts that is written with a backslash, or null when none like that ends at a place. */
export function startOfWritten({ tree }: Written, end: number): number | null {
    const { name, from, to } = tree.resolveInner(end, -1);
    return to === end && name === "Escape" ? from : null;
}

/**
 * Whether a sign that is typed makes formatting nobody means: one that begins
 * in the middle of a word or behind a sum, or ends right behind a bracket that
 * opens. The asterisks of "(*) mandatory (*)" are none that belong together.
 */
function isMisread({ after, at }: TypedCharacter, around: readonly Around[]): boolean {
    const isBehindOpening = OPENING.test(after.text.slice(0, at).replace(TRAILING_SIGNS, ""));
    let isOne = false;
    after.tree.iterate({
        from: at,
        to: at + 1,
        enter({ name, from, to }) {
            const kind = kindOf(name);
            const isNew = !around.some((one) => one.kind === kind && one.from === from);
            const isWrong = endsWord(after.text.slice(0, from)) || (isBehindOpening && from < at && to === at + 1);
            isOne ||= kind !== null && kind !== "code" && from <= at && to > at && isNew && isWrong;
        },
    });
    return isOne;
}

/**
 * Signs in the middle of words in the block around a place, with a backslash in
 * front. They are characters without one too, until a sign that a button writes
 * further behind takes one of them for its other half.
 */
export function signsInWords(written: Written, at: number): readonly Edit[] {
    const { text, tree } = written;
    let block = tree.resolveInner(at, -1);
    while (block.parent?.parent && !/^(?:Paragraph|Task|TableCell|.*Heading\d)$/.test(block.name)) {
        block = block.parent;
    }
    const signs = Array.from(text.slice(block.from, block.to).matchAll(/[*~=]/g), ({ index }) => block.from + index);
    const free = signs
        .filter((sign) => !/Mark$|^Escape$/.test(tree.resolveInner(sign, 1).name) && endsWord(text.slice(block.from, sign)))
        .map((sign): Edit => ({ from: sign, to: sign, insert: "\\" }));
    const { changes, after } = applied(text, free);
    const now = readAs(after);
    return maskedBy(free, changes).every((sign) => now.tree.resolveInner(sign, 1).name === "Escape") ? free : [];
}

/** What has to be corrected in the signs around a character so that it is one, or null when there is nothing. */
function correctionFor(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { char, at } = typed;
    if (SIGN.test(char)) {
        return endingWhatBegan(typed, around);
    }
    if (char === "\\") {
        // In front of the sign that ends the formatting it would make a character of that.
        return around.some(({ inside }) => inside.to === at) ? [{ from: at, to: at, insert: "\\" }] : null;
    }
    return goingOnBehind(typed, around) ?? withoutEnd(typed, around) ?? plainEquals(typed, around);
}

/** Another way to write the character itself, or null when it can stay as it is. */
function otherWay(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { before, char, at } = typed;
    const shown = signsShown(before);
    if (!isMisread(typed, around) && (!around.some(({ sign }) => sign === char) || holds(typed, around, [], shown))) {
        // It is none of the signs around it, or ends something written by hand.
        return null;
    }
    const isEnd = typed.after.tree.resolveInner(at, 1).name.endsWith("Mark");
    if (!isEnd && canBegin(before.text.slice(0, at)) && holds(typed, around, [], shown + 1)) {
        return null;
    }
    const ways: readonly Correction[] = [
        [{ from: at, to: at, insert: "\\" }],
        ...(char === "=" ? [[{ from: at, to: at + 1, insert: EQUALS }]] : []),
        ...behindFormatted(typed, around),
    ];
    return ways.find((way) => holds(typed, around, way, shown + 1)) ?? null;
}

/**
 * The text with the asterisk typed just before written as a character, because
 * the word goes on behind it. Null when it is none, or ends something.
 */
export function wordGoingOn(typed: TypedCharacter): AsCharacter | null {
    const around = formattedAround(typed.before, typed.at);
    const correction = goingOnBehind(typed, around);
    if (correction === null) {
        return null;
    }
    const { changes } = applied(typed.after.text, correction);
    const kinds = new Set(around.map(({ kind }) => kind));
    return { changes, caret: changes.mapPos(typed.at + 1, -1), masked: maskedBy(correction, changes), kinds };
}

/** How a character that is typed is written so that it is one, or null when it is as it is typed. */
export function asCharacter(typed: TypedCharacter): AsCharacter | null {
    const { before, after, char, at } = typed;
    if (/\s/.test(char)) {
        return null;
    }
    const around = formattedAround(before, at);
    const kinds = new Set(around.map(({ kind }) => kind));
    const code = around.find(({ kind }) => kind === "code");
    const correction = code === undefined ? (withoutVisible(typed, around) ?? correctionFor(typed, around)) : aroundCode(typed, code);
    if (correction !== null) {
        const { changes } = applied(after.text, correction);
        return { changes, caret: changes.mapPos(at + 1, -1), masked: maskedBy(correction, changes), kinds };
    }
    const way = code === undefined && SIGN.test(char) ? otherWay(typed, around) : null;
    const last = way?.[way.length - 1];
    if (way === null || last === undefined) {
        return null;
    }
    const { changes } = applied(after.text, way);
    return { changes, caret: changes.mapPos(Math.max(last.to, at + 1), 1), masked: maskedBy(way, changes), kinds };
}
