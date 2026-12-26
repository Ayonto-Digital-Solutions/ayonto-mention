/**
 * Pasting.
 *
 * Plain text is pasted as it would be typed, by the editor's own means. HTML —
 * what Word, a browser or a mail program puts on the clipboard — is turned
 * into Markdown by `readPaste`, and nothing here looks into it. Where that says
 * why there is no Markdown, and where the field would be too long with it, the
 * clipboard's plain text is pasted instead, and a notice says so. A clipboard
 * without plain text has the text its HTML shows. Nothing is ever pasted as
 * HTML.
 *
 * Markdown made from a clipboard is a document of its own. Put into the middle
 * of another it has to stay what it is: a heading needs a line to itself, and
 * a link behind an exclamation mark would be a picture. So it is placed, and
 * the placing is checked against the parser: where the pasted stretch reads in
 * its place as it reads alone, and what is around it reads as it did before, it
 * is taken. A list goes into a list of its kind (see `listPaste.ts`). Inside
 * code nothing is formatted, and the clipboard's plain text goes in as it is.
 *
 * What was copied from an editor brings its Markdown along (see `clipboard.ts`).
 * It goes in as it is written, unless markup would show that way that was none
 * where it came from; then it is placed like Markdown made from HTML. So is a
 * list, code or any other block behind the mark of an entry without text: as it
 * is written, only its first line would belong to that entry. Paragraphs that
 * go into an entry get its indent, for the same reason. Where a copy
 * stays formatted neither way, and where the field would lose its formatting
 * with it, its plain text goes in. That type can come from anywhere, so nothing
 * is taken on its word: length, depth and addresses are looked at as with text
 * that is typed.
 *
 * Whichever way formatting goes in, the result is looked at once more, and by
 * the same rule: the text around it is all there, and is what it was. Behind
 * the mark of an entry that was just begun, "what it was" is what a word typed
 * there would make of it.
 */
import { syntaxTree } from "@codemirror/language";
import { Text, Transaction } from "@codemirror/state";
import type { ChangeSet, EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Tree } from "@lezer/common";

import { pasteToText, readPaste } from "../domain/pasteToMarkdown";
import type { PasteFailure, PasteReading } from "../domain/pasteToMarkdown";
import { MAX_TEXT_LENGTH } from "../domain/plainText";
import { IMAGE_SCHEME } from "../domain/urlPolicy";
import { MARKDOWN_TYPE, isLineCopy, takeDragged } from "./clipboard";
import { readField } from "./content";
import { bringsFormatting, editorNotice, fieldReader, fieldReading, isSettled } from "./fieldState";
import type { EditorNotice } from "./fieldState";
import { textWithImages } from "./images/textWithImages";
import { markdownLanguage } from "./language";
import { hasFormat } from "./formatting/inline";
import { kindsAtCaret, settledOn, takenOut } from "./formatting/typing";
import { withLinesSelected } from "./formatting/unseen";
import { readAs } from "./formatting/written";
import { bareFor, inFrontOfFormatting, roomsFor } from "./linkPaste";
import type { Room } from "./linkPaste";
import { countOn, heldByEntry, isBehindMark, placedInEntry, placedInList } from "./listPaste";
import type { Placed } from "./listPaste";
import { isLocked } from "./lock";
import { insideText, isList, joinsNothing, keepsSurroundings, keepsText, maskedStart, startsText } from "./surroundings";
import type { Masked, Stretch } from "./surroundings";
import { insideCode } from "./treeReading";

/**
 * What the parser makes of a stretch of a document: every node in it, by name
 * and place.
 *
 * What is around the stretch is not of it. Words pasted into a line are a
 * paragraph alone and part of one in their place. A list at either end of the
 * stretch may go on beyond it, joined with one that was there already; its
 * entries are what has to stay, and they are compared, each with the one it
 * follows: two that were in one list have to be in one list.
 */
