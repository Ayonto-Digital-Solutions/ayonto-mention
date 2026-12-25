/**
 * What the editor's state knows beyond its document: how the field is read,
 * which mode it is in, whether it has the focus, and the few things the editor
 * has to tell whoever shows it.
 */
import { invertedEffects } from "@codemirror/commands";
import { Annotation, Facet, StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { readField } from "./content";
import type { EditorMode, FieldReading, PlainReason } from "./content";
import type { HintKind } from "./treeReading";

function first<T>(fallback: T): (values: readonly T[]) => T {
    return (values) => (values.length > 0 ? (values[0] as T) : fallback);
}

/** The mode the editor is in. */
export const editorMode = Facet.define<EditorMode, EditorMode>({ combine: first<EditorMode>("edit") });

/** Reads a text as the content of a field; plain text, when a reason for that is given. */
export type FieldReader = (text: string, plain: PlainReason | null) => FieldReading;

/**
 * How the document of this state is read. One reader per state, so that every
 * question about one change is answered from one reading.
 */
export const fieldReader = Facet.define<FieldReader, FieldReader>({ combine: first<FieldReader>(readField) });

/**
 * A field whose document is plain text and no Markdown. It stays that however
 * short it gets, until it is loaded again.
 */
export interface PlainField {
    readonly reason: PlainReason;
    /** True when a change made here cost the field its formatting. Undoing that change brings it back. */
    readonly dropped: boolean;
}

/** Travels with the change that makes a field plain text, and with the undoing of it. */
export const setPlainField = StateEffect.define<PlainField | null>();

function plainFieldAfter(before: PlainField | null, transaction: Transaction): PlainField | null {
    let after = before;
    for (const effect of transaction.effects) {
        if (effect.is(setPlainField)) {
            after = effect.value;
        }
    }
    return after;
}

/** Whether the field is plain text, and why. Null for a field that has formatting. */
export const plainField = StateField.define<PlainField | null>({ create: () => null, update: plainFieldAfter });

/** The field as it starts, and what has the history take it along. */
export function plainTracking(initial: PlainField | null): Extension {
    return [
        plainField.init(() => initial),
        invertedEffects.of((transaction) =>
            transaction.effects.some((effect) => effect.is(setPlainField))
                ? [setPlainField.of(transaction.startState.field(plainField))]
                : [],
        ),
    ];
}

/** The reading of the document: its plain text, or why it has no formatting. */
export const fieldReading = StateField.define<FieldReading>({
    create: (state) => state.facet(fieldReader)(state.doc.toString(), state.field(plainField)?.reason ?? null),
    update: (value, transaction) => (transaction.docChanged ? readingAfter(transaction) : value),
});

/** The reading of the document a transaction leaves, asked before it is made. */
export function readingAfter(transaction: Transaction): FieldReading {
    const { startState } = transaction;
    const plain = plainFieldAfter(startState.field(plainField), transaction);
    return startState.facet(fieldReader)(transaction.newDoc.toString(), plain?.reason ?? null);
}

/** Says whether the editor has the focus. A state built for an editor that has it starts with this. */
export const setFocused = StateEffect.define<boolean>();

/**
 * True while the editor has the focus. The preview shows markup on the line
 * being edited, and a field nobody is in has no such line.
 */
export const focused = StateField.define<boolean>({
    create: () => false,
    update(value, transaction) {
        let next = value;
        for (const effect of transaction.effects) {
            if (effect.is(setFocused)) {
                next = effect.value;
            }
        }
        return next;
    },
});

export const focusTracking = [focused, EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing))];

/**
 * Whether the text is being read and not written: where it cannot be changed,
 * and as long as nobody is in it. What can be opened then opens on a click.
 */
export function isReading(state: EditorState): boolean {
    const mode = state.facet(editorMode);
    return mode === "read" || (mode === "edit" && !state.field(focused));
}

/** The longest plain text the bound column takes, or null when it sets no limit. */
export const columnLimit = Facet.define<number | null, number | null>({ combine: first<number | null>(null) });

/**
 * The length a plain text has in the column. Every line break counts twice: a
 * column stores a line break as two characters, and a text that fits only when
 * they count as one would be refused on saving.
 */
export function columnLength(plainText: string): number {
    let length = plainText.length;
    for (let at = plainText.indexOf("\n"); at !== -1; at = plainText.indexOf("\n", at + 1)) {
        length++;
    }
    return length;
}

/** How many characters the column still takes, or null when it sets no limit. */
export function columnRemaining(state: EditorState): number | null {
    const limit = state.facet(columnLimit);
    return limit === null ? null : limit - columnLength(state.field(fieldReading).plainText);
}

/** What the editor did instead of what was asked, for a notice to say so. */
export type EditorNotice =
    | "paste-too-large"
    | "paste-over-limit"
    | "paste-failed"
    | "column-full"
    | "format-not-possible"
    | "format-in-code"
    | "format-in-table"
    | "mention-not-possible"
    | "mention-in-code";

/** Says that text brings its formatting along and was placed with it. Nothing in it is to be made a character. */
export const bringsFormatting = Annotation.define<boolean>();

/** On a change that is made of several, each of which was looked at by itself: there is nothing left to mend in it. */
export const isSettled = Annotation.define<boolean>();

/** What gives text that is put somewhere the blanks it takes there. Asked for every part of a change that is made of several. */
export const keepingApart = Facet.define<(asked: Transaction) => Transaction>();

/** Travels with the transaction the notice is about. */
export const editorNotice = StateEffect.define<EditorNotice>();

/** The words the preview itself shows. */
export interface PreviewStrings {
    /** Stands for an image: its alternative text, or nothing. */
    readonly image: (alternativeText: string) => string;
    /** The title of a link whose address is not allowed. */
    readonly linkBlocked: string;
    /** How a link is opened while editing; shown with its address. */
    readonly openLinkHint: string;
    /** The accessible name of the box of a task. */
    readonly task: string;
    /** The word a hint block starts with, by kind. */
    readonly hints: Readonly<Record<HintKind, string>>;
}

export const DEFAULT_PREVIEW_STRINGS: PreviewStrings = {
    image: (alternativeText) => (alternativeText === "" ? "Image" : `Image: ${alternativeText}`),
    linkBlocked: "This link is not opened.",
    openLinkHint: "Ctrl+click opens the link",
    task: "Task done",
    hints: { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" },
};

export const previewStrings = Facet.define<PreviewStrings, PreviewStrings>({
    combine: first(DEFAULT_PREVIEW_STRINGS),
});

/** Opens an address that was checked. One function, so one place decides how. */
export type LinkOpener = (url: string) => void;

/**
 * Opens a link in a tab of its own that knows nothing of this page: no opener,
 * no referrer.
 */
export const openInNewTab: LinkOpener = (url) => {
    window.open(url, "_blank", "noopener,noreferrer");
};

export const linkOpener = Facet.define<LinkOpener, LinkOpener>({ combine: first(openInNewTab) });
