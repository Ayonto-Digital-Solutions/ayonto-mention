import { DECODED_ENTITIES, decodeCharacterReference, readMarkdown } from "../../src/domain/plainText";
import type { EditorMode } from "../../src/editor/content";
import { focused } from "../../src/editor/fieldState";
import { hintOf } from "../../src/editor/treeReading";
import { projectionVectors } from "../support/testVectors";
import {
    anchors,
    blur,
    caretAt,
    drawn,
    focus,
    hidden,
    lineClasses,
    mount,
    stateFor,
    styled,
    treeOf,
    unmountAll,
    widgets,
} from "./support";

afterEach(unmountAll);

const MODES: readonly EditorMode[] = ["edit", "source", "read"];

describe("markup while editing", () => {
    const text = "# Titel\n\nEin **fetter** Satz.\n\nUnd *noch* einer.";

    it("is hidden everywhere while nobody is in the field", () => {
        const view = mount(text);

        expect(view.state.field(focused)).toBe(false);
        expect(hidden(view.state)).toEqual(["# ", "**", "**", "*", "*"]);
    });

    it("stays hidden on the line somebody writes on: nobody has to know the signs", async () => {
        const view = mount(text);
        await focus(view);

        caretAt(view, text.indexOf("fetter"));
        expect(view.state.field(focused)).toBe(true);
        expect(hidden(view.state)).toEqual(["# ", "**", "**", "*", "*"]);

        view.dispatch({ selection: { anchor: 3, head: text.indexOf("fetter") } });
        expect(hidden(view.state)).toEqual(["# ", "**", "**", "*", "*"]);
        expect(styled(view.state, "cm-ay-mark")).toEqual([]);
        expect(view.contentDOM.textContent).toBe("TitelEin fetter Satz.Und noch einer.");
    });

    it.each([
        ["a heading", "## Titel", "Titel"],
        ["an item", "- Punkt", "• Punkt"],
        ["a numbered item", "1. Punkt", "1. Punkt"],
        ["a task", "- [ ] Aufgabe", " Aufgabe"],
        ["a quote", "> Zitat", "Zitat"],
        ["formatted text", "**a** *b* ~~c~~ ==d== `e`", "a b c d e"],
        ["a link", "[Text](https://example.com/)", "Text"],
        ["a character with a backslash", "3 \\* 4", "3 * 4"],
        ["a character reference", "a &lt; b", "a < b"],
    ])("shows none of the signs a button writes, on the line of the caret either: %s", async (_what, markdown, shown) => {
        const view = mount(markdown);
        await focus(view);
        caretAt(view, markdown.length);
        expect(view.contentDOM.textContent).toBe(shown);
    });

    it.each([
        ["a fence", "```\ncode\n```", 1, "```codex"],
        ["the line under a heading", "Titel\n===", 8, "Titel===x"],
        ["an address between brackets", "<https://example.com>", 3, "<https://example.com>x"],
    ])("shows what only a hand writes on the line of the caret, and nowhere else: %s", async (_what, markdown, at, shown) => {
        const view = mount(`${markdown}\n\nx`);
        await focus(view);
        caretAt(view, at);
        expect(view.contentDOM.textContent).toBe(shown);
        caretAt(view, markdown.length + 2);
        expect(styled(view.state, "cm-ay-mark")).toEqual([]);
    });

    it("never shows the sign of a quote: a line that starts with it is one, with a blank behind it or without", async () => {
        for (const [markdown, shown] of [
            [">", ""],
            [">a", "a"],
            ["> a\n>\n> b", "ab"],
        ] as const) {
            const view = mount(markdown);
            await focus(view);
            caretAt(view, 1);
            expect(view.contentDOM.textContent).toBe(shown);
        }
    });

    it.each([["#"], ["-"], ["##"]])("shows %s until there is a blank behind it: it may be the start of something else", async (sign) => {
        const view = mount(sign);
        await focus(view);
        caretAt(view, sign.length);
        expect(view.contentDOM.textContent).toBe(sign);

        view.dispatch({ changes: { from: sign.length, insert: " " }, selection: { anchor: sign.length + 1 }, userEvent: "input.type" });
        expect(view.contentDOM.textContent).not.toContain(sign);
    });

    it("keeps the style of what it marks", async () => {
        const view = mount(text);
        await focus(view);
        caretAt(view, text.indexOf("fetter"));

        expect(styled(view.state, "cm-ay-strong")).toEqual(["**fetter**"]);
        expect(lineClasses(view.state, 0)).toEqual(["cm-ay-heading", "cm-ay-h1"]);
    });
});

