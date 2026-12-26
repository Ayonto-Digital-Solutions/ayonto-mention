/**
 * Typing with a formatting that was chosen before there was anything to format.
 *
 * A button pressed at the caret writes nothing: two pairs of asterisks with
 * nothing between them are four asterisks in the record as soon as somebody
 * walks away. What was chosen is remembered, and the first character typed gets
 * it.
 *
 * The same memory carries a formatting over a blank. Bold text that ends in a
 * blank is not bold in Markdown, it is text between asterisks. So a blank typed
 * at the end of it goes behind the signs, and the next word is joined to the
 * text in front of the blank. A person who types never sees any of this.
 */
import { ChangeSet, MapMode, StateEffect, StateField, EditorState, Transaction } from "@codemirror/state";
import type { Extension, Text, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { codeSpan } from "../../domain/paste/escape";
import { bringsFormatting, editorMode, fieldReading, isSettled, keepingApart, readingAfter } from "../fieldState";
import { isLocked } from "../lock";
import { asCharacter, settledInFront, signWaiting, signsInWords, startOfWritten } from "./characters";
import { withoutHeadings } from "./blocks";
import { INLINE_KINDS, applied, hasFormat, insideOf, kindOf, kindsAt } from "./inline";
import type { InlineKind } from "./inline";
import type { Line } from "./lines";
import { masked, maskedCharacters, masksOf, visibleMasks } from "./masks";
import { LINE_START, apartFromLinks, brokenBy, edited, follow, formatted, mended, now, signsOutOfCode, textAfter, withoutSigns } from "./mending";
import type { Change, Course, Reached } from "./mending";
import { charactersOf, readable } from "./readable";
import { goesFurther, isEscaped, keepsWords, signsInside, unmeantIn, withoutUnmeant } from "./unmeant";
import { endsOfLinks, inFrontOfSigns, wrappedIn } from "./wrapped";
import { isInTable, lineAround, lostBreaks, readAs, signsIn, signsShown, staysFormatted, writtenIn } from "./written";
import type { Edit, Span, Written } from "./written";

/** The formatting the next typed text gets, and nothing else than that. */
export interface Chosen extends Span {
    readonly kinds: ReadonlySet<InlineKind>;
}

const setChosen = StateEffect.define<Chosen | null>({
    // Behind a change of its own an effect is mapped through none, which knows
    // no position beyond the length the text had before.
    map: (value, changes) =>
        value === null || changes.empty
            ? value
            : { ...value, from: changes.mapPos(value.from, -1), to: changes.mapPos(value.to, 1) },
});

/**
 * What was chosen at the caret. It is forgotten as soon as the caret goes
 * elsewhere or something else happens to the text. While an input method is
 * composing, the stretch grows with what it writes: the text under its hands is
 * not to be touched, and is formatted when it lets go.
 */
export const chosen = StateField.define<Chosen | null>({
    create: () => null,
    update(value, transaction) {
        for (const effect of transaction.effects) {
            if (effect.is(setChosen)) {
                return effect.value;
            }
        }
        if (value === null) {
            return null;
        }
        const { main } = transaction.newSelection;
        if (transaction.docChanged) {
            const composed =
                transaction.isUserEvent("input.type.compose") &&
                transaction.changes.touchesRange(value.from, value.to) !== false;
            const from = transaction.changes.mapPos(value.from, -1);
            const to = transaction.changes.mapPos(value.to, 1);
            return composed && main.head === to ? { ...value, from, to } : null;
        }
        return main.empty && main.head === value.to ? value : null;
    },
});

function sameKinds(left: ReadonlySet<InlineKind>, right: ReadonlySet<InlineKind>): boolean {
    return left.size === right.size && [...left].every((kind) => right.has(kind));
}

/** The kinds text typed at the caret would get right now. */
export function kindsAtCaret(state: EditorState): ReadonlySet<InlineKind> {
    return state.field(chosen, false)?.kinds ?? kindsAt(writtenIn(state), state.selection.main.head);
}

/** Remembers a set of kinds for the caret, or forgets it where the text there has just these. */
export function choose(written: Written, at: number, kinds: ReadonlySet<InlineKind>): StateEffect<Chosen | null> {
    return setChosen.of(sameKinds(kinds, kindsAt(written, at)) ? null : { kinds, from: at, to: at });
}

/**
 * For a change that is not typed and leaves the caret behind formatted text:
 * what is typed next is formatted as it would have been before the change.
 */
export function goOnFormatting(state: EditorState, after: string, at: number): readonly StateEffect<unknown>[] {
    if (state.field(chosen, false) === undefined || state.field(fieldReading).kind !== "formatted") {
        return [];
    }
    return [choose(readAs(after), at, kindsAtCaret(state))];
}

/** Signs a person writes formatting with by hand. Whoever types one of them is not helped along. */
const WRITTEN_BY_HAND = /[*_~=`[\]\\<]/;

/** Text a transaction wrote, and where it is. */
interface Typed extends Span {
    readonly text: string;
}

/** Everything a transaction wrote, or an input method in several. */
function typedBy({ changes }: { readonly changes: ChangeSet }): readonly Typed[] {
    const typed: Typed[] = [];
    changes.iterChanges((_from, _to, from, to, inserted) => {
        if (inserted.length > 0) {
            typed.push({ from, to, text: inserted.toString() });
        }
    });
    return typed;
}

/** Gives a stretch just these kinds of formatting. */
function withKinds(course: Course, stretch: Span, kinds: ReadonlySet<InlineKind>): Course {
    const has = kindsAt(course.written, now(course, stretch).to);
    // Code first: it takes the place of what is around its text, and the others go around it.
    const inOrder: readonly InlineKind[] = ["code", ...INLINE_KINDS.filter((kind) => kind !== "code")];
    const put = inOrder.filter((kind) => kinds.has(kind) && !has.has(kind));
    let current = course;
    for (const kind of INLINE_KINDS.filter((other) => has.has(other) && !kinds.has(other))) {
        const there = now(current, stretch);
        current = kind === "code" ? edited(current, signsOutOfCode(current.written, there)) : formatted(current, there, kind, false);
    }
    // Each is joined with what has it already in front of the stretch, as far as
    // the others let it. The first ones have to be asked again behind the last.
    for (const kind of [...put, ...put.slice(0, -1).filter((other) => other !== "code")]) {
        current = formatted(current, now(current, stretch), kind, true);
    }
    return current;
}

/**
 * The caret that deleted the blank behind formatted text, back in that text.
 * Behind its signs the next stroke would delete one of them.
 */
function insideAgain(written: Written, caret: number, kinds: ReadonlySet<InlineKind>): number {
    let place = caret;
    for (let node: SyntaxNode | null = written.tree.resolveInner(caret, -1); node !== null; node = node.parent) {
        // From the sign that ends here outwards; the outermost comes first.
        const kind = kindOf(node.name);
        if (kind !== null && node.to === caret && kinds.has(kind)) {
            for (let inner: SyntaxNode | null = node; inner !== null; ) {
                const inside = insideOf(inner);
                const isOne: InlineKind | null = kindOf(inner.name);
                if (inside === null || isOne === null || !kinds.has(isOne) || inner.to !== place) {
                    break;
                }
                place = inside.to;
                const last: SyntaxNode | null = inner.lastChild?.prevSibling ?? null;
                inner = last;
            }
            break;
        }
    }
    return place;
}

/**
 * What was typed, without what a line starts with: Enter in a list writes the
 * sign of the next item along with the line break. Where it ends a list, what
 * it writes is nothing else than that.
 */
function bare(text: string, isEnter: boolean): string {
    const lines = text.split("\n");
    const isOnlySigns = (isEnter || lines[0] === "") && lines.every((line) => LINE_START.exec(line)?.[0] === line);
    return isOnlySigns ? "\n".repeat(Math.min(1, lines.length - 1)) : text;
}

/** The changes this looks at: a key that writes, a line break, a key that deletes. */
function isByHand(event: string | undefined): boolean {
    return event === "input" || event === "input.type" || event?.startsWith("delete") === true;
}

/** Text that is put in as one piece. */
function isPut(event: string | undefined): boolean {
    return event === "input.paste" || event === "input.drop" || event === "move.drop";
}

/**
 * Whether changes put in and take out nothing but signs, and the addresses of
 * links that were there. Whatever else goes wrong here, no letter may ever be
 * lost over it.
 */
function writesOnlySigns(before: Written, text: string, changes: ChangeSet): boolean {
    const ends = endsOfLinks(before);
    const isSigns = (part: string): boolean => /^[*_~=`\\[\]]*$/.test(ends.reduce((rest, end) => rest.split(end).join(""), part));
    let only = true;
    changes.iterChanges((from, to, _from, _to, inserted) => {
        only = only && isSigns(text.slice(from, to)) && isSigns(inserted.toString());
    }, true);
    return only;
}

