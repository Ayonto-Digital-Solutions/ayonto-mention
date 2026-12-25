/**
 * Images in the editor: files on their way, images in the text, and how both
 * behave next to what somebody writes.
 */
import { isDeepStrictEqual } from "node:util";

import { redo, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

import { projectMarkdown, toPlainText } from "../../src/domain/plainText";
import { fieldReading } from "../../src/editor/fieldState";
import { images, insertImages, offersImages } from "../../src/editor/images/images";
import type { ImageFailure } from "../../src/editor/images/images";
import { HeldText, MAX_FILES_AT_ONCE } from "../../src/editor/images/images";
import { writingImage } from "../../src/editor/images/writing";
import { createEditorState } from "../../src/editor/setup";
import { pictureElement } from "../../src/services/images/pictureElement";
import { caretAt, docOf, focus, mount, press, settle, setupFor, transfer, unmountAll } from "../editor/support";
import type { SetupOverrides } from "../editor/support";
import { LOOP_TIMEOUT_MS, seededRandom } from "../support/randomText";
import { HEADS, STRINGS, ServiceByHand, fileOf, imageId, reference, turns } from "./support";

afterEach(() => {
    unmountAll();
});

interface Stage {
    readonly view: EditorView;
    readonly service: ServiceByHand;
    readonly switch: { isOn: boolean };
    readonly additions: SetupOverrides["additions"];
}

function stage(markdown: string, overrides: SetupOverrides = {}, text?: HeldText): Stage {
    const service = new ServiceByHand();
    const isOn = { isOn: true };
    const additions = [images({ service, picture: pictureElement, enabled: () => isOn.isOn, strings: STRINGS, text })];
    return { view: mount(markdown, { ...overrides, additions }), service, switch: isOn, additions };
}

const png = (name = "a.png"): File => fileOf(HEADS.png, name, 12, "image/png");

/** What stands beside the text, as somebody reads it. */
const beside = (view: EditorView): string[] =>
    Array.from(view.dom.querySelectorAll(".cm-ay-upload-text"), (element) => element.textContent ?? "");
const button = (view: EditorView, index = 0): HTMLInputElement => {
    const found = view.dom.querySelectorAll<HTMLInputElement>(".cm-ay-upload-button")[index];
    if (found === undefined) {
        throw new Error("there is no button");
    }
    return found;
};
const pictures = (view: EditorView): HTMLElement[] => Array.from(view.dom.querySelectorAll<HTMLElement>(".cm-ay-picture"));
/** Everything that could load something. The editor puts empty images of its own beside a widget, for the caret. */
const loading = (view: EditorView): Element[] =>
    Array.from(view.dom.querySelectorAll("img:not(.cm-widgetBuffer), picture, image, iframe, object, embed, [src], [srcset]"));
/** What a reader sees, without what stands beside it. */
const seen = (view: EditorView): string => {
    const copy = view.contentDOM.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".cm-ay-upload").forEach((element) => {
        element.remove();
    });
    return copy.textContent ?? "";
};

/** Settles the upload with a number as stored, and lets the text take it in. */
async function store(service: ServiceByHand, number: number): Promise<void> {
    service.stored[number - 1]?.settle({ kind: "stored", imageId: imageId(number) });
    await turns();
}

/** Takes a file in at a place, and stores it. */
async function put(markdown: string, at: number, name = "a.png", overrides: SetupOverrides = {}): Promise<Stage> {
    const on = stage(markdown, overrides);
    insertImages(on.view, [png(name)], at);
    await turns();
    await store(on.service, 1);
    return on;
}

