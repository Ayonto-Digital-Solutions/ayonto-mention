/**
 * Bold, italic, struck and marked text and code: putting it on a stretch of the
 * document and taking it off.
 *
 * The commands work on what the person sees, not on asterisks. Whatever they
 * write has to hold two things, and is read back to make sure: the plain text
 * of the document stays the one it was, to the character, and the text that was
 * asked about has the formatting afterwards, or has it no longer. A change that
 * cannot hold both is not made.
 *
 * Markdown has more ways than one to fail here. Signs that open and close must
 * not cross, so a stretch that begins in the middle of a bold word is written in
 * two pieces. They must not stand next to a blank on the inside. And next to
 * punctuation in the middle of a word they are asterisks and nothing else, which
 * is why a stretch is tried once more without the punctuation at its ends.
 */
import { ChangeSet, Text } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { PUNCTUATION } from "../../domain/markdownSyntax";
import { codeSpan } from "../../domain/paste/escape";
import { plainOffsetAt, readMarkdown } from "../../domain/plainText";
import type { PlainTextProjection } from "../../domain/plainText";
import { escapePlainText } from "../../domain/plainTextEscape";
import type { EscapeStrength } from "../../domain/plainTextEscape";
import { collectDefinitions, linkParts } from "../treeReading";
import { lineAround, readAs, segmentsIn, sliceOf, trimmed } from "./written";
import type { Edit, Segment, Span, Written } from "./written";

export type InlineKind = "strong" | "emphasis" | "strikethrough" | "highlight" | "code";

export const INLINE_KINDS: readonly InlineKind[] = ["strong", "emphasis", "strikethrough", "highlight", "code"];

const NODES: Readonly<Record<InlineKind, string>> = {
    strong: "StrongEmphasis",
    emphasis: "Emphasis",
    strikethrough: "Strikethrough",
    highlight: "Highlight",
    code: "InlineCode",
};

/** The signs around formatted text. Those around code depend on the code. */
export const SIGNS: Readonly<Record<Exclude<InlineKind, "code">, string>> = {
    strong: "**",
    emphasis: "*",
    strikethrough: "~~",
    highlight: "==",
};

const FORMAT_MARKS: ReadonlySet<string> = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark", "CodeMark"]);

/** What is formatted as a whole or not at all. */
const WHOLE: ReadonlySet<string> = new Set([
    "InlineCode",
    "Image",
    "Autolink",
    "URL",
    "Escape",
    "Entity",
    "HTMLTag",
    "Comment",
    "ProcessingInstruction",
    "FootnoteReference",
]);

/** More lines than this are not tried one by one when they do not work together. */
const MAX_TRIED_ALONE = 40;

/** Something in running text that a pair of signs must not cross. */
interface Inline extends Span {
    readonly insideFrom: number;
    readonly insideTo: number;
    readonly whole: boolean;
    readonly node: SyntaxNode;
}

/** The kind a node of the tree is, or null for one that is none of them. */
export function kindOf(name: string): InlineKind | null {
    return INLINE_KINDS.find((kind) => NODES[kind] === name) ?? null;
}

/** The inside of formatted text: between the signs that open it and those that close it. */
export function insideOf(node: SyntaxNode): Span | null {
    const { firstChild: open, lastChild: close } = node;
    return open === null || close === null || open.from === close.from ? null : { from: open.to, to: close.from };
}

/** What stands around the text of every link in a stretch: a bracket, and the address behind it. */
function aroundLinks(written: Written, stretch: Span): readonly Span[] {
    const slice = sliceOf(written);
    const definitions = collectDefinitions(written.tree, slice);
    const found: Span[] = [];
    written.tree.iterate({
        ...stretch,
        enter({ name, from, to, node }) {
            const parts = name === "Link" ? linkParts(node, slice, definitions) : null;
            if (parts !== null) {
                found.push({ from, to: parts.textFrom }, { from: parts.textTo, to });
            }
        },
    });
    return found;
}

/** One document, and what is asked about it again and again. */
class Reading {
    private definitions: ReadonlyMap<string, string> | null = null;

    public constructor(
        public readonly written: Written,
        public readonly projection: PlainTextProjection,
    ) {}

