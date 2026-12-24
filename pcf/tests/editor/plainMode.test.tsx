/**
 * A field that is plain text on purpose: a text field, in which every character
 * is the one it is.
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

import { MarkdownEditor } from "../../src/components/MarkdownEditor";
import type { FieldStatus, MarkdownEditorProps } from "../../src/components/MarkdownEditor";
import { MarkdownField } from "../../src/components/MarkdownField";
import { MAX_PASTE_HTML_LENGTH } from "../../src/domain/pasteToMarkdown";
import * as plainText from "../../src/domain/plainText";
import { MAX_TEXT_LENGTH, canonicalPlainText } from "../../src/domain/plainText";
import { MARKDOWN_TYPE } from "../../src/editor/clipboard";
import { contentAfter, plainContent } from "../../src/editor/content";
import type { EditorChange, EditorContent, PlainReason } from "../../src/editor/content";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";
import { LOOP_TIMEOUT_MS, seededRandom } from "../support/randomText";
import { blur, carrier, focus, mount, paste, press, take, unmountAll, withoutKeyborgNoise } from "./support";

withoutKeyborgNoise();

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
    unmountAll();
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

    it("reports nothing when it is only opened, whatever its canonical form would be", async () => {
        const column = "a < b & <c> &lt; \u0001 d";
        expect(canonicalPlainText(column)).not.toBe(column);

        render({ content: plainContent(column, "unformatted") });
        await act(() => focus(editor()));
        act(() => {
            editor().dispatch({ selection: { anchor: 3 } });
        });
        await act(() => blur(editor()));
        render({ content: plainContent(column, "unformatted"), revision: 2 });
        render({ readOnly: true });
        render({ readOnly: false });

        expect(changes).toEqual([]);
        expect(text()).toBe(canonicalPlainText(column));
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

describe("the keys of a field without formatting", () => {
    /** Puts the caret where the "|" stands, or selects what stands between two of them. */
    function at(marked: string, next: Partial<MarkdownEditorProps> = {}): EditorView {
        const [before = "", inside = "", after] = marked.split("|");
        const whole = after === undefined ? before + inside : before + inside + after;
        render({ content: plainContent(whole, "unformatted"), revision: props.revision + 1, ...next });
        const view = editor();
        const head = after === undefined ? before.length : before.length + inside.length;
        act(() => {
            view.dispatch({ selection: { anchor: before.length, head } });
        });
        return view;
    }

    it.each([
        ["between two words, with the blanks that are there", "eins | zwei", "eins \n zwei"],
        ["behind an indent, without one of its own", "    eins|", "    eins\n"],
        ["in a line of blanks, which stay", "eins\n    |", "eins\n    \n"],
        ["between brackets, once", "f(|)", "f(\n)"],
        ["behind an entry, without another mark", "- eins|", "- eins\n"],
        ["in place of what is selected", "eins| zwei |drei", "eins\ndrei"],
    ])("Enter breaks the line %s", (_name, before, after) => {
        for (const shiftKey of [false, true]) {
            const view = at(before);

            act(() => {
                press(view, "Enter", { shiftKey });
            });

            expect(text()).toBe(after);
        }
    });

    it.each([
        ["a blank of an indent, and only that", "    |eins", "   eins"],
        ["the mark of an entry sign by sign", "- |eins", "-eins"],
        ["a line break", "eins\n|zwei", "einszwei"],
        ["what is selected", "ei|ns z|wei", "eiwei"],
    ])("Backspace deletes %s", (_name, before, after) => {
        for (const shiftKey of [false, true]) {
            const view = at(before);

            act(() => {
                press(view, "Backspace", { shiftKey });
            });

            expect(text()).toBe(after);
        }
    });

    it("format nothing, move no lines and change no indent", () => {
        const doc = "eins\n  - **zwei**\n[x](https://example.com/)\n- [ ] offen";
        const strokes: readonly (readonly [string, KeyboardEventInit])[] = [
            ...["b", "i", "k", "e", "]", "[", "/", "Enter", "1", "8"].map((key) => [key, { ctrlKey: true }] as const),
            ...["K", "X", "8", "\\"].map((key) => [key, { ctrlKey: true, shiftKey: true }] as const),
            ["\\", { ctrlKey: true, altKey: true }],
            ["ArrowUp", { altKey: true }],
            ["ArrowDown", { altKey: true }],
            ["ArrowUp", { altKey: true, shiftKey: true }],
            ["ArrowDown", { altKey: true, shiftKey: true }],
            ["Tab", {}],
            ["Tab", { shiftKey: true }],
        ];
        const openLink = jest.fn();

        for (const [key, modifiers] of strokes) {
            for (const marked of ["eins\n  - **zw|ei**\n[x](https://example.com/)\n- [ ] offen", doc.replace("x](", "|x]("), `${doc}|`]) {
                const view = at(marked, { openLink });
                act(() => {
                    press(view, key, modifiers);
                });
                expect({ key, modifiers, text: text() }).toEqual({ key, modifiers, text: doc });
            }
        }
        expect(openLink).not.toHaveBeenCalled();
        expect(changes).toEqual([]);
    });

    it("leave the key that opens links and ticks tasks elsewhere without any effect, the browser's included", () => {
        const view = at("- [ ] ei|ns");
        let isTaken = false;

        act(() => {
            isTaken = press(view, "Enter", { ctrlKey: true });
        });

        expect(isTaken).toBe(true);
        expect(text()).toBe("- [ ] eins");
    });

    it("undo what was typed", () => {
        const view = at("eins|");
        type(" **zwei**");

        act(() => {
            press(view, "z", { ctrlKey: true });
        });

        expect(text()).toBe("eins");
    });

    it("change nothing in a locked field", () => {
        const view = at("ei|ns", { readOnly: true });

        act(() => {
            press(view, "Enter");
            press(view, "Backspace");
            press(view, "Delete");
        });

        expect(text()).toBe("eins");
        expect(changes).toEqual([]);
    });

    it.each([
        ["formatBold", true],
        ["formatItalic", true],
        ["insertText", false],
        ["deleteContentBackward", false],
    ])("are not the browser's for formatting either: %s", (inputType, isTaken) => {
        const view = at("ei|ns");
        const event = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });

        view.contentDOM.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(isTaken);
    });
});

