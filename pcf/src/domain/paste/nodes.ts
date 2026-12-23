/**
 * The one place that touches the parsed clipboard document.
 *
 * The document comes from `DOMParser` and belongs to no window: its scripts do
 * not run and its images are not fetched. It is only read — nothing here
 * writes to it, moves a node out of it, or touches the page the control lives
 * in.
 *
 * It is read once, into records of our own, and everything else in the
 * conversion works on those. Two reasons.
 *
 * The first is that a pasted document can answer for itself. A `form` element
 * hands out its controls under their names, in place of whatever the property
 * of that name would have been: with `<input name="previousSibling">` in it,
 * the form's previous sibling is that input. A control belongs to a form it
 * names in its `form` attribute wherever it stands, so the answers can lead in
 * a circle, or back up to an ancestor. Asked the plain way, such a document
 * sends a walk through it round and round. So no property and no method is
 * ever taken from a node itself: all of them are taken from the prototypes
 * (`Node.prototype` and the others) and called on the node. Those cannot be
 * renamed by what was pasted, and the tree they describe is a tree. And a
 * record holds no node: what belongs to it is kept in this file, so that no
 * other code has anything it could ask the plain way.
 *
 * The second is a bound that holds whatever the first reason missed. Every
 * node taken from the document is counted, and so is every node handed on to
 * the conversion afterwards; past `MAX_NODE_READS` the reading stops. A walk
 * that never ends and one that visits the same nodes over and over both run
 * into it.
 *
 * `tests/pasteSource.test.ts` keeps it this way, by the names and by the
 * types: outside this file nothing under `paste/` names a part of the DOM, and
 * nowhere — here included — is anything read from a value that comes from
 * the platform. Here such a value is kept, compared with null and handed to a
 * question taken from a prototype, and that is all.
 */

/**
 * The longest HTML that is converted, in UTF-16 code units. Longer than this
 * it is not parsed at all, and the caller inserts the plain text instead.
 *
 * A limit on what is read is what makes a limit on the work possible: for
 * every shape of markup that is known to be costly in the conversion, the
 * time it takes grows with the length of the HTML and no faster
 * (`tests/pasteToMarkdown.test.ts` holds it to that), so the longest HTML is
 * also the longest such a conversion takes.
 *
 * How much of a document that is depends on where it was copied. Word writes
 * many times more markup than text, a plain web page far less; the number
 * says nothing about pages.
 *
 * It is no bound on what the parser does before the conversion begins; see
 * `MAX_NODE_READS`.
 */
export const MAX_PASTE_HTML_LENGTH = 256_000;

/**
 * How many nodes one conversion may read: four for every character of the
 * longest HTML it accepts.
 *
 * A node takes two characters of HTML at the least — `<p>a` is a paragraph
 * and a text. Each is read once to take it from the document and once to
 * convert it, and again for every question that looks ahead: whether a
 * paragraph carries the marker of a Word list, whether a table holds another
 * and how its cells are aligned, whether a list item begins with a checkbox,
 * what language a code block names. Dense markup of one kind — paragraphs,
 * list items or cells of one letter, alone or inside a table — comes to less
 * than two reads for a character. Where one such question is asked inside
 * another it is more: a table inside a paragraph is searched again for every
 * paragraph around it, half a read for a character each time
 * (`tests/pasteNodes.test.ts` counts all of these). Four leaves room for
 * four such levels and ends what goes on from there.
 *
 * What goes beyond it is markup made to be read many times over, or made to
 * grow in the parser: formatting that is left open is opened again by the
 * parser in every paragraph that follows, so a few hundred characters of it
 * can stand for any number of elements nobody wrote. The parser builds those
 * before anything here can count them, and nothing here can interrupt it: the
 * limit ends the reading, not the parsing.
 */
export const MAX_NODE_READS = 4 * MAX_PASTE_HTML_LENGTH;

/** Thrown when a conversion has read as many nodes as it may. Never leaves `pasteToMarkdown`. */
export class TooManyNodes extends Error {
    public constructor() {
        super("The pasted document has more nodes than one conversion reads.");
        this.name = "TooManyNodes";
    }
}

/** A piece of text in the pasted document. */
export interface PastedText {
    readonly kind: "text";
    readonly text: string;
}

/**
 * An element of the pasted document. What is inside it and what its attributes
 * say is asked through `partsOf` and `attributeOf`.
 */
export interface PastedElement {
    readonly kind: "element";
    /** The element name as the parser wrote it: in lower case for HTML, in its own spelling for SVG and MathML. */
    readonly name: string;
}

/** A comment or anything else that is neither text nor element. It holds nothing that is read. */
export interface PastedOther {
    readonly kind: "other";
}

export type PastedNode = PastedText | PastedElement | PastedOther;

const ELEMENT = 1;
const TEXT = 3;
const OTHER: PastedOther = { kind: "other" };

