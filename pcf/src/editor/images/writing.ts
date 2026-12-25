/**
 * Writes an image into the text, or says why that cannot be done there.
 *
 * The change is made first and looked at then: the image has to read as an
 * image, and everything around it as it did before. Whatever the reason would
 * be, a text is never left with an address in it or with a heading less.
 */
import { isolateHistory } from "@codemirror/commands";
import type { EditorState, Transaction, TransactionSpec } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { imageMarkdown } from "../../domain/imageReference";
import { toPlainText } from "../../domain/plainText";
import { bringsFormatting, fieldReading } from "../fieldState";
import { isLocked } from "../lock";
import { wholeTree } from "../mentions/trigger";
import type { ImageFailure } from "./config";

/** What opens a block at the start of a line. An image in front of it would make text of it. */
const BLOCK_SIGNS = /^(?:[ \t]*(?:#{1,6}|>|[-*+]|\d{1,9}[.)]|\[[ xX]\])(?=[ \t]))*[ \t]*(?:\[![A-Za-z]+\][ \t]*)?/;

/** The first line of a hint with nothing else on it. The text of the hint starts on the next. */
const HINT_LINE = /^[ \t]*>[ \t]*\[![A-Za-z]+\][ \t]*$/;

/** The place itself, or behind the signs that open a block where it is in front of them or among them. */
function placeFor({ doc }: EditorState, at: number): number {
    const own = doc.lineAt(at);
    const isHint = HINT_LINE.test(own.text) && own.number < doc.lines && doc.line(own.number + 1).text.startsWith(">");
    const line = isHint ? doc.line(own.number + 1) : own;
    return Math.max(at, line.from + (BLOCK_SIGNS.exec(line.text)?.[0].length ?? 0));
}

/** Whether a place is in front of the first bar of a table row or behind the last. What stands there is one cell more. */
function isBesideRow(state: EditorState, place: number): boolean {
    const line = state.doc.lineAt(place);
    const bar = line.text.indexOf("|");
    let row: SyntaxNode | null = bar === -1 ? null : wholeTree(state).resolveInner(line.from + bar, 1);
    while (row !== null && row.name !== "TableRow" && row.name !== "TableHeader") {
        row = row.parent;
    }
    if (row === null) {
        return false;
    }
    const text = state.doc.sliceString(row.from, row.to).trimEnd();
    return (text.startsWith("|") && place <= row.from) || (text.endsWith("|") && place >= row.from + text.length);
}

/** An image as it is written at a place: what goes in front of it, and what behind. */
interface Setting {
    readonly before: string;
    readonly after: string;
}

/** Within a line, with a blank to a word next to it where that can be. Behind the sign that opens bold text it cannot. */
function withinLine(state: EditorState, place: number): Setting[] {
    const isBehindWord = /[^\s([{]$/.test(state.doc.sliceString(Math.max(0, place - 1), place));
    const isBeforeWord = /^[\p{L}\p{N}]/u.test(state.doc.sliceString(place, place + 2));
    const after = isBeforeWord ? " " : "";
    const [apart, close] = [{ before: " ", after }, { before: "", after }];
    return isBehindWord ? [apart, close] : [close, apart];
}

/**
 * In a paragraph of its own, for the end of a line behind which nothing goes on:
 * a table, code or a line across the page. Null anywhere else.
 */
function onItsOwn({ doc }: EditorState, place: number): Setting | null {
    const line = doc.lineAt(place);
    if (line.text.slice(place - line.from).trim() !== "") {
        return null;
    }
    const isEmpty = (number: number): boolean => number < 1 || number > doc.lines || doc.line(number).text.trim() === "";
    return {
        before: isEmpty(line.number) ? (isEmpty(line.number - 1) ? "" : "\n") : "\n\n",
        after: isEmpty(line.number + 1) ? "" : "\n",
    };
}

/** Where an image was put into a text: the whole of what was inserted, and where the image starts in it. */
interface Inserted {
    readonly from: number;
    readonly to: number;
    readonly image: number;
}

/**
 * What a text is made of: headings, lists, marks, addresses, each with where it
 * starts and ends. Places are those of the text without the image, `text`, and
 * blanks at the ends of a node do not count, so an image that is taken in
 * by what it stands in changes nothing. Paragraphs are left out: an image on an
 * empty line may join the lines above and below it.
 */
function outline(state: EditorState, text: string, inserted: Inserted | null): string {
    const nodes: string[] = [];
    const without = (position: number): number =>
        inserted === null || position <= inserted.from
            ? position
            : Math.max(inserted.from, position - (inserted.to - inserted.from));
    wholeTree(state).iterate({
        enter: (node) => {
            if (node.name === "Image" && node.from === inserted?.image) {
                return false;
            }
            let from = without(node.from);
            let to = without(node.to);
            while (from < to && text.charAt(from).trim() === "") {
                from++;
            }
            while (from < to && text.charAt(to - 1).trim() === "") {
                to--;
            }
            // An empty cell has no node until something stands in it, and nobody sees the blanks that break a line.
            const isNothing = from === to && (node.name === "TableCell" || node.name === "HardBreak");
            if (node.name !== "Paragraph" && !isNothing) {
                nodes.push(`${node.name} ${from.toString()} ${to.toString()}`);
            }
            return true;
        },
    });
    return nodes.join("\n");
}

/** A plain text for comparing: without blanks, and as in a heading, which has capitals. */
const bare = (plainText: string): string => plainText.replace(/\s+/g, "").toUpperCase();

/** Whether one plain text is the other with an image in it, and nothing else about it is different. */
function addsOnly(before: string, image: string, after: string): boolean {
    const [was, added, is] = [bare(before), bare(image), bare(after)];
    for (let at = is.indexOf(added); at !== -1; at = is.indexOf(added, at + 1)) {
        if (is.slice(0, at) + is.slice(at + added.length) === was) {
            return true;
        }
    }
    return false;
}

/** The mark of an entry behind which nothing stands yet. */
const OPEN_ENTRY = /(?:^|[\s>])([-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]*)?$/;

/** Stands for a word somebody types. No text has it. */
const WORD = "\uE000";

/** What a text with an image in it is compared with. */
interface Measure {
    readonly plainText: string;
    readonly outline: string;
}

/**
 * The text as it is, or, where an entry was just begun, as a word would make it.
 * Below a line, "- " makes a heading of that line as long as nothing stands
 * behind it, and "1. " or "* " is text that goes on in it. Nobody who begins an
 * entry and adds an image means either. "* * * " is a line across the page, and
 * stays one.
 */
function measureOf(state: EditorState, place: number): Measure {
    const text = state.doc.toString();
    const line = state.doc.lineAt(place);
    const found = OPEN_ENTRY.exec(line.text.slice(0, place - line.from));
    if (found !== null && line.text.slice(place - line.from).trim() === "") {
        const mark = line.from + found.index + found[0].indexOf(found[1] ?? "");
        if (wholeTree(state).resolveInner(mark, 1).name !== "HorizontalRule") {
            const typed = state.update({ changes: { from: place, insert: WORD }, filter: false }).state;
            const inserted = { from: place, to: place + WORD.length, image: -1 };
            return {
                plainText: typed.field(fieldReading).plainText.replace(WORD, ""),
                outline: outline(typed, text, inserted),
            };
        }
    }
    return { plainText: state.field(fieldReading).plainText, outline: outline(state, text, null) };
}

/** Whether a change makes an image at its place and leaves everything around it what it was. */
function makesImage({ state, startState }: Transaction, inserted: Inserted, markdown: string, was: Measure): boolean {
    let node: SyntaxNode | null = wholeTree(state).resolveInner(inserted.image, 1);
    while (node !== null && !(node.name === "Image" && node.from === inserted.image)) {
        node = node.parent;
    }
    return (
        node !== null &&
        outline(state, startState.doc.toString(), inserted) === was.outline &&
        // A hint, or a link that is defined elsewhere, is what it is by its words.
        addsOnly(was.plainText, toPlainText(markdown), state.field(fieldReading).plainText)
    );
}

/**
 * The step that writes an image at a place, or why there is none. `more` is
 * what else belongs to the same step.
 */
export function writingImage(
    state: EditorState,
    at: number,
    name: string,
    imageId: string,
    more: Pick<TransactionSpec, "effects"> = {},
): Transaction | ImageFailure {
    if (isLocked(state)) {
        return "locked";
    }
    if (state.field(fieldReading).kind !== "formatted") {
        return "no-formatting";
    }
    const markdown = imageMarkdown(name, imageId);
    if (markdown === null) {
        return "not-here";
    }
    const place = placeFor(state, at);
    const apart = onItsOwn(state, place);
    const settings = isBesideRow(state, place) ? [] : withinLine(state, place);
    const was = measureOf(state, place);
    for (const { before, after } of apart === null ? settings : [...settings, apart]) {
        const written = `${before}${markdown}${after}`;
        const changes = state.changes({ from: place, insert: written });
        const transaction = state.update({
            changes,
            // A caret that waited behind the placeholder goes on behind the image.
            selection: state.selection.map(changes, 1),
            ...more,
            // One image, one step back.
            annotations: [bringsFormatting.of(true), isolateHistory.of("full")],
            userEvent: "input.image",
        });
        if (!transaction.docChanged) {
            return "column-full";
        }
        if (transaction.state.field(fieldReading).kind !== "formatted") {
            return "too-long";
        }
        if (makesImage(transaction, { from: place, to: place + written.length, image: place + before.length }, markdown, was)) {
            return transaction;
        }
    }
    return "not-here";
}
