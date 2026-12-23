/**
 * A field that cannot be changed: locked, disabled, or shown for reading.
 *
 * The lock sits in the editor's state, not on top of it. Greying a field out
 * and hoping nothing gets through is not a lock — a paste, a drop, an undo or a
 * key binding each reach the document by a way of their own. So there is more
 * than one layer, each closing what the one before it leaves open:
 *
 *   1. The state is read-only. Every command and every input handler of the
 *      editor asks this first.
 *   2. The content is not editable. The browser offers no caret, no input
 *      method and no drop target.
 *   3. A filter drops the changes of any transaction that reaches the state.
 *   4. The view applies no transaction that changes the document. History
 *      steps go around filters on purpose, and this is what stops them.
 */
import { EditorState, Facet } from "@codemirror/state";
import type { Extension, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** True in a state whose document must not change. */
export const locked = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

export function isLocked(state: EditorState): boolean {
    return state.facet(locked) || state.readOnly;
}

/** Everything that makes a state read-only, as one extension. */
export function lock(): Extension {
    return [
        locked.of(true),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorState.changeFilter.of(() => false),
        // Not editable is not the same as out of reach: the text can still be
        // focused, read and scrolled with the keyboard. That it is read-only,
        // the editor says itself, from its state.
        EditorView.contentAttributes.of({ tabindex: "0" }),
    ];
}

/**
 * Applies transactions to a view, except those that would change a locked
 * document. The whole batch is dropped then: each of its transactions starts
 * from the state the one before it left.
 *
 * Returns whether the batch was applied.
 */
export function applyUnlessLocked(transactions: readonly Transaction[], view: EditorView): boolean {
    if (transactions.some((transaction) => transaction.docChanged && isLocked(transaction.startState))) {
        return false;
    }
    view.update(transactions);
    return true;
}
