/**
 * Carrying a change made to the plain text over into the Markdown.
 *
 * A field's plain text sits in an ordinary column, so it can be changed without
 * the editor: in a view, by a flow, through the API, on a form that shows the
 * standard control. The Markdown knows nothing of that. When the editor next
 * opens the record it finds plain text that no longer matches, and has to make
 * the Markdown match it again — without throwing the formatting away.
 *
 * The plain text is the truth here. Whatever comes out, its plain text is
 * exactly the text the column holds; every step below is checked against that
 * and discarded when it does not hold. The steps, each used only where the one
 * before it fails:
 *
 *   1. The change is found by comparing the texts, and made at the same place
 *      in the Markdown. A corrected word stays bold, an appended line is added
 *      as a line. New text is plain text and is escaped accordingly.
 *   2. Where a change cannot be placed — it removed half of a link, or the
 *      capitals of a heading, or made another address of one that is the text
 *      of its link — the blocks it touches give up their formatting and take
 *      the new text as it is. If that is not enough, so do the blocks around
 *      them.
 *   3. Where even that does not give the right text, the whole document does.
 *
 * Footnotes get a step of their own between 1 and 2. Their list is the one part
 * of the plain text that stands somewhere else than its Markdown, so a line
 * added behind it has no place to go. The footnotes then become ordinary text —
 * the numbers in the text, the list at the end — and everything else keeps its
 * formatting.
 *
 * The result says which of these happened, where, and — when the whole document
 * took the plain text — why, so the editor can tell the person that formatting
 * was lost and not only that the text changed, and does not keep as the new
 * version what only came about because a limit was reached.
 *
 * This runs when a record opens, on whatever the two columns hold, so it must
 * come to an end on anything. Text longer than the limit is not read at all,
 * and Markdown whose own plain text is longer than that has no formatting to
 * keep. Everything else draws on one allowance of work and of time, from the first
 * reading of the Markdown on; when it is used up nothing more is read, and the
 * plain text is written out fully escaped, which needs no reading back. The
 * call therefore takes the time allowed and at most one more reading.
 *
 * New text is taken as text. A line somebody adds that starts with "•" is a line
 * starting with that character, not a new list item: the plain text does not
 * say which of the two was meant, and reading markup into text nobody formatted
 * would be guessing. The one sign that is read back is the box of a task, where
 * ticking it has only one meaning.
 */
import { isCharacterReference, isFootnoteReference } from "./markdownSyntax";
import {
    LINE_PREFIX,
    MAX_TEXT_LENGTH,
    TASK_DONE,
    TASK_OPEN,
    canonicalMarkdown,
    canonicalPlainText,
    plainOffsetAt,
    readMarkdown,
    segmentIndexAt,
    sourceOffsetAt,
    withinLengthLimit,
} from "./plainText";
import type { MarkdownBlock, PlainTextProjection, PlainTextSegment, ReadingFailure } from "./plainText";
import { ASCII_PUNCTUATION, escapePlainText, writePlainText } from "./plainTextEscape";
import { diffText } from "./textDiff";
import type { TextChange } from "./textDiff";

/**
 * `unchanged`: the plain text is the Markdown's own; nothing was done.
 * `carried`:   every change was made in the Markdown, all formatting kept.
 * `partly`:    some of the text took the plain text as it is; see `unformatted`.
 * `replaced`:  the whole document took the plain text as it is.
 */
export type OutsideChangeOutcome = "unchanged" | "carried" | "partly" | "replaced";

/**
 * Why the whole document took the plain text.
 *
 * `rewritten`:  the text was changed so much that no block could keep its
 *               formatting. This is what the text says, and the new version.
 *               The result was read back: it has its projection.
 * `limit`:      placing the changes ran into a limit: more work or time than is
 *               allowed, or Markdown on the way that is longer than may be
 *               read. The formatting might have been kept without it.
 * `unreadable`: the stored Markdown could not be read.
 * `too-long`:   the Markdown or the plain text is longer than may be read, the
 *               stored Markdown has a plain text that long, or the plain text
 *               cannot be written as Markdown that short.
 */
export type OutsideChangeReason = "rewritten" | "limit" | ReadingFailure;

/** A stretch of the resulting plain text. */
export interface PlainTextRange {
    readonly from: number;
    readonly to: number;
}

