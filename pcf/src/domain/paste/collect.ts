/**
 * Reads the parsed clipboard document into blocks and runs.
 *
 * This is the part of the conversion that looks at elements — at the records
 * `paste/nodes` read them into, never at the document itself — and it looks at
 * very little of them: the element name, a handful of attributes, and the
 * style declarations for weight, slant, a line through the text, the position
 * of text on its line, alignment, what is hidden, and the marks Word puts on
 * the paragraphs of a list. Of a class, only the language of a code block is
 * taken, and of that only letters, digits and a few signs. An event handler,
 * an `id`, a `srcdoc`, any other style — none of it is read, so none of it can
 * come out the other end.
 *
 * Addresses are the one thing taken from attributes into the result, and each
 * goes through the URL check first.
 */
import { checkUrl } from "../urlPolicy";
import type { UrlPolicy } from "../urlPolicy";

import {
    elementsIn,
    firstBelow,
    firstElementIn,
    isDropped,
    isHidden,
    isShown,
    plainText,
    queueParts,
    readStyle,
    withoutControls,
} from "./dom";
import type { Style } from "./dom";
import { HEADING_LEVELS, LISTS, PREFORMATTED, isBlockLevel } from "./elements";
import { normalizeInline, splitAtBlankLines } from "./inline";
import { NO_MARKS, append } from "./model";
import type { Alignment, Block, Inline, ListItem, Marks } from "./model";
import { attributeOf, countNodes, partsOf } from "./nodes";
import type { PastedElement, PastedNode } from "./nodes";
import { MAX_SCRIPT_LEVELS, scriptOf, withScript } from "./scripts";
import type { Script } from "./scripts";
import { nestWordList, readWordListMarker } from "./wordLists";
import type { WordListEntry } from "./wordLists";

/**
 * Markup nested deeper than this is no longer read for what it is, only for
 * the text in it. Real documents stay far below it — a browser's own parser
 * gives up at 512 — and without a bound a document built for the purpose could
 * exhaust the stack.
 */
export const MAX_DEPTH = 256;

/**
 * Quotes and lists are written at most this many levels deep, counted
 * together. What is nested deeper is read as content of the innermost level
 * that is still written. Every level puts its marker in front of every line,
 * so without a bound a few bytes of nesting could multiply the size of
 * everything they enclose.
 */
export const MAX_NESTING = 16;

const BOLD = new Set(["b", "strong"]);
const ITALIC = new Set(["i", "em"]);
const STRIKE = new Set(["s", "strike", "del"]);
const CODE = new Set(["code", "kbd", "samp", "tt"]);

/** Soft hyphen, zero-width space, byte order mark: in the text, and never seen. */
const INVISIBLE = /[\u00ad\u200b\ufeff]/g;
/**
 * What a browser collapses into one space — and the no-break space with it.
 * Word and Outlook use that one for indentation, after list markers and to fill
 * empty paragraphs, far more often than anybody types it on purpose.
 */
const WHITESPACE = /[ \t\n\r\f\u00a0]+/g;

function cleanText(text: string): string {
    return withoutControls(text).replace(INVISIBLE, "").replace(WHITESPACE, " ");
}

/** True for bold, false for explicitly not bold, null when the value says neither. */
function boldFromWeight(weight: string): boolean | null {
    if (weight === "bold" || weight === "bolder") {
        return true;
    }
    if (weight === "normal" || weight === "lighter") {
        return false;
    }
    return /^\d+$/.test(weight) ? Number(weight) >= 600 : null;
}

/**
 * The formatting inside an element: what it inherits, changed by what the
 * element is and by what its style says.
 *
 * The style has the last word. Office writes most formatting as styles on
 * spans, and `<b style="font-weight:normal">` — which some editors wrap whole
 * documents in — is not bold.
 */
function marksInside(element: PastedElement, style: Style, inherited: Marks): Marks {
    const name = element.name;
    let { link, strike, bold, italic, code } = inherited;

    if (name === "a") {
        const decision = checkUrl(attributeOf(element, "href") ?? "", "link");
        if (decision.allowed) {
            link = decision.url;
        }
    }
    bold = bold || BOLD.has(name);
    italic = italic || ITALIC.has(name);
    strike = strike || STRIKE.has(name);
    code = code || CODE.has(name);

    bold = boldFromWeight(style.get("font-weight") ?? "") ?? bold;
    const slant = style.get("font-style");
    if (slant === "italic" || slant === "oblique") {
        italic = true;
    } else if (slant === "normal") {
        italic = false;
    }
    // A line through text cannot be taken back by a nested element, so there is
    // no counterpart to "normal" here.
    const decoration = `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`;
    strike = strike || decoration.includes("line-through");

    return { link, strike, bold, italic, code };
}

