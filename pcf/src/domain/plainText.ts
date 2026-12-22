/**
 * The plain text of a Markdown document, and where each part of it came from.
 *
 * In 2.0 a field's text exists twice. The Markdown is what the editor works on;
 * the plain text is what the record's own column holds, and therefore what a
 * view, a flow, a search and the PDF export read. This module derives the second
 * from the first.
 *
 * The plain text is the Markdown with its markup taken out, not a rendering of
 * it. Text keeps its place and its lines: one line of Markdown is one line of
 * plain text, except for the few lines that are markup and nothing else (a code
 * fence, the rule under a table header, the underline of a heading), which
 * disappear, and footnotes, which are listed at the end. That is what lets a
 * change made to the plain text somewhere else be found again in the Markdown.
 *
 * The rules, as the 2.0 concept sets them:
 *
 *   heading             a line of its own; level 1 in capitals, level 3 and
 *                       deeper behind "▸ "
 *   bold, italic,       the text alone
 *   struck, highlighted
 *   list                "•", nested "◦", numbered "1.", tasks "☐" and "☑"
 *   quote               "│ " in front of each line
 *   hint block          "Hinweis: " and its text, further lines behind "│ "
 *   code                unchanged, a block indented by four spaces
 *   table               cells separated by tabs
 *   link                "text (address)"
 *   image               "[Bild: alternative text]"
 *   footnote            "[1]" in the text and a list at the end
 *   "<" and ">"         become "‹" and "›" everywhere, because the PDF export
 *                       drops text that looks like a tag
 *
 * The words and signs are fixed and do not follow the reader's language. Two
 * people working on one record must arrive at the same plain text, or its hash
 * would say the text had changed when only the reader had.
 *
 * Nothing is left out of the plain text that a person wrote as content. A line
 * that Markdown would hide — a link reference definition, an HTML comment —
 * stays visible as it was typed.
 *
 * Positions are UTF-16 offsets. The Markdown is expected with "\n" line ends,
 * which is what the editor holds.
 */
import type { SyntaxNode } from "@lezer/common";

import { markdownParser } from "./markdownSyntax";

/**
 * How a stretch of plain text relates to the Markdown it came from.
 *
 * `text`: one character of plain text per character of Markdown, in order. The
 * characters are the same except where a rule swaps one for another of the same
 * length — "<" for "‹", a letter for its capital.
 *
 * `mark`: plain text that stands for a piece of Markdown as a whole — a bullet
 * for a list marker, nothing for a pair of asterisks. Either side may be empty.
 */
export type PlainTextSegmentKind = "text" | "mark";

export interface PlainTextSegment {
    readonly kind: PlainTextSegmentKind;
    readonly plainFrom: number;
    readonly plainTo: number;
    readonly sourceFrom: number;
    readonly sourceTo: number;
}

/** A stretch of the Markdown source. */
export interface SourceRange {
    readonly from: number;
    readonly to: number;
}

export interface PlainTextProjection {
    /** The plain text. */
    readonly text: string;
    /**
     * Every part of the plain text and of the Markdown, exactly once, in the
     * order of the plain text. In the Markdown the order is the same except for
     * footnote definitions, which the plain text lists at its end.
     */
    readonly segments: readonly PlainTextSegment[];
    /** The top-level blocks of the Markdown, in source order. */
    readonly blocks: readonly SourceRange[];
    /**
     * Where the list of footnotes starts in the plain text. Everything from
     * here on is that list; without footnotes it is the length of the text.
     */
    readonly footnotesFrom: number;
}

/**
 * Which side a position takes when it falls on a seam.
 *
 * Between two characters of plain text there can be Markdown that shows no
 * text — the asterisks closing a bold word, say. "before" answers with the
 * position in front of such markup, "after" with the position behind it.
 */
export type OffsetBias = "before" | "after";

const BULLET = "•";
const NESTED_BULLET = "◦";
const TASK_OPEN = "☐";
const TASK_DONE = "☑";
const QUOTE_BAR = "│";
const DEEP_HEADING = "▸ ";
const RULE = "───";
const CODE_INDENT = "    ";
const IMAGE_WORD = "Bild";
const DEFAULT_HINT = "Hinweis";

/**
 * The hint block kinds GitHub defines. Any other kind is a plain hint.
 *
 * A map, as is the next one: the key comes out of the document, and a plain
 * object would also answer for "constructor" and every other name all objects
 * have.
 */
const HINT_WORDS: ReadonlyMap<string, string> = new Map([
    ["NOTE", "Hinweis"],
    ["TIP", "Tipp"],
    ["IMPORTANT", "Wichtig"],
    ["WARNING", "Warnung"],
    ["CAUTION", "Achtung"],
]);

