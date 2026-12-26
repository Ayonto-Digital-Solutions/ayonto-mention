/**
 * Writing next to signs that nobody sees.
 *
 * What a line starts with, the sign of a heading, an item or a quote, is not
 * shown, and neither are the signs around formatted text. So the caret never
 * stands in front of what a line starts with, where the next letter would make
 * characters of it. And a key that moves the caret or deletes goes over signs
 * it finds on its way, to the first thing that can be seen.
 *
 * With the signs shown none of this happens: there every sign is a character.
 */
import { CharCategory, EditorSelection, EditorState, Prec, Transaction, findClusterBreak } from "@codemirror/state";
import type { Extension, TransactionSpec } from "@codemirror/state";
import { Direction } from "@codemirror/view";
import type { Command, EditorView, KeyBinding } from "@codemirror/view";

import { bringsFormatting, editorMode, isSettled } from "../fieldState";
import { atomAt, pastUnseen } from "../preview";
import { canFormat, continueBlock, removeSign, withoutEmptyItem } from "./enter";
import { itemStartingOn, linesOf } from "./lines";
import type { Line } from "./lines";
import { signJustTyped } from "./typing";
import { inFrontOfSigns, wrappedIn } from "./wrapped";
import { lineAround, readAs, writtenIn } from "./written";
import type { Span, Written } from "./written";

/** What a line with signs in front starts with. Most lines are none, and nothing is parsed for them. */
const MAY_START = /^[ \t]*(?:>|[-+*]|\d+[.)]|#)/;

/**
 * Where the text of a line starts, behind the signs in front of it. A sign is
 * one as soon as there is a blank behind it, and that of a quote always is: a
 * blank line in a quote has nothing else.
 */
function textFromOf(text: string, line: Line): number {
    const own = itemStartingOn(line);
    const signs: Span[] = [...line.quoteMarks];
    if (own !== null) {
        signs.push({ from: own.mark.from, to: own.mark.to });
    }
    const [heading] = line.headingMarks;
    if (heading !== undefined) {
        signs.push(heading);
    }
    let start = line.from;
    for (const sign of signs) {
        const isItem = sign.from === own?.mark.from;
        const blanks = /^[ \t]*/.exec(text.slice(sign.to, line.to))?.[0].length ?? 0;
        const isQuote = line.quoteMarks.includes(sign);
        if (sign.from < start || (blanks === 0 && !isQuote)) {
            continue;
        }
        start = isItem ? Math.max(own.textFrom, sign.to) : isQuote ? sign.to + Math.min(blanks, 1) : sign.to + blanks;
    }
    return start;
}

/** Where the text starts on the line a place is on. */
function startOfText(written: Written, at: number): number {
    const { from, to } = lineAround(written.text, at);
    if (!MAY_START.test(written.text.slice(from, to))) {
        return from;
    }
    const line = linesOf(written).find((candidate) => candidate.from === from);
    return line === undefined ? from : textFromOf(written.text, line);
}

/** Whether a line ends at a place, right behind the sign of a quote. */
function isBareQuote({ text, tree }: Written, line: Span, at: number): boolean {
    return at === line.to && at > line.from && text.charAt(at - 1) === ">" && tree.resolveInner(at, -1).name === "QuoteMark";
}

/** Whether a line ends in a backslash that stands for its line break, and a place is behind that. */
function isBehindBreak({ text, tree }: Written, at: number): boolean {
    return text.charAt(at) === "\n" && text.charAt(at - 1) === "\\" && tree.resolveInner(at - 1, 1).name === "HardBreak";
}

/** The place for a caret: behind the signs its line starts with, and in front of the one it ends with. */
function placeFor(written: Written, at: number): number {
    const start = startOfText(written, at);
    if (at < start) {
        return start;
    }
    return isBehindBreak(written, at) ? at - 1 : at;
}

function hasUnseenSigns(state: EditorState): boolean {
    return canFormat(state) && state.facet(editorMode) === "edit";
}

/** Text that takes the place of a stretch. */
interface Replaced extends Span {
    readonly insert: string;
}

