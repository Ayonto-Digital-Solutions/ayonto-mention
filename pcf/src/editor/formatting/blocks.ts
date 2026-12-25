/**
 * Headings, lists and quotes: what the buttons for them do to the lines of a
 * selection.
 *
 * A command writes what it means and has the result read again. In Markdown a
 * line is what the lines around it let it be: text below an item of a list
 * belongs to that item, a number other than 1 starts no list below a paragraph.
 * Where the reading differs from what was meant, a blank line is put in between,
 * which is how a person would write it. Where that does not help, nothing is
 * changed.
 */
import { Text } from "@codemirror/state";
import type { ChangeSet } from "@codemirror/state";

import { guardLineStart } from "../../domain/paste/escape";
import { applied } from "./inline";
import {
    TEXT,
    behindQuotes,
    blanksAt,
    canChange,
    innermost,
    itemStartingOn,
    linesOf,
    touchedLines,
    widthOf,
} from "./lines";
import type { Item, Line, LineContent, ListKind } from "./lines";
import { onEachLine, textAfter } from "./mending";
import { lineAround, lostBreaks, readAs, signsShown, staysFormatted } from "./written";
import type { Edit, Span, Written } from "./written";

export type HeadingLevel = 1 | 2 | 3;
export type LineCommand =
    | { readonly block: "heading"; readonly level: HeadingLevel }
    /** Text that is no heading. It is only ever put there, and not taken off again. */
    | { readonly block: "text" }
    | { readonly block: "list"; readonly kind: ListKind };
export type BlockCommand = LineCommand | { readonly block: "quote" };

/** What a line has to be behind a change. */
interface Wanted {
    readonly content: LineContent;
    readonly lists: readonly ListKind[];
    readonly quotes: number;
}

/** A change to lines, and what comes of it for each of them. */
interface Plan {
    readonly edits: readonly Edit[];
    /** By the line as it was. A line that is not in here has to be what it was; one with null goes away. */
    readonly wanted: ReadonlyMap<number, Wanted | null>;
}

function sliceAt(text: string, { from, to }: Span): string {
    return text.slice(from, to);
}

function isBlankLine(text: string, line: Span): boolean {
    return sliceAt(text, line).replace(/>/g, "").trim() === "";
}

function isHeadingLine({ content }: Line): boolean {
    return content !== TEXT && content !== "";
}

/** The lines a command for headings, text or lists is about. */
function lineTargets(text: string, lines: readonly Line[], selection: Span, command: LineCommand): readonly Line[] {
    const touched = touchedLines(lines, selection);
    const found = new Set<Line>();
    for (const line of touched) {
        if (!canChange(line) || (touched.length > 1 && isBlankLine(text, line))) {
            continue;
        }
        const item = innermost(line);
        if (command.block === "list" && item !== null) {
            // The second line of an item belongs to what the first one starts.
            const first = lines[item.first];
            if (first !== undefined && canChange(first)) {
                found.add(first);
            }
            continue;
        }
        // A heading with a line below it is one with all its lines.
        for (const other of lines.slice(line.block.first, line.block.last + 1)) {
            if (!other.isUnderline) {
                found.add(other);
            }
        }
    }
    const all = [...found].sort((left, right) => left.index - right.index);
    return command.block === "text" ? all.filter(isHeadingLine) : all;
}

