/** A list pasted where a list of its kind already is. */
import { undo } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { pasteToMarkdown } from "../../src/domain/pasteToMarkdown";
import { MAX_TEXT_LENGTH, readMarkdown } from "../../src/domain/plainText";
import { editorNotice, fieldReading } from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
import { LOOP_TIMEOUT_MS, seededRandom } from "../support/randomText";
import { docOf, mount, paste, stateFor, treeOf, unmountAll } from "./support";

afterEach(() => {
    unmountAll();
});

const BULLETS = "<ul><li>a</li><li><b>b</b></li></ul>";
const NUMBERS = "<ol><li>a</li><li><b>b</b></li></ol>";

interface Result {
    readonly text: string;
    readonly notices: EditorNotice[];
    readonly view: EditorView;
}

/** Pastes at the "|" of a document, or in place of what stands between two. The result has a "|" for the caret. */
function pasted(marked: string, html: string): Result {
    const [before = "", middle = "", after] = marked.split("|");
    return after === undefined
        ? pastedInto(before + middle, before.length, before.length, html)
        : pastedInto(before + middle + after, before.length, before.length + middle.length, html);
}

/** Pastes in place of a stretch of a document. */
function pastedInto(doc: string, from: number, to: number, html: string): Result {
    const notices: EditorNotice[] = [];
    const view = mount(
        doc,
        {},
        EditorView.updateListener.of((update) => {
            for (const effect of update.transactions.flatMap((transaction) => transaction.effects)) {
                if (effect.is(editorNotice)) {
                    notices.push(effect.value);
                }
            }
        }),
    );
    view.dispatch({ selection: { anchor: from, head: to } });
    paste(view, { "text/plain": "nur Text", "text/html": html });
    const caret = view.state.selection.main.head;
    const text = docOf(view);
    return { text: `${text.slice(0, caret)}|${text.slice(caret)}`, notices, view };
}

/** How many blocks a document has that text turns into by accident. */
function blocksOf(state: EditorState): number {
    let count = 0;
    treeOf(state)?.iterate({
        enter: ({ name }) => {
            count += /^(?:ATXHeading1|SetextHeading\d|HorizontalRule|CodeBlock|FencedCode|HTMLBlock|Table)$/.test(name) ? 1 : 0;
        },
    });
    return count;
}

/** The plain text the column gets for the Markdown the field holds. */
function shown(view: EditorView): string {
    return view.state.field(fieldReading).plainText;
}

