/**
 * What the tests need to know about a piece of Markdown without parsing it:
 * where code is, which characters a backslash has taken the meaning from, and
 * where links point. Deliberately small — these functions are checked by tests
 * of their own (see `pasteToMarkdown.test.ts`), because a probe that finds
 * nothing lets everything pass.
 */

import { checkUrl } from "../../src/domain/urlPolicy";
import type { UrlPolicy } from "../../src/domain/urlPolicy";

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
 * One stretch of text with its code spans blanked out: a run of backticks that
 * is not escaped, up to the next run of the same length.
 */
function withoutCodeSpans(piece: string): string {
    let text = piece;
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
 * A table row, cell by cell. A table is cut into its cells before anything in
 * them is read, at every pipe that no backslash stands in front of — and for
 * that cut a backslash counts even inside code. So a code span never reaches
 * across a cell, whatever its backticks say.
 */
function withoutCodeSpansInRow(row: string): string {
    const cells: string[] = [];
    let cell = "";
    let escaped = false;
    for (const character of row) {
        if (character === "|" && !escaped) {
            cells.push(withoutCodeSpans(cell));
            cell = "";
        } else {
            cell += character;
        }
        escaped = !escaped && character === "\\";
    }
    return [...cells, withoutCodeSpans(cell)].join("|");
}

/**
 * The Markdown without what is code in it. Inside a code block or a code span
 * every character is text and nothing is markup, so an angle bracket there is
 * no tag. Everywhere else it would be one.
 *
 * Stricter than Markdown in one respect: a code span is looked for within one
 * line, and within one cell of a table row. The converter writes none that is
 * longer, and code that only seems to go on is exactly what this has to find.
 */
export function withoutCode(markdown: string): string {
    return outsideCodeBlocks(markdown)
        .split("\n")
        .map((line) => (line.replace(NESTING, "").startsWith("|") ? withoutCodeSpansInRow(line) : withoutCodeSpans(line)))
        .join("\n");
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
export const SAFE_DESTINATION = /^(?:https?:\/\/|mailto:|tel:|ayonto-image:)/;

/** Where the destinations of links and images stand in the text: from behind `](` up to the closing parenthesis. */
function destinationRanges(text: string): { readonly from: number; readonly to: number }[] {
    const ranges: { from: number; to: number }[] = [];
    for (let index = text.indexOf("]("); index !== -1; index = text.indexOf("](", index + 1)) {
        if (isEscaped(text, index)) {
            continue;
        }
        let end = index + 2;
        while (end < text.length && (text.charAt(end) !== ")" || isEscaped(text, end))) {
            end += 1;
        }
        ranges.push({ from: index + 2, to: end });
    }
    return ranges;
}

/** The destinations of all links and images written in the Markdown. */
export function destinations(markdown: string): string[] {
    const text = withoutCode(markdown);
    return destinationRanges(text).map(({ from, to }) => text.slice(from, to).replace(/\\([()\\&])/g, "$1"));
}

/** Where a parser starts reading a bare link, and as far as one can reach. Written out here, not taken from the converter. */
const BARE_LINK = /(?=((?:https?:\/\/|ftp:\/\/|www\.|mailto:|xmpp:)[^\s<]*))/gi;

/**
 * The bare links in the Markdown: text a parser turns into a link although no
 * brackets say so. Every place one could start is listed, also inside another —
 * parsers do not agree on where they begin. The punctuation a parser leaves
 * out at the end is left out here as well, and a scheme with nothing behind
 * it ("use https:// for that") is no link.
 *
 * The destinations in brackets are not among them; `destinations` has those.
 * The text of a link is looked at, and there a bare link ends at the bracket.
 */
export function bareLinks(markdown: string): string[] {
    let text = withoutCode(markdown);
    for (const { from, to } of destinationRanges(text)) {
        text = text.slice(0, from - 1) + " ".repeat(to - from + 2) + text.slice(to + 1);
    }
    return Array.from(text.matchAll(BARE_LINK), (match) => (match[1] ?? "").replace(/[?!.,:;*_~'")\]]+$/, "")).filter((link) =>
        /^(?:https?:\/\/|ftp:\/\/|www\.|mailto:|xmpp:)./i.test(link)
    );
}

/**
 * What a browser would make of the address, read by the platform's own URL
 * parser and judged by rules written out here: a second opinion that owes
 * nothing to the URL check. Null when there is nothing to object to.
 */
export function browserObjection(address: string): string | null {
    if (/^ayonto-image:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(address)) {
        return null;
    }
    let parsed: URL;
    try {
        parsed = new URL(address);
    } catch {
        return "no browser can read it";
    }
    if (!["https:", "http:", "mailto:", "tel:"].includes(parsed.protocol)) {
        return `a browser reads the scheme ${parsed.protocol}`;
    }
    if (parsed.username !== "" || parsed.password !== "") {
        return "it carries a user name or a password";
    }
    if (parsed.hostname.startsWith("[")) {
        return "the host is an IPv6 address";
    }
    // 0x7f.1, 2130706433 and their like: the browser goes to an address that is not written there.
    if (/^[\d.]+$/.test(parsed.hostname) && !address.includes(`//${parsed.hostname}`)) {
        return `a browser reads the host as ${parsed.hostname}`;
    }
    return null;
}

/**
 * Everything that is wrong with the addresses in the Markdown; an empty list
 * is the point. Looks at the destinations of links and images and at the bare
 * links, and asks three things of each: the scheme list written out above, the
 * browser's own reading, and the URL check.
 */
export function addressProblems(markdown: string, policy: UrlPolicy = {}): string[] {
    const problems: string[] = [];
    const judge = (address: string, where: string, passesTheCheck: boolean): void => {
        const objection = browserObjection(address);
        if (!SAFE_DESTINATION.test(address)) {
            problems.push(`${where} ${address}: not a scheme that is allowed`);
        }
        if (objection !== null) {
            problems.push(`${where} ${address}: ${objection}`);
        }
        if (!passesTheCheck) {
            problems.push(`${where} ${address}: the URL check does not let it through as it stands`);
        }
    };

    for (const destination of destinations(markdown)) {
        // An address the check has let through comes back from it unchanged.
        const unchanged = [checkUrl(destination, "link", policy), checkUrl(destination, "image", policy)].some(
            (decision) => decision.allowed && decision.url === destination
        );
        judge(destination, "destination", unchanged);
    }
    for (const link of bareLinks(markdown)) {
        const address = /^www\./i.test(link) ? `http://${link}` : link;
        judge(address, "bare link", checkUrl(address, "link").allowed);
    }
    return problems;
}
