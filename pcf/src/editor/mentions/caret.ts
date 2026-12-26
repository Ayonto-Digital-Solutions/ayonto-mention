/**
 * Where the caret stands at a name with its round sign.
 *
 * The sign is drawn in place of the "@". A caret between the two looks as if it
 * stood in front of the name, but what is typed there goes behind the "@": the
 * person is not mentioned any more, and an "@" shows that nobody wrote. So the
 * caret never stands there. It stands in front of the sign, or, for a key that
 * comes from there, behind the first letter of the name.
 *
 * While somebody types, the caret stays where that puts it: whoever writes an
 * "@" in front of a name that is known goes on behind it, and is asked whom to
 * mention with the next letter.
 */
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, findClusterBreak } from "@codemirror/state";
import type { Transaction, TransactionSpec } from "@codemirror/state";
import { Direction } from "@codemirror/view";
import type { Command } from "@codemirror/view";

import { editorMode } from "../fieldState";
import { pastUnseen } from "../preview";
import { contentTakenUp } from "../takeOver";
import { isShown, picker } from "./pickerState";
import { mentions } from "./tracking";

/**
 * The place behind the first letter from a place on. A backslash in front of a
 * character shows nothing, and a character can be written as a reference to it.
 */
function behindLetter(state: EditorState, place: number): number {
    const node = syntaxTree(state).resolveInner(place, 1);
    if (node.name === "Entity" && node.from === place) {
        return node.to;
    }
    const { from, text } = state.doc.lineAt(place);
    const letter = place - from + (text.charAt(place - from) === "\\" ? 1 : 0);
    return from + findClusterBreak(text, letter);
}

/**
 * The place for a caret that would stand between a sign and its name, or null
 * when it can stand where it is. A key that comes from in front of the sign goes on.
 */
function placeBeside(state: EditorState, at: number, comesFrom: number | null): number | null {
    for (const span of state.field(mentions).spans) {
        // Signs of formatting between the two are not seen either.
        const name = span.from < at ? pastUnseen(state, span.at + 1, true) : span.from;
        if (span.from < at && at <= name) {
            const isOnTheWay = comesFrom !== null && span.from <= comesFrom && comesFrom < at;
            return isOnTheWay ? Math.min(behindLetter(state, name), span.to) : span.from;
        }
    }
    return null;
}

/**
 * Where a key takes the caret from, or null for one that is put somewhere. The
 * editor brings into sight what a key does; a click and a tap are in sight.
 */
function keyFrom({ startState, scrollIntoView }: Transaction): number | null {
    return scrollIntoView ? startState.selection.main.from : null;
}

/** An "@", or the backslash in front of one, with nothing but signs behind it. */
const BEHIND_SIGN = /(?:@[^\p{L}\p{N}\s]*|\\)$/u;

/**
 * The state in which the caret stands somewhere it was not put: something was
 * deleted next to it, the signs are not shown any more, or a name has come to be
 * known. Null where nothing of that is so, and while people are asked for.
 */
function stateLeft(asked: Transaction): EditorState | null {
    const { head } = asked.newSelection.main;
    const { from, text } = asked.newDoc.lineAt(head);
    // First, because everything else takes the state after the change.
    if (asked.isUserEvent("input") || !BEHIND_SIGN.test(text.slice(0, head - from))) {
        return null;
    }
    const { startState, state } = asked;
    // Text that is taken up as it was moves nobody who is writing in front of a name that was known.
    const isOther =
        asked.docChanged ||
        startState.facet(editorMode) !== state.facet(editorMode) ||
        (asked.effects.some((effect) => effect.is(contentTakenUp)) && placeBeside(startState, head, null) === null);
    return isOther && !isShown(state.field(picker)) ? state : null;
}

function withCaretBeside(asked: Transaction): TransactionSpec | readonly TransactionSpec[] {
    const { main, ranges } = asked.newSelection;
    if (!main.empty || ranges.length > 1) {
        return asked;
    }
    const isPut = asked.selection !== undefined && !asked.docChanged;
    const state = isPut ? asked.startState : stateLeft(asked);
    if (state?.facet(editorMode) !== "edit") {
        return asked;
    }
    const place = placeBeside(state, main.head, isPut ? keyFrom(asked) : null);
    if (place === null) {
        return asked;
    }
    // On the line of the sign where the text goes on on a new one, and in the column a key up or down keeps to.
    const caret = EditorSelection.cursor(place, place < main.head ? 1 : -1, main.bidiLevel ?? undefined, main.goalColumn);
    return [asked, { selection: EditorSelection.create([caret]), sequential: true }];
}

export const besideSign = EditorState.transactionFilter.of((asked) => {
    try {
        return withCaretBeside(asked);
    } catch {
        // The caret stands where it would without this. The key must not do nothing.
        // As a new transaction: the one that was asked for keeps the state it failed to
        // make, and the field would not notice that something in it fails.
        return [asked, {}];
    }
});

/**
 * A key that goes on by words, in front of a sign: the sign and the word behind
 * it are one. The editor sees a word of its own in the "@", and would stop
 * right behind it.
 */
export function wordBeside(towards: "left" | "right"): Command {
    return (view) => {
        const { state } = view;
        const { main, ranges } = state.selection;
        const isForward = (towards === "right") === (view.textDirectionAt(main.head) === Direction.LTR);
        if (!isForward || !main.empty || ranges.length > 1 || state.facet(editorMode) !== "edit") {
            return false;
        }
        const head = pastUnseen(state, main.head, true);
        const span = state.field(mentions).spans.find(({ from, at }) => from <= head && head <= at);
        if (span === undefined) {
            return false;
        }
        const name = EditorSelection.cursor(pastUnseen(state, span.at + 1, true));
        const selection = EditorSelection.create([view.moveByGroup(name, true)]);
        view.dispatch({ selection, scrollIntoView: true, userEvent: "select" });
        return true;
    };
}
