/**
 * Begins to mention somebody from a button: writes the "@" somebody would have
 * typed, and from there on it is the same.
 */
import { EditorView } from "@codemirror/view";
import type { Command } from "@codemirror/view";

import { editorNotice, focused } from "../fieldState";
import { canMention, mentionConfig } from "./config";
import { keepsOthers } from "./pick";
import { askHere, isShown, picker } from "./pickerState";
import { triggerAt } from "./trigger";

export const startMention: Command = (view) => {
    const { state } = view;
    const setup = state.facet(mentionConfig)?.setup;
    if (setup === undefined || !canMention(state)) {
        return false;
    }
    const said = EditorView.announce.of(setup.strings.who);
    const { main } = state.selection;
    if (main.empty && triggerAt(state, main.head) !== null) {
        // The caret is behind an "@" already.
        if (!isShown(state.field(picker))) {
            view.dispatch({ effects: [askHere.of(null), said] });
        }
        return true;
    }
    // Nothing that is selected is written over. In a text nobody has been in,
    // the caret stands at the start, where nobody put it.
    const isUntouched = !state.field(focused) && main.empty && main.head === 0;
    const at = isUntouched ? state.doc.length : main.to;
    // Against a word in front of it, and against a name behind it that it would make
    // a mention of, or whose own "@" it would take the meaning from.
    for (const [before, after] of [["", ""], [" ", ""], ["", " "], [" ", " "]] as const) {
        const transaction = state.update({
            changes: { from: at, insert: `${before}@${after}` },
            selection: { anchor: at + before.length + 1 },
            effects: said,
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
    view.dispatch({ effects: editorNotice.of("mention-not-possible") });
    return true;
};