describe("a file on its way", () => {
    it("stands beside the text and is no part of it, and becomes an image when it is stored", async () => {
        const { view, service } = stage("Vor nach");
        await focus(view);
        caretAt(view, 4);

        expect(insertImages(view, [png("Besuch.png")])).toBe(true);
        expect(beside(view)).toEqual(["waiting Besuch.png"]);
        await turns();
        expect(beside(view)).toEqual(["uploading Besuch.png"]);
        expect(docOf(view)).toBe("Vor nach");

        await store(service, 1);
        expect(beside(view)).toEqual([]);
        expect(docOf(view)).toBe(`Vor ${reference("Besuch.png", 1)} nach`);
        expect(toPlainText(docOf(view))).toBe(`Vor [Bild: Besuch.png (${imageId(1)})] nach`);
        expect(service.discarded).toEqual([]);
        // The caret stood behind the placeholder, and stands behind the image and its blank.
        expect(view.state.selection.main.head).toBe(`Vor ${reference("Besuch.png", 1)} `.length);
    });

    it("lets somebody go on writing, behind it and in front of it", async () => {
        const { view, service } = stage("ab");
        await focus(view);
        caretAt(view, 1);
        insertImages(view, [png()]);
        await turns();

        view.dispatch({ changes: { from: 1, insert: "XY" }, selection: { anchor: 3 }, userEvent: "input.type" });
        view.dispatch({ changes: { from: 0, insert: "Z" }, userEvent: "input.type" });
        await store(service, 1);

        expect(docOf(view)).toBe(`Za ${reference("a.png", 1)} XYb`);
        expect(view.state.doc.sliceString(0, view.state.selection.main.head)).toBe(`Za ${reference("a.png", 1)} XY`);
    });

    it("is one step in the history: undone, the text is as it was", async () => {
        const { view } = await put("Vor nach", 4);
        const after = docOf(view);
        // Right behind it, where one change joins the other.
        view.dispatch({ changes: { from: after.length - "nach".length, insert: "x" }, userEvent: "input.type" });

        undo(view);
        expect(docOf(view)).toBe(after);
        undo(view);
        expect(docOf(view)).toBe("Vor nach");
        redo(view);
        expect(docOf(view)).toBe(after);
    });

    it("comes in the order it was taken, one at a time", async () => {
        const { view, service } = stage("ab");
        insertImages(view, [png("1.png"), png("2.png"), png("3.png")], 1);
        await turns();
        expect(beside(view)).toEqual(["uploading 1.png", "waiting 2.png", "waiting 3.png"]);
        expect(service.stored).toHaveLength(1);

        await store(service, 1);
        expect(beside(view)).toEqual(["uploading 2.png", "waiting 3.png"]);
        await store(service, 2);
        await store(service, 3);

        expect(docOf(view)).toBe(`a ${reference("1.png", 1)} ${reference("2.png", 2)} ${reference("3.png", 3)} b`);
        expect(service.stored.map(({ name }) => name)).toEqual(["1.png", "2.png", "3.png"]);
    });

    it("keeps that order where the first signs of a line push it behind them", async () => {
        const { view, service } = stage("# Titel");
        insertImages(view, [png("1.png"), png("2.png")], 0);
        await turns();
        await store(service, 1);
        await store(service, 2);

        expect(docOf(view)).toBe(`# ${reference("1.png", 1)} ${reference("2.png", 2)} Titel`);
    });

    it("waits until a word that is being composed is done", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        let isComposing = true;
        Object.defineProperty(view, "composing", { configurable: true, get: () => isComposing });
        await store(service, 1);
        expect(docOf(view)).toBe("Text");
        expect(beside(view)).toEqual(["uploading a.png"]);

        isComposing = false;
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(docOf(view)).toBe(`Text ${reference("a.png", 1)}`);
    });

    it("does not wait for a word that is never finished", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        jest.useFakeTimers();
        try {
            Object.defineProperty(view, "composing", { configurable: true, get: () => true });
            await store(service, 1);
            await jest.advanceTimersByTimeAsync(4900);
            expect(docOf(view)).toBe("Text");
            await jest.advanceTimersByTimeAsync(200);
            expect(docOf(view)).toBe(`Text ${reference("a.png", 1)}`);
        } finally {
            jest.useRealTimers();
        }
    });

    it("gives the keyboard back to the text when the button it was on goes", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        button(view).focus();
        await store(service, 1);

        expect(beside(view)).toEqual([]);
        expect(view.root.activeElement).toBe(view.contentDOM);
    });

    it("takes the keyboard from nobody who is somewhere else", async () => {
        const elsewhere = document.body.appendChild(document.createElement("input"));
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        elsewhere.focus();
        await store(service, 1);

        expect(document.activeElement).toBe(elsewhere);
        elsewhere.remove();
    });

    it("goes to the end of a text nobody has been in", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        await store(service, 1);

        expect(docOf(view)).toBe(`Text ${reference("a.png", 1)}`);
    });

    it("goes to the start of a text when that is where somebody left the caret", async () => {
        const { view, service } = stage("Text");
        await focus(view);
        caretAt(view, 0);
        // As a button or the window for choosing a file does.
        view.contentDOM.blur();
        settle(view);
        insertImages(view, [png()]);
        await turns();
        await store(service, 1);

        expect(docOf(view)).toBe(`${reference("a.png", 1)} Text`);
    });

    it("replaces nothing that is selected", async () => {
        const { view, service } = stage("eins zwei drei");
        await focus(view);
        view.dispatch({ selection: { anchor: 5, head: 9 } });
        insertImages(view, [png()]);
        await turns();
        await store(service, 1);

        expect(docOf(view)).toBe(`eins zwei ${reference("a.png", 1)} drei`);
        expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("zwei");
    });
});

