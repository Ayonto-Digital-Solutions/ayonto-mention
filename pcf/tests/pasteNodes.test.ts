/**
 * How the pasted document is read: through the prototypes and never by asking
 * a node, and never further than the limits allow.
 *
 * A pasted document can answer for itself — a form hands out its controls in
 * place of its own properties. The DOM of the test environment does not do
 * that, so the first block puts the names there and shows that they take: a
 * walk that asks the form goes round in circles, and is ended. The second
 * block converts markup made of such names and holds two things against it:
 * the result is what it is without the names, and not one of them was asked.
 *
 * The rest is the bound that holds whatever the names missed, and what a
 * caller gets when a conversion cannot be done.
 */
import { renderBlocks } from "../src/domain/paste/blocks";
import { collectBlocks } from "../src/domain/paste/collect";
import {
    MAX_ATTRIBUTE_CHARACTERS,
    MAX_NODE_READS,
    MAX_PASTE_HTML_LENGTH,
    TooManyNodes,
    attributeOf,
    charactersOf,
    countCharacters,
    partsOf,
    readPasted,
    readsOf,
} from "../src/domain/paste/nodes";
import type { PastedElement, PastedNode } from "../src/domain/paste/nodes";
import * as entry from "../src/domain/pasteToMarkdown";
import { pasteToMarkdown, readPaste } from "../src/domain/pasteToMarkdown";
import type { UrlPolicy } from "../src/domain/urlPolicy";

import { AskedInCircles, QUESTIONS_AT_MOST, answerByName, noNames, parseIntoNamedForms } from "./support/formNames";
import type { Names } from "./support/formNames";
import { converted } from "./support/paste";
import { pasteVectors as vectors } from "./support/pasteVectors";
import type { PasteVector } from "./support/pasteVectors";

/** The vectors whose markup is made of forms that answer for themselves. */
const NAMED = "form names: ";

function parse(html: string): Document {
    return new DOMParser().parseFromString(html, "text/html");
}

function find(document: Document, selector: string): Element {
    const found = document.querySelector(selector);
    if (found === null) {
        throw new Error(`The test document holds no ${selector}.`);
    }
    return found;
}

/** The records pasted HTML is read into. */
function read(html: string, limit?: number, characterLimit?: number): PastedElement {
    const root = readPasted(html, limit, characterLimit);
    if (root === null) {
        throw new Error("The parser gave a document without a root element.");
    }
    return root;
}

function policyOf(vector: PasteVector): UrlPolicy | undefined {
    return vector.allowedImageHosts === undefined ? undefined : { allowedImageHosts: vector.allowedImageHosts };
}

afterEach(() => {
    jest.restoreAllMocks();
});

describe("the forms of a test document, made to answer like a browser's", () => {
    it("hand out a control in place of the previous sibling", () => {
        const document = parse('<pre><form id="f"></form><input form="f" name="previousSibling"></pre>');
        const form = find(document, "form");
        const input = find(document, "input");

        expect(form.previousSibling).toBeNull();
        const names = answerByName(document);

        expect(names.given).toEqual(["previousSibling"]);
        expect(form.previousSibling).toBe(input);
        expect(input.previousSibling).toBe(form);
        expect(names.asked).toEqual(["previousSibling"]);
    });

    it("send a walk that asks them round in circles, and end it", () => {
        const document = parse('<pre><form id="f"></form><input form="f" name="previousSibling"></pre>');
        const form = find(document, "form");
        const names = answerByName(document);
        const walk = (): number => {
            let steps = 0;
            for (let node: Node | null = form; node !== null; node = node.previousSibling) {
                steps += 1;
            }
            return steps;
        };

        expect(walk).toThrow(AskedInCircles);
        expect(names.asked).toHaveLength(QUESTIONS_AT_MOST + 1);
    });

    it("hand out a list where controls share a name, also for controls that stand around the form", () => {
        const document = parse(
            '<fieldset form="f" name="childNodes"><fieldset form="f" name="childNodes"><form id="f">x</form></fieldset></fieldset>'
        );
        const form = find(document, "form");
        const outer = find(document, "fieldset");
        answerByName(document);
        const inside: unknown = form.childNodes;

        expect(Array.isArray(inside)).toBe(true);
        expect(inside).toHaveLength(2);
        expect((inside as Element[])[0]).toBe(outer);
    });

    it("hand out controls under their id as under their name, and whatever the name is", () => {
        const document = parse('<form><input id="nodeType"><input name="getAttribute"><img name="localName"></form>');
        const form = find(document, "form");
        const [byId, byName, image] = [find(document, "#nodeType"), find(document, "[name=getAttribute]"), find(document, "img")];
        const names = answerByName(document);

        // The image is handed out twice: by the form it stands in, and by the document.
        expect(names.given).toEqual(["nodeType", "getAttribute", "localName", "localName"]);
        expect(form.nodeType).toBe(byId);
        expect(Reflect.get(form, "getAttribute")).toBe(byName);
        expect(form.localName).toBe(image);
    });

    it("leave a control alone that names a form that is none", () => {
        const document = parse('<form><p id="p"></p></form><input form="p" name="lastChild"><input form="nowhere" name="lastChild">');

        expect(answerByName(document).given).toEqual([]);
    });

    it("answer for the document as well", () => {
        const document = parse('<form name="documentElement">a</form><img name="body">');
        const [form, image] = [find(document, "form"), find(document, "img")];
        const names = answerByName(document);

        expect(names.given).toEqual(["documentElement", "body"]);
        expect(document.documentElement).toBe(form);
        expect(document.body).toBe(image);
    });
});

