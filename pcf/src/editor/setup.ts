/**
 * The editor's state, put together.
 *
 * One function builds it from what the field is given. What can change while
 * the same content stays — the mode, the lock, the column's limit, the words —
 * sits in a compartment and is exchanged; new content is a new state, with a
 * history of its own.
 */
import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import type { Extension, StateEffect, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";

import { copying } from "./clipboard";
import { editorKeymap, linkClicks, textDropsOnly } from "./commands";
import { createFieldReader } from "./content";
import type { EditorContent, EditorMode, PlainReason } from "./content";
import { droppingFormatting } from "./dropFormatting";
import {
    columnLength,
    columnLimit,
    editorMode,
    editorNotice,
    fieldReader,
    fieldReading,
    focusTracking,
    linkOpener,
    plainTracking,
    previewStrings,
    readingAfter,
} from "./fieldState";
import type { LinkOpener, PlainField, PreviewStrings } from "./fieldState";
import { markdownLanguage } from "./language";
import { formattingKeymap } from "./formatting/tools";
import { formattedTyping } from "./formatting/typing";
import { unseenKeymap, unseenSigns } from "./formatting/unseen";
import { lock } from "./lock";
import { pasteHandling } from "./paste";
import { preview } from "./preview";
import { textField } from "./textField";
import { editorTheme } from "./theme";

/** What a state is built from. */
export interface EditorSetup {
    readonly content: EditorContent;
    readonly mode: EditorMode;
    /** True for a field that must not change: locked, disabled, or without the right to write. */
    readonly readOnly: boolean;
    /** The longest plain text the column takes, or null. */
    readonly columnLimit: number | null;
    readonly label: string;
    readonly placeholder: string;
    /** The id of the element that describes the field, if there is one. */
    readonly describedBy: string | null;
    readonly strings: PreviewStrings;
    readonly openLink: LinkOpener | null;
    /**
     * False for a field that is plain text because it is meant to be: what it is
     * handed is taken character for character, and nothing reads it as Markdown.
     * It is settled when the state is built.
     */
    readonly formatting?: boolean | undefined;
    /**
     * What somebody else adds to the editor. It is part of the state from the
     * start and is not exchanged. The lock and the limit of the column have the
     * last word over it, whatever precedence it asks for. Only a change that asks
     * for no filters at all (`filter: false`) is not held to the limit.
     */
    readonly additions?: readonly Extension[] | undefined;
}

/** Everything a field with formatting has and a plain one does not. */
const formatted: Extension = [markdownLanguage, preview];

/** The keys and the pasting of a field that has formatting, or had, or may get it. */
const markdownField: Extension = [
    keymap.of([...editorKeymap, ...formattingKeymap, ...unseenKeymap, ...defaultKeymap, ...historyKeymap]),
    pasteHandling,
    linkClicks,
    // Asked behind what takes a mention away as a whole, which can delete more
    // than the key did, and in front of the limit of the column.
    Prec.high(formattedTyping),
    unseenSigns,
];

const formattingSlot = new Compartment();
const modeSlot = new Compartment();
const lockSlot = new Compartment();
const columnSlot = new Compartment();
const wordsSlot = new Compartment();
const additionsSlot = new Compartment();

/**
 * Takes the language and the preview away in the very step that makes a field
 * plain text, and gives them back in the one that undoes it. In between nothing
 * parses the document: a text beyond the length limit is the one thing the
 * parser must never be handed.
 */
const formattingSwitch = EditorState.transactionExtender.of((transaction) => {
    if (!transaction.docChanged) {
        return null;
    }
    const was = transaction.startState.field(fieldReading).kind === "formatted";
    const is = readingAfter(transaction).kind === "formatted";
    return was === is ? null : { effects: formattingSlot.reconfigure(is ? formatted : []) };
});

/**
 * Settles what a change comes to, in this order and in one filter, because the
 * second question is about the answer to the first:
 *
 * A change after which the field cannot have formatting makes it plain text.
 *
 * And the plain text is kept within what the column takes. A change that would
 * make it longer than that is not made, and a notice says so; one that leaves a
 * text that is already too long no longer than it was goes through, so that
 * such a text can be shortened.
 */
const changeGuard = EditorState.transactionFilter.of((asked) => {
    if (!asked.docChanged) {
        return asked;
    }
    const transaction = droppingFormatting(asked) ?? asked;
    const before = asked.startState;
    const limit = before.facet(columnLimit);
    if (limit === null) {
        return transaction;
    }
    const length = columnLength(readingAfter(transaction).plainText);
    if (length <= limit || length <= columnLength(before.field(fieldReading).plainText)) {
        return transaction;
    }
    return { effects: editorNotice.of("column-full") };
});

/** The effective mode: a field that must not change is shown for reading, unless its source is asked for. */
export function effectiveMode(mode: EditorMode, readOnly: boolean): EditorMode {
    return readOnly && mode === "edit" ? "read" : mode;
}

function modeExtension(mode: EditorMode): Extension {
    return [editorMode.of(mode), EditorView.editorAttributes.of({ class: `cm-ay-mode-${mode}` })];
}

function columnExtension({ columnLimit: limit }: Pick<EditorSetup, "columnLimit">): Extension {
    return Prec.highest(columnLimit.of(limit));
}

function lockExtension(setup: Pick<EditorSetup, "mode" | "readOnly">): Extension {
    const isLocked = setup.readOnly || setup.mode === "read";
    return isLocked ? Prec.highest(lock()) : [];
}

function wordsExtension(setup: Pick<EditorSetup, "label" | "placeholder" | "describedBy" | "strings">): Extension {
    const attributes: Record<string, string> = { "aria-label": setup.label };
    if (setup.describedBy !== null) {
        attributes["aria-describedby"] = setup.describedBy;
    }
    return [
        EditorView.contentAttributes.of(attributes),
        previewStrings.of(setup.strings),
        setup.placeholder === "" ? [] : placeholder(setup.placeholder),
    ];
}

/** Why the document is plain text from the start, or null for one that is read as Markdown. */
function plainFromStart({ content, formatting }: EditorSetup): PlainReason | null {
    if (content.kind === "plain") {
        return content.reason;
    }
    return formatting === false ? "unformatted" : null;
}

/**
 * Builds the state for a field's content. `listeners` is whatever the caller
 * wants told about the state; it has no part in what the state is.
 */
export function createEditorState(setup: EditorSetup, listeners: Extension = []): EditorState {
    const { content } = setup;
    const read = createFieldReader();
    const doc = content.kind === "plain" ? content.text : content.markdown.replace(/\r\n?/g, "\n");
    const reading = read(doc, plainFromStart(setup));
    const plain: PlainField | null = reading.kind === "plain" ? { reason: reading.reason, dropped: false } : null;
    const mode = effectiveMode(setup.mode, setup.readOnly);

    return EditorState.create({
        doc,
        extensions: [
            fieldReader.of(read),
            plainTracking(plain),
            fieldReading,
            focusTracking,
            formattingSlot.of(plain === null ? formatted : []),
            formattingSwitch,
            // Asked last, about what every other filter made of a change. An
            // addition can ask for the highest precedence, too, and comes
            // behind this one then, because it stands behind it.
            Prec.highest(changeGuard),
            modeSlot.of(modeExtension(mode)),
            lockSlot.of(lockExtension({ mode, readOnly: setup.readOnly })),
            columnSlot.of(columnExtension(setup)),
            wordsSlot.of(wordsExtension(setup)),
            setup.openLink === null ? [] : linkOpener.of(setup.openLink),
            // In front of the editor's own keys, so that an addition is asked first.
            additionsSlot.of(setup.additions ?? []),
            history(),
            // Not editable is not out of reach: a locked text is focused, read
            // and scrolled with the keyboard, too, and the editor says from its
            // state that it is read-only. A text that is edited has a place in
            // the order of Tab without this, but none that whoever moves the
            // focus by the attribute sees, as the buttons above it do.
            EditorView.contentAttributes.of({ tabindex: "0" }),
            EditorView.lineWrapping,
            copying,
            textDropsOnly,
            setup.formatting === false ? textField : markdownField,
            editorTheme,
            listeners,
        ],
    });
}

/** Whether anything somebody else added is in a state. */
export function hasAdditions(state: EditorState): boolean {
    const added = additionsSlot.get(state);
    return added !== undefined && !(Array.isArray(added) && added.length === 0);
}

/** The step in the history that a transaction is, made once more from a state with the same history; null for any other. */
function sameStep(transaction: Transaction, state: EditorState): Transaction | null {
    let step: Transaction | null = null;
    const dispatch = (made: Transaction): void => {
        step = made;
    };
    if (transaction.isUserEvent("undo")) {
        undo({ state, dispatch });
    } else if (transaction.isUserEvent("redo")) {
        redo({ state, dispatch });
    }
    return step;
}

/**
 * The same changes once more, without what somebody else added. An addition can
 * fail, and what the person typed must not be lost with it. Everything else of
 * the state stays, the history included. The changes were let through already,
 * and are not asked about again.
 */
export function withoutAdditions(state: EditorState, transactions: readonly Transaction[]): readonly Transaction[] {
    const without = state.update({ effects: additionsSlot.reconfigure([]), filter: false });
    const all = [without];
    let current = without.state;
    for (const transaction of transactions) {
        const { changes, selection, effects, scrollIntoView } = transaction;
        const next =
            sameStep(transaction, current) ??
            current.update({
                changes,
                ...(selection === undefined ? {} : { selection }),
                effects,
                scrollIntoView,
                filter: false,
            });
        all.push(next);
        current = next.state;
    }
    return all;
}

/**
 * The effects that bring a state built from one setup in line with another,
 * for everything but the content. Empty when nothing differs.
 */
export function reconfigure(previous: EditorSetup, next: EditorSetup): StateEffect<unknown>[] {
    const effects: StateEffect<unknown>[] = [];
    const before = effectiveMode(previous.mode, previous.readOnly);
    const after = effectiveMode(next.mode, next.readOnly);
    if (before !== after) {
        effects.push(modeSlot.reconfigure(modeExtension(after)));
    }
    if (before !== after || previous.readOnly !== next.readOnly) {
        effects.push(lockSlot.reconfigure(lockExtension({ mode: after, readOnly: next.readOnly })));
    }
    if (previous.columnLimit !== next.columnLimit) {
        effects.push(columnSlot.reconfigure(columnExtension(next)));
    }
    if (
        previous.label !== next.label ||
        previous.placeholder !== next.placeholder ||
        previous.describedBy !== next.describedBy ||
        previous.strings !== next.strings
    ) {
        effects.push(wordsSlot.reconfigure(wordsExtension(next)));
    }
    return effects;
}
