/**
 * What the editor's tests share: an editor mounted the way the component mounts
 * it, and ways to ask what it shows.
 *
 * Nothing here waits for a clock. The editor parses a document in slices and
 * leaves the rest to an idle moment; every question a test asks finishes the
 * parse first, so that an answer never depends on how busy the machine is.
 */
import { ensureSyntaxTree, forceParsing } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Tree } from "@lezer/common";

import { formattingFor, plainContent } from "../../src/editor/content";
import type { EditorContent } from "../../src/editor/content";
import { DEFAULT_PREVIEW_STRINGS } from "../../src/editor/fieldState";
import { applyUnlessLocked } from "../../src/editor/lock";
import { previewOf } from "../../src/editor/preview";
import { createEditorState } from "../../src/editor/setup";
import type { EditorSetup } from "../../src/editor/setup";

/**
 * jsdom lays nothing out, and its ranges cannot say where their text stands.
 * The editor asks that when something is dropped on it. An empty answer is the
 * truthful one here: nothing has a place. Only installed where it is missing.
 */
function noRectangles(): DOMRectList {
    const none: DOMRect[] = [];
    return Object.assign(none, { item: (): DOMRect | null => null });
}
const rangePrototype = Range.prototype as Partial<Range>;
rangePrototype.getClientRects ??= noRectangles;
rangePrototype.getBoundingClientRect ??= (): DOMRect => new DOMRect(0, 0, 0, 0);

/** An upper bound for finishing a parse, not a time anything waits for. */
const PARSE_BUDGET_MS = 600_000;

export type SetupOverrides = Partial<Omit<EditorSetup, "content">> & { readonly content?: EditorContent };

/** The setup of a field that holds the given Markdown, with everything else at rest. */
export function setupFor(markdown: string, overrides: SetupOverrides = {}): EditorSetup {
    return {
        content: { kind: "markdown", markdown },
        mode: "edit",
        readOnly: false,
        columnLimit: null,
        label: "Comment",
        placeholder: "",
        describedBy: null,
        strings: DEFAULT_PREVIEW_STRINGS,
        openLink: null,
        ...overrides,
    };
}

/** The content of a field nothing but the column knows: its text, written as Markdown where that can be done. */
export function contentOfColumn(columnText: string): EditorContent {
    const markdown = formattingFor(columnText, "");
    return markdown === null ? plainContent(columnText, "too-long") : { kind: "markdown", markdown };
}

/** A state whose syntax tree is complete, and whose preview was drawn from it. */
export function stateFor(markdown: string, overrides: SetupOverrides = {}): EditorState {
    return parsed(createEditorState(setupFor(markdown, overrides)));
}

/** The same state with its parse finished. */
export function parsed(state: EditorState): EditorState {
    if (ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS) === null) {
        // A field without formatting has no language, and nothing to finish.
        return state;
    }
    // The finished tree reaches the state with its next transaction.
    return state.update({}).state;
}

/** The finished syntax tree of a state, or null for a field without formatting. */
export function treeOf(state: EditorState): Tree | null {
    return ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS);
}

const mounted: EditorView[] = [];

/** Mounts an editor in the page, dispatching the way the component does. */
export function mount(markdown: string, overrides: SetupOverrides = {}, listeners: Extension = []): EditorView {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
        parent,
        state: createEditorState(setupFor(markdown, overrides), listeners),
        dispatchTransactions(transactions, target) {
            applyUnlessLocked(transactions, target);
        },
    });
    mounted.push(view);
    settle(view);
    return view;
}

/** Finishes the parse of a mounted editor and lets it draw the result. */
export function settle(view: EditorView): void {
    forceParsing(view, view.state.doc.length, PARSE_BUDGET_MS);
}

/** Removes every editor a test mounted. Call it after each test. */
export function unmountAll(): void {
    for (const view of mounted.splice(0)) {
        const parent = view.dom.parentElement;
        view.destroy();
        parent?.remove();
    }
}

/**
 * Gives the editor the focus, and lets it notice. The editor compares what it
 * believes with what is on its next update, and says what it found in a step
 * of its own right after; that step is awaited, no time is.
 */
export async function focus(view: EditorView): Promise<void> {
    view.focus();
    view.dispatch({});
    await Promise.resolve();
    await Promise.resolve();
    settle(view);
}

/** Takes the focus away again, the same way. */
export async function blur(view: EditorView): Promise<void> {
    view.contentDOM.blur();
    view.dispatch({});
    await Promise.resolve();
    await Promise.resolve();
    settle(view);
}

/** Puts the caret at a position of the document. */
export function caretAt(view: EditorView, position: number): void {
    view.dispatch({ selection: { anchor: position } });
    settle(view);
}

/** One thing the preview draws. */
export interface Drawn {
    readonly from: number;
    readonly to: number;
    /** `mark`, `line`, `hide` for a hidden stretch, or `widget` for something shown in its place. */
    readonly kind: "mark" | "line" | "hide" | "widget";
    /** The class of a mark or a line; the name of a widget's class otherwise. */
    readonly name: string;
    /** The element a mark is drawn as, when it is not a span. */
    readonly tag: string | null;
    readonly attributes: Readonly<Record<string, string>>;
    /** The stretch of the document it covers. */
    readonly text: string;
}

