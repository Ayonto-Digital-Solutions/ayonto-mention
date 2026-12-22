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
 *      capitals of a heading — the blocks it touches give up their formatting
 *      and take the new text as it is. If that is not enough, so do the blocks
 *      around them.
 *   3. Where even that does not give the right text, the whole document does.
 *
 * Footnotes get a step of their own between 1 and 2. Their list is the one part
 * of the plain text that stands somewhere else than its Markdown, so a line
 * added behind it has no place to go. The footnotes then become ordinary text —
 * the numbers in the text, the list at the end — and everything else keeps its
 * formatting.
 *
 * The result says which of these happened and where, so the editor can tell the
 * person that formatting was lost and not only that the text changed.
 *
 * This runs when a record opens, on whatever the two columns hold, so it must
 * come to an end on anything: step 1 costs little more than reading the Markdown
 * once however many places changed, the steps after it have a fixed allowance
 * of work and of time, and Markdown that cannot be read at all gives way to the
 * plain text.
 *
 * New text is taken as text. A line somebody adds that starts with "•" is a line
 * starting with that character, not a new list item: the plain text does not
 * say which of the two was meant, and reading markup into text nobody formatted
 * would be guessing. The one sign that is read back is the box of a task, where
 * ticking it has only one meaning.
 */
import { canonicalPlainText, plainOffsetAt, projectMarkdown, segmentIndexAt, sourceOffsetAt } from "./plainText";
import type { PlainTextProjection, PlainTextSegment } from "./plainText";
import { escapePlainText, plainTextToMarkdown } from "./plainTextEscape";
import { diffText } from "./textDiff";
import type { TextChange } from "./textDiff";

/**
 * `unchanged`: the plain text is the Markdown's own; nothing was done.
 * `carried`:   every change was made in the Markdown, all formatting kept.
 * `partly`:    some of the text took the plain text as it is; see `unformatted`.
 * `replaced`:  the whole document took the plain text as it is.
 */
export type OutsideChangeOutcome = "unchanged" | "carried" | "partly" | "replaced";

/** A stretch of the resulting plain text. */
export interface PlainTextRange {
    readonly from: number;
    readonly to: number;
}

export interface OutsideChangeResult {
    /** The Markdown whose plain text is `plainText`. */
    readonly markdown: string;
    /** The given plain text in its canonical form. */
    readonly plainText: string;
    readonly outcome: OutsideChangeOutcome;
    /** Where formatting was given up, as stretches of `plainText`, in order. */
    readonly unformatted: readonly PlainTextRange[];
}

/**
 * More separate changes than this are not placed one by one. A text changed in
 * that many places that cannot be placed in one go was rewritten rather than
 * edited.
 */
const MAX_CHANGES = 64;

/**
 * How much Markdown may be read again, in characters, while changes are placed
 * one by one. Every attempt is checked by deriving the plain text anew; this
 * keeps a large field with an awkward change from holding up the form. When it
 * is used up, the whole document takes the plain text.
 */
const MAX_WORK = 1_500_000;

/**
 * How long, in milliseconds, changes may be placed one by one. The allowance
 * above assumes that reading Markdown takes time in proportion to its length.
 * Markdown built to be slow to read breaks that assumption; this holds anyway.
 */
const MAX_MILLISECONDS = 3_000;

const TASK_OPEN = "☐";
const TASK_DONE = "☑";
const TASK_BOX = /\[[ xX]\]/;
const CHARACTER_REFERENCE = /^&[#\w]+;$/;
const FOOTNOTE_REFERENCE = /^\[\^[^\]]+\]$/;
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD_CHARACTER = new RegExp("[\\p{L}\\p{N}]", "u");
const LINE_PREFIX = /^[ \t>]*$/;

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
 * The plain text of a Markdown text, or null if it cannot be derived.
 *
 * Every text is meant to have one. Should one not — the parser giving up on
 * something nobody foresaw — then that is an attempt that failed, or Markdown
 * not worth keeping, and never a record that cannot be opened.
 */
function tryProject(markdown: string): PlainTextProjection | null {
    try {
        return projectMarkdown(markdown);
    } catch {
        return null;
    }
}

