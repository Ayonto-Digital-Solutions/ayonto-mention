import { markdownParser } from "../src/domain/markdownSyntax";
import {
    DECODED_ENTITIES,
    MAX_TEXT_LENGTH,
    PLAIN_TEXT_RULES_VERSION,
    canonicalMarkdown,
    canonicalPlainText,
    columnNeedsRewrite,
    decodeCharacterReference,
    plainOffsetAt,
    projectMarkdown,
    readMarkdown,
    segmentIndexAt,
    sourceOffsetAt,
    toPlainText,
    withinLengthLimit,
} from "../src/domain/plainText";
import type { OffsetBias, PlainTextProjection } from "../src/domain/plainText";
import { LINK_DEFINITION, LOOP_TIMEOUT_MS, randomEdit, randomLink, randomMarkdown, seededRandom } from "./support/randomText";
import { LONE_SURROGATE, expectSoundMapping } from "./support/soundMapping";
import { projectionVectors } from "./support/testVectors";

/** A UTF-16 unit as it is named in a pattern. */
function unit(code: number): string {
    return `\\u${code.toString(16).padStart(4, "0")}`;
}

/**
 * Everything the plain text never holds, as one pattern, written out apart from
 * the code: angle brackets, a carriage return, the characters XML does not
 * allow, and anything that looks like a character reference.
 */
const NEVER_IN_PLAIN_TEXT = new RegExp(
    `[<>${unit(0x0d)}${unit(0x00)}-${unit(0x08)}${unit(0x0b)}${unit(0x0c)}${unit(0x0e)}-${unit(0x1f)}${unit(0xfffe)}${unit(0xffff)}]` +
        "|&(?:#[0-9]+|#[xX][0-9a-fA-F]+|\\w+);",
);

describe("the shared projection vectors", () => {
    it.each(projectionVectors.map((vector) => [vector.name, vector] as const))("%s", (_name, vector) => {
        const projection = projectMarkdown(vector.markdown);

        expect(projection.text).toBe(vector.plainText);
        expect(projection.text).not.toMatch(NEVER_IN_PLAIN_TEXT);
        if (vector.segments !== undefined) {
            expect(
                projection.segments.map((segment) => [
                    segment.kind,
                    segment.plainFrom,
                    segment.plainTo,
                    segment.sourceFrom,
                    segment.sourceTo,
                ]),
            ).toEqual(vector.segments);
        }
        expectSoundMapping(vector.markdown, projection);
    });

    it("name every rule of the concept", () => {
        const rules = new Set(projectionVectors.map((vector) => vector.rule));
        for (const rule of ["heading", "emphasis", "list", "quote", "hint", "code", "table", "link", "image", "footnote", "angle"]) {
            expect(rules).toContain(rule);
        }
    });
});

