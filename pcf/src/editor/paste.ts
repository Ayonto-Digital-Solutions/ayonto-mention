/**
 * Pasting.
 *
 * Plain text is pasted as it would be typed, by the editor's own means. HTML —
 * what Word, a browser or a mail program puts on the clipboard — is turned
 * into Markdown, within two limits: it is not looked at when it is larger than
 * `MAX_PASTE_HTML_LENGTH`, and its Markdown is not used when the field would be
 * too long with it. In both cases the clipboard's plain text is pasted instead,
 * and a notice says so. A clipboard without plain text has the text its HTML
 * shows. Nothing is ever pasted as HTML.
 *
 * Markdown made from a clipboard is a document of its own. Put into the middle
 * of another it has to stay what it is: a heading needs a line to itself, and
 * a link behind an exclamation mark would be a picture. So it is placed, and
 * the placing is checked against the parser: where the pasted stretch reads in
 * its place as it reads alone, and what is around it reads as it did before, it
 * is taken. A list goes into a list of its kind (see `listPaste.ts`). Inside
 * code nothing is formatted, and the clipboard's plain text goes in as it is.
 */
import { syntaxTree } from "@codemirror/language";
import { Text } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Tree } from "@lezer/common";

import { pasteToMarkdown } from "../domain/pasteToMarkdown";
import { MAX_TEXT_LENGTH } from "../domain/plainText";
import { readField } from "./content";
import { editorNotice, fieldReader, fieldReading } from "./fieldState";
import type { EditorNotice } from "./fieldState";
import { markdownLanguage } from "./language";
import { MAX_PASTE_HTML_LENGTH } from "./limits";
import { countOn, placedInList } from "./listPaste";
import type { Placed } from "./listPaste";
import { isLocked } from "./lock";
import { insideText, isList, keepsSurroundings, keepsText, maskedStart, startsText } from "./surroundings";
import type { Masked } from "./surroundings";
import { insideCode } from "./treeReading";

/**
 * What the parser makes of a stretch of a document: every node in it, by name
 * and place.
 *
 * What is around the stretch is not of it. Words pasted into a line are a
 * paragraph alone and part of one in their place. A list at either end of the
 * stretch may go on beyond it, joined with one that was there already; its
 * entries are what has to stay, and they are compared.
 */
function shape(tree: Tree, from: number, to: number, inline: boolean): string {
    const nodes: string[] = [];
    tree.iterate({
        from,
        to,
        enter(ref) {
            const { name, node } = ref;
            const inside = from <= ref.from && ref.to <= to;
            const paragraph = inline && name === "Paragraph" && ref.from === from && ref.to === to;
            const outermost = node.parent === null || node.parent.from < from || node.parent.to > to || node.parent.name === "Document";
            const list = isList(name) && outermost && (ref.from === from || ref.to === to);
            if (inside && name !== "Document" && !paragraph && !list) {
                nodes.push(`${name} ${(ref.from - from).toString()} ${(ref.to - from).toString()}`);
            }
        },
    });
    return nodes.join("\n");
}

/** What to put in front of and behind a block so that it stands on lines of its own. */
function ownLines(state: EditorState, from: number, to: number): readonly [string, string] {
    const { doc } = state;
    const blank = (text: string): boolean => text.trim() === "";
    const first = doc.lineAt(from);
    const last = doc.lineAt(to);
    let before = "";
    if (!blank(doc.sliceString(first.from, from))) {
        before = "\n\n";
    } else if (first.number > 1 && !blank(doc.line(first.number - 1).text)) {
        before = "\n";
    }
    let after = "";
    if (!blank(doc.sliceString(to, last.to))) {
        after = "\n\n";
    } else if (last.number < doc.lines && !blank(doc.line(last.number + 1).text)) {
        after = "\n";
    }
    return [before, after];
}

/**
 * The change that puts Markdown made from a clipboard in place of the
 * selection; null when no placing keeps it, and what is around it, what they
 * are, and "too-long" when the field would be longer with it than a formatted
 * field may be.
 */
function placed(state: EditorState, markdown: string): Placed | "too-long" | null {
    const { parser } = markdownLanguage;
    const { doc } = state;
    const alone = parser.parse(markdown);
    const original = parser.parse(doc.toString());
    const inList = placedInList(state, { markdown, tree: alone }, original);
    if (inList !== "elsewhere") {
        return inList;
    }

    const { from, to } = state.selection.main;
    const blocks = alone.topNode.firstChild;
    const inline = blocks?.name === "Paragraph" && blocks.nextSibling === null;
    const wanted = shape(alone, 0, markdown.length, inline);

    const spaced = (text: string): string => (text === "" || /\s/.test(text) ? "" : " ");
    const [above, below] = ownLines(state, from, to);
    // Text behind the selection that comes to stand at the start of a line has to stay text.
    const rest = below === "\n\n" && insideText(original, to) ? maskedStart(doc.sliceString(to, doc.lineAt(to).to)) : null;
    const nothing: Masked = { length: 0, text: "" };
    const placings: (readonly [string, string, Masked])[] = [
        ...(inline
            ? ([
                  ["", "", nothing],
                  [spaced(doc.sliceString(from - 1, from)), spaced(doc.sliceString(to, to + 1)), nothing],
              ] as const)
            : []),
        [above, below, nothing],
        ...(rest === null ? [] : [[above, below, rest] as const]),
    ];

    let tooLong = false;
    for (const [before, after, masked] of placings) {
        const start = from + before.length;
        const end = start + markdown.length;
        const replaced = { from, to: to + masked.length };
        const changes = state.changes({ ...replaced, insert: Text.of((before + markdown + after + masked.text).split("\n")) });
        if (changes.newLength > MAX_TEXT_LENGTH) {
            // Not parsed at that length, so there is nothing to hold it against.
            tooLong = true;
            continue;
        }
        const text = changes.apply(doc);
        const tree = parser.parse(text.toString());
        const behind = end + after.length;
        if (
            shape(tree, start, end, inline) !== wanted ||
            !keepsSurroundings(original, replaced, tree, { from, to: behind + masked.text.length }) ||
            (rest !== null && after === below && !startsText(tree, behind))
        ) {
            continue;
        }
        // A numbered list at either end may have joined one that was there.
        const ends = new Set([alone.topNode.firstChild, alone.topNode.lastChild].map((block) => start + (block?.from ?? 0)));
        const counted = countOn(text, tree, [...ends]);
        if (counted !== null) {
            return { changes: changes.compose(counted.numbers), caret: counted.numbers.mapPos(end, -1) };
        }
    }
    return tooLong ? "too-long" : null;
}

