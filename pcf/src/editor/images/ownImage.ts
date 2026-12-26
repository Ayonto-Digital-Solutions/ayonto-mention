/**
 * Which images of a text are kept in the environment.
 */
import type { SyntaxNode } from "@lezer/common";

import { imageIdBehind } from "../../domain/imageTarget";
import { decodeCharacterReference } from "../../domain/plainText";
import type { Slice } from "../treeReading";

export interface OwnImage {
    readonly imageId: string;
    /** What it is called, as a reader sees it. */
    readonly name: string;
}

/** The alternative text of an image without its escapes. */
function readable(written: string): string {
    return written
        .replace(/\\([!-/:-@[-`{-~])|&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[A-Za-z]\w{1,31});/g, (match, escaped?: string) =>
            escaped ?? decodeCharacterReference(match) ?? match,
        )
        .replace(/\s+/g, " ")
        .trim();
}

/** The image an `Image` node stands for, or null for any other. */
export function ownImage(node: SyntaxNode, slice: Slice): OwnImage | null {
    const [open, close] = node.getChildren("LinkMark");
    if (node.name !== "Image" || open === undefined || close === undefined) {
        return null;
    }
    const imageId = imageIdBehind(slice(close.from, node.to));
    return imageId === null ? null : { imageId, name: readable(slice(open.to, close.from)) };
}
