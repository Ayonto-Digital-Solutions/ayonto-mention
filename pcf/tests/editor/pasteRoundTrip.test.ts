/**
 * Pasting against the parser.
 *
 * `readPaste` writes Markdown, and the editor reads it with
 * `markdownParser`. The two were written apart, so this test lets the one
 * check the other: random content goes through the conversion, the parser
 * reads what came out, and what it reads has to be what was pasted — the same
 * text, no formatting that was not there, no block that nobody asked for, and
 * no address the URL check would refuse.
 *
 * The generator is seeded and the numbers of runs are fixed, so a failure
 * names a case that can be run again. The size is set to finish well within
 * half a minute on a build machine.
 */
import type { SyntaxNodeRef } from "@lezer/common";

import { markdownParser } from "../../src/domain/markdownSyntax";
import { isDropped } from "../../src/domain/paste/dom";
import { MAX_PASTE_HTML_LENGTH, readPaste } from "../../src/domain/pasteToMarkdown";
import { canonicalPlainText, readMarkdown, toPlainText } from "../../src/domain/plainText";
import { checkUrl } from "../../src/domain/urlPolicy";
import type { UrlPolicy } from "../../src/domain/urlPolicy";
import { fieldReading } from "../../src/editor/fieldState";
import { browserObjection } from "../support/markdownText";
import { converted } from "../support/paste";
import { randomMarkup, randomTree } from "../support/randomMarkup";
import { LOOP_TIMEOUT_MS, seededRandom } from "../support/randomText";
import { REAL_DOCUMENTS } from "../support/realDocuments";
import { docOf, mount, paste, unmountAll } from "./support";

const SEED = 20261223;

/** How many documents each case goes through. */
const RUNS = {
    paragraph: 2500,
    lines: 1500,
    formatted: 3000,
    block: 700,
    formattedBlock: 900,
    formattedCell: 1800,
    address: 1200,
    script: 2500,
    deep: 120,
    nesting: 400,
    toppling: 300,
    markup: 1000,
    tree: 2000,
    placed: 500,
} as const;

/** The most failures a case reports; one is enough to act on, a few show the pattern. */
const MOST_REPORTED = 8;

type Random = () => number;

afterEach(unmountAll);

const escapeHtml = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const collapse = (text: string): string => text.replace(/[ \t\n]+/g, " ").trim();

function pick<T>(next: Random, items: readonly T[]): T {
    const item = items[Math.floor(next() * items.length)];
    if (item === undefined) {
        throw new Error("there is nothing to pick from");
    }
    return item;
}

/** Everything that means something in Markdown, and enough ordinary text around it. */
const PIECES: readonly string[] = [
    "a", "b", "Wort", "x1", "9", " ", " ", " ", " ", "*", "**", "_", "__", "~", "~~", "`", "``", "[", "]", "(", ")", "<", ">", "#", "##",
    "-", "--", "---", "+", "=", "==", "===", "|", "\\", "!", "&", "&amp;", "&#42;", ".", ":", "/", "@", "^", '"', "'", "1.", "2)", "10.",
    "https://example.com/a", "http://example.org", "www.example.org", "a@example.com", "mailto:a@example.com", "é", "€", "→", "„", "😀", "$", "%", ";", ",", "?", "{", "}",
    "[x]", "[ ]", "[^1]", "[^1]:", "<b>", "</b>", "<!--", "-->", "![", "](", "ftp://x.example", "xmpp:a@example.com", "\t",
    // The characters a raised or lowered digit is written with, and the two signs that stand in front of everything else.
    "⁶", "₂", "⁺", "₍", "¹", "^a", "_a", "^", "_",
];

/** Few pieces, so that a backslash meets a pipe, a backtick or a tag in almost every document. */
const CELL_PIECES: readonly string[] = ["\\", "\\", "|", "|", "`", "<b>", "a", " ", "*", "_", "x1"];

function randomText(next: Random, most: number, pieces: readonly string[] = PIECES): string {
    const count = 1 + Math.floor(next() * most);
    let text = "";
    for (let index = 0; index < count; index += 1) {
        text += pick(next, pieces);
    }
    return text;
}

interface Format {
    readonly b: boolean;
    readonly i: boolean;
    readonly s: boolean;
    readonly code: boolean;
    readonly link: boolean;
}

/** One character as it is shown, with the formatting it stands in. */
interface Shown extends Format {
    readonly c: string;
    /** Where it stands in the Markdown; -1 for a character the source has and no Markdown yet. */
    readonly at: number;
}

interface Reading {
    readonly chars: readonly Shown[];
    /** Every node that is more than text and inline formatting, as `Name:source`. */
    readonly structure: readonly string[];
}

const PLAIN: Format = { b: false, i: false, s: false, code: false, link: false };

const FORMAT_NODES: ReadonlyMap<string, keyof Format> = new Map([
    ["StrongEmphasis", "b"],
    ["Emphasis", "i"],
    ["Strikethrough", "s"],
    ["InlineCode", "code"],
    ["Link", "link"],
]);

const STRUCTURE =
    /HTML|Comment|ProcessingInstruction|Entity|Image|Heading|Quote|List|Table|Code(Block|Text)|FencedCode|HorizontalRule|Footnote|Highlight|Task|LinkReference|Autolink$/;