/** The named character references that are decoded. All others stay as typed. */
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
    ["amp", "&"],
    ["lt", "<"],
    ["gt", ">"],
    ["quot", '"'],
    ["apos", "'"],
    ["nbsp", "\u00a0"],
]);

/**
 * How deep the syntax tree is followed. Markdown nested deeper than this — a
 * few thousand ">" on one line will do — is no document anybody wrote, and
 * following it would use up the call stack. What lies deeper stays as typed.
 */
const MAX_DEPTH = 200;

/**
 * How many characters the addresses of reference links may add to the plain
 * text, at least. One definition can be referred to any number of times, so a
 * short document could otherwise have a plain text of any size. The allowance is
 * this or the length of the document, whichever is more; a reference beyond it
 * stays as typed.
 */
const MIN_REFERENCE_ALLOWANCE = 100_000;

const HINT_MARKER = /^\[!([A-Za-z]+)\]$/;
const LINE_PREFIX = /^[ \t>]*$/;

/**
 * Brings plain text that came from somewhere else into the form this module
 * produces: "\n" line ends, and "‹" "›" for "<" ">".
 *
 * A Dataverse column returns "\r\n", and a person editing the column in a view
 * may type an angle bracket. Neither is a different text.
 */
export function canonicalPlainText(text: string): string {
    return text.replace(/\r\n?/g, "\n").replace(/</g, "‹").replace(/>/g, "›");
}

function withoutAngleBrackets(text: string): string {
    return text.replace(/</g, "‹").replace(/>/g, "›");
}

function isBlank(char: string | undefined): boolean {
    return char === " " || char === "\t";
}

function lineStartAt(text: string, position: number): number {
    return text.lastIndexOf("\n", position - 1) + 1;
}

function lineEndAt(text: string, position: number): number {
    const end = text.indexOf("\n", position);
    return end === -1 ? text.length : end;
}

function skipBlanks(text: string, position: number, limit: number): number {
    let index = position;
    while (index < limit && isBlank(text[index])) {
        index++;
    }
    return index;
}

function skipBlanksBack(text: string, position: number, limit: number): number {
    let index = position;
    while (index > limit && isBlank(text[index - 1])) {
        index--;
    }
    return index;
}

function childrenOf(node: SyntaxNode): SyntaxNode[] {
    const children: SyntaxNode[] = [];
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
        children.push(child);
    }
    return children;
}

/** A link label as CommonMark compares it: case and inner whitespace do not count. */
function normalizeLabel(label: string): string {
    return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The character a reference such as `&amp;` or `&#65;` stands for, or null. */
function decodeEntity(entity: string): string | null {
    const body = entity.slice(1, -1);
    if (!body.startsWith("#")) {
        return NAMED_ENTITIES.get(body) ?? null;
    }
    const hexadecimal = body[1] === "x" || body[1] === "X";
    const digits = body.slice(hexadecimal ? 2 : 1);
    if (!(hexadecimal ? /^[0-9a-fA-F]{1,6}$/ : /^[0-9]{1,7}$/).test(digits)) {
        return null;
    }
    const code = parseInt(digits, hexadecimal ? 16 : 10);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return "\ufffd";
    }
    return String.fromCodePoint(code);
}

/** A piece of Markdown and the plain text that stands for it. */
interface Replacement {
    readonly from: number;
    readonly to: number;
    readonly text: string;
}

interface FootnoteReference {
    readonly from: number;
    readonly to: number;
    readonly label: string;
}

interface FootnoteDefinition {
    readonly label: string;
    /** The definition's whole line, with the line break behind it if there is one. */
    readonly from: number;
    readonly to: number;
    readonly contentFrom: number;
    readonly contentTo: number;
}

/**
 * What a walk over the syntax tree decides: which pieces of Markdown are
 * replaced by what, which stretches are capitalized, and which footnotes there
 * are. Turning that into text is a second step, so that the first one can be
 * read rule by rule.
 */
class Plan {
    public readonly replacements: Replacement[] = [];
    /** Level 1 heading text. */
    public readonly capitals: SourceRange[] = [];
    /** Addresses and code inside a heading, which are never capitalized. */
    public readonly verbatim: SourceRange[] = [];
    public readonly references: FootnoteReference[] = [];
    public readonly definitions: FootnoteDefinition[] = [];
    public readonly linkTargets = new Map<string, string>();
    /** How many levels of the tree the walk is in. */
    public depth = 0;
    /** How many characters the addresses of reference links may still add. */
    private referenceAllowance: number;