/** The change that pastes Markdown in place of the selection, or the notice that says why there is none. */
function placement(state: EditorState, markdown: string): Placed | EditorNotice {
    // Markdown can be many times the size of the HTML it was made from. What
    // is longer than a field may be on its own is not looked at any further.
    if (markdown.length > MAX_TEXT_LENGTH) {
        return "paste-over-limit";
    }
    const place = placed(state, markdown);
    if (place === null || place === "too-long") {
        // Nowhere here does it stay what it is, or the field has no room for it.
        return place === null ? "paste-failed" : "paste-over-limit";
    }
    const before = state.field(fieldReading);
    const after = state.facet(fieldReader)(place.changes.apply(state.doc).toString(), null);
    if (after.kind === "plain") {
        // With it the field would lose its formatting, and the Markdown just made would stand there as text.
        return after.reason === "too-long" ? "paste-over-limit" : "paste-failed";
    }
    // Whatever was done to make room for it, no word that was there may be gone.
    const kept = before.kind === "formatted" && keepsText(before.projection, state.selection.main, after.plainText);
    return kept ? place : "paste-failed";
}

/** The same, for whatever comes from a clipboard: what fails on it is no reason to paste nothing. */
function safely<T>(attempt: () => T): T | "paste-failed" {
    try {
        return attempt();
    } catch {
        return "paste-failed";
    }
}

/**
 * Pastes text as it is. Without any the paste comes to nothing, and that is
 * said: whoever pressed the keys is waiting for something to appear.
 */
function insert(view: EditorView, text: string, notice: EditorNotice | null): void {
    const told = text === "" ? "paste-failed" : notice;
    view.dispatch({
        ...(text === "" ? {} : view.state.replaceSelection(text)),
        effects: told === null ? [] : [editorNotice.of(told)],
        userEvent: "input.paste",
        scrollIntoView: true,
    });
}

/** Pastes what was placed. */
function put(view: EditorView, place: Placed): void {
    view.dispatch({
        changes: place.changes,
        selection: { anchor: place.caret },
        userEvent: "input.paste",
        scrollIntoView: true,
    });
}

/** The text a piece of HTML shows, or none where that cannot be had within the limits. */
function textOf(html: string): string {
    if (html === "" || html.length > MAX_PASTE_HTML_LENGTH) {
        return "";
    }
    try {
        const markdown = pasteToMarkdown(html);
        const reading = markdown.length > MAX_TEXT_LENGTH ? null : readField(markdown, null);
        return reading?.kind === "formatted" ? reading.plainText : "";
    } catch {
        return "";
    }
}

/**
 * Takes a paste that carries HTML. Returns false for one that does not, and
 * for a field without formatting: both are the editor's own to paste, as text.
 *
 * A paste without any plain text is taken in every case. The editor would put
 * nothing in place of what is selected, and the text would be gone.
 */
function paste(event: ClipboardEvent, view: EditorView): boolean {
    const clipboard = event.clipboardData;
    if (clipboard === null) {
        return false;
    }
    if (isLocked(view.state)) {
        event.preventDefault();
        return true;
    }
    const inCode = (): boolean => insideCode(syntaxTree(view.state), view.state.selection.main.from, view.state.selection.main.to);
    const html = clipboard.getData("text/html");
    const copied = clipboard.getData("text/plain");
    const asText = html === "" || view.state.field(fieldReading).kind !== "formatted";
    if (asText && (copied !== "" || clipboard.getData("text/uri-list") !== "")) {
        return false;
    }
    event.preventDefault();
    const text = copied === "" ? textOf(html) : copied;
    if (asText || inCode()) {
        insert(view, text, null);
        return true;
    }
    if (html.length > MAX_PASTE_HTML_LENGTH) {
        insert(view, text, "paste-too-large");
        return true;
    }
    const markdown = safely(() => ({ text: pasteToMarkdown(html) }));
    if (markdown !== "paste-failed" && markdown.text === "") {
        insert(view, text, null);
        return true;
    }
    const place = markdown === "paste-failed" ? markdown : safely(() => placement(view.state, markdown.text));
    if (typeof place === "string") {
        insert(view, text, place);
        return true;
    }
    put(view, place);
    return true;
}

export const pasteHandling = EditorView.domEventHandlers({ paste });
