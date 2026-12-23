/**
 * What can be told of pasted HTML before the parser sees it: how much the
 * parser could make of it at the most.
 *
 * An HTML parser builds elements nobody wrote. Formatting that is still open
 * when its paragraph ends (`<p><b>a<p>b`) is opened again in the next one, and
 * in the one after that, with all its attributes. Five hundred different tags
 * left open and a thousand paragraphs behind them are eight thousand characters
 * of HTML, half a million elements, and most of a minute in which the page
 * stands still. Nothing can interrupt it, and the limits of `paste/nodes` only
 * begin to count when it is done. So the HTML is looked at first, as text.
 *
 * This is no parser and does not try to be one. It counts a tag wherever a `<`
 * stands, in a comment and inside an attribute as well, and where it cannot
 * tell what the parser would do it counts the worse of the two. It may refuse a
 * document the parser would have managed; it must not pass one that grows. The
 * work is in proportion to the length of the HTML.
 *
 * Why the bound holds, by the rules of the HTML standard for building the tree:
 *
 * - The parser remembers the formatting that is open, to open it again. Of tags
 *   that are equal in name and attributes it remembers three.
 * - Nothing is opened again before something was closed, and only a tag closes
 *   anything: for every `<` the remembered formatting is opened once at the most.
 * - An end tag of formatting with blocks still open inside (`<b><div></b>`)
 *   takes the blocks out of the format and puts the format into the blocks. That
 *   moves everything they hold, which can be all there is so far.
 * - So it matters when a format is closed. It is, for certain, when its end tag
 *   comes with everything behind the start tag closed again, in order, and
 *   nothing among it but formats and the elements of `ORDERLY` below. In every
 *   other case it counts as open to the end, and its end tag as one that moves
 *   blocks.
 *
 * `tests/pastePrecheck.test.ts` holds the bound against a real parser, on random
 * documents and on the shapes that were found to break earlier forms of it.
 *
 * It is a bound on what is built and moved, not on the time. Two shapes that
 * build nothing of their own cost a browser far more than others of their length,
 * and have limits of their own: elements deep inside one another, and those that
 * bring something along (`MAX_DEPTH`, `MAX_COSTLY`). The depth is no bound, but a
 * count of tags: the parser can go several times as deep, where it passes over end
 * tags or puts a body and a row around a cell.
 */
import { MAX_NODE_READS } from "./nodes";

/**
 * How many formats and links the parser may have to remember at one time.
 *
 * The time to open one format again grows faster than the number of formats
 * that are open: with thirty it is next to nothing, with five hundred a single
 * paragraph takes a twentieth of a second. What Word, Excel, Outlook and the
 * editors of the web write is closed where it was opened, a few formats inside
 * one another at the most. A format or a link around a table counts to the end
 * of the document, and so does one around anything else that is not in the lists
 * below, and every one behind a drawing or a formula that nothing certain can be
 * said of. Equal ones count up to three times. With more than 32 of them the
 * document comes as plain text.
 */
export const MAX_FORMATS = 32;

/**
 * How many elements the parser may be able to build. The same number as the
 * nodes one conversion reads: a document with more would be parsed only to be
 * given up. A browser builds that many in half a second to a second and a half.
 */
export const MAX_ELEMENTS = MAX_NODE_READS;

/**
 * How many elements the parser may be able to move from one place to another. An
 * end tag that takes a block out of a format moves all that is in it, and the
 * next one can move the same again. At this number a browser is busy with it for
 * up to two seconds.
 */
export const MAX_MOVED = 16 * MAX_ELEMENTS;

/**
 * How many attributes the tag of a format or of a link may have. An element that
 * is opened again gets all of them again: one format with ten thousand
 * attributes, in twenty thousand paragraphs, is few elements and two hundred
 * million attributes. Programs write a handful.
 */
export const MAX_ATTRIBUTES = 32;

/**
 * How many elements may be open inside one another, as far as the tags tell.
 *
 * To put one more element into eighty thousand others, a browser goes through
 * them: `<x>` over and over, up to the greatest length, takes it nine seconds,
 * and eighteen with a format around it. Five thousand take less than a tenth of
 * a second. Mails that quote one another and pages in many boxes come to some
 * dozens.
 */
export const MAX_DEPTH = 5000;

/**
 * How many tags of `COSTLY` may stand in the HTML. A browser builds the controls
 * of each `video` and `audio` while it parses, which takes a thousand times as
 * long as another element, and looks through the whole document at each `base`. A
 * page has a few of them, if any. Those a browser copies with an option
 * (`COPIES_AN_OPTION`) count once for each copy.
 */