    /** What stands in a node, in order. What `skipped` is written with counts as not there. */
    public within(container: SyntaxNode, skipped: InlineKind): readonly Inline[] {
        const found: Inline[] = [];
        for (let node = container.firstChild; node !== null; node = node.nextSibling) {
            const { name, from, to } = node;
            if (WHOLE.has(name)) {
                found.push({ from, to, insideFrom: from, insideTo: to, whole: true, node });
            } else if (kindOf(name) !== null && name !== NODES[skipped]) {
                const inside = insideOf(node);
                if (inside !== null) {
                    found.push({ from, to, insideFrom: inside.from, insideTo: inside.to, whole: false, node });
                }
            } else if (name === "Link") {
                const parts = this.partsOf(node);
                if (parts === null) {
                    // Text in brackets.
                    found.push(...this.within(node, skipped));
                } else {
                    found.push({ from, to, insideFrom: parts.textFrom, insideTo: parts.textTo, whole: false, node });
                }
            } else if (name === NODES[skipped]) {
                found.push(...this.within(node, skipped));
            }
        }
        return found;
    }

    public partsOf(link: SyntaxNode): ReturnType<typeof linkParts> {
        const slice = sliceOf(this.written);
        this.definitions ??= collectDefinitions(this.written.tree, slice);
        return linkParts(link, slice, this.definitions);
    }

    /** The plain text of a stretch. */
    public plain({ from, to }: Span): string {
        return this.projection.text.slice(
            plainOffsetAt(this.projection, from, "after"),
            plainOffsetAt(this.projection, to, "before"),
        );
    }
}

/**
 * Where signs go that have the choice, because there are only signs between two
 * places: around those, or further in.
 */
type Side = "outside" | "inside";

/**
 * Cuts a stretch so that signs around each piece cross nothing: what it covers
 * is taken in whole, what it only begins or ends in is entered.
 */
function piecesOf(
    reading: Reading,
    stretch: Span,
    inlines: readonly Inline[],
    kind: InlineKind,
    side: Side = "inside",
): readonly Span[] {
    const pieces: Span[] = [];
    const add = (from: number, to: number): void => {
        const piece = from < to ? trimmed(reading.written.text, { from, to }) : null;
        if (piece !== null) {
            pieces.push(piece);
        }
    };
    let { from, to } = stretch;
    for (const inline of inlines) {
        if (inline.to <= from || inline.from >= to) {
            continue;
        }
        const { text } = reading.written;
        // In code a link would be its text and its address, both written out. So the code goes into the link.
        const isEntered = kind === "code" && inline.node.name === "Link";
        const isAll =
            (!isEntered && from <= inline.insideFrom && to >= inline.insideTo) ||
            (side === "outside" &&
                showsNothing(text, inline.node, inline.insideFrom, from) &&
                showsNothing(text, inline.node, to, inline.insideTo));
        if (inline.whole || isAll) {
            from = Math.min(from, inline.from);
            to = Math.max(to, inline.to);
            continue;
        }
        add(from, inline.from);
        const inside = { from: Math.max(from, inline.insideFrom), to: Math.min(to, inline.insideTo) };
        if (inside.from < inside.to) {
            pieces.push(...piecesOf(reading, inside, reading.within(inline.node, kind), kind, side));
        }
        from = inline.to;
    }
    add(from, to);
    return pieces;
}

/** Formatted text of one kind in a block, none inside another. */
interface Run {
    readonly inside: Span;
    /** All signs of that kind in it, its own and those of the same kind further in. */
    readonly signs: readonly Span[];
}

function runsIn(block: SyntaxNode, kind: InlineKind): readonly Run[] {
    const runs: { inside: Span; signs: Span[]; to: number }[] = [];
    block.cursor().iterate(({ name, from, to, node }) => {
        const inside = name === NODES[kind] ? insideOf(node) : null;
        if (inside === null) {
            return;
        }
        const signs = [
            { from, to: inside.from },
            { from: inside.to, to },
        ];
        const outer = runs[runs.length - 1];
        if (outer !== undefined && from < outer.to) {
            outer.signs.push(...signs);
        } else {
            runs.push({ inside, signs, to });
        }
    });
    return runs;
}

