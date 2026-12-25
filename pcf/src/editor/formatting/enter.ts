/**
 * What Enter and Backspace do in lists and quotes: the next line goes on with
 * the list, and an empty item ends it, as in every text program.
 */
import type { ChangeSet, EditorState, TransactionSpec } from "@codemirror/state";
import type { Command } from "@codemirror/view";

import { editorMode, fieldReading } from "../fieldState";
import { isLocked } from "../lock";
import { formatBlocks, renumbered } from "./blocks";
import { applied } from "./inline";
import { TEXT, behindQuotes, innermost, itemStartingOn, linesOf } from "./lines";
import type { Item, Line, ListKind } from "./lines";
import { masked } from "./masks";
import { inFrontOfSigns } from "./wrapped";
import { readAs, writtenIn } from "./written";
import type { Edit, Span, Written } from "./written";

export function canFormat(state: EditorState): boolean {
    return !isLocked(state) && state.facet(editorMode) !== "read" && state.field(fieldReading).kind === "formatted";
}

/** A change on its way to the editor: what is written, and where the caret goes. */
interface Step {
    readonly edits: readonly Edit[];
    /** Where the caret stands in the text the edits lead to. */
    readonly caret: number;
}

/** The sign of the item behind another one. */
function nextSign(text: string, { kind, mark }: Item): string {
    const sign = text.slice(mark.from, mark.to);
    const number = /^\d+/.exec(sign)?.[0];
    const next = number === undefined ? sign : `${(Number(number) + 1).toString()}${sign.slice(number.length)}`;
    return kind === "task" ? `${next} [ ] ` : `${next} `;
}

/**
 * What a line starts with that goes on where another one stands: the signs of
 * the quotes, the indent, and the sign of the next item where it goes on with
 * one.
 */
function startOf(text: string, lines: readonly Line[], line: Line, item: Item | null): string {
    let start = "";
    const quote = (to: number): void => {
        const missing = to - (start.match(/>/g)?.length ?? 0);
        start += "> ".repeat(Math.max(0, missing));
    };
    let column = 0;
    for (const held of line.items.slice(0, line.held)) {
        if (held === item) {
            break;
        }
        quote(held.quotes);
        start += " ".repeat(Math.max(0, held.column - column));
        ({ column } = held);
    }
    quote(item === null ? line.quotes : item.quotes);
    const first = item === null ? undefined : lines[item.first];
    if (item === null || first === undefined) {
        return start;
    }
    // Just as far in as the item it follows.
    const indent = item.mark.from - behindQuotes(text, first, item.quotes);
    return `${start}${" ".repeat(Math.max(0, indent - column))}${nextSign(text, item)}`;
}

/** Whether nothing is written in an item but its sign. */
function isEmptyItem(line: Line, item: Item): boolean {
    return item.first === item.last && item.textFrom >= line.to;
}

/** Ends a list or a quote on an empty line: one level further out, or out of all of them. */
function leaving(text: string, lines: readonly Line[], line: Line, item: Item | null): Step {
    const outer = item === null ? null : (line.items[line.items.indexOf(item) - 1] ?? null);
    const above = lines[line.index - 1];
    const below = lines[line.index + 1];
    if (outer !== null && outer.quotes === item?.quotes) {
        const start = startOf(text, lines, line, outer);
        return { edits: [{ from: line.from, to: line.to, insert: start }], caret: line.from + start.length };
    }
    const quotes = item === null ? line.quotes - 1 : item.quotes;
    const start = "> ".repeat(Math.max(0, quotes));
    // Text right below would still belong to what is left, and what follows to it.
    const isBelowText = above !== undefined && text.slice(behindQuotes(text, above, quotes), above.to).trim() !== "";
    const isAboveText = below !== undefined && text.slice(behindQuotes(text, below, quotes), below.to).trim() !== "";
    const gap = `${start.trimEnd()}\n`;
    const before = isBelowText ? gap : "";
    const behind = isAboveText ? `\n${start.trimEnd()}` : "";
    return {
        edits: [{ from: line.from, to: line.to, insert: before + start + behind }],
        caret: line.from + before.length + start.length,
    };
}