interface DecorationSpec {
    readonly class?: string;
    readonly tagName?: string;
    readonly attributes?: Record<string, string>;
    readonly widget?: object;
}

/** Everything the preview of a state draws, in document order. */
export function drawn(state: EditorState): readonly Drawn[] {
    const result: Drawn[] = [];
    const cursor = previewOf(state).iter();
    while (cursor.value !== null) {
        const spec = cursor.value.spec as DecorationSpec;
        const { from, to } = cursor;
        const text = state.doc.sliceString(from, to);
        const attributes = spec.attributes ?? {};
        if (spec.widget !== undefined) {
            result.push({ from, to, kind: "widget", name: spec.widget.constructor.name, tag: null, attributes, text });
        } else if (spec.class === undefined) {
            result.push({ from, to, kind: "hide", name: "", tag: null, attributes, text });
        } else {
            const kind = from === to ? "line" : "mark";
            result.push({ from, to, kind, name: spec.class, tag: spec.tagName ?? null, attributes, text });
        }
        cursor.next();
    }
    return result;
}

/** The stretches of the document the preview hides, as they are written. */
export function hidden(state: EditorState): readonly string[] {
    return drawn(state)
        .filter((item) => item.kind === "hide")
        .map((item) => item.text);
}

/** What the preview draws with a class, as the text each stretch covers. */
export function styled(state: EditorState, className: string): readonly string[] {
    return drawn(state)
        .filter((item) => item.kind === "mark" && item.name.split(" ").includes(className))
        .map((item) => item.text);
}

/** The classes the preview gives the line a position stands in. */
export function lineClasses(state: EditorState, position: number): readonly string[] {
    const line = state.doc.lineAt(position);
    return drawn(state)
        .filter((item) => item.kind === "line" && item.from === line.from)
        .flatMap((item) => item.name.split(" "));
}

/** The widgets the preview shows, by the name of their class. */
export function widgets(state: EditorState, name?: string): readonly Drawn[] {
    return drawn(state).filter((item) => item.kind === "widget" && (name === undefined || item.name === name));
}

/** The anchors the preview draws. */
export function anchors(state: EditorState): readonly Drawn[] {
    return drawn(state).filter((item) => item.tag === "a");
}

/** The text of the document. */
export function docOf(view: EditorView): string {
    return view.state.doc.toString();
}

/** What a clipboard or a drag carries, as the editor's handlers read it. */
export function transfer(data: Readonly<Record<string, string>>, files: readonly File[] = []): DataTransfer {
    const carried = {
        getData: (type: string): string => data[type] ?? (type === "Text" ? (data["text/plain"] ?? "") : ""),
        types: Object.keys(data),
        files,
        items: [],
    };
    return carried as unknown as DataTransfer;
}

/** A clipboard or a drag that can be written to, and what is on it. */
export function carrier(): { readonly data: Record<string, string>; readonly transfer: DataTransfer } {
    const data: Record<string, string> = {};
    const named = (type: string): string => (type === "Text" ? "text/plain" : type);
    const written = {
        data,
        files: [],
        items: [],
        effectAllowed: "all",
        getData: (type: string): string => data[named(type)] ?? "",
        setData: (type: string, text: string): void => {
            data[named(type)] = text;
        },
        clearData: (): void => {
            for (const type of Object.keys(data)) {
                Reflect.deleteProperty(data, type);
            }
        },
    };
    return { data, transfer: written as unknown as DataTransfer };
}

/** Copies or cuts what is selected, as a browser does. Returns what is on the clipboard then. */
export async function take(view: EditorView, how: "copy" | "cut" = "copy"): Promise<Record<string, string>> {
    await focus(view);
    const { data, transfer: clipboardData } = carrier();
    const event = new Event(how, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    view.contentDOM.dispatchEvent(event);
    settle(view);
    return data;
}

/** Pastes into the editor as a browser does: one event, carrying the clipboard. Returns whether it was taken. */
export function paste(view: EditorView, data: Readonly<Record<string, string>>): boolean {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: transfer(data) });
    view.contentDOM.dispatchEvent(event);
    settle(view);
    return event.defaultPrevented;
}

/** Presses a key in the editor. Returns whether the editor took it. */
export function press(view: EditorView, key: string, modifiers: KeyboardEventInit = {}): boolean {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
    view.contentDOM.dispatchEvent(event);
    settle(view);
    return event.defaultPrevented;
}

/**
 * Keeps one known line out of the error console, and lets every other through.
 *
 * Fluent as this package locks it brings two copies of keyborg: one for its
 * focus outline, one inside tabster. They keep their entries under the same
 * name on the window without knowing each other's, so in a development build
 * every tab list that is taken off the page reports an instance "disposed
 * incorrectly". Nothing is wrong with the field, and the control gets Fluent
 * from the platform, not from this lockfile.
 */
export function withoutKeyborgNoise(): void {
    beforeEach(() => {
        const original = console.error.bind(console);
        jest.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
            const [first] = args;
            if (typeof first === "string" && /^Keyborg instance \S+ is being disposed incorrectly\.$/.test(first)) {
                return;
            }
            original(...args);
        });
    });
}
