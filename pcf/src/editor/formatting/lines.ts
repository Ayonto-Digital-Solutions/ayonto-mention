/**
 * A document line by line, as the commands for headings, lists and quotes see
 * it: what each line is, and which list items and quotes it stands in.
 *
 * What a line is, is always asked of the parser. The same signs mean other
 * things in other places: "1. b" below a paragraph is a list, "2. b" is not,
 * and "- " below one makes a heading of it.
 */
import type { SyntaxNode } from "@lezer/common";

import { hintOf } from "../treeReading";
import { sliceOf } from "./written";
import type { Span, Written } from "./written";

export type ListKind = "bullet" | "ordered" | "task";

export interface Item {
    readonly kind: ListKind;
    /** Where its list starts. Items of one list have the same. */
    readonly list: number;
    /** The lines it starts and ends on, counted from 0. */
    readonly first: number;
    readonly last: number;
    /** The sign it starts with: "-", "1.". */
    readonly mark: Span;
    /** Where what it holds starts: a paragraph, the box of a task. */
    readonly contentFrom: number;
    /** Where its text starts: behind the box of a task. */
    readonly textFrom: number;
    /** How many quotes are around it. What stands in it has their signs in front of its indent. */
    readonly quotes: number;
    /** How far in, behind the signs of those quotes, what it holds has to stand. */
    readonly column: number;
}

/** What stands on a line, apart from lists and quotes: text, nothing, a heading ("h1" to "h6"), or a block by its name. */
export type LineContent = string;

export interface Line extends Span {
    readonly index: number;
    readonly content: LineContent;
    /** The items it stands in, from the outside in. */
    readonly items: readonly Item[];
    /**
     * How many of these it is written into. Text right below an item belongs to
     * it, although it stands at the edge: to whoever wrote it, it does not.
     */
    readonly held: number;
    /** How many quotes it stands in. */
    readonly quotes: number;
    /** Its signs of quotes, in order. */
    readonly quoteMarks: readonly Span[];
    /** The lines of the block it belongs to; of itself where it is none or text. */
    readonly block: { readonly first: number; readonly last: number };
    /** The signs in front of the text of a heading written with "#", and those behind it. */
    readonly headingMarks: readonly Span[];
    /** True for the line below the text of a heading that makes it one. */
    readonly isUnderline: boolean;
    /** The lines of the quote it stands in, where that is a hint, and where the word that makes it one is. */
    readonly hint: { readonly first: number; readonly last: number; readonly marker: Span } | null;
}

export const TEXT: LineContent = "text";

/** Whether a line can become a heading or an item of a list. The signs of all other blocks only mean something as a whole. */
export function canChange({ content }: Line): boolean {
    return content === TEXT || content === "" || /^h[1-6]$/.test(content);
}

function contentOf(name: string): LineContent | null {
    if (name === "Paragraph" || name === "Task") {
        return TEXT;
    }
    const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
    if (heading !== null) {
        return `h${heading[1] ?? ""}`;
    }
    return /^(?:FencedCode|CodeBlock|HTMLBlock|CommentBlock|ProcessingInstructionBlock|Table|HorizontalRule|LinkReference|FootnoteDefinition)$/.test(
        name,
    )
        ? name
        : null;
}

/** Where what an item holds starts: up to four blanks behind its sign belong to that sign. */
function contentFromOf(text: string, mark: Span, lineTo: number): number {
    const gap = /^[ \t]*/.exec(text.slice(mark.to, lineTo))?.[0].length ?? 0;
    return mark.to + (mark.to + gap >= lineTo || gap > 4 ? Math.min(1, gap) : gap);
}

/** How wide blanks and signs are, with tabs that go to every fourth column. */
export function widthOf(start: string): number {
    return [...start].reduce((sum, char) => sum + (char === "\t" ? 4 - (sum % 4) : 1), 0);
}

/** Where a line goes on behind the signs of so many quotes. One blank behind such a sign is part of it. */
export function behindQuotes(
    text: string,
    { from, quoteMarks }: { readonly from: number; readonly quoteMarks: readonly Span[] },
    quotes: number,
): number {
    const mark = quoteMarks[Math.min(quotes, quoteMarks.length) - 1];
    return mark === undefined ? from : mark.to + (text.charAt(mark.to) === " " ? 1 : 0);
}

/** The blanks a stretch starts with. */
export function blanksAt(text: string, from: number, to: number): string {
    return /^[ \t]*/.exec(text.slice(from, to))?.[0] ?? "";
}

interface Draft {
    from: number;
    to: number;
    content: LineContent;
    items: Item[];
    quotes: number;
    quoteMarks: Span[];
    block: { first: number; last: number } | null;
    headingMarks: Span[];
    isUnderline: boolean;
    hint: Line["hint"];
}