export interface OutsideChangeResult {
    /** The Markdown whose plain text is `plainText`, with "\n" line ends. */
    readonly markdown: string;
    /** The given plain text in its canonical form. */
    readonly plainText: string;
    readonly outcome: OutsideChangeOutcome;
    /** Why the outcome is `replaced`. Null for every other outcome. */
    readonly reason: OutsideChangeReason | null;
    /** Where formatting was given up, as stretches of `plainText`, in order. */
    readonly unformatted: readonly PlainTextRange[];
    /**
     * Lines that a table, a quote, a hint block or a list took in, as stretches
     * of `plainText`, in order: lines added under or inside one, and lines that
     * were not in a block of that kind until what kept them apart was removed
     * or filled — an empty line as a rule. A line under a table is now a row
     * of it, one under a list part of its last item, whether it stood on its
     * own before or in a quote. A list with bullets and a list with numbers
     * are two kinds, and so are a quote and a hint block. The text is right
     * and a line is still a line, but it shows as something nobody asked for.
     *
     * The positions are positions in `plainText`, which has "\n" line ends.
     */
    readonly joined: readonly PlainTextRange[];
    /**
     * The projection of `markdown`, so that it need not be read again. Null
     * when the Markdown was not read back — the allowance was used up, or it is
     * too long. It is then the fully escaped plain text, unchecked, and the
     * outcome is `replaced` for a reason other than `rewritten`.
     */
    readonly projection: PlainTextProjection | null;
}

/** The limits a call keeps to, and its clock. All have a default. */
export interface OutsideChangeLimits {
    /**
     * The longest Markdown and the longest plain text that is read, in UTF-16
     * units with "\n" line ends. Markdown whose own plain text is longer has
     * no formatting that could be kept either.
     */
    readonly maxLength?: number;
    /**
     * More separate changes than this are not placed one by one: when they
     * cannot all be placed in one go, the whole document takes the plain text.
     */
    readonly maxChanges?: number;
    /**
     * How much text may be read and compared, in characters. Every attempt is
     * checked by deriving the plain text anew; this keeps a large field with an
     * awkward change from holding up the form.
     */
    readonly maxWork?: number;
    /**
     * How long the call may read, in milliseconds. The allowance of work
     * assumes that reading takes time in proportion to length. Text built to be
     * slow to read breaks that assumption; this holds anyway.
     */
    readonly maxMilliseconds?: number;
    /** The clock, in milliseconds. */
    readonly now?: () => number;
}

const DEFAULT_LIMITS: Required<OutsideChangeLimits> = {
    maxLength: MAX_TEXT_LENGTH,
    maxChanges: 64,
    maxWork: 1_500_000,
    maxMilliseconds: 3_000,
    now: () => Date.now(),
};

const TASK_BOX = /\[[ xX]\]/;