/** The one stretch a transaction changes, or null for several. */
function onlyChange(asked: Transaction): Replaced | null {
    const changed: Replaced[] = [];
    asked.changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
        changed.push({ from, to, insert: inserted.toString() });
    });
    return changed.length === 1 ? (changed[0] ?? null) : null;
}

/**
 * The text of the lines in a stretch that goes from the start of one up to the
 * start of another, or null for any other. Three clicks select a line together
 * with its line break, and nobody who does that means the line below.
 */
function textOfLines(written: Written, { from, to }: Span): Span | null {
    const { text } = written;
    const [first, last] = [lineAround(text, from), lineAround(text, to)];
    const start = startOfText(written, from);
    // Whoever selects all of several lines starts anew.
    const isEverything = from === 0 && to === text.length && (to > last.from || first.to < last.from - 1);
    const isWhole = first.from !== last.from && from <= start && to <= startOfText(written, to) && !isEverything;
    return isWhole ? { from: Math.max(from, start), to: last.from - 1 } : null;
}

/** The state with only the text of the lines selected that are, or null where it is something else. */
export function withLinesSelected(state: EditorState): EditorState | null {
    const lines = textOfLines(writtenIn(state), state.selection.main);
    return lines === null ? null : state.update({ selection: { anchor: lines.from, head: lines.to }, filter: false }).state;
}

/**
 * A change that takes or leaves the signs a line starts with as a person means
 * it, who does not see them: what is typed goes behind them, a line whose start
 * is deleted stays what it is, and one that is joined to another leaves its
 * signs behind. Only with all of its text a line loses them.
 */
function besideStart(asked: Transaction, written: Written, { from, to, insert }: Replaced): Replaced | null {
    const first = lineAround(written.text, from);
    const last = lineAround(written.text, to);
    const start = startOfText(written, from);
    const isSelected = !asked.startState.selection.main.empty;
    if (from === to) {
        if (from === start && isBareQuote(written, first, from) && /^\S/.test(insert) && asked.isUserEvent("input.type")) {
            // Written as a quote is where it has a text.
            return { from, to, insert: ` ${insert}` };
        }
        // Behind a part of the signs the caret is only while somebody writes them.
        const isInFront = from < start && written.text.slice(first.from, from).trim() === "";
        return isInFront && !insert.includes("\n") ? { from: start, to: start, insert } : null;
    }
    if (first.from === last.from) {
        const isLine = from === first.from && to === last.to;
        // A key at the caret takes the signs themselves, where nothing else could be done with them.
        if (from >= start || isLine || (!isSelected && to <= start)) {
            return null;
        }
        return { from: start, to: Math.max(start, to), insert };
    }
    const lastStart = startOfText(written, to);
    const isInSigns = to <= lastStart;
    const lines = textOfLines(written, { from, to });
    if (lines !== null && !/^$|^\n|\n$/.test(insert)) {
        return { ...lines, insert };
    }
    if (from === first.from && lines !== null) {
        // Whole lines, up to the start of another one. That one stays what it is.
        const signs = insert === "" || insert.endsWith("\n") ? "" : written.text.slice(last.from, lastStart);
        return to === last.from && signs === ""
            ? null
            : { from, to: last.from + signs.length, insert: signs + insert };
    }
    const isAll = from === first.from && to === last.to;
    const next = {
        from: isAll ? from : Math.max(from, start),
        to: !isInSigns ? to : insert.endsWith("\n") ? last.from : lastStart,
    };
    return next.from === from && next.to === to ? null : { ...next, insert };
}

/** Whether there is an address in a text that a click would open. */
function hasAddress(text: string): boolean {
    let isThere = false;
    readAs(text).tree.iterate({
        enter({ name }) {
            isThere = isThere || name === "URL";
        },
    });
    return isThere;
}

/**
 * What is written over the text of a link, and nothing else that can be seen,
 * is the new text of it. A mouse selects some of what stands around that text
 * as well, more or less of it depending on where it began. Whoever selects all
 * there is starts anew, without an address nobody sees. And another address
 * takes the place of all of the link: a click would open the old one.
 */