describe("an upload that ends without an image", () => {
    it("can be cancelled, and the text is as if nothing had been", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();
        expect(button(view).getAttribute("aria-label")).toBe("cancel 1.png");

        button(view).click();
        await turns();
        expect(service.stored[0]?.isCancelled).toBe(true);
        expect(beside(view)).toEqual(["uploading 2.png"]);

        button(view).click();
        await turns();
        expect(beside(view)).toEqual([]);
        expect(docOf(view)).toBe("Text");
    });

    it("sends nothing for a file that is cancelled while it waits", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();

        button(view, 1).click();
        await store(service, 1);

        expect(service.stored).toHaveLength(1);
        expect(docOf(view)).toBe(`Text ${reference("1.png", 1)}`);
    });

    it("gives the row up when it was stored in the same moment it was cancelled", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();

        service.stored[0]?.settle({ kind: "stored", imageId: imageId(1) });
        button(view).click();
        await turns();

        expect(docOf(view)).toBe("Text");
        expect(service.discarded).toEqual([imageId(1)]);
    });

    it.each<ImageFailure>(["wrong-type", "too-large", "empty", "unreadable", "refused", "unreachable", "timeout", "failed"])(
        "says why, in place: %s",
        async (reason) => {
            const { view, service } = stage("Text");
            insertImages(view, [png("1.png"), png("2.png")]);
            await turns();
            service.stored[0]?.settle({ kind: "failed", reason: reason as "failed" });
            await turns();

            expect(beside(view)).toEqual([`1.png: ${reason}`, "uploading 2.png"]);
            expect(docOf(view)).toBe("Text");

            // The next one goes on, and the sentence stays until somebody has read it.
            await store(service, 2);
            expect(docOf(view)).toBe(`Text ${reference("2.png", 2)}`);
            expect(beside(view)).toEqual([`1.png: ${reason}`]);
            expect(button(view).type).toBe("button");
            expect(button(view).value).toBe("Close");
            button(view).click();
            expect(beside(view)).toEqual([]);
        },
    );

    it.each(["no-table", "no-rights"] as const)("sends no file where images cannot be kept: %s", async (reason) => {
        const { view, service } = stage("Text");
        service.available = reason;
        insertImages(view, [png()]);
        await turns();

        expect(service.stored).toEqual([]);
        expect(beside(view)).toEqual([`a.png: ${reason}`]);
    });

    it("holds nothing up when nobody answers whether images can be kept, and somebody cancels", async () => {
        const { view, service } = stage("Text");
        service.isSilent = true;
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();
        expect(beside(view)).toEqual(["waiting 1.png", "waiting 2.png"]);

        service.isSilent = false;
        button(view).click();
        await turns();
        expect(beside(view)).toEqual(["uploading 2.png"]);
        expect(service.stored.map(({ name }) => name)).toEqual(["2.png"]);
    });

    it("sends no second file when the first took the last room", async () => {
        const { view, service } = stage("Text", { columnLimit: 70 });
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();
        await store(service, 1);

        expect(beside(view)).toEqual(["2.png: column-full"]);
        expect(service.stored).toHaveLength(1);
        expect(service.discarded).toEqual([]);
    });

    it("takes the row away when writing the image goes wrong", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        const dispatch = jest.spyOn(view, "dispatch").mockImplementationOnce(() => {
            throw new Error("nobody foresaw this");
        });
        await store(service, 1);
        dispatch.mockRestore();

        expect(service.discarded).toEqual([imageId(1)]);
        expect(docOf(view)).toBe("Text");
        expect(beside(view)).toEqual(["a.png: failed"]);
    });

    it("names the file in the button that takes its sentence away", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        service.stored[0]?.settle({ kind: "failed", reason: "refused" });
        await turns();

        expect(button(view).value).toBe("Close");
        expect(button(view).getAttribute("aria-label")).toBe("Close a.png");
    });

    it("tries it where nothing is known", async () => {
        const { view, service } = stage("Text");
        service.available = "unknown";
        insertImages(view, [png()]);
        await turns();

        expect(service.stored).toHaveLength(1);
    });

    it("goes on with the next file when something nobody foresaw goes wrong", async () => {
        const { view, service } = stage("Text");
        jest.spyOn(service, "store").mockImplementationOnce(() => {
            throw new Error("no");
        });
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();

        expect(beside(view)).toEqual(["1.png: failed", "uploading 2.png"]);
    });

    it("takes no more than a few files at once", async () => {
        const { view, service } = stage("Text");
        const many = Array.from({ length: MAX_FILES_AT_ONCE + 1 }, (_none, index) => png(`${index.toString()}.png`));

        insertImages(view, many);
        await turns();
        expect(beside(view)).toEqual([": too-many"]);
        expect(service.stored).toEqual([]);

        insertImages(view, many.slice(1));
        await turns();
        expect(service.stored).toHaveLength(1);
    });

    it("says it aloud", async () => {
        const { view, service } = stage("Text");
        const said = (): string => view.dom.querySelector(".cm-announced")?.textContent ?? "";

        insertImages(view, [png()]);
        expect(said()).toContain("waiting a.png");
        await turns();
        service.stored[0]?.settle({ kind: "failed", reason: "too-large" });
        await turns();
        expect(said()).toContain("a.png: too-large");
        insertImages(view, [png("b.png")]);
        await turns();
        await store(service, 2);
        expect(said()).toContain("inserted b.png");
    });

    it("keeps the button somebody is on while the file goes from waiting to uploading and fails", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        const first = button(view);
        first.focus();
        await turns();
        service.stored[0]?.settle({ kind: "failed", reason: "failed" });
        await turns();

        expect(button(view)).toBe(first);
        expect(document.activeElement).toBe(first);
    });
});