/** What ends an address in running text: a sign that no address holds. */
const ENDS_ADDRESS = /[\s{}<>‹›«»"„“”‚‘’|│]/;

/** The same for a mail address. A comma or a bracket is part of "https://example.com/a,b(c)", but not of one. */
const ENDS_MAIL_ADDRESS = /[\s{}<>‹›«»"„“”‚‘’|│,;()[\]]/;

/** A mail address, with or without "mailto:". What has a "/" is the address of a page. */
const MAIL_ADDRESS = /^[^/]*@[^/]*$/;
const WORD_CHARACTER = new RegExp("[\\p{L}\\p{N}]", "u");

/** The kinds of block that take in a line added under them. */
type JoiningKind = "table" | "quote" | "hint" | "bullets" | "numbers";

/** The kind of a block that takes in lines, null for any other block. */
function joiningKindOf(block: MarkdownBlock): JoiningKind | null {
    switch (block.name) {
        case "Table":
            return "table";
        case "Blockquote":
            return block.hint ? "hint" : "quote";
        case "BulletList":
            return "bullets";
        case "OrderedList":
            return "numbers";
        default:
            return null;
    }
}

interface State {
    readonly markdown: string;
    readonly projection: PlainTextProjection;
}

/** A replacement in the Markdown. */
interface Edit {
    readonly from: number;
    readonly to: number;
    readonly insert: string;
}

/** A state after a change, and the stretches of its plain text that lost their formatting. */
interface Step {
    readonly state: State;
    readonly unformatted: readonly PlainTextRange[];
}

/**
 * The allowance of work and of time a call has, and the one way it reads.
 *
 * Once the allowance is used up it stays used up: nothing is read any more, and
 * whoever asks is told so at once.
 */
class Work {
    private left: number;
    private readonly until: number;
    private exhausted = false;
    private refused = false;
    private another = false;

    public constructor(private readonly limits: Required<OutsideChangeLimits>) {
        this.left = limits.maxWork;
        this.until = limits.now() + limits.maxMilliseconds;
    }

    /** True once the allowance is used up. */
    public get spent(): boolean {
        return this.exhausted;
    }

    /** True once a limit has kept something from being read: the allowance, or the length of a text. */
    public get limited(): boolean {
        return this.exhausted || this.refused;
    }

    /**
     * True when the text that was handed to `read` last was read to its end
     * and has a plain text longer than may be kept. That is another text than
     * the one wanted, whatever that was: nothing longer than the limit is
     * looked for here. No limit kept it from being read.
     */
    public get readAnotherText(): boolean {
        return this.another;
    }

    /** Takes work off the allowance. False when it does not hold that much or the time is up, and from then on. */
    public spend(characters: number): boolean {
        if (!this.exhausted) {
            this.left -= characters + 1;
            this.exhausted = this.left < 0 || this.limits.now() > this.until;
        }
        return !this.exhausted;
    }

    /**
     * The projection of a Markdown text. Null when it is not read, cannot be,
     * or has a plain text longer than may be kept.
     */
    public read(markdown: string): PlainTextProjection | null {
        this.another = false;
        if (!withinLengthLimit(markdown, this.limits.maxLength)) {
            // Not looked at, and not paid for.
            this.refused = true;
            return null;
        }
        if (!this.spend(markdown.length)) {
            return null;
        }
        const reading = readMarkdown(markdown, this.limits.maxLength);
        // The Markdown is short enough, so what is too long is its plain text.
        this.another = reading.failure === "too-long";
        return reading.projection;
    }

    /** The state a Markdown text gives, if its plain text is the expected one. */
    public check(markdown: string, expected: string): State | null {
        const projection = this.read(markdown);
        return projection?.text === expected ? { markdown, projection } : null;
    }

    /** Plain text as Markdown without formatting, checked as far as the allowance goes. */
    public write(plainText: string): string {
        return writePlainText(plainText, (markdown) => this.read(markdown)).markdown;
    }
}

function isWordCharacter(char: string): boolean {
    return char !== "" && WORD_CHARACTER.test(char);
}

/** Applies edits that do not overlap. Null when they do. */
function applyEdits(markdown: string, edits: readonly Edit[]): string | null {
    let result = "";
    let position = 0;
    for (const edit of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) {
        if (edit.from < position) {
            return null;
        }
        result += markdown.slice(position, edit.from) + edit.insert;
        position = edit.to;
    }
    return result + markdown.slice(position);
}

/**
 * Widens a change so that it does not start or end inside a mark.
 *
 * A bullet or the "(" of a link stands for a piece of Markdown as a whole. A
 * change that touches half of one is a change to all of it.
 */
function coveringWholeMarks(projection: PlainTextProjection, change: TextChange): TextChange {
    const { segments, text } = projection;
    let { from, to, insert } = change;

    const first = segments[segmentIndexAt(projection, change.from)];
    if (first?.kind === "mark" && first.plainFrom < change.from) {
        insert = text.slice(first.plainFrom, change.from) + insert;
        from = first.plainFrom;
    }
    const last = segments[segmentIndexAt(projection, change.to)];
    if (last?.kind === "mark" && last.plainFrom < change.to) {
        insert += text.slice(change.to, last.plainTo);
        to = last.plainTo;
    }
    return { from, to, insert };
}

/**
 * True for a mark that shows a sign of its own: a bullet, a number, the bar of a
 * quote, the brackets around a link's address.
 *
 * A mark that is only another spelling of a character — "&amp;" for "&", "SS"
 * for a capital "ß" — is not one; changing it changes text, not formatting.
 */
function isSign(markdown: string, segment: PlainTextSegment): boolean {
    if (segment.kind !== "mark" || segment.plainTo === segment.plainFrom) {
        return false;
    }
    const source = markdown.slice(segment.sourceFrom, segment.sourceTo);
    return source === "" || (ASCII_PUNCTUATION.test(source) && !isCharacterReference(source));
}

/**
 * The stretch a change leaves behind when it put text where a sign stood.
 *
 * The Markdown behind the sign goes with it, and with that the formatting it
 * stood for: a bullet typed over is no list item any more. Removing a sign and
 * leaving nothing is not counted — there is no text left there to point at, and
 * whoever deletes a bullet means to.
 */
function lostTo(state: State, change: TextChange): PlainTextRange[] {
    if (change.insert === "") {
        return [];
    }
    const { segments } = state.projection;
    for (let index = segmentIndexAt(state.projection, change.from); index < segments.length; index++) {
        const segment = segments[index];
        if (segment === undefined || segment.plainFrom >= change.to) {
            break;
        }
        if (segment.plainFrom >= change.from && segment.plainTo <= change.to && isSign(state.markdown, segment)) {
            return [{ from: change.from, to: change.from + change.insert.length }];
        }
    }
    return [];
}

/**
 * A task ticked or unticked in the plain text, as the same change to its box in
 * the Markdown. Null when the change is anything else.
 */
function tickTask(state: State, change: TextChange): Edit | null {
    const { markdown, projection } = state;
    const ticks =
        (change.insert === TASK_DONE || change.insert === TASK_OPEN) &&
        change.to - change.from === 1 &&
        change.insert !== projection.text.slice(change.from, change.to);
    if (!ticks) {
        return null;
    }
    const box = projection.segments[segmentIndexAt(projection, change.from)];
    if (box?.kind !== "mark" || box.plainFrom !== change.from || box.plainTo !== change.to) {
        return null;
    }
    const source = markdown.slice(box.sourceFrom, box.sourceTo);
    const ticked = source.replace(TASK_BOX, change.insert === TASK_DONE ? "[x]" : "[ ]");
    return ticked === source ? null : { from: box.sourceFrom, to: box.sourceTo, insert: ticked };
}

/**
 * Where in the Markdown a change may be made, most likely place first.
 *
 * Between two characters of plain text there can be markup, and a position on
 * such a seam has two readings. A replacement is tried inside the markup around
 * it first, which is what keeps a corrected word bold. A deletion is tried with
 * that markup included first, so that a deleted heading does not leave its "#"
 * behind, and inside it only when the markup turns out to be needed.
 */
function placements(projection: PlainTextProjection, change: TextChange): { from: number; to: number }[] {
    const candidates: { from: number; to: number }[] = [];
    const add = (from: number, to: number): void => {
        if (from <= to && !candidates.some((candidate) => candidate.from === from && candidate.to === to)) {
            candidates.push({ from, to });
        }
    };

    if (change.from === change.to) {
        const before = sourceOffsetAt(projection, change.from, "before");
        const after = sourceOffsetAt(projection, change.from, "after");
        const { text } = projection;
        const continuesWord = isWordCharacter(text.charAt(change.from - 1)) && isWordCharacter(change.insert.charAt(0));
        const startsWord =
            isWordCharacter(text.charAt(change.from)) && isWordCharacter(change.insert.charAt(change.insert.length - 1));
        // New text takes the formatting of the character in front of it, as
        // it would when typed. Two exceptions: text that runs into the word
        // behind it belongs to that word, and a new line starts behind
        // whatever the line before it closes.
        if (!continuesWord && (startsWord || change.insert.startsWith("\n"))) {
            add(after, after);
            add(before, before);
        } else {
            add(before, before);
            add(after, after);
        }
        return candidates;
    }

    const innerFrom = sourceOffsetAt(projection, change.from, "after");
    const outerFrom = sourceOffsetAt(projection, change.from, "before");
    const innerTo = sourceOffsetAt(projection, change.to, "before");
    const outerTo = sourceOffsetAt(projection, change.to, "after");
    if (change.insert === "") {
        add(outerFrom, outerTo);
        add(outerFrom, innerTo);
        add(innerFrom, outerTo);
        add(innerFrom, innerTo);
    } else {
        add(innerFrom, innerTo);
        add(outerFrom, outerTo);
        add(innerFrom, outerTo);
        add(outerFrom, innerTo);
    }
    return candidates;
}

/**
 * The ways a piece of new text can be written at a place in the Markdown: escaped
 * lightly, as it is — which is right inside code, where nothing is markup — and
 * escaped fully.
 */
function writings(markdown: string, position: number, insert: string): string[] {
    if (insert === "") {
        return [""];
    }
    const lineStart = markdown.lastIndexOf("\n", position - 1) + 1;
    const startsLine = LINE_PREFIX.test(markdown.slice(lineStart, position));
    const forms = [escapePlainText(insert, "light", startsLine), insert, escapePlainText(insert, "full", startsLine)];
    return forms.filter((form, index) => forms.indexOf(form) === index);
}

/**
 * The links that show their address once, because it is their text, as
 * stretches of the plain text. Links without any address are among them; they
 * do no harm there.
 *
 * Such a link is hidden markup on both sides of its text. Any other shows a
 * " (" behind it.
 */
function linksShownOnce({ markdown, projection }: State): PlainTextRange[] {
    const links: PlainTextRange[] = [];
    let start: number | null = null;
    for (const segment of projection.segments) {
        if (segment.kind !== "mark") {
            continue;
        }
        const source = markdown.slice(segment.sourceFrom, segment.sourceTo);
        if (segment.plainTo > segment.plainFrom) {
            start = source.startsWith("]") ? null : start;
        } else if (source === "[" || source === "<") {
            start = segment.plainFrom;
        } else if (start !== null && segment.plainFrom > start && /^\]|[>)]$/.test(source)) {
            links.push({ from: start, to: segment.plainFrom });
            start = null;
        }
    }
    return links;
}

