/**
 * What becomes of the place a person is at when a field is given new content.
 */
import { EditorSelection, StateEffect } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";

import { plainOffsetAt, sourceOffsetAt } from "../domain/plainText";
import { fieldReading } from "./fieldState";

/**
 * Says that a new revision was taken up which shows nothing new: the document,
 * the caret and the history stay. What an addition knows about the text from
 * outside may be another now all the same. With any other content the state is
 * a new one, and an addition starts anew with it.
 */
export const contentTakenUp = StateEffect.define<null>();

/** Whether a field that shows one state would show nothing new with the other: the same document, read the same way. */
export function isSameContent(before: EditorState, after: EditorState): boolean {
    const old = before.field(fieldReading);
    const next = after.field(fieldReading);
    return (
        before.doc.eq(after.doc) &&
        (old.kind === "plain" ? next.kind === "plain" && old.reason === next.reason : next.kind === "formatted")
    );
}

/** Whether both stand for the same plain text, with whatever formatting. */
export function isSameText(before: EditorState, after: EditorState): boolean {
    return before.field(fieldReading).plainText === after.field(fieldReading).plainText;
}

/** The selection of one state at its place in another one with the same plain text. */
export function selectionIn(after: EditorState, before: EditorState): EditorSelection {
    const old = before.field(fieldReading);
    const next = after.field(fieldReading);
    const place = (position: number): number => {
        const offset = old.kind === "formatted" ? plainOffsetAt(old.projection, position, "before") : position;
        return next.kind === "formatted" ? sourceOffsetAt(next.projection, offset, "before") : offset;
    };
    const { anchor, head } = before.selection.main;
    return EditorSelection.single(place(anchor), place(head));
}