describe("where an image can stand", () => {
    it.each<[string, string, number, string]>([
        ["in an empty text", "", 0, "[Bild: a.png]"],
        ["within a word", "Haustür", 4, "Haus [Bild: a.png] tür"],
        ["behind a bracket", "(x)", 1, "([Bild: a.png] x)"],
        ["in front of a mark", "Text.", 4, "Text [Bild: a.png]."],
        ["on a line of its own", "eins\n\ndrei", 5, "eins\n[Bild: a.png]\ndrei"],
        ["in bold text", "**fett**", 4, "fe [Bild: a.png] tt"],
        ["behind the signs of a heading", "## Titel", 0, "[Bild: a.png] Titel"],
        ["in a list, in front of its sign", "- eins\n- zwei", 7, "• eins\n• [Bild: a.png] zwei"],
        ["in a task", "- [ ] tun", 0, "☐ [Bild: a.png] tun"],
        ["in a numbered list", "1. eins", 0, "1. [Bild: a.png] eins"],
        ["behind a backslash", "a\\", 2, "a\\ [Bild: a.png]"],
        ["in a cell of a table", "| a | b |\n|---|---|\n| c | d |", 3, ""],
        ["behind an exclamation mark", "Halt!", 5, "Halt! [Bild: a.png]"],
        ["in the text of a link", "[Seite](https://example.com/)", 6, "Seite [Bild: a.png] (https://example.com/)"],
        ["among the signs of a task", "- [ ] tun", 3, "☐ [Bild: a.png] tun"],
        ["in front of a dash within a line", "a - b", 2, "a [Bild: a.png]- b"],
        ["in front of an escaped sign", "a \\* b", 2, "a [Bild: a.png]* b"],
        ["in an empty entry of a list", "- a\n- ", 6, "• a\n• [Bild: a.png]"],
        ["in an entry that was just begun below a line", "Fotos:\n- ", 9, "Fotos:\n• [Bild: a.png]"],
        ["in such an entry with a star", "Fotos:\n* ", 9, "Fotos:\n• [Bild: a.png]"],
        ["in such an entry with a number", "Fotos:\n1. ", 10, "Fotos:\n1. [Bild: a.png]"],
        ["in such an entry of a quote", "> Fotos:\n> - ", 13, "│ Fotos:\n│ • [Bild: a.png]"],
        ["in an empty task", "- [ ] ", 6, "☐ [Bild: a.png]"],
        ["behind the sign that opens bold text", "**fett**", 2, "[Bild: a.png] fett"],
        ["in an empty cell of a table", "| a | b |\n|---|---|\n| c |  |", 27, "a\tb\nc\t[Bild: a.png]"],
        ["behind a line that ends in blanks", "a  \nb", 3, "a  [Bild: a.png]\nb"],
        ["in the text of a hint, in front of its sign", "> [!NOTE]\n> Text", 0, "Hinweis: [Bild: a.png] Text"],
        ["in the text of a hint, behind its sign", "> [!NOTE]\n> Text", 9, "Hinweis: [Bild: a.png] Text"],
        ["in the title of a hint", "> [!NOTE] Titel\n> Text", 0, "Hinweis: [Bild: a.png] Titel\n│ Text"],
        ["in a paragraph of an entry, in front of its indent", "- a\n\n  zwei", 5, "• a\n\n  [Bild: a.png] zwei"],
    ])("%s", async (_where, markdown, at, text) => {
        const { view } = await put(markdown, at);
        const plainText = view.state.field(fieldReading).plainText.replace(` (${imageId(1)})]`, "]");

        expect(beside(view)).toEqual([]);
        expect(plainText).toContain("[Bild: a.png]");
        if (text !== "") {
            expect(plainText).toBe(text);
        }
        settle(view);
        expect(pictures(view)).toHaveLength(1);
        expect(seen(view)).not.toContain("ayonto-image");
    });

    // Behind these nothing goes on, and an empty field was never asked for a place: the image starts a paragraph.
    it.each<[string, string, number, string]>([
        ["a table", "| a |\n|---|\n| b |", 17, "\n\n"],
        ["a table and a line break", "| a |\n|---|\n| b |\n", 18, "\n"],
        ["a block of code", "```\ncode\n```", 12, "\n\n"],
        ["code that is indented", "    code", 8, "\n\n"],
        ["a line across the page", "a\n\n---", 6, "\n\n"],
        ["such a line made of stars", "a\n\n* * * ", 9, "\n\n"],
        ["what a link is defined as", "[a]: https://example.com/", 25, "\n\n"],
        ["a block of HTML", "<div>\nx\n</div>", 14, "\n\n"],
    ])("in a paragraph of its own behind %s", async (_what, markdown, at, gap) => {
        const { view } = await put(markdown, at);

        expect(docOf(view)).toBe(`${markdown}${gap}${reference("a.png", 1)}`);
        undo(view);
        expect(docOf(view)).toBe(markdown);
    });

    it("in a paragraph of its own between a text and a line across the page", async () => {
        const { view } = await put("a\n\n---\n\nb", 2);

        expect(docOf(view)).toBe(`a\n\n${reference("a.png", 1)}\n\n---\n\nb`);
    });

    it.each<[string, string, number]>([
        ["in a block of code", "```\ncode\n```", 6],
        ["in code within a line", "a `code` b", 5],
        ["in the address of a link", "[Seite](https://example.com/)", 14],
        ["in the address of another image", reference("b.png", 7), 20],
        ["in a block of HTML", "<div>\nText\n</div>", 8],
        ["within an escape for a character", "a &amp; b", 4],
        ["in front of a line across the page", "a\n\n---\n\nb", 3],
        ["within the signs of bold text", "**fett**", 1],
        ["within an address that is a link by itself", "https://www.example.com/pfad", 14],
        ["within the name of a link that is defined elsewhere", "[Seite]\n\n[Seite]: https://example.com/", 3],
        ["within the number of a note", "a[^1]\n\n[^1]: Note", 3],
        ["in front of the first bar of a table", "| a |\n|---|\n| b |", 0],
        ["in front of the first bar of a table in a quote", "> | a |\n> |---|\n> | b |", 18],
        ["behind the last bar of a row that is not the last", "| a |\n|---|\n| b |\n| c |", 17],
    ])("not %s, and it says so before the file is sent", async (_where, markdown, at) => {
        const { view, service } = stage(markdown);
        insertImages(view, [png()], at);
        await turns();

        expect(beside(view)).toEqual(["a.png: not-here"]);
        expect(service.stored).toEqual([]);
        expect(docOf(view)).toBe(markdown);
    });

    it("changes nothing else, whatever the text is made of and wherever it goes", () => {
        const next = seededRandom(11);
        const parts = [
            ..."#>-|*_`~=[]()!\\&:<", "\n", "\n\n", "  ", "    ", "\n- ", "\n1. ", "\n> ", "\n---\n", "\n```\n", "a", "Wort ", "**fett**",
            "`code`", "[a](https://example.com/)", "[a]", "\n\n[a]: https://example.com/\n", "https://example.com/x", "[^1]", "\n[^1]: Note",
            "\n| a | b |\n|---|---|\n| c |  |\n", "- [ ] ", "> [!NOTE]\n> ", "&amp;", "<b>", reference("b.png", 7),
        ];
        const pick = (): string => parts[Math.floor(next() * parts.length)] ?? "";
        // Written out here, so that it owes nothing to the check it looks after.
        const facts = (markdown: string, added = ""): unknown => {
            const { text, links, blocks } = projectMarkdown(markdown);
            const [all, own] = [text, added].map((part) => part.replace(/\s+/g, "").toUpperCase());
            return {
                links: links.map(({ target }) => target),
                // An image on an empty line joins paragraphs, or is one.
                blocks: blocks.filter(({ name }) => name !== "Paragraph").map(({ name, hint }) => `${name} ${String(hint)}`),
                text: own === "" ? all : all?.replace(own ?? "", ""),
            };
        };
        let written = 0;
        for (let run = 0; run < 600; run++) {
            const markdown = Array.from({ length: 1 + Math.floor(next() * 8) }, pick).join("");
            const state = createEditorState(setupFor(markdown));
            const at = Math.floor(next() * (state.doc.length + 1));
            const step = writingImage(state, at, "a.png", imageId(1));
            if (typeof step === "string") {
                continue;
            }
            written++;
            const after = step.newDoc.toString();
            const text = state.doc.toString();
            const found = facts(after, `[Bild: a.png (${imageId(1)})]`);
            // Where the line holds the mark of an entry and nothing else, the text is what a word behind it makes of it.
            const line = state.doc.lineAt(at);
            const isBegun = /(?:^|[\s>])(?:[-+*]|\d+\.)[ \t]+(?:\[ \][ \t]*)?$/.test(line.text);
            const typed = facts(`${text.slice(0, line.to)}x\uE000x${text.slice(line.to)}`, "x\uE000x");
            const expected = isBegun && isDeepStrictEqual(found, typed) ? typed : facts(text);
            expect({ text, after, found }).toEqual({ text, after, found: expected });
            expect(after.split(reference("a.png", 1)).length).toBe(2);
        }
        // Most places take one. A check that refused everything would pass the rest.
        expect(written).toBeGreaterThan(300);
    }, LOOP_TIMEOUT_MS);

    it("not in a column that is full", async () => {
        const { view, service } = stage("Text", { columnLimit: 10 });
        insertImages(view, [png()]);
        await turns();

        expect(beside(view)).toEqual(["a.png: column-full"]);
        expect(service.stored).toEqual([]);
    });

    it("not in a text that would lose its formatting by it", async () => {
        const { view } = stage(`**x** ${"a".repeat(9960)}`);
        insertImages(view, [png()]);
        await turns();

        expect(beside(view)).toEqual(["a.png: too-long"]);
        expect(view.state.field(fieldReading).kind).toBe("formatted");
    });

    it("not in a field that is plain text now", async () => {
        const { view } = stage("", { content: { kind: "plain", text: "nur Text", reason: "too-long" } });
        expect(offersImages(view.state)).toBe(false);
        insertImages(view, [png()]);
        await turns();

        expect(beside(view)).toEqual(["a.png: no-formatting"]);
        expect(docOf(view)).toBe("nur Text");
    });

    it("gives the row up when there is no room any more once the file is stored", async () => {
        const { view, service } = stage("Text", { columnLimit: 65 });
        insertImages(view, [png()]);
        await turns();
        view.dispatch({ changes: { from: 0, insert: "0123456789012345" }, userEvent: "input.type" });
        await store(service, 1);

        expect(beside(view)).toEqual(["a.png: column-full"]);
        expect(service.discarded).toEqual([imageId(1)]);
        expect(docOf(view)).toBe("0123456789012345Text");
    });
});

