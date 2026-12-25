/**
 * Copying, cutting, dragging and doubling a line: what leaves the editor, and
 * what becomes of it where it arrives.
 */
import { undo, undoDepth } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import type { ChangeSet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { MAX_TEXT_LENGTH, readMarkdown } from "../../src/domain/plainText";
import * as clipboard from "../../src/editor/clipboard";
import { MARKDOWN_TYPE } from "../../src/editor/clipboard";
import { editorNotice, fieldReading } from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
import { markdownLanguage } from "../../src/editor/language";
import { insideCode } from "../../src/editor/treeReading";
import { LOOP_TIMEOUT_MS, randomMarkdown, seededRandom } from "../support/randomText";
import { anchors, carrier, docOf, mount, paste, press, settle, take, transfer, unmountAll } from "./support";
import type { SetupOverrides } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

interface Field {
    readonly view: EditorView;
    readonly notices: EditorNotice[];
    /** What was changed, one after the other. */
    readonly changes: ChangeSet[];
}

function field(markdown: string, overrides: SetupOverrides = {}): Field {
    const notices: EditorNotice[] = [];
    const changes: ChangeSet[] = [];
    const listener = EditorView.updateListener.of((update) => {
        if (update.docChanged) {
            changes.push(update.changes);
        }
        for (const effect of update.transactions.flatMap((transaction) => transaction.effects)) {
            if (effect.is(editorNotice)) {
                notices.push(effect.value);
            }
        }
    });
    return { view: mount(markdown, overrides, listener), notices, changes };
}

function plainField(text: string): Field {
    return field("", { content: { kind: "plain", text, reason: "limit" } });
}

function select(view: EditorView, from: number, to: number = from): void {
    view.dispatch({ selection: { anchor: from, head: to } });
    settle(view);
}

/** The text of the column. */
function column(view: EditorView): string {
    return view.state.field(fieldReading).plainText;
}

/** Sends an event of a drag, and says whether the editor took it. */
function sendDrag(view: EditorView, type: string, dataTransfer: DataTransfer, held: MouseEventInit = {}): boolean {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, ...held });
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    view.contentDOM.dispatchEvent(event);
    settle(view);
    return event.defaultPrevented;
}

/** Drops something at a position. Nothing is laid out here, so the place under the pointer has to be told. */
function dropAt(view: EditorView, at: number, dataTransfer: DataTransfer, held: MouseEventInit = {}): boolean {
    jest.spyOn(view, "posAtCoords").mockReturnValue(at);
    return sendDrag(view, "drop", dataTransfer, held);
}

/** Starts to drag what is selected, and says what is on its way. */
function pickUp(view: EditorView): DataTransfer {
    const { transfer: dataTransfer } = carrier();
    sendDrag(view, "dragstart", dataTransfer);
    return dataTransfer;
}

/**
 * Drags what is selected in one editor to a position in another, or in the same
 * one. A browser tells the end of it to the element that was dragged. Where
 * that is gone by then, nobody hears of it.
 */
function drag(source: EditorView, target: EditorView, at: number, held: MouseEventInit = {}, end: "heard" | "unheard" = "heard"): void {
    const dataTransfer = pickUp(source);
    dropAt(target, at, dataTransfer, held);
    if (end === "heard") {
        sendDrag(source, "dragend", dataTransfer);
    }
}

const FETT = "**fett** und \\[x\\] ";
const FETT_TEXT = "fett und [x] ";

/** A field with formatting that has no room for as much as another word. */
function fullField(start: string): Field {
    const filled = start + "Wort ".repeat(Math.floor((MAX_TEXT_LENGTH - start.length) / 5));
    return field(filled + "x".repeat(MAX_TEXT_LENGTH - filled.length));
}

describe("what is copied", () => {
    it.each([
        ["bold words", "a |**fett**| b", "fett", "**fett**"],
        ["masked signs", "|a \\[b\\] c|", "a [b] c", "a \\[b\\] c"],
        ["a link", "|[Text](https://example.com/)|", "Text (https://example.com/)", "[Text](https://example.com/)"],
        ["a list", "|- eins\n- zwei|", "• eins\n• zwei", "- eins\n- zwei"],
        ["the first half of a bold word", "a |**fe|tt** b", "fe", "**fe**"],
        ["the second half of a bold word", "a **fe|tt** b|", "tt b", "**tt** b"],
        ["a bold word without its first marks", "a **|fett**| b", "fett", "**fett**"],
        ["half of a bold stretch, from a blank on", "**eins| zwei** b|", " zwei b", " **zwei** b"],
        ["markup in markup", "**a *b|c* d** e|", "c d e", "***c* d** e"],
        ["half of a link", "[Te|xt](https://example.com/)|", "xt (https://example.com/)", "[xt](https://example.com/)"],
        ["the end of a bold word and no letter of it", "**fett|** b|", " b", " b"],
        ["words within a bold stretch", "**eins |zwei| drei**", "zwei", "zwei"],
        ["the address within a link", "[Text](|https://example.com/|)", "https://example.com/", "https://example.com/"],
        ["nothing but marks", "a |**|fett**", "**", undefined],
        ["nothing but a fence", "|```js|\neins\n```", "```js", undefined],
        ["code", "```\n|ab\n  c*d|\n```", "ab\n  c*d", undefined],
        ["a stretch of code in a line", "x `|a*b|` y", "a*b", undefined],
        ["the line, when nothing is selected", "eins\n**zw||ei**\ndrei", "zwei", "**zwei**"],
    ])("is its plain text, and the Markdown next to it: %s", async (_what, marked, text, markdown) => {
        const [before = "", middle = "", after = ""] = marked.split("|");
        const { view } = field(before + middle + after);
        select(view, before.length, before.length + middle.length);

        const data = await take(view);

        expect(data["text/plain"]).toBe(text);
        expect(data[MARKDOWN_TYPE]).toBe(markdown);
        expect(docOf(view)).toBe(before + middle + after);
    });

    it("is the same when it is cut, and is gone then", async () => {
        const { view } = field("a **fett** b");
        select(view, 2, 11);

        const data = await take(view, "cut");

        expect(data).toEqual({ "text/plain": "fett ", [MARKDOWN_TYPE]: "**fett** " });
        expect(docOf(view)).toBe("a b");
    });

    it("is the same in a field for reading, which keeps it", async () => {
        const { view } = field("a **fett** b", { mode: "read" });
        select(view, 2, 10);

        const data = await take(view, "cut");

        expect(data).toEqual({ "text/plain": "fett", [MARKDOWN_TYPE]: "**fett**" });
        expect(docOf(view)).toBe("a **fett** b");
    });

    it("is the Markdown as text in the source view, and the text in a field without formatting", async () => {
        const source = field("a **fett** b", { mode: "source" });
        const plain = plainField("a **kein** b");
        select(source.view, 2, 10);
        select(plain.view, 2, 10);

        expect(await take(source.view)).toEqual({ "text/plain": "**fett**" });
        expect(await take(plain.view)).toEqual({ "text/plain": "**kein**" });
    });
});