describe("bullets pasted at a list of bullets", () => {
    it.each([
        // Behind it.
        ["behind the only entry", "- punkt|", "- punkt\n- a\n- **b**|"],
        ["behind an entry, above the next", "- eins|\n- zwei", "- eins\n- a\n- **b**|\n- zwei"],
        ["on the line below", "- punkt\n|", "- punkt\n- a\n- **b**|"],
        ["on the line below, with text further down", "- punkt\n|\n\nText", "- punkt\n- a\n- **b**|\n\nText"],
        ["on the line below, right above a paragraph", "- punkt\n|\nText", "- punkt\n- a\n- **b**|\n\nText"],
        ["behind a blank line somebody left", "- punkt\n\n|", "- punkt\n\n- a\n- **b**|"],
        ["in front of a paragraph below it", "- punkt\n\n|Text", "- punkt\n\n- a\n- **b**|\n\nText"],
        // In front of it.
        ["on the line above", "|\n- punkt", "- a\n- **b**|\n- punkt"],
        ["on the line above, below a paragraph", "Text\n|\n- punkt", "Text\n\n- a\n- **b**|\n- punkt"],
        ["behind the paragraph above", "Text|\n- punkt", "Text\n\n- a\n- **b**|\n- punkt"],
        ["in front of the marker", "|- punkt", "- a\n- **b**|\n- punkt"],
        ["in front of the text of an entry", "- eins\n- |zwei", "- eins\n- a\n- **b**|\n- zwei"],
        // In it.
        ["in the middle of a word", "- pun|kt", "- pun\n- a\n- **b**|\n- kt"],
        ["between two words", "- eins |zwei\n- drei", "- eins \n- a\n- **b**|\n- zwei\n- drei"],
        ["between two entries, on a blank line", "- eins\n|\n- zwei", "- eins\n- a\n- **b**|\n- zwei"],
        ["in an entry without text", "- eins\n- |\n- zwei", "- eins\n- a\n- **b**|\n- zwei"],
        ["in the only entry, without text", "- |", "- a\n- **b**|"],
        ["in an entry without text, behind its marker alone", "-|", "- a\n- **b**|"],
        ["on the second line of an entry", "- eins\n  zw|ei", "- eins\n  zw\n- a\n- **b**|\n- ei"],
        ["at the start of the second line of an entry", "- eins\n  |zwei", "- eins\n- a\n- **b**|\n- zwei"],
        ["at the end of the first line of an entry with two", "- eins|\n  zwei", "- eins\n  zwei\n- a\n- **b**|"],
        // Over it.
        ["over the whole list", "|- eins\n- zwei|", "- a\n- **b**|"],
        ["over an entry in the middle", "- eins\n|- zwei|\n- drei", "- eins\n- a\n- **b**|\n- drei"],
        ["over the text of an entry", "- eins\n- |zwei|\n- drei", "- eins\n- a\n- **b**|\n- drei"],
        ["over the end of one entry and the start of the next", "- ei|ns\n- zw|ei", "- ei\n- a\n- **b**|\n- ei"],
        ["over a paragraph between two lists", "- eins\n|\nText\n\n|- zwei", "- eins\n- a\n- **b**|\n- zwei"],
    ])("%s", (_where, marked, expected) => {
        const { text, notices, view } = pasted(marked, BULLETS);

        expect(text).toBe(expected);
        expect(notices).toEqual([]);
        // What the column gets has the entries as entries, and no marker in the words.
        expect(shown(view)).toContain("• a\n• b");
        expect(shown(view)).not.toMatch(/\*|- /);
    });

    it("take the marker of the list they come to", () => {
        expect(pasted("* eins|\n* zwei", BULLETS).text).toBe("* eins\n* a\n* **b**|\n* zwei");
        expect(pasted("+ eins\n|", BULLETS).text).toBe("+ eins\n+ a\n+ **b**|");
    });

    it("are one step to undo", () => {
        const { view } = pasted("1. eins|\n2. zwei", NUMBERS);

        undo(view);

        expect(docOf(view)).toBe("1. eins\n2. zwei");
    });
});