describe("a field that holds another text while the editor still shows the one before", () => {
    const next = (on: Stage, markdown: string): void => {
        on.view.setState(createEditorState(setupFor(markdown, { additions: on.additions })));
    };

    it("ends what is on its way and what waits, and changes nothing", async () => {
        const text = new HeldText();
        const { view, service } = stage("Text", {}, text);
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();

        text.replaced();
        expect(service.stored[0]?.isCancelled).toBe(true);
        // The form can be drawing the field right now.
        expect(beside(view)).toEqual(["uploading 1.png", "waiting 2.png"]);
        await turns();
        await store(service, 1);

        expect(service.stored).toHaveLength(1);
        expect(docOf(view)).toBe("Text");
        expect(beside(view)).toEqual(["1.png: interrupted", "2.png: interrupted"]);
        expect(view.dom.querySelector(".cm-announced")?.textContent).toBe("1.png: interrupted 2.png: interrupted");

        // One that is taken now is meant for the text there is now.
        insertImages(view, [png("3.png")], 4);
        await turns();
        await store(service, 2);
        expect(docOf(view)).toBe(`Text ${reference("3.png", 2)}`);
    });

    it("gives the row up of a file that was stored in the same moment", async () => {
        const text = new HeldText();
        const { view, service } = stage("Text", {}, text);
        insertImages(view, [png()]);
        await turns();
        service.stored[0]?.settle({ kind: "stored", imageId: imageId(1) });
        text.replaced();
        await turns();

        expect(service.discarded).toEqual([imageId(1)]);
        expect(docOf(view)).toBe("Text");
        expect(beside(view)).toEqual(["a.png: interrupted"]);
    });

    it("sends nothing, either, where nobody has said yet whether images can be kept", async () => {
        const text = new HeldText();
        const { view, service } = stage("Text", {}, text);
        service.isSilent = true;
        insertImages(view, [png("1.png")]);
        await turns();
        text.replaced();
        await turns();
        expect(beside(view)).toEqual(["1.png: interrupted"]);

        service.isSilent = false;
        insertImages(view, [png("2.png")]);
        await turns();
        expect(service.stored.map(({ name }) => name)).toEqual(["2.png"]);
    });

    it("leaves what went wrong before as it is said", async () => {
        const text = new HeldText();
        const on = stage("Text", {}, text);
        const { view, service } = on;
        insertImages(view, [png()]);
        await turns();
        service.stored[0]?.settle({ kind: "failed", reason: "refused" });
        await turns();
        text.replaced();
        await turns();

        expect(beside(view)).toEqual(["a.png: refused"]);
        next(on, "Ein anderer Text");
        await turns();
        expect(beside(view)).toEqual([]);
    });

    it("says it once more when the editor is given that text, unless somebody has read it or is on another record", async () => {
        const text = new HeldText();
        const on = stage("Text", {}, text);
        const { view } = on;
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();
        text.replaced();
        await turns();
        button(view).click();
        next(on, "Ein anderer Text");
        await turns();
        expect(beside(view)).toEqual(["2.png: interrupted"]);
        next(on, "Noch einer");
        await turns();
        expect(beside(view)).toEqual(["2.png: interrupted"]);

        text.recordLeft();
        next(on, "Ein anderer Vorgang");
        await turns();
        expect(beside(view)).toEqual([]);
    });

    it("says it on the record the field goes on to, where the files were on their way until then", async () => {
        const text = new HeldText();
        const on = stage("Text", {}, text);
        insertImages(on.view, [png("1.png")]);
        await turns();
        text.recordLeft();
        await turns();
        next(on, "Ein anderer Vorgang");
        await turns();
        expect(beside(on.view)).toEqual(["1.png: interrupted"]);
        expect(docOf(on.view)).toBe("Ein anderer Vorgang");
    });

    it("is not told any more once it is taken away", async () => {
        const text = new HeldText();
        const end = jest.fn();
        const listening = jest.spyOn(text, "subscribe").mockReturnValue(end);
        const { view, service } = stage("Text", {}, text);
        insertImages(view, [png()]);
        await turns();
        expect(listening).toHaveBeenCalledTimes(1);
        expect(end).not.toHaveBeenCalled();
        view.destroy();
        await turns();

        expect(end).toHaveBeenCalledTimes(1);
        expect(service.stored[0]?.isCancelled).toBe(true);
        // For the editor that comes next, if there is one.
        expect(text.unsaid).toEqual(["a.png"]);
    });
});