    public constructor(public readonly source: string) {
        this.referenceAllowance = Math.max(MIN_REFERENCE_ALLOWANCE, source.length);
    }

    /** Takes characters off the allowance for reference links. False when it does not hold that many. */
    public spendOnReference(characters: number): boolean {
        if (characters > this.referenceAllowance) {
            return false;
        }
        this.referenceAllowance -= characters;
        return true;
    }

    public replace(from: number, to: number, text: string): void {
        if (from < to || text !== "") {
            this.replacements.push({ from, to, text });
        }
    }

    public hide(node: SyntaxNode): void {
        this.replace(node.from, node.to, "");
    }

    public slice(node: SyntaxNode): string {
        return this.source.slice(node.from, node.to);
    }
}

/** The address inside a URL node, without the angle brackets a destination may wear. */
function addressRange(plan: Plan, url: SyntaxNode): SourceRange {
    const wrapped = plan.source[url.from] === "<" && plan.source[url.to - 1] === ">" && url.to - url.from >= 2;
    return wrapped ? { from: url.from + 1, to: url.to - 1 } : { from: url.from, to: url.to };
}

function collectLinkTargets(plan: Plan, document: SyntaxNode): void {
    const cursor = document.cursor();
    do {
        if (cursor.name !== "LinkReference") {
            continue;
        }
        const definition = cursor.node;
        const label = definition.getChild("LinkLabel");
        const url = definition.getChild("URL");
        if (label === null || url === null) {
            continue;
        }
        const key = normalizeLabel(plan.source.slice(label.from + 1, label.to - 1));
        const address = addressRange(plan, url);
        // The first definition of a label is the one that counts.
        if (!plan.linkTargets.has(key)) {
            plan.linkTargets.set(key, plan.source.slice(address.from, address.to));
        }
    } while (cursor.next());
}

function visitChildren(plan: Plan, node: SyntaxNode, listDepth: number): void {
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
        visit(plan, child, listDepth);
    }
}

function visitHeading(plan: Plan, node: SyntaxNode, level: number, listDepth: number): void {
    const { source } = plan;
    const first = node.firstChild;
    const last = node.lastChild;

    if (node.name.startsWith("Setext")) {
        // The underline is a line of its own: it goes, with the line break
        // that leads to it and whatever container markup that line starts with.
        if (last?.name === "HeaderMark") {
            const titleEnd = Math.max(node.from, lineStartAt(source, last.from) - 1);
            plan.replace(titleEnd, last.to, "");
            if (level === 1) {
                plan.capitals.push({ from: node.from, to: titleEnd });
            }
        }
        visitChildren(plan, node, listDepth);
        return;
    }

    if (first?.name === "HeaderMark") {
        const contentFrom = skipBlanks(source, first.to, node.to);
        let contentTo = node.to;
        plan.replace(first.from, contentFrom, level >= 3 ? DEEP_HEADING : "");
        if (last?.name === "HeaderMark" && last.from > first.from) {
            contentTo = skipBlanksBack(source, last.from, contentFrom);
            plan.replace(contentTo, last.to, "");
        }
        if (level === 1 && contentTo > contentFrom) {
            plan.capitals.push({ from: contentFrom, to: contentTo });
        }
    }
    visitChildren(plan, node, listDepth);
}

/** The address a link or image without a destination of its own refers to, or null. */
function referencedTarget(plan: Plan, node: SyntaxNode, content: string): string | null {
    const label = node.getChild("LinkLabel");
    const named = label !== null && label.to - label.from > 2;
    const key = named && label !== null ? plan.source.slice(label.from + 1, label.to - 1) : content;
    return plan.linkTargets.get(normalizeLabel(key)) ?? null;
}

function visitBetween(plan: Plan, node: SyntaxNode, from: number, to: number, listDepth: number): void {
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
        if (child.from >= from && child.to <= to) {
            visit(plan, child, listDepth);
        }
    }
}

