/**
 * What becomes of a change that costs a field its formatting.
 *
 * A field has formatting as long as its Markdown can be read: it is not too
 * long, and it is not nested too deeply. The change that ends this must not
 * leave the Markdown behind as if it were the text. Its backslashes and
 * asterisks would stand in the column, in every view and in the PDF. So the
 * document becomes plain text in that very step: the last text that was derived
 * from the Markdown, with the change made to it at the place it belongs to.
 *
 * It is one step of its own in the history. Undone, it brings the Markdown
 * back with its formatting; done again, the plain text.
 */
import { isolateHistory } from "@codemirror/commands";
import { ChangeSet, EditorSelection, Text, Transaction } from "@codemirror/state";
import type { ChangeSpec, TransactionSpec } from "@codemirror/state";

import { plainOffsetAt } from "../domain/plainText";
import type { PlainTextProjection } from "../domain/plainText";
import type { PlainReason } from "./content";
import { fieldReading, readingAfter, setPlainField } from "./fieldState";
import { plainStretches, plainTextOf } from "./plainStretches";

/**
 * The plain text of what a change puts in at a position. Typed and pasted text
 * goes in as it is. A line that was doubled is Markdown of this very document,
 * and its plain text is known.
 */
function plainInsert(transaction: Transaction, projection: PlainTextProjection, at: number, insert: Text): Text {
    if (!transaction.isUserEvent("input.copyline")) {
        return insert;
    }
    const { doc } = transaction.startState;
    const text = insert.toString();
    // The copy stands in front of the lines it was made of, or behind them.
    const length = text.length - 1;
    const from = doc.sliceString(at, at + length) + "\n" === text ? at : at - length;
    if ("\n" + doc.sliceString(from, from + length) !== text && from !== at) {
        return insert;
    }
    const plain = plainTextOf(projection, from, from + length, doc.length);
    return Text.of((from === at ? `${plain}\n` : `\n${plain}`).split("\n"));
}

/**
 * The step that is made instead of a change after which the field cannot be
 * read with formatting any more. `reason` says why it cannot.
 */
function dropped(transaction: Transaction, projection: PlainTextProjection, reason: PlainReason): TransactionSpec {
    const { changes, startState } = transaction;
    const plain = Text.of(projection.text.split("\n"));

    const specs: ChangeSpec[] = [];
    /** Where each change stands, in the new Markdown and in the old plain text. */
    const places: { readonly from: number; readonly to: number; readonly at: number }[] = [];
    changes.iterChanges((from, to, newFrom, newTo, insert) => {
        const [first, ...rest] = plainStretches(projection, from, to, startState.doc.length);
        const at = first?.from ?? plainOffsetAt(projection, from, "after");
        specs.push({ from: at, to: first?.to ?? at, insert: plainInsert(transaction, projection, from, insert) }, ...rest);
        places.push({ from: newFrom, to: newTo, at });
    }, true);
    const plainChanges = ChangeSet.of(specs, plain.length);

    const position = (markdownPosition: number): number => {
        const place = places.find(({ from, to }) => from <= markdownPosition && markdownPosition <= to);
        if (place !== undefined) {
            return plainChanges.mapPos(place.at, -1) + (markdownPosition - place.from);
        }
        const before = changes.invertedDesc.mapPos(markdownPosition);
        return plainChanges.mapPos(plainOffsetAt(projection, before, "after"), 1);
    };
    const { anchor, head } = transaction.newSelection.main;
    const userEvent = transaction.annotation(Transaction.userEvent);

    return {
        changes: { from: 0, to: startState.doc.length, insert: plainChanges.apply(plain) },
        selection: EditorSelection.single(position(anchor), position(head)),
        effects: [...transaction.effects, setPlainField.of({ reason, dropped: true })],
        annotations: isolateHistory.of("full"),
        ...(userEvent === undefined ? {} : { userEvent }),
        scrollIntoView: transaction.scrollIntoView,
    };
}

/**
 * The transaction to make in place of one that would cost the field its
 * formatting, or null for one that does not.
 */
export function droppingFormatting(transaction: Transaction): Transaction | null {
    const before = transaction.startState.field(fieldReading);
    if (!transaction.docChanged || before.kind !== "formatted") {
        return null;
    }
    const after = readingAfter(transaction);
    return after.kind === "formatted"
        ? null
        : transaction.startState.update({ ...dropped(transaction, before.projection, after.reason), filter: false });
}
