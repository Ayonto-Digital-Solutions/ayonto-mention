import { parser as commonMark } from "@lezer/markdown";

import {
    CHARACTER_REFERENCE_BODY,
    PUNCTUATION,
    isCharacterReference,
    isFootnoteReference,
    markdownExtensions,
    markdownParser,
    startsWithCharacterReference,
} from "../src/domain/markdownSyntax";

/** Every node of the syntax tree as "Name:text", in document order. */
function nodes(markdown: string): string[] {
    const found: string[] = [];
    markdownParser.parse(markdown).iterate({
        enter(node) {
            found.push(`${node.name}:${markdown.slice(node.from, node.to)}`);
        },
    });
    return found;
}

/** The text of every node with the given name. */
function textsOf(markdown: string, name: string): string[] {
    return nodes(markdown)
        .filter((node) => node.startsWith(`${name}:`))
        .map((node) => node.slice(name.length + 1));
}

describe("footnotes", () => {
    it("reads a reference in running text", () => {
        expect(textsOf("Ein Satz[^1] und mehr.", "FootnoteReference")).toEqual(["[^1]"]);
    });

    it("reads a definition with its label and its text", () => {
        const markdown = "[^note]: Die *Anmerkung*.";

        expect(textsOf(markdown, "FootnoteDefinition")).toEqual([markdown]);
        expect(textsOf(markdown, "FootnoteLabel")).toEqual(["[^note]:"]);
        expect(textsOf(markdown, "Emphasis")).toEqual(["*Anmerkung*"]);
    });

    it("does not read a definition as a link reference definition", () => {
        // "[^1]: x" is also valid as a link reference named "^1".
        expect(textsOf("[^1]: https://example.com", "LinkReference")).toEqual([]);
        expect(textsOf("[^1]: https://example.com", "FootnoteDefinition")).toHaveLength(1);
    });

    it("still reads an ordinary link reference definition", () => {
        expect(textsOf("[doku]: https://example.com", "LinkReference")).toHaveLength(1);
        expect(textsOf("[doku]: https://example.com", "FootnoteDefinition")).toEqual([]);
    });

    it("ends a definition at the end of its line", () => {
        const markdown = "[^1]: Erste Zeile\nZweite Zeile";

        expect(textsOf(markdown, "FootnoteDefinition")).toEqual(["[^1]: Erste Zeile"]);
        expect(textsOf(markdown, "Paragraph")).toEqual(["Zweite Zeile"]);
    });

    it("lets a definition follow a paragraph without a blank line", () => {
        const markdown = "Ein Satz[^1].\n[^1]: Die Anmerkung.";

        expect(textsOf(markdown, "Paragraph")).toEqual(["Ein Satz[^1]."]);
        expect(textsOf(markdown, "FootnoteDefinition")).toEqual(["[^1]: Die Anmerkung."]);
    });

    it("reads several definitions on consecutive lines", () => {
        expect(textsOf("[^a]: A\n[^b]: B", "FootnoteDefinition")).toEqual(["[^a]: A", "[^b]: B"]);
    });

    it("takes no label with a blank or a bracket in it", () => {
        expect(textsOf("Text[^a b] und [^a[b]", "FootnoteReference")).toEqual([]);
        expect(textsOf("[^a b]: Text", "FootnoteDefinition")).toEqual([]);
    });

    it("takes no empty label", () => {
        expect(textsOf("Text[^] hier", "FootnoteReference")).toEqual([]);
    });

    it("reads no footnote inside code", () => {
        expect(textsOf("`[^1]`", "FootnoteReference")).toEqual([]);
        expect(textsOf("```\n[^1]: Text\n```", "FootnoteDefinition")).toEqual([]);
        expect(textsOf("    [^1]: Text", "FootnoteDefinition")).toEqual([]);
    });

    it("reads a reference inside other formatting", () => {
        expect(textsOf("**fett[^1]**", "FootnoteReference")).toEqual(["[^1]"]);
    });
});

