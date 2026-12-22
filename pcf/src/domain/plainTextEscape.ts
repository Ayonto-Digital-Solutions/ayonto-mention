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
 * give the text back.
 */
import { canonicalPlainText, toPlainText } from "./plainText";

/** How much is escaped: only what would be markup, or every punctuation mark. */
export type EscapeStrength = "light" | "full";

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const PUNCTUATION = new RegExp("[\\p{S}\\p{P}]", "u");
const ENTITY = /^&(?:#\d+|#x[a-f\d]+|\w+);/i;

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
            return ENTITY.test(line.slice(index, index + 40));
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
 * Writes a whole plain text as Markdown without any formatting.
 *
 * The result has the given text as its plain text — in its canonical form, so
 * with "\n" line ends and "‹" "›" for angle brackets. Lines are escaped lightly
 * where that is enough, and fully where it is not.
 */
export function plainTextToMarkdown(plainText: string): string {
    const text = canonicalPlainText(plainText);
    const lines = text.split("\n");
    const light = lines.map((line) => escapePlainText(line, "light", true));

    const markdown = light.join("\n");
    const projected = toPlainText(markdown);
    if (projected === text) {
        return markdown;
    }

    const full = lines.map((line) => escapePlainText(line, "full", true));
    const projectedLines = projected.split("\n");
    if (projectedLines.length === lines.length) {
        // Only the lines that came back different need the full strength.
        const mixed = lines.map((line, index) => (projectedLines[index] === line ? light[index] : full[index])).join("\n");
        if (toPlainText(mixed) === text) {
            return mixed;
        }
    }
    return full.join("\n");
}
