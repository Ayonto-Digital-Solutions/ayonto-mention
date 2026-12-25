/**
 * What the editor reads off the syntax tree beyond the names of its nodes:
 * where a link points, which quote is a hint block, which task a position
 * belongs to. The preview draws from these, and so does whatever acts on a
 * click or a key — the two must never read a document differently.
 */
import type { SyntaxNode, Tree } from "@lezer/common";

import { bareTarget, decideLink, linkTarget, normalizeLabel } from "./links";

/** Reads a stretch of the document the tree was built from. */
export type Slice = (from: number, to: number) => string;

function isHeading(name: string): boolean {
    return name.startsWith("ATXHeading") || name.startsWith("SetextHeading");
}

/** Blocks that hold running text or code and no further blocks. */
function isLeafBlock(name: string): boolean {
    return (
        name === "Paragraph" ||
        name === "Table" ||
        name === "FencedCode" ||
        name === "CodeBlock" ||
        name === "HTMLBlock" ||
        name === "CommentBlock" ||
        name === "ProcessingInstructionBlock" ||
        name === "HorizontalRule" ||
        name === "FootnoteDefinition" ||
        isHeading(name)
    );
}

/**
 * The link reference definitions of a document, by normalized label. The first
 * definition of a label counts, as in CommonMark.
 */
export function collectDefinitions(tree: Tree, slice: Slice): ReadonlyMap<string, string> {
    const definitions = new Map<string, string>();
    tree.iterate({
        enter(node) {
            if (node.name === "LinkReference") {
                const label = node.node.getChild("LinkLabel");
                const url = node.node.getChild("URL");
                if (label !== null) {
                    const key = normalizeLabel(slice(label.from + 1, label.to - 1));
                    if (!definitions.has(key)) {
                        definitions.set(key, url === null ? "" : linkTarget(slice(url.from, url.to)));
                    }
                }
                return false;
            }
            // Definitions are blocks; nothing inside running text is one.
            return !isLeafBlock(node.name);
        },
    });
    return definitions;
}

/**
 * The labels a document defines a footnote for. A reference to any other is no
 * footnote, here as in the plain text: it stays as it was typed.
 */
export function collectFootnotes(tree: Tree, slice: Slice): ReadonlySet<string> {
    const labels = new Set<string>();
    tree.iterate({
        enter(node) {
            if (node.name === "FootnoteDefinition") {
                const label = node.node.getChild("FootnoteLabel");
                if (label !== null) {
                    labels.add(normalizeLabel(slice(label.from + 2, label.to - 2)));
                }
            }
            return !isLeafBlock(node.name);
        },
    });
    return labels;
}

/** The parts of a link or an image that the preview and a click need. */
export interface LinkParts {
    /** Where the visible text starts and ends: between the brackets. */
    readonly textFrom: number;
    readonly textTo: number;
    /** Where the rest starts: the closing bracket, the address, the label. */
    readonly tailFrom: number;
    /** The address, with escapes and references resolved. Not yet checked. */
    readonly target: string;
}

/**
 * The parts of a `Link` or `Image` node, or null when it is none: `[text]`
 * without a definition is text in brackets, whatever the parser calls it.
 */
export function linkParts(
    node: SyntaxNode,
    slice: Slice,
    definitions: ReadonlyMap<string, string>,
): LinkParts | null {
    const marks = node.getChildren("LinkMark");
    const open = marks[0];
    const close = marks[1];
    if (open === undefined || close === undefined) {
        return null;
    }
    const parts = { textFrom: open.to, textTo: close.from, tailFrom: close.from };

    // The destination stands behind the text. An address inside the text is
    // text: "[www.example.org](https://example.com/)" points to example.com.
    const url = node.getChildren("URL").find((child) => child.from >= close.to);
    if (url !== undefined) {
        return { ...parts, target: linkTarget(slice(url.from, url.to)) };
    }
    if (marks.length > 2) {
        // "[text]()": a link with an empty address.
        return { ...parts, target: "" };
    }
    // A label of its own names the definition; "[text][]" and "[text]" name it
    // by their text. The plain text is derived by the same rule, to the
    // character: "[text][ ]" has a label, a blank one, that nothing defines.
    const label = node.getChild("LinkLabel");
    const named = label !== null && label.to - label.from > 2;
    const key = normalizeLabel(named ? slice(label.from + 1, label.to - 1) : slice(open.to, close.from));
    const target = definitions.get(key);
    return target === undefined ? null : { ...parts, target };
}

/**
 * The address of an `Autolink` node (`<https://example.com>`) or of a bare
 * address in the text, a `URL` node on its own. Not yet checked.
 */
export function autolinkTarget(node: SyntaxNode, slice: Slice): string | null {
    const url = node.name === "URL" ? node : node.getChild("URL");
    return url === null ? null : bareTarget(slice(url.from, url.to));
}

/** True for a `URL` node that is an address in the text, not part of a link. */
export function isBareUrl(node: SyntaxNode): boolean {
    const parent = node.parent?.name;
    return parent !== "Link" && parent !== "Image" && parent !== "LinkReference" && parent !== "Autolink";
}

/**
 * The address to open at a position, in its canonical form, or null when there
 * is no link there or the address is not allowed.
 *
 * Checked here, at the moment of opening, and not taken from anything drawn
 * earlier: what the page shows is not what decides.
 */