describe("highlighting", () => {
    it("reads text between two pairs of equals signs", () => {
        expect(textsOf("Das ist ==wichtig== hier.", "Highlight")).toEqual(["==wichtig=="]);
        expect(textsOf("Das ist ==wichtig== hier.", "HighlightMark")).toEqual(["==", "=="]);
    });

    it("reads several words and formatting inside", () => {
        expect(textsOf("==zwei **fette** Wörter==", "Highlight")).toEqual(["==zwei **fette** Wörter=="]);
        expect(textsOf("==zwei **fette** Wörter==", "StrongEmphasis")).toEqual(["**fette**"]);
    });

    it("can stand inside other formatting", () => {
        expect(textsOf("**fett und ==markiert==**", "Highlight")).toEqual(["==markiert=="]);
    });

    it("leaves a comparison alone", () => {
        expect(textsOf("wenn a == b und c == d", "Highlight")).toEqual([]);
    });

    it("opens and closes only where the signs lean on the text between them", () => {
        expect(textsOf("a == b== c", "Highlight")).toEqual([]);
        expect(textsOf("a ==b == c", "Highlight")).toEqual([]);
        expect(textsOf("wort==(x)==", "Highlight")).toEqual([]);
        expect(textsOf("==(x)==wort", "Highlight")).toEqual([]);
        expect(textsOf("(==x==)", "Highlight")).toEqual(["==x=="]);
    });

    it("leaves a single pair alone", () => {
        expect(textsOf("==offen und nie geschlossen", "Highlight")).toEqual([]);
    });

    it("leaves single signs and longer rows alone", () => {
        expect(textsOf("a =b= c", "Highlight")).toEqual([]);
        expect(textsOf("===x===", "Highlight")).toEqual([]);
        expect(textsOf("==========", "Highlight")).toEqual([]);
    });

    it("does not turn the underline of a heading into markup", () => {
        expect(textsOf("Titel\n=====", "Highlight")).toEqual([]);
        expect(textsOf("Titel\n=====", "SetextHeading1")).toHaveLength(1);
    });

    it("reads no highlighting inside code", () => {
        expect(textsOf("`==x==`", "Highlight")).toEqual([]);
    });
});

describe("the Markdown the parser understands", () => {
    it("includes GFM tables", () => {
        expect(textsOf("| a | b |\n|---|---|\n| 1 | 2 |", "TableCell")).toEqual(["a", "b", "1", "2"]);
    });

    it("includes strikethrough", () => {
        expect(textsOf("~~weg~~", "Strikethrough")).toEqual(["~~weg~~"]);
    });

    it("includes task lists", () => {
        expect(textsOf("- [ ] offen\n- [x] fertig", "TaskMarker")).toEqual(["[ ]", "[x]"]);
    });

    it("includes bare addresses", () => {
        expect(textsOf("Siehe https://example.com/pfad dort.", "URL")).toEqual(["https://example.com/pfad"]);
    });

    it("reads a hint block as a block quote, which is what it is", () => {
        expect(textsOf("> [!NOTE]\n> Text", "Blockquote")).toHaveLength(1);
    });

    it("gives every character of every input a place in the tree", () => {
        for (const markdown of ["", "\n", "# a\n\n- b\n\n> c[^1]\n\n[^1]: d ==e==", "```\nunclosed"]) {
            const tree = markdownParser.parse(markdown);
            expect(tree.length).toBe(markdown.length);
        }
    });
});

