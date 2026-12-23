import { MAX_NODE_READS, MAX_PASTE_HTML_LENGTH } from "../src/domain/paste/nodes";
import {
    MAX_ATTRIBUTES,
    MAX_COSTLY,
    MAX_DEPTH,
    MAX_ELEMENTS,
    MAX_FORMATS,
    MAX_MOVED,
    countMarkup,
    growsTooFar,
    mostElements,
} from "../src/domain/paste/precheck";
import { pasteToMarkdown, readPaste } from "../src/domain/pasteToMarkdown";

import { NEARLY_LINEAR, growth } from "./support/growth";
import { pasteVectors as vectors } from "./support/pasteVectors";
import { ELEMENTS, VOID, randomMarkup, randomTree, seeded } from "./support/randomMarkup";
import { REAL_DOCUMENTS } from "./support/realDocuments";

/** How many elements the parser makes of HTML, those inside a `template` included. */
function elementsOf(html: string): number {
    let elements = 0;
    const waiting: Node[] = [new DOMParser().parseFromString(html, "text/html")];
    for (let node = waiting.pop(); node !== undefined; node = waiting.pop()) {
        elements += node instanceof Element ? 1 : 0;
        if (node instanceof HTMLTemplateElement) {
            waiting.push(node.content);
        }
        for (let child = node.firstChild; child !== null; child = child.nextSibling) {
            waiting.push(child);
        }
    }
    return elements;
}

/** How many elements the parser puts inside one another at the most. */
function deepest(html: string): number {
    let most = 0;
    for (const element of Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("*"))) {
        let depth = 0;
        for (let next: Element | null = element; next !== null; next = next.parentElement) {
            depth += 1;
        }
        most = Math.max(most, depth);
    }
    return most;
}

/** A paragraph behind HTML, or null where the parser makes none. */
function paragraphBehind(html: string): Element | null {
    const paragraphs = new DOMParser().parseFromString(`${html}<p>a<p>end`, "text/html").querySelectorAll("p");
    const last = paragraphs[paragraphs.length - 1];
    return last?.textContent === "end" ? last : null;
}

/** The formats the parser opens again in a paragraph behind HTML: those it still remembers. */
function openedBehind(html: string): number {
    return paragraphBehind(html)?.querySelectorAll("*").length ?? 0;
}

/** Whether the parser has the format with the attribute `new` still open behind HTML: opened again, or never left. */
function isOpenBehind(html: string): boolean {
    const behind = paragraphBehind(html);
    return behind !== null && (behind.querySelector("[new]") !== null || behind.closest("[new]") !== null);
}

/**
 * Whether the end tag of a format takes a block out of it. The parser does not
 * say so, but it is the only case in which an end tag builds an element.
 */
function moves(html: string, endTag: string): boolean {
    return elementsOf(html + endTag) > elementsOf(html);
}

/** What a format can stand in: every state a parser can be in that has rules of its own, and a format over it. */
const AROUND = [
    "", "<p>", "<div>", "<ul><li>", "<b><div>", "<a><div>", "<nobr><p>", "<font><p>", "<button><p>", "<form>", "<h1>",
    "<table>", "<table><tr>", "<table><td>", "<table><caption>", "<table><colgroup>", "<b><div><table>", "<b><div><table><td>",
    "<select>", "<b><div><select>", "<table><td><select>", "<svg>", "<svg><desc>", "<font><div><svg>", "<math><mi>",
    "<b><div><math>", "<object>", "<b><div><marquee>", "<template>", "<template><td>", "<frameset>", "<head>", "</body>",
    "<b><div><title>", "<b><div><script><!--<script>", "<b><div><style>", "<b><b><b><div>", `<a>${"<div>".repeat(9)}`,
];

/** `count` formats that are all different. */
function differentFormats(count: number): string {
    return Array.from({ length: count }, (_, index) => `<b x${index}>`).join("");
}