function shape(tree: Tree, from: number, to: number, inline: boolean): string {
    const nodes: string[] = [];
    tree.iterate({
        from,
        to,
        enter(ref) {
            const { name, node } = ref;
            const inside = from <= ref.from && ref.to <= to;
            const paragraph = inline && name === "Paragraph" && ref.from === from && ref.to === to;
            const outermost = node.parent === null || node.parent.from < from || node.parent.to > to || node.parent.name === "Document";
            const list = isList(name) && outermost && (ref.from === from || ref.to === to);
            if (inside && name !== "Document" && !paragraph && !list) {
                const previous = name === "ListItem" ? (node.prevSibling?.from ?? -1) : -1;
                const follows = previous < from ? "" : ` behind ${(previous - from).toString()}`;
                nodes.push(`${name} ${(ref.from - from).toString()} ${(ref.to - from).toString()}${follows}`);
            }
        },
    });
    return nodes.join("\n");
}

/** What to put in front of and behind a block so that it stands on lines of its own. */
function ownLines(state: EditorState, from: number, to: number): readonly [string, string] {
    const { doc } = state;
    const blank = (text: string): boolean => text.trim() === "";
    const first = doc.lineAt(from);
    const last = doc.lineAt(to);
    let before = "";
    if (!blank(doc.sliceString(first.from, from))) {
        before = "\n\n";
    } else if (first.number > 1 && !blank(doc.line(first.number - 1).text)) {
        before = "\n";
    }
    let after = "";
    if (!blank(doc.sliceString(to, last.to))) {
        after = "\n\n";
    } else if (last.number < doc.lines && !blank(doc.line(last.number + 1).text)) {
        after = "\n";
    }
    return [before, after];
}

function parse(text: string | Text): Tree {
    return markdownLanguage.parser.parse(text.toString());
}

const NOTHING: Masked = { length: 0, text: "" };

/**
 * The change that puts Markdown made from a clipboard in place of the
 * selection; null when no placing keeps it, and what is around it, what they
 * are, and "too-long" when the field would be longer with it than a formatted
 * field may be. `original` is the tree of the document as it is. `behindMark`
 * has it start behind the mark of an entry without text, whatever it is: that
 * mark would be left alone on its line otherwise.
 */
function placed(state: EditorState, markdown: string, original: Tree, behindMark: boolean): Placed | "too-long" | null {
    const { doc } = state;
    const alone = parse(markdown);
    const inList = placedInList(state, { markdown, tree: alone }, original);
    if (inList !== "elsewhere") {
        return inList;
    }

    const { from, to } = state.selection.main;
    const blocks = alone.topNode.firstChild;
    const inline = blocks?.name === "Paragraph" && blocks.nextSibling === null;
    const wanted = shape(alone, 0, markdown.length, inline);

    const spaced = (text: string): string => (text === "" || /\s/.test(text) ? "" : " ");
    const [above, below] = ownLines(state, from, to);
    // Text behind the selection that comes to stand at the start of a line has to stay text.
    const rest = below === "\n\n" && insideText(original, to) ? maskedStart(doc.sliceString(to, doc.lineAt(to).to)) : null;

    const place = (before: string, after: string, masked: Masked): Placed | "too-long" | null => {
        const start = from + before.length;
        const end = start + markdown.length;
        const replaced = { from, to: to + masked.length };
        const changes = state.changes({ ...replaced, insert: Text.of((before + markdown + after + masked.text).split("\n")) });
        if (changes.newLength > MAX_TEXT_LENGTH) {
            // Not parsed at that length, so there is nothing to hold it against.
            return "too-long";
        }
        const text = changes.apply(doc);
        const tree = parse(text);
        const behind = end + after.length;
        if (
            shape(tree, start, end, inline) !== wanted ||
            !keepsSurroundings(original, replaced, tree, { from, to: behind + masked.text.length }) ||
            (rest !== null && after === below && !startsText(tree, behind))
        ) {
            return null;
        }
        // A numbered list at either end may have joined one that was there.
        const ends = new Set([alone.topNode.firstChild, alone.topNode.lastChild].map((block) => start + (block?.from ?? 0)));
        const counted = countOn(text, tree, [...ends]);
        return { changes: changes.compose(counted.numbers), caret: counted.numbers.mapPos(end, -1), tree: counted.tree };
    };

    const ways: (() => Placed | "too-long" | null)[] = [
        ...(inline || behindMark ? [() => place("", "", NOTHING)] : []),
        ...(inline ? [() => place(spaced(doc.sliceString(from - 1, from)), spaced(doc.sliceString(to, to + 1)), NOTHING)] : []),
        ...(behindMark && !inline ? [() => placedInEntry(state, { markdown, tree: alone }, original)] : []),
        () => place(above, below, NOTHING),
        ...(rest === null ? [] : [() => place(above, below, rest)]),
    ];
    let tooLong = false;
    for (const way of ways) {
        const found = way();
        if (found === "too-long") {
            tooLong = true;
        } else if (found !== null) {
            return found;
        }
    }
    return tooLong ? "too-long" : null;
}

