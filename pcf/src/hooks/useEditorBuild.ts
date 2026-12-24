import * as React from "react";
import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";

import { fieldReading, setFocused } from "../editor/fieldState";
import type { FieldView } from "../editor/fieldView";
import { isLocked } from "../editor/lock";

/** Where a person is in the text, for an editor that takes the place of another one. */
interface Place {
    readonly anchor: number;
    readonly head: number;
    readonly scrollTop: number;
    readonly hasFocus: boolean;
}

/** Which editor a field has. */
export interface EditorBuild {
    /** Another one for every editor. */
    readonly key: string;
    /** What the editor is built for. It can be behind what the field is by now. */
    readonly formatting: boolean;
    /** To be added to the editor: how it is found again when another one takes its place. */
    readonly seat: Extension;
}

/** Whether the person is in the text. The window need not have the focus for that: they may come back to it. */
function isIn(editor: EditorView): boolean {
    return editor.root.activeElement === editor.contentDOM;
}

function placeOf(editor: EditorView): Place {
    const { anchor, head } = editor.state.selection.main;
    return { anchor, head, scrollTop: editor.scrollDOM.scrollTop, hasFocus: isIn(editor) };
}

/**
 * Whether another editor would take something out from under the person's
 * hands: letters an input method is still composing, or the text they are in,
 * when the field is to show another one. This is the rule by which the editor
 * itself takes up content or has it wait.
 */
function isInTheMiddle(editor: EditorView, { content }: FieldView): boolean {
    if (!isIn(editor) || isLocked(editor.state)) {
        return false;
    }
    return editor.composing || content.kind !== "plain" || content.text !== editor.state.field(fieldReading).plainText;
}

/** Puts the person where they were. The text is the same one, or they were not in it. */
function goOn(editor: EditorView, { anchor, head, scrollTop, hasFocus }: Place): void {
    const { length } = editor.state.doc;
    editor.dispatch({
        selection: { anchor: Math.min(anchor, length), head: Math.min(head, length) },
        effects: hasFocus ? [setFocused.of(true)] : [],
    });
    if (hasFocus) {
        editor.focus();
    }
    editor.scrollDOM.scrollTop = scrollTop;
}

/**
 * Says which editor a field is to have.
 *
 * An editor is built with formatting or without, and what a column is set up
 * for is only known once the field was read. Until then it has the editor most
 * fields keep. One that turns out to be plain text on purpose gets another
 * editor, and whoever is typing by then goes on where they were: with their
 * text, the focus and the caret. When that would disturb them it waits, and is
 * looked at again with every drawing.
 */
export function useEditorBuild(view: FieldView | null): EditorBuild {
    const wanted = view?.formatting ?? null;
    const [built, build] = React.useState(() => ({ formatting: wanted !== false, count: 0 }));

    const editor = React.useRef<EditorView | null>(null);
    const place = React.useRef<Place | null>(null);
    const [seat] = React.useState(() =>
        ViewPlugin.define((sitting) => {
            editor.current = sitting;
            return {
                destroy: () => {
                    editor.current = null;
                },
            };
        }),
    );

    React.useLayoutEffect(() => {
        const old = editor.current;
        if (view === null || wanted === null || wanted === built.formatting || (old !== null && isInTheMiddle(old, view))) {
            return;
        }
        place.current = old === null ? null : placeOf(old);
        build({ formatting: wanted, count: built.count + 1 });
    });

    React.useLayoutEffect(() => {
        const before = place.current;
        place.current = null;
        if (before !== null && editor.current !== null) {
            goOn(editor.current, before);
        }
    }, [built]);

    return { key: `editor-${built.count.toString()}`, formatting: built.formatting, seat };
}
