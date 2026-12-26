import { MAX_DEPTH, MAX_NESTING, collectBlocks } from "../src/domain/paste/collect";
import { plainText } from "../src/domain/paste/dom";
import { readPasted, readTree } from "../src/domain/paste/nodes";
import type { PastedElement } from "../src/domain/paste/nodes";
import { codeSpan } from "../src/domain/paste/escape";
import * as inline from "../src/domain/paste/inline";
import { MAX_FORMAT_ROUNDS, pairRuns } from "../src/domain/paste/inline";
import type { DelimiterRun, Tally } from "../src/domain/paste/inline";
import { MAX_SCRIPT_LEVELS, withScript, writtenAsScript } from "../src/domain/paste/scripts";
import { checkUrl } from "../src/domain/urlPolicy";
import type { UrlPolicy } from "../src/domain/urlPolicy";

import { NO_MARKS, append } from "../src/domain/paste/model";
import type { Block, Inline } from "../src/domain/paste/model";
import { NEARLY_LINEAR, TIMES_LARGER, growth } from "./support/growth";
import { convertedOfAnySize, converted as pasteToMarkdown } from "./support/paste";
import {
    addressProblems,
    bareLinks,
    browserObjection,
    destinations,
    openAngleBrackets,
    outsideCodeBlocks,
} from "./support/markdownText";
import { pasteVectors as vectors } from "./support/pasteVectors";
import type { PasteVector } from "./support/pasteVectors";

/**
 * Pasted HTML to Markdown, held against the shared vectors.
 *
 * `testvectors/paste-html.json` is the contract: each vector is a piece of
 * clipboard markup and the Markdown it has to become, character for character.
 * Below the vectors follow the properties that have to hold for every one of
 * them, whatever its expectation says.
 */

/** The records pasted HTML is read into. */
function read(html: string): PastedElement {
    const root = readPasted(html);
    if (root === null) {
        throw new Error("The parser gave a document without a root element.");
    }
    return root;
}

function policyOf(vector: PasteVector): UrlPolicy {
    return vector.allowedImageHosts === undefined ? {} : { allowedImageHosts: vector.allowedImageHosts };
}

/** Converts a vector the way a caller would: without a policy when the vector names none. */
function convert(vector: PasteVector): string {
    return vector.allowedImageHosts === undefined
        ? pasteToMarkdown(vector.html)
        : pasteToMarkdown(vector.html, policyOf(vector));
}

/**
 * True for Markdown without loose ends: no blank line or space at its edges, no
 * space at the end of a line, never two blank lines in a row. Code blocks are
 * left out of it — their lines are the code's own.
 */
function isTidy(markdown: string): boolean {
    return markdown === markdown.trim() && !/[ \t]\n|\n{3,}/.test(outsideCodeBlocks(markdown));
}

/**
 * The characters that have no place in the result: control characters other
 * than the line end, the no-break space, the soft hyphen, and the two that
 * take up no width. Returned as code points, so a failure names them. A tab has
 * a place in a code block, and only there.
 */
function strayCharacters(markdown: string): number[] {
    const strays = (text: string): number[] =>
        Array.from(text, (character) => character.charCodeAt(0)).filter(
            (code) => (code < 0x20 && code !== 0x0a) || code === 0x7f || [0xa0, 0xad, 0x200b, 0xfeff].includes(code)
        );
    return outsideCodeBlocks(markdown).includes("\t") ? strays(markdown) : strays(markdown.replace(/\t/g, ""));
}

describe("the vector file", () => {
    it("holds the vectors this test was written against", () => {
        expect(vectors.length).toBeGreaterThan(250);
    });

    it("covers the sources the control has to cope with", () => {
        for (const source of ["Word: ", "Outlook: ", "Outlook on the web: ", "browser: ", "spreadsheet: "]) {
            expect(vectors.some((vector) => vector.name.startsWith(source))).toBe(true);
        }
    });

    it("holds images that are let through and images that are not", () => {
        const withHosts = vectors.filter((vector) => vector.allowedImageHosts !== undefined);
        expect(withHosts.some((vector) => vector.markdown.includes("![") && !vector.markdown.includes("!\\["))).toBe(true);
        expect(withHosts.some((vector) => !vector.markdown.includes("]("))).toBe(true);
    });
});

describe("pasteToMarkdown against the shared vectors", () => {
    it.each(vectors)("$name", (vector) => {
        expect(convert(vector)).toBe(vector.markdown);
    });
});

describe("every vector's Markdown", () => {
    const converted = vectors.map((vector) => ({ vector, markdown: convert(vector) }));

    it.each(converted)("holds no HTML: $vector.name", ({ markdown }) => {
        expect(openAngleBrackets(markdown)).toEqual([]);
    });

    it.each(converted)("links only to addresses that are allowed, bare links included: $vector.name", ({ vector, markdown }) => {
        expect(addressProblems(markdown, policyOf(vector))).toEqual([]);
    });

    it.each(converted)("is tidy: $vector.name", ({ markdown }) => {
        expect(isTidy(markdown)).toBe(true);
        expect(strayCharacters(markdown)).toEqual([]);
    });

    it.each(converted)("comes out the same every time: $vector.name", ({ vector, markdown }) => {
        expect(convert(vector)).toBe(markdown);
    });
});