describe("numbers pasted at a numbered list", () => {
    it.each([
        ["behind the only entry", "1. eins|", "1. eins\n2. a\n3. **b**|", "1. eins\n2. a\n3. b"],
        ["behind an entry, above the next", "1. eins|\n2. zwei", "1. eins\n2. a\n3. **b**|\n4. zwei", "1. eins\n2. a\n3. b\n4. zwei"],
        ["on the line below", "3. drei\n4. vier\n|", "3. drei\n4. vier\n5. a\n6. **b**|", "3. drei\n4. vier\n5. a\n6. b"],
        ["behind a blank line somebody left", "1. eins\n\n|", "1. eins\n\n2. a\n3. **b**|", "1. eins\n\n2. a\n3. b"],
        ["above the list, which keeps its first number", "|\n5. fünf\n6. sechs", "5. a\n6. **b**|\n7. fünf\n8. sechs", "5. a\n6. b\n7. fünf\n8. sechs"],
        ["in front of the first entry", "|1. eins", "1. a\n2. **b**|\n3. eins", "1. a\n2. b\n3. eins"],
        ["in the middle of an entry", "1. ei|ns\n2. zwei", "1. ei\n2. a\n3. **b**|\n4. ns\n5. zwei", "1. ei\n2. a\n3. b\n4. ns\n5. zwei"],
        ["in an entry without text", "1. eins\n2. |\n3. drei", "1. eins\n2. a\n3. **b**|\n4. drei", "1. eins\n2. a\n3. b\n4. drei"],
        ["over an entry", "1. eins\n|2. zwei|\n3. drei", "1. eins\n2. a\n3. **b**|\n4. drei", "1. eins\n2. a\n3. b\n4. drei"],
        ["at a list that uses brackets", "1) eins|", "1) eins\n2) a\n3) **b**|", "1. eins\n2. a\n3. b"],
        ["at a list whose numbers say nothing", "1. eins|\n1. zwei\n1. drei", "1. eins\n2. a\n3. **b**|\n4. zwei\n5. drei", "1. eins\n2. a\n3. b\n4. zwei\n5. drei"],
    ])("%s", (_where, marked, expected, plain) => {
        const { text, notices, view } = pasted(marked, NUMBERS);

        expect(text).toBe(expected);
        expect(shown(view)).toBe(plain);
        expect(notices).toEqual([]);
    });

    it("take the lines of an entry along when its number gets longer", () => {
        const list = Array.from({ length: 8 }, (_, index) => `${(index + 1).toString()}. z`).join("\n");

        const { text, view } = pasted(`${list}|\n9. neun\n   - innen\n\n   Absatz\nohne Einzug`, NUMBERS);

        expect(text).toBe(`${list}\n9. a\n10. **b**|\n11. neun\n    - innen\n\n    Absatz\nohne Einzug`);
        expect(shown(view)).toContain("11. neun\n    ◦ innen");
        expect(shown(view)).not.toContain("- innen");
    });
});

describe("lines that go on without the indent of their entry", () => {
    const ONE = "<ol><li>NEU</li></ol>";

    it.each([
        ["when a number gets shorter", "> 1. eins|\n> 10. zehn\nx\nText", "> 1. eins\n> 2. NEU|\n> 3. zehn\nx\nText"],
        ["when a number gets longer", "> 9. |neun\nx", "> 9. NEU|\n> 10. neun\nx"],
        ["when they are as long as the indent", "> 1. eins|\n> 10. zehn\nab\ncd", "> 1. eins\n> 2. NEU|\n> 3. zehn\nab\ncd"],
        ["next to one that has it", "> 1. eins|\n> 10. zehn\n>     tief\nx", "> 1. eins\n> 2. NEU|\n> 3. zehn\n>    tief\nx"],
        ["outside of a quote", "1. eins|\n10. zehn\nx", "1. eins\n2. NEU|\n3. zehn\nx"],
        ["when they are indented and not in the quote", "> 1. eins|\n> 10. zehn\n        x", "> 1. eins\n> 2. NEU|\n> 3. zehn\n        x"],
    ])("stay as they are %s", (_when, marked, expected) => {
        const { text, notices } = pasted(marked, ONE);

        expect(text).toBe(expected);
        expect(notices).toEqual([]);
    });

    it("stay out of an entry whose number would get too short to keep them out", () => {
        const { text, notices, view } = pasted("1. eins|\n10. zehn\n\n   Absatz", ONE);

        // The numbers are left alone then. What is shown counts by itself.
        expect(text).toBe("1. eins\n1. NEU|\n10. zehn\n\n   Absatz");
        expect(shown(view)).toBe("1. eins\n2. NEU\n3. zehn\n\n   Absatz");
        expect(notices).toEqual([]);
    });

    it("stay as they are when other content brings the list with it", () => {
        const { text, notices } = pasted("|\n\n1. eins\n10. zehn\nx\nText", "<p>Absatz</p><ol><li>NEU</li></ol>");

        expect(text).toBe("Absatz\n\n1. NEU|\n\n2. eins\n3. zehn\nx\nText");
        expect(notices).toEqual([]);
    });
});

