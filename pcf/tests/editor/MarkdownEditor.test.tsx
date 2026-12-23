import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { redo, undo } from "@codemirror/commands";
import { forceParsing } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

import { MarkdownEditor } from "../../src/components/MarkdownEditor";
import type { FieldStatus, MarkdownEditorProps } from "../../src/components/MarkdownEditor";
import { MAX_TEXT_LENGTH, plainOffsetAt, readMarkdown } from "../../src/domain/plainText";
import { contentAfter } from "../../src/editor/content";
import type { EditorChange, EditorContent } from "../../src/editor/content";
import { focused } from "../../src/editor/fieldState";
import { MAX_PASTE_HTML_LENGTH } from "../../src/domain/pasteToMarkdown";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";
import { transfer } from "./support";

let container: HTMLDivElement;
let changes: EditorChange[];
let blurs: number;
let statuses: FieldStatus[];
let props: MarkdownEditorProps;

const markdown = (text: string): EditorContent => ({ kind: "markdown", markdown: text });

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    changes = [];
    blurs = 0;
    statuses = [];
    props = {
        content: markdown(""),
        revision: 1,
        mode: "edit",
        readOnly: false,
        masked: false,
        label: "Comment",
        onChange: (change) => {
            changes.push(change);
        },
        onBlur: () => {
            blurs += 1;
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
});

/** Renders the editor with the props held so far, changed by `next`. */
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
    forceParsing(view, view.state.doc.length, 600_000);
    return view;
}

function text(): string {
    return editor().state.doc.toString();
}

/** Types at the end of the document, as one keystroke's change. */
function type(insert: string, from = editor().state.doc.length, to = from): void {
    act(() => {
        editor().dispatch({ changes: { from, to, insert }, userEvent: "input.type" });
    });
}

async function focusEditor(): Promise<void> {
    await act(async () => {
        const view = editor();
        view.focus();
        view.dispatch({});
        await Promise.resolve();
        await Promise.resolve();
    });
}

async function blurEditor(): Promise<void> {
    await act(async () => {
        editor().contentDOM.blur();
        await Promise.resolve();
        await Promise.resolve();
    });
}

function messages(): string[] {
    return [...container.querySelectorAll('[role="status"] > *')].map((element) => element.textContent ?? "");
}

describe("what the editor shows", () => {
    it("is the content it was handed", () => {
        render({ content: markdown("# Titel\n\nEin **fetter** Satz.") });

        expect(text()).toBe("# Titel\n\nEin **fetter** Satz.");
        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("fetter");
    });

    it("holds Markdown with one kind of line end, whatever it was handed", () => {
        render({ content: markdown("eins\r\nzwei\rdrei") });

        expect(text()).toBe("eins\nzwei\ndrei");
    });

    it("has the name it was given, and names what describes it", () => {
        render({ content: markdown("a"), label: "Internal note" });
        const content = editor().contentDOM;
        const describedBy = content.getAttribute("aria-describedby") ?? "";

        expect(content.getAttribute("aria-label")).toBe("Internal note");
        expect(content.getAttribute("role")).toBe("textbox");
        expect(content.getAttribute("aria-multiline")).toBe("true");
        expect(document.getElementById(describedBy)?.textContent).toBe(DEFAULT_MARKDOWN_FIELD_STRINGS.keyboardHint);
    });

    it("gives two editors on one page ids of their own", () => {
        const second = document.createElement("div");
        document.body.appendChild(second);
        render({ content: markdown("a") });
        act(() => {
            ReactDOM.render(<MarkdownEditor {...props} />, second);
        });

        const ids = [container, second].map((root) => root.querySelector(".cm-content")?.getAttribute("aria-describedby"));

        expect(ids[0]).toBeTruthy();
        expect(ids[0]).not.toBe(ids[1]);
        expect(document.querySelectorAll(`[id="${ids[0] ?? ""}"]`)).toHaveLength(1);
        act(() => {
            ReactDOM.unmountComponentAtNode(second);
        });
        second.remove();
    });

    it("starts at the height its rows ask for", () => {
        render({ content: markdown("a"), minRows: 7 });

        expect(container.querySelector<HTMLElement>("[data-ayonto-editor]")?.style.minHeight).toContain("calc(7 *");
    });
});

