/**
 * What the buttons above the text do, and which of them are on.
 *
 * Every command leaves the document alone when it cannot do what its button
 * says, and tells the person so. None of them ever leaves signs behind that
 * format nothing.
 */
import { redoDepth, undoDepth } from "@codemirror/commands";
import { StateEffect } from "@codemirror/state";
import type { ChangeSet, EditorState } from "@codemirror/state";
import type { Command, EditorView, KeyBinding } from "@codemirror/view";

import { editorNotice } from "../fieldState";
import type { EditorNotice } from "../fieldState";
import { mentions } from "../mentions/tracking";
import { insideCode } from "../treeReading";
import { formatBlocks, isBlockOn, withoutLostBreaks } from "./blocks";
import type { BlockCommand, HeadingLevel } from "./blocks";
import { canFormat } from "./enter";
import { INLINE_KINDS, applied, formatInline, hasFormat } from "./inline";
import type { InlineKind } from "./inline";
import { innermost, linesOf, touchedLines } from "./lines";
import type { Line, ListKind } from "./lines";
import { addressOf, linkDraft, withoutLink, writeLink } from "./link";
import type { LinkDraft } from "./link";
import { choose, kindsAtCaret } from "./typing";
import { segmentsIn, staysFormatted, writtenIn } from "./written";
import type { Edit, Span, Written } from "./written";

/** What the buttons show. */
export interface Tools {
    /** False where nothing can be formatted now: locked, for reading, plain text. */
    readonly enabled: boolean;
    readonly inline: ReadonlySet<InlineKind>;
    /** The level of the heading, or 0. */
    readonly heading: number;
    readonly list: ListKind | null;
    readonly quote: boolean;
    readonly link: boolean;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
}

export const NO_TOOLS: Tools = {
    enabled: false,
    inline: new Set(),
    heading: 0,
    list: null,
    quote: false,
    link: false,
    canUndo: false,
    canRedo: false,
};

/** An accent can be a character of its own behind the letter it belongs to. */
const LETTER = /[\p{L}\p{M}\p{N}_]/u;

/** The word the caret stands in. At either end of a word it stands in none. */
function wordAt(text: string, at: number): Span | null {
    const isLetter = (position: number): boolean => LETTER.test(text.charAt(position));
    if (at === 0 || !isLetter(at - 1) || !isLetter(at)) {
        return null;
    }
    let from = at;
    let to = at;
    while (from > 0 && isLetter(from - 1)) {
        from--;
    }
    while (to < text.length && isLetter(to)) {
        to++;
    }
    return { from, to };
}

/** The selection with all of every person it names a part of: half a name is nobody. */
function withWholeNames(state: EditorState, stretch: Span): Span {
    let { from, to } = stretch;
    for (const span of state.field(mentions, false)?.spans ?? []) {
        const isIn = from === to ? span.from < from && from < span.to : span.from < to && from < span.to;
        if (isIn) {
            from = Math.min(from, span.from);
            to = Math.max(to, span.to);
        }
    }
    return { from, to };
}

/** The text a command is about: what is selected, or the word or the person at the caret. */
function stretchOf(state: EditorState, { text }: Written): Span {
    const { main } = state.selection;
    const named = withWholeNames(state, main);
    return named.from === named.to ? (wordAt(text, main.head) ?? named) : named;
}

/** Does nothing, and says so. */
function refuse(view: EditorView, notice: EditorNotice = "format-not-possible"): boolean {
    view.dispatch({ effects: editorNotice.of(notice) });
    return true;
}

/** Why nothing on some lines can be formatted, as far as it is known: whatever is refused elsewhere may only be too long. */
function reasonOn(written: Written, stretch: Span, isAboutLines: boolean): EditorNotice {
    const contents = touchedLines(linesOf(written), stretch).map(({ content }) => content);
    if (contents.some((content) => content === "FencedCode" || content === "CodeBlock")) {
        return "format-in-code";
    }
    return isAboutLines && contents.includes("Table") ? "format-in-table" : "format-not-possible";
}

/** Makes a change, and keeps selected what was. */
function make(view: EditorView, changes: ChangeSet): boolean {
    const { anchor, head, empty, from, to } = view.state.selection.main;
    const start = changes.mapPos(from, 1);
    const end = Math.max(start, changes.mapPos(to, -1));
    view.dispatch({
        changes,
        selection: empty ? { anchor: start } : { anchor: anchor === from ? start : end, head: head === to ? end : start },
        userEvent: "input.format",
        scrollIntoView: true,
    });
    return true;
}