describe("pasted markup whose forms answer for themselves", () => {
    const named = vectors.filter((vector) => vector.name.startsWith(NAMED));
    let names: Names;

    beforeEach(() => {
        names = noNames();
        parseIntoNamedForms(names);
    });

    it("is what a row of vectors is about", () => {
        expect(named.length).toBeGreaterThanOrEqual(8);
    });

    it.each(named.map((vector) => [vector.name, vector] as const))("%s: converts as without the names, and asks none", (_name, vector) => {
        expect(converted(vector.html, policyOf(vector))).toBe(vector.markdown);
        expect(names.given).not.toEqual([]);
        expect(names.asked).toEqual([]);
    });

    it.each([
        "previousSibling", "nextSibling", "firstChild", "lastChild", "childNodes", "children", "parentNode",
        "firstElementChild", "lastElementChild", "nextElementSibling", "previousElementSibling", "nodeType",
        "nodeName", "localName", "tagName", "textContent", "data", "attributes", "getAttribute", "hasAttribute",
        "querySelector", "querySelectorAll", "style", "hidden", "ownerDocument",
    ])("a form with a control named %s is read as one without", (name) => {
        const html = (control: string): string =>
            `<div>before<form id="f" style="color:red">a <b>b</b>${control}<p>c</p></form>` +
            `<pre>d<form id="g">e</form>${control.replace("<input", '<input form="g"')}f</pre>` +
            `<table><tr><td>g</td><td><form>h${control}${control}</form></td></tr></table></div>`;
        const expected = "before\n\na **b**\n\nc\n\n```\ndef\n```\n\n| g | h |\n| --- | --- |";

        expect(converted(html(`<input name="${name}">`))).toBe(expected);
        expect(converted(html(`<input id="${name}">`))).toBe(expected);
        // In each conversion: the first form, the one in the code block, and once for the two in the cell.
        expect(names.given.filter((given) => given === name)).toHaveLength(2 * 3);
        expect(names.asked).toEqual([]);
    });

    it("converts every vector as it is converted without the names in place", () => {
        for (const vector of vectors) {
            expect([vector.name, converted(vector.html, policyOf(vector))]).toEqual([vector.name, vector.markdown]);
        }
        expect(names.asked).toEqual([]);
    });

    it("reads the document below a root that answers to another name", () => {
        const html = '<p>before</p><form name="documentElement">inside</form><img name="body"><p>after</p>';

        expect(converted(html)).toBe("before\n\ninside\n\nafter");
        expect(names.given).toEqual(["documentElement", "body"]);
        expect(names.asked).toEqual([]);
    });
});

describe("the records a document is read into", () => {
    /** Every record below and including `node`. */
    function recordsBelow(node: PastedNode): PastedNode[] {
        return node.kind === "element" ? [node, ...partsOf(node).flatMap(recordsBelow)] : [node];
    }

    it("hold a kind, a name or a text, and nothing a node could be reached through", () => {
        const records = recordsBelow(read('<div class="x" style="color:red">a<!-- b --><b>c</b><form><input name="d"></form></div>'));

        expect(records.map((record) => Object.keys(record).join())).toEqual([
            "kind,name", "kind,name", "kind,name", "kind,name", "kind,text", "kind", "kind,name", "kind,text", "kind,name", "kind,name",
        ]);
        for (const record of records) {
            expect(Object.values(record).every((value) => typeof value === "string")).toBe(true);
            expect(Object.getOwnPropertySymbols(record)).toEqual([]);
            expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
        }
    });

    it("name their elements as the parser wrote them and keep their text as it stands", () => {
        const root = read("<P>a &amp; b</P><svg><foreignObject></foreignObject></svg>");

        expect(recordsBelow(root).map((record) => (record.kind === "element" ? record.name : record.kind))).toEqual([
            "html", "head", "body", "p", "text", "svg", "foreignObject",
        ]);
        expect(recordsBelow(root).find((record) => record.kind === "text")).toEqual({ kind: "text", text: "a & b" });
    });

    it("answer for an attribute with its value, and with nothing where there is none", () => {
        const paragraph = recordsBelow(read('<p class="x" hidden>a</p>'))[3] as PastedElement;

        expect(paragraph.name).toBe("p");
        expect(attributeOf(paragraph, "class")).toBe("x");
        expect(attributeOf(paragraph, "hidden")).toBe("");
        expect(attributeOf(paragraph, "style")).toBeNull();
    });

    it("are known only where they were read", () => {
        const made: PastedElement = { kind: "element", name: "p" };

        expect(() => partsOf(made)).toThrow(TypeError);
        expect(() => attributeOf(made, "class")).toThrow(TypeError);
        expect(() => readsOf(made)).toThrow(TypeError);
        expect(() => charactersOf(made)).toThrow(TypeError);
        expect(() => collectBlocks({ ...read("<p>a</p>") }, {})).toThrow(TypeError);
    });
});

