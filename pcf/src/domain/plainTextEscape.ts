/**
 * Plain text written as Markdown that means exactly that text.
 *
 * Text that reaches a field from outside the editor — a flow appending a line, a
 * person correcting a word in a view — is plain text. Put into the Markdown as
 * it is, a line starting with "#" would turn into a heading and a pair of
 * asterisks into bold. So it is escaped: the Markdown this module writes has the
 * given text as its plain text, character for character.
 *
 * There are two strengths. The light one escapes only what would otherwise be
 * read as markup and leaves ordinary prose, addresses and numbers alone, so the
 * Markdown stays readable. The full one escapes every ASCII punctuation mark,
 * which CommonMark guarantees to mean the mark itself. The light one is the
 * rule; the full one is what a line falls back to when the light one does not
 * give the text back, and what all of a text is written in when its Markdown
 * cannot be read back to check.
 */
import { PUNCTUATION, startsWithCharacterReference } from "./markdownSyntax";
import { canonicalPlainText, readMarkdown } from "./plainText";
import type { PlainTextProjection } from "./plainText";

/** How much is escaped: only what would be markup, or every punctuation mark. */
export type EscapeStrength = "light" | "full";

/** Every ASCII punctuation mark: the characters a backslash makes mean themselves. */
export const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;

/** Plain text written as Markdown, and what reading that Markdown back gave. */
export interface WrittenPlainText {
    readonly markdown: string;
    /**
     * The projection of `markdown`, whose text is the plain text that was
     * written. Null when the Markdown was not read back; it is then the fully
     * escaped text, which means that text by the rules of CommonMark but was not
     * checked against it. Null as well if it was read and came back as another
     * text — which those rules exclude. `readBack` says which of the two it is.
     */
    readonly projection: PlainTextProjection | null;
    /**
     * True when the reader gave a projection for `markdown`. Without a
     * projection here that is an error in the escaping: the text that was read
     * is another one. False when the reader gave none — the text or its
     * Markdown is longer than the limit, the Markdown nests too deep, the
     * reader declined, or what it read has a plain text longer than the limit.
     */
    readonly readBack: boolean;
}

/**
 * Reads Markdown back to check it. Null when it does not: the Markdown or its
 * plain text is too long, it nests too deep, or the caller has no time left
 * for it.
 */
export type MarkdownReader = (markdown: string) => PlainTextProjection | null;

/**
 * Reads back within the limits of the rules. Whatever goes wrong with that —
 * the Markdown too long or nested too deep, or a defect nobody foresaw — the
 * text is then written fully escaped. Nothing is lost by that, where an error
 * would keep a text from being written at all.
 */
const readBack: MarkdownReader = (markdown) => {
    try {
        return readMarkdown(markdown).projection;
    } catch {
        return null;
    }
};

/** True for a character that is part of a word, as Markdown's emphasis rules see it. */
function isWordCharacter(char: string): boolean {
    return char !== "" && !/\s/.test(char) && !PUNCTUATION.test(char);
}

function needsEscape(line: string, index: number): boolean {
    const char = line.charAt(index);
    const previous = line.charAt(index - 1);
    const next = line.charAt(index + 1);

    switch (char) {
        case "\\":
        case "`":
        case "*":
        case "[":
        case "]":
        case "<":
        case ">":
        case "|":
            return true;
        case "_":
            // An underscore inside a word is never emphasis.
            return !(isWordCharacter(previous) && isWordCharacter(next));
        case "~":
            return previous === "~" || next === "~";
        case "=":
            return previous === "=" || next === "=";
        case "&":
            // The parser reads no reference longer than this.
            return startsWithCharacterReference(line.slice(index, index + 40));
        default:
            return false;
    }
}

function escapeInline(line: string, strength: EscapeStrength): string {
    let escaped = "";
    for (let index = 0; index < line.length; index++) {
        const char = line.charAt(index);
        if (strength === "full" ? ASCII_PUNCTUATION.test(char) : needsEscape(line, index)) {
            escaped += "\\";
        }
        escaped += char;
    }
    return escaped;
}

