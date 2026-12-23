import type { PlainTextProjection } from "../../src/domain/plainText";

/**
 * What a "text" segment may show for one UTF-16 unit of Markdown other than the
 * unit itself. Written out here by hand, apart from the code that does it.
 */
function standsFor(source: string): string {
    const code = source.charCodeAt(0);
    if (source === "<") {
        return "‹";
    }
    if (source === ">") {
        return "›";
    }
    if (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || code >= 0xfffe) {
        return "\ufffd";
    }
    return source;
}

/** Half a surrogate pair: a high one without a low one behind it, a low one without a high one in front. */
export const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** The letters and digits of a text, in capitals. */
function lettersOf(text: string): string {
    return (text.toUpperCase().match(/[\p{L}\p{N}]/gu) ?? []).join("");
}

function isSubsequence(needle: string, haystack: string): boolean {
    let found = 0;
    for (const char of haystack) {
        if (needle.startsWith(char, found)) {
            found += char.length;
        }
    }
    return found === needle.length;
}

/**
 * The marks that are allowed to hold letters or digits the plain text does not
 * show. Each is one piece of markup as a whole, and nothing else: a mark that
 * swallowed the text next to it fits none of them.
 */
const KNOWN_MARKS: readonly RegExp[] = [
    // A character reference, shown as its character.
    /^&(?:#\d+|#[xX][0-9a-fA-F]+|\w+);$/,
    // A reference to a footnote and the label of its definition, shown as a number.
    /^\[\^[^\]\s[]+\]$/,
    /^[ \t>]*\[\^[^\]\s[]+\]:[ \t]*$/,
    // The marker of a hint block, shown as the block's word.
    /^[ \t>\n]*\[![A-Za-z]+\][ \t>\n]*$/,
    // The address, title or label behind a link or an image; an image without a text.
    /^\](?:\([^]*\)|\[[^\]]*\])$/,
    /^\]\([^()]*$/,
    /^[ \t>\n]+(?:"[^]*"|'[^]*'|\([^]*\))[ \t>\n]*\)$/,
    /^!\[[ \t\n]*\](?:\([^]*\)|\[[^\]]*\])$/,
    // The fence of a code block with its info; both fences of a block without code.
    /^\n?[ \t>]*(?:`{3,}|~{3,})[^\n]*\n?$/,
    /^[ \t>]*(?:`{3,}|~{3,})[^\n]*\n[ \t>]*(?:`{3,}|~{3,})[ \t]*$/,
    // The number of a list item, which counts on from the first.
    /^\d{1,9}[.)]$/,
    // The box of a task, alone or behind its marker.
    /^(?:[-+*][ \t]+)?\[[ xX]\]$/,
];

/**
 * Fails unless the segments account for every character of the plain text and
 * of the Markdown exactly once, every "text" segment is a
 * character-for-character copy, and no mark hides text.
 *
 * The Markdown the positions refer to is the given one with "\n" line ends.
 * Brought into that form here by hand, apart from the code that does it.
 */
export function expectSoundMapping(given: string, projection: PlainTextProjection): void {
    const context = JSON.stringify(given);
    const markdown = given.split("\r\n").join("\n").split("\r").join("\n");
    const seen = new Uint8Array(markdown.length);
    let plain = 0;

    for (const segment of projection.segments) {
        if (segment.plainFrom !== plain || segment.plainTo < segment.plainFrom) {
            throw new Error(`plain text not covered in order at ${plain}: ${context}`);
        }
        plain = segment.plainTo;

        if (segment.sourceTo < segment.sourceFrom || segment.sourceTo > markdown.length) {
            throw new Error(`segment outside the Markdown: ${context}`);
        }
        for (let index = segment.sourceFrom; index < segment.sourceTo; index++) {
            if (seen[index] === 1) {
                throw new Error(`Markdown character ${index} used twice: ${context}`);
            }
            seen[index] = 1;
        }

        const shown = projection.text.slice(segment.plainFrom, segment.plainTo);
        const source = markdown.slice(segment.sourceFrom, segment.sourceTo);

        if (segment.kind === "text") {
            if (shown.length !== source.length) {
                throw new Error(`text segment changes length: ${context}`);
            }
            // The differences allowed: the swaps above, "＆" for "&", capitals,
            // and U+FFFD for half a surrogate pair. Whether a half was rightly
            // taken for one is checked where the plain text is looked at as a whole.
            const expected = Array.from({ length: source.length }, (_value, index) => {
                const unit = source.charAt(index);
                const half = unit >= "\ud800" && unit <= "\udfff" && shown.charAt(index) === "\ufffd";
                return half ? "\ufffd" : standsFor(unit);
            });
            const plainly = (text: string): string => text.replace(/＆/g, "&").toLowerCase();
            if (shown !== expected.join("") && plainly(shown) !== plainly(expected.join(""))) {
                throw new Error(`text segment is not a copy (${JSON.stringify(shown)}): ${context}`);
            }
            continue;
        }

        // A mark stands for markup. Whatever it holds that a person would read
        // has to be in what it shows, unless it is markup that is known to
        // carry an address, a title, a label or the like.
        const letters = lettersOf(source);
        if (letters !== "" && !KNOWN_MARKS.some((known) => known.test(source)) && !isSubsequence(letters, lettersOf(shown))) {
            throw new Error(
                `the mark ${JSON.stringify(source)} shows ${JSON.stringify(shown)} and hides text: ${context}`,
            );
        }
    }

    if (plain !== projection.text.length) {
        throw new Error(`plain text not covered to its end: ${context}`);
    }
    const missing = seen.indexOf(0);
    if (missing !== -1) {
        throw new Error(`Markdown character ${missing} belongs to no segment: ${context}`);
    }
}
