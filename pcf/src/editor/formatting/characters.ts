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
import { ChangeSet } from "@codemirror/state";

import { codeSpan } from "../../domain/paste/escape";
import { applied, hasFormat, insideOf, kindOf } from "./inline";
import type { InlineKind } from "./inline";
import { EQUALS } from "./masks";
import type { Masks } from "./masks";
import { blockAround, endsOpening, endsWord, frontOf, goesFurther, isEscaped, unmeantIn, withoutUnmeant } from "./unmeant";
import type { OneTyped } from "./unmeant";
import { wrappedIn } from "./wrapped";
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
    /** The formatting around it, which goes on behind it. Null when only signs elsewhere got a backslash. */
    readonly kinds: ReadonlySet<InlineKind> | null;
}

const SIGN = /^[*_~=]$/;

/** What stands in front of a sign that may begin something. Behind anything else it is a character, or ends something. */
const BEGINS = /(?:^|[\s([{<„“"'‚‘«»‹›:/|–—])$/;

/** Whether formatting written by hand can begin right behind a text. */
function canBegin(text: string): boolean {
    return BEGINS.test(frontOf(text, text.length)) && !endsWord(text);
}

/** Formatted text around a place. */
interface Around extends Span {
    readonly kind: InlineKind;
    readonly sign: string;
    readonly inside: Span;
}

function formattedAt({ text, tree }: Written, { from: start, to: end }: Span): readonly Around[] {
    const found: Around[] = [];
    tree.iterate({
        from: start,
        to: end,
        enter({ name, from, to, node }) {
            const kind = kindOf(name);
            const inside = kind === null ? null : insideOf(node);
            if (kind !== null && inside !== null) {
                found.push({ kind, from, to, inside, sign: text.charAt(from) });
            }
        },
    });
    return found;
}

/** Whether a character looks like a sign, and is not one of the text. */
function isSignLike(char: string): boolean {
    return SIGN.test(char) || char === "`";
}

/**
 * The formatted text a character is typed into. Not what the sign typed just
 * before made of the word behind it: what goes on there is another word.
 */
function formattedAround({ before, at, masks }: TypedCharacter): readonly Around[] {
    const isGoingOn = masks.typed === at - 1;
    return formattedAt(before, { from: at, to: at })
        .filter(({ inside }) => inside.from <= at && at <= inside.to)
        .filter(({ inside }) => !isGoingOn || inside.from !== at || inside.to === at);
}

/** Formatted text that begins right behind a sign, and code anywhere in the block when it is a backtick. */
function keptBeside({ before, at, char }: TypedCharacter): readonly Around[] {
    const beside = SIGN.test(char) ? formattedAt(before, { from: at, to: at }).filter(({ from }) => from === at) : [];
    const code = char === "`" ? formattedAt(before, blockAround(before, at)).filter(({ kind }) => kind === "code") : [];
    return [...beside, ...code];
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

/** How the text with the character came out of the one without it. */
function typing({ before, at, char }: TypedCharacter): ChangeSet {
    return ChangeSet.of({ from: at, insert: char }, before.text.length);
}

function oneTyped({ at, char, masks }: TypedCharacter): OneTyped {
    return { at, isSign: isSignLike(char), isBehindSign: masks.typed === at - 1 };
}

/** Whether formatting comes out of a character that nobody means. */
function isMisread(typed: TypedCharacter): boolean {
    return unmeantIn(typed.before, typing(typed), typed.after, oneTyped(typed)).length > 0;
}

/** Whether the formatted text next to a character is still what it was. */
function isBesideKept(typed: TypedCharacter, changes: ChangeSet, now: Written): boolean {
    const place = (at: number, side: -1 | 1): number => changes.mapPos(at < typed.at || (at === typed.at && side < 0) ? at : at + 1, side);
    return keptBeside(typed).every(({ kind, from, inside }) => {
        const [start, end] = [place(from, 1), place(inside.to, inside.to < typed.at ? -1 : 1)];
        return kind === "code"
            ? formattedAt(now, { from: start, to: end }).some((one) => one.kind === kind && one.from === start && one.inside.to === end)
            : hasFormat(now, { from: place(inside.from, 1), to: end }, kind);
    });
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
        maskedBy(correction, changes).every((at) => isEscaped(now, at)) &&
        around.every(
            ({ kind, inside, to }) =>
                hasFormat(now, { from: changes.mapPos(inside.from, -1), to: changes.mapPos(inside.to + 1, 1) }, kind) &&
                !goesFurther(typed.before, typing(typed).compose(changes), now, changes.mapPos(to + 1, 1), kind),
        ) &&
        isBesideKept(typed, changes, now)
    );
}

/** A correction with no formatting left behind it that nobody means, or null when it does not hold. */
function meant(typed: TypedCharacter, around: readonly Around[], correction: Correction, shown: number): Correction | null {
    const all = withoutUnmeant(typed.before, typing(typed), typed.after.text, oneTyped(typed), correction);
    return all !== null && holds(typed, around, all, shown) ? all : null;
}

/** Signs of one kind in a row that format nothing. */
interface Row {
    /** Where it starts, with a backslash there may be. */
    readonly from: number;
    readonly length: number;
    /** Where the backslashes are that this editor wrote in front of some of them. */
    readonly masks: readonly number[];
}

function rowInFront({ text, tree }: Written, sign: string, to: number, { at: masks }: Masks): Row {
    const found: number[] = [];
    let from = to;
    let length = 0;
    for (; text.charAt(from - 1) === sign; length++) {
        if (masks.includes(from - 1)) {
            found.unshift(from - 2);
            from -= 2;
        } else if (tree.resolveInner(from - 1, 1).name.endsWith("Mark")) {
            break;
        } else {
            from--;
        }
    }
    return { from, length, masks: found };
}

/** Signs that began something by hand, and those that end it as far as they are there already. */
interface Begun {
    /** The backslashes in front of them. */
    readonly masks: readonly number[];
    /** How many signs there are in front. */
    readonly length: number;
    /** How many more it takes behind. */
    readonly missing: number;
}

/** What a sign at a place would end, or help to end, that was begun by hand further in front on the line. */
export function begunInFront(written: Written, char: string, at: number, masks: Masks): Begun | null {
    const { text } = written;
    const behind = rowInFront(written, char, at, masks);
    const line = lineAround(text, at);
    if (endsOpening(text.slice(line.from, behind.from), behind.from - line.from)) {
        return null;
    }
    for (let to = behind.from; to > line.from; to--) {
        const front = rowInFront(written, char, to, masks);
        // One without any backslash is a sign already, or none that this editor knows of.
        const isOurs = front.masks.length + behind.masks.length > 0 && front.length > behind.length;
        if (isOurs && canBegin(text.slice(line.from, front.from)) && /[^\s)\]}]/.test(text.charAt(to))) {
            return { masks: [...front.masks, ...behind.masks], length: front.length, missing: front.length - behind.length };
        }
        // The whole row, and not the first part of one.
        to = Math.min(to, front.from + 1);
    }
    return null;
}

/** What a sign ends that was begun by hand: just as many signs, written as characters because nothing had ended them yet. */
function endingWhatBegan(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { before, char, at, masks } = typed;
    const begun = begunInFront(before, char, at, masks);
    if (begun?.missing !== 1) {
        return null;
    }
    const [first = 0] = begun.masks;
    // In code every backslash is read.
    const inCode = char === "`" ? masks.at.filter((place) => place > first && place < at).map((place) => place - 1) : [];
    const signs = new Set([...begun.masks, ...inCode]);
    const correction = [...signs].map((from): Edit => ({ from, to: from + 1, insert: "" }));
    return meant(typed, around, correction, signsShown(before) - 2 * begun.length + 1);
}

/** Three backticks at the start of a line begin a block of code, whatever is behind them. */
function beginningBlock({ before, char, at, masks }: TypedCharacter): Correction | null {
    const row = rowInFront(before, char, at, masks);
    const isBlock = char === "`" && row.length === 2 && before.text.slice(lineAround(before.text, at).from, row.from).trim() === "";
    return isBlock && row.masks.length > 0 ? row.masks.map((from) => ({ from, to: from + 1, insert: "" })) : null;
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
    return visible.length > 0 ? meant(typed, around, correction, signsShown(after)) : null;
}

/** Signs right in front of what is typed that begin something, but nothing ends it yet. */
function withoutEnd(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text } = typed.before;
    const signs: Edit[] = [];
    for (let at = typed.at; SIGN.test(text.charAt(at - 1)) && !around.some(({ inside }) => inside.from === at); at--) {
        signs.unshift({ from: at - 1, to: at - 1, insert: "\\" });
    }
    const shown = signsShown(typed.before);
    return signs.length > 0 && !holds(typed, around, [], shown) ? meant(typed, around, signs, shown) : null;
}

/** Whether a text has formatting that another one had not, right in front of a character. */
function endsSomething({ tree }: Written, at: number): boolean {
    return tree.resolveInner(at, 1).name.endsWith("Mark");
}

/**
 * The asterisk or underscore typed just before ended something begun by hand,
 * and now the word goes on behind it: "*Pflicht für Kolleg*i". So it ended
 * nothing. Two asterisks did: "**Muster**firma" is half a word in bold.
 */
function goingOnBehind(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { before, after, char, at, masks } = typed;
    const { text, tree } = before;
    const { name, parent: whole } = tree.resolveInner(at - 1, 1);
    const isEnd = masks.typed === at - 1 && name === "EmphasisMark" && whole !== null && whole.from < at - 1;
    const sign = text.charAt(at - 1);
    // Those of a button stand behind the caret, so all of these were written by hand.
    const typedRow = /(?:\*+|_+)$/.exec(text.slice(0, at))?.[0].length ?? 0;
    const isInAddress = after.tree.resolveInner(at - 1, 1).name === "URL";
    if (!isEnd || !(isInAddress || /[\p{L}\p{N}]/u.test(char)) || !(isInAddress || /[\p{L}\p{M}\p{N}]$/u.test(text.slice(0, at - typedRow)))) {
        return null;
    }
    if (sign === "*" && typedRow > 1 && !isInAddress) {
        return null;
    }
    // Of several signs in a row the last one was written by hand, inside of what a button had put there.
    const row = /^\*+/.exec(text.slice(whole.from))?.[0].length ?? 1;
    const end = { from: at - 1, to: at - 1, insert: "\\" };
    const start = { from: whole.from + row - 1, to: whole.from + row - 1, insert: "\\" };
    const outer = around.filter(({ kind, from }) => kind !== "emphasis" || from < whole.from - row || from >= whole.from + row);
    // Between letters an underscore is a character anyway, and so is any sign in an address.
    const ways = sign === "_" || isInAddress ? [[]] : [[end], [start, end]];
    return (
        ways.find((way) => {
            const { changes, after: written } = applied(after.text, way);
            const now = readAs(written);
            return !endsSomething(now, changes.mapPos(at - 1, 1)) && holds(typed, outer, way, signsShown(before) + 2 * typedRow);
        }) ?? null
    );
}

/**
 * Signs in front of a blank or a comma that end what was begun by hand, though
 * they could not as long as other signs stood right behind them.
 */
function endedInFront({ before, char, at, masks, ...rest }: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text } = before;
    const sign = text.charAt(at - 1);
    if (!SIGN.test(sign) || /[\p{L}\p{N}]/u.test(char) || around.some(({ inside }) => inside.to === at)) {
        return null;
    }
    const last = masks.at.includes(at - 1) ? [at - 2] : [];
    const begun = begunInFront(before, sign, last[0] ?? at - 1, masks);
    if (begun?.missing !== 1) {
        return null;
    }
    const correction = [...begun.masks, ...last].map((from): Edit => ({ from, to: from + 1, insert: "" }));
    return meant({ before, char, at, masks, ...rest }, around, correction, signsShown(before) - 2 * begun.length);
}