/** True when an address that starts or ends at a position reads on beyond it, in the direction of `step`. */
function readsOn(text: string, position: number, step: 1 | -1, ends: RegExp): boolean {
    for (let index = step === 1 ? position : position - 1; index >= 0 && index < text.length; index += step) {
        const char = text.charAt(index);
        if (ends.test(char)) {
            return false;
        }
        if (isWordCharacter(char)) {
            return true;
        }
    }
    return false;
}

/** Where a position in the changed text was before the changes. Null when it lies in or next to new text. */
function formerPosition(changes: readonly TextChange[], position: number): number | null {
    let grown = 0;
    for (const change of changes) {
        const from = change.from + grown;
        if (position < from) {
            break;
        }
        if (position <= from + change.insert.length) {
            return null;
        }
        grown += change.insert.length - (change.to - change.from);
    }
    return position - grown;
}

/**
 * True when changes made an address longer than the link that shows it.
 *
 * "name@example.com" with "vor" in front of it is another address. Left as a
 * link with three letters before it, it would read as the new address and open
 * the old one. The text is right either way, so this has to be looked for.
 *
 * What stood that way before the changes is what somebody wrote, and stays.
 */
function outgrowsLink(before: State, after: State, changes: readonly TextChange[]): boolean {
    const { text } = after.projection;
    const isNew = (position: number, step: 1 | -1, ends: RegExp): boolean => {
        if (!readsOn(text, position, step, ends)) {
            return false;
        }
        const former = formerPosition(changes, position);
        return former === null || !readsOn(before.projection.text, former, step, ends);
    };
    return linksShownOnce(after).some((link) => {
        const ends = MAIL_ADDRESS.test(text.slice(link.from, link.to)) ? ENDS_MAIL_ADDRESS : ENDS_ADDRESS;
        return isNew(link.from, -1, ends) || isNew(link.to, 1, ends);
    });
}