/** The lines a quote is put on or taken off: those touched, and all of a block that cannot be cut. */
function quoteTargets(text: string, lines: readonly Line[], selection: Span): readonly Line[] {
    const found = new Set<number>();
    for (const line of touchedLines(lines, selection)) {
        // An empty line leaves a quote by itself.
        const isAlone = isBlankLine(text, line);
        // A list goes in and out as one, unless the quote is in one of its items.
        const [outer] = line.items;
        const list = outer?.quotes === line.quotes && !isAlone ? outer.list : undefined;
        if (list !== undefined) {
            // With the blank lines between its items, or it would be a quote for each of them.
            const of = lines.filter(({ items }) => items[0]?.list === list).map(({ index }) => index);
            for (let index = Math.min(...of); index <= Math.max(...of); index++) {
                found.add(index);
            }
        }
        // So it does in a hint, as long as that has a text above it.
        const above = isAlone && line.hint !== null ? lines.slice(line.hint.first + 1, line.index) : [];
        const { first, last } = (above.some((other) => !isBlankLine(text, other)) ? null : line.hint) ?? line.block;
        for (let index = first; index <= last; index++) {
            found.add(index);
        }
    }
    return lines.filter(({ index }) => found.has(index));
}

function areAll(targets: readonly Line[], command: BlockCommand): boolean {
    if (targets.length === 0) {
        return false;
    }
    switch (command.block) {
        case "heading":
            return targets.every(({ content }) => content === `h${command.level.toString()}`);
        case "text":
            return !targets.some(isHeadingLine);
        case "list":
            return targets.every((line) => innermost(line)?.kind === command.kind);
        case "quote":
            return targets.every(({ quotes }) => quotes > 0);
    }
}

/** Whether all lines of a selection are what a command makes of them. Then it takes that off again. */
export function isBlockOn(written: Written, selection: Span, command: BlockCommand): boolean {
    const lines = linesOf(written);
    return areAll(
        command.block === "quote"
            ? touchedLines(lines, selection).filter((line) => !isBlankLine(written.text, line) || line.quotes > 0)
            : lineTargets(written.text, lines, selection, command),
        command,
    );
}

/** The text of a line, without the signs that make it a heading or an item. */
function textOf(text: string, line: Line): Span {
    const [open, close] = line.headingMarks;
    if (open !== undefined) {
        const from = open.to + blanksAt(text, open.to, line.to).length;
        const to = close === undefined ? line.to : Math.max(from, close.from);
        return { from, to: from + text.slice(from, to).trimEnd().length };
    }
    const start = behindQuotes(text, line, line.quotes);
    const from = itemStartingOn(line)?.textFrom ?? start + blanksAt(text, start, line.to).length;
    return { from, to: line.to };
}