export const MAX_COSTLY = 1000;

/** What the parser remembers while it is open, and opens again: the formatting elements of the standard. */
const FORMATTING: ReadonlySet<string> = new Set([
    "a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u",
]);

/** How many equal formats inside one another the parser remembers. It forgets the first when another one comes. */
const REMEMBERED = 3;

/** Formats that are never inside one another: the parser closes the first one where another one begins. */
const ALONE: ReadonlySet<string> = new Set(["a", "nobr"]);

/**
 * Elements that leave nothing behind. Once each of them is closed in the text in
 * the order it was opened, the parser has none of them open any more, whatever
 * they stand in: either it took them all and closed them all, or it passed over
 * them. It can have closed more than that, a paragraph around a paragraph, but
 * not less.
 *
 * It is a list of what is known to be so, and everything else is taken for the
 * opposite. That is not caution for its own sake. A `form` in a `form` is passed
 * over and its end tag closes the outer one, a `td` closes the cell before it and
 * forgets the formatting in it, an `input` ends a `select`: in each case the text
 * is in perfect order and the parser has something open that the text has closed.
 *
 * A `title` is on it for the drawings in links, but only with nothing in it that
 * looks like a tag. In a drawing that would be one, elsewhere it is text.
 *
 * To compare this with one parser is not enough. The one in jsdom closes an `mi`
 * where the standard and the browsers do not (`HOLDS_HTML`).
 */
const ORDERLY: ReadonlySet<string> = new Set([
    // Blocks.
    "address", "article", "aside", "blockquote", "center", "dd", "details", "div", "dl", "dt", "figcaption", "figure",
    "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "li", "main", "nav", "ol", "p", "pre", "section",
    "summary", "ul",
    // In a line.
    "abbr", "acronym", "audio", "bdi", "bdo", "button", "canvas", "cite", "data", "del", "dfn", "ins", "kbd", "label", "mark",
    "output", "picture", "q", "samp", "span", "sub", "sup", "time", "var", "video",
    // A drawing, a formula, a list to choose from, and what they are made of. In a page an `image`
    // is an `img`, and its end tag is passed over.
    "animate", "animatemotion", "animatetransform", "circle", "clippath", "defs", "desc", "ellipse", "filter", "g", "image",
    "line", "lineargradient", "marker", "mask", "metadata", "mpath", "path", "pattern", "polygon", "polyline",
    "radialgradient", "rect", "set", "stop", "svg", "switch", "symbol", "text", "textpath", "title", "tspan", "use", "view",
    "feblend", "fecolormatrix", "fecomponenttransfer", "fecomposite", "feconvolvematrix", "fediffuselighting",
    "fedisplacementmap", "fedistantlight", "fedropshadow", "feflood", "fefunca", "fefuncb", "fefuncg", "fefuncr",
    "fegaussianblur", "feimage", "femerge", "femergenode", "femorphology", "feoffset", "fepointlight",
    "fespecularlighting", "fespotlight", "fetile", "feturbulence",
    "annotation", "math", "menclose", "merror", "mfrac", "mi", "mmultiscripts", "mn", "mo", "mover", "mpadded", "mphantom",
    "mprescripts", "mroot", "mrow", "ms", "mspace", "msqrt", "mstyle", "msub", "msubsup", "msup", "mtable", "mtd", "mtext",
    "mtr", "munder", "munderover", "semantics",
    "optgroup", "option", "select",
]);

/** Elements that leave nothing behind either, and have no end tag. */
const ORDERLY_AND_EMPTY: ReadonlySet<string> = new Set(["area", "br", "embed", "hr", "img", "link", "meta", "source", "track", "wbr"]);

/** How many elements one tag builds at the most: a cell, with the row and the table body that were left out. */
const BUILT_BY_A_TAG = 3;

/**
 * How many formats an end tag copies at the most that takes blocks out of a format:
 * it does so for eight blocks inside one another, and for each it copies the
 * format and up to three others in between.
 */
const COPIED_BY_AN_END_TAG = 8 * 4;

/** Elements in which the parser passes over formatting and one another, or takes them for something else. */
const APART: ReadonlySet<string> = new Set(["math", "select", "svg"]);

/**
 * Parts of a drawing or a formula with HTML inside. An element that was left open
 * in one of them keeps it open: its end tag is passed over, and so is the end tag
 * of the drawing and of the format around it.
 *
 * There are three more. `foreignObject` and `annotation-xml` are not in `ORDERLY`,
 * and nothing is certain behind them anyway; a `title` is only there with nothing
 * in it that could be left open.
 */
