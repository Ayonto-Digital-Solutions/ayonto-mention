/**
 * Runs of text with their formatting, written as one line of Markdown — or
 * several, where the text has line breaks.
 *
 * Two things here are less obvious than they look.
 *
 * Whitespace decides whether emphasis works at all: `**bold **text` is not bold
 * in Markdown, `**bold** text` is. So before anything is written, every space
 * is moved out to where both of its neighbours agree on the formatting.
 *
 * And a delimiter only counts where the surrounding characters let it, and
 * pairs with the delimiter a parser picks, which is not always the one it was
 * written for. `re**-use**` shows its asterisks instead of making anything bold.
 * So the pairing is worked out here the way a parser does it, and formatting
 * that would not come out as meant is dropped rather than written: the reader
 * gets the text without the emphasis, never the text with stray markup in it.
 */
import {
    codeSpan,
    cutsTableCell,
    escapeCharacters,
    escapeDestination,
    escapeLabel,
    guardLabelStart,
    guardLineStart,
} from "./escape";
import { NO_MARKS, append } from "./model";
import type { Inline, Marks } from "./model";

/** Where the line is going. Decides which characters can still be mistaken for markup. */
export type InlineContext = "paragraph" | "heading" | "cell";

/**
 * A count of the work done, for whoever wants to hold the conversion to its
 * bounds: steps can be counted the same on every machine, seconds cannot.
 */
export interface Tally {
    /** How often the formatting of a line was worked out. */
    rounds: number;
    /** How many runs were looked back at in search of one that opens. */
    lookBacks: number;
}

/**
 * Told the length of the address of a link each time the address is written
 * out. A link can enclose any number of paragraphs, cells and list items, and
 * its address goes into every one of them: it is asked for once and written
 * as often as there are pieces, so only the writing can be held to a bound.
 */
export type AddressCount = (characters: number) => void;

/**
 * How many rounds take formatting off a line at most. Dropping a format
 * changes what stands next to the others, so the rest is looked at again — and
 * a line can be built so that every look finds exactly one more format to
 * drop, which would take the square of its length. Formatting as it is written
 * settles within two or three rounds, and of tens of thousands of lines of
 * random runs, up to ten thousand runs each, the worst needed eight. Every
 * round but the last takes off the formats that cannot be written where they
 * stand. The last one takes off all bold, italic and struck formatting that is
 * left on the line; links, code and the text stay.
 */
export const MAX_FORMAT_ROUNDS = 16;

type Format = "strike" | "bold" | "italic";

/** The formats that are written with delimiters, outermost first. */
const FORMATS: readonly { readonly mark: Format; readonly delimiter: string }[] = [
    { mark: "strike", delimiter: "~~" },
    { mark: "bold", delimiter: "**" },
    { mark: "italic", delimiter: "*" },
];

function isSpace(item: Inline): boolean {
    return item.kind === "text" && item.text === " ";
}

/** A word or an image: something that shows, as opposed to a space or a line break. */
function isSolid(item: Inline): boolean {
    return item.kind === "image" || (item.kind === "text" && item.text !== " ");
}

function sameMarks(left: Marks, right: Marks): boolean {
    return (
        left.link === right.link &&
        left.strike === right.strike &&
        left.bold === right.bold &&
        left.italic === right.italic &&
        left.code === right.code
    );
}

/**
 * The formatting a space between two runs takes: what both neighbours share,
 * read from the outside in, up to the first level they differ on.
 *
 * Stopping there is what keeps a delimiter from ever standing next to a space.
 * Where the neighbours differ, a delimiter is written, and everything nested
 * inside that level is closed and reopened around it.
 */
function sharedMarks(before: Marks, after: Marks): Marks {
    if (before.link !== after.link) {
        return NO_MARKS;
    }
    if (before.strike !== after.strike) {
        return { ...NO_MARKS, link: before.link };
    }
    if (before.bold !== after.bold) {
        return { ...NO_MARKS, link: before.link, strike: before.strike };
    }
    if (before.italic !== after.italic) {
        return { ...before, italic: false, code: false };
    }
    return before.code === after.code ? before : { ...before, code: false };
}

/** Takes spaces and line breaks off the end, where they would not show. */
function dropTrailingGaps(items: Inline[]): void {
    for (let last = items.pop(); last !== undefined; last = items.pop()) {
        if (isSolid(last)) {
            items.push(last);
            return;
        }
    }
}

