/**
 * Pasting a list where a list of the same kind already is.
 *
 * Two lists of one kind next to each other are one list to the parser, with or
 * without a blank line between them. So a pasted list cannot stay a list of its
 * own there, and it should not: its entries become entries of the list that is
 * already there. They take over its marker and its indent, follow each other
 * without a blank line, and a numbered list counts on through them, in the
 * field as in the plain text.
 *
 * Where they go, by where the caret stands:
 *
 *   - in an entry without text, or with all of it selected: the first pasted
 *     entry goes into it;
 *   - in front of the text of an entry: above it;
 *   - in the middle of the text of an entry: between its two halves;
 *   - anywhere else in an entry: below it, and below all that belongs to it;
 *   - on a line next to a list: at that end of the list.
 *
 * Any other block that is pasted into an entry without text becomes what that
 * entry holds, with every line of it indented to belong there.
 */
import { ChangeSet, Text } from "@codemirror/state";
import type { ChangeSpec, EditorState, Line } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

import { LINE_PREFIX, MAX_TEXT_LENGTH } from "../domain/plainText";
import { markdownLanguage } from "./language";
import { isList, keepsSurroundings, maskedStart, startsText } from "./surroundings";

/** Where pasted Markdown goes: the change that puts it there, the end of it, and what the parser makes of the result. */
export interface Placed {
    readonly changes: ChangeSet;
    readonly caret: number;
    readonly tree: Tree;
}

/** One entry of the pasted list: its lines without the marker and without the indent that belongs to it. */
interface Entry {
    readonly lines: readonly string[];
    /** True when a blank line stands in front of it. */
    readonly apart: boolean;
}

const BOX = /^\[[ xX]\](?=\s|$)/;

function itemsOf(list: SyntaxNode): SyntaxNode[] {
    return list.getChildren("ListItem");
}

function entriesOf(markdown: string, list: SyntaxNode): Entry[] {
    let end = list.from;
    return itemsOf(list).map((item) => {
        const mark = item.getChild("ListMark");
        const width = mark === null ? 0 : mark.to - mark.from + 1;
        const [first = "", ...rest] = markdown.slice(item.from, item.to).split("\n");
        const indent = new RegExp(`^ {0,${width.toString()}}`);
        const entry = {
            lines: [first.slice(width), ...rest.map((line) => line.replace(indent, ""))],
            apart: markdown.slice(end, item.from).split("\n").length > 2,
        };
        end = item.to;
        return entry;
    });
}

/** The entries as a list with the given marker, every line but the first behind the given prefix. */
function written(entries: readonly Entry[], mark: string, prefix: string): string {
    const blank = `\n${prefix.trimEnd()}`;
    const indent = " ".repeat(mark.length + 1);
    return entries
        .map(({ lines, apart }, index) => {
            const [first = "", ...rest] = lines;
            const above = index === 0 ? "" : `${apart ? blank : ""}\n${prefix}`;
            const below = rest.map((line) => (line === "" ? blank : `\n${prefix}${indent}${line}`));
            return `${above}${first === "" ? mark : `${mark} ${first}`}${below.join("")}`;
        })
        .join("");
}

/** Where the marker of an entry is. An entry whose list is indented starts in front of its indent. */
function markerOf(item: SyntaxNode): number {
    return item.getChild("ListMark")?.from ?? item.from;
}

/** What stands in front of a marker on its line, as the lines below it have to repeat it. */
function prefixOf(doc: Text, item: SyntaxNode): string {
    const marker = markerOf(item);
    const line = doc.lineAt(marker);
    return line.text.slice(0, marker - line.from).replace(/[^\s>]/g, " ");
}

function quoteDepth(text: string): number {
    return (/^[ \t>]*/.exec(text)?.[0].match(/>/g) ?? []).length;
}

function isBlank(doc: Text, line: number): boolean {
    return LINE_PREFIX.test(doc.line(line).text);
}

/** The last line of an entry. In a quote the parser counts blank lines below it in, and they are not. */
function lastLineOf(doc: Text, item: SyntaxNode): number {
    const first = doc.lineAt(item.from).number;
    let last = doc.lineAt(item.to).number;
    while (last > first && isBlank(doc, last)) {
        last--;
    }
    return last;
}