const HOLDS_HTML: ReadonlySet<string> = new Set(["desc", "mi", "mn", "mo", "ms", "mtext"]);

/**
 * What shows the chosen option of a list where a page draws the list itself. The
 * browser copies all that is in the option into each of these, while it parses
 * and every time another option turns out to be the chosen one.
 */
const COPIES_AN_OPTION = "selectedcontent";

/** The longest name in any of these lists. No rule of the parser names an element with a longer one. */
const LONGEST_NAME = "fecomponenttransfer".length;

/** Elements that cost a browser far more than others (`MAX_COSTLY`). */
const COSTLY: ReadonlySet<string> = new Set(["audio", "base", "video"]);

/** What begins a drawing or a formula. */
const DRAWINGS: ReadonlySet<string> = new Set(["math", "svg"]);

/**
 * Elements that are never deep inside one another, however many are left open:
 * they hold nothing, or the next one ends the one before it. In a drawing or a
 * formula they are the end of it.
 */
const NEVER_DEEP: ReadonlySet<string> = new Set(["br", "embed", "hr", "img", "meta", "p"]);

/** The same, but for a drawing and a formula: there each of them is an element like any other, and stays open. */
const DEEP_IN_A_DRAWING: ReadonlySet<string> = new Set([
    "area", "base", "col", "image", "input", "link", "param", "source", "track", "wbr",
    "colgroup", "option", "tbody", "td", "tfoot", "th", "thead", "tr",
]);

/**
 * The items of a list, by what ends them: the next one of the same kind. One of
 * the other kind does not, and stands inside: `<li><dd><li><dd>` is four deep.
 */
const ITEMS: ReadonlyMap<string, string> = new Map([["li", "li"], ["dt", "dd"], ["dd", "dd"]]);

/** What was counted in the HTML. */
export interface MarkupCount {
    /** How often a `<` stands in it. Every tag, comment and declaration begins with one. */
    readonly tags: number;
    /** How many formats and links the parser may have to remember at one time. */
    readonly formats: number;
    /** How many tags may close a format that still has blocks open inside. */
    readonly crossed: number;
    /** How many elements get a copy of an option. */
    readonly copying: number;
    /** The most attributes one tag of a format or of a link has; without an end when that cannot be told. */
    readonly widest: number;
    /** How many elements are open at one time, going by the number of start tags and end tags of each name. */
    readonly depth: number;
    /** How many tags are there of elements that cost a browser far more than others. */
    readonly costly: number;
}

interface Tag {
    /** In lower case; empty when it did not end, or is longer than any in the lists above. */
    readonly name: string;
    /** Where the text behind the tag begins, or -1 when that was not found. */
    readonly end: number;
    readonly attributeCount: number;
}

function isSpace(character: string): boolean {
    return character === " " || character === "\n" || character === "\t" || character === "\r" || character === "\f";
}

function isLetter(character: string): boolean {
    return (character >= "a" && character <= "z") || (character >= "A" && character <= "Z");
}

/**
 * Reads a tag the way the tokenizer of a parser does, up to its `>`: one in
 * quotes behind an equals sign does not end it.
 *
 * @param from Where the name begins.
 * @param to Where to stop. A tag that goes on behind it has no end.
 */
function readTag(html: string, from: number, to: number): Tag {
    let at = from;
    while (at < to && html[at] !== ">" && html[at] !== "/" && !isSpace(html.charAt(at))) {
        at += 1;
    }
    if (at === to) {
        return { name: "", end: -1, attributeCount: 0 };
    }
    // Only the letters a parser takes for equal: toLowerCase makes a "k" of the Kelvin sign as well.
    const name =
        at - from > LONGEST_NAME ? "" : html.slice(from, at).replace(/[A-Z]/g, (letter) => letter.toLowerCase());

    let attributeCount = 0;
    // "between": an attribute can begin; "name": in the name of one; "named": behind the
    // name, where an equals sign still belongs to it; "equals": a value can begin; "bare": in
    // a value without quotes. Otherwise the quote the value ends with.
    let state = "between";
    for (; at < to; at += 1) {
        const character = html.charAt(at);
        if (state === '"' || state === "'") {
            state = character === state ? "between" : state;
        } else if (character === ">") {
            return { name, end: at + 1, attributeCount };
        } else if (state === "equals") {
            state = isSpace(character) ? state : character === '"' || character === "'" ? character : "bare";
        } else if (isSpace(character)) {
            state = state === "name" ? "named" : state === "bare" ? "between" : state;
        } else if (state !== "bare") {
            if (character === "/") {
                state = "between";
            } else if (character === "=" && state !== "between") {
                state = "equals";
            } else if (state !== "name") {
                state = "name";
                attributeCount += 1;
            }
        }
    }
    return { name, end: -1, attributeCount };
}

