/**
 * How a document is drawn: the live preview, the highlighted source and the
 * view for reading are the same decorations, hidden or shown.
 *
 * Everything is drawn from the syntax tree of the one Markdown parser. In the
 * source mode markup is dimmed and nothing is hidden. Everywhere else the signs
 * of whatever a button writes are hidden, also while somebody writes: who does
 * not know Markdown is never to see any. What only a hand writes, a fence or a
 * picture, has no button to change it with, so its signs show on the lines the
 * selection touches. For reading they are hidden as well. A field that is plain
 * text has no preview at all.
 *
 * Nothing here loads or runs anything a document holds. An image the field took
 * in itself is drawn by `images/ownImage`, any other is words in a box. An
 * address becomes a link only when `checkUrl` allows it and then only in its
 * canonical form, and HTML written into the text stays text.
 */
import { syntaxTree } from "@codemirror/language";
import { StateField } from "@codemirror/state";
import type { EditorState, Range } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { DecorationSet, WidgetType } from "@codemirror/view";
import type { SyntaxNodeRef } from "@lezer/common";

import { decodeCharacterReference } from "../domain/plainText";
import type { UrlDecision } from "../domain/urlPolicy";
import { toggleTaskAt } from "./commands";
import type { EditorMode } from "./content";
import { editorMode, focused, isReading, previewStrings } from "./fieldState";
import type { PreviewStrings } from "./fieldState";
import { imageConfig } from "./images/config";
import { ownImage } from "./images/ownImage";
import { decideLink, normalizeLabel } from "./links";
import { isLocked } from "./lock";
import { autolinkTarget, collectDefinitions, collectFootnotes, hintOf, isBareUrl, linkParts, taskBoxBehind } from "./treeReading";
import type { Hint, Slice } from "./treeReading";
import {
    BulletWidget,
    CharacterWidget,
    HintLabelWidget,
    ImageWidget,
    PipeWidget,
    RuleWidget,
    TaskWidget,
} from "./widgets";

interface Span {
    readonly from: number;
    readonly to: number;
}

/**
 * The lines being edited: those the selection touches, while the editor has
 * the focus and is in the editing mode. Markup written by hand shows on these.
 */
function activeLines(state: EditorState): readonly Span[] {
    if (state.facet(editorMode) !== "edit" || !state.field(focused)) {
        return [];
    }
    return state.selection.ranges.map((range) => ({
        from: state.doc.lineAt(range.from).from,
        to: state.doc.lineAt(range.to).to,
    }));
}

function touches(spans: readonly Span[], from: number, to: number): boolean {
    return spans.some((span) => from <= span.to && to >= span.from);
}

function sameSpans(left: readonly Span[], right: readonly Span[]): boolean {
    return (
        left.length === right.length &&
        left.every((span, index) => span.from === right[index]?.from && span.to === right[index]?.to)
    );
}

/** The deepest list level that is drawn with an indent of its own. */
const MAX_LIST_DEPTH = 6;

const INLINE_STYLES: ReadonlyMap<string, string> = new Map([
    ["Emphasis", "cm-ay-em"],
    ["StrongEmphasis", "cm-ay-strong"],
    ["Strikethrough", "cm-ay-strike"],
    ["Highlight", "cm-ay-highlight"],
    ["TableHeader", "cm-ay-table-header"],
    ["CodeInfo", "cm-ay-codeinfo"],
]);

const MARKS: ReadonlySet<string> = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark"]);

/** Signs that are not shown. */
const UNSEEN = Decoration.replace({});
/** A character with the backslash in front of it: one thing for the caret, though only the backslash is not shown. */
const ESCAPED = Decoration.replace({});

