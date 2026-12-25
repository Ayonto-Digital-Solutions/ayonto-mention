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
import { bringsFormatting, fieldReading } from "../fieldState";
import { isLocked } from "../lock";
import { wholeTree } from "../mentions/trigger";
import { insideCode } from "../treeReading";
import type { ImageFailure } from "./config";
import { ownImage } from "./ownImage";

/** What opens a block at the start of a line. An image in front of it would make text of it. */
const BLOCK_SIGNS = /^(?:[ \t]*(?:#{1,6}|>|[-*+]|\d{1,9}[.)]|\[[ xX]\])(?=[ \t]))+[ \t]*/;

/** The place itself, or behind the signs that open a block where it is in front of them or among them. */
function placeFor(state: EditorState, at: number): number {
    const line = state.doc.lineAt(at);
    return Math.max(at, line.from + (BLOCK_SIGNS.exec(line.text)?.[0].length ?? 0));
}

/**
 * What a text is made of, one name after the other: headings, lists, marks,
 * escapes. Without the image at a place, and without paragraphs, because the
 * first word of an empty line makes one.
 */
function structure(state: EditorState, image: number | null): string {
    const names: string[] = [];
    wholeTree(state).iterate({
        enter: (node) => {
            if (node.name === "Image" && node.from === image) {
                return false;
            }
            if (node.name !== "Paragraph") {
                names.push(node.name);
            }
            return true;
        },
    });
    return names.join(" ");
}

/** Whether the change shows this image at its place and leaves everything around it what it was. */
function showsImage({ state, startState }: Transaction, at: number, imageId: string): boolean {
    let node: SyntaxNode | null = wholeTree(state).resolveInner(at, 1);
    while (node !== null && !(node.name === "Image" && node.from === at)) {
        node = node.parent;
    }
    return (
        node !== null &&
        ownImage(node, (from, to) => state.doc.sliceString(from, to))?.imageId === imageId &&
        structure(state, at) === structure(startState, null)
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
    if (markdown === null || insideCode(wholeTree(state), at, at)) {
        return "not-here";
    }
    const place = placeFor(state, at);
    const isBehindWord = /[^\s([{]$/.test(state.doc.sliceString(Math.max(0, place - 1), place));
    const isBeforeWord = /^[\p{L}\p{N}]/u.test(state.doc.sliceString(place, place + 2));
    for (const gap of isBehindWord ? [" "] : ["", " "]) {
        const changes = state.changes({ from: place, insert: `${gap}${markdown}${isBeforeWord ? " " : ""}` });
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
        if (showsImage(transaction, place + gap.length, imageId)) {
            return transaction;
        }
    }
    return "not-here";
}
