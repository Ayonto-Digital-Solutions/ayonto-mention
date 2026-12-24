/**
 * Shows the names of the people who are mentioned, and opens a person on a
 * deliberate act: the one that opens a link. For reading that is a click, while
 * editing a click with Ctrl or Cmd, and from the keyboard Ctrl+Enter or
 * Cmd+Enter with the caret in the name. In the source mode nothing opens.
 *
 * Where a link has a part of the name, the click and the key are the link's,
 * also when the link is one that is not opened.
 *
 * What opening is, the control says. Without a way to, a name does not offer it.
 */
import type { EditorState, Extension } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { Command, DecorationSet } from "@codemirror/view";

import type { MentionPerson } from "../../domain/mentionTypes";
import { isDeliberateClick } from "../commands";
import { editorMode, fieldReading } from "../fieldState";
import { isLinkWithin } from "../treeReading";
import { mentionConfig } from "./config";
import { mentions } from "./tracking";
import type { MentionSpan } from "./tracking";
import { wholeTree } from "./trigger";

const NAME = "cm-ay-mention";

/** What opens a person in this state, or null when nothing does. */
function openerOf(state: EditorState): ((person: MentionPerson) => void) | null {
    return state.facet(editorMode) === "source" ? null : (state.facet(mentionConfig)?.setup.open ?? null);
}

function isInLink(state: EditorState, { from, to }: MentionSpan): boolean {
    return (
        state.field(fieldReading).kind === "formatted" &&
        isLinkWithin(wholeTree(state), (start, end) => state.doc.sliceString(start, end), from, to)
    );
}

function drawn(state: EditorState): DecorationSet {
    const strings = openerOf(state) === null ? undefined : state.facet(mentionConfig)?.setup.strings;
    const title = state.facet(editorMode) === "read" ? strings?.openPerson : strings?.openPersonHint;
    return Decoration.set(
        state.field(mentions).spans.map((span) => {
            const mark =
                title === undefined || isInLink(state, span)
                    ? { class: NAME }
                    : { class: `${NAME} cm-ay-mention-opens`, attributes: { title: title(span.person.name) } };
            return Decoration.mark(mark).range(span.from, span.to);
        }),
    );
}

/** Opens whoever is mentioned at a position. Returns false when that is nobody, or nothing opens them there. */
export function openPersonAt(view: EditorView, position: number): boolean {
    const { state } = view;
    const opener = openerOf(state);
    const span = state.field(mentions).spans.find(({ from, to }) => from <= position && position <= to);
    if (opener === null || span === undefined || isInLink(state, span)) {
        return false;
    }
    opener(span.person);
    return true;
}

/** The keyboard's way to it. Where there is nobody to open, the key goes on to the editor. */
export const openAtCaret: Command = (view) => openPersonAt(view, view.state.selection.main.head);

/** Shows the names, and opens one on a click that is meant to. */
export const opening: Extension = [
    EditorView.decorations.compute([mentions, editorMode], drawn),
    EditorView.domEventHandlers({
        click(event, view) {
            const name = event.target instanceof Element ? event.target.closest(`.${NAME}`) : null;
            return name !== null && isDeliberateClick(event, view.state) && openPersonAt(view, view.posAtDOM(name));
        },
    }),
];
