import { syntaxTree } from "@codemirror/language";
import type { EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import * as outsideChanges from "../../src/domain/outsideChanges";
import * as plainText from "../../src/domain/plainText";
import { MAX_TEXT_LENGTH, canonicalPlainText, readMarkdown } from "../../src/domain/plainText";
import { changeOf, contentAfter, contentFromColumn, createFieldReader, lengthShare, readField } from "../../src/editor/content";
import type { EditorContent } from "../../src/editor/content";
import {
    columnLength,
    columnRemaining,
    editorMode,
    editorNotice,
    fieldReading,
} from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
import { LENGTH_WARNING_SHARE, MAX_PASTE_HTML_LENGTH } from "../../src/editor/limits";
import { isLocked } from "../../src/editor/lock";
import { createEditorState, effectiveMode, reconfigure } from "../../src/editor/setup";
import { escapeVectors, projectionVectors } from "../support/testVectors";
import { docOf, drawn, mount, parsed, setupFor, stateFor, treeOf, unmountAll } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

/** Markdown within the length limit whose plain text is not: every block grows by a character. */
const SHORT_MARKDOWN_LONG_TEXT = "> [!A]\n\n".repeat(1240);

/** The notices an editor gives, in order. */
function noticesOf(): { listener: ReturnType<typeof EditorView.updateListener.of>; notices: EditorNotice[] } {
    const notices: EditorNotice[] = [];
    const listener = EditorView.updateListener.of((update) => {
        for (const transaction of update.transactions) {
            for (const effect of transaction.effects) {
                if (effect.is(editorNotice)) {
                    notices.push(effect.value);
                }
            }
        }
    });
    return { listener, notices };
}

describe("reading the content of a field", () => {
    it("gives the plain text and the projection of Markdown that can be read", () => {
        const reading = readField("**fett** und [Link](https://example.com/)", null);

        expect(reading).toEqual({
            kind: "formatted",
            markdown: "**fett** und [Link](https://example.com/)",
            plainText: "fett und Link (https://example.com/)",
            projection: readMarkdown("**fett** und [Link](https://example.com/)").projection,
        });
    });

    it.each(projectionVectors.map((vector) => [vector.name, vector.markdown, vector.plainText] as const))(
        "gives the plain text of the rules for %s",
        (_name, markdown, expected) => {
            const text = markdown.replace(/\r\n?/g, "\n");
            const reading = readField(text, null);

            expect(reading.plainText).toBe(expected);
            expect(reading.kind).toBe("formatted");
        },
    );

    it("is plain text when the Markdown is longer than may be read", () => {
        const text = "a".repeat(MAX_TEXT_LENGTH + 1);

        expect(readField("a".repeat(MAX_TEXT_LENGTH), null).kind).toBe("formatted");
        expect(readField(text, null)).toEqual({ kind: "plain", plainText: text, reason: "too-long" });
    });

    it("is plain text when the Markdown is short enough and the text derived from it is not", () => {
        expect(SHORT_MARKDOWN_LONG_TEXT.length).toBeLessThanOrEqual(MAX_TEXT_LENGTH);

        expect(readField(SHORT_MARKDOWN_LONG_TEXT, null)).toMatchObject({ kind: "plain", reason: "too-long" });
    });

    it("is plain text when the Markdown cannot be followed", () => {
        jest.spyOn(plainText, "readMarkdown").mockReturnValue({ projection: null, failure: "unreadable" });

        expect(readField("- - - a", null)).toEqual({ kind: "plain", plainText: "- - - a", reason: "unreadable" });
    });

    it("is plain text, and the field stays usable, when reading fails with an error", () => {
        jest.spyOn(plainText, "readMarkdown").mockImplementation(() => {
            throw new TypeError("a fault in the reading");
        });

        expect(readField("# Titel", null)).toEqual({ kind: "plain", plainText: "# Titel", reason: "error" });
    });

    it("writes plain text in the one form plain text has", () => {
        const text = `<b> &amp; ${"a".repeat(MAX_TEXT_LENGTH)}`;

        const reading = readField(text, null);

        expect(reading.kind).toBe("plain");
        expect(reading.plainText).toBe(canonicalPlainText(text));
        expect(reading.plainText.startsWith("‹b› ＆amp; ")).toBe(true);
        expect(reading.plainText).toHaveLength(text.length);
    });

    it("stays plain text however short it gets when it was handed over as plain text", () => {
        expect(readField("# kurz", "limit")).toEqual({ kind: "plain", plainText: "# kurz", reason: "limit" });
        expect(readField("", "too-long")).toEqual({ kind: "plain", plainText: "", reason: "too-long" });
    });

    it("does not look at text that was handed over as plain text", () => {
        const read = jest.spyOn(plainText, "readMarkdown");

        readField("# kurz", "error");

        expect(read).not.toHaveBeenCalled();
    });

    it("reads one text once, however often it is asked about", () => {
        const read = jest.spyOn(plainText, "readMarkdown");
        const reader = createFieldReader(null);

        const first = reader("**a**");
        const second = reader("**a**");
        const third = reader("**b**");

        expect(second).toBe(first);
        expect(third).not.toBe(first);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it("reports a field with formatting with its Markdown, and one without with none", () => {
        expect(changeOf(readField("**a**", null))).toEqual({
            markdown: "**a**",
            plainText: "a",
            projection: readMarkdown("**a**").projection,
        });
        expect(changeOf(readField("**a**", "too-long"))).toEqual({
            markdown: null,
            plainText: "**a**",
            projection: null,
            reason: "too-long",
        });
    });
});

describe("how close a field is to the length limit", () => {
    it("is the share of the limit its Markdown uses", () => {
        expect(lengthShare(readField("a".repeat(MAX_TEXT_LENGTH / 2), null))).toBe(0.5);
        expect(lengthShare(readField("a".repeat(MAX_TEXT_LENGTH), null))).toBe(1);
    });

    it("counts the longer of the Markdown and the text derived from it", () => {
        // Each block is a character longer as text than as Markdown.
        const markdown = "> [!A]\n\n".repeat(1000);
        const reading = readField(markdown, null);

        expect(reading.kind).toBe("formatted");
        expect(reading.plainText.length).toBeGreaterThan(markdown.length);
        expect(lengthShare(reading)).toBe(reading.plainText.length / MAX_TEXT_LENGTH);
    });

    it("counts in UTF-16 units, as the limit does", () => {
        const reading = readField("😀".repeat(100), null);

        expect(lengthShare(reading)).toBe(200 / MAX_TEXT_LENGTH);
    });

    it("says nothing for a field that has lost its formatting already", () => {
        expect(lengthShare(readField("a".repeat(MAX_TEXT_LENGTH + 1), null))).toBe(0);
    });

    it("is warned about from nine tenths of the limit", () => {
        expect(LENGTH_WARNING_SHARE).toBe(0.9);
        expect(lengthShare(readField("a".repeat(8999), null))).toBeLessThan(LENGTH_WARNING_SHARE);
        expect(lengthShare(readField("a".repeat(9000), null))).toBeGreaterThanOrEqual(LENGTH_WARNING_SHARE);
    });

    it("has one number for the largest paste that is converted", () => {
        expect(MAX_PASTE_HTML_LENGTH).toBe(256_000);
    });
});

describe("the content of a field that has no stored Markdown", () => {
    it.each(escapeVectors.map((vector) => [vector.name, vector.plainText] as const))(
        "is Markdown that reads back as the column's text: %s",
        (_name, columnText) => {
            const content = contentFromColumn(columnText);
            if (content.kind !== "markdown") {
                throw new Error(`the text was not taken over as Markdown: ${content.reason}`);
            }

            expect(readMarkdown(content.markdown).projection?.text).toBe(canonicalPlainText(columnText));
        },
    );

    it("is taken over the one way outside changes are", () => {
        const taken = jest.spyOn(outsideChanges, "applyOutsideChange");

        contentFromColumn("Text der Spalte");

        expect(taken.mock.calls).toEqual([["", "Text der Spalte"]]);
    });

    it("shows nothing of the text as formatting", () => {
        const content = contentFromColumn("# kein Titel\n- [x] *keine* Aufgabe <b>");
        const state = stateFor(content.kind === "markdown" ? content.markdown : "");

        expect(content.kind).toBe("markdown");
        expect(drawn(state).filter((item) => item.kind !== "hide")).toEqual([]);
        expect(state.field(fieldReading).plainText).toBe("# kein Titel\n- [x] *keine* Aufgabe ‹b›");
    });

    it("is empty Markdown for an empty column", () => {
        expect(contentFromColumn("")).toEqual({ kind: "markdown", markdown: "" });
    });

    it("is plain text where the column's text is too long to be had as Markdown", () => {
        const long = "a".repeat(MAX_TEXT_LENGTH + 1);
        const stars = "*".repeat(6000);

        expect(contentFromColumn(long)).toEqual({ kind: "plain", text: long, reason: "too-long" });
        // Within the limit as text; written as Markdown, every star needs a backslash.
        expect(contentFromColumn(stars)).toEqual({ kind: "plain", text: stars, reason: "too-long" });
    });

    it("is plain text, and the record opens, when taking it over fails with an error", () => {
        jest.spyOn(outsideChanges, "applyOutsideChange").mockImplementation(() => {
            throw new RangeError("a fault in taking the text over");
        });

        expect(contentFromColumn("Text <b>")).toEqual({ kind: "plain", text: "Text ‹b›", reason: "error" });
    });
});

describe("what a field holds after a change, to be handed to an editor again", () => {
    const formatted: EditorContent = { kind: "markdown", markdown: "alt" };

    it("is the Markdown of a change that has formatting", () => {
        const change = changeOf(readField("Ein **fetter** Satz", null));

        expect(contentAfter(formatted, change)).toEqual({ kind: "markdown", markdown: "Ein **fetter** Satz" });
        expect(contentAfter({ kind: "plain", text: "alt", reason: "limit" }, change)).toEqual({
            kind: "markdown",
            markdown: "Ein **fetter** Satz",
        });
    });

    it.each(["too-long", "unreadable", "limit", "error"] as const)(
        "stays plain text, for the reason it was handed over with: %s",
        (reason) => {
            const before: EditorContent = { kind: "plain", text: "alt", reason };
            const change = changeOf(readField("neu, und *kein* Markdown", reason));

            const after = contentAfter(before, change);

            expect(after).toEqual({ kind: "plain", text: "neu, und *kein* Markdown", reason });
            // An editor built from it reads the text the same way again.
            expect(stateFor("", { content: after }).field(fieldReading)).toEqual({
                kind: "plain",
                plainText: "neu, und *kein* Markdown",
                reason,
            });
        },
    );

    it("is handed back as the text it is when the field lost its formatting on its own", () => {
        const grown = "a ".repeat(MAX_TEXT_LENGTH / 2 + 1);
        const change = changeOf(readField(grown, null));
        expect(change.markdown).toBeNull();

        const after = contentAfter(formatted, change);

        expect(after).toEqual({ kind: "markdown", markdown: grown });
        // Built anew it is plain text for the same reason, and no longer once it is short enough.
        const state = stateFor("", { content: after });
        expect(state.field(fieldReading)).toMatchObject({ kind: "plain", reason: "too-long" });
        const shortened = state.update({ changes: { from: 0, to: 100 } }).state;
        expect(shortened.field(fieldReading).kind).toBe("formatted");
    });
});

describe("what the editor holds", () => {
    it("is Markdown with one kind of line end", () => {
        const state = createEditorState(setupFor("eins\r\nzwei\rdrei\n"));

        expect(state.doc.toString()).toBe("eins\nzwei\ndrei\n");
        expect(state.field(fieldReading)).toMatchObject({ kind: "formatted", markdown: "eins\nzwei\ndrei\n" });
    });

    it("has no language and no preview once it is plain text", () => {
        const content: EditorContent = { kind: "plain", text: "# **kein** Markdown", reason: "limit" };
        const state = parsed(createEditorState(setupFor("", { content })));

        expect(state.doc.toString()).toBe("# **kein** Markdown");
        expect(treeOf(state)).toBeNull();
        expect(syntaxTree(state).length).toBe(0);
        expect(drawn(state)).toEqual([]);
    });
});

describe("a field that grows past the length limit while it is edited", () => {
    const nearly = "a ".repeat(MAX_TEXT_LENGTH / 2 - 1);

    function formatted(state: EditorState): boolean {
        return state.field(fieldReading).kind === "formatted";
    }

    it("turns into plain text with the keystroke that crosses the limit", () => {
        const view = mount(`**b**${nearly}`.slice(0, MAX_TEXT_LENGTH));
        expect(formatted(view.state)).toBe(true);
        expect(drawn(view.state)).not.toEqual([]);

        view.dispatch({ changes: { from: view.state.doc.length, insert: "x" }, userEvent: "input.type" });

        expect(docOf(view)).toHaveLength(MAX_TEXT_LENGTH + 1);
        expect(view.state.field(fieldReading)).toMatchObject({ kind: "plain", reason: "too-long" });
        expect(treeOf(view.state)).toBeNull();
        expect(drawn(view.state)).toEqual([]);
    });

    it("keeps every character of the text, and reports it as plain text unchanged", () => {
        const view = mount(`**b**${nearly}`.slice(0, MAX_TEXT_LENGTH));

        view.dispatch({ changes: { from: view.state.doc.length, insert: "x" }, userEvent: "input.type" });

        expect(changeOf(view.state.field(fieldReading))).toEqual({
            markdown: null,
            plainText: docOf(view),
            projection: null,
            reason: "too-long",
        });
        expect(docOf(view).startsWith("**b**")).toBe(true);
    });

    it("stays editable as plain text", () => {
        const view = mount("a".repeat(MAX_TEXT_LENGTH + 5));

        view.dispatch({ changes: { from: 0, insert: "noch mehr " }, userEvent: "input.type" });

        expect(docOf(view).startsWith("noch mehr aaa")).toBe(true);
        expect(isLocked(view.state)).toBe(false);
    });

    it("gets its formatting back when it is shortened", () => {
        const view = mount(`**b**${"a".repeat(MAX_TEXT_LENGTH)}`);
        expect(formatted(view.state)).toBe(false);

        view.dispatch({ changes: { from: 5, to: 105 }, userEvent: "delete" });

        expect(formatted(view.state)).toBe(true);
        expect(treeOf(view.state)).not.toBeNull();
        expect(drawn(view.state).map((item) => item.name)).toContain("cm-ay-strong");
    });

    it("does not get it back when it was handed over as plain text", () => {
        const content: EditorContent = { kind: "plain", text: `**b**${"a".repeat(MAX_TEXT_LENGTH)}`, reason: "too-long" };
        const view = mount("", { content });

        view.dispatch({ changes: { from: 5, to: view.state.doc.length }, userEvent: "delete" });

        expect(docOf(view)).toBe("**b**");
        expect(view.state.field(fieldReading)).toEqual({ kind: "plain", plainText: "**b**", reason: "too-long" });
        expect(drawn(view.state)).toEqual([]);
    });

    it("loses its formatting when the text derived from it grows too long, the Markdown still short", () => {
        const view = mount(SHORT_MARKDOWN_LONG_TEXT.slice(0, 8 * 1000));
        expect(formatted(view.state)).toBe(true);

        view.dispatch({ changes: { from: view.state.doc.length, insert: SHORT_MARKDOWN_LONG_TEXT.slice(8 * 1000) } });

        expect(docOf(view).length).toBeLessThanOrEqual(MAX_TEXT_LENGTH);
        expect(view.state.field(fieldReading)).toMatchObject({ kind: "plain", reason: "too-long" });
    });
});

describe("the length the bound column takes", () => {
    it("counts a line break twice, as the column stores it", () => {
        expect(columnLength("")).toBe(0);
        expect(columnLength("abc")).toBe(3);
        expect(columnLength("a\nb\n\nc")).toBe(9);
    });

    it("is counted on the plain text, not on the Markdown", () => {
        const state = stateFor("**fett**\n\n*kursiv*", { columnLimit: 100 });

        expect(state.field(fieldReading).plainText).toBe("fett\n\nkursiv");
        expect(columnRemaining(state)).toBe(100 - 14);
    });

    it("is not counted when the column sets no limit", () => {
        expect(columnRemaining(stateFor("abc"))).toBeNull();
    });

    it("refuses a change the column has no room for, and says so", () => {
        const { listener, notices } = noticesOf();
        const view = mount("12345678", { columnLimit: 10 }, listener);

        view.dispatch({ changes: { from: 8, insert: "90" }, userEvent: "input.type" });
        expect(docOf(view)).toBe("1234567890");
        expect(notices).toEqual([]);

        view.dispatch({ changes: { from: 10, insert: "X" }, userEvent: "input.type" });

        expect(docOf(view)).toBe("1234567890");
        expect(notices).toEqual(["column-full"]);
    });

    it("lets markup in that costs the column nothing", () => {
        const view = mount("1234567890", { columnLimit: 10 });

        view.dispatch({ changes: [{ from: 0, insert: "**" }, { from: 10, insert: "**" }] });

        expect(docOf(view)).toBe("**1234567890**");
        expect(columnRemaining(view.state)).toBe(0);
    });

    it("refuses a line break that does not fit as two characters", () => {
        const view = mount("123456789", { columnLimit: 10 });

        view.dispatch({ changes: { from: 9, insert: "\n\n" } });

        expect(docOf(view)).toBe("123456789");
    });

    it("lets a text that is already too long be shortened, and not grow", () => {
        const { listener, notices } = noticesOf();
        const view = mount("123456789012345", { columnLimit: 10 }, listener);
        expect(columnRemaining(view.state)).toBe(-5);

        view.dispatch({ changes: { from: 0, to: 2 } });
        expect(docOf(view)).toBe("3456789012345");

        view.dispatch({ changes: { from: 0, to: 1, insert: "X" } });
        expect(docOf(view)).toBe("X456789012345");

        view.dispatch({ changes: { from: 0, insert: "Y" } });
        expect(docOf(view)).toBe("X456789012345");
        expect(notices).toEqual(["column-full"]);
    });

    it("holds for a field without formatting too", () => {
        const content: EditorContent = { kind: "plain", text: "12345678", reason: "limit" };
        const view = mount("", { content, columnLimit: 10 });

        view.dispatch({ changes: { from: 8, insert: "901" } });

        expect(docOf(view)).toBe("12345678");
    });
});

describe("the mode a field is shown in", () => {
    it("is the one asked for, for a field that may be changed", () => {
        expect(effectiveMode("edit", false)).toBe("edit");
        expect(effectiveMode("source", false)).toBe("source");
        expect(effectiveMode("read", false)).toBe("read");
    });

    it("is reading where editing was asked of a field that must not change", () => {
        expect(effectiveMode("edit", true)).toBe("read");
        expect(effectiveMode("source", true)).toBe("source");
        expect(effectiveMode("read", true)).toBe("read");
        expect(stateFor("a", { readOnly: true }).facet(editorMode)).toBe("read");
    });

    it.each([
        ["edit", false, "true"],
        ["source", false, "true"],
        ["read", true, "false"],
    ] as const)("%s: locked %s", (mode, locked, editable) => {
        const view = mount("**a**", { mode });

        expect(view.state.facet(editorMode)).toBe(mode);
        expect(isLocked(view.state)).toBe(locked);
        expect(view.contentDOM.getAttribute("contenteditable")).toBe(editable);
        expect(view.dom.classList.contains(`cm-ay-mode-${mode}`)).toBe(true);
    });

    it("changes on a view that keeps its document, its selection and its history", () => {
        const view = mount("**a** b");
        view.dispatch({ changes: { from: 7, insert: " c" }, selection: { anchor: 3 }, userEvent: "input.type" });

        for (const mode of ["source", "read", "edit"] as const) {
            const before = setupFor("", { mode: view.state.facet(editorMode) });
            view.dispatch({ effects: reconfigure(before, setupFor("", { mode })) });

            expect(view.state.facet(editorMode)).toBe(mode);
            expect(docOf(view)).toBe("**a** b c");
            expect(view.state.selection.main.head).toBe(3);
        }
    });

    it("changes nothing when nothing differs", () => {
        const setup = setupFor("a", { columnLimit: 10, readOnly: true });

        expect(reconfigure(setup, { ...setup })).toEqual([]);
        // The content is not what a view is brought in line with.
        expect(reconfigure(setup, setupFor("something else", { columnLimit: 10, readOnly: true }))).toEqual([]);
    });

    it.each([
        ["the mode", { mode: "source" }],
        ["the lock", { readOnly: true }],
        ["the column's limit", { columnLimit: 5 }],
        ["the name", { label: "Other" }],
        ["the placeholder", { placeholder: "Other" }],
        ["what describes it", { describedBy: "other" }],
    ] as const)("changes something when %s differs", (_what, difference) => {
        const effects: StateEffect<unknown>[] = reconfigure(setupFor("a"), setupFor("a", difference));

        expect(effects.length).toBeGreaterThan(0);
    });
});

describe("what the editor is called", () => {
    it("is a multi-line text box with the name it was given", () => {
        const view = mount("a", { label: "Internal note", describedBy: "hint-1" });

        expect(view.contentDOM.getAttribute("role")).toBe("textbox");
        expect(view.contentDOM.getAttribute("aria-multiline")).toBe("true");
        expect(view.contentDOM.getAttribute("aria-label")).toBe("Internal note");
        expect(view.contentDOM.getAttribute("aria-describedby")).toBe("hint-1");
    });

    it("takes a new name without being built again", () => {
        const view = mount("a", { label: "One" });

        view.dispatch({ effects: reconfigure(setupFor("a", { label: "One" }), setupFor("a", { label: "Two" })) });

        expect(view.contentDOM.getAttribute("aria-label")).toBe("Two");
    });

    it("shows its placeholder only while it is empty", () => {
        const view = mount("", { placeholder: "Enter text" });
        expect(view.contentDOM.querySelector(".cm-placeholder")?.textContent).toBe("Enter text");

        view.dispatch({ changes: { from: 0, insert: "a" } });

        expect(view.contentDOM.querySelector(".cm-placeholder")).toBeNull();
        expect(docOf(view)).toBe("a");
    });
});