describe("what is counted before the parser sees it", () => {
    it("counts every place a tag can begin", () => {
        const nothing = { tags: 0, formats: 0, crossed: 0, copying: 0, widest: 0, depth: 0, costly: 0 };

        expect(countMarkup("")).toEqual(nothing);
        expect(countMarkup("a &lt; b > c")).toEqual(nothing);
        expect(countMarkup("<p>a</p><br>").tags).toBe(3);
        expect(countMarkup('<!-- <p> --><p title="<p>">a < b').tags).toBe(5);
    });

    it.each(["b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u"])(
        "counts <%s>, which the parser opens again",
        (name) => {
            expect(elementsOf(`<p><${name}>a<p>b`)).toBe(3 + 2 + 2);
            expect(countMarkup(`<p><${name}>a<p>b`).formats).toBe(1);
        }
    );

    it.each(["span", "div", "label", "sub", "sup", "mark", "ins", "del", "abbr", "o:p", "x-b", "bb"])(
        "does not count <%s>, which it does not",
        (name) => {
            expect(countMarkup(`<p><${name}>a<p>b`).formats).toBe(0);
        }
    );

    it("counts those that are open at one time, equal ones up to three", () => {
        expect(countMarkup("<b>a</b>".repeat(50)).formats).toBe(1);
        expect(countMarkup("<b>a</b><i>a</i><b class=x>a</b><b class=y>a</b>").formats).toBe(1);
        expect(countMarkup("<b>a<i>a</i><u>a<s>a</s></u></b>").formats).toBe(3);
        expect(countMarkup(differentFormats(20)).formats).toBe(20);
        expect(countMarkup("<b>".repeat(20)).formats).toBe(3);
        expect(openedBehind(`<p>${"<b>".repeat(20)}`)).toBe(3);
        // Three of the five are closed for certain. The parser had forgotten the first two.
        expect(countMarkup("<b>".repeat(5) + "</b>".repeat(5) + "<i><u><s>").formats).toBe(5);
    });

    it.each([
        ["in capitals", "<B>", 1],
        ["with a slash", "<b/>", 1],
        ["with a slash and more behind it", "<b/x>", 1],
        ["with a line break behind the name", "<b\nx>", 1],
        ["with a carriage return", "<b\rx>", 1],
        ["with a tab and a form feed", "<b\t\fx>", 1],
        ["with a bracket in quotes", '<b x=">" y>', 1],
        ["with a tag in quotes", '<b x="<p>">', 1],
        ["with a tag of the kind in quotes", '<b x="<b>">', 2],
        ["with a quote that never ends", '<b x="', 1],
        ["without an end", "<p><b x", 1],
        ["in a comment", "<!-- <b> -->", 1],
        ["in a comment without an end", "<!-- <b> <i>", 2],
        ["behind a comment that ended at once", "<!--><b>", 1],
        ["in a declaration", "<!x <b>", 1],
        ["in a template", "<template><b></template>", 1],
        ["in a drawing", "<svg><b></svg>", 1],
        ["in a formula", "<math><mi><b></mi></math>", 1],
        ["in a style sheet", "<style><b></style>", 1],
        ["in a text field", "<textarea><b></textarea>", 1],
    ])("counts a format %s", (_name, html, formats) => {
        expect(countMarkup(html).formats).toBe(formats);
    });

    it("tells two tags apart that only look different, and takes none for another", () => {
        // Counted twice, though they are equal to the parser: too many is allowed.
        expect(countMarkup("<b x y><b y x>").formats).toBe(2);
        // Not a `b`: to the parser the character belongs to the name.
        expect(countMarkup("<b\0>").formats).toBe(0);
        expect(elementsOf("<p><b\0>a<p>b")).toBe(3 + 2 + 1);
        // Two tags without an end are never the same.
        expect(countMarkup("<!-- <b x<b x<b x").formats).toBe(3);
    });

    describe("of the attributes", () => {
        /** How many attributes the parser gives the first element of a name. */
        const attributesOf = (html: string, name: string): number | undefined =>
            new DOMParser().parseFromString(html, "text/html").querySelector(name)?.attributes.length;

        it.each([
            ["none", "<b>", 0],
            ["with a value, without one and with a space around the sign", "<b a=1 b c = 2>", 3],
            ["in quotes, with a space, a bracket and a sign in them", "<b a='1 2' b=\"3 > 4 = 5\">", 2],
            ["without a space behind the quotes", "<b a='1'b=\"2\"c>", 3],
            ["behind a slash", "<b/a/b=1/c>", 2],
            ["that begin with a sign", "<b =a=b =c>", 2],
            ["with the sign after a space, and another in the value", "<b =a =b=c>", 1],
            ["with a quote in the name", "<b a\"b 'c>", 2],
            ["on lines of their own", "<b\na\r\nb\tc\fd>", 4],
            ["with a tag in quotes", '<b a="<p x y z>" b>', 2],
        ])("counts them as the parser does: %s", (_name, html, count) => {
            expect(attributesOf(html, "b")).toBe(count);
            expect(countMarkup(html).widest).toBe(count);
        });

        it("counts one that is written twice each time, where the parser keeps the first", () => {
            expect(attributesOf("<b a a a>", "b")).toBe(1);
            expect(countMarkup("<b a a a>").widest).toBe(3);
        });

        it("counts them for a format and for a link, and takes the most", () => {
            expect(countMarkup("<b a><i a b c>a</i></b><a a b>b</a>").widest).toBe(3);
            expect(countMarkup("<b a><i a>a</i></b><a a b c d>b</a>").widest).toBe(4);
            // No other element is opened again.
            expect(countMarkup("<p a b c d e><b a>a</b>").widest).toBe(1);
        });

        it("takes them for any number where a tag goes on and may be one", () => {
            // To the parser the comment is a part of the style sheet, and the `b` is a tag.
            const html = `<style><!--</style><b a="<" ${"b c ".repeat(3)}>--><p>a`;

            expect(attributesOf(html, "b")).toBe(3);
            expect(countMarkup(html).widest).toBe(Number.POSITIVE_INFINITY);
            // This one the parser never comes to the end of.
            expect(elementsOf('<b a="<b')).toBe(3);
            expect(countMarkup('<b a="<b').widest).toBeLessThan(2);
        });
    });

    describe("of what is closed again", () => {
        /** How many formats it counts as open to the end: as many as there are beside others that come behind them. */
        const stays = (html: string): number => {
            const { formats } = countMarkup(html);
            return countMarkup(html + differentFormats(formats)).formats - formats;
        };

        it.each([
            ["text", "a &amp; b"],
            ["other formats", "<i>a<u>b</u></i><s>c</s>"],
            ["blocks", "<div><p>a</p><ul><li>b</li></ul></div><h2>c</h2>"],
            ["elements that hold nothing", "a<br>b<img src=x><hr><wbr>"],
            ["the elements of Office, closed or not", "<o:p></o:p><v:imagedata/><o:p>"],
            ["elements a web page defines, closed or not", "<x-card>a</x-card><font-face><x-icon>"],
            ["a button", "<button><div>a</div></button>"],
            ["a picture and a film", "<picture><source srcset=x><img src=x></picture><video><source src=x><track></video>"],
            ["a comment and a declaration", "<!-- a --><![if !supportLists]>a<![endif]>"],
            ["a drawing", '<svg><title>a</title><g><path d="M0 0"></path></g></svg>'],
            ["a drawing with a description and a name the parser does not know", "<svg><desc>a</desc><text><tspan>b</tspan></text><font-face></font-face></svg>"],
            ["a drawing with a filter", "<svg><defs><filter><feOffset></feOffset><feComponentTransfer><feFuncR></feFuncR></feComponentTransfer></filter></defs><image></image></svg>"],
            ["a filter with a long name in a description", "<svg><desc><feComponentTransfer></feComponentTransfer></desc></svg>"],
            ["a drawing that moves", "<svg><metadata>a</metadata><switch><g><animate></animate><animateMotion><mpath></mpath></animateMotion><set></set></g></switch></svg>"],
            ["a formula", "<math><mrow><mi>x</mi><mo>=</mo><mn>1</mn></mrow></math>"],
            ["a formula of an encyclopedia", "<math><semantics><mrow><mover><mi>x</mi><mo>-</mo></mover><mspace></mspace><mtable><mtr><mtd><mn>1</mn></mtd></mtr></mtable></mrow><annotation>x</annotation></semantics></math>"],
            ["a list to choose from", "<select><optgroup><option>a</option></optgroup></select>"],
        ])("counts a format and a link to its end tag, with %s inside", (_name, inside) => {
            for (const name of ["b", "a", "nobr"]) {
                const html = `<p><${name} x>${inside}</${name}></p>`;

                expect([name, stays(html)]).toEqual([name, 0]);
                expect([name, countMarkup(html).crossed]).toEqual([name, 0]);
                expect([name, openedBehind(html)]).toEqual([name, 0]);
            }
        });

        it.each([
            ["is never closed", "<a href=1>a<p>b"],
            ["is closed with a block still open", "<a href=1><div>a</a>"],
            ["is closed in a comment only", "<a href=1>a<!-- </a> -->"],
            ["is closed in an attribute only", '<a href=1>a<p title="</a>">'],
            ["is closed in a style sheet only", "<a href=1>a<style></a></style>"],
            ["is closed in a cell only", "<a href=1><table><td></a>"],
            ["ends where the next one begins", "<a href=1>a<a href=2>b</a>"],
            ["begins in a comment", "<!-- <a href=1> -->a</a>"],
            ["begins in a drawing", "<svg><a href=1>a</a></svg>"],
            ["has a table inside", "<a href=1><table><tbody><tr><td>a</td></tr></tbody></table></a>"],
            ["has an element inside that nobody knows", "<a href=1><unheard>a</unheard></a>"],
            ["has the part of a formula inside that can hold HTML", "<a href=1><math><annotation-xml></annotation-xml></math></a>"],
        ])("counts a link to the end where it %s", (_name, html) => {
            expect(stays(html)).toBe(1);
        });

        // An element left open in one of these keeps it open, and with it the drawing and the format
        // around it: the standard and the browsers pass over all three end tags. The parser of jsdom
        // does not. It closes an `mi` that is not HTML with the end tag of one that is, so there is
        // nothing to compare the count with here. Chrome opened every such format again.
        it.each(["mi", "mn", "mo", "ms", "mtext", "desc"])("counts a format to the end with an element left open in <%s>", (name) => {
            const root = name === "desc" ? "svg" : "math";
            const inside = (html: string): number => stays(`<b x><${root}><${name}>${html}</${name}></${root}></b>`);
            for (const inner of ["o:p", "x-card", "averyveryverylongname"]) {
                expect([inner, inside(`<${inner}>`)]).toEqual([inner, 1]);
                // Behind the inner one of two that are not inside one another the parser has none open.
                for (const block of ["p", "li", "h1", "button"]) {
                    expect([inner, inside(`<${block}><${block}></${block}><${inner}></${block}>`)]).toEqual([inner, 1]);
                }
                // Outside of it the drawing and the formula close what is in them.
                expect([inner, stays(`<b x><${root}><${name}>a</${name}><${inner}></${root}></b>`)]).toEqual([inner, 0]);
                // The same name in a page is no part of either. It is forgotten with all else that was open.
                expect([inner, stays(`<${name}><unheard></unheard></${name}><b x><${inner}></b>`)]).toEqual([inner, 0]);
            }
        });
    });
});