/** Derives plain text for the attempts, and stops doing so when the work or the time allowed is used up. */
class Work {
    private left = MAX_WORK;
    private readonly until = Date.now() + MAX_MILLISECONDS;

    public project(markdown: string): PlainTextProjection | null {
        this.left -= markdown.length + 1;
        return this.left < 0 || Date.now() > this.until ? null : tryProject(markdown);
    }

    /** The state a Markdown text gives, if its plain text is the expected one. */
    public check(markdown: string, expected: string): State | null {
        const projection = this.project(markdown);
        return projection?.text === expected ? { markdown, projection } : null;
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
    return source === "" || (ASCII_PUNCTUATION.test(source) && !CHARACTER_REFERENCE.test(source));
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
 * Makes all changes at once, each at its most likely place, and checks the
 * outcome a single time.
 *
 * This is what nearly every outside change comes down to, however many places
 * it touches: a word replaced throughout a long text is one pass, not one per
 * place. When the outcome is not the expected text, nothing is kept and the
 * changes are placed one by one.
 */
function placeAll(state: State, changes: readonly TextChange[], expected: string): Step | null {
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
    const projection = tryProject(markdown);
    return projection?.text === expected ? { state: { markdown, projection }, unformatted } : null;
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
            const next = work.check(state.markdown.slice(0, from) + insert + state.markdown.slice(to), expected);
            if (next !== null) {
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

    const written = plainTextToMarkdown(expected.slice(range.from, range.to));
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
            FOOTNOTE_REFERENCE.test(markdown.slice(segment.sourceFrom, segment.sourceTo))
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

    const next = work.check(body + plainTextToMarkdown(list), text);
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

    const plain = footnotesAsText(state, work);
    if (plain === null) {
        return null;
    }
    const then = place(plain.state, change, expected, work) ?? unformat(plain.state, change, expected, work);
    return then === null
        ? null
        : { state: then.state, unformatted: [...shifted(plain.unformatted, change), ...then.unformatted] };
}

/**
 * Makes the Markdown of a field match plain text that was changed outside the
 * editor.
 *
 * `plainText` is the text as the column holds it now. The returned Markdown has
 * exactly that text as its plain text, in canonical form.
 */
export function applyOutsideChange(markdown: string, plainText: string): OutsideChangeResult {
    const target = canonicalPlainText(plainText);
    const replaced = (): OutsideChangeResult => ({
        markdown: plainTextToMarkdown(target),
        plainText: target,
        outcome: "replaced",
        unformatted: target === "" ? [] : [{ from: 0, to: target.length }],
    });

    const projection = tryProject(markdown);
    if (projection === null) {
        return replaced();
    }
    if (projection.text === target) {
        return { markdown, plainText: target, outcome: "unchanged", unformatted: [] };
    }

    const done = (step: Step): OutsideChangeResult => {
        const unformatted = merged(step.unformatted);
        if (unformatted[0]?.from === 0 && unformatted[0].to === target.length) {
            // Every block gave up its formatting, one after the other.
            return replaced();
        }
        return {
            markdown: step.state.markdown,
            plainText: target,
            outcome: unformatted.length === 0 ? "carried" : "partly",
            unformatted,
        };
    };

    const changes = diffText(projection.text, target);
    const atOnce = placeAll({ markdown, projection }, changes, target);
    if (atOnce !== null) {
        return done(atOnce);
    }
    if (changes.length > MAX_CHANGES) {
        return replaced();
    }

    // From the last change to the first, so the positions of the changes still
    // to come are the ones the comparison gave.
    const work = new Work();
    let state: State = { markdown, projection };
    let unformatted: PlainTextRange[] = [];
    for (const change of [...changes].reverse()) {
        const { text } = state.projection;
        const expected = text.slice(0, change.from) + change.insert + text.slice(change.to);

        const step = carry(state, change, expected, work);
        if (step === null) {
            return replaced();
        }
        state = step.state;
        unformatted = [...shifted(unformatted, change), ...step.unformatted];
    }
    return done({ state, unformatted });
}