describe("what was copied, pasted into a field with formatting", () => {
    /** Copies one stretch and pastes it in place of another. */
    async function copyTo(doc: string, [from, to]: readonly [number, number], at: number, how: "copy" | "cut" = "copy"): Promise<Field> {
        const result = field(doc);
        select(result.view, from, to);
        const data = await take(result.view, how);
        select(result.view, at);
        paste(result.view, data);
        return result;
    }

    it("keeps its formatting", async () => {
        const { view, notices } = await copyTo("**fett** \\[x\\] b", [0, 14], 16);

        expect(docOf(view)).toBe("**fett** \\[x\\] b**fett** \\[x\\]");
        expect(column(view)).toBe("fett [x] bfett [x]");
        expect(view.state.selection.main.head).toBe(docOf(view).length);
        expect(notices).toEqual([]);
    });

    it("is back where it was cut", async () => {
        const { view } = field("a **fett** b");
        select(view, 4, 8);
        const data = await take(view, "cut");

        // No signs without anything between them, and no word without its formatting.
        expect(docOf(view)).toBe("a  b");
        paste(view, data);
        expect(docOf(view)).toBe("a **fett** b");
    });

    it("goes above the line when it was a line nobody had selected", async () => {
        const { view } = await copyTo("eins\n**zwei**\ndrei", [7, 7], 16);

        expect(docOf(view)).toBe("eins\n**zwei**\n**zwei**\ndrei");
        expect(view.state.selection.main.head).toBe(25);
    });

    it.each([
        ["a heading behind words", "## Titel\n\nText", [0, 8], 14, "## Titel\n\nText\n\n## Titel"],
        ["a list in the middle of words", "- eins\n- zwei\n\nText", [0, 13], 17, "- eins\n- zwei\n\nTe\n\n- eins\n- zwei\n\nxt"],
    ] as const)("gets lines of its own where it would show its marks otherwise: %s", async (_what, doc, stretch, at, expected) => {
        const { view, notices } = await copyTo(doc, stretch, at);

        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });

    it("is its plain text inside code", async () => {
        const { view, notices } = await copyTo("**fett** `code`", [0, 8], 12);

        expect(docOf(view)).toBe("**fett** `cofettde`");
        expect(notices).toEqual([]);
    });

    it("is its plain text, and that is said, where it cannot be formatted", () => {
        const { view, notices } = field("Text");
        select(view, 4);

        paste(view, { "text/plain": "ett und", [MARKDOWN_TYPE]: "ett** und" });

        expect(docOf(view)).toBe("Textett und");
        expect(notices).toEqual(["paste-failed"]);
    });

    it("is readable where the browser does not hand the Markdown on", async () => {
        const { view, notices } = field(`${FETT}ende`);
        select(view, 0, FETT.length);
        const data = await take(view);
        select(view, docOf(view).length);

        paste(view, { "text/plain": data["text/plain"] ?? "" });

        expect(column(view)).toBe(`${FETT_TEXT}ende${FETT_TEXT}`);
        expect(notices).toEqual([]);
    });

    it("comes as Markdown into the source view", () => {
        const { view } = field("a ", { mode: "source" });
        select(view, 2);

        paste(view, { "text/plain": "fett", [MARKDOWN_TYPE]: "**fett**" });

        expect(docOf(view)).toBe("a **fett**");
    });
});