/** Joins neighbouring text runs that carry the same formatting. */
export function mergeRuns(items: readonly Inline[]): Inline[] {
    const merged: Inline[] = [];
    for (const item of items) {
        const previous = merged[merged.length - 1];
        if (item.kind === "text" && previous?.kind === "text" && sameMarks(previous.marks, item.marks)) {
            merged[merged.length - 1] = { ...previous, text: previous.text + item.text };
        } else {
            merged.push(item);
        }
    }
    return merged;
}

/**
 * Takes the code formatting off the runs that cannot be written as code.
 *
 * Right behind a backtick a code span cannot begin. The backtick in front of
 * it is text, and escaped, but a parser may still count it to the fence — the
 * product's does — and then looks in vain for a fence that long to close it.
 *
 * In a table cell, code cannot hold a backslash in front of a pipe (see
 * `cutsTableCell`).
 *
 * Expects merged runs: what is asked of a run is asked of the text one code
 * span will be written from.
 */
function withoutUnwritableCode(items: readonly Inline[], inTableCell: boolean): Inline[] {
    return items.map((item, index) => {
        if (item.kind !== "text" || !item.marks.code) {
            return item;
        }
        const plain = { ...item.marks, code: false };
        const before = items[index - 1];
        const behindBacktick = before?.kind === "text" && before.text.endsWith("`") && sameMarks(before.marks, plain);
        const cutsTheCell = inTableCell && cutsTableCell(item.text);
        return behindBacktick || cutsTheCell ? { ...item, marks: plain } : item;
    });
}

/**
 * Brings collected runs into the form they are written from: whitespace
 * collapsed the way a browser collapses it, none at the start or the end or
 * around a line break, and every space and line break carrying exactly the
 * formatting its neighbours share.
 */
export function normalizeInline(items: readonly Inline[]): Inline[] {
    // Words, single spaces, line breaks and images, each on its own.
    const atoms: Inline[] = [];
    for (const item of items) {
        if (item.kind !== "text") {
            atoms.push(item);
            continue;
        }
        for (const part of item.text.split(/( )/)) {
            if (part !== "") {
                atoms.push({ ...item, text: part });
            }
        }
    }

    // A space shows only between two things that show.
    const kept: Inline[] = [];
    let gap = true;
    for (const atom of atoms) {
        if (isSolid(atom)) {
            kept.push(atom);
            gap = false;
        } else if (atom.kind === "break") {
            // The space in front of a line break goes; line breaks in a row stay,
            // because two of them end a paragraph. One before any text is none.
            const last = kept.pop();
            if (last !== undefined && !isSpace(last)) {
                kept.push(last);
            }
            if (kept.length > 0) {
                kept.push(atom);
            }
            gap = true;
        } else if (!gap) {
            kept.push(atom);
            gap = true;
        }
    }
    dropTrailingGaps(kept);

    // Each space and line break gets the formatting its neighbours share.
    const placed: { readonly atom: Inline; readonly before: Marks; after: Marks }[] = [];
    let marks = NO_MARKS;
    for (const atom of kept) {
        placed.push({ atom, before: marks, after: NO_MARKS });
        if (isSolid(atom)) {
            marks = atom.marks;
        }
    }
    marks = NO_MARKS;
    for (const entry of [...placed].reverse()) {
        entry.after = marks;
        if (isSolid(entry.atom)) {
            marks = entry.atom.marks;
        }
    }

    return mergeRuns(
        placed.map(({ atom, before, after }) => {
            if (isSolid(atom)) {
                return atom;
            }
            // Bold on both sides makes the space between bold. Code does not make
            // it code: `a` `b` are two pieces of code, and stay two unless the
            // space was written as code itself.
            const shared = sharedMarks(before, after);
            return { ...atom, marks: { ...shared, code: shared.code && atom.marks.code } };
        })
    );
}

/**
 * Cuts normalized runs into paragraphs where two or more line breaks follow
 * each other — the way a blank line is written in HTML that has no paragraphs.
 */
export function splitAtBlankLines(items: readonly Inline[]): Inline[][] {
    let current: Inline[] = [];
    const paragraphs = [current];
    let breaks: Inline[] = [];

    for (const item of items) {
        if (item.kind === "break") {
            breaks.push(item);
            continue;
        }
        if (breaks.length >= 2) {
            current = [];
            paragraphs.push(current);
        } else {
            append(current, breaks);
        }
        breaks = [];
        current.push(item);
    }

    return paragraphs.filter((paragraph) => paragraph.length > 0);
}