/** Lines in which nothing can be bold. */
const NO_TEXT = /^(?:FencedCode|CodeBlock|HTMLBlock|CommentBlock|ProcessingInstructionBlock|HorizontalRule|LinkReference)$/;

function lineAt(written: Written, at: number): Line | undefined {
    return linesOf(written).find(({ from, to }) => from <= at && at <= to);
}

/** Puts a formatting on the selected text or takes it off, or sets it for what is typed next. */
export function toggleInline(kind: InlineKind): Command {
    return (view) => {
        const { state } = view;
        if (!canFormat(state)) {
            return false;
        }
        const written = writtenIn(state);
        const stretch = stretchOf(state, written);
        if (stretch.from === stretch.to) {
            if (NO_TEXT.test(lineAt(written, stretch.from)?.content ?? "")) {
                return refuse(view, reasonOn(written, stretch, false));
            }
            const kinds = new Set(kindsAtCaret(state));
            if (!kinds.delete(kind)) {
                kinds.add(kind);
            }
            view.dispatch({ effects: choose(written, stretch.from, kinds) });
            return true;
        }
        const changes = formatInline(written, stretch, kind, !hasFormat(written, stretch, kind));
        return changes === null ? refuse(view, reasonOn(written, stretch, false)) : make(view, changes);
    };
}

export function toggleBlock(command: BlockCommand): Command {
    return (view) => {
        const { state } = view;
        if (!canFormat(state)) {
            return false;
        }
        const written = writtenIn(state);
        const { main } = state.selection;
        const changes = formatBlocks(written, main, command);
        // Code and tables can be quoted.
        const reason = command.block === "quote" ? "format-not-possible" : reasonOn(written, main, true);
        return changes === null ? refuse(view, reason) : make(view, changes);
    };
}

/**
 * Makes the touched lines headings of a level, or text for 0. Chosen from a list
 * of what a line can be, what it is already changes nothing.
 */
export function setTextStyle(level: 0 | HeadingLevel): Command {
    return (view) => {
        const { state } = view;
        if (!canFormat(state)) {
            return false;
        }
        const command: BlockCommand = level === 0 ? { block: "text" } : { block: "heading", level };
        const written = writtenIn(state);
        const { main } = state.selection;
        const isThere = level === 0 ? !touchesHeading(written, main) : isBlockOn(written, main, command);
        if (isThere) {
            return true;
        }
        const changes = formatBlocks(written, main, command);
        return changes === null ? refuse(view, reasonOn(written, main, true)) : make(view, changes);
    };
}

function touchesHeading(written: Written, stretch: Span): boolean {
    return touchedLines(linesOf(written), stretch).some(({ content }) => /^h[1-6]$/.test(content));
}

/** Puts a rule below the caret's line, or below the block that line cannot be taken out of. */
export const insertRule: Command = (view) => {
    const { state } = view;
    if (!canFormat(state)) {
        return false;
    }
    const written = writtenIn(state);
    const lines = linesOf(written);
    const line = lineAt(written, state.selection.main.to);
    if (line === undefined) {
        return false;
    }
    const list = line.items[0]?.list;
    let end = lines[line.block.last] ?? line;
    const goesOn = ({ quotes, items }: Line): boolean =>
        quotes > 0 ? end.quotes > 0 : list !== undefined && items[0]?.list === list;
    for (let below = lines[end.index + 1]; below !== undefined && goesOn(below); below = lines[end.index + 1]) {
        end = below;
    }
    const isBlank = (other: Line | undefined): boolean =>
        other !== undefined && written.text.slice(other.from, other.to).trim() === "";
    const above = isBlank(end) ? lines[end.index - 1] : end;
    const below = lines[end.index + 1];
    const start = `${isBlank(end) ? "" : "\n"}${above === undefined || isBlank(above) ? "" : "\n"}---`;
    // Below the rule there is a line to go on with, set apart from what follows.
    const behind = isBlank(below) ? "" : "\n";
    const from = isBlank(end) ? end.from : end.to;
    const edit: Edit = { from, to: end.to, insert: start + behind };
    const { changes, after } = withoutLostBreaks(written, applied(written.text, [edit]).changes);
    if (!staysFormatted(after)) {
        // The field would become plain text over it.
        return refuse(view);
    }
    view.dispatch({
        changes,
        selection: { anchor: changes.mapPos(edit.to, 1) + (isBlank(below) ? 1 : 0) },
        userEvent: "input.format",
        scrollIntoView: true,
    });
    return true;
};