describe("the source mode", () => {
    const text =
        "# Titel\n\n- [x] **fertig** &amp; ![Bild](https://example.com/a.png)\n\n---\n\n> [!TIP]\n> Tipp [Doku](https://example.com/)";

    it("hides nothing and puts nothing in place of the text", () => {
        const state = stateFor(text, { mode: "source" });

        expect(hidden(state)).toEqual([]);
        expect(widgets(state)).toEqual([]);
    });

    it("draws no link that could be followed", () => {
        const state = stateFor(text, { mode: "source" });

        expect(anchors(state)).toEqual([]);
        expect(styled(state, "cm-ay-link-text")).toEqual(["Doku"]);
    });

    it("still tells markup from text", () => {
        const state = stateFor(text, { mode: "source" });

        expect(styled(state, "cm-ay-mark")).toEqual(
            expect.arrayContaining(["# ", "- ", "[x]", "**", "&amp;", "---", "> ", "[", "](https://example.com/)"]),
        );
        expect(styled(state, "cm-ay-strong")).toEqual(["**fertig**"]);
    });

    it("indents a nested list by the spaces that are written, and by nothing more", () => {
        const state = stateFor("- eins\n  - innen", { mode: "source" });

        expect(lineClasses(state, 0)).toEqual(["cm-ay-list"]);
        // The inner line is a line of both items, and gets no indent from either.
        expect(lineClasses(state, 9).filter((name) => name !== "cm-ay-list")).toEqual([]);
    });

    it("hides nothing on a focused line either, and nothing elsewhere", async () => {
        const view = mount(text, { mode: "source" });
        await focus(view);
        caretAt(view, 3);

        expect(hidden(view.state)).toEqual([]);
    });
});

describe("the mode for reading", () => {
    const text = "# Titel\n\nEin **fetter** Satz.";

    it("hides the markup of every line, the caret's included", async () => {
        const view = mount(text, { mode: "read" });
        await focus(view);
        caretAt(view, 3);

        expect(hidden(view.state)).toEqual(["# ", "**", "**"]);
        expect(styled(view.state, "cm-ay-mark")).toEqual([]);
    });
});