/** A change that may be made, and the plain text of the field with it. */
interface Checked extends Placed {
    readonly plainText: string;
}

/**
 * Looks at what a change makes of the field, whichever way it was found. With
 * it the field has to keep its formatting: the Markdown just pasted would stand
 * there as text otherwise. And whatever was done to make room for it, no word
 * that was there may be gone, or be something it was not.
 */
function checked(state: EditorState, original: Tree, place: Placed): Checked | EditorNotice {
    const text = place.changes.apply(state.doc).toString();
    const before = state.field(fieldReading);
    const after = state.facet(fieldReader)(text, null);
    if (after.kind === "plain") {
        return after.reason === "too-long" ? "paste-over-limit" : "paste-failed";
    }
    const kept =
        before.kind === "formatted" &&
        keepsText(before.projection, state.selection.main, after.plainText) &&
        joinsNothing({ text: state.doc.toString(), tree: original }, { text, tree: place.tree }, place.changes);
    return kept ? { ...place, plainText: after.plainText } : "paste-failed";
}

/** The change that pastes Markdown in place of the selection, or the notice that says why there is none. */
function placement(state: EditorState, markdown: string, behindMark: boolean, known: Tree | null = null): Checked | EditorNotice {
    // Markdown can be many times the size of the HTML it was made from. What
    // is longer than a field may be on its own is not looked at any further.
    if (markdown.length > MAX_TEXT_LENGTH) {
        return "paste-over-limit";
    }
    const original = known ?? parse(state.doc);
    const place = placed(state, markdown, original, behindMark);
    if (place === null || place === "too-long") {
        // Nowhere here does it stay what it is, or the field has no room for it.
        return place === null ? "paste-failed" : "paste-over-limit";
    }
    return checked(state, original, place);
}

/** The change that puts Markdown in place of a stretch as it is written, or the notice that says why it may not be made. */
function asWritten(state: EditorState, markdown: string, original: Tree, { from, to }: Stretch, rest: Masked): Checked | EditorNotice {
    const replaced = { from, to: to + rest.length };
    const insert = markdown + rest.text;
    const changes = state.changes({ ...replaced, insert: Text.of(insert.split("\n")) });
    if (changes.newLength > MAX_TEXT_LENGTH) {
        return "paste-over-limit";
    }
    const tree = parse(changes.apply(state.doc));
    return keepsSurroundings(original, replaced, tree, { from, to: from + insert.length }, true)
        ? checked(state, original, { changes, caret: from + markdown.length, tree })
        : "paste-failed";
}

/** The mark of an entry at the end of what stands in front of a caret, and the blanks behind it. */
const ENTRY_MARK = /(?:^|[\s>])([-+*]|\d{1,9}[.)])[ \t]+$/;

/**
 * The state with a word in place of the selection, where it takes a word for an
 * entry to be one; null everywhere else.
 *
 * An entry without text cannot follow a paragraph. As long as nothing is typed
 * behind it, "- " below a line makes a heading of that line, and "1. " or "* "
 * is text that goes on in it. Nobody who types a mark and pastes means either.
 * The same goes for an entry whose text is selected together with those below
 * it. "* * * " is a line across the page, and stays one.
 */
