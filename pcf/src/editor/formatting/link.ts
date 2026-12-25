/**
 * Links as a person sees them: a text and an address, without the brackets
 * between them.
 *
 * An address is let into the document only when it passes the check every link
 * is drawn and opened by. What does not pass would stand there as text anyway.
 */
import type { ChangeSet } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { escapeDestination, escapeLabel } from "../../domain/paste/escape";
import { toPlainText } from "../../domain/plainText";
import { decideLink } from "../links";
import { collectDefinitions, isBareUrl, linkParts } from "../treeReading";
import { applied, kindOf } from "./inline";
import { readAs, segmentsIn, sliceOf, staysFormatted } from "./written";
import type { Span, Written } from "./written";

/** A link that is there, or the text one can be made of. */
export interface LinkDraft extends Span {
    readonly text: string;
    readonly address: string;
    /** The text as it is written, with its formatting. */
    readonly label: string;
    /** True for a link that can be taken off its text. */
    readonly isLink: boolean;
}

/** What a piece of Markdown reads as, on one line. */
function shownAs(markdown: string): string {
    return toPlainText(markdown).replace(/\s+/g, " ").trim();
}

/** The link around a stretch, or one the caret stands at. */
function linkAround(written: Written, { from, to }: Span): LinkDraft | null {
    const slice = sliceOf(written);
    let found: LinkDraft | null = null;
    written.tree.iterate({
        from,
        to,
        enter({ name, from: start, to: end, node }) {
            if (start > from || end < to) {
                return;
            }
            if (name === "Link") {
                const parts = linkParts(node, slice, collectDefinitions(written.tree, slice));
                if (parts !== null) {
                    const label = slice(parts.textFrom, parts.textTo);
                    found = { from: start, to: end, text: shownAs(label), address: parts.target, label, isLink: true };
                }
            } else if (name === "URL" && isBareUrl(node)) {
                // An address is a link by itself, and has nothing to take off.
                const address = slice(start, end);
                found = { from: start, to: end, text: address, address, label: address, isLink: false };
            }
        },
    });
    return found;
}

/** A stretch with all of the formatting it cuts into. */
function uncut({ tree }: Written, stretch: Span): Span {
    let { from, to } = stretch;
    const grow = (node: SyntaxNode): boolean => {
        const cuts = node.from < to && node.to > from && !(node.from >= from && node.to <= to);
        const holds = node.from <= from && node.to >= to;
        if (kindOf(node.name) === null || !cuts || (holds && kindOf(node.name) !== "code")) {
            return false;
        }
        from = Math.min(from, node.from);
        to = Math.max(to, node.to);
        return true;
    };
    for (let grew = true; grew; ) {
        grew = false;
        tree.iterate({
            from,
            to,
            enter: ({ node }) => {
                grew = grow(node) || grew;
            },
        });
    }
    return { from, to };
}

function isInCode({ tree }: Written, position: number): boolean {
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node !== null; node = node.parent) {
        if (kindOf(node.name) === "code" && node.from < position && position < node.to) {
            return true;
        }
    }
    return false;
}

/** What a link would be made of here, or null where there can be none: in code, over several lines. */
export function linkDraft(written: Written, selection: Span): LinkDraft | null {
    const there = linkAround(written, selection);
    if (there !== null) {
        return there;
    }
    if (selection.from === selection.to) {
        return isInCode(written, selection.from) ? null : { ...selection, text: "", address: "", label: "", isLink: false };
    }
    const segments = segmentsIn(written, selection);
    const [only] = segments;
    if (only === undefined || segments.length > 1) {
        return null;
    }
    const { from, to } = uncut(written, only);
    const label = written.text.slice(from, to);
    const text = shownAs(label);
    return { from, to, text, label, address: addressOf(text) === null ? "" : text, isLink: false };
}

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The address somebody means by what they typed, or null when it may not be linked to. */
export function addressOf(typed: string): string | null {
    const address = typed.trim();
    if (address === "" || /\s/.test(address)) {
        return null;
    }
    const isHost = /^[^/@:?#]+\.[^/@:?#.]{2,}(?::\d+)?(?:[/?#]|$)/.test(address);
    const isMail = /^[^/@:]+@[^/@:]+\.[^/@:]+$/.test(address);
    const whole = isMail ? `mailto:${address}` : isHost ? `https://${address}` : address;
    if (!HAS_SCHEME.test(whole)) {
        return null;
    }
    const decision = decideLink(whole);
    return decision.allowed ? decision.url : null;
}

/** Writes a link in place of a draft, or null when it would not be read as that link. */
export function writeLink(written: Written, draft: LinkDraft, text: string, address: string): ChangeSet | null {
    const shown = text.trim().replace(/\s+/g, " ");
    const url = addressOf(address);
    if (url === null) {
        return null;
    }
    // Text nobody touched keeps its formatting.
    const labels = [
        ...(shown === draft.text && draft.label !== "" ? [draft.label] : []),
        escapeLabel(shown === "" ? address.trim() : shown),
    ];
    for (const label of labels) {
        const insert = `[${label}](${escapeDestination(url)})`;
        const { changes, after } = applied(written.text, [{ from: draft.from, to: draft.to, insert }]);
        if (!staysFormatted(after)) {
            return null;
        }
        const made = linkAround(readAs(after), { from: draft.from, to: draft.from + insert.length });
        if (made?.isLink === true && addressOf(made.address) === url && made.from === draft.from && made.label === label) {
            return changes;
        }
    }
    return null;
}

/** Leaves the text of a link and takes the rest away. */
export function withoutLink(written: Written, draft: LinkDraft): ChangeSet {
    return applied(written.text, [{ from: draft.from, to: draft.to, insert: draft.label }]).changes;
}