describe("how many nodes one conversion reads", () => {
    /** The nodes read for a conversion, from the parsing to the last block. */
    function readsFor(html: string, policy: UrlPolicy = {}): number {
        const root = read(html);
        collectBlocks(root, policy);
        return readsOf(root);
    }

    it("counts every node it takes from the document", () => {
        // html, head, body, p and the text.
        expect(readsOf(read("<p>a</p>"))).toBe(5);
        expect(() => read("<p>a</p>", 5)).not.toThrow();
        expect(() => read("<p>a</p>", 4)).toThrow(TooManyNodes);
    });

    it("counts every node it hands on to the conversion, each time it does", () => {
        // What html holds (2), what body holds (1), and what the paragraph holds twice:
        // once to look for the marker of a Word list, once to read it.
        expect(readsFor("<p>a</p>")).toBe(5 + 2 + 1 + 1 + 1);
        expect(() => collectBlocks(read("<p>a</p>", 10), {})).not.toThrow();
        expect(() => collectBlocks(read("<p>a</p>", 9), {})).toThrow(TooManyNodes);
    });

    it("allows four reads for every character of the longest HTML it accepts", () => {
        expect(MAX_PASTE_HTML_LENGTH).toBe(256000);
        expect(MAX_NODE_READS).toBe(4 * MAX_PASTE_HTML_LENGTH);
        expect(entry.MAX_PASTE_HTML_LENGTH).toBe(MAX_PASTE_HTML_LENGTH);
    });

    it("needs no more than one for a character of any vector", () => {
        // The document around the markup — html, head, body — is read whatever is pasted.
        const AROUND = 8;
        const most = vectors.map((vector) => [vector.name, (readsFor(vector.html, policyOf(vector)) - AROUND) / Math.max(1, vector.html.length)] as const);

        // Three short tables come to a little more by the cells that are not in them:
        // about a hundred in the first two, one in the third.
        expect(most.filter(([, reads]) => reads > 1).map(([name]) => name)).toEqual([
            "table with more columns than a table may have",
            "table with exactly a hundred columns",
            "table rows without closing tags",
        ]);
    });

    it.each([
        ["text between the shortest elements", (size: number) => "<s>a".repeat(size)],
        ["the same in a code block", (size: number) => "<pre>" + "<s>a".repeat(size)],
        ["the same in a code block in a list item in a cell", (size: number) => "<table><td>x<td><ul><li><pre>" + "<s>a".repeat(size)],
        ["paragraphs of one letter", (size: number) => "<p>a".repeat(size)],
        ["paragraphs of one letter in a cell", (size: number) => "<table><td>x<td>" + "<p>a".repeat(size)],
        ["list items of one letter in a cell", (size: number) => "<table><td>x<td><ul>" + "<li>a".repeat(size)],
        ["list items of one letter", (size: number) => "<ul>" + "<li>a".repeat(size)],
        ["cells of one letter", (size: number) => "<table>" + "<tr><td>a<td>b".repeat(size)],
        ["rows of one cell", (size: number) => "<table>" + "<tr><td>a".repeat(size)],
        ["line breaks", (size: number) => "<br>".repeat(size)],
        ["comments", (size: number) => "<p>" + "<!---->".repeat(size)],
    ])("needs less than two for a character of dense markup of one kind: %s", (_name, build) => {
        const html = build(2000);

        expect(readsFor(html) / html.length).toBeLessThan(2);
    });

    describe("where one search is made inside another", () => {
        // A paragraph is searched for the marker of a Word list down to its last
        // node, and so is every paragraph around it. A table keeps the paragraph
        // it stands in open, so paragraphs of one letter in its cell are
        // searched once for every paragraph around the table.
        const PARAGRAPHS = 2000;
        const around = (levels: number): string => "<p><table><td>x<td>".repeat(levels) + "<table><td>x<td>" + "<p>a".repeat(PARAGRAPHS);
        const forACharacter = (levels: number): number => readsFor(around(levels)) / around(levels).length;

        it.each([1, 2, 3, 4, 5])("needs half a read more for a character with paragraph %d around a table", (levels) => {
            // A paragraph and its letter, four characters, are handed on once more.
            const more = readsFor(around(levels)) - readsFor(around(levels - 1));

            expect(more).toBeGreaterThanOrEqual(2 * PARAGRAPHS);
            expect(more).toBeLessThan(2 * PARAGRAPHS + 100);
        });

        it("has room for four such levels, and not for five", () => {
            expect(forACharacter(0)).toBeLessThan(2);
            expect(forACharacter(1)).toBeGreaterThan(2);
            expect(forACharacter(4)).toBeLessThan(4);
            expect(forACharacter(5)).toBeGreaterThan(4);
        });
    });

    describe("of a table that is filled up", () => {
        /** One cell across `columns`, and `rows` rows of one cell below it. */
        const table = (columns: number, rows: number): string => `<table><tr><td colspan=${columns}>a${"<tr><td>b".repeat(rows)}</table>`;

        /** What one more row of one cell costs in a table of this width. */
        const row = (columns: number): number => readsFor(table(columns, 51)) - readsFor(table(columns, 50));

        it("counts every cell that is written without being there", () => {
            expect(row(3)).toBe(row(2) + 1);
            expect(row(100)).toBe(row(2) + 98);
        });

        it("counts nothing for a row that has all its cells", () => {
            const full = (rows: number): number => readsFor(`<table>${"<tr><td>a<td>b".repeat(rows)}</table>`);
            const short = (rows: number): number => readsFor(`<table><tr><td>a<td>b${"<tr><td>a".repeat(rows)}</table>`);
            // A cell and its letter are read as often as the cell and the letter beside it.
            const reads = full(2) - full(1);
            const readsOfOne = short(2) - short(1) - 1;

            expect(reads - readsOfOne).toBeLessThan(readsOfOne);
            expect(full(51) - full(50)).toBe(reads);
        });

        it("counts a column that a cell from above reaches down into, once", () => {
            const below = (span: number, rows: number): number =>
                readsFor(`<table><tr><td rowspan=${span}>a<td>b${"<tr><td>c".repeat(rows)}</table>`);

            // A row of one cell in a table of two columns, whichever of them is the empty one.
            expect(below(60, 51) - below(60, 50)).toBe(row(2));
            expect(below(1, 51) - below(1, 50)).toBe(row(2));
        });

        it("counts while a row is laid out, and so in a table that is given up for its width as well", () => {
            // One cell across a hundred columns and down a hundred rows, and one more in
            // each of them: every row goes through all of it before it is known to be too wide.
            const block = (rows: number): string => `<tr><td colspan=100 rowspan=100>a${"<tr><td>b".repeat(rows)}`;
            const wide = (blocks: number): string => `<table>${block(99).repeat(blocks)}</table>`;

            expect(readsFor(`<table>${block(51)}</table>`) - readsFor(`<table>${block(50)}</table>`)).toBeGreaterThan(100);
            expect(readPaste(wide(1)).markdown).toMatch(/^a\n\nb\n\nb/);
            expect(wide(200).length).toBeLessThan(MAX_PASTE_HTML_LENGTH);
            expect(readPaste(wide(200))).toEqual({ markdown: null, failure: "too-many-nodes" });
        });

        it("gives up where that is more than a conversion reads", () => {
            const html = table(100, 20_000);

            expect(html.length).toBeLessThan(MAX_PASTE_HTML_LENGTH);
            expect(readPaste(html)).toEqual({ markdown: null, failure: "too-many-nodes" });
            expect(readPaste(table(100, 2000)).failure).toBeNull();
            expect(readPaste(table(2, 20_000)).failure).toBeNull();
        });
    });

    it("needs more where the parser adds to what is written, which is what the limit is for", () => {
        // An `s` that is never closed is opened again in every paragraph, up to
        // three of a kind beside the one that is written: five elements and a
        // text for seven characters.
        const html = "<table><td>x<td>" + "<p><s>a".repeat(2000);

        expect(readsFor(html) / html.length).toBeGreaterThan(2);
        expect(readPaste(html).failure).toBeNull();
    });

    it("stops at markup that grows in the parser", () => {
        // Formatting that is still open when its paragraph ends is opened again in
        // the next one, by the parser: every paragraph of four characters brings
        // twenty elements nobody wrote.
        const formats = Array.from({ length: 20 }, (_, index) => `<b x${index}>`).join("");
        const html = "<p>" + formats + "a" + "<p>a".repeat(50);
        const nodes = readsOf(read(html, Number.POSITIVE_INFINITY));

        expect(nodes).toBeGreaterThan(20 * 50);
        expect(nodes).toBeGreaterThan(2 * html.length);
        expect(() => read(html, 20 * 50)).toThrow(TooManyNodes);
    });

    describe("of a document made to be read over and over", () => {
        // A paragraph is searched for the marker of a Word list, down to its last
        // node. Paragraphs inside each other — which takes an element like
        // `marquee` between them — are each searched down to the same last nodes.
        const again = (levels: number, nodes: number): string =>
            '<p style="mso-list:l0 level1 lfo1"><marquee>'.repeat(levels) + "a" + "<!---->".repeat(nodes);

        it("converts it while that stays within the limit", () => {
            const html = again(100, 5000);

            expect(readsFor(html)).toBeGreaterThan(100 * 5000);
            expect(readPaste(html)).toEqual({ markdown: "a", failure: null });
        });

        it("gives up in order beyond it, without an error and without Markdown", () => {
            const html = again(100, 12000);

            expect(html.length).toBeLessThan(MAX_PASTE_HTML_LENGTH);
            expect(100 * 12000).toBeGreaterThan(MAX_NODE_READS);
            expect(readPaste(html)).toEqual({ markdown: null, failure: "too-many-nodes" });
            expect(pasteToMarkdown(html)).toBe("");
        });
    });
});

