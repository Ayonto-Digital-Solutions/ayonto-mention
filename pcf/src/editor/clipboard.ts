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
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { PluginValue, ViewUpdate } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";

import { editorMode, fieldReading } from "./fieldState";
import { plainTextOf } from "./plainStretches";
import { insideCode } from "./treeReading";

/** The type the Markdown of a copied stretch travels under. */
export const MARKDOWN_TYPE = "application/x-ayonto-markdown";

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
 * The Markdown of a stretch. Where one end of it cuts through markup, the part
 * inside gets the marks it lost: half of a bold word is a bold half. A stretch
 * that lies within the markup with both ends is the words alone.
 */
function wholeMarkdown(state: EditorState, tree: Tree, from: number, to: number): string {
    let [start, end] = [from, to];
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
    const [, lead = "", words = "", trail = ""] = /^(\s*)([^]*?)(\s*)$/.exec(state.sliceDoc(start, end)) ?? [];
    return words === "" ? lead : lead + before + words + after + trail;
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
    if (insideCode(tree, from, to)) {
        // What is written in code is its text, without the indent plain text gives it.
        return { source, markdown: null, text: source, line: main.empty };
    }
    const text = plainTextOf(reading.projection, from, to, state.doc.length);
    // Markup alone reads as nothing. Whoever selects it, an address within a link say, wants that.
    return { source, markdown: wholeMarkdown(state, tree, from, to), text: text.trim() === "" ? source : text, line: main.empty };
}

/** The Markdown of the last copy that was a line nobody had selected. It is pasted as a line again. */
let lastLine: string | null = null;

/** True for Markdown that was copied as a whole line. */
export function isLineCopy(markdown: string): boolean {
    return markdown === lastLine;
}

/** A stretch of the document. */
interface Stretch {
    readonly from: number;
    readonly to: number;
}

/**
 * Puts the Markdown on the clipboard, next to the text the editor puts there.
 *
 * The editor empties the clipboard before it writes, and has cut the selection
 * by then. So what is copied is read before the editor's turn, and written
 * after it, on the element around.
 */
class MarkdownCopies implements PluginValue {
    /** What is being dragged out of this editor, for the drop that moves it. */
    dragged: Stretch | null = null;
    private taken: Copied | null = null;

    constructor(private readonly view: EditorView) {
        view.dom.addEventListener("copy", this.write);
        view.dom.addEventListener("cut", this.write);
    }

    update(update: ViewUpdate): void {
        if (this.dragged !== null && update.docChanged) {
            const { from, to } = this.dragged;
            this.dragged = { from: update.changes.mapPos(from, 1), to: update.changes.mapPos(to, -1) };
        }
    }

    destroy(): void {
        this.view.dom.removeEventListener("copy", this.write);
        this.view.dom.removeEventListener("cut", this.write);
    }

    read(): void {
        this.taken = copied(this.view.state);
    }

    drag(event: DragEvent): void {
        const { main } = this.view.state.selection;
        this.dragged = main.empty ? null : { from: main.from, to: main.to };
        const markdown = main.empty ? null : (copied(this.view.state)?.markdown ?? null);
        if (markdown !== null) {
            event.dataTransfer?.setData(MARKDOWN_TYPE, markdown);
        }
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
            this.dragged = null;
        },
    },
});

/** What is being dragged out of this editor, or null. */
export function draggedStretch(view: EditorView): Stretch | null {
    return view.plugin(markdownCopies)?.dragged ?? null;
}

export const copying: Extension = [
    markdownCopies,
    EditorView.clipboardOutputFilter.of((source, state) => {
        const taken = copied(state);
        return taken?.source === source ? taken.text : source;
    }),
];