function asEntry(state: EditorState): { readonly state: EditorState; readonly word: ChangeSet } | null {
    const { from, to } = state.selection.main;
    const { doc } = state;
    const found = ENTRY_MARK.exec(doc.sliceString(doc.lineAt(from).from, from));
    if (found === null || doc.sliceString(to, doc.lineAt(to).to).trim() !== "") {
        return null;
    }
    const mark = from - found[0].length + found[0].indexOf(found[1] ?? "");
    const at = (text: Text): string => parse(text).resolveInner(mark, 1).name;
    const now = at(doc);
    if (now === "HorizontalRule" || (now === "ListMark" && to <= doc.lineAt(from).to)) {
        return null;
    }
    const typed = state.update({ changes: { from, to, insert: "x" }, selection: { anchor: from, head: from + 1 }, filter: false });
    return at(typed.newDoc) === "ListMark" ? { state: typed.state, word: typed.changes } : null;
}

/** Finds the place for a paste in a state, or, where an entry was just begun, in the one a word would make of it. */
function inPlace(state: EditorState, find: (state: EditorState, begun: boolean) => Checked | EditorNotice): Checked | EditorNotice {
    const entry = asEntry(state);
    if (entry === null) {
        return find(state, false);
    }
    const place = find(entry.state, true);
    return typeof place === "string" ? place : { ...place, changes: entry.word.compose(place.changes) };
}

/** The same, for whatever comes from a clipboard: what fails on it is no reason to paste nothing. */
function safely<T>(attempt: () => T): T | "paste-failed" {
    try {
        return attempt();
    } catch {
        return "paste-failed";
    }
}

/**
 * Pastes text as it is. Without any the paste comes to nothing, and that is
 * said: whoever pressed the keys is waiting for something to appear.
 */
function insert(view: EditorView, text: string, notice: EditorNotice | null): void {
    view.dispatch(pasted(view.state, text, notice));
}

function pasted(state: EditorState, text: string, notice: EditorNotice | null): TransactionSpec {
    const told = text === "" ? "paste-failed" : notice;
    return {
        ...(text === "" ? {} : state.replaceSelection(text)),
        effects: told === null ? [] : [editorNotice.of(told)],
        userEvent: "input.paste",
        scrollIntoView: true,
    };
}

/** The change for what was placed, and what there is to say about it. */
function put(place: Placed, notice: EditorNotice | null = null): TransactionSpec {
    return {
        changes: place.changes,
        selection: { anchor: place.caret },
        effects: notice === null ? [] : [editorNotice.of(notice)],
        annotations: bringsFormatting.of(true),
        userEvent: "input.paste",
        scrollIntoView: true,
    };
}

/** Several changes as one: what made room for a text, and the text that was put there. Each was looked at by itself. */
function inOne(first: ChangeSet, second: Transaction): TransactionSpec {
    const userEvent = second.annotation(Transaction.userEvent);
    return {
        changes: first.compose(second.changes),
        selection: second.newSelection,
        effects: second.effects,
        annotations: isSettled.of(true),
        scrollIntoView: true,
        ...(userEvent === undefined ? {} : { userEvent }),
    };
}

/** Where Markdown goes in and how, or the notice that says why it goes in as text. */
interface Found extends Room {
    readonly place: Checked | EditorNotice;
}

/**
 * Finds the place for Markdown: where the selection is, with room made for it
 * where it needs some, or in front of formatted text the caret is at the start
 * of. Where a line is selected together with its line break, and the signs of
 * the next one cannot do without that, it is the text of the line. With
 * `above`, for a line that goes above the one the caret is in, there is only
 * the first.
 */
function found(state: EditorState, markdown: string, find: (state: EditorState, markdown: string) => Checked | EditorNotice, above = false): Found {
    const here: Room = { state, changes: state.changes([]) };
    const rooms = above ? [here] : safely(() => roomsFor(state, markdown));
    const sites = typeof rooms === "string" ? [here] : rooms;
    const main = sites[0] ?? here;
    const front = above || main.state !== state ? null : inFrontOfFormatting(state);
    const line = above ? null : withLinesSelected(state);
    const inLine = line === null ? [] : safely(() => roomsFor(line, markdown));
    const others = [...(front === null ? [] : [{ ...here, state: front }]), ...(typeof inLine === "string" ? [] : inLine)];
    let notice: EditorNotice = "paste-failed";
    for (const site of [...sites, ...others]) {
        const place = markdown.length > MAX_TEXT_LENGTH ? "paste-over-limit" : safely(() => find(site.state, bareFor(site.state, markdown)));
        if (typeof place !== "string") {
            return { ...site, place };
        }
        notice = place;
    }
    return { ...main, place: notice };
}