/** Whether a stretch holds nothing a reader sees: blanks, and signs that format. */
function showsNothing(text: string, block: SyntaxNode, from: number, to: number): boolean {
    let at = from;
    let nothing = true;
    const blankUntil = (end: number): void => {
        nothing = nothing && /^[ \t]*$/.test(text.slice(at, Math.max(at, end)));
    };
    block.cursor().iterate((node) => {
        if (FORMAT_MARKS.has(node.name) && node.to > at && node.from < to) {
            blankUntil(node.from);
            at = Math.max(at, node.to);
        }
    });
    if (at < to) {
        blankUntil(to);
    }
    return nothing;
}

/** Whether all of a segment stands in runs. What is around a link in it counts for nothing, where that is named. */
function isCovered(text: string, segment: Segment, runs: readonly Run[], around: readonly Span[]): boolean {
    let at = segment.from;
    const isNothingUntil = (end: number): boolean => {
        for (const { from, to } of around) {
            if (from >= at && to <= end) {
                if (!showsNothing(text, segment.block, at, from)) {
                    return false;
                }
                at = to;
            }
        }
        return showsNothing(text, segment.block, at, end);
    };
    for (const { inside } of runs) {
        if (inside.to <= at || inside.from >= segment.to) {
            continue;
        }
        if (!isNothingUntil(inside.from)) {
            return false;
        }
        at = Math.max(at, inside.to);
    }
    return at >= segment.to || isNothingUntil(segment.to);
}

/** The parts of a segment that can be code: an image stays an image. */
function besideImages(text: string, segment: Segment): readonly Segment[] {
    const { block } = segment;
    const parts: Segment[] = [];
    let at = segment.from;
    const addUntil = (to: number): void => {
        if (at < to && !showsNothing(text, block, at, to)) {
            parts.push({ from: at, to, block });
        }
    };
    block.cursor().iterate(({ name, from, to }) => {
        if (name === "Image" && from < segment.to && to > segment.from) {
            addUntil(from);
            at = to;
        }
    });
    addUntil(segment.to);
    return parts;
}

/** Whether all text of a stretch has a formatting. A stretch without text has none. */
export function hasFormat(written: Written, stretch: Span, kind: InlineKind): boolean {
    const all = segmentsIn(written, stretch);
    const segments = kind === "code" ? all.flatMap((segment) => besideImages(written.text, segment)) : all;
    // Code stands in the text of a link, and everything else around the link.
    const around = kind === "code" ? aroundLinks(written, stretch) : [];
    return segments.length > 0 && segments.every((segment) => isCovered(written.text, segment, runsIn(segment.block, kind), around));
}

/** The kinds of formatting text typed at a position gets. */
export function kindsAt({ tree }: Written, position: number): ReadonlySet<InlineKind> {
    const kinds = new Set<InlineKind>();
    for (const side of [-1, 1] as const) {
        for (let node: SyntaxNode | null = tree.resolveInner(position, side); node !== null; node = node.parent) {
            const kind = kindOf(node.name);
            const inside = kind === null ? null : insideOf(node);
            if (kind !== null && inside !== null && inside.from <= position && position <= inside.to) {
                kinds.add(kind);
            }
        }
    }
    return kinds;
}

/** The segments of a stretch, block by block. */
function byBlock(segments: readonly Segment[]): readonly (readonly Segment[])[] {
    const groups: Segment[][] = [];
    for (const segment of segments) {
        const group = groups[groups.length - 1];
        if (group?.[0]?.block.from === segment.block.from) {
            group.push(segment);
        } else {
            groups.push([segment]);
        }
    }
    return groups;
}

function signsAround(pieces: readonly Span[], sign: string): readonly Edit[] {
    return pieces.flatMap(({ from, to }) => [
        { from, to: from, insert: sign },
        { from: to, to, insert: sign },
    ]);
}

function without(signs: readonly Span[]): readonly Edit[] {
    return signs.map(({ from, to }) => ({ from, to, insert: "" }));
}