/** An equals sign written as a reference, once something stands behind it and it can be written as what it is. */
function plainEquals(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text } = typed.before;
    const signs: Edit[] = [];
    for (let at = typed.at; text.slice(0, at).endsWith(EQUALS); at -= EQUALS.length) {
        signs.unshift({ from: at - EQUALS.length, to: at, insert: "=" });
    }
    const correction = signs.length < 2 ? signs : signs.map((edit) => ({ ...edit, insert: "\\=" }));
    return signs.length > 0 ? meant(typed, around, correction, signsShown(typed.before)) : null;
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
 * Signs in the middle of words in the block around a place, with a backslash in
 * front. They are characters without one too, until a sign that a button writes
 * further behind takes one of them for its other half.
 */
export function signsInWords(written: Written, at: number): readonly Edit[] {
    const { text, tree } = written;
    const block = blockAround(written, at);
    const signs = Array.from(text.slice(block.from, block.to).matchAll(/[*~=]/g), ({ index }) => block.from + index);
    const free = signs
        .filter((sign) => !/Mark$|^Escape$/.test(tree.resolveInner(sign, 1).name) && endsWord(text, sign))
        .map((sign): Edit => ({ from: sign, to: sign, insert: "\\" }));
    const { changes, after } = applied(text, free);
    const now = readAs(after);
    return maskedBy(free, changes).every((sign) => isEscaped(now, sign)) ? free : [];
}