/** The same text, written so that it stays text where it will stand. */
function guarded(raw: string, inHeading: boolean): string {
    if (inHeading) {
        // Signs at the end would be read as the end of the heading.
        return raw.replace(/(^|[ \t])(#+[ \t]*)$/, "$1\\$2");
    }
    const pieces = [...raw];
    guardLineStart(pieces, raw, true);
    return pieces.join("");
}

/** The change from one text to another, without what they start and end with alike. */
function difference(from: number, before: string, after: string): readonly Edit[] {
    if (before === after) {
        return [];
    }
    let start = 0;
    while (start < Math.min(before.length, after.length) && before.charAt(start) === after.charAt(start)) {
        start++;
    }
    let end = 0;
    while (
        end < Math.min(before.length, after.length) - start &&
        before.charAt(before.length - 1 - end) === after.charAt(after.length - 1 - end)
    ) {
        end++;
    }
    return [{ from: from + start, to: from + before.length - end, insert: after.slice(start, after.length - end) }];
}

function heldItems({ items, held }: Line): readonly Item[] {
    return items.slice(0, held);
}

/** Moves the start of a line in or out, behind the signs of the quotes around it. */
function shifted(text: string, line: Line, quotes: number, by: number): readonly Edit[] {
    const from = behindQuotes(text, line, quotes);
    const blanks = blanksAt(text, from, line.to);
    return by === 0 || from + blanks.length >= line.to
        ? []
        : [{ from, to: from + blanks.length, insert: " ".repeat(Math.max(0, widthOf(blanks) + by)) }];
}

/** How an item of a list starts, up to what it holds. The box of a task is held by it. */
function signOf(kind: ListKind, bullet: string): string {
    return kind === "ordered" ? "1. " : `${bullet} `;
}

/** The sign the list above a line has, or the line itself: an item with another one starts a list of its own. */
function bulletNear(text: string, lines: readonly Line[], line: Line): string {
    for (const item of [itemStartingOn(line), innermost(lines[line.index - 1] ?? line)]) {
        const sign = item === null ? "" : sliceAt(text, item.mark);
        if (/^[-*+]$/.test(sign)) {
            return sign;
        }
    }
    return "-";
}

/** What one line becomes, and its item with it. */
function planLines(text: string, lines: readonly Line[], targets: readonly Line[], command: LineCommand): Plan {
    const on = command.block !== "text" && !areAll(targets, command);
    const edits: Edit[] = [];
    const wanted = new Map<number, Wanted | null>();
    /** What becomes of the items that change: one of another kind, or none. */
    const becomes = new Map<Item, { readonly kind: ListKind | null; readonly width: number }>();

    for (const line of targets) {
        const item = itemStartingOn(line);
        const isHeading = isHeadingLine(line);
        const span = textOf(text, line);
        const raw = sliceAt(text, span);
        if (command.block !== "list") {
            // An item that holds a heading goes on holding one, or its text.
            const from = item !== null && !isHeading ? item.mark.from : (line.headingMarks[0]?.from ?? span.from);
            edits.push({ from, to: span.from, insert: on && command.block === "heading" ? `${"#".repeat(command.level)} ` : "" });
            edits.push(...difference(span.from, raw, on || isHeading ? guarded(raw, on) : raw));
            edits.push({ from: span.to, to: line.to, insert: "" });
            if (item !== null && !isHeading) {
                becomes.set(item, { kind: null, width: 0 });
            }
        } else if (on) {
            const bullet = bulletNear(text, lines, line);
            const sign = signOf(command.kind, bullet);
            const from = item?.mark.from ?? line.headingMarks[0]?.from ?? span.from;
            edits.push({ from, to: span.from, insert: command.kind === "task" ? `${sign}[ ] ` : sign });
            edits.push(...difference(span.from, raw, isHeading ? guarded(raw, false) : raw));
            edits.push({ from: span.to, to: line.to, insert: "" });
            if (item !== null) {
                becomes.set(item, { kind: command.kind, width: sign.length });
            }
        } else if (item !== null) {
            // What the item held was read as a block of its own before, and is again.
            edits.push({ from: item.mark.from, to: item.textFrom, insert: "" });
            becomes.set(item, { kind: null, width: 0 });
        }
        const underline = lines[line.block.last];
        if (underline?.isUnderline === true && !wanted.has(underline.index)) {
            edits.push({ from: underline.from - 1, to: underline.to, insert: "" });
            wanted.set(underline.index, null);
        }
    }

    for (const line of lines) {
        const isTarget = targets.includes(line);
        const around = heldItems(line).filter((item) => becomes.has(item) && item.first !== line.index);
        const by = around.reduce(
            (sum, item) => sum + (becomes.get(item)?.width ?? 0) - (item.contentFrom - item.mark.from),
            0,
        );
        edits.push(...shifted(text, line, around[0]?.quotes ?? 0, by));
        if (wanted.has(line.index) || (!isTarget && !line.items.some((item) => becomes.has(item)))) {
            continue;
        }
        const isNew = isTarget && itemStartingOn(line) === null;
        const lists = (isNew ? heldItems(line) : line.items).flatMap((item) => {
            const next = becomes.get(item);
            const kind = next === undefined ? item.kind : next.kind;
            return kind === null ? [] : [kind];
        });
        if (isNew && command.block === "list" && on) {
            lists.push(command.kind);
        }
        const plain = sliceAt(text, textOf(text, line)).trim() === "" ? "" : TEXT;
        const made = command.block === "heading" && on ? `h${command.level.toString()}` : plain;
        const isMade = isTarget && (command.block !== "list" || on);
        wanted.set(line.index, { content: isMade ? made : line.content, lists, quotes: line.quotes });
    }
    return { edits: [...edits, ...countedDown(text, lines, becomes)], wanted };
}

/** The numbers behind items that leave a list: it goes on counting without them. */
function countedDown(
    text: string,
    lines: readonly Line[],
    becomes: ReadonlyMap<Item, { readonly kind: ListKind | null }>,
): readonly Edit[] {
    const gone = new Map<number, number>();
    const edits: Edit[] = [];
    for (const item of itemsOf(lines)) {
        const number = numberOf(text, item);
        if (becomes.has(item)) {
            gone.set(item.list, (gone.get(item.list) ?? 0) + 1);
        } else if (number !== null && gone.has(item.list)) {
            const next = Math.max(1, number.value - (gone.get(item.list) ?? 0));
            edits.push({ ...number.digits, insert: next.toString() });
        }
    }
    return edits;
}

function planQuote(text: string, targets: readonly Line[], on: boolean): Plan {
    const edits: Edit[] = [];
    const wanted = new Map<number, Wanted | null>();
    for (const line of targets) {
        // A blank line between two items is in the list in a quote, and in none outside of it.
        const lists = isBlankLine(text, line) ? [] : line.items.map(({ kind }) => kind);
        const marker = line.hint?.marker;
        if (on) {
            if (line.quotes === 0) {
                const sign = line.from === line.to && targets.length > 1 ? ">" : "> ";
                edits.push({ from: line.from, to: line.from, insert: sign });
                wanted.set(line.index, { content: line.content, lists, quotes: 1 });
            }
        } else if (marker !== undefined && marker.from >= line.from && marker.to <= line.to) {
            // The word that makes it a hint is nothing without the quote.
            edits.push({ from: line.from, to: Math.min(line.to + 1, text.length), insert: "" });
            wanted.set(line.index, null);
        } else if (line.quotes > 0) {
            const mark = line.quoteMarks[line.quotes - 1];
            if (mark !== undefined) {
                edits.push({ from: mark.from, to: mark.to + (text.charAt(mark.to) === " " ? 1 : 0), insert: "" });
            }
            wanted.set(line.index, { content: line.content, lists, quotes: line.quotes - 1 });
        }
    }
    return { edits, wanted };
}

function sameLists(left: readonly ListKind[], right: readonly ListKind[]): boolean {
    return left.length === right.length && left.every((kind, index) => kind === right[index]);
}

/** A blank line more often than this, and the change is not what was meant. */
const MAX_BLANK_LINES = 60;

/**
 * Makes a change, with a blank line wherever two lines would otherwise be read
 * as one block and must not be. Null when they are read as something else still.
 */
function carriedOut(text: string, lines: readonly Line[], { edits, wanted }: Plan): ChangeSet | null {
    let { changes, after } = applied(text, edits);
    for (let round = 0; round <= MAX_BLANK_LINES; round++) {
        const now = linesOf(readAs(after));
        const wrong = firstWrong(lines, wanted, now, changes);
        if (wrong === null) {
            return changes;
        }
        // Text above a line of hyphens is a heading: there the gap belongs above the hyphens.
        const place = now[wrong.block.last]?.isUnderline === true ? now[wrong.block.last] : wrong;
        const above = place === undefined ? undefined : now[place.index - 1];
        if (place === undefined || above === undefined || isBlankLine(after, above)) {
            return null;
        }
        const gap = `${"> ".repeat(Math.min(above.quoteMarks.length, place.quoteMarks.length)).trimEnd()}\n`;
        const next = applied(after, [{ from: place.from, to: place.from, insert: gap }]);
        changes = changes.compose(next.changes);
        ({ after } = next);
    }
    return null;
}

/** The first line that is not read as it is meant. */
function firstWrong(
    lines: readonly Line[],
    wanted: Plan["wanted"],
    now: readonly Line[],
    changes: ChangeSet,
): Line | null {
    let index = 0;
    for (const line of lines) {
        const want = wanted.get(line.index);
        if (want === null) {
            continue;
        }
        const { content, quotes } = want ?? line;
        const lists = want?.lists ?? line.items.map(({ kind }) => kind);
        const at = changes.mapPos(line.to, 1);
        while (index + 1 < now.length && (now[index + 1]?.from ?? 0) <= at) {
            index++;
        }
        const is = now[index];
        // Which item an empty line belongs to, nobody sees.
        const isEmpty = lists.length === 0 || [line, is].every((one) => one !== undefined && itemStartingOn(one) === null);
        if (is === undefined || (content === "" && is.content === "" && isEmpty)) {
            continue;
        }
        const isSame =
            is.content === content &&
            is.quotes === quotes &&
            sameLists(
                is.items.map(({ kind }) => kind),
                lists,
            );
        if (!isSame) {
            return is;
        }
    }
    return null;
}

/** Every item of a document, in order. */
function itemsOf(lines: readonly Line[]): readonly Item[] {
    return lines.flatMap(({ index, items }) => items.filter(({ first }) => first === index));
}

function numberOf(text: string, { mark }: Item): { readonly value: number; readonly digits: Span } | null {
    const digits = /^\d+/.exec(sliceAt(text, mark))?.[0];
    return digits === undefined ? null : { value: Number(digits), digits: { from: mark.from, to: mark.from + digits.length } };
}

/**
 * Counts the lists a stretch reaches again, from the number each starts with.
 * What stands in an item moves along when its number becomes longer.
 */
export function renumbered(written: Written, stretch: Span): { readonly changes: ChangeSet; readonly after: string } {
    const { text } = written;
    const lines = linesOf(written);
    const reached = new Set(touchedLines(lines, stretch).flatMap(({ items }) => items.map(({ list }) => list)));
    const next = new Map<number, number>();
    const longer = new Map<Item, number>();
    const edits: Edit[] = [];
    for (const item of itemsOf(lines)) {
        const number = numberOf(text, item);
        if (number === null || !reached.has(item.list)) {
            continue;
        }
        const due = next.get(item.list) ?? number.value;
        next.set(item.list, due + 1);
        if (due !== number.value) {
            const digits = due.toString();
            edits.push({ ...number.digits, insert: digits });
            longer.set(item, digits.length - (number.digits.to - number.digits.from));
        }
    }
    for (const line of lines) {
        const around = heldItems(line).filter((item) => item.first !== line.index && (longer.get(item) ?? 0) !== 0);
        const by = around.reduce((sum, item) => sum + (longer.get(item) ?? 0), 0);
        edits.push(...shifted(text, line, around[0]?.quotes ?? 0, by));
    }
    return applied(text, edits);
}

/** A change to lines, and with it the backslashes gone that would be read as characters behind it. */
export function withoutLostBreaks(
    written: Written,
    changes: ChangeSet,
): { readonly changes: ChangeSet; readonly after: string } {
    const after = changes.apply(Text.of(written.text.split("\n"))).toString();
    const lost = applied(after, lostBreaks(written, changes, readAs(after)));
    return { changes: changes.compose(lost.changes), after: lost.after };
}

/** What reads as an item without a text: nothing but its sign, and the box of a task. */
const EMPTY_ITEM = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]*)?$/;

