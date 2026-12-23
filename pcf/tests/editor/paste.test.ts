import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

import * as pasteModule from "../../src/domain/pasteToMarkdown";
import { MAX_PASTE_HTML_LENGTH } from "../../src/domain/pasteToMarkdown";
import type { PasteFailure, PasteReading } from "../../src/domain/pasteToMarkdown";
import * as plainText from "../../src/domain/plainText";
import { MAX_TEXT_LENGTH } from "../../src/domain/plainText";
import type { EditorContent } from "../../src/editor/content";
import { editorNotice, fieldReading } from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
import { markdownLanguage } from "../../src/editor/language";
import * as listPaste from "../../src/editor/listPaste";
import { noNames, parseIntoNamedForms } from "../support/formNames";
import { docOf, mount, paste, unmountAll } from "./support";
import type { SetupOverrides } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

/** An editor that writes down the notices it gives. */
function mountNoting(markdown: string, overrides: SetupOverrides = {}): { view: EditorView; notices: EditorNotice[] } {
    const notices: EditorNotice[] = [];
    const view = mount(
        markdown,
        overrides,
        EditorView.updateListener.of((update) => {
            for (const transaction of update.transactions) {
                for (const effect of transaction.effects) {
                    if (effect.is(editorNotice)) {
                        notices.push(effect.value);
                    }
                }
            }
        }),
    );
    return { view, notices };
}

describe("pasting formatted content", () => {
    it("turns it into Markdown", () => {
        const { view, notices } = mountNoting("");

        const taken = paste(view, {
            "text/plain": "fett und kursiv",
            "text/html": "<p><b>fett</b> und <i>kursiv</i></p>",
        });

        expect(taken).toBe(true);
        expect(docOf(view)).toBe("**fett** und *kursiv*");
        expect(notices).toEqual([]);
    });

    it("goes through the one conversion, with the clipboard's HTML as it is", () => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const { view } = mountNoting("");

        paste(view, { "text/plain": "x", "text/html": "<h2>Titel</h2><ul><li>eins</li></ul>" });

        expect(convert.mock.calls).toEqual([["<h2>Titel</h2><ul><li>eins</li></ul>"]]);
        expect(docOf(view)).toBe(pasteModule.pasteToMarkdown("<h2>Titel</h2><ul><li>eins</li></ul>"));
    });

    it("replaces what is selected, and leaves the rest alone", () => {
        const { view } = mountNoting("vorher MITTE nachher");
        view.dispatch({ selection: { anchor: 7, head: 12 } });

        paste(view, { "text/plain": "x", "text/html": "<b>x</b>" });

        expect(docOf(view)).toBe("vorher **x** nachher");
        expect(view.state.selection.main.head).toBe(12);
    });

    it("is one step to undo", () => {
        const { view } = mountNoting("vorher ");
        view.dispatch({ selection: { anchor: 7 } });
        paste(view, { "text/plain": "x", "text/html": "<h1>Titel</h1><p>Absatz</p>" });
        expect(docOf(view)).toBe("vorher \n\n# Titel\n\nAbsatz");

        undo(view);

        expect(docOf(view)).toBe("vorher ");
    });

    it("never puts HTML into the field, nor an element of it onto the page", () => {
        const { view } = mountNoting("");
        const html =
            '<p onclick="alert(1)">Text <img src="https://example.com/x.png" onerror="alert(2)" alt="Bild">' +
            '<script>alert(3)</script><iframe src="https://example.com/"></iframe>' +
            '<a href="javascript:alert(4)">Link</a></p>';

        paste(view, { "text/plain": "Text Link", "text/html": html });

        expect(docOf(view)).not.toMatch(/<\s*(p|img|script|iframe|a)\b/i);
        expect(docOf(view)).not.toMatch(/javascript:|onerror|onclick/i);
        expect(view.dom.querySelector("script, iframe, img[src], [onclick], [onerror]")).toBeNull();
        expect(view.dom.querySelector("a")).toBeNull();
    });

    it("is converted in the source mode too", () => {
        const { view } = mountNoting("", { mode: "source" });

        paste(view, { "text/plain": "fett", "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("**fett**");
    });

    it("pastes the clipboard's text when the content comes to nothing as Markdown", () => {
        const { view, notices } = mountNoting("");

        paste(view, { "text/plain": "nur Text", "text/html": "<style>p { color: red }</style>" });

        expect(docOf(view)).toBe("nur Text");
        expect(notices).toEqual([]);
    });
});

describe("a paste and the history", () => {
    it("is a step of its own: undoing it leaves what was typed just before", () => {
        const { view } = mountNoting("");
        view.dispatch({ changes: { from: 0, insert: "getippt " }, selection: { anchor: 8 }, userEvent: "input.type" });

        paste(view, { "text/plain": "fett", "text/html": "<b>fett</b>" });
        expect(docOf(view)).toBe("getippt **fett**");
        undo(view);

        expect(docOf(view)).toBe("getippt ");
    });
});

describe("pasting into a field that must not change", () => {
    it.each([
        ["read-only", { readOnly: true }],
        ["shown for reading", { mode: "read" }],
    ] as const)("does not look at the clipboard of a field that is %s: nothing is converted, nothing is said", (_name, overrides) => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const { view, notices } = mountNoting("Text", overrides);

        const taken = [
            paste(view, { "text/plain": "fett", "text/html": "<b>fett</b>" }),
            paste(view, { "text/plain": "viel", "text/html": "x".repeat(MAX_PASTE_HTML_LENGTH + 1) }),
            paste(view, { "text/plain": "nur Text" }),
        ];

        expect(docOf(view)).toBe("Text");
        expect(convert).not.toHaveBeenCalled();
        expect(notices).toEqual([]);
        expect(taken).toEqual([true, true, true]);
    });
});