function visitLink(plan: Plan, node: SyntaxNode, listDepth: number): void {
    const marks = node.getChildren("LinkMark");
    const open = marks[0];
    const close = marks[1];
    if (open === undefined || close === undefined) {
        visitChildren(plan, node, listDepth);
        return;
    }

    const content = plan.source.slice(open.to, close.from);
    const url = node.getChild("URL");
    const inline = marks.length > 2;

    if (inline && url !== null) {
        const address = addressRange(plan, url);
        const target = plan.source.slice(address.from, address.to);
        plan.verbatim.push(address);
        plan.hide(open);
        if (content.trim() === "") {
            // No text of its own: the address is the text.
            plan.replace(close.from, address.from, "");
            plan.replace(address.to, node.to, "");
        } else if (content === target) {
            plan.replace(close.from, node.to, "");
        } else {
            plan.replace(close.from, address.from, " (");
            plan.replace(address.to, node.to, ")");
        }
    } else if (inline) {
        plan.hide(open);
        plan.replace(close.from, node.to, "");
    } else {
        // A reference. Markdown reads any bracketed words as one; it is a link
        // only where the document defines the label, and plain text otherwise.
        const target = referencedTarget(plan, node, content);
        const address = target === null || content === target ? "" : ` (${target})`;
        if (target === null || !plan.spendOnReference(address.length)) {
            visitChildren(plan, node, listDepth);
            return;
        }
        plan.hide(open);
        plan.replace(close.from, node.to, address);
    }
    visitBetween(plan, node, open.to, close.from, listDepth);
}

function visitImage(plan: Plan, node: SyntaxNode, listDepth: number): void {
    const marks = node.getChildren("LinkMark");
    const open = marks[0];
    const close = marks[1];
    if (open === undefined || close === undefined) {
        visitChildren(plan, node, listDepth);
        return;
    }

    const alternative = plan.source.slice(open.to, close.from);
    if (marks.length <= 2 && referencedTarget(plan, node, alternative) === null) {
        visitChildren(plan, node, listDepth);
        return;
    }
    if (alternative.trim() === "") {
        plan.replace(node.from, node.to, `[${IMAGE_WORD}]`);
        return;
    }
    plan.replace(open.from, open.to, `[${IMAGE_WORD}: `);
    plan.replace(close.from, node.to, "]");
    visitBetween(plan, node, open.to, close.from, listDepth);
}

function visitList(plan: Plan, node: SyntaxNode, listDepth: number): void {
    const ordered = node.name === "OrderedList";
    let number = 1;
    let first = true;

    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
        if (child.name !== "ListItem") {
            visit(plan, child, listDepth);
            continue;
        }
        const mark = child.getChild("ListMark");
        const marker = child.getChild("Task")?.getChild("TaskMarker") ?? null;
        const box = marker !== null && /[xX]/.test(plan.slice(marker)) ? TASK_DONE : TASK_OPEN;

        if (mark !== null && ordered) {
            // A numbered list counts on from its first number, whatever the
            // following markers say — which is how it is displayed.
            if (first) {
                const start = parseInt(plan.slice(mark), 10);
                number = Number.isNaN(start) ? 1 : start;
            }
            plan.replace(mark.from, mark.to, `${number}.`);
            if (marker !== null) {
                plan.replace(marker.from, marker.to, box);
            }
            number++;
        } else if (mark !== null && marker !== null) {
            plan.replace(mark.from, marker.to, box);
        } else if (mark !== null) {
            plan.replace(mark.from, mark.to, listDepth === 0 ? BULLET : NESTED_BULLET);
        }
        first = false;
        visitChildren(plan, child, listDepth + 1);
    }
}

function visitQuoteMark(plan: Plan, node: SyntaxNode): void {
    const next = plan.source[node.to];
    const glued = next !== undefined && next !== "\n" && !isBlank(next);
    plan.replace(node.from, node.to, glued ? `${QUOTE_BAR} ` : QUOTE_BAR);
}

/**
 * A hint block: a quote whose first line is `[!NOTE]`, optionally with a title
 * behind it.
 *
 * The marker becomes the word for its kind. When nothing else stands on that
 * line, the text of the next line follows the word directly, so the common
 * two-line hint reads "Hinweis: the text" rather than a word alone on a line.
 */
function visitHint(plan: Plan, quote: SyntaxNode): void {
    const { source } = plan;
    const mark = quote.firstChild;
    const paragraph = mark?.nextSibling ?? null;
    const marker = paragraph?.firstChild ?? null;
    if (mark?.name !== "QuoteMark" || paragraph?.name !== "Paragraph" || marker?.name !== "Link") {
        return;
    }
    const kind = marker.from === paragraph.from ? HINT_MARKER.exec(plan.slice(marker)) : null;
    if (kind?.[1] === undefined) {
        return;
    }

    plan.replace(mark.from, marker.to, `${HINT_WORDS.get(kind[1].toUpperCase()) ?? DEFAULT_HINT}:`);

    const lineEnd = Math.min(lineEndAt(source, marker.to), paragraph.to);
    if (source.slice(marker.to, lineEnd).trim() !== "" || lineEnd >= paragraph.to) {
        return;
    }
    // The text starts on the next line: skip that line's quote markers.
    const nextLineEnd = Math.min(lineEndAt(source, lineEnd + 1), paragraph.to);
    let textStart = lineEnd + 1;
    for (const child of paragraph.getChildren("QuoteMark")) {
        if (child.from >= textStart && child.from < nextLineEnd && source.slice(textStart, child.from).trim() === "") {
            textStart = source[child.to] === " " ? child.to + 1 : child.to;
        }
    }
    plan.replace(marker.to, textStart, " ");
}

