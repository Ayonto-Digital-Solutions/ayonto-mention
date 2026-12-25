/**
 * Deletes a mention as one thing.
 *
 * "@Dana Winter" names a person, "@Dana Win" names nobody. So whoever starts
 * deleting a name with a key means the name: a deletion with the caret that
 * takes a part of a mention takes all of it. That is asked of the change and not
 * of the key, because a keyboard on a screen has no keys to ask, and because a
 * word can be deleted as well as a character.
 *
 * What was selected is another matter. A selection says itself what is to go.
 */
import { isolateHistory } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import type { ChangeSpec, TransactionSpec } from "@codemirror/state";

import { withFollowingSpace } from "../../domain/mentionText";
import { takesSignBack } from "../formatting/typing";
import { emphasisAt } from "./emphasis";
import { mentions } from "./tracking";

interface Stretch {
    readonly from: number;
    readonly to: number;
}

/** White space within a line. */
const BLANK = /^[^\S\n]$/;

/**
 * What goes with a mention, so that no sign of its formatting is left behind as
 * a character: the signs around a name that was all there was between them, and
 * the blanks that would come to stand next to one. "**@Dana thanks**" leaves
 * "**thanks**", because "** thanks**" is not bold.
 *
 * A name that is only partly bold takes the signs of that part along. What is
 * left of the bold text is plain then. Signs that a line break comes to stand
 * next to are put right behind this, as with everything else that is deleted
 * (`formatting/typing.ts`).
 */
function deletionOf(state: EditorState, mention: Stretch): readonly Stretch[] {
    const { doc } = state;
    const isBlank = (at: number): boolean => at >= 0 && BLANK.test(doc.sliceString(at, at + 1));
    let { from, to } = mention;
    const others: Stretch[] = [];

    for (const emphasis of emphasisAt(state, mention.from, mention.to)) {
        const { insideFrom, insideTo } = emphasis;
        if (emphasis.to <= mention.from || mention.to <= emphasis.from) {
            continue;
        }
        if (from === insideFrom) {
            while (to < insideTo && isBlank(to)) {
                to++;
            }
        }
        if (to === insideTo) {
            while (from > insideFrom && isBlank(from - 1)) {
                from--;
            }
        }
        if (from <= insideFrom && insideTo <= to) {
            from = Math.min(from, emphasis.from);
            to = Math.max(to, emphasis.to);
        } else if (from < insideFrom && insideFrom <= to) {
            others.push({ from: insideTo, to: emphasis.to });
        } else if (from <= insideTo && insideTo < to) {
            others.push({ from: emphasis.from, to: insideFrom });
        }
    }

    const { start, end } = withFollowingSpace(doc.toString(), { start: from, end: to });
    return [{ from: start, to: end }, ...others];
}

/** The one stretch a change deletes, or null for a change that does anything else. */
function deletedStretch(transaction: Transaction): Stretch | null {
    const stretches: Stretch[] = [];
    let onlyDeletes = true;
    transaction.changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
        stretches.push({ from, to });
        onlyDeletes &&= inserted.length === 0;
    });
    return onlyDeletes && stretches.length === 1 ? (stretches[0] ?? null) : null;
}

/** Whether something is deleted from the caret on, and not because it was selected. */
function isByCaret(transaction: Transaction, { from, to }: Stretch): boolean {
    if (transaction.isUserEvent("delete.backward") || transaction.isUserEvent("delete.forward")) {
        return true;
    }
    // A keyboard on a screen can take several characters at once. The editor
    // sees a text that changed, and calls that typing.
    const { main } = transaction.startState.selection;
    return transaction.isUserEvent("input.type") && main.empty && (from === main.head || to === main.head);
}

/**
 * Where a key means a mention: on its name, and on the signs around it when the
 * name is all there is between them. A pick in bold text leaves the caret behind
 * them, and to delete one of them would leave the others as characters.
 */
function reachOf(state: EditorState, { from, to }: Stretch): Stretch {
    let reach: Stretch = { from, to };
    for (const emphasis of emphasisAt(state, from, to)) {
        if (emphasis.insideFrom === reach.from && emphasis.insideTo === reach.to) {
            reach = { from: emphasis.from, to: emphasis.to };
        }
    }
    return reach;
}

/** What becomes of a change: the same one, or the deletion of every mention it takes a part of. */
function withWholeMentions(asked: Transaction): TransactionSpec {
    if (!asked.docChanged || takesSignBack(asked)) {
        return asked;
    }
    const { startState } = asked;
    const deleted = deletedStretch(asked);
    if (deleted === null || !isByCaret(asked, deleted)) {
        return asked;
    }
    const { spans } = startState.field(mentions);
    const touched = spans
        .map((span) => reachOf(startState, span))
        .filter((reach) => reach.from < deleted.to && deleted.from < reach.to);
    const first = touched[0];
    const last = touched[touched.length - 1];
    if (first === undefined || last === undefined) {
        return asked;
    }
    const whole = { from: Math.min(deleted.from, first.from), to: Math.max(deleted.to, last.to) };
    const changes: readonly ChangeSpec[] = deletionOf(startState, whole);
    const main = startState.changes(changes);
    const userEvent = asked.annotation(Transaction.userEvent);
    return {
        changes: main,
        selection: { anchor: main.mapPos(whole.from, -1) },
        effects: asked.effects,
        scrollIntoView: true,
        // One press, one step back.
        annotations: isolateHistory.of("full"),
        ...(userEvent === undefined ? {} : { userEvent }),
    };
}

export const wholeDeletion = EditorState.transactionFilter.of((asked) => {
    try {
        return withWholeMentions(asked);
    } catch {
        // The key does what it does anywhere else. It must not do nothing: the page would show another text than the field has.
        return asked;
    }
});