/** What the parser reads: every character that is shown, with the formatting it sits in. */
function read(markdown: string, inTable = false): Reading {
    const skipped = new Uint8Array(markdown.length);
    const held: Record<keyof Format, Uint8Array> = {
        b: new Uint8Array(markdown.length),
        i: new Uint8Array(markdown.length),
        s: new Uint8Array(markdown.length),
        code: new Uint8Array(markdown.length),
        link: new Uint8Array(markdown.length),
    };
    const breaks = new Set<number>();
    const structure: string[] = [];

    markdownParser.parse(markdown).iterate({
        enter(node: SyntaxNodeRef) {
            const { name, from, to } = node;
            const format = FORMAT_NODES.get(name);
            if (format !== undefined) {
                held[format].fill(1, from, to);
            }
            if (name === "InlineCode") {
                const marks = node.node.getChildren("CodeMark");
                const first = marks[0];
                const last = marks[marks.length - 1];
                if (first !== undefined && last !== undefined) {
                    const inner = markdown.slice(first.to, last.from);
                    // One space at each end is the code span's own, not the code's.
                    if (inner.startsWith(" ") && inner.endsWith(" ") && inner.trim() !== "") {
                        skipped[first.to] = 1;
                        skipped[last.from - 1] = 1;
                    }
                    // In a table cell the backslash in front of a pipe belongs to the table, not to the code.
                    for (let at = first.to; inTable && at < last.from - 1; at += 1) {
                        if (markdown[at] === "\\" && markdown[at + 1] === "|") {
                            skipped[at] = 1;
                        }
                    }
                }
            } else if (format !== undefined) {
                // Nothing more to say about a node that is formatting.
            } else if (name.endsWith("Mark")) {
                skipped.fill(1, from, to);
            } else if (name === "Escape") {
                skipped[from] = 1;
            } else if (name === "HardBreak") {
                skipped.fill(1, from, to);
                breaks.add(from);
            } else if (name === "URL" && node.node.parent?.name === "Link" && to === node.node.parent.to - 1) {
                skipped.fill(1, from, to);
            } else if (STRUCTURE.test(name)) {
                structure.push(`${name}:${markdown.slice(from, to)}`);
            }
        },
    });

    const chars: Shown[] = [];
    for (let at = 0; at < markdown.length; at += 1) {
        if (breaks.has(at)) {
            chars.push({ c: "\n", ...PLAIN, at });
        }
        if (skipped[at] === 1) {
            continue;
        }
        chars.push({
            c: markdown.charAt(at),
            b: held.b[at] === 1,
            i: held.i[at] === 1,
            s: held.s[at] === 1,
            code: held.code[at] === 1,
            link: held.link[at] === 1,
            at,
        });
    }
    return { chars, structure };
}

const textOf = (chars: readonly Shown[]): string => chars.map((char) => char.c).join("");
const formatted = (char: Format): boolean => char.b || char.i || char.s || char.code || char.link;

/** The names of all nodes, and of the blocks directly under the document. */
function nodesOf(markdown: string): { names: string[]; blocks: string[] } {
    const names: string[] = [];
    const blocks: string[] = [];
    markdownParser.parse(markdown).iterate({
        enter(node: SyntaxNodeRef) {
            names.push(`${node.name}:`);
            if (node.node.parent?.name === "Document") {
                blocks.push(node.name);
            }
        },
    });
    return { names, blocks };
}

/** Collects what went wrong, and fails with all of it at once. */
class Failures {
    private readonly found: string[] = [];

    get full(): boolean {
        return this.found.length >= MOST_REPORTED;
    }

    add(problem: string, about: object): void {
        this.found.push(`${problem} ${JSON.stringify(about)}`);
    }

    check(): void {
        expect(this.found).toEqual([]);
    }
}

/** One run of text with the formatting around it. */
interface Run extends Format {
    readonly text: string;
}

interface Chances {
    readonly b: number;
    readonly i: number;
    readonly s: number;
    readonly code: number;
    readonly link: number;
}

function randomRuns(next: Random, most: number, pieces: readonly string[], chances: Chances): Run[] {
    return Array.from({ length: 1 + Math.floor(next() * most) }, () => ({
        text: randomText(next, 3, pieces),
        b: next() < chances.b,
        i: next() < chances.i,
        s: next() < chances.s,
        code: next() < chances.code,
        link: next() < chances.link,
    }));
}

function htmlOf(run: Run): string {
    let piece = escapeHtml(run.text);
    if (run.code) {
        piece = `<code>${piece}</code>`;
    }
    if (run.i) {
        piece = `<i>${piece}</i>`;
    }
    if (run.b) {
        piece = `<b>${piece}</b>`;
    }
    if (run.s) {
        piece = `<s>${piece}</s>`;
    }
    if (run.link) {
        piece = `<a href="https://example.net/t">${piece}</a>`;
    }
    return piece;
}

/** The characters a reader of the pasted runs sees, white space collapsed as a browser collapses it. */
function shownOf(runs: readonly Run[]): Shown[] {
    const flat: Shown[] = [];
    for (const run of runs) {
        const text = run.text.replace(/[\t\n]/g, " ");
        for (let index = 0; index < text.length; index += 1) {
            const c = text.charAt(index);
            if (c === " " && (flat.length === 0 || flat[flat.length - 1]?.c === " ")) {
                continue;
            }
            flat.push({ c, b: run.b, i: run.i, s: run.s, code: run.code, link: run.link, at: -1 });
        }
    }
    while (flat[flat.length - 1]?.c === " ") {
        flat.pop();
    }
    return flat;
}

interface Tally {
    wanted: number;
    kept: number;
}

/**
 * Compares the formatting character by character. Formatting may be lost where
 * Markdown cannot write it; it must never be gained, and a link stays a link.
 */