describe("what is around a place where a copy goes in", () => {
    /** Pastes what a stretch of one text gives, "|" at both ends of it, into another text at its "|". */
    async function between(from: string, into: string): Promise<Field & { readonly was: string }> {
        const [before = "", middle = "", after = ""] = from.split("|");
        const source = field(before + middle + after);
        select(source.view, before.length, before.length + middle.length);
        const data = await take(source.view);
        const [front = "", back = ""] = into.split("|");
        const target = field(front + back);
        const was = column(target.view);
        select(target.view, front.length);
        paste(target.view, data);
        return { ...target, was };
    }

    it.each([
        ["a heading", "|eins\n|zwei", "Text |# Wort", "Text eins\n\\# Wort", "Text eins\n# Wort"],
        ["an entry", "|eins\n|zwei", "Text |- Wort", "Text eins\n\\- Wort", "Text eins\n- Wort"],
        ["a heading of the line above", "eins\n\n|---\n|", "Wort\n|", "Wort\n\n---", "Wort\n\n───"],
        ["a part of a list", "|- eins\n|- zwei", "|Wort", "- eins\n\nWort", "• eins\n\nWort"],
        ["a part of a quote", "|> eins\n|\nzwei", "|Wort", "> eins\n\nWort", "│ eins\n\nWort"],
        ["a part of a heading", "|# eins|", "|Wort", "# eins\n\nWort", "EINS\n\nWort"],
        ["a part of a copied line", "ze||ile\n\nx", "Wort", "zeile\nWort", "zeile\nWort"],
        ["a part of a list by a copied line", "- ei||ns\n\nx", "Wo|rt", "- eins\n\nWort", "• eins\n\nWort"],
        ["another text when a heading is split", "|eins\n\nzwei|", "# Ti|tel", "# Tieins\n\nzweitel", "TIEINS\n\nzweitel"],
    ])("does not become %s", async (_what, from, into, doc, text) => {
        const { view, notices } = await between(from, into);

        expect({ doc: docOf(view), text: column(view), notices }).toEqual({ doc, text, notices: [] });
    });

    it.each([
        ["from the fence on", "|```js\neins\nz|wei\n```", "    eins\n    z", "```js\neins\nz\n```"],
        ["up to the end of a line", "|```\neins\n|zwei\n```", "    eins\n", "```\neins\n```"],
        ["to words behind it", "```js\nei|ns\n```\n\nWort|", "ns\n\nWort", "```js\nns\n```\n\nWort"],
        ["in a quote", "|> ```\n> eins\n> z|wei\n> ```", "│     eins\n│     z", "> ```\n> eins\n> z\n> ```"],
    ])("does not become code by a copy of a part of some: %s", async (_what, from, text, markdown) => {
        const [before = "", middle = "", after = ""] = from.split("|");
        const source = field(before + middle + after);
        select(source.view, before.length, before.length + middle.length);
        const data = await take(source.view);
        expect(data[MARKDOWN_TYPE]).toBe(markdown);
        expect(data["text/plain"]).toBe(text);

        const { view } = await between(from, "vorher\n\n|\n\nnachher");

        expect(insideCode(syntaxTree(view.state), docOf(view).length - 1, docOf(view).length - 1)).toBe(false);
        expect(column(view).endsWith("nachher")).toBe(true);
    });

    it("does not become code when a foreign page leaves a fence open", () => {
        const { view } = field("vorher\n\n\n\nnachher");
        select(view, 8);

        paste(view, { "text/plain": "eins", [MARKDOWN_TYPE]: "```\neins" });

        expect(docOf(view)).toBe("vorher\n\neins\n\nnachher");
    });

    it("does not lose its code to a fence that is left open in front of it", () => {
        const { view, notices } = field("vorher\n\n\n```\na\n```");
        select(view, 8);

        paste(view, { "text/plain": "eins", [MARKDOWN_TYPE]: "```\neins" });

        expect(docOf(view)).toBe("vorher\n\neins\n```\na\n```");
        expect(notices).toEqual(["paste-failed"]);
    });

    it("comes together where what was between is replaced", () => {
        const { view, notices } = field("# Titel\n\nText danach");
        select(view, 5, 13);

        paste(view, { "text/plain": "x", [MARKDOWN_TYPE]: "**x**" });

        expect(docOf(view)).toBe("# Tit**x** danach");
        expect(notices).toEqual([]);
    });

    it("goes on as it did when words are put back into it", async () => {
        const doc = "siehe https://example.com/pfad";
        const { view, notices } = field(doc);
        select(view, 25, 30);
        const data = await take(view, "cut");

        paste(view, data);

        expect(docOf(view)).toBe(doc);
        expect(notices).toEqual([]);
    });
});

