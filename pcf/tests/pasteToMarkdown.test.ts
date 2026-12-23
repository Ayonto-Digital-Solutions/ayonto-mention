import { codeSpan } from "../src/domain/paste/escape";
import { pairRuns } from "../src/domain/paste/inline";
import type { DelimiterRun } from "../src/domain/paste/inline";
import { pasteToMarkdown } from "../src/domain/pasteToMarkdown";
import { checkUrl } from "../src/domain/urlPolicy";
import type { UrlPolicy } from "../src/domain/urlPolicy";

import { append } from "../src/domain/paste/model";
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
 * take up no width. Returned as code points, so a failure names them.
 */
function strayCharacters(markdown: string): number[] {
    return Array.from(markdown, (character) => character.charCodeAt(0)).filter(
        (code) => (code < 0x20 && code !== 0x0a) || code === 0x7f || [0xa0, 0xad, 0x200b, 0xfeff].includes(code)
    );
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
        expect(destinations("[a](https://example.com/a_\\(b\\)) ![b](image:x) \\[c\\](d) `[e](f)`")).toEqual([
            "https://example.com/a_(b)",
            "image:x",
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
        expect(browserObjection("image:0f8fad5b-d9cb-469f-a165-70867728950e")).toBeNull();
        expect(browserObjection("http://0x7f.1/")).toBe("a browser reads the host as 127.0.0.1");
        expect(browserObjection("http://2130706433/")).toBe("a browser reads the host as 127.0.0.1");
        expect(browserObjection("https://user:secret@example.com/")).toBe("it carries a user name or a password");
        expect(browserObjection("https://[::1]/")).toBe("the host is an IPv6 address");
        expect(browserObjection("javascript:alert(1)")).toBe("a browser reads the scheme javascript:");
        expect(browserObjection("JaVaScRiPt:alert(1)")).toBe("a browser reads the scheme javascript:");
        expect(browserObjection("image:not-an-identifier")).toBe("a browser reads the scheme image:");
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
    "&#60;script&#62;", "&lt;/script&gt;", "](javascript:alert(1))", "\n",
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
        const markdown = pasteToMarkdown("<ul><li><pre>" + "line\n".repeat(lines) + "</pre></li></ul>");

        expect(markdown.split("\n")).toHaveLength(lines + 2);
        expect(markdown.startsWith("- ```\n  line\n  line\n")).toBe(true);
        expect(markdown.endsWith("\n  line\n  ```")).toBe(true);
    });

    it("takes code with more runs of backticks than a call takes arguments", () => {
        const runs = 200000;

        expect(pasteToMarkdown("<pre>" + "` ".repeat(runs) + "</pre>")).toBe("```\n" + "` ".repeat(runs - 1) + "`\n```");
        expect(pasteToMarkdown("<p><code>" + "`` ".repeat(runs) + "x</code></p>")).toBe(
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

    it("stays fast on a table of thousands of rows", () => {
        const started = Date.now();
        const markdown = pasteToMarkdown("<table>" + "<tr><td>a</td><td>b</td></tr>".repeat(5000) + "</table>");

        expect(markdown.split("\n")).toHaveLength(5001);
        expect(Date.now() - started).toBeLessThan(5000);
    });

    it("stays fast on a row of thousands of cells", () => {
        const started = Date.now();
        const markdown = pasteToMarkdown("<table><tr>" + "<td>a</td>".repeat(5000) + "</tr></table>");

        // Too wide for a table: read cell by cell.
        expect(markdown.split("\n\n")).toHaveLength(5000);
        expect(Date.now() - started).toBeLessThan(5000);
    });

    it("does not look for a checkbox deeper than content is read", () => {
        const depth = 300;
        const deep = "<span>".repeat(depth) + '<input type="checkbox">x' + "</span>".repeat(depth);

        // Deeper than the limit: neither the box nor the text behind it is read.
        expect(pasteToMarkdown(`<ul><li>${deep}</li><li>b</li></ul>`)).toBe("- b");
        // And a box that is not read does not make a task of what is.
        expect(pasteToMarkdown(`<ul><li>${deep}shown</li></ul>`)).toBe("- shown");
        expect(pasteToMarkdown('<ul><li><p><label><span><input type="checkbox" checked></span></label>done</p></li></ul>')).toBe(
            "- [x] done"
        );
    });

    it("copes with a document far deeper than any real one", () => {
        // Four times the limit. Not more: the time goes into jsdom's parser, which
        // slows down with the square of the depth — a browser's stops at 512.
        const depth = 1000;
        const html = "<div>".repeat(depth) + "deep" + "</div>".repeat(depth) + "<p>after</p>";

        // What lies deeper than the limit is left out; the rest is read.
        expect(pasteToMarkdown(html)).toBe("after");
    });

    it("reads what lies just inside the depth limit", () => {
        const html = "<span>".repeat(200) + "text" + "</span>".repeat(200);

        expect(pasteToMarkdown(html)).toBe("text");
    });

    it("stays fast on a code block that is mostly spaces", () => {
        // Trimming such a block with a pattern took a minute for this input.
        const started = Date.now();
        const markdown = pasteToMarkdown("<pre>a" + " ".repeat(200000) + "b  \n \n</pre>");

        expect(markdown).toBe("```\na" + " ".repeat(200000) + "b\n```");
        expect(Date.now() - started).toBeLessThan(2000);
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

    it("stays fast on a paragraph of thousands of formatted runs", () => {
        const started = Date.now();
        const markdown = pasteToMarkdown("<p>" + "<b>a</b><i>b</i> <s>c</s><code>d</code>\u20ac".repeat(3000) + "</p>");

        expect(markdown.length).toBeGreaterThan(30000);
        expect(Date.now() - started).toBeLessThan(5000);
    });

    it("pairs delimiters without looking back over the same runs again", () => {
        // 30 000 runs that stay open, then 30 000 that close and find no partner
        // among them. The first of those looks back over all that is open and
        // leaves a mark; none of the later ones looks past it. Looking back every
        // time is 900 million steps — seconds, where this takes none.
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

        const started = Date.now();
        pairRuns(parts, 0, parts.length, formed);

        expect(Date.now() - started).toBeLessThan(1000);
        expect(formed.size).toBe(1);
        expect(parts[60000]).toEqual({ ...run("*", true), to: 0 });
        expect(parts[60001]).toEqual({ ...run("*", false), from: 1 });
    });

    it("takes no longer per letter when the formatting changes with every letter", () => {
        // Each closing delimiter looks back for the one that opens it. Looked for
        // one by one, that took the square of the length: eight times the text
        // took forty times as long, where it now takes nine. Compared with itself
        // rather than with a clock, so a busy machine does not change the answer.
        const timeOf = (pairs: number): number => {
            const html = "<p>" + "<b>a</b><i>b</i>".repeat(pairs) + "</p>";
            const started = performance.now();
            expect(pasteToMarkdown(html)).toHaveLength(pairs * 8);
            return performance.now() - started;
        };
        timeOf(2000);

        const small = Math.min(timeOf(2000), timeOf(2000), timeOf(2000));
        const large = timeOf(16000);

        expect(large / small).toBeLessThan(20);
    });

    it("stays fast on a long line of characters that all need a decision", () => {
        const started = Date.now();
        const markdown = pasteToMarkdown("<p>" + "*_&amp;x;[`~ ".repeat(20000) + "</p>");

        expect(markdown.length).toBeGreaterThan(200000);
        expect(Date.now() - started).toBeLessThan(5000);
    });
});