/** Pastes at such a place, in one step with what made room for it. */
function pasteAt(view: EditorView, { state, changes }: Room, spec: TransactionSpec): void {
    view.dispatch(changes.empty ? spec : inOne(changes, spec instanceof Transaction ? spec : settledOn(state, spec)));
}

/**
 * Text for such a place. An address at the end of it would go on in what is
 * right behind it: a word, an image or a link. A field that is full keeps its
 * formatting: where the text is too long with the addresses in it, it goes in
 * as it was `copied`.
 */
function wordsFor({ state }: Room, words: string, copied = words): string {
    const { from, to } = state.selection.main;
    const text = state.doc.length - (to - from) + words.length > MAX_TEXT_LENGTH ? copied : words;
    return /:\/\/\S*$/.test(text) && /^\S/.test(state.sliceDoc(to, to + 1)) ? `${text} ` : text;
}

/**
 * What is said when HTML was not converted. How far it was from being converted
 * is nothing the user can do anything about: there was too much of it, or it
 * could not be read.
 */
const NOT_CONVERTED: Readonly<Record<PasteFailure, EditorNotice>> = {
    "too-long": "paste-too-large",
    "too-many-elements": "paste-too-large",
    "too-many-nodes": "paste-too-large",
    unreadable: "paste-failed",
};

/** The text that pasted HTML shows, or none where that cannot be had within the limits. */
function textOf({ markdown }: PasteReading): string {
    if (markdown === null || markdown.length > MAX_TEXT_LENGTH) {
        return "";
    }
    const reading = readField(markdown, null);
    return reading.kind === "formatted" ? reading.plainText : "";
}

