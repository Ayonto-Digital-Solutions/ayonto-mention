/**
 * Blocks written as Markdown.
 *
 * The layout is the plain one a person would type: `#` headings, `-` bullets,
 * fenced code, pipe tables. Where Markdown offers a choice the same one is made
 * every time, so pasting the same content twice gives the same text twice.
 */
import { renderInline } from "./inline";
import type { Alignment, Block, ListBlock, ListItem } from "./model";

const DELIMITER_CELLS: Readonly<Record<Exclude<Alignment, null>, string>> = {
    left: ":---",
    center: ":---:",
    right: "---:",
};

function fencedCode(text: string, language: string): string[] {
    // Longer than any run of backticks in the code, so nothing inside can end it.
    const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (run) => run[0].length));
    const fence = "`".repeat(longest + 1);
    return [`${fence}${language}`, ...text.split("\n"), fence];
}

function tableLines(align: readonly Alignment[], rows: readonly (readonly string[])[]): string[] {
    const lines = rows.map((cells) => `| ${cells.join(" | ")} |`);
    const delimiters = align.map((alignment) => (alignment === null ? "---" : DELIMITER_CELLS[alignment]));
    // The delimiter row goes below the first row, which makes that one the header.
    return [...lines.slice(0, 1), `| ${delimiters.join(" | ")} |`, ...lines.slice(1)];
}

/**
 * True for a list that can be written without blank lines: every item is one
 * paragraph, at most followed by lists nested in it.
 *
 * A nested numbered list that does not start at 1 needs the blank line — without
 * it Markdown reads "5." as more text of the paragraph above.
 */
function isTight(list: ListBlock): boolean {
    return list.items.every((item) =>
        item.children.every((child, index) =>
            index === 0
                ? child.kind === "paragraph"
                : child.kind === "list" && (!child.ordered || child.start === 1)
        )
    );
}

function itemLines(item: ListItem, marker: string, tight: boolean): string[] {
    // A task is a paragraph that starts with a box. Anything else that happens
    // to be checked stays an ordinary item.
    const startsWithText = item.children.findIndex((child) => child.kind === "paragraph") === 0;
    const box = item.checked === null || !startsWithText ? "" : item.checked ? "[x] " : "[ ] ";
    const indent = " ".repeat(marker.length + 1);

    return blockLines(item.children, tight, true).map((line, index) => {
        if (index === 0) {
            return `${marker} ${box}${line}`;
        }
        return line === "" ? "" : `${indent}${line}`;
    });
}

function listLines(list: ListBlock, alternate: boolean): string[] {
    const tight = isTight(list);
    const lines: string[] = [];

    list.items.forEach((item, index) => {
        if (index > 0 && !tight) {
            lines.push("");
        }
        const marker = list.ordered ? `${list.start + index}${alternate ? ")" : "."}` : alternate ? "*" : "-";
        lines.push(...itemLines(item, marker, tight));
    });
    return lines;
}

/**
 * @param tight No blank lines between the blocks — inside an item of a tight list.
 * @param inListItem The blocks are the content of a list item.
 */
function blockLines(blocks: readonly Block[], tight: boolean, inListItem: boolean): string[] {
    const lines: string[] = [];
    let previous: Block | undefined;
    let previousAlternate = false;

    blocks.forEach((block, index) => {
        if (index > 0 && !tight) {
            lines.push("");
        }
        // Two lists of the same kind in a row would be read as one. The second
        // gets the other marker, which is how Markdown tells them apart.
        const alternate =
            block.kind === "list" &&
            previous?.kind === "list" &&
            previous.ordered === block.ordered &&
            !previousAlternate;

        switch (block.kind) {
            case "paragraph":
                lines.push(...renderInline(block.content, "paragraph").split("\n"));
                break;
            case "heading":
                lines.push(`${"#".repeat(block.level)} ${renderInline(block.content, "heading")}`);
                break;
            case "code":
                lines.push(...fencedCode(block.text, block.language));
                break;
            case "quote":
                lines.push(...blockLines(block.children, false, false).map((line) => (line === "" ? ">" : `> ${line}`)));
                break;
            case "list":
                lines.push(...listLines(block, alternate));
                break;
            case "table":
                lines.push(
                    ...tableLines(
                        block.align,
                        block.rows.map((row) => row.map((cell) => renderInline(cell, "cell")))
                    )
                );
                break;
            case "rule":
                // "- ---" is a rule, not an item with a rule in it. As the first
                // thing in a list item it is written with the other character.
                lines.push(inListItem && index === 0 ? "***" : "---");
                break;
        }

        previous = block;
        previousAlternate = alternate;
    });

    return lines;
}

/** The blocks as Markdown, separated by blank lines, without a trailing line break. */
export function renderBlocks(blocks: readonly Block[]): string {
    return blockLines(blocks, false, false).join("\n");
}