/**
 * What to change so that nothing becomes a heading that nobody made one. A line
 * of hyphens right below text makes a heading of that text, and an item without
 * a text is such a line. So an item that lost its text gets an empty line in
 * front, and a rule that comes to stand below text is written with other signs.
 * A line that was no item before is only looked at where it is `begun` as one.
 */
export function withoutHeadings(
    before: Written,
    changes: ChangeSet,
    after: Written,
    begun: (line: Line) => boolean,
): readonly Edit[] {
    const { text } = after;
    if (!/^[ \t>]*(?:[-+*]|\d{1,9}[.)])/m.test(text)) {
        return [];
    }
    const reached = { from: text.length, to: 0 };
    changes.iterChangedRanges((_from, _to, from, to) => {
        reached.from = Math.min(reached.from, from);
        // The line below may be the one that makes a heading of what is written now.
        reached.to = Math.max(reached.to, Math.min(text.length, lineAround(text, to).to + 1));
    });
    const back = changes.invertedDesc;
    const were = linesOf(before);
    const lines = linesOf(after);
    return lines.flatMap((line): readonly Edit[] => {
        if (line.to < reached.from || line.from > reached.to) {
            return [];
        }
        const start = behindQuotes(text, line, line.quoteMarks.length);
        const above = lines[line.index - 1];
        const place = back.mapPos(line.from, 1);
        const was = were.find(({ from, to }) => from <= place && place <= to);
        if (above === undefined || was === undefined) {
            return [];
        }
        if (line.isUnderline && was.content === "HorizontalRule") {
            const signs = text.slice(start, line.to);
            return [{ from: start, to: line.to, insert: signs.replace(/-/g, "*") }];
        }
        const isItem = line.items.some(({ first }) => first === line.index);
        const isMeant = was.items.some(({ first }) => first === was.index) || begun(line);
        if (isItem || !isMeant || !EMPTY_ITEM.test(text.slice(start, line.to))) {
            return [];
        }
        const quotes = Math.min(above.quoteMarks.length, line.quoteMarks.length);
        return [{ from: line.from, to: line.from, insert: `${"> ".repeat(quotes).trimEnd()}\n` }];
    });
}