/** One stretch of formatted runs, shared by the delimiter that opens it and the one that closes it. */
interface FormatSpan {
    readonly mark: Format;
    /** The runs the delimiters format, so the format can be taken off them again. */
    readonly members: readonly Inline[];
}

interface DelimiterToken {
    readonly kind: "delimiter";
    readonly text: string;
    readonly opens: boolean;
    readonly span: FormatSpan;
}

type Token =
    | { readonly kind: "text"; readonly raw: string }
    /** A code span or an image. */
    | { readonly kind: "syntax"; readonly text: string }
    | { readonly kind: "link-start"; readonly text: "[" }
    | { readonly kind: "link-end"; readonly text: string }
    | DelimiterToken
    | { readonly kind: "break" };

/** Consecutive items that agree on one property, with that property's value. */
function runsOf<T, V>(items: readonly T[], valueOf: (item: T) => V): { value: V; items: T[] }[] {
    const runs: { value: V; items: T[] }[] = [];
    let current: { value: V; items: T[] } | undefined;
    for (const item of items) {
        const value = valueOf(item);
        if (current?.value === value) {
            current.items.push(item);
        } else {
            current = { value, items: [item] };
            runs.push(current);
        }
    }
    return runs;
}

function leafToken(item: Inline, inTableCell: boolean): Token {
    if (item.kind === "break") {
        return { kind: "break" };
    }
    if (item.kind === "image") {
        return { kind: "syntax", text: `![${escapeLabel(item.alt)}](${escapeDestination(item.url)})` };
    }
    return item.marks.code
        ? { kind: "syntax", text: codeSpan(item.text, inTableCell) }
        : { kind: "text", raw: item.text };
}

function formatTokens(items: readonly Inline[], level: number, inTableCell: boolean, tokens: Token[]): void {
    const format = FORMATS[level];
    if (format === undefined) {
        append(
            tokens,
            items.map((item) => leafToken(item, inTableCell))
        );
        return;
    }
    for (const run of runsOf(items, (item) => item.marks[format.mark])) {
        const span: FormatSpan = { mark: format.mark, members: run.items };
        if (run.value) {
            tokens.push({ kind: "delimiter", text: format.delimiter, opens: true, span });
        }
        formatTokens(run.items, level + 1, inTableCell, tokens);
        if (run.value) {
            tokens.push({ kind: "delimiter", text: format.delimiter, opens: false, span });
        }
    }
}

function tokenize(items: readonly Inline[], inTableCell: boolean, countAddress: AddressCount): Token[] {
    const tokens: Token[] = [];
    for (const run of runsOf(items, (item) => item.marks.link)) {
        if (run.value !== null) {
            countAddress(run.value.length);
            tokens.push({ kind: "link-start", text: "[" });
        }
        formatTokens(run.items, 0, inTableCell, tokens);
        if (run.value !== null) {
            tokens.push({ kind: "link-end", text: `](${escapeDestination(run.value)})` });
        }
    }
    return tokens;
}

/** A line break as it is written: the backslash is what a delimiter in front of it stands next to. */
const HARD_BREAK = "\\\n";

function written(token: Token): string {
    if (token.kind === "break") {
        return HARD_BREAK;
    }
    return token.kind === "text" ? escapeLabel(token.raw) : token.text;
}

/** The first character, whole — an emoji is two code units and one character. */
function firstCharacter(text: string): string {
    return text.slice(0, /^[\uD800-\uDBFF]/.test(text) ? 2 : 1);
}

function lastCharacter(text: string): string {
    return text.slice(/[\uDC00-\uDFFF]$/.test(text) ? -2 : -1);
}

/** Nothing at all counts as whitespace: the start and the end of a line do. */
const WHITESPACE = /^\s*$/;
/** ASCII punctuation and everything Unicode files under punctuation. */
const PUNCTUATION = new RegExp("^[!-/:-@\\[-`{-~\\p{P}]$", "u");
/** Symbols such as `€` or `→`. */
const SYMBOL = new RegExp("^\\p{S}$", "u");

/**
 * What counts as punctuation next to a delimiter. Parsers do not agree on it,
 * and a delimiter has to work under every one of these readings:
 *
 * - CommonMark up to 0.30 and GitHub: punctuation only.
 * - CommonMark from 0.31: symbols as well.
 * - The parser this product uses: symbols as well, but looking at a single
 *   UTF-16 unit, so that an emoji or any other character beyond the basic
 *   plane is neither.
 */