/**
 * A text in which formatting lost its hold, mended as well as it can be: the
 * first way that shows a reader no more signs than there may be.
 */
function mendedBest(change: Change, allowed: number, finished: (course: Course) => Course): Course {
    const start: Course = { written: change.after, changes: null };
    let best = finished(mended(start, brokenBy(change)));
    const others = [
        () => mended(start, brokenBy(change, "beside")),
        // Rather text without its formatting than text with signs in it.
        () => withoutSigns(start, brokenBy(change, "inside")),
        () => withoutSigns(start, brokenBy(change, "beside")),
    ];
    for (const other of others) {
        const shown = signsShown(best.written);
        if (shown <= allowed) {
            break;
        }
        const course = finished(other());
        best = signsShown(course.written) < shown ? course : best;
    }
    return best;
}

/**
 * Whether a text that grew reads as it should by itself: with fewer signs than
 * before, because one of them has found its end, or with everything formatted
 * that was. The asterisk of "**Kolleg***" is a character as soon as a letter
 * stands behind it, though until then it was one half of a sign.
 */
function isWhole({ changes, before, after }: Change, reached: readonly Reached[], allowed: number): boolean {
    let onlyGrew = true;
    changes.iterChangedRanges((from, to) => {
        onlyGrew = onlyGrew && from === to;
    }, true);
    const shown = signsShown(after);
    const isKept = ({ kind, inside, isBroken }: Reached): boolean =>
        kind === "link" ? !isBroken : hasFormat(after, inside, kind) && !goesFurther(before, changes, after, inside.to, kind);
    return onlyGrew && (shown < signsShown(before) || (shown <= allowed && reached.every(isKept)));
}

/** From where on a line break in front of a place is written: a backslash at the end of the line is part of it. */
function startOfBreak({ text, tree }: Written, at: number): number {
    return at > 1 && text.charAt(at - 2) === "\\" && tree.resolveInner(at - 2, 1).name === "HardBreak" ? at - 2 : at - 1;
}

/**
 * What a key deletes where the character next to the caret is not what is
 * meant. For Backspace in front of the first letter of a line that starts
 * formatted it is the line break, as it is where nothing is formatted: whoever
 * pressed Enter in the middle of a bold word takes that back with it. And a
 * character or a line break written with a backslash goes together with that.
 */
function otherDeletion(asked: Transaction): Transaction | null {
    const { startState } = asked;
    const { empty, head } = startState.selection.main;
    const isForward = asked.isUserEvent("delete.forward");
    if (!(isForward || asked.isUserEvent("delete.backward")) || !empty || startState.facet(editorMode) === "source") {
        return null;
    }
    const written = writtenIn(startState);
    const isOne = asked.newDoc.length === written.text.length - 1;
    const { from } = lineAround(written.text, head);
    let isOnLine = true;
    asked.changes.iterChangedRanges((start) => {
        isOnLine = isOnLine && start >= from;
    });
    // A table is shown as it is written, and there a backslash is a character like any other.
    const start = isInTable(written, head) ? null : startOfWritten(written, isForward ? head + 2 : head);
    let deleted: Span;
    if (isOne && start !== null && (!isForward || start === head)) {
        deleted = { from: start, to: start + 2 };
    } else if (isForward) {
        return null;
    } else if (isOnLine && from > 0 && from < head && inFrontOfSigns(written, head) === from) {
        deleted = { from: startOfBreak(written, from), to: from };
    } else if (isOne && from > 0 && from === head && startOfBreak(written, from) < from - 1) {
        deleted = { from: from - 2, to: from };
    } else {
        return null;
    }
    const userEvent = asked.annotation(Transaction.userEvent);
    return startState.update({
        changes: deleted,
        scrollIntoView: true,
        ...(userEvent === undefined ? {} : { userEvent }),
    });
}

