/**
 * What leaves the editor: by copying, by cutting, and by dragging.
 *
 * The clipboard's text is the plain text of what is selected, as the column
 * shows it. Asterisks and backslashes are nothing anybody selected, and they
 * would stand in every place the text is pasted into, a field that has lost its
 * formatting among them. The Markdown goes along under a type of its own, for
 * an editor that can take it (see `paste.ts`). A browser that does not hand
 * that type on leaves a text that can be read.
 *
 * The source view shows Markdown as text, and what is copied there is that.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Line } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { PluginValue, ViewUpdate } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";

import type { PlainTextProjection } from "../domain/plainText";
import { editorMode, fieldReading } from "./fieldState";
import { plainTextOf } from "./plainStretches";
import type { Stretch } from "./surroundings";
import { insideCode } from "./treeReading";

/** The type the Markdown of a copied stretch travels under. */
export const MARKDOWN_TYPE = "application/x-ayonto-markdown";

/** The type that tells one drag from every other. */
const DRAG_TYPE = "application/x-ayonto-drag";

/** What is copied. */
interface Copied {
    /** The stretch of the document, as it is written. */
    readonly source: string;
    /** The same as Markdown that can stand elsewhere, or null for what is only text. */
    readonly markdown: string | null;
    /** What it reads as. */
    readonly text: string;
    /** True when nothing was selected, and the whole line is copied. */
    readonly line: boolean;
}

/** Markup within a line: what opens it and what closes it. */
interface Pair {
    readonly from: number;
    readonly openTo: number;
    readonly closeFrom: number;
    readonly to: number;
}

/** The markup around a position that starts in front of it and ends behind it, from the inside out. */
function pairsAcross(tree: Tree, position: number): Pair[] {
    const pairs: Pair[] = [];
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node !== null && !node.type.is("Block"); node = node.parent) {
        const marks: SyntaxNode[] = [];
        for (let child = node.firstChild; child !== null; child = child.nextSibling) {
            if (child.name.endsWith("Mark")) {
                marks.push(child);
            }
        }
        const [first, second] = marks;
        if (first !== undefined && second !== undefined && first.from === node.from && node.from < position && position < node.to) {
            pairs.push({ from: node.from, openTo: first.to, closeFrom: second.from, to: node.to });
        }
    }
    return pairs;
}

/**
 * A stretch that holds all the text of a link, with that link: two clicks on it
 * select its text and nothing else, and nobody sees that there is more to it.
 */
function withLink(tree: Tree, reading: PlainTextProjection, { from, to }: Stretch, length: number): Stretch {
    for (let node: SyntaxNode | null = tree.resolveInner(from, 1); node !== null && !node.type.is("Block"); node = node.parent) {
        const [open, close] = node.name === "Link" ? node.getChildren("LinkMark") : [];
        if (open === undefined || close === undefined || from < open.to || to > close.from) {
            continue;
        }
        const isAll = plainTextOf(reading, open.to, from, length).trim() === "" && plainTextOf(reading, to, close.from, length).trim() === "";
        return isAll ? { from: node.from, to: node.to } : { from, to };
    }
    return { from, to };
}

/** The fenced code around a position, or null. `side` is where to look from it. */
function fencedCodeAt(tree: Tree, position: number, side: 1 | -1): SyntaxNode | null {
    let node: SyntaxNode | null = tree.resolveInner(position, side);
    while (node !== null && node.name !== "FencedCode") {
        node = node.parent;
    }
    return node;
}

/** A stretch, and the lines it takes in front of it and behind it to hold whole blocks of code. */
interface Fenced extends Stretch {
    readonly opening: string;
    readonly closing: string;
}

/**
 * What it takes for a stretch that ends or starts within fenced code to have
 * both its fences. An open one makes code of whatever it is pasted in front of.
 * The fence alone, without any of the code, is left out.
 */