describe("what the preview draws", () => {
    it.each([
        ["# a", "cm-ay-h1"],
        ["## a", "cm-ay-h2"],
        ["### a", "cm-ay-h3"],
        ["#### a", "cm-ay-h4"],
        ["##### a", "cm-ay-h5"],
        ["###### a", "cm-ay-h6"],
        ["a\n===", "cm-ay-h1"],
        ["a\n---", "cm-ay-h2"],
    ])("a heading written %j", (text, className) => {
        const state = stateFor(text);

        expect(lineClasses(state, 0)).toEqual(["cm-ay-heading", className]);
    });

    it("hides the signs of a heading, the closing ones and the underline too", () => {
        expect(hidden(stateFor("## a ##"))).toEqual(["## ", " ##"]);
        expect(hidden(stateFor("a\n==="))).toEqual(["==="]);
    });

    it.each([
        ["**a**", "cm-ay-strong", "**"],
        ["__a__", "cm-ay-strong", "__"],
        ["*a*", "cm-ay-em", "*"],
        ["_a_", "cm-ay-em", "_"],
        ["~~a~~", "cm-ay-strike", "~~"],
        ["==a==", "cm-ay-highlight", "=="],
        ["`a`", "cm-ay-code", "`"],
    ])("inline formatting written %j", (text, className, sign) => {
        const state = stateFor(`x ${text} y`);

        expect(styled(state, className)).toEqual([text]);
        expect(hidden(state)).toEqual([sign, sign]);
    });

    it("a code block, fenced or indented, with what its fence names", () => {
        const fenced = stateFor("```js\nconst a = 1;\n```");

        expect([0, 6, 20].map((position) => lineClasses(fenced, position))).toEqual([
            ["cm-ay-codeblock"],
            ["cm-ay-codeblock"],
            ["cm-ay-codeblock"],
        ]);
        expect(styled(fenced, "cm-ay-codeinfo")).toEqual(["js"]);
        expect(hidden(fenced)).toEqual(["```", "```"]);
        expect(lineClasses(stateFor("    code"), 0)).toEqual(["cm-ay-codeblock"]);
    });

    it("formats nothing inside code", () => {
        const state = stateFor("```\n**a** [b](https://example.com/)\n```\n\n`**c**`");

        expect(styled(state, "cm-ay-strong")).toEqual([]);
        expect(anchors(state)).toEqual([]);
    });

    it("a list with a bullet for its marker, and a nested one further in", () => {
        const state = stateFor("- eins\n  - innen\n* stern\n+ plus");

        expect(widgets(state, "BulletWidget").map((item) => item.text)).toEqual(["-", "-", "*", "+"]);
        expect(lineClasses(state, 0)).toEqual(["cm-ay-list", "cm-ay-depth-1"]);
        expect(lineClasses(state, 9)).toEqual(expect.arrayContaining(["cm-ay-list", "cm-ay-depth-2"]));
    });

    it("a numbered list with its numbers kept", () => {
        const state = stateFor("1. a\n2. b\n10) c");

        expect(styled(state, "cm-ay-list-number")).toEqual(["1.", "2.", "10)"]);
        expect(hidden(state)).toEqual([]);
        expect(lineClasses(state, 0)).toEqual(["cm-ay-list", "cm-ay-depth-1"]);
    });

    it("lists nested deeper than it has indents for at the deepest indent", () => {
        const text = Array.from({ length: 8 }, (_unused, depth) => `${"  ".repeat(depth)}- ${depth.toString()}`).join("\n");
        const state = stateFor(text);

        expect(lineClasses(state, text.length)).toEqual(expect.arrayContaining(["cm-ay-depth-6"]));
        expect(drawn(state).some((item) => item.name.includes("cm-ay-depth-7"))).toBe(false);
    });

    it("a task as a box, ticked as the text says", () => {
        const state = stateFor("- [ ] offen\n- [x] fertig\n- [X] auch");

        expect(widgets(state, "TaskWidget").map((item) => item.text)).toEqual(["[ ]", "[x]", "[X]"]);
        // The box stands for the list marker too.
        expect(hidden(state)).toEqual(["- ", "- ", "- "]);
        expect(widgets(state, "BulletWidget")).toEqual([]);
    });

    it("a quote", () => {
        const state = stateFor("> eins\n> zwei\n\nkein Zitat");

        expect(lineClasses(state, 0)).toEqual(["cm-ay-quote"]);
        expect(lineClasses(state, 8)).toEqual(["cm-ay-quote"]);
        expect(lineClasses(state, 16)).toEqual([]);
        expect(hidden(state)).toEqual(["> ", "> "]);
    });

    it.each([
        ["NOTE", "note"],
        ["TIP", "tip"],
        ["IMPORTANT", "important"],
        ["WARNING", "warning"],
        ["CAUTION", "caution"],
        ["note", "note"],
        ["ANYTHING", "note"],
    ])("a hint block marked [!%s]", (marker, kind) => {
        const state = stateFor(`> [!${marker}]\n> Text`);

        expect(lineClasses(state, 0)).toEqual(["cm-ay-quote", "cm-ay-hint", `cm-ay-hint-${kind}`]);
        expect(widgets(state, "HintLabelWidget").map((item) => item.text)).toEqual([`[!${marker}]`]);
    });

    it("a rule as a line", () => {
        const state = stateFor("a\n\n---\n\nb\n\n***");

        expect(widgets(state, "RuleWidget").map((item) => item.text)).toEqual(["---", "***"]);
    });

    it("a footnote, where it is referred to and where it is written", () => {
        const state = stateFor("Text[^1].\n\n[^1]: Note");

        expect(styled(state, "cm-ay-footnote-ref")).toEqual(["1"]);
        expect(styled(state, "cm-ay-footnote-label")).toEqual(["1"]);
        expect(lineClasses(state, 11)).toEqual(["cm-ay-footnote-def"]);
        expect(hidden(state)).toEqual(["[^", "]", "[^", "]:"]);
    });

    it.each([
        ["when nothing defines it", "Text[^1]."],
        ["when another is defined", "Text[^1].\n\n[^2]: Note"],
        ["when what looks like its definition is code", "Text[^1].\n\n```\n[^1]: Note\n```"],
    ])("a reference to a footnote as it was typed %s, as in the plain text", (_why, markdown) => {
        const state = stateFor(markdown);

        expect(styled(state, "cm-ay-footnote-ref")).toEqual([]);
        expect(hidden(state).filter((text) => text === "[^" || text === "]")).toHaveLength(markdown.includes("[^2]:") ? 1 : 0);
        expect(readMarkdown(markdown).projection?.text).toContain("Text[^1].");
    });

    it("a reference to a footnote in a quote or a list, and one that is written another way", () => {
        const state = stateFor("Eins[^Ab], zwei[^c].\n\n> [^aB]: Note\n\n- [^C]: Noch eine");

        expect(styled(state, "cm-ay-footnote-ref")).toEqual(["Ab", "c"]);
        expect(readMarkdown(state.doc.toString()).projection?.text).toContain("Eins[1], zwei[2].");
    });

    it("the backslash of an escape as nothing, the character behind it as itself", () => {
        expect(hidden(stateFor("1\\. kein \\*Stern\\*"))).toEqual(["\\", "\\", "\\"]);
    });

    it("no superscript and no subscript: both are text", () => {
        const state = stateFor("x^2^ und H~2~O");

        expect(drawn(state)).toEqual([]);
    });

    it("HTML as the text it is written as", () => {
        const state = stateFor('a <b onclick="x()">fett</b>\n\n<div>\nblock\n</div>\n\n<!-- Kommentar -->');

        expect(styled(state, "cm-ay-html")).toEqual([
            '<b onclick="x()">',
            "</b>",
            "<div>\nblock\n</div>",
            "<!-- Kommentar -->",
        ]);
        expect(hidden(state)).toEqual([]);
        expect(widgets(state)).toEqual([]);
    });
});