/**
 * Makes all changes at once, each at its most likely place, and checks the
 * outcome a single time.
 *
 * This is what nearly every outside change comes down to, however many places
 * it touches: a word replaced throughout a long text is one pass, not one per
 * place. When the outcome is not the expected text, nothing is kept and the
 * changes are placed one by one.
 */
function placeAll(state: State, changes: readonly TextChange[], expected: string, work: Work): Step | null {
    const edits: Edit[] = [];
    const unformatted: PlainTextRange[] = [];
    let grown = 0;
    let reached = 0;

    for (const change of changes) {
        const ticked = tickTask(state, change);
        if (ticked !== null) {
            edits.push(ticked);
            reached = change.to;
            continue;
        }
        const widened = coveringWholeMarks(state.projection, change);
        const [first] = placements(state.projection, widened);
        if (first === undefined || widened.from < reached) {
            return null;
        }
        reached = widened.to;
        edits.push({ ...first, insert: writings(state.markdown, first.from, widened.insert)[0] ?? "" });

        for (const lost of lostTo(state, widened)) {
            unformatted.push({ from: lost.from + grown, to: lost.to + grown });
        }
        grown += widened.insert.length - (widened.to - widened.from);
    }

    // Applied in the order of the Markdown, which is not that of the plain text
    // where footnotes are involved.
    const markdown = applyEdits(state.markdown, edits);
    if (markdown === null) {
        return null;
    }
    const next = work.check(markdown, expected);
    return next === null || outgrowsLink(state, next, changes) ? null : { state: next, unformatted };
}

/** Tries to make one change in the Markdown so that the plain text becomes `expected`. */
function place(state: State, change: TextChange, expected: string, work: Work): Step | null {
    const ticked = tickTask(state, change);
    if (ticked !== null) {
        const next = work.check(applyEdits(state.markdown, [ticked]) ?? state.markdown, expected);
        if (next !== null) {
            return { state: next, unformatted: [] };
        }
    }

    const widened = coveringWholeMarks(state.projection, change);
    for (const { from, to } of placements(state.projection, widened)) {
        for (const insert of writings(state.markdown, from, widened.insert)) {
            if (work.spent) {
                return null;
            }
            const next = work.check(state.markdown.slice(0, from) + insert + state.markdown.slice(to), expected);
            if (next !== null && !outgrowsLink(state, next, [change])) {
                return { state: next, unformatted: lostTo(state, widened) };
            }
        }
    }
    return null;
}

/**
 * Lets a stretch of the Markdown take the new text as it is.
 *
 * The stretch is replaced, as whole lines, by its plain text, escaped. That
 * loses its formatting and nothing else: the text is what the column holds.
 */
