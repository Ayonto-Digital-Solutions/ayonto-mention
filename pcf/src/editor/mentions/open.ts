/**
 * Shows the people who are mentioned, each with a round sign in place of the
 * "@", and opens a person on a deliberate act: the one that opens a link. In a
 * text that is read that is a click, in one that is written a click with Ctrl
 * or Cmd, and from the keyboard Ctrl+Enter or Cmd+Enter with the caret in the
 * name. In the source mode the "@" is shown as it is written, and nothing opens.
 *
 * Where a link has a part of the name, the click and the key are the link's,
 * also when the link is one that is not opened.
 *
 * What opening is, the control says. Without a way to, a name does not offer it.
 */
import type { EditorState, Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { Command, DecorationSet } from "@codemirror/view";

import type { MentionPerson } from "../../domain/mentionTypes";
import { addressAt, isDeliberateClick, isPressToOpen, openLinkAt } from "../commands";
import { editorMode, fieldReading, focused, isReading } from "../fieldState";
import { pastUnseen } from "../preview";
import { isLinkWithin } from "../treeReading";
import { AVATAR, avatarOf } from "./avatar";
import { mentionConfig } from "./config";
import { mentions } from "./tracking";
import type { MentionSpan } from "./tracking";
import { wholeTree } from "./trigger";

const NAME = "cm-ay-mention";
/** A name that says that it can be opened. */
const OPENS = "cm-ay-mention-opens";
/** A name that is drawn with its round sign, and in it the name alone. */
const SIGNED = "cm-ay-mention-signed";
const TEXT = "cm-ay-mention-text";

/** Stands in place of the "@" a name is written with. */
class AvatarWidget extends WidgetType {
    constructor(private readonly name: string) {
        super();
    }

    override eq(other: AvatarWidget): boolean {
        return other.name === this.name;
    }

    override toDOM(): HTMLElement {
        const avatar = avatarOf(this.name);
        // Read out as what is written there, which tells a person who is mentioned from a name.
        avatar.setAttribute("role", "img");
        avatar.setAttribute("aria-label", "@");
        return avatar;
    }

    /** A click on it is one on the name. */
    override ignoreEvent(): boolean {
        return false;
    }
}

function nameAt(target: EventTarget | null, className: string): Element | null {
    return target instanceof Element ? target.closest(`.${className}`) : null;
}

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
    const title = isReading(state) ? strings?.openPerson : strings?.openPersonHint;
    const hasSigns = state.facet(editorMode) === "source";
    return Decoration.set(
        state.field(mentions).spans.flatMap((span) => {
            const base = hasSigns ? NAME : `${NAME} ${SIGNED}`;
            const mark =
                title === undefined || isInLink(state, span)
                    ? { class: base }
                    : { class: `${base} ${OPENS}`, attributes: { title: title(span.person.name) } };
            // Around the sign as well, which starts where it does.
            const name = Decoration.mark({ ...mark, inclusiveStart: true }).range(span.from, span.to);
            // For the "@", and for the backslash that can stand in front of it.
            const sign = Decoration.replace({ widget: new AvatarWidget(span.person.name) }).range(span.from, span.at + 1);
            const text = Decoration.mark({ class: TEXT }).range(span.at + 1, span.to);
            return hasSigns ? [name] : [name, sign, text];
        }),
        true,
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

/**
 * Where the link is that a click on the sign of a name opens, or null when it
 * opens none. The sign is drawn next to the element of the link and not in it,
 * and would be the one place of the name where a click does nothing.
 */
function linkBehindSign(target: EventTarget | null, view: EditorView): number | null {
    const sign = nameAt(target, AVATAR);
    if (sign === null) {
        return null;
    }
    const { state } = view;
    const place = view.posAtDOM(sign);
    const span = state.field(mentions).spans.find(({ from, to }) => from <= place && place < to);
    const name = span === undefined ? null : pastUnseen(state, span.at + 1, true);
    return name === null || addressAt(state, name) === null ? null : name;
}

function openLinkBehindSign(event: MouseEvent, view: EditorView): boolean {
    const link = linkBehindSign(event.target, view);
    return link !== null && isDeliberateClick(event, view.state) && openLinkAt(view, link);
}

/** The keyboard's way to it. Where there is nobody to open, the key goes on to the editor. */
export const openAtCaret: Command = (view) => openPersonAt(view, view.state.selection.main.head);

/** Shows the names, and opens one on a click that is meant to. */
export const opening: Extension = [
    EditorView.decorations.compute([mentions, editorMode, focused], drawn),
    EditorView.domEventHandlers({
        mousedown: (event, view) =>
            (nameAt(event.target, OPENS) !== null || linkBehindSign(event.target, view) !== null) &&
            isPressToOpen(event, view.state),
        click(event, view) {
            const name = nameAt(event.target, NAME);
            return (
                openLinkBehindSign(event, view) ||
                (name !== null && isDeliberateClick(event, view.state) && openPersonAt(view, view.posAtDOM(name)))
            );
        },
        auxclick: (event, view) => event.button === 1 && openLinkBehindSign(event, view),
    }),
];