function insideLink({ startState }: Transaction, written: Written, { from, to, insert }: Replaced): Replaced | null {
    if (from === to || insert === "" || (from === 0 && to === written.text.length)) {
        return null;
    }
    const [first, last] = [pastUnseen(startState, from, true), pastUnseen(startState, to, false)];
    const link = wrappedIn(written, { from, to }).find(
        ({ kind, inside }) => kind === "link" && from <= inside.from && inside.from <= first && last <= inside.to && inside.to <= to,
    );
    if (link === undefined) {
        return null;
    }
    return hasAddress(insert) ? { from: Math.min(from, link.from), to: Math.max(to, link.to), insert } : { ...link.inside, insert };
}

/** The same key with another change, or as it is where nothing about it is to change. */
function changedInstead(asked: Transaction): Transaction | TransactionSpec {
    const change = onlyChange(asked);
    if (change === null) {
        return asked;
    }
    const written = writtenIn(asked.startState);
    const beside = besideStart(asked, written, change);
    const next = insideLink(asked, written, beside ?? change) ?? beside;
    if (next === null) {
        return asked;
    }
    const { from, to, insert } = next;
    const userEvent = asked.annotation(Transaction.userEvent);
    return {
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        effects: asked.effects,
        scrollIntoView: true,
        ...(asked.annotation(bringsFormatting) === true ? { annotations: bringsFormatting.of(true) } : {}),
        ...(userEvent === undefined ? {} : { userEvent }),
    };
}

/** Whether a text is one paragraph, and neither several nor a list, a heading or anything else with a place of its own. */
function isWords(text: string): boolean {
    const { firstChild } = readAs(text).tree.topNode;
    return firstChild?.name === "Paragraph" && firstChild.nextSibling === null;
}

/** What a person does to the text by hand. Copied paragraphs, lists and headings have found their place already. */
function isByHand(asked: Transaction): boolean {
    const event = asked.annotation(Transaction.userEvent) ?? "";
    const isPlaced = asked.annotation(bringsFormatting) === true && !isWords(onlyChange(asked)?.insert ?? "");
    return /^(?:delete(?:\..+)?|input|input\.type|input\.paste|input\.drop)$/.test(event) && !isPlaced && asked.annotation(isSettled) !== true;
}

/** Asked before anything looks at what a change does to the formatting. */
const changes = EditorState.transactionFilter.of((asked) =>
    asked.docChanged && isByHand(asked) && hasUnseenSigns(asked.startState) ? changedInstead(asked) : asked,
);

/**
 * Asked about what has become of a change. Not about typing: a sign written by
 * hand has the caret right behind it, and may still become another one.
 */
const places = EditorState.transactionFilter.of((asked) => {
    const { main, ranges } = asked.newSelection;
    const isMoved = asked.selection !== undefined || asked.docChanged;
    if (!isMoved || !main.empty || ranges.length > 1 || asked.isUserEvent("input.type") || !hasUnseenSigns(asked.startState)) {
        return asked;
    }
    const { from, to } = asked.newDoc.lineAt(main.head);
    const line = asked.newDoc.sliceString(from, to);
    if (!MAY_START.test(line) && !(main.head === to && line.endsWith("\\"))) {
        return asked;
    }
    const written = asked.docChanged ? readAs(asked.newDoc.toString()) : writtenIn(asked.startState);
    const place = placeFor(written, main.head);
    if (place === main.head) {
        return asked;
    }
    const caret = EditorSelection.cursor(place, main.assoc, main.bidiLevel ?? undefined, main.goalColumn);
    return [asked, { selection: EditorSelection.create([caret]), sequential: true }];
});

export const unseenSigns: Extension = [changes, Prec.highest(places)];

/** Puts the caret on the other side of the signs next to it. The key goes on from there. */
function stepOver(view: EditorView, isForward: boolean): void {
    const { head } = view.state.selection.main;
    const place = pastUnseen(view.state, head, isForward);
    if (place !== head) {
        view.dispatch({ selection: { anchor: place } });
    }
}

function isPlainCaret(state: EditorState): boolean {
    return hasUnseenSigns(state) && state.selection.ranges.length === 1 && state.selection.main.empty;
}

