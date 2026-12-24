/**
 * Bold, italic, struck and marked text and code, as the picker has to know it: a
 * blank next to one of its signs, or nothing between them, and they format
 * nothing any more and stand in the plain text.
 */
import type { EditorState } from "@codemirror/state";
import type { Tree } from "@lezer/common";

import { fieldReading } from "../fieldState";
import { wholeTree } from "./trigger";

/** Emphasised text: from where to where it is written, and where its inside begins and ends. */
export interface Emphasis {
    readonly from: number;
    readonly insideFrom: number;
    readonly insideTo: number;
    readonly to: number;
}

const EMPHASIS: ReadonlySet<string> = new Set([
    "Emphasis",
    "StrongEmphasis",
    "Strikethrough",
    "Highlight",
    "InlineCode",
]);

/** All emphasised text of a tree that touches a stretch, the innermost first. */
export function emphasisIn(tree: Tree, from: number, to: number): readonly Emphasis[] {
    const found: Emphasis[] = [];
    tree.iterate({
        from,
        to,
        enter: () => undefined,
        leave({ name, node }) {
            const { firstChild: open, lastChild: close } = node;
            if (EMPHASIS.has(name) && open !== null && close !== null) {
                found.push({ from: node.from, insideFrom: open.to, insideTo: close.from, to: node.to });
            }
        },
    });
    return found;
}

/** The same for the text of the editor. None in a field without formatting. */
export function emphasisAt(state: EditorState, from: number, to: number): readonly Emphasis[] {
    return state.field(fieldReading).kind === "plain" ? [] : emphasisIn(wholeTree(state), from, to);
}