/** Asks for the fields a link is written in. They are not the editor's own, and whoever shows them listens for this. */
export const linkAsked = StateEffect.define<LinkDraft>();

export const openLinkFields: Command = (view) => {
    const { state } = view;
    if (!canFormat(state)) {
        return false;
    }
    const written = writtenIn(state);
    const { from, to } = stretchOf(state, written);
    const draft = NO_TEXT.test(lineAt(written, from)?.content ?? "") ? null : linkDraft(written, { from, to });
    if (draft === null) {
        return refuse(view, insideCode(written.tree, from, to) ? "format-in-code" : reasonOn(written, { from, to }, false));
    }
    view.dispatch({ effects: linkAsked.of(draft) });
    return true;
};

/**
 * Writes the link. False when nothing was written: the address is none, the
 * document has changed under the draft, or the column has no room for it. The
 * last two are said in a notice.
 */
export function finishLink(view: EditorView, draft: LinkDraft, text: string, address: string): boolean {
    const { state } = view;
    if (addressOf(address) === null) {
        return false;
    }
    const changes = canFormat(state) && isAsDrafted(state, draft) ? writeLink(writtenIn(state), draft, text, address) : null;
    if (changes === null) {
        refuse(view);
        return false;
    }
    view.dispatch({
        changes,
        selection: { anchor: changes.mapPos(draft.to, 1) },
        userEvent: "input.format",
        scrollIntoView: true,
    });
    return view.state.doc.eq(changes.apply(state.doc));
}

export function removeLink(view: EditorView, draft: LinkDraft): boolean {
    const { state } = view;
    return canFormat(state) && isAsDrafted(state, draft) && make(view, withoutLink(writtenIn(state), draft));
}

function isAsDrafted(state: EditorState, draft: LinkDraft): boolean {
    return draft.to <= state.doc.length && state.sliceDoc(draft.from, draft.to).includes(draft.label);
}

/** What the buttons show for a state of the editor. */
export function toolsOf(state: EditorState): Tools {
    if (!canFormat(state)) {
        return NO_TOOLS;
    }
    const written = writtenIn(state);
    const { main } = state.selection;
    const lines = touchedLines(linesOf(written), main);
    const first = lines[0];
    const level = /^h([1-6])$/.exec(first?.content ?? "")?.[1];
    const list = first === undefined ? null : (innermost(first)?.kind ?? null);
    const isAll = (command: BlockCommand): boolean => lines.length < 2 || isBlockOn(written, main, command);
    const heading = level === undefined ? 0 : Number(level);
    const draft = segmentsIn(written, main).length > 1 ? null : linkDraft(written, main);
    return {
        enabled: true,
        inline: main.empty
            ? kindsAtCaret(state)
            : new Set(INLINE_KINDS.filter((kind) => hasFormat(written, withWholeNames(state, main), kind))),
        heading: lines.every(({ content }) => content === first?.content) ? heading : 0,
        list: list !== null && isAll({ block: "list", kind: list }) ? list : null,
        quote: (first?.quotes ?? 0) > 0 && isAll({ block: "quote" }),
        link: draft?.isLink === true,
        canUndo: undoDepth(state) > 0,
        canRedo: redoDepth(state) > 0,
    };
}

export function sameTools(left: Tools, right: Tools): boolean {
    return (
        left.enabled === right.enabled &&
        left.heading === right.heading &&
        left.list === right.list &&
        left.quote === right.quote &&
        left.link === right.link &&
        left.canUndo === right.canUndo &&
        left.canRedo === right.canRedo &&
        left.inline.size === right.inline.size &&
        [...left.inline].every((kind) => right.inline.has(kind))
    );
}

/** The keys text programs have for this. In front of the editor's own, which use some of them for other things. */
export const formattingKeymap: readonly KeyBinding[] = [
    { key: "Mod-b", run: toggleInline("strong"), preventDefault: true },
    { key: "Mod-i", run: toggleInline("emphasis"), preventDefault: true },
    { key: "Mod-k", run: openLinkFields, preventDefault: true },
];
