/**
 * Raised and lowered text.
 *
 * Markdown has no way to say either, and leaving the position out changes what
 * the text says: ten to the sixth becomes a hundred and six. So the position
 * is written into the text itself. Digits and the few signs Unicode has raised
 * and lowered forms of are written in those forms — `10⁶`, `H₂O`. Everything
 * else gets the sign in front that plain text uses for it: `x^n`, `a_i`.
 */
import type { Style } from "./dom";
import { isBlockLevel } from "./elements";
import type { Inline } from "./model";

export type Script = "super" | "sub";

/** The characters that have a raised and a lowered form, in the order of the two lists below. */
const PLAIN = "0123456789+-=()";

const FORMS: Readonly<Record<Script, { readonly letters: string; readonly mark: string }>> = {
    super: {
        letters: "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b\u207c\u207d\u207e",
        mark: "^",
    },
    sub: {
        letters: "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208a\u208b\u208c\u208d\u208e",
        mark: "_",
    },
};

/** Nothing but characters that have the two forms, and whitespace between them. */
const ONLY_PLAIN = /^[0-9+\-=()\s]*$/;

/**
 * Raised and lowered elements are followed this many levels into one another.
 * An exponent has an exponent, an index an index of its own; nothing real goes
 * further than three or four. Every level writes its text once more, so
 * without a bound the work would grow with the depth of the nesting. What is
 * nested deeper is read as text of the innermost level that is followed.
 */
export const MAX_SCRIPT_LEVELS = 8;

/**
 * Whether an element raises or lowers its text: `sup` and `sub`, and the style
 * some editors write instead of them. The style has the last word, as it has
 * for bold and italic — but only on an element that stands in a line. On a
 * block, and on a table and its cells, `vertical-align` places the content in
 * its box and says nothing about the text.
 */
export function scriptOf(name: string, style: Style): Script | null {
    const position = isBlockLevel(name) ? undefined : style.get("vertical-align");
    if (position === "super" || position === "sub") {
        return position;
    }
    if (position === "baseline") {
        return null;
    }
    return name === "sup" ? "super" : name === "sub" ? "sub" : null;
}

function inForms(text: string, script: Script): string {
    let output = "";
    for (const character of text) {
        const at = PLAIN.indexOf(character);
        output += at === -1 ? character : FORMS[script].letters.charAt(at);
    }
    return output;
}

/** The text with the sign for its position in front of its first character that shows. */
function marked(text: string, script: Script): string {
    return text.replace(/^\s*/, (space) => `${space}${FORMS[script].mark}`);
}

/** Raised or lowered text as it is written. Whitespace stays where it is; text that is nothing else stays as it is. */
export function writtenAsScript(text: string, script: Script): string {
    if (ONLY_PLAIN.test(text)) {
        return inForms(text, script);
    }
    return marked(text, script);
}

/**
 * The runs of a raised or lowered element as they are written. The runs keep
 * their formatting and their links; only their text changes.
 */
export function withScript(runs: readonly Inline[], script: Script): Inline[] {
    const inForm: Inline[] = [];
    for (const run of runs) {
        if (run.kind !== "text" || !ONLY_PLAIN.test(run.text)) {
            return withMark(runs, script);
        }
        inForm.push({ ...run, text: inForms(run.text, script) });
    }
    return inForm;
}

/** The runs with the sign for their position in front of the first of them that shows. */
function withMark(runs: readonly Inline[], script: Script): Inline[] {
    const first = runs.findIndex((run) => run.kind === "image" || (run.kind === "text" && run.text.trim() !== ""));
    return runs.flatMap((run, index): Inline[] => {
        if (index !== first) {
            return [run];
        }
        return run.kind === "text"
            ? [{ ...run, text: marked(run.text, script) }]
            : [{ kind: "text", text: FORMS[script].mark, marks: run.marks }, run];
    });
}