/**
 * The change a command makes to the lines of a selection, or null where it
 * cannot be made: in code, in a table.
 */
export function formatBlocks(written: Written, selection: Span, command: BlockCommand): ChangeSet | null {
    const touched = touchedLines(linesOf(written), selection);
    const [first] = touched;
    const last = touched[touched.length - 1];
    if (first === undefined || last === undefined) {
        return withLines(written, selection, command);
    }
    if (command.block === "quote") {
        // A quote goes around whole paragraphs mostly, and what is bold over two lines of one stays that.
        const quoted = withLines(written, selection, command);
        if (quoted === null || signsShown(readAs(textAfter(written.text, quoted))) <= signsShown(written)) {
            return quoted;
        }
    }
    // Formatting that goes on over several lines is written around each of them first.
    const alone = onEachLine(written, { from: first.from, to: last.to });
    if (alone === null) {
        return withLines(written, selection, command);
    }
    const from = alone.mapPos(selection.from, 1);
    const there = { from, to: Math.max(from, alone.mapPos(selection.to, -1)) };
    const changes = withLines(readAs(textAfter(written.text, alone)), there, command);
    return changes === null ? null : alone.compose(changes);
}

function withLines(written: Written, selection: Span, command: BlockCommand): ChangeSet | null {
    const { text } = written;
    const lines = linesOf(written);
    let plan: Plan;
    let targets: readonly Line[];
    if (command.block === "quote") {
        targets = quoteTargets(written.text, lines, selection);
        plan = planQuote(text, targets, !isBlockOn(written, selection, command));
    } else {
        targets = lineTargets(text, lines, selection, command);
        plan = planLines(text, lines, targets, command);
    }
    const made = plan.edits.length === 0 ? null : carriedOut(text, lines, plan);
    const first = targets[0];
    const last = targets[targets.length - 1];
    if (made === null || first === undefined || last === undefined) {
        return null;
    }
    const unbroken = withoutLostBreaks(written, made);
    const { changes: spaced, after } = applied(unbroken.after, withoutHeadings(written, unbroken.changes, readAs(unbroken.after), () => true));
    const changes = unbroken.changes.compose(spaced);
    // The items below the last one count on from it.
    const stretch = { from: changes.mapPos(first.from, -1), to: changes.mapPos(last.to, 1) };
    const counted = renumbered(readAs(after), stretch);
    const all = changes.compose(counted.changes);
    return all.empty || !staysFormatted(counted.after) ? null : all;
}