/**
 * The checkbox a task item starts with, however deep the first text is wrapped
 * — up to as many elements below the item as markup is read for what it is.
 */
function leadingCheckbox(item: PastedElement, depth = 0): PastedElement | null {
    if (depth > MAX_DEPTH) {
        return null;
    }
    for (const part of partsOf(item)) {
        if (part.kind === "text" && part.text.trim() === "") {
            continue;
        }
        if (part.kind !== "element") {
            return null;
        }
        if (part.name === "input") {
            return attributeOf(part, "type")?.toLowerCase() === "checkbox" ? part : null;
        }
        return ["p", "label", "span", "div"].includes(part.name) ? leadingCheckbox(part, depth + 1) : null;
    }
    return null;
}

function listStart(list: PastedElement): number {
    const start = Number.parseInt(attributeOf(list, "start") ?? "1", 10);
    // Nine digits is as far as a list number goes in Markdown.
    return start >= 0 && start <= 999999999 ? start : 1;
}

function languageOf(preformatted: PastedElement): string {
    const code = firstBelow(preformatted, (element) => element.name === "code");
    const classes = `${attributeOf(preformatted, "class") ?? ""} ${
        code === null ? "" : (attributeOf(code, "class") ?? "")
    }`;
    return /(?:^|\s)lang(?:uage)?-([A-Za-z0-9_+#.-]+)/.exec(classes)?.[1] ?? "";
}

/**
 * The rows of a table, head first and foot last, as HTML lays them out wherever
 * they are written. The parser has put every row into a section by now, so
 * there is no row directly under the table to look for.
 */
function tableRows(table: PastedElement): PastedElement[] {
    const sections = new Map<string, PastedElement[]>([
        ["thead", []],
        ["tbody", []],
        ["tfoot", []],
    ]);
    for (const section of elementsIn(table).filter(isShown)) {
        const rows = sections.get(section.name);
        if (rows !== undefined) {
            append(
                rows,
                elementsIn(section).filter((row) => row.name === "tr" && isShown(row))
            );
        }
    }
    return Array.from(sections.values()).flat();
}

/**
 * The widest table that is still written as one. Wider than this it is no
 * table anybody reads, and `colspan` lets a few bytes of markup claim any
 * width they like — so beyond it the cells are read as ordinary content.
 */
export const MAX_TABLE_COLUMNS = 100;

function spanOf(cell: PastedElement, attribute: string): number {
    const span = Number.parseInt(attributeOf(cell, attribute) ?? "1", 10);
    return span >= 1 && span <= 100 ? span : 1;
}

/**
 * Puts the cells of one row into their columns. A cell spanning several
 * columns leaves the further ones empty; one spanning several rows keeps its
 * column empty in the rows below, which `carried` remembers from row to row.
 *
 * Every column that is left empty counts as a node that is read, as it is
 * found: one cell across a hundred columns and a hundred rows is a few bytes of
 * markup and ten thousand columns to go through.
 *
 * Stops once the row is wider than a table may be. The caller gives the table
 * up then, and the rest of the row is of no interest.
 *
 * @throws TooManyNodes when the conversion has read as many nodes as it may.
 */
function layOutRow(table: PastedElement, cells: readonly PastedElement[], carried: number[]): (PastedElement | null)[] {
    const row: (PastedElement | null)[] = [];
    const waiting = [...cells];
    const leaveEmpty = (): void => {
        countNodes(table, 1);
        row.push(null);
    };
    // The last column a cell from a row above still reaches down into. It stays the
    // last: below, `carried` is only changed in columns that have been passed.
    const lastCarried = carried.reduce((last, left, column) => (left > 0 ? column : last), -1);

    for (let column = 0; waiting.length > 0 || column <= lastCarried; column += 1) {
        if (row.length > MAX_TABLE_COLUMNS) {
            break;
        }
        const left = carried[column] ?? 0;
        if (left > 0) {
            carried[column] = left - 1;
            leaveEmpty();
            continue;
        }
        const cell = waiting.shift();
        if (cell === undefined) {
            leaveEmpty();
            continue;
        }
        const columns = spanOf(cell, "colspan");
        const further = spanOf(cell, "rowspan") - 1;
        row.push(cell);
        carried[column] = further;
        for (let extra = 1; extra < columns; extra += 1) {
            column += 1;
            leaveEmpty();
            carried[column] = further;
        }
    }
    return row;
}

function alignmentOf(element: PastedElement): Alignment {
    const value = readStyle(element).get("text-align") ?? (attributeOf(element, "align") ?? "").toLowerCase();
    return value === "left" || value === "center" || value === "right" ? value : null;
}

/**
 * How a cell is aligned: by itself, or by the first element in it. Word aligns
 * the paragraph inside the cell and leaves the cell alone.
 */
function cellAlignment(cell: PastedElement): Alignment {
    const first = firstElementIn(cell);
    return alignmentOf(cell) ?? (first === null ? null : alignmentOf(first));
}

type Collected = Block | { readonly kind: "word-list"; readonly entries: WordListEntry[] };

class Collector {
    private readonly blocks: Collected[] = [];
    private inline: Inline[] = [];

    /**
     * @param flat True where only a single line can be written — a heading, a
     *   table cell. Blocks inside are read as text with a space between them.
     * @param skipped An element to leave out: the marker of a Word list item.
     * @param nesting How many quotes and lists enclose what is collected here.
     * @param raised How many raised or lowered elements enclose it.
     */
    public constructor(
        private readonly policy: UrlPolicy,
        private readonly flat: boolean,
        private readonly skipped: PastedElement | null,
        private readonly nesting: number,
        private readonly raised = 0
    ) {}

    /** Reads what stands inside an element. */
    public inside(container: PastedElement, marks: Marks, depth: number): void {
        if (depth > MAX_DEPTH) {
            this.textBelow(container, marks);
            return;
        }
        partsOf(container).forEach((part) => this.node(part, marks, depth));
    }

    public node(node: PastedNode, inherited: Marks, depth: number): void {
        if (node.kind === "text") {
            this.text(node.text, inherited);
            return;
        }
        if (node.kind !== "element" || node === this.skipped) {
            return;
        }
        const element = node;
        const name = element.name;
        const style = readStyle(element);
        if (isDropped(name) || isHidden(element, style)) {
            return;
        }

        if (name === "img") {
            this.image(element, inherited);
            return;
        }
        if (name === "br") {
            if (this.flat) {
                this.gap();
            } else {
                this.inline.push({ kind: "break", marks: inherited });
            }
            return;
        }

        const marks = marksInside(element, style, inherited);
        if (!isBlockLevel(name)) {
            const script = this.raised < MAX_SCRIPT_LEVELS ? scriptOf(name, style) : null;
            if (script === null) {
                this.inside(element, marks, depth + 1);
            } else {
                this.script(element, script, marks, depth);
            }
            return;
        }
        if (this.flat) {
            this.gap();
            this.inside(element, marks, depth + 1);
            this.gap();
            return;
        }

        this.flush();
        this.block(element, style, marks, depth);
        this.flush();
    }

    /** The collected blocks, Word's list paragraphs turned into lists. */
    public finish(): Block[] {
        this.flush();
        return this.blocks.flatMap((block) => (block.kind === "word-list" ? nestWordList(block.entries) : [block]));
    }

    /** The collected runs, for a collector that was told to read everything as one line. */
    public line(): Inline[] {
        return this.inline;
    }

    private block(element: PastedElement, style: Style, marks: Marks, depth: number): void {
        const name = element.name;
        const level = HEADING_LEVELS.get(name);

        if (name === "hr") {
            this.blocks.push({ kind: "rule" });
        } else if (level !== undefined) {
            // A heading is bold as it is; saying so again only adds asterisks.
            const content = normalizeInline(
                this.flatRuns(element, marks, depth).map((run) => ({ ...run, marks: { ...run.marks, bold: false } }))
            );
            if (content.length > 0) {
                this.blocks.push({ kind: "heading", level, content });
            }
        } else if (PREFORMATTED.has(name)) {
            const text = plainText(element)
                .replace(/\r\n?/g, "\n")
                .replace(/\u00a0/g, " ")
                // Blank lines in front and whitespace at the end are not code. The end
                // is trimmed by the string itself: a pattern for it would look for the
                // end behind every run of spaces, which takes the square of the length.
                .replace(/^(?:[ \t]*\n)+/, "")
                .trimEnd();
            if (text !== "") {
                this.blocks.push({ kind: "code", text, language: languageOf(element) });
            }
        } else if (this.nesting >= MAX_NESTING && (name === "blockquote" || LISTS.has(name))) {
            // One level too deep: its content stands in the level around it.
            this.inside(element, marks, depth + 1);
        } else if (name === "blockquote") {
            const blocks = this.nested(element, marks, depth, this.nesting + 1);
            if (blocks.length > 0) {
                this.blocks.push({ kind: "quote", blocks });
            }
        } else if (LISTS.has(name)) {
            this.list(element, marks, depth);
        } else if (name === "table") {
            if (!this.table(element, marks, depth)) {
                this.inside(element, marks, depth + 1);
            }
        } else if (name !== "p" || !this.wordListItem(element, style, marks, depth)) {
            this.inside(element, marks, depth + 1);
        }
    }

    private text(written: string, marks: Marks): void {
        const text = cleanText(written);
        if (text !== "") {
            this.inline.push({ kind: "text", text, marks });
        }
    }

    private gap(): void {
        this.inline.push({ kind: "text", text: " ", marks: NO_MARKS });
    }

    private image(element: PastedElement, marks: Marks): void {
        const alt = cleanText(attributeOf(element, "alt") ?? "");
        const decision = checkUrl(attributeOf(element, "src") ?? "", "image", this.policy);
        if (decision.allowed) {
            this.inline.push({ kind: "image", alt: alt.trim(), url: decision.url, marks });
        } else {
            // What the image would have shown is lost; what it was is not.
            this.text(alt, marks);
        }
    }

    private flush(): void {
        for (const content of splitAtBlankLines(normalizeInline(this.inline))) {
            this.blocks.push({ kind: "paragraph", content });
        }
        this.inline = [];
    }

    /**
     * Reads what lies deeper than `MAX_DEPTH`: the text of it, word after word,
     * without the formatting and the structure it stands in. The nodes still to
     * be read are kept in a list rather than read by recursion, so here depth
     * costs nothing.
     */
    private textBelow(container: PastedElement, marks: Marks): void {
        /** A raised or lowered element that is being read, and the line its runs go to when it ends. */
        interface Raised {
            readonly script: Script;
            readonly around: Inline[];
        }
        /**
         * What is still to be read, the next on top. Null stands for the end of
         * a block: a gap between the words on either side. A raised element
         * stands below its content, as its own end.
         */
        const waiting: (PastedNode | Raised | null)[] = [];
        let raised = this.raised;

        queueParts(waiting, container);
        for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
            if (next === null) {
                this.gap();
            } else if (!("kind" in next)) {
                const inside = this.inline;
                this.inline = next.around;
                append(this.inline, withScript(inside, next.script));
                raised -= 1;
            } else if (next.kind === "text") {
                this.text(next.text, marks);
            } else if (next.kind === "element" && next !== this.skipped && isShown(next)) {
                const element = next;
                const name = element.name;
                if (name === "img") {
                    this.image(element, marks);
                } else if (name === "br") {
                    this.gap();
                } else {
                    const script = raised < MAX_SCRIPT_LEVELS ? scriptOf(name, readStyle(element)) : null;
                    if (script !== null) {
                        waiting.push({ script, around: this.inline });
                        this.inline = [];
                        raised += 1;
                    } else if (isBlockLevel(name)) {
                        this.gap();
                        waiting.push(null);
                    }
                    queueParts(waiting, element);
                }
            }
        }
    }

    /** Reads a raised or lowered element. It is a single line by nature; blocks inside it are read as text. */
    private script(element: PastedElement, script: Script, marks: Marks, depth: number): void {
        const collector = new Collector(this.policy, true, this.skipped, this.nesting, this.raised + 1);
        collector.inside(element, marks, depth + 1);
        append(this.inline, withScript(collector.line(), script));
    }

    /** The blocks inside an element, collected on their own. */
    private nested(
        element: PastedElement,
        marks: Marks,
        depth: number,
        nesting: number,
        skipped: PastedElement | null = null
    ): Block[] {
        const collector = new Collector(this.policy, false, skipped, nesting);
        collector.inside(element, marks, depth + 1);
        return collector.finish();
    }

    /** Everything inside an element as the runs of a single line. */
    private flatRuns(element: PastedElement, marks: Marks, depth: number): Inline[] {
        const collector = new Collector(this.policy, true, null, this.nesting);
        collector.inside(element, marks, depth + 1);
        return collector.line();
    }

    private list(element: PastedElement, marks: Marks, depth: number): void {
        const items: ListItem[] = [];

        partsOf(element).forEach((part) => {
            const collector = new Collector(this.policy, false, null, this.nesting + 1);
            collector.node(part, marks, depth + 1);
            const blocks = collector.finish();
            if (blocks.length === 0) {
                return;
            }

            const item = part.kind === "element" ? part : null;
            const previous = items[items.length - 1];
            if (item !== null && LISTS.has(item.name) && previous !== undefined) {
                // A list written next to an item instead of inside it — invalid, and
                // what older editors produce for nesting. It belongs to the item before.
                append(previous.blocks, blocks);
                return;
            }
            const checkbox = item?.name === "li" ? leadingCheckbox(item) : null;
            items.push({ checked: checkbox === null ? null : attributeOf(checkbox, "checked") !== null, blocks });
        });

        if (items.length > 0) {
            const ordered = element.name === "ol";
            this.blocks.push({ kind: "list", ordered, start: ordered ? listStart(element) : 1, items });
        }
    }

    /**
     * Reads a table. Returns false for one that is no table in the sense of
     * Markdown — a single column, more columns than `MAX_TABLE_COLUMNS`, or
     * tables inside tables, which is how mail is laid out — so the caller reads
     * its cells as ordinary content instead.
     */
    private table(element: PastedElement, marks: Marks, depth: number): boolean {
        const carried: number[] = [];
        const grid = tableRows(element)
            .map((row) =>
                elementsIn(row).filter((cell) => (cell.name === "td" || cell.name === "th") && isShown(cell))
            )
            .filter((cells) => cells.length > 0)
            .map((cells) => layOutRow(element, cells, carried));
        const width = grid.reduce((widest, row) => Math.max(widest, row.length), 0);
        if (width < 2 || width > MAX_TABLE_COLUMNS || firstBelow(element, (inner) => inner.name === "table") !== null) {
            return false;
        }
        // Every row is written with every column. What it is shorter is filled up, and
        // counts like the columns that were left empty in it.
        countNodes(
            element,
            grid.reduce((missing, row) => missing + width - row.length, 0)
        );

        const columns = Array.from({ length: width }, (_, column) => column);
        const rows = grid.map((row, rowIndex) =>
            columns.map((column) => {
                const cell = row[column];
                if (cell === undefined || cell === null) {
                    return [];
                }
                const runs = this.flatCell(cell, marks, depth);
                // The header row is set apart by the table itself.
                return normalizeInline(
                    rowIndex === 0 ? runs.map((run) => ({ ...run, marks: { ...run.marks, bold: false } })) : runs
                );
            })
        );
        // The caption is text of its own, in front of the table — also in front of
        // one that is not written because all its cells are empty.
        for (const caption of elementsIn(element).filter((child) => child.name === "caption" && isShown(child))) {
            this.inside(caption, marks, depth + 1);
            this.flush();
        }
        if (rows.every((row) => row.every((cell) => cell.length === 0))) {
            return true;
        }
        const align = columns.map(
            (column) =>
                grid
                    .map((row) => row[column])
                    .map((cell) => (cell === undefined || cell === null ? null : cellAlignment(cell)))
                    .find((alignment) => alignment !== null) ?? null
        );
        this.blocks.push({ kind: "table", align, rows });
        return true;
    }

    /** A cell as one line, its own formatting included. */
    private flatCell(cell: PastedElement, marks: Marks, depth: number): Inline[] {
        const collector = new Collector(this.policy, true, null, this.nesting);
        collector.node(cell, marks, depth + 1);
        return collector.line();
    }

    /** Reads a paragraph as an item of a Word list. Returns false when it is none. */
    private wordListItem(element: PastedElement, style: Style, marks: Marks, depth: number): boolean {
        const marker = readWordListMarker(element, style);
        // As many levels as there is room for. With none left the paragraph is an
        // ordinary one, and its number or bullet is text.
        const room = MAX_NESTING - this.nesting;
        if (marker === null || room < 1) {
            return false;
        }
        const level = Math.min(Math.max(marker.level, 1), room);
        const blocks = this.nested(element, marks, depth, this.nesting + level, marker.element);
        if (blocks.length > 0) {
            const last = this.blocks[this.blocks.length - 1];
            if (last?.kind === "word-list") {
                last.entries.push({ ...marker, level, blocks });
            } else {
                this.blocks.push({ kind: "word-list", entries: [{ ...marker, level, blocks }] });
            }
        }
        return true;
    }
}

/** Reads everything below `root` into blocks. */
export function collectBlocks(root: PastedElement, policy: UrlPolicy): Block[] {
    const collector = new Collector(policy, false, null, 0);
    collector.inside(root, NO_MARKS, 0);
    return collector.finish();
}
