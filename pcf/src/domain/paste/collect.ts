/**
 * Reads the parsed clipboard document into blocks and runs.
 *
 * This is the only part of the conversion that looks at elements, and it looks
 * at very little of them: the element name, a handful of attributes, a handful
 * of style declarations. An event handler, an `id`, a class, a `srcdoc`, a
 * style that is not about weight, slant or strike-through — none of it is read,
 * so none of it can come out the other end.
 *
 * Addresses are the one thing taken from attributes into the result, and each
 * goes through the URL check first.
 */
import { checkUrl } from "../urlPolicy";
import type { UrlPolicy } from "../urlPolicy";

import { ELEMENT_NODE, TEXT_NODE, childElements, isDropped, isHidden, isShown, plainText, readStyle } from "./dom";
import type { Style } from "./dom";
import { normalizeInline, splitAtBlankLines } from "./inline";
import { NO_MARKS, append } from "./model";
import type { Alignment, Block, Inline, ListItem, Marks } from "./model";
import { nestWordList, readWordListMarker } from "./wordLists";
import type { WordListEntry } from "./wordLists";

/**
 * Markup nested deeper than this is not read. Real documents stay far below it
 * — a browser's own parser gives up at 512 — and without a bound a document
 * built for the purpose could exhaust the stack.
 */
export const MAX_DEPTH = 256;

/**
 * A map, not an object literal: element names come from the pasted document,
 * and `<constructor>` must not find anything here.
 */
const HEADING_LEVELS: ReadonlyMap<string, number> = new Map([
    ["h1", 1],
    ["h2", 2],
    ["h3", 3],
    ["h4", 4],
    ["h5", 5],
    ["h6", 6],
]);
const PREFORMATTED = new Set(["pre", "xmp", "listing", "plaintext"]);
const LISTS = new Set(["ul", "ol", "menu", "dir"]);

/** Elements that end the paragraph before them and start a new one after them. */
const CONTAINERS = new Set([
    "address", "article", "aside", "body", "caption", "center", "dd", "details", "dialog", "div",
    "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "header", "hgroup", "html",
    "legend", "li", "main", "nav", "p", "search", "section", "summary", "tbody", "td", "tfoot", "th",
    "thead", "tr",
]);

const BOLD = new Set(["b", "strong"]);
const ITALIC = new Set(["i", "em"]);
const STRIKE = new Set(["s", "strike", "del"]);
const CODE = new Set(["code", "kbd", "samp", "tt"]);

/** Zero-width space, soft hyphen, byte order mark: in the text, and never seen. */
const INVISIBLE = /[\u00ad\u200b\ufeff]/g;
/**
 * What a browser collapses into one space — and the no-break space with it.
 * Word and Outlook use that one for indentation, after list markers and to fill
 * empty paragraphs, far more often than anybody types it on purpose.
 */
const WHITESPACE = /[ \t\n\r\f\u00a0]+/g;

function cleanText(text: string): string {
    return text.replace(INVISIBLE, "").replace(WHITESPACE, " ");
}