describe("pasting text", () => {
    it("pastes it as the text it is", () => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const { view, notices } = mountNoting("");

        paste(view, { "text/plain": "eins\r\nzwei" });

        expect(docOf(view)).toBe("eins\nzwei");
        expect(convert).not.toHaveBeenCalled();
        expect(notices).toEqual([]);
    });

    it("does not read text as HTML, whatever it looks like", () => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const { view } = mountNoting("");

        paste(view, { "text/plain": "<b>fett</b> <script>alert(1)</script>" });

        expect(docOf(view)).toBe("<b>fett</b> <script>alert(1)</script>");
        expect(convert).not.toHaveBeenCalled();
        expect(view.dom.querySelector("script, b")).toBeNull();
    });
});

describe("a paste that comes to nothing", () => {
    const picture = '<img src="https://example.com/x.png">';

    it.each([
        ["a picture whose address is not allowed, without a word for it", { "text/html": '<img src="data:image/png;base64,AAAA" alt="">' }],
        ["a style sheet and nothing it is for", { "text/html": "<style>p {}</style>" }],
        ["nothing but a file", {}],
        ["HTML that shows nothing, and an empty text", { "text/html": "<p></p>", "text/plain": "" }],
    ])("says so, and leaves what is selected: %s", (_what, data) => {
        const { view, notices } = mountNoting("vorher **MITTE** nachher");
        view.dispatch({ selection: { anchor: 7, head: 16 } });

        const taken = paste(view, data);

        expect(taken).toBe(true);
        expect(docOf(view)).toBe("vorher **MITTE** nachher");
        expect(notices).toEqual(["paste-failed"]);
        expect(view.dom.querySelector("img[src]")).toBeNull();
    });

    it("says so in a field without formatting and inside code too", () => {
        const plain = mountNoting("", { content: { kind: "plain", text: "reiner Text", reason: "limit" } });
        plain.view.dispatch({ selection: { anchor: 0, head: 11 } });
        const code = mountNoting("`code`");
        code.view.dispatch({ selection: { anchor: 2, head: 4 } });

        paste(plain.view, {});
        paste(code.view, {});

        expect(docOf(plain.view)).toBe("reiner Text");
        expect(docOf(code.view)).toBe("`code`");
        expect([...plain.notices, ...code.notices]).toEqual(["paste-failed", "paste-failed"]);
    });

    it("is none when the content has text of its own and the clipboard brings none with it", () => {
        const html = `<b>fett</b> und ${picture}<i>kursiv</i>`;
        const plain = mountNoting("", { content: { kind: "plain", text: "", reason: "limit" } });
        const code = mountNoting("`code`");
        code.view.dispatch({ selection: { anchor: 3 } });

        paste(plain.view, { "text/html": html });
        paste(code.view, { "text/html": "<b>fett</b>" });

        expect(docOf(plain.view)).toMatch(/^fett und .*kursiv$/);
        expect(docOf(plain.view)).not.toMatch(/[*<]/);
        expect(docOf(code.view)).toBe("`cofettde`");
        expect([...plain.notices, ...code.notices]).toEqual([]);
    });
});

