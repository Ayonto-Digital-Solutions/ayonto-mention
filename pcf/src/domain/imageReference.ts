/**
 * How a text refers to an image kept in the environment:
 *
 *     ![Besuch.jpg](ayonto-image:0f8fad5b-d9cb-469f-a165-70867728950e)
 *
 * There is this one spelling. Which identifiers count, `urlPolicy.ts` decides;
 * the column names the same image, with its identifier, so that it can be found:
 *
 *     [Bild: Besuch.jpg (0f8fad5b-d9cb-469f-a165-70867728950e)]
 */
import { imageIdIn } from "./imageTarget";
import { canonicalPlainText, toPlainText } from "./plainText";
import { escapePlainText } from "./plainTextEscape";
import { IMAGE_SCHEME } from "./urlPolicy";

/**
 * The Markdown that shows an image under a name. Null when `imageId` is no
 * identifier, or when no way of writing the name reads back as that name.
 */
export function imageMarkdown(name: string, imageId: string): string | null {
    const destination = `${IMAGE_SCHEME}:${imageId}`;
    if (imageIdIn(destination) !== imageId) {
        return null;
    }
    const shown = `[Bild: ${canonicalPlainText(name)} (${imageId})]`;
    for (const strength of ["light", "full"] as const) {
        const markdown = `![${escapePlainText(name, strength, false)}](${destination})`;
        if (toPlainText(markdown) === shown) {
            return markdown;
        }
    }
    return null;
}