describe("formatting that is closed with blocks still open inside", () => {
    // In each of these the parser takes a block out of a format and builds the
    // format once more inside the block. They were found by asking a parser that
    // says when it does it, or by reading its rules, and are cut down to the least
    // that is needed.
    it.each([
        ["plainly", "<b><div>a</b>b", 1],
        ["by an end tag in capitals", "<b><div>a</B>b", 1],
        ["with a paragraph", "<i><p>a</i>b", 1],
        ["where the end tag of the block is in a comment", "<b><div><!--</div>-->a</b>b", 1],
        ["where it is in an attribute", '<b><div><br title="</div>">a</b>b', 1],
        ["where it is in an attribute with a bracket in front", '<b><div><br title="></div>">a</b>b', 1],
        ["where it is in a declaration", "<b><div><!x </div>a</b>b", 1],
        ["where it is in a style sheet", "<b><div><style></div></style>a</b>b", 1],
        ["where it is behind a comment that a style sheet began", "<b><div><style><!--</style><!--</div>-->a</b>b", 1],
        ["where a letter in it is no letter to the parser", "<b><blockquote></bloc\u212Aquote>a</b>b", 1],
        ["where the start tag closes itself, which it cannot", "<b><div/>a</b>b", 1],
        ["where the inner format went with an element around it", "<i>a<div><applet><i>b</applet></i>c", 1],
        ["where the inner format went with an object", "<i>a<div><object><i>b</object></i>c", 1],
        ["where the inner format was passed over in a list to choose from", "<i>a<p><select><i></select></i>c", 1],
        ["where that list is closed by the next one", "<i>a<p><select><i><select></select></i>c", 1],
        ["where that list is closed by a field", "<i>a<p><select><i><input></i>c", 1],
        ["where the inner format belongs to a drawing", "<font>a<div><svg><font><p></p></font>c", 1],
        ["where the end of that drawing is in a section of text", "<font>a<div><svg><![CDATA[></svg>]]><font><p></p></font>c", 1],
        ["where the inner format belongs to a formula", "<font>a<div><math><font><p></p></font>c", 1],
        ["where a form was passed over in a form", "<b><form><table><form></form></table></form>a</b>c", 1],
        ["where a cell ended the one before it", "<b><div><table><td><b><td></td><table></table></b>c", 1],
        ["where the end of a script is not its end", "<b><div><script><!--<script></script>--><b><script></script></b>c", 1],
        ["where a title is text and has a title in it", "<b><div><title><b><title></title></b>c", 1],
        ["where it is in a question mark's declaration", "<b><div><?x </div>a</b>c", 1],
        ["where it is in an end tag without a name", "<b><div></ x </div>a</b>c", 1],
        ["where a link that begins in a link took the inner format away", "<i>a<div><a><i><b><u><s><div><a></a></div></s></u></b></i>c", 2],
        ["where a `nobr` did the same", "<i>a<div><nobr><i><b><u><s><div><nobr></nobr></div></s></u></b></i>c", 2],
        ["where the first of four equal ones was forgotten", "<i x>a<p><i><i><i><i></i></i></i></i>c", 1],
    ])("is counted: %s", (_name, html, least) => {
        const end = html.lastIndexOf("</");

        expect(moves(html.slice(0, end), html.slice(end, html.lastIndexOf(">") + 1))).toBe(true);
        expect(countMarkup(html).crossed).toBeGreaterThanOrEqual(least);
    });

    it("is counted where a link or a `nobr` begins in another one", () => {
        expect(countMarkup("<a href=1><div><a href=2>").crossed).toBe(1);
        expect(countMarkup("<nobr><div><nobr>").crossed).toBe(1);
        expect(countMarkup("<nobr>a</nobr><nobr>b</nobr><a>c</a><a>d</a>").crossed).toBe(0);
    });

    it("counts each end tag, and not the format it belongs to", () => {
        expect(countMarkup("<b><b><b>" + "<div>".repeat(9) + "</b>".repeat(40)).crossed).toBe(40);
    });

    it.each([
        ["formats inside one another", "<p><b><i><u>a</u></i></b></p>"],
        ["three equal ones inside one another", `<p>${"<font>".repeat(3)}a${"</font>".repeat(3)}</p>`],
        ["formats in a table", "<table><tbody><tr><td><b>a</b></td><td><p><i>b</i></p></td></tr></tbody></table>"],
        ["a paragraph without an end tag", "<div><p><b>a</b><p><b>b</b></div>"],
        ["cells and rows without end tags", "<table><tr><td><b>a</b><td><b>b</b><tr><td><a href=1>c</a></table>"],
        ["a style sheet in a comment, as Word writes it", "<style>\n<!--\np { margin: 0 }\n-->\n</style><b>a</b>"],
        ["a script in front of it", '<script>x = "<b>a</b>";</script><p><i>a</i></p>'],
    ])("is not seen in %s", (_name, html) => {
        expect(countMarkup(html).crossed).toBe(0);
    });

    it("may be seen where there is none: once for each equal format beyond the third", () => {
        expect(countMarkup(`<p>${"<font>".repeat(6)}a${"</font>".repeat(6)}</p>`).crossed).toBe(3);
    });

    it("may be seen where there is none: once for a format around a table, and from there on for every link", () => {
        const table = "<table><tr><td>a</td></tr></table>";

        expect(countMarkup(`<b>${table}</b><b>a</b><b>b</b>`).crossed).toBe(1);
        expect(countMarkup(`<a>${table}</a><a>a</a><a>b</a>`).crossed).toBe(3);
    });
});

