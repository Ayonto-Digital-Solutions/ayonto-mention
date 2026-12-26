/**
 * The text of a copy with its images as images.
 *
 * What is copied from an editor goes in as text where its formatting cannot
 * stand: bold text at the end of bold text, or a link that was cut through.
 * An image is more than its formatting. As text it would be a name and a number
 * nobody can make an image of again.
 */
import { canonicalPlainText, toPlainText } from "../../domain/plainText";
import { writePlainText } from "../../domain/plainTextEscape";
import { markdownLanguage } from "../language";
import { ownImage } from "./ownImage";

/** Characters no text has: each stands for one image while the text around them is written as Markdown. */
const FIRST_PLACE = 0xe000;
const PLACES = /[\ue000-\uf8ff]/g;

interface Named {
    readonly image: string;
    /** What the column says for it. In a heading of the first level its name is in capitals. */
    readonly names: readonly string[];
    /** How often it is there. */
    count: number;
}

/** The images of a piece of Markdown, as they are written there. */
function imagesOf(markdown: string): readonly Named[] {
    const found = new Map<string, Named>();
    markdownLanguage.parser.parse(markdown).iterate({
        enter: ({ node, from, to }) => {
            if (ownImage(node, (start, end) => markdown.slice(start, end)) !== null) {
                const image = markdown.slice(from, to);
                const [name, inCapitals] = [toPlainText(image), toPlainText(`# ${image}`)];
                const named = found.get(name) ?? { image, names: name === inCapitals ? [name] : [name, inCapitals], count: 0 };
                named.count++;
                found.set(name, named);
            }
        },
    });
    return [...found.values()];
}

/**
 * Markdown for the text of a copy that has nothing of its formatting but the
 * images. Null without any, and where it would not have the text of the copy.
 */
export function textWithImages(markdown: string, text: string): string | null {
    if (text.search(PLACES) !== -1) {
        return null;
    }
    const images = imagesOf(markdown);
    let marked = text;
    for (const [index, { names, count }] of images.entries()) {
        const parts = names.reduce((some, name) => some.flatMap((part) => part.split(name)), [marked]);
        if (parts.length - 1 > count) {
            // The same words stand there as text, too, and nothing says which of them are the image.
            return null;
        }
        marked = parts.join(String.fromCharCode(FIRST_PLACE + index));
    }
    if (marked === text) {
        return null;
    }
    const imageAt = (place: string): string => images[place.charCodeAt(0) - FIRST_PLACE]?.image ?? "";
    const expected = canonicalPlainText(marked).replace(PLACES, (place) => toPlainText(imageAt(place)));
    // A sign can be text next to a letter and formatting next to an image. Then
    // each piece is written for itself, as if nothing stood beside it. An
    // address that goes on into the image cannot be written at all.
    const ways = [
        () => writePlainText(marked).markdown,
        () => marked.replace(/[^\ue000-\uf8ff]+/g, (piece) => writePlainText(piece).markdown),
    ];
    for (const way of ways) {
        const written = way().replace(PLACES, imageAt);
        if (toPlainText(written) === expected) {
            return written;
        }
    }
    return null;
}
