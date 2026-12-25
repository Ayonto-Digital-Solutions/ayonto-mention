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
import { ChangeSet, StateEffect, StateField, EditorState, Transaction } from "@codemirror/state";
import type { Extension, Text, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { editorMode, fieldReading, readingAfter } from "../fieldState";
import { isLocked } from "../lock";
import { asCharacter, signsInWords, startOfWritten, wordGoingOn } from "./characters";
import { INLINE_KINDS, applied, hasFormat, inFrontOfSigns, insideOf, kindOf, kindsAt } from "./inline";
import type { InlineKind } from "./inline";
import { masked, maskedCharacters, masksOf } from "./masks";
import { LINE_START, brokenBy, edited, formatted, mended, now, signsOutOfCode, textAfter, withoutSigns } from "./mending";
import type { Change, Course, Reached } from "./mending";
import { lineAround, readAs, signsIn, signsShown, staysFormatted, writtenIn } from "./written";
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

/** Everything a transaction wrote. */
function typedBy(transaction: Transaction): readonly Typed[] {
    const typed: Typed[] = [];
    transaction.changes.iterChanges((_from, _to, from, to, inserted) => {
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
 * What was typed, without what a new line starts with: Enter in a list writes
 * the sign of the next item along with the line break.
 */
function bare(text: string): string {
    const start = text.startsWith("\n") ? LINE_START.exec(text.slice(1))?.[0] : undefined;
    return start === text.slice(1) ? "\n" : text;
}

/** The changes this looks at: a key that writes, a line break, a key that deletes. */
function isByHand(event: string | undefined): boolean {
    return event === "input" || event === "input.type" || event?.startsWith("delete") === true;
}

/**
 * Whether changes put in and take out nothing but signs. Whatever else goes
 * wrong here, no letter may ever be lost over it.
 */
function writesOnlySigns(text: string, changes: ChangeSet): boolean {
    let only = true;
    changes.iterChanges((from, to, _from, _to, inserted) => {
        only = only && /^[*_~=`\\]*$/.test(text.slice(from, to) + inserted.toString());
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
    return (
        onlyGrew &&
        (shown < signsShown(before) || (shown <= allowed && reached.every(({ kind, inside }) => hasFormat(after, inside, kind))))
    );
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
    const start = startOfWritten(written, isForward ? head + 2 : head);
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

/**
 * The text without a character that was typed, and nothing else than that: a
 * selection it replaced is gone. Null when that held more than plain letters.
 */
function withoutTyped({ changes, before, after }: Change, { from, to }: Typed): Written | null {
    let isPlain = true;
    changes.iterChangedRanges((start, end) => {
        isPlain = isPlain && !/[*_~=`\\\n]/.test(before.text.slice(start, end));
    }, true);
    if (!isPlain) {
        return null;
    }
    const text = after.text.slice(0, from) + after.text.slice(to);
    return text === before.text ? before : readAs(text);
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
    // What is chosen is settled with the text behind the caret. Only what the sign just before was is not.
    const written = remembered === null || head !== typed.to ? asCharacter(character) : wordGoingOn(character);
    const text = written === null ? "" : textAfter(change.after.text, written.changes);
    if (written === null || !staysFormatted(text)) {
        return null;
    }
    // It stays behind the space a pick wrote, when the character went in front of that.
    const caret = head === typed.to ? written.caret : written.changes.mapPos(head, 1);
    return {
        changes: written.changes,
        selection: { anchor: caret },
        effects: [choose(readAs(text), caret, remembered?.kinds ?? written.kinds), masked(written.masked)],
        sequential: true,
    };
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

function withFormatting(asked: Transaction): Transaction | readonly TransactionSpec[] {
    const { startState } = asked;
    const event = asked.annotation(Transaction.userEvent);
    if (!asked.docChanged || startState.field(fieldReading).kind !== "formatted") {
        return asked;
    }
    // Text that was cut out of bold text and is put back there is bold again.
    const isPastedIn = event === "input.paste" && startState.field(chosen) !== null;
    if (!isByHand(event) && !(isPastedIn && typedBy(asked).every(({ text }) => !text.includes("\n")))) {
        return asked;
    }
    const other = otherDeletion(asked);
    if (other !== null) {
        return other;
    }
    if (readingAfter(asked).kind !== "formatted") {
        // It becomes plain text, and that is settled elsewhere.
        return asked;
    }
    const all = typedBy(asked).map((written): Typed => ({ ...written, text: bare(written.text) }));
    const remembered = startState.field(chosen);
    const head = asked.newSelection.main.head;
    const asWritten: Change = {
        changes: asked.changes,
        before: writtenIn(startState),
        after: readAs(asked.newDoc.toString()),
        inSource: startState.facet(editorMode) === "source",
        breaksLine: all.some(({ text }) => text.includes("\n")),
    };
    const there = kindsAt(asWritten.before, startState.selection.main.head);
    const wanted = remembered?.kinds ?? there;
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
    if (remembered === null && all.some(({ text }) => WRITTEN_BY_HAND.test(text))) {
        return asked;
    }

    const typedLast = all.find(({ to }) => to === head) ?? null;
    // What an input method wrote just before, or what could not be formatted yet, waited for this.
    const waitedFrom = remembered === null ? head : asked.changes.mapPos(remembered.from, -1);
    const isPlain = wanted.size === 0 && there.size === 0;
    const opening =
        typedLast === null || remembered === null || isPlain || wanted.has("code") || asWritten.inSource
            ? []
            : openingSigns(asWritten, typedLast, waitedFrom);
    const isOutOfCode =
        typedLast !== null &&
        isSingle &&
        remembered !== null &&
        !wanted.has("code") &&
        startState.selection.main.empty &&
        there.has("code");
    const start: Further = isOutOfCode
        ? behindCode(asWritten, typedLast)
        : { change: asWritten, made: ChangeSet.empty(asWritten.after.text.length) };
    const typing = { head, waitedFrom, typed: typedLast, isChosen: remembered !== null, wanted };
    const settled = settledTyping(furtherChanged(start, opening), typing, all);
    if (settled === null) {
        return asked;
    }
    if ((settled.isAsWanted && settled.shown >= signsShown(asWritten.before)) || asWritten.inSource) {
        return [asked, settled.spec];
    }
    // A character of the text became one of the signs, or could have. In the middle of a word it is never meant to.
    const signs = signsInWords(asWritten.before, startState.selection.main.head);
    const inWords = signs.map(({ insert, ...at }): Edit => {
        const from = start.made.mapPos(asked.changes.mapPos(at.from, 1), 1);
        return { from, to: from, insert };
    });
    const moved = opening.map(({ from, to, insert }) => ({ from: start.made.mapPos(from, 1), to: start.made.mapPos(to, 1), insert }));
    const kept = inWords.length === 0 ? null : settledTyping(furtherChanged(start, [...inWords, ...moved]), typing, all);
    const isBetter = kept !== null && (settled.isAsWanted ? kept.shown > settled.shown : kept.isAsWanted);
    return [asked, isBetter ? kept.spec : settled.spec];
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
    const stretch = typed !== null && isChosen && !isBlank ? { from: Math.min(typed.from, waiting), to: typed.to } : null;
    const { written, changes } = mendedBest(change, allowed, (course) => {
        if (stretch === null || typed === null) {
            return course;
        }
        const whole = withKinds(course, stretch, wanted);
        const isAlone = typed.text === "@" && !sameKinds(wanted, kindsAt(whole.written, now(whole, typed).to));
        return isAlone ? withKinds(course, typed, wanted) : whole;
    });
    if (!staysFormatted(written.text) || (changes !== null && !writesOnlySigns(after.text, changes))) {
        // Signs that would not fit any more are not worth the formatting of the whole field.
        return null;
    }
    // Behind a letter the caret stays with it, in front of the sign that closes.
    const behind = changes?.mapPos(caret, isBlank ? 1 : -1) ?? caret;
    const place = typed === null && isChosen ? insideAgain(written, behind, wanted) : behind;
    // Nobody writes code from one line to the next.
    const kinds = breaksLine ? new Set([...wanted].filter((kind) => kind !== "code")) : wanted;
    const from = changes?.mapPos(waiting, -1) ?? waiting;
    const isWaiting = !breaksLine && from < place && waitsForMore(written.text, from, place);
    // A blank is typed in no formatting and forgets none. Neither does deleting what had it.
    const goesOn = typed === null || isBlank;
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
        isAsWanted: stretch === null || sameKinds(wanted, kindsAt(written, place)),
    };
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

const typing = EditorState.transactionFilter.of((asked) => {
    try {
        return withFormatting(asked);
    } catch {
        // The key does what it does anywhere else.
        return asked;
    }
});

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
    let course: Course = { written: after, changes: null };
    if (since !== null) {
        const before = readAs(since.before.toString());
        let typed = "";
        since.changes.iterChanges((_from, _to, _fromAfter, _toAfter, inserted) => {
            typed += inserted.toString();
        });
        const change = { ...since, before, after, inSource: state.facet(editorMode) === "source", breaksLine: false };
        course = mendedBest(change, signsShown(before) + signsIn(typed), (made) => made);
    }
    if (value !== null && value.from < value.to) {
        course = withKinds(course, now(course, value), value.kinds);
    }
    const { written, changes } = course;
    const isSound = changes === null || (writesOnlySigns(after.text, changes) && staysFormatted(written.text));
    const { head } = state.selection.main;
    const isBehindBlank = /\s/.test(after.text.charAt(head - 1));
    const place = (isSound ? changes : null)?.mapPos(head, isBehindBlank ? 1 : -1) ?? head;
    const kinds = isBehindBlank ? (value ?? since)?.kinds : undefined;
    view.dispatch({
        ...(changes === null || !isSound ? {} : { changes, selection: { anchor: place } }),
        effects: [settled.of(null), kinds === undefined ? setChosen.of(null) : choose(isSound ? written : after, place, kinds)],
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
export const formattedTyping: Extension = [chosen, maskedCharacters, composed, typing, composing];
