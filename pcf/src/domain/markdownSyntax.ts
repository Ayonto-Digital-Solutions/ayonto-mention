/**
 * The Markdown this product understands, as one parser.
 *
 * CommonMark and GFM come from `@lezer/markdown`, the parser CodeMirror's own
 * Markdown support is built on. The two things the 2.0 concept adds on top —
 * footnotes and highlighted text — are defined here, because that parser has
 * neither.
 *
 * There is one parser on purpose. The editor draws from this syntax tree and the
 * plain text is derived from it, so what a person sees formatted and what a view,
 * a flow or the PDF export reads cannot disagree about where a heading ends.
 * The editor therefore has to be set up with `markdownExtensions`, exactly these
 * and no others.
 *
 * Nothing here touches the DOM, React or Dataverse.
 */
import { GFM, parser as commonMark } from "@lezer/markdown";
import type { Line, MarkdownConfig, MarkdownExtension, MarkdownParser } from "@lezer/markdown";

/** A footnote's label in its brackets: `[^label]`. The label holds no whitespace and no bracket. */
const FOOTNOTE_LABEL = "\\[\\^[^\\]\\s[]+\\]";

/** `[^label]:` at the start of a line. */
const FOOTNOTE_DEFINITION = new RegExp(`^${FOOTNOTE_LABEL}:`);

/** `[^label]` at the start of what is left of the running text. */
const FOOTNOTE_REFERENCE = new RegExp(`^${FOOTNOTE_LABEL}`);

const FOOTNOTE_REFERENCE_ALONE = new RegExp(`^${FOOTNOTE_LABEL}$`);

/** True for a piece of Markdown that is a reference to a footnote and nothing else. */
export function isFootnoteReference(markdown: string): boolean {
    return FOOTNOTE_REFERENCE_ALONE.test(markdown);
}

const LEFT_BRACKET = 91;
const CARET = 94;
const EQUALS = 61;

/**
 * The definition a line opens, or null.
 *
 * A line indented four columns or more is code, not a definition — the same
 * limit CommonMark sets for every other block.
 */
function footnoteDefinitionAt(line: Line): RegExpExecArray | null {
    if (line.indent >= line.baseIndent + 4) {
        return null;
    }
    return FOOTNOTE_DEFINITION.exec(line.text.slice(line.pos));
}

/**
 * Footnotes: `[^1]` in the text and `[^1]: the note` on a line of its own.
 *
 * A definition is exactly one line. That is narrower than the GFM extension,
 * which lets a note run on over indented lines, and it is deliberate: the editor
 * writes one-line notes, and a definition that could swallow the lines below it
 * would move text out of its place in the plain text without anybody having
 * asked for that.
 *
 * The definition is an eager block rather than a paragraph-style one. `[^1]: x`
 * also reads as a link reference definition with the address `x`, and an eager
 * parser is asked before that reading gets a chance.
 */
export const Footnote: MarkdownConfig = {
    defineNodes: [
        { name: "FootnoteDefinition", block: true },
        { name: "FootnoteLabel" },
        { name: "FootnoteReference" },
    ],
    parseBlock: [
        {
            name: "FootnoteDefinition",
            parse(cx, line) {
                const match = footnoteDefinitionAt(line);
                if (match === null) {
                    return false;
                }
                const from = cx.lineStart + line.pos;
                const labelEnd = line.pos + match[0].length;
                const contentStart = line.skipSpace(labelEnd);
                const definition = cx.elt("FootnoteDefinition", from, cx.lineStart + line.text.length, [
                    cx.elt("FootnoteLabel", from, cx.lineStart + labelEnd),
                    ...cx.parser.parseInline(line.text.slice(contentStart), cx.lineStart + contentStart),
                ]);
                cx.nextLine();
                cx.addElement(definition);
                return true;
            },
            // A definition directly under a paragraph ends that paragraph, so it
            // needs no blank line above it to be recognized.
            endLeaf(_cx, line) {
                return footnoteDefinitionAt(line) !== null;
            },
            before: "LinkReference",
        },
    ],
    parseInline: [
        {
            name: "FootnoteReference",
            parse(cx, next, pos) {
                if (next !== LEFT_BRACKET || cx.char(pos + 1) !== CARET) {
                    return -1;
                }
                const match = FOOTNOTE_REFERENCE.exec(cx.slice(pos, cx.end));
                return match === null
                    ? -1
                    : cx.addElement(cx.elt("FootnoteReference", pos, pos + match[0].length));
            },
            before: "Link",
        },
    ],
};

