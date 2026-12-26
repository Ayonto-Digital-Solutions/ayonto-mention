/**
 * What the editor does on a deliberate act of the person using it: ticking a
 * task, opening a link.
 *
 * A link is opened here and nowhere else. The address is read from the document
 * and checked at that moment, so nothing that was drawn earlier — and nothing
 * anybody changed on the page since — decides where it goes.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Command, KeyBinding } from "@codemirror/view";

import { editorMode, fieldReading, isReading, linkOpener } from "./fieldState";
import { isLocked } from "./lock";
import { allowedAddressAt, taskMarkerAt, taskMarkerOnLine } from "./treeReading";

/**
 * Ticks or unticks the task whose box stands at a position. Only while
 * editing: a field that is locked or shown for reading keeps its document.
 */
export function toggleTaskAt(view: EditorView, position: number): boolean {
    const { state } = view;
    if (isLocked(state) || state.facet(editorMode) !== "edit" || state.field(fieldReading).kind !== "formatted") {
        return false;
    }
    const box = taskMarkerAt(syntaxTree(state), position);
    if (box === null) {
        return false;
    }
    const done = /[xX]/.test(state.doc.sliceString(box.from + 1, box.to - 1));
    view.dispatch({
        changes: { from: box.from + 1, to: box.to - 1, insert: done ? " " : "x" },
        userEvent: "input.toggle",
    });
    return true;
}

/**
 * What the link at a position opens, or null when there is none, or none whose
 * address is allowed. Never in the source mode, and never in a field without
 * formatting: there a document is characters, and none of them is a link.
 */
export function addressAt(state: EditorState, position: number): string | null {
    return state.facet(editorMode) === "source" || state.field(fieldReading).kind !== "formatted"
        ? null
        : allowedAddressAt(syntaxTree(state), (from, to) => state.doc.sliceString(from, to), position);
}

/** Opens the link at a position, if there is one that can be opened. */
export function openLinkAt(view: EditorView, position: number): boolean {
    const address = addressAt(view.state, position);
    if (address === null) {
        return false;
    }
    view.state.facet(linkOpener)(address);
    return true;
}

/**
 * The keyboard's way to what a pointer does with a click: opens the link the
 * caret is in, or else ticks the task on the caret's line.
 */
const activateAtCaret: Command = (view) => {
    const { head } = view.state.selection.main;
    if (openLinkAt(view, head)) {
        return true;
    }
    const line = view.state.doc.lineAt(head);
    const box = taskMarkerOnLine(syntaxTree(view.state), line.from, line.to);
    return box !== null && toggleTaskAt(view, box.from);
};

/**
 * The key is the editor's whether or not there was something to open or to
 * tick: left to the keys behind it, it would put a blank line into the text.
 */
export const editorKeymap: readonly KeyBinding[] = [
    {
        key: "Mod-Enter",
        run: (view) => {
            activateAtCaret(view);
            return true;
        },
    },
];

/**
 * Whether a click on something that can be opened is meant to open it. In a
 * text that is read, any is. In one that is written, a click puts the caret into
 * the text like anywhere else, and opening takes Ctrl or Cmd with it.
 */
export function isDeliberateClick(event: MouseEvent, state: EditorState): boolean {
    return isReading(state) || event.ctrlKey || event.metaKey;
}

/**
 * Whether a press has to be kept from the editor, because the click it begins
 * opens something. It would put the caret there, and the text would be one that
 * is written by the time the click comes. A press with Shift selects.
 */
export function isPressToOpen(event: MouseEvent, state: EditorState): boolean {
    return event.button === 0 && !event.shiftKey && isReading(state);
}

function linkAnchor(target: EventTarget | null): Element | null {
    return target instanceof Element ? target.closest("a.cm-ay-link") : null;
}

/**
 * What a click on a link does.
 *
 * The browser never follows it on its own: the click is always taken here,
 * with the middle button as with the first.
 */
function linkClick(event: MouseEvent, view: EditorView): boolean {
    const anchor = linkAnchor(event.target);
    if (anchor === null) {
        return false;
    }
    event.preventDefault();
    return isDeliberateClick(event, view.state) && openLinkAt(view, view.posAtDOM(anchor));
}

export const linkClicks = EditorView.domEventHandlers({
    mousedown: (event, view) => linkAnchor(event.target) !== null && isPressToOpen(event, view.state),
    click: linkClick,
    // The middle button: without this the browser would open what the page
    // says the link is, past the check and past the one place that opens.
    auxclick: (event, view) => event.button === 1 && linkClick(event, view),
});

/**
 * Only text is taken in when something is dropped on the editor.
 *
 * A file would be read and its content written into the field. Pictures are
 * taken in before that, by `images/taking`, where the field may hold them; any
 * other file dropped here goes nowhere. Content without plain text, a picture
 * dragged out of a page, the editor leaves to the browser, and the browser would
 * put it into the page as the HTML it is and load what that names. So it ends
 * here.
 */
export const textDropsOnly = EditorView.domEventHandlers({
    drop(event) {
        const dropped = event.dataTransfer;
        if (dropped?.files.length === 0 && dropped.getData("Text") !== "") {
            return false;
        }
        event.preventDefault();
        return true;
    },
});
