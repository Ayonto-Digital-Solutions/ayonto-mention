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
import { isLocked } from "../lock";
import { emphasisAt } from "./emphasis";
import { mentions } from "./tracking";

interface Stretch {
    readonly from: number;
    readonly to: number;
}

function isBlank(character: string): boolean {
    return character === " " || character === "\t";
}

/**
 * What goes with a mention, so that no sign of its formatting is left behind as
 * a character: the signs around a name that was all there was between them, and
 * the blanks that would come to stand next to one. "**@Dana thanks**" leaves
 * "**thanks**", because "** thanks**" is not bold.
 *
 * A name that is only partly bold takes the signs of that part along. What is
 * left of the bold text is plain then.
 */
function deletionOf(state: EditorState, mention: Stretch): readonly Stretch[] {
    const { doc } = state;
    const char = (at: number): string => (at < 0 ? "" : doc.sliceString(at, at + 1));
    let { from, to } = mention;
    const others: Stretch[] = [];

    for (const emphasis of emphasisAt(state, mention.from, mention.to)) {
        const { insideFrom, insideTo } = emphasis;
        if (emphasis.to <= mention.from || mention.to <= emphasis.from) {
            continue;
        }
        if (from === insideFrom) {
            while (to < insideTo && isBlank(char(to))) {
                to++;
            }
        }
        if (to === insideTo) {
            while (from > insideFrom && isBlank(char(from - 1))) {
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
    return [{ from: start, to: end }, ...others].sort((left, right) => left.from - right.from);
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

export const wholeDeletion = EditorState.transactionFilter.of((asked): TransactionSpec | readonly TransactionSpec[] => {
    const { startState } = asked;
    const byCaret = asked.isUserEvent("delete.backward") || asked.isUserEvent("delete.forward");
    if (!asked.docChanged || !byCaret || isLocked(startState)) {
        return asked;
    }
    const deleted = deletedStretch(asked);
    const touched = startState
        .field(mentions)
        .spans.filter((span) => deleted !== null && span.from < deleted.to && deleted.from < span.to);
    const first = touched[0];
    const last = touched[touched.length - 1];
    if (deleted === null || first === undefined || last === undefined) {
        return asked;
    }
    if (deleted.from <= first.from && last.to <= deleted.to) {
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
});