function withFences({ doc }: EditorState, tree: Tree, from: number, to: number): Fenced {
    let [start, end] = [from, to];
    let [opening, closing] = ["", ""];
    /** The two lines of the fences, and what stands in front of the code on every line of it. */
    const read = (code: SyntaxNode): { first: Line; last: Line | null; prefix: string; mark: string } => {
        const marks = code.getChildren("CodeMark");
        const [open] = marks;
        const close = marks.length > 1 ? marks[marks.length - 1] : undefined;
        const first = doc.lineAt(code.from);
        const last = close === undefined ? null : doc.lineAt(close.from);
        return {
            first,
            last,
            prefix:
                close === undefined || last === null
                    ? doc.sliceString(first.from, code.from).replace(/[^\s>]/g, " ")
                    : doc.sliceString(last.from, close.from),
            mark: open === undefined ? "" : doc.sliceString(open.from, open.to),
        };
    };

    const front = fencedCodeAt(tree, from, 1);
    if (front !== null && from < front.to) {
        const { first, last, prefix } = read(front);
        if (from <= first.to) {
            start = first.from;
        } else if (last !== null && from >= last.from) {
            start = front.to;
        } else {
            const line = doc.lineAt(from);
            opening = `${first.text}\n${doc.sliceString(line.from, Math.min(from, line.from + prefix.length))}`;
        }
    }
    const back = fencedCodeAt(tree, to, -1);
    if (back !== null && back.from < to) {
        const { first, last, prefix, mark } = read(back);
        if (to <= first.to) {
            end = back.from;
        } else if (last !== null && to >= last.from) {
            end = back.to;
        } else {
            const line = doc.lineAt(to);
            const begun = to > line.from + prefix.length;
            end = begun ? to : line.from;
            closing = `${begun ? "\n" : ""}${prefix}${mark}`;
        }
    }
    return { from: start, to: end, opening, closing };
}

/**
 * The Markdown of a stretch. Where one end of it cuts through markup, the part
 * inside gets the marks it lost: half of a bold word is a bold half, and half
 * of a block of code is a block of code. A stretch that lies within the markup
 * with both ends is the words alone.
 */
function wholeMarkdown(state: EditorState, tree: Tree, from: number, to: number): string {
    const fenced = withFences(state, tree, from, to);
    let { from: start, to: end } = fenced;
    let [before, after] = ["", ""];
    for (const pair of pairsAcross(tree, from)) {
        if (pair.to > to) {
            continue;
        }
        if (from >= pair.closeFrom) {
            start = Math.max(start, pair.to);
        } else {
            start = Math.max(start, pair.openTo);
            before = state.sliceDoc(pair.from, pair.openTo) + before;
        }
    }
    for (const pair of pairsAcross(tree, to)) {
        if (pair.from < from) {
            continue;
        }
        if (to <= pair.openTo) {
            end = Math.min(end, pair.from);
        } else {
            end = Math.min(end, pair.closeFrom);
            after += state.sliceDoc(pair.closeFrom, pair.to);
        }
    }
    if (start >= end) {
        return state.sliceDoc(from, to);
    }
    // Marks hold on to words, not to blanks.
    const stretch = state.sliceDoc(start, end);
    const words = stretch.trim();
    const lead = stretch.slice(0, stretch.length - stretch.trimStart().length);
    const trail = stretch.slice(stretch.trimEnd().length);
    return fenced.opening + (words === "" ? stretch : lead + before + words + after + trail) + fenced.closing;
}

/** What copying takes from a state, or null where the document is copied as it is written. */
function copied(state: EditorState): Copied | null {
    const reading = state.field(fieldReading);
    if (reading.kind !== "formatted" || state.facet(editorMode) === "source") {
        return null;
    }
    const { main } = state.selection;
    const { from, to } = main.empty ? state.doc.lineAt(main.head) : main;
    const source = state.sliceDoc(from, to);
    const tree = syntaxTree(state);
    const whole = withLink(tree, reading.projection, { from, to }, state.doc.length);
    if (insideCode(tree, whole.from, whole.to)) {
        // What is written in code is its text, without the indent plain text gives it.
        return { source, markdown: null, text: source, line: main.empty };
    }
    const text = plainTextOf(reading.projection, from, to, state.doc.length);
    if (text.trim() === "") {
        // Markup alone reads as nothing. Whoever selects it, an address within a link say, wants that.
        return { source, markdown: null, text: source, line: main.empty };
    }
    return { source, markdown: wholeMarkdown(state, tree, whole.from, whole.to), text, line: main.empty };
}

