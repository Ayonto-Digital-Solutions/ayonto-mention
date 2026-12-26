/**
 * The state of the picker: what is asked for, what came back, and which person
 * is the active one.
 *
 * Only typing opens it, and the button that types the "@". The caret moving
 * onto an "@", content that arrives, a step back in the history: none of these
 * asks for anybody. A name that stands in the text as a mention is not asked
 * for again when its sentence goes on.
 *
 * It is closed by whatever ends the asking: the caret leaving the name, the
 * focus leaving the field, the field being locked, mentions being turned off.
 * Escape closes it for the "@" it was opened with, however the name goes on.
 */
import { StateEffect, StateField } from "@codemirror/state";
import type { Transaction } from "@codemirror/state";

import type { MentionRefusal } from "../../domain/mentionTypes";
import type { UserSuggestion } from "../../domain/userSearch";
import { setFocused } from "../fieldState";
import { canMention } from "./config";
import { mentions } from "./tracking";
import { triggerAt } from "./trigger";

/** What looking people up gave. */
export type Answer =
    | { readonly kind: "found"; readonly users: readonly UserSuggestion[]; readonly hasMore: boolean }
    | { readonly kind: "failed" };

export interface Picker {
    /** Where the "@" stands. */
    readonly at: number;
    /** Where what was typed behind it ends: the caret. */
    readonly to: number;
    /** What was typed behind the "@"; null while it ends in a space and may still go on. */
    readonly query: string | null;
    /** True once Escape was pressed: nothing is shown and nobody looked up. */
    readonly dismissed: boolean;
    /** Null until the answer to this very query is there. */
    readonly answer: Answer | null;
    readonly active: number;
    /** Why the person last asked for was not written into the text. */
    readonly refusal: MentionRefusal | null;
}

/** An answer, with the question it answers. */
export const setAnswer = StateEffect.define<{ readonly query: string; readonly answer: Answer }>();
export const setActive = StateEffect.define<number>();
export const setRefusal = StateEffect.define<MentionRefusal>();
export const dismiss = StateEffect.define<null>();
/** Ends the asking: somebody was written into the text, or nobody can be any more. */
export const finish = StateEffect.define<null>();
/** Asks for whom the caret is behind the "@" of, as typing that does. */
export const askHere = StateEffect.define<null>();

/** What is being looked up or shown, or null when nothing is: before the first character behind the "@", too. */
export function openQuery(value: Picker | null): string | null {
    return value === null || value.dismissed || value.query === null || value.query === "" ? null : value.query;
}

/** Whether there is something to be seen under the "@": people, or what to do to get them. */
export function isShown(value: Picker | null): boolean {
    return value !== null && !value.dismissed && value.query !== null;
}

/** The people that can be picked now. */
export function offered(value: Picker | null): readonly UserSuggestion[] {
    return openQuery(value) !== null && value?.answer?.kind === "found" ? value.answer.users : [];
}

/** True for one word and a space behind an "@": the name may go on. */
const MAY_GO_ON = /^@[^\s@]+ $/;

function asked(at: number, to: number, query: string | null, before: Picker | null): Picker {
    if (before?.at === at && before.query === query) {
        return { ...before, to };
    }
    return { at, to, query, dismissed: before?.dismissed ?? false, answer: null, active: 0, refusal: null };
}

/** The picker after the text or the caret changed. */
function follow(before: Picker | null, transaction: Transaction): Picker | null {
    const { state } = transaction;
    const { main } = state.selection;
    if (!main.empty) {
        return null;
    }
    const at = before === null ? null : transaction.changes.mapPos(before.at, 1);
    const moved = before === null || at === null ? null : { ...before, at };
    const found = triggerAt(state, main.head);

    if (found === null) {
        const goesOn = moved !== null && MAY_GO_ON.test(state.doc.sliceString(moved.at, main.head));
        return goesOn ? asked(moved.at, main.head, null, moved) : null;
    }
    if (moved?.at === found.start) {
        return asked(found.start, found.end, found.query, moved);
    }
    const isMention = state.field(mentions).spans.some((span) => span.at === found.start);
    return transaction.isUserEvent("input.type") && !isMention
        ? asked(found.start, found.end, found.query, null)
        : null;
}

export const picker = StateField.define<Picker | null>({
    create: () => null,
    update(value, transaction) {
        let next = value;
        for (const effect of transaction.effects) {
            if (effect.is(finish) || (effect.is(setFocused) && !effect.value)) {
                return null;
            }
        }
        if (transaction.docChanged || transaction.selection !== undefined) {
            next = follow(value, transaction);
        }
        if (transaction.effects.some((effect) => effect.is(askHere))) {
            const { state } = transaction;
            const found = state.selection.main.empty ? triggerAt(state, state.selection.main.head) : null;
            next = found === null ? null : asked(found.start, found.end, found.query, null);
        }
        if (next === null || !canMention(transaction.state)) {
            return null;
        }
        for (const effect of transaction.effects) {
            if (effect.is(dismiss)) {
                next = { ...next, dismissed: true };
            } else if (effect.is(setAnswer) && effect.value.query === next.query) {
                next = { ...next, answer: effect.value.answer, active: 0, refusal: null };
            } else if (effect.is(setActive)) {
                next = { ...next, active: effect.value };
            } else if (effect.is(setRefusal)) {
                next = { ...next, refusal: effect.value };
            }
        }
        return next;
    },
});