/** The entries of a kind of list that a line belongs to, outermost first. */
function itemsAround(tree: Tree, doc: Text, kind: string, line: number): SyntaxNode[] {
    const found: SyntaxNode[] = [];
    tree.iterate({
        from: doc.line(line).from,
        to: doc.line(line).to,
        enter({ node }) {
            if (
                node.name === "ListItem" &&
                node.parent?.name === kind &&
                doc.lineAt(node.from).number <= line &&
                line <= lastLineOf(doc, node)
            ) {
                found.push(node);
            }
        },
    });
    return found;
}

/** The entry of a kind of list that is next to a line, with nothing but blank lines between. */
function neighbour(tree: Tree, doc: Text, kind: string, line: number, step: 1 | -1): SyntaxNode | null {
    let next = line + step;
    while (next >= 1 && next <= doc.lines && isBlank(doc, next)) {
        next += step;
    }
    if (next < 1 || next > doc.lines) {
        return null;
    }
    const item = itemsAround(tree, doc, kind, next)[0];
    if (item === undefined || (step === 1 && doc.lineAt(item.from).number !== next)) {
        return null;
    }
    // A list in a quote is no neighbour of a line outside of it, nor the other way round.
    return quoteDepth(doc.line(line).text) === quoteDepth(prefixOf(doc, item)) ? item : null;
}

/** What goes into the document, and where the pasted list stands in it. */
interface Insertion {
    readonly from: number;
    readonly to: number;
    readonly before: string;
    readonly list: string;
    readonly after: string;
    /** What is left of a line that is split, and follows the list as text. */
    readonly rest?: string;
    /** The entries the list was written from. */
    readonly entries: readonly Entry[];
}

/** The box behind the mark of an entry, if it has one, and where the text starts on that line. */
function startOf(doc: Text, mark: SyntaxNode): { readonly box: string; readonly textFrom: number } {
    const line = doc.lineAt(mark.from);
    const behindMark = doc.sliceString(mark.to, line.to).trimStart();
    const box = BOX.exec(behindMark)?.[0] ?? "";
    return { box, textFrom: line.to - behindMark.slice(box.length).trimStart().length };
}

/** True when a stretch is all the text of an entry, on the line of its mark. */
function isAllOf(doc: Text, item: SyntaxNode, mark: SyntaxNode, from: number, to: number): boolean {
    const line = doc.lineAt(mark.from);
    return from === startOf(doc, mark).textFrom && to <= line.to && doc.sliceString(to, line.to).trim() === "" && lastLineOf(doc, item) === line.number;
}

/** The innermost entry a line belongs to, in a list of either kind, and its mark. */
function entryAt(tree: Tree, doc: Text, line: number): { readonly item: SyntaxNode; readonly mark: SyntaxNode; readonly kind: string } | null {
    const [found] = ["BulletList", "OrderedList"]
        .flatMap((kind) => itemsAround(tree, doc, kind, line).map((item) => ({ item, kind })))
        .sort((a, b) => b.item.from - a.item.from || a.item.to - b.item.to);
    const mark = found?.item.getChild("ListMark") ?? null;
    return found === undefined || mark === null ? null : { ...found, mark };
}

/** True where a stretch starts right behind the mark of an entry, and takes the rest of the line with it: nothing is left behind that mark. */
export function isBehindMark({ doc }: EditorState, tree: Tree, from: number, to: number): boolean {
    const line = doc.lineAt(from);
    const mark = entryAt(tree, doc, line.number)?.mark;
    return (
        mark !== undefined &&
        line.from <= mark.from &&
        mark.to <= from &&
        /^[ \t]*(?:\[[ xX]\][ \t]*)?$/.test(doc.sliceString(mark.to, from)) &&
        doc.sliceString(to, doc.lineAt(to).to).trim() === ""
    );
}

/** The column a place on a line stands in, as Markdown counts: a tab goes on to the next one that four divides. */
function columnAt(line: string, offset: number): number {
    return [...line.slice(0, offset)].reduce((column, character) => column + (character === "\t" ? 4 - (column % 4) : 1), 0);
}

/**
 * What has to stand in front of a line that goes on with what the marks at the
 * start of another one opened: a quote by its mark, an entry by its width.
 *
 * A blank behind the mark of a quote belongs to the mark. Where there is none,
 * what follows was counted from the mark itself, and has to stand one further
 * right behind a mark that has one. A tab belongs to the mark only where the
 * quote goes on, not on the line it begins on: `begun` is the number of quotes
 * that began above.
 */
