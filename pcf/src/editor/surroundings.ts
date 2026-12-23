/**
 * What a paste must leave alone: everything around it.
 */
import type { ChangeSet } from "@codemirror/state";
import type { NodeType, SyntaxNode, Tree } from "@lezer/common";

import type { PlainTextProjection } from "../domain/plainText";

export function isList(name: string): boolean {
    return name === "BulletList" || name === "OrderedList";
}

/** A paste may split a paragraph or an entry in two, and join two lists into one. */
function mayChange(name: string): boolean {
    return name === "Document" || name === "Paragraph" || name === "ListItem" || isList(name);
}

/**
 * A block, or a cell of a table, that ends or starts where something is pasted
 * takes it in: words at the end of a heading belong to the heading. A link, an
 * address or a mark that did so would be another one.
 */
function mayGrow(type: NodeType): boolean {
    return type.is("Block") || type.name === "TableCell";
}

/** A block that is one thing and holds no others: a heading, a rule, code, a table. */
function isWhole(type: NodeType): boolean {
    return type.is("Block") && !mayChange(type.name) && type.name !== "Blockquote" && type.name !== "Task";
}

/** What is around a stretch: the nodes that have to stay, and those that can stand for them. */
interface Surroundings {
    readonly nodes: ReadonlySet<string>;
    readonly offered: ReadonlySet<string>;
    /** The whole blocks that reach out of the stretch, by the end that is outside of it. */
    readonly reaching: ReadonlySet<string>;
    /** Those that lie outside of it. */
    readonly outside: ReadonlySet<string>;
}

/**
 * What the parser makes of a document outside of a stretch: every node by name,
 * place and depth of the lists around it. Places behind the stretch are counted
 * from the end, so that two documents that differ in the stretch alone give the
 * same ones. A node that may grow into the stretch goes by the end that is
 * outside of it. With `blocks` only the blocks are looked at.
 */
function surroundings(tree: Tree, from: number, to: number, blocks: boolean): Surroundings {
    const nodes = new Set<string>();
    const offered = new Set<string>();
    const reaching = new Set<string>();
    const outside = new Set<string>();
    const size = tree.length;
    let depth = 0;
    tree.iterate({
        enter({ name, type, from: start, to: end }) {
            if (isList(name)) {
                depth++;
            }
            if (mayChange(name) || (blocks && !type.is("Block"))) {
                return;
            }
            // The mark of a quote in front of a list is in the list or not, by where that list starts.
            const node = name === "QuoteMark" ? name : `${name} ${depth.toString()}`;
            const grows = mayGrow(type);
            if (isWhole(type)) {
                const keys = [
                    ...(start < from ? [`${name} from ${start.toString()}`] : []),
                    ...(end > to ? [`${name} to -${(size - end).toString()}`] : []),
                ];
                keys.forEach((key) => reaching.add(key));
                if (end <= from || start >= to) {
                    keys.forEach((key) => outside.add(key));
                }
            }
            if (start < from) {
                const opened = `${node} from ${start.toString()}`;
                const whole = `${opened} to ${end.toString()}`;
                if (end <= from) {
                    nodes.add(grows && end === from ? opened : whole);
                    offered.add(whole);
                }
                if (grows && end >= from) {
                    offered.add(opened);
                }
            }
            if (end > to) {
                const closed = `${node} to -${(size - end).toString()}`;
                const whole = `${closed} from -${(size - start).toString()}`;
                if (start >= to) {
                    nodes.add(grows && start === to ? closed : whole);
                    offered.add(whole);
                }
                if (grows && start <= to) {
                    offered.add(closed);
                }
            }
        },
        leave({ name }) {
            if (isList(name)) {
                depth--;
            }
        },
    });
    return { nodes, offered, reaching, outside };
}

/** A stretch of a document. */
export interface Stretch {
    readonly from: number;
    readonly to: number;
}

/**
 * True when everything around a stretch still reads as it did before the
 * stretch was replaced. None of the nodes may be gone. New ones may appear, the
 * halves of what was split, but no heading, no rule, no code and no table: that
 * would be text turned into one, or an indent that lost the entry it was in.
 *
 * With `blocks` what is within a line is left out. Words that are put back at
 * the end of an address belong to it, as they do when they are typed.
 */
export function keepsSurroundings(before: Tree, replaced: Stretch, after: Tree, inserted: Stretch, blocks = false): boolean {
    const was = surroundings(before, replaced.from, replaced.to, blocks);
    const is = surroundings(after, inserted.from, inserted.to, blocks);
    return [...was.nodes].every((node) => is.offered.has(node)) && [...is.outside].every((block) => was.reaching.has(block));
}

/** The innermost block a position is in, or in front of. */
function blockAt(tree: Tree, position: number): SyntaxNode | null {
    let node: SyntaxNode | null = tree.resolveInner(position, 1);
    while (node !== null && !node.type.is("Block")) {
        node = node.parent;
    }
    return node;
}