/** Puts a formatting on the segments of one block, joined with what has it already next to them. */
function putOn(
    reading: Reading,
    segments: readonly Segment[],
    kind: Exclude<InlineKind, "code">,
    side: Side,
): readonly Edit[] {
    const [first] = segments;
    if (first === undefined) {
        return [];
    }
    const { block } = first;
    const { text } = reading.written;
    let stretches: readonly Span[] = segments;
    const taken: Span[] = [];
    for (const { inside, signs } of runsIn(block, kind)) {
        const joined = stretches.filter(
            ({ from, to }) =>
                (from <= inside.to && to >= inside.from) ||
                (to < inside.from && showsNothing(text, block, to, inside.from)) ||
                (inside.to < from && showsNothing(text, block, inside.to, from)),
        );
        if (joined.length === 0) {
            continue;
        }
        taken.push(...signs);
        const whole = {
            from: Math.min(inside.from, ...joined.map(({ from }) => from)),
            to: Math.max(inside.to, ...joined.map(({ to }) => to)),
        };
        stretches = [...stretches.filter((stretch) => !joined.includes(stretch)), whole];
    }
    const inlines = reading.within(block, kind);
    const pieces = stretches.flatMap((stretch) => piecesOf(reading, stretch, inlines, kind, side));
    return [...without(taken), ...signsAround(pieces, SIGNS[kind])];
}

/** Takes a formatting off the segments of one block. What is formatted around them stays it. */
function takeOff(reading: Reading, segments: readonly Segment[], kind: Exclude<InlineKind, "code">): readonly Edit[] {
    const [first] = segments;
    if (first === undefined) {
        return [];
    }
    const { block } = first;
    const inlines = reading.within(block, kind);
    const edits: Edit[] = [];
    for (const { inside, signs } of runsIn(block, kind)) {
        const touching = segments.filter(({ from, to }) => from < inside.to && to > inside.from);
        if (touching.length === 0) {
            continue;
        }
        edits.push(...without(signs));
        let at = inside.from;
        const left: Span[] = [];
        for (const { from, to } of touching) {
            left.push({ from: at, to: from });
            at = Math.max(at, to);
        }
        left.push({ from: at, to: inside.to });
        for (const rest of left.filter(({ from, to }) => from < to)) {
            for (const line of segmentsIn(reading.written, rest)) {
                edits.push(...signsAround(piecesOf(reading, line, inlines, kind), SIGNS[kind]));
            }
        }
    }
    return edits;
}

function putCodeOn(reading: Reading, segment: Segment): readonly Edit[] {
    const { text } = reading.written;
    const inCell = segment.block.name === "TableCell";
    return piecesOf(reading, segment, reading.within(segment.block, "code"), "code").flatMap((piece) => {
        const shown = reading.plain(piece);
        const code = codeSpan(shown, inCell);
        // Left where it is when it can be: what follows the text, a person who
        // is named in it, say, does not follow it into another one.
        return code === `\`${text.slice(piece.from, piece.to)}\`` ? signsAround([piece], "`") : [{ ...piece, insert: code }];
    });
}

function takeCodeOff(reading: Reading, segment: Segment, strength: EscapeStrength): readonly Edit[] {
    const { text } = reading.written;
    const edits: Edit[] = [];
    segment.block.cursor().iterate(({ name, from, to, node }) => {
        const inside = name === NODES.code && from < segment.to && to > segment.from ? insideOf(node) : null;
        if (inside === null) {
            return;
        }
        const shown = reading.plain({ from, to });
        const startsLine = text.slice(lineAround(text, from).from, from).trim() === "";
        const plain = escapePlainText(shown, strength, startsLine);
        if (plain === text.slice(inside.from, inside.to)) {
            edits.push({ from, to: inside.from, insert: "" }, { from: inside.to, to, insert: "" });
        } else {
            edits.push({ from, to, insert: plain });
        }
    });
    return edits;
}

/** The ways one formatting can be written, in the order they are tried. */
function waysFor(reading: Reading, segments: readonly Segment[], kind: InlineKind, on: boolean): readonly (readonly Edit[])[] {
    if (kind === "code") {
        return on
            ? [segments.flatMap((segment) => putCodeOn(reading, segment))]
            : (["light", "full"] as const).map((strength) =>
                  segments.flatMap((segment) => takeCodeOff(reading, segment, strength)),
              );
    }
    const groups = byBlock(segments);
    return on
        ? (["outside", "inside"] as const).map((side) => groups.flatMap((group) => putOn(reading, group, kind, side)))
        : [groups.flatMap((group) => takeOff(reading, group, kind))];
}