function goingOn(front: string, begun: number): string {
    let quotes = 0;
    return front.replace(/>\t|[^]/g, (part, at: number) => {
        if (!part.startsWith(">")) {
            return " ".repeat(columnAt(front, at + 1) - columnAt(front, at));
        }
        quotes++;
        if (part === ">\t") {
            return quotes <= begun ? part : `> ${" ".repeat(columnAt(front, at + 2) - columnAt(front, at + 1))}`;
        }
        return /[ >]/.test(front.charAt(at + 1)) ? ">" : "> ";
    });
}

/** The number of quotes around a mark that began above its line. */
function quotesBegun(mark: SyntaxNode, line: Line): number {
    let begun = 0;
    for (let node = mark.parent; node !== null; node = node.parent) {
        begun += node.name === "Blockquote" && node.from < line.from ? 1 : 0;
    }
    return begun;
}

/**
 * How far behind the start of its mark the text of an entry begins, in columns.
 * That is one behind the mark where code follows, or nothing on that line.
 */
function textIndent({ from, text }: Line, mark: SyntaxNode): number {
    const end = mark.to - from;
    const blanks = /^[ \t]*/.exec(text.slice(end))?.[0].length ?? 0;
    const behind = columnAt(text, end);
    const width = columnAt(text, end + blanks) - behind;
    return behind - columnAt(text, mark.from - from) + (end + blanks === text.length || width > 4 ? 1 : width);
}

/**
 * Markdown whose code is indented by blanks alone. A tab goes on to a column of
 * the line, and in an entry that is another one than it was in the copy.
 */
function withoutCodeTabs({ markdown, tree }: Pasted): string {
    let [written, done] = ["", 0];
    tree.iterate({
        enter({ name, from, to }) {
            if (name === "CodeBlock") {
                const start = markdown.lastIndexOf("\n", from - 1) + 1;
                written += markdown.slice(done, start) + markdown.slice(start, to).replace(/^ {0,3}\t/gm, "    ");
                done = to;
            }
        },
    });
    return written + markdown.slice(done);
}

/**
 * Markdown written so that all of it goes on in the entry the selection starts
 * in: every line but the first gets the indent of what that entry holds. Without
 * it a second paragraph would end the list, and what is below would go with it.
 *
 * Null outside of an entry, and for anything with a list in it: those entries
 * go on with the ones that are there.
 */
export function heldByEntry({ doc, selection }: EditorState, tree: Tree, pasted: Pasted): string | null {
    const { from, to } = selection.main;
    const entry = entryAt(tree, doc, doc.lineAt(from).number);
    const hasList = ["BulletList", "OrderedList"].some((kind) => pasted.tree.topNode.getChild(kind) !== null);
    if (entry === null || from < entry.mark.to || hasList) {
        return null;
    }
    const { mark } = entry;
    const line = doc.lineAt(mark.from);
    const prefix = goingOn(line.text.slice(0, mark.from - line.from), quotesBegun(mark, line));
    const indent = prefix + " ".repeat(textIndent(line, mark));
    const rest = doc.sliceString(to, doc.lineAt(to).to);
    const [first = "", ...lines] = withoutCodeTabs(pasted).split("\n");
    return [
        first,
        ...lines.map((below, index) => {
            // The last line goes on with what stood behind the selection. In code, a line can be nothing but blanks.
            const isEmpty = index === lines.length - 1 ? /^[ \t]*$/.test(below + rest) : below === "";
            return isEmpty ? prefix.trimEnd() : indent + below;
        }),
    ].join("\n");
}