/** So many signs at most are written with one that is typed: those of every formatting, on both sides. */
const MOST_SIGNS = 24;

/** A sign that was typed with the last key, or a character that others got a backslash for, and what there was before it. */
interface LastSign {
    /** From where to where it is written. */
    readonly from: number;
    readonly to: number;
    readonly back: ChangeSet;
    readonly caret: number;
    readonly masks: readonly number[];
    readonly kinds: ReadonlySet<InlineKind>;
}

/**
 * The sign typed with the last key. It may have ended something, or found its
 * other half in a character further on, and Backspace takes all of that back.
 */
const lastSign = StateField.define<LastSign | null>({
    create: () => null,
    update(value, transaction) {
        const { startState, changes, newSelection, docChanged } = transaction;
        if (!docChanged) {
            return transaction.selection === undefined || newSelection.main.head === value?.to ? value : null;
        }
        const { empty, head: caret } = startState.selection.main;
        const { head: to } = newSelection.main;
        const from = changes.mapPos(caret, -1);
        const isTyped = transaction.isUserEvent("input.type") && !transaction.isUserEvent("input.type.compose") && empty;
        const text = transaction.newDoc.sliceString(from, to);
        // With a button pressed it comes with signs around it.
        const isSign = text.length <= MOST_SIGNS && /^[*_~=`\\ ]*[*_~=`]$/.test(text);
        const hasWrittenMore = /^\\?[^]$/.test(text) && changes.newLength !== changes.length + 1;
        if (!isTyped || !(isSign || hasWrittenMore)) {
            return null;
        }
        return { from, to, back: changes.invert(startState.doc), caret, masks: masksOf(startState).at, kinds: kindsAtCaret(startState) };
    },
});

/** Whether a sign was typed with the last key, so that Backspace takes it back and nothing else. */
export function signJustTyped(state: EditorState): boolean {
    return state.selection.main.head === state.field(lastSign, false)?.to;
}