describe("a change made in the editor", () => {
    it("is reported with its Markdown, its plain text and its projection", () => {
        render({ content: markdown("Ein ") });

        type("**fetter** Satz");

        expect(changes).toEqual([
            {
                markdown: "Ein **fetter** Satz",
                plainText: "Ein fetter Satz",
                projection: readMarkdown("Ein **fetter** Satz").projection,
            },
        ]);
    });

    it("is reported once, and every one of them", () => {
        render({ content: markdown("") });

        type("a");
        type("b");
        type("c");

        expect(changes.map((change) => change.markdown)).toEqual(["a", "ab", "abc"]);
    });

    it("is reported when only the formatting changed", () => {
        render({ content: markdown("fett") });

        type("**", 0);
        type("**");

        expect(changes.map((change) => change.plainText)).toEqual(["**fett", "fett"]);
        expect(changes[1]?.markdown).toBe("**fett**");
    });

    it("is not reported for what is no change: a caret that moves, a mode that changes", () => {
        render({ content: markdown("abc") });

        act(() => {
            editor().dispatch({ selection: { anchor: 2 } });
        });
        render({ mode: "source" });
        render({ mode: "read" });

        expect(changes).toEqual([]);
    });

    it("is not reported when the content is replaced from outside", () => {
        render({ content: markdown("alt") });

        render({ content: markdown("neu"), revision: 2 });

        expect(text()).toBe("neu");
        expect(changes).toEqual([]);
    });

    it("is reported as plain text, with no Markdown, once the field has lost its formatting", () => {
        render({ content: markdown("a".repeat(MAX_TEXT_LENGTH)) });

        type("<b>");

        expect(changes).toEqual([
            {
                markdown: null,
                plainText: `${"a".repeat(MAX_TEXT_LENGTH)}‹b›`,
                projection: null,
                reason: "too-long",
            },
        ]);
    });

    it("may be answered at once with new content", () => {
        // Whoever is told of a change may replace the content from inside the telling.
        render({
            content: markdown("a"),
            onChange: (change) => {
                changes.push(change);
                if (change.markdown === "ab") {
                    render({ content: markdown("ersetzt"), revision: 2 });
                }
            },
        });

        type("b");

        expect(text()).toBe("ersetzt");
    });

    it("may be answered at once by taking the editor off the page", () => {
        render({
            content: markdown("vertraulich"),
            onChange: (change) => {
                changes.push(change);
                render({ masked: true });
            },
        });

        type(" und mehr");

        expect(changes).toHaveLength(1);
        expect(container.querySelector(".cm-editor")).toBeNull();
        expect(container.textContent).not.toContain("vertraulich");
    });

    it("stays usable, and still says where it stands, when the one it tells fails", () => {
        const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
        render({
            content: markdown(""),
            columnLimit: 10,
            onChange: () => {
                throw new Error("a fault in the caller");
            },
        });

        type("abc");
        type("def");

        expect(text()).toBe("abcdef");
        expect(statuses[statuses.length - 1]).toEqual({ plain: null, dropped: false, nearLimit: false, remaining: 4 });
        expect(logged).toHaveBeenCalledTimes(2);
        logged.mockRestore();
    });
});