/** Puts the entries into the entry the caret is in, or in place of `all` its text. */
function insideItem(doc: Text, tree: Tree, item: SyntaxNode, mark: SyntaxNode, caret: number, all: boolean, entries: readonly Entry[]): Insertion {
    const prefix = prefixOf(doc, item);
    const marker = doc.sliceString(mark.from, mark.to);
    const line = doc.lineAt(caret);
    const markLine = doc.lineAt(item.from);
    const list = written(entries, marker, prefix);
    const { box, textFrom } = startOf(doc, mark);

    if (all || (line.number === markLine.number && textFrom === markLine.to)) {
        // The box of a task that has no text yet is kept, unless the first entry brings its own.
        const [first, ...rest] = entries;
        const [text = "", ...more] = first?.lines ?? [];
        const boxed = box === "" || BOX.test(text) ? entries : [{ lines: [`${box} ${text}`, ...more], apart: false }, ...rest];
        return { from: mark.from, to: line.to, before: "", list: written(boxed, marker, prefix), after: "", entries: boxed };
    }
    if (line.number === markLine.number && caret <= textFrom) {
        return { from: mark.from, to: mark.from, before: "", list, after: `\n${prefix}`, entries };
    }
    const inner = tree.resolveInner(caret);
    const inText = (inner.name === "Paragraph" || inner.name === "Task") && inner.parent?.from === item.from;
    const behind = doc.sliceString(caret, line.to);
    if (!inText || behind.trim() === "") {
        const end = doc.line(lastLineOf(doc, item)).to;
        return { from: end, to: end, before: `\n${prefix}`, list, after: "", entries };
    }
    return {
        from: line.number > markLine.number && LINE_PREFIX.test(doc.sliceString(line.from, caret)) ? line.from - 1 : caret,
        to: line.to - behind.trimStart().length,
        before: `\n${prefix}`,
        list,
        after: `\n${prefix}${marker} ${box === "" ? "" : `${box} `}`,
        rest: behind.trimStart(),
        entries,
    };
}

/** Puts the entries at the end, or at the start, of the list next to the line the caret is on. */
function besideList(doc: Text, tree: Tree, kind: string, caret: number, entries: readonly Entry[]): Insertion | null {
    const line = doc.lineAt(caret);
    const front = doc.sliceString(line.from, caret);
    const behind = doc.sliceString(caret, line.to);
    const free = LINE_PREFIX.test(front);
    const above = free ? neighbour(tree, doc, kind, line.number, -1) : null;
    const below = behind.trim() === "" ? neighbour(tree, doc, kind, line.number, 1) : null;
    const item = above ?? below;
    const mark = item?.getChild("ListMark") ?? null;
    if (item === null || mark === null) {
        return null;
    }
    const prefix = prefixOf(doc, item);
    const blank = `\n${prefix.trimEnd()}`;
    const list = written(entries, doc.sliceString(mark.from, mark.to), prefix);
    if (free && behind.trim() !== "") {
        // Above the line, which stays as it is. An entry of another list needs no blank line in front of it.
        const entry = [...itemsAround(tree, doc, "BulletList", line.number), ...itemsAround(tree, doc, "OrderedList", line.number)].some(
            ({ from }) => from >= line.from,
        );
        return { from: line.from, to: line.from, before: prefix, list, after: entry ? "\n" : `${blank}\n`, entries };
    }
    const apartAbove = above === null && line.number > 1 && !isBlank(doc, line.number - 1);
    const apartBelow = below === null && line.number < doc.lines && !isBlank(doc, line.number + 1);
    return {
        from: free ? line.from : caret,
        to: line.to,
        before: free ? `${apartAbove ? `${prefix.trimEnd()}\n` : ""}${prefix}` : `${blank}\n${prefix}`,
        list,
        after: apartBelow ? blank : "",
        entries,
    };
}

/**
 * What it takes for the numbers of a numbered list to say what they count to,
 * from the entry at a position on. The plain text counts from the first number
 * whatever the others say, and the field shows them as they are written. An
 * entry whose number gets longer or shorter takes its lines along.
 */
function renumbered(doc: Text, tree: Tree, position: number): ChangeSpec[] {
    const line = doc.lineAt(position).number;
    const start = itemsAround(tree, doc, "OrderedList", line).find((item) => markerOf(item) >= position);
    const list = start?.parent ?? null;
    if (start === undefined || list === null) {
        return [];
    }
    const changes: ChangeSpec[] = [];
    let number: number | null = null;
    for (const item of itemsOf(list)) {
        const mark = item.getChild("ListMark");
        if (mark === null) {
            continue;
        }
        const old = doc.sliceString(mark.from, mark.to);
        number = number === null ? parseInt(old, 10) : number + 1;
        const wanted = number.toString() + old.slice(-1);
        if (mark.from < position || wanted === old) {
            continue;
        }
        changes.push({ from: mark.from, to: mark.to, insert: wanted });
        const prefix = prefixOf(doc, item);
        const column = prefix.length;
        const wider = wanted.length - old.length;
        const last = lastLineOf(doc, item);
        for (let next = doc.lineAt(item.from).number + 1; wider !== 0 && next <= last; next++) {
            const { from, text } = doc.line(next);
            const front = text.slice(0, column);
            const behind = text.slice(column);
            const inside = LINE_PREFIX.test(front) && quoteDepth(front) === quoteDepth(prefix);
            if (!inside || behind.trim() === "" || behind.slice(0, old.length + 1).trim() !== "") {
                // Blank, or a line that goes on without the indent or without the mark of the quote.
                continue;
            }
            changes.push(
                wider > 0
                    ? { from: from + column, insert: " ".repeat(wider) }
                    : { from: from + column, to: from + column - wider },
            );
        }
    }
    return changes;
}