/** The sign that a key takes back, because it was typed with the key before. */
function takenBack(asked: Transaction): LastSign | null {
    const { startState } = asked;
    const last = startState.field(lastSign, false) ?? null;
    const { empty, head } = startState.selection.main;
    if (last === null || !empty || head !== last.to || !asked.isUserEvent("delete.backward") || startState.facet(editorMode) === "source") {
        return null;
    }
    let isOnly = true;
    asked.changes.iterChangedRanges((from, to) => {
        // The other half of a sign goes with it: nobody sees where one ends.
        isOnly = isOnly && to <= last.to && (from >= last.from || /^[*_~=`\\]+$/.test(startState.doc.sliceString(from, to)));
    });
    return isOnly ? last : null;
}

/** Whether a key only takes back the sign that was typed with the key before. Then nothing else goes with it. */
export function takesSignBack(asked: Transaction): boolean {
    return takenBack(asked) !== null;
}

/** Backspace right behind a sign that was just typed: the text is what it was before. */
function signTakenBack(asked: Transaction): Transaction | null {
    const { startState } = asked;
    const last = takenBack(asked);
    if (last === null) {
        return null;
    }
    const text = last.back.apply(startState.doc).toString();
    return startState.update({
        changes: last.back,
        selection: { anchor: last.caret },
        effects: [choose(readAs(text), last.caret, last.kinds), masked(last.masks)],
        userEvent: "delete.backward",
        scrollIntoView: true,
        // This is what the key does. Looked at again it would be taken back once more, and so on.
        filter: false,
    });
}

/**
 * The text without a character that was typed, and nothing else than that: a
 * selection it replaced is gone. Null when that held more than plain letters,
 * or something without which the signs around it are none any more.
 */
function withoutTyped({ changes, before, after }: Change, { from, to }: Typed): Written | null {
    let isPlain = true;
    changes.iterChangedRanges((start, end) => {
        isPlain = isPlain && !/[*_~=`\\\n[\]]/.test(before.text.slice(start, end));
    }, true);
    if (!isPlain) {
        return null;
    }
    const text = after.text.slice(0, from) + after.text.slice(to);
    if (text === before.text) {
        return before;
    }
    const rest = readAs(text);
    return signsShown(rest) > signsShown(before) ? null : rest;
}

/** A character that looks like a sign of the text it is typed into, written so that it is none. */
function correctedCharacter(asked: Transaction, change: Change, typed: Typed): TransactionSpec | null {
    const { startState, newSelection } = asked;
    const before = withoutTyped(change, typed);
    if (before === null) {
        return null;
    }
    const { at, typed: typedBefore } = masksOf(startState);
    const place = (position: number): number => asked.changes.mapPos(position, 1);
    const masks = {
        at: at.map(place).map((position) => (position > typed.from ? position - 1 : position)),
        typed: startState.selection.main.empty ? typedBefore : null,
    };
    const { head } = newSelection.main;
    const remembered = startState.field(chosen);
    const character = { before, after: change.after, char: typed.text, at: typed.from, masks };
    // What is chosen is settled with the text behind the caret. Only what the sign just before was is not,
    // and a sign that something behind it would take for its other half.
    const isWaiting = remembered !== null && head === typed.to && /[*_~=`]/.test(typed.text) && !remembered.kinds.has("code");
    const whenChosen = isWaiting ? signWaiting : settledInFront;
    const written = remembered === null || head !== typed.to ? asCharacter(character) : whenChosen(character);
    const text = written === null ? "" : textAfter(change.after.text, written.changes);
    if (written === null || !staysFormatted(text)) {
        return null;
    }
    // It stays behind the space a pick wrote, when the character went in front of that.
    const caret = head === typed.to ? written.caret : written.changes.mapPos(head, 1);
    const next = isWaiting
        ? setChosen.of({ kinds: remembered.kinds, from: written.changes.mapPos(asked.changes.mapPos(remembered.from, -1), -1), to: caret })
        : choose(readAs(text), caret, remembered?.kinds ?? written.kinds ?? kindsAt(readAs(text), caret));
    return {
        changes: written.changes,
        selection: { anchor: caret },
        effects: [next, masked(written.masked)],
        sequential: true,
    };
}

/**
 * The signs of a copy that are characters in it. Those that may have been put
 * there to end what it goes into, and to go on with it, are left out: at its
 * start, but for the asterisk of a word or one behind a blank, and behind a
 * blank at its end.
 */
function strayIn(asked: Transaction): readonly number[] {
    const { changes, newDoc } = asked;
    const stray: number[] = [];
    changes.iterChanges((_from, _to, from, to, inserted) => {
        const { text, tree } = readAs(inserted.toString());
        for (const { index, 0: row } of text.matchAll(/[*_~=]+/g)) {
            const around = newDoc.sliceString(Math.max(0, from - 1), from) + text.charAt(row.length);
            const isEnd = index === 0 && from > 0 && !/^(?:\s|[\p{L}\p{N}]{2}$)/u.test(around);
            const isAtEdge = isEnd || (index + row.length === text.length && /\s/.test(text.charAt(index - 1)));
            for (let at = index; !isAtEdge && at < index + row.length; at++) {
                if (!/Mark$|^(?:Escape|URL|InlineCode|CodeText)$/.test(tree.resolveInner(at, 1).name)) {
                    stray.push(from + at);
                }
            }
        }
    }, true);
    return stray;
}

/** A copy that brings its formatting along. Its signs are meant, but for those that were characters where it comes from. */
function asCopied(asked: Transaction, { after, inSource }: Change): Transaction | readonly TransactionSpec[] {
    const isSign = ({ tree }: Written, at: number): boolean => tree.resolveInner(at, 1).name.endsWith("Mark");
    const stray = strayIn(asked);
    if (inSource || !stray.some((at) => isSign(after, at))) {
        return asked;
    }
    const { changes, after: text } = applied(
        after.text,
        stray.map((at) => ({ from: at, to: at, insert: "\\" })),
    );
    const isSettled = staysFormatted(text) && stray.every((at) => isEscaped(readAs(text), changes.mapPos(at, 1)));
    return isSettled ? [asked, { changes, effects: masked(backslashesIn(changes)), sequential: true }] : asked;
}

/** All signs in the words that came with a change written as characters, where there are too many to look at one by one. */
function asWords({ changes }: Transaction, before: Written, after: Written, edits: readonly Edit[]): readonly Edit[] | null {
    const all: Edit[] = [];
    changes.iterChangedRanges((_from, _to, from, to) => {
        all.push(...signsWithin(after, { from, to }));
    });
    return withoutUnmeant(before, changes, after.text, null, [...edits, ...all]);
}

/**
 * A change with the formatting taken out of it that nobody means. Joining two
 * lines brings the asterisks of "Kolleg*innen" and "Freund*innen" together, and
 * so does a word that comes in one piece from a keyboard that suggests it.
 */
function asMeant(
    asked: Transaction,
    { before, after, changes, inSource }: Change,
): Transaction | readonly TransactionSpec[] {
    const visible = visibleMasks(masksOf(asked.startState).at, changes, after).map((span) => ({ ...span, insert: "" }));
    const edits = inSource ? null : (withoutUnmeant(before, changes, after.text, null, visible) ?? asWords(asked, before, after, visible));
    if (edits === null || edits.length === 0) {
        return asked;
    }
    const { changes: made, after: text } = applied(after.text, edits);
    return staysFormatted(text) ? [asked, { changes: made, effects: masked(backslashesIn(made)), sequential: true }] : asked;
}

/** Signs in the middle of the words of a text that comes in one piece, but not in an address or in code. */
function signsWithin({ text, tree }: Written, { from, to }: Span): readonly Edit[] {
    return signsInside(text.slice(from, to))
        .map((at) => from + at)
        .filter((at) => text.charAt(at) !== "_" && !/^(?:URL|InlineCode|CodeText|Escape)$/.test(tree.resolveInner(at, 1).name))
        .map((at) => ({ from: at, to: at, insert: "\\" }));
}

/** Text that comes in one piece as code, whatever is in it. */
function aroundPiece({ from, text }: Typed): readonly Edit[] {
    const code = text.trimEnd();
    const span = codeSpan(code, false);
    const width = (span.length - code.length) / 2;
    return code === ""
        ? []
        : [
              { from, to: from, insert: span.slice(0, width) },
              { from: from + code.length, to: from + code.length, insert: span.slice(-width) },
          ];
}

/** Signs written by hand right in front of what is typed, which would begin something in text that is formatted. */
function openingSigns({ before, after: { text } }: Change, typed: Typed, from: number): readonly Edit[] {
    const signs: Edit[] = [];
    if (/[*_~=`\\\s]/.test(typed.text)) {
        return signs;
    }
    // One that is a sign already has its end, and one with a backslash is a character.
    const isOpen = (at: number): boolean =>
        /[*_~=]/.test(text.charAt(at)) && !/^(?:Emphasis|Strikethrough|Highlight)Mark$|^Escape$/.test(before.tree.resolveInner(at, 1).name);
    for (let at = typed.from - 1; at >= from && isOpen(at); at--) {
        signs.unshift({ from: at, to: at, insert: "\\" });
    }
    return signs;
}

/** A change with something else changed, too, and what that is in the document the change led to. */
interface Further {
    readonly change: Change;
    readonly made: ChangeSet;
}

/** The change with more changed behind it. */
function furtherChanged({ change, made }: Further, edits: readonly Edit[]): Further {
    const { changes, after } = applied(change.after.text, edits);
    return changes.empty
        ? { change, made }
        : { change: { ...change, changes: change.changes.compose(changes), after: readAs(after) }, made: made.compose(changes) };
}

/**
 * The change with the code it is typed into ended first, or cut in two. Whoever
 * turns code off and types a backtick begins code with it, and does not end any.
 */
