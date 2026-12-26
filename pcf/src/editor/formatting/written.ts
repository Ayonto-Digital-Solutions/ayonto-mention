/**
 * A document as the formatting commands look at it: its Markdown and the tree
 * of it, whether it is what the editor holds or what a command would make of it.
 */
import type { ChangeSet, EditorState } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

import { plainOffsetAt, readMarkdown } from "../../domain/plainText";
import type { PlainTextProjection } from "../../domain/plainText";
import { IMAGE_SCHEME } from "../../domain/urlPolicy";
import { ownImage } from "../images/ownImage";
import { hintOf } from "../treeReading";
import type { Slice } from "../treeReading";
import { markdownLanguage } from "../language";
import { wholeTree } from "../mentions/trigger";

export interface Span {
    readonly from: number;
    readonly to: number;
}

/** One stretch of a document replaced by another text. */
export interface Edit extends Span {
    readonly insert: string;
}

export interface Written {
    readonly text: string;
    readonly tree: Tree;
}

/** What the editor holds. */
export function writtenIn(state: EditorState): Written {
    return { text: state.doc.toString(), tree: wholeTree(state) };
}

/** So many texts are kept as they were read. One key tries a few, and asks for each of them again and again. */
const KEPT = 16;

function kept<Result>(read: (text: string) => Result): (text: string) => Result {
    const last = new Map<string, Result>();
    return (text) => {
        const known = last.get(text);
        if (known !== undefined) {
            return known;
        }
        const result = read(text);
        const [oldest] = last.keys();
        if (last.size >= KEPT && oldest !== undefined) {
            last.delete(oldest);
        }
        last.set(text, result);
        return result;
    };
}

/** A text the editor does not hold, or not yet. */
export const readAs: (text: string) => Written = kept((text) => ({ text, tree: markdownLanguage.parser.parse(text) }));

/** How many signs there are in what the column says for the images of a text. */
function signsInImages(text: string, projection: PlainTextProjection): number {
    let count = 0;
    if (text.includes(`${IMAGE_SCHEME}:`)) {
        readAs(text).tree.iterate({
            enter: ({ node, from, to }) => {
                if (ownImage(node, (start, end) => text.slice(start, end)) !== null) {
                    count += signsIn(projection.text.slice(plainOffsetAt(projection, from, "after"), plainOffsetAt(projection, to, "before")));
                }
            },
        });
    }
    return count;
}

/**
 * How many signs a reader sees of a text, and whether it is read as Markdown.
 * The address of a link stands behind its text there, once for each part of a
 * link that was divided. What is in it is no sign, and neither is what is in
 * the name of an image.
 */
const shownOf = kept((text) => {
    const { projection } = readMarkdown(text);
    if (projection === null) {
        return { isFormatted: false, signs: signsIn(text) };
    }
    const inAddresses = projection.links.reduce((count, { shown, target }) => count + (shown === "both" ? signsIn(target) : 0), 0);
    return { isFormatted: true, signs: signsIn(projection.text) - inAddresses - signsInImages(text, projection) };
});

/** Whether a text is still read as Markdown. One that is too long is plain text to everybody. */
export function staysFormatted(text: string): boolean {
    return shownOf(text).isFormatted;
}