describe("content replaced from outside", () => {
    it("is taken when the count changes", () => {
        render({ content: markdown("eins") });

        render({ content: markdown("zwei"), revision: 2 });

        expect(text()).toBe("zwei");
    });

    it("is not taken while the count stays, whatever is handed in", () => {
        render({ content: markdown("eins") });
        type(" und mehr");

        render({ content: markdown("etwas anderes") });

        expect(text()).toBe("eins und mehr");
    });

    it("starts a history of its own", () => {
        render({ content: markdown("eins") });
        type(" getippt");
        render({ content: markdown("zwei"), revision: 2 });

        act(() => {
            undo(editor());
            redo(editor());
        });

        expect(text()).toBe("zwei");
        expect(changes.map((change) => change.markdown)).toEqual(["eins getippt"]);
    });

    it("waits while the caret is in the text, and is taken when it leaves", async () => {
        render({ content: markdown("eins") });
        await focusEditor();

        render({ content: markdown("von aussen"), revision: 2 });
        expect(text()).toBe("eins");

        await blurEditor();

        expect(text()).toBe("von aussen");
        expect(blurs).toBe(1);
        expect(changes).toEqual([]);
    });

    it("is dropped when the person types before the caret leaves", async () => {
        render({ content: markdown("eins") });
        await focusEditor();
        render({ content: markdown("von aussen"), revision: 2 });

        type(" und getippt");
        await blurEditor();

        expect(text()).toBe("eins und getippt");
        expect(changes.map((change) => change.markdown)).toEqual(["eins und getippt"]);
    });

    it("takes the newest of several that arrived while it waited", async () => {
        render({ content: markdown("eins") });
        await focusEditor();
        render({ content: markdown("zwei"), revision: 2 });
        render({ content: markdown("drei"), revision: 3 });

        await blurEditor();

        expect(text()).toBe("drei");
    });

    it("is taken at once by a locked field, also with the caret in it: nobody types there", async () => {
        render({ content: markdown("eins"), readOnly: true });
        act(() => {
            // A locked text can be focused and selected, to be read and copied.
            editor().contentDOM.tabIndex = 0;
        });
        await focusEditor();
        expect(editor().hasFocus).toBe(true);

        render({ content: markdown("von aussen"), revision: 2 });

        expect(text()).toBe("von aussen");
        expect(changes).toEqual([]);
    });

    it("is taken at once when the field is locked while it waits", async () => {
        render({ content: markdown("eins") });
        await focusEditor();
        render({ content: markdown("von aussen"), revision: 2 });
        expect(text()).toBe("eins");

        render({ readOnly: true });

        expect(text()).toBe("von aussen");
    });

    it.each([
        ["a lock", { readOnly: true }],
        ["the mode for reading", { mode: "read" as const }],
        ["a lock on the source view", { readOnly: true, mode: "source" as const }],
    ])("is taken at once when it comes together with %s", async (_what, locking) => {
        render({ content: markdown("eins") });
        await focusEditor();

        render({ content: markdown("von aussen"), revision: 2, ...locking });

        expect(text()).toBe("von aussen");
    });

    it("is taken at once by a field nobody is in", () => {
        render({ content: markdown("eins") });

        render({ content: markdown("zwei"), revision: 2 });
        render({ content: markdown("drei"), revision: 3 });

        expect(text()).toBe("drei");
    });

    describe("with the text the field shows", () => {
        const plain = (value: string): EditorContent => ({ kind: "plain", text: value, reason: "loading" });

        it("is taken at once with the caret in it, and the caret stays at its place in the text", async () => {
            render({ content: plain("eins fett zwei") });
            await focusEditor();
            act(() => {
                editor().dispatch({ selection: { anchor: 5, head: 9 } });
            });

            render({ content: markdown("eins **fett** zwei"), revision: 2 });

            expect(text()).toBe("eins **fett** zwei");
            const { from, to } = editor().state.selection.main;
            const { projection } = readMarkdown(text());
            expect([from, to].map((at) => (projection === null ? null : plainOffsetAt(projection, at, "before")))).toEqual([5, 9]);
            expect(editor().hasFocus).toBe(true);
            // The new state knows of the focus: the line at the caret shows its marks.
            expect(editor().state.field(focused)).toBe(true);
            expect(changes).toEqual([]);
        });

        it("is taken at once as plain text, too, and the caret stays", async () => {
            render({ content: markdown("eins **fett** zwei") });
            await focusEditor();
            act(() => {
                editor().dispatch({ selection: { anchor: 14 } });
            });

            render({ content: plain("eins fett zwei"), revision: 2 });

            expect(text()).toBe("eins fett zwei");
            expect(editor().state.selection.main.head).toBe(10);
        });

        it("can go on being typed into, and is dropped by nothing", async () => {
            render({ content: plain("eins") });
            await focusEditor();
            type(" zwei");

            render({ content: markdown("**eins** zwei"), revision: 2 });
            type("!", editor().state.selection.main.head);

            expect(changes.map((change) => change.markdown)).toEqual([null, `${text()}`]);
            expect(readMarkdown(text()).projection?.text).toHaveLength(10);
        });

        it("waits while a character is being composed", async () => {
            render({ content: plain("eins") });
            await focusEditor();
            const composing = jest.spyOn(editor(), "composing", "get").mockReturnValue(true);

            render({ content: markdown("**eins**"), revision: 2 });
            expect(text()).toBe("eins");

            composing.mockRestore();
            await blurEditor();
            expect(text()).toBe("**eins**");
        });
    });

    it("keeps the history where it is the very content the field holds", () => {
        render({ content: markdown("eins") });
        type(" getippt");

        render({ content: markdown("eins getippt"), revision: 2 });
        act(() => {
            undo(editor());
        });

        expect(text()).toBe("eins");
    });

    it("follows the lock and the mode, too, where it changes nothing", () => {
        render({ content: markdown("eins") });

        render({ content: markdown("eins"), revision: 2, readOnly: true, mode: "source" });

        expect(editor().state.readOnly).toBe(true);
        expect(container.querySelector(".cm-ay-mode-source")).not.toBeNull();
    });

    it("can be plain text, and Markdown again after that", () => {
        render({ content: markdown("**a**") });

        render({ content: { kind: "plain", text: "**kein** Markdown", reason: "limit" }, revision: 2 });
        expect(text()).toBe("**kein** Markdown");
        expect(container.querySelector(".cm-ay-strong")).toBeNull();

        render({ content: markdown("**b**"), revision: 3 });
        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("b");
    });
});

