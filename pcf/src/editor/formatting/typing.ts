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
import { StateEffect, StateField, EditorState, Transaction } from "@codemirror/state";
import type { ChangeSet, Extension, Text, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { editorMode, fieldReading, readingAfter } from "../fieldState";
import { isLocked } from "../lock";
import { asCharacter, startOfWritten } from "./characters";
import { INLINE_KINDS, applied, formatInline, hasFormat, inFrontOfSigns, insideOf, kindOf, kindsAt } from "./inline";
import type { InlineKind } from "./inline";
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

/** Several changes, one after the other, and the document they lead to. */
interface Course {
    readonly written: Written;
    readonly changes: ChangeSet | null;
}

function follow(course: Course, next: ChangeSet, after: Written): Course {
    return { written: after, changes: course.changes === null ? next : course.changes.compose(next) };
}

function edited(course: Course, edits: readonly Edit[]): Course {
    const { changes, after } = applied(course.written.text, edits);
    return changes.empty ? course : follow(course, changes, readAs(after));
}

function formatted(course: Course, stretch: Span, kind: InlineKind, on: boolean): Course {
    const changes = formatInline(course.written, stretch, kind, on);
    if (changes === null) {
        return course;
    }
    return follow(course, changes, readAs(textAfter(course.written.text, changes)));
}

function textAfter(text: string, changes: ChangeSet): string {
    let after = "";
    let at = 0;
    changes.iterChanges((from, to, _fromAfter, _toAfter, inserted) => {
        after += text.slice(at, from) + inserted.toString();
        at = to;
    }, true);
    return after + text.slice(at);
}

/** A stretch of the document a course started from, as it is now. */
function now({ changes }: Course, { from, to }: Span): Span {
    if (changes === null) {
        return { from, to };
    }
    const start = changes.mapPos(from, 1);
    return { from: start, to: Math.max(start, changes.mapPos(to, -1)) };
}

/** Formatted text a change reaches into, as it is behind that change. */
interface Reached {
    readonly kind: InlineKind;
    readonly sign: string;
    /** What is left of its signs. */
    readonly signs: readonly Span[];
    readonly inside: Span;
    /** False when only its signs were deleted: then it is the formatting that was meant. */
    readonly kept: boolean;
}

/** A change to a text, and what it is asked about it. */
interface Change {
    readonly changes: ChangeSet;
    readonly before: Written;
    readonly after: Written;
    readonly inSource: boolean;
    /** Whether a line break is written. */
    readonly breaksLine: boolean;
}

/** Which formatted text is looked at: what a change touches, also what is inside of that, or what is next to it. */
type Reach = "touched" | "inside" | "beside";

/** Signs a person writes formatting with by hand. Whoever types one of them is not helped along. */
const WRITTEN_BY_HAND = /[*_~=`[\]\\<]/;

/** Whether a sign is still one, and not a character of the text. */
function isSign({ tree }: Written, { from, to }: Span): boolean {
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

/** From where to where formatted text stands wall to wall around a change. */
function wallToWall({ tree }: Written, changes: ChangeSet): Span {
    let from = Infinity;
    let to = 0;
    changes.iterChangedRanges((start, end) => {
        from = Math.min(from, start);
        to = Math.max(to, end);
    }, true);
    for (let grown = true; grown; ) {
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
function brokenBy({ changes, before, after, inSource, breaksLine }: Change, reach: Reach = "touched"): readonly Reached[] {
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
const LINE_START = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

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

/** The document without the signs of some formatted text. */
function withoutSigns(course: Course, reached: readonly Reached[]): Course {
    return edited(
        course,
        reached.flatMap(({ signs }) => signs).map(({ from, to }): Edit => ({ from, to, insert: "" })),
    );
}

/** Puts signs that lost their hold where they have one: around the text of each line, or nowhere. */
function mended(course: Course, reached: readonly Reached[]): Course {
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
        current = formatted(current, now(current, stretch), kind, false);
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

/**
 * What Backspace deletes where the character in front of the caret is not what
 * is meant. In front of the first letter of a line that starts formatted it is
 * the line break, as it is where nothing is formatted: whoever pressed Enter in
 * the middle of a bold word takes that back with it. And a character written
 * with a backslash goes together with that.
 */
function otherDeletion(asked: Transaction): Transaction | null {
    const { startState } = asked;
    const { empty, head } = startState.selection.main;
    if (!asked.isUserEvent("delete.backward") || !empty || startState.facet(editorMode) === "source") {
        return null;
    }
    const written = writtenIn(startState);
    const { from } = lineAround(written.text, head);
    let isOnLine = true;
    asked.changes.iterChangedRanges((start) => {
        isOnLine = isOnLine && start >= from;
    });
    const start = startOfWritten(written, head);
    let deleted: Span;
    if (start !== null && asked.newDoc.length === written.text.length - 1) {
        deleted = { from: start, to: head };
    } else if (isOnLine && from > 0 && from < head && inFrontOfSigns(written, head) === from) {
        deleted = { from: from - 1, to: from };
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

/** A character that looks like a sign of the text it is typed into, written so that it is none. */
function correctedCharacter({ before, after }: Change, typed: Typed): TransactionSpec | null {
    const written = asCharacter({ before, after, char: typed.text, at: typed.from });
    return written === null
        ? null
        : { changes: written.changes, selection: { anchor: written.caret }, effects: setChosen.of(null), sequential: true };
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
    const all = typedBy(asked).map((typed): Typed => ({ ...typed, text: bare(typed.text) }));
    const remembered = startState.field(chosen);
    const caret = asked.newSelection.main.head;
    const typed = all.find(({ to }) => to === caret) ?? null;
    const change: Change = {
        changes: asked.changes,
        before: writtenIn(startState),
        after: readAs(asked.newDoc.toString()),
        inSource: startState.facet(editorMode) === "source",
        breaksLine: all.some(({ text }) => text.includes("\n")),
    };
    const { before, after, breaksLine } = change;
    const isOneCharacter = typed?.text.length === 1 && asked.newDoc.length === startState.doc.length + 1;
    const corrected = remembered === null && isOneCharacter && !change.inSource ? correctedCharacter(change, typed) : null;
    if (corrected !== null) {
        return [asked, corrected];
    }
    if (remembered === null && all.some(({ text }) => WRITTEN_BY_HAND.test(text))) {
        return asked;
    }
    const reached = brokenBy(change, "beside");
    const wanted = remembered?.kinds ?? kindsAt(before, startState.selection.main.head);
    // Where signs meet, those that are left can be read in another order.
    const isSame = typed !== null || sameKinds(wanted, kindsAt(after, caret));
    if (remembered === null && reached.length === 0 && isSame) {
        return asked;
    }
    const allowed = signsShown(before) + all.reduce((count, { text }) => count + signsIn(text), 0);
    if (remembered === null && typed !== null && !breaksLine && isWhole(change, reached, allowed)) {
        return asked;
    }

    // With what an input method wrote just before, or what could not be formatted yet, which waited for this.
    const waiting = remembered === null ? caret : asked.changes.mapPos(remembered.from, -1);
    const isBlank = typed?.text.trim() === "";
    const stretch =
        typed !== null && remembered !== null && !isBlank ? { from: Math.min(typed.from, waiting), to: typed.to } : null;
    const { written, changes } = mendedBest(change, allowed, (course) =>
        stretch === null ? course : withKinds(course, stretch, wanted),
    );
    if (changes !== null && (!writesOnlySigns(after.text, changes) || !staysFormatted(written.text))) {
        // Signs that would not fit any more are not worth the formatting of the whole field.
        return asked;
    }
    // Behind a letter the caret stays with it, in front of the sign that closes.
    const behind = changes?.mapPos(caret, isBlank ? 1 : -1) ?? caret;
    const place = typed === null && remembered !== null ? insideAgain(written, behind, wanted) : behind;
    // Nobody writes code from one line to the next.
    const kinds = breaksLine ? new Set([...wanted].filter((kind) => kind !== "code")) : wanted;
    const from = changes?.mapPos(waiting, -1) ?? waiting;
    // Right behind a word a bracket cannot be bold, but what comes behind the bracket can.
    const isWaiting = !breaksLine && from < place && /^[^\p{L}\p{N}]*[^\p{L}\p{N}\s][^\p{L}\p{N}]*$/u.test(written.text.slice(from, place));
    // A blank is typed in no formatting and forgets none. Neither does deleting what had it.
    const goesOn = typed === null || isBlank;
    let next = goesOn ? choose(written, place, kinds) : setChosen.of(null);
    if (isWaiting && !sameKinds(kinds, kindsAt(written, place))) {
        next = setChosen.of({ kinds, from, to: place });
    }
    return [
        asked,
        {
            ...(changes === null ? {} : { changes }),
            selection: { anchor: place },
            effects: next,
            sequential: true,
        },
    ];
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
export const formattedTyping: Extension = [chosen, composed, typing, composing];
