/**
 * A field that is plain text on purpose: a text field, in which every character
 * is the one it is.
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { EditorView } from "@codemirror/view";

import { MarkdownEditor } from "../../src/components/MarkdownEditor";
import type { FieldStatus, MarkdownEditorProps } from "../../src/components/MarkdownEditor";
import * as plainText from "../../src/domain/plainText";
import { MAX_TEXT_LENGTH } from "../../src/domain/plainText";
import { contentAfter, plainContent } from "../../src/editor/content";
import type { EditorChange, EditorContent, PlainReason } from "../../src/editor/content";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";

/** Text that Markdown would make something else of. */
const SIGNS = "# Titel\n\n**fett** und [x](y)\n- [ ] offen\n\\* \\\\ &amp `code` ==a== ~~b~~ 1. eins";

let container: HTMLDivElement;
let changes: EditorChange[];
let statuses: FieldStatus[];
let props: MarkdownEditorProps;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    changes = [];
    statuses = [];
    props = {
        content: plainContent("", "unformatted"),
        revision: 1,
        mode: "edit",
        formatting: false,
        readOnly: false,
        masked: false,
        label: "Comment",
        onChange: (change) => {
            changes.push(change);
        },
        onStatus: (status) => {
            statuses.push(status);
        },
    };
});

afterEach(() => {
    act(() => {
        ReactDOM.unmountComponentAtNode(container);
    });
    container.remove();
    jest.restoreAllMocks();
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

function text(): string {
    return editor().state.doc.toString();
}

function type(insert: string): void {
    act(() => {
        editor().dispatch({ changes: { from: editor().state.doc.length, insert }, userEvent: "input.type" });
    });
}

function messages(): string[] {
    return [...container.querySelectorAll('[role="status"] > *')].map((element) => element.textContent ?? "");
}

/** The elements the preview draws with, and the classes it draws by. */
function formattingShown(): readonly Element[] {
    return [...container.querySelectorAll('[class*="cm-ay-"]:not(.cm-editor), .cm-content a, .cm-content input')];
}

describe("a field without formatting", () => {
    it("shows its text as it is written, and nothing else", () => {
        render({ content: plainContent(SIGNS, "unformatted") });

        expect(text()).toBe(SIGNS);
        expect([...container.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n")).toBe(SIGNS);
        expect(formattingShown()).toEqual([]);
    });

    it("reports what is typed character for character, and no Markdown", () => {
        render();

        type(SIGNS);

        expect(changes).toEqual([{ markdown: null, plainText: SIGNS, projection: null, reason: "unformatted" }]);
    });

    it("gives back what it takes in, however often it is built", () => {
        render();
        type(SIGNS);

        for (let round = 0; round < 3; round++) {
            const last = changes[changes.length - 1];
            if (last === undefined) {
                throw new Error("nothing was reported");
            }
            render({ masked: true });
            render({ masked: false, content: contentAfter(last) });
            expect(text()).toBe(SIGNS);
            type("*");
            act(() => {
                editor().dispatch({ changes: { from: SIGNS.length, to: SIGNS.length + 1 }, userEvent: "delete.backward" });
            });
        }

        expect(changes[changes.length - 1]?.plainText).toBe(SIGNS);
    });

    it("reads nothing as Markdown", () => {
        const read = jest.spyOn(plainText, "readMarkdown");

        render({ content: plainContent(SIGNS, "unformatted") });
        type("**mehr**");
        render({ content: plainContent(`${SIGNS}\n> neu`, "unformatted"), revision: 2 });
        type("**mehr**");

        expect(read).not.toHaveBeenCalled();
    });

    it("takes even content that is called Markdown character for character", () => {
        const read = jest.spyOn(plainText, "readMarkdown");
        const content: EditorContent = { kind: "markdown", markdown: "**a** \\* b" };

        render({ content });
        type("!");

        expect(text()).toBe("**a** \\* b!");
        expect(changes).toEqual([{ markdown: null, plainText: "**a** \\* b!", projection: null, reason: "unformatted" }]);
        expect(read).not.toHaveBeenCalled();
    });

    it.each<PlainReason>(["unformatted", "loading", "too-long", "unreadable", "limit", "error"])(
        "says nothing about formatting when it is handed its text for the reason %s",
        (reason) => {
            render({ content: plainContent("**a**", reason) });
            type("b");

            expect(messages()).toEqual([]);
        },
    );

    it("takes more text than could be formatted, and says nothing about that", () => {
        render({ content: plainContent("a".repeat(MAX_TEXT_LENGTH), "unformatted") });

        type("**b**");

        expect(changes.map((change) => change.plainText)).toEqual([`${"a".repeat(MAX_TEXT_LENGTH)}**b**`]);
        expect(messages()).toEqual([]);
        expect(statuses[statuses.length - 1]).toMatchObject({ dropped: false, nearLimit: false });
    });

    it("still counts what the column takes, and takes no more", () => {
        render({ content: plainContent("**a**", "unformatted"), columnLimit: 7 });

        type("bc");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.charactersLeft(0));
        type("d");

        expect(text()).toBe("**a**bc");
        expect(messages()).toEqual([DEFAULT_MARKDOWN_FIELD_STRINGS.notices["column-full"]]);
    });

    it("does not tell of keys that open links and tick tasks", () => {
        render();

        expect(editor().contentDOM.getAttribute("aria-label")).toBe("Comment");
        expect(editor().contentDOM.hasAttribute("aria-describedby")).toBe(false);
        expect(container.textContent).not.toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.keyboardHint);
    });

    it.each(["edit", "source", "read"] as const)("has one way of being shown, whatever mode it is handed: %s", (mode) => {
        render({ content: plainContent("**a**", "unformatted"), mode });

        type("b");

        expect(editor().dom.classList.contains("cm-ay-mode-edit")).toBe(true);
        expect(text()).toBe("**a**b");
    });

    it("can be locked", () => {
        render({ content: plainContent("**a**", "unformatted"), readOnly: true });

        type("b");

        expect(text()).toBe("**a**");
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("false");
    });
});

describe("whether a field has formatting", () => {
    it("is settled when it is built: turned off later, it keeps its formatting", () => {
        render({ formatting: true, content: { kind: "markdown", markdown: "**a**" } });

        render({ formatting: false });
        type("b");

        expect(changes[0]).toMatchObject({ markdown: "**a**b", plainText: "ab" });
        render({ masked: true });
        render({ masked: false, content: { kind: "markdown", markdown: "**a**b" } });
        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("a");
    });

    it("is settled when it is built: turned on later, it stays the text it is", () => {
        render({ content: plainContent("**a**", "unformatted") });

        render({ formatting: true });
        type("b");
        render({ formatting: undefined, content: { kind: "markdown", markdown: "**c**" }, revision: 2 });

        expect(changes[0]).toMatchObject({ markdown: null, plainText: "**a**b" });
        expect(text()).toBe("**c**");
        expect(formattingShown()).toEqual([]);
    });

    it("is yes when nothing is said about it", () => {
        render({ formatting: undefined, content: { kind: "markdown", markdown: "**a**" } });

        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("a");
    });
});