function formatProblem(want: readonly Shown[], got: readonly Shown[], tally?: Tally): string | null {
    for (let index = 0; index < want.length; index += 1) {
        const source = want[index];
        const shown = got[index];
        if (source === undefined || shown === undefined) {
            return `nothing is shown at ${index.toString()}`;
        }
        if (source.c === " ") {
            continue;
        }
        if ((shown.b && !source.b) || (shown.i && !source.i) || (shown.s && !source.s) || (shown.code && !source.code) || shown.link !== source.link) {
            return `formatting that was not pasted at ${index.toString()}`;
        }
        for (const key of ["b", "i", "s"] as const) {
            if (source[key] && tally !== undefined) {
                tally.wanted += 1;
                tally.kept += shown[key] ? 1 : 0;
            }
        }
    }
    return null;
}

const TABLE_BODY = (inner: string): string => `<table><tr><th>K</th><th>W</th></tr><tr><td>${inner}</td><td>z</td></tr></table>`;
const TABLE_HEAD = (inner: string): string => `<table><tr><th>${inner}</th><th>W</th></tr><tr><td>y</td><td>z</td></tr></table>`;

describe("pasted text is read as the text it was", () => {
    it(
        "in a paragraph",
        () => {
            const next = seededRandom(SEED + 7);
            const failures = new Failures();
            for (let run = 0; run < RUNS.paragraph && !failures.full; run += 1) {
                const text = randomText(next, 8);
                const want = collapse(text);
                const markdown = converted(`<p>${escapeHtml(text)}</p>`);
                const plain = toPlainText(markdown);
                const { chars, structure } = read(markdown);
                const shown = textOf(chars);
                if (plain !== canonicalPlainText(want) || structure.length > 0 || shown !== want || chars.some(formatted)) {
                    failures.add("not the pasted text", { text, markdown, plain, structure, shown });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );

    it(
        "in lines with breaks between them",
        () => {
            const next = seededRandom(SEED + 11);
            const failures = new Failures();
            for (let run = 0; run < RUNS.lines && !failures.full; run += 1) {
                const lines = Array.from({ length: 1 + Math.floor(next() * 4) }, () => randomText(next, 5));
                const want = lines
                    .map(collapse)
                    .filter((line) => line !== "")
                    .join("\n");
                const markdown = converted(`<p>${lines.map(escapeHtml).join("<br>")}</p>`);
                const { chars, structure } = read(markdown);
                const shown = textOf(chars).replace(/\n+/g, "\n");
                if (structure.length > 0 || shown !== want || chars.some(formatted)) {
                    failures.add("not the pasted lines", { lines, markdown, structure, shown, want });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("pasted formatting is read as the formatting it was", () => {
    it(
        "in runs with bold, italic, struck, code and links at random",
        () => {
            const next = seededRandom(SEED + 23);
            const failures = new Failures();
            const tally: Tally = { wanted: 0, kept: 0 };
            for (let run = 0; run < RUNS.formatted && !failures.full; run += 1) {
                const runs = randomRuns(next, 5, PIECES, { b: 0.35, i: 0.35, s: 0.2, code: 0.15, link: 0.15 });
                const html = `<p>${runs.map(htmlOf).join("")}</p>`;
                const want = shownOf(runs);
                const markdown = converted(html);
                const got = read(markdown);
                const problem =
                    got.structure.length > 0
                        ? "a block nobody pasted"
                        : textOf(got.chars) !== textOf(want)
                          ? "not the pasted text"
                          : formatProblem(want, got.chars, tally);
                if (problem !== null) {
                    failures.add(problem, { html, markdown, shown: textOf(got.chars), want: textOf(want), structure: got.structure });
                }
            }
            failures.check();
            // Losing formatting is allowed where Markdown cannot write it: with this seed, 89 of 100 formatted
            // characters keep theirs. Losing most of it would be a conversion that no longer converts.
            expect(tally.wanted).toBeGreaterThan(RUNS.formatted);
            expect(tally.kept / tally.wanted).toBeGreaterThan(0.8);
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("pasted blocks keep their text", () => {
    const blocks: readonly (readonly [string, (inner: string) => string, RegExp])[] = [
        ["heading", (inner) => `<h2>${inner}</h2>`, /^ATXHeading2:|^HeaderMark:/],
        ["list item", (inner) => `<ul><li>${inner}</li><li>zwei</li></ul>`, /^BulletList:|^ListItem:|^ListMark:/],
        ["numbered item", (inner) => `<ol start="7"><li>${inner}</li></ol>`, /^OrderedList:|^ListItem:|^ListMark:/],
        ["task item", (inner) => `<ul><li><input type="checkbox">${inner}</li></ul>`, /^BulletList:|^ListItem:|^ListMark:|^Task:|^TaskMarker:/],
        ["quote", (inner) => `<blockquote><p>${inner}</p></blockquote>`, /^Blockquote:|^QuoteMark:/],
        ["table cell", TABLE_BODY, /^Table/],
    ];
    const INLINE_OR_BLOCK =
        /HTML|Comment|ProcessingInstruction|Entity|Image|Heading|Quote|List|Table|Code(Block|Text)|FencedCode|HorizontalRule|Footnote|Highlight|Task|LinkReference|Emphasis|Strikethrough|InlineCode|Link:|Autolink/;

    it.each(blocks)(
        "random text in a %s",
        (_name, build, allowed) => {
            const next = seededRandom(SEED + 41);
            const failures = new Failures();
            for (let run = 0; run < RUNS.block && !failures.full; run += 1) {
                const text = randomText(next, 7);
                const want = collapse(text);
                if (want === "") {
                    continue;
                }
                const markdown = converted(build(escapeHtml(text)));
                const { names, blocks: top } = nodesOf(markdown);
                const odd = names.filter((name) => INLINE_OR_BLOCK.test(name) && !allowed.test(name));
                const plain = toPlainText(markdown);
                // The plain text carries the block's own sign; the pasted text has to be in it, whole.
                if (odd.length > 0 || top.length !== 1 || !plain.includes(canonicalPlainText(want))) {
                    failures.add("not the pasted block", { text, markdown, plain, odd, top });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("pasted formatting survives inside blocks", () => {
    interface Holder {
        readonly name: string;
        readonly build: (inner: string) => string;
        readonly allowed: RegExp;
        /** The node the pasted content sits in. */
        readonly node: string;
        /** Which node of that name, counted from one. */
        readonly nth: number;
        readonly pieces: readonly string[];
        readonly runs: number;
    }
    const holders: readonly Holder[] = [
        { name: "table cell", build: TABLE_BODY, allowed: /^Table/, node: "TableCell", nth: 3, pieces: PIECES, runs: RUNS.formattedBlock },
        { name: "table cell, pipes and backslashes", build: TABLE_BODY, allowed: /^Table/, node: "TableCell", nth: 3, pieces: CELL_PIECES, runs: RUNS.formattedCell },
        { name: "header cell, pipes and backslashes", build: TABLE_HEAD, allowed: /^Table/, node: "TableCell", nth: 1, pieces: CELL_PIECES, runs: RUNS.formattedCell },
        { name: "header cell", build: TABLE_HEAD, allowed: /^Table/, node: "TableCell", nth: 1, pieces: PIECES, runs: RUNS.formattedBlock },
        { name: "heading", build: (inner) => `<h2>${inner}</h2>`, allowed: /^ATXHeading2:|^HeaderMark:/, node: "ATXHeading2", nth: 1, pieces: PIECES, runs: RUNS.formattedBlock },
        { name: "list item", build: (inner) => `<ul><li>${inner}</li><li>zwei</li></ul>`, allowed: /^BulletList:|^ListItem:|^ListMark:/, node: "Paragraph", nth: 1, pieces: PIECES, runs: RUNS.formattedBlock },
        { name: "quote", build: (inner) => `<blockquote><p>${inner}</p></blockquote>`, allowed: /^Blockquote:|^QuoteMark:/, node: "Paragraph", nth: 1, pieces: PIECES, runs: RUNS.formattedBlock },
    ];

    it.each(holders.map((holder) => [holder.name, holder] as const))(
        "random formatted runs in a %s",
        (_name, holder) => {
            const next = seededRandom(SEED + 59);
            const failures = new Failures();
            const inCell = holder.node === "TableCell";
            const chances: Chances = { b: 0.3, i: 0.3, s: 0.2, code: holder.pieces === CELL_PIECES ? 0.6 : 0.3, link: 0.15 };
            for (let run = 0; run < holder.runs && !failures.full; run += 1) {
                const runs = randomRuns(next, 4, holder.pieces, chances);
                const want = shownOf(runs);
                if (want.length === 0) {
                    continue;
                }
                const html = holder.build(runs.map(htmlOf).join(""));
                const markdown = converted(html);

                // Where the pasted content sits.
                let from = -1;
                let to = -1;
                let seen = 0;
                const names: string[] = [];
                markdownParser.parse(markdown).iterate({
                    enter(node: SyntaxNodeRef) {
                        names.push(`${node.name}:`);
                        if (node.name === holder.node) {
                            seen += 1;
                            if (seen === holder.nth) {
                                from = node.from;
                                to = node.to;
                            }
                        }
                    },
                });
                const odd = names.filter((name) => STRUCTURE.test(name.slice(0, -1)) && !holder.allowed.test(name));

                let problem: string | null = null;
                if (odd.length > 0) {
                    problem = `a block nobody pasted: ${odd.join(",")}`;
                } else if (inCell && seen !== 4) {
                    problem = `${seen.toString()} cells where four were pasted`;
                } else if (from < 0) {
                    problem = "the pasted content is nowhere";
                } else {
                    // A heading's own sign and the space behind it are no part of what was pasted.
                    const start = holder.node === "ATXHeading2" ? from + 3 : from;
                    const chars = read(markdown, inCell).chars.filter((char) => char.at >= start && char.at < to);
                    problem = textOf(chars) === textOf(want) ? formatProblem(want, chars) : `not the pasted text: ${JSON.stringify(textOf(chars))}`;
                }
                if (problem !== null) {
                    failures.add(problem, { html, markdown });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// Addresses: whatever the parser makes a link of has to be an allowed address.
// ---------------------------------------------------------------------------

const ADDRESS_PIECES: readonly string[] = [
    "https://example.com/a", "http://example.org", "www.example.org", "www.0x7f.1", "http://0x7f.0.0.1/admin", "http://2130706433/",
    "http://user:pw@host.example/", "https://[::1]/", "ftp://x.example", "xmpp:a@example.com", "mailto:a@example.com",
    "mailto:a@example.com?subject=a%0Ab", "mailto:a@example.com?attach=/etc/passwd", "javascript:alert(1)", "data:text/html,x", "a@example.com",
    "HTTPS://EXAMPLE.COM/", "http://example.com./", "http://exa%6dple.com/", "//example.com/x", "https://example.com/?next=", "tel:+15550100",
    "https://", "http://", "www.", "mailto:", "xmpp:", "0x7f.1", "example.com", "user:pw@", "[::1]",
    ".", ",", ")", "(", "*", "_", "~", " ", " ", " ", "<", ">", "]", "[", "\\", "!", "?", ":", ";", "'", '"', "/", "@", "#", "&amp;", "&", "x", "é", "|", "`",
];
const POLICY: UrlPolicy = { allowedImageHosts: ["cdn.example.com"] };
const IMAGE_SOURCES: readonly string[] = [
    "https://cdn.example.com/a.png", "https://cdn.example.com/a_(b).png", "https://other.example/a.png", "http://cdn.example.com/a.png",
    "javascript:alert(1)", "data:image/png;base64,AAAA", `ayonto-image:${"0f8fad5b".repeat(8)}`, "ayonto-image:0f8fad5b", "https://cdn.example.com:8443/a.png", "//cdn.example.com/a.png",
];
const HREFS: readonly string[] = [
    "https://example.com/", "https://example.com/a_(b)", "http://0x7f.1/", "javascript:alert(1)", "http://user:pw@host.example/", "mailto:a@example.com",
    "mailto:a@example.com?subject=a%0D%0ABcc:x@example.org", "https://example.com/a)[x](javascript:alert(1)", "www.example.org", "ftp://x.example/", "tel:+15550100",
];

interface Linked {
    readonly where: "destination" | "angle autolink" | "bare" | "bare mail";
    /** The address as a browser would be given it. */
    readonly address: string;
    readonly image: boolean;
}

/** Every address the parser links to. */
function linked(markdown: string): Linked[] {
    const found: Linked[] = [];
    markdownParser.parse(markdown).iterate({
        enter(node: SyntaxNodeRef) {
            if (node.name !== "URL") {
                return;
            }
            const text = markdown.slice(node.from, node.to);
            const parent = node.node.parent;
            if (parent !== null && (parent.name === "Link" || parent.name === "Image") && node.to === parent.to - 1) {
                found.push({ where: "destination", address: text.replace(/\\([!-/:-@[-`{-~])/g, "$1"), image: parent.name === "Image" });
            } else if (parent?.name === "Autolink") {
                found.push({ where: "angle autolink", address: text, image: false });
            } else if (/^www\./i.test(text)) {
                found.push({ where: "bare", address: `http://${text}`, image: false });
            } else if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
                found.push({ where: "bare", address: text, image: false });
            } else {
                found.push({ where: "bare mail", address: `mailto:${text}`, image: false });
            }
        },
    });
    return found;
}

describe("pasted addresses the parser links to are addresses that are allowed", () => {
    const attribute = (text: string): string => text.replace(/"/g, "&quot;");
    const places: readonly (readonly [string, (inner: string, next: Random) => string])[] = [
        ["paragraph", (inner) => `<p>${inner}</p>`],
        ["table cell", (inner) => `<table><tr><th>h</th><th>k</th></tr><tr><td>${inner}</td><td>x</td></tr></table>`],
        ["heading", (inner) => `<h2>${inner}</h2>`],
        ["list item", (inner) => `<ul><li>${inner}</li></ul>`],
        ["link text", (inner, next) => `<p>a <a href="${attribute(escapeHtml(pick(next, HREFS)))}">${inner}</a> b</p>`],
        ["bold and code around it", (inner) => `<p><b>${inner}</b><code>c</code>${inner}</p>`],
        ["image alt", (inner, next) => `<p>a <img src="${pick(next, IMAGE_SOURCES)}" alt="${attribute(inner)}"> b</p>`],
    ];

    it.each(places)(
        "random addresses in a %s",
        (name, build) => {
            const next = seededRandom(SEED + 4242);
            const failures = new Failures();
            let links = 0;
            for (let run = 0; run < RUNS.address && !failures.full; run += 1) {
                const text = randomText(next, 6, ADDRESS_PIECES);
                // A piece that is a character reference already is pasted as the reference it is.
                const inner = text.includes("&amp;") ? text.replace(/[<>]/g, (c) => (c === "<" ? "&lt;" : "&gt;")) : escapeHtml(text);
                const html = build(inner, next);
                const markdown = converted(html, POLICY);
                for (const link of linked(markdown)) {
                    links += 1;
                    const decision = checkUrl(link.address, link.image ? "image" : "link", POLICY);
                    const asLink = link.where === "destination" && !link.image ? decision : checkUrl(link.address, "link", POLICY);
                    const objection = browserObjection(link.address);
                    // A mail address in running text becomes a mail link, and the "@" in it must stay as it is.
                    // It is harmless by its shape: one address, nothing behind it.
                    const fine =
                        link.where === "bare mail"
                            ? /^mailto:[\w.+-]+@[\w.-]+$/.test(link.address)
                            : (decision.allowed || (link.where === "destination" && asLink.allowed)) && objection === null && link.where !== "angle autolink";
                    if (!fine) {
                        failures.add("an address that is not allowed", { name, html, markdown, link, reason: decision.allowed ? objection : decision.reason });
                    }
                }
            }
            failures.check();
            // The case is worth something only while the parser finds addresses to judge.
            expect(links).toBeGreaterThan(RUNS.address / 10);
        },
        LOOP_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// Raised and lowered text: it arrives as text, never as formatting.
// ---------------------------------------------------------------------------

/** Text for raised and lowered runs: everything but the two signs the conversion puts there itself. */
const SCRIPT_PIECES: readonly string[] = PIECES.filter((piece) => !/[\^_⁰¹²³⁴-⁹⁺⁻⁼⁽⁾₀-₉₊₋₌₍₎]/.test(piece)).concat(["2", "10", "+", "n", "i", "(", ")", "=", "−", "x"]);

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾";
const LOWERED = "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎";
const LEVEL = "0123456789+-=()";

/** The text with every raised or lowered character put back on the line, and the two signs taken out. */
function onTheLine(text: string): string {
    let result = "";
    for (const char of text) {
        const raised = RAISED.indexOf(char);
        const lowered = LOWERED.indexOf(char);
        if (char === "^" || char === "_") {
            continue;
        }
        result += raised >= 0 ? LEVEL.charAt(raised) : lowered >= 0 ? LEVEL.charAt(lowered) : char;
    }
    return result;
}

describe("pasted raised and lowered text is read as text", () => {
    it.each([
        ["<p>x<sup>n</sup></p>", "x^n"],
        ["<p>a<sub>i</sub></p>", "a_i"],
        ["<p>10<sup>6</sup></p>", "10⁶"],
        ["<p>H<sub>2</sub>O</p>", "H₂O"],
        ["<p><sup>a</sup>b</p>", "^ab"],
        ["<p><sub>a</sub> b <sub>c</sub></p>", "_a b _c"],
        ["<p>(<sup>a</sup>)</p>", "(^a)"],
        ["<p>[<sup>1</sup>]</p>", "[¹]"],
        ["<p>x<sup>[1]</sup></p>", "x^[1]"],
        ["<p>x<sup>*a*</sup> und <sub>_b_</sub></p>", "x^*a* und __b_"],
        ["<p>a<sub>b</sub><sub>c</sub> d<sub>e</sub></p>", "a_b_c d_e"],
        ["<p>10⁶ und H₂O und x^2^ und H~2~O</p>", "10⁶ und H₂O und x^2^ und H~2~O"],
        ["<h2>x<sup>n</sup> und a<sub>i</sub></h2>", "x^n und a_i"],
        ["<ul><li><sup>a</sup> und <sub>b</sub></li></ul>", "^a und _b"],
    ])("%s is shown as it would be written by hand", (html, want) => {
        const markdown = converted(html);
        const { chars } = read(markdown);

        // The sign of a heading or of a list item is no character that is shown; the space behind it is.
        expect(textOf(chars).trimStart()).toBe(want);
        expect(chars.some(formatted)).toBe(false);
        expect(nodesOf(markdown).names.filter((name) => /Emphasis|Strikethrough|Footnote|Link|Superscript|Subscript|Highlight/.test(name))).toEqual([]);
    });

    it(
        "at random, in every place a run can stand",
        () => {
            const next = seededRandom(SEED + 71);
            const failures = new Failures();
            for (let run = 0; run < RUNS.script && !failures.full; run += 1) {
                const parts = Array.from({ length: 1 + Math.floor(next() * 5) }, () => ({
                    text: randomText(next, 3, SCRIPT_PIECES),
                    tag: pick(next, ["", "", "sup", "sub"] as const),
                }));
                const html = `<p>${parts.map((part) => (part.tag === "" ? escapeHtml(part.text) : `<${part.tag}>${escapeHtml(part.text)}</${part.tag}>`)).join("")}</p>`;
                const want = collapse(parts.map((part) => part.text).join(""));
                const markdown = converted(html);
                const { chars, structure } = read(markdown);
                const shown = collapse(onTheLine(textOf(chars)));
                if (structure.length > 0 || chars.some(formatted) || shown !== collapse(onTheLine(want))) {
                    failures.add("not the pasted text", { html, markdown, shown, want, structure });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// Depth: below 256 elements there is text only; quotes and lists go 16 deep.
// ---------------------------------------------------------------------------

describe("content pasted from below the depth limit is read as its text", () => {
    const wrap = (depth: number, inner: string, tag = "div"): string => `${`<${tag}>`.repeat(depth)}${inner}${`</${tag}>`.repeat(depth)}`;

    it("keeps the words in their order, with a space where a block ended", () => {
        const markdown = converted(wrap(300, "<p>eins</p><p>zwei <b>fett</b></p><ul><li>drei</li><li>vier</li></ul><h2>fünf</h2>"));
        const { chars, structure } = read(markdown);

        expect(textOf(chars)).toBe("eins zwei fett drei vier fünf");
        expect(structure).toEqual([]);
        expect(chars.some(formatted)).toBe(false);
    });

    it("keeps the formatting that stands above the limit, and adds none from below it", () => {
        const markdown = converted(`<p><b>${wrap(300, "tief <i>kursiv</i> <code>code</code>", "span")}</b></p>`);
        const { chars, structure } = read(markdown);

        expect(textOf(chars)).toBe("tief kursiv code");
        expect(structure).toEqual([]);
        expect(chars.every((char) => char.b && !char.i && !char.code && !char.s && !char.link)).toBe(true);
    });

    it("is still read with its blocks and its formatting just above the limit", () => {
        const markdown = converted(wrap(200, "<p>eins</p><p>zwei <b>fett</b></p>"));

        expect(markdown).toBe("eins\n\nzwei **fett**");
    });

    it(
        "at random",
        () => {
            const next = seededRandom(SEED + 83);
            const failures = new Failures();
            for (let run = 0; run < RUNS.deep && !failures.full; run += 1) {
                const depth = 260 + Math.floor(next() * 60);
                const blocks = Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
                    randomRuns(next, 3, PIECES, { b: 0.3, i: 0.3, s: 0.2, code: 0.2, link: 0.2 }),
                );
                const tag = pick(next, ["p", "div", "li", "blockquote", "h3", "pre"] as const);
                const html = wrap(depth, blocks.map((runs) => `<${tag}>${runs.map(htmlOf).join("")}</${tag}>`).join(""));
                const want = collapse(blocks.map((runs) => runs.map((item) => item.text).join("")).join(" "));
                const markdown = converted(html);
                const { chars, structure } = read(markdown);
                if (structure.length > 0 || chars.some(formatted) || collapse(textOf(chars)) !== want) {
                    failures.add("not the pasted text", { depth, tag, blocks, markdown, shown: textOf(chars), want, structure });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("pasted quotes and lists deeper than sixteen levels", () => {
    const CONTAINERS = ["Blockquote", "BulletList", "OrderedList"];
    const LEVELS: readonly (readonly [string, string])[] = [
        ["<blockquote>", "</blockquote>"],
        ["<ul><li>", "</li></ul>"],
        ["<ol><li>", "</li></ol>"],
    ];

    /** How deep quotes and lists go, and the names of everything that is neither. */
    function nestingOf(markdown: string): { deepest: number; odd: string[] } {
        let deepest = 0;
        let depth = 0;
        const odd: string[] = [];
        markdownParser.parse(markdown).iterate({
            enter(node: SyntaxNodeRef) {
                if (CONTAINERS.includes(node.name)) {
                    depth += 1;
                    deepest = Math.max(deepest, depth);
                } else if (STRUCTURE.test(node.name) && !/^(QuoteMark|ListItem|ListMark)$/.test(node.name)) {
                    odd.push(node.name);
                }
            },
            leave(node: SyntaxNodeRef) {
                if (CONTAINERS.includes(node.name)) {
                    depth -= 1;
                }
            },
        });
        return { deepest, odd };
    }

    it.each([
        ["quotes", "<blockquote>", "</blockquote>"],
        ["bullet lists", "<ul><li>", "</li></ul>"],
        ["numbered lists", "<ol><li>", "</li></ol>"],
    ])("%s: sixteen levels are written, and the text of the rest stands in the sixteenth", (_name, open, close) => {
        for (const levels of [15, 16, 17, 40]) {
            const markdown = converted(`${open.repeat(levels)}<p>tief unten</p>${close.repeat(levels)}`);

            expect(nestingOf(markdown)).toEqual({ deepest: Math.min(levels, 16), odd: [] });
            expect(toPlainText(markdown).endsWith("tief unten")).toBe(true);
        }
    });

    it(
        "at random, quotes and lists in one another",
        () => {
            const next = seededRandom(SEED + 97);
            const failures = new Failures();
            for (let run = 0; run < RUNS.nesting && !failures.full; run += 1) {
                const levels = Array.from({ length: 17 + Math.floor(next() * 24) }, () => pick(next, LEVELS));
                const texts = Array.from({ length: 1 + Math.floor(next() * 3) }, () => collapse(randomText(next, 5))).filter((text) => text !== "");
                const html = `${levels.map(([open]) => open).join("")}${texts.map((text) => `<p>${escapeHtml(text)}</p>`).join("")}${levels
                    .map(([, close]) => close)
                    .reverse()
                    .join("")}`;
                const markdown = converted(html);
                const { deepest, odd } = nestingOf(markdown);
                const plain = toPlainText(markdown);
                // Every paragraph is there, whole and in its place.
                let from = 0;
                const inOrder = texts.every((text) => {
                    const at = plain.indexOf(canonicalPlainText(text), from);
                    from = at + text.length;
                    return at >= 0;
                });
                if (texts.length > 0 && (deepest !== 16 || odd.length > 0 || !inOrder)) {
                    failures.add("not sixteen levels with the pasted text", { levels: levels.length, texts, markdown, deepest, odd });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// Formatting that topples: each run undoes the one before it.
// ---------------------------------------------------------------------------

describe("pasted runs whose formatting cannot be written side by side", () => {
    it.each([1, 2, 3, 8, 17, 40, 125])("x and %i times a struck and a bold run that start with a hyphen", (times) => {
        const markdown = converted(`<p>x${"<s>-a</s><b>-b</b>".repeat(times)}</p>`);
        const { chars, structure } = read(markdown);

        expect(textOf(chars)).toBe(`x${"-a-b".repeat(times)}`);
        expect(structure).toEqual([]);
        // What stays formatted is formatted as it was pasted: nothing bold that was struck, nothing struck that was bold.
        const want = shownOf([{ text: "x", ...PLAIN }, ...Array.from({ length: times }, () => [{ text: "-a", ...PLAIN, s: true }, { text: "-b", ...PLAIN, b: true }]).flat()]);
        expect(formatProblem(want, chars)).toBeNull();
    });

    it(
        "at random: runs that start and end with what Markdown reads as punctuation",
        () => {
            const next = seededRandom(SEED + 113);
            const failures = new Failures();
            const edges = ["-", "*", "_", "~", ".", "(", ")", "a", " "] as const;
            for (let run = 0; run < RUNS.toppling && !failures.full; run += 1) {
                const runs: Run[] = Array.from({ length: 2 + Math.floor(next() * 30) }, () => {
                    const kind = pick(next, ["b", "i", "s"] as const);
                    return { ...PLAIN, text: `${pick(next, edges)}${pick(next, ["a", "b", "Wort"] as const)}${pick(next, edges)}`, [kind]: true };
                });
                const html = `<p>x${runs.map(htmlOf).join("")}</p>`;
                const want = shownOf([{ text: "x", ...PLAIN }, ...runs]);
                const markdown = converted(html);
                const got = read(markdown);
                const problem =
                    got.structure.length > 0
                        ? "a block nobody pasted"
                        : textOf(got.chars) !== textOf(want)
                          ? "not the pasted text"
                          : formatProblem(want, got.chars);
                if (problem !== null) {
                    failures.add(problem, { html, markdown, shown: textOf(got.chars), want: textOf(want) });
                }
            }
            failures.check();
        },
        LOOP_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------
// Whole documents: such as nobody writes, and such as programs do.
// ---------------------------------------------------------------------------

/**
 * The letters of a text and the angle brackets in it, in their order. The plain
 * text writes headings in capitals and an angle bracket as a quotation mark,
 * and puts signs of its own in front of an entry and between cells.
 */
function lettersOf(text: string): string {
    return text.toLowerCase().replace(/‹/g, "<").replace(/›/g, ">").replace(/[^a-z<>]/g, "");
}

/**
 * The text of a piece of HTML as the platform's parser has it, without the
 * elements a paste leaves out. For a picture that is the words written for it.
 */
function textIn(html: string): string {
    const waiting: Node[] = [new DOMParser().parseFromString(html, "text/html").documentElement];
    let text = "";
    for (let node = waiting.pop(); node !== undefined; node = waiting.pop()) {
        if (node instanceof Text) {
            text += node.data;
        } else if (node instanceof HTMLImageElement) {
            text += node.alt;
        } else if (node instanceof Element && !isDropped(node.localName)) {
            waiting.push(...Array.from(node.childNodes).reverse());
        }
    }
    return text;
}

const RAW = /HTML|Comment|ProcessingInstruction/;
const DOCUMENTS = [
    ["left open, crossed and broken", randomMarkup, RUNS.markup, 0.7],
    ["in perfect order, deep inside one another", randomTree, RUNS.tree, 1],
] as const;

describe("pasted documents are read with every word in its order, and without a tag", () => {
    it.each(DOCUMENTS)(
        "random markup %s",
        (_name, build, runs, share) => {
            const next = seededRandom(SEED + 131);
            const failures = new Failures();
            let read = 0;
            for (let run = 0; run < runs && !failures.full; run += 1) {
                const html = build(next);
                const { markdown } = readPaste(html);
                if (markdown === null) {
                    continue;
                }
                read += 1;
                const { names } = nodesOf(markdown);
                const plain = readMarkdown(markdown).projection?.text ?? null;
                if (plain === null || names.some((name) => RAW.test(name)) || lettersOf(plain) !== lettersOf(textIn(html))) {
                    failures.add("not the pasted document", { html, markdown, plain, text: textIn(html) });
                }
            }
            failures.check();
            // Some of it is too much for a parser, and says so. Most of it is not.
            expect(read).toBeGreaterThan(runs * share - 1);
        },
        LOOP_TIMEOUT_MS,
    );

    it.each(REAL_DOCUMENTS.map((document) => [document.name, document] as const))(
        "%s",
        (_name, { build, ends }) => {
            const html = build(60_000);
            const markdown = converted(html);

            const { chars } = read(markdown);
            expect(lettersOf(textOf(chars))).toBe(lettersOf(textIn(html)));
            expect(nodesOf(markdown).names.filter((name) => RAW.test(name))).toEqual([]);
            expect(linked(markdown).filter((link) => !checkUrl(link.address, "link").allowed)).toEqual([]);
            expect(markdown.endsWith(ends)).toBe(true);
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("pasted documents in a field", () => {
    /** Where the caret stands, marked by a bar. */
    const PLACES = ["vorher\n\n|\n\nnachher", "vorher | nachher", "vorher|nachher", "- vorher\n- |\n- nachher", "> vorher\n>\n> |\n\nnachher", "# vorher|\n\nnachher", "1. vorher\n2. nach|her"];
    const WORDS = "nur text";

    it(
        "random markup at random places: it is all there, or the clipboard's text is, and so is what was around it",
        () => {
            const next = seededRandom(SEED + 149);
            const failures = new Failures();
            const view = mount("");
            let formattedPastes = 0;
            for (let run = 0; run < RUNS.placed && !failures.full; run += 1) {
                const place = pick(next, PLACES);
                const caret = place.indexOf("|");
                const html = (next() < 0.5 ? randomMarkup : randomTree)(next);
                view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: place.replace("|", "") }, selection: { anchor: caret } });

                paste(view, { "text/plain": WORDS, "text/html": html });

                const reading = view.state.field(fieldReading);
                const [before, after] = [place.slice(0, caret), place.slice(caret)].map((text) => text.replace(/[^a-z]/g, "")) as [string, string];
                const found = lettersOf(reading.plainText);
                const inside = found.slice(before.length, found.length - after.length);
                const asPasted = inside === lettersOf(textIn(html));
                formattedPastes += asPasted ? 1 : 0;
                if (reading.kind !== "formatted" || !found.startsWith(before) || !found.endsWith(after) || !(asPasted || inside === lettersOf(WORDS))) {
                    failures.add("not what was pasted, or not what was there", { place, html, doc: docOf(view), found });
                }
            }
            failures.check();
            expect(formattedPastes).toBeGreaterThan(RUNS.placed / 2);
        },
        LOOP_TIMEOUT_MS,
    );

    it.each(REAL_DOCUMENTS.map((document) => [document.name, document] as const))("%s, some of it: it is formatted", (_name, { build, ends }) => {
        const html = build(build(0).length + 9000);
        const view = mount("vorher\n\n");
        view.dispatch({ selection: { anchor: 8 } });

        paste(view, { "text/plain": WORDS, "text/html": html });

        expect(docOf(view)).toBe(`vorher\n\n${converted(html)}`);
        expect(docOf(view).endsWith(ends)).toBe(true);
        expect(view.state.field(fieldReading).kind).toBe("formatted");
    });

    it.each(REAL_DOCUMENTS.map((document) => [document.name, document] as const))("%s, as long as it may be: the clipboard's text goes in", (_name, { build }) => {
        const html = build(MAX_PASTE_HTML_LENGTH);
        // It is converted. A field has no room for that much Markdown.
        expect(converted(html).length).toBeGreaterThan(10_000);
        const view = mount("vorher ");
        view.dispatch({ selection: { anchor: 7 } });

        paste(view, { "text/plain": WORDS, "text/html": html });

        expect(docOf(view)).toBe(`vorher ${WORDS}`);
    });
});