describe("a field of which it is open whether its text is still the one of the record", () => {
    it("holds an image back that is stored, and takes it in once that is settled", async () => {
        const text = new HeldText();
        const { view, service } = stage("Text", {}, text);
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();
        text.doubted();
        await store(service, 1);
        expect(docOf(view)).toBe("Text");
        expect(beside(view)).toEqual(["uploading 1.png", "waiting 2.png"]);

        // Doubted again before anything could be written.
        text.confirmed();
        text.doubted();
        await turns();
        expect(docOf(view)).toBe("Text");

        text.confirmed();
        await turns();
        expect(docOf(view)).toBe(`Text ${reference("1.png", 1)}`);
        await store(service, 2);
        expect(docOf(view)).toBe(`Text ${reference("1.png", 1)} ${reference("2.png", 2)}`);
        expect(service.discarded).toEqual([]);
    });

    it("gives it up where the text is another one", async () => {
        const text = new HeldText();
        const { view, service } = stage("Text", {}, text);
        insertImages(view, [png("1.png")]);
        await turns();
        text.doubted();
        await store(service, 1);
        text.replaced();
        await turns();
        expect(service.discarded).toEqual([imageId(1)]);
        expect(beside(view)).toEqual(["1.png: interrupted"]);

        // It is as open as before for whatever is taken now.
        insertImages(view, [png("2.png")]);
        await turns();
        await store(service, 2);
        expect(docOf(view)).toBe("Text");
        text.confirmed();
        await turns();
        expect(docOf(view)).toContain(imageId(2));
    });
});

