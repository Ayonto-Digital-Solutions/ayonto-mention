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
    // Addresses in the text of a link, where the parser makes the same node of
    // them as of the address the link points to.
    '[Info auf www.example.org lesen](https://example.com/) und [name@example.com](https://example.com/ "www.example.net")',
    "> [www.example.org\n> und mehr](https://example.com/)",
    "![www.example.org](a.png) [![www.example.net](b.png) www.example.org](https://example.com/)",
    "[https://example.com/a](https://example.com/a), [Info www.example.org][ref] und [Info www.example.org]()",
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

/** What may stand in the text of a link: as Markdown, and as the plain text shows it. */
const LINK_TEXT_PIECES: readonly (readonly [markdown: string, shown: string])[] = [
    ["Wort", "Wort"],
    ["Straße", "Straße"],
    ["😀", "😀"],
    ["www.example.org", "www.example.org"],
    ["(www.example.org)", "(www.example.org)"],
    ["https://example.net/a", "https://example.net/a"],
    ["example.net/a", "example.net/a"],
    ["https://example.org/a_b_c?d=1&e=2", "https://example.org/a_b_c?d=1&e=2"],
    ["<https://example.org/x>", "https://example.org/x"],
    ["name@example.com", "name@example.com"],
    ["_info_@example.com", "info@example.com"],
    ["\\_info\\_@example.com", "_info_@example.com"],
    ["example.com/x/__init__.py", "example.com/x/init.py"],
    ["example.com/x/\\_\\_init\\_\\_.py", "example.com/x/__init__.py"],
    ["www\\.example.org", "www.example.org"],
    ["mailto:name@example.com", "mailto:name@example.com"],
    ["(Klammer)", "(Klammer)"],
    ["\\[eckig\\]", "[eckig]"],
    ["**fett**", "fett"],
    ["**www.example.org**", "www.example.org"],
    ["*kursiv*", "kursiv"],
    ["~~weg~~", "weg"],
    ["==markiert==", "markiert"],
    ["`code]`", "code]"],
    ["![Logo www.example.net](www.example.org)", "[Bild: Logo www.example.net]"],
    ["AT&amp;T", "AT&T"],
    ["&lt;tag&gt;", "‹tag›"],
    ["&#65;", "A"],
    ["&copy;", "＆copy;"],
    ["a < b", "a ‹ b"],
];

/** What may stand behind the text of a link, and the address in it. */
const LINK_DESTINATIONS: readonly (readonly [markdown: string, address: string])[] = [
    ["(https://example.com/)", "https://example.com/"],
    ["(https://example.net/a)", "https://example.net/a"],
    ["(https://example.com/a(b))", "https://example.com/a(b)"],
    ["(<https://example.com/a b>)", "https://example.com/a b"],
    ["(mailto:name@example.com)", "mailto:name@example.com"],
    ["(mailto:_info_@example.com)", "mailto:_info_@example.com"],
    ["(https://example.com/x/__init__.py)", "https://example.com/x/__init__.py"],
    ["(https://name@example.com/)", "https://name@example.com/"],
    ["(www.example.org)", "www.example.org"],
    ["(http://www.example.org/)", "http://www.example.org/"],
    ['(https://example.com/ "www.example.net")', "https://example.com/"],
    ["(\nhttps://example.com/\n'Titel')", "https://example.com/"],
    ["[r]", "https://example.com/r"],
    ["()", ""],
];

/** The definition the links by reference need, wherever in the document it stands. */
export const LINK_DEFINITION = "[r]: https://example.com/r";

/**
 * The texts that name an address so that it need not stand behind them: as it
 * is, without its start, and either without the slash at its end. The page
 * "https://name@example.com/" is not named without its start, which would be a
 * mail address. Worked out from the address, where the code goes from the text.
 */
export function namesOf(address: string): string[] {
    const withoutStart = address.replace(/^https?:\/\/(?![^/]*@)|^mailto:/, "");
    const names = [address, withoutStart];
    return address === "" ? [] : [...names, ...names.map((name) => name.replace(/\/$/, ""))];
}

export interface RandomLink {
    readonly markdown: string;
    /** Where its address starts in the Markdown, or -1 for a link by reference and one without an address. */
    readonly addressFrom: number;
    readonly address: string;
    /** What the plain text shows for it, written down piece by piece and not derived from the Markdown. */
    readonly shown: string;
    /** True when what is shown of the link's text names its address, which is shown once then. */
    readonly shownOnce: boolean;
}

/** A link with one to four pieces of text, addresses and markup among them. */
export function randomLink(next: () => number): RandomLink {
    const count = 1 + Math.floor(next() * 4);
    let text = "";
    let shownText = "";
    for (let index = 0; index < count; index++) {
        const [markdown, shown] = LINK_TEXT_PIECES[Math.floor(next() * LINK_TEXT_PIECES.length)] ?? ["", ""];
        const between = index === 0 ? "" : next() < 0.1 ? "\n" : " ";
        text += between + markdown;
        shownText += between + shown;
    }
    const [destination, address] = LINK_DESTINATIONS[Math.floor(next() * LINK_DESTINATIONS.length)] ?? ["", ""];
    const names = namesOf(address);
    if (names.length > 0 && next() < 0.2) {
        // Written so that it shows as it is. What reads as an address on its
        // own does; in anything else an underscore is markup until escaped.
        shownText = pick(next, names);
        text = /^(?:https?:|mailto:|www\.)/.test(shownText) ? shownText : shownText.replace(/_/g, "\\_");
    }
    const behindText = `[${text}]`.length;
    const shownOnce = names.includes(shownText);
    const shownAddress = address === "" || shownOnce ? "" : ` (${address})`;
    return {
        markdown: `[${text}]${destination}`,
        addressFrom: destination.startsWith("(") && address !== "" ? behindText + destination.indexOf(address) : -1,
        address,
        shown: shownText + shownAddress,
        shownOnce,
    };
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
