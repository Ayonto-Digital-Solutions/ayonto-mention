/**
 * Small readers for the pasted document.
 *
 * They work on the records `paste/nodes` read the document into, never on the
 * document itself, and they only read.
 */
import { append } from "./model";
import { attributeOf, partsOf } from "./nodes";
import type { PastedElement, PastedNode } from "./nodes";
import { MAX_SCRIPT_LEVELS, scriptOf, writtenAsScript } from "./scripts";
import type { Script } from "./scripts";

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
export function isDropped(name: string): boolean {
    return DROPPED.has(name) || /^[vm]:/.test(name) || (name.startsWith("o:") && name !== "o:p");
}

function isElement(node: PastedNode): node is PastedElement {
    return node.kind === "element";
}

/** The elements directly inside an element. */
export function elementsIn(element: PastedElement): PastedElement[] {
    return partsOf(element).filter(isElement);
}

/** The first element directly inside an element, or null when it holds none. */
export function firstElementIn(element: PastedElement): PastedElement | null {
    return partsOf(element).find(isElement) ?? null;
}

/**
 * Puts what stands inside `holder` on a list of what is still to be read, the
 * first of it on top.
 */
export function queueParts<Other>(waiting: (PastedNode | Other)[], holder: PastedElement): void {
    append<PastedNode | Other>(waiting, partsOf(holder).slice().reverse());
}

/**
 * The first element below `root`, in the order of the document, that `wanted`
 * holds for; null when there is none. `root` itself is not asked.
 *
 * Walks the tree with a list of what is still to be looked at and not by
 * recursion: how deep the markup goes is no concern here.
 */
export function firstBelow(root: PastedElement, wanted: (element: PastedElement) => boolean): PastedElement | null {
    const waiting: PastedNode[] = [];
    queueParts(waiting, root);
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
        if (isElement(next)) {
            if (wanted(next)) {
                return next;
            }
            queueParts(waiting, next);
        }
    }
    return null;
}

/** The declarations of a `style` attribute, names and values in lower case. */
export type Style = ReadonlyMap<string, string>;

/**
 * Reads the `style` attribute as text.
 *
 * Not through the element's computed style: that keeps only what the browser
 * understands, and Word says the things that matter here — which paragraph is
 * a list item, what is hidden — in properties of its own.
 */
export function readStyle(element: PastedElement): Style {
    const declarations = new Map<string, string>();
    for (const declaration of (attributeOf(element, "style") ?? "").split(";")) {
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
export function isHidden(element: PastedElement, style: Style): boolean {
    return (
        attributeOf(element, "hidden") !== null ||
        style.get("display") === "none" ||
        style.get("mso-hide") === "all"
    );
}

/** True for an element whose content is read: neither dropped for what it is nor hidden. */
export function isShown(element: PastedElement): boolean {
    return !isDropped(element.name) && !isHidden(element, readStyle(element));
}

/**
 * Control characters but for tab, line feed, form feed and carriage return,
 * which are whitespace. Those from U+0080 on are left alone; the parser reads
 * most references to them as the letters Windows has in their place.
 */
const CONTROLS = /(?![\t\n\f\r\u0080-\u009f])\p{Cc}/gu;

/** Text without control characters. Nobody sees them, and no text needs them — nor does code. */
export function withoutControls(text: string): string {
    return text.replace(CONTROLS, "");
}

/**
 * The text of an element as it stands, `<br>` read as a line break, dropped
 * and hidden elements left out, raised and lowered text written as such, and no
 * control characters. For preformatted text, where whitespace is content.
 *
 * Walks the tree with a list of what is still to be read rather than by
 * recursion: neither the depth of the markup nor the work it takes is a
 * concern here.
 */
export function plainText(root: PastedElement): string {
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
    const waiting: (PastedNode | Raised)[] = [];

    queueParts(waiting, root);
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
        if (!("kind" in next)) {
            // The end of a raised element. What it is written as is text to the one around it.
            raised.pop();
            add(writtenAsScript(next.text, next.script));
        } else if (next.kind === "text") {
            add(withoutControls(next.text));
        } else if (isElement(next) && isShown(next)) {
            const script = raised.length < MAX_SCRIPT_LEVELS ? scriptOf(next.name, readStyle(next)) : null;
            if (next.name === "br") {
                add("\n");
            } else if (script !== null) {
                const entry: Raised = { script, text: "" };
                raised.push(entry);
                waiting.push(entry);
            }
            queueParts(waiting, next);
        }
    }
    return pieces.join("");
}