function visitFencedCode(plan: Plan, node: SyntaxNode, listDepth: number): void {
    const { source } = plan;
    const open = node.firstChild;
    if (open?.name !== "CodeMark") {
        visitChildren(plan, node, listDepth);
        return;
    }
    const last = node.lastChild;
    const close = last?.name === "CodeMark" && last.from > open.from ? last : null;
    const openLineEnd = lineEndAt(source, open.to);
    const closeLineStart = close === null ? -1 : lineStartAt(source, close.from);

    if (openLineEnd >= node.to || (close !== null && closeLineStart - 1 <= openLineEnd)) {
        // A fence with no line of code in it leaves an empty line.
        plan.replace(node.from, node.to, "");
        return;
    }

    // The opening line goes with its line break. Container markup in front of
    // it goes too — the first line of code brings its own — but not a list
    // marker, which stands on this line only.
    const openLineStart = lineStartAt(source, open.from);
    const onlyPrefix = LINE_PREFIX.test(source.slice(openLineStart, open.from));
    plan.replace(onlyPrefix ? openLineStart : open.from, openLineEnd + 1, "");
    if (close !== null) {
        plan.replace(closeLineStart - 1, close.to, "");
    }

    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
        if (child.name === "QuoteMark") {
            visitQuoteMark(plan, child);
        } else if (child.name === "CodeText") {
            // Every line that holds code is indented; empty lines stay empty.
            let position = child.from;
            while (position < child.to) {
                if (source[position] !== "\n") {
                    plan.replace(position, position, CODE_INDENT);
                }
                const lineBreak = source.indexOf("\n", position);
                if (lineBreak === -1 || lineBreak >= child.to) {
                    break;
                }
                position = lineBreak + 1;
            }
        }
    }
}

function visitTable(plan: Plan, node: SyntaxNode, listDepth: number): void {
    for (let row = node.firstChild; row !== null; row = row.nextSibling) {
        if (row.name === "TableDelimiter") {
            // The rule under the header is markup only.
            plan.replace(Math.max(node.from, lineStartAt(plan.source, row.from) - 1), row.to, "");
            continue;
        }
        if (row.name !== "TableHeader" && row.name !== "TableRow") {
            visit(plan, row, listDepth);
            continue;
        }
        const cells = childrenOf(row);
        cells.forEach((cell, index) => {
            if (cell.name !== "TableDelimiter") {
                visit(plan, cell, listDepth);
                return;
            }
            const previous = cells[index - 1];
            const next = cells[index + 1];
            // A pipe takes the blanks around it along. The outer pipes of a
            // row vanish, each inner one becomes a tab.
            const from = previous?.name === "TableCell" ? previous.to : cell.from;
            const to = next === undefined ? cell.to : next.from;
            plan.replace(from, to, index === 0 || next === undefined ? "" : "\t");
        });
    }
}

function visitFootnoteDefinition(plan: Plan, node: SyntaxNode, listDepth: number): void {
    const { source } = plan;
    const label = node.firstChild;
    if (label?.name !== "FootnoteLabel") {
        visitChildren(plan, node, listDepth);
        return;
    }
    const lineStart = lineStartAt(source, node.from);
    const lineEnd = lineEndAt(source, node.to);
    plan.definitions.push({
        label: normalizeLabel(source.slice(label.from + 2, label.to - 2)),
        from: LINE_PREFIX.test(source.slice(lineStart, node.from)) ? lineStart : node.from,
        to: lineEnd < source.length ? lineEnd + 1 : lineEnd,
        contentFrom: skipBlanks(source, label.to, node.to),
        contentTo: node.to,
    });
    visitChildren(plan, node, listDepth);
}

function visit(plan: Plan, node: SyntaxNode, listDepth: number): void {
    if (plan.depth >= MAX_DEPTH) {
        return;
    }
    plan.depth++;
    visitNode(plan, node, listDepth);
    plan.depth--;
}