/** What has to be corrected in the signs around a character so that it is one, or null when there is nothing. */
function correctionFor(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { char, at } = typed;
    if (isSignLike(char)) {
        return beginningBlock(typed) ?? endingWhatBegan(typed, around);
    }
    if (char === "\\") {
        // In front of a sign that begins or ends formatting it would make a character of that.
        const isAtSign = wrappedIn(typed.before, { from: at, to: at }).some(({ from, inside }) => from === at || inside.to === at);
        return isAtSign ? [{ from: at, to: at, insert: "\\" }] : null;
    }
    return goingOnBehind(typed, around) ?? endedInFront(typed, around) ?? withoutEnd(typed, around) ?? plainEquals(typed, around);
}

/** Another way to write the character itself or signs elsewhere, or null when all can stay as it is. */
function otherWay(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { before, after, char, at, masks } = typed;
    const shown = signsShown(before);
    const misread = isMisread(typed);
    if (!isSignLike(char)) {
        // The word behind the sign typed just before may have been formatted by it for a moment.
        const row = masks.typed === at - 1 ? (/([*_~=])\1*$/.exec(before.text.slice(0, at))?.[0].length ?? 0) : 0;
        return misread ? meant(typed, around, [], shown + 2 * row) : null;
    }
    const isKept = isBesideKept(typed, ChangeSet.empty(after.text.length), after);
    if (!misread && isKept && (!around.some(({ sign }) => sign === char) || holds(typed, around, [], shown))) {
        // It is none of the signs around it, or ends something written by hand.
        return null;
    }
    const isEnd = endsSomething(after, at);
    if (!misread && !isEnd && canBegin(before.text.slice(0, at)) && holds(typed, around, [], shown + 1)) {
        return null;
    }
    const ways: readonly Correction[] = [
        [{ from: at, to: at, insert: "\\" }],
        ...(char === "=" ? [[{ from: at, to: at + 1, insert: EQUALS }]] : []),
        ...behindFormatted(typed, around),
        [],
    ];
    for (const way of ways) {
        const correction = meant(typed, around, way, shown + 1);
        if (correction !== null && correction.length > 0) {
            return correction;
        }
    }
    return null;
}