/** Where an arrow leads from the edge of a line with signs: past all of them at once. Null anywhere else. */
function pastEdge(state: EditorState, head: number, isForward: boolean): number | null {
    const written = writtenIn(state);
    if (isForward) {
        return isBehindBreak(written, head + 1) ? head + 2 : null;
    }
    const line = lineAround(written.text, head);
    const start = startOfText(written, head);
    return start > line.from && inFrontOfSigns(written, head) <= start ? Math.max(0, line.from - 1) : null;
}

function leadsForward(view: EditorView, towards: "left" | "right"): boolean {
    return (towards === "right") === (view.textDirectionAt(view.state.selection.main.head) === Direction.LTR);
}

/** An arrow, or one with the key that goes by words. */
function arrow(towards: "left" | "right"): Command {
    return (view) => {
        const { state } = view;
        if (!isPlainCaret(state)) {
            return false;
        }
        const isForward = leadsForward(view, towards);
        const next = pastEdge(state, state.selection.main.head, isForward);
        if (next !== null) {
            view.dispatch({ selection: { anchor: next }, scrollIntoView: true, userEvent: "select" });
            return true;
        }
        stepOver(view, isForward);
        return false;
    };
}

/**
 * Selects to the start of the line, and not further than to the start of its text.
 * One key of the Mac means the line of the text, wherever it is wrapped.
 */
const selectToStart = (isWrapped: boolean): Command => (view) => {
    const { state } = view;
    if (!hasUnseenSigns(state) || state.selection.ranges.length > 1) {
        return false;
    }
    const { main } = state.selection;
    const start = startOfText(writtenIn(state), main.head);
    if (isWrapped && view.moveToLineBoundary(main, false).head >= start) {
        return false;
    }
    view.dispatch({ selection: { anchor: main.anchor, head: Math.min(main.head, start) }, scrollIntoView: true, userEvent: "select" });
    return true;
};

/** Whether nothing that can be seen is left between a place and the start or the end of the text. */
function isAtEnd(state: EditorState, head: number, isForward: boolean): boolean {
    const written = writtenIn(state);
    if (isForward) {
        return pastUnseen(state, Math.max(head, startOfText(written, head)), true) === state.doc.length;
    }
    return lineAround(written.text, head).from === 0 && pastUnseen(state, head, false) <= startOfText(written, head);
}

/** An arrow with Shift: what the key adds to the selection, or takes from it, is something that is shown. */
function selecting(towards: "left" | "right"): Command {
    return (view) => {
        const { state } = view;
        if (!hasUnseenSigns(state) || state.selection.ranges.length > 1) {
            return false;
        }
        const { anchor, head } = state.selection.main;
        const isForward = leadsForward(view, towards);
        if (isAtEnd(state, head, isForward)) {
            return true;
        }
        const next = pastEdge(state, head, isForward);
        if (next !== null) {
            view.dispatch({ selection: { anchor, head: next }, scrollIntoView: true, userEvent: "select" });
            return true;
        }
        const start = startOfText(writtenIn(state), head);
        const place = pastUnseen(state, isForward ? Math.max(head, start) : head, isForward);
        if (place !== head) {
            view.dispatch({ selection: { anchor, head: place } });
        }
        return false;
    };
}

const backwards: Command = (view) => {
    if (removeSign(view)) {
        return true;
    }
    const { state } = view;
    if (isPlainCaret(state) && !signJustTyped(state)) {
        const { head } = state.selection.main;
        const start = startOfText(writtenIn(state), head);
        const place = pastUnseen(state, head, false);
        if (place === 0 && head > 0) {
            // In front of the first letter there is nothing to delete.
            return true;
        }
        // Where the start of a line could not be taken off, the key takes its
        // signs, which are seen then. In front of the first letter of a line it
        // takes the line break, and the caret stays with that letter.
        if (start < place) {
            stepOver(view, false);
        }
    }
    return false;
};

/**
 * How far a key goes that deletes a word: over what is shown, wherever there
 * are signs in between. A blank at the caret goes with the word behind it. Null
 * where the line ends first.
 */