function visitNode(plan: Plan, node: SyntaxNode, listDepth: number): void {
    const { name } = node;

    if (name.endsWith("Heading", name.length - 1)) {
        // ATXHeading1 to ATXHeading6, SetextHeading1 and SetextHeading2.
        visitHeading(plan, node, Number(name[name.length - 1]), listDepth);
        return;
    }

    switch (name) {
        case "EmphasisMark":
        case "StrikethroughMark":
        case "HighlightMark":
            plan.hide(node);
            return;
        case "InlineCode": {
            const open = node.firstChild;
            const close = node.lastChild;
            if (open !== null && close !== null && open.name === "CodeMark" && close.from > open.from) {
                plan.hide(open);
                plan.hide(close);
                plan.verbatim.push({ from: open.to, to: close.from });
            }
            return;
        }
        case "Link":
            visitLink(plan, node, listDepth);
            return;
        case "Image":
            visitImage(plan, node, listDepth);
            return;
        case "Autolink": {
            for (const mark of node.getChildren("LinkMark")) {
                plan.hide(mark);
            }
            visitChildren(plan, node, listDepth);
            return;
        }
        case "URL":
            plan.verbatim.push({ from: node.from, to: node.to });
            return;
        case "HardBreak":
            // A backslash at the end of a line is markup; trailing blanks are text.
            if (plan.source[node.from] === "\\") {
                plan.replace(node.from, node.from + 1, "");
            }
            return;
        case "Escape":
            plan.replace(node.from, node.from + 1, "");
            return;
        case "Entity": {
            const decoded = decodeEntity(plan.slice(node));
            if (decoded !== null) {
                plan.replace(node.from, node.to, decoded);
            }
            return;
        }
        case "BulletList":
        case "OrderedList":
            visitList(plan, node, listDepth);
            return;
        case "Blockquote":
            visitHint(plan, node);
            visitChildren(plan, node, listDepth);
            return;
        case "QuoteMark":
            visitQuoteMark(plan, node);
            return;
        case "FencedCode":
            visitFencedCode(plan, node, listDepth);
            return;
        case "Table":
            visitTable(plan, node, listDepth);
            return;
        case "HorizontalRule":
            plan.replace(node.from, node.to, RULE);
            return;
        case "FootnoteDefinition":
            visitFootnoteDefinition(plan, node, listDepth);
            return;
        case "FootnoteReference":
            plan.references.push({
                from: node.from,
                to: node.to,
                label: normalizeLabel(plan.source.slice(node.from + 2, node.to - 1)),
            });
            return;
        default:
            visitChildren(plan, node, listDepth);
    }
}

/**
 * Numbers the footnotes in the order the text first refers to them, then any
 * that nothing refers to. A reference to a note nobody defined is not a
 * footnote and stays as typed.
 */
function numberFootnotes(plan: Plan): Map<string, number> {
    const numbers = new Map<string, number>();
    const defined = new Set(plan.definitions.map((definition) => definition.label));

    for (const reference of [...plan.references].sort((a, b) => a.from - b.from)) {
        if (defined.has(reference.label) && !numbers.has(reference.label)) {
            numbers.set(reference.label, numbers.size + 1);
        }
    }
    for (const definition of plan.definitions) {
        if (!numbers.has(definition.label)) {
            numbers.set(definition.label, numbers.size + 1);
        }
    }
    for (const reference of plan.references) {
        const number = numbers.get(reference.label);
        if (number !== undefined) {
            plan.replace(reference.from, reference.to, `[${number}]`);
        }
    }
    return numbers;
}

/**
 * Puts the replacements in source order and drops any that lie inside another.
 *
 * A line that is hidden as a whole takes the markup on it along: the quote
 * marker in front of a code fence needs no bar when the fence line is gone.
 */
function settle(replacements: readonly Replacement[]): Replacement[] {
    const ordered = replacements
        .map((replacement, index) => ({ replacement, index }))
        .sort(
            (a, b) =>
                a.replacement.from - b.replacement.from ||
                Number(a.replacement.to > a.replacement.from) - Number(b.replacement.to > b.replacement.from) ||
                b.replacement.to - a.replacement.to ||
                a.index - b.index,
        );

    const settled: Replacement[] = [];
    let covered = 0;
    for (const { replacement } of ordered) {
        if (replacement.from < covered) {
            continue;
        }
        settled.push(replacement);
        covered = Math.max(covered, replacement.to);
    }
    return settled;
}

/** Writes plain text and records, piece by piece, what it was written from. */
class Writer {
    public readonly segments: PlainTextSegment[] = [];
    private readonly parts: string[] = [];
    private length = 0;
    private readonly capitals: Uint8Array | null;