/**
 * A sign typed with a formatting that was chosen for what comes next. It begins
 * something, so it ends nothing, and the text behind the caret is none of it.
 * Null when it can stay as it is.
 */
export function signWaiting(typed: TypedCharacter): AsCharacter | null {
    const { before, after, char, at, masks } = typed;
    const around = formattedAround(typed);
    if (around.some(({ kind }) => kind === "code")) {
        return null;
    }
    const isTaken = formattedAt(after, { from: at, to: at + 1 }).some(({ from, inside }) => from <= at && at < inside.from);
    const isKept = isBesideKept(typed, ChangeSet.empty(after.text.length), after);
    if (!isTaken && isKept) {
        return null;
    }
    // With those typed right before.
    const row = rowInFront(before, char, at, masks);
    const signs = Array.from({ length: row.length - row.masks.length + 1 }, (_, index): Edit => {
        const from = at - index;
        return { from, to: from, insert: "\\" };
    });
    return corrected(typed, around, row.masks.length === 0 ? signs : signs.slice(0, 1));
}

/** The text with a correction made. */
function corrected({ after, at }: TypedCharacter, around: readonly Around[], correction: Correction): AsCharacter {
    const { changes } = applied(after.text, correction);
    const last = correction[correction.length - 1];
    // It stands where it was typed, unless it was put behind everything around it.
    const isMoved = correction.some(({ from, to, insert }) => from === at && to === at + 1 && insert === "");
    const caret = isMoved && last !== undefined ? changes.mapPos(last.to, 1) : changes.mapPos(at + 1, -1);
    const isElsewhere = correction.every(({ from, to, insert }) => insert.startsWith("\\") && (to < at || from > at + 1));
    return { changes, caret, masked: maskedBy(correction, changes), kinds: isElsewhere ? null : new Set(around.map(({ kind }) => kind)) };
}

/**
 * What the signs typed just before were, now that something stands behind them:
 * characters, because the word goes on, or the end of something. Null when they
 * are as they should be.
 */
export function settledInFront(typed: TypedCharacter): AsCharacter | null {
    const around = formattedAround(typed);
    const correction = goingOnBehind(typed, around) ?? (/\s/.test(typed.char) ? endedInFront(typed, around) : null);
    return correction === null ? null : corrected(typed, around, correction);
}

/** How a character that is typed is written so that it is one, or null when it is as it is typed. */
export function asCharacter(typed: TypedCharacter): AsCharacter | null {
    const around = formattedAround(typed);
    const code = around.find(({ kind }) => kind === "code");
    if (/\s/.test(typed.char)) {
        const isPlain = around.length === 0;
        const correction =
            code === undefined
                ? ((isPlain ? withoutVisible(typed, around) : null) ?? endedInFront(typed, around) ?? (isPlain ? otherWay(typed, around) : null))
                : null;
        return correction === null ? null : corrected(typed, around, correction);
    }
    const correction =
        code === undefined
            ? (withoutVisible(typed, around) ?? correctionFor(typed, around) ?? otherWay(typed, around))
            : aroundCode(typed, code);
    return correction === null ? null : corrected(typed, around, correction);
}