describe("a copy of several paragraphs that goes into the text of an entry", () => {
    const COPY = { "text/plain": "eins\n\nzwei", [MARKDOWN_TYPE]: "**eins**\n\nzwei" };

    function into(marked: string, data: Record<string, string>): Field {
        const [front = "", back = ""] = marked.split("|");
        const target = field(front + back);
        select(target.view, front.length);
        paste(target.view, data);
        return target;
    }

    it.each([
        ["with entries below it", "- alpha| beta\n  - unter", "- alpha**eins**\n\n  zwei beta\n  - unter", "• alphaeins\n\n  zwei beta\n  ◦ unter"],
        ["with one after it", "- alpha| beta\n- weiter", "- alpha**eins**\n\n  zwei beta\n- weiter", "• alphaeins\n\n  zwei beta\n• weiter"],
        [
            "in a list in a list",
            "- a\n  - alpha| beta\n    - unter\n- z",
            "- a\n  - alpha**eins**\n\n    zwei beta\n    - unter\n- z",
            "• a\n  ◦ alphaeins\n\n    zwei beta\n    ◦ unter\n• z",
        ],
        ["with a number", "10. alpha| beta\n    - unter", "10. alpha**eins**\n\n    zwei beta\n    - unter", "10. alphaeins\n\n    zwei beta\n    ◦ unter"],
        ["with a wide mark", "-   alpha| beta\n    - unter", "-   alpha**eins**\n\n    zwei beta\n    - unter", "•   alphaeins\n\n    zwei beta\n    ◦ unter"],
        ["of a task", "- [ ] alpha| beta\n  - unter", "- [ ] alpha**eins**\n\n  zwei beta\n  - unter", "☐ alphaeins\n\n  zwei beta\n  ◦ unter"],
        ["in a quote", "> - alpha| beta\n>   - unter", "> - alpha**eins**\n>\n>   zwei beta\n>   - unter", "│ • alphaeins\n│\n│   zwei beta\n│   ◦ unter"],
        [
            "in a quote without a blank behind its mark",
            ">- alpha| beta\n>   - unter",
            ">- alpha**eins**\n>\n>   zwei beta\n>   - unter",
            "│ • alphaeins\n│\n│   zwei beta\n│   ◦ unter",
        ],
        ["with a tab behind its mark", "-\talpha| beta\n\t- unter", "-\talpha**eins**\n\n    zwei beta\n\t- unter", "•\talphaeins\n\n    zwei beta\n\t◦ unter"],
        ["with its text below its mark", "-\n  alpha| beta\n  - unter", "-\n  alpha**eins**\n\n  zwei beta\n  - unter", "•\n  alphaeins\n\n  zwei beta\n  ◦ unter"],
        ["with blanks behind its mark, and its text below", "-   \n  alpha| beta\n  - unter", "-   \n  alpha**eins**\n\n  zwei beta\n  - unter", "•   \n  alphaeins\n\n  zwei beta\n  ◦ unter"],
        [
            "with a tab in a quote that began above",
            "1. > - a\n   >\t- alpha| beta",
            "1. > - a\n   >\t- alpha**eins**\n   >\n   >\t  zwei beta",
            "1. │ ◦ a\n   │\t◦ alphaeins\n   │\n   │\t  zwei beta",
        ],
        [
            "with code behind its mark, and text below that",
            "-     code\n\n  alpha| beta\n  - unter",
            "-     code\n\n  alpha**eins**\n\n  zwei beta\n  - unter",
            "•     code\n\n  alphaeins\n\n  zwei beta\n  ◦ unter",
        ],
        [
            "in a list in a list, with tabs",
            "- a\n\t-\talpha| beta\n- z",
            "- a\n\t-\talpha**eins**\n\n        zwei beta\n- z",
            "• a\n\t◦\talphaeins\n\n        zwei beta\n• z",
        ],
    ])("stays in it, and all that belongs to it does: %s", (_what, marked, doc, text) => {
        const { view, notices } = into(marked, COPY);

        expect({ doc: docOf(view), text: column(view), notices }).toEqual({ doc, text, notices: [] });
        expect(docOf(view).slice(0, view.state.selection.main.head)).toMatch(/zwei$/);
    });

    it(
        "stays in it however the marks are written, and to the column",
        () => {
            const { parser } = markdownLanguage;
            const random = seededRandom(73);
            const any = (from: readonly string[]): string => from[Math.floor(random() * from.length)] ?? "";
            /** Where the entry starts that holds a word. */
            const holding = (doc: string, word: string): number | undefined => {
                let node: SyntaxNode | null = parser.parse(doc).resolveInner(doc.indexOf(word) + 1);
                while (node !== null && node.name !== "ListItem") {
                    node = node.parent;
                }
                return node?.from;
            };
            // One blank less in front of it and code is text, one more and it starts with a blank.
            const code = { "text/plain": "eins\n\n    zwei", [MARKDOWN_TYPE]: "**eins**\n\n    zwei" };
            const wrong: string[] = [];
            let taken = 0;
            for (let round = 0; round < 600; round++) {
                // Marks in a row, of quotes and of lists, with blanks and tabs between them, below a line that began some of them.
                const gap = ["", " ", "  ", "    ", "     ", "\t"];
                const above = any(["", "- oben\n", "> - oben\n", "1. oben\n   - innen\n", "1. > - oben\n   ", "- > oben\n  ", "> > oben\n> "]);
                const marks = Array.from({ length: 1 + Math.floor(random() * 2) }, () => any(["-", "*", "1.", "10)", ">", ">"]) + any(gap)).join("");
                const front = `${above}${any(["", "", " ", "  ", "\t"])}${marks}${any(["-", "+", "7."])}${any(gap.slice(1))}alpha`;
                const entry = holding(front, "alpha");
                if (entry === undefined || parser.parse(front).resolveInner(front.length - 1).name !== "Paragraph") {
                    continue;
                }
                taken++;
                const { view } = into(`${front}|`, code);
                const doc = docOf(view);
                const inner = parser.parse(doc).resolveInner(doc.indexOf("zwei") + 1);
                if (!doc.includes("**eins**") || holding(doc, "zwei") !== entry || inner.name !== "CodeText" || doc.slice(inner.from, inner.to) !== "zwei") {
                    wrong.push(doc);
                }
                unmountAll();
            }
            expect(wrong).toEqual([]);
            expect(taken).toBeGreaterThan(200);
        },
        LOOP_TIMEOUT_MS,
    );

    it("keeps the tabs of code from ending up in other columns", () => {
        const copy = "**s**\n\n\ta*b*c\n\t\td\n  \te";
        const { view } = into("- alpha|\n- weiter", { "text/plain": "s\n\n    a*b*c\n    \td\n    e", [MARKDOWN_TYPE]: copy });

        expect(docOf(view)).toBe("- alpha**s**\n\n      a*b*c\n      \td\n      e\n- weiter");
        expect(column(view)).toContain("a*b*c");
    });

    it("keeps the blanks of code, and a line of nothing else that is seen", () => {
        const copy = "**s**\n\n```\na\n    \nb\n```\n\n\u00a0";
        const { view } = into("- alpha|\n- weiter", { "text/plain": "s", [MARKDOWN_TYPE]: copy });

        expect(docOf(view)).toBe("- alpha**s**\n\n  ```\n  a\n      \n  b\n  ```\n\n  \u00a0\n- weiter");
    });

    it("stays in it with a line break of its own, too", () => {
        const { view } = into("- alpha| beta\n  - unter", { "text/plain": "eins\nzwei", [MARKDOWN_TYPE]: "**eins**\\\nzwei" });

        expect(docOf(view)).toBe("- alpha**eins**\\\n  zwei beta\n  - unter");
        expect(column(view)).toBe("• alphaeins\n  zwei beta\n  ◦ unter");
    });

    it("keeps its formatting where there is room for the copy, and none for the indent", () => {
        const front = `${"x".repeat(MAX_TEXT_LENGTH - 23)}\n\n10. alpha`;
        const { view, notices } = into(`${front}|`, { "text/plain": "a\n\nb\n\nc", [MARKDOWN_TYPE]: "**a**\n\nb\n\nc" });

        expect(notices).toEqual([]);
        expect(docOf(view)).toBe(`${front}**a**\n\nb\n\nc`);
    });

    it("puts what is left of the line below it when the copy ends with a line break", () => {
        const { view } = into("- alpha| beta\n  - unter", { "text/plain": "eins\n\nzwei\n", [MARKDOWN_TYPE]: "eins\n\nzwei\n" });

        expect(column(view)).toBe("• alphaeins\n\n  zwei\n   beta\n  ◦ unter");
    });

    it("is a part of the entry when it goes in at its start", () => {
        const { view } = into("|- alpha\n- beta", { "text/plain": "eins\n\nzwei\n\n", [MARKDOWN_TYPE]: "eins\n\nzwei\n\n" });

        // The caret cannot stand in front of a mark nobody sees, so the copy goes into the entry.
        expect(docOf(view)).toBe("- eins\n\n  zwei\n\n  alpha\n- beta");
    });

    it("leaves a copy that has entries of its own to go on in the list", () => {
        const { view } = into("- alpha| beta\n- weiter", { "text/plain": "s\n• zwei", [MARKDOWN_TYPE]: "s\n- zwei" });

        expect(docOf(view)).toBe("- alphas\n- zwei beta\n- weiter");
    });
});