function unformatLines(
    state: State,
    change: TextChange,
    expected: string,
    sourceFrom: number,
    sourceTo: number,
    work: Work,
): Step | null {
    const { markdown, projection } = state;
    const from = markdown.lastIndexOf("\n", sourceFrom - 1) + 1;
    const lineEnd = markdown.indexOf("\n", sourceTo);
    const to = lineEnd === -1 ? markdown.length : lineEnd;

    const plainFrom = plainOffsetAt(projection, from, "before");
    const plainTo = plainOffsetAt(projection, to, "after");
    if (plainFrom > change.from || plainTo < change.to) {
        return null;
    }
    const grown = expected.length - projection.text.length;
    const range = { from: plainFrom, to: plainTo + grown };

    const written = work.write(expected.slice(range.from, range.to));
    const next = work.check(markdown.slice(0, from) + written + markdown.slice(to), expected);
    return next === null ? null : { state: next, unformatted: range.to > range.from ? [range] : [] };
}

/**
 * Lets the blocks a change touches take the new text as it is, and when that
 * does not give the expected text, the blocks next to them as well: first those
 * behind, then those in front, then both, each time reaching twice as far.
 *
 * Never all blocks at once: that is the whole document, which the caller
 * handles.
 */
function unformat(state: State, change: TextChange, expected: string, work: Work): Step | null {
    const { projection } = state;
    const { blocks } = projection;
    const one = sourceOffsetAt(projection, change.from, "before");
    const other = sourceOffsetAt(projection, change.to, "after");
    const touchedFrom = Math.min(one, other);
    const touchedTo = Math.max(one, other);

    let first = blocks.findIndex((block) => block.to >= touchedFrom);
    if (first === -1) {
        first = blocks.length - 1;
    }
    let last = first;
    for (let next = blocks[last + 1]; next !== undefined && next.from <= touchedTo; next = blocks[last + 1]) {
        last++;
    }

    const spans: { from: number; to: number }[] = [];
    const add = (from: number, to: number): void => {
        const span = { from: Math.max(0, from), to: Math.min(blocks.length - 1, to) };
        const whole = span.from === 0 && span.to === blocks.length - 1;
        if (!whole && !spans.some((known) => known.from === span.from && known.to === span.to)) {
            spans.push(span);
        }
    };
    add(first, last);
    for (let around = 1; around < blocks.length; around *= 2) {
        add(first, last + around);
        add(first - around, last);
        add(first - around, last + around);
    }

    for (const span of spans) {
        const from = blocks[span.from];
        const to = blocks[span.to];
        if (work.spent) {
            return null;
        }
        if (from === undefined || to === undefined) {
            continue;
        }
        const step = unformatLines(
            state,
            change,
            expected,
            Math.min(touchedFrom, from.from),
            Math.max(touchedTo, to.to),
            work,
        );
        if (step !== null) {
            return step;
        }
    }
    return null;
}

/**
 * Turns the footnotes into ordinary text: the numbers where they are referred
 * to, the list at the end. The plain text stays as it is.
 */
function footnotesAsText(state: State, work: Work): Step | null {
    const { markdown, projection } = state;
    const { text, segments, footnotesFrom } = projection;
    if (footnotesFrom >= text.length) {
        return null;
    }

    const edits: Edit[] = [];
    const unformatted: PlainTextRange[] = [];
    for (const segment of segments) {
        if (segment.plainFrom >= footnotesFrom) {
            // The list: its Markdown goes, and comes back as text below.
            if (segment.sourceTo > segment.sourceFrom) {
                edits.push({ from: segment.sourceFrom, to: segment.sourceTo, insert: "" });
            }
        } else if (
            segment.kind === "mark" &&
            segment.plainTo > segment.plainFrom &&
            isFootnoteReference(markdown.slice(segment.sourceFrom, segment.sourceTo))
        ) {
            const number = text.slice(segment.plainFrom, segment.plainTo);
            edits.push({ from: segment.sourceFrom, to: segment.sourceTo, insert: escapePlainText(number, "light", false) });
            unformatted.push({ from: segment.plainFrom, to: segment.plainTo });
        }
    }

    const body = applyEdits(markdown, edits);
    if (body === null) {
        return null;
    }
    const list = text.slice(footnotesFrom);
    unformatted.push({ from: footnotesFrom + (list.startsWith("\n") ? 1 : 0), to: text.length });

    const next = work.check(body + work.write(list), text);
    return next === null ? null : { state: next, unformatted };
}

/** Moves recorded stretches along with a change made in front of or inside them. */
function shifted(ranges: readonly PlainTextRange[], change: TextChange): PlainTextRange[] {
    const grown = change.insert.length - (change.to - change.from);
    return ranges.map((range) => {
        if (change.to <= range.from) {
            return { from: range.from + grown, to: range.to + grown };
        }
        if (change.from >= range.to) {
            return range;
        }
        return { from: Math.min(range.from, change.from), to: Math.max(range.to, change.to) + grown };
    });
}

