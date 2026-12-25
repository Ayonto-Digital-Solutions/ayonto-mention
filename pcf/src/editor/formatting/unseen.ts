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
import { EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state";
import type { Extension, TransactionSpec } from "@codemirror/state";
import { Direction } from "@codemirror/view";
import type { Command, EditorView, KeyBinding } from "@codemirror/view";

import { editorMode } from "../fieldState";
import { pastUnseen } from "../preview";
import { canFormat, continueBlock, removeSign } from "./enter";
import { itemStartingOn, linesOf } from "./lines";
import type { Line } from "./lines";
import { signJustTyped } from "./typing";
import { lineAround, readAs, writtenIn } from "./written";
import type { Span, Written } from "./written";

/** What a line with signs in front starts with. Most lines are none, and nothing is parsed for them. */
const MAY_START = /^[ \t]*(?:>|[-+*]|\d+[.)]|#)/;

/** Where the text of a line starts, behind the signs in front of it. A sign is one as soon as there is a blank behind it. */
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
        if (sign.from < start || blanks === 0) {
            continue;
        }
        start = isItem ? Math.max(own.textFrom, sign.to) : sign === heading ? sign.to + blanks : sign.to + 1;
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

/** The one stretch a transaction changes, or null for several. */
function onlyChange(asked: Transaction): (Span & { readonly insert: string }) | null {
    const changed: (Span & { readonly insert: string })[] = [];
    asked.changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
        changed.push({ from, to, insert: inserted.toString() });
    });
    return changed.length === 1 ? (changed[0] ?? null) : null;
}

/**
 * A change that takes or leaves the signs a line starts with as a person means
 * it, who does not see them: what is typed goes behind them, a line whose start
 * is deleted stays what it is, and one that is joined to another leaves its
 * signs behind.
 */
function besideStart(asked: Transaction): TransactionSpec | null {
    const change = onlyChange(asked);
    if (change === null) {
        return null;
    }
    const written = writtenIn(asked.startState);
    const { from, to, insert } = change;
    const first = lineAround(written.text, from);
    const last = lineAround(written.text, to);
    let next: Span = { from, to };
    const start = startOfText(written, from);
    // Behind a part of the signs the caret is only while somebody writes them.
    const isInFront = from < start && written.text.slice(first.from, from).trim() === "";
    if (isInFront && first.from === last.from) {
        if (from === to ? insert !== "\n" : to > start && to < first.to) {
            next = { from: start, to: Math.max(start, to) };
        }
    } else if (to === last.from && first.from !== last.from && !insert.endsWith("\n") && (from > first.from || insert !== "")) {
        next = { from, to: startOfText(written, to) };
    }
    if (next.from === from && next.to === to) {
        return null;
    }
    const userEvent = asked.annotation(Transaction.userEvent);
    return {
        changes: { ...next, insert },
        selection: { anchor: next.from + insert.length },
        effects: asked.effects,
        scrollIntoView: true,
        ...(userEvent === undefined ? {} : { userEvent }),
    };
}

/** Asked before anything looks at what a change does to the formatting. */
const changes = EditorState.transactionFilter.of((asked) => {
    const isKey = (asked.isUserEvent("delete") || asked.isUserEvent("input.type")) && !asked.isUserEvent("input.type.compose");
    return asked.docChanged && isKey && hasUnseenSigns(asked.startState) ? (besideStart(asked) ?? asked) : asked;
});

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

/** An arrow, or one with the key that goes by words. */
function arrow(towards: "left" | "right"): Command {
    return (view) => {
        const { state } = view;
        if (!isPlainCaret(state)) {
            return false;
        }
        const { head } = state.selection.main;
        const isForward = (towards === "right") === (view.textDirectionAt(head) === Direction.LTR);
        const written = writtenIn(state);
        const line = lineAround(written.text, head);
        let next: number | null = null;
        if (isForward) {
            next = isBehindBreak(written, head + 1) ? head + 2 : null;
        } else {
            const start = startOfText(written, head);
            next = start > line.from && head <= start ? Math.max(0, line.from - 1) : null;
        }
        if (next !== null) {
            view.dispatch({ selection: { anchor: next }, scrollIntoView: true, userEvent: "select" });
            return true;
        }
        stepOver(view, isForward);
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
    return false;
};

export const unseenKeymap: readonly KeyBinding[] = [
    { key: "Enter", run: continueBlock },
    { key: "Backspace", run: backwards, shift: backwards },
    { key: "Mod-Backspace", run: backwards },
    { mac: "Alt-Backspace", run: backwards },
    { key: "Delete", run: forwards },
    { key: "Mod-Delete", run: forwards },
    { mac: "Alt-Delete", run: forwards },
    { key: "ArrowLeft", run: arrow("left") },
    { key: "ArrowRight", run: arrow("right") },
    { key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: arrow("left") },
    { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: arrow("right") },
];