/** The questions put to the document, each taken from a prototype and not from a node. */
interface Questions {
    readonly kindOf: (this: Node) => number;
    readonly firstIn: (this: Node) => Node | null;
    readonly nextAfter: (this: Node) => Node | null;
    readonly nameOf: (this: Element) => string;
    readonly textOf: (this: CharacterData) => string;
    readonly attribute: (this: Element, name: string) => string | null;
}

/** What a prototype itself holds under a name: the getter of a property, or a method. */
function own<Asked>(prototype: object, name: string, part: "get" | "value"): Asked {
    const held: { readonly get?: unknown; readonly value?: unknown } | undefined = Object.getOwnPropertyDescriptor(prototype, name);
    const found = part === "get" ? held?.get : held?.value;
    if (typeof found !== "function") {
        throw new TypeError(`This platform does not answer "${name}" the way a browser does.`);
    }
    return found as Asked;
}

function questions(): Questions {
    return {
        kindOf: own(Node.prototype, "nodeType", "get"),
        firstIn: own(Node.prototype, "firstChild", "get"),
        nextAfter: own(Node.prototype, "nextSibling", "get"),
        nameOf: own(Element.prototype, "localName", "get"),
        textOf: own(CharacterData.prototype, "data", "get"),
        attribute: own(Element.prototype, "getAttribute", "value"),
    };
}

/** One reading of one document: how much of it has been read, and how its elements are asked. */
class Reading {
    public reads = 0;

    public constructor(
        private readonly limit: number,
        public readonly ask: Questions
    ) {}

    public count(nodes: number): void {
        this.reads += nodes;
        if (this.reads > this.limit) {
            throw new TooManyNodes();
        }
    }
}

/** What this file knows of an element and keeps to itself. */
interface Known {
    readonly element: PastedElement;
    /** The element in the document. Never handed out. */
    readonly source: Element;
    readonly parts: PastedNode[];
    readonly reading: Reading;
}

/**
 * Kept beside the records and not on them. A record is its kind and its name
 * and nothing else, so no code outside this file can come by a node of the
 * document, whatever it does with a record.
 */
const KNOWN = new WeakMap<PastedElement, Known>();

function knownOf(element: PastedElement): Known {
    const known = KNOWN.get(element);
    if (known === undefined) {
        throw new TypeError("This element was not read from pasted HTML.");
    }
    return known;
}

function note(source: Element, reading: Reading): Known {
    const known: Known = {
        element: { kind: "element", name: reading.ask.nameOf.call(source) },
        source,
        parts: [],
        reading,
    };
    KNOWN.set(known.element, known);
    return known;
}

/**
 * Reads an element and everything below it into records.
 *
 * Reads the tree with a list of the elements whose content is still to be
 * read and not by recursion, so the depth of the markup costs nothing here.
 *
 * @param top An element of a document that belongs to no window.
 * @param limit How many nodes may be read, here and afterwards.
 * @throws TooManyNodes when there are more nodes than may be read.
 */
export function readTree(top: Element, limit: number = MAX_NODE_READS): PastedElement {
    const reading = new Reading(limit, questions());
    const { ask } = reading;

    reading.count(1);
    const root = note(top, reading);
    const open = [root];
    for (let holder = open.pop(); holder !== undefined; holder = open.pop()) {
        for (let node = ask.firstIn.call(holder.source); node !== null; node = ask.nextAfter.call(node)) {
            reading.count(1);
            const kind = ask.kindOf.call(node);
            if (kind === TEXT) {
                holder.parts.push({ kind: "text", text: ask.textOf.call(node as CharacterData) });
            } else if (kind === ELEMENT) {
                const inner = note(node as Element, reading);
                holder.parts.push(inner.element);
                open.push(inner);
            } else {
                holder.parts.push(OTHER);
            }
        }
    }
    return root.element;
}

/**
 * Parses HTML and reads the document into records.
 *
 * @param limit How many nodes may be read, here and afterwards.
 * @returns The root element, or null when the parser gave a document without one.
 * @throws TooManyNodes when the document has more nodes than may be read.
 */
export function readPasted(html: string, limit: number = MAX_NODE_READS): PastedElement | null {
    const parse = own<(this: DOMParser, html: string, type: "text/html") => Document>(DOMParser.prototype, "parseFromString", "value");
    const rootOf = own<(this: Document) => Element | null>(Document.prototype, "documentElement", "get");
    const top = rootOf.call(parse.call(new DOMParser(), html, "text/html"));
    return top === null ? null : readTree(top, limit);
}

/**
 * What stands directly inside an element, in the order of the document.
 *
 * @throws TooManyNodes when the conversion has read as many nodes as it may.
 */
export function partsOf(element: PastedElement): readonly PastedNode[] {
    const known = knownOf(element);
    known.reading.count(known.parts.length);
    return known.parts;
}

/** The value of an attribute, or null when the element does not have it. */
export function attributeOf(element: PastedElement, name: string): string | null {
    const known = knownOf(element);
    return known.reading.ask.attribute.call(known.source, name);
}

/** How many nodes the reading that `element` belongs to has read so far. */
export function readsOf(element: PastedElement): number {
    return knownOf(element).reading.reads;
}
