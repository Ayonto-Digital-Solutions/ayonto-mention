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
 * The steps: `paste/precheck` looks at the HTML as text and keeps from the
 * parser what would grow in it. `paste/nodes` has the rest parsed and reads the
 * document once into records of its own — it is the only file that touches the
 * document, and it asks through the prototypes, never a node itself.
 * `paste/collect` reads those records into a small model of blocks and
 * formatted runs, taking nothing from an element but its name, a few attributes
 * and a few style declarations. `paste/blocks` and `paste/inline` write Markdown
 * from that model, and `paste/escape` makes sure the text in it reads as text.
 * Every link and image address passes `urlPolicy` on the way.
 *
 * Whatever is pasted, the conversion does not throw, and its own work has an end:
 * HTML longer than `MAX_PASTE_HTML_LENGTH` is not parsed, nor is HTML the parser
 * could make too much of (`paste/precheck`); a document that takes more reads
 * than `MAX_NODE_READS` in `paste/nodes` allows, or more of its attributes than
 * `MAX_ATTRIBUTE_CHARACTERS`, is not converted to the end. In these cases, and
 * when the document cannot be read at all, there is no Markdown: the caller
 * inserts the plain text of the clipboard instead.
 *
 * That is no promise about the parser. It works before anything here can count,
 * and nothing here can interrupt it. The check in front keeps from it the shapes
 * that are known to be costly; the worst that is let through still takes a
 * browser some seconds.
 */
import { renderBlocks } from "./paste/blocks";
import { collectBlocks } from "./paste/collect";
import type { Block } from "./paste/model";
import { MAX_PASTE_HTML_LENGTH, TooManyNodes, countCharacters, readPasted } from "./paste/nodes";
import type { PastedElement } from "./paste/nodes";
import { growsTooFar } from "./paste/precheck";
import { textOfBlocks } from "./paste/text";
import type { UrlPolicy } from "./urlPolicy";

export { MAX_PASTE_HTML_LENGTH } from "./paste/nodes";

/**
 * Why pasted HTML was not converted.
 *
 * `too-long`:          it is longer than `MAX_PASTE_HTML_LENGTH`, and was not
 *                      parsed;
 * `too-many-elements`: the parser could make far more of it than is written in
 *                      it, and it was not parsed: build or move too many
 *                      elements, open too many formats again, or copy too many
 *                      attributes; or it has too many elements inside one
 *                      another, or too many that are costly to a browser (the
 *                      limits in `paste/precheck`);
 * `too-many-nodes`:    it took more than one conversion does: more nodes to
 *                      read, or more of what they say in their attributes to
 *                      read and to write (`MAX_NODE_READS` and
 *                      `MAX_ATTRIBUTE_CHARACTERS` in `paste/nodes`);
 * `unreadable`:        it could not be read — it is no text, it nests deeper
 *                      than the call stack allows, or the platform has no
 *                      parser for it.
 */
export type PasteFailure = "too-long" | "too-many-elements" | "too-many-nodes" | "unreadable";

/**
 * The Markdown pasted HTML became, or the reason there is none.
 *
 * `cause` is what was thrown, where something was: without it a fault in this
 * code looks like a clipboard nobody can read. Its message can quote what was
 * pasted, so it is for whoever looks for the fault and not for a log or the page.
 */
export type PasteReading =
    | { readonly markdown: string; readonly failure: null }
    | { readonly markdown: null; readonly failure: Exclude<PasteFailure, "unreadable"> }
    | { readonly markdown: null; readonly failure: "unreadable"; readonly cause?: unknown };

/** What the HTML holds, and the document it was read from; or why it was not read. Can throw. */
function blocksIn(
    html: string,
    policy: UrlPolicy
): { readonly root: PastedElement; readonly blocks: readonly Block[] } | Exclude<PasteFailure, "too-many-nodes"> {
    // A caller that is not checked by the compiler can hand over anything;
    // a list holding one long text has a length of one.
    if (typeof html !== "string") {
        return "unreadable";
    }
    if (html.length > MAX_PASTE_HTML_LENGTH) {
        return "too-long";
    }
    if (growsTooFar(html)) {
        return "too-many-elements";
    }
    const root = readPasted(html);
    return root === null ? "unreadable" : { root, blocks: collectBlocks(root, policy) };
}

/**
 * Converts the HTML part of the clipboard to Markdown, or says why not.
 *
 * Never throws, whatever it is handed, and ends its own work at the limits above;
 * how long the platform takes to parse the HTML is not in its hands.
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
        const read = blocksIn(html, policy);
        return typeof read === "string"
            ? { markdown: null, failure: read }
            : {
                  markdown: renderBlocks(read.blocks, (characters) => countCharacters(read.root, characters)),
                  failure: null,
              };
    } catch (error) {
        return isTooManyNodes(error)
            ? { markdown: null, failure: "too-many-nodes" }
            : { markdown: null, failure: "unreadable", cause: error };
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

/**
 * The text that the HTML part of the clipboard shows, for a field that takes
 * nothing but text and a clipboard that has none of its own.
 *
 * It is read under the same limits as for Markdown, and never becomes Markdown
 * on the way: an asterisk in it is an asterisk. Never throws. An empty string
 * when there is nothing to see in the HTML, or when it was not read.
 */
export function pasteToText(html: string): string {
    try {
        const read = blocksIn(html, {});
        return typeof read === "string" ? "" : textOfBlocks(read.blocks);
    } catch {
        return "";
    }
}
