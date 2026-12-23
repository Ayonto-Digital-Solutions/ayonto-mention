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
    MAX_NODE_READS,
    MAX_PASTE_HTML_LENGTH,
    TooManyNodes,
    attributeOf,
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
function read(html: string, limit?: number): PastedElement {
    const root = readPasted(html, limit);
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

        expect(most.filter(([, reads]) => reads > 1)).toEqual([]);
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

    it("says so when the parser gives a document without a root", () => {
        const empty = parse("");
        empty.documentElement.remove();
        jest.spyOn(DOMParser.prototype, "parseFromString").mockReturnValue(empty);

        expect(readPasted("<p>a</p>")).toBeNull();
        expect(readPaste("<p>a</p>")).toEqual(UNREADABLE);
        expect(pasteToMarkdown("<p>a</p>")).toBe("");
    });

    it("says so when the parser fails", () => {
        jest.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() => {
            throw new RangeError("Maximum call stack size exceeded");
        });

        expect(readPaste("<p>a</p>")).toEqual(UNREADABLE);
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
            expect(readPaste("<p>a</p>")).toEqual(UNREADABLE);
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
        const policy: UrlPolicy = {
            get allowedImageHosts(): string[] {
                throw new Error("no hosts today");
            },
        };
        const html = '<p>a <img src="https://cdn.example.com/a.png" alt="b"></p>';

        expect(readPaste(html, policy)).toEqual(UNREADABLE);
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

        expect(() => gone.proxy instanceof Error).toThrow(TypeError);
        expect(readPaste(html, policy)).toEqual(UNREADABLE);
        expect(pasteToMarkdown(html, policy)).toBe("");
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
        const html = "<h1>a</h1><ul><li>b</li></ul>";

        expect(pasteToMarkdown(html)).toBe(renderBlocks(collectBlocks(read(html), {})));
    });

    it("cannot tell HTML that holds nothing from HTML it did not convert, and readPaste can", () => {
        expect(pasteToMarkdown("")).toBe("");
        expect(readPaste("")).toEqual({ markdown: "", failure: null });
        expect(readPaste("<p> </p>")).toEqual({ markdown: "", failure: null });
    });
});