describe("an entry that was just begun, right below a paragraph", () => {
    // Without a word behind it the mark is none yet: "-" underlines the line above, any other is text.
    const WAYS = {
        "a copy": { "text/plain": "fett", [MARKDOWN_TYPE]: "**fett**" },
        HTML: { "text/plain": "fett", "text/html": "<b>fett</b>" },
    };
    const MARKS = ["-", "*", "+", "1."];

    it.each(Object.entries(WAYS).flatMap(([way, data]) => MARKS.map((mark) => [mark, way, data] as const)))(
        "takes in what is pasted behind its mark: %s, from %s",
        (mark, _way, data) => {
            const { view, notices } = field(`Zutaten:\n${mark} `);
            select(view, docOf(view).length);

            paste(view, data);

            expect(docOf(view)).toBe(`Zutaten:\n${mark} **fett**`);
            expect(column(view)).toBe(`Zutaten:\n${mark === "1." ? mark : "•"} fett`);
            expect(view.state.selection.main.head).toBe(docOf(view).length);
            expect(notices).toEqual([]);
        },
    );

    it.each([
        ["words without markup", "Zutaten:\n- |", "Mehl", "Zutaten:\n- Mehl"],
        ["in an entry of another list", "- eins\n  - |", "**fett**", "- eins\n  - **fett**"],
        ["in a quote", "> Zutaten:\n> - |", "**fett**", "> Zutaten:\n> - **fett**"],
        ["above another entry", "Zutaten:\n- |\n- Butter", "**fett**", "Zutaten:\n- **fett**\n- Butter"],
    ])("takes in a copy: %s", (_what, marked, markdown, expected) => {
        const { view, notices } = field(marked.replace("|", ""));
        select(view, marked.indexOf("|"));

        paste(view, { "text/plain": markdown.replace(/\*/g, ""), [MARKDOWN_TYPE]: markdown });

        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });

    // Without the blank line in front the empty entry would underline the paragraph, or be no entry.
    it.each(MARKS)("has its text back when that was cut, below a blank line: %s", async (mark) => {
        const doc = `Zutaten:\n${mark} **Mehl**`;
        const { view, notices } = field(doc);
        select(view, doc.indexOf("**"), doc.length);

        paste(view, await take(view, "cut"));

        expect(docOf(view)).toBe(`Zutaten:\n\n${mark} **Mehl**`);
        expect(notices).toEqual([]);
        while (undoDepth(view.state) > 0) {
            undo(view);
        }
        expect(docOf(view)).toBe(doc);
    });

    it.each(MARKS)("is as it was once cutting its text is undone: %s", async (mark) => {
        const doc = `Zutaten:\n${mark} **Mehl**`;
        const { view } = field(doc);
        select(view, doc.indexOf("**"), doc.length);
        await take(view, "cut");
        expect(docOf(view)).toBe(`Zutaten:\n\n${mark} `);

        undo(view);

        expect(docOf(view)).toBe(doc);
    });

    it("takes in what is dropped behind its mark", () => {
        const { view, notices } = field("**fett** eins\n\nZutaten:\n- ");
        select(view, 0, 9);

        drag(view, view, docOf(view).length);

        expect(docOf(view)).toBe("eins\n\nZutaten:\n- **fett** ");
        expect(notices).toEqual([]);
    });

    it.each(MARKS)("takes in the entries of a list of its kind: %s", (mark) => {
        const { view, notices } = field(`Zutaten:\n${mark} `);
        select(view, docOf(view).length);
        const list = mark === "1." ? "ol" : "ul";

        paste(view, { "text/plain": "a\nb", "text/html": `<${list}><li>a</li><li>b</li></${list}>` });

        expect(docOf(view)).toBe(`Zutaten:\n${mark} a\n${mark === "1." ? "2." : mark} b`);
        expect(notices).toEqual([]);
    });

    it.each(MARKS)("takes in the first of several blocks: %s", (mark) => {
        const { view, notices } = field(`Zutaten:\n${mark} `);
        select(view, docOf(view).length);

        paste(view, { "text/plain": "eins\n\nzwei", "text/html": "<p><b>eins</b></p><p>zwei</p>" });

        expect(docOf(view)).toBe(`Zutaten:\n${mark} **eins**\n\nzwei`);
        expect(notices).toEqual([]);
    });

    it("takes in a list where all its text is selected", () => {
        const { view, notices } = field("Zutaten:\n- Mehl");
        select(view, 11, 15);

        paste(view, { "text/plain": "a\nb", "text/html": "<ul><li>a</li><li>b</li></ul>" });

        expect(docOf(view)).toBe("Zutaten:\n- a\n- b");
        expect(notices).toEqual([]);
    });

    it.each([
        ["a heading that is underlined", "Titel\n---|", "Titel\n---\n\n**fett**"],
        ["a number that begins no list there", "Es waren\n12. |", "Es waren\n12. **fett**"],
    ])("is not what this is: %s", (_what, marked, expected) => {
        const { view, notices } = field(marked.replace("|", ""));
        select(view, marked.indexOf("|"));

        paste(view, WAYS["a copy"]);

        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });
});