describe("what is left of a line that a list splits", () => {
    it.each([
        ["a heading", "# Wort _so_", "\\# Wort _so_"],
        ["a bullet", "- Wort", "\\- Wort"],
        ["another bullet", "+ Wort", "\\+ Wort"],
        ["a quote", "> Wort", "\\> Wort"],
        ["a number", "1. Wort", "1\\. Wort"],
        ["a number with a bracket", "12) Wort", "12\\) Wort"],
        ["a task", "[ ] Wort", "\\[ ] Wort"],
        ["a rule", "---", "\\---"],
        ["open code", "~~~ Wort", "\\~~~ Wort"],
        ["blanks", "     Wort", "Wort"],
        ["a cell", "| Wort", "| Wort"],
    ])("stays text and does not become %s", (_what, rest, written) => {
        const { text, notices, view } = pastedInto(`- eins x${rest}`, 8, 8, BULLETS);

        expect(text).toBe(`- eins x\n- a\n- **b**|\n- ${written}`);
        expect(notices).toEqual([]);
        expect(shown(view)).toBe(`• eins x\n• a\n• b\n• ${readMarkdown(`x${rest}`).projection?.text.slice(1).trimStart() ?? ""}`);
    });
});

describe("what is left of a line that cannot be written as text without losing markup", () => {
    it.each([
        ["an element", "<div> Wort"],
        ["a definition", "[a]: https://example.com/"],
    ])("has the paste come as text: %s", (_what, rest) => {
        const { text, notices } = pastedInto(`- eins x${rest}`, 8, 8, BULLETS);

        expect(text).toBe(`- eins xnur Text|${rest}`);
        expect(notices).toEqual(["paste-failed"]);
    });
});

describe("a list with lists in it", () => {
    const NESTED = "<ul><li>a<ul><li>innen</li></ul></li><li>b</li></ul>";

    it.each([
        ["goes in whole", "- eins|\n- zwei", NESTED, "- eins\n- a\n  - innen\n- b|\n- zwei"],
        ["goes into a list inside a list, with its indent", "- eins\n  - tief|\n- zwei", NESTED, "- eins\n  - tief\n  - a\n    - innen\n  - b|\n- zwei"],
        ["goes in front of an entry inside a list", "- eins\n  - |tief", BULLETS, "- eins\n  - a\n  - **b**|\n  - tief"],
        ["goes below what belongs to the entry", "- eins|\n  - tief\n- zwei", BULLETS, "- eins\n  - tief\n- a\n- **b**|\n- zwei"],
        ["goes to the outer list from the line below", "- eins\n  - tief\n|", BULLETS, "- eins\n  - tief\n- a\n- **b**|"],
        ["goes into a numbered list inside bullets", "- eins\n  1. tief|", NUMBERS, "- eins\n  1. tief\n  2. a\n  3. **b**|"],
        ["goes to the bullets around numbers", "- eins\n  1. tief|\n  2. tiefer", BULLETS, "- eins\n  1. tief\n  2. tiefer\n- a\n- **b**|"],
        ["goes into a list that starts behind another marker", "- - tief|", BULLETS, "- - tief\n  - a\n  - **b**|"],
        ["goes in front of the first of such a list", "- - |tief", BULLETS, "- - a\n  - **b**|\n  - tief"],
    ])("%s", (_what, marked, html, expected) => {
        const { text, notices } = pasted(marked, html);

        expect(text).toBe(expected);
        expect(notices).toEqual([]);
    });

    it("keeps its inner lists under numbers of another length", () => {
        const html = "<ol><li>a<ul><li>innen</li></ul></li><li>b</li></ol>";

        const { text, view } = pasted("9. neun|", html);

        expect(text).toBe("9. neun\n10. a\n    - innen\n11. b|");
        expect(shown(view)).toBe("9. neun\n10. a\n    ◦ innen\n11. b");
    });

    it("goes into a list in a quote, and not into it from outside", () => {
        expect(pasted("> - eins|\n> - zwei", NESTED).text).toBe("> - eins\n> - a\n>   - innen\n> - b|\n> - zwei");
        expect(pasted("> - eins\n> |", BULLETS).text).toBe("> - eins\n> - a\n> - **b**|");
        expect(pasted("> - eins|", BULLETS)).toMatchObject({ text: "> - eins\n> - a\n> - **b**|", notices: [] });
        expect(pasted("> Text|\n> - eins", BULLETS)).toMatchObject({ text: "> Text\n>\n> - a\n> - **b**|\n> - eins", notices: [] });
        expect(pasted("> - eins\n|", BULLETS).text).toBe("> - eins\n\n- a\n- **b**|");
    });
});

