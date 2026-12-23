/**
 * Small readers for the parsed clipboard document.
 *
 * Everything here only reads. The document comes from `DOMParser` and belongs
 * to no window: its scripts do not run and its images are not fetched. Nothing
 * in the conversion writes to it, moves a node out of it, or touches the page
 * the control lives in.
 */

export const ELEMENT_NODE = 1;
export const TEXT_NODE = 3;

/**
 * Elements whose content is never text a reader was shown: code, styles,
 * embedded documents, media, form controls, and the settings Office writes into
 * its HTML. They are skipped together with everything inside them.
 */
const DROPPED = new Set([
    "applet", "area", "audio", "base", "canvas", "datalist", "embed", "frame", "frameset", "head",
    "iframe", "input", "link", "map", "math", "meta", "noembed", "noframes", "noscript", "object",
    "optgroup", "option", "param", "script", "select", "source", "style", "svg", "template",
    "textarea", "title", "track", "video", "xml",
]);

/**
 * True for an element that is skipped with all of its content.
 *
 * Office marks its own elements with a prefix. `o:p` is an empty paragraph mark
 * and `w:`/`st1:` elements wrap ordinary text, so those are read through; vector
 * graphics (`v:`), formulas (`m:`) and the remaining `o:` elements are not text.
 */
/**
 * The element children of an element.
 *
 * Read from sibling to sibling and not from `children`: that list is a live
 * collection which not every DOM walks through in one pass.
 */
export function childElements(element: Element): Element[] {
    const found: Element[] = [];
    for (let child = element.firstElementChild; child !== null; child = child.nextElementSibling) {
        found.push(child);
    }
    return found;
}

export function isDropped(name: string): boolean {
    return DROPPED.has(name) || /^[vm]:/.test(name) || (name.startsWith("o:") && name !== "o:p");
}

/** The declarations of a `style` attribute, names and values in lower case. */
export type Style = ReadonlyMap<string, string>;

/**
 * Reads the `style` attribute as text.
 *
 * Not through `element.style`: that keeps only what the browser understands,
 * and Word says the things that matter here — which paragraph is a list item,
 * what is hidden — in properties of its own.
 */
export function readStyle(element: Element): Style {
    const declarations = new Map<string, string>();
    for (const declaration of (element.getAttribute("style") ?? "").split(";")) {
        const colon = declaration.indexOf(":");
        if (colon > 0) {
            declarations.set(
                declaration.slice(0, colon).trim().toLowerCase(),
                declaration
                    .slice(colon + 1)
                    .replace(/!\s*important\s*$/i, "")
                    .trim()
                    .toLowerCase()
            );
        }
    }
    return declarations;
}

/** True for content the source did not show. */
export function isHidden(element: Element, style: Style): boolean {
    return (
        element.hasAttribute("hidden") ||
        style.get("display") === "none" ||
        style.get("mso-hide") === "all"
    );
}

/** True for an element whose content is read: neither dropped for what it is nor hidden. */
export function isShown(element: Element): boolean {
    return !isDropped(element.localName) && !isHidden(element, readStyle(element));
}

/**
 * The text of an element as it stands, `<br>` read as a line break, dropped
 * and hidden elements left out. For preformatted text, where whitespace is
 * content.
 *
 * Walks the tree with the document's own walker rather than by recursion, so
 * the depth of the markup is no concern here.
 */
export function plainText(root: Element): string {
    const SHOW_ELEMENTS_AND_TEXT = 0x5;
    const FILTER_ACCEPT = 1;
    const FILTER_REJECT = 2;
    const walker = root.ownerDocument.createTreeWalker(root, SHOW_ELEMENTS_AND_TEXT, {
        acceptNode: (node) =>
            node.nodeType === ELEMENT_NODE && !isShown(node as Element) ? FILTER_REJECT : FILTER_ACCEPT,
    });

    let text = "";
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.nodeType === TEXT_NODE) {
            text += (node as Text).data;
        } else if ((node as Element).localName === "br") {
            text += "\n";
        }
    }
    return text;
}