describe("the bound against a real parser", () => {
    it("holds for the document that has nothing in it", () => {
        expect(elementsOf("")).toBe(3);
        expect(mostElements(countMarkup(""))).toBe(3);
    });

    it("holds for every vector", () => {
        const beyond = vectors.filter(({ html }) => elementsOf(html) > mostElements(countMarkup(html)));

        expect(beyond.map(({ name }) => name)).toEqual([]);
    });

    it.each([1, 2, 3, 4])("holds for random documents that leave formatting open (%d)", (seed) => {
        const random = seeded(seed);
        let nearest = 0;
        let grown = 0;
        for (let round = 0; round < 1000; round += 1) {
            const html = randomMarkup(random);
            const counted = countMarkup(html);
            const elements = elementsOf(html);
            const most = mostElements(counted);
            if (elements > most) {
                throw new Error(`${elements} elements, ${most} expected at the most: ${JSON.stringify({ html, ...counted })}`);
            }
            for (const element of Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("b, i, u, font, a, nobr"))) {
                expect(element.attributes.length).toBeLessThanOrEqual(element.namespaceURI?.endsWith("xhtml") === true ? counted.widest : Infinity);
            }
            if (openedBehind(html) > counted.formats) {
                throw new Error(`More than ${counted.formats} formats are opened again: ${JSON.stringify(html)}`);
            }
            nearest = Math.max(nearest, elements / most);
            grown += elements > counted.tags + 3 ? 1 : 0;
        }

        // The documents do what they are made for: many have more elements than tags,
        // and some come near the bound.
        expect(grown).toBeGreaterThan(50);
        expect(nearest).toBeGreaterThan(0.4);
    });

    describe("where an end tag is taken to close its format, with all that is in it closed in order", () => {
        /**
         * Holds a format with this in it against the parser. Returns whether the end tag was believed, and
         * whether it moved a block, which is looked at in any case only when it is asked for.
         */
        const compare = (around: string, name: string, inside: string, asks: boolean): { believed: boolean; moved: boolean } => {
            const html = `${around}<${name} new>${inside}`;
            const endTag = `</${name}>`;
            const believed = countMarkup(html + endTag).crossed === countMarkup(html).crossed;
            const moved = (believed || asks) && moves(html, endTag);
            if (believed && (moved || isOpenBehind(html + endTag))) {
                throw new Error(`The parser has something open that was taken to be closed: ${html}${endTag}`);
            }
            return { believed, moved };
        };

        it.each(ELEMENTS)("is right about <%s>, wherever the format stands", (name) => {
            // An `image` has an end tag in a drawing.
            const forms = name === "image" ? ["<image>", "<image></image>"] : VOID.has(name) ? [`<${name}>`] : [`<${name}>a</${name}>`];

            for (const around of AROUND) {
                for (const format of ["b", "a", "nobr", "font"]) {
                    for (const inside of forms) {
                        compare(around, format, inside, false);
                    }
                }
            }
        });

        it.each([1, 2, 3, 4])("is right about random trees of elements (%d)", (seed) => {
            const random = seeded(seed);
            const counted = { believed: 0, moved: 0 };
            for (let round = 0; round < 1500; round += 1) {
                const around = AROUND[Math.floor(random() * AROUND.length)] ?? "";
                const { believed, moved } = compare(around, ["b", "a", "nobr", "font"][round % 4] ?? "b", randomTree(random), true);
                counted.believed += believed ? 1 : 0;
                counted.moved += moved ? 1 : 0;
            }

            // Both kinds are among them: those where the text can be believed, and those where it must not be.
            expect(counted.believed).toBeGreaterThan(150);
            expect(counted.moved).toBeGreaterThan(5);
        });
    });

    it.each([
        ["three of each format in every paragraph", `<p>${"<b><i><u><s>".repeat(3)}a${"<p>a".repeat(200)}`, 0.7],
        ["formats and a link in every paragraph", `<p><a href=1>${"<b><i>".repeat(3)}a${"<p>a".repeat(200)}`, 0.5],
        ["cells without a row, one inside the other", "<table><td>".repeat(100), 0.4],
        ["links that are closed eight blocks too late", `${Array.from({ length: 8 }, (_, index) => `<a href=${index}>${"<div>".repeat(8)}`).join("")}${"</div>".repeat(64)}${"<p>a".repeat(300)}`, 0.2],
        [
            "links that are closed in order, as far as the text goes",
            `<div>${Array.from({ length: 20 }, (_, index) => `<a x${index}>${"<form><table><form></form></table></form>".repeat(16)}</a>`).join("")}</div>${"<p>a".repeat(2000)}`,
            0.4,
        ],
    ])("is reached by no more than it allows: %s", (_name, html, share) => {
        const reached = elementsOf(html) / mostElements(countMarkup(html));

        expect(reached).toBeLessThanOrEqual(1);
        expect(reached).toBeGreaterThan(share);
    });
});