function behindCode(change: Change, { from, to }: Span): Further {
    const { before, after } = change;
    const edits = signsOutOfCode(before, { from, to: from });
    const [front, behind] = edits;
    if (front !== undefined && behind !== undefined && behind.insert !== "") {
        // Only with what is typed in between are the two parts of it code.
        const length = to - from;
        const both = applied(after.text, [front, { ...behind, from: behind.from + length, to: behind.to + length }]);
        const written = readAs(both.after);
        const none = ChangeSet.empty(both.after.length);
        return { change: { ...change, before: written, changes: none, after: written }, made: both.changes };
    }
    const cut = applied(before.text, edits);
    const isCut = { ...change, changes: cut.changes, after: readAs(cut.after) };
    // A blank at the end of the code is at the end of the bold text around it now, and has to be behind that, too.
    const around = brokenBy(isCut).filter(({ kind }) => kind !== "code");
    const { written, changes } = mended({ written: isCut.after, changes: cut.changes }, around);
    const made = (changes ?? cut.changes).map(change.changes, true);
    const typed = change.changes.map(changes ?? cut.changes);
    return { change: { ...change, before: written, changes: typed, after: readAs(textAfter(after.text, made)) }, made };
}

/**
 * Right behind a word, a bracket or another sign like that cannot be formatted,
 * but what comes behind it can. The "@" of a person can, or nobody could be
 * chosen behind it.
 */
function waitsForMore(text: string, from: number, to: number): boolean {
    const typed = text.slice(from, to);
    return (
        /^[^\p{L}\p{N}]*[^\p{L}\p{N}\s][^\p{L}\p{N}]*$/u.test(typed) &&
        (!typed.includes("@") || (typed.startsWith("@") && /[\p{L}\p{N}]$/u.test(text.slice(0, from))))
    );
}

function changeOf(asked: Transaction, breaksLine: boolean): Change {
    const { startState, changes, newDoc } = asked;
    return {
        changes,
        before: writtenIn(startState),
        after: readAs(newDoc.toString()),
        inSource: startState.facet(editorMode) === "source",
        breaksLine,
        isSelected: !startState.selection.main.empty,
    };
}

function withFormatting(asked: Transaction): Transaction | readonly TransactionSpec[] {
    const { startState } = asked;
    const event = asked.annotation(Transaction.userEvent);
    if (!asked.docChanged || startState.field(fieldReading).kind !== "formatted") {
        return asked;
    }
    // Text that was cut out of bold text and is put back there is bold again.
    const isPastedIn = event === "input.paste" && startState.field(chosen) !== null;
    if (!isByHand(event) && !(isPastedIn && typedBy(asked).every(({ text }) => !text.includes("\n")))) {
        if (!isPut(event) || readingAfter(asked).kind !== "formatted") {
            return asked;
        }
        const change = changeOf(asked, false);
        if (asked.annotation(bringsFormatting) === true) {
            return asCopied(asked, change);
        }
        return (change.inSource ? null : aroundPasted(asked, change)) ?? asMeant(asked, change);
    }
    const other = signTakenBack(asked) ?? otherDeletion(asked);
    if (other !== null) {
        return other;
    }
    if (readingAfter(asked).kind !== "formatted") {
        // It becomes plain text, and that is settled elsewhere.
        return asked;
    }
    const all = typedBy(asked)
        .map((written): Typed => ({ ...written, text: bare(written.text, event === "input") }))
        .filter(({ text }) => text !== "");
    const remembered = startState.field(chosen);
    const head = asked.newSelection.main.head;
    const asWritten = changeOf(asked, all.some(({ text }) => text.includes("\n")));
    const { main } = startState.selection;
    const there = kindsAt(asWritten.before, main.head);
    // What is selected and taken out leaves behind the formatting that all of it had. With it, it can be put back as it was.
    const left = main.empty ? there : new Set(INLINE_KINDS.filter((kind) => hasFormat(asWritten.before, main, kind)));
    const wanted = remembered?.kinds ?? left;
    const [only] = all;
    // At the caret, or in front of the space that a pick wrote.
    const isInFront = only !== undefined && /^[*_~=]* $/.test(asWritten.after.text.slice(only.to, head));
    const isSingle = only !== undefined && all.length === 1 && only.text.length === 1 && only.to - only.from === 1;
    const isLooked = isSingle && !asWritten.inSource && (isInFront || only.to === head);
    const corrected = isLooked ? correctedCharacter(asked, asWritten, only) : null;
    if (corrected !== null) {
        return [asked, corrected];
    }
    if (isInFront) {
        // It ends what was begun by hand, and what a button began goes on.
        return [asked, { effects: choose(asWritten.after, head, wanted), sequential: true }];
    }
    // Behind an equals sign bold text cannot end in front of a letter, as little as behind a colon.
    const isBroken = isLooked && !asWritten.inSource && brokenBy(asWritten).length > 0;
    if (remembered === null && !isBroken && all.some(({ text }) => WRITTEN_BY_HAND.test(text))) {
        return isLooked ? asked : asMeant(asked, asWritten);
    }

    const typedLast = all.find(({ to }) => to === head) ?? null;
    // Lines that are joined may have nothing to mend, and signs that must not find each other.
    const joined = typedLast === null && remembered === null && brokenBy(asWritten, "beside").length === 0 ? asMeant(asked, asWritten) : asked;
    if (joined !== asked) {
        return joined;
    }
    // What an input method wrote just before, or what could not be formatted yet, waited for this.
    const waitedFrom = remembered === null ? head : asked.changes.mapPos(remembered.from, -1);
    const isPlain = wanted.size === 0 && there.size === 0;
    const opening =
        typedLast === null || remembered === null || isPlain || wanted.has("code") || asWritten.inSource
            ? []
            : openingSigns(asWritten, typedLast, waitedFrom);
    // Text that comes in one piece, as from a keyboard that suggests words. Its signs are looked at one by one otherwise.
    // So is a sign that is to be code: it must not be taken for one of the text around it.
    const isPiece =
        typedLast !== null &&
        remembered !== null &&
        !asWritten.inSource &&
        (typedLast.text.length > 1 || (wanted.has("code") && /[*_~=\\]/.test(typedLast.text)));
    // Code goes neither from one line to the next nor from one cell to the next.
    const isApart = typedLast !== null && (typedLast.text.includes("\n") || (typedLast.text.includes("|") && isInTable(asWritten.after, head)));
    const asCode = !isPiece || there.has("code") || isApart ? [] : aroundPiece(typedLast);
    // A copy brings signs along that are meant, in the middle of a word as well.
    const isCopy = asked.annotation(bringsFormatting) === true;
    const inTyped = isPiece && !isCopy ? (wanted.has("code") ? asCode : signsWithin(asWritten.after, typedLast)) : [];
    // A line break is in no code anyway.
    const isOutOfCode =
        typedLast !== null &&
        isSingle &&
        typedLast.text !== "\n" &&
        remembered !== null &&
        !wanted.has("code") &&
        startState.selection.main.empty &&
        there.has("code");
    const start: Further = isOutOfCode
        ? behindCode(asWritten, typedLast)
        : { change: asWritten, made: ChangeSet.empty(asWritten.after.text.length) };
    const typing = { head, waitedFrom, typed: typedLast, isChosen: remembered !== null, wanted };
    const settled = settledTyping(furtherChanged(start, [...opening, ...inTyped]), typing, all);
    if (settled === null) {
        return isLooked ? asked : asMeant(asked, asWritten);
    }
    if ((settled.isAsWanted && settled.shown >= signsShown(asWritten.before)) || asWritten.inSource) {
        return [asked, settled.spec];
    }
    // A character of the text became one of the signs, or could have. In the middle of a word it is never meant to.
    const around = signsInWords(asWritten.before, startState.selection.main.head).map(({ from }) => asked.changes.mapPos(from, 1));
    const inWords = [...around, ...(isCopy ? strayIn(asked) : [])].map((at): Edit => {
        const from = start.made.mapPos(at, 1);
        return { from, to: from, insert: "\\" };
    });
    const moved = [...opening, ...inTyped].map(({ from, to, insert }) => ({ from: start.made.mapPos(from, 1), to: start.made.mapPos(to, 1), insert }));
    const kept = inWords.length === 0 ? null : settledTyping(furtherChanged(start, [...inWords, ...moved]), typing, all);
    const isBetter = kept !== null && (settled.isAsWanted ? kept.shown > settled.shown : kept.isAsWanted);
    return [asked, isBetter ? kept.spec : settled.spec];
}