/** What the parser makes of an entry, whatever its marker and however far its lines are indented. */
function outline(node: SyntaxNode, doc: Text, column: number, top = true): string {
    const parts: string[] = [node.name];
    let gap = "";
    let at = top ? markerOf(node) : node.from;
    const close = (): void => {
        parts.push(JSON.stringify(gap.replace(/\n[ \t]*/g, "\n")));
        gap = "";
    };
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
        gap += doc.sliceString(at, child.from);
        at = child.to;
        if (child.name === "QuoteMark" && child.from - doc.lineAt(child.from).from < column) {
            // Part of what every line of the list starts with.
            continue;
        }
        close();
        parts.push(top && child.name === "ListMark" ? child.name : outline(child, doc, column, false));
    }
    gap += doc.sliceString(at, node.to);
    close();
    return `(${parts.join(" ")})`;
}

function outlines(items: readonly SyntaxNode[], doc: Text, column: number): string {
    return items.map((item) => outline(item, doc, column)).join("\n");
}

function parse(text: string): Tree {
    return markdownLanguage.parser.parse(text);
}

/** Every node below one in its order and its place in the others, wherever it stands. */
function structure(top: SyntaxNode): string {
    const parts: string[] = [];
    for (let child = top.firstChild; child !== null; child = child.nextSibling) {
        parts.push(`${child.name}(${structure(child)})`);
    }
    return parts.join(" ");
}

/** A document whose numbers say what they count to, and what it took. */
export interface Counted {
    readonly numbers: ChangeSet;
    readonly doc: Text;
    readonly tree: Tree;
}

/**
 * Has the lists at the given positions count on from there. The numbers stay as
 * they are when anything would read differently for it: a paragraph below an
 * entry can be too far to the left for "10." and not for "3.". The column counts
 * by itself then; the field shows the numbers that are written.
 */
export function countOn(doc: Text, tree: Tree, positions: readonly number[]): Counted {
    const numbers = ChangeSet.of(positions.flatMap((position) => renumbered(doc, tree, position)), doc.length);
    if (!numbers.empty) {
        const result = numbers.apply(doc);
        const after = parse(result.toString());
        if (structure(after.topNode) === structure(tree.topNode)) {
            return { numbers, doc: result, tree: after };
        }
    }
    return { numbers: ChangeSet.empty(doc.length), doc, tree };
}

/** Markdown from a clipboard, and what the parser makes of it on its own. */
export interface Pasted {
    readonly markdown: string;
    readonly tree: Tree;
}

/**
 * Puts an insertion into a document. Null when anything around it or in it
 * would not be there what it is. `masked` writes the rest of a split line so
 * that it stays text.
 */
function put(doc: Text, tree: Tree, kind: string, pasted: Pasted, insertion: Insertion, masked: boolean): Placed | "too-long" | null {
    const { before, list, entries, rest = "" } = insertion;
    const start = masked ? maskedStart(rest) : { length: 0, text: "" };
    const after = insertion.after + start.text;
    const replaced = { from: insertion.from, to: insertion.to + start.length };
    const changes = ChangeSet.of({ ...replaced, insert: Text.of((before + list + after).split("\n")) }, doc.length);
    const joined = changes.apply(doc);
    if (joined.length > MAX_TEXT_LENGTH) {
        return "too-long";
    }
    const joinedTree = parse(joined.toString());
    const from = insertion.from + before.length;
    const end = from + list.length + after.length;
    if (!keepsSurroundings(tree, replaced, joinedTree, { from: insertion.from, to: end })) {
        return null;
    }
    if (rest !== "" && !startsText(joinedTree, end - start.text.length)) {
        return null;
    }
    // The entries have to be there what they are on their own.
    const counted = countOn(joined, joinedTree, [from]);
    const { numbers, doc: result } = counted;
    const alone = Text.of((pasted.markdown === "" ? written(entries, "1.", "") : pasted.markdown).split("\n"));
    const original = (pasted.markdown === "" ? parse(alone.toString()) : pasted.tree).topNode.firstChild;
    const first = numbers.mapPos(from, -1);
    const there = itemsAround(counted.tree, result, kind, result.lineAt(first).number).find((candidate) => markerOf(candidate) === first);
    if (there?.parent == null || original === null) {
        return null;
    }
    const siblings = itemsOf(there.parent).filter((sibling) => markerOf(sibling) >= first);
    const same = outlines(siblings.slice(0, entries.length), result, prefixOf(result, there).length) === outlines(itemsOf(original), alone, 0);
    return same ? { changes: changes.compose(numbers), caret: numbers.mapPos(from + list.length, -1), tree: counted.tree } : null;
}