/** Text that is shown as it is written and never interpreted: HTML, and what a link label is defined as. */
const AS_WRITTEN: ReadonlyMap<string, string> = new Map([
    ["HTMLBlock", "cm-ay-html"],
    ["HTMLTag", "cm-ay-html"],
    ["CommentBlock", "cm-ay-html"],
    ["Comment", "cm-ay-html"],
    ["ProcessingInstructionBlock", "cm-ay-html"],
    ["ProcessingInstruction", "cm-ay-html"],
    ["LinkReference", "cm-ay-linkdef"],
]);

function headingLevel(name: string): string | null {
    return name.startsWith("ATXHeading") || name.startsWith("SetextHeading") ? name.slice(-1) : null;
}

/** The text an image is described by, read from between its brackets. */
function alternativeText(written: string): string {
    return written
        .replace(/\\([!-/:-@[-`{-~])/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * How the text of a link is drawn.
 *
 * Allowed and not in the source mode, it is an anchor: with the canonical
 * address and nothing else as its target, in a tab of its own, and cut off
 * from this page. Not allowed, it is text that says so. The editor opens
 * nothing on a click by itself; see `links` in the commands.
 */
function linkDecoration(decision: UrlDecision, mode: EditorMode, opensOnClick: boolean, strings: PreviewStrings): Decoration {
    if (!decision.allowed) {
        return Decoration.mark({ class: "cm-ay-link-blocked", attributes: { title: strings.linkBlocked } });
    }
    if (mode === "source") {
        return Decoration.mark({ class: "cm-ay-link-text" });
    }
    return Decoration.mark({
        tagName: "a",
        class: "cm-ay-link",
        attributes: {
            href: decision.url,
            rel: "noopener noreferrer",
            target: "_blank",
            title: opensOnClick ? decision.url : `${decision.url}\n${strings.openLinkHint}`,
        },
    });
}

function toggleTask(view: EditorView, box: HTMLElement): void {
    toggleTaskAt(view, view.posAtDOM(box));
}

/** What is drawn, and what the caret does not go into. */
interface Drawing {
    readonly drawn: DecorationSet;
    readonly atoms: DecorationSet;
}

/**
 * Builds the decorations of a state from its syntax tree. Only a field with
 * formatting has a tree; the state of any other does not hold the preview.
 */
function draw(state: EditorState): Drawing {
    const mode = state.facet(editorMode);
    const strings = state.facet(previewStrings);
    const { doc } = state;
    const slice: Slice = (from, to) => doc.sliceString(from, to);
    const tree = syntaxTree(state);
    const definitions = collectDefinitions(tree, slice);
    /** Read when the first reference to a footnote asks for them. */
    let footnotes: ReadonlySet<string> | null = null;
    const active = activeLines(state);
    const source = mode === "source";
    /** Whether images that are kept in the environment are shown as such, by `images/pictures.ts`. */
    const drawsPictures = !source && state.facet(imageConfig) !== null;
    const canToggle = mode === "edit" && !isLocked(state);
    const opensOnClick = isReading(state);

    const ranges: Range<Decoration>[] = [];
    const atoms: Range<Decoration>[] = [];
    /** The lists a node stands in, innermost last. */
    const lists: string[] = [];
    /** The links whose text is being drawn. A link never stands inside another. */
    const openLinks: number[] = [];
    const hintMarkers = new Map<number, Hint>();
    let tableDepth = 0;

    /** True where markup written by hand shows: in the source mode, in a table, on a line being edited. */
    const shown = (from: number, to: number): boolean => source || tableDepth > 0 || touches(active, from, to);
    /** True where even a table shows no markup: outside the source mode, off the lines being edited. */
    const settled = (from: number, to: number): boolean => !source && !touches(active, from, to);

    const style = (from: number, to: number, className: string): void => {
        if (to > from) {
            ranges.push(Decoration.mark({ class: className }).range(from, to));
        }
    };
    const replace = (from: number, to: number, widget?: WidgetType): void => {
        if (to > from) {
            const range = (widget === undefined ? UNSEEN : Decoration.replace({ widget })).range(from, to);
            ranges.push(range);
            atoms.push(range);
        }
    };
    /** Signs a button writes. */
    const markup = (from: number, to: number): void => {
        if (source || tableDepth > 0) {
            style(from, to, "cm-ay-mark");
        } else {
            replace(from, to);
        }
    };
    /** Signs only a hand writes, or that may still become something else. */
    const markupByHand = (from: number, to: number): void => {
        if (shown(from, to)) {
            style(from, to, "cm-ay-mark");
        } else {
            replace(from, to);
        }
    };
    /** A sign at the start of a line. Until there is a blank behind it, it may be the first character of something else: "-5". */
    const startSign = (from: number, to: number, end: number): void => {
        if (end > to) {
            markup(from, end);
        } else {
            markupByHand(from, end);
        }
    };
    const lines = (from: number, to: number, className: string): void => {
        for (let position = from; position <= to; ) {
            const line = doc.lineAt(position);
            ranges.push(Decoration.line({ class: className }).range(line.from));
            position = line.to + 1;
        }
    };
    const isBlank = (position: number): boolean => {
        const char = slice(position, position + 1);
        return char === " " || char === "\t";
    };

    const enter = (node: SyntaxNodeRef): boolean => {
        const { name, from, to } = node;

        const level = headingLevel(name);
        if (level !== null) {
            lines(from, to, `cm-ay-heading cm-ay-h${level}`);
            return true;
        }
        const inlineStyle = INLINE_STYLES.get(name);
        if (inlineStyle !== undefined) {
            style(from, to, inlineStyle);
            return true;
        }
        if (MARKS.has(name) || (name === "CodeMark" && node.node.parent?.name === "InlineCode")) {
            markup(from, to);
            return false;
        }
        const asWritten = AS_WRITTEN.get(name);
        if (asWritten !== undefined) {
            style(from, to, asWritten);
            return false;
        }

        switch (name) {
            case "CodeMark":
                markupByHand(from, to);
                return false;
            case "HeaderMark": {
                const heading = node.node.parent;
                if (heading?.name.startsWith("ATXHeading") !== true) {
                    // The line under a setext heading.
                    markupByHand(from, to);
                } else if (from === heading.from) {
                    let end = to;
                    while (isBlank(end)) {
                        end++;
                    }
                    startSign(from, to, end);
                } else {
                    let start = from;
                    while (start > heading.from && isBlank(start - 1)) {
                        start--;
                    }
                    markup(start, to);
                }
                return false;
            }
            case "Blockquote": {
                const hint = hintOf(node.node, slice);
                if (hint !== null) {
                    hintMarkers.set(hint.markerFrom, hint);
                }
                lines(from, to, hint === null ? "cm-ay-quote" : `cm-ay-quote cm-ay-hint cm-ay-hint-${hint.kind}`);
                return true;
            }
            case "QuoteMark":
                // It is never the first character of anything else, with a blank behind it or without.
                markup(from, isBlank(to) ? to + 1 : to);
                return false;
            case "FencedCode":
            case "CodeBlock":
                lines(from, to, "cm-ay-codeblock");
                return true;
            case "HorizontalRule":
                if (shown(from, to)) {
                    style(from, to, "cm-ay-mark");
                } else {
                    replace(from, to, new RuleWidget());
                }
                return false;
            case "BulletList":
            case "OrderedList":
                lists.push(name);
                return true;
            case "ListItem":
                // The source shows a list as it is written: there the spaces
                // in front of a nested item are its indent, and no other.
                lines(
                    from,
                    to,
                    source ? "cm-ay-list" : `cm-ay-list cm-ay-depth-${Math.min(lists.length, MAX_LIST_DEPTH).toString()}`,
                );
                return true;
            case "ListMark": {
                const item = node.node.parent;
                const box = taskBoxBehind(node.node, slice);
                if (box !== null) {
                    // The box of a task stands for the marker too, as in the plain text.
                    markup(from, box.from);
                } else if (item?.parent?.name !== "BulletList") {
                    style(from, to, "cm-ay-list-number");
                } else if (source || tableDepth > 0 || (!isBlank(to) && shown(from, to))) {
                    style(from, to, "cm-ay-mark");
                } else {
                    replace(from, to, new BulletWidget(lists.length > 1));
                }
                return false;
            }
            case "TaskMarker":
                if (source || tableDepth > 0) {
                    style(from, to, "cm-ay-mark");
                } else {
                    const done = /[xX]/.test(slice(from + 1, to - 1));
                    replace(from, to, new TaskWidget(done, canToggle, strings.task, toggleTask));
                }
                return false;
            case "Table":
                tableDepth++;
                lines(from, to, "cm-ay-table");
                return true;
            case "TableDelimiter":
                style(from, to, "cm-ay-mark");
                return false;
            case "InlineCode": {
                style(from, to, "cm-ay-code");
                if (tableDepth > 0 && settled(from, to)) {
                    // In a table a pipe inside code is written "\|". The backslash
                    // belongs to the table, not to the code, and is not shown.
                    const code = slice(from, to);
                    for (let at = code.indexOf("\\|"); at !== -1; at = code.indexOf("\\|", at + 2)) {
                        replace(from + at, from + at + 2, new PipeWidget());
                    }
                }
                return true;
            }
            case "Escape":
                if (tableDepth === 0) {
                    markup(from, from + 1);
                    if (!source) {
                        atoms.pop();
                        atoms.push(ESCAPED.range(from, to));
                    }
                } else if (slice(from, to) === "\\|" && settled(from, to)) {
                    replace(from, to, new PipeWidget());
                }
                return false;
            case "HardBreak":
                if (slice(from, from + 1) === "\\") {
                    markup(from, from + 1);
                }
                return false;
            case "Entity": {
                const character = decodeCharacterReference(slice(from, to));
                if (character === null) {
                    // Not a reference the editor decodes: it stays as typed.
                } else if (source || tableDepth > 0) {
                    style(from, to, "cm-ay-mark");
                } else {
                    // One character, for the caret as well. Typing can write one like that.
                    replace(from, to, new CharacterWidget(character));
                }
                return false;
            }
            case "Link": {
                const hint = hintMarkers.get(from);
                if (hint !== undefined) {
                    if (shown(from, to)) {
                        style(from, to, "cm-ay-hint-label");
                    } else {
                        replace(from, to, new HintLabelWidget(strings.hints[hint.kind]));
                    }
                    return false;
                }
                const parts = linkParts(node.node, slice, definitions);
                if (parts === null || parts.textTo <= parts.textFrom) {
                    // Text in brackets, or a link with nothing to show: as written.
                    return true;
                }
                markup(from, parts.textFrom);
                markup(parts.tailFrom, to);
                ranges.push(
                    linkDecoration(decideLink(parts.target), mode, opensOnClick, strings).range(parts.textFrom, parts.textTo),
                );
                openLinks.push(from);
                return true;
            }
            case "Image": {
                const parts = linkParts(node.node, slice, definitions);
                if (parts === null) {
                    return true;
                }
                // One that is shown as a picture is one thing on every line, for the caret and for every key.
                const isPicture = drawsPictures && ownImage(node.node, slice) !== null;
                if (!isPicture && shown(from, to)) {
                    style(from, to, "cm-ay-image-source");
                    return true;
                }
                const label = strings.image(alternativeText(slice(parts.textFrom, parts.textTo)));
                replace(from, to, new ImageWidget(label));
                return false;
            }
            case "Autolink": {
                const url = node.node.getChild("URL");
                const target = autolinkTarget(node.node, slice);
                if (url === null || target === null) {
                    return false;
                }
                for (const mark of node.node.getChildren("LinkMark")) {
                    markupByHand(mark.from, mark.to);
                }
                if (openLinks.length === 0) {
                    ranges.push(linkDecoration(decideLink(target), mode, opensOnClick, strings).range(url.from, url.to));
                }
                return false;
            }
            case "URL": {
                // An address in the text. Inside the text of a link it is part
                // of that link: anchors do not nest.
                const target = isBareUrl(node.node) && openLinks.length === 0 ? autolinkTarget(node.node, slice) : null;
                const decision = target === null ? null : decideLink(target);
                if (decision?.allowed === true) {
                    ranges.push(linkDecoration(decision, mode, opensOnClick, strings).range(from, to));
                }
                return false;
            }
            case "FootnoteReference":
                footnotes ??= collectFootnotes(tree, slice);
                if (!footnotes.has(normalizeLabel(slice(from + 2, to - 1)))) {
                    return false;
                }
                markupByHand(from, from + 2);
                style(from + 2, to - 1, "cm-ay-footnote-ref");
                markupByHand(to - 1, to);
                return false;
            case "FootnoteDefinition":
                lines(from, to, "cm-ay-footnote-def");
                return true;
            case "FootnoteLabel":
                markupByHand(from, from + 2);
                style(from + 2, to - 2, "cm-ay-footnote-label");
                markupByHand(to - 2, to);
                return false;
            default:
                return true;
        }
    };

    const leave = (node: SyntaxNodeRef): void => {
        if (node.name === "Table") {
            tableDepth--;
        } else if (node.name === "BulletList" || node.name === "OrderedList") {
            lists.pop();
        } else if (node.name === "Link" && openLinks[openLinks.length - 1] === node.from) {
            openLinks.pop();
        }
    };

    tree.iterate({ enter, leave });
    return { drawn: Decoration.set(ranges, true), atoms: Decoration.set(atoms, true) };
}

/**
 * The decorations of the editor. A state field and not a view plugin: what is
 * drawn is part of the state, so a test can ask for it without a browser, and
 * a stretch may be replaced across a line break.
 */
const drawing = StateField.define<Drawing>({
    create: draw,
    update(value, transaction) {
        const before = transaction.startState;
        const after = transaction.state;
        const stale =
            transaction.docChanged ||
            transaction.reconfigured ||
            syntaxTree(before) !== syntaxTree(after) ||
            before.field(focused) !== after.field(focused) ||
            !sameSpans(activeLines(before), activeLines(after));
        return stale ? draw(after) : value;
    },
    provide: (field) => [
        EditorView.decorations.from(field, ({ drawn }) => drawn),
        EditorView.atomicRanges.from(field, ({ atoms }) => () => atoms),
    ],
});

/** The preview: everything a field with formatting shows beyond its characters. */
export const preview = [drawing];

/** What the preview of a state draws; nothing for a field without formatting, which has no preview. */
export function previewOf(state: EditorState): DecorationSet {
    return state.field(drawing, false)?.drawn ?? Decoration.none;
}

/** What the caret goes over in one step at a place: a sign, or a character that is written with several. */
export function atomAt(state: EditorState, at: number, isForward: boolean): Span | null {
    const atoms = state.field(drawing, false)?.atoms ?? Decoration.none;
    let found: Span | null = null;
    atoms.between(at, at, (from, to) => {
        if (isForward ? from <= at && at < to : from < at && at <= to) {
            found = { from, to };
        }
    });
    return found;
}

/**
 * Where the caret comes to stand when it goes over all signs next to it that
 * nobody sees. Without that a key would seem to do nothing, or take a sign.
 */
export function pastUnseen(state: EditorState, at: number, isForward: boolean): number {
    const atoms = state.field(drawing, false)?.atoms ?? Decoration.none;
    for (let place = at; ; ) {
        let next = place;
        atoms.between(place, place, (from, to, value) => {
            if (value === UNSEEN && (isForward ? to > place : from < place)) {
                next = isForward ? to : from;
            }
        });
        if (next === place) {
            return place;
        }
        place = next;
    }
}