function entered({ text, tree }: Written, { from, to }: Span): Step | null {
    const lines = linesOf({ text, tree });
    const line = lines.find((candidate) => candidate.from <= from && from <= candidate.to);
    if (line === undefined || to > line.to || (line.content !== TEXT && line.content !== "")) {
        return null;
    }
    const item = innermost(line);
    // A quote inside of an item goes on by itself.
    const listed = item?.quotes === line.quotes ? item : null;
    if (listed === null && line.quotes === 0) {
        return null;
    }
    if (from === to) {
        const own = itemStartingOn(line);
        const isEmpty =
            listed === null
                ? line.quoteMarks.length > 0 && text.slice(behindQuotes(text, line, line.quotes), line.to).trim() === ""
                : own === listed && isEmptyItem(line, own);
        if (isEmpty) {
            return leaving(text, lines, line, listed);
        }
    }
    const own = itemStartingOn(line);
    if (own === null ? from < behindQuotes(text, line, line.quotes) : from < own.textFrom) {
        // In front of the text there is nothing to go on with.
        return null;
    }
    const blanksBefore = /[ \t]*$/.exec(text.slice(own?.textFrom ?? line.from, from))?.[0].length ?? 0;
    const blanksBehind = /^[ \t]*/.exec(text.slice(to, line.to))?.[0].length ?? 0;
    const start = `\n${startOf(text, lines, line, listed)}`;
    const cut = from - blanksBefore;
    return { edits: [{ from: cut, to: to + blanksBehind, insert: start }], caret: cut + start.length };
}

/** Puts an empty line above a heading, which stays one: the caret is in front of its text, and nobody sees that it is behind a sign. */
function aboveHeading(written: Written, { from, to }: Span): Step | null {
    const line = linesOf(written).find((candidate) => candidate.from <= from && from <= candidate.to);
    const [sign] = line?.headingMarks ?? [];
    if (line === undefined || sign === undefined || from !== to || from < sign.to || written.text.slice(sign.to, inFrontOfSigns(written, from)).trim() !== "") {
        return null;
    }
    const start = written.text.slice(line.from, sign.from);
    // The sign of an item is one only with a blank behind it.
    const above = itemStartingOn(line) === null ? start.trimEnd() : start;
    return { edits: [{ from: line.from, to: line.from, insert: `${above}\n` }], caret: from + above.length + 1 };
}

/**
 * Whether a line that ends here ends with a backslash that is a character, as
 * the path of a folder does. In front of a line break it would be read as a
 * sign, and nobody would see it any more.
 */
function endsWithBackslash({ text, tree }: Written, at: number): boolean {
    const row = /\\*$/.exec(text.slice(0, at))?.[0].length ?? 0;
    return row % 2 === 1 && !/Code|HTML|Comment|URL|HardBreak/.test(tree.resolveInner(at, -1).name);
}

/** A line break behind such a backslash, with another one that makes it a character. */
function keepingBackslash(written: Written, step: Step): Step {
    const [first, ...others] = step.edits;
    return first !== undefined && first.insert.startsWith("\n") && endsWithBackslash(written, first.from)
        ? { edits: [{ ...first, insert: `\\${first.insert}` }, ...others], caret: step.caret + 1 }
        : step;
}

/** A line break in running text, where the key would write no more than that. */
function plainBreak(written: Written, { from, to }: Span): Step | null {
    return endsWithBackslash(written, from) ? { edits: [{ from, to, insert: "\n" }], caret: from + 1 } : null;
}

