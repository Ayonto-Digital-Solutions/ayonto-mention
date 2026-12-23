/**
 * The address a piece of Markdown points to, and whether it may be used.
 *
 * Every address the editor shows as a link or opens goes through `checkUrl`
 * here, each time it is drawn and again at the moment it is opened. Nothing is
 * stored: the server checks no address, and the field can be written by hand
 * or from outside at any time.
 */
import { decodeCharacterReference } from "../domain/plainText";
import { ASCII_PUNCTUATION } from "../domain/plainTextEscape";
import { checkUrl } from "../domain/urlPolicy";
import type { UrlDecision } from "../domain/urlPolicy";

/** No character reference is longer than this, from its "&" to its ";". */
const MAX_REFERENCE_LENGTH = 32;

/**
 * The address a link destination stands for, from the way it is written in
 * Markdown.
 *
 * A destination may be wrapped in angle brackets, may hold backslash escapes
 * and may hold character references. An escaped character is that character
 * and nothing else — `\&` is an ampersand that starts no reference — so the
 * two are resolved in one pass, never one after the other. References are
 * decoded exactly as the editor decodes them in text.
 */
export function linkTarget(destination: string): string {
    const text =
        destination.length >= 2 && destination.startsWith("<") && destination.endsWith(">")
            ? destination.slice(1, -1)
            : destination;

    let target = "";
    for (let index = 0; index < text.length; index++) {
        const char = text[index] ?? "";
        const next = text[index + 1];
        if (char === "\\" && next !== undefined && ASCII_PUNCTUATION.test(next)) {
            target += next;
            index++;
            continue;
        }
        if (char === "&") {
            const end = text.indexOf(";", index);
            if (end !== -1 && end - index < MAX_REFERENCE_LENGTH) {
                const decoded = decodeCharacterReference(text.slice(index, end + 1));
                if (decoded !== null) {
                    target += decoded;
                    index = end;
                    continue;
                }
            }
        }
        target += char;
    }
    return target;
}

const HAS_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/**
 * The address a bare address in the text stands for: `www.example.com` is
 * reached over http, as GFM has it, and `name@example.com` is a mail address.
 */
export function bareTarget(text: string): string {
    if (HAS_SCHEME.test(text)) {
        return text;
    }
    if (/^www\./i.test(text)) {
        return `http://${text}`;
    }
    return text.includes("@") ? `mailto:${text}` : text;
}

/** Whether an address may be shown and opened as a link, and in which form. */
export function decideLink(target: string): UrlDecision {
    return checkUrl(target, "link");
}

/** A link label as CommonMark compares it: case and inner whitespace do not count. */
export function normalizeLabel(label: string): string {
    return label.trim().replace(/\s+/g, " ").toLowerCase();
}
