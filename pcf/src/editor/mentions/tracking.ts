/**
 * Who is mentioned in the text of the editor, kept in step with every change.
 *
 * Two things are kept: the people a name in this text can mean, and where they
 * stand. The second is never moved along with a change; it is read anew from the
 * plain text, by the one rule there is for that (`readMentions`). So the
 * directory belongs to the text at any moment, whatever a change did to it.
 *
 * Somebody who was deleted stays known. Undoing brings back their name, and
 * cutting a sentence and pasting it elsewhere keeps them mentioned. Undoing a
 * pick also brings back whoever the name meant before.
 */
import { invertedEffects } from "@codemirror/commands";
import { Annotation, StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Transaction } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";

import { isSameDirectory, knownWith, peopleIn, readMentions } from "../../domain/mentionDirectory";
import type { MentionDirectory, MentionPerson, MentionPlace } from "../../domain/mentionTypes";
import { sourceOffsetAt } from "../../domain/plainText";
import type { FieldReading } from "../content";
import { fieldReading } from "../fieldState";
import { contentTakenUp } from "../takeOver";
import { mentionConfig } from "./config";

/** A mention at its place in the document, which in a field with formatting is Markdown. */
export interface MentionSpan {
    /** Where the "@" stands. */
    readonly at: number;
    /** From where to where the document says it: with a backslash in front of the "@", and with markup inside the name. */
    readonly from: number;
    readonly to: number;
    readonly person: MentionPerson;
}

export interface Mentions {
    /** Everyone a name in this text can mean. */
    readonly known: MentionDirectory;
    /** The mentions of the text, in the order of the document. */
    readonly spans: readonly MentionSpan[];
    /** Everyone who stands in the text now. */
    readonly directory: MentionDirectory;
    readonly decorations: DecorationSet;
    /** The directory the setup gave when it was last asked. */
    readonly told: MentionDirectory;
}

/** Says anew who is known, and what was told when that was so. Travels with a pick, and with the undoing of it. */
const setKnown = StateEffect.define<Pick<Mentions, "known" | "told">>();

/** Marks the transaction that writes somebody into the text. */
const picked = Annotation.define<MentionPerson>();

/** What a transaction that writes a person into the text carries, besides the change. */
export function pickOf(
    state: EditorState,
    person: MentionPerson,
): { readonly effect: StateEffect<unknown>; readonly annotation: Annotation<unknown> } {
    const { known, told } = state.field(mentions);
    return { effect: setKnown.of({ known: knownWith(known, person), told }), annotation: picked.of(person) };
}

const MENTION = Decoration.mark({ class: "cm-ay-mention" });

/**
 * Where a place of the plain text stands in the document. Null when the
 * document says it nowhere: the address of a link that is defined somewhere
 * else is shown behind each link to it.
 */
function spanOf(state: EditorState, reading: FieldReading, place: MentionPlace): MentionSpan | null {
    if (reading.kind === "plain") {
        return { at: place.start, from: place.start, to: place.end, person: place.person };
    }
    const at = sourceOffsetAt(reading.projection, place.start, "after");
    const to = sourceOffsetAt(reading.projection, place.end, "before");
    if (at >= to || state.doc.sliceString(at, at + 1) !== "@") {
        return null;
    }
    // Text that came from outside can have a backslash in front of every
    // punctuation mark. It shows nothing and belongs to the "@".
    const hidden = sourceOffsetAt(reading.projection, place.start, "before") < at;
    const from = hidden && state.doc.sliceString(at - 1, at) === "\\" ? at - 1 : at;
    return { at, from, to, person: place.person };
}

function mentionsOf(state: EditorState, known: MentionDirectory, told: MentionDirectory): Mentions {
    const reading = state.field(fieldReading);
    const places = readMentions(reading.plainText, known);
    const spans = places
        .map((place) => spanOf(state, reading, place))
        .filter((span): span is MentionSpan => span !== null)
        .sort((left, right) => left.from - right.from);
    return {
        known,
        spans,
        directory: peopleIn(places),
        decorations: Decoration.set(spans.map((span) => MENTION.range(span.from, span.to))),
        told,
    };
}

/**
 * Who belongs to the text, as the controller has it. Asked when a state is built
 * and when a revision is taken up, and at no other time: while a new text waits
 * for the user to leave the field, the answer is already the one for that text.
 */
function directoryTold(state: EditorState): MentionDirectory {
    return state.facet(mentionConfig)?.setup.directory() ?? [];
}

export const mentions = StateField.define<Mentions>({
    create(state) {
        const told = directoryTold(state);
        return mentionsOf(state, told, told);
    },
    update(value, transaction) {
        let { known, told } = value;
        for (const effect of transaction.effects) {
            if (effect.is(setKnown)) {
                // A step in the history can lead to a time before others were
                // told of. They have been since, and are who is meant.
                known = effect.value.known;
                if (!isSameDirectory(effect.value.told, told)) {
                    known = told.reduce(knownWith, known);
                }
            } else if (effect.is(contentTakenUp)) {
                const now = directoryTold(transaction.state);
                // Told the same as before is told nothing: since then somebody
                // else of the same name may have been picked.
                if (!isSameDirectory(now, told)) {
                    told = now;
                    known = told.reduce(knownWith, known);
                }
            }
        }
        if (!transaction.docChanged && known === value.known) {
            return told === value.told ? value : { ...value, told };
        }
        return mentionsOf(transaction.state, known, told);
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/** Has the history take along who is known. */
const undoing = invertedEffects.of((transaction) => {
    const { known, told } = transaction.startState.field(mentions);
    return transaction.effects.some((effect) => effect.is(setKnown)) ? [setKnown.of({ known, told })] : [];
});

/** Tells about every other directory, and once about every pick. */
function report(update: ViewUpdate): void {
    const setup = update.state.facet(mentionConfig)?.setup;
    if (setup === undefined) {
        return;
    }
    const { directory } = update.state.field(mentions);
    const picks = update.transactions
        .map((transaction) => transaction.annotation(picked))
        .filter((person) => person !== undefined);
    for (const person of picks) {
        setup.onChange({ directory, picked: person });
    }
    if (picks.length === 0 && !isSameDirectory(update.startState.field(mentions).directory, directory)) {
        setup.onChange({ directory, picked: null });
    }
}

/** Knows who is mentioned, shows it, and tells about it. */
export const tracking: Extension = [mentions, undoing, EditorView.updateListener.of(report)];