describe("a block that comes behind the mark of an entry without text", () => {
    /** A copy, by its Markdown, and its text. */
    const COPIES = {
        bullets: ["- a\n- b", "• a\n• b"],
        numbers: ["1. a\n2. b", "1. a\n2. b"],
        code: ["```\neins\n```", "eins"],
        quote: ["> a\n> b", "a\nb"],
    } as const;

    const PLACES: readonly (readonly [string, string, keyof typeof COPIES, string])[] = [
        // Entries of a list of the same kind become entries of that list.
        ["a bullet just begun", "Zutaten:\n- |", "bullets", "Zutaten:\n- a\n- b"],
        ["a number just begun", "Schritte:\n1. |", "numbers", "Schritte:\n1. a\n2. b"],
        ["the last bullet of a list", "- eins\n- |", "bullets", "- eins\n- a\n- b"],
        ["the last number of a list", "1. eins\n2. |", "numbers", "1. eins\n2. a\n3. b"],
        ["a bullet in the middle", "- eins\n- |\n- zwei", "bullets", "- eins\n- a\n- b\n- zwei"],
        ["a bullet alone in the field", "- |", "bullets", "- a\n- b"],
        ["a number alone in the field", "1. |", "numbers", "1. a\n2. b"],
        ["a bullet with blanks behind it", "- eins\n- |  ", "bullets", "- eins\n- a\n- b"],
        // A list of the other kind, code and a quote are what the entry holds.
        ["a number just begun", "Schritte:\n1. |", "bullets", "Schritte:\n1. - a\n   - b"],
        ["a bullet just begun", "Zutaten:\n- |", "numbers", "Zutaten:\n- 1. a\n  2. b"],
        ["a bullet just begun", "Zutaten:\n- |", "code", "Zutaten:\n- ```\n  eins\n  ```"],
        ["a number just begun", "Schritte:\n1. |", "code", "Schritte:\n1. ```\n   eins\n   ```"],
        ["the last bullet of a list", "- eins\n- |", "code", "- eins\n- ```\n  eins\n  ```"],
        ["the last number of a list", "1. eins\n2. |", "code", "1. eins\n2. ```\n   eins\n   ```"],
        ["a bullet in a quote", "> Zutaten:\n> - |", "code", "> Zutaten:\n> - ```\n>   eins\n>   ```"],
        ["a bullet just begun", "Zutaten:\n- |", "quote", "Zutaten:\n- > a\n  > b"],
        // Behind the box of a task there are words, and no blocks.
        ["a task", "- [ ] |", "code", "- [ ] \n\n```\neins\n```"],
    ];

    it.each(PLACES.flatMap((place) => [[...place, "pasted"] as const, [...place, "dropped"] as const]))(
        "stays whole: %s, %j, %s, %j, %s",
        (_where, marked, kind, expected, how) => {
            const [markdown, text] = COPIES[kind];
            const at = marked.indexOf("|");
            const { view, notices } = field(marked.replace("|", ""));
            select(view, at);

            const data = { "text/plain": text, [MARKDOWN_TYPE]: markdown };
            if (how === "pasted") {
                paste(view, data);
            } else {
                dropAt(view, at, transfer(data));
            }

            expect(docOf(view)).toBe(expected);
            expect(notices).toEqual([]);
        },
    );

    it.each([
        ["<ul>", "Zutaten:\n- |", "<ul><li>a</li><li>b</li></ul>", "Zutaten:\n- a\n- b"],
        ["<ul>", "Schritte:\n1. |", "<ul><li>a</li><li>b</li></ul>", "Schritte:\n1. - a\n   - b"],
        ["<ol>", "Zutaten:\n- |", "<ol><li>a</li><li>b</li></ol>", "Zutaten:\n- 1. a\n  2. b"],
        ["<ol>", "Schritte:\n1. |", "<ol><li>a</li><li>b</li></ol>", "Schritte:\n1. a\n2. b"],
    ])("stays whole when it is HTML: %s, %j", (_what, marked, html, expected) => {
        const { view, notices } = field(marked.replace("|", ""));
        select(view, marked.indexOf("|"));

        paste(view, { "text/plain": "a\nb", "text/html": html });

        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });

    it.each([
        ["all its text", "- |eins|\n- zwei", "- a\n- b\n- zwei"],
        ["all its text and the entry below", "Zutaten:\n- |eins\n- zwei|", "Zutaten:\n- a\n- b"],
    ])("stays whole in place of what is selected: %s", (_what, marked, expected) => {
        const [front = "", chosen = "", behind = ""] = marked.split("|");
        const { view, notices } = field(front + chosen + behind);
        select(view, front.length, front.length + chosen.length);

        paste(view, { "text/plain": COPIES.bullets[1], [MARKDOWN_TYPE]: COPIES.bullets[0] });

        expect(docOf(view)).toBe(expected);
        expect(notices).toEqual([]);
    });

    it("goes on as it was copied where it starts with the words of an entry", () => {
        const { view } = field("Zutaten:\n- ");
        select(view, docOf(view).length);

        paste(view, { "text/plain": "a\n• b", [MARKDOWN_TYPE]: "a\n- b" });

        expect(docOf(view)).toBe("Zutaten:\n- a\n- b");
    });

    it("leaves a line across the page alone that is written with the marks of a list", () => {
        const { view, notices } = field("Text\n\n* * * ");
        select(view, docOf(view).length);

        paste(view, { "text/plain": "fett", [MARKDOWN_TYPE]: "**fett**" });

        expect(docOf(view)).toBe("Text\n\n* * * \n\n**fett**");
        expect(notices).toEqual([]);
    });
});