describe("leaving the editor", () => {
    it("is reported", async () => {
        render({ content: markdown("a") });
        await focusEditor();
        expect(blurs).toBe(0);

        await blurEditor();

        expect(blurs).toBe(1);
    });
});

describe("the mode and the lock", () => {
    it("follow what is handed in, on the editor that is there", () => {
        render({ content: markdown("**a**") });
        const view = editor();
        type(" b");

        render({ mode: "source" });
        expect(view.dom.classList.contains("cm-ay-mode-source")).toBe(true);

        render({ mode: "read" });
        expect(view.contentDOM.getAttribute("contenteditable")).toBe("false");

        render({ mode: "edit" });
        expect(editor()).toBe(view);
        expect(view.contentDOM.getAttribute("contenteditable")).toBe("true");
        expect(text()).toBe("**a** b");
    });

    it("lock a field that is read-only, and unlock it again", () => {
        render({ content: markdown("a"), readOnly: true });
        expect(editor().state.readOnly).toBe(true);
        type("x");
        expect(text()).toBe("a");

        render({ readOnly: false });
        type("x");

        expect(text()).toBe("ax");
    });
});

describe("a field whose value may not be read", () => {
    const secret = "Geheimer **Wert** 4711";

    it("has no editor, and nothing of the value anywhere on the page", () => {
        render({ content: markdown(secret), masked: true });

        expect(container.querySelector(".cm-editor")).toBeNull();
        expect(container.innerHTML).not.toContain("Geheim");
        expect(container.innerHTML).not.toContain("4711");
        expect(document.body.innerHTML).not.toContain("4711");
    });

    it("shows a stand-in under the field's name", () => {
        render({ content: markdown(secret), masked: true, label: "Internal note" });

        const shown = container.querySelector('[aria-label="Internal note"]');

        expect(shown?.textContent).toBe(DEFAULT_MARKDOWN_FIELD_STRINGS.maskedValue);
    });

    it("takes the value off the page when it is masked while it is shown", () => {
        render({ content: markdown(secret) });
        expect(container.innerHTML).toContain("Geheim");

        render({ masked: true });

        expect(container.querySelector(".cm-editor")).toBeNull();
        expect(container.innerHTML).not.toContain("Geheim");
    });

    it("shows what it is handed once it may be read again", () => {
        render({ content: markdown(secret), masked: true });

        render({ masked: false });

        expect(text()).toBe(secret);
    });

    it("comes back with what was last typed when it is handed that", () => {
        let held = markdown("eins");
        render({
            content: held,
            onChange: (change) => {
                held = contentAfter(change);
            },
        });
        type(" und **mehr**");

        render({ masked: true, content: markdown("") });
        render({ masked: false, content: held });

        expect(text()).toBe("eins und **mehr**");
    });

    it("reports no change and no leaving", () => {
        render({ content: markdown(secret), masked: true });
        render({ masked: false });
        render({ masked: true });

        expect(changes).toEqual([]);
        expect(blurs).toBe(0);
    });
});