/**
 * Text that was pasted or dropped into formatted text or a link, or over a part
 * of it, with the signs around it that hold: "**a**" and "**b**" where a blank
 * line came to stand between the two. Null when nothing was broken.
 */
function aroundPasted(asked: Transaction, change: Change): readonly TransactionSpec[] | null {
    if (brokenBy(change).length === 0) {
        return null;
    }
    const all = typedBy(asked);
    const { main } = asked.newSelection;
    const typed = all.find(({ to }) => to === main.head) ?? null;
    const start: Further = { change, made: ChangeSet.empty(change.after.text.length) };
    const wanted = kindsAt(change.before, asked.startState.selection.main.head);
    const settled = settledTyping(
        furtherChanged(start, all.flatMap((part) => signsWithin(change.after, part))),
        { head: main.head, waitedFrom: main.head, typed, isChosen: false, wanted },
        all,
    );
    if (settled === null) {
        return null;
    }
    // What was dropped is selected, and stays that.
    const { changes, effects, sequential, selection } = settled.spec;
    return [asked, { ...(changes === undefined ? {} : { changes }), effects: effects ?? [], sequential: sequential ?? true, ...(main.empty && selection !== undefined ? { selection } : {}) }];
}

/** What is typed, and what it is to look like. */
interface Typing {
    /** Where the caret stands behind what was typed. */
    readonly head: number;
    /** From where on text waits for its formatting. */
    readonly waitedFrom: number;
    readonly typed: Typed | null;
    readonly isChosen: boolean;
    readonly wanted: ReadonlySet<InlineKind>;
}

/** How a text is left behind a key. */
interface Settled {
    readonly spec: TransactionSpec;
    /** How many signs a reader sees in it. */
    readonly shown: number;
    /** Whether what was typed got the formatting that was chosen for it. */
    readonly isAsWanted: boolean;
}

/** What is left to change behind a key, or null when everything is as it should be. */
function settledTyping(
    { change, made }: Further,
    { head, waitedFrom, typed: asTyped, isChosen, wanted }: Typing,
    all: readonly Typed[],
): Settled | null {
    const caret = made.mapPos(head, -1);
    const typed = asTyped === null ? null : { ...asTyped, from: made.mapPos(asTyped.from, 1), to: caret };
    // Not in front of the signs that end code there.
    const waiting = typed !== null && waitedFrom === asTyped?.from ? typed.from : made.mapPos(waitedFrom, -1);
    const { before, after, breaksLine } = change;
    const reached = brokenBy(change, "beside");
    // Where signs meet, those that are left can be read in another order.
    const isSame = typed !== null || sameKinds(wanted, kindsAt(after, caret));
    if (!isChosen && reached.length === 0 && isSame) {
        return null;
    }
    const allowed = signsShown(before) + all.reduce((count, { text }) => count + signsIn(text), 0);
    if (!isChosen && typed !== null && !breaksLine && isWhole(change, reached, allowed)) {
        return null;
    }

    const isBlank = typed?.text.trim() === "";
    // A blank behind a word that came in one piece is none of it.
    const end = asTyped === null ? caret : Math.min(caret, made.mapPos(asTyped.from + asTyped.text.trimEnd().length, -1));
    const stretch = typed !== null && isChosen && !isBlank ? { from: Math.min(typed.from, waiting), to: end } : null;
    const { written, changes } = mendedBest(change, allowed, (course) => {
        if (stretch === null || typed === null) {
            return course;
        }
        const whole = withKinds(course, stretch, wanted);
        const isAlone = typed.text === "@" && !sameKinds(wanted, kindsAt(whole.written, now(whole, typed).to));
        return isAlone ? withKinds(course, typed, wanted) : whole;
    });
    if (!staysFormatted(written.text) || (changes !== null && !writesOnlySigns(before, after.text, changes))) {
        // Signs that would not fit any more are not worth the formatting of the whole field.
        return null;
    }
    // Behind a letter the caret stays with it, in front of the sign that closes.
    const behind = changes?.mapPos(caret, isBlank ? 1 : -1) ?? caret;
    const place = typed === null && isChosen ? insideAgain(written, behind, wanted) : behind;
    // Nobody writes code from one line to the next, but where there is some it stays what it is.
    const isPlainLine = breaksLine && !kindsAt(written, place).has("code");
    const kinds = isPlainLine ? new Set([...wanted].filter((kind) => kind !== "code")) : wanted;
    const from = changes?.mapPos(waiting, -1) ?? waiting;
    const isWaiting = !breaksLine && from < place && waitsForMore(written.text, from, place);
    // A blank is typed in no formatting and forgets none. Neither does deleting what had it.
    const goesOn = typed === null || /\s$/.test(typed.text);
    let next = goesOn ? choose(written, place, kinds) : setChosen.of(null);
    if (isWaiting && !sameKinds(kinds, kindsAt(written, place))) {
        next = setChosen.of({ kinds, from, to: place });
    }
    const total = changes === null ? made : made.compose(changes);
    return {
        spec: {
            ...(total.empty ? {} : { changes: total }),
            selection: { anchor: place },
            effects: [next, masked(backslashesIn(total))],
            sequential: true,
        },
        shown: signsShown(written),
        isAsWanted: (stretch === null || sameKinds(wanted, kindsAt(written, place))) && !isUnmeant(change, total, changes, written),
    };
}