/** The width of leading blanks in columns, a tab reaching to the next multiple of four. */
function indentWidth(indent: string): number {
    let width = 0;
    for (const char of indent) {
        width = char === "\t" ? width + 4 - (width % 4) : width + 1;
    }
    return width;
}

/**
 * Keeps the start of a line from being read as a block.
 *
 * `escaped` is the line after inline escaping; blanks and digits are never
 * escaped there, so its start lines up with the start of `line`.
 */
function escapeLineStart(line: string, escaped: string, strength: EscapeStrength): string {
    const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
    if (indent.length === line.length) {
        return escaped;
    }
    if (indentWidth(indent) >= 4) {
        // Four columns of indentation make a code block. A character reference
        // is a blank that Markdown does not count as indentation.
        return (indent.startsWith("\t") ? "&#9;" : "&#32;") + escaped.slice(1);
    }
    if (strength === "full") {
        return escaped;
    }

    const bare = line.slice(indent.length);
    const rest = escaped.slice(indent.length);
    const numbered = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(bare);
    if (numbered?.[1] !== undefined) {
        return `${indent}${numbered[1]}\\${rest.slice(numbered[1].length)}`;
    }
    const opensBlock =
        /^#{1,6}(?:[ \t]|$)/.test(bare) || // heading
        /^[-+](?:[ \t]|$)/.test(bare) || // list item
        /^-[- \t]*$/.test(bare) || // rule, or the underline of a heading
        /^=+[ \t]*$/.test(bare); // the underline of a heading
    return opensBlock && !rest.startsWith("\\") ? `${indent}\\${rest}` : escaped;
}

/**
 * Escapes a piece of plain text for a place in a Markdown document.
 *
 * `startsLine` says whether the piece begins at the start of a line, where a
 * leading "#" or "-" would open a block. Every further line of the piece starts
 * one by definition.
 */
export function escapePlainText(text: string, strength: EscapeStrength, startsLine: boolean): string {
    return text
        .split("\n")
        .map((line, index) => {
            const escaped = escapeInline(line, strength);
            return index > 0 || startsLine ? escapeLineStart(line, escaped, strength) : escaped;
        })
        .join("\n");
}

/**
 * Writes a whole plain text as Markdown without any formatting, and returns
 * what reading it back gave.
 *
 * The text is brought into its canonical form first — `canonicalPlainText` —
 * and that is the plain text of the Markdown; the positions of the projection
 * refer to it. Lines are escaped lightly where that is enough, and fully where
 * it is not. `read` is what checks that; where it declines, every line is
 * escaped fully, which needs no check to be right, and there is no projection.
 * Without a reader of the caller's own, reading keeps to the limit of the
 * rules: a text longer than that, or one whose Markdown is, has no projection.
 *
 * Nothing is thrown by the reading that is built in. A reader the caller hands
 * in is called as it is.
 */
export function writePlainText(plainText: string, read: MarkdownReader = readBack): WrittenPlainText {
    const text = canonicalPlainText(plainText);
    const lines = text.split("\n");
    const light = lines.map((line) => escapePlainText(line, "light", true));

    const markdown = light.join("\n");
    const projection = read(markdown);
    if (projection?.text === text) {
        return { markdown, projection, readBack: true };
    }

    const full = lines.map((line) => escapePlainText(line, "full", true));
    const projectedLines = projection?.text.split("\n") ?? [];
    if (projectedLines.length === lines.length) {
        // Only the lines that came back different need the full strength.
        const mixed = lines.map((line, index) => (projectedLines[index] === line ? light[index] : full[index])).join("\n");
        const again = read(mixed);
        if (again?.text === text) {
            return { markdown: mixed, projection: again, readBack: true };
        }
    }

    const escaped = full.join("\n");
    const last = read(escaped);
    return { markdown: escaped, projection: last?.text === text ? last : null, readBack: last !== null };
}

/**
 * Writes a whole plain text as Markdown without any formatting.
 *
 * The result has the given text as its plain text — in its canonical form, so
 * with "\n" line ends and "‹" "›" for angle brackets.
 */
export function plainTextToMarkdown(plainText: string): string {
    return writePlainText(plainText).markdown;
}