const READINGS: readonly ((character: string) => boolean)[] = [
    (character) => PUNCTUATION.test(character),
    (character) => PUNCTUATION.test(character) || SYMBOL.test(character),
    (character) => character.length === 1 && (PUNCTUATION.test(character) || SYMBOL.test(character)),
];

/**
 * Delimiters of one character that touch, as a parser sees them: one run,
 * whatever each of them was written for.
 */
export interface DelimiterRun {
    /** As written. This is what the "rule of three" goes by, however much of the run is left. */
    readonly size: number;
    readonly character: string;
    readonly opens: boolean;
    readonly closes: boolean;
    /**
     * What is not paired yet, as offsets into the run. A run gives from its
     * right end when it opens and from its left end when it closes.
     */
    from: number;
    to: number;
}

export type Part = DelimiterRun | "link-start" | "link-end";

/**
 * True when a delimiter run with these characters on either side of it can open
 * emphasis — "left-flanking" in the words of the specification. Swapped, the
 * same test says whether it can close.
 */
function flanks(before: string, after: string, isPunctuation: (character: string) => boolean): boolean {
    return !WHITESPACE.test(after) && (!isPunctuation(after) || WHITESPACE.test(before) || isPunctuation(before));
}

/**
 * The "rule of three": where one of two runs could both open and close, they
 * do not pair if their sizes add up to a multiple of three, unless both are
 * such multiples themselves. It is what makes `*a**b**c*` come out right, and
 * what keeps some innocent-looking combinations from pairing at all.
 */
function barredByRuleOfThree(opening: DelimiterRun, closing: DelimiterRun): boolean {
    return (
        (opening.closes || closing.opens) &&
        (opening.size + closing.size) % 3 === 0 &&
        (opening.size % 3 !== 0 || closing.size % 3 !== 0)
    );
}

/**
 * A pair by the two runs it joins and by its width — one character for italic,
 * two for bold. Which of a run's characters it takes makes no difference to
 * what comes out: `***a***` is bold and italic whichever asterisk is whose.
 */
function pairOf(openingAt: number, closingAt: number, width: number): string {
    return `${openingAt}-${closingAt}-${width}`;
}

/** Takes what is left of the runs from `from` up to `to` out of the pairing. */
function spend(parts: readonly Part[], from: number, to: number): void {
    for (let at = from; at < to; at += 1) {
        const part = parts[at];
        if (typeof part === "object") {
            part.to = part.from;
        }
    }
}

/**
 * Pairs the runs from `from` up to `to` the way the specification lays it out:
 * every run that can close looks back for the nearest one that can open, and
 * the two give up one or two of their characters to each other.
 *
 * Adds the pairs that form to `formed`, and to `tally` the runs it looked back at.
 *
 * Looking back is kept short the way the specification's own algorithm keeps
 * it, or a long paragraph of formatted words would take the square of its
 * length: only runs that can still open are remembered, and a run that found
 * nothing leaves a mark behind — no later run of its kind needs to look past
 * it, because what bars two runs from pairing never changes.
 */
export function pairRuns(parts: readonly Part[], from: number, to: number, formed: Set<string>, tally?: Tally): void {
    /** Where the runs stand that can open and have something left, the nearest last. */
    const open: number[] = [];
    /** For each kind of closing run: the place below which none of that kind finds a partner. */
    const searchedFrom = new Map<string, number>();

    for (let at = from; at < to; at += 1) {
        const run = parts[at];
        if (typeof run !== "object") {
            continue;
        }
        if (run.closes && run.from < run.to) {
            // All the rule of three asks of a closing run.
            const kind = `${run.character}${run.opens ? "+" : "-"}${run.size % 3}`;
            const floor = searchedFrom.get(kind) ?? from;
            let slot = open.length - 1;
            for (let openingAt = open[slot]; run.from < run.to && openingAt !== undefined && openingAt >= floor; openingAt = open[slot]) {
                const opening = parts[openingAt] as DelimiterRun;
                if (tally !== undefined) {
                    tally.lookBacks += 1;
                }
                if (opening.character !== run.character || barredByRuleOfThree(opening, run)) {
                    slot -= 1;
                    continue;
                }
                const width = Math.min(2, opening.to - opening.from, run.to - run.from);
                formed.add(pairOf(openingAt, at, width));
                opening.to -= width;
                run.from += width;
                // Whatever stood open between the two is inside the pair now and
                // pairs with nothing any more. The opening run stays if it has
                // something left.
                open.length = opening.from === opening.to ? slot : slot + 1;
                slot = open.length - 1;
            }
            if (run.from < run.to) {
                searchedFrom.set(kind, at);
            }
        }
        if (run.opens && run.from < run.to) {
            open.push(at);
        }
    }
}