/** Finds a text from places that only ever move forward; behind the last one it is the end of the HTML. */
function finder(html: string, text: string): (from: number) => number {
    let found = -1;
    return (from) => {
        if (found < from) {
            const next = html.indexOf(text, from);
            found = next === -1 ? html.length : next;
        }
        return found;
    };
}

/** Counts what `growsTooFar` needs. */
export function countMarkup(html: string): MarkupCount {
    /**
     * The elements that are open for certain, the last one opened last: an end tag
     * for the last of them closes it, in the text and in the parser.
     */
    const open: { readonly name: string; readonly text: string }[] = [];
    /** Where the formats stand among them, by name. */
    const places = new Map<string, number[]>();
    /** The first of them that an end tag can still close for certain. */
    let certainFrom = 0;

    /** The formats the parser may remember, as they are written, and how often each of them. */
    const held = new Map<string, number>();
    let remembered = 0;
    /** The formats that may be open, by name. */
    const unclosed = new Map<string, number>();

    /** How many elements may be open that formatting does not count in. It stays when nothing can be told any more. */
    let apart = 0;
    /** How many are open that hold HTML in a drawing or a formula. */
    let holding = 0;
    /** How many drawings and formulas may be open. It stays, like `apart`. */
    let drawings = 0;
    /** How many more start tags than end tags there were, by name and of all names. */
    const begun = new Map<string, number>();
    let deep = 0;
    /** The kind of the last item of a list that began. */
    let lastItem: string | undefined;
    /** Up to here it may all be a comment or the inside of a tag. */
    let hiddenTo = 0;
    /** Whether every `title` so far ended before the next tag. Behind one that did not, another one may be its text. */
    let titlesEnded = true;

    let tags = 0;
    let formats = 0;
    let crossed = 0;
    let copying = 0;
    let widest = 0;
    let depth = 0;
    let costly = 0;
    const nextTag = finder(html, "<");
    const nextBracket = finder(html, ">");
    const endOfComment = finder(html, "-->");
    const endOfSection = finder(html, "]]>");

    /** From here on nothing can be told of what is open now. What the parser may remember of it stays counted. */
    const loseTrack = (): void => {
        open.length = 0;
        places.clear();
        certainFrom = 0;
        holding = 0;
    };
    /** The same text is the same tag. */
    const hold = (name: string, text: string): void => {
        const equal = held.get(text) ?? 0;
        held.set(text, equal + 1);
        remembered += equal < REMEMBERED ? 1 : 0;
        formats = Math.max(formats, remembered);
        unclosed.set(name, (unclosed.get(name) ?? 0) + 1);
    };
    const release = (name: string, text: string): void => {
        const equal = (held.get(text) ?? 0) - 1;
        held.set(text, equal);
        remembered -= equal < REMEMBERED ? 1 : 0;
        unclosed.set(name, (unclosed.get(name) ?? 0) - 1);
        places.get(name)?.pop();
    };

    for (let at = nextTag(0); at < html.length; at = nextTag(at + 1)) {
        tags += 1;
        const isEnd = html[at + 1] === "/";
        const from = at + (isEnd ? 2 : 1);
        if (!isLetter(html.charAt(from))) {
            // A comment, or something the parser makes one of; or a `<` that is only text.
            if (html.startsWith("<!--", at)) {
                hiddenTo = Math.max(hiddenTo, endOfComment(at + 4));
            } else if (html.startsWith("<![CDATA[", at)) {
                hiddenTo = Math.max(hiddenTo, endOfSection(at));
            } else if (isEnd || html[at + 1] === "!" || html[at + 1] === "?") {
                hiddenTo = Math.max(hiddenTo, nextBracket(at));
            }
            continue;
        }

        let tag = readTag(html, from, nextTag(from));
        const hidden = at < hiddenTo;
        if (tag.end === -1 && !hidden) {
            // Not in a comment and not in another tag, so a `<` in it is part of it.
            tag = readTag(html, from, html.length);
        }
        const { name, end, attributeCount } = tag;
        hiddenTo = Math.max(hiddenTo, end === -1 ? html.length : end);

        if (!isEnd) {
            costly += COSTLY.has(name) ? 1 : 0;
            const item = ITEMS.get(name);
            const endsTheLast = item !== undefined && item === (lastItem ?? item);
            lastItem = item ?? lastItem;
            if (!endsTheLast && !NEVER_DEEP.has(name) && (drawings > 0 || !DEEP_IN_A_DRAWING.has(name))) {
                begun.set(name, (begun.get(name) ?? 0) + 1);
                deep += 1;
                depth = Math.max(depth, deep);
            }
        } else if (!hidden && end !== -1 && (begun.get(name) ?? 0) > 0) {
            begun.set(name, (begun.get(name) ?? 0) - 1);
            deep -= 1;
        }

        copying += name === COPIES_AN_OPTION && !isEnd ? 1 : 0;
        if (name === "" || name === COPIES_AN_OPTION || name.includes(":") || (name.includes("-") && name !== "annotation-xml")) {
            // No rule for closing elements names it; the names with a colon are those of Office, those
            // with a hyphen are what web pages define. Such an element is closed with the one around
            // it, and keeps nothing open; but for one that stands in an element of `HOLDS_HTML`, and
            // then nothing is certain from here on. That element need not be the last that is open
            // here: a paragraph ends the one it stands in, and the text has that one still open.
            if (holding > 0) {
                loseTrack();
            }
            continue;
        }

        const isFormat = FORMATTING.has(name);
        // One without an end is equal to no other. It is not read to the end of the HTML each time.
        const text = end === -1 ? `<${at}` : html.slice(at, end);
        if (isEnd) {
            const last = open.length > certainFrom ? open[open.length - 1] : undefined;
            if (!hidden && last?.name === name) {
                open.pop();
                apart -= APART.has(name) ? 1 : 0;
                drawings -= DRAWINGS.has(name) ? 1 : 0;
                holding -= HOLDS_HTML.has(name) ? 1 : 0;
                if (isFormat) {
                    release(name, last.text);
                }
            } else {
                // It can have closed any of those that are open, or none.
                crossed += isFormat ? 1 : 0;
                loseTrack();
            }
            continue;
        }

        if (isFormat) {
            // One that goes on behind the next `<`, if it is a tag, can have any number of them.
            widest = Math.max(widest, end === -1 && hidden ? Number.POSITIVE_INFINITY : attributeCount);
            if (ALONE.has(name) && (unclosed.get(name) ?? 0) > 0) {
                // It ends the first one, and that takes blocks and other formats out of their place.
                crossed += 1;
                loseTrack();
            }
            hold(name, text);
        }
        if (name === "title" && (end === -1 || !html.startsWith("</title>", html.indexOf("<", end)))) {
            titlesEnded = false;
        }
        const isOrderly = isFormat || ORDERLY_AND_EMPTY.has(name) || (ORDERLY.has(name) && (titlesEnded || name !== "title"));
        if (hidden || !isOrderly || (apart > 0 && (isFormat || APART.has(name)))) {
            loseTrack();
        } else if (!ORDERLY_AND_EMPTY.has(name)) {
            if (isFormat) {
                // The one the parser forgets here is not closed by its own end tag any more.
                const equal = places.get(name) ?? [];
                certainFrom = Math.max(certainFrom, (equal[equal.length - REMEMBERED] ?? -1) + 1);
                // Copying the list instead would take a time that grows with the square of the nesting.
                equal.push(open.length);
                places.set(name, equal);
            }
            open.push({ name, text });
            holding += HOLDS_HTML.has(name) ? 1 : 0;
        }
        apart += APART.has(name) ? 1 : 0;
        drawings += DRAWINGS.has(name) ? 1 : 0;
    }
    return { tags, formats, crossed, copying, widest, depth, costly };
}

/** How many elements a parser builds for HTML with this in it, at the most. */
export function mostElements({ tags, formats, crossed, copying }: Pick<MarkupCount, "tags" | "formats" | "crossed" | "copying">): number {
    // The one more tag is the document: it has a root, a head and a body without any.
    const built = (tags + 1) * (formats + BUILT_BY_A_TAG) + crossed * COPIED_BY_AN_END_TAG;
    // All of it can be in the options.
    return built * (1 + copying);
}

/** Whether the parser could make more of the HTML than a conversion takes. */
export function growsTooFar(html: string): boolean {
    const counted = countMarkup(html);
    const elements = mostElements(counted);
    return (
        counted.formats > MAX_FORMATS ||
        counted.widest > MAX_ATTRIBUTES ||
        counted.depth > MAX_DEPTH ||
        counted.costly * (1 + counted.copying) > MAX_COSTLY ||
        elements > MAX_ELEMENTS ||
        elements * counted.crossed > MAX_MOVED
    );
}