/** Whether a sign of the text, and none that was written now, begins formatting nobody means. */
function isUnmeant(change: Change, total: ChangeSet, changes: ChangeSet | null, written: Written): boolean {
    const own: Span[] = [];
    total.iterChangedRanges((_from, _to, from, to) => {
        own.push({ from, to });
    });
    const all = changes === null ? change.changes : change.changes.compose(changes);
    return !change.inSource && unmeantIn(change.before, all, written, null, own).length > 0;
}

/** The characters changes put a backslash in front of, in the document they lead to. */
function backslashesIn(changes: ChangeSet): readonly number[] {
    const places: number[] = [];
    changes.iterChanges((_from, _to, from, _toAfter, inserted) => {
        for (const { index } of inserted.toString().matchAll(/\\/g)) {
            places.push(from + index + 1);
        }
    }, true);
    return places;
}

/**
 * What a key does, if no character in the middle of a word gets lost over it.
 * Whatever is tried for the sake of formatting, "Kolleg*innen" stays what it is.
 */
function keepingWords(asked: Transaction, done: Transaction | readonly TransactionSpec[]): Transaction | readonly TransactionSpec[] {
    const { startState, newDoc, changes, newSelection } = asked;
    const [, further] = done instanceof Transaction ? [] : done;
    if (!asked.docChanged || !(further?.changes instanceof ChangeSet)) {
        return done;
    }
    const before = writtenIn(startState);
    const { head } = startState.selection.main;
    const plain = newDoc.toString();
    const isKept = (made: ChangeSet, after: Written): boolean => keepsWords(before, changes.compose(made), after, head);
    if (isKept(further.changes, readAs(textAfter(plain, further.changes)))) {
        return done;
    }
    const { changes: made, after } = applied(plain, withoutUnmeant(before, changes, plain, null, []) ?? []);
    const written = readAs(after);
    if (!isKept(made, written) || !staysFormatted(after)) {
        return done;
    }
    const caret = made.mapPos(newSelection.main.head, 1);
    return [
        asked,
        {
            changes: made,
            selection: { anchor: caret },
            effects: [choose(written, caret, kindsAtCaret(startState)), masked(backslashesIn(made))],
            sequential: true,
        },
    ];
}

function startsFormatted({ startState }: Transaction): boolean {
    return startState.field(fieldReading).kind === "formatted" && startState.facet(editorMode) !== "source";
}

/**
 * What a key does, and what the lines around it need then. With a line break
 * the backslash goes that stood for it: where the next line is a block of its
 * own now, or is not there any more, a reader would see it. And no text becomes
 * a heading by what the line below has left. What was typed can be read, and so
 * can what was there. A link behind the key stays one. `put` is what the key
 * does, and the backslashes that were written into `asked` already.
 */
function withLinesKept(
    asked: Transaction,
    done: Transaction | readonly TransactionSpec[],
    put: { readonly asked: ChangeSet; readonly made: ChangeSet },
): Transaction | readonly TransactionSpec[] {
    const { startState, newDoc, changes } = asked;
    const event = asked.annotation(Transaction.userEvent);
    const specs = done instanceof Transaction ? [done] : done;
    const [first, further, ...others] = specs;
    const isKnown = first === asked && others.length === 0 && (further?.changes === undefined || further.changes instanceof ChangeSet);
    if (!asked.docChanged || !isKnown || !(isByHand(event) || isPut(event))) {
        return done;
    }
    const before = writtenIn(startState);
    const made = further?.changes instanceof ChangeSet ? further.changes : ChangeSet.empty(newDoc.length);
    const total = changes.compose(made);
    const text = textAfter(newDoc.toString(), made);
    const unbroken = applied(text, lostBreaks(before, total, readAs(text)));
    // A hyphen and a blank typed below a text begin a list, before there is anything in it.
    const isBegun = ({ isUnderline }: Line): boolean => isUnderline && event === "input.type" && typedBy(asked).every(({ text }) => text === " ");
    const kept = applied(unbroken.after, withoutHeadings(before, total.compose(unbroken.changes), readAs(unbroken.after), isBegun));
    const inLines = unbroken.changes.compose(kept.changes);
    const written = put.made.compose(made);
    const steps = { asked: put.asked, made: written.compose(inLines), isText: putsInText(asked), masks: masksOf(startState).at };
    const seen = applied(kept.after, readable(before, steps, readAs(kept.after)));
    const soFar = inLines.compose(seen.changes);
    const apart = applied(seen.after, apartFromLinks(before, total.compose(soFar), readAs(seen.after), written.compose(soFar)));
    const all = soFar.compose(apart.changes);
    const effects = masked(backslashesIn(seen.changes.compose(apart.changes)));
    return all.empty || !staysFormatted(apart.after) ? done : [...specs, { changes: all, effects, sequential: true }];
}

/** Whether a change puts in text that is to be read as it is, and not what brings its formatting along. */
function putsInText(asked: Transaction): boolean {
    const event = asked.annotation(Transaction.userEvent);
    return event === "input.type" || (isPut(event) && asked.annotation(bringsFormatting) !== true);
}