function isBlockLevel(name: string): boolean {
    return (
        CONTAINERS.has(name) ||
        LISTS.has(name) ||
        PREFORMATTED.has(name) ||
        HEADING_LEVELS.has(name) ||
        name === "blockquote" ||
        name === "table" ||
        name === "hr"
    );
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
function marksInside(element: Element, style: Style, inherited: Marks): Marks {
    const name = element.localName;
    let { link, strike, bold, italic, code } = inherited;

    if (name === "a") {
        const decision = checkUrl(element.getAttribute("href") ?? "", "link");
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
 * — as far down as content is read at all.
 */
function leadingCheckbox(item: Element, depth = 0): Element | null {
    if (depth > MAX_DEPTH) {
        return null;
    }
    for (const child of Array.from(item.childNodes)) {
        if (child.nodeType === TEXT_NODE && (child as Text).data.trim() === "") {
            continue;
        }
        if (child.nodeType !== ELEMENT_NODE) {
            return null;
        }
        const element = child as Element;
        if (element.localName === "input") {
            return element.getAttribute("type")?.toLowerCase() === "checkbox" ? element : null;
        }
        return ["p", "label", "span", "div"].includes(element.localName) ? leadingCheckbox(element, depth + 1) : null;
    }
    return null;
}

function listStart(list: Element): number {
    const start = Number.parseInt(list.getAttribute("start") ?? "1", 10);
    // Nine digits is as far as a list number goes in Markdown.
    return start >= 0 && start <= 999999999 ? start : 1;
}

function languageOf(preformatted: Element): string {
    const classes = `${preformatted.getAttribute("class") ?? ""} ${
        preformatted.querySelector("code")?.getAttribute("class") ?? ""
    }`;
    return /(?:^|\s)lang(?:uage)?-([A-Za-z0-9_+#.-]+)/.exec(classes)?.[1] ?? "";
}

/**
 * The rows of a table, head first and foot last, as HTML lays them out wherever
 * they are written. The parser has put every row into a section by now, so
 * there is no row directly under the table to look for.
 */
function tableRows(table: Element): Element[] {
    const sections = new Map<string, Element[]>([
        ["thead", []],
        ["tbody", []],
        ["tfoot", []],
    ]);
    for (const section of childElements(table).filter(isShown)) {
        const rows = sections.get(section.localName);
        if (rows !== undefined) {
            append(
                rows,
                childElements(section).filter((row) => row.localName === "tr" && isShown(row))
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

function spanOf(cell: Element, attribute: string): number {
    const span = Number.parseInt(cell.getAttribute(attribute) ?? "1", 10);
    return span >= 1 && span <= 100 ? span : 1;
}

/**
 * Puts the cells of one row into their columns. A cell spanning several
 * columns leaves the further ones empty; one spanning several rows keeps its
 * column empty in the rows below, which `carried` remembers from row to row.
 *
 * Stops once the row is wider than a table may be. The caller gives the table
 * up then, and the rest of the row is of no interest.
 */
function layOutRow(cells: readonly Element[], carried: number[]): (Element | null)[] {
    const row: (Element | null)[] = [];
    const waiting = [...cells];
    /** True while a cell from a row above still reaches down into this column or one behind it. */
    const reachesDown = (from: number): boolean => carried.some((left, column) => column >= from && left > 0);

    for (let column = 0; waiting.length > 0 || reachesDown(column); column += 1) {
        if (row.length > MAX_TABLE_COLUMNS) {
            break;
        }
        const left = carried[column] ?? 0;
        if (left > 0) {
            carried[column] = left - 1;
            row.push(null);
            continue;
        }
        const cell = waiting.shift();
        if (cell === undefined) {
            row.push(null);
            continue;
        }
        const columns = spanOf(cell, "colspan");
        const further = spanOf(cell, "rowspan") - 1;
        row.push(cell);
        carried[column] = further;
        for (let extra = 1; extra < columns; extra += 1) {
            column += 1;
            row.push(null);
            carried[column] = further;
        }
    }
    return row;
}

function alignmentOf(element: Element): Alignment {
    const value = readStyle(element).get("text-align") ?? (element.getAttribute("align") ?? "").toLowerCase();
    return value === "left" || value === "center" || value === "right" ? value : null;
}

/**
 * How a cell is aligned: by itself, or by the first element in it. Word aligns
 * the paragraph inside the cell and leaves the cell alone.
 */
function cellAlignment(cell: Element): Alignment {
    const first = cell.firstElementChild;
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
     */
    public constructor(
        private readonly policy: UrlPolicy,
        private readonly flat: boolean,
        private readonly skipped: Element | null
    ) {}

    public children(container: Node, marks: Marks, depth: number): void {
        if (depth > MAX_DEPTH) {
            return;
        }
        container.childNodes.forEach((child) => this.node(child, marks, depth));
    }

    public node(node: Node, inherited: Marks, depth: number): void {
        if (node.nodeType === TEXT_NODE) {
            this.text((node as Text).data, inherited);
            return;
        }
        if (node.nodeType !== ELEMENT_NODE || node === this.skipped) {
            return;
        }
        const element = node as Element;
        const name = element.localName;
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
            this.children(element, marks, depth + 1);
            return;
        }
        if (this.flat) {
            this.gap();
            this.children(element, marks, depth + 1);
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

    private block(element: Element, style: Style, marks: Marks, depth: number): void {
        const name = element.localName;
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
        } else if (name === "blockquote") {
            const children = this.nested(element, marks, depth);
            if (children.length > 0) {
                this.blocks.push({ kind: "quote", children });
            }
        } else if (LISTS.has(name)) {
            this.list(element, marks, depth);
        } else if (name === "table") {
            if (!this.table(element, marks, depth)) {
                this.children(element, marks, depth + 1);
            }
        } else if (name !== "p" || !this.wordListItem(element, style, marks, depth)) {
            this.children(element, marks, depth + 1);
        }
    }

    private text(data: string, marks: Marks): void {
        const text = cleanText(data);
        if (text !== "") {
            this.inline.push({ kind: "text", text, marks });
        }
    }

    private gap(): void {
        this.inline.push({ kind: "text", text: " ", marks: NO_MARKS });
    }

    private image(element: Element, marks: Marks): void {
        const alt = cleanText(element.getAttribute("alt") ?? "");
        const decision = checkUrl(element.getAttribute("src") ?? "", "image", this.policy);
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

    /** The blocks inside an element, collected on their own. */
    private nested(element: Element, marks: Marks, depth: number, skipped: Element | null = null): Block[] {
        const collector = new Collector(this.policy, false, skipped);
        collector.children(element, marks, depth + 1);
        return collector.finish();
    }

    /** Everything inside an element as the runs of a single line. */
    private flatRuns(element: Element, marks: Marks, depth: number): Inline[] {
        const collector = new Collector(this.policy, true, null);
        collector.children(element, marks, depth + 1);
        return collector.line();
    }

    private list(element: Element, marks: Marks, depth: number): void {
        const items: ListItem[] = [];

        element.childNodes.forEach((child) => {
            const collector = new Collector(this.policy, false, null);
            collector.node(child, marks, depth + 1);
            const children = collector.finish();
            if (children.length === 0) {
                return;
            }

            const name = child.nodeType === ELEMENT_NODE ? (child as Element).localName : "";
            const previous = items[items.length - 1];
            if (LISTS.has(name) && previous !== undefined) {
                // A list written next to an item instead of inside it — invalid, and
                // what older editors produce for nesting. It belongs to the item before.
                append(previous.children, children);
                return;
            }
            const checkbox = name === "li" ? leadingCheckbox(child as Element) : null;
            items.push({ checked: checkbox === null ? null : checkbox.hasAttribute("checked"), children });
        });

        if (items.length > 0) {
            const ordered = element.localName === "ol";
            this.blocks.push({ kind: "list", ordered, start: ordered ? listStart(element) : 1, items });
        }
    }

    /**
     * Reads a table. Returns false for one that is no table in the sense of
     * Markdown — a single column, more columns than `MAX_TABLE_COLUMNS`, or
     * tables inside tables, which is how mail is laid out — so the caller reads
     * its cells as ordinary content instead.
     */
    private table(element: Element, marks: Marks, depth: number): boolean {
        const carried: number[] = [];
        const grid = tableRows(element)
            .map((row) =>
                childElements(row).filter((cell) => (cell.localName === "td" || cell.localName === "th") && isShown(cell))
            )
            .filter((cells) => cells.length > 0)
            .map((cells) => layOutRow(cells, carried));
        const width = grid.reduce((widest, row) => Math.max(widest, row.length), 0);
        if (width < 2 || width > MAX_TABLE_COLUMNS || element.querySelector("table") !== null) {
            return false;
        }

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
        if (rows.every((row) => row.every((cell) => cell.length === 0))) {
            return true;
        }

        for (const caption of childElements(element).filter((child) => child.localName === "caption" && isShown(child))) {
            this.children(caption, marks, depth + 1);
            this.flush();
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
    private flatCell(cell: Element, marks: Marks, depth: number): Inline[] {
        const collector = new Collector(this.policy, true, null);
        collector.node(cell, marks, depth + 1);
        return collector.line();
    }

    /** Reads a paragraph as an item of a Word list. Returns false when it is none. */
    private wordListItem(element: Element, style: Style, marks: Marks, depth: number): boolean {
        const marker = readWordListMarker(element, style);
        if (marker === null) {
            return false;
        }
        const children = this.nested(element, marks, depth, marker.element);
        if (children.length > 0) {
            const last = this.blocks[this.blocks.length - 1];
            if (last?.kind === "word-list") {
                last.entries.push({ ...marker, children });
            } else {
                this.blocks.push({ kind: "word-list", entries: [{ ...marker, children }] });
            }
        }
        return true;
    }
}

/** Reads everything below `root` into blocks. */
export function collectBlocks(root: Node, policy: UrlPolicy): Block[] {
    const collector = new Collector(policy, false, null);
    collector.children(root, NO_MARKS, 0);
    return collector.finish();
}
