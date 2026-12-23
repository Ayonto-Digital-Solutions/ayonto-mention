/**
 * Seeded random Markdown and random edits, for the tests that check a property
 * over many inputs. Seeded, so a failure names a case that can be run again.
 */

/** A small deterministic generator (mulberry32). Returns numbers in [0, 1). */
/**
 * The time a test may take that goes through thousands of documents, in
 * milliseconds. Given to each of them by name, so that none is cut short by the
 * few seconds a test has otherwise on a machine that is busy with other things.
 * None of them waits for anything: where a clock has a say, it is one that
 * stands still.
 */
export const LOOP_TIMEOUT_MS = 300_000;

export function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = state;
        mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

/** One block of each kind the plain text rules name, and the awkward ones around them. */
const BLOCKS: readonly string[] = [
    "# Titel mit **fett** und `code`",
    "## Zweite Ebene",
    "### Dritte ▸ Ebene",
    "Absatz mit *kursiv*, **fett**, ~~weg~~ und ==markiert==.",
    "- eins\n- zwei\n  - innen\n- drei",
    "1. a\n2. b\n3. c",
    "- [ ] offen\n- [x] fertig",
    "> Zitat\n> zweite Zeile",
    "> [!NOTE]\n> Ein Hinweis",
    "> [!WARNING] Achtung hier",
    "```js\nconst a = 1 < 2;\n```",
    "    eingerückter code",
    "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 |  |",
    "Siehe [Doku](https://example.com/a_b) und <https://example.org>.",
    "![Logo](logo.png) und ![](leer.png)",
    "Text[^1] und noch[^zwei].",
    "[^1]: Erste Note",
    "[^zwei]: Zweite *Note*",
    "---",
    "Setext\n======",
    "Zeile eins  \nZeile zwei\\\nZeile drei",
    "AT&amp;T &lt;tag&gt; &#65; \\* stern",
    "<div>html</div>",
    '[ref]: https://example.com "Titel"',
    "Ein [ref] Link und [Text][ref].",
    "Straße in H1\n===",
    "a < b > c",
    "😀 Emoji *x*",
    "* Stern-Liste\n* zwei",
    "+ plus",
    "10. zehn\n11. elf",
    "Tab\tmitte",
    "E-Mail user@example.com und www.example.com",
    "",
    // What one block does inside another, and what stands where nobody expects it.
    "- Einkauf\n\n  [x] Milch\n\n  zweiter Absatz",
    "1. [ ] offen\n\n   [x] im zweiten Absatz",
    "- # Titel im Punkt\n  [ ] darunter",
    "- Liste\n  > | a | b |\n  > |---|---|\n  > | 1 | 2 |",
    "- Punkt\n  > ```\n  > code im Zitat\n  > ```",
    "> ```\n> code\n> ```",
    "> | a | b |\n> |---|---|\n> | 1 | 2 |",
    "> `code über\n> zwei Zeilen`",
    "- [^3]: Note hinter dem Zeichen\n- zwei",
    "- Punkt[^4]\n\n  [^4]: Note in der Liste",
    "> Zitat[^5]\n>\n> [^5]: Note im Zitat",
    "&#65;&#x42; &#13; &#10; &#0; &#xFFFE; &#x1F600; &nbsp; &copy; &#9;",
    "![Bild][ref] und [leer]() und ![]()",
    "R&D; Tom & Jerry &unbekannt; `&nbsp;` \\&amp;",
    "Zeile\r\nmit Wagenrücklauf\rund ohne",
    "Steuer\u0001zeichen\u000b und \ufffe und \uffff",
];

/** Pieces an edit puts in: words, and everything that could be read as markup. */
const PIECES: readonly string[] = [
    "neu",
    "Wort",
    "*",
    "#",
    "- ",
    "• ",
    "\n",
    "\n\n",
    " ",
    "x_y",
    "1. ",
    "│ ",
    "<b>",
    "&amp;",
    "[a](b)",
    "`",
    "☐",
    "Ä",
    "ß",
    "\t",
    "> ",
    "==",
    "~~",
    "\\",
    "(",
    ")",
    "[1]",
    "───",
    "    ",
    "\r\n",
    "\r",
    "&#13;",
    "&nbsp;",
    "&",
    ";",
    "[x] ",
    "[ ] ",
    "\u0001",
    "[^1]: ",
];

function pick(next: () => number, items: readonly string[]): string {
    return items[Math.floor(next() * items.length)] ?? "";
}

/** A Markdown document of one to six blocks. */
export function randomMarkdown(next: () => number): string {
    const count = 1 + Math.floor(next() * 6);
    const blocks: string[] = [];
    for (let index = 0; index < count; index++) {
        blocks.push(pick(next, BLOCKS));
    }
    return blocks.join(next() < 0.8 ? "\n\n" : "\n");
}

/** The text with one to three insertions, deletions or replacements at random places. */
export function randomEdit(next: () => number, text: string): string {
    let result = text;
    const edits = 1 + Math.floor(next() * 3);
    for (let index = 0; index < edits; index++) {
        const at = Math.floor(next() * (result.length + 1));
        const kind = next();
        if (kind < 0.4) {
            result = result.slice(0, at) + pick(next, PIECES) + result.slice(at);
        } else if (kind < 0.7) {
            result = result.slice(0, at) + result.slice(at + 1 + Math.floor(next() * 8));
        } else {
            result = result.slice(0, at) + pick(next, PIECES) + result.slice(at + 1 + Math.floor(next() * 5));
        }
    }
    return result;
}