describe("a task box further down in a list item", () => {
    it.each([
        ["a bullet", "- Text\n\n  [ ] Aufgabe", "Text"],
        ["a number", "1. Intro\n\n   [x] done", "Intro"],
        ["a marker alone on its line", "-\n  [ ] Aufgabe", "-"],
    ])("hides nothing of an item with %s: only a box behind the marker stands for it", (_what, text, first) => {
        const state = stateFor(text, { mode: "read" });

        expect(hidden(state).join("")).not.toContain(first);
        expect(hidden(state)).toEqual([]);
        expect(widgets(state, "TaskWidget")).toHaveLength(1);
    });

    it.each([
        ["- Text\n\n  [ ] Aufgabe", "• Text\n\n  ☐ Aufgabe"],
        ["-\n  [ ] Aufgabe", "•\n  ☐ Aufgabe"],
    ])("keeps the marker of such an item, as the plain text does: %j", (text, plain) => {
        expect(widgets(stateFor(text, { mode: "read" }), "BulletWidget")).toHaveLength(1);
        expect(readMarkdown(text).projection?.text).toBe(plain);
    });

    it("still lets the box behind a marker stand for it", () => {
        const state = stateFor("- [ ] offen", { mode: "read" });

        expect(hidden(state)).toEqual(["- "]);
        expect(widgets(state, "BulletWidget")).toEqual([]);
    });
});