describe("a field that takes none", () => {
    it("leaves files alone while images are off, and shows those it has", async () => {
        const { view, switch: images } = stage(reference("a.png", 1));
        images.isOn = false;

        expect(offersImages(view.state)).toBe(false);
        expect(insertImages(view, [png()])).toBe(false);
        await turns();
        expect(beside(view)).toEqual([]);
        expect(pictures(view)).toHaveLength(1);
    });

    it("leaves files alone where nobody can say whether images are on", () => {
        const enabled = (): boolean => {
            throw new Error("no answer");
        };
        const setup = { service: new ServiceByHand(), picture: pictureElement, enabled, strings: STRINGS };
        const view = mount("Text", { additions: [images(setup)] });

        expect(offersImages(view.state)).toBe(false);
        expect(insertImages(view, [png()])).toBe(false);
    });

    it("leaves files alone while it is locked", () => {
        const { view } = stage("Text", { readOnly: true });

        expect(offersImages(view.state)).toBe(false);
        expect(insertImages(view, [png()])).toBe(false);
    });

    it("says so when it was given another text while the file was on its way", async () => {
        const { view, service, additions } = stage("Text");
        insertImages(view, [png("1.png"), png("2.png")]);
        await turns();

        view.setState(createEditorState(setupFor("Ein anderer Text", { additions })));
        await turns();
        await store(service, 1);

        expect(service.stored).toHaveLength(1);
        expect(service.stored[0]?.isCancelled).toBe(true);
        expect(docOf(view)).toBe("Ein anderer Text");
        expect(beside(view)).toEqual(["1.png: interrupted", "2.png: interrupted"]);
    });

    it("cancels what is on its way when it is taken away", async () => {
        const { view, service } = stage("Text");
        insertImages(view, [png()]);
        await turns();
        view.destroy();
        await turns();

        expect(service.stored[0]?.isCancelled).toBe(true);
    });
});

describe("an image in the text", () => {
    const TEXT = `Vor ${reference("Besuch.png", 1)} nach`;

    it("is shown in place of its Markdown, by the address of this environment", () => {
        const { view } = stage(TEXT);
        const [picture] = pictures(view);

        expect(picture?.dataset.state).toBe("loading");
        expect(picture?.querySelector("img")?.getAttribute("src")).toBe(
            `/api/data/v9.2/msdyn_richtextfiles(${imageId(1)})/msdyn_imageblob/$value?size=full`,
        );
        expect(seen(view)).toBe("Vor loading Besuch.png nach");
        expect(view.dom.querySelector(".cm-ay-image")).toBeNull();

        picture?.querySelector("img")?.dispatchEvent(new Event("load"));
        expect(picture?.dataset.state).toBe("shown");
        expect(seen(view)).toBe("Vor  nach");
        expect(picture?.querySelector("img")?.alt).toBe("Besuch.png");
    });

    it("shows no sign of its Markdown on the line somebody writes in", async () => {
        const { view } = stage(TEXT);
        await focus(view);
        caretAt(view, 2);

        expect(pictures(view)).toHaveLength(1);
        expect(seen(view)).toBe("Vor loading Besuch.png nach");
    });

    it("shows for reading as well, and in the source view as it is written", () => {
        const read = stage(TEXT, { mode: "read" });
        const source = stage(TEXT, { mode: "source" });

        expect(pictures(read.view)).toHaveLength(1);
        expect(pictures(source.view)).toHaveLength(0);
        expect(seen(source.view)).toBe(TEXT);
        expect(loading(source.view)).toEqual([]);
    });

    it.each(["gone", "no-rights", "no-table", "unreachable", "no-image"] as const)(
        "says its name and why when it does not come: %s",
        async (reason) => {
            const { view, service } = stage(TEXT);
            service.reason = reason;
            view.dom.querySelector(".cm-ay-picture img")?.dispatchEvent(new Event("error"));
            await turns();

            expect(service.asked).toEqual([imageId(1)]);
            expect(seen(view)).toBe(`Vor Besuch.png ${reason} nach`);
            expect(loading(view)).toEqual([]);
        },
    );

    it("is not loaded again while somebody writes next to it", async () => {
        const { view } = stage(TEXT);
        await focus(view);
        const [before] = pictures(view);

        view.dispatch({ changes: { from: 0, insert: "x" }, userEvent: "input.type" });
        settle(view);
        caretAt(view, 0);

        expect(pictures(view)[0]).toBe(before);
    });

    it("is one step for the caret, and goes with one key", async () => {
        const { view } = stage(TEXT);
        await focus(view);
        const behind = `Vor ${reference("Besuch.png", 1)}`.length;
        caretAt(view, behind);

        press(view, "Backspace", { keyCode: 8 });
        expect(docOf(view)).toBe("Vor  nach");
        undo(view);
        expect(docOf(view)).toBe(TEXT);

        caretAt(view, 4);
        press(view, "Delete", { keyCode: 46 });
        expect(docOf(view)).toBe("Vor  nach");
    });

    it("is called what its file is called, whatever signs that has", () => {
        const { view } = stage(`![a \\[1\\] \\*b\\* &amp; c.png](ayonto-image:${imageId(1)})`);

        expect(view.dom.querySelector<HTMLImageElement>(".cm-ay-picture img")?.alt).toBe("a [1] *b* & c.png");
    });

    it.each<[string, string]>([
        ["an address elsewhere", "![a](https://example.com/a.png)"],
        ["an address of this page", `![a](/api/data/v9.2/msdyn_richtextfiles(${imageId(1)})/msdyn_imageblob/$value)`],
        ["a script", "![a](javascript:alert(1))"],
        ["an image in the text itself", "![a](data:image/png;base64,iVBORw0KGgo=)"],
        ["a hash behind the scheme", `![a](ayonto-image:${"0f".repeat(32)})`],
        ["an identifier in capitals", `![a](ayonto-image:${"0F8FAD5B-D9CB-469F-A165-70867728950E"})`],
        ["more behind the identifier", `![a](ayonto-image:${imageId(1)}/../../systemusers)`],
        ["another record in the address", `![a](ayonto-image:${imageId(1)}\\)/x)`],
        ["a title", `![a](ayonto-image:${imageId(1)} "Titel")`],
        ["angle brackets", `![a](<ayonto-image:${imageId(1)}>)`],
        ["a blank", `![a]( ayonto-image:${imageId(1)})`],
        ["a character reference", `![a](&#97;yonto-image:${imageId(1)})`],
        ["a definition", `![a][b]\n\n[b]: ayonto-image:${imageId(1)}`],
        ["a link", `[a](ayonto-image:${imageId(1)})`],
        ["code", `\`${reference("a", 1)}\``],
        ["a block of code", `\`\`\`\n${reference("a", 1)}\n\`\`\``],
        ["HTML", `<img src="ayonto-image:${imageId(1)}">`],
    ])("is loaded for nothing else: %s", (_what, markdown) => {
        const { view, service } = stage(`${markdown}\n\nText`);

        expect(pictures(view)).toEqual([]);
        expect(loading(view)).toEqual([]);
        expect(service.asked).toEqual([]);
    });
});