describe("pasting into a field without formatting", () => {
    function pasteAll(data: Readonly<Record<string, string>>, before = "vor "): void {
        render({ content: plainContent(before, "unformatted"), revision: props.revision + 1 });
        const view = editor();
        act(() => {
            view.dispatch({ selection: { anchor: before.length } });
            paste(view, data);
        });
    }

    it("takes the text of the clipboard as it is, whatever else comes with it", () => {
        const read = jest.spyOn(plainText, "readMarkdown");

        pasteAll({ "text/plain": SIGNS, "text/html": "<h1>Titel</h1><b>fett</b>", [MARKDOWN_TYPE]: "**anderes**" });

        expect(text()).toBe(`vor ${SIGNS}`);
        expect(changes).toEqual([{ markdown: null, plainText: `vor ${SIGNS}`, projection: null, reason: "unformatted" }]);
        expect(messages()).toEqual([]);
        expect(read).not.toHaveBeenCalled();
    });

    it("takes the text HTML shows when there is no other, and never as Markdown", () => {
        const read = jest.spyOn(plainText, "readMarkdown");

        pasteAll({ "text/html": "<h1>Titel</h1><p><b>fett</b> &lt;b&gt; **a** \\*</p>" });

        expect(text()).toBe("vor Titel\n\nfett <b> **a** \\*");
        expect(messages()).toEqual([]);
        expect(read).not.toHaveBeenCalled();
    });

    it("takes an address that comes as nothing else", () => {
        pasteAll({ "text/uri-list": "https://example.com/a_b_c" });

        expect(text()).toBe("vor https://example.com/a_b_c");
    });

    it.each([
        ["nothing", {}],
        ["HTML that shows nothing", { "text/html": "<p></p>" }],
        // Not that it is too large: that notice says that the text was pasted.
        ["too much HTML to be read", { "text/html": "<p>a</p>".padEnd(MAX_PASTE_HTML_LENGTH + 1) }],
    ])("leaves what is selected alone when the clipboard has %s, and says so", (_name, data) => {
        render({ content: plainContent("eins", "unformatted") });
        const view = editor();
        act(() => {
            view.dispatch({ selection: { anchor: 0, head: 4 } });
            paste(view, data);
        });

        expect(text()).toBe("eins");
        expect(messages()).toEqual([DEFAULT_MARKDOWN_FIELD_STRINGS.notices["paste-failed"]]);
    });

    it("does nothing in a locked field", () => {
        render({ content: plainContent("eins", "unformatted"), readOnly: true });
        act(() => {
            paste(editor(), { "text/plain": "x" });
            paste(editor(), { "text/html": "<b>x</b>" });
            paste(editor(), {});
        });

        expect(text()).toBe("eins");
        expect(messages()).toEqual([]);
    });

    it("keeps to what the column takes", () => {
        render({ content: plainContent("eins", "unformatted"), columnLimit: 6 });
        act(() => {
            paste(editor(), { "text/plain": "123" });
        });

        expect(text()).toBe("eins");
        expect(messages()).toEqual([DEFAULT_MARKDOWN_FIELD_STRINGS.notices["column-full"]]);
    });

    it.each(["copy", "cut"] as const)("takes nothing when nothing is selected: %s", async (how) => {
        render({ content: plainContent("eins\nzwei", "unformatted") });
        let taken: Record<string, string> = {};
        await act(async () => {
            editor().dispatch({ selection: { anchor: 2 } });
            taken = await take(editor(), how);
        });

        expect(taken).toEqual({});
        expect(text()).toBe("eins\nzwei");
        expect(changes).toEqual([]);
    });

    it("leaves a copy alone that is of more of the page than the field", () => {
        render({ content: plainContent("eins", "unformatted") });
        const behind = document.createElement("p");
        behind.textContent = "dahinter";
        container.appendChild(behind);
        document.getSelection()?.setBaseAndExtent(behind, 1, editor().contentDOM, 0);
        const event = new Event("copy", { bubbles: true, cancelable: true });

        editor().contentDOM.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        behind.remove();
    });

    it("puts a line that was copied whole in another field where the caret is", async () => {
        const other = mount("eins\nzwei");
        const taken = await take(other);
        expect(taken["text/plain"]).toBe("eins");

        render({ content: plainContent("vor nach", "unformatted") });
        act(() => {
            editor().dispatch({ selection: { anchor: 4 } });
            paste(editor(), taken);
        });

        expect(text()).toBe("vor einsnach");
        expect(editor().state.selection.main.head).toBe(8);
    });

    it("moves what is dragged to where it is dropped, as the text it is", () => {
        render({ content: plainContent("**a** und b", "unformatted") });
        const view = editor();
        const { data, transfer: dataTransfer } = carrier();
        const drag = (type: string): void => {
            const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
            Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
            view.contentDOM.dispatchEvent(event);
        };
        jest.spyOn(view, "posAtCoords").mockReturnValue(11);
        act(() => {
            view.dispatch({ selection: { anchor: 0, head: 6 } });
            drag("dragstart");
            drag("drop");
        });

        expect(data[MARKDOWN_TYPE]).toBeUndefined();
        expect(text()).toBe("und b**a** ");
    });

    it("gives away what is selected as the text it is, and no Markdown with it", async () => {
        render({ content: plainContent("**fett** [x](y)", "unformatted") });
        let taken: Record<string, string> = {};
        await act(async () => {
            editor().dispatch({ selection: { anchor: 0, head: 15 } });
            taken = await take(editor());
        });

        expect(taken).toEqual({ "text/plain": "**fett** [x](y)" });
    });
});

