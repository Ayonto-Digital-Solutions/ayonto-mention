/**
 * Images that a text from outside has as words.
 *
 * The column names an image: "[Bild: Besuch.jpg (0f8f…)]". What is new in a
 * text that comes from the form is taken as text, because nothing says more
 * about it. An image that went out into the column and came back that way would
 * stay a name and a number, and only adding the file once more would help. So
 * an image the field knows becomes an image again.
 *
 * It knows the images its texts of this record have had, and what somebody adds
 * is in one of them at once. For any other number the words stay words: anybody
 * can write them.
 */
import { imageMarkdown } from "../../domain/imageReference";
import type { OutsideChangeResult } from "../../domain/outsideChanges";
import { readMarkdown, segmentIndexAt, sourceOffsetAt } from "../../domain/plainText";
import type { PlainTextProjection } from "../../domain/plainText";
import { IMAGE_SCHEME } from "../../domain/urlPolicy";

const IDENTIFIER = "[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}";
/** An image as the Markdown refers to it. */
const REFERENCE = new RegExp(`\\]\\(${IMAGE_SCHEME}:(${IDENTIFIER})\\)`, "g");
/** An image as the column names it. A name can have brackets, and the one that counts starts closest to the number. */
const NAMED = new RegExp(`\\[Bild: ((?:(?!\\[Bild: )[^\\n])+?) \\((${IDENTIFIER})\\)\\]`, "g");

/** So many are tried one by one where not all of them can be images. Every one of them means reading the text. */
const MOST_TRIED = 20;

/** What stands for an image as text: where in the Markdown, and the image in its place. */
interface Words {
    readonly from: number;
    readonly to: number;
    readonly image: string;
}

/** Markdown with its projection. */
interface Written {
    readonly markdown: string;
    readonly projection: PlainTextProjection;
}

function idsIn(markdown: string): string[] {
    return [...markdown.matchAll(REFERENCE)].flatMap(([, imageId]) => imageId ?? []);
}

/** The words that name a known image, the last in the Markdown first: putting an image there moves none of the others. */
function wordsIn({ markdown, projection }: Written, known: ReadonlySet<string>): Words[] {
    const { text, segments } = projection;
    const found: Words[] = [];
    for (const match of text.matchAll(NAMED)) {
        const [whole, name = "", imageId = ""] = match;
        const index = segmentIndexAt(projection, match.index);
        const segment = segments[index];
        // Where an image stands already, its first bracket is none of the Markdown.
        const image = segment?.kind === "text" && known.has(imageId) ? imageMarkdown(name, imageId) : null;
        if (segment === undefined || image === null) {
            continue;
        }
        const bracket = segment.sourceFrom + (match.index - segment.plainFrom);
        const escape = segments[index - 1];
        const isEscaped =
            escape?.sourceTo === bracket &&
            escape.plainFrom === escape.plainTo &&
            markdown.slice(escape.sourceFrom, bracket) === "\\";
        const to = sourceOffsetAt(projection, match.index + whole.length, "before");
        found.push({ from: isEscaped ? bracket - 1 : bracket, to, image });
    }
    return found.sort((one, other) => other.from - one.from);
}

/** The Markdown with images for these words. Null where that has another plain text: in code, an image is no image. */
function withImages({ markdown, projection }: Written, words: readonly Words[]): Written | null {
    const written = words.reduce((text, { from, to, image }) => text.slice(0, from) + image + text.slice(to), markdown);
    const reading = readMarkdown(written);
    return reading.projection?.text === projection.text ? { markdown: written, projection: reading.projection } : null;
}

/** For one field. What it knows is over with the record. */
export class KnownImages {
    private readonly ids = new Set<string>();

    /** The field goes on to another record. */
    forget(): void {
        this.ids.clear();
    }

    /** The field has, or had, this Markdown for the record it is at. */
    saw(markdown: string): void {
        for (const imageId of idsIn(markdown)) {
            this.ids.add(imageId);
        }
    }

    /**
     * What became of a text from outside, with the images it names as images.
     * Its plain text stays the same, character for character.
     *
     * @param before The Markdown the text was brought into.
     */
    broughtBack(result: OutsideChangeResult, before: string): OutsideChangeResult {
        const { markdown, projection, outcome } = result;
        if (projection === null || outcome === "unchanged") {
            return result;
        }
        try {
            const read = { markdown, projection };
            const words = wordsIn(read, new Set([...this.ids, ...idsIn(before)]));
            if (words.length === 0) {
                return result;
            }
            const all = withImages(read, words);
            if (all !== null) {
                return { ...result, ...all };
            }
            const fitting = words.slice(0, MOST_TRIED).filter((one) => withImages(read, [one]) !== null);
            return { ...result, ...withImages(read, fitting) };
        } catch {
            // The words say what the column says, and that is enough.
            return result;
        }
    }
}
