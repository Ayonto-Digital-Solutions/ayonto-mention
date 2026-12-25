/**
 * Signs that close formatting, typed by hand right behind a name that was picked.
 *
 * Whoever writes "**@Dana**" by hand picks Dana after the first two asterisks. A
 * pick writes a space behind the name, and "**@Dana **" is not bold. So a sign
 * that closes something in front of that space is written there, and the caret
 * stays behind the space. Whoever goes on with a space of their own then gets
 * that one and no second. All of it holds until something else happens: from
 * then on the space is one like any other.
 */
import { EditorState, StateEffect, StateField, Transaction } from "@codemirror/state";
import type { Extension, TransactionSpec } from "@codemirror/state";

import { fieldReading } from "../fieldState";
import { begunInFront } from "../formatting/characters";
import { masksOf } from "../formatting/masks";
import { endsWord } from "../formatting/unmeant";
import { writtenIn } from "../formatting/written";
import { markdownLanguage } from "../language";

interface WrittenSpace {
    readonly at: number;
    /** Whether a sign was put in front of it. */
    readonly isClosed: boolean;
}

const setSpace = StateEffect.define<WrittenSpace>({
    // Behind a change of its own an effect is mapped through none.
    map: (value, changes) => (changes.empty ? value : { ...value, at: changes.mapPos(value.at, 1) }),
});

/** Says where the space is that a pick wrote, or found there. */
export function spaceWritten(at: number): StateEffect<unknown> {
    return setSpace.of({ at, isClosed: false });
}

const writtenSpace = StateField.define<WrittenSpace | null>({
    create: () => null,
    update(value, transaction) {
        for (const effect of transaction.effects) {
            if (effect.is(setSpace)) {
                return effect.value;
            }
        }
        return transaction.docChanged || transaction.selection !== undefined ? null : value;
    },
});

const SIGNS = /^[*_~=]+$/;

/**
 * Whether signs close something at a place of the text, by themselves or with
 * one more like the last to come. Not what a sign in a word would begin: the
 * asterisk of "Kolleg*innen" is none.
 */
function closesThere(text: string, at: number, signs: string): boolean {
    return [signs, signs + signs.slice(-1)].some((written) => {
        const tree = markdownLanguage.parser.parse(text.slice(0, at) + written + text.slice(at));
        return Array.from(written).every((_sign, index) => {
            const { name, parent } = tree.resolveInner(at + index, 1);
            return name.endsWith("Mark") && !endsWord(text.slice(0, parent?.from ?? 0));
        });
    });
}

/** The place in front of all signs that end formatting at a place, or behind the last of them that is like another. */
function inFrontOfEnds(text: string, at: number, except?: string): number {
    const tree = markdownLanguage.parser.parse(text);
    const isEnd = (place: number): boolean =>
        text.charAt(place) !== except && /^(?:Emphasis|Strikethrough|Highlight)Mark$/.test(tree.resolveInner(place, 1).name);
    let place = at;
    while (place > 0 && isEnd(place - 1)) {
        place--;
    }
    return place;
}

function inFrontOfSpace(asked: Transaction): TransactionSpec {
    const { startState } = asked;
    const space = startState.field(writtenSpace);
    if (space === null || !asked.isUserEvent("input.type") || startState.field(fieldReading).kind !== "formatted") {
        return asked;
    }
    const inserted: string[] = [];
    asked.changes.iterChanges((from, to, _from, _to, text) => {
        inserted.push(from === to && from === space.at + 1 ? text.toString() : "");
    });
    const [signs] = inserted;
    if (inserted.length !== 1 || signs === undefined) {
        return asked;
    }
    if (space.isClosed && signs === " ") {
        return { selection: { anchor: space.at + 1 }, scrollIntoView: true };
    }
    const text = startState.doc.toString();
    if (!SIGNS.test(signs)) {
        return asked;
    }
    // In text that is formatted with a button, what was begun by hand ends in front of the signs of that. What else it
    // takes to end it is up to the filter behind this one.
    const inside = inFrontOfEnds(text, space.at);
    const isBegun = signs.length === 1 && begunInFront(writtenIn(startState), signs, inside, masksOf(startState)) !== null;
    const at = isBegun
        ? inside
        : [space.at, inFrontOfEnds(text, space.at, signs.charAt(0))].find((place) => closesThere(text, place, signs));
    if (at === undefined) {
        return asked;
    }
    const place = space.at + signs.length;
    const userEvent = asked.annotation(Transaction.userEvent);
    return {
        changes: { from: at, insert: signs },
        selection: { anchor: place + 1 },
        effects: [...asked.effects, setSpace.of({ at: place, isClosed: true })],
        scrollIntoView: true,
        ...(userEvent === undefined ? {} : { userEvent }),
    };
}

export const closingSigns: Extension = [
    writtenSpace,
    EditorState.transactionFilter.of((asked) => {
        try {
            return inFrontOfSpace(asked);
        } catch {
            // The key does what it does anywhere else.
            return asked;
        }
    }),
];