/** Sorts stretches, drops empty ones and joins those that touch. */
function merged(ranges: readonly PlainTextRange[]): PlainTextRange[] {
    const result: PlainTextRange[] = [];
    for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
        const last = result[result.length - 1];
        if (range.to <= range.from) {
            continue;
        }
        if (last !== undefined && range.from <= last.to) {
            result[result.length - 1] = { from: last.from, to: Math.max(last.to, range.to) };
        } else {
            result.push(range);
        }
    }
    return result;
}

/** Makes one change, by the first of the steps that gives the expected text. */
function carry(state: State, change: TextChange, expected: string, work: Work): Step | null {
    const placed = place(state, change, expected, work);
    if (placed !== null) {
        return placed;
    }

    // A change in or behind the list of footnotes has no block of its own to
    // fall back on; one anywhere else does.
    const { footnotesFrom } = state.projection;
    const inFootnotes = footnotesFrom < state.projection.text.length && change.to >= footnotesFrom;
    if (!inFootnotes) {
        const blocks = unformat(state, change, expected, work);
        if (blocks !== null) {
            return blocks;
        }
    }

    const plain = work.spent ? null : footnotesAsText(state, work);
    if (plain === null) {
        return null;
    }
    const then = place(plain.state, change, expected, work) ?? unformat(plain.state, change, expected, work);
    return then === null
        ? null
        : { state: then.state, unformatted: [...shifted(plain.unformatted, change), ...then.unformatted] };
}

/**
 * The kind of block a position in the Markdown lies in, when that block takes
 * in a line added under it. Null when it lies in no such block.
 */
function joiningKindAt(projection: PlainTextProjection, sourceOffset: number): JoiningKind | null {
    const { blocks } = projection;
    let low = 0;
    let high = blocks.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if ((blocks[middle]?.to ?? 0) > sourceOffset) {
            high = middle;
        } else {
            low = middle + 1;
        }
    }
    const block = blocks[low];
    return block !== undefined && block.from <= sourceOffset ? joiningKindOf(block) : null;
}

/**
 * The lines that belong to a table, a quote, a hint block or a list now and
 * did not belong to a block of that kind before.
 *
 * There are two kinds. A line that was added: it lies as a whole in new text
 * that holds a line break, or that replaced nothing. New text is always written
 * as text, so such a line inside a block was not put there by markup of its
 * own — the block in front of it took it in. And a line that was there before,
 * outside any block of that kind: what kept the two apart went away, an empty
 * line as a rule, or was filled with text. A line of a quote that is part of a
 * list item now is such a line as well, and so is an item with a number that
 * goes on the item with a bullet in front of it.
 *
 * Where a line was before is where the first of its characters was that is
 * still there, and for a line typed over as a whole, where the text it
 * replaced was. A line typed over with several lines counts as so many lines
 * added: which of them is the old one, nobody can say.
 *
 * In both cases the text is right and a line is still a line, but it shows as
 * something nobody asked for.
 */
function joinedLines(
    changes: readonly TextChange[],
    before: PlainTextProjection,
    after: PlainTextProjection,
): PlainTextRange[] {
    if (!after.blocks.some((block) => joiningKindOf(block) !== null)) {
        return [];
    }
    const { text } = after;
    const joined: PlainTextRange[] = [];
    // The first change whose new text ends behind the start of the line, and how
    // much longer the text has become in front of that change.
    let next = 0;
    let grown = 0;

    for (let lineStart = 0; lineStart <= text.length; ) {
        const lineBreak = text.indexOf("\n", lineStart);
        const lineEnd = lineBreak === -1 ? text.length : lineBreak;

        for (let change = changes[next]; change !== undefined; change = changes[++next]) {
            if (change.from + grown + change.insert.length > lineStart) {
                break;
            }
            grown += change.insert.length - (change.to - change.from);
        }
        const kind =
            text.slice(lineStart, lineEnd).trim() === ""
                ? null
                : joiningKindAt(after, sourceOffsetAt(after, lineStart, "after"));
        if (kind !== null) {
            const change = changes[next];
            const from = change === undefined ? lineStart + 1 : change.from + grown;
            // The line starts in new text when the change reaches back to its start.
            const inNewText = change !== undefined && from <= lineStart;
            const allNew = inNewText && lineEnd <= from + change.insert.length;
            const added = allNew && (change.insert.includes("\n") || change.to === change.from);
            // Starting in new text, the line goes on with what stood behind the change.
            const kept = inNewText ? change.to : lineStart - grown;
            const was = allNew ? change.from : kept;
            if (added || joiningKindAt(before, sourceOffsetAt(before, was, "after")) !== kind) {
                joined.push({ from: lineStart, to: lineEnd });
            }
        }
        if (lineBreak === -1) {
            break;
        }
        lineStart = lineBreak + 1;
    }
    return joined;
}

