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
import { markdownLanguage } from "../language";

interface WrittenSpace {
    readonly at: number;
    /** Whether a sign was put in front of it. */
    readonly isClosed: boolean;
}

const setSpace = StateEffect.define<WrittenSpace>();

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
 * one more like the last to come. Not what a sign right behind a letter would
 * open: the asterisk of "Kolleg*innen" is none.
 */
function closesThere(text: string, at: number, signs: string): boolean {
    return [signs, signs + signs.slice(-1)].some((written) => {
        const tree = markdownLanguage.parser.parse(text.slice(0, at) + written + text.slice(at));
        return Array.from(written).every((_sign, index) => {
            const { name, parent } = tree.resolveInner(at + index, 1);
            const inFront = text.slice(0, parent?.from ?? 0).replace(/[*_~=]+$/, "");
            return name.endsWith("Mark") && !/[\p{L}\p{M}\p{N}]$/u.test(inFront);
        });
    });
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
    if (!SIGNS.test(signs) || !closesThere(startState.doc.toString(), space.at, signs)) {
        return asked;
    }
    const place = space.at + signs.length;
    const userEvent = asked.annotation(Transaction.userEvent);
    return {
        changes: { from: space.at, insert: signs },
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
