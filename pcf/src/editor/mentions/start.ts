/**
 * Begins to mention somebody from a button: writes the "@" somebody would have
 * typed, and from there on it is the same.
 */
import { isolateHistory, undo } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Command } from "@codemirror/view";

import { editorNotice, focused } from "../fieldState";
import { insideCode } from "../treeReading";
import { canMention, mentionConfig } from "./config";
import { keepsOthers } from "./pick";
import { askHere, isShown, picker } from "./pickerState";
import { triggerAt } from "./trigger";

const written = StateEffect.define<null>();

/** Whether the last thing that happened to the text is that the button wrote an "@" into it. */
export const isWritten = StateField.define<boolean>({
    create: () => false,
    update: (value, { docChanged, effects }) => effects.some((effect) => effect.is(written)) || (value && !docChanged),
});

/** Takes the "@" of the button back when nobody is asked for after all. One that somebody typed is a character of the text. */
export const takeBack: Command = (view) => view.state.field(isWritten) && undo(view);

export const startMention: Command = (view) => {
    const setup = view.state.facet(mentionConfig)?.setup;
    if (setup === undefined || !canMention(view.state)) {
        return false;
    }
    const said = EditorView.announce.of(setup.strings.who);
    const { main } = view.state.selection;
    if (main.empty && triggerAt(view.state, main.head) !== null) {
        // The caret is behind an "@" already.
        if (!isShown(view.state.field(picker))) {
            view.dispatch({ effects: [askHere.of(null), said] });
        }
        return true;
    }
    // In a text nobody has been in, the caret stands at the start, where nobody put it.
    const isUntouched = !view.state.field(focused) && main.empty && main.head === 0;
    view.dispatch({
        ...(isUntouched ? { selection: { anchor: view.state.doc.length } } : {}),
        // What was typed right before stays when this is taken back.
        annotations: isolateHistory.of("full"),
    });
    const { state } = view;
    // Nothing that is selected is written over.
    const at = state.selection.main.to;
    // Against a word in front of it, and against a name behind it that it would make
    // a mention of, or whose own "@" it would take the meaning from.
    for (const [before, after] of [["", ""], [" ", ""], ["", " "], [" ", " "]] as const) {
        const transaction = state.update({
            changes: { from: at, insert: `${before}@${after}` },
            selection: { anchor: at + before.length + 1 },
            effects: [said, written.of(null)],
            scrollIntoView: true,
            userEvent: "input.type",
        });
        // One that changes nothing says why itself: the column is full.
        const isAsking = isShown(transaction.state.field(picker)) && keepsOthers(state, transaction, { at, to: at });
        if (!transaction.docChanged || isAsking) {
            view.dispatch(transaction);
            return true;
        }
    }
    view.dispatch({ effects: editorNotice.of(insideCode(syntaxTree(state), at, at) ? "mention-in-code" : "mention-not-possible") });
    return true;
};