/** True for a position with text of the same paragraph or heading in front of it. */
export function insideText(tree: Tree, position: number): boolean {
    const block = blockAt(tree, position);
    return block !== null && /^(Paragraph|Task|ATXHeading\d|SetextHeading\d)$/.test(block.name) && block.from < position;
}

/** True where a paragraph starts, or the words of a task. */
export function startsText(tree: Tree, position: number): boolean {
    const block = blockAt(tree, position);
    if (block?.name === "Task") {
        return (block.getChild("TaskMarker")?.to ?? position) < position;
    }
    return block?.name === "Paragraph" && block.from === position;
}

/** A text, and what the parser makes of it. */
export interface Parsed {
    readonly text: string;
    readonly tree: Tree;
}

/** What a text stands in, by kind and how many of each: quotes, lists and their entries, a heading, code, a table. */
function around(tree: Tree, position: number): Map<string, number> {
    const kinds = new Map<string, number>();
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node !== null; node = node.parent) {
        const { name, type } = node;
        if (type.is("Block") && name !== "Document" && name !== "Paragraph" && name !== "Task") {
            kinds.set(name, (kinds.get(name) ?? 0) + 1);
        }
    }
    return kinds;
}

/** The last character in front of a position that is more than a blank or the mark of a quote, or -1. */
function lastBefore(text: string, position: number): number {
    let at = position - 1;
    while (at >= 0 && /[\s>]/.test(text.charAt(at))) {
        at--;
    }
    return at;
}

/** The first such character from a position on, or the length of the text. */
function firstFrom(text: string, position: number): number {
    let at = position;
    while (at < text.length && /[\s>]/.test(text.charAt(at))) {
        at++;
    }
    return at;
}

/**
 * True when the text next to a change stands in nothing it did not stand in
 * before: words behind a pasted heading are no part of it, and a paragraph
 * below a pasted entry does not go on in it. It may well have left something,
 * the second half of a heading that was split has. Where something was
 * replaced, what is behind it may join what is in front of it: the two would
 * meet with nothing in between, too.
 */
export function joinsNothing(before: Parsed, after: Parsed, changes: ChangeSet): boolean {
    const ranges: { fromA: number; toA: number; fromB: number; toB: number }[] = [];
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        ranges.push({ fromA, toA, fromB, toB });
    });
    return ranges.every(({ fromA, toA, fromB, toB }, index) => {
        const front = lastBefore(before.text, fromA);
        const behind = firstFrom(before.text, toA);
        const inFront = front < 0 ? null : around(before.tree, front);
        const stays = (was: ReadonlyMap<string, number>, position: number, met: ReadonlyMap<string, number> | null): boolean =>
            [...around(after.tree, position)].every(([kind, count]) => count <= Math.max(was.get(kind) ?? 0, met?.get(kind) ?? 0));
        // Nothing but blanks up to the next change: that one looks further.
        return (
            (inFront === null || front < (ranges[index - 1]?.toA ?? 0) || stays(inFront, fromB - (fromA - front), null)) &&
            (behind >= (ranges[index + 1]?.fromA ?? before.text.length) ||
                stays(around(before.tree, behind), toB + (behind - toA), fromA < toA ? inFront : null))
        );
    });
}

/** The start of a text, and what to write for it. */
export interface Masked {
    readonly length: number;
    readonly text: string;
}

/**
 * How to write a text that comes to stand at the start of a line, so that it
 * stays text: "# " would be a heading there, "1. " an entry, and four blanks
 * code. The blanks go, and the first sign gets a backslash.
 */
export function maskedStart(text: string): Masked {
    const [blanks] = /^[ \t]*/.exec(text) ?? [""];
    const [digits] = /^\d{1,9}(?=[.)])/.exec(text.slice(blanks.length)) ?? [""];
    const sign = text.slice(blanks.length + digits.length, blanks.length + digits.length + 1);
    return { length: blanks.length + digits.length, text: /^[!-/:-@[-`{-~]$/.test(sign) ? `${digits}\\` : digits };
}

/**
 * True when a plain text still has every character that was text outside of a
 * stretch of the Markdown, in the same order. Bullets, numbers and addresses
 * are not text: they are written for the Markdown they stand for. Blanks and
 * line breaks do not count, nor does the size of the letters: a heading of the
 * first level has capitals, and what is split off it has not.
 */
export function keepsText(before: PlainTextProjection, replaced: Stretch, after: string): boolean {
    const text = after.toLowerCase();
    let at = 0;
    for (const { kind, plainFrom, plainTo, sourceFrom } of before.segments) {
        for (let index = plainFrom; kind === "text" && index < plainTo; index++) {
            const source = sourceFrom + index - plainFrom;
            const character = before.text.charAt(index).toLowerCase();
            if ((replaced.from <= source && source < replaced.to) || character.trim() === "") {
                continue;
            }
            at = text.indexOf(character, at) + 1;
            if (at === 0) {
                return false;
            }
        }
    }
    return true;
}