/** A segment that has all of an address, a code span or a character reference it has a part of. */
function withWholes(segment: Segment): Segment {
    let { from, to } = segment;
    segment.block.cursor().iterate((node) => {
        if (!WHOLE.has(node.name)) {
            return true;
        }
        if (node.from < segment.to && node.to > segment.from) {
            from = Math.min(from, node.from);
            to = Math.max(to, node.to);
        }
        return false;
    });
    return { from, to, block: segment.block };
}

/** A segment that has a link when it has all of its text: whoever makes that bold cannot say so of the address. */
function withLinks(written: Written, segment: Segment): Segment {
    const around = aroundLinks(written, segment);
    let { from, to } = segment;
    for (let at = 0; at + 1 < around.length; at += 2) {
        const [open, close] = [around[at], around[at + 1]];
        if (open !== undefined && close !== undefined && segment.from <= open.to && segment.to >= close.from) {
            from = Math.min(from, open.from);
            to = Math.max(to, close.to);
        }
    }
    return { from, to, block: segment.block };
}

/** Segments that have a part of the same thing, as of code that goes on over two lines, made one. */
function apart(segments: readonly Segment[]): readonly Segment[] {
    return segments.reduce<readonly Segment[]>((all, segment) => {
        const last = all[all.length - 1];
        return last === undefined || last.to <= segment.from
            ? [...all, segment]
            : [...all.slice(0, -1), { ...last, to: Math.max(last.to, segment.to) }];
    }, []);
}

const BITS: Readonly<Record<InlineKind, number>> = { strong: 1, emphasis: 2, strikethrough: 4, highlight: 8, code: 16 };

/** Which formatting each character of the plain text has. */
function formatsOf({ tree }: Written, projection: PlainTextProjection): Uint8Array {
    const formats = new Uint8Array(projection.text.length);
    tree.iterate({
        enter({ name, node }) {
            const kind = kindOf(name);
            const inside = kind === null ? null : insideOf(node);
            if (kind !== null && inside !== null) {
                const to = plainOffsetAt(projection, inside.to, "before");
                for (let at = plainOffsetAt(projection, inside.from, "after"); at < to; at++) {
                    formats[at] = (formats[at] ?? 0) | BITS[kind];
                }
            }
        },
    });
    return formats;
}

/** A segment without the punctuation at its ends. */
function withoutPunctuation(text: string, segment: Segment): readonly Segment[] {
    let { from, to } = segment;
    while (from < to && PUNCTUATION.test(text.charAt(from))) {
        from++;
    }
    while (to > from && PUNCTUATION.test(text.charAt(to - 1))) {
        to--;
    }
    const left = trimmed(text, { from, to });
    return left === null ? [] : [{ ...segment, ...left }];
}

export function applied(text: string, edits: readonly Edit[]): { readonly changes: ChangeSet; readonly after: string } {
    // Several at one place stand in the order they were written down in, and
    // what is taken away there goes first.
    const ordered = [...edits].sort((left, right) => left.from - right.from || Number(left.insert !== "") - Number(right.insert !== ""));
    const changes = ChangeSet.of(
        ordered.map(({ from, to, insert }) => ({ from, to, insert })),
        text.length,
    );
    let after = "";
    let at = 0;
    changes.iterChanges((from, to, _fromAfter, _toAfter, inserted) => {
        after += text.slice(at, from) + inserted.toString();
        at = to;
    }, true);
    return { changes, after: after + text.slice(at) };
}

/**
 * Whether a change did what it was made for and nothing else: every character
 * that was asked about has the formatting or has it no longer, and every other
 * has what it had. Text that becomes code gives up what else it was, because
 * code is nothing but code.
 */