describe("the box of a task", () => {
    /** What the editor's own rules declare for a selector ending in `ending`. */
    function declared(ending: string): CSSStyleDeclaration {
        const rules = [...document.querySelectorAll("style")].flatMap((style) => [...(style.sheet?.cssRules ?? [])]);
        const rule = rules.find(
            (candidate): candidate is CSSStyleRule =>
                "selectorText" in candidate && String(candidate.selectorText).endsWith(ending),
        );
        if (rule === undefined) {
            throw new Error(`the editor has no rule for ${ending}`);
        }
        return rule.style;
    }

    it("brings its own size, so that a rule the page has for every input does not stretch it", () => {
        mount("- [ ] offen");

        const style = declared(" .cm-ay-task");

        expect(style.getPropertyValue("width")).toBe("1em");
        expect(style.getPropertyValue("height")).toBe("1em");
        expect(style.getPropertyValue("padding")).toBe("0");
        expect(style.getPropertyValue("box-sizing")).toBe("border-box");
    });
});

describe("a table", () => {
    const table = "| a | b |\n|---|---|\n| 1 | **2** |";

    it.each(MODES)("is its source in the %s mode: nothing of it is hidden", (mode) => {
        const state = stateFor(table, { mode });

        expect(hidden(state)).toEqual([]);
        expect([0, 10, 20].map((position) => lineClasses(state, position))).toEqual([
            ["cm-ay-table"],
            ["cm-ay-table"],
            ["cm-ay-table"],
        ]);
    });

    it("keeps the formatting inside its cells, markup and all", () => {
        const state = stateFor(table);

        expect(styled(state, "cm-ay-strong")).toEqual(["**2**"]);
        expect(styled(state, "cm-ay-mark")).toEqual(expect.arrayContaining(["**", "|---|---|"]));
    });

    it("shows a pipe written with a backslash as a pipe, in code and in text", () => {
        const state = stateFor("| a | b |\n|---|---|\n| `x\\|y` | 2 \\| 3 |");

        expect(widgets(state, "PipeWidget").map((item) => item.text)).toEqual(["\\|", "\\|"]);
    });

    it("shows the backslash on the line being edited, and in the source mode", async () => {
        const text = "| a | b |\n|---|---|\n| `x\\|y` | 2 \\| 3 |";
        const view = mount(text);
        await focus(view);
        caretAt(view, text.length);

        expect(widgets(view.state, "PipeWidget")).toEqual([]);
        expect(widgets(stateFor(text, { mode: "source" }), "PipeWidget")).toEqual([]);
    });

    it("leaves a backslash in front of a pipe alone outside a table", () => {
        const state = stateFor("`x\\|y` und 2 \\| 3");

        expect(widgets(state, "PipeWidget")).toEqual([]);
    });
});

describe("a character reference", () => {
    it.each([...DECODED_ENTITIES.keys()])("&%s; is shown as the character it stands for", (name) => {
        const reference = `&${name};`;
        const state = stateFor(`a ${reference} b`);

        expect(decodeCharacterReference(reference)).not.toBeNull();
        expect(widgets(state, "CharacterWidget").map((item) => item.text)).toEqual([reference]);
    });

    it("is shown as exactly the character the plain text has for it", () => {
        const view = mount("&lt;b&gt; &amp; &quot;x&quot; &#65;&#x42;");

        const shown = [...view.contentDOM.querySelectorAll(".cm-ay-entity")].map((element) => element.textContent);

        expect(shown).toEqual(
            ["&lt;", "&gt;", "&amp;", "&quot;", "&quot;", "&#65;", "&#x42;"].map(decodeCharacterReference),
        );
        expect(shown).toEqual(["<", ">", "&", '"', '"', "A", "B"]);
    });

    it("stays as it is written when the plain text does not decode it", () => {
        const references = ["&copy;", "&unbekannt;", "&#0;", "&#xFFFE;"];
        const state = stateFor(references.join(" "));

        expect(references.map(decodeCharacterReference)).toEqual([null, null, null, null]);
        expect(widgets(state, "CharacterWidget")).toEqual([]);
        expect(hidden(state)).toEqual([]);
    });

    it("is one character on the line being edited, too", async () => {
        const view = mount("a &lt; b");
        await focus(view);
        caretAt(view, 0);

        expect(widgets(view.state, "CharacterWidget")).toHaveLength(1);
        expect(view.contentDOM.textContent).toBe("a < b");
    });
});