describe("a column without formatting never gets Markdown", () => {
    it.each(["copy", "cut"] as const)("from a paste at the limit after a %s", async (how) => {
        const { view, notices } = fullField(FETT);
        const before = column(view);
        select(view, 0, FETT.length);
        const data = await take(view, how);
        select(view, docOf(view).length);
        paste(view, data);
        if (how === "cut") {
            // There was room for it once. The second time there is not.
            expect(view.state.field(fieldReading).kind).toBe("formatted");
            paste(view, data);
        }

        expect(view.state.field(fieldReading).kind).toBe("plain");
        expect(column(view)).toBe(how === "copy" ? before + FETT_TEXT : before.slice(FETT_TEXT.length) + FETT_TEXT + FETT_TEXT);
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it("and the notice is the same when there was no formatting in what is pasted", async () => {
        const { view, notices } = fullField("Wort ");
        const before = column(view);
        select(view, 0, 5);
        const data = await take(view);
        select(view, docOf(view).length);

        paste(view, data);

        expect(column(view)).toBe(`${before}Wort `);
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it("from a drop at the limit", () => {
        const { view, notices } = fullField(FETT);
        const before = column(view);
        select(view, 0, FETT.length);

        drag(view, view, docOf(view).length, { ctrlKey: true });

        expect(view.state.field(fieldReading).kind).toBe("plain");
        expect(column(view)).toBe(before + FETT_TEXT);
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it.each([
        ["below", "ArrowDown"],
        ["above", "ArrowUp"],
    ])("from a line that is doubled %s at the limit", (_where, key) => {
        const { view } = fullField(`${FETT}\n\n`);
        const before = column(view);
        select(view, 3);

        press(view, key, { shiftKey: true, altKey: true });

        expect(view.state.field(fieldReading).kind).toBe("plain");
        expect(column(view)).toBe(`${FETT_TEXT}\n${before}`);
    });

    it("from a paste, a drop or a doubled line in a field that is plain text already", async () => {
        const source = field(`${FETT}ende`);
        select(source.view, 0, FETT.length);
        const data = await take(source.view);
        const pasted = plainField("alt ");
        const dropped = plainField("alt ");
        const doubled = plainField("alt *");
        select(pasted.view, 4);

        paste(pasted.view, data);
        drag(source.view, dropped.view, 4);
        press(doubled.view, "ArrowDown", { shiftKey: true, altKey: true });

        expect(column(pasted.view)).toBe(`alt ${FETT_TEXT}`);
        expect(column(dropped.view)).toBe(`alt ${FETT_TEXT}`);
        expect(column(doubled.view)).toBe("alt *\nalt *");
    });
});

describe("what is dragged", () => {
    it("moves with its formatting", () => {
        const { view, notices } = field("**fett** eins zwei");
        select(view, 0, 9);

        drag(view, view, 14);

        expect(docOf(view)).toBe("eins **fett** zwei");
        expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("**fett** ");
        expect(notices).toEqual([]);
    });

    it("is copied with the key for it held, and into another field", () => {
        const { view } = field("**fett** eins");
        const other = field("da ");
        select(view, 0, 8);

        drag(view, other.view, 3);
        drag(view, view, 13, { ctrlKey: true });

        expect(docOf(other.view)).toBe("da **fett**");
        expect(docOf(view)).toBe("**fett** eins**fett**");
    });

    it("stays where it is when it is dropped on itself", () => {
        const { view } = field("a **fett** b");
        select(view, 2, 10);

        drag(view, view, 6);

        expect(docOf(view)).toBe("a **fett** b");
    });

    it("stays where it is, with its formatting, when it is dropped on code within itself", () => {
        const { view, notices } = field("a **fett** `code` b");
        select(view, 2, 17);

        drag(view, view, 14);

        expect(docOf(view)).toBe("a **fett** `code` b");
        expect(notices).toEqual([]);
    });

    it("takes nothing along that was dragged before, when nobody heard the end of that", () => {
        const { view } = field("**fett** eins zwei");
        const other = field("**neu** da");
        select(view, 0, 9);
        drag(view, other.view, 10, {}, "unheard");
        select(other.view, 0, 7);

        drag(other.view, view, docOf(view).length);

        expect(docOf(view)).toBe("**fett** eins zwei**neu**");
    });

    it("takes nothing along when the same words come from another field", () => {
        const { view } = field("**fett** eins");
        const other = field("**fett** da");
        const third = field("");
        select(view, 0, 8);
        drag(view, third.view, 0, {}, "unheard");
        select(other.view, 0, 8);

        drag(other.view, view, docOf(view).length);

        expect(docOf(view)).toBe("**fett** eins**fett**");
    });

    it("takes nothing along when plain text comes from somewhere else", () => {
        const { view } = field("**fett** eins");
        const other = field("");
        select(view, 0, 8);
        drag(view, other.view, 0, {}, "unheard");

        dropAt(view, docOf(view).length, transfer({ "text/plain": "neu", Text: "neu" }));

        expect(docOf(view)).toBe("**fett** einsneu");
    });

    it("is known for one drop, whatever became of that", () => {
        const { view } = field("**fett** eins");
        select(view, 0, 8);
        const dataTransfer = pickUp(view);

        dropAt(view, 13, dataTransfer, { ctrlKey: true });
        dropAt(view, 21, dataTransfer);

        expect(docOf(view)).toBe("**fett** eins**fett** **fett**");
    });

    it("goes in as text, and that is said, when it cannot be moved", () => {
        const { view, notices } = field("**fett** eins");
        select(view, 0, 8);
        const dataTransfer = pickUp(view);
        jest.spyOn(clipboard, "takeDragged").mockReturnValue({ from: 9, to: 3 });

        const taken = dropAt(view, 13, dataTransfer);

        expect(taken).toBe(true);
        expect(docOf(view)).toBe("**fett** einsfett");
        expect(notices).toEqual(["paste-failed"]);
    });

    it("arrives when the text it was dragged from is gone, or has become another", () => {
        const { view, notices } = field("**fett** eins");
        select(view, 0, 8);
        const gone = pickUp(view);
        view.dispatch({ changes: { from: 0, to: docOf(view).length, insert: "ganz neu" } });
        dropAt(view, 8, gone);
        const first = docOf(view);
        select(view, 8, 16);
        const changed = pickUp(view);
        view.dispatch({ changes: { from: 12, insert: "XY" } });

        dropAt(view, 0, changed);

        expect(first).toBe("ganz neu**fett**");
        expect(docOf(view)).toBe("**fett**ganz neu**feXYtt**");
        expect(notices).toEqual([]);
    });

    it("changes nothing in a locked field", () => {
        const { view } = field("**fett** eins");
        const other = field("da ", { readOnly: true });
        select(view, 0, 8);

        drag(view, other.view, 3);

        expect(docOf(other.view)).toBe("da ");
    });
});

describe("the Markdown type from a foreign page", () => {
    it("is no way around the length limit", () => {
        const { view, notices } = field("alt ");
        select(view, 4);

        paste(view, { "text/plain": "kurz", [MARKDOWN_TYPE]: "*".repeat(MAX_TEXT_LENGTH + 1) });

        expect(docOf(view)).toBe("alt kurz");
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it("is no way around the depth the reading follows", () => {
        const { view, notices } = field("alt ");
        select(view, 4);
        const deep = "> ".repeat(4_900) + "x";

        paste(view, { "text/plain": "kurz", [MARKDOWN_TYPE]: deep });

        // Whatever this browser can follow, the field holds one or the other and never the marks as text.
        const formatted = view.state.field(fieldReading).kind === "formatted" && notices.length === 0;
        expect(docOf(view).includes("kurz")).toBe(!formatted);
        expect(column(view)).not.toContain(">");
    });

    it("brings no address that would not open otherwise", () => {
        const opened: string[] = [];
        const { view } = field("", { openLink: (url) => opened.push(url) });

        paste(view, { "text/plain": "x", [MARKDOWN_TYPE]: "[x](javascript:alert(1)) ![y](https://example.com/y.png)" });

        expect(anchors(view.state)).toEqual([]);
        expect(view.dom.querySelector("[href], [src]")).toBeNull();
        expect(opened).toEqual([]);
    });

    it("has a text of its own when it comes without one", () => {
        const { view } = plainField("alt ");
        const code = field("`code`");
        select(view, 4);
        select(code.view, 3);

        paste(view, { "text/plain": "", [MARKDOWN_TYPE]: "**x**" });
        paste(code.view, { "text/plain": "", [MARKDOWN_TYPE]: "**x**" });

        expect(column(view)).not.toContain("*");
        expect(docOf(code.view)).not.toContain("*");
    });

    it("is not looked at when a drop brings no text with it", () => {
        const { view } = field("alt ");
        const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
        Object.defineProperty(event, "dataTransfer", { value: transfer({ [MARKDOWN_TYPE]: "**x**" }) });

        view.contentDOM.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(docOf(view)).toBe("alt ");
    });
});

/** What every character of a text stands in, of all that has a name in the tree but is no more than a paragraph. */
function standing(text: string): readonly (readonly string[])[] {
    const found = Array.from(text, (): string[] => []);
    markdownLanguage.parser.parse(text).iterate({
        enter({ name, from, to }) {
            if (/^(ATX|Setext)Heading|^(Blockquote|ListItem|FencedCode|CodeBlock|Table|HorizontalRule|HTMLBlock)$/.test(name)) {
                found.slice(from, to).forEach((kinds) => kinds.push(name));
            }
        },
    });
    return found;
}

/** The characters outside of a change that stand in something they did not stand in before. */
function joined(before: string, after: string, change: ChangeSet): string[] {
    const [was, is] = [standing(before), standing(after)];
    return [...before].flatMap((character, index) => {
        if (/[\s>]/.test(character) || change.touchesRange(index, index + 1) === "cover") {
            return [];
        }
        const there = change.mapPos(index, 1);
        const added = [...(is[there] ?? [])];
        for (const kind of was[index] ?? []) {
            const at = added.indexOf(kind);
            added.splice(at < 0 ? added.length : at, 1);
        }
        return after.charAt(there) === character && added.length > 0 ? [`${character} ${index.toString()}: ${added.join(" ")}`] : [];
    });
}

describe("random stretches of random texts", () => {
    it(
        "bring no mark into the column where they are pasted without a word about it, and change nothing around",
        async () => {
            const next = seededRandom(231228);
            const count = (text: string, sign: string): number => text.split(sign).length - 1;
            let formatted = 0;
            for (let round = 0; round < 300; round++) {
                const doc = randomMarkdown(next);
                const { view, notices, changes } = field(doc);
                const text = docOf(view);
                const { length } = text;
                const from = Math.floor(next() * length);
                select(view, from, Math.min(length, from + 1 + Math.floor(next() * 40)));
                const data = await take(view);
                const before = column(view);
                const at = Math.floor(next() * (length + 1));
                select(view, at);
                // In code there is no formatting, and what is pasted there is as if it was typed.
                const code = insideCode(syntaxTree(view.state), at, at);

                paste(view, data);

                const context = { round, doc, data, result: docOf(view) };
                if (notices.length === 0 && data[MARKDOWN_TYPE] !== undefined && !code) {
                    formatted++;
                    // Nobody sees the address of a link that is selected up to its last letter, and it goes along.
                    const addresses = readMarkdown(data[MARKDOWN_TYPE]).projection?.links.map(({ target }) => target) ?? [];
                    const brought = [data["text/plain"] ?? "", ...addresses].join("");
                    const signs = [..."*_~=`[]\\#"].filter((sign) => count(column(view), sign) > count(before, sign) + count(brought, sign));
                    const [change] = changes;
                    const around = change === undefined ? [] : joined(text, docOf(view), change);
                    expect({ ...context, signs, around }).toEqual({ ...context, signs: [], around: [] });
                }
                expect(column(view)).toBe(readMarkdown(docOf(view)).projection?.text);
                unmountAll();
            }
            expect(formatted).toBeGreaterThan(100);
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("what is moved with the mouse leaves no sign behind", () => {
    it.each([
        ["a bold word", "- **|eins|** zwei\n- ^drei", "-  zwei\n- einsdrei"],
        ["the text of a link", "a [|tag|](https://example.com/) b\n\n^c", "a  b\n\n[tag](https://example.com/)c"],
        ["a part of a link", "a [t|ag|](https://example.com/) b\n\n^c", "a [t](https://example.com/) b\n\nagc"],
        ["a word in code", "`|x|`^ b", "x b"],
        ["the middle of a bold word", "a **b|c|d**^ e", "a **bd**c e"],
        ["bold text from its middle on", "|a **b|c**^ d", "**c**a **b** d"],
        ["into another bold word", "a *|x|* b **c^d** e", "a  b **cxd** e"],
    ])("%s", (_what, marked, expected) => {
        const doc = marked.replace(/[|^]/g, "");
        const bare = marked.replace("^", "");
        const { view } = field(doc);
        select(view, bare.indexOf("|"), bare.lastIndexOf("|") - 1);

        drag(view, view, marked.replace(/\|/g, "").indexOf("^"));

        expect(docOf(view)).toBe(expected);
        undo(view);
        expect(docOf(view)).toBe(doc);
    });
});
