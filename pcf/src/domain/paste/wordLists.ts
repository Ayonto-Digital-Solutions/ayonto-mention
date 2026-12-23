/**
 * Lists as Word and Outlook put them on the clipboard.
 *
 * Not as `<ul>` and `<li>`, but as a row of ordinary paragraphs. Each carries
 * its place in the list in a style of Word's own (`mso-list:l0 level2 lfo1`) and
 * its bullet or number as text, inside a span marked `mso-list:Ignore`:
 *
 *     <p class=MsoListParagraph style='mso-list:l0 level1 lfo1'>
 *       <span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp;&nbsp;</span></span>First</p>
 *
 * The marker span is what makes a paragraph a list item. "List Paragraph" is
 * also simply Word's style for an indented paragraph, so the class alone says
 * nothing.
 */
import { firstBelow, plainText, readStyle } from "./dom";
import type { Style } from "./dom";
import type { Block, ListBlock } from "./model";
import type { PastedElement } from "./nodes";

export interface WordListMarker {
    /** The nesting level, 1 for the outermost. */
    readonly level: number;
    readonly ordered: boolean;
    /** The number the marker shows; 1 where it shows none or a letter. */
    readonly start: number;
    /** Word's name for the list, so two lists that follow each other stay two. */
    readonly list: string;
    /** The span holding the bullet or number. Not part of the item's text. */
    readonly element: PastedElement;
}

export interface WordListEntry extends WordListMarker {
    readonly blocks: Block[];
}

/** Reads the list marker of a paragraph, or null when the paragraph has none. */
export function readWordListMarker(paragraph: PastedElement, style: Style): WordListMarker | null {
    const element = firstBelow(paragraph, (candidate) => readStyle(candidate).get("mso-list") === "ignore");
    if (element === null) {
        return null;
    }

    const place = style.get("mso-list") ?? "";
    const label = plainText(element).replace(/\s+/g, "");
    // "1.", "1)", "(1)", "2.3." — and "a.", "iv)", which Markdown can only number.
    const numbered = /^\(?(?:\d+\.)*(\d{1,9})[.)]?$/.exec(label);
    const lettered = /^\(?[A-Za-z]{1,4}[.)]$/.test(label);

    return {
        level: Number.parseInt(/level(\d{1,2})/.exec(place)?.[1] ?? "1", 10),
        ordered: numbered !== null || lettered,
        start: Number.parseInt(numbered?.[1] ?? "1", 10),
        list: /^l\d+/.exec(place)?.[0] ?? "",
        element,
    };
}

/**
 * Builds nested lists from the flat row of list paragraphs.
 *
 * A deeper level opens a list inside the item before it. The same level with
 * another kind of marker — bullets after numbers — or, at the outermost level,
 * another list of Word's, starts a new list next to the previous one.
 */
export function nestWordList(entries: readonly WordListEntry[]): ListBlock[] {
    interface OpenList {
        readonly level: number;
        readonly name: string;
        readonly list: ListBlock;
    }
    const roots: ListBlock[] = [];
    const open: OpenList[] = [];
    let outermost: OpenList | undefined;

    for (const entry of entries) {
        let top = open[open.length - 1];
        while (top !== undefined && top.level > entry.level) {
            open.pop();
            top = open[open.length - 1];
        }
        if (
            top?.level === entry.level &&
            (top.list.ordered !== entry.ordered || (open.length === 1 && top.name !== entry.list))
        ) {
            open.pop();
            top = open[open.length - 1];
        }

        if (
            top === undefined &&
            outermost !== undefined &&
            outermost.level > entry.level &&
            outermost.name === entry.list &&
            outermost.list.ordered === entry.ordered
        ) {
            // The list began below this level: what was copied starts in the
            // middle of it. There is no item to hang the deeper ones under, so
            // they stay where they are and this one joins them.
            top = { ...outermost, level: entry.level };
            open.push(top);
            outermost = top;
        }
        if (top === undefined || top.level < entry.level) {
            const list: ListBlock = { kind: "list", ordered: entry.ordered, start: entry.start, items: [] };
            const enclosing = top?.list.items[top.list.items.length - 1];
            top = { level: entry.level, name: entry.list, list };
            if (enclosing === undefined) {
                roots.push(list);
                outermost = top;
            } else {
                enclosing.blocks.push(list);
            }
            open.push(top);
        }
        top.list.items.push({ checked: null, blocks: entry.blocks });
    }

    return roots;
}