/**
 * The change that puts a pasted list into the list it lands in or next to.
 * `original` is the tree of the document as it is.
 *
 * "elsewhere" when there is no such list, or when what is pasted is more than a
 * list; "too-long" when the field would be longer than a formatted field may be;
 * null when an entry would not be there what it is on its own.
 */
export function placedInList(state: EditorState, pasted: Pasted, original: Tree): Placed | "elsewhere" | "too-long" | null {
    const pastedList = pasted.tree.topNode.firstChild;
    if (pastedList?.nextSibling !== null || !isList(pastedList.name)) {
        return "elsewhere";
    }

    const { from: caret, to } = state.selection.main;
    /** The innermost entry around the caret, and its mark. */
    const entryIn = (tree: Tree, doc: Text): { item: SyntaxNode | undefined; mark: SyntaxNode | null } => {
        const around = itemsAround(tree, doc, pastedList.name, doc.lineAt(caret).number);
        const item = around[around.length - 1];
        return { item, mark: item?.getChild("ListMark") ?? null };
    };
    // What is selected goes first. What is left decides where the list is put.
    // All the text of an entry stays until then: below a paragraph, an entry without any is none.
    const chosen = entryIn(original, state.doc);
    const all = chosen.item !== undefined && chosen.mark !== null && isAllOf(state.doc, chosen.item, chosen.mark, caret, to);
    const cut = state.changes(all ? [] : { from: caret, to });
    const doc = cut.apply(state.doc);
    const tree = cut.empty ? original : parse(doc.toString());
    const entries = entriesOf(pasted.markdown, pastedList);
    const { item, mark } = entryIn(tree, doc);
    const insertion =
        item === undefined || mark === null
            ? besideList(doc, tree, pastedList.name, caret, entries)
            : insideItem(doc, tree, item, mark, caret, all, entries);
    if (insertion === null) {
        return "elsewhere";
    }
    // An entry that got the box of the one it went into is held against itself as it is written then.
    const source = insertion.entries === entries ? pasted : { markdown: "", tree: pasted.tree };
    const place =
        put(doc, tree, pastedList.name, source, insertion, false) ??
        (insertion.rest === undefined ? null : put(doc, tree, pastedList.name, source, insertion, true));
    return place === null || place === "too-long" ? place : { ...place, changes: cut.compose(place.changes) };
}

/**
 * The change that makes pasted Markdown what an entry holds that has no text,
 * or whose text is selected: every line of it is indented to belong there. Null
 * where there is no such entry, and where the Markdown would not be there what
 * it is on its own; "too-long" as above.
 */
export function placedInEntry(state: EditorState, pasted: Pasted, original: Tree): Placed | "too-long" | null {
    const { doc } = state;
    const { from, to } = state.selection.main;
    const entry = entryAt(original, doc, doc.lineAt(from).number);
    if (entry === null || !isBehindMark(state, original, from, to) || startOf(doc, entry.mark).box !== "") {
        // Behind the box of a task there are words, and no blocks.
        return null;
    }
    const { item, mark, kind } = entry;
    const entries = [{ lines: pasted.markdown.split("\n"), apart: false }];
    const held = parse(written(entries, "1.", "")).topNode.firstChild?.getChild("ListItem") ?? null;
    if (held === null || structure(held) !== `ListMark() ${structure(pasted.tree.topNode)}`) {
        return null;
    }
    const list = written(entries, doc.sliceString(mark.from, mark.to), prefixOf(doc, item));
    const insertion = { from: mark.from, to: doc.lineAt(to).to, before: "", list, after: "", entries };
    return put(doc, original, kind, { markdown: "", tree: pasted.tree }, insertion, false);
}
