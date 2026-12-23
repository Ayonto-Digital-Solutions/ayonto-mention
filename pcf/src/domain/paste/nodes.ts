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
 * into it. What an element says in its attributes is counted the same way,
 * character by character, each time it is asked and each time an address is
 * written out again: past `MAX_ATTRIBUTE_CHARACTERS` the conversion stops as
 * well.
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
 * (`tests/pasteToMarkdown.test.ts` holds it to that), or the conversion runs
 * into one of the two counts below and ends there. Neither count sees how many
 * attributes an element has, only what they say; that a few tags cannot stand
 * for any number of attributes is seen to before the parsing. So the longest
 * HTML is also the longest such a conversion takes.
 *
 * How much of a document that is depends on where it was copied. Word writes
 * many times more markup than text, a plain web page far less; the number
 * says nothing about pages.
 *
 * It is no bound on what the parser makes of the HTML; `paste/precheck` is.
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
 * What goes beyond it is markup made to be read many times over, or a table
 * made to be filled up: the cells that are missing in its rows are written as
 * well, and count as nodes. Formatting that is left open is opened again by the
 * parser in every paragraph that follows, and a few hundred characters of it
 * could stand for any number of elements nobody wrote. `paste/precheck` keeps
 * such HTML from the parser, by the same number.
 */
export const MAX_NODE_READS = 4 * MAX_PASTE_HTML_LENGTH;

/**
 * How many characters of attribute values one conversion may use: four for
 * every character of the longest HTML it accepts, as with the nodes. A value
 * counts with its length every time it is asked for, and the address of a
 * link counts once more every time it is written into the Markdown.
 *
 * An attribute is written once, and it is asked for about as often as the
 * element it stands on is read: its `style` once to convert the element, and
 * once more for every question that looks ahead. The markup Word writes,
 * most of which is `style`, comes to about one character for a character of
 * HTML, and to less than three where four such questions are asked inside one
 * another. Text made of nothing but links comes to less than two, an address
 * being asked once and written once (`tests/pasteNodes.test.ts` counts these).
 * A line that formatting has to be taken off is written out again, and its
 * addresses with it; `MAX_FORMAT_ROUNDS` in `paste/inline` keeps that to a
 * fixed number.
 *
 * What goes beyond it is one attribute made to stand for many. An element of
 * formatting that is left open is opened again by the parser in every
 * paragraph that follows, with all its attributes: one long `style` or one
 * long address then stands on any number of elements, and each of them has to
 * be read. And a link that is not closed at all encloses whatever follows:
 * its address is asked once and written into every paragraph, cell and list
 * item behind it. The count of the nodes sees neither — an element is one
 * node, however much it says — and without this count the work and the
 * Markdown grew with the length of the attribute times the number of
 * paragraphs: 220,000 characters of HTML took the reading of six thousand
 * million, and one address in front of sixty thousand paragraphs was written
 * sixty thousand times.
 */
export const MAX_ATTRIBUTE_CHARACTERS = 4 * MAX_PASTE_HTML_LENGTH;

/**
 * Thrown when a conversion has read as much as it may: as many nodes, or as
 * much of what they say in their attributes. Never leaves `pasteToMarkdown`.
 */
export class TooManyNodes extends Error {
    public constructor() {
        super("The pasted document has more in it than one conversion reads.");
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
    public characters = 0;

    public constructor(
        private readonly limit: number,
        private readonly characterLimit: number,
        public readonly ask: Questions
    ) {}

    public count(nodes: number): void {
        this.reads += nodes;
        if (this.reads > this.limit) {
            throw new TooManyNodes();
        }
    }

    public countCharacters(characters: number): void {
        this.characters += characters;
        if (this.characters > this.characterLimit) {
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
 * @param characterLimit How many characters of attribute values may be used afterwards.
 * @throws TooManyNodes when there are more nodes than may be read.
 */
export function readTree(
    top: Element,
    limit: number = MAX_NODE_READS,
    characterLimit: number = MAX_ATTRIBUTE_CHARACTERS
): PastedElement {
    const reading = new Reading(limit, characterLimit, questions());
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
 * @param characterLimit How many characters of attribute values may be used afterwards.
 * @returns The root element, or null when the parser gave a document without one.
 * @throws TooManyNodes when the document has more nodes than may be read.
 */
export function readPasted(
    html: string,
    limit: number = MAX_NODE_READS,
    characterLimit: number = MAX_ATTRIBUTE_CHARACTERS
): PastedElement | null {
    const parse = own<(this: DOMParser, html: string, type: "text/html") => Document>(DOMParser.prototype, "parseFromString", "value");
    const rootOf = own<(this: Document) => Element | null>(Document.prototype, "documentElement", "get");
    const top = rootOf.call(parse.call(new DOMParser(), html, "text/html"));
    return top === null ? null : readTree(top, limit, characterLimit);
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

/**
 * The value of an attribute, or null when the element does not have it.
 *
 * Its length is counted every time, before the value is handed on.
 *
 * @throws TooManyNodes when the conversion has read as much of the attributes as it may.
 */
export function attributeOf(element: PastedElement, name: string): string | null {
    const known = knownOf(element);
    const value = known.reading.ask.attribute.call(known.source, name);
    known.reading.countCharacters(value?.length ?? 0);
    return value;
}

/** How many nodes the reading that `element` belongs to has read so far. */
export function readsOf(element: PastedElement): number {
    return knownOf(element).reading.reads;
}

/**
 * Counts nodes that are written without being in the document, against the
 * limit of those that are read: the empty cells that fill up a table.
 *
 * @param element Any element of the reading they belong to.
 * @throws TooManyNodes when the conversion has read as many nodes as it may.
 */
export function countNodes(element: PastedElement, nodes: number): void {
    knownOf(element).reading.count(nodes);
}

/**
 * Counts characters of an attribute that are used once more without being
 * asked for again, against the limit of those that are asked for: the address
 * of a link, each time it is written.
 *
 * @param element Any element of the reading the characters belong to.
 * @throws TooManyNodes when the conversion has used as much of the attributes as it may.
 */
export function countCharacters(element: PastedElement, characters: number): void {
    knownOf(element).reading.countCharacters(characters);
}

/** How many characters of attribute values the reading that `element` belongs to has counted so far. */
export function charactersOf(element: PastedElement): number {
    return knownOf(element).reading.characters;
}
