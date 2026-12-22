import { markdownParser } from "../src/domain/markdownSyntax";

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
