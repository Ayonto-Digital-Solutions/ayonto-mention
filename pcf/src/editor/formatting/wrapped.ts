/**
 * Text with something around it that a button writes and nobody sees: signs of
 * formatting, or the brackets and the address of a link.
 *
 * To whoever writes, both are the same. A link has its text cut in two by a line
 * break, deleted from the middle to far behind it, or pasted into, as bold text
 * has. So what is asked about the one is asked about the other here, and mended
 * in one place (`mending.ts`).
 */
import type { SyntaxNode, Tree } from "@lezer/common";

import { collectDefinitions, isHintMarker, linkParts } from "../treeReading";
import { insideOf, kindOf } from "./inline";
import type { InlineKind } from "./inline";
import { readAs, sliceOf } from "./written";
import type { Edit, Span, Written } from "./written";

export type WrapKind = InlineKind | "link";

/** Text with something around it, and where that text is. */
export interface Wrapped extends Span {
    readonly kind: WrapKind;
    readonly inside: Span;
}

const known = new WeakMap<Tree, ReadonlyMap<string, string>>();

/** What the labels of links stand for, read once for every document. */
function definitionsOf(written: Written): ReadonlyMap<string, string> {
    const definitions = known.get(written.tree) ?? collectDefinitions(written.tree, sliceOf(written));
    known.set(written.tree, definitions);
    return definitions;
}

/**
 * What a node of the tree wraps, or null for one that wraps nothing. Brackets
 * without an address are characters. So is a link without a text: it is drawn
 * as it is written, because there is nothing else to show of it.
 */
export function wrappedBy(written: Written, node: SyntaxNode): Wrapped | null {
    const { name, from, to } = node;
    const kind = kindOf(name);
    if (kind !== null) {
        const inside = insideOf(node);
        return inside === null ? null : { kind, from, to, inside };
    }
    if (name !== "Link" || isHintMarker(node, sliceOf(written))) {
        return null;
    }
    const parts = linkParts(node, sliceOf(written), definitionsOf(written));
    return parts === null || parts.textFrom >= parts.textTo
        ? null
        : { kind: "link", from, to, inside: { from: parts.textFrom, to: parts.textTo } };
}

/** Everything in a stretch that wraps text, from the outside in. */
export function wrappedIn(written: Written, stretch: Span): readonly Wrapped[] {
    const found: Wrapped[] = [];
    written.tree.iterate({
        ...stretch,
        enter({ node }) {
            const wrapped = wrappedBy(written, node);
            if (wrapped !== null) {
                found.push(wrapped);
            }
        },
    });
    return found;
}

/** Where the signs start that open something right in front of a place, or the place itself when none do. */
export function inFrontOfSigns(written: Written, at: number): number {
    let place = at;
    for (;;) {
        const { name, from, to, parent } = written.tree.resolveInner(place, -1);
        if (!name.endsWith("Mark") || to !== place || parent?.from !== from || wrappedBy(written, parent) === null) {
            return place;
        }
        place = from;
    }
}

/** The same behind a place: where the signs end that close something there. */
export function behindSigns(written: Written, at: number): number {
    let place = at;
    for (;;) {
        const { name, from, to, parent } = written.tree.resolveInner(place, 1);
        if (!name.endsWith("Mark") || from !== place || parent?.to !== to || wrappedBy(written, parent) === null) {
            return place;
        }
        place = to;
    }
}

/**
 * What a link ends with around another text than its own. Where its text is
 * what names the address, that name has to be written down then.
 */
export function endOfLink({ text }: Written, { inside, to }: Wrapped, label: string): string {
    const end = text.slice(inside.to, to);
    const own = text.slice(inside.from, inside.to);
    return /^\](?:\[\])?$/.test(end) && label !== own ? `][${own}]` : end;
}

/** What the links of a text end with, wherever they are written again. The longest first: one can be a part of another. */
export function endsOfLinks(written: Written): readonly string[] {
    return wrappedIn(written, { from: 0, to: written.text.length })
        .filter(({ kind }) => kind === "link")
        .flatMap((link) => [written.text.slice(link.inside.to, link.to), endOfLink(written, link, "")])
        .sort((left, right) => right.length - left.length);
}

/** What is a thing of its own in the text of a link, brackets and all. */
const APART: ReadonlySet<string> = new Set(["InlineCode", "Image", "Autolink", "URL", "Escape", "HTMLTag", "FootnoteReference"]);

/** Not a letter, and nothing that begins anything. The text of a link never stands at the start of a line. */
const IN_FRONT = "a ";

/** Backslashes for the characters in the text of a link that would end it, or that are one half of a pair around its end. */
export function guardedLabel(label: string): readonly Edit[] {
    // Behind this sign it would be the number of a footnote.
    const guards: Edit[] = label.startsWith("^") ? [{ from: 0, to: 0, insert: "\\" }] : [];
    const { tree } = readAs(IN_FRONT + label);
    for (const { index } of label.matchAll(/[[\]`]/g)) {
        let node: SyntaxNode | null = tree.resolveInner(index + IN_FRONT.length, 1);
        while (node !== null && !APART.has(node.name)) {
            node = node.parent;
        }
        if (node === null) {
            guards.push({ from: index, to: index, insert: "\\" });
        }
    }
    if ((/\\+$/.exec(label)?.[0].length ?? 0) % 2 === 1) {
        guards.push({ from: label.length, to: label.length, insert: "\\" });
    }
    return guards;
}
