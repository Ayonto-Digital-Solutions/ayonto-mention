/**
 * Turns the HTML that Word, Outlook or a browser put on the clipboard into
 * Markdown.
 *
 * The editor stores Markdown, and raw HTML is never rendered anywhere in this
 * product. So what is pasted has to arrive as Markdown or not at all: headings,
 * lists, tables and emphasis are carried over, everything else is reduced to its
 * text, and nothing of the markup itself survives.
 *
 * How the HTML is read is the part that must not go wrong. It is parsed by
 * `DOMParser` into a document of its own that belongs to no window — scripts in
 * it do not run, event handlers are never compiled, images and frames are not
 * fetched. That document is only read. It is never assigned to `innerHTML`,
 * never inserted anywhere, and no node of it is moved into the page.
 *
 * The steps: `paste/nodes` reads the document once into records of its own —
 * it is the only file that touches the document, and it asks through the
 * prototypes, never a node itself. `paste/collect` reads those records into a
 * small model of blocks and formatted runs, taking nothing from an element but
 * its name, a few attributes and a few style declarations. `paste/blocks` and
 * `paste/inline` write Markdown from that model, and `paste/escape` makes sure
 * the text in it reads as text. Every link and image address passes `urlPolicy`
 * on the way.
 *
 * Whatever is pasted, the conversion does not throw, and its own work has an
 * end: HTML longer than `MAX_PASTE_HTML_LENGTH` is not parsed; a document that
 * takes more reads than `MAX_NODE_READS` in `paste/nodes` allows, or more of
 * its attributes than `MAX_ATTRIBUTE_CHARACTERS`, is not converted to the end.
 * In these cases, and when the document cannot be read at all, there is no
 * Markdown: the caller inserts the plain text of the clipboard instead. What
 * the parser of the platform does with the HTML before any of it can be
 * counted is not bounded by this; `MAX_NODE_READS` says what that means.
 */
import { renderBlocks } from "./paste/blocks";
import { collectBlocks } from "./paste/collect";
import { MAX_PASTE_HTML_LENGTH, TooManyNodes, countCharacters, readPasted } from "./paste/nodes";
import type { UrlPolicy } from "./urlPolicy";

export { MAX_PASTE_HTML_LENGTH } from "./paste/nodes";

/**
 * Why pasted HTML was not converted.
 *
 * `too-long`:       it is longer than `MAX_PASTE_HTML_LENGTH`, and was not parsed;
 * `too-many-nodes`: it took more than one conversion does: more nodes to
 *                   read, or more of what they say in their attributes to
 *                   read and to write (`MAX_NODE_READS` and
 *                   `MAX_ATTRIBUTE_CHARACTERS` in `paste/nodes`);
 * `unreadable`:     it could not be read — it is no text, it nests deeper
 *                   than the call stack allows, or the platform has no parser
 *                   for it.
 */
export type PasteFailure = "too-long" | "too-many-nodes" | "unreadable";

/** The Markdown pasted HTML became, or the reason there is none. */
export type PasteReading =
    | { readonly markdown: string; readonly failure: null }
    | { readonly markdown: null; readonly failure: PasteFailure };

/**
 * Converts the HTML part of the clipboard to Markdown, or says why not.
 *
 * Never throws, whatever it is handed, and ends its own work at the limits
 * above; how long the platform takes to parse the HTML is not in its hands.
 * With a failure nothing of the HTML is to be used: the caller inserts the
 * plain text of the clipboard and tells the user that the formatting was left
 * behind.
 *
 * @param html The `text/html` flavour of the clipboard, as it was put there.
 * @param policy The same policy every renderer uses. Without one, external
 *   images are off.
 */
export function readPaste(html: string, policy: UrlPolicy = {}): PasteReading {
    try {
        // A caller that is not checked by the compiler can hand over anything;
        // a list holding one long text has a length of one.
        if (typeof html !== "string") {
            return { markdown: null, failure: "unreadable" };
        }
        if (html.length > MAX_PASTE_HTML_LENGTH) {
            return { markdown: null, failure: "too-long" };
        }
        const root = readPasted(html);
        return root === null
            ? { markdown: null, failure: "unreadable" }
            : {
                  markdown: renderBlocks(collectBlocks(root, policy), (characters) => countCharacters(root, characters)),
                  failure: null,
              };
    } catch (error) {
        return { markdown: null, failure: isTooManyNodes(error) ? "too-many-nodes" : "unreadable" };
    }
}

/**
 * Whether what was thrown is one of the limits of a conversion.
 *
 * Anything can be thrown — a policy is the caller's object — and asking what
 * a thing is can throw in turn. This does not.
 */
function isTooManyNodes(thrown: unknown): boolean {
    try {
        return thrown instanceof TooManyNodes;
    } catch {
        return false;
    }
}

/**
 * Converts the HTML part of the clipboard to Markdown.
 *
 * Carried over: headings, paragraphs, line breaks, bold, italic, strike-through,
 * inline code, code blocks, links, nested lists, numbered lists with their start
 * number, task lists, quotes, tables with column alignment, and rules. Images
 * are kept where the URL check allows their address and are replaced by their
 * alternative text otherwise; links whose address is refused keep their text.
 *
 * Never throws. Where `readPaste` reports a failure this returns an empty
 * string; a caller that has to tell that from HTML with nothing in it calls
 * `readPaste`.
 *
 * @param html The `text/html` flavour of the clipboard, as it was put there.
 * @param policy The same policy every renderer uses. Without one, external
 *   images are off.
 * @returns Markdown without a trailing line break; an empty string when the
 *   HTML holds nothing a reader would have seen, or was not converted.
 */
export function pasteToMarkdown(html: string, policy: UrlPolicy = {}): string {
    return readPaste(html, policy).markdown ?? "";
}