describe("how much of the attributes one conversion reads and writes", () => {
    /** The characters of attribute values counted for a conversion, from the reading to the last line, however many they are. */
    function charactersFor(html: string, policy: UrlPolicy = {}): number {
        const root = read(html, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
        renderBlocks(collectBlocks(root, policy), (characters) => countCharacters(root, characters));
        return charactersOf(root);
    }

    /**
     * Why a conversion gave up, and that it gave no Markdown. Not the reading
     * itself: where a limit fails to hold, that is millions of characters, and
     * a test that fails should not have to print them.
     */
    function gaveUp(html: string): [string | null, boolean] {
        const reading = readPaste(html);
        return [reading.failure, reading.markdown === null];
    }

    /** The first element in the body of what is read. */
    function first(html: string, characterLimit?: number): [PastedElement, PastedElement] {
        const root = read(html, undefined, characterLimit);
        return [root, partsOf(partsOf(root)[1] as PastedElement)[0] as PastedElement];
    }

    it("counts the length of a value every time it is asked, and nothing where there is no value", () => {
        const [root, paragraph] = first('<p class="abc" hidden>a</p>');

        expect(charactersOf(root)).toBe(0);
        expect(attributeOf(paragraph, "class")).toBe("abc");
        expect(charactersOf(root)).toBe(3);
        expect(attributeOf(paragraph, "class")).toBe("abc");
        expect(charactersOf(root)).toBe(6);
        expect(attributeOf(paragraph, "hidden")).toBe("");
        expect(attributeOf(paragraph, "style")).toBeNull();
        expect(charactersOf(root)).toBe(6);
    });

    it("counts a value by its length as the limit on the HTML counts, and all of it however long it is", () => {
        const [root, paragraph] = first(`<p class="a\u{1F600}" title="${"b".repeat(100_000)}">a</p>`);

        expect(attributeOf(paragraph, "class")).toHaveLength(3);
        expect(charactersOf(root)).toBe(3);
        expect(attributeOf(paragraph, "title")).toHaveLength(100_000);
        expect(charactersOf(root)).toBe(100_003);
    });

    it("counts what is used once more without being asked for, against the same limit", () => {
        const [root, paragraph] = first('<p class="abc">a</p>', 5);

        countCharacters(paragraph, 2);
        expect(charactersOf(root)).toBe(2);
        expect(attributeOf(paragraph, "class")).toBe("abc");
        expect(() => {
            countCharacters(root, 1);
        }).toThrow(TooManyNodes);
        expect(() => {
            countCharacters({ kind: "element", name: "p" }, 1);
        }).toThrow(TypeError);
    });

    it("hands on a value up to the last character that is allowed, and none beyond", () => {
        const [, within] = first('<p class="abc">a</p>', 6);
        const [, beyond] = first('<p class="abc">a</p>', 2);

        expect(attributeOf(within, "class")).toBe("abc");
        expect(attributeOf(within, "class")).toBe("abc");
        expect(() => attributeOf(within, "class")).toThrow(TooManyNodes);
        expect(() => attributeOf(beyond, "class")).toThrow(TooManyNodes);
    });

    it("counts what the conversion asks and writes: a style twice, the address of a link twice, that of an image once", () => {
        // The style of what stands in a paragraph is asked once to look for the
        // marker of a Word list and once to convert it.
        expect(charactersFor('<p><span style="color:red">a</span></p>')).toBe(2 * "color:red".length);
        // The address of a link is asked once and counts once more where it is written.
        expect(charactersFor('<p><a href="https://example.com/">a</a></p>')).toBe(2 * "https://example.com/".length);
        // An image stands where it was asked and nowhere else.
        expect(charactersFor('<p><img src="https://example.com/a.png" alt="abc"></p>')).toBe("https://example.com/a.png".length + "abc".length);
        expect(charactersFor("<p>a</p>")).toBe(0);
        // An address that is refused is asked for and never written.
        expect(charactersFor('<p><a href="javascript:alert(1)">a</a></p>')).toBe("javascript:alert(1)".length);
    });

    it("needs less than two for a character where the text is nothing but links, however long their addresses are", () => {
        // Each link has an address of its own: links to one address that stand side
        // by side are written as one, and the address once.
        const links = (length: number): string => {
            const link = (index: number): string => `<a href="${`https://example.com/${index}/`.padEnd(length, "a")}">x</a> `;
            const count = Math.floor((MAX_PASTE_HTML_LENGTH - 10) / link(0).length);
            return "<p>" + Array.from({ length: count }, (_unused, index) => link(index)).join("");
        };

        for (const length of [30, 100, 4000]) {
            const html = links(length);
            const perCharacter = charactersFor(html) / html.length;

            expect(html.length).toBeGreaterThan(MAX_PASTE_HTML_LENGTH - 5000);
            expect([length, perCharacter > 1, perCharacter < 2]).toEqual([length, true, true]);
            expect([length, readPaste(html).failure]).toEqual([length, null]);
        }
    });

    it("counts the address again for every round that takes formatting off its line", () => {
        // "re**-use**" would show its asterisks, so the bold is dropped and the
        // line is written out a second time.
        const html = '<p><a href="https://example.com/">re<b>-use</b></a></p>';

        expect(converted(html)).toBe("[re-use](https://example.com/)");
        expect(charactersFor(html)).toBe(3 * "https://example.com/".length);
    });

    it("counts the address again where its line would have read as a link definition", () => {
        // "[`a]:b`](…)" begins with a label and a colon, so the line is written once
        // more, with its code as text.
        const html = '<p><a href="https://example.com/"><code>a]:b</code></a></p>';

        expect(converted(html)).toBe("[a\\]:b](https://example.com/)");
        expect(charactersFor(html)).toBe(60);
        expect(3 * "https://example.com/".length).toBe(60);
    });

    it("allows four characters for every character of the longest HTML it accepts", () => {
        expect(MAX_ATTRIBUTE_CHARACTERS).toBe(4 * MAX_PASTE_HTML_LENGTH);
    });

    it("needs no more than two for a character of any vector", () => {
        const most = vectors.map((vector) => [vector.name, charactersFor(vector.html, policyOf(vector)) / Math.max(1, vector.html.length)] as const);

        expect(most.filter(([, characters]) => characters > 2)).toEqual([]);
    });

    describe("of the markup Word writes", () => {
        const PARAGRAPH =
            '<p class=MsoNormal style="margin-top:0cm;margin-right:0cm;margin-bottom:8.0pt;margin-left:0cm;line-height:107%">' +
            '<span lang=EN-GB style="font-size:11.0pt;line-height:107%;font-family:&quot;Calibri&quot;,sans-serif;mso-ansi-language:EN-GB">' +
            "Some words of a sentence, as they are written. </span>" +
            '<b style="mso-bidi-font-weight:normal"><span lang=EN-GB style="font-size:11.0pt;color:#C00000">bold</span></b></p>\n';
        const ITEM =
            "<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]>" +
            "<span style='font-family:Symbol;mso-fareast-font-family:Symbol;mso-bidi-font-family:Symbol'><span style='mso-list:Ignore'>·" +
            "<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>" +
            "<span lang=EN-GB style='mso-ansi-language:EN-GB'>An item of a list</span></p>\n";
        const CELL =
            '<td width=100 valign=top style="width:75.0pt;border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt">' +
            '<p class=MsoNormal style="margin-bottom:0cm;line-height:normal"><span style="font-size:10.0pt">x</span></p></td>';
        const ROW = "<tr>" + CELL.repeat(5) + "</tr>";
        const filled = (piece: string, before = "", after = ""): string =>
            before + piece.repeat(Math.floor((MAX_PASTE_HTML_LENGTH - before.length - after.length) / piece.length)) + after;

        it.each([
            ["paragraphs", filled(PARAGRAPH)],
            ["items of a list", filled(ITEM)],
            ["rows of a table", filled(ROW, "<table>", "</table>")],
        ])("needs less than two for a character of HTML, and is converted at the longest: %s", (_name, html) => {
            expect(html.length).toBeGreaterThan(MAX_PASTE_HTML_LENGTH - ROW.length);
            expect(charactersFor(html) / html.length).toBeLessThan(2);
            expect(readPaste(html).failure).toBeNull();
        });

        it("needs less than three where four searches are made inside one another", () => {
            // As with the nodes: a table keeps the paragraph it stands in open, and
            // what stands in its cell is searched once for every paragraph around it.
            const around = (levels: number): string => filled(PARAGRAPH, "<p><table><td>x<td>".repeat(levels));
            const forACharacter = (levels: number): number => charactersFor(around(levels)) / around(levels).length;

            expect(forACharacter(0)).toBeLessThan(1);
            expect(forACharacter(4)).toBeGreaterThan(2);
            expect(forACharacter(4)).toBeLessThan(3);
            expect(readPaste(around(4)).failure).toBeNull();
        });
    });

    describe("of formatting that the parser opens again in every paragraph", () => {
        // An element of formatting that is still open when its paragraph ends is
        // opened again in the next one, by the parser, with all its attributes.
        // So one attribute that is written once stands on any number of elements.
        const styled = (length: number, paragraphs: number): string =>
            `<p><b style="mso-x:${"a".repeat(length - "mso-x:".length)}">x` + "<p>a".repeat(paragraphs);
        const address = (length: number): string => "https://example.com/" + "a".repeat(length - "https://example.com/".length);
        const linked = (length: number, paragraphs: number): string => `<p><a href="${address(length)}">x` + "<p>a".repeat(paragraphs);

        it("reads a long style twice for every paragraph: the length times the paragraphs, not their sum", () => {
            expect(charactersFor(styled(1000, 100))).toBe(2 * 1000 * 101);
            expect(charactersFor(styled(1000, 200))).toBe(2 * 1000 * 201);
            expect(charactersFor(styled(2000, 100))).toBe(2 * 2000 * 101);
            expect(charactersFor(styled(100_000, 2))).toBe(2 * 100_000 * 3);
            expect(charactersFor(styled(2000, 200)) / styled(2000, 200).length).toBeGreaterThan(100);
        });

        it("converts such markup up to the last character that is allowed, and not one paragraph further", () => {
            // 2 x 1000 x 512 is the limit to the character.
            expect(2 * 1000 * (511 + 1)).toBe(MAX_ATTRIBUTE_CHARACTERS);
            expect(readPaste(styled(1000, 511)).failure).toBeNull();
            expect(gaveUp(styled(1000, 512))).toEqual(["too-many-nodes", true]);
        });

        it("reads a long address once for every paragraph, and writes it into each", () => {
            const html = linked(1000, 100);
            const paragraphs = converted(html).split("\n\n");

            expect(charactersFor(html)).toBe(2 * 1000 * 101);
            expect(paragraphs).toHaveLength(101);
            expect(paragraphs[0]).toBe(`[x](${address(1000)})`);
            expect(paragraphs[100]).toBe(`[a](${address(1000)})`);
        });

        it.each([
            ["a long style", styled(100_000, 300)],
            ["a long address", linked(4000, 2000)],
        ])("gives up in order where that goes beyond the limit, without an error and without Markdown: %s", (_name, html) => {
            expect(html.length).toBeLessThan(MAX_PASTE_HTML_LENGTH);
            expect(charactersFor(html)).toBeGreaterThan(MAX_ATTRIBUTE_CHARACTERS);
            expect(gaveUp(html)).toEqual(["too-many-nodes", true]);
            expect(pasteToMarkdown(html)).toHaveLength(0);
        });

        it("stops there and reads no further", () => {
            const root = read(styled(100_000, 300));

            expect(() => collectBlocks(root, {})).toThrow(TooManyNodes);
            expect(charactersOf(root)).toBeGreaterThan(MAX_ATTRIBUTE_CHARACTERS);
            expect(charactersOf(root)).toBeLessThanOrEqual(MAX_ATTRIBUTE_CHARACTERS + 100_000);
        });
    });

    describe("of a link that encloses many pieces", () => {
        // A link that is not closed encloses the paragraphs, cells and list items
        // that follow — the parser opens nothing again for that. Its address is
        // asked once and written into every piece.
        const address = (length: number): string => "https://example.com/" + "a".repeat(length - "https://example.com/".length);
        const around = (length: number, pieces: string): string => `<a href="${address(length)}">` + pieces;
        const SHAPES: [string, (pieces: number) => string][] = [
            ["paragraphs", (pieces) => "<p>a".repeat(pieces)],
            ["items of a list", (pieces) => "<ul>" + "<li>a".repeat(pieces)],
            ["cells of a table", (pieces) => "<table>" + "<tr><td>a<td>b".repeat(pieces / 2)],
            ["headings", (pieces) => "<h2>a</h2>".repeat(pieces)],
            ["quotes", (pieces) => "<blockquote>a</blockquote>".repeat(pieces)],
            ["paragraphs that blank lines make of one", (pieces) => "<p>" + "a<br><br>".repeat(pieces)],
        ];

        it.each(SHAPES)("counts the address once for being asked and once for every piece it is written into: %s", (_name, pieces) => {
            const html = around(1000, pieces(100));

            expect(charactersFor(html)).toBe(1000 + 100 * 1000);
            expect(converted(html).split(address(1000))).toHaveLength(100 + 1);
        });

        it("writes a short address into as many pieces as there are", () => {
            expect(converted('<a href="https://example.com/"><p>a<p>b</a>')).toBe("[a](https://example.com/)\n\n[b](https://example.com/)");
            expect(readPaste(around(20, "<p>a".repeat(20_000))).failure).toBeNull();
        });

        it("writes it up to the last character that is allowed, and into no piece beyond", () => {
            // Asked once, and written 1023 times.
            expect(1000 + 1023 * 1000).toBe(MAX_ATTRIBUTE_CHARACTERS);
            expect(readPaste(around(1000, "<p>a".repeat(1023))).failure).toBeNull();
            expect(gaveUp(around(1000, "<p>a".repeat(1024)))).toEqual(["too-many-nodes", true]);
        });

        it.each(SHAPES)("gives up in order where that goes beyond the limit, without an error and without Markdown: %s", (_name, pieces) => {
            const html = around(4000, pieces(2000));

            expect(html.length).toBeLessThan(MAX_PASTE_HTML_LENGTH);
            expect(gaveUp(html)).toEqual(["too-many-nodes", true]);
            expect(pasteToMarkdown(html)).toHaveLength(0);
        });
    });
});

describe("HTML that is too long", () => {
    it("is converted up to the last character that is allowed", () => {
        const html = "<p>" + "a".repeat(MAX_PASTE_HTML_LENGTH - 3);

        expect(html).toHaveLength(MAX_PASTE_HTML_LENGTH);
        expect(readPaste(html)).toEqual({ markdown: "a".repeat(MAX_PASTE_HTML_LENGTH - 3), failure: null });
    });

    it("is not parsed one character beyond", () => {
        const parsing = jest.spyOn(DOMParser.prototype, "parseFromString");
        const html = "<p>" + "a".repeat(MAX_PASTE_HTML_LENGTH - 2);

        expect(html).toHaveLength(MAX_PASTE_HTML_LENGTH + 1);
        expect(readPaste(html)).toEqual({ markdown: null, failure: "too-long" });
        expect(pasteToMarkdown(html)).toBe("");
        expect(parsing).not.toHaveBeenCalled();
    });

    it("is counted in markup, not in text: in the shape Word writes, a line of text takes many times its length", () => {
        const text = "A line of text.";
        const paragraph =
            "<p class=MsoNormal style='margin-bottom:8.0pt;line-height:107%'><span lang=EN-US style='font-size:11.0pt;" +
            `font-family:"Calibri",sans-serif;mso-ansi-language:EN-US'>${text}<o:p></o:p></span></p>\n`;
        const fit = Math.floor(MAX_PASTE_HTML_LENGTH / paragraph.length);
        const within = paragraph.repeat(fit);
        const beyond = paragraph.repeat(fit + 1);

        expect(paragraph.length).toBeGreaterThan(10 * text.length);
        expect(within.length).toBeLessThanOrEqual(MAX_PASTE_HTML_LENGTH);
        expect(beyond.length).toBeGreaterThan(MAX_PASTE_HTML_LENGTH);
        expect(readPaste(within)).toEqual({ markdown: Array.from({ length: fit }, () => text).join("\n\n"), failure: null });
        expect(readPaste(beyond)).toEqual({ markdown: null, failure: "too-long" });
    });
});

describe("a conversion that cannot be done", () => {
    const UNREADABLE = { markdown: null, failure: "unreadable" };

    it("says why to the test that did not ask for it", () => {
        const thrown = new TypeError("a fault in a step of the conversion");
        jest.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() => {
            throw thrown;
        });
        let failed: unknown;
        try {
            converted("<p>a</p>");
        } catch (error) {
            failed = error;
        }

        expect(failed).toMatchObject({ message: "The pasted HTML was not converted: unreadable", cause: thrown });
    });

    it("gives no cause with a limit, and none where nothing was thrown", () => {
        for (const html of ["a".repeat(MAX_PASTE_HTML_LENGTH + 1), `<b ${"x ".repeat(33)}>`, 7 as unknown as string]) {
            expect(Object.keys(readPaste(html))).toEqual(["markdown", "failure"]);
        }
    });

    it("says so when the parser gives a document without a root", () => {
        const empty = parse("");
        empty.documentElement.remove();
        jest.spyOn(DOMParser.prototype, "parseFromString").mockReturnValue(empty);

        expect(readPasted("<p>a</p>")).toBeNull();
        expect(readPaste("<p>a</p>")).toEqual(UNREADABLE);
        expect(pasteToMarkdown("<p>a</p>")).toBe("");
    });

    it("says so when the parser fails", () => {
        const thrown = new RangeError("Maximum call stack size exceeded");
        jest.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() => {
            throw thrown;
        });

        const reading = readPaste("<p>a</p>");
        expect(reading).toEqual({ ...UNREADABLE, cause: thrown });
        // The very thing, and not one like it: a fault is looked for by where it was thrown.
        expect(reading.failure === "unreadable" && reading.cause === thrown).toBe(true);
        expect(pasteToMarkdown("<p>a</p>")).toBe("");
    });

    it.each<[string, object, string, PropertyDescriptor | null]>([
        ["a property", Node.prototype, "firstChild", { configurable: true, value: null }],
        ["a property it does not have", Node.prototype, "nextSibling", null],
        ["a method", Element.prototype, "getAttribute", { configurable: true, get: () => () => null }],
        ["a method it does not have", Element.prototype, "getAttribute", null],
        ["the root of a document", Document.prototype, "documentElement", { configurable: true, value: null, writable: true }],
        ["parsing", DOMParser.prototype, "parseFromString", { configurable: true, get: () => () => null }],
    ])("says so on a platform that does not answer for %s the way a browser does", (_name, prototype, name, other) => {
        const real = Object.getOwnPropertyDescriptor(prototype, name);
        if (real === undefined) {
            throw new Error(`The test environment does not answer for ${name} the way a browser does either.`);
        }
        if (other === null) {
            Reflect.deleteProperty(prototype, name);
        } else {
            Object.defineProperty(prototype, name, other);
        }
        try {
            expect(() => readPasted("<p>a</p>")).toThrow(TypeError);
            expect(readPaste("<p>a</p>")).toEqual({ ...UNREADABLE, cause: expect.any(TypeError) as unknown });
            expect(pasteToMarkdown("<p>a</p>")).toBe("");
        } finally {
            Object.defineProperty(prototype, name, real);
        }
        expect(readPaste("<p>a</p>")).toEqual({ markdown: "a", failure: null });
    });

    it("says so when it is handed something that is no text", () => {
        expect(readPaste(null as unknown as string)).toEqual(UNREADABLE);
        expect(readPaste(undefined as unknown as string)).toEqual(UNREADABLE);
        expect(readPaste(7 as unknown as string)).toEqual(UNREADABLE);
        expect(readPaste({ length: 3 } as unknown as string)).toEqual(UNREADABLE);
        expect(pasteToMarkdown(null as unknown as string)).toBe("");
    });

    it("does not take a list for a text, whose length says nothing about what it holds", () => {
        const parsing = jest.spyOn(DOMParser.prototype, "parseFromString");
        // A parser would read the one text in the list, however long it is.
        const short = ["<p>a</p>"] as unknown as string;
        const long = ["<p>" + "a".repeat(MAX_PASTE_HTML_LENGTH)] as unknown as string;

        expect(readPaste(short)).toEqual(UNREADABLE);
        expect(readPaste(long)).toEqual(UNREADABLE);
        expect(pasteToMarkdown(long)).toBe("");
        expect(parsing).not.toHaveBeenCalled();
    });

    it("says so when the policy cannot be read", () => {
        const thrown = new Error("no hosts today");
        const policy: UrlPolicy = {
            get allowedImageHosts(): string[] {
                throw thrown;
            },
        };
        const html = '<p>a <img src="https://cdn.example.com/a.png" alt="b"></p>';

        expect(readPaste(html, policy)).toEqual({ ...UNREADABLE, cause: thrown });
        expect(pasteToMarkdown(html, policy)).toBe("");
        expect(readPaste(html, { allowedImageHosts: ["cdn.example.com"] }).failure).toBeNull();
    });

    it("says so whatever is thrown, even something that cannot be asked what it is", () => {
        // Asking a proxy that was taken back what it is an instance of throws in turn.
        const gone = Proxy.revocable(new Error("no hosts today"), {});
        gone.revoke();
        const policy: UrlPolicy = {
            get allowedImageHosts(): string[] {
                throw gone.proxy;
            },
        };
        const html = '<p>a <img src="https://cdn.example.com/a.png" alt="b"></p>';
        // The test runner cannot print such a value either, and would end the whole
        // file over it. So what leaves a conversion is turned into a word here.
        const outcomeOf = (convert: () => unknown): unknown => {
            try {
                return convert();
            } catch {
                return "thrown";
            }
        };

        expect(() => gone.proxy instanceof Error).toThrow(TypeError);
        const outcome = outcomeOf(() => {
            const reading = readPaste(html, policy);
            return reading.failure === "unreadable" ? { ...reading, cause: reading.cause === gone.proxy ? "what was thrown" : "something else" } : reading;
        });
        expect(outcome).toEqual({ ...UNREADABLE, cause: "what was thrown" });
        expect(outcomeOf(() => pasteToMarkdown(html, policy))).toBe("");
    });
});