export function allowedAddressAt(tree: Tree, slice: Slice, position: number): string | null {
    let definitions: ReadonlyMap<string, string> | null = null;
    let target: string | null = null;
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node !== null; node = node.parent) {
        if (node.name === "Link") {
            if (isHintMarker(node, slice)) {
                // The marker of a hint block is drawn as the block's label,
                // whatever a definition makes of its brackets.
                continue;
            }
            definitions ??= collectDefinitions(tree, slice);
            const parts = linkParts(node, slice, definitions);
            // Only the text of a link opens it; its address is text to edit,
            // and a link without text is drawn as it is written. An address
            // inside the text is part of the link, which is drawn as one: the
            // link around it decides where a click goes.
            if (
                parts !== null &&
                parts.textTo > parts.textFrom &&
                position >= parts.textFrom &&
                position <= parts.textTo
            ) {
                target = parts.target;
            }
        } else if (target === null && (node.name === "Autolink" || (node.name === "URL" && isBareUrl(node)))) {
            target = autolinkTarget(node, slice);
        }
    }
    if (target === null) {
        return null;
    }
    const decision = decideLink(target);
    return decision.allowed ? decision.url : null;
}

/**
 * Whether a link has a part of a stretch of the document, in its text or in its
 * address, and whether or not it is one that is opened.
 */
export function isLinkWithin(tree: Tree, slice: Slice, from: number, to: number): boolean {
    let definitions: ReadonlyMap<string, string> | null = null;
    let found = false;
    tree.iterate({
        from,
        to,
        enter({ name, from: start, to: end, node }) {
            // The tree is asked for what touches the stretch, too.
            if (found || end <= from || start >= to) {
                return false;
            }
            if (name === "Autolink" || name === "URL") {
                found = true;
            } else if (name === "Link" && !isHintMarker(node, slice)) {
                definitions ??= collectDefinitions(tree, slice);
                found = linkParts(node, slice, definitions) !== null;
            }
            return !found;
        },
    });
    return found;
}

/** The kinds of hint block GitHub defines. Any other kind is a plain note. */
export type HintKind = "note" | "tip" | "important" | "warning" | "caution";

const HINT_KINDS: ReadonlyMap<string, HintKind> = new Map([
    ["NOTE", "note"],
    ["TIP", "tip"],
    ["IMPORTANT", "important"],
    ["WARNING", "warning"],
    ["CAUTION", "caution"],
]);

const HINT_MARKER = /^\[!([A-Za-z]+)\]$/;

/** A hint block: its kind, and where its marker stands. */
export interface Hint {
    readonly kind: HintKind;
    readonly markerFrom: number;
    readonly markerTo: number;
}

/**
 * What makes a quote a hint block: its first line starts with `[!NOTE]` or
 * another such marker. The rule is the one the plain text is derived by; a test
 * holds the two together.
 */
export function hintOf(quote: SyntaxNode, slice: Slice): Hint | null {
    const mark = quote.firstChild;
    const paragraph = mark?.nextSibling ?? null;
    const marker = paragraph?.firstChild ?? null;
    if (mark?.name !== "QuoteMark" || paragraph?.name !== "Paragraph" || marker?.name !== "Link") {
        return null;
    }
    const match = marker.from === paragraph.from ? HINT_MARKER.exec(slice(marker.from, marker.to)) : null;
    if (match?.[1] === undefined) {
        return null;
    }
    return {
        kind: HINT_KINDS.get(match[1].toUpperCase()) ?? "note",
        markerFrom: marker.from,
        markerTo: marker.to,
    };
}

/** True for the `Link` node that is the marker of a hint block, `[!NOTE]`. */
export function isHintMarker(node: SyntaxNode, slice: Slice): boolean {
    const quote = node.parent?.parent ?? null;
    return quote?.name === "Blockquote" && hintOf(quote, slice)?.markerFrom === node.from;
}

/**
 * The box of the task that follows a list marker on its line, or null.
 *
 * Only such a box stands for the marker. The parser reads a box at the start
 * of any paragraph of an item as a task; one further down leaves the marker,
 * and what stands between the two, alone. The plain text has the same rule.
 */
export function taskBoxBehind(mark: SyntaxNode, slice: Slice): SyntaxNode | null {
    const task = mark.nextSibling;
    const box = task?.name === "Task" ? task.getChild("TaskMarker") : null;
    if (box === null || box === undefined) {
        return null;
    }
    return /^[ \t]*$/.test(slice(mark.to, box.from)) ? box : null;
}

/**
 * True when a stretch of the document lies inside code: between the fences of
 * a block, inside an indented block, between the backticks of a span. What is
 * written there is shown as it is written.
 */
export function insideCode(tree: Tree, from: number, to: number): boolean {
    for (let node: SyntaxNode | null = tree.resolveInner(from, -1); node !== null; node = node.parent) {
        if (node.name === "CodeBlock") {
            return from > node.from && to <= node.to;
        }
        if (node.name === "FencedCode" || node.name === "InlineCode") {
            const marks = node.getChildren("CodeMark");
            const open = marks[0];
            const close = marks.length > 1 ? marks[marks.length - 1] : undefined;
            return open !== undefined && from >= open.to && to <= (close === undefined ? node.to : close.from);
        }
    }
    return false;
}

/** The box of a task, `[ ]` or `[x]`, at or around a position; null when there is none. */
export function taskMarkerAt(tree: Tree, position: number): SyntaxNode | null {
    for (const side of [1, -1] as const) {
        for (let node: SyntaxNode | null = tree.resolveInner(position, side); node !== null; node = node.parent) {
            if (node.name === "TaskMarker") {
                return node;
            }
        }
    }
    return null;
}

/** The box of the task a line holds, or null. */
export function taskMarkerOnLine(tree: Tree, lineFrom: number, lineTo: number): SyntaxNode | null {
    let found: SyntaxNode | null = null;
    tree.iterate({
        from: lineFrom,
        to: lineTo,
        enter(node) {
            if (found !== null) {
                return false;
            }
            if (node.name === "TaskMarker" && node.from >= lineFrom && node.to <= lineTo) {
                found = node.node;
                return false;
            }
            return true;
        },
    });
    return found;
}