describe("files from the clipboard and by dragging", () => {
    function hand(view: EditorView, type: "paste" | "drop" | "dragover", data: Record<string, string>, files: readonly File[]): boolean {
        const event = new Event(type, { bubbles: true, cancelable: true });
        const carried = transfer(files.length === 0 ? data : { ...data, Files: "" }, files);
        Object.defineProperties(event, {
            [type === "paste" ? "clipboardData" : "dataTransfer"]: { value: carried },
            clientX: { value: 0 },
            clientY: { value: 0 },
        });
        view.contentDOM.dispatchEvent(event);
        settle(view);
        return event.defaultPrevented;
    }

    it("takes a copied image, and gives it a name", async () => {
        const { view, service } = stage("Text");
        await focus(view);
        caretAt(view, 4);

        expect(hand(view, "paste", { "text/html": '<meta charset="utf-8"><img src="https://example.com/x.png" alt="a > b">' }, [png("image.png")])).toBe(true);
        await turns();
        expect(service.stored.map(({ name }) => name)).toEqual(["Clipboard.png"]);
        await store(service, 1);
        expect(docOf(view)).toBe(`Text ${reference("Clipboard.png", 1)}`);
    });

    it("takes a copied file by its name, also where a Mac puts the name beside it as text", async () => {
        const { view, service } = stage("Text");
        hand(view, "paste", { "text/plain": "Besu\u0308ch.png\rb.png" }, [png("Bes\u00fcch.png"), png("b.png")]);
        await turns();

        expect(service.stored).toHaveLength(1);
        expect(beside(view)).toEqual(["uploading Bes\u00fcch.png", "waiting b.png"]);
    });

    it.each<[string, Record<string, string>]>([
        ["text with HTML, as from Word or Outlook", { "text/plain": "aus Word", "text/html": "<p>aus <b>Word</b></p>" }],
        ["text alone, as from a cell in Excel", { "text/plain": "aus Word" }],
        ["text that is there as HTML only", { "text/html": '<p>aus <b>Word</b></p><img src="cid:a">' }],
    ])("pastes %s as before, and leaves the picture of it", async (_what, data) => {
        const { view, service } = stage("");
        await focus(view);
        hand(view, "paste", data, [png("image.png")]);
        await turns();

        expect(toPlainText(docOf(view))).toBe("aus Word");
        expect(service.stored).toEqual([]);
        expect(beside(view)).toEqual([]);
    });

    it("leaves a copied file of another kind alone", async () => {
        const { view } = stage("Text");
        hand(view, "paste", {}, [new File(["%PDF"], "a.pdf", { type: "application/pdf" })]);
        await turns();

        expect(beside(view)).toEqual([]);
        expect(docOf(view)).toBe("Text");
    });

    it("takes dropped files, of whatever kind, so that somebody learns what is wrong", async () => {
        const { view, service } = stage("Text");

        expect(hand(view, "dragover", {}, [png()])).toBe(true);
        expect(hand(view, "drop", {}, [new File(["%PDF"], "a.pdf", { type: "application/pdf" }), png("b.png")])).toBe(true);
        await turns();
        expect(beside(view)).toEqual(["uploading a.pdf", "waiting b.png"]);
        expect(service.stored).toHaveLength(1);
    });

    it("leaves dragged text alone", () => {
        const { view } = stage("");

        expect(hand(view, "dragover", { "text/plain": "Text" }, [])).toBe(false);
        hand(view, "drop", { "text/plain": "Text" }, []);
        expect(docOf(view)).toBe("Text");
    });

    it.each<[string, (on: Stage) => void, SetupOverrides]>([
        ["images are off", (on) => (on.switch.isOn = false), {}],
        ["the field is locked", () => undefined, { readOnly: true }],
        ["the field is read", () => undefined, { mode: "read" }],
    ])("takes nothing while %s, and the browser opens no file either", async (_what, given, overrides) => {
        const on = stage("Text", overrides);
        given(on);

        expect(hand(on.view, "dragover", {}, [png()])).toBe(false);
        hand(on.view, "paste", {}, [png()]);
        expect(hand(on.view, "drop", {}, [png()])).toBe(true);
        await turns();
        expect(on.service.stored).toEqual([]);
        expect(beside(on.view)).toEqual([]);
        expect(docOf(on.view)).toBe("Text");
    });
});
