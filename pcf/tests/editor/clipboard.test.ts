/**
 * Copying, cutting, dragging and doubling a line: what leaves the editor, and
 * what becomes of it where it arrives.
 */
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

import { MAX_TEXT_LENGTH, readMarkdown } from "../../src/domain/plainText";
import { MARKDOWN_TYPE } from "../../src/editor/clipboard";
import { editorNotice, fieldReading } from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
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
}

function field(markdown: string, overrides: SetupOverrides = {}): Field {
    const notices: EditorNotice[] = [];
    const listener = EditorView.updateListener.of((update) => {
        for (const effect of update.transactions.flatMap((transaction) => transaction.effects)) {
            if (effect.is(editorNotice)) {
                notices.push(effect.value);
            }
        }
    });
    return { view: mount(markdown, overrides, listener), notices };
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

/** Drags what is selected in one editor to a position in another, or in the same one. */
function drag(source: EditorView, target: EditorView, at: number, held: MouseEventInit = {}): void {
    const { transfer: dataTransfer } = carrier();
    const send = (view: EditorView, type: string): void => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, ...held });
        Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
        view.contentDOM.dispatchEvent(event);
        settle(view);
    };
    // Nothing is laid out here, so the place under the pointer has to be told.
    jest.spyOn(target, "posAtCoords").mockReturnValue(at);
    send(source, "dragstart");
    send(target, "drop");
    send(source, "dragend");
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
        ["nothing but marks", "a |**|fett**", "**", "**"],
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
        const { view } = await copyTo("a **fett** b", [4, 8], 4, "cut");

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

describe("random stretches of random texts", () => {
    it(
        "bring no mark into the column where they are pasted without a word about it",
        async () => {
            const next = seededRandom(231228);
            const count = (text: string, sign: string): number => text.split(sign).length - 1;
            let formatted = 0;
            for (let round = 0; round < 300; round++) {
                const doc = randomMarkdown(next);
                const { view, notices } = field(doc);
                const length = docOf(view).length;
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
                    const signs = [..."*_~=`[]\\#"].filter(
                        (sign) => count(column(view), sign) > count(before, sign) + count(data["text/plain"] ?? "", sign),
                    );
                    expect({ ...context, signs }).toEqual({ ...context, signs: [] });
                }
                expect(column(view)).toBe(readMarkdown(docOf(view)).projection?.text);
                unmountAll();
            }
            expect(formatted).toBeGreaterThan(100);
        },
        LOOP_TIMEOUT_MS,
    );
});