describe("markdownExtensions", () => {
    it("is all that the parser adds to CommonMark", () => {
        const fromList = commonMark.configure(markdownExtensions);
        const markdown =
            "# T\n\n| a | b |\n|---|---|\n| ~~c~~ | ==d== |\n\n- [ ] e[^1] www.example.com\n\n[^1]: f\n\nH~2~O x^2^ :smile:";
        const names = (parser: typeof markdownParser): string[] => {
            const found: string[] = [];
            parser.parse(markdown).iterate({
                enter(node) {
                    found.push(`${node.name}:${node.from}-${node.to}`);
                },
            });
            return found;
        };

        expect(names(fromList)).toEqual(names(markdownParser));
    });

    it("holds tables, tasks, strikethrough, autolinks, footnotes and highlighting", () => {
        const markdown = "| a |\n|---|\n\n- [ ] ~~b~~ ==c== www.example.com d[^1]\n\n[^1]: e";
        for (const name of ["Table", "Task", "Strikethrough", "Highlight", "URL", "FootnoteReference", "FootnoteDefinition"]) {
            expect(textsOf(markdown, name)).not.toEqual([]);
        }
    });

    it("leaves out subscript, superscript and emoji names", () => {
        // An editor that had them would format what the plain text shows as typed.
        const found = nodes("H~2~O und x^2^ und :smile:").map((node) => node.split(":")[0]);

        expect(found).toEqual(["Document", "Paragraph"]);
    });
});

describe("isFootnoteReference", () => {
    it("holds for a reference and nothing else", () => {
        expect(isFootnoteReference("[^1]")).toBe(true);
        expect(isFootnoteReference("[^note-2]")).toBe(true);
        expect(isFootnoteReference("[^1]:")).toBe(false);
        expect(isFootnoteReference("[^1] ")).toBe(false);
        expect(isFootnoteReference("x[^1]")).toBe(false);
        expect(isFootnoteReference("[^a b]")).toBe(false);
        expect(isFootnoteReference("[1]")).toBe(false);
    });
});

describe("character references", () => {
    const REFERENCES = ["&amp;", "&nbsp;", "&unbekannt;", "&a_1;", "&1;", "&#65;", "&#0;", "&#x1F;", "&#X1f;", "&#xABCDEF;"];
    const OTHERS = ["&", "&;", "& amp;", "&amp", "&#;", "&#x;", "&#xg;", "&#1a;", "&a-b;", "&ä;", "&a b;", "&&amp;"];

    it("knows a piece of Markdown that is one and nothing else", () => {
        for (const reference of REFERENCES) {
            expect(isCharacterReference(reference)).toBe(true);
            expect(isCharacterReference(`${reference} `)).toBe(false);
            expect(isCharacterReference(`a${reference}`)).toBe(false);
            expect(isCharacterReference(`${reference}\n`)).toBe(false);
        }
        for (const other of OTHERS) {
            expect(isCharacterReference(other)).toBe(false);
        }
    });

    it("knows a text that starts with one", () => {
        for (const reference of REFERENCES) {
            expect(startsWithCharacterReference(reference)).toBe(true);
            expect(startsWithCharacterReference(`${reference} und mehr`)).toBe(true);
            expect(startsWithCharacterReference(` ${reference}`)).toBe(false);
        }
        for (const other of OTHERS) {
            expect(startsWithCharacterReference(other)).toBe(false);
        }
    });

    it("has the shape the parser reads as one", () => {
        for (const text of [...REFERENCES, ...OTHERS]) {
            const read = textsOf(`a ${text} b`, "Entity");
            expect(read).toEqual(isCharacterReference(text) ? [text] : read.filter((entity) => entity !== text));
        }
        expect(new RegExp(`^${CHARACTER_REFERENCE_BODY}$`).test("#x1F")).toBe(true);
    });

    it("has no limit on length, where the parser reads thirty characters behind the ampersand", () => {
        const short = `&${"a".repeat(29)};`;
        const long = `&${"a".repeat(30)};`;

        expect(textsOf(short, "Entity")).toEqual([short]);
        expect(textsOf(long, "Entity")).toEqual([]);
        expect(isCharacterReference(long)).toBe(true);
    });
});

describe("PUNCTUATION", () => {
    it("is what Markdown's emphasis rules count as punctuation: marks and symbols, of any script", () => {
        for (const char of ["*", ".", "€", "„", "•", "＆", "+"]) {
            expect(PUNCTUATION.test(char)).toBe(true);
        }
        for (const char of ["a", "ß", "5", " ", "\n"]) {
            expect(PUNCTUATION.test(char)).toBe(false);
        }
    });
});