describe("a list that is indented as a whole", () => {
    it.each([
        ["behind an entry", "  - eins|\n  - zwei", BULLETS, "  - eins\n  - a\n  - **b**|\n  - zwei"],
        ["in the middle of an entry", "  - ei|ns\n  - zwei", BULLETS, "  - ei\n  - a\n  - **b**|\n  - ns\n  - zwei"],
        ["in an entry without text", "  - eins\n  - |\n  - zwei", BULLETS, "  - eins\n  - a\n  - **b**|\n  - zwei"],
        ["on the line below", "  - eins\n|", BULLETS, "  - eins\n  - a\n  - **b**|"],
        ["at numbers", "   1. eins|\n   2. zwei", NUMBERS, "   1. eins\n   2. a\n   3. **b**|\n   4. zwei"],
    ])("has the entries at its indent: %s", (_where, marked, html, expected) => {
        const { text, notices } = pasted(marked, html);

        expect(text).toBe(expected);
        expect(notices).toEqual([]);
    });
});

describe("what a list may not be joined to", () => {
    it("is one whose next line would become something else as an entry", () => {
        // As a line of the entry above it the address is text. As an entry it
        // would be a definition, and gone from the plain text.
        const { text, notices, view } = pasted("- eins\n|[a]: https://example.com/", BULLETS);

        expect(text).toBe("- eins\nnur Text|[a]: https://example.com/");
        expect(notices).toEqual(["paste-failed"]);
        expect(shown(view)).toContain("https://example.com/");
    });
});

describe("a list of tasks", () => {
    const TASKS = '<ul><li><input type="checkbox" checked>a</li><li><input type="checkbox">b</li></ul>';

    it("goes in as tasks", () => {
        expect(pasteToMarkdown(TASKS)).toBe("- [x] a\n- [ ] b");
        expect(pasted("- [ ] eins|", TASKS).text).toBe("- [ ] eins\n- [x] a\n- [ ] b|");
    });

    it("keeps the box of a task without text, and of one that is split", () => {
        expect(pasted("- [ ] eins\n- [ ] |", BULLETS).text).toBe("- [ ] eins\n- [ ] a\n- **b**|");
        expect(pasted("- [ ] eins\n- [ ] |", TASKS).text).toBe("- [ ] eins\n- [x] a\n- [ ] b|");
        expect(pasted("- [x] ei|ns", BULLETS).text).toBe("- [x] ei\n- a\n- **b**|\n- [x] ns");
        expect(pasted("- [x] |eins", BULLETS).text).toBe("- a\n- **b**|\n- [x] eins");
    });
});

describe("what is not split by a pasted list", () => {
    it.each([
        ["bold words", "- ein **fet|ter** Satz", "- ein **fetter** Satz\n- a\n- **b**|"],
        ["a link", "- ein [Li|nk](https://example.com/)", "- ein [Link](https://example.com/)\n- a\n- **b**|"],
        ["a quote in an entry", "- eins\n  > zi|tat", "- eins\n  > zitat\n- a\n- **b**|"],
    ])("%s: the entries go below", (_what, marked, expected) => {
        const { text, notices } = pasted(marked, BULLETS);

        expect(text).toBe(expected);
        expect(notices).toEqual([]);
    });
});