/** A token with the text it is written as: the same under every reading, so it is worked out once. */
interface WrittenToken {
    readonly token: Token;
    readonly text: string;
}

/**
 * The delimiters that would not come out as the formatting they were written
 * for: because the characters around them do not let them open or close, or
 * because a parser pairs them with a different delimiter.
 */
function failingDelimiters(
    tokens: readonly WrittenToken[],
    isPunctuation: (character: string) => boolean,
    tally?: Tally
): DelimiterToken[] {
    const parts: Part[] = [];
    /** The pairs as they are meant. */
    const wanted: { readonly pair: string; readonly closing: DelimiterToken }[] = [];
    /** The run each open span started in. */
    const opened = new Map<FormatSpan, number>();

    let run: { readonly character: string; readonly before: string; size: number } | undefined;
    /** The character in front of the next token; nothing at the start of the line. */
    let last = "";
    const endRun = (after: string): void => {
        if (run !== undefined) {
            parts.push({
                size: run.size,
                character: run.character,
                opens: flanks(run.before, after, isPunctuation),
                closes: flanks(after, run.before, isPunctuation),
                from: 0,
                to: run.size,
            });
            run = undefined;
        }
    };

    for (const { token, text } of tokens) {
        const first = firstCharacter(text);
        if (token.kind !== "delimiter" || run?.character !== first) {
            endRun(first);
        }
        if (token.kind === "delimiter") {
            run ??= { character: first, before: last, size: 0 };
            // The run is not in the list yet; it will be the next entry.
            const here = parts.length;
            if (token.opens) {
                opened.set(token.span, here);
            } else {
                // A closing delimiter follows its opening one, so the lookup finds it.
                wanted.push({ pair: pairOf(Number(opened.get(token.span)), here, text.length), closing: token });
            }
            run.size += text.length;
        } else if (token.kind === "link-start" || token.kind === "link-end") {
            parts.push(token.kind);
        }
        last = lastCharacter(text);
    }
    endRun("");

    // What stands inside a link is paired among itself first, and whatever is
    // left over in there cannot pair with anything outside the brackets.
    const formed = new Set<string>();
    let linkStart = 0;
    parts.forEach((part, at) => {
        if (part === "link-start") {
            linkStart = at;
        } else if (part === "link-end") {
            pairRuns(parts, linkStart, at, formed, tally);
            spend(parts, linkStart, at);
        }
    });
    pairRuns(parts, 0, parts.length, formed, tally);

    return wanted.filter(({ pair }) => !formed.has(pair)).map(({ closing }) => closing);
}

/** The runs without any of the formats that are written with delimiters. Links and code stay. */
function withoutAnyFormat(items: readonly Inline[]): Inline[] {
    return items.map((item) => ({ ...item, marks: { ...item.marks, strike: false, bold: false, italic: false } }));
}

function withoutFormats(items: readonly Inline[], failing: readonly DelimiterToken[]): Inline[] {
    const dropped = new Map<Inline, Format[]>();
    for (const { span } of failing) {
        for (const member of span.members) {
            dropped.set(member, [...(dropped.get(member) ?? []), span.mark]);
        }
    }
    return items.map((item) => {
        let marks = item.marks;
        for (const format of dropped.get(item) ?? []) {
            marks = { ...marks, [format]: false };
        }
        return { ...item, marks };
    });
}

/**
 * For every token: would a bare link that ends right in front of what follows
 * the token run on into it?
 *
 * Delimiters that close behind a link are harmless on their own — a parser
 * takes trailing asterisks and tildes back out of the address. They are not
 * when more follows them without a space: then the address reaches across the
 * delimiters and they never close. The one thing an address stops at by itself
 * is the bracket that ends the link it stands in.
 */
function linksRunOn(tokens: readonly Token[]): boolean[] {
    const runsOn: boolean[] = [];
    // Read from the end, where nothing follows: what holds behind a token
    // follows from what holds behind the next one.
    let directly = false;
    let acrossDelimiters = false;
    for (const token of [...tokens].reverse()) {
        runsOn.push(directly);
        if (token.kind === "delimiter") {
            directly = acrossDelimiters;
        } else if (token.kind === "text") {
            directly = !token.raw.startsWith(" ");
            acrossDelimiters = directly;
        } else {
            directly = token.kind !== "link-end";
            acrossDelimiters = true;
        }
    }
    return runsOn.reverse();
}