describe("what is around a paste", () => {
    it("stays what it is: a rule below bold words does not make them a heading", () => {
        const { view, notices } = mountNoting("\n---\nText");
        view.dispatch({ selection: { anchor: 0 } });

        paste(view, { "text/plain": "fett", "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("**fett**\n\n---\nText");
        expect(notices).toEqual([]);
    });

    it.each([
        ["the end of a heading", "# Kopf|", "# Kopf**x**"],
        ["the start of a heading", "# |Kopf", "# **x**Kopf"],
        ["the start of a heading underlined", "|Kopf\n===", "**x**Kopf\n==="],
        ["the end of a quote", "> Text|", "> Text**x**"],
        ["the end of a hint", "> [!NOTE]\n> Text|", "> [!NOTE]\n> Text**x**"],
        ["the end of a task", "- [ ] offen|", "- [ ] offen**x**"],
        ["the end of a footnote", "Wort[^1]\n\n[^1]: Fuß|", "Wort[^1]\n\n[^1]: Fuß**x**"],
    ])("takes words in at its edge: %s", (_what, marked, expected) => {
        const { view, notices } = mountNoting(marked.replace("|", ""));
        view.dispatch({ selection: { anchor: marked.indexOf("|") } });

        paste(view, { "text/plain": "nur Text", "text/html": "<b>x</b>" });

        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });

    it("stays what it is: a list in an entry is not torn out of it by a heading", () => {
        const { view, notices } = mountNoting("- eins\n  - tief");
        view.dispatch({ selection: { anchor: 6 } });

        paste(view, { "text/plain": " nur Text", "text/html": "<h2>Titel</h2>" });

        expect(docOf(view)).toBe("- eins nur Text\n  - tief");
        expect(notices).toEqual(["paste-failed"]);
    });

    it("takes words in at both edges of a cell", () => {
        const table = "| a | b |\n|---|---|\n| 1 | 2 |";
        for (const [caret, expected] of [
            [table.length - 2, "| 1 | 2**x** |"],
            [table.length - 3, "| 1 | **x**2 |"],
        ] as const) {
            const { view, notices } = mountNoting(table);
            view.dispatch({ selection: { anchor: caret } });

            paste(view, { "text/plain": "nur Text", "text/html": "<b>x</b>" });

            expect(docOf(view).split("\n")[2]).toBe(expected);
            expect(notices).toEqual([]);
        }
    });

    it("does not become longer where it is an address", () => {
        const { view } = mountNoting("https://example.com/");
        view.dispatch({ selection: { anchor: 20 } });

        paste(view, { "text/plain": "x", "text/html": "<p>x</p>" });

        expect(docOf(view)).toBe("https://example.com/ x");
    });
});

describe("where pasted Markdown is put", () => {
    const block = { "text/plain": "x", "text/html": "<h1>Titel</h1><p>Absatz</p>" };

    function pasteAt(doc: string, caret: number, data: Readonly<Record<string, string>>): EditorView {
        const { view } = mountNoting(doc);
        view.dispatch({ selection: { anchor: caret } });
        paste(view, data);
        return view;
    }

    it.each([
        ["behind text on a line", "vorher ", 7, "vorher \n\n# Titel\n\nAbsatz"],
        ["into the middle of a line", "vornach", 3, "vor\n\n# Titel\n\nAbsatz\n\nnach"],
        ["onto the line below a paragraph", "Absatz eins\n", 12, "Absatz eins\n\n# Titel\n\nAbsatz"],
        ["onto the line above a paragraph", "\nAbsatz zwei", 0, "# Titel\n\nAbsatz\n\nAbsatz zwei"],
        ["into an empty field", "", 0, "# Titel\n\nAbsatz"],
        ["behind a blank line", "oben\n\n", 6, "oben\n\n# Titel\n\nAbsatz"],
        ["into a list item", "- punkt", 7, "- punkt\n\n# Titel\n\nAbsatz"],
    ])("puts blocks on lines of their own: %s", (_where, doc, caret, expected) => {
        const view = pasteAt(doc, caret, block);

        expect(docOf(view)).toBe(expected);
        expect(view.state.field(fieldReading).kind).toBe("formatted");
    });

    it.each([
        ["a heading", "vorn # hinten", 5, "\\# hinten"],
        ["a bullet", "vorn - hinten", 5, "\\- hinten"],
        ["a number", "vorn 1. hinten", 5, "1\\. hinten"],
        ["a quote", "vorn > hinten", 5, "\\> hinten"],
        ["code", "vorn     hinten", 4, "hinten"],
    ])("leaves the rest of a line it splits the text it was, and not %s", (_what, doc, caret, rest) => {
        const { view, notices } = mountNoting(doc);
        view.dispatch({ selection: { anchor: caret } });

        paste(view, block);

        expect(docOf(view)).toBe(`${doc.slice(0, caret)}\n\n# Titel\n\nAbsatz\n\n${rest}`);
        expect(notices).toEqual([]);
    });

    it("leaves the caret behind what was pasted, not behind the lines added for it", () => {
        const view = pasteAt("vornach", 3, block);

        expect(view.state.selection.main.head).toBe("vor\n\n# Titel\n\nAbsatz".length);
    });

    it("puts words into the line they are pasted into", () => {
        const view = pasteAt("vorher  nachher", 7, { "text/plain": "x", "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("vorher **fett** nachher");
    });

    it.each([
        ["a link behind an exclamation mark, which would be a picture", "Achtung!", '<a href="https://example.com/">t</a>', "Achtung! [t](https://example.com/)"],
        ["bold behind a backslash, which would take its first star", "a\\", "<b>fett</b>", "a\\ **fett**"],
    ])("keeps apart what would read differently together: %s", (_what, doc, html, expected) => {
        const view = pasteAt(doc, doc.length, { "text/plain": "x", "text/html": html });

        expect(docOf(view)).toBe(expected);
    });

    it.each([
        ["a block of code", "```\ncode\n```", 6, "```\ncoroh *x*de\n```"],
        ["a span of code", "ein `code` hier", 7, "ein `coroh *x*de` hier"],
    ])("pastes the clipboard's plain text, as it is, into %s", (_where, doc, caret, expected) => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const { view, notices } = mountNoting(doc);
        view.dispatch({ selection: { anchor: caret } });

        paste(view, { "text/plain": "roh *x*", "text/html": "<b>roh</b> <i>x</i>" });

        expect(docOf(view)).toBe(expected);
        expect(convert).not.toHaveBeenCalled();
        expect(notices).toEqual([]);
    });

    it("pastes formatted content right behind code as what it is", () => {
        const view = pasteAt("ein `code`", 10, { "text/plain": "x", "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("ein `code`**fett**");
    });

    it("says so, and pastes plain text, where the field could not be read with the content in it", () => {
        const { view, notices } = mountNoting("vorher ");
        view.dispatch({ selection: { anchor: 7 } });
        jest.spyOn(plainText, "readMarkdown").mockImplementation(() => {
            throw new Error("a fault in the reader");
        });

        paste(view, { "text/plain": "nur Text", "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("vorher nur Text");
        expect(notices).toEqual(["paste-failed"]);
    });
});

describe("content too large to be converted", () => {
    const filler = (length: number): string => `<p>${"a".repeat(length - 7)}</p>`;

    it("is converted up to the limit", () => {
        const convert = jest.spyOn(pasteModule, "readPaste").mockReturnValue({ markdown: "**umgewandelt**", failure: null });
        const { view, notices } = mountNoting("");
        const html = filler(MAX_PASTE_HTML_LENGTH);
        expect(html).toHaveLength(MAX_PASTE_HTML_LENGTH);

        paste(view, { "text/plain": "reiner Text", "text/html": html });

        expect(convert).toHaveBeenCalledTimes(1);
        expect(docOf(view)).toBe("**umgewandelt**");
        expect(notices).toEqual([]);
    });

    it("is not read beyond it: the clipboard's text is pasted, and a notice says so", () => {
        const parse = jest.spyOn(DOMParser.prototype, "parseFromString");
        const { view, notices } = mountNoting("");
        const html = filler(MAX_PASTE_HTML_LENGTH + 1);
        expect(html).toHaveLength(MAX_PASTE_HTML_LENGTH + 1);

        const taken = paste(view, { "text/plain": "reiner Text", "text/html": html });

        expect(taken).toBe(true);
        expect(parse).not.toHaveBeenCalled();
        expect(docOf(view)).toBe("reiner Text");
        expect(notices).toEqual(["paste-too-large"]);
    });

    it("says so even when the clipboard holds no text to paste instead", () => {
        const { view, notices } = mountNoting("bleibt");

        paste(view, { "text/html": filler(MAX_PASTE_HTML_LENGTH + 1) });

        expect(docOf(view)).toBe("bleibt");
        // Not that it was pasted as plain text: nothing was.
        expect(notices).toEqual(["paste-failed"]);
    });
});

describe("content whose placing fails", () => {
    const list = { "text/plain": "nur Text", "text/html": "<ul><li>neu</li></ul>" };

    it("is pasted as the clipboard's text, and a notice says so", () => {
        jest.spyOn(listPaste, "placedInList").mockImplementation(() => {
            throw new RangeError("Invalid change range");
        });
        const { view, notices } = mountNoting("- eins");
        view.dispatch({ selection: { anchor: 6 } });

        const taken = paste(view, list);

        expect(taken).toBe(true);
        expect(docOf(view)).toBe("- einsnur Text");
        expect(notices).toEqual(["paste-failed"]);
    });

    it("is pasted as text too when a letter that was there would be gone", () => {
        jest.spyOn(listPaste, "placedInList").mockImplementation((state) => ({
            changes: state.changes([
                { from: 0, to: 1 },
                { from: 4, insert: " neu" },
            ]),
            caret: 7,
            tree: markdownLanguage.parser.parse("ext neu"),
        }));
        const { view, notices } = mountNoting("Text");
        view.dispatch({ selection: { anchor: 4 } });

        paste(view, list);

        expect(docOf(view)).toBe("Textnur Text");
        expect(notices).toEqual(["paste-failed"]);
    });
});

describe("content that is not converted", () => {
    /** Every reason there is, and what is said about it. A new one does not compile until it stands here. */
    const SAID: Readonly<Record<PasteFailure, EditorNotice>> = {
        "too-long": "paste-too-large",
        "too-many-elements": "paste-too-large",
        "too-many-nodes": "paste-too-large",
        unreadable: "paste-failed",
    };
    const reasons = Object.entries(SAID) as [PasteFailure, EditorNotice][];
    const failed = (failure: PasteFailure): PasteReading =>
        failure === "unreadable" ? { markdown: null, failure, cause: new Error("geheim") } : { markdown: null, failure };

    it.each(reasons)("because it is %s: the clipboard's text is pasted, and a notice says so (%s)", (failure, notice) => {
        jest.spyOn(pasteModule, "readPaste").mockReturnValue(failed(failure));
        const { view, notices } = mountNoting("vorher ");
        view.dispatch({ selection: { anchor: 7 } });

        const taken = paste(view, { "text/plain": "reiner Text", "text/html": "<b>fett</b>" });

        expect(taken).toBe(true);
        expect(docOf(view)).toBe("vorher reiner Text");
        expect(notices).toEqual([notice]);
    });

    it.each(reasons)("because it is %s, and there is no text beside it: what is selected stays, and a notice says so", (failure) => {
        jest.spyOn(pasteModule, "readPaste").mockReturnValue(failed(failure));
        const { view, notices } = mountNoting("vorher MITTE nachher");
        view.dispatch({ selection: { anchor: 7, head: 12 } });

        paste(view, { "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("vorher MITTE nachher");
        expect(notices).toEqual(["paste-failed"]);
    });

    it("because a parser would make too much of it: it is not handed to one", () => {
        const parse = jest.spyOn(DOMParser.prototype, "parseFromString");
        const { view, notices } = mountNoting("");
        // Every paragraph opens all the formats before it again.
        const html = Array.from({ length: 40 }, (_, index) => `<b id="${index.toString()}">`).join("") + "<p>a".repeat(1000);

        paste(view, { "text/plain": "reiner Text", "text/html": html });

        expect(parse).not.toHaveBeenCalled();
        expect(docOf(view)).toBe("reiner Text");
        expect(notices).toEqual(["paste-too-large"]);
    });

    it("keeps to itself what went wrong: nothing of it reaches the console", () => {
        const said = (["log", "info", "warn", "error"] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => undefined));
        jest.spyOn(pasteModule, "readPaste").mockReturnValue(failed("unreadable"));
        const { view } = mountNoting("");

        paste(view, { "text/plain": "reiner Text", "text/html": "<b>fett</b>" });

        expect(said.flatMap((spy) => spy.mock.calls)).toEqual([]);
    });
});

describe("content that came without a text of its own", () => {
    it("is read once, for its Markdown and for its text", () => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const { view, notices } = mountNoting("```\ncode\n```");
        view.dispatch({ selection: { anchor: 6 } });

        paste(view, { "text/html": "<b>roh</b>" });
        expect(docOf(view)).toBe("```\ncorohde\n```");
        expect(convert).toHaveBeenCalledTimes(1);

        view.dispatch({ selection: { anchor: view.state.doc.length } });
        paste(view, { "text/html": "<b>a</b>".repeat(2000) });
        expect(convert).toHaveBeenCalledTimes(2);
        expect(notices).toHaveLength(0);
    });
});

describe("a form in what is pasted, whose fields carry the names a reader would ask for", () => {
    const FIELDS = ["childNodes", "nodeType", "localName", "firstChild", "nextSibling", "getAttribute", "textContent", "innerText", "nodeName"];
    const form = (inner: string): string =>
        `<form>${FIELDS.map((name) => `<input name="${name}"><input id="${name}">`).join("")}${inner}</form>`;

    it.each([
        ["into an empty field", "", "<p>eins <b>zwei</b></p><ul><li>drei</li></ul>", "eins **zwei**\n\n- drei"],
        ["into a list", "- vorher\n- ", "<ul><li>eins</li><li><b>zwei</b></li></ul>", "- vorher\n- eins\n- **zwei**"],
    ])("is never asked anything, by nobody: %s", (_where, doc, inner, expected) => {
        const names = noNames();
        parseIntoNamedForms(names);
        const { view, notices } = mountNoting(doc);
        view.dispatch({ selection: { anchor: doc.length } });

        paste(view, { "text/plain": "nur Text", "text/html": form(inner) });

        expect(names.given).toEqual(expect.arrayContaining(FIELDS));
        expect(names.asked).toEqual([]);
        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });
});

describe("content that would make the field too long", () => {
    const nearly = "a ".repeat(MAX_TEXT_LENGTH / 2 - 10);

    it("is pasted as the clipboard's text when its Markdown would cost the field its formatting", () => {
        const { view, notices } = mountNoting(nearly);
        view.dispatch({ selection: { anchor: nearly.length } });

        // Twelve characters of text; with their markup, more than the twenty there is room for.
        paste(view, { "text/plain": "a b c d e f", "text/html": "<b>a</b> <i>b</i> <b>c</b> <i>d</i> <b>e</b> <i>f</i>" });

        expect(docOf(view)).toBe(`${nearly}a b c d e f`);
        expect(view.state.field(fieldReading).kind).toBe("formatted");
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it("is pasted as Markdown when that still fits", () => {
        const { view, notices } = mountNoting(nearly);
        view.dispatch({ selection: { anchor: nearly.length } });

        paste(view, { "text/plain": "a b", "text/html": "<b>a</b> <i>b</i>" });

        expect(docOf(view)).toBe(`${nearly}**a** *b*`);
        expect(notices).toEqual([]);
    });

    it("is refused, and says so, when the column has no room for it", () => {
        const { view, notices } = mountNoting("12345678", { columnLimit: 10 });
        view.dispatch({ selection: { anchor: 8 } });

        paste(view, { "text/plain": "abc", "text/html": "<b>abc</b>" });

        expect(docOf(view)).toBe("12345678");
        expect(notices).toEqual(["column-full"]);
    });
});

describe("content whose Markdown alone is longer than a field may be", () => {
    it("is pasted as the clipboard's text, and a notice says so", () => {
        const { view, notices } = mountNoting("");

        // Ten characters of Markdown for four of text: 11,000 for a field of 10,000.
        paste(view, { "text/plain": "kurzer Text", "text/html": "<b>a</b> <i>b</i> ".repeat(1100) });

        expect(docOf(view)).toBe("kurzer Text");
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it("is not read as Markdown at all, however much of the field it would replace", () => {
        const read = jest.spyOn(plainText, "readMarkdown");
        const { view, notices } = mountNoting("alt");
        view.dispatch({ selection: { anchor: 0, head: 3 } });
        read.mockClear();

        paste(view, { "text/plain": "kurz", "text/html": `<p>${"a".repeat(MAX_TEXT_LENGTH + 1)}</p>` });

        expect(docOf(view)).toBe("kurz");
        expect(notices).toEqual(["paste-over-limit"]);
        expect(read.mock.calls.map(([text]) => text.length).filter((length) => length > MAX_TEXT_LENGTH)).toEqual([]);
    });

    it("is pasted as Markdown when it is exactly as long as a field may be", () => {
        const { view, notices } = mountNoting("");
        const longest = "a".repeat(MAX_TEXT_LENGTH);

        paste(view, { "text/plain": "kurz", "text/html": `<p>${longest}</p>` });

        expect(docOf(view)).toBe(longest);
        expect(view.state.field(fieldReading).kind).toBe("formatted");
        expect(notices).toEqual([]);
    });
});

describe("pasting into a field without formatting", () => {
    it("pastes the clipboard's text and converts nothing", () => {
        const convert = jest.spyOn(pasteModule, "readPaste");
        const content: EditorContent = { kind: "plain", text: "reiner Text ", reason: "too-long" };
        const { view, notices } = mountNoting("", { content });
        view.dispatch({ selection: { anchor: 12 } });

        paste(view, { "text/plain": "fett", "text/html": "<b>fett</b>" });

        expect(docOf(view)).toBe("reiner Text fett");
        expect(convert).not.toHaveBeenCalled();
        expect(notices).toEqual([]);
    });
});