describe("the helpers of this test", () => {
    // The properties above are only worth something if these helpers see what
    // they are meant to see; a helper that finds nothing passes everything.
    it("finds an angle bracket that is markup", () => {
        expect(openAngleBrackets("a <b>x</b>")).toEqual([2, 6]);
        expect(openAngleBrackets("a \\\\<b>")).toEqual([4]);
    });

    it("lets an escaped angle bracket and code pass", () => {
        expect(openAngleBrackets("a \\<b> and `<b>` and ``a`<b>``")).toEqual([]);
        expect(openAngleBrackets("```\n<script>\n```\n\n> ```\n> <b>\n> ```")).toEqual([]);
    });

    it("knows a code block inside a quote or a list item", () => {
        expect(openAngleBrackets("> - ```\n>   <b>\n>   ```\n\n3. > ```js\n   > <b>\n   > ```")).toEqual([]);
        // Counted in the text that is left once the block has become one line.
        expect(openAngleBrackets("- ```\n  <b>\n  ```\n\n  <b>")).toEqual([10]);
    });

    it("writes code that would end a table cell as text, whoever asks", () => {
        // The converter takes such code out before it is written. This is the
        // writer's own refusal, for the day something else hands it over.
        expect(codeSpan("a\\|<b>", true)).toBe("a\\\\\\|\\<b>");
        expect(openAngleBrackets(`| ${codeSpan("\\|<img src=x onerror=alert(1)>", true)} | x |`)).toEqual([]);
        // Without the backslash, and outside a table, it is code as before.
        expect(codeSpan("a|<b>", true)).toBe("`a\\|<b>`");
        expect(codeSpan("a\\|<b>", false)).toBe("`a\\|<b>`");
    });

    it("ends code at the end of a table cell", () => {
        // Two backslashes in front of the pipe: the pipe is not escaped and ends
        // the cell, so the tag behind it is no longer inside code.
        expect(openAngleBrackets("| `\\\\|<b>` | x |")).toEqual([6]);
        expect(openAngleBrackets("- | `\\\\|<b>` | x |")).toEqual([8]);
        // One backslash: the pipe is escaped, the cell goes on, the code holds.
        expect(openAngleBrackets("| `a\\|<b>` | x |")).toEqual([]);
        expect(openAngleBrackets("| `a` | `<b>` |")).toEqual([]);
    });

    it("does not let code reach across a line", () => {
        expect(openAngleBrackets("`a\n<b>`")).toEqual([3]);
    });

    it("does not take code that starts a line for a code block", () => {
        // Three backticks open a block only if no backtick follows on the line.
        expect(openAngleBrackets("```a``b``` <b>\n\n<i>")).toEqual([11, 16]);
    });

    it("names the characters that have no place in the result", () => {
        expect(strayCharacters("a\tb\u00a0c\u00add\u200be\ufefff\rg\nh")).toEqual([0x09, 0xa0, 0xad, 0x200b, 0xfeff, 0x0d]);
        expect(strayCharacters("a\n\n```\n\tb\n```")).toEqual([]);
        expect(strayCharacters("a\tb\n\n```\nc\n```")).toEqual([0x09]);
        expect(strayCharacters("a\n\n```\n\tb\u00a0c\n```")).toEqual([0xa0]);
    });

    it("tells tidy Markdown from untidy", () => {
        expect(isTidy("a\n\nb\n\n```\ncode \n\n\n\nmore\n```")).toBe(true);
        expect(isTidy("a \nb")).toBe(false);
        expect(isTidy("a\n\n\nb")).toBe(false);
        expect(isTidy("a\n")).toBe(false);
    });

    it("does not take an escaped backtick for the start of code", () => {
        expect(openAngleBrackets("\\`<b>\\`")).toEqual([2]);
    });

    it("reads the destinations of links and images", () => {
        expect(destinations("[a](https://example.com/a_\\(b\\)) ![b](ayonto-image:x) \\[c\\](d) `[e](f)`")).toEqual([
            "https://example.com/a_(b)",
            "ayonto-image:x",
        ]);
    });

    it("finds a destination that would run something", () => {
        // What the property above would be shown if the converter let one through.
        const [destination = ""] = destinations("[x](javascript:alert\\(1\\))");

        expect(destination).toBe("javascript:alert(1)");
        expect(checkUrl(destination, "link").allowed).toBe(false);
        expect(checkUrl(destination, "image").allowed).toBe(false);
        expect(addressProblems("[x](javascript:alert\\(1\\))")).toHaveLength(3);
    });

    it("finds the bare links, wherever one could begin, without the punctuation behind them", () => {
        expect(bareLinks("See https://example.com/a. And (www.example.org), or mailto:a@example.com!")).toEqual([
            "https://example.com/a",
            "www.example.org",
            "mailto:a@example.com",
        ]);
        expect(bareLinks("https://example.com/?next=http://0x7f.1/")).toEqual([
            "https://example.com/?next=http://0x7f.1/",
            "http://0x7f.1/",
        ]);
        // Taken the meaning from, or code: no link.
        expect(bareLinks("https\\://example.com www\\.example.org `https://example.com`")).toEqual([]);
        // A scheme with nothing behind it: no link. With anything behind it, one to look at.
        expect(bareLinks("Use https:// and not http://, or www. alone. mailto: xmpp:")).toEqual([]);
        expect(bareLinks("https://x www.y mailto:z")).toEqual(["https://x", "www.y", "mailto:z"]);
        // The text of a link is looked at, its destination is not: that one is a destination.
        expect(bareLinks("[www.example.org](https://example.com/a)\\_ ![x](https://example.com/b.png)")).toEqual([
            "www.example.org",
        ]);
    });

    it("objects to what a browser would read differently from what is written", () => {
        expect(browserObjection("https://example.com/a?b#c")).toBeNull();
        expect(browserObjection("https://127.0.0.1/")).toBeNull();
        expect(browserObjection("mailto:info@example.com")).toBeNull();
        expect(browserObjection("tel:+493023125000")).toBeNull();
        expect(browserObjection("ayonto-image:0f8fad5b-d9cb-469f-a165-70867728950e")).toBeNull();
        expect(browserObjection("http://0x7f.1/")).toBe("a browser reads the host as 127.0.0.1");
        expect(browserObjection("http://2130706433/")).toBe("a browser reads the host as 127.0.0.1");
        expect(browserObjection("https://user:secret@example.com/")).toBe("it carries a user name or a password");
        expect(browserObjection("https://[::1]/")).toBe("the host is an IPv6 address");
        expect(browserObjection("javascript:alert(1)")).toBe("a browser reads the scheme javascript:");
        expect(browserObjection("JaVaScRiPt:alert(1)")).toBe("a browser reads the scheme javascript:");
        expect(browserObjection("ayonto-image:not-an-identifier")).toBe("a browser reads the scheme ayonto-image:");
        for (const identifier of [
            "0F8FAD5B-D9CB-469F-A165-70867728950E",
            "{0f8fad5b-d9cb-469f-a165-70867728950e}",
            "0f8fad5b-d9cb-469f-a165-70867728950e.png",
            "0f8fad5b-d9cb-469f-a165-70867728950e?size=full",
            "0123456789abcdef".repeat(4),
        ]) {
            expect(browserObjection(`ayonto-image:${identifier}`)).toBe("a browser reads the scheme ayonto-image:");
        }
        expect(browserObjection("image:0f8fad5b-d9cb-469f-a165-70867728950e")).toBe("a browser reads the scheme image:");
        expect(browserObjection("https://")).toBe("no browser can read it");
    });

    it("finds a bare link the URL check refuses", () => {
        // What the property above would be shown if the converter left one standing.
        expect(addressProblems("see http://0x7f.0.0.1/admin now")).toEqual([
            "bare link http://0x7f.0.0.1/admin: a browser reads the host as 127.0.0.1",
            "bare link http://0x7f.0.0.1/admin: the URL check does not let it through as it stands",
        ]);
        expect(addressProblems("xmpp:a@example.com")).toHaveLength(3);
        expect(addressProblems("www.0x7f.1")).toHaveLength(2);
        expect(addressProblems("see https://example.com. Or www.example.org, [x](https://example.com/a)")).toEqual([]);
    });
});