function pastWord(state: EditorState, isForward: boolean): number | null {
    const { head } = state.selection.main;
    const line = state.doc.lineAt(head);
    const { to, text } = line;
    const from = Math.min(head, Math.max(line.from, startOfText(writtenIn(state), head)));
    const categorize = state.charCategorizer(head);
    let category: CharCategory | null = null;
    let place = head;
    for (;;) {
        const start = Math.min(to, Math.max(from, pastUnseen(state, place, isForward)));
        if (start === (isForward ? to : from)) {
            break;
        }
        const atom = atomAt(state, start, isForward);
        const next = atom === null ? line.from + findClusterBreak(text, start - line.from, isForward) : isForward ? atom.to : atom.from;
        if (atom !== null && text.startsWith("![", atom.from - line.from)) {
            // An image is no part of the word it stands next to, and goes for itself.
            place = category === null ? next : place;
            break;
        }
        // Of a character with a backslash only the character is shown.
        const shown = text.slice(Math.min(start, next) - line.from, Math.max(start, next) - line.from).replace(/^\\(?=.)/, "");
        const is = categorize(shown);
        if (category !== null && is !== category) {
            break;
        }
        category = shown === " " && place === head ? null : is;
        place = next;
    }
    return place === head ? null : place;
}

/** Deletes the word next to the caret, and the blank between them. */
function deleteWord(isForward: boolean): Command {
    return (view) => {
        const { state } = view;
        const { head } = state.selection.main;
        const place = isPlainCaret(state) && !(!isForward && signJustTyped(state)) ? pastWord(state, isForward) : null;
        if (place === null) {
            return false;
        }
        view.dispatch({
            changes: { from: Math.min(head, place), to: Math.max(head, place) },
            userEvent: isForward ? "delete.forward" : "delete.backward",
            scrollIntoView: true,
        });
        return true;
    };
}

function oneOf(...commands: readonly Command[]): Command {
    return (view) => commands.some((command) => command(view));
}

/**
 * Deletes a line break in front of an empty item. Right below a text the sign of
 * such an item would make a heading of it, so an empty line has to stay in
 * between, and the key would do nothing: the sign goes along with the line.
 */
function joinEmptyItem(view: EditorView): boolean {
    const { state } = view;
    const { head } = state.selection.main;
    const deleting = { changes: { from: head, to: head + 1 }, userEvent: "delete.forward" };
    if (state.sliceDoc(head, head + 1) !== "\n" || !state.update(deleting).newDoc.eq(state.doc)) {
        return false;
    }
    const bare = withoutEmptyItem(writtenIn(state), head);
    if (bare === null) {
        return false;
    }
    const joined = state.update({ changes: bare, filter: false }).state.update(deleting);
    view.dispatch({ ...deleting, changes: bare.compose(joined.changes), annotations: isSettled.of(true), scrollIntoView: true });
    return true;
}

const forwards: Command = (view) => {
    const { state } = view;
    if (!isPlainCaret(state)) {
        return false;
    }
    const { head } = state.selection.main;
    if (isBehindBreak(writtenIn(state), head + 1)) {
        view.dispatch({ changes: { from: head, to: head + 2 }, userEvent: "delete.forward", scrollIntoView: true });
        return true;
    }
    stepOver(view, true);
    return joinEmptyItem(view);
};

export const unseenKeymap: readonly KeyBinding[] = [
    { key: "Enter", run: continueBlock },
    { key: "Backspace", run: backwards, shift: backwards },
    { key: "Mod-Backspace", mac: "Alt-Backspace", run: oneOf(backwards, deleteWord(false)) },
    { mac: "Mod-Backspace", run: backwards },
    { key: "Delete", run: forwards },
    { key: "Mod-Delete", mac: "Alt-Delete", run: oneOf(forwards, deleteWord(true)) },
    { mac: "Mod-Delete", run: forwards },
    { key: "ArrowLeft", run: arrow("left"), shift: selecting("left") },
    { key: "ArrowRight", run: arrow("right"), shift: selecting("right") },
    { key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: arrow("left"), shift: selecting("left") },
    { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: arrow("right"), shift: selecting("right") },
    { key: "Home", shift: selectToStart(true) },
    { mac: "Cmd-ArrowLeft", shift: selectToStart(true) },
    { mac: "Ctrl-a", shift: selectToStart(false) },
    // It changes places of the characters next to the caret, and one of them could be a sign. Nor is it the browser's to do.
    { mac: "Ctrl-t", run: ({ state }) => hasUnseenSigns(state) },
];
