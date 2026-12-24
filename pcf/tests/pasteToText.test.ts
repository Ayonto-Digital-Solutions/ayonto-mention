import { MAX_PASTE_HTML_LENGTH, pasteToText } from "../src/domain/pasteToMarkdown";
import * as plainText from "../src/domain/plainText";
import { readMarkdown } from "../src/domain/plainText";
import { pasteVectors } from "./support/pasteVectors";
import { seededRandom } from "./support/randomText";

afterEach(() => {
    jest.restoreAllMocks();
});

const written = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

describe("pasteToText", () => {
    it.each([
        ["words, without what they look like", "<p>Ein <b>fettes</b> <i>Wort</i></p>", "Ein fettes Wort"],
        ["a heading as it is written", "<h1>Titel</h1><p>Absatz</p>", "Titel\n\nAbsatz"],
        ["the signs of Markdown, as signs", "<p># kein Titel, **nicht** fett, [x](y) \\*</p>", "# kein Titel, **nicht** fett, [x](y) \\*"],
        ["what looks like a tag, as it is shown", "<p>&lt;b&gt; und &amp;amp;</p>", "<b> und &amp;"],
        ["line breaks", "<p>eins<br>zwei</p>", "eins\nzwei"],
        ["entries, with their marks", "<ul><li>eins<ul><li>innen</li></ul></li><li>zwei</li></ul>", "• eins\n  ◦ innen\n• zwei"],
        ["entries, with their numbers", '<ol start="9"><li>neun</li><li><p>zehn</p><p>mehr</p></li></ol>', "9. neun\n10. zehn\n    mehr"],
        ["entries in numbered ones, with the mark of an inner list", "<ol><li>eins<ul><li>innen</li></ul></li></ol>", "1. eins\n   ◦ innen"],
        ["entries in a quote, with the mark of an outer list", "<blockquote><ul><li>eins</li></ul></blockquote>", "• eins"],
        [
            "tasks, with their boxes",
            '<ul><li><input type="checkbox" checked> fertig</li><li><input type="checkbox"> offen</li></ul>',
            "☑ fertig\n☐ offen",
        ],
        ["cells, a tab apart", "<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2<br>3</td></tr></table>", "a\tb\n1\t2 3"],
        ["code, with its blanks", "<pre>if (a) {\n    b *c*\n}</pre>", "if (a) {\n    b *c*\n}"],
        ["a quote, without a mark", "<blockquote><p>eins</p><p>zwei</p></blockquote>", "eins\n\nzwei"],
        ["nothing for a line across the page", "<p>vor</p><hr><p>nach</p>", "vor\n\nnach"],
        ["the words of a link", '<p><a href="https://example.com/">Seite</a></p>', "Seite"],
        ["the words for a picture", '<p>Ein <img src="https://example.com/a.png" alt="Bild"></p>', "Ein Bild"],
        ["nothing for what nobody saw", '<style>p {}</style><p hidden>weg</p><script>alert(1)</script><p></p>', ""],
    ])("gives %s", (_name, html, text) => {
        expect(pasteToText(html)).toBe(text);
    });

    it("gives a line of any text back character for character", () => {
        const signs = [..."*_#`~=[]()<>&;!|\\-+.:/'\"", "&amp;", "&lt;", "**", "[x](y)", "ä", "ß", "😀", "wort", "1."];
        const random = seededRandom(51);
        for (let round = 0; round < 500; round++) {
            const length = 1 + Math.floor(random() * 12);
            const text = Array.from({ length }, () => signs[Math.floor(random() * signs.length)] ?? "").join("");

            expect(pasteToText(`<p>${written(text)}</p>`)).toBe(text);
        }
    });

    it("does not go by way of Markdown", () => {
        const read = jest.spyOn(plainText, "readMarkdown");

        pasteToText("<h1>Titel</h1><p>**a**</p>");

        expect(read).not.toHaveBeenCalled();
    });

    it("shows the words the same clipboard has with its formatting, in the same order", () => {
        // No digits: how far a list may count is a rule of Markdown.
        const letters = (text: string): string => text.toLowerCase().replace(/ß/g, "ss").replace(/\P{L}/gu, "");
        for (const { name, html, markdown } of pasteVectors) {
            const shown = letters(readMarkdown(markdown).projection?.text ?? "");
            let at = 0;
            const missing = [...letters(pasteToText(html))].filter((letter) => {
                const found = shown.indexOf(letter, at);
                at = found === -1 ? at : found + letter.length;
                return found === -1;
            });
            expect({ name, missing }).toEqual({ name, missing: [] });
        }
        expect(pasteVectors.filter(({ html }) => pasteToText(html) !== "").length).toBeGreaterThan(pasteVectors.length / 2);
    });

    it("is empty for what is not read, and does not throw", () => {
        const parse = jest.spyOn(DOMParser.prototype, "parseFromString");
        expect(pasteToText("<p>a</p>".padEnd(MAX_PASTE_HTML_LENGTH + 1))).toBe("");
        expect(pasteToText(undefined as unknown as string)).toBe("");
        expect(parse).not.toHaveBeenCalled();

        parse.mockImplementation(() => {
            throw new Error("no parser");
        });
        expect(pasteToText("<p>a</p>")).toBe("");
    });
});