describe("what does not get to the parser", () => {
    /** Whether HTML is refused, and that nothing was parsed for it. */
    function refused(html: string): boolean {
        const parse = jest.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() => {
            throw new Error("parsed");
        });
        try {
            const { failure, markdown } = readPaste(html);
            // What is let through runs into the parser that is not there.
            expect(markdown).toBeNull();
            expect(failure).toBe(parse.mock.calls.length === 0 ? "too-many-elements" : "unreadable");
            return parse.mock.calls.length === 0;
        } finally {
            parse.mockRestore();
        }
    }

    it("uses the numbers it says", () => {
        expect(MAX_FORMATS).toBe(32);
        expect(MAX_ELEMENTS).toBe(MAX_NODE_READS);
        expect(MAX_ELEMENTS).toBe(1_024_000);
        expect(MAX_MOVED).toBe(16_384_000);
    });

    it("is a document with more formats than allowed", () => {
        expect(refused(`<p>${differentFormats(MAX_FORMATS)}a`)).toBe(false);
        expect(refused(`<p>${differentFormats(MAX_FORMATS + 1)}a`)).toBe(true);
    });

    it.each(["b", "nobr", "a"])("is a document with more attributes on one <%s> than allowed", (name) => {
        const html = (count: number): string => `<p><${name} ${Array.from({ length: count }, (_, index) => `x${index}`).join(" ")}>a</${name}>`;

        expect(MAX_ATTRIBUTES).toBe(32);
        expect(refused(html(MAX_ATTRIBUTES))).toBe(false);
        expect(refused(html(MAX_ATTRIBUTES + 1))).toBe(true);
        // On any other element they stand once.
        expect(refused(html(5000).replace(new RegExp(`<${name} `), "<span "))).toBe(false);
    });

    it("is a document the parser could make too many elements of", () => {
        // Two formats: five elements for each tag, and one tag more for the document.
        const paragraphs = MAX_ELEMENTS / 5 - 1 - 2;
        const html = (count: number): string => "<b><i>" + "<".repeat(count);

        expect(mostElements(countMarkup(html(paragraphs)))).toBe(MAX_ELEMENTS);
        expect(refused(html(paragraphs))).toBe(false);
        expect(refused(html(paragraphs + 1))).toBe(true);
    });

    it("is a document with too many elements inside one another", () => {
        expect(MAX_DEPTH).toBe(5000);
        for (const name of ["x", "div", "o:p", "averyveryverylongname", "rt", "rp", "optgroup"]) {
            expect([name, refused(`<${name}>`.repeat(MAX_DEPTH))]).toEqual([name, false]);
            expect([name, refused(`<${name}>`.repeat(MAX_DEPTH + 1))]).toEqual([name, true]);
            expect([name, refused(`<${name}>a</${name}>`.repeat(MAX_DEPTH + 1))]).toEqual([name, false]);
        }
        // All names together, and at any place: that they are closed in the end is too late.
        expect(refused("<x><div><section>".repeat(1700) + "</section></div></x>".repeat(1700))).toBe(true);
        expect(refused("<x><div><section>".repeat(1600) + "</section></div></x>".repeat(1600))).toBe(false);
    });

    it("counts an element as closed by an end tag of its name, and by that only", () => {
        const depth = (html: string): number => countMarkup(html).depth;

        expect(depth("<x><y></x><y>")).toBe(2);
        // One that closes nothing makes no room for what comes behind it.
        expect(depth("</x></x></x><x><x>")).toBe(2);
        // In a comment or an attribute it closes nothing, and one without an end does not either.
        expect(depth("<x><!--</x>--><x>")).toBe(2);
        expect(depth('<x><br title="</x>"><x>')).toBe(2);
        expect(depth("<!--<x>--><x>")).toBe(2);
        // The bar at the end closes nothing in a page.
        expect(depth("<x/><x/>")).toBe(2);
    });

    it("does not take for deep what the next one closes, but in a drawing and a formula", () => {
        const depth = (html: string): number => countMarkup(html).depth;

        for (const name of ["td", "th", "tr", "tbody", "thead", "tfoot", "colgroup", "option", "input", "wbr", "source"]) {
            const inside = `<${name}>`.repeat(50);

            expect([name, depth(inside)]).toEqual([name, 0]);
            expect([name, depth(`<svg></svg><math></math>${inside}`)]).toEqual([name, 1]);
            expect([name, depth(`<svg>${inside}`)]).toEqual([name, 51]);
            expect([name, depth(`<math>${inside}`)]).toEqual([name, 51]);
            // The parser passes over the end of this drawing, and goes on in it.
            expect([name, depth(`<svg><desc><p></svg></p></desc>${inside}`)]).toEqual([name, 50]);
        }
        // These end the drawing.
        for (const name of ["p", "li", "dt", "dd", "br", "hr", "img", "embed", "meta"]) {
            expect([name, depth(`<${name}>`.repeat(50))]).toEqual([name, 0]);
            expect([name, depth(`<svg>${`<${name}>`.repeat(50)}`)]).toEqual([name, 1]);
        }
    });

    it("takes the items of two kinds of lists for deep in one another, as they are", () => {
        const depth = (html: string): number => countMarkup(html).depth;

        for (const [one, other] of [["li", "dd"], ["li", "dt"], ["dd", "li"], ["dt", "li"]]) {
            const html = `<${one}><${other}>`.repeat(20);

            expect([one, other, deepest(html)]).toEqual([one, other, 42]);
            // The first of them is one that nothing is counted for.
            expect([one, other, depth(html)]).toEqual([one, other, 39]);
            expect([one, other, depth(`<${one}><${other}>a</${other}></${one}>`.repeat(20))]).toEqual([one, other, 2]);
        }
        expect(depth("<dt>a<dd>b".repeat(20))).toBe(0);
        // As deep as it is, however often it comes.
        expect(depth("<ul><li><dl><dt>a</dt><dd>b</dd></dl></li></ul>".repeat(20))).toBe(4);
    });

    it("is deep with no two of those that are not counted by themselves", () => {
        const names = [
            "area", "base", "br", "col", "colgroup", "dd", "dt", "embed", "hr", "image", "img", "input", "li", "link", "meta", "option",
            "p", "param", "source", "tbody", "td", "tfoot", "th", "thead", "tr", "track", "wbr",
        ];
        const beyond: string[] = [];
        for (const one of names) {
            expect(countMarkup(`<${one}>`.repeat(9)).depth).toBe(0);
            for (const other of names) {
                for (const around of ["", "<table>", "<svg>"]) {
                    const html = around + `<${one}><${other}>`.repeat(20);
                    if (deepest(html) > countMarkup(html).depth + 6) {
                        beyond.push(html.slice(0, 30));
                    }
                }
            }
        }

        expect(beyond).toEqual([]);
    });

    it.each(ELEMENTS)("knows whether <%s> can be deep in itself, in a page and in a drawing", (name) => {
        for (const around of ["", "<div>", "<table>", "<table><tr><td>", "<select>", "<svg>", "<svg><g>", "<math>", "<math><mrow>"]) {
            const html = `${around}${`<${name}>`.repeat(40)}`;

            // The document has a root and a body, a table a body and a row nobody wrote.
            expect([around, deepest(html) <= countMarkup(html).depth + 6]).toEqual([around, true]);
        }
    });

    it("is a document with too many elements that are costly to a browser", () => {
        expect(MAX_COSTLY).toBe(1000);
        for (const name of ["video", "audio", "base"]) {
            expect([name, refused(`<${name}></${name}>`.repeat(MAX_COSTLY))]).toEqual([name, false]);
            expect([name, refused(`<${name}></${name}>`.repeat(MAX_COSTLY + 1))]).toEqual([name, true]);
        }
        // As many as there are when the browser has copied the option they are in.
        const copied = (copies: number, films: number): string =>
            `<select><button>${"<selectedcontent></selectedcontent>".repeat(copies)}</button><option selected>${"<video></video>".repeat(films)}</option></select>`;
        expect(refused(copied(9, 100))).toBe(false);
        expect(refused(copied(10, 100))).toBe(true);
        expect(refused(copied(250, 300))).toBe(true);
        expect(refused(copied(250, 0))).toBe(false);
        // All of them together, wherever they stand.
        expect(refused("<video></video>".repeat(500) + "<AUDIO></AUDIO>".repeat(400) + "<!--<base>-->".repeat(101))).toBe(true);
        expect(refused("<img><picture></picture>".repeat(5000))).toBe(false);
    });

    // Chrome copies the chosen option into each of these: sixteen of them and twenty elements in the
    // option are 362 elements. The parser of jsdom copies nothing.
    it("is a document in which a browser could copy too much of a list to choose from", () => {
        const html = (copies: number, inside: number): string =>
            `<select><button>${"<selectedcontent></selectedcontent>".repeat(copies)}</button><option selected>${"<hr>".repeat(inside)}</option></select>`;

        expect(countMarkup(html(16, 20))).toMatchObject({ copying: 16, formats: 0, crossed: 0 });
        expect(mostElements(countMarkup(html(16, 20)))).toBeGreaterThan(362);
        expect(refused(html(1, 20_000))).toBe(false);
        expect(refused(html(100, 5000))).toBe(true);
        expect(refused(html(3000, 100))).toBe(true);
        // It keeps nothing open.
        expect(countMarkup("<b><button><selectedcontent></button></b>").crossed).toBe(0);
    });

    it("is a document the parser could move too many elements of", () => {
        // One format, closed a hundred times over a block: four elements for each tag, 32 for each end tag.
        const most = MAX_MOVED / 100;
        const tags = (most - 100 * 32) / 4 - 1;
        const html = (count: number): string => "<b><p>" + "</b>".repeat(100) + "<".repeat(count - 102);

        expect(countMarkup(html(tags))).toMatchObject({ tags, formats: 1, crossed: 100, copying: 0, widest: 0 });
        expect(mostElements(countMarkup(html(tags)))).toBe(most);
        expect(refused(html(tags))).toBe(false);
        expect(refused(html(tags + 1))).toBe(true);
    });

    it.each([
        ["five hundred formats and a thousand paragraphs", `<p>${differentFormats(500)}a${"<p>a".repeat(1000)}`],
        ["a few hundred characters of formats, and paragraphs", `<p>${differentFormats(99)}a${"<p>a".repeat(1000)}`],
        ["one format with thousands of attributes", `<p><b ${Array.from({ length: 2000 }, (_, index) => `x${index}`).join(" ")}>a${"<p>a".repeat(1000)}`],
        ["one link with thousands of attributes", `<p><a ${Array.from({ length: 2000 }, (_, index) => `x${index}`).join(" ")}>a${"<p>a</p>".repeat(10_000)}</a>`],
        ["links that stay open for the parser", Array.from({ length: 200 }, (_, index) => `<a href=${index}>${"<div>".repeat(8)}`).join("") + "</div>".repeat(1600) + "<p>a".repeat(2000)],
        ["blocks taken out of a format over and over", "<b><b><b>" + "<div>".repeat(2700) + "</b>".repeat(1000)],
        ["the same with blocks that were closed again", "<b><b><b><div>" + "<p>a</p>".repeat(20_000) + "<div>".repeat(200) + "</b>".repeat(75)],
        ["the same by the next link", "<a><div>" + "<p>a</p>".repeat(20_000) + "<div>".repeat(200) + "<a></a>".repeat(100)],
        ["the same by the next nobr", "<nobr><div>" + "<p>a</p>".repeat(20_000) + "<div>".repeat(200) + "<nobr></nobr>".repeat(100)],
        [
            "links that are closed in order, as far as the text goes",
            `<div>${Array.from({ length: 100 }, (_, index) => `<a x${index}>${"<form><table><form></form></table></form>".repeat(16)}</a>`).join("")}</div>${"<p>a".repeat(15_000)}`,
        ],
        [
            "formats that a formula keeps open in a browser",
            `<p>${Array.from({ length: 100 }, (_, index) => `<b x${index}><math><mi><o:p></mi></math></b></o:p></mi></math>`).join("")}${"<p>a".repeat(15_000)}`,
        ],
        [
            "formats that a formula keeps open, behind a paragraph that is no longer there",
            `<p>${Array.from({ length: 100 }, (_, index) => `<b x${index}><math><mi><p><p></p><x-y></p></mi></math></b></x-y></mi></math>`).join("")}${"<p>a".repeat(15_000)}`,
        ],
        // The next ones build nothing nobody wrote, and kept Chrome busy for up to eighteen seconds.
        ["elements inside one another, in a format", `<b>${"<x>".repeat(85_000)}`],
        ["elements inside one another", "<x>".repeat(85_000)],
        ["blocks inside one another", "<div>".repeat(51_000)],
        ["cells in a drawing, where the next one does not close them", `<svg>${"<td>".repeat(60_000)}`],
        ["tables inside one another", "<table><td>".repeat(23_000)],
        ["items of two kinds of lists, which do not close one another", "<li><dd>".repeat(31_900)],
        ["films", "<video></video>".repeat(17_000)],
        ["base addresses", "<base>".repeat(42_000)],
        [
            "formats that are closed in order, as far as the text goes",
            "<b><b><b>" + "<div>".repeat(400) + "<p>a".repeat(50_000) + "<table><td><b><b><b><td></td><table></table></b></b></b>".repeat(50),
        ],
    ])("is what kept a browser busy: %s", (_name, html) => {
        expect(html.length).toBeLessThan(MAX_PASTE_HTML_LENGTH);
        expect(refused(html)).toBe(true);
        expect(pasteToMarkdown(html)).toBe("");
    });

    it("is no page for a formula, a drawing or a picture in it, however many links follow", () => {
        const links = Array.from({ length: 2000 }, (_, index) => `<p>a <a href="https://example.com/${index}">b</a></p>`).join("");

        for (const first of [
            "<math><mrow><mover><mi>x</mi><mo>-</mo></mover><mspace></mspace></mrow></math>",
            "<svg><title>a</title><desc>b</desc><g><path></path><text>c</text></g></svg>",
            '<svg><defs><filter id="a"><feOffset dy="1"></feOffset><feGaussianBlur></feGaussianBlur></filter></defs><path></path></svg>',
            "<a href=x><picture><source srcset=x><img src=x></picture></a>",
            "<a href=x><button>a</button><x-card>b</x-card></a>",
            "<select><option>a</option></select>",
        ]) {
            expect([first, refused(first + links)]).toEqual([first, false]);
        }
    });

    it.each([
        ["paragraphs", `${"<p>a".repeat(20_000)}`],
        ["items of a list", `<ul>${"<li>a".repeat(20_000)}</ul>`],
        ["names and what they mean", `<dl>${"<dt>a<dd>b".repeat(10_000)}</dl>`],
        ["cells", `<table>${"<tr><td>a<td>b".repeat(10_000)}</table>`],
        ["paragraphs behind a drawing", `<svg><path></path></svg>${"<p>a<br>b".repeat(20_000)}`],
        ["cells behind a formula", `<math><mi>x</mi></math><table>${"<tr><td>a<td>b".repeat(10_000)}</table>`],
    ])("is no page for tags that nobody closed: %s", (_name, html) => {
        expect(refused(html)).toBe(false);
    });

    it("is none of the test vectors, not nearly", () => {
        for (const { html, name } of vectors) {
            const counted = countMarkup(html);

            expect([name, counted.formats <= MAX_FORMATS / 2, counted.widest <= MAX_ATTRIBUTES / 2]).toEqual([name, true, true]);
            expect([name, mostElements(counted) <= MAX_ELEMENTS / 100]).toEqual([name, true]);
            expect([name, mostElements(counted) * counted.crossed <= MAX_MOVED / 100]).toEqual([name, true]);
            expect([name, counted.depth <= MAX_DEPTH / 10, counted.costly <= MAX_COSTLY / 100]).toEqual([name, true, true]);
        }
    });

    it("is said after the length, and not instead of it", () => {
        const html = differentFormats(MAX_FORMATS + 1);

        expect(readPaste(html).failure).toBe("too-many-elements");
        expect(readPaste(html.padEnd(MAX_PASTE_HTML_LENGTH + 1)).failure).toBe("too-long");
    });
});