/**
 * Makes the Markdown of a field match plain text that was changed outside the
 * editor.
 *
 * `markdown` is the stored Markdown and `plainText` the text as the column
 * holds it now, both as Dataverse returns them. The returned Markdown has
 * exactly that text as its plain text, in canonical form.
 *
 * Anything thrown here other than by the limits is an error in this code. It is
 * not caught, so that it cannot pass for a text that lost its formatting.
 */
export function applyOutsideChange(
    markdown: string,
    plainText: string,
    limits: OutsideChangeLimits = {},
): OutsideChangeResult {
    const settings = { ...DEFAULT_LIMITS, ...limits };
    const work = new Work(settings);
    const stored = canonicalMarkdown(markdown);
    const target = canonicalPlainText(plainText);

    const replaced = (reason: OutsideChangeReason): OutsideChangeResult => {
        const written = writePlainText(target, (text) => work.read(text));
        if (written.projection === null && (written.readBack || work.readAnotherText)) {
            // The fully escaped text is what was read last, and it is not the
            // text. Escaping has an error then, and the result would not be
            // what the column says — whatever limit was in the way of a step
            // before this one.
            throw new Error("Plain text written as Markdown does not read back as that text.");
        }
        // Known only now that the text is written. Markdown too long to be
        // read is too long for the editor as well, whatever led here. And a
        // text that was rewritten is the new version only when no limit had
        // its part: none kept a step from being read on the way here, and
        // none kept the result from being read back.
        const reasonNow = !withinLengthLimit(written.markdown, settings.maxLength)
            ? "too-long"
            : reason === "rewritten" && work.limited
              ? "limit"
              : reason;
        return {
            markdown: written.markdown,
            plainText: target,
            outcome: "replaced",
            reason: reasonNow,
            unformatted: target === "" ? [] : [{ from: 0, to: target.length }],
            joined: [],
            projection: written.projection,
        };
    };

    // Neither is looked at when it is too long, and the two are not compared:
    // a field whose plain text is too long has no formatting, even where the
    // column holds that Markdown's own text. The text is then written as
    // Markdown that is too long to be read back as well; it is not to be kept,
    // the field is plain text from here on.
    if (!withinLengthLimit(target, settings.maxLength) || !withinLengthLimit(stored, settings.maxLength)) {
        return replaced("too-long");
    }
    if (!work.spend(stored.length)) {
        return replaced("limit");
    }
    const first = readMarkdown(stored, settings.maxLength);
    if (first.projection === null) {
        return replaced(first.failure);
    }
    const projection = first.projection;
    if (projection.text === target) {
        return {
            markdown: stored,
            plainText: target,
            outcome: "unchanged",
            reason: null,
            unformatted: [],
            joined: [],
            projection,
        };
    }

    if (!work.spend(projection.text.length + target.length)) {
        return replaced("limit");
    }
    const changes = diffText(projection.text, target);

    const done = (step: Step): OutsideChangeResult => {
        const unformatted = merged(step.unformatted);
        if (unformatted[0]?.from === 0 && unformatted[0].to === target.length) {
            // Every block gave up its formatting, one after the other.
            return replaced("rewritten");
        }
        return {
            markdown: step.state.markdown,
            plainText: target,
            outcome: unformatted.length === 0 ? "carried" : "partly",
            reason: null,
            unformatted,
            joined: joinedLines(changes, projection, step.state.projection),
            projection: step.state.projection,
        };
    };

    const atOnce = placeAll({ markdown: stored, projection }, changes, target, work);
    if (atOnce !== null) {
        return done(atOnce);
    }
    if (work.limited || changes.length > settings.maxChanges) {
        return replaced("limit");
    }

    // From the last change to the first, so the positions of the changes still
    // to come are the ones the comparison gave.
    let state: State = { markdown: stored, projection };
    let unformatted: PlainTextRange[] = [];
    for (const change of [...changes].reverse()) {
        const { text } = state.projection;
        const expected = text.slice(0, change.from) + change.insert + text.slice(change.to);

        const step = carry(state, change, expected, work);
        if (step === null) {
            return replaced("rewritten");
        }
        state = step.state;
        unformatted = [...shifted(unformatted, change), ...step.unformatted];
    }
    return done({ state, unformatted });
}
