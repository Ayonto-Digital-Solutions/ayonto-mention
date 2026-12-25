/**
 * Whether a clipboard, or a drag, is there for its text or for its files.
 */
import { pasteToText } from "./pasteToMarkdown";

/** An image in HTML. Copied from a page, it stands there alone, and its alternative text is no text of its own. */
const IMAGE_TAG = /<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;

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
        pasteToText(data.getData("text/html").replace(IMAGE_TAG, "")).trim() !== ""
    );
}