describe("a list next to one of another kind, or next to none", () => {
    it.each([
        ["numbers behind bullets", "- punkt|", NUMBERS, "- punkt\n\n1. a\n2. **b**|"],
        ["bullets behind numbers", "1. eins|", BULLETS, "1. eins\n\n- a\n- **b**|"],
        ["bullets behind a paragraph", "Text|", BULLETS, "Text\n\n- a\n- **b**|"],
        ["bullets in an empty field", "|", BULLETS, "- a\n- **b**|"],
    ])("stands on its own: %s", (_what, marked, html, expected) => {
        const { text, notices } = pasted(marked, html);

        expect(text).toBe(expected);
        expect(notices).toEqual([]);
    });

    it("joins the list below it when it is the end of what is pasted, and has it count on", () => {
        const { text, notices, view } = pasted("|\n1. eins", `<p>Text</p>${NUMBERS}`);

        expect(text).toBe("Text\n\n1. a\n2. **b**|\n\n3. eins");
        expect(shown(view)).toBe("Text\n\n1. a\n2. b\n\n3. eins");
        expect(notices).toEqual([]);
    });

    it("joins the list above it when it is the start of what is pasted, and counts on", () => {
        const { text, notices } = pasted("1. eins\n|", `${NUMBERS}<p>Text</p>`);

        expect(text).toBe("1. eins\n\n2. a\n3. **b**\n\nText|");
        expect(notices).toEqual([]);
    });
});

describe("a list the field has no room for", () => {
    it("is pasted as the clipboard's text, and a notice says so", () => {
        const { text, notices } = pasted(`- ${"a".repeat(MAX_TEXT_LENGTH - 12)}|`, BULLETS);

        expect(text.endsWith("nur Text|")).toBe(true);
        expect(notices).toEqual(["paste-over-limit"]);
    });
});