    public constructor(
        private readonly source: string,
        private readonly replacements: readonly Replacement[],
        plan: Plan,
    ) {
        if (plan.capitals.length === 0) {
            this.capitals = null;
        } else {
            const mask = new Uint8Array(source.length);
            plan.capitals.forEach((range) => mask.fill(1, range.from, range.to));
            plan.verbatim.forEach((range) => mask.fill(0, range.from, range.to));
            this.capitals = mask;
        }
    }

    public get text(): string {
        return this.parts.join("");
    }

    public get written(): number {
        return this.length;
    }

    public get endsLine(): boolean {
        const last = this.parts[this.parts.length - 1];
        return last === undefined || last.endsWith("\n");
    }

    /** Plain text that stands for a piece of Markdown as a whole. */
    public mark(sourceFrom: number, sourceTo: number, text: string): void {
        if (sourceFrom === sourceTo && text === "") {
            return;
        }
        const shown = withoutAngleBrackets(text);
        this.push("mark", shown, sourceFrom, sourceTo);
    }

    /** A stretch of Markdown as it is, with its replacements applied. */
    public range(from: number, to: number): void {
        let position = from;
        for (let index = this.firstReplacementAt(from); index < this.replacements.length; index++) {
            const replacement = this.replacements[index];
            if (replacement === undefined || replacement.from >= to) {
                break;
            }
            if (replacement.to > to) {
                continue;
            }
            this.copy(position, replacement.from);
            this.mark(replacement.from, replacement.to, replacement.text);
            position = replacement.to;
        }
        this.copy(position, to);
    }

    private firstReplacementAt(position: number): number {
        let low = 0;
        let high = this.replacements.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            const replacement = this.replacements[middle];
            if (replacement !== undefined && replacement.from < position) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        return low;
    }

    private copy(from: number, to: number): void {
        if (from >= to) {
            return;
        }
        const slice = this.source.slice(from, to);
        const capitals = this.capitals;
        if (!capitals?.subarray(from, to).includes(1)) {
            this.push("text", withoutAngleBrackets(slice), from, to);
            return;
        }

        // Capitals are taken one code point at a time: a capital can be longer
        // than its letter ("ß" becomes "SS"), and then it is no longer a
        // character-for-character copy.
        let position = from;
        for (const character of slice) {
            const end = position + character.length;
            const capital = capitals[position] === 1 ? character.toUpperCase() : character;
            if (capital.length === character.length) {
                this.push("text", withoutAngleBrackets(capital), position, end);
            } else {
                this.push("mark", capital, position, end);
            }
            position = end;
        }
    }

    private push(kind: PlainTextSegmentKind, text: string, sourceFrom: number, sourceTo: number): void {
        const plainFrom = this.length;
        this.parts.push(text);
        this.length += text.length;

        const previous = this.segments[this.segments.length - 1];
        if (
            kind === "text" &&
            previous?.kind === "text" &&
            previous.plainTo === plainFrom &&
            previous.sourceTo === sourceFrom
        ) {
            this.segments[this.segments.length - 1] = { ...previous, plainTo: this.length, sourceTo };
            return;
        }
        this.segments.push({ kind, plainFrom, plainTo: this.length, sourceFrom, sourceTo });
    }
}

/**
 * Derives the plain text of a Markdown document.
 *
 * Every input has a plain text; nothing is rejected. Markdown the rules above do
 * not name — raw HTML, a link reference definition — is carried over as typed.
 * So is what no person writes and a careless or hostile source might: markup
 * nested deeper than MAX_DEPTH, and reference links once their addresses have
 * added more than their allowance.
 */
export function projectMarkdown(markdown: string): PlainTextProjection {
    const document = markdownParser.parse(markdown).topNode;
    const plan = new Plan(markdown);

    collectLinkTargets(plan, document);
    visitChildren(plan, document, 0);
    const numbers = numberFootnotes(plan);

    const writer = new Writer(markdown, settle(plan.replacements), plan);

    // The text, without the lines that define footnotes.
    let position = 0;
    for (const definition of plan.definitions) {
        writer.range(position, definition.from);
        position = definition.to;
    }
    writer.range(position, markdown.length);

    // The footnotes, in the order of their numbers.
    const notes = plan.definitions
        .map((definition, index) => ({ definition, index, number: numbers.get(definition.label) ?? 0 }))
        .sort((a, b) => a.number - b.number || a.index - b.index);

    const footnotesFrom = writer.written;
    notes.forEach(({ definition, number }, index) => {
        if (!writer.endsLine) {
            writer.mark(definition.from, definition.from, "\n");
        }
        writer.mark(definition.from, definition.contentFrom, `[${number}] `);
        writer.range(definition.contentFrom, definition.contentTo);
        // The line break behind a definition separates it from the next note,
        // and is markup behind the last one.
        if (index < notes.length - 1) {
            writer.mark(definition.contentTo, definition.to, "\n");
        } else {
            writer.mark(definition.contentTo, definition.to, "");
        }
    });

    return {
        text: writer.text,
        segments: writer.segments,
        blocks: childrenOf(document).map((block) => ({ from: block.from, to: block.to })),
        footnotesFrom,
    };
}