describe("pasteToMarkdown", () => {
    it("gives every vector's Markdown, as readPaste does", () => {
        for (const vector of vectors) {
            const policy = policyOf(vector);
            const markdown = policy === undefined ? pasteToMarkdown(vector.html) : pasteToMarkdown(vector.html, policy);

            expect([vector.name, markdown]).toEqual([vector.name, vector.markdown]);
            expect([vector.name, readPaste(vector.html, policy)]).toEqual([vector.name, { markdown: vector.markdown, failure: null }]);
        }
    });

    it("gives the steps of the conversion, one after the other", () => {
        const html = '<h1>a</h1><ul><li>b <a href="https://example.com/">c</a></li></ul>';
        const root = read(html);

        expect(pasteToMarkdown(html)).toBe(renderBlocks(collectBlocks(root, {}), (characters) => countCharacters(root, characters)));
        expect(pasteToMarkdown(html)).toBe("# a\n\n- b [c](https://example.com/)");
    });

    it("cannot tell HTML that holds nothing from HTML it did not convert, and readPaste can", () => {
        expect(pasteToMarkdown("")).toBe("");
        expect(readPaste("")).toEqual({ markdown: "", failure: null });
        expect(readPaste("<p> </p>")).toEqual({ markdown: "", failure: null });
    });
});