describe("real documents of the greatest length", () => {
    it.each(REAL_DOCUMENTS)("are converted: $name", ({ build, ends }) => {
        const html = build(MAX_PASTE_HTML_LENGTH);
        const { markdown, failure } = readPaste(html);

        expect(html.length).toBeGreaterThan(0.97 * MAX_PASTE_HTML_LENGTH);
        expect(html.length).toBeLessThanOrEqual(MAX_PASTE_HTML_LENGTH);
        expect(failure).toBeNull();
        // To the last of it.
        expect(markdown?.trimEnd().endsWith(ends)).toBe(true);
    });

    it.each(REAL_DOCUMENTS)("keep a third of every limit free: $name", ({ build }) => {
        const counted = countMarkup(build(MAX_PASTE_HTML_LENGTH));

        expect(counted.crossed).toBe(0);
        expect(counted.formats).toBeLessThan((2 / 3) * MAX_FORMATS);
        expect(counted.widest).toBeLessThan((2 / 3) * MAX_ATTRIBUTES);
        expect(mostElements(counted)).toBeLessThan((2 / 3) * MAX_ELEMENTS);
        expect(counted.depth).toBeLessThan((2 / 3) * MAX_DEPTH);
        expect(counted.costly).toBeLessThan((2 / 3) * MAX_COSTLY);
    });
});

