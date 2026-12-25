/**
 * The picker in the component that shows a field: what the form does to the
 * field reaches it. The other tests build the editor themselves.
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { MarkdownEditor } from "../../src/components/MarkdownEditor";
import type { MarkdownEditorProps } from "../../src/components/MarkdownEditor";
import type { MentionChange, MentionDirectory } from "../../src/domain/mentionTypes";
import type { UserSuggestion } from "../../src/domain/userSearch";
import { plainContent } from "../../src/editor/content";
import type { EditorContent } from "../../src/editor/content";
import { LOOKUP_DELAY } from "../../src/editor/mentions/lookup";
import { mentionPicker } from "../../src/editor/mentions/mentionPicker";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";
import { press, saidBy } from "../editor/support";
import { DANA, DANA_WINTER, ERIKA, ManualSearch, OTHER_DANA_WINTER, STRINGS, flush, personOf } from "./support";

const markdown = (text: string): EditorContent => ({ kind: "markdown", markdown: text });

let container: HTMLDivElement;
let search: ManualSearch;
let directory: MentionDirectory;
let changes: MentionChange[];
let props: MarkdownEditorProps;

beforeEach(() => {
    jest.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    search = new ManualSearch();
    directory = [];
    changes = [];
    props = {
        content: markdown(""),
        revision: 1,
        mode: "edit",
        readOnly: false,
        masked: false,
        label: "Comment",
        onChange: () => undefined,
        additions: [
            mentionPicker({
                directory: () => directory,
                enabled: () => true,
                search,
                maxPeople: 100,
                strings: STRINGS,
                open: null,
                onChange: (change) => {
                    changes.push(change);
                },
            }),
        ],
    };
});

afterEach(() => {
    act(() => {
        ReactDOM.unmountComponentAtNode(container);
    });
    container.remove();
    jest.useRealTimers();
});

function render(next: Partial<MarkdownEditorProps> = {}): void {
    props = { ...props, ...next };
    act(() => {
        ReactDOM.render(<MarkdownEditor {...props} />, container);
    });
}

function editor(): EditorView {
    const dom = container.querySelector<HTMLElement>(".cm-editor");
    const view = dom === null ? null : EditorView.findFromDOM(dom);
    if (view === null) {
        throw new Error("no editor is mounted");
    }
    return view;
}

/** Types at the end of the text, a character at a time, and lets the typing settle. */
async function type(text: string): Promise<void> {
    await act(async () => {
        for (const insert of text) {
            const { length } = editor().state.doc;
            editor().dispatch({
                changes: { from: length, insert },
                selection: { anchor: length + 1 },
                userEvent: "input.type",
            });
        }
        jest.advanceTimersByTime(LOOKUP_DELAY);
        await flush();
    });
}

async function answer(users: readonly UserSuggestion[]): Promise<void> {
    await act(() => search.answer(users));
}

const box = (): Element | null => container.querySelector(".cm-ay-people");
const shown = (): string[] => [...container.querySelectorAll(".cm-ay-mention")].map(saidBy);

it("writes a pick into the field, and tells of it", async () => {
    render();
    await type("Hallo @Da");
    await answer([DANA]);
    act(() => {
        press(editor(), "Enter");
    });
    expect(editor().state.doc.toString()).toBe("Hallo @Dana ");
    expect(changes).toEqual([{ directory: [personOf(DANA)], picked: personOf(DANA) }]);
});

it("knows who belongs to another text that is handed in, and forgets who was being asked for", async () => {
    render({ content: markdown("Hallo @Dana ") });
    expect(shown()).toEqual([]);
    await type("@Er");
    expect(box()).not.toBeNull();

    directory = [personOf(DANA)];
    render({ content: markdown("Neu: @Dana "), revision: 2 });
    expect(shown()).toEqual(["@Dana"]);
    expect(box()).toBeNull();

    // The question that was on its way is the only one until it is answered.
    await type("@Da");
    expect(search.asked).toEqual(["Er"]);
    await answer([ERIKA]);
    expect(search.asked).toEqual(["Er", "Da"]);
    expect(search.mostOpen).toBe(1);
    await answer([DANA]);
    expect(container.querySelectorAll("[role=option]")).toHaveLength(1);
});

