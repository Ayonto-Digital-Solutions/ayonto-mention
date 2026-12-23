/**
 * Pasting.
 *
 * Plain text is pasted as it would be typed, by the editor's own means. HTML —
 * what Word, a browser or a mail program puts on the clipboard — is turned
 * into Markdown, within two limits: it is not looked at when it is larger than
 * `MAX_PASTE_HTML_LENGTH`, and its Markdown is not used when the field would be
 * too long with it. In both cases the clipboard's plain text is pasted instead,
 * and a notice says so. Nothing is ever pasted as HTML.
 *
 * Markdown made from a clipboard is a document of its own. Put into the middle
 * of another it has to stay what it is: a heading needs a line to itself, and
 * a link behind an exclamation mark would be a picture. So it is placed, and
 * the placing is checked against the parser: where the pasted stretch reads in
 * its place as it reads alone, it is taken. Inside code nothing is formatted,
 * and the clipboard's plain text goes in as it is.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Tree } from "@lezer/common";

import { pasteToMarkdown } from "../domain/pasteToMarkdown";
import { MAX_TEXT_LENGTH } from "../domain/plainText";
import { editorNotice, fieldReader, fieldReading } from "./fieldState";
import type { EditorNotice } from "./fieldState";
import { markdownLanguage } from "./language";
import { MAX_PASTE_HTML_LENGTH } from "./limits";
import { isLocked } from "./lock";
import { insideCode } from "./treeReading";

/** What the parser makes of a stretch of a document: every node in it, by name and place. */
function shape(tree: Tree, from: number, to: number, inline: boolean): string {
    const nodes: string[] = [];
    tree.iterate({
        from,
        to,
        enter(node) {
            // Words pasted into a line are a paragraph alone and part of one
            // in their place: that paragraph is around the stretch, not of it.
            const around = inline && node.name === "Paragraph" && node.from === from && node.to === to;
            if (node.from < from || node.to > to || node.name === "Document" || around) {
                return;
            }
            nodes.push(`${node.name} ${(node.from - from).toString()} ${(node.to - from).toString()}`);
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
 * selection; null when no placing keeps it what it is, and "too-long" when the
 * field would be longer with it than a formatted field may be.
 */
function placed(state: EditorState, markdown: string): TransactionSpec | "too-long" | null {
    const { from, to } = state.selection.main;
    const { doc } = state;
    const alone = markdownLanguage.parser.parse(markdown);
    const blocks = alone.topNode.firstChild;
    const inline = blocks?.name === "Paragraph" && blocks.nextSibling === null;
    const wanted = shape(alone, 0, markdown.length, inline);

    const spaced = (text: string): string => (text === "" || /\s/.test(text) ? "" : " ");
    const [above, below] = ownLines(state, from, to);
    const placings: (readonly [string, string])[] = inline
        ? [
              ["", ""],
              [spaced(doc.sliceString(from - 1, from)), spaced(doc.sliceString(to, to + 1))],
              [above, below],
          ]
        : [[above, below]];

    let tooLong = false;
    for (const [before, after] of placings) {
        const start = from + before.length;
        const text = doc.sliceString(0, from) + before + markdown + after + doc.sliceString(to);
        if (text.length > MAX_TEXT_LENGTH) {
            // Not parsed at that length, so there is nothing to hold it against.
            tooLong = true;
            continue;
        }
        if (shape(markdownLanguage.parser.parse(text), start, start + markdown.length, inline) === wanted) {
            return {
                changes: { from, to, insert: before + markdown + after },
                selection: { anchor: start + markdown.length },
            };
        }
    }
    return tooLong ? "too-long" : null;
}

function insert(view: EditorView, text: string, notice: EditorNotice | null): void {
    if (text === "" && notice === null) {
        return;
    }
    view.dispatch({
        ...(text === "" ? {} : view.state.replaceSelection(text)),
        effects: notice === null ? [] : [editorNotice.of(notice)],
        userEvent: "input.paste",
        scrollIntoView: true,
    });
}

/**
 * Takes a paste that carries HTML. Returns false for one that does not, and
 * for a field without formatting: both are the editor's own to paste, as text.
 */
function pasteHtml(event: ClipboardEvent, view: EditorView): boolean {
    const clipboard = event.clipboardData;
    if (clipboard === null) {
        return false;
    }
    if (isLocked(view.state)) {
        event.preventDefault();
        return true;
    }
    const html = clipboard.getData("text/html");
    if (html === "" || view.state.field(fieldReading).kind !== "formatted") {
        return false;
    }
    event.preventDefault();
    const text = clipboard.getData("text/plain");

    const { from, to } = view.state.selection.main;
    if (insideCode(syntaxTree(view.state), from, to)) {
        insert(view, text, null);
        return true;
    }
    if (html.length > MAX_PASTE_HTML_LENGTH) {
        insert(view, text, "paste-too-large");
        return true;
    }
    let markdown: string;
    try {
        markdown = pasteToMarkdown(html);
    } catch {
        insert(view, text, "paste-failed");
        return true;
    }
    if (markdown === "") {
        insert(view, text, null);
        return true;
    }
    // Markdown can be many times the size of the HTML it was made from. What
    // is longer than a field may be on its own is not looked at any further.
    if (markdown.length > MAX_TEXT_LENGTH) {
        insert(view, text, "paste-over-limit");
        return true;
    }

    const place = placed(view.state, markdown);
    if (place === null || place === "too-long") {
        // Nowhere here does it stay what it is, or the field has no room for it.
        insert(view, text, place === null ? "paste-failed" : "paste-over-limit");
        return true;
    }
    const pasted = view.state.update({ ...place, userEvent: "input.paste", scrollIntoView: true });
    // A paste the column has no room for comes back without its change and
    // with a notice of its own; that is passed on as it is. One that would
    // cost the field its formatting is not made, and the notice says why.
    const after = pasted.docChanged ? view.state.facet(fieldReader)(pasted.newDoc.toString(), null) : null;
    if (after === null || after.kind === "formatted") {
        view.dispatch(pasted);
    } else {
        insert(view, text, after.reason === "too-long" ? "paste-over-limit" : "paste-failed");
    }
    return true;
}

export const pasteHandling = EditorView.domEventHandlers({ paste: pasteHtml });
