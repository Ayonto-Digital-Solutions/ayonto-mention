/**
 * Small readers for the parsed clipboard document.
 *
 * Everything here only reads. The document comes from `DOMParser` and belongs
 * to no window: its scripts do not run and its images are not fetched. Nothing
 * in the conversion writes to it, moves a node out of it, or touches the page
 * the control lives in.
 */
import { MAX_SCRIPT_LEVELS, scriptOf, writtenAsScript } from "./scripts";
import type { Script } from "./scripts";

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
 * and hidden elements left out, raised and lowered text written as such. For
 * preformatted text, where whitespace is content.
 *
 * Walks the tree with a list of what is still to be read rather than by
 * recursion, and never asks a node where in the tree it is: neither the depth
 * of the markup nor the work it takes is a concern here.
 */
export function plainText(root: Element): string {
    /** A raised or lowered element that is being read, with its text so far. */
    interface Raised {
        readonly script: Script;
        text: string;
    }

    // Collected piece by piece and joined once: a text that is added to and cut
    // again and again is copied every time.
    const pieces: string[] = [];
    /** The raised and lowered elements that are being read, the innermost last. */
    const raised: Raised[] = [];
    const add = (text: string): void => {
        const innermost = raised[raised.length - 1];
        if (innermost === undefined) {
            pieces.push(text);
        } else {
            innermost.text += text;
        }
    };

    /** What is still to be read, the next on top. A raised element stands below its content, as its own end. */
    const waiting: (Node | Raised)[] = [];
    const queue = (holder: Node): void => {
        for (let child = holder.lastChild; child !== null; child = child.previousSibling) {
            waiting.push(child);
        }
    };

    queue(root);
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
        if (!("nodeType" in next)) {
            // The end of a raised element. What it is written as is text to the one around it.
            raised.pop();
            add(writtenAsScript(next.text, next.script));
        } else if (next.nodeType === TEXT_NODE) {
            add((next as Text).data);
        } else if (next.nodeType === ELEMENT_NODE && isShown(next as Element)) {
            const element = next as Element;
            const script = raised.length < MAX_SCRIPT_LEVELS ? scriptOf(element.localName, readStyle(element)) : null;
            if (element.localName === "br") {
                add("\n");
            } else if (script !== null) {
                const entry: Raised = { script, text: "" };
                raised.push(entry);
                waiting.push(entry);
            }
            queue(element);
        }
    }
    return pieces.join("");
}
