/**
 * Where the caret stands at a name with its round sign.
 *
 * The sign is drawn in place of the "@". A caret between the two looks as if it
 * stood in front of the name, but what is typed there goes behind the "@": the
 * person is not mentioned any more, and an "@" shows that nobody wrote. So the
 * caret never stands there. It stands in front of the sign, or, for a key that
 * comes from there, behind the first letter of the name.
 *
 * While somebody types, the caret stays where that puts it: behind an "@" that
 * was just written people are asked for, also in front of a name that is known.
 */
import { EditorSelection, EditorState, findClusterBreak } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";

import { editorMode } from "../fieldState";
import { pastUnseen } from "../preview";
import { mentions } from "./tracking";

/** The place behind the first letter from a place on. A backslash in front of a character shows nothing. */
function behindLetter(state: EditorState, place: number): number {
    const { from, text } = state.doc.lineAt(place);
    const letter = place - from + (text.charAt(place - from) === "\\" ? 1 : 0);
    return from + findClusterBreak(text, letter);
}

/** The place for a caret that would stand at one coming from another, or null when it can stand there. */
function placeBeside(state: EditorState, at: number, before: number): number | null {
    for (const span of state.field(mentions).spans) {
        // Signs of formatting between the two are not seen either.
        const name = span.from < at ? pastUnseen(state, span.at + 1, true) : span.from;
        if (span.from < at && at <= name) {
            const isOnTheWay = span.from <= before && before < at;
            return isOnTheWay ? Math.min(behindLetter(state, name), span.to) : span.from;
        }
    }
    return null;
}

export const besideSign = EditorState.transactionFilter.of((asked): TransactionSpec | readonly TransactionSpec[] => {
    const { startState, selection } = asked;
    if (selection === undefined || asked.docChanged || startState.facet(editorMode) !== "edit") {
        return asked;
    }
    const { main, ranges } = selection;
    if (!main.empty || ranges.length > 1) {
        return asked;
    }
    const place = placeBeside(startState, main.head, startState.selection.main.head);
    return place === null ? asked : [asked, { selection: EditorSelection.cursor(place), sequential: true }];
});
