/**
 * Pasting into the text of a link.
 *
 * Words that go into a link become words of it. Another link cannot: one inside
 * of the other is none to the parser, and where the brackets of the inner one
 * went, its words would lead to the address of the outer one. So the link that
 * is there is cut in two, each half with its address, and the other one goes
 * between them. At either end of the text of a link it goes next to it.
 *
 * What is put in place of a selection from one link to another would join what
 * is left of the two, and the first words would lead to the address of the
 * second. There the words that come in belong to the first link.
 */
import type { ChangeSet, EditorState } from "@codemirror/state";

import { MAX_TEXT_LENGTH } from "../domain/plainText";
import { fieldReading } from "./fieldState";
import { applied } from "./formatting/inline";
import { behindSigns, endOfLink, guardedLabel, inFrontOfSigns, wrappedIn } from "./formatting/wrapped";
import type { Wrapped } from "./formatting/wrapped";
import { readAs, writtenIn } from "./formatting/written";
import type { Edit, Written } from "./formatting/written";
import { plainTextOf } from "./plainStretches";
import { pastUnseen } from "./preview";

/** A state with the caret where something can be put in place of what was selected, and what led to it. */
export interface Cleared {
    readonly state: EditorState;
    readonly changes: ChangeSet;
    /** True where it may do without: a list that is pasted into a link goes below its line, and the link stays whole. */
    readonly isSpare: boolean;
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

/**
 * The state without what is selected and with the links around it cut for
 * Markdown that goes in its place, or null where nothing has to be cut.
 */
export function betweenLinks(state: EditorState, markdown: string): Cleared | null {
    const written = writtenIn(state);
    const reading = state.field(fieldReading);
    const { from, to, empty } = state.selection.main;
    // A mouse selects some of the signs around a text as well, more or less of them depending on where it began.
    const first = linkAt(written, empty ? from : pastUnseen(state, from, true));
    const last = linkAt(written, empty ? to : pastUnseen(state, to, false));
    if ((first === null && last === null) || reading.kind !== "formatted" || markdown.length > MAX_TEXT_LENGTH) {
        return null;
    }
    const copy = readAs(markdown);
    const isOne = first?.from === last?.from;
    const isApart = bringsLink(copy) || !isWords(copy);
    if (isOne && !isApart) {
        return null;
    }
    const isShown = (start: number, end: number): boolean => plainTextOf(reading.projection, start, end, state.doc.length).trim() !== "";
    const front = first !== null && isShown(first.inside.from, from) ? closing(written, first, from) : null;
    const back = last !== null && isShown(to, last.inside.to) ? opening(written, last, to) : null;
    // A link with none of its text left in front of the selection, or behind it, goes with its brackets.
    const start = first !== null && front === null ? Math.min(from, first.from) : from;
    const end = last !== null && back === null ? Math.max(to, last.to) : to;
    const inFront = front === null ? [] : [...front.guards, ...front.gone, ...(isApart ? [front.signs] : [])];
    // Words go on in the first link, and that ends behind them.
    const closes = front === null || isApart ? [] : [{ ...front.signs, from: to, to }];
    const behind = back === null ? [] : [back.signs, ...back.guards, ...back.gone];
    const { changes } = applied(written.text, [...inFront, { from: start, to: end, insert: "" }, ...closes, ...behind]);
    const caret = inFront.reduce((at, { insert, ...gone }) => at + insert.length - (gone.to - gone.from), start);
    const cleared = state.update({ changes, selection: { anchor: caret }, filter: false }).state;
    return cleared.field(fieldReading).kind === "formatted" ? { state: cleared, changes, isSpare: isOne && !isWords(copy) } : null;
}
