/**
 * Random HTML made to be hard on a parser: formatting left open, blocks and
 * cells in the wrong order, attributes with tags in them, comments and style
 * sheets that begin inside one another.
 *
 * The same seed gives the same documents, so a failure can be looked at again.
 */

/** Numbers from 0 up to 1 that depend on the seed and nothing else (mulberry32). */
export function seeded(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

const FORMATS = ["b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u", "a"];

const COMMON = ["div", "p", "li"];

const OTHERS = [
    "address", "annotation-xml", "applet", "blockquote", "body", "br", "button", "caption", "center", "col", "colgroup",
    "dd", "desc", "dt", "fieldset", "foreignObject", "form", "frameset", "h1", "h2", "head", "hr", "html", "iframe",
    "img", "input", "label", "marquee", "math", "mi", "mtext", "noembed", "noframes", "noscript", "o:p", "object",
    "option", "path", "pre", "rt", "ruby", "script", "select", "span", "style", "svg", "table", "tbody", "td",
    "template", "textarea", "th", "title", "tr", "ul", "x-card", "xmp",
];

const ATTRIBUTES = [
    " x", " x=1", " x='a>b'", ' x="</b>"', ' x="<div>"', ' x="<!--"', " /", "/", "\n", " x=<b>", " x = '1'", "\0", " =x", " '",
    " encoding=text/html", " type=hidden",
];

const PIECES = [
    "<!--", "-->", "--!>", "<!-->", "<!--->", "<!---->", "<![CDATA[", "]]>", "<!doctype html>", "<!x>", "<!", "<?x>",
    "</>", "</ b>", "< b>", "<", ">", "<b", "<div", "</b", '"', "'", "</b<", "<b<", "</style<", "<!--<div>-->",
    "<!--</div>-->", "<style><!--</style>",
];

const TEXTS = ["", "a", " ", "a b", "&lt;"];

/** One document of up to two hundred steps, from a few kinds of formats and blocks. */
export function randomMarkup(random: () => number): string {
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
    const some = <T>(most: number, one: () => T): T[] => Array.from({ length: 1 + Math.floor(random() * most) }, one);

    const formats = some(4, () => pick(FORMATS));
    const blocks = some(5, () => pick(random() < 0.4 ? COMMON : OTHERS));
    const pieces = random() < 0.5 ? 0 : 0.1 * random();
    const attributes = random() < 0.5 ? 0 : random();
    const formatting = random();
    const closing = 0.6 * random();

    const open: string[] = [];
    let html = "";
    for (let step = Math.floor(200 * random() ** 2); step >= 0; step -= 1) {
        if (random() < pieces) {
            html += pick(PIECES);
            continue;
        }
        const name = pick(random() < formatting ? formats : blocks);
        if (random() < closing) {
            // Mostly what was opened last, so that it is not all in the wrong order.
            html += `</${(random() < 0.8 ? open.pop() : undefined) ?? name}>`;
        } else {
            open.push(name);
            html += `<${random() < 0.05 ? name.toUpperCase() : name}${random() < attributes ? pick(ATTRIBUTES) : ""}>`;
        }
        html += pick(TEXTS);
    }
    return html;
}

/** Elements that belong together: where one is inside another, the parser has rules of its own. */
const FAMILIES = [
    ["table", "tr", "td", "tbody"], ["table", "form", "td"], ["form", "table", "div"], ["caption", "table", "td"],
    ["select", "option", "input"], ["svg", "g", "p"], ["svg", "desc", "title"], ["svg", "filter", "feOffset"], ["math", "mi", "div"], ["button", "p", "div"],
    ["li", "ul", "div"], ["object", "marquee", "td"], ["template", "td", "div"], ["script", "style", "title"], ["h1", "h2", "p"],
];

/** Elements without an end tag. */
export const VOID: ReadonlySet<string> = new Set([
    "area", "base", "basefont", "bgsound", "br", "col", "embed", "frame", "hr", "image", "img", "input", "keygen", "link",
    "meta", "param", "source", "track", "wbr",
]);

/** The elements of HTML, those it no longer has included, and some of drawings, formulas and other programs. */
export const ELEMENTS = [
    ...FORMATS, ...VOID,
    "abbr", "acronym", "address", "animate", "annotation", "annotation-xml", "applet", "article", "aside", "audio", "bdi", "bdo",
    "blockquote", "body", "button", "canvas", "caption", "center", "circle", "cite", "clipPath", "colgroup", "data",
    "datalist", "dd", "defs", "del", "desc", "details", "dfn", "dialog", "dir", "div", "dl", "dt", "ellipse", "feComponentTransfer", "feFuncR", "feMerge",
    "feMergeNode", "feOffset", "fieldset", "figcaption", "figure", "filter", "footer", "foreignObject", "form", "frameset", "g", "h1", "h2", "h3", "h4", "h5", "h6", "head",
    "header", "hgroup", "html", "iframe", "ins", "kbd", "label", "legend", "li", "line", "linearGradient", "listing", "main",
    "malignmark", "map", "mark", "marquee", "mask", "math", "menu", "metadata", "meter", "mfrac", "mglyph", "mi", "mn", "mo", "mrow", "ms",
    "msqrt", "mstyle", "msub", "msubsup", "msup", "mtext", "nav", "noembed", "noframes", "noscript", "o:p", "object", "ol",
    "optgroup", "option", "output", "p", "path", "picture", "plaintext", "polygon", "polyline", "pre", "progress", "q", "rb",
    "rect", "rp", "rt", "rtc", "ruby", "samp", "script", "search", "section", "select", "semantics", "slot", "span", "stop",
    "style", "sub", "summary", "sup", "svg", "switch", "table", "tbody", "td", "template", "text", "textarea", "tfoot", "th", "thead",
    "time", "title", "tr", "tspan", "ul", "use", "var", "video", "x-card", "xmp",
];

/**
 * A small document in perfect order: every element is closed where it was
 * opened. Few kinds of elements, deep inside one another, and formats and links
 * among them everywhere.
 */
export function randomTree(random: () => number): string {
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;

    const kinds = [...pick(FAMILIES), pick(random() < 0.5 ? COMMON : OTHERS)];
    const formats = [pick(FORMATS), pick(FORMATS)];
    const formatting = 0.15 + 0.3 * random();
    let left = 3 + Math.floor(20 * random());

    const element = (name: string, depth: number): string => {
        left -= 1;
        if (VOID.has(name)) {
            return `<${name}>`;
        }
        let inside = random() < 0.3 ? "a" : "";
        while (left > 0 && depth < 10 && random() < 0.7) {
            inside += element(pick(random() < formatting ? formats : kinds), depth + 1);
        }
        return `<${name}>${inside}</${name}>`;
    };
    let html = "";
    while (left > 0) {
        html += element(pick(random() < 0.5 ? formats : kinds), 0);
    }
    return html;
}
