/**
 * Whether a clipboard, or a drag, is there for its text or for its files.
 */
import { MAX_PASTE_HTML_LENGTH, pasteToText } from "./pasteToMarkdown";

/**
 * An image in HTML. Copied from a page, it stands there alone, and its
 * alternative text is no text of its own. Outside of quotes it ends at the next
 * "<": otherwise a page full of tags that never end would be read to its end
 * once for each of them.
 */
const IMAGE_TAG = /<img\b(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi;

/**
 * Whether HTML shows text beside its images. An image can bring its data along,
 * so the length only counts without them. What is too long even then is taken
 * for text: pasting it says that it is too long, and nothing is lost unnoticed.
 */
function hasText(html: string): boolean {
    const rest = html.replace(IMAGE_TAG, "");
    return rest.length > MAX_PASTE_HTML_LENGTH || pasteToText(rest).trim() !== "";
}

/**
 * Whether there is text beside the files. The names of the files themselves are
 * none: that is what a Mac puts beside files that were copied in the Finder.
 * Text can be there as HTML alone.
 */
export function showsText(data: Pick<DataTransfer, "getData">, files: readonly File[]): boolean {
    const names = new Set(files.map(({ name }) => name.normalize()));
    const lines = data.getData("text/plain").split(/[\r\n]+/);
    return (
        lines.some((line) => line.trim() !== "" && !names.has(line.trim().normalize())) ||
        hasText(data.getData("text/html"))
    );
}
