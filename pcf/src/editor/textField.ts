/**
 * What makes the editor a text field, for a column that is plain text on
 * purpose.
 *
 * An editor for code, and for Markdown, helps along: a new line starts under
 * the one above it, blanks go with the line they were at the end of, one key
 * deletes a whole indent, another moves lines about, and what is copied without
 * being selected is the line. In a text field a key does what it says, and what
 * stands in the text is what was typed.
 */
import { deleteCharBackwardStrict, historyKeymap, insertNewline, standardKeymap } from "@codemirror/commands";
import type { Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { KeyBinding } from "@codemirror/view";

import { textPasteHandling } from "./paste";

/** The keys of a text field that are other ones in the keymaps behind them. */
const ownKeys: readonly KeyBinding[] = [
    { key: "Enter", run: insertNewline, shift: insertNewline },
    { key: "Backspace", run: deleteCharBackwardStrict, shift: deleteCharBackwardStrict },
    { mac: "Ctrl-h", run: deleteCharBackwardStrict },
    // It opens links and ticks tasks in a field with formatting. Here it does nothing, not even a new line,
    // unless what is added to the editor takes it first.
    { key: "Mod-Enter", run: () => true },
];

/**
 * The browser has keys and menus of its own that make text bold or italic
 * wherever something can be edited. There is nothing of the kind here.
 */
const noBrowserFormatting = EditorView.domEventHandlers({
    beforeinput(event) {
        if (!event.inputType.startsWith("format")) {
            return false;
        }
        event.preventDefault();
        return true;
    },
});

/**
 * True, and nothing is taken, where nothing is selected. Something can be
 * outside of the text: a selection of the page that reaches into the field.
 */
function takesNothing(_event: ClipboardEvent, view: EditorView): boolean {
    const page = view.dom.ownerDocument.getSelection();
    return view.state.selection.main.empty && (page === null || page.isCollapsed);
}

const onlyWhatIsSelected = EditorView.domEventHandlers({ copy: takesNothing, cut: takesNothing });

/** The keys, the copying and the pasting of a text field. */
export const textField: Extension = [
    keymap.of([...ownKeys, ...standardKeymap, ...historyKeymap]),
    noBrowserFormatting,
    onlyWhatIsSelected,
    textPasteHandling,
];