/** Goes on with the list or the quote the caret stands in. */
export const continueBlock: Command = (view) => {
    const { state } = view;
    if (!canFormat(state) || state.selection.ranges.length > 1) {
        return false;
    }
    const written = writtenIn(state);
    const isSeen = state.facet(editorMode) === "source";
    const { main } = state.selection;
    const asked = entered(written, main) ?? (isSeen ? null : (aboveHeading(written, main) ?? plainBreak(written, main)));
    if (asked === null) {
        return false;
    }
    const step = isSeen ? asked : keepingBackslash(written, asked);
    const { changes, after } = applied(written.text, step.edits);
    const counted = renumbered(readAs(after), { from: step.caret, to: step.caret });
    const spec: TransactionSpec = {
        changes: changes.compose(counted.changes),
        selection: { anchor: counted.changes.mapPos(step.caret, 1) },
        userEvent: "input",
        scrollIntoView: true,
        ...(step === asked ? {} : { effects: masked([step.edits[0]?.from ?? 0]) }),
    };
    view.dispatch(spec);
    return true;
};

/**
 * An item made text again. Where its text would begin a list, a heading or a
 * quote of its own without the box in front of it, a backslash keeps it text.
 */
function withoutItem(written: Written, textFrom: number, kind: ListKind): ChangeSet | null {
    const off = (now: Written, at: number): ChangeSet | null => formatBlocks(now, { from: at, to: at }, { block: "list", kind });
    const sign = /^(?:\d{1,9}(?=[.)])|(?=[-+#>*_]))/.exec(written.text.slice(textFrom))?.[0];
    const changes = off(written, textFrom);
    if (changes !== null || sign === undefined) {
        return changes;
    }
    const at = textFrom + sign.length;
    const { changes: guard, after } = applied(written.text, [{ from: at, to: at, insert: "\\" }]);
    const bare = off(readAs(after), textFrom);
    return bare === null ? null : guard.compose(bare);
}

/** Makes text of the next item below a place, where nothing is written in that yet. */
export function withoutEmptyItem(written: Written, at: number): ChangeSet | null {
    const line = linesOf(written).find((candidate) => candidate.from > at && itemStartingOn(candidate) !== null);
    const item = line === undefined ? null : itemStartingOn(line);
    return line !== undefined && item !== null && item.textFrom >= line.to ? withoutItem(written, item.textFrom, item.kind) : null;
}

/** Takes the sign of a heading, an item or a quote off when Backspace is pressed right behind it. */
export const removeSign: Command = (view) => {
    const { state } = view;
    const { main, ranges } = state.selection;
    if (!canFormat(state) || state.facet(editorMode) === "source" || !main.empty || ranges.length > 1) {
        return false;
    }
    const written = writtenIn(state);
    const line = linesOf(written).find(({ from, to }) => from <= main.head && main.head <= to);
    if (line === undefined) {
        return false;
    }
    const item = itemStartingOn(line);
    const [sign] = line.headingMarks;
    // The signs of formatted text are not what stands in front of it.
    const head = inFrontOfSigns(written, main.head);
    let changes = null;
    if (sign !== undefined && head > sign.to && written.text.slice(sign.to, head).trim() === "") {
        changes = formatBlocks(written, main, { block: "text" });
    } else if (item?.textFrom === head) {
        changes = withoutItem(written, item.textFrom, item.kind);
        if (changes === null && item.textFrom >= line.to) {
            // The line below belongs to it, though nothing in front of that says so. An item without a text still goes.
            ({ changes } = applied(written.text, [{ from: item.mark.from, to: line.to, insert: "" }]));
        }
    } else if (line.quoteMarks.length > 0 && head === behindQuotes(written.text, line, line.quotes)) {
        changes = formatBlocks(written, main, { block: "quote" });
    }
    if (changes === null) {
        return false;
    }
    const place = changes.mapPos(main.head, 1);
    // What is typed next goes in front of a backslash that was put there now, not behind it.
    const isBehindGuard = changes.mapPos(main.head, -1) < place && changes.apply(state.doc).sliceString(place - 1, place) === "\\";
    view.dispatch({
        changes,
        selection: { anchor: isBehindGuard ? place - 1 : place },
        userEvent: "input.format",
        scrollIntoView: true,
    });
    return true;
};