/** What to write in front of the backslashes and brackets in the text a change puts in, so that they are characters. */
function backslashesFor(asked: Transaction): ChangeSet {
    const none = ChangeSet.empty(asked.newDoc.length);
    const typed = putsInText(asked) ? typedBy(asked).filter(({ text }) => /[\\[\]]/.test(text)) : [];
    if (typed.length === 0 || !startsFormatted(asked) || kindsAtCaret(asked.startState).has("code")) {
        return none;
    }
    const text = asked.newDoc.toString();
    return applied(text, charactersOf(text, typed)).changes;
}

/** A change, and what its surroundings need then. */
function settledChange(change: Transaction): Transaction | readonly TransactionSpec[] {
    if (change.annotation(isSettled) === true) {
        return change;
    }
    let asked = change;
    try {
        const backslashes = backslashesFor(change);
        if (!backslashes.empty) {
            const selection = change.newSelection.map(backslashes, 1);
            const effects = masked(backslashesIn(backslashes));
            asked = change.startState.update({ filter: false }, change, { changes: backslashes, selection, effects, sequential: true });
        }
        const done = withFormatting(asked);
        return startsFormatted(asked) ? withLinesKept(asked, keepingWords(asked, done), { asked: change.changes, made: backslashes }) : done;
    } catch {
        // The key does what it does anywhere else.
        return asked;
    }
}

const typing = EditorState.transactionFilter.of(settledChange);

/** A change and what its surroundings need then, for a step that is made of several. */
export function settledOn(state: EditorState, spec: TransactionSpec): Transaction {
    const asked = state.facet(keepingApart).reduce((made, apart) => apart(made), state.update({ ...spec, filter: false }));
    const done = settledChange(asked);
    return done instanceof Transaction ? done : state.update({ filter: false }, ...done);
}

/** What taking what is selected out of the text comes to, for a step that does more than that: the signs go that are around nothing then. */
export function takenOut(state: EditorState, { from, to }: Span): ChangeSet {
    const { changes } = settledOn(state, { changes: { from, to }, userEvent: "delete.selection" });
    // What changes in one stretch is one change. Several steps led to it, and nothing can be put in between them.
    const edits: Edit[] = [];
    changes.iterChanges((start, end, _from, _to, inserted) => {
        edits.push({ from: start, to: end, insert: inserted.toString() });
    });
    return state.changes(edits);
}

/** What an input method has written since it began, and what it began with. */
interface Composed {
    readonly before: Text;
    readonly changes: ChangeSet;
    readonly kinds: ReadonlySet<InlineKind>;
}

const settled = StateEffect.define<null>();

/** While an input method is composing nothing is mended under its hands. This keeps what is needed to do it afterwards. */
const composed = StateField.define<Composed | null>({
    create: () => null,
    update(value, transaction) {
        if (transaction.effects.some((effect) => effect.is(settled))) {
            return null;
        }
        if (!transaction.docChanged) {
            return value;
        }
        if (!transaction.isUserEvent("input.type.compose")) {
            return null;
        }
        const { startState, changes } = transaction;
        return value === null
            ? { before: startState.doc, changes, kinds: kindsAtCaret(startState) }
            : { ...value, changes: value.changes.compose(changes) };
    },
});

/** Mends formatting an input method broke, and formats what it wrote where a formatting was chosen. */
function settle(view: EditorView): void {
    const { state } = view;
    const value = state.field(chosen, false) ?? null;
    const since = state.field(composed, false) ?? null;
    if (view.composing || isLocked(state) || state.field(fieldReading).kind !== "formatted" || (value ?? since) === null) {
        return;
    }
    const after = writtenIn(state);
    const from = since === null ? after : readAs(since.before.toString());
    let course: Course = { written: after, changes: null };
    if (since !== null) {
        const before = from;
        const inSource = state.facet(editorMode) === "source";
        const typed = typedBy(since);
        const none = ChangeSet.empty(after.text.length);
        // A backslash is a character here as well.
        course = edited(course, inSource || since.kinds.has("code") ? [] : charactersOf(after.text, typed));
        const change = { ...since, changes: since.changes.compose(course.changes ?? none), before, after: course.written, inSource, breaksLine: false, isSelected: false };
        const best = mendedBest(change, signsShown(before) + signsIn(typed.map(({ text }) => text).join("")), (made) => made);
        course = best.changes === null ? course : follow(course, best.changes, best.written);
        if (!inSource) {
            course = edited(course, visibleMasks(masksOf(state).at, course.changes ?? none, course.written).map((span) => ({ ...span, insert: "" })));
            const total = since.changes.compose(course.changes ?? none);
            course = edited(course, withoutUnmeant(before, total, course.written.text, null, []) ?? []);
            course = edited(course, readable(before, { asked: since.changes, made: course.changes ?? none, isText: true, masks: [] }, course.written));
        }
    }
    if (value !== null && value.from < value.to) {
        course = withKinds(course, now(course, value), value.kinds);
    }
    const { written, changes } = course;
    const isSound = changes === null || (writesOnlySigns(from, after.text, changes) && staysFormatted(written.text));
    const { head } = state.selection.main;
    const isBehindBlank = /\s/.test(after.text.charAt(head - 1));
    const place = (isSound ? changes : null)?.mapPos(head, isBehindBlank ? 1 : -1) ?? head;
    const kinds = isBehindBlank ? (value ?? since)?.kinds : undefined;
    view.dispatch({
        ...(changes === null || !isSound ? {} : { changes, selection: { anchor: place } }),
        effects: [
            settled.of(null),
            masked(changes === null || !isSound ? [] : backslashesIn(changes)),
            kinds === undefined ? setChosen.of(null) : choose(isSound ? written : after, place, kinds),
        ],
        userEvent: "input.format",
    });
}

/** Past the moment the editor takes to read what the input method left. */
const AFTER_COMPOSITION_MS = 60;

const composing = EditorView.domEventHandlers({
    compositionend: (_event, view) => {
        window.setTimeout(() => {
            if (view.dom.isConnected) {
                settle(view);
            }
        }, AFTER_COMPOSITION_MS);
        return false;
    },
});

/** What a field with formatting needs so that a formatting can be typed. */
export const formattedTyping: Extension = [chosen, maskedCharacters, lastSign, composed, typing, composing];
