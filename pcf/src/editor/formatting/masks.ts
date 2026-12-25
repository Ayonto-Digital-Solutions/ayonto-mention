/**
 * Which characters of the text have a backslash in front that this editor wrote.
 *
 * Such a backslash can go again: with the sign that ends what the first one
 * began, or where it would be read itself, as in code. One that was in the text
 * before is part of it. "\*Mandatory" is what a column says with an asterisk,
 * and no asterisk typed further behind makes italics of it.
 */
import { MapMode, RangeSet, RangeValue, StateEffect, StateField } from "@codemirror/state";
import type { ChangeDesc, EditorState, Extension, Text, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorMode } from "../fieldState";

/**
 * An equals sign in front of those that end highlighted text. The parser reads
 * all of them as one row, whether there is a backslash or not.
 */
export const EQUALS = "&#61;";

export interface Masks {
    /** Where the characters stand, not their backslashes. */
    readonly at: readonly number[];
    /** An asterisk typed with the last key, or null. */
    readonly typed: number | null;
}

const NONE: Masks = { at: [], typed: null };

function mapped(at: readonly number[], changes: ChangeDesc): readonly number[] {
    return at.flatMap((place) => changes.mapPos(place, 1, MapMode.TrackDel) ?? []);
}

const setMasked = StateEffect.define<readonly number[]>({
    // Behind a change of its own an effect is mapped through none, see `chosen`.
    map: (value, changes) => (changes.empty ? value : mapped(value, changes)),
});

/** Says which characters a change put a backslash in front of. */
export function masked(at: readonly number[]): StateEffect<unknown> {
    return setMasked.of(at);
}

function isMasked(doc: Text, at: number): boolean {
    return at > 0 && /^\\[*_~=\\]$/.test(doc.sliceString(at - 1, at + 1));
}

function typedAsterisk(transaction: Transaction): number | null {
    let text = "";
    let place = 0;
    transaction.changes.iterChanges((_from, _to, from, _toAfter, inserted) => {
        text += inserted.toString();
        place = inserted.length > 0 ? from : place;
    });
    return text === "*" && transaction.isUserEvent("input") ? place : null;
}

const masks = StateField.define<Masks>({
    create: () => NONE,
    update(value, transaction) {
        if (!transaction.docChanged) {
            return transaction.selection === undefined || value.typed === null ? value : { ...value, typed: null };
        }
        const written = transaction.effects.flatMap((effect) => (effect.is(setMasked) ? effect.value : []));
        const all = new Set([...mapped(value.at, transaction.changes), ...written]);
        return {
            at: [...all].filter((at) => isMasked(transaction.newDoc, at)),
            typed: typedAsterisk(transaction),
        };
    },
});

export function masksOf(state: EditorState): Masks {
    return state.field(masks, false) ?? NONE;
}

class One extends RangeValue {}
const ONE = new One();

/**
 * The caret goes past an equals sign written as a reference like past any
 * character, and one key deletes it. In the source it is what it is written as.
 */
const equalsSigns = StateField.define<RangeSet<One>>({
    create: ({ doc }) => equalsIn(doc),
    update: (value, { docChanged, newDoc }) => (docChanged ? equalsIn(newDoc) : value),
    provide: (field) =>
        EditorView.atomicRanges.of(({ state }) => (state.facet(editorMode) === "source" ? RangeSet.empty : state.field(field))),
});

function equalsIn(doc: Text): RangeSet<One> {
    return RangeSet.of(Array.from(doc.toString().matchAll(/&#61;/g), ({ index }) => ONE.range(index, index + EQUALS.length)));
}

export const maskedCharacters: Extension = [masks, equalsSigns];