function write(tokens: readonly Token[], context: InlineContext): string {
    const runsOn = linksRunOn(tokens);
    // Token by token, and joined once at the end. The text so far is never
    // looked at again as a whole: that would copy it every time.
    const output: string[] = [];
    let lineStart = true;

    tokens.forEach((token, index) => {
        const next = tokens[index + 1];
        if (token.kind === "break") {
            output.push(HARD_BREAK);
            lineStart = true;
            return;
        }
        if (token.kind === "text") {
            const pieces = escapeCharacters(token.raw, runsOn[index] === true);
            if (lineStart && context === "paragraph") {
                guardLineStart(pieces, token.raw, next === undefined || next.kind === "break");
            }
            if (tokens[index - 1]?.kind === "link-start") {
                guardLabelStart(pieces, token.raw);
            }
            // "Look![here](…)" would turn the link into an image.
            if (next?.kind === "link-start" && token.raw.endsWith("!")) {
                pieces[pieces.length - 1] = "\\!";
            }
            output.push(pieces.join(""));
        } else {
            output.push(token.text);
        }
        lineStart = false;
    });

    // A heading may end in a row of `#` that is not shown. Text that really
    // ends that way keeps it.
    const line = output.join("");
    return context === "heading" ? line.replace(/(^|[ \t])(#+)$/, "$1\\$2") : line;
}

/**
 * `[label]:` at the start of a paragraph is a link reference definition: a line
 * that defines an address and shows nothing. Brackets in text are escaped, so
 * the only way to one is a link at the start of the paragraph with code in its
 * text — `` [`a]:b`](…) `` — because nothing can be escaped inside a code span.
 */
const DEFINITION = /^\[(?:[^[\]\\]|\\[\s\S])*\]:/;

/** The runs without code formatting in the link the paragraph starts with. */
function withoutCodeInLeadingLink(items: readonly Inline[]): Inline[] {
    const leading = new Set(
        runsOf(items, (item) => item.marks.link)
            .slice(0, 1)
            .flatMap((run) => run.items)
    );
    return items.map((item) => (leading.has(item) ? { ...item, marks: { ...item.marks, code: false } } : item));
}

/**
 * Writes normalized runs as Markdown.
 *
 * In a paragraph, line breaks become hard breaks — a backslash at the end of
 * the line — and each line is guarded against being read as a heading, a quote
 * or a list item. Headings and table cells are a single line by construction.
 *
 * @param countAddress Told the length of every address that is written out:
 *   once as a rule, and once more each time the line is written again because
 *   formatting was taken off it or it read as a link definition.
 * @param tally Counts the work, where somebody wants to know.
 */
export function renderInline(content: readonly Inline[], context: InlineContext, countAddress: AddressCount, tally?: Tally): string {
    let items = content;
    let definitionRuledOut = false;
    let droppedIn = 0;
    for (;;) {
        if (tally !== undefined) {
            tally.rounds += 1;
        }
        // Merged first, so that the code is judged as it will be written: runs that
        // differed only in a format dropped on the last round are one run now.
        items = mergeRuns(withoutUnwritableCode(mergeRuns(items), context === "cell"));
        const tokens = tokenize(items, context === "cell", countAddress);
        const writtenTokens = tokens.map((token) => ({ token, text: written(token) }));
        const failing = READINGS.flatMap((isPunctuation) => failingDelimiters(writtenTokens, isPunctuation, tally));
        if (failing.length > 0) {
            // Dropping a format changes what stands next to the others, so the
            // remaining ones are looked at again. Every round takes at least one
            // format away, and round number `MAX_FORMAT_ROUNDS` takes all that are
            // left at once — which is why this comes to an end, and soon.
            droppedIn += 1;
            items = droppedIn < MAX_FORMAT_ROUNDS ? withoutFormats(items, failing) : withoutAnyFormat(items);
            continue;
        }
        const output = write(tokens, context);
        if (definitionRuledOut || context !== "paragraph" || !DEFINITION.test(output)) {
            return output;
        }
        // Once, and not until the pattern is gone: that it is gone afterwards
        // rests on the escaping, and a loop must not rest on that.
        items = withoutCodeInLeadingLink(items);
        definitionRuledOut = true;
    }
}