describe("what the editor says about its field", () => {
    const strings = DEFAULT_MARKDOWN_FIELD_STRINGS;

    it("is nothing for an ordinary text", () => {
        render({ content: markdown("kurz") });

        expect(messages()).toEqual([]);
        expect(statuses[statuses.length - 1]).toEqual({ plain: null, dropped: false, nearLimit: false, remaining: null });
    });

    it("is announced politely, not urgently", () => {
        render({ content: markdown("kurz") });

        expect(container.querySelector('[role="status"]')?.getAttribute("aria-live")).toBe("polite");
    });

    it.each(["too-long", "unreadable", "limit", "error"] as const)("says why the field has no formatting: %s", (reason) => {
        render({ content: { kind: "plain", text: "reiner Text", reason } });

        expect(messages()).toEqual([strings.plainNotices[reason]]);
        expect(statuses[statuses.length - 1]?.plain).toBe(reason);
    });

    it("says so when a field loses its formatting while it is edited, for as long as undoing it is a way back", () => {
        render({ content: markdown("a".repeat(MAX_TEXT_LENGTH)) });
        expect(messages()).toEqual([strings.nearLimit]);

        type("b");
        expect(messages()).toEqual([strings.droppedNotices["too-long"]]);
        expect(strings.droppedNotices["too-long"]).toMatch(/too long .* undo brings the formatting back/);
        expect(statuses[statuses.length - 1]).toMatchObject({ plain: "too-long", dropped: true });

        // Not with the next keystroke, and not when the text is short again.
        type("c");
        type("", 0, 2000);
        expect(messages()).toEqual([strings.droppedNotices["too-long"]]);

        act(() => {
            undo(editor());
            undo(editor());
            undo(editor());
        });
        expect(messages()).toEqual([strings.nearLimit]);
        expect(statuses[statuses.length - 1]).toMatchObject({ plain: null, dropped: false });
    });

    it("promises no undoing for a field that was handed over as plain text, nor to an editor built anew", () => {
        let held = markdown("a".repeat(MAX_TEXT_LENGTH));
        render({
            content: held,
            onChange: (change) => {
                held = contentAfter(change);
            },
        });
        type("<b>");
        expect(messages()).toEqual([strings.droppedNotices["too-long"]]);

        render({ masked: true, content: markdown("") });
        render({ masked: false, content: held });

        expect(messages()).toEqual([strings.plainNotices["too-long"]]);
        expect(text().endsWith("a‹b›")).toBe(true);
    });

    it("warns from nine tenths of the length limit, and not before", () => {
        render({ content: markdown("a".repeat(8999)) });
        expect(messages()).toEqual([]);

        type("a");

        expect(messages()).toEqual([strings.nearLimit]);
        expect(statuses[statuses.length - 1]).toEqual({ plain: null, dropped: false, nearLimit: true, remaining: null });
    });

    it("counts the characters the column still takes, on the plain text", () => {
        render({ content: markdown("**fett**"), columnLimit: 100 });
        expect(container.textContent).toContain("96 characters left");

        type(" und mehr");

        expect(container.textContent).toContain("87 characters left");
    });

    it("counts nothing for a column that sets no limit", () => {
        render({ content: markdown("**fett**") });

        expect(container.textContent).not.toContain("characters left");
    });

    it("follows a limit that changes", () => {
        render({ content: markdown("abcd"), columnLimit: 100 });

        render({ columnLimit: 50 });

        expect(container.textContent).toContain("46 characters left");
    });

    it("says what it did instead of a paste it could not make, until the next change", () => {
        render({ content: markdown("") });
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", {
            value: transfer({ "text/plain": "reiner Text", "text/html": `<p>${"a".repeat(MAX_PASTE_HTML_LENGTH)}</p>` }),
        });

        act(() => {
            editor().contentDOM.dispatchEvent(event);
        });
        expect(text()).toBe("reiner Text");
        expect(messages()).toEqual([strings.notices["paste-too-large"]]);

        type("!");
        expect(messages()).toEqual([]);
    });

    it("says that the column is full when a change is refused for it", () => {
        render({ content: markdown("12345678"), columnLimit: 10 });

        type("abc");

        expect(text()).toBe("12345678");
        expect(messages()).toEqual([strings.notices["column-full"]]);
        expect(changes).toEqual([]);
    });

    it("uses the words it was given", () => {
        render({
            content: { kind: "plain", text: "x", reason: "too-long" },
            columnLimit: 10,
            strings: {
                ...strings,
                plainNotices: { ...strings.plainNotices, "too-long": "Zu lang." },
                charactersLeft: (remaining) => `noch ${remaining.toString()}`,
            },
        });

        expect(messages()).toEqual(["Zu lang."]);
        expect(container.textContent).toContain("noch 9");
    });
});

describe("taking the editor away", () => {
    it("leaves nothing of it on the page", () => {
        render({ content: markdown("**a**") });

        act(() => {
            ReactDOM.unmountComponentAtNode(container);
        });

        expect(container.innerHTML).toBe("");
    });
});