describe("random lists at random places of random lists", () => {
    function list(next: () => number, depth: number, name: () => string): string {
        const tag = next() < 0.5 ? "ul" : "ol";
        const items = Array.from({ length: 1 + Math.floor(next() * 3) }, () => {
            const inner = depth < 2 && next() < 0.35 ? list(next, depth + 1, name) : "";
            return `<li>${next() < 0.3 ? `<b>${name()}</b>` : name()}${inner}</li>`;
        });
        return `<${tag}>${items.join("")}</${tag}>`;
    }

    it(
        "leave every word around them, whatever stands there",
        () => {
            const next = seededRandom(231227);
            const pick = <T,>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
            const FRONTS = ["", "", "- ", "1. ", "9. ", "10. ", "99. ", "> ", "> - ", "> 1. ", "> 9. ", "> 10. ", "  - ", "   ", "     ", "\t", ">   ", "- [ ] ", "# ", "| "];
            const INNER = ["", "", "", " # ", " - ", " 1. ", " > ", " | ", " **", "**", "     "];
            let changed = 0;
            for (let round = 0; round < 1500; round++) {
                let count = 0;
                const word = (): string => `alt${String.fromCharCode(98 + (count++ % 8))}q`;
                const doc = Array.from({ length: 1 + Math.floor(next() * 5) }, () =>
                    next() < 0.15 ? "" : `${pick(FRONTS)}${next() < 0.3 ? pick(["x", "ab"]) : `${word()}${pick(INNER)}${word()}`}`,
                ).join("\n");
                const html = pick(["<ul><li>neu</li></ul>", "<ol><li>neu</li></ol>", "<ol><li>neu</li><li><b>neu</b></li></ol>", "<p>neu</p><ol><li>neu</li></ol>", "<h2>neu</h2>", "<b>neu</b>"]);
                const at = Math.floor(next() * (doc.length + 1));

                const { view, notices } = pastedInto(doc, at, at, html);

                // What was there, letter by letter, with what came in taken out. Numbers may change.
                const context = { doc, at, html, markdown: docOf(view), notices };
                const letters = (text: string): string => text.toLowerCase().replace(/neu|nur text|[^a-z]/g, "");
                expect({ ...context, letters: letters(docOf(view)) }).toEqual({ ...context, letters: letters(doc) });
                expect({ ...context, letters: letters(shown(view)) }).toEqual({
                    ...context,
                    letters: letters(readMarkdown(doc).projection?.text ?? ""),
                });
                // What was text before is no heading, no code and no table now.
                if (notices.length === 0) {
                    expect({ ...context, blocks: blocksOf(view.state) }).toEqual({ ...context, blocks: blocksOf(stateFor(doc)) });
                }
                // Something always arrives. Inside code that is the text, and there is nothing to say about it.
                expect(docOf(view)).toMatch(notices.length === 0 ? /neu|nur Text/ : /nur Text/);
                changed += docOf(view).includes("neu") ? 1 : 0;
                unmountAll();
            }
            expect(changed).toBeGreaterThan(900);
        },
        LOOP_TIMEOUT_MS,
    );

    it(
        "keep every word, and stay lists",
        () => {
            const next = seededRandom(231226);
            let joined = 0;
            for (let round = 0; round < 400; round++) {
                let count = 0;
                const words = (prefix: string) => (): string => `${prefix}${(++count).toString()}q`;
                // As it is, in a quote, or indented as a whole.
                const front = ["", "> ", "  "][Math.floor(next() * 3)] ?? "";
                const doc = pasteToMarkdown(list(next, 0, words("alt"))).replace(/^/gm, front);
                const html = list(next, 0, words("neu"));
                const at = Math.floor(next() * (doc.length + 1));

                const { view, notices } = pasted(`${doc.slice(0, at)}|${doc.slice(at)}`, html);

                const markdown = docOf(view);
                const plain = readMarkdown(markdown).projection?.text ?? "";
                const context = { doc, at, html, markdown };
                if (notices.length > 0) {
                    // Then the clipboard's text is there, and nothing else changed.
                    // The caret is not in front of what a line starts with, wherever it was put.
                    expect({ ...context, notices, rest: markdown.replace("nur Text", "") }).toEqual({ ...context, notices: ["paste-failed"], rest: doc });
                    continue;
                }
                joined++;
                // Every pasted word once, in its order.
                const pastedWords = (text: string): string[] => text.match(/neu\d+q/g) ?? [];
                expect({ ...context, words: pastedWords(plain) }).toEqual({ ...context, words: pastedWords(html) });
                // Every character of the words that were there, in their order.
                const old = (text: string): string => text.replace(/neu\d+q/g, "").replace(/[^a-z0-9]/g, "").replace(/\d+(?=alt|$)/g, "");
                expect({ ...context, letters: old(plain).replace(/\d/g, "") }).toEqual({ ...context, letters: old(readMarkdown(doc).projection?.text ?? "").replace(/\d/g, "") });
                // Each on a line of its own, behind a bullet or a number.
                for (const line of plain.split("\n").filter((text) => text.includes("neu"))) {
                    expect({ ...context, line }).toEqual({ ...context, line: expect.stringMatching(/^[│ ]*(•|◦|\d+\.) neu\d+q$/) as string });
                }
                // The numbers the field shows are the numbers the column has.
                const numbers = (text: string): string[] => text.match(/^[>│ ]*\d+(?=[.)] )/gm) ?? [];
                expect({ ...context, numbers: numbers(markdown).map((n) => n.replace(/\D/g, "")) }).toEqual({ ...context, numbers: numbers(plain).map((n) => n.replace(/\D/g, "")) });
                unmountAll();
            }
            expect(joined).toBeGreaterThan(300);
        },
        LOOP_TIMEOUT_MS,
    );
});