const HIGHLIGHT_DELIMITER = { resolve: "Highlight", mark: "HighlightMark" };

/**
 * What stands between the "&" and the ";" of a character reference: a name, or
 * a number in decimal or hexadecimal. This is what the parser reads as one,
 * whether or not HTML knows the name.
 */
export const CHARACTER_REFERENCE_BODY = "(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z0-9_]+)";

const REFERENCE_AT_START = new RegExp(`^&${CHARACTER_REFERENCE_BODY};`);
const REFERENCE_ALONE = new RegExp(`^&${CHARACTER_REFERENCE_BODY};$`);

/** True for a text that starts with a character reference. */
export function startsWithCharacterReference(text: string): boolean {
    return REFERENCE_AT_START.test(text);
}

/** True for a piece of Markdown that is a character reference and nothing else. */
export function isCharacterReference(markdown: string): boolean {
    return REFERENCE_ALONE.test(markdown);
}

/**
 * What counts as punctuation next to a delimiter, as Markdown's emphasis rules
 * see it. Built from a string so the Unicode property classes do not depend on
 * the compile target.
 */
export const PUNCTUATION = new RegExp("[\\p{S}\\p{P}]", "u");

/**
 * Highlighted text: `==marked==`.
 *
 * The delimiter follows the rule GFM strikethrough uses for `~~`: it opens only
 * in front of text and closes only behind it, so `a == b` stays a comparison.
 * Exactly two signs make a delimiter; a longer run is left alone, which keeps a
 * row of `=` from being read as markup.
 */
export const Highlight: MarkdownConfig = {
    defineNodes: ["Highlight", "HighlightMark"],
    parseInline: [
        {
            name: "Highlight",
            parse(cx, next, pos) {
                if (
                    next !== EQUALS ||
                    cx.char(pos + 1) !== EQUALS ||
                    cx.char(pos + 2) === EQUALS ||
                    cx.char(pos - 1) === EQUALS
                ) {
                    return -1;
                }
                const before = cx.slice(pos - 1, pos);
                const after = cx.slice(pos + 2, pos + 3);
                const spaceBefore = /\s|^$/.test(before);
                const spaceAfter = /\s|^$/.test(after);
                const punctuationBefore = PUNCTUATION.test(before);
                const punctuationAfter = PUNCTUATION.test(after);
                return cx.addDelimiter(
                    HIGHLIGHT_DELIMITER,
                    pos,
                    pos + 2,
                    !spaceAfter && (!punctuationAfter || spaceBefore || punctuationBefore),
                    !spaceBefore && (!punctuationBefore || spaceAfter || punctuationAfter),
                );
            },
            after: "Emphasis",
        },
    ],
};

/**
 * What this product adds to CommonMark: GFM (tables, task lists, strikethrough,
 * autolinks), footnotes and highlighting.
 *
 * This is the list the editor is configured with, so that it reads a document
 * exactly as the plain text rules do. Nothing may be added on the editor's side:
 * the parser's subscript, superscript and emoji extensions are left out on
 * purpose, and with them `H~2~O` or `:smile:` would be formatted in the editor
 * and plain characters in the plain text.
 *
 * Hint blocks (`> [!NOTE]`) need no extension: they are block quotes whose first
 * line carries a marker, and are read as such where the tree is interpreted.
 */
export const markdownExtensions: MarkdownExtension = [GFM, Footnote, Highlight];

/** CommonMark with `markdownExtensions`. */
export const markdownParser: MarkdownParser = commonMark.configure(markdownExtensions);
