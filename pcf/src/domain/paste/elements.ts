/**
 * What the conversion knows about an element from its name alone: which
 * elements are blocks.
 */

/**
 * A map, not an object literal: element names come from the pasted document,
 * and `<constructor>` must not find anything here.
 */
export const HEADING_LEVELS: ReadonlyMap<string, number> = new Map([
    ["h1", 1],
    ["h2", 2],
    ["h3", 3],
    ["h4", 4],
    ["h5", 5],
    ["h6", 6],
]);
export const PREFORMATTED: ReadonlySet<string> = new Set(["pre", "xmp", "listing", "plaintext"]);
export const LISTS: ReadonlySet<string> = new Set(["ul", "ol", "menu", "dir"]);

/** Elements that end the paragraph before them and start a new one after them. */
const CONTAINERS = new Set([
    "address", "article", "aside", "body", "caption", "center", "dd", "details", "dialog", "div",
    "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "header", "hgroup", "html",
    "legend", "li", "main", "nav", "p", "search", "section", "summary", "tbody", "td", "tfoot", "th",
    "thead", "tr",
]);

/**
 * True for an element that stands as a block: it ends the line in front of it,
 * and what its style says about the position of text says nothing about its
 * own.
 */
export function isBlockLevel(name: string): boolean {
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
