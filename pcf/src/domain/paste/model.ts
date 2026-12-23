/**
 * What pasted HTML is reduced to before any Markdown is written.
 *
 * The conversion runs in two steps on purpose. The first reads the parsed
 * document and keeps only what Markdown can say — these blocks and runs. The
 * second writes Markdown from them and never sees an element, an attribute or a
 * style again. Whatever the document carried that is not in this model is gone
 * by then, which is what makes "the output contains no HTML" a property of the
 * structure rather than of careful string handling.
 */

/**
 * The formatting of a run of text, from the outermost to the innermost.
 *
 * The order is the order Markdown is nested in when written: a link encloses
 * struck text, which encloses bold, then italic, and code is always innermost
 * because nothing can be formatted inside a code span.
 */
export interface Marks {
    /** The canonical address from the URL check, or null. */
    readonly link: string | null;
    readonly strike: boolean;
    readonly bold: boolean;
    readonly italic: boolean;
    readonly code: boolean;
}

export const NO_MARKS: Marks = { link: null, strike: false, bold: false, italic: false, code: false };

/**
 * Adds all of `more` to the end of `target`.
 *
 * Not `target.push(...more)`: that hands every entry over as an argument of its
 * own, and a long list — the lines of a pasted log file — is more arguments
 * than a call can take.
 */
export function append<T>(target: T[], more: Iterable<T>): void {
    for (const one of more) {
        target.push(one);
    }
}

export interface TextRun {
    readonly kind: "text";
    /** The text as a reader sees it. Not escaped; that happens when it is written. */
    readonly text: string;
    readonly marks: Marks;
}

export interface ImageRun {
    readonly kind: "image";
    readonly alt: string;
    /** The canonical address from the URL check. */
    readonly url: string;
    readonly marks: Marks;
}

export interface BreakRun {
    readonly kind: "break";
    readonly marks: Marks;
}

export type Inline = TextRun | ImageRun | BreakRun;

export type Alignment = "left" | "center" | "right" | null;

export interface ListItem {
    /** True or false for a task, null for an ordinary item. */
    readonly checked: boolean | null;
    /** What the item holds. */
    readonly blocks: Block[];
}

export interface ListBlock {
    readonly kind: "list";
    readonly ordered: boolean;
    /** The number of the first item. Only read for an ordered list. */
    readonly start: number;
    readonly items: ListItem[];
}

export type Block =
    | { readonly kind: "paragraph"; readonly content: readonly Inline[] }
    | { readonly kind: "heading"; readonly level: number; readonly content: readonly Inline[] }
    | { readonly kind: "code"; readonly text: string; readonly language: string }
    | { readonly kind: "quote"; readonly blocks: readonly Block[] }
    | ListBlock
    | {
          readonly kind: "table";
          readonly align: readonly Alignment[];
          /** The header row first, then the body rows. Every row has one entry per column. */
          readonly rows: readonly (readonly (readonly Inline[])[])[];
      }
    | { readonly kind: "rule" };
