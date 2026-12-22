/**
 * What the tests need to know about a piece of Markdown without parsing it:
 * where code is, which characters a backslash has taken the meaning from, and
 * where links point. Deliberately small — these functions are checked by tests
 * of their own (see `pasteToMarkdown.test.ts`), because a probe that finds
 * nothing lets everything pass.
 */

/** A backslash escapes the character behind it when the backslashes in front of that one come to an odd number. */
export function isEscaped(text: string, index: number): boolean {
    let backslashes = 0;
    while (text.charAt(index - 1 - backslashes) === "\\") {
        backslashes += 1;
    }
    return backslashes % 2 === 1;
}

/** What stands in for a code block where the code itself is of no interest. */
const CODE_BLOCK = "(code)";

/** What can stand in front of a block that is nested: indentation, quote signs, list markers. */
const NESTING = /^(?:[ >]|[-*] |\d+[.)] )*/;

/** The line a code block opens with. Whatever follows the fence holds no backtick — else it is a code span. */
const OPENING_FENCE = /^(`{3,})[^`]*$/;

/**
 * The Markdown with every code block replaced by one line. Inside a code block
 * every character is text, whitespace at the end of a line included.
 */
export function outsideCodeBlocks(markdown: string): string {
    const kept: string[] = [];
    let fence: string | null = null;

    for (const line of markdown.split("\n")) {
        const rest = line.replace(NESTING, "");
        if (fence !== null) {
            if (/^`+$/.test(rest) && rest.length >= fence.length) {
                fence = null;
            }
            continue;
        }
        const opening = OPENING_FENCE.exec(rest)?.[1];
        if (opening === undefined) {
            kept.push(line);
        } else {
            fence = opening;
            kept.push(CODE_BLOCK);
        }
    }
    return kept.join("\n");
}

/**
 * The Markdown without what is code in it. Inside a code block or a code span
 * every character is text and nothing is markup, so an angle bracket there is
 * no tag. Everywhere else it would be one.
 */
export function withoutCode(markdown: string): string {
    // What is left holds code spans only: a run of backticks that is not
    // escaped, up to the next run of the same length.
    let text = outsideCodeBlocks(markdown);
    for (let index = 0; index < text.length; index += 1) {
        if (text.charAt(index) !== "`" || isEscaped(text, index)) {
            continue;
        }
        const run = /^`+/.exec(text.slice(index))?.[0] ?? "`";
        const close = new RegExp(`(?<!\`)${run}(?!\`)`).exec(text.slice(index + run.length));
        if (close === null) {
            index += run.length - 1;
            continue;
        }
        const end = index + run.length + close.index + run.length;
        text = text.slice(0, index) + " ".repeat(end - index) + text.slice(end);
        index = end - 1;
    }
    return text;
}

/**
 * Every `<` outside code that no backslash takes the meaning from, as its place
 * in the text `withoutCode` returns. An empty list is the point; the places
 * are there to make a failure readable.
 */
export function openAngleBrackets(markdown: string): number[] {
    const text = withoutCode(markdown);
    return Array.from(text.matchAll(/</g))
        .map((match) => match.index)
        .filter((index) => !isEscaped(text, index));
}

/**
 * The schemes a destination may have, written out here and not asked of the
 * URL check: a test that asks the code under test what is allowed learns
 * nothing when that code is wrong.
 */
export const SAFE_DESTINATION = /^(?:https?:\/\/|mailto:|tel:|image:)/;

/** The destinations of all links and images written in the Markdown. */
export function destinations(markdown: string): string[] {
    const text = withoutCode(markdown);
    const found: string[] = [];
    for (let index = text.indexOf("]("); index !== -1; index = text.indexOf("](", index + 1)) {
        if (isEscaped(text, index)) {
            continue;
        }
        let end = index + 2;
        while (end < text.length && (text.charAt(end) !== ")" || isEscaped(text, end))) {
            end += 1;
        }
        found.push(text.slice(index + 2, end).replace(/\\([()\\&])/g, "$1"));
    }
    return found;
}