/** The plain text of a Markdown document, when the positions are not needed. */
export function toPlainText(markdown: string): string {
    return projectMarkdown(markdown).text;
}

function clamp(value: number, low: number, high: number): number {
    return Math.min(Math.max(value, low), high);
}

/**
 * The index of the first segment that ends at or behind a plain text position.
 *
 * Found by bisection: the segments cover the plain text in order, and a long
 * text has a great many of them.
 */
function firstSegmentEnding(segments: readonly PlainTextSegment[], plainOffset: number, behind: boolean): number {
    let low = 0;
    let high = segments.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        const end = segments[middle]?.plainTo ?? 0;
        if (behind ? end > plainOffset : end >= plainOffset) {
            high = middle;
        } else {
            low = middle + 1;
        }
    }
    return low;
}

/**
 * The index of the segment a plain text position belongs to: the one it lies
 * in, or the one that starts there when it lies on the seam between two. Marks
 * that show nothing are passed over. At the end of the text it is the number of
 * segments.
 */
export function segmentIndexAt(projection: PlainTextProjection, plainOffset: number): number {
    return firstSegmentEnding(projection.segments, plainOffset, true);
}

/**
 * The Markdown position that belongs to a position in the plain text.
 *
 * Inside copied text the answer is exact. Inside a mark — halfway through a
 * bullet, say — there is no such position, and the answer is the start or the
 * end of the Markdown the mark stands for, by `bias`.
 */
export function sourceOffsetAt(projection: PlainTextProjection, plainOffset: number, bias: OffsetBias): number {
    const { segments } = projection;
    const offset = clamp(plainOffset, 0, projection.text.length);

    const right = segments[firstSegmentEnding(segments, offset, true)];
    if (right !== undefined && right.plainFrom < offset) {
        if (right.kind === "text") {
            return right.sourceFrom + (offset - right.plainFrom);
        }
        return bias === "before" ? right.sourceFrom : right.sourceTo;
    }

    // On a seam. Marks that show nothing may sit on it: "before" is in front of
    // them, behind the text that ends here, and "after" is behind them.
    if (bias === "after") {
        return right?.sourceFrom ?? segments[segments.length - 1]?.sourceTo ?? 0;
    }
    const left = segments[firstSegmentEnding(segments, offset, false)];
    return left !== undefined && left.plainFrom < offset ? left.sourceTo : (segments[0]?.sourceFrom ?? 0);
}

/**
 * The plain text position that belongs to a position in the Markdown.
 *
 * Inside markup that shows as a mark, the answer is the start or the end of that
 * mark, by `bias`.
 */
export function plainOffsetAt(projection: PlainTextProjection, sourceOffset: number, bias: OffsetBias): number {
    const { segments } = projection;
    let left: PlainTextSegment | undefined;
    let right: PlainTextSegment | undefined;
    let first: number | undefined;
    let last: number | undefined;

    for (const segment of segments) {
        if (segment.sourceFrom < sourceOffset && sourceOffset < segment.sourceTo) {
            if (segment.kind === "text") {
                return segment.plainFrom + (sourceOffset - segment.sourceFrom);
            }
            return bias === "before" ? segment.plainFrom : segment.plainTo;
        }
        if (segment.sourceFrom < sourceOffset && segment.sourceTo === sourceOffset) {
            left = segment;
        }
        if (segment.sourceFrom === sourceOffset && segment.sourceTo > sourceOffset) {
            right = segment;
        }
        if (segment.sourceFrom === sourceOffset) {
            first = Math.min(first ?? segment.plainFrom, segment.plainFrom);
        }
        if (segment.sourceTo === sourceOffset) {
            last = Math.max(last ?? segment.plainTo, segment.plainTo);
        }
    }

    if (bias === "before") {
        return left?.plainTo ?? first ?? (sourceOffset <= 0 ? 0 : projection.text.length);
    }
    return right?.plainFrom ?? last ?? (sourceOffset <= 0 ? 0 : projection.text.length);
}