describe("a field without formatting over a long time", () => {
    const PIECES: readonly string[] = [
        "**", "*", "_", "#", "# ", "- ", "1. ", "> ", "`", "```", "~~", "==", "[x](y)", "[ ] ", "|", "\\", "\\*", "<", ">", "<b>",
        "&", "&amp;", "&#65;", "&lt;", "---", "===", "    ", "  ", " ", "\t", "wort", "Straße", "ä", "e\u0301", "\u00a0", "\u200b",
        "\u0001", "https://example.com/a_b", "@Erika Muster", "()", "{}", "\ud83d\ude00", "!",
    ];

    it(
        "holds what was typed, pasted, saved and loaded, and reports its canonical form and nothing else",
        () => {
            const read = jest.spyOn(plainText, "readMarkdown");
            for (let seed = 1; seed <= 40; seed++) {
                const random = seededRandom(seed);
                const pick = (count: number): number => Math.floor(random() * count);
                const some = (count: number, joint: string): string =>
                    Array.from({ length: 1 + pick(count) }, () => PIECES[pick(PIECES.length)] ?? "").join(joint);
                let expected = "";
                render({ content: plainContent("", "unformatted"), revision: props.revision + 1 });

                for (let step = 0; step < 25; step++) {
                    const view = editor();
                    const from = pick(expected.length + 1);
                    // Never between the halves of a character.
                    const start = /[\udc00-\udfff]/.test(expected.charAt(from)) ? from + 1 : from;
                    changes = [];
                    act(() => {
                        view.dispatch({ selection: { anchor: start } });
                    });
                    const put = (insert: string): void => {
                        expected = expected.slice(0, start) + insert + expected.slice(start);
                    };
                    act(() => {
                        switch (pick(5)) {
                            case 0: {
                                const typed = some(3, "");
                                view.dispatch(view.state.replaceSelection(typed), { userEvent: "input.type" });
                                put(typed);
                                break;
                            }
                            case 1: {
                                const pasted = some(6, ["", "\n", "\r\n", "\r"][pick(4)] ?? "");
                                paste(view, { "text/plain": pasted, "text/html": "<b>nicht das</b>" });
                                put(pasted.replace(/\r\n?/g, "\n"));
                                break;
                            }
                            case 2:
                                press(view, "Enter");
                                put("\n");
                                break;
                            case 3:
                                if (/[ -~]/.test(expected.charAt(start - 1))) {
                                    press(view, "Backspace");
                                    expected = expected.slice(0, start - 1) + expected.slice(start);
                                }
                                break;
                            default: {
                                // Saved, and loaded again: the column gives its line ends back as it likes.
                                const column = canonicalPlainText(expected).replace(/\n/g, "\r\n");
                                render({ content: plainContent(column, "unformatted"), revision: props.revision + 1 });
                                expected = canonicalPlainText(expected);
                            }
                        }
                    });

                    expect({ seed, step, text: text() }).toEqual({ seed, step, text: expected });
                    for (const change of changes) {
                        expect(change).toEqual({
                            markdown: null,
                            plainText: canonicalPlainText(expected),
                            projection: null,
                            reason: "unformatted",
                        });
                    }
                }
            }
            expect(read).not.toHaveBeenCalled();
        },
        LOOP_TIMEOUT_MS,
    );

    it("gets every step back by undoing it", () => {
        render({ content: plainContent("# a", "unformatted") });
        type("**b**");
        act(() => {
            press(editor(), "Enter");
        });
        type("<i>");

        for (let step = 0; step < 5; step++) {
            act(() => {
                undo(editor());
            });
        }

        expect(text()).toBe("# a");
        expect(changes[changes.length - 1]?.plainText).toBe("# a");
    });
});