describe("an image", () => {
    const text = "Vorher ![Ein *Logo*](https://example.com/logo.png) nachher";

    it("is words in place of a picture", () => {
        const view = mount(text);

        const placeholder = view.contentDOM.querySelector(".cm-ay-image");

        expect(widgets(view.state, "ImageWidget").map((item) => item.text)).toEqual([
            "![Ein *Logo*](https://example.com/logo.png)",
        ]);
        expect(placeholder?.textContent).toBe("Image: Ein *Logo*");
        expect(placeholder?.getAttribute("role")).toBe("img");
        expect(placeholder?.getAttribute("aria-label")).toBe("Image: Ein *Logo*");
    });

    it.each([
        ["![](https://example.com/a.png)", "Image"],
        ["![a\\]b](https://example.com/a.png)", "Image: a]b"],
        ["![Bild](ayonto-image:" + "0f".repeat(32) + ")", "Image: Bild"],
        ["![Böse](javascript:alert(1))", "Image: Böse"],
        ["![Bild][ref]\n\n[ref]: https://example.com/a.png", "Image: Bild"],
    ])("written %j is described as %j", (written, label) => {
        const view = mount(written);

        expect(view.contentDOM.querySelector(".cm-ay-image")?.textContent).toBe(label);
    });

    it("puts its address nowhere on the page", () => {
        const view = mount(text);

        expect(view.dom.outerHTML).not.toContain("logo.png");
        expect(view.dom.outerHTML).not.toContain("example.com");
    });

    it("is its source on the line being edited", async () => {
        const view = mount(text);
        await focus(view);
        caretAt(view, 0);

        expect(widgets(view.state, "ImageWidget")).toEqual([]);
        expect(styled(view.state, "cm-ay-image-source")).toEqual(["![Ein *Logo*](https://example.com/logo.png)"]);
    });
});

describe("a hint block is what the plain text takes for one", () => {
    /** Whether the editor draws the top-level block at a position as a hint. */
    function drawnAsHint(markdown: string, position: number): boolean {
        return lineClasses(stateFor(markdown), position).includes("cm-ay-hint");
    }

    it.each(projectionVectors.map((vector) => [vector.name, vector.markdown] as const))("%s", (_name, markdown) => {
        const text = markdown.replace(/\r\n?/g, "\n");
        const { projection } = readMarkdown(text);
        if (projection === null) {
            throw new Error("the vector cannot be read");
        }

        for (const block of projection.blocks) {
            if (block.name === "Blockquote") {
                expect([block.from, drawnAsHint(text, block.from)]).toEqual([block.from, block.hint]);
            }
        }
    });

    it("is compared on documents that hold both kinds of quote", () => {
        const hints = projectionVectors.flatMap((vector) =>
            (readMarkdown(vector.markdown.replace(/\r\n?/g, "\n")).projection?.blocks ?? [])
                .filter((block) => block.name === "Blockquote")
                .map((block) => block.hint),
        );

        expect(hints).toContain(true);
        expect(hints).toContain(false);
    });

    it.each([
        ["> [!NOTE]\n> Text", true],
        ["> [!NOTE] Text dahinter", true],
        ["> [!WARNING]", true],
        ["> Text [!NOTE]", false],
        ["> \\[!NOTE]\n> Text", false],
        ["> [!NO TE]\n> Text", false],
        ["> [!NOTE](https://example.com/)\n> Text", false],
        ["> # [!NOTE]", false],
        [">\n> [!NOTE]\n> Text", false],
        ["[!NOTE]\nkein Zitat", false],
    ])("reads %j as the plain text does", (markdown, expected) => {
        const block = readMarkdown(markdown).projection?.blocks[0];
        const tree = treeOf(stateFor(markdown));
        const quote = tree?.topNode.getChild("Blockquote") ?? null;
        const own = quote !== null && hintOf(quote, (from, to) => markdown.slice(from, to)) !== null;

        expect(block?.hint ?? false).toBe(expected);
        expect(own).toBe(expected);
    });
});

describe("a field without formatting", () => {
    it.each(MODES)("has no preview in the %s mode", (mode) => {
        const state = stateFor("", {
            mode,
            content: { kind: "plain", text: "# kein **Markdown** [x](https://example.com/)", reason: "too-long" },
        });

        expect(drawn(state)).toEqual([]);
    });
});