export function linesOf(written: Written): readonly Line[] {
    const { text, tree } = written;
    const drafts: Draft[] = [];
    for (let from = 0; from <= text.length; ) {
        const end = text.indexOf("\n", from);
        const to = end === -1 ? text.length : end;
        drafts.push({
            from,
            to,
            content: "",
            items: [],
            quotes: 0,
            quoteMarks: [],
            block: null,
            headingMarks: [],
            isUnderline: false,
            hint: null,
        });
        from = to + 1;
    }
    const indexOf = lineFinder(drafts);
    const covered = ({ from, to }: Span): { readonly first: number; readonly last: number } => ({
        first: indexOf(from),
        // A block that ends with its line break ends on the line in front of that.
        last: indexOf(to > from && text.charAt(to - 1) === "\n" ? to - 1 : to),
    });

    const draftsOf = ({ first, last }: { readonly first: number; readonly last: number }): readonly Draft[] =>
        drafts.slice(first, last + 1);

    tree.iterate({
        enter({ name, from, to, node }) {
            if (name === "Blockquote") {
                const range = covered({ from, to });
                const hint = hintOf(node, sliceOf(written));
                for (const draft of draftsOf(range)) {
                    draft.quotes++;
                    draft.hint =
                        hint === null ? null : { ...range, marker: { from: hint.markerFrom, to: hint.markerTo } };
                }
            } else if (name === "QuoteMark") {
                drafts[indexOf(from)]?.quoteMarks.push({ from, to });
            } else if (name === "ListItem") {
                const range = covered({ from, to });
                const draft = drafts[range.first];
                const mark = node.getChild("ListMark");
                if (draft !== undefined && mark !== null) {
                    const item = itemOf(text, node, mark, draft, range);
                    draftsOf(range).forEach(({ items }) => items.push(item));
                }
            } else {
                const content = contentOf(name);
                if (content === null) {
                    return true;
                }
                const range = covered({ from, to });
                const isHeading = content.startsWith("h");
                for (const draft of draftsOf(range)) {
                    draft.content = content;
                    draft.block = content === TEXT ? null : range;
                }
                if (isHeading) {
                    const marks = node.getChildren("HeaderMark").map((mark) => ({ from: mark.from, to: mark.to }));
                    const last = drafts[range.last];
                    if (name.startsWith("Setext") && last !== undefined) {
                        last.isUnderline = true;
                    } else if (last !== undefined) {
                        last.headingMarks.push(...marks);
                    }
                }
            }
            // Signs of quotes stand between the lines of a block.
            return true;
        },
    });
    return drafts.map((draft, index) => {
        const own = draft.items[draft.items.length - 1];
        const isEmpty = text.slice(draft.from, draft.to).trim() === "" || (own?.first === index && own.textFrom >= draft.to);
        return {
            ...draft,
            index,
            content: isEmpty && draft.content === TEXT ? "" : draft.content,
            held: isEmpty ? draft.items.length : heldBy(text, draft, index),
            block: draft.block ?? { first: index, last: index },
        };
    });
}

function heldBy(text: string, line: Draft, index: number): number {
    const away = line.items.findIndex((item) => {
        const start = behindQuotes(text, line, item.quotes);
        return item.first !== index && widthOf(blanksAt(text, start, line.to)) < item.column;
    });
    return away === -1 ? line.items.length : away;
}

function itemOf(
    text: string,
    node: SyntaxNode,
    mark: SyntaxNode,
    line: Draft,
    range: { readonly first: number; readonly last: number },
): Item {
    const contentFrom = contentFromOf(text, mark, line.to);
    // The parser reads a box with nothing behind it as text. Whoever has just
    // made it knows better.
    const box = /^\[[ xX]\](?:[ \t]|$)/.exec(text.slice(contentFrom, line.to))?.[0] ?? "";
    const isTask = node.getChild("Task") !== null || (box !== "" && text.slice(contentFrom + box.length, line.to).trim() === "");
    return {
        ...range,
        list: node.parent?.from ?? mark.from,
        kind: isTask ? "task" : node.parent?.name === "OrderedList" ? "ordered" : "bullet",
        mark: { from: mark.from, to: mark.to },
        contentFrom,
        textFrom: isTask ? contentFrom + box.length : contentFrom,
        quotes: line.quotes,
        column: widthOf(text.slice(behindQuotes(text, line, line.quotes), contentFrom)),
    };
}

/** Finds the line a position stands on. */
function lineFinder(lines: readonly Span[]): (position: number) => number {
    return (position) => {
        let low = 0;
        let high = lines.length - 1;
        while (low < high) {
            const middle = (low + high + 1) >> 1;
            if ((lines[middle]?.from ?? 0) <= position) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        return low;
    };
}

/** The lines a selection reaches. One that ends at the start of a line does not reach that. */
export function touchedLines(lines: readonly Line[], { from, to }: Span): readonly Line[] {
    return lines.filter((line) => line.from <= to && line.to >= from && !(from < to && line.from === to));
}

/** The item a line is written into, the innermost of several. */
export function innermost({ items, held }: Line): Item | null {
    return items[held - 1] ?? null;
}

/** The item a line is the first of, the innermost where it starts several. */
export function itemStartingOn(line: Line): Item | null {
    const item = innermost(line);
    return item?.first === line.index ? item : null;
}
