/**
 * Blocks written as the text they show.
 *
 * For a field without formatting. The words and signs are those of the
 * document, as a reader saw them; of the layout there is what a text can say:
 * lines, the mark or number of an entry, and a tab between two cells.
 */
import { TASK_DONE, TASK_OPEN } from "../plainText";
import { append } from "./model";
import type { Block, Inline, ListBlock, ListItem } from "./model";

/** The sign in front of an entry without a number, the one lists have in plain text everywhere in this product. */
const BULLET = "•";

function inlineText(content: readonly Inline[]): string {
    return content
        .map((run) => {
            switch (run.kind) {
                case "text":
                    return run.text;
                case "image":
                    return run.alt;
                case "break":
                    return "\n";
            }
        })
        .join("");
}

function markOf(list: ListBlock, { checked }: ListItem, index: number): string {
    if (checked !== null) {
        return checked ? TASK_DONE : TASK_OPEN;
    }
    return list.ordered ? `${(list.start + index).toString()}.` : BULLET;
}

function listLines(list: ListBlock): string[] {
    const lines: string[] = [];
    list.items.forEach((item, index) => {
        const mark = `${markOf(list, item, index)} `;
        const indent = " ".repeat(mark.length);
        const own = blockLines(item.blocks, false);
        append(
            lines,
            own.map((line, at) => (at === 0 ? mark + line : line === "" ? "" : indent + line))
        );
    });
    return lines;
}

function linesOf(block: Block): string[] {
    switch (block.kind) {
        case "paragraph":
        case "heading":
            return inlineText(block.content).split("\n");
        case "code":
            return block.text.split("\n");
        case "quote":
            return blockLines(block.blocks, true);
        case "list":
            return listLines(block);
        case "table":
            return block.rows.map((row) => row.map((cell) => inlineText(cell)).join("\t"));
        case "rule":
            return [];
    }
}

/** The lines of blocks that follow each other, with an empty one between two of them where they are `spaced`. */
function blockLines(blocks: readonly Block[], spaced: boolean): string[] {
    const lines: string[] = [];
    for (const block of blocks) {
        const own = linesOf(block);
        if (spaced && lines.length > 0 && own.length > 0) {
            lines.push("");
        }
        append(lines, own);
    }
    return lines;
}

/** The text of a document, without a line break at its end. */
export function textOfBlocks(blocks: readonly Block[]): string {
    return blockLines(blocks, true).join("\n");
}