/** How many signs of formatting there are in a text, and brackets as they stand around that of a link. */
export function signsIn(text: string): number {
    return text.replace(/[^*_~=`[\]]/g, "").length;
}

/** How many signs a reader sees, because they format nothing. */
export function signsShown({ text }: Written): number {
    return shownOf(text).signs;
}

export function sliceOf({ text }: Written): Slice {
    return (from, to) => text.slice(from, to);
}

/** The line a position stands in, without its line break. */
export function lineAround(text: string, position: number): Span {
    const end = text.indexOf("\n", position);
    return { from: position === 0 ? 0 : text.lastIndexOf("\n", position - 1) + 1, to: end === -1 ? text.length : end };
}

export function isBlank(char: string): boolean {
    return char === " " || char === "\t";
}

/** Blocks whose content is running text. The parser never puts one into another. */
function holdsText(name: string): boolean {
    return (
        name === "Paragraph" ||
        name === "Task" ||
        name === "TableCell" ||
        name === "FootnoteDefinition" ||
        name.startsWith("ATXHeading") ||
        name.startsWith("SetextHeading")
    );
}

/** What stands in such a block and is no text of it. */
const BLOCK_MARKS: ReadonlySet<string> = new Set(["HeaderMark", "QuoteMark", "TaskMarker", "FootnoteLabel"]);

/** A stretch of running text on one line, without the blanks around it. */
export interface Segment extends Span {
    /** The block it belongs to. */
    readonly block: SyntaxNode;
}

/** The text of a block on one line: without its marks, without the blanks at either end. */
function textOnLine(written: Written, block: SyntaxNode, line: Span): Span | null {
    const { text } = written;
    let from = Math.max(line.from, block.from);
    let to = Math.min(line.to, block.to);
    for (let child = block.firstChild; child !== null; child = child.nextSibling) {
        if (child.to <= line.from || child.from > line.to) {
            continue;
        }
        if (child.name === "HardBreak") {
            to = Math.min(to, child.from);
        } else if (BLOCK_MARKS.has(child.name)) {
            if (text.slice(from, child.from).trim() === "") {
                from = child.to;
            } else {
                to = Math.min(to, child.from);
            }
        }
    }
    const quote = block.parent;
    const hint = quote?.name === "Blockquote" ? hintOf(quote, sliceOf(written)) : null;
    if (hint !== null && hint.markerFrom >= line.from && hint.markerTo <= line.to) {
        // The word that makes the quote a hint is markup.
        from = Math.max(from, hint.markerTo);
    }
    return trimmed(text, { from, to });
}

function isIn({ tree }: Written, at: number, side: -1 | 1, names: RegExp): boolean {
    let node: SyntaxNode | null = tree.resolveInner(at, side);
    while (node !== null && !names.test(node.name)) {
        node = node.parent;
    }
    return node !== null;
}

/** Whether a place is in a block of code or in HTML, which is read as it is written and may be text again with the next key. */
export function isAsWritten(written: Written, at: number): boolean {
    return isIn(written, at, 1, /^(?:FencedCode|CodeBlock|HTMLBlock|CommentBlock|ProcessingInstructionBlock)$/);
}

/** Whether a place is in a table, which is shown as it is written. */
export function isInTable(written: Written, at: number): boolean {
    return isIn(written, at, -1, /^Table$/);
}

/** Whether a place is in code or HTML, a block of it or one in a line. */
export function isInCode(written: Written, at: number): boolean {
    return isAsWritten(written, at) || isIn(written, at, 1, /^(?:InlineCode|HTMLTag|Comment|ProcessingInstruction)$/);
}

/** Whether a character is in something that shows what is written there: code, HTML, a table or an address. */
export function isShownRaw(written: Written, at: number): boolean {
    return isInCode(written, at) || isIn(written, at, 1, /^(?:Table|URL)$/);
}

/**
 * Backslashes at the end of a line that broke it, and are characters now that
 * the next line is a block of its own.
 */
export function lostBreaks(before: Written, changes: ChangeSet, after: Written): readonly Edit[] {
    const lost: Edit[] = [];
    if (!staysFormatted(after.text)) {
        // Nothing is read in it any more, and so no line break is lost.
        return lost;
    }
    before.tree.iterate({
        enter({ name, from }) {
            if (name !== "HardBreak" || before.text.charAt(from) !== "\\") {
                return;
            }
            const at = changes.mapPos(from, 1);
            // What was typed over it stands in the same place.
            const isThere = changes.mapPos(from + 1, -1) === at + 1 && after.text.charAt(at) === "\\";
            if (isThere && after.tree.resolveInner(at, 1).name !== "HardBreak" && !isShownRaw(after, at)) {
                lost.push({ from: at, to: at + 1, insert: "" });
            }
        },
    });
    return lost;
}

/** A stretch without the white space at its ends, or null when nothing is left. */
export function trimmed(text: string, { from, to }: Span): Span | null {
    let start = from;
    let end = to;
    while (start < end && /\s/.test(text.charAt(start))) {
        start++;
    }
    while (end > start && /\s/.test(text.charAt(end - 1))) {
        end--;
    }
    return start < end ? { from: start, to: end } : null;
}

/** The running text within a stretch of the document, line by line. Code blocks, HTML and rules have none. */
export function segmentsIn(written: Written, { from, to }: Span): readonly Segment[] {
    const { text, tree } = written;
    const found: Segment[] = [];
    tree.iterate({
        from,
        to,
        enter({ name, from: start, to: end, node }) {
            if (!holdsText(name)) {
                return true;
            }
            for (let at = Math.max(start, lineAround(text, from).from); at <= Math.min(end, to); ) {
                const line = lineAround(text, at);
                const inside = textOnLine(written, node, line);
                const part =
                    inside === null
                        ? null
                        : trimmed(text, { from: Math.max(inside.from, from), to: Math.min(inside.to, to) });
                if (part !== null) {
                    found.push({ ...part, block: node });
                }
                at = line.to + 1;
            }
            return false;
        },
    });
    return found;
}
