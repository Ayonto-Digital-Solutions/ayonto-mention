/**
 * Which image a piece of Markdown points to.
 *
 * On its own because the plain text asks as well as the editor, and both have
 * to answer the same: an image that shows is one the column names by its
 * identifier, and the other way round.
 */
import { checkUrl } from "./urlPolicy";
import type { ImageScheme } from "./urlPolicy";

/** The scheme of the references this product writes and shows. */
export const IMAGE_SCHEME: ImageScheme = "ayonto-richtextfile";

/**
 * The identifier of the image a destination refers to, or null for any other
 * destination. What is returned is a GUID in lower case and nothing else, so an
 * address can be built from it.
 */
export function imageIdIn(destination: string): string | null {
    const decision = checkUrl(destination, "image");
    return decision.allowed && decision.scheme === IMAGE_SCHEME ? (decision.imageId ?? null) : null;
}

/**
 * The same for all that stands behind the name of an image in Markdown, from
 * the "]" to the end. Only the one spelling this product writes counts: with a
 * title, with a blank, in angle brackets or by a definition elsewhere in the
 * text, it is somebody's own Markdown.
 */
export function imageIdBehind(written: string): string | null {
    const start = `](${IMAGE_SCHEME}:`;
    if (!written.startsWith(start) || !written.endsWith(")")) {
        return null;
    }
    const imageId = imageIdIn(written.slice(2, -1));
    // The check takes blanks around an address. This spelling has none.
    return imageId !== null && written === `${start}${imageId})` ? imageId : null;
}