/** The Markdown of the last copy that was a line nobody had selected. It is pasted as a line again. */
let lastLine: string | null = null;

/** True for Markdown that was copied as a whole line. */
export function isLineCopy(markdown: string): boolean {
    return markdown === lastLine;
}

/** What is being dragged: where it stands by now, what it was, and the drag it belongs to. */
interface Dragged extends Stretch {
    readonly source: string;
    readonly drag: string;
}

/**
 * Puts the Markdown on the clipboard, next to the text the editor puts there.
 *
 * The editor empties the clipboard before it writes, and has cut the selection
 * by then. So what is copied is read before the editor's turn, and written
 * after it, on the element around.
 */
class MarkdownCopies implements PluginValue {
    private dragged: Dragged | null = null;
    private taken: Copied | null = null;

    constructor(private readonly view: EditorView) {
        view.dom.addEventListener("copy", this.write);
        view.dom.addEventListener("cut", this.write);
    }

    update(update: ViewUpdate): void {
        if (this.dragged !== null && update.docChanged) {
            const { from, to } = this.dragged;
            this.dragged = { ...this.dragged, from: update.changes.mapPos(from, 1), to: update.changes.mapPos(to, -1) };
        }
    }

    destroy(): void {
        this.view.dom.removeEventListener("copy", this.write);
        this.view.dom.removeEventListener("cut", this.write);
    }

    read(): void {
        this.taken = copied(this.view.state);
    }

    drag({ dataTransfer }: DragEvent): void {
        const { state } = this.view;
        const { from, to, empty } = state.selection.main;
        this.dragged = null;
        if (empty || dataTransfer === null) {
            return;
        }
        const drag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        this.dragged = { from, to, source: state.sliceDoc(from, to), drag };
        dataTransfer.setData(DRAG_TYPE, drag);
        const markdown = copied(state)?.markdown ?? null;
        if (markdown !== null) {
            dataTransfer.setData(MARKDOWN_TYPE, markdown);
        }
    }

    /**
     * Where that stands which a drag has taken from here, once. Null for any
     * other drag, and when it is gone by now or has become something else: what
     * a drop takes away is what it puts back. No drag starts without a text, so
     * a stretch that is empty, or the wrong way round, is not it either.
     */
    take(drag: string): Stretch | null {
        const { dragged } = this;
        this.dragged = null;
        if (dragged?.drag !== drag) {
            return null;
        }
        const { from, to, source } = dragged;
        return this.view.state.sliceDoc(from, to) === source ? { from, to } : null;
    }

    forget(): void {
        this.dragged = null;
    }

    private readonly write = (event: ClipboardEvent): void => {
        const { taken } = this;
        this.taken = null;
        // Not prevented is not copied by the editor: nothing of it was selected.
        if (!event.defaultPrevented) {
            return;
        }
        lastLine = taken?.line === true ? taken.markdown : null;
        if (taken !== null && taken.markdown !== null) {
            event.clipboardData?.setData(MARKDOWN_TYPE, taken.markdown);
        }
    };
}

const markdownCopies = ViewPlugin.fromClass(MarkdownCopies, {
    eventObservers: {
        copy() {
            this.read();
        },
        cut() {
            this.read();
        },
        dragstart(event) {
            this.drag(event);
        },
        dragend() {
            this.forget();
        },
    },
});

/**
 * What a drop has to take away from this editor to move it, or null.
 *
 * Asked for with every drop. A browser tells the end of a drag to the element
 * that was dragged, and nobody hears of it when that is gone. So the stretch of
 * a drag that is over may still be known here, and to the editor, which drops
 * plain text by itself: where it is not the one of this drop, both forget it.
 */
export function takeDragged(view: EditorView, data: DataTransfer): Stretch | null {
    const dragged = view.plugin(markdownCopies)?.take(data.getData(DRAG_TYPE)) ?? null;
    if (dragged === null) {
        view.contentDOM.dispatchEvent(new Event("dragend"));
    }
    return dragged;
}

export const copying: Extension = [
    markdownCopies,
    EditorView.clipboardOutputFilter.of((source, state) => {
        const taken = copied(state);
        return taken?.source === source ? taken.text : source;
    }),
];
