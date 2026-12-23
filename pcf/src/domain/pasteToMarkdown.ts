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
 * The steps: `paste/collect` reads the document into a small model of blocks and
 * formatted runs, taking nothing from an element but its name, a few attributes
 * and a few style declarations. `paste/blocks` and `paste/inline` write Markdown
 * from that model, and `paste/escape` makes sure the text in it reads as text.
 * Every link and image address passes `urlPolicy` on the way.
 */
import { renderBlocks } from "./paste/blocks";
import { collectBlocks } from "./paste/collect";
import type { UrlPolicy } from "./urlPolicy";

/**
 * Converts the HTML part of the clipboard to Markdown.
 *
 * Carried over: headings, paragraphs, line breaks, bold, italic, strike-through,
 * inline code, code blocks, links, nested lists, numbered lists with their start
 * number, task lists, quotes, tables with column alignment, and rules. Images
 * are kept where the URL check allows their address and are replaced by their
 * alternative text otherwise; links whose address is refused keep their text.
 *
 * @param html The `text/html` flavour of the clipboard, as it was put there.
 * @param policy The same policy every renderer uses. Without one, external
 *   images are off.
 * @returns Markdown without a trailing line break; an empty string when the
 *   HTML holds nothing a reader would have seen.
 */
export function pasteToMarkdown(html: string, policy: UrlPolicy = {}): string {
    const pasted = new DOMParser().parseFromString(html, "text/html");
    return renderBlocks(collectBlocks(pasted.documentElement, policy));
}