describe("the field around an editor without formatting", () => {
    function renderField(content: EditorContent, next: Partial<React.ComponentProps<typeof MarkdownField>> = {}): void {
        act(() => {
            ReactDOM.render(
                <MarkdownField
                    content={content}
                    formatting={false}
                    label="Comment"
                    onChange={(change) => changes.push(change)}
                    revision={1}
                    {...next}
                />,
                container,
            );
        });
    }

    it.each<PlainReason>(["unformatted", "loading", "too-long"])("has nothing to switch, and says nothing: %s", (reason) => {
        renderField(plainContent("**a**", reason));

        expect(container.querySelector('[role="tablist"], [role="tab"]')).toBeNull();
        expect(messages()).toEqual([]);
        expect(text()).toBe("**a**");
    });

    it("draws no switch to take it away again, before the editor has said anything", () => {
        const watcher = new MutationObserver(() => undefined);
        watcher.observe(container, { childList: true, subtree: true });

        renderField(plainContent("**a**", "unformatted"));

        const gone = watcher.takeRecords().flatMap(({ removedNodes }) => [...removedNodes]);
        watcher.disconnect();
        expect(gone.filter((node) => node instanceof Element && node.matches('[role="tablist"]'))).toEqual([]);
    });

    it.each(["source", "read"] as const)("is edited, whatever mode is asked for: %s", (mode) => {
        renderField(plainContent("**a**", "unformatted"), { mode });

        type("b");

        expect(changes.map((change) => change.plainText)).toEqual(["**a**b"]);
    });

    it("still says what the caller has to say", () => {
        renderField(plainContent("**a**", "unformatted"), { notices: ["offline"] });

        expect(messages()).toEqual([DEFAULT_MARKDOWN_FIELD_STRINGS.fieldNotices.offline]);
    });

    it("hands additions on to the editor", () => {
        renderField(plainContent("a", "unformatted"), {
            additions: [EditorView.editorAttributes.of({ "data-addition": "eins" })],
        });

        expect(editor().dom.getAttribute("data-addition")).toBe("eins");
    });

    it("keeps its switch when formatting is turned off later", () => {
        renderField({ kind: "markdown", markdown: "**a**" }, { formatting: true });

        renderField({ kind: "markdown", markdown: "**a**" }, { formatting: false });

        expect(container.querySelector('[role="tablist"]')).not.toBeNull();
        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("a");
    });
});