/** The signs Markdown is written with. */
const MARKUP = /[!-/:-@[-`{-~]/;

/**
 * True when a plain text has no more signs of markup than there were and than
 * came in: nothing shows as asterisks that was formatting where it came from.
 */
function showsNoMarkup(before: string, text: string, after: string): boolean {
    const counts = new Map<string, number>();
    for (const character of before + text) {
        counts.set(character, (counts.get(character) ?? 0) + 1);
    }
    for (const character of after) {
        const left = (counts.get(character) ?? 0) - 1;
        if (left < 0 && MARKUP.test(character)) {
            return false;
        }
        counts.set(character, left);
    }
    return true;
}

/**
 * The addresses of the links in what is copied, as its text has them. Whoever
 * selects the text of a link up to its last letter sees no more of it, and has
 * the link all the same.
 */
function addressesIn(markdown: string): string {
    const reading = readField(markdown, null);
    return reading.kind === "formatted" ? reading.projection.links.map(({ target }) => `(${target})`).join("") : "";
}

/** What was copied from an editor. */
interface Carried {
    readonly markdown: string;
    /** Its plain text. */
    readonly text: string;
    /** True for a line nobody had selected. It goes above the line it is pasted in. */
    readonly line: boolean;
}

/** The text of a copy for where its formatting cannot go, with the addresses of its links: nothing else is left of them there. */
function wordsOf({ markdown, text }: Carried): string {
    const addresses = addressesIn(markdown);
    const written = addresses === "" ? text : readField(markdown, null).plainText;
    return showsNoMarkup("", text + addresses, written) ? written : text;
}

/** What came with a clipboard or a drag from an editor, or null when nothing did. */
function carriedBy(data: DataTransfer): Carried | null {
    const markdown = data.getData(MARKDOWN_TYPE);
    if (markdown === "") {
        return null;
    }
    // A foreign page can write this type too. It counts for no more than any other text.
    const written = markdown.replace(/\r\n?/g, "\n");
    const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
    const read = (): string => (written.length > MAX_TEXT_LENGTH ? "" : readField(written, null).plainText);
    return { markdown: written, text: text === "" ? read() : text, line: isLineCopy(markdown) };
}

/**
 * The change that puts what was copied from an editor in place of the
 * selection: as it is written, or on lines of its own, whichever keeps it the
 * formatting it was. Otherwise the notice that says why it is pasted as text.
 */
function placedCopy(state: EditorState, carried: Carried): Checked | EditorNotice {
    const { markdown } = carried;
    const text = carried.text + addressesIn(markdown);
    const { from, empty } = state.selection.main;
    if (carried.line && empty) {
        const { doc } = state;
        const original = parse(doc);
        // Above the line the caret is in, which takes the caret along.
        const start = doc.lineAt(from).from;
        const above = state.update({ selection: { anchor: start }, filter: false }).state;
        const place = shown(state, text, [
            () => asWritten(above, `${markdown}\n`, original, { from: start, to: start }, NOTHING),
            () => placement(above, withoutOuterBreaks(markdown), false, original),
        ]);
        return typeof place === "string" ? place : { ...place, caret: place.changes.mapPos(from, 1) };
    }
    return inPlace(state, (there, begun) => placedStretch(there, markdown, text, begun));
}

/** The same, for what was selected when it was copied. */
function placedStretch(state: EditorState, markdown: string, text: string, begun: boolean): Checked | EditorNotice {
    const { from, to } = state.selection.main;
    const { doc } = state;
    const original = parse(doc);
    if (isBehindMark(state, original, from, to) && startsBlock(markdown)) {
        return shown(state, text, [() => placement(state, withoutOuterBreaks(markdown), true, original)]);
    }
    // Behind a line break the rest of the line starts one. What was text in the middle of a line stays text there.
    const rest = doc.sliceString(to, doc.lineAt(to).to);
    const starts = /\n[ \t]*$/.test(markdown) && rest.trim() !== "" && insideText(original, to);
    // Several paragraphs in the text of an entry stay in that entry. The indent
    // makes them longer: where only that is too long, they go in without it.
    const held = heldByEntry(state, original, { markdown, tree: parse(markdown) });
    const inEntry = held === null ? null : shown(state, text, [() => asWritten(state, held, original, { from, to }, NOTHING)]);
    if (inEntry !== null && typeof inEntry !== "string") {
        return inEntry;
    }
    return shown(state, text, [
        () => asWritten(state, markdown, original, { from, to }, NOTHING),
        ...(starts ? [() => asWritten(state, markdown, original, { from, to }, maskedStart(rest))] : []),
        () => placement(state, withoutOuterBreaks(markdown), begun, original),
    ]);
}

/** True for Markdown that starts with a list, code, a table or any other block that is more than words. */
function startsBlock(markdown: string): boolean {
    const first = parse(withoutOuterBreaks(markdown)).topNode.firstChild;
    return first !== null && first.name !== "Paragraph";
}

/** A text without the line breaks at both ends of it. What is given lines of its own needs none. */
function withoutOuterBreaks(text: string): string {
    let [from, to] = [0, text.length];
    while (from < to && text.charAt(from) === "\n") {
        from++;
    }
    while (to > from && text.charAt(to - 1) === "\n") {
        to--;
    }
    return text.slice(from, to);
}

/** What stands behind the number of an entry. One that is cut in two has a number more. */
const NUMBERED = ".)";

/** The first of several ways to paste that shows no more markup than there was, here and where the text came from. */
function shown(state: EditorState, text: string, ways: readonly (() => Checked | EditorNotice)[]): Checked | EditorNotice {
    let notice: EditorNotice = "paste-failed";
    for (const way of ways) {
        const place = way();
        if (typeof place !== "string") {
            if (showsNoMarkup(state.field(fieldReading).plainText, text + NUMBERED, place.plainText)) {
                return place;
            }
        } else if (place === "paste-over-limit") {
            // It gets no shorter in any other way.
            return place;
        } else {
            notice = place;
        }
    }
    return notice;
}

/** The text of a copy with its images still being some, or null where it has none. */
function textWith({ markdown, text }: Carried): string | null {
    try {
        return markdown.length > MAX_TEXT_LENGTH ? null : textWithImages(markdown, text);
    } catch {
        return null;
    }
}

/** The change that puts such a text in place of the selection, or null where it would not stay what it is. */
function placedText(state: EditorState, written: string, { text }: Carried): Checked | null {
    const place = safely(() =>
        inPlace(state, (there) =>
            shown(there, text, [() => asWritten(there, written, parse(there.doc), there.selection.main, NOTHING)]),
        ),
    );
    return typeof place === "string" ? null : place;
}

/**
 * What putting such a text in like any other does: what stands around it is
 * kept whole then as it is for whoever types. Null where an image would show
 * as it is written, as it does in an address.
 */
function typedText(state: EditorState, make: () => Transaction): Transaction | null {
    try {
        const transaction = make();
        const { kind, plainText } = transaction.state.field(fieldReading);
        const shownIn = (column: string): number => column.split(`${IMAGE_SCHEME}:`).length;
        return kind === "formatted" && shownIn(plainText) <= shownIn(state.field(fieldReading).plainText) ? transaction : null;
    } catch {
        return null;
    }
}

/** Whether a drag moves what is dragged. It is copied with the key the system has for that. */
function moves(event: DragEvent): boolean {
    return window.navigator.platform.includes("Mac") ? !event.altKey : !event.ctrlKey;
}

/**
 * Drops what came from an editor at a position. What is moved goes first, and
 * is put into what is left, as if it had been pasted there: signs that are
 * written again where it was, and those it brings along, are no part of each
 * other, also where it lands right next to them.
 */
function dropped(state: EditorState, carried: Carried, at: number, moved: Stretch | null): TransactionSpec {
    const lifted = moved === null ? state.changes([]) : takenOut(state, moved);
    const rest = state.update({ changes: lifted, selection: { anchor: lifted.mapPos(at) }, filter: false }).state;
    const site = found(rest, carried.markdown, (there, markdown) => placedCopy(there, { ...carried, markdown, line: false }));
    const { place, state: into, changes: room } = site;
    const { from: start, to: end } = into.selection.main;
    const first = lifted.compose(room);
    const land = (changes: ChangeSet, formats: boolean): Transaction =>
        settledOn(into, {
            changes,
            selection: { anchor: changes.mapPos(start, -1), head: changes.mapPos(end, 1) },
            annotations: formats ? bringsFormatting.of(true) : [],
            userEvent: moved === null ? "input.drop" : "move.drop",
        });
    if (typeof place !== "string") {
        return inOne(first, land(place.changes, true));
    }
    const asText = (words: string): Transaction => land(into.changes({ from: start, to: end, insert: Text.of(words.split("\n")) }), false);
    const text = wordsFor(site, wordsOf(carried), carried.text);
    const withoutFormatting = (): Transaction => {
        const written = textWith({ ...carried, text });
        if (written === null) {
            return asText(text);
        }
        const placed = placedText(into, written, { ...carried, text });
        return placed === null ? (typedText(into, () => asText(written)) ?? asText(text)) : land(placed.changes, true);
    };
    const spec = inOne(first, withoutFormatting());
    return { ...spec, effects: [spec.effects ?? [], editorNotice.of(place)].flat() };
}

/** Takes a drop that carries Markdown from an editor. Any other is the editor's own to take in, as text. */
function drop(event: DragEvent, view: EditorView): boolean {
    if (event.dataTransfer === null) {
        return false;
    }
    const dragged = takeDragged(view, event.dataTransfer);
    const carried = carriedBy(event.dataTransfer);
    const { state } = view;
    if (carried === null || isLocked(state) || state.field(fieldReading).kind !== "formatted") {
        return false;
    }
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
    const moved = moves(event) ? dragged : null;
    if (moved !== null && moved.from <= at && at <= moved.to) {
        // Back where it came from, code and all.
        event.preventDefault();
        return true;
    }
    if (insideCode(syntaxTree(state), at, at)) {
        return false;
    }
    event.preventDefault();
    const drops = safely(() => dropped(state, carried, at, moved));
    view.focus();
    view.dispatch(
        drops === "paste-failed"
            ? {
                  changes: { from: at, insert: Text.of(carried.text.split("\n")) },
                  effects: editorNotice.of(drops),
                  userEvent: "input.drop",
              }
            : drops,
    );
    return true;
}

/**
 * Takes a paste that carries Markdown from an editor, or HTML. Returns false
 * for one that does not, and for a field that has no formatting now: both are
 * the editor's own to paste, as text.
 *
 * A paste without any plain text is taken in every case. The editor would put
 * nothing in place of what is selected, and the text would be gone.
 *
 * With `literal`, for a field that is plain text on purpose, every paste is
 * taken. The text HTML shows is not had by way of Markdown, and text goes in
 * where the caret is: the editor would put a line that was copied without being
 * selected above the one the caret is in.
 */
function paste(event: ClipboardEvent, view: EditorView, literal = false): boolean {
    const clipboard = event.clipboardData;
    if (clipboard === null) {
        return false;
    }
    if (isLocked(view.state)) {
        event.preventDefault();
        return true;
    }
    // Code is nothing but code, whether it is there already or chosen for what comes next.
    const inCode = (markdown = ""): boolean => {
        const { main } = view.state.selection;
        // A copy of code is some already, and may be a link as well.
        const isCode = (): boolean => markdown.length <= MAX_TEXT_LENGTH && hasFormat(readAs(markdown), { from: 0, to: markdown.length }, "code");
        return insideCode(syntaxTree(view.state), main.from, main.to) || (kindsAtCaret(view.state).has("code") && !isCode());
    };
    const carried = view.state.field(fieldReading).kind === "formatted" ? carriedBy(clipboard) : null;
    if (carried !== null && !inCode(carried.markdown)) {
        event.preventDefault();
        const site = found(
            view.state,
            carried.markdown,
            (there, markdown) => placedCopy(there, { ...carried, markdown }),
            carried.line && view.state.selection.main.empty,
        );
        const { place, state } = site;
        if (typeof place !== "string") {
            pasteAt(view, site, put(place));
            return true;
        }
        const text = wordsFor(site, wordsOf(carried), carried.text);
        const written = textWith({ ...carried, text });
        const placed = written === null ? null : placedText(state, written, { ...carried, text });
        if (placed !== null) {
            pasteAt(view, site, put(placed, place));
            return true;
        }
        const typed = written === null ? null : typedText(state, () => state.update(pasted(state, written, place)));
        pasteAt(view, site, typed ?? pasted(state, text, place));
        return true;
    }
    const html = clipboard.getData("text/html");
    const copied = clipboard.getData("text/plain");
    if (literal) {
        event.preventDefault();
        insert(view, copied || clipboard.getData("text/uri-list") || pasteToText(html), null);
        return true;
    }
    const asText = html === "" || view.state.field(fieldReading).kind !== "formatted";
    if (asText && (copied !== "" || clipboard.getData("text/uri-list") !== "")) {
        return false;
    }
    event.preventDefault();
    const unformatted = asText || inCode();
    if (unformatted && copied !== "") {
        insert(view, copied, null);
        return true;
    }
    // Once, for the Markdown and for the text: it can take a while.
    const reading = readPaste(html);
    const text = copied === "" ? textOf(reading) : copied;
    if (reading.failure !== null) {
        insert(view, text, NOT_CONVERTED[reading.failure]);
        return true;
    }
    const { markdown } = reading;
    if (unformatted || markdown === "") {
        // Without Markdown there was nothing to see in the HTML, so nothing is left behind.
        insert(view, text, null);
        return true;
    }
    const words = textOf(reading);
    const site = found(view.state, markdown, (state, bare) =>
        inPlace(state, (there, begun) => shown(there, words, [() => placement(there, bare, begun)])),
    );
    pasteAt(view, site, typeof site.place === "string" ? pasted(site.state, wordsFor(site, text), site.place) : put(site.place));
    return true;
}

export const pasteHandling = EditorView.domEventHandlers({ paste, drop });

/** Pasting into a field that is plain text on purpose. */
export const textPasteHandling = EditorView.domEventHandlers({ paste: (event, view) => paste(event, view, true), drop });