function isExactly(
    reading: Reading,
    segments: readonly Segment[],
    after: string,
    kind: InlineKind,
    on: boolean,
): boolean {
    const { written, projection } = reading;
    const now = readMarkdown(after).projection;
    if (now?.text !== projection.text) {
        return false;
    }
    const asked = new Uint8Array(projection.text.length);
    for (const { from, to } of segments) {
        asked.fill(1, plainOffsetAt(projection, from, "after"), plainOffsetAt(projection, to, "before"));
    }
    if (kind === "code") {
        // The address of a link stands behind its text there, and is none of it.
        for (const { from, to } of aroundLinks(written, { from: 0, to: written.text.length })) {
            asked.fill(0, plainOffsetAt(projection, from, "before"), plainOffsetAt(projection, to, "before"));
        }
    }
    const formats = formatsOf(written, projection);
    const formatsNow = formatsOf(readAs(after), now);
    const bit = BITS[kind];
    return formats.every((format, at) => {
        const formatNow = formatsNow[at] ?? 0;
        if (/\s/.test(projection.text.charAt(at))) {
            // Nobody sees a bold blank.
            return true;
        }
        if (asked[at] !== 1) {
            return formatNow === format;
        }
        if (!on) {
            return formatNow === (format & ~bit);
        }
        return kind === "code" ? (formatNow & bit) !== 0 && (formatNow & ~format & ~bit) === 0 : formatNow === (format | bit);
    });
}

/** First headings within a stretch made second ones. */
function withoutCapitals(written: Written, stretch: Span): ChangeSet {
    const blocks = new Map(segmentsIn(written, stretch).map(({ block }) => [block.from, block]));
    const edits = [...blocks.values()].flatMap((block): readonly Edit[] => {
        const mark = block.getChild("HeaderMark");
        if (mark === null || !block.name.endsWith("Heading1")) {
            return [];
        }
        return block.name.startsWith("ATX")
            ? [{ from: mark.to, to: mark.to, insert: "#" }]
            : [{ from: mark.from, to: mark.to, insert: "-".repeat(mark.to - mark.from) }];
    });
    return applied(written.text, edits).changes;
}

/**
 * Puts code into a first heading or takes it out. In the plain text such a
 * heading is all capitals and the code in it is not, so that the two cannot be
 * compared. In a second heading they can, and the change is the same.
 */
function formatCode(written: Written, stretch: Span, on: boolean): ChangeSet | null {
    const lowered = withoutCapitals(written, stretch);
    if (lowered.empty) {
        return formatRead(written, stretch, "code", on);
    }
    const doc = Text.of(written.text.split("\n"));
    const there = { from: lowered.mapPos(stretch.from, 1), to: lowered.mapPos(stretch.to, 1) };
    const changes = formatRead(readAs(lowered.apply(doc).toString()), there, "code", on);
    return changes?.map(lowered.invert(doc)) ?? null;
}

/**
 * The change that puts a formatting on a stretch of the document or takes it
 * off; null where that cannot be written in Markdown, or there is no text.
 */
export function formatInline(written: Written, stretch: Span, kind: InlineKind, on: boolean): ChangeSet | null {
    return kind === "code" ? formatCode(written, stretch, on) : formatRead(written, stretch, kind, on);
}

function formatRead(written: Written, stretch: Span, kind: InlineKind, on: boolean): ChangeSet | null {
    const { text } = written;
    const { projection } = readMarkdown(text);
    if (projection === null) {
        return null;
    }
    const reading = new Reading(written, projection);
    const whole = segmentsIn(written, stretch).map(withWholes);
    // Code goes into the text of a link, everything else around it.
    const asked =
        kind === "code"
            ? apart(whole).flatMap((segment) => besideImages(text, segment))
            : apart(whole.map((segment) => withLinks(written, segment)));
    const bare = asked.flatMap((segment) => withoutPunctuation(text, segment));

    const attempt = (segments: readonly Segment[]): ChangeSet | null => {
        for (const edits of waysFor(reading, segments, kind, on)) {
            const { changes, after } = applied(text, edits);
            if (!changes.empty && isExactly(reading, segments, after, kind, on)) {
                return changes;
            }
        }
        return null;
    };

    const together = attempt(asked) ?? attempt(bare);
    if (together !== null || asked.length < 2 || asked.length > MAX_TRIED_ALONE) {
        return together;
    }
    // One line that cannot be formatted is no reason to leave out the others.
    return attempt(
        asked.flatMap(
            (segment) => [[segment], withoutPunctuation(text, segment)].find((alone) => attempt(alone) !== null) ?? [],
        ),
    );
}
