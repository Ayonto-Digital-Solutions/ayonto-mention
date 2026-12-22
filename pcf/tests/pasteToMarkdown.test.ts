import { pasteToMarkdown } from "../src/domain/pasteToMarkdown";
import { checkUrl } from "../src/domain/urlPolicy";
import type { UrlPolicy } from "../src/domain/urlPolicy";

import { SAFE_DESTINATION, destinations, openAngleBrackets, outsideCodeBlocks } from "./support/markdownText";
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

    it.each(converted)("links only to addresses the URL check lets through: $vector.name", ({ vector, markdown }) => {
        const policy = policyOf(vector);

        for (const destination of destinations(markdown)) {
            expect(destination).toMatch(SAFE_DESTINATION);
            const asLink = checkUrl(destination, "link", policy);
            const asImage = checkUrl(destination, "image", policy);
            // An address the check has let through comes back from it unchanged.
            expect([asLink, asImage]).toContainEqual(expect.objectContaining({ allowed: true, url: destination }));
        }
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
            for (const destination of destinations(markdown)) {
                const decisions = [checkUrl(destination, "link", policy), checkUrl(destination, "image", policy)];
                const allowed = SAFE_DESTINATION.test(destination) && decisions.some((decision) => decision.allowed);
                expect({ ...report, destination, allowed }).toEqual({ ...report, destination, allowed: true });
            }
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

    it("stays fast on a long line of characters that all need a decision", () => {
        const started = Date.now();
        const markdown = pasteToMarkdown("<p>" + "*_&amp;x;[`~ ".repeat(20000) + "</p>");

        expect(markdown.length).toBeGreaterThan(200000);
        expect(Date.now() - started).toBeLessThan(5000);
    });
});
