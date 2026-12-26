/**
 * Pasting into the text of a link.
 *
 * Words that go into a link become words of it. Another link cannot: one inside
 * of the other is none to the parser, and where the brackets of the inner one
 * went, its words would lead to the address of the outer one. So the link that
 * is there is cut in two, each half with its address, and the other one goes
 * between them. At either end of the text of a link it goes next to it.
 *
 * What is selected can end or begin in the middle of links and formatted text.
 * Put in its place, a text would join what is left of two links, or stand next
 * to signs that have lost their other half. So what is selected goes the way it
 * does for whoever types over it, and what comes with a clipboard takes the
 * place of what was typed.
 */
import type { ChangeSet, EditorState } from "@codemirror/state";

import { MAX_TEXT_LENGTH } from "../domain/plainText";
import { fieldReading } from "./fieldState";
import { applied } from "./formatting/inline";
import { behindSigns, endOfLink, guardedLabel, inFrontOfSigns, wrappedIn } from "./formatting/wrapped";
import type { Wrapped } from "./formatting/wrapped";
import { readAs, writtenIn } from "./formatting/written";
import type { Edit, Span, Written } from "./formatting/written";
import { plainTextOf } from "./plainStretches";

/** A state in which something can be put in place of what is selected, or at the caret, and what led to it. */
export interface Room {
    readonly state: EditorState;
    readonly changes: ChangeSet;
}

/**
 * The state with the caret in front of the signs of the formatted text it
 * stands at the start of, or null where there are none. To whoever writes, both
 * places are one, and formatted text cannot start with a blank.
 */
export function inFrontOfFormatting(state: EditorState): EditorState | null {
    const { from, empty } = state.selection.main;
    const place = empty ? inFrontOfSigns(writtenIn(state), from) : from;
    return place === from ? null : state.update({ selection: { anchor: place }, filter: false }).state;
}

/** The link whose text a place is in, at either end of it as well. */
function linkAt(written: Written, at: number): Wrapped | null {
    return wrappedIn(written, { from: at, to: at }).find(({ kind, inside }) => kind === "link" && inside.from <= at && at <= inside.to) ?? null;
}

/** Whether there is a link in a text, or an address a click would open. That of an image opens nothing. */
function bringsLink(written: Written): boolean {
    let isThere = false;
    written.tree.iterate({
        enter({ name }) {
            isThere = isThere || name === "URL";
            return name !== "Image";
        },
    });
    return isThere || wrappedIn(written, { from: 0, to: written.text.length }).some(({ kind }) => kind === "link");
}

/** Whether a text is words that can go on in a line. */
function isWords({ tree }: Written): boolean {
    const { firstChild } = tree.topNode;
    return firstChild?.name === "Paragraph" && firstChild.nextSibling === null;
}

/** The formatting within the text of a link that goes on over a place, from the outside in. */
function acrossIn(written: Written, link: Wrapped, at: number): readonly Wrapped[] {
    return wrappedIn(written, { from: at, to: at }).filter(({ from, to }) => link.inside.from <= from && from < at && at < to && to <= link.inside.to);
}

/** What is written to end a link or to begin one, and backslashes for the characters of its text that would do it, too. */
interface Cut {
    readonly signs: Edit;
    readonly guards: readonly Edit[];
    readonly gone: readonly Edit[];
}

/** What ends the link in front of a place, and the formatting in it. Signs that open something right there go: they are written again behind it. */
function closing(written: Written, link: Wrapped, place: number): Cut {
    const { text } = written;
    const at = inFrontOfSigns(written, place);
    const { from } = link.inside;
    const own = text.slice(from, at);
    // Signs hold on to words, not to blanks.
    const end = at - (own.length - own.trimEnd().length);
    const signs = acrossIn(written, link, at).reduce((all, { inside, to }) => text.slice(inside.to, to) + all, "");
    const label = text.slice(from, end) + signs;
    return {
        signs: { from: end, to: end, insert: signs + endOfLink(written, link, label) },
        guards: guardedLabel(label).map((guard) => ({ ...guard, from: from + guard.from, to: from + guard.to })),
        gone: at < place ? [{ from: at, to: place, insert: "" }] : [],
    };
}

/** What begins it again behind a place. */
function opening(written: Written, link: Wrapped, place: number): Cut {
    const { text } = written;
    const at = behindSigns(written, place);
    const rest = text.slice(at, link.inside.to);
    const start = at + (rest.length - rest.trimStart().length);
    const signs = acrossIn(written, link, at)
        .map(({ from, inside }) => text.slice(from, inside.from))
        .join("");
    const shift = start - signs.length;
    return {
        signs: { from: start, to: start, insert: text.slice(link.from, link.inside.from) + signs },
        guards: guardedLabel(signs + text.slice(start, link.inside.to)).map((guard) => ({ ...guard, from: shift + guard.from, to: shift + guard.to })),
        gone: place < at ? [{ from: place, to: at, insert: "" }] : [],
    };
}

/** What there is to read in a stretch of a field, without blanks and without the addresses of links. */
function wordsIn(state: EditorState, from: number, to: number): string {
    const reading = state.field(fieldReading);
    if (reading.kind !== "formatted") {
        return state.sliceDoc(from, to);
    }
    const { projection } = reading;
    const words = plainTextOf(projection, from, to, state.doc.length);
    return projection.links.reduce((rest, { target }) => rest.replace(`(${target})`, ""), words).replace(/\s/g, "");
}

/**
 * The state with the link selected of which all the text is, or the outermost
 * formatting as well, or null where there is none. It gives way as a whole, and
 * what is around it stays.
 */
