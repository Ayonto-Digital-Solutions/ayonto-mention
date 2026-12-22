/**
 * Seeded random Markdown and random edits, for the tests that check a property
 * over many inputs. Seeded, so a failure names a case that can be run again.
 */

/** A small deterministic generator (mulberry32). Returns numbers in [0, 1). */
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