it("knows who belongs to the text when a revision brings the same one, and keeps the text and the question", async () => {
    render({ content: markdown("Hallo @Dana ") });
    await type("@Er");
    directory = [personOf(DANA)];
    render({ content: markdown("Hallo @Dana @Er"), revision: 2 });
    expect(shown()).toEqual(["@Dana"]);
    expect(changes).toEqual([{ directory: [personOf(DANA)], picked: null }]);
    expect(box()).not.toBeNull();
    await answer([ERIKA]);
    expect(container.querySelectorAll("[role=option]")).toHaveLength(1);
});

it("leaves the people of a text alone while another one waits for the focus to go", async () => {
    directory = [personOf(DANA_WINTER)];
    render({ content: markdown("Hallo @Dana Winter ") });
    await act(async () => {
        editor().focus();
        editor().dispatch({});
        await flush();
    });

    // The controller answers for the new text already, and every drawing builds a state to compare.
    directory = [personOf(OTHER_DANA_WINTER)];
    render({ content: markdown("Neu: @Dana Winter "), revision: 2 });
    render();
    expect(editor().state.doc.toString()).toBe("Hallo @Dana Winter ");
    await type("@Er");
    await answer([ERIKA]);
    act(() => {
        press(editor(), "Enter");
    });
    expect(changes).toEqual([
        { directory: [personOf(DANA_WINTER), personOf(ERIKA)], picked: personOf(ERIKA) },
    ]);
    expect(search.asked).toEqual(["Er"]);
});

it("hears of a lock and of other people in one step, and looks nobody up after it", async () => {
    render({ content: markdown("Hallo @Dana ") });
    await type("@Er");
    directory = [personOf(DANA)];
    render({ content: markdown("Hallo @Dana @Er"), revision: 2, readOnly: true });
    expect(shown()).toEqual(["@Dana"]);
    expect(box()).toBeNull();
    await answer([ERIKA]);
    expect(box()).toBeNull();
    expect(editor().state.doc.toString()).toBe("Hallo @Dana @Er");
});

it.each([
    ["locked", { readOnly: true }],
    ["masked", { masked: true }],
])("offers nobody any more once the field is %s, and has nobody looked up", async (_what, next) => {
    render();
    await type("@Da");
    expect(box()).not.toBeNull();
    render(next);
    expect(box()).toBeNull();
    await answer([DANA]);
    expect(box()).toBeNull();
    expect(changes).toEqual([]);

    render({ readOnly: false, masked: false });
    expect(box()).toBeNull();
    expect(search.asked).toEqual(["Da"]);
});

it("says that people can be mentioned as soon as a field without formatting is unlocked", () => {
    const { mentionHint } = DEFAULT_MARKDOWN_FIELD_STRINGS;
    render({ content: plainContent("Hallo", "unformatted"), formatting: false, readOnly: true });
    expect(container.textContent).not.toContain(mentionHint);
    render({ readOnly: false });
    expect(container.textContent).toContain(mentionHint);
});

it("goes when something fails on a key that puts the caret at a sign, and takes no character with it", async () => {
    const failing = StateField.define<null>({
        create: () => null,
        update: (value, transaction) => {
            if (transaction.isUserEvent("delete")) {
                throw new Error("not to be had");
            }
            return value;
        },
    });
    directory = [personOf(DANA)];
    render({ content: markdown("Hallo @ Dana"), additions: [...(props.additions ?? []), failing] });
    act(() => {
        editor().dispatch({ selection: { anchor: 8 } });
        press(editor(), "Backspace");
    });
    expect(editor().state.doc.toString()).toBe("Hallo @Dana");
    expect(shown()).toEqual([]);
    await type("!");
    expect(editor().state.doc.toString()).toBe("Hallo @Dana!");
});