describe("the plain text rules of the concept", () => {
    // Written out here by hand, independently of the vector files.
    it("sets a heading on a line of its own, level 1 in capitals, level 3 and deeper behind a sign", () => {
        expect(toPlainText("# Angebot\n\nText")).toBe("ANGEBOT\n\nText");
        expect(toPlainText("## Leistung")).toBe("Leistung");
        expect(toPlainText("### Preis")).toBe("▸ Preis");
        expect(toPlainText("#### Rabatt")).toBe("▸ Rabatt");
    });

    it("keeps only the text of bold, italic, struck and highlighted words", () => {
        expect(toPlainText("**fett** *kursiv* ~~weg~~ ==markiert==")).toBe("fett kursiv weg markiert");
    });

    it("writes lists and tasks with their signs", () => {
        expect(toPlainText("- a\n  - b\n\n1. c\n2. d\n\n- [ ] e\n- [x] f")).toBe("• a\n  ◦ b\n\n1. c\n2. d\n\n☐ e\n☑ f");
    });

    it("writes a quote behind a bar and a hint block behind its word", () => {
        expect(toPlainText("> Zitat")).toBe("│ Zitat");
        expect(toPlainText("> [!NOTE]\n> Text")).toBe("Hinweis: Text");
    });

    it("keeps code unchanged and indents a block", () => {
        expect(toPlainText("`a*b*c`")).toBe("a*b*c");
        expect(toPlainText("```\na*b*c\n```")).toBe("    a*b*c");
    });

    it("separates table cells with tabs", () => {
        expect(toPlainText("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("a\tb\n1\t2");
    });

    it("writes a link as its text and its address", () => {
        expect(toPlainText("[Text](https://example.com)")).toBe("Text (https://example.com)");
    });

    it("writes an image as its alternative text", () => {
        expect(toPlainText("![Alt-Text](bild.png)")).toBe("[Bild: Alt-Text]");
    });

    it("numbers footnotes and lists them at the end", () => {
        expect(toPlainText("Satz[^a].\n\n[^a]: Note")).toBe("Satz[1].\n\n[1] Note");
    });

    it("turns angle brackets into angle signs, everywhere", () => {
        expect(toPlainText("a < b, <b>, `<c>`, &lt;d&gt;")).toBe("a ‹ b, ‹b›, ‹c›, ‹d›");
    });
});

describe("what the plain text never holds", () => {
    it("is what the pattern of these tests looks for", () => {
        for (const found of ["<", ">", "\r", "\u0000", "\u0008", "\u000b", "\u000c", "\u000e", "\u001f", "\ufffe", "\uffff", "&a;", "&#1;", "&#xA;"]) {
            expect(NEVER_IN_PLAIN_TEXT.test(`a${found}b`)).toBe(true);
        }
        for (const kept of ["\t", "\n", " ", "&", "& a;", "&#;", "\u007f", "\u00a0", "\ufffd", "‹›＆amp;"]) {
            expect(NEVER_IN_PLAIN_TEXT.test(`a${kept}b`)).toBe(false);
        }
    });

    it("decodes six named references and no others", () => {
        expect([...DECODED_ENTITIES]).toEqual([
            ["amp", "&"],
            ["lt", "<"],
            ["gt", ">"],
            ["quot", '"'],
            ["apos", "'"],
            ["nbsp", "\u00a0"],
        ]);
        expect(toPlainText("&amp; &lt; &gt; &quot; &apos; a&nbsp;b")).toBe("& ‹ › \" ' a\u00a0b");
        expect(toPlainText("&copy; &euro; &NBSP; &Amp;")).toBe("＆copy; ＆euro; ＆NBSP; ＆Amp;");
    });

    it("decodes a number only when it names a character the plain text may hold", () => {
        // [the number, whether it is decoded]: the edges of what XML allows.
        const edges: readonly (readonly [number, boolean])[] = [
            [0x00, false],
            [0x08, false],
            [0x09, true],
            [0x0a, false],
            [0x0b, false],
            [0x0c, false],
            [0x0d, false],
            [0x0e, false],
            [0x1f, false],
            [0x20, true],
            [0xd7ff, true],
            [0xd800, false],
            [0xdfff, false],
            [0xe000, true],
            [0xfffd, true],
            [0xfffe, false],
            [0xffff, false],
            [0x10000, true],
            [0x10ffff, true],
            [0x110000, false],
        ];
        for (const [code, decoded] of edges) {
            for (const reference of [`&#${code};`, `&#x${code.toString(16)};`, `&#X${code.toString(16).toUpperCase()};`]) {
                const expected = decoded ? String.fromCodePoint(code) : `＆${reference.slice(1)}`;
                expect(toPlainText(`a${reference}b`)).toBe(`a${expected}b`);
            }
        }
    });

    it("never gets a line break from a reference", () => {
        expect(toPlainText("a&#13;b")).toBe("a＆#13;b");
        expect(toPlainText("a&#10;b")).toBe("a＆#10;b");
        expect(toPlainText("a&#xd;&#xA;b").split("\n")).toHaveLength(1);
    });

    it("leaves no reference standing, however it was written", () => {
        expect(toPlainText("`&nbsp;`")).toBe("＆nbsp;");
        expect(toPlainText("\\&nbsp;")).toBe("＆nbsp;");
        expect(toPlainText("&amp;nbsp;")).toBe("＆nbsp;");
        expect(toPlainText("&#38;nbsp;")).toBe("＆nbsp;");
        expect(toPlainText("&amp;#13;")).toBe("＆#13;");
        // Put together from two pieces of Markdown, neither of which is one.
        expect(toPlainText("&**nbsp**;")).toBe("＆nbsp;");
        expect(toPlainText("&[#13](x);")).toBe("&#13 (x);");
        expect(toPlainText("```\n&#13;\n```")).toBe("    ＆#13;");
    });

    it("keeps an ampersand that starts no reference", () => {
        expect(toPlainText("Tom & Jerry, AT&T, a&b, &; &#; &#x; &#xZ; & nbsp;")).toBe(
            "Tom & Jerry, AT&T, a&b, &; &#; &#x; &#xZ; & nbsp;",
        );
    });

    it("writes U+FFFD for every character XML does not allow", () => {
        for (let code = 0; code <= 0x1f; code++) {
            const kept = code === 0x09 || code === 0x0a;
            // A carriage return on its own is the line end it once was.
            const expected = kept ? String.fromCharCode(code) : code === 0x0d ? "\n" : "\ufffd";
            expect(toPlainText(`a${String.fromCharCode(code)}b`)).toBe(`a${expected}b`);
        }
        expect(toPlainText("a\ufffeb\uffffc")).toBe("a\ufffdb\ufffdc");
        expect(toPlainText("`\u0001` und\n\n    \u0002")).toBe("\ufffd und\n\n    \ufffd");
    });

    it("writes U+FFFD for half a surrogate pair and keeps a whole one", () => {
        expect(toPlainText("x\ud83dy\ude00z")).toBe("x\ufffdy\ufffdz");
        expect(toPlainText("x\ude00\ud83dz")).toBe("x\ufffd\ufffdz");
        expect(toPlainText("x\ud83d\ude00z")).toBe("x\ud83d\ude00z");
    });

    it("keeps the no-break spaces", () => {
        expect(toPlainText("1\u00a0000\u202f€")).toBe("1\u00a0000\u202f€");
    });

    it("never holds a carriage return, whatever line ends the Markdown has", () => {
        expect(toPlainText("# Titel\r\n\r\n- a\r\n- b")).toBe("TITEL\n\n• a\n• b");
        expect(toPlainText("a\rb\r\rc")).toBe("a\nb\n\nc");
        expect(toPlainText("```\r\ncode\r\n```\r\n")).toBe("    code\n");
        expect(toPlainText("| a |\r\n|---|\r\n| 1 |\r\n")).toBe("a\n1\n");
    });

    it("reads Markdown with any line ends as it reads it with line feeds", () => {
        // Each of these reads differently once a "\r" is taken for text: no
        // table, a backslash that stays, an empty line of code that is indented,
        // an address that runs over the line.
        for (const markdown of [
            "| a |\r\n|---|\r\n| 1 |",
            "a\\\r\nb",
            "```\r\na\r\n\r\nb\r\n```",
            "[a][r]\n\n[r]: <x\ry>",
            "Titel\r=====\r\r- [x] a\r- [ ] b",
        ]) {
            expect(projectMarkdown(markdown)).toEqual(projectMarkdown(canonicalMarkdown(markdown)));
            expect(toPlainText(markdown)).not.toContain("\r");
        }
        expect(toPlainText("| a |\r\n|---|\r\n| 1 |")).toBe("a\n1");
        expect(toPlainText("a\\\r\nb")).toBe("a\nb");
        expect(toPlainText("```\r\na\r\n\r\nb\r\n```")).toBe("    a\n\n    b");
        expect(toPlainText("Titel\r=====\r\r- [x] a\r- [ ] b")).toBe("TITEL\n\n☑ a\n☐ b");
    });

    it("holds none of it on random documents, and maps every one of them soundly", () => {
        const next = seededRandom(8);
        for (let run = 0; run < 1500; run++) {
            let markdown = randomEdit(next, randomMarkdown(next));
            if (next() < 0.3) {
                markdown = markdown.replace(/\n/g, "\r\n");
            }
            const projection = projectMarkdown(markdown);

            if (NEVER_IN_PLAIN_TEXT.test(projection.text) || LONE_SURROGATE.test(projection.text)) {
                throw new Error(`${JSON.stringify(markdown)} gives ${JSON.stringify(projection.text)}`);
            }
            if (canonicalPlainText(projection.text) !== projection.text) {
                throw new Error(`not in canonical form: ${JSON.stringify(markdown)}`);
            }
            if (JSON.stringify(projection) !== JSON.stringify(projectMarkdown(canonicalMarkdown(markdown)))) {
                throw new Error(`the line ends change what is read: ${JSON.stringify(markdown)}`);
            }
            expectSoundMapping(markdown, projection);
        }
    }, LOOP_TIMEOUT_MS);

    it("says for a reference what the plain text shows for it", () => {
        expect(decodeCharacterReference("&amp;")).toBe("&");
        expect(decodeCharacterReference("&lt;")).toBe("<");
        expect(decodeCharacterReference("&nbsp;")).toBe("\u00a0");
        expect(decodeCharacterReference("&#65;")).toBe("A");
        expect(decodeCharacterReference("&#x41;")).toBe("A");
        expect(decodeCharacterReference("&#X1f600;")).toBe("😀");

        const kept = ["&copy;", "&AMP;", "&#10;", "&#13;", "&#xD;", "&#0;", "&#8;", "&#xFFFE;", "&#xD83D;", "&#1114112;", "&#12345678;"];
        for (const reference of kept) {
            expect(decodeCharacterReference(reference)).toBeNull();
        }
        // A reference as a whole, and nothing else.
        for (const other of ["", "&", "&amp", "amp;", " &amp;", "&amp; ", "&amp;&amp;", "&#;", "&#x;", "& amp;", "&#65;x", "xampx", "x#65;", "[#x41]"]) {
            expect(decodeCharacterReference(other)).toBeNull();
        }

        // What is decoded here is decoded in the plain text, and nothing else is.
        for (const reference of ["&amp;", "&lt;", "&gt;", "&quot;", "&apos;", "&nbsp;", "&#65;", "&#x41;", "&#60;", "&#9;", ...kept]) {
            const decoded = decodeCharacterReference(reference);
            const shown = decoded === null ? `＆${reference.slice(1)}` : canonicalPlainText(decoded);
            expect(toPlainText(`a${reference}b`)).toBe(`a${shown}b`);
        }
    });
});

describe("tasks", () => {
    it("lets a box take the place of the marker it stands behind", () => {
        expect(toPlainText("- [ ] a\n* [x] b\n+ [X] c")).toBe("☐ a\n☑ b\n☑ c");
        expect(toPlainText("-   [x] weit weg")).toBe("☑ weit weg");
    });

    it("keeps what stands between a marker and a box further down", () => {
        // The parser reads a box at the start of any paragraph of an item as a task.
        expect(toPlainText("- Einkauf\n\n  [x] Milch")).toBe("• Einkauf\n\n  ☑ Milch");
        expect(toPlainText("- # Titel\n  [ ] Punkt")).toBe("• TITEL\n  ☐ Punkt");
        expect(toPlainText("- a\n\n  b\n\n  [ ] c\n\n  [x] d")).toBe("• a\n\n  b\n\n  ☐ c\n\n  ☑ d");
        expect(toPlainText("-\n  [ ] a")).toBe("•\n  ☐ a");
    });

    it("keeps the number of a numbered item in front of every box", () => {
        expect(toPlainText("1. [x] a\n\n   [ ] b\n2. [ ] c")).toBe("1. ☑ a\n\n   ☐ b\n2. ☐ c");
    });

    it("maps a box further down as a mark of its own", () => {
        const markdown = "- Einkauf\n\n  [x] Milch";
        const projection = projectMarkdown(markdown);
        const box = projection.segments.find((segment) => projection.text.slice(segment.plainFrom, segment.plainTo) === "☑");

        expect(box).toEqual({ kind: "mark", plainFrom: 13, plainTo: 14, sourceFrom: 13, sourceTo: 16 });
        expectSoundMapping(markdown, projection);
    });
});

describe("projectMarkdown", () => {
    it("keeps one line of plain text per line of Markdown, apart from lines that are markup only", () => {
        const markdown = "# Titel\n\nText **fett**\nzweite Zeile\n\n- a\n- b\n\n> c";
        expect(toPlainText(markdown).split("\n")).toHaveLength(markdown.split("\n").length);

        // A fence, the rule under a table header and the underline of a heading disappear.
        expect(toPlainText("```\na\n```").split("\n")).toHaveLength(1);
        expect(toPlainText("| a |\n|---|\n| 1 |").split("\n")).toHaveLength(2);
        expect(toPlainText("Titel\n=====\nText").split("\n")).toHaveLength(2);
    });

    it("carries nothing over from one document to the next", () => {
        // Footnote numbers, the allowance of the reference links and the
        // patterns that are searched with are all kept per document.
        const markdown = "# A\n\n- b[^1] [c][r] &amp; <d>\n\n[^1]: e\n\n[r]: https://example.com";
        const expected = "A\n\n• b[1] c (https://example.com) & ‹d›\n\n\n[r]: https://example.com\n[1] e";

        expect(toPlainText(markdown)).toBe(expected);
        toPlainText("x[^9] [y][s] &lt;&#13;\u0001\n\n[^9]: z\n\n[s]: https://example.org");
        expect(toPlainText(markdown)).toBe(expected);

        const next = seededRandom(9);
        const documents = Array.from({ length: 200 }, () => randomEdit(next, randomMarkdown(next)));
        const alone = documents.map((document) => projectMarkdown(document));
        // In another order, each between two others.
        for (let index = documents.length - 1; index >= 0; index--) {
            expect(projectMarkdown(documents[index] ?? "")).toEqual(alone[index]);
        }
    }, LOOP_TIMEOUT_MS);

    it("does not capitalize by the reader's language", () => {
        // A Turkish locale would write "İ" for "i". The rule is fixed, so the
        // function that asks for the locale is not called at all.
        const byLocale = jest.spyOn(String.prototype, "toLocaleUpperCase");
        try {
            expect(toPlainText("# istanbul")).toBe("ISTANBUL");
            expect(toPlainText("Titel ı i\n===")).toBe("TITEL I I");
            for (const vector of projectionVectors) {
                projectMarkdown(vector.markdown);
            }
            expect(byLocale).not.toHaveBeenCalled();
        } finally {
            byLocale.mockRestore();
        }
    });

    it("writes a character that a level 1 heading spells as a reference in capitals too", () => {
        expect(toPlainText("# caf&#233;")).toBe("CAFÉ");
        expect(toPlainText("# caf&#xE9; &amp; mehr")).toBe("CAFÉ & MEHR");
        expect(toPlainText("caf&#233;\n===")).toBe("CAFÉ");
        // Longer than its letter, like the letter typed out.
        expect(toPlainText("# stra&#223;e")).toBe(toPlainText("# straße"));
        expect(toPlainText("# stra&#223;e")).toBe("STRASSE");
        // In the text of a link and in the words for an image, which are text of the heading.
        expect(toPlainText("# [caf&#233;](https://example.com/a)")).toBe("CAFÉ (https://example.com/a)");
        expect(toPlainText("# ![logo&#233;](x.png)")).toBe("[Bild: LOGOÉ]");
        // Characters without a capital stay what they are, a no-break space among them.
        expect(toPlainText("# a&nbsp;b &lt;c&gt; &#955;")).toBe("A\u00a0B ‹C› Λ");
    });

    it("leaves a reference as it is decoded where a heading has no capitals", () => {
        expect(toPlainText("## caf&#233;")).toBe("café");
        expect(toPlainText("caf&#233;\n---")).toBe("café");
        expect(toPlainText("caf&#233; &#223;")).toBe("café ß");
        // Code inside a level 1 heading is shown as typed, reference and all.
        expect(toPlainText("# `&#233;` b")).toBe("＆#233; B");
    });

    it("maps the capital of a reference to the reference as a whole", () => {
        const projection = projectMarkdown("# stra&#223;e");

        expect(projection.text).toBe("STRASSE");
        expect(projection.segments.find((segment) => segment.sourceFrom === 6)).toEqual({
            kind: "mark",
            plainFrom: 4,
            plainTo: 6,
            sourceFrom: 6,
            sourceTo: 12,
        });
        expectSoundMapping("# stra&#223;e &#233; caf&#xe9;", projectMarkdown("# stra&#223;e &#233; caf&#xe9;"));
    });

    it("treats a capital that is longer than its letter as a mark", () => {
        const projection = projectMarkdown("# Maß");

        expect(projection.text).toBe("MASS");
        expect(projection.segments.find((segment) => segment.sourceFrom === 4)).toEqual({
            kind: "mark",
            plainFrom: 2,
            plainTo: 4,
            sourceFrom: 4,
            sourceTo: 5,
        });
    });

    it("names the top-level blocks in source order, and what each is", () => {
        const markdown = "# Titel\n\nAbsatz\n\n- a\n- b\n\n1. c\n\n> d\n\n| e |\n|---|\n\n```\nf\n```";
        const blocks = projectMarkdown(markdown).blocks.map((block) => [block.name, markdown.slice(block.from, block.to)]);

        expect(blocks).toEqual([
            ["ATXHeading1", "# Titel"],
            ["Paragraph", "Absatz"],
            ["BulletList", "- a\n- b"],
            ["OrderedList", "1. c"],
            ["Blockquote", "> d"],
            ["Table", "| e |\n|---|"],
            ["FencedCode", "```\nf\n```"],
        ]);
    });

    it("says which of the quotes at the top level is a hint block", () => {
        const markdown = "> [!NOTE]\n> a\n\n> b\n\n- > [!TIP]\n  > c\n\n> [!NOTE](x)\n\n> [!warning] Titel\n> d\n\n> > [!NOTE]\n> > e";
        const blocks = projectMarkdown(markdown).blocks.map((block) => [block.name, block.hint, markdown.slice(block.from, block.to)]);

        expect(blocks).toEqual([
            ["Blockquote", true, "> [!NOTE]\n> a"],
            ["Blockquote", false, "> b"],
            // Inside a list: the block at the top is the list.
            ["BulletList", false, "- > [!TIP]\n  > c"],
            // A link with an address is a link.
            ["Blockquote", false, "> [!NOTE](x)"],
            ["Blockquote", true, "> [!warning] Titel\n> d"],
            // Inside a quote: the block at the top is the quote.
            ["Blockquote", false, "> > [!NOTE]\n> > e"],
        ]);
    });

    it("calls nothing a hint block that shows as a quote, on random documents", () => {
        // A quote starts with a bar where its first line shows at all. A hint
        // block is a quote to the parser, starts with its marker, and shows
        // the word for it there.
        const next = seededRandom(13);
        const seen = new Set<string>();
        for (let run = 0; run < 1000; run++) {
            const built = randomMarkdown(next);
            // With line feeds, which is the form the positions refer to.
            const markdown = canonicalMarkdown(next() < 0.5 ? built : randomEdit(next, built));
            const projection = projectMarkdown(markdown);
            for (const block of projection.blocks) {
                // "after": in front of the block may stand a footnote, whose
                // text ends in the list at the end.
                const start = plainOffsetAt(projection, block.from, "after");
                // An edit may put a bar into the Markdown. That one is text, not a sign.
                const sign = projection.segments[segmentIndexAt(projection, start)]?.kind === "mark";
                const bar = sign && projection.text.startsWith("│", start);
                const marker = /^>[ \t]*\[![A-Za-z]+\]/.test(markdown.slice(block.from));
                const word = /^[^\n│]+:/.test(projection.text.slice(start));
                if (block.hint ? block.name !== "Blockquote" || bar || !marker || !word : bar && block.name !== "Blockquote") {
                    throw new Error(`${JSON.stringify(markdown)}: ${JSON.stringify(block)}`);
                }
                seen.add(`${block.name}, ${String(block.hint)}, ${bar ? "bar" : "no bar"}`);
            }
        }
        expect([...seen]).toEqual(
            expect.arrayContaining(["Blockquote, true, no bar", "Blockquote, false, bar", "BulletList, false, no bar"]),
        );
        expect([...seen].filter((kind) => kind.includes("true"))).toEqual(["Blockquote, true, no bar"]);
    }, LOOP_TIMEOUT_MS);

    it("leaves the line of a list item in place whose footnote goes to the end", () => {
        expect(toPlainText("- [^1]: Note\n- zwei")).toBe("• \n• zwei\n[1] Note");
        expect(toPlainText("1. [^a]: Note\n2. zwei")).toBe("1. \n2. zwei\n[1] Note");
        // On a line of its own the definition takes the line with it, in a list or a quote too.
        expect(toPlainText("- Punkt[^1]\n\n  [^1]: Note")).toBe("• Punkt[1]\n\n[1] Note");
        expect(toPlainText("> Zitat[^1]\n>\n> [^1]: Note")).toBe("│ Zitat[1]\n│\n[1] Note");
    });

    it("writes the bar of a quote on every line of code that runs over a line break", () => {
        expect(toPlainText("> `a\n> b`")).toBe("│ a\n│ b");
        expect(toPlainText("> > `a\n> > b`")).toBe("│ │ a\n│ │ b");
    });

    it("says where the list of footnotes starts", () => {
        const projection = projectMarkdown("Satz[^1].\n\n[^1]: Note");
        expect(projection.text.slice(projection.footnotesFrom)).toBe("[1] Note");

        const without = projectMarkdown("Satz ohne Note.");
        expect(without.footnotesFrom).toBe(without.text.length);
    });

    it("separates the list of footnotes from text that does not end its line", () => {
        const projection = projectMarkdown("[^1]: Note\nText[^1]");

        expect(projection.text).toBe("Text[1]\n[1] Note");
        expect(projection.text.slice(projection.footnotesFrom)).toBe("\n[1] Note");
    });

    it("writes the bar of a quote once on the first line of code behind a list marker", () => {
        expect(toPlainText("- > ```\n  > code\n  > mehr\n  > ```")).toBe("• │     code\n  │     mehr");
        expect(toPlainText("1. > ```js\n   >code\n   > ```")).toBe("1. │     code");
        expect(toPlainText("- > > ```\n  > > code\n  > > ```")).toBe("• │ │     code");
        // A list inside a quote: the bar stands in front of the marker.
        expect(toPlainText("> - ```\n>   code\n>   ```")).toBe("│ •       code");
        // Code that starts with ">" is not a quote.
        expect(toPlainText("- ```\n  > kein Zitat\n  ```")).toBe("•       › kein Zitat");
        // Without a list marker the line of the fence goes as a whole.
        expect(toPlainText("> ```\n> code\n> ```")).toBe("│     code");
        expect(toPlainText("- > Text\n  > ```\n  > code\n  > ```")).toBe("• │ Text\n  │     code");
    });

    it("takes a line break between the brackets behind a link or an image for markup", () => {
        expect(toPlainText("[a](\nhttps://example.com) b")).toBe("a (https://example.com) b");
        expect(toPlainText('[a](https://example.com\n"Titel")\nzweite')).toBe("a (https://example.com)\nzweite");
        expect(toPlainText("Text ![alt](\nbild.png) mehr")).toBe("Text [Bild: alt] mehr");
    });

    it("shows all of a link's text and the address it points to, whatever stands in the text", () => {
        // The places a link can stand in: what is around it, in the Markdown and
        // in the plain text, and what a further line of it starts with. Without
        // that, the place is one line and takes no link that runs over two.
        const places: readonly (readonly [string, string, string, string, (readonly [string, string])?])[] = [
            ["", "", "", "", ["", ""]],
            ["Vor ", " nach.", "Vor ", " nach.", ["", ""]],
            ["> ", "", "│ ", "", ["> ", "│ "]],
            ["> [!NOTE]\n> ", "", "Hinweis: ", "", ["> ", "│ "]],
            ["- ", "", "• ", "", ["  ", "  "]],
            ["- [ ] ", "", "☐ ", ""],
            ["## ", "", "", ""],
            ["| ", " | b |\n|---|---|", "", "\tb"],
            ["Satz[^1].\n\n[^1]: ", "", "Satz[1].\n\n[1] ", ""],
        ];
        const next = seededRandom(31);
        const reached = { address: 0, once: 0, nowhere: 0, reference: 0, twoLines: 0 };

        for (let run = 0; run < 4000; run++) {
            const link = randomLink(next);
            const [before, behind, shownBefore, shownBehind, further] = places[Math.floor(next() * places.length)] ?? ["", "", "", ""];
            if (link.markdown.includes("\n") && further === undefined) {
                continue;
            }
            const byReference = link.markdown.endsWith("[r]");
            // In front of the link, so that the footnote's list stays the end of the text.
            const definition = byReference ? `${LINK_DEFINITION}\n\n` : "";
            const markdown = definition + before + link.markdown.replace(/\n/g, `\n${further?.[0] ?? ""}`) + behind;
            const plainText = definition + shownBefore + link.shown.replace(/\n/g, `\n${further?.[1] ?? ""}`) + shownBehind;

            const projection = projectMarkdown(markdown);

            // With the Markdown next to it, so that a failure names its case.
            expect({ markdown, plainText: projection.text }).toEqual({ markdown, plainText });
            expectSoundMapping(markdown, projection);
            const at = markdown.length - behind.length - link.markdown.replace(/\n/g, `\n${further?.[0] ?? ""}`).length;
            const known = projection.links.find((candidate) => candidate.from === at);
            expect({ markdown, link: known && [known.target, projection.text.slice(known.plainFrom, known.plainTo)] }).toEqual({
                markdown,
                link: link.address === "" ? undefined : [link.address, link.shown.replace(/\n/g, `\n${further?.[1] ?? ""}`)],
            });
            expect(known === undefined || (known.shown === "text") === link.shownOnce).toBe(true);

            reached.address += /www\.|@|https:/.test(link.markdown.slice(0, link.markdown.lastIndexOf("]"))) ? 1 : 0;
            reached.once += link.shownOnce ? 1 : 0;
            reached.nowhere += link.address === "" ? 1 : 0;
            reached.reference += byReference ? 1 : 0;
            reached.twoLines += link.shown.includes("\n") ? 1 : 0;
        }
        // The run is only worth something if it comes by every kind of link.
        expect(reached.address).toBeGreaterThan(1000);
        expect(Math.min(reached.once, reached.nowhere, reached.reference, reached.twoLines)).toBeGreaterThan(50);
    }, LOOP_TIMEOUT_MS);

    it("lists the links that have an address, with what the plain text shows of them", () => {
        const markdown = [
            "[Text](https://example.com/a) [**www.example.com**](https://www.example.com/) [](<https://example.com/b c>)",
            "<name@example.com> [Text][r] [Text]() [Text][fehlt] https://example.com/nackt ![Bild](https://example.com/bild)",
            "[r]: https://example.com/r",
            "Note[^1]\n\n[^1]: [example.org](https://example.org)",
        ].join("\n\n");
        const { links, text } = projectMarkdown(markdown);

        expect(links.map((link) => [link.shown, link.target, text.slice(link.plainFrom, link.plainTo)])).toEqual([
            ["both", "https://example.com/a", "Text (https://example.com/a)"],
            ["text", "https://www.example.com/", "www.example.com"],
            ["address", "https://example.com/b c", "https://example.com/b c"],
            ["address", "name@example.com", "name@example.com"],
            ["both", "https://example.com/r", "Text (https://example.com/r)"],
            ["text", "https://example.org", "example.org"],
        ]);
        expect(links.map((link) => markdown.slice(link.from, link.to))).toEqual([
            "[Text](https://example.com/a)",
            "[**www.example.com**](https://www.example.com/)",
            "[](<https://example.com/b c>)",
            "<name@example.com>",
            "[Text][r]",
            "[example.org](https://example.org)",
        ]);
    });

    it("does not take a text with a footnote in it for the address", () => {
        expect(toPlainText("[example.com/[^1]](https://example.com/[^1])\n\n[^1]: Note")).toBe(
            "example.com/[1] (https://example.com/[^1])\n\n[1] Note",
        );
    });

    it("accounts for every character on random documents, and hides no text in a mark", () => {
        const next = seededRandom(1);
        for (let run = 0; run < 1500; run++) {
            // Half of them as they are built, half with something done to them.
            const built = randomMarkdown(next);
            const markdown = next() < 0.5 ? built : randomEdit(next, built);

            expectSoundMapping(markdown, projectMarkdown(markdown));
        }
    }, LOOP_TIMEOUT_MS);

    it("has a plain text for any input, however broken", () => {
        for (const markdown of ["***", "[", "](", "![", "```", "> ", "- ", "|", "[^", "==", "\\", "&", "<", "#", "1."]) {
            expect(() => projectMarkdown(markdown)).not.toThrow();
            expectSoundMapping(markdown, projectMarkdown(markdown));
        }
    });

    it("leaves a character reference alone whose name every object answers to", () => {
        // "constructor" is no character, though a table kept as a plain object
        // would have something to say about it.
        const markdown = "A &constructor; &toString; &__proto__; &hasOwnProperty; B";

        expect(toPlainText(markdown)).toBe("A ＆constructor; ＆toString; ＆__proto__; ＆hasOwnProperty; B");
        expect(toPlainText("> [!toString]\n> Text")).toBe("Hinweis: Text");
    });

    it("follows nesting only so deep, and leaves what lies deeper as typed", () => {
        // Five thousand quotes inside one another: nobody writes that, and
        // following it all the way down would use up the call stack.
        const markdown = `${"> ".repeat(5000)}x`;
        const projection = projectMarkdown(markdown);

        expect(projection.text).toBe(`${"│ ".repeat(199)}${"› ".repeat(4801)}x`);
        expectSoundMapping(markdown, projection);

        const lists = `${"- ".repeat(3000)}x`;
        expectSoundMapping(lists, projectMarkdown(lists));
    });

    it("lets reference links add only so much to the plain text", () => {
        // One definition can be referred to any number of times. Without a
        // limit, a short document could have a plain text of any size.
        const address = `https://example.com/${"a".repeat(60_000)}`;
        const markdown = `[eins][r] [zwei][r] [drei][r]\n\n[r]: ${address}`;
        const projection = projectMarkdown(markdown);

        expect(projection.text).toBe(`eins (${address}) [zwei][r] [drei][r]\n\n[r]: ${address}`);
        expectSoundMapping(markdown, projection);
    });

    it("gives a longer document more room for the addresses of its reference links", () => {
        const address = `https://example.com/${"a".repeat(60_000)}`;
        const markdown = `[eins][r] [zwei][r] [drei][r]\n\n[r]: ${address}\n\n${"Text. ".repeat(20_000)}`;

        expect(toPlainText(markdown).startsWith(`eins (${address}) zwei (${address}) [drei][r]\n\n`)).toBe(true);
    });
});

describe("canonicalPlainText", () => {
    it("brings line ends and angle brackets into the form the projection produces", () => {
        expect(canonicalPlainText("a\r\nb\rc < d > e")).toBe("a\nb\nc ‹ d › e");
    });

    it("takes the ampersand from whatever looks like a character reference", () => {
        expect(canonicalPlainText("&nbsp; &#12; &#x1F; &#X1f; &copy; &a_1;")).toBe(
            "＆nbsp; ＆#12; ＆#x1F; ＆#X1f; ＆copy; ＆a_1;",
        );
        expect(canonicalPlainText("&amp;amp;")).toBe("＆amp;amp;");
        expect(canonicalPlainText("&&amp;&")).toBe("&＆amp;&");
    });

    it("leaves an ampersand that starts no reference", () => {
        const text = "Tom & Jerry, AT&T, a&b, &; &#; &#x; &#12 ; & nbsp; &ä;";
        expect(canonicalPlainText(text)).toBe(text);
    });

    it("writes U+FFFD for what XML does not allow, and keeps tab, line feed and the no-break spaces", () => {
        expect(canonicalPlainText("a\u0000b\u0008c\u000bd\u000ce\u000ef\u001fg\ufffeh\uffffi")).toBe(
            "a\ufffdb\ufffdc\ufffdd\ufffde\ufffdf\ufffdg\ufffdh\ufffdi",
        );
        expect(canonicalPlainText("a\tb\nc\u00a0d\u202fe\u007ff\ufffd")).toBe("a\tb\nc\u00a0d\u202fe\u007ff\ufffd");
        expect(canonicalPlainText("x\ud83dy\ude00z \ud83d\ude00")).toBe("x\ufffdy\ufffdz \ud83d\ude00");
    });

    it("leaves a projected text as it is", () => {
        for (const vector of projectionVectors) {
            expect(canonicalPlainText(vector.plainText)).toBe(vector.plainText);
        }
    });

    it("changes nothing the second time, on random texts", () => {
        const next = seededRandom(10);
        for (let run = 0; run < 1000; run++) {
            const once = canonicalPlainText(randomEdit(next, randomMarkdown(next)));

            expect(once).not.toMatch(NEVER_IN_PLAIN_TEXT);
            expect(once).not.toMatch(LONE_SURROGATE);
            expect(canonicalPlainText(once)).toBe(once);
        }
    }, LOOP_TIMEOUT_MS);
});

describe("columnNeedsRewrite", () => {
    it("does not ask for a column to be written back for its line ends", () => {
        expect(columnNeedsRewrite("a\r\nb\r\n")).toBe(false);
        expect(columnNeedsRewrite("a\rb")).toBe(false);
        expect(columnNeedsRewrite("TITEL\r\n\r\n• a ‹b› ＆amp; \ufffd")).toBe(false);
        expect(columnNeedsRewrite("")).toBe(false);
    });

    it("asks for it when the canonical text says something else than the column", () => {
        expect(columnNeedsRewrite("a <b>")).toBe(true);
        expect(columnNeedsRewrite("a &nbsp; b")).toBe(true);
        expect(columnNeedsRewrite("a\u0001b")).toBe(true);
        expect(columnNeedsRewrite("a\r\n<b>")).toBe(true);
    });

    it("never asks for the plain text of a document, as Dataverse returns it", () => {
        for (const vector of projectionVectors) {
            expect(columnNeedsRewrite(vector.plainText.replace(/\n/g, "\r\n"))).toBe(false);
        }
    });
});

describe("canonicalMarkdown", () => {
    it("changes the line ends and nothing else", () => {
        expect(canonicalMarkdown("# a\r\n\r\n<b> &amp;\rc\u0001")).toBe("# a\n\n<b> &amp;\nc\u0001");
        expect(canonicalMarkdown("a\r\r\nb")).toBe("a\n\nb");
    });
});

describe("the limit on length", () => {
    it("is ten thousand UTF-16 units, and counts the limit itself as short enough", () => {
        expect(MAX_TEXT_LENGTH).toBe(10_000);
        expect(withinLengthLimit("x".repeat(10_000))).toBe(true);
        expect(withinLengthLimit("x".repeat(10_001))).toBe(false);
        // Units, not characters: this emoji is two.
        expect(withinLengthLimit("😀".repeat(5_000))).toBe(true);
        expect(withinLengthLimit("😀".repeat(5_001))).toBe(false);
    });

    it("can be set by the caller", () => {
        expect(withinLengthLimit("abc", 3)).toBe(true);
        expect(withinLengthLimit("abcd", 3)).toBe(false);
    });

    it("counts a line end as one, however it is written", () => {
        // 14,985 units as a column returns it, 9,995 with line feeds.
        const text = `${"a\r\n".repeat(4_990)}${"x".repeat(15)}`;
        expect(text).toHaveLength(14_985);
        expect(canonicalMarkdown(text)).toHaveLength(9_995);
        expect(withinLengthLimit(text)).toBe(true);
        expect(readMarkdown(text).failure).toBeNull();

        // Exactly the limit, and one more.
        expect(withinLengthLimit("a\r\n".repeat(5_000))).toBe(true);
        expect(readMarkdown("a\r\n".repeat(5_000)).failure).toBeNull();
        expect(withinLengthLimit(`${"a\r\n".repeat(5_000)}x`)).toBe(false);
        expect(readMarkdown(`${"a\r\n".repeat(5_000)}x`)).toEqual({ projection: null, failure: "too-long" });

        // Nothing but line ends: twice the limit as it is written.
        expect(withinLengthLimit("\r\n".repeat(10_000))).toBe(true);
        expect(withinLengthLimit("\r\n".repeat(10_001))).toBe(false);
        // A carriage return on its own is a line end too, and counts as one.
        expect(withinLengthLimit("a\r\r\nb", 4)).toBe(true);
        expect(withinLengthLimit("a\r\r\nb", 3)).toBe(false);
        expect(withinLengthLimit("\r\r\r\r", 3)).toBe(false);
    });

    it("counts what the canonical form of a text counts, Markdown or plain text, on random texts", () => {
        const next = seededRandom(14);
        const pieces = ["a", "\r\n", "\r", "\n", "<", "&amp;", "😀", "\u0001", "é"];
        const answers = new Set<boolean>();
        for (let run = 0; run < 3000; run++) {
            let text = "";
            for (let index = Math.floor(next() * 12); index > 0; index--) {
                text += pieces[Math.floor(next() * pieces.length)] ?? "";
            }
            for (let maxLength = 0; maxLength <= text.length + 1; maxLength++) {
                const within = withinLengthLimit(text, maxLength);
                if (
                    within !== canonicalMarkdown(text).length <= maxLength ||
                    within !== canonicalPlainText(text).length <= maxLength
                ) {
                    throw new Error(`${JSON.stringify(text)} with a limit of ${maxLength}`);
                }
                answers.add(within);
            }
        }
        expect(answers.size).toBe(2);
    }, LOOP_TIMEOUT_MS);
});

describe("the version of the rules", () => {
    it("is a whole number that only goes up", () => {
        // Raise it with every change that gives the same Markdown another
        // plain text, and change this line with it.
        expect(PLAIN_TEXT_RULES_VERSION).toBe(1);
    });
});

describe("readMarkdown", () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it("counts the length with line feeds, and gives positions in the Markdown with line feeds", () => {
        // Six units as a column returns it, four as the editor holds it.
        expect(readMarkdown("a\r\n\r\nb", 4).projection?.text).toBe("a\n\nb");
        expect(readMarkdown("a\r\n\r\nbc", 4)).toEqual({ projection: null, failure: "too-long" });

        const markdown = "**a**\r\n\r\n| b |\r\n|---|\r\n| c |";
        const { projection } = readMarkdown(markdown);
        expect(projection).toEqual(projectMarkdown("**a**\n\n| b |\n|---|\n| c |"));
        expect(projection?.text).toBe("a\n\nb\nc");
        expect(projection?.blocks).toEqual([
            { from: 0, to: 5, name: "Paragraph", hint: false },
            // Twenty-four units long with line feeds, twenty-eight as it was given.
            { from: 7, to: 24, name: "Table", hint: false },
        ]);
    });

    it("gives no projection when the plain text is longer than the limit, though the Markdown is not", () => {
        // An image shows as more text than it takes to write: nine characters for seven.
        expect(readMarkdown("![a](x)", 9).projection?.text).toBe("[Bild: a]");
        expect(readMarkdown("![a](x)", 8)).toEqual({ projection: null, failure: "too-long" });

        // Code is indented: 6,007 characters of Markdown, 17,999 of plain text.
        const markdown = `\`\`\`\n${"a\n".repeat(3_000)}\`\`\``;
        expect(markdown).toHaveLength(6_007);
        expect(projectMarkdown(markdown).text).toHaveLength(17_999);
        expect(readMarkdown(markdown)).toEqual({ projection: null, failure: "too-long" });
        expect(readMarkdown(markdown, 17_998)).toEqual({ projection: null, failure: "too-long" });
        expect(readMarkdown(markdown, 17_999).projection).toEqual(projectMarkdown(markdown));
    });

    it("gives every document a projection whose two texts are within the limit, and no other", () => {
        const next = seededRandom(15);
        const failures = new Set<string>();
        for (let run = 0; run < 1000; run++) {
            const markdown = randomEdit(next, randomMarkdown(next));
            const text = toPlainText(markdown);
            const longer = Math.max(canonicalMarkdown(markdown).length, text.length);
            for (const maxLength of [longer - 1, longer]) {
                const reading = readMarkdown(markdown, maxLength);
                if ((reading.projection?.text ?? null) !== (maxLength === longer ? text : null)) {
                    throw new Error(`${JSON.stringify(markdown)} with a limit of ${maxLength}`);
                }
                failures.add(`${String(reading.failure)}, ${text.length > markdown.length ? "text" : "Markdown"} longer`);
            }
        }
        expect([...failures].sort()).toEqual(["null, Markdown longer", "null, text longer", "too-long, Markdown longer", "too-long, text longer"]);
    }, LOOP_TIMEOUT_MS);

    it("gives the projection of a document", () => {
        const reading = readMarkdown("# Titel\n\n**fett**");

        expect(reading.failure).toBeNull();
        expect(reading.projection).toEqual(projectMarkdown("# Titel\n\n**fett**"));
    });

    it("does not look at a text that is longer than the limit", () => {
        const parse = jest.spyOn(markdownParser, "parse");

        expect(readMarkdown("x".repeat(MAX_TEXT_LENGTH + 1))).toEqual({ projection: null, failure: "too-long" });
        expect(readMarkdown("abcd", 3)).toEqual({ projection: null, failure: "too-long" });
        expect(parse).not.toHaveBeenCalled();

        expect(readMarkdown("x".repeat(MAX_TEXT_LENGTH)).failure).toBeNull();
        expect(readMarkdown("abc", 3).projection?.text).toBe("abc");
        expect(parse).toHaveBeenCalledTimes(2);
    });

    it("answers a document that nests deeper than the call stack allows", () => {
        // Emphasis inside emphasis, a hundred thousand deep. The parser gives up
        // on it with the error the engine has for a used-up stack.
        const markdown = `${"*".repeat(100_000)}a${"*".repeat(100_000)}`;

        expect(() => projectMarkdown(markdown)).toThrow(RangeError);
        expect(readMarkdown(markdown, markdown.length)).toEqual({ projection: null, failure: "unreadable" });
    });

    it("knows the error of every engine for a used-up stack", () => {
        const gecko = new Error("too much recursion");
        gecko.name = "InternalError";
        for (const error of [new RangeError("Maximum call stack size exceeded"), gecko]) {
            jest.spyOn(markdownParser, "parse").mockImplementationOnce(() => {
                throw error;
            });
            expect(readMarkdown("Text")).toEqual({ projection: null, failure: "unreadable" });
        }
    });

    it("does not take an error in the code for a document it cannot read", () => {
        for (const error of [new TypeError("x is not a function"), new RangeError("Invalid array length"), new Error("anything")]) {
            jest.spyOn(markdownParser, "parse").mockImplementationOnce(() => {
                throw error;
            });
            expect(() => readMarkdown("Text")).toThrow(error);
        }
    });
});

describe("sourceOffsetAt", () => {
    // "Das ist **fett**." -> "Das ist fett."
    const bold = projectMarkdown("Das ist **fett**.");

    it("is exact inside copied text", () => {
        expect(sourceOffsetAt(bold, 3, "before")).toBe(3);
        expect(sourceOffsetAt(bold, 3, "after")).toBe(3);
        expect(sourceOffsetAt(bold, 10, "before")).toBe(12);
        expect(sourceOffsetAt(bold, 10, "after")).toBe(12);
    });

    it("answers a seam with the position in front of the markup or behind it", () => {
        // Between "ist " and "fett": in front of the asterisks, or behind them.
        expect(sourceOffsetAt(bold, 8, "before")).toBe(8);
        expect(sourceOffsetAt(bold, 8, "after")).toBe(10);
        // Between "fett" and ".".
        expect(sourceOffsetAt(bold, 12, "before")).toBe(14);
        expect(sourceOffsetAt(bold, 12, "after")).toBe(16);
    });

    it("answers a position inside a mark with the mark's start or end", () => {
        // "> [!NOTE]\n> Text" -> "Hinweis: Text"; offset 3 is inside "Hinweis:".
        const hint = projectMarkdown("> [!NOTE]\n> Text");

        expect(sourceOffsetAt(hint, 3, "before")).toBe(0);
        expect(sourceOffsetAt(hint, 3, "after")).toBe(9);
    });

    it("covers the start and the end of the text", () => {
        const heading = projectMarkdown("# Titel #");

        expect(sourceOffsetAt(heading, 0, "before")).toBe(0);
        expect(sourceOffsetAt(heading, 0, "after")).toBe(2);
        expect(sourceOffsetAt(heading, 5, "before")).toBe(7);
        expect(sourceOffsetAt(heading, 5, "after")).toBe(9);
    });

    it("takes a position outside the text as its nearest end", () => {
        expect(sourceOffsetAt(bold, -5, "before")).toBe(0);
        expect(sourceOffsetAt(bold, 999, "after")).toBe(17);
    });

    it("finds the text of a footnote where its definition stands", () => {
        const markdown = "Oben[^1].\n\n[^1]: Die Note\n\nUnten.";
        const projection = projectMarkdown(markdown);
        const inNote = projection.text.indexOf("Note");

        expect(markdown.slice(sourceOffsetAt(projection, inNote, "after"))).toMatch(/^Note\n\nUnten\.$/);
    });

    it("answers zero for an empty document", () => {
        const empty = projectMarkdown("");
        expect(sourceOffsetAt(empty, 0, "before")).toBe(0);
        expect(sourceOffsetAt(empty, 0, "after")).toBe(0);
    });

    it("gives what going through all segments gives, on random documents", () => {
        // The position is found by bisection. This is the same question,
        // answered the slow way.
        const scan = (projection: PlainTextProjection, plainOffset: number, bias: OffsetBias): number => {
            const { segments, text } = projection;
            const offset = Math.min(Math.max(plainOffset, 0), text.length);
            let left: number | undefined;
            let right: number | undefined;
            for (const segment of segments) {
                if (segment.plainFrom < offset && offset < segment.plainTo) {
                    if (segment.kind === "text") {
                        return segment.sourceFrom + (offset - segment.plainFrom);
                    }
                    return bias === "before" ? segment.sourceFrom : segment.sourceTo;
                }
                if (segment.plainFrom < offset && segment.plainTo === offset) {
                    left = segment.sourceTo;
                }
                if (right === undefined && segment.plainFrom === offset && segment.plainTo > offset) {
                    right = segment.sourceFrom;
                }
            }
            return bias === "before"
                ? (left ?? segments[0]?.sourceFrom ?? 0)
                : (right ?? segments[segments.length - 1]?.sourceTo ?? 0);
        };

        const next = seededRandom(6);
        for (let run = 0; run < 400; run++) {
            const markdown = randomEdit(next, randomMarkdown(next));
            const projection = projectMarkdown(markdown);
            for (let offset = -1; offset <= projection.text.length + 1; offset++) {
                for (const bias of ["before", "after"] as const) {
                    if (sourceOffsetAt(projection, offset, bias) !== scan(projection, offset, bias)) {
                        throw new Error(`differs at ${offset}, ${bias}: ${JSON.stringify(markdown)}`);
                    }
                }
            }
        }
    }, LOOP_TIMEOUT_MS);
});

describe("segmentIndexAt", () => {
    // Five segments: "Das ist " | ** | "fett" | ** | "."
    const bold = projectMarkdown("Das ist **fett**.");

    it("names the segment a position lies in", () => {
        expect(segmentIndexAt(bold, 3)).toBe(0);
        expect(segmentIndexAt(bold, 10)).toBe(2);
    });

    it("names the segment that starts at a seam, passing over marks that show nothing", () => {
        expect(segmentIndexAt(bold, 0)).toBe(0);
        expect(segmentIndexAt(bold, 8)).toBe(2);
        expect(segmentIndexAt(bold, 12)).toBe(4);
    });

    it("answers the end of the text with the number of segments", () => {
        expect(bold.segments).toHaveLength(5);
        expect(segmentIndexAt(bold, 13)).toBe(5);
        expect(segmentIndexAt(projectMarkdown(""), 0)).toBe(0);
    });
});

describe("plainOffsetAt", () => {
    const bold = projectMarkdown("Das ist **fett**.");

    it("is exact inside copied text", () => {
        expect(plainOffsetAt(bold, 3, "before")).toBe(3);
        expect(plainOffsetAt(bold, 12, "after")).toBe(10);
    });

    it("answers a position inside hidden markup with the place it is hidden at", () => {
        // Offset 9 is between the two opening asterisks.
        expect(plainOffsetAt(bold, 9, "before")).toBe(8);
        expect(plainOffsetAt(bold, 9, "after")).toBe(8);
    });

    it("answers a position inside markup that shows a sign with the sign's start or end", () => {
        // "- [ ] offen" -> "☐ offen"; offset 3 is inside "- [ ]".
        const task = projectMarkdown("- [ ] offen");

        expect(plainOffsetAt(task, 3, "before")).toBe(0);
        expect(plainOffsetAt(task, 3, "after")).toBe(1);
    });

    it("covers the start and the end of the Markdown", () => {
        expect(plainOffsetAt(bold, 0, "before")).toBe(0);
        expect(plainOffsetAt(bold, 17, "after")).toBe(13);
    });

    it("is the inverse of sourceOffsetAt inside copied text, on random documents", () => {
        const next = seededRandom(7);
        for (let run = 0; run < 300; run++) {
            const projection = projectMarkdown(randomMarkdown(next));
            for (const segment of projection.segments) {
                if (segment.kind !== "text" || segment.plainTo - segment.plainFrom < 2) {
                    continue;
                }
                const inside = segment.plainFrom + 1;
                const source = sourceOffsetAt(projection, inside, "before");

                expect(source).toBe(segment.sourceFrom + 1);
                expect(plainOffsetAt(projection, source, "before")).toBe(inside);
                expect(plainOffsetAt(projection, source, "after")).toBe(inside);
            }
        }
    }, LOOP_TIMEOUT_MS);
});