/** A small seeded generator, so a failure can be repeated: the seed is in the name of the test. */
function randomSource(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = state;
        mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

/** Text that means something to Markdown, to HTML, or to both. */
const TEXT_PIECES = [
    "a", "word", " ", "  ", "*", "**", "_", "__", "~~", "`", "``", "[", "]", "(", ")", "&lt;", ">", "&lt;b&gt;",
    "&amp;amp;", "&amp;", "#", "# ", "- ", "1. ", "&gt; ", "+ ", "=", "==", "|", "\\", "!", "^", "@Dana", ".", ":",
    "https://example.com/a_b", "www.example.com", "&nbsp;", "\u20ac", "\ud83d\ude00", "---", "]:", "&lt;!--",
    "&#60;script&#62;", "&lt;/script&gt;", "](javascript:alert(1))", "\n", "&#1;", "&#127;",
];

/** Tags, opened and closed without regard for one another: what comes out is broken on purpose. */
const TAG_PIECES = [
    "<p>", "</p>", "<div>", "</div>", "<b>", "</b>", "<i>", "</i>", "<s>", "</s>", "<code>", "</code>",
    "<span style='font-weight:bold'>", "<span style='font-style:italic'>", "</span>", "<h2>", "</h2>",
    "<a href='https://example.com/x'>", "<a href='javascript:alert(1)'>", "<a href='data:text/html,x'>", "</a>",
    "<ul><li>", "<ol start='3'><li>", "<li>", "</li></ul>", "</li></ol>", "<blockquote>", "</blockquote>",
    "<pre>", "</pre>", "<table><tr><td>", "<td>", "<tr><td>", "</td></tr></table>", "<br>", "<hr>",
    "<script>", "</script>", "<style>", "</style>", "<svg onload=alert(1)>", "</svg>", "<input type=checkbox>",
    "<img src='https://cdn.example.com/a.png' alt='pic [1]'>", "<img src=x onerror=alert(1) alt='<b>'>",
    "<iframe src='https://other.example/'>", "</iframe>", "<!--", "-->", "<o:p>", "</o:p>", "<", "<<b>b>",
];

function randomMarkup(random: () => number): string {
    const pick = (pieces: readonly string[]): string => pieces[Math.floor(random() * pieces.length)] ?? "";
    const length = 1 + Math.floor(random() * 40);
    return Array.from({ length }, () => pick(random() < 0.45 ? TAG_PIECES : TEXT_PIECES)).join("");
}

describe("random markup", () => {
    // Not a replacement for the vectors — there is no expectation here to read
    // and agree with. It holds the properties that must not depend on the input.
    it.each([1, 2, 3, 4])("comes out as text that holds no HTML and no refused address (seed %d)", (seed) => {
        const random = randomSource(seed);
        const policy: UrlPolicy = { allowedImageHosts: ["cdn.example.com"] };

        for (let round = 0; round < 1500; round += 1) {
            const html = randomMarkup(random);
            const markdown = pasteToMarkdown(html, policy);
            const report = { html, markdown };

            expect({ ...report, open: openAngleBrackets(markdown) }).toEqual({ ...report, open: [] });
            expect({ ...report, addresses: addressProblems(markdown, policy) }).toEqual({ ...report, addresses: [] });
            expect({ ...report, tidy: isTidy(markdown) }).toEqual({ ...report, tidy: true });
            expect({ ...report, stray: strayCharacters(markdown) }).toEqual({ ...report, stray: [] });
            expect(pasteToMarkdown(html, policy)).toBe(markdown);
        }
    });

    it("draws the same markup from the same seed", () => {
        expect(randomMarkup(randomSource(7))).toBe(randomMarkup(randomSource(7)));
        expect(randomMarkup(randomSource(7))).not.toBe(randomMarkup(randomSource(8)));
    });
});

describe("pasteToMarkdown", () => {
    it("leaves the mention sign alone, wherever it stands", () => {
        const markdown = pasteToMarkdown(
            "<h2>@Dana</h2><p>@Dana, <b>@Kim</b> and a@b.example</p><ul><li>@Lee</li></ul>" +
                "<table><tr><td>@A</td><td>@B</td></tr></table><blockquote>@Q</blockquote>"
        );

        expect(markdown).toBe(
            "## @Dana\n\n@Dana, **@Kim** and a@b.example\n\n- @Lee\n\n| @A | @B |\n| --- | --- |\n\n> @Q"
        );
        expect(markdown).not.toContain("\\@");
    });

    it("lets no image through when the caller names no hosts", () => {
        const html = '<p><img src="https://cdn.example.com/a.png" alt="Logo"></p>';

        expect(pasteToMarkdown(html)).toBe("Logo");
        expect(pasteToMarkdown(html, {})).toBe("Logo");
        expect(pasteToMarkdown(html, { allowedImageHosts: [] })).toBe("Logo");
        expect(pasteToMarkdown(html, { allowedImageHosts: ["cdn.example.com"] })).toBe(
            "![Logo](https://cdn.example.com/a.png)"
        );
    });

    it("reads plain text that holds no markup at all", () => {
        expect(pasteToMarkdown("a < b and c > d & e")).toBe("a \\< b and c > d & e");
    });

    it("takes a code block of several hundred thousand lines", () => {
        // A pasted log file. Handed over line by line as arguments of a call, this
        // many lines are more than a call takes.
        const lines = 300000;
        const markdown = convertedOfAnySize("<ul><li><pre>" + "line\n".repeat(lines) + "</pre></li></ul>");

        expect(markdown.split("\n")).toHaveLength(lines + 2);
        expect(markdown.startsWith("- ```\n  line\n  line\n")).toBe(true);
        expect(markdown.endsWith("\n  line\n  ```")).toBe(true);
    });

    it("takes code with more runs of backticks than a call takes arguments", () => {
        const runs = 200000;

        expect(convertedOfAnySize("<pre>" + "` ".repeat(runs) + "</pre>")).toBe("```\n" + "` ".repeat(runs - 1) + "`\n```");
        expect(convertedOfAnySize("<p><code>" + "`` ".repeat(runs) + "x</code></p>")).toBe(
            "``` " + "`` ".repeat(runs) + "x ```"
        );
    });

    it("adds a long list to another one entry by entry", () => {
        const target = [0];
        append(
            target,
            Array.from({ length: 500000 }, (_, index) => index + 1)
        );

        expect(target).toHaveLength(500001);
        expect(target[500000]).toBe(500000);
    });

    it("reads a table of thousands of rows", () => {
        const markdown = pasteToMarkdown("<table>" + "<tr><td>a</td><td>b</td></tr>".repeat(5000) + "</table>");

        expect(markdown.split("\n")).toHaveLength(5001);
    });

    it("reads a row of thousands of cells cell by cell", () => {
        const markdown = pasteToMarkdown("<table><tr>" + "<td>a</td>".repeat(5000) + "</tr></table>");

        // Too wide for a table.
        expect(markdown.split("\n\n")).toHaveLength(5000);
    });

    it("reads the text of what lies deeper than markup is read, and no checkbox there", () => {
        const depth = MAX_DEPTH + 44;
        const deep = "<span>".repeat(depth) + '<input type="checkbox">x' + "</span>".repeat(depth);

        // Deeper than the limit the text is read and the box is not.
        expect(pasteToMarkdown(`<ul><li>${deep}</li><li>b</li></ul>`)).toBe("- x\n- b");
        // And a box that is not read does not make a task of what is.
        expect(pasteToMarkdown(`<ul><li>${deep}shown</li></ul>`)).toBe("- xshown");
        expect(pasteToMarkdown('<ul><li><p><label><span><input type="checkbox" checked></span></label>done</p></li></ul>')).toBe(
            "- [x] done"
        );
    });

    it("copes with a document far deeper than any real one, and loses no text of it", () => {
        // Four times the limit. Not more: the time goes into jsdom's parser, which
        // slows down with the square of the depth — a browser's stops at 512.
        const depth = 1000;
        const html = "<div>".repeat(depth) + "deep" + "</div>".repeat(depth) + "<p>after</p>";

        expect(pasteToMarkdown(html)).toBe("deep\n\nafter");
    });

    it("reads what lies just inside the depth limit", () => {
        const html = "<span>".repeat(200) + "text" + "</span>".repeat(200);

        expect(pasteToMarkdown(html)).toBe("text");
    });

    it("reads every word of a document that goes deep in many places", () => {
        // The walk below the limit keeps its own list of what is still to be read.
        // Every word has to come out once and in the order it stands in.
        const depth = MAX_DEPTH + 10;
        const branch = (word: string): string => "<div><span>" + word + "</span><p>" + word + "2</p></div>";
        const html =
            "<div>".repeat(depth) + branch("a") + "<ul><li>b<ol><li>c</li></ol></li></ul>" + branch("d") + "</div>".repeat(depth);

        expect(pasteToMarkdown(html)).toBe("a a2 b c d d2");
    });

    it("keeps the link and the formatting that enclose what lies too deep", () => {
        const depth = MAX_DEPTH + 10;
        const html =
            '<p><a href="https://example.com/"><b>' + "<span>".repeat(depth) + "<i>deep</i> text" + "</span>".repeat(depth) + "</b></a></p>";

        // Bold and the link were read above the limit. The italics below it were not.
        expect(pasteToMarkdown(html)).toBe("[**deep text**](https://example.com/)");
    });

    it("leaves out the marker of a Word list item even where it lies too deep", () => {
        const depth = MAX_DEPTH + 10;
        const html =
            "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'>" + "<span>".repeat(depth) +
            "<span style='mso-list:Ignore'>1.</span>item" + "</span>".repeat(depth) + "</p>";

        // The number in front is the list's own. Read as text, the marker would stand behind it once more.
        expect(pasteToMarkdown(html)).toBe("1. item");

        // And the same where the marker stands in raised text, which is read into runs of its own there.
        const raised =
            "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'>" + "<span>".repeat(depth) +
            "<sup><span style='mso-list:Ignore'>1.</span>item</sup>" + "</span>".repeat(depth) + "</p>";
        expect(pasteToMarkdown(raised)).toBe("1. ^item");
    });

    it("trims a code block that is mostly spaces", () => {
        // What it becomes is what counts here. That trimming stays in proportion
        // to the block is compared further down, on a size that fails in seconds.
        const markdown = pasteToMarkdown("<pre>a" + " ".repeat(2000) + "b  \n \n</pre>");

        expect(markdown).toBe("```\na" + " ".repeat(2000) + "b\n```");
    });

    it("does not let a few cells claim a table of any width", () => {
        const html =
            "<table><tr>" + '<td colspan="100" rowspan="100">a</td>'.repeat(300) + "</tr>" +
            "<tr><td>b</td></tr>".repeat(50) + "</table>";

        const markdown = pasteToMarkdown(html);

        // Read as ordinary content, cell by cell, and no longer than what came in.
        expect(markdown.startsWith("a\n\na\n\n")).toBe(true);
        expect(markdown).not.toContain("|");
        expect(markdown.length).toBeLessThan(html.length);
    });

    it("pairs delimiters without looking back over the same runs again", () => {
        // 30 000 runs that stay open, then 30 000 that close and find no partner
        // among them. The first of those looks back over all that is open and
        // leaves a mark; none of the later ones looks past it. Looking back every
        // time is 900 million steps, where this takes one for every run and one
        // more for every run that closes.
        const run = (character: string, opens: boolean): DelimiterRun => ({
            character,
            size: 1,
            opens,
            closes: !opens,
            from: 0,
            to: 1,
        });
        const parts = [
            ...Array.from({ length: 30000 }, () => run("~", true)),
            ...Array.from({ length: 30000 }, () => run("*", false)),
            // And a pair behind the mark is still found.
            run("*", true),
            run("*", false),
        ];
        const formed = new Set<string>();
        const tally: Tally = { rounds: 0, lookBacks: 0 };

        pairRuns(parts, 0, parts.length, formed, tally);

        expect(tally.lookBacks).toBeLessThanOrEqual(2 * parts.length);
        expect(formed.size).toBe(1);
        expect(parts[60000]).toEqual({ ...run("*", true), to: 0 });
        expect(parts[60001]).toEqual({ ...run("*", false), from: 1 });
    });
});

/**
 * How much work the conversion does, counted and not timed.
 *
 * Every line of text is written by `renderInline`, and that is where the work
 * can grow faster than the text: it looks at a line again whenever it had to
 * take formatting off, and it looks back over a line for the delimiter that
 * opens what another one closes. Both are counted here, for the conversion as
 * a whole. A count is the same on every machine, however busy it is.
 */
describe("the work the conversion takes, counted in steps", () => {
    const writeLine = inline.renderInline;
    let lines: Tally[] = [];

    beforeEach(() => {
        lines = [];
        jest.spyOn(inline, "renderInline").mockImplementation((content, context) => {
            const tally: Tally = { rounds: 0, lookBacks: 0 };
            lines.push(tally);
            return writeLine(content, context, () => undefined, tally);
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    /** Converts, and says what the line that took the most rounds took, and how far all lines looked back together. */
    function workOf(html: string, policy: UrlPolicy = {}): { markdown: string; rounds: number; lookBacks: number } {
        lines = [];
        const markdown = pasteToMarkdown(html, policy);
        return {
            markdown,
            rounds: Math.max(0, ...lines.map((line) => line.rounds)),
            lookBacks: lines.reduce((sum, line) => sum + line.lookBacks, 0),
        };
    }

    /** The vectors that are built to run into the limit on the rounds. */
    const AT_THE_LIMIT = [
        "sixteen formats that fall over one after the other take the rest of the line with them",
        "links and code stay on a line that loses the rest of its formatting",
    ];

    it("counts the lines the conversion writes", () => {
        expect(workOf("<p>a</p><h2>b</h2><table><tr><td>c</td><td>d</td></tr></table>").rounds).toBe(1);
        expect(lines).toHaveLength(4);
    });

    it.each(vectors.filter((vector) => !AT_THE_LIMIT.includes(vector.name)))("settles the formatting of \"$name\" below the limit", (vector) => {
        // The limit is there for markup built to run into it. It must not decide
        // what ordinary markup becomes: no other vector comes near it.
        expect(workOf(vector.html, policyOf(vector)).rounds).toBeLessThanOrEqual(MAX_FORMAT_ROUNDS);
    });

    it.each(AT_THE_LIMIT)("stops taking formatting off run by run at the limit: %s", (name) => {
        const vector = vectors.find((candidate) => candidate.name === name);

        // The rounds that took something off, and the one that wrote the line.
        expect(workOf(vector?.html ?? "").rounds).toBe(MAX_FORMAT_ROUNDS + 1);
    });

    it("looks at a line of formats that fall over one after the other no more often when it is longer", () => {
        // Each format here stands behind a letter and cannot open. Taking it off
        // puts the next one behind a letter. Taken off one a round, that was a
        // round for every format on the line: 18 KB of this took ten seconds.
        // The lines here are short enough that this fails in seconds, and does not
        // hang, should the rounds ever be without a limit again.
        const line = (formats: number): string => "<p>x" + "<s>-a</s><b>-b</b>".repeat(formats) + "</p>";
        const small = workOf(line(50));
        const large = workOf(line(50 * TIMES_LARGER));

        expect(small.markdown).toBe("x" + "-a-b".repeat(50));
        expect(large.markdown).toBe("x" + "-a-b".repeat(50 * TIMES_LARGER));
        expect(small.rounds).toBe(MAX_FORMAT_ROUNDS + 1);
        expect(large.rounds).toBe(MAX_FORMAT_ROUNDS + 1);
        // And a round is no more work per format on the longer line.
        expect(large.lookBacks).toBeLessThanOrEqual(small.lookBacks * (TIMES_LARGER + 1));
    });

    it.each<[string, number, (size: number) => string]>([
        ["formatting that changes with every letter", 1, (size) => "<p>" + "<b>a</b><i>b</i>".repeat(size) + "</p>"],
        ["thousands of formatted runs", 1, (size) => "<p>" + "<b>a</b><i>b</i> <s>c</s><code>d</code>\u20ac".repeat(size) + "</p>"],
        ["formats that fall over one after the other", MAX_FORMAT_ROUNDS + 1, (size) => "<p>x" + "<s>-a</s><b>-b</b>".repeat(size) + "</p>"],
        ["formats that open and never close in the same link", 1, (size) => "<p>" + '<b>a<a href="https://example.com/">b</a></b>~'.repeat(size) + "</p>"],
        ["formatted characters that all need a decision", 1, (size) => "<p>" + "<b>*_</b>&amp;x;<i>[`</i><s>~</s> ".repeat(size) + "</p>"],
        ["nested formats", 1, (size) => "<p>" + "<b>a<i>b<s>c</s></i></b> ".repeat(size) + "</p>"],
    ])("looks back no further per run in a longer line of %s", (_name, rounds, line) => {
        const small = workOf(line(60));
        const large = workOf(line(60 * TIMES_LARGER));

        // As many rounds for the long line as for the short one, and a count
        // that is there to be compared: a line that looks back at nothing
        // would pass whatever the code did.
        expect(small.rounds).toBe(rounds);
        expect(large.rounds).toBe(rounds);
        expect(small.lookBacks).toBeGreaterThan(0);
        expect(large.lookBacks).toBeLessThanOrEqual(small.lookBacks * (TIMES_LARGER + 1));
    });

    it("writes a line in at most two rounds more than the limit, whatever is on it", () => {
        // The rounds that take formatting off, the one that writes, and one more
        // where the line would otherwise be read as a link definition.
        const runs: Inline[] = [
            { kind: "text", text: "a]:b", marks: { ...NO_MARKS, link: "https://example.com/", code: true } },
            { kind: "text", text: "x", marks: NO_MARKS },
        ];
        for (let index = 0; index < 400; index += 1) {
            runs.push({ kind: "text", text: "-a", marks: { ...NO_MARKS, strike: index % 2 === 0, bold: index % 2 === 1 } });
        }
        const tally: Tally = { rounds: 0, lookBacks: 0 };

        // Asked directly, with a count of its own, and not through the conversion.
        const written = writeLine(runs, "paragraph", () => undefined, tally);

        expect(tally.rounds).toBe(MAX_FORMAT_ROUNDS + 2);
        expect(written).toBe("[a\\]:b](https://example.com/)x" + "-a".repeat(400));
    });
});

/**
 * What cannot be counted in steps — reading the document, building the blocks,
 * escaping, trimming — is compared with itself: the same shape of input, eight
 * times as large. See `support/growth.ts` for why that and not a limit in
 * seconds.
 *
 * The sizes are chosen so that the large input still takes seconds, not
 * minutes, should the work ever grow with its square: a test that hangs says
 * less than one that fails.
 */
describe("the time the conversion takes, compared with itself", () => {
    it.each<[string, number, (size: number) => string]>([
        ["a table with more rows", 600, (size) => "<table>" + "<tr><td>a</td><td>b</td></tr>".repeat(size) + "</table>"],
        ["a row with more cells", 600, (size) => "<table><tr>" + "<td>a</td>".repeat(size) + "</tr></table>"],
        ["a code block with more spaces", 4000, (size) => "<pre>a" + " ".repeat(size) + "b  \n \n</pre>"],
        ["a code block with more lines", 20000, (size) => "<ul><li><pre>" + "line\n".repeat(size) + "</pre></li></ul>"],
        ["a paragraph with more formatted runs", 400, (size) => "<p>" + "<b>a</b><i>b</i> <s>c</s><code>d</code>\u20ac".repeat(size) + "</p>"],
        ["formatting that changes with every letter", 2000, (size) => "<p>" + "<b>a</b><i>b</i>".repeat(size) + "</p>"],
        ["formats that fall over one after the other", 100, (size) => "<p>x" + "<s>-a</s><b>-b</b>".repeat(size) + "</p>"],
        ["characters that all need a decision", 5000, (size) => "<p>" + "*_&amp;x;[`~ ".repeat(size) + "</p>"],
        ["links behind an exclamation mark", 1000, (size) => "<p>" + 'a!<a href="https://example.com/">b</a> '.repeat(size) + "</p>"],
        ["raised text", 1000, (size) => "<p>" + "x<sup>2</sup> y<sub>i</sub> ".repeat(size) + "</p>"],
        ["raised text in a code block", 2000, (size) => "<pre>" + "x<sup>2</sup> y<sub>i</sub>\n".repeat(size) + "</pre>"],
        [
            "runs inside raised text that is nested as deep as it is followed",
            500,
            (size) => "<p>" + "<sup>".repeat(MAX_SCRIPT_LEVELS + 2) + "<i>a</i><b>b</b>".repeat(size) + "</sup>".repeat(MAX_SCRIPT_LEVELS + 2) + "</p>",
        ],
        [
            "text below the depth that is read for structure",
            // Small on purpose: the parser of the test environment is slow on markup this deep,
            // and it is run on every size.
            300,
            (size) => "<div>".repeat(MAX_DEPTH + 1) + "<span>a</span> x<sup>2</sup><p>b</p>".repeat(size) + "</div>".repeat(MAX_DEPTH + 1),
        ],
        ["a list with more items", 1000, (size) => "<ul>" + "<li>a <b>b</b></li>".repeat(size) + "</ul>"],
        [
            "an ordinary document, more of it",
            50,
            (size) =>
                (
                    '<h2>Title</h2><p>Some <b>bold</b> and <i>italic</i> text with a <a href="https://example.com/a">link</a>.</p>' +
                    "<ul><li>one</li><li>two <code>x</code></li></ul>" +
                    "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>"
                ).repeat(size),
        ],
    ])("takes no longer per byte for %s", (_name, size, build) => {
        // Without the limits in front: the large inputs are longer than a caller gets through.
        const convert = (count: number): void => {
            expect(convertedOfAnySize(build(count))).not.toBe("");
        };

        expect(growth(convert, size)).toBeLessThan(NEARLY_LINEAR);
    });
});

describe("the time deeply nested text takes to read, compared with itself", () => {
    // Built once and in front of the clock: only the reading is compared, not
    // what the parser of the test environment does with markup this deep.
    const nested = (holder: string, levels: number, inner: string): Element => {
        const inert = new DOMParser().parseFromString("", "text/html");
        const root = inert.createElement(holder);
        let innermost: Element = root;
        for (let level = 0; level < levels; level += 1) {
            innermost = innermost.appendChild(inert.createElement(level === 0 ? "sup" : inner));
            innermost.appendChild(inert.createTextNode("a"));
        }
        return root;
    };
    // Deep enough to tell a walk whose work grows with the depth from one whose
    // work does not, and shallow enough to fail in seconds if it does.
    const levels = 500;
    /** Raised text that is nested in itself: as many signs as levels are followed, and all the text. */
    const raisedInItself = (depth: number): string => "^a".repeat(MAX_SCRIPT_LEVELS) + "a".repeat(depth - MAX_SCRIPT_LEVELS);

    it("takes no longer per element for raised text in a code block that is nested deeper", () => {
        const shallow = nested("pre", levels, "span");
        const deep = nested("pre", levels * TIMES_LARGER, "span");
        const read = (depth: number): void => {
            expect(plainText(readTree(depth === levels ? shallow : deep))).toBe("^" + "a".repeat(depth));
        };

        expect(growth(read, levels)).toBeLessThan(NEARLY_LINEAR);
    });

    it("takes no longer per element for raised text in a code block that is nested in itself", () => {
        const shallow = nested("pre", levels, "sup");
        const deep = nested("pre", levels * TIMES_LARGER, "sup");
        const read = (depth: number): void => {
            expect(plainText(readTree(depth === levels ? shallow : deep))).toBe(raisedInItself(depth));
        };

        expect(growth(read, levels)).toBeLessThan(NEARLY_LINEAR);
    });

    it("takes no longer per element for raised text in a paragraph that is nested in itself", () => {
        const shallow = nested("div", levels, "sup");
        const deep = nested("div", levels * TIMES_LARGER, "sup");
        const read = (depth: number): void => {
            const blocks = collectBlocks(readTree(depth === levels ? shallow : deep), {});

            expect(blocks).toHaveLength(1);
            expect(blocks[0]).toEqual({ kind: "paragraph", content: [{ kind: "text", text: raisedInItself(depth), marks: NO_MARKS }] });
        };

        expect(growth(read, levels)).toBeLessThan(NEARLY_LINEAR);
    });
});

describe("raised and lowered text", () => {
    it("is written in raised and lowered characters where there are some", () => {
        expect(writtenAsScript("0123456789+-=()", "super")).toBe("\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b\u207c\u207d\u207e");
        expect(writtenAsScript("0123456789+-=()", "sub")).toBe("\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208a\u208b\u208c\u208d\u208e");
    });

    it("gets a sign in front where there are none", () => {
        expect(writtenAsScript("n", "super")).toBe("^n");
        expect(writtenAsScript("i", "sub")).toBe("_i");
        expect(writtenAsScript("  n+1", "super")).toBe("  ^n+1");
        expect(writtenAsScript("2,5", "super")).toBe("^2,5");
        expect(writtenAsScript("\u00b2", "super")).toBe("^\u00b2");
    });

    it("is left alone where it is nothing or whitespace", () => {
        expect(writtenAsScript("", "super")).toBe("");
        expect(writtenAsScript(" \n ", "sub")).toBe(" \n ");
        expect(withScript([], "super")).toEqual([]);
        expect(withScript([{ kind: "text", text: " ", marks: NO_MARKS }], "sub")).toEqual([{ kind: "text", text: " ", marks: NO_MARKS }]);
    });

    it("never changes a digit into another character than its raised or lowered form", () => {
        // What the position is written as may differ. What the text says may not:
        // taken back to plain characters, the digits are the ones that came in.
        const plain = (text: string): string =>
            text.normalize("NFKC").replace(/\u2212/g, "-");
        for (const [html, digits] of [
            ["<p>10<sup>6</sup></p>", "106"],
            ["<p>2<sup>-3</sup></p>", "2-3"],
            ["<p>x<sub>(1+2)=3</sub></p>", "x(1+2)=3"],
        ] as const) {
            expect(plain(pasteToMarkdown(html))).toBe(digits);
            expect(pasteToMarkdown(html)).not.toBe(digits);
        }
    });

    it("puts the sign in front of the first run that shows, and keeps the formatting of every run", () => {
        const bold = { ...NO_MARKS, bold: true };

        expect(
            withScript(
                [
                    { kind: "text", text: " ", marks: NO_MARKS },
                    { kind: "text", text: "a", marks: bold },
                    { kind: "text", text: "2", marks: NO_MARKS },
                ],
                "super"
            )
        ).toEqual([
            { kind: "text", text: " ", marks: NO_MARKS },
            { kind: "text", text: "^a", marks: bold },
            { kind: "text", text: "2", marks: NO_MARKS },
        ]);
        expect(withScript([{ kind: "image", alt: "a", url: "https://cdn.example.com/a.png", marks: bold }], "sub")).toEqual([
            { kind: "text", text: "_", marks: bold },
            { kind: "image", alt: "a", url: "https://cdn.example.com/a.png", marks: bold },
        ]);
    });
});

describe("how deep quotes and lists are written", () => {
    /** How many quotes and lists enclose the innermost block. */
    function nestingOf(blocks: readonly Block[]): number {
        return Math.max(
            0,
            ...blocks.map((block) => {
                if (block.kind === "quote") {
                    return 1 + nestingOf(block.blocks);
                }
                if (block.kind === "list") {
                    return 1 + Math.max(0, ...block.items.map((item) => nestingOf(item.blocks)));
                }
                return 0;
            })
        );
    }

    /** The blocks the markup is read as, before any of them is written. */
    function blocksOf(html: string): Block[] {
        return collectBlocks(read(html), {});
    }

    it("counts the quotes and lists around a block", () => {
        expect(nestingOf(blocksOf("<p>a</p>"))).toBe(0);
        expect(nestingOf(blocksOf("<blockquote><p>a</p><blockquote>b</blockquote></blockquote>"))).toBe(2);
        expect(nestingOf(blocksOf("<ul><li>a<ol><li>b<blockquote>c</blockquote></li></ol></li><li>d</li></ul>"))).toBe(3);
    });

    it.each([
        ["quotes", "<blockquote>", "</blockquote>"],
        ["bullet lists", "<ul><li>", "</li></ul>"],
        ["numbered lists", "<ol><li>", "</li></ol>"],
        ["quotes and lists in turn", "<blockquote><ul><li>", "</li></ul></blockquote>"],
        ["lists in quotes in numbered lists", "<ol><li><blockquote><ul><li>", "</li></ul></blockquote></li></ol>"],
    ])("writes %s no deeper than the limit, and loses no text", (_name, open, close) => {
        const levels = 60;
        const words = Array.from({ length: levels }, (_, index) => `w${index}x`);
        const html = words.map((word) => open + word).join("") + close.repeat(levels);

        const markdown = pasteToMarkdown(html);

        for (const word of words) {
            expect(markdown).toContain(word);
        }
        expect(nestingOf(blocksOf(html))).toBe(MAX_NESTING);
        // And what stands in front of a line is what that many levels need at
        // most: three characters for a level here, "1. " being the widest. A
        // list that starts at a higher number takes as many as the number is long.
        for (const line of markdown.split("\n")) {
            expect((/^[> ]*/.exec(line)?.[0] ?? "").length).toBeLessThanOrEqual(3 * MAX_NESTING);
        }
    });

    it("writes one level less than the limit as it came in", () => {
        const html = "<blockquote>".repeat(MAX_NESTING - 1) + "<ul><li>a</li></ul>" + "</blockquote>".repeat(MAX_NESTING - 1);

        expect(nestingOf(blocksOf(html))).toBe(MAX_NESTING);
        expect(pasteToMarkdown(html)).toBe("> ".repeat(MAX_NESTING - 1) + "- a");
    });

    it("grows with the levels that are written, not with the levels that came in", () => {
        // Every level puts its marker in front of every line inside it. Sixteen
        // levels of quotes are 32 characters a line, and sixty levels are no more.
        const lines = 2000;
        const body = "<pre>" + "x\n".repeat(lines) + "</pre>";
        const at = (levels: number): number =>
            pasteToMarkdown("<blockquote>".repeat(levels) + body + "</blockquote>".repeat(levels)).length;

        // The lines of the code and the two fences, each behind sixteen markers.
        expect(at(MAX_NESTING) - at(0)).toBe((lines + 2) * "> ".length * MAX_NESTING);
        expect(at(60)).toBe(at(MAX_NESTING));
        expect(at(MAX_DEPTH - 2)).toBe(at(MAX_NESTING));
    });

    it("does not let Word list paragraphs claim more levels than there are", () => {
        // Word says the level of a list paragraph in its style. Sixty of them, each
        // one level deeper than the one before.
        const item = (level: number): string =>
            `<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><span style='mso-list:Ignore'>1.</span>w${level}x</p>`;
        const html = Array.from({ length: 60 }, (_, index) => item(index + 1)).join("");

        expect(nestingOf(blocksOf(html))).toBe(MAX_NESTING);
        expect(nestingOf(blocksOf("<blockquote>".repeat(10) + html + "</blockquote>".repeat(10)))).toBe(MAX_NESTING);
        for (let level = 1; level <= 60; level += 1) {
            expect(pasteToMarkdown(html)).toContain(`w${level}x`);
        }
    });
});