describe("the work of looking at it", () => {
    it.each([
        ["tags that do not end", (size: number) => "<b x ".repeat(size)],
        ["tags that do not end, in a comment", (size: number) => "<!--" + "<b x ".repeat(size)],
        ["quotes that do not end", (size: number) => '<b x="'.repeat(size)],
        ["comments that do not end", (size: number) => "<!--".repeat(size)],
        ["declarations that do not end", (size: number) => "<![CDATA[<!x</ ".repeat(size)],
        ["different formats", (size: number) => differentFormats(size)],
        ["equal formats inside one another", (size: number) => "<b>".repeat(size) + "</b>".repeat(size)],
        ["links inside one another", (size: number) => "<a x>".repeat(size) + "</a>".repeat(size)],
        ["one name", (size: number) => "<" + "b".repeat(5 * size)],
        ["one tag with many attributes", (size: number) => "<b" + " x=1".repeat(size)],
        ["style sheets that do not end", (size: number) => "<style></styl".repeat(size)],
        ["titles that do not end", (size: number) => "<title><".repeat(size)],
        ["cells, and a format in each", (size: number) => "<td><b>a</b>".repeat(size)],
    ])("grows with the length and no faster: %s", (_name, build) => {
        const sizes = new Map<number, string>();
        const work = (size: number): void => {
            const html = sizes.get(size) ?? build(size);
            sizes.set(size, html);
            growsTooFar(html);
        };

        expect(growth(work, 6000)).toBeLessThan(NEARLY_LINEAR);
    });
});
