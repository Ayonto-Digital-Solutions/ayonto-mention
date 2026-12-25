/**
 * Characters that are typed and look like the signs of formatting: the asterisk
 * of "Kolleg*innen" in bold text, a backslash at the end of it, a backtick in
 * code. Read as a sign, such a character ends the formatting or stands somewhere
 * else than it was typed. So it is written as a character.
 *
 * In text that is not formatted the second one is, of two in the middle of
 * words: "Kolleg*innen und Freund*innen" is no word in italics.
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
import { lineAround, readAs, signsShown } from "./written";
import type { Edit, Span, Written } from "./written";

/** A character that is typed, and the text without it and with it. */
export interface TypedCharacter {
    readonly before: Written;
    readonly after: Written;
    readonly char: string;
    /** Where it stands. */
    readonly at: number;
}

/** What to change in the text with the character in it. */
type Correction = readonly Edit[];

/** The text with the character written as one, and where the caret stands behind it. */
export interface AsCharacter {
    readonly changes: ChangeSet;
    readonly caret: number;
}

const SIGN = /^[*_~=]$/;

/** What a sign stands behind when it may begin something. Behind anything else it is a character, or ends something. */
const BEGINS = /(?:^|[\s([{<„“"'‚‘«»‹›])$/;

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

/** Whether a correction leaves everything formatted that was, and shows a reader no more signs than so many. */
function holds(typed: TypedCharacter, around: readonly Around[], correction: Correction, shown: number): boolean {
    const { changes, after } = applied(typed.after.text, correction);
    const now = readAs(after);
    return (
        signsShown(now) <= shown &&
        around.every(({ kind, inside }) =>
            hasFormat(now, { from: changes.mapPos(inside.from, -1), to: changes.mapPos(inside.to + 1, 1) }, kind),
        )
    );
}

/** Where signs of one kind that are written as characters stand in a row, up to a place. */
function writtenOut(text: string, sign: string, to: number): readonly number[] {
    const places: number[] = [];
    for (let at = to; text.slice(at - 2, at) === `\\${sign}` && text.charAt(at - 3) !== "\\"; at -= 2) {
        places.unshift(at - 2);
    }
    return places;
}

/**
 * What a sign ends that was begun by hand: just as many signs further in front
 * on the line, written as characters because nothing had ended them yet.
 */
function endingWhatBegan(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { text } = typed.before;
    const behind = writtenOut(text, typed.char, typed.at);
    const line = lineAround(text, typed.at);
    for (let to = behind[0] ?? typed.at; to > line.from; to--) {
        const front = writtenOut(text, typed.char, to);
        const first = front[0] ?? to;
        const isWholeRow = front.length === behind.length + 1 && writtenOut(text, typed.char, to + 2).length === 0;
        if (isWholeRow && BEGINS.test(text.slice(line.from, first)) && /\S/.test(text.charAt(to))) {
            const signs = [...front, ...behind];
            const correction = signs.map((from): Edit => ({ from, to: from + 1, insert: "" }));
            return holds(typed, around, correction, signsShown(typed.before) - signs.length) ? correction : null;
        }
    }
    return null;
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
 * An equals sign in front of those that end highlighted text. The parser reads
 * all of them as one row, whether there is a backslash or not.
 */
const EQUALS = "&#61;";

/** The same, once something stands behind it and it can be written as what it is. */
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

/** Where a character starts that is written with more than one, or null when none like that ends at a place. */
export function startOfWritten({ text, tree }: Written, end: number): number | null {
    const { name, from, to } = tree.resolveInner(end, -1);
    const isOne = to === end && (name === "Escape" || (name === "Entity" && text.slice(from, to) === EQUALS));
    return isOne ? from : null;
}

/**
 * Whether a sign that is typed makes formatting that starts behind a letter.
 * By hand nobody starts any there, and there is the button for who wants to.
 */
function isInWords({ after, at }: TypedCharacter): boolean {
    const { name, parent } = after.tree.resolveInner(at, 1);
    const isSign = name.endsWith("Mark") && parent !== null && kindOf(parent.name) !== null;
    return isSign && /[\p{L}\p{M}\p{N}]$/u.test(after.text.slice(0, parent.from).replace(/[*_~=]+$/, ""));
}

/** What has to be corrected in the signs around a character so that it is one, or null when there is nothing. */
function correctionFor(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { char, at } = typed;
    const code = around.find(({ kind }) => kind === "code");
    if (code !== undefined) {
        return aroundCode(typed, code);
    }
    if (char === "\\") {
        // In front of the sign that ends the formatting it would make a character of that.
        return around.some(({ inside }) => inside.to === at) ? [{ from: at, to: at, insert: "\\" }] : null;
    }
    return SIGN.test(char) ? null : (withoutEnd(typed, around) ?? plainEquals(typed, around));
}

/** Another way to write the character itself, or null when it can stay as it is. */
function otherWay(typed: TypedCharacter, around: readonly Around[]): Correction | null {
    const { before, char, at } = typed;
    const shown = signsShown(before);
    if (!isInWords(typed) && (!around.some(({ sign }) => sign === char) || holds(typed, around, [], shown))) {
        // It is none of the signs around it, or ends something written by hand.
        return null;
    }
    const isBeginning = BEGINS.test(before.text.slice(0, at).replace(/(?:\\?[*_~=])+$/, ""));
    if (isBeginning && holds(typed, around, [], shown + 1)) {
        return null;
    }
    const here = { from: at, to: at + 1 };
    const ways: readonly Correction[] = [
        [{ ...here, insert: `\\${char}` }],
        ...(char === "=" ? [[{ ...here, insert: EQUALS }]] : []),
        ...behindFormatted(typed, around),
    ];
    return ways.find((way) => holds(typed, around, way, shown + 1)) ?? null;
}

/** How a character typed into formatted text is written so that it is one, or null when it is as it is typed. */
export function asCharacter(typed: TypedCharacter): AsCharacter | null {
    const { before, after, char, at } = typed;
    const around = formattedAround(before, at);
    if (/\s/.test(char) || (around.length === 0 && !SIGN.test(char))) {
        return null;
    }
    const begun = SIGN.test(char) ? endingWhatBegan(typed, around) : null;
    const correction = begun ?? correctionFor(typed, around);
    if (correction !== null) {
        const { changes } = applied(after.text, correction);
        return { changes, caret: changes.mapPos(at + 1, -1) };
    }
    const way = SIGN.test(char) ? otherWay(typed, around) : null;
    const last = way?.[way.length - 1];
    if (way === null || last === undefined) {
        return null;
    }
    const { changes } = applied(after.text, way);
    return { changes, caret: changes.mapPos(last.to, 1) };
}
