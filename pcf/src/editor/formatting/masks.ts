/**
 * Which characters of the text have a backslash in front that this editor wrote.
 *
 * Such a backslash can go again: with the sign that ends what the first one
 * began, or where it would be read itself, as in code. One that was in the text
 * before is part of it. "\*Mandatory" is what a column says with an asterisk,
 * and no asterisk typed further behind makes italics of it.
 */
import { invertedEffects } from "@codemirror/commands";
import { MapMode, RangeSet, RangeValue, StateEffect, StateField } from "@codemirror/state";
import type { ChangeDesc, EditorState, Extension, Range, Text, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorMode, fieldReading } from "../fieldState";
import { writtenIn } from "./written";
import type { Span, Written } from "./written";

/**
 * An equals sign in front of those that end highlighted text. The parser reads
 * all of them as one row, whether there is a backslash or not.
 */
export const EQUALS = "&#61;";

export interface Masks {
    /** Where the characters stand, not their backslashes. */
    readonly at: readonly number[];
    /** A sign of formatting typed with the last key, or null. */
    readonly typed: number | null;
}

const NONE: Masks = { at: [], typed: null };

/** Where the characters are behind a change that still have the backslash of this editor. Another one there belongs to the text. */
function stillMasked(at: readonly number[], changes: ChangeDesc): readonly number[] {
    return at.flatMap((place) => {
        const backslash = changes.mapPos(place - 1, 1, MapMode.TrackAfter);
        return backslash === null ? [] : [backslash + 1];
    });
}

const setMasked = StateEffect.define<readonly number[]>({
    // Behind a change of its own an effect is mapped through none, see `chosen`.
    map: (value, changes) => (changes.empty ? value : stillMasked(value, changes)),
});

/** Says which characters a change put a backslash in front of. */
export function masked(at: readonly number[]): StateEffect<unknown> {
    return setMasked.of(at);
}

function isMasked(doc: Text, at: number): boolean {
    return at > 0 && /^\\[-#&*_~=`[\]\\]$/.test(doc.sliceString(at - 1, at + 1));
}

function typedSign(transaction: Transaction): number | null {
    let text = "";
    let place = 0;
    transaction.changes.iterChanges((_from, _to, from, _toAfter, inserted) => {
        text += inserted.toString();
        place = inserted.length > 0 ? from : place;
    });
    return /^[*_~=]$/.test(text) && transaction.isUserEvent("input") ? place : null;
}

const masks = StateField.define<Masks>({
    create: () => NONE,
    update(value, transaction) {
        if (!transaction.docChanged) {
            return transaction.selection === undefined || value.typed === null ? value : { ...value, typed: null };
        }
        const written = transaction.effects.flatMap((effect) => (effect.is(setMasked) ? effect.value : []));
        const all = new Set([...stillMasked(value.at, transaction.changes), ...written]);
        return {
            at: [...all].filter((at) => isMasked(transaction.newDoc, at)),
            typed: typedSign(transaction),
        };
    },
});

export function masksOf(state: EditorState): Masks {
    return state.field(masks, false) ?? NONE;
}

/**
 * The backslashes of this editor that a reader would see now, because a change
 * makes code of the words they are in, or an address. Those in a block of code
 * and in a table stay, as everything does there: the block may end above them
 * with the next key, and then they are needed again.
 */
export function visibleMasks(at: readonly number[], changes: ChangeDesc, { tree }: Written): readonly Span[] {
    return stillMasked(at, changes)
        .map((place) => ({ from: place - 1, to: place }))
        .filter(({ from }) => /^(?:URL|InlineCode)$/.test(tree.resolveInner(from, 1).name));
}

/** Taken back and done again, a backslash is still one of this editor. */
const maskedAgain = invertedEffects.of(({ docChanged, startState }) => {
    const { at } = masksOf(startState);
    return docChanged && at.length > 0 ? [masked(at)] : [];
});

class One extends RangeValue {}
const ONE = new One();

/** Characters written with more than one: with a backslash, or an equals sign as a reference. */
function writtenLonger(state: EditorState): RangeSet<One> {
    const found: Range<One>[] = [];
    const { text, tree } = writtenIn(state);
    tree.iterate({
        enter({ name, from, to }) {
            if (name === "Escape" || (name === "Entity" && text.slice(from, to) === EQUALS)) {
                found.push(ONE.range(from, to));
            }
            // What is in a table is shown as it is written.
            return name !== "Table";
        },
    });
    return RangeSet.of(found);
}

const longer = new WeakMap<EditorState, RangeSet<One>>();

/**
 * The caret goes past such a character like past any other, and one key deletes
 * it. In the source it is what it is written as.
 */
const oneCharacter = EditorView.atomicRanges.of(({ state }) => {
    if (state.facet(editorMode) === "source" || state.field(fieldReading).kind !== "formatted") {
        return RangeSet.empty;
    }
    const known = longer.get(state) ?? writtenLonger(state);
    longer.set(state, known);
    return known;
});

export const maskedCharacters: Extension = [masks, maskedAgain, oneCharacter];