function wholeOf(state: EditorState, isLinkOnly: boolean): Room | null {
    const { from, to } = state.selection.main;
    const whole = wrappedIn(writtenIn(state), { from, to }).find(
        ({ kind, inside, ...all }) =>
            (kind === "link" || !isLinkOnly) && all.from <= from && to <= all.to && wordsIn(state, inside.from, from) === "" && wordsIn(state, to, inside.to) === "",
    );
    if (whole === undefined) {
        return null;
    }
    return { state: state.update({ selection: { anchor: whole.from, head: whole.to }, filter: false }).state, changes: state.changes([]) };
}

/** Cuts the link around what is selected. That stays selected between the two halves, or goes as well. Null where there is none. */
function cutAround(state: EditorState, stays: boolean): Room | null {
    const written = writtenIn(state);
    const { from, to } = state.selection.main;
    const link = linkAt(written, from);
    if (link === null || to > link.inside.to) {
        return null;
    }
    // At an end of its text the link stays as it is, and what comes goes next to its brackets.
    const front = wordsIn(state, link.inside.from, from) === "" ? null : closing(written, link, from);
    const back = wordsIn(state, to, link.inside.to) === "" ? null : opening(written, link, to);
    const inFront = front === null ? [{ from: link.from, to: from, insert: "" }] : [...front.guards, ...front.gone, front.signs];
    const behind = back === null ? [{ from: to, to: link.to, insert: "" }] : [back.signs, ...back.guards, ...back.gone];
    const { changes } = applied(written.text, [...inFront, ...(stays ? [] : [{ from, to, insert: "" }]), ...behind]);
    const start = inFront.reduce((at, { insert, ...gone }) => at + insert.length - (gone.to - gone.from), from);
    const selection = { anchor: start, head: stays ? start + to - from : start };
    return { state: state.update({ changes, selection, filter: false }).state, changes };
}

/** A letter that is no part of a tag, an address or a box, whatever it stands next to. */
const LETTER = "ö";

/** The state with a letter typed over what is selected, and the letter selected. */
function typedOver(state: EditorState): Room {
    const typed = state.update({ ...state.replaceSelection(LETTER), userEvent: "input.type" });
    const end = typed.newSelection.main.head;
    return { state: typed.state.update({ selection: { anchor: end - LETTER.length, head: end }, filter: false }).state, changes: typed.changes };
}

/** What there is to read around what is selected. */
function wordsAround(state: EditorState): string {
    const { from, to } = state.selection.main;
    return wordsIn(state, 0, from) + wordsIn(state, to, state.doc.length);
}

/** Whether a stretch has signs in it whose other half is not. */
function hasHalves(written: Written, { from, to }: Span): boolean {
    return wrappedIn(written, { from, to }).some((wrapped) => {
        const { inside } = wrapped;
        return (from < inside.from && to > wrapped.from) !== (to > inside.to && from < wrapped.to);
    });
}

/**
 * The places for Markdown where what is selected is, in the order in which they
 * are asked. Where formatting or a link ends or begins in what is selected,
 * that goes as it does for whoever types, and nothing is left of signs that
 * lost their other half. A link around the place is cut for what cannot be in
 * one.
 */
export function roomsFor(state: EditorState, markdown: string): readonly Room[] {
    const here = { state, changes: state.changes([]) };
    const { main } = state.selection;
    if (markdown.length > MAX_TEXT_LENGTH) {
        return [here];
    }
    const isHalved = !main.empty && hasHalves(writtenIn(state), main);
    const room = isHalved ? typedOver(state) : here;
    const copy = readAs(markdown);
    const isInLine = isWords(copy);
    const isCut = !isInLine || bringsLink(copy);
    const whole = isCut ? wholeOf(room.state, true) : null;
    const cuts = isCut && whole === null ? [cutAround(room.state, true), cutAround(room.state, false)] : [whole];
    // Signs around a half can need a letter next to them, or need to have none there. Otherwise they come to light.
    const isKept = (cut: Room | null): cut is Room => cut !== null && wordsAround(cut.state) === wordsAround(room.state);
    const rooms = cuts.filter(isKept);
    // A list that is pasted into a link goes below its line, and the link stays whole.
    const isSpare = whole === null && !isHalved && !isInLine;
    // Words that are formatted in part cannot always be in formatted text. They can be there instead of it.
    const instead = wholeOf(room.state, false);
    const all = [...(rooms.length === 0 || isSpare ? [room] : []), ...rooms, ...(instead === null ? [] : [instead])];
    return all.map((one) => (one === room ? room : { state: one.state, changes: room.changes.compose(one.changes) }));
}

/**
 * Markdown without the formatting around all of it that the place it goes to
 * has as well: what is bold and goes into bold text is bold there. Written
 * twice, the signs would end the bold text instead. It goes from within a link
 * as well, which stays.
 */
export function bareFor(state: EditorState, markdown: string): string {
    const { from, to } = state.selection.main;
    const around = wrappedIn(writtenIn(state), { from, to }).filter(({ kind, inside }) => kind !== "link" && inside.from <= from && to <= inside.to);
    const kinds = new Set(around.map(({ kind }) => kind));
    if (kinds.size === 0) {
        return markdown;
    }
    let rest: Span = { from: 0, to: markdown.length };
    let [before, after] = ["", ""];
    for (const wrapped of wrappedIn(readAs(markdown), rest)) {
        const { kind, inside } = wrapped;
        if (wrapped.from !== rest.from || wrapped.to !== rest.to) {
            break;
        }
        if (!kinds.has(kind)) {
            before += markdown.slice(rest.from, inside.from);
            after = markdown.slice(inside.to, rest.to) + after;
        }
        rest = inside;
    }
    return before + markdown.slice(rest.from, rest.to) + after;
}
