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

/** A stretch of plain text. */
interface Stretch {
    readonly from: number;
    readonly to: number;
}

/**
 * The plain text that goes when a stretch of the Markdown goes.
 *
 * Copied text goes character by character. What stands for a piece of Markdown
 * as a whole — a bullet, an address in brackets — goes when all of that piece
 * does, and stays when only a part of it was taken: better a word too many than
 * one nobody deleted. What was written in front of a piece without standing for
 * any of it, the indent of a line of code, goes with what it stands in front of.
 *
 * A list and not one stretch: the footnotes stand at the end of the plain text
 * and anywhere in the Markdown.
 */
function removed(projection: PlainTextProjection, from: number, to: number, sourceLength: number): Stretch[] {
    if (from === to) {
        return [];
    }
    if (from === 0 && to === sourceLength) {
        return projection.text === "" ? [] : [{ from: 0, to: projection.text.length }];
    }
    const stretches: Stretch[] = [];
    for (const segment of projection.segments) {
        if (segment.kind === "text") {
            const start = Math.max(from, segment.sourceFrom);
            const end = Math.min(to, segment.sourceTo);
            if (start < end) {
                const shift = segment.plainFrom - segment.sourceFrom;
                stretches.push({ from: start + shift, to: end + shift });
            }
        } else if (from <= segment.sourceFrom && segment.sourceTo <= to && segment.sourceFrom < to) {
            if (segment.plainFrom < segment.plainTo) {
                stretches.push({ from: segment.plainFrom, to: segment.plainTo });
            }
        }
    }
    return stretches;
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
        const [first, ...rest] = removed(projection, from, to, startState.doc.length);
        const at = first?.from ?? plainOffsetAt(projection, from, "after");
        specs.push({ from: at, to: first?.to ?? at, insert }, ...rest);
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
