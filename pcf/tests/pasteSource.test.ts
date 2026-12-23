/**
 * Where the pasted document is read, held against the source itself.
 *
 * A pasted document can answer for itself: a form hands out its controls in
 * place of its own properties. So the conversion never asks a node — it asks
 * the prototypes, in `paste/nodes`, and nowhere else is there a node to ask.
 * That is a rule about how the code is written, and no test of what the code
 * does keeps it: in the test environment asking a node gives the right answer.
 * This reads the source and fails when the rule is broken. It reads it twice.
 *
 * By the names, which needs nothing but the text of a file:
 *
 *   - No file of the conversion names a property or a method of a node or of
 *     the document — not behind a dot, not in brackets, not as a variable.
 *     `paste/nodes` writes those names as text, to look them up on a prototype.
 *   - Outside `paste/nodes` no file names a part of the DOM or anything a
 *     prototype is reached through, and none reads a property by a written-out
 *     name in brackets.
 *   - `paste/nodes` writes the name of a property only where it looks it up on
 *     one of its prototypes, and reads nothing in brackets at all.
 *
 * A list of names has an end, and a form answers for any name. So it is read
 * again by the types, as the compiler sees them, where the name does not
 * matter:
 *
 *   - Nothing is read from a value the platform declares — a node, a document,
 *     a collection: no property, no method, nothing in brackets. The one
 *     exception is `.prototype` of an interface, in `paste/nodes`.
 *   - Such a value is not taken apart, at any depth, spread, walked, written out
 *     as text, waited for or put to any operator but a comparison.
 *   - It is not handed to anything that would not know what it is: not cast to
 *     another type, not assigned to one, not passed to a function that takes
 *     any object or whatever it is given. What it is handed to has to say so
 *     where it is declared, and is then held to the same rule. A question
 *     taken from a prototype says so in the `this` it is called on.
 *   - A question says of its answer what the platform says of it. Said to be
 *     something else, a node would be out of sight from there on.
 *   - `paste/nodes` imports nothing. A function in a file that is not read here
 *     could be handed a node and do with it what it likes.
 *   - `paste/nodes` has no type a node could go by unnoticed, in a list or in a
 *     record, and hands nothing but text and numbers to what takes anything.
 *
 * The first blocks show the two readers finding each of these in a line of
 * code. The last holds the files of the conversion against both.
 *
 * @jest-environment node
 */
import * as fs from "node:fs";
import * as path from "node:path";

import * as ts from "typescript";

const DOMAIN = path.join(__dirname, "..", "src", "domain");
/** The one file that reads the document. */
const NODES = path.join("paste", "nodes.ts");
const FILES = [
    "pasteToMarkdown.ts",
    ...fs
        .readdirSync(path.join(DOMAIN, "paste"))
        .sort()
        .map((file) => path.join("paste", file)),
];

/**
 * What a node or a document is asked through. A form answers for every one of
 * these with a control of that name; none of them may stand in the code as a
 * name.
 */
const MEMBERS = [
    // Where a node stands and what it holds.
    "childNodes", "children", "firstChild", "lastChild", "previousSibling", "nextSibling", "firstElementChild",
    "lastElementChild", "nextElementSibling", "previousElementSibling", "childElementCount", "parentNode",
    "parentElement", "ownerDocument", "getRootNode", "hasChildNodes", "isConnected", "compareDocumentPosition",
    // What it is.
    "nodeType", "nodeName", "localName", "tagName", "namespaceURI", "prefix",
    // What it says.
    "nodeValue", "textContent", "innerText", "outerText", "innerHTML", "outerHTML", "wholeText", "data",
    "attributes", "getAttribute", "getAttributeNames", "getAttributeNode", "hasAttribute", "hasAttributes",
    "dataset", "classList", "className",
    // What is found from it.
    "querySelector", "querySelectorAll", "getElementById", "getElementsByTagName", "getElementsByClassName",
    "getElementsByName", "closest", "createTreeWalker", "createNodeIterator", "elementFromPoint",
    // The document's own, and the parser's.
    "body", "documentElement", "forms", "images", "links", "embeds", "scripts", "anchors", "activeElement",
    "defaultView", "shadowRoot", "parseFromString",
];

/** What the DOM and the page are reached through. Only `paste/nodes` may name these. */
const PLATFORM = [
    "Node", "Element", "Document", "DocumentFragment", "DOMParser", "CharacterData", "Text", "Comment", "Attr",
    "NodeList", "HTMLCollection", "NamedNodeMap", "RadioNodeList", "NodeFilter", "TreeWalker", "NodeIterator",
    "XMLSerializer", "MutationObserver", "document", "window", "globalThis", "self", "frames",
    // And what a property is read through without writing it as one.
    "Reflect", "Proxy", "prototype", "__proto__", "getPrototypeOf", "getOwnPropertyDescriptor",
    "getOwnPropertyDescriptors", "getOwnPropertyNames", "eval", "Function",
];
const PLATFORM_PATTERN = /^(?:HTML|SVG|MathML)\w*(?:Element|Collection)$/;

/** The function of `paste/nodes` that looks a name up on a prototype. */
const LOOKUP = "own";
/** The interfaces whose prototypes it looks names up on. */
const PROTOTYPES = ["Node", "Element", "CharacterData", "Document", "DOMParser"];
/** Every question `paste/nodes` puts to the platform: the prototype, the name, and whether it is a property or a method. */
const QUESTIONS = [
    "CharacterData.prototype data get",
    "DOMParser.prototype parseFromString value",
    "Document.prototype documentElement get",
    "Element.prototype getAttribute value",
    "Element.prototype localName get",
    "Node.prototype firstChild get",
    "Node.prototype nextSibling get",
    "Node.prototype nodeType get",
];

interface Finding {
    readonly line: number;
    readonly what: string;
}

function isText(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
    return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

/**
 * The question in `own(Node.prototype, "firstChild", "get")`, or null for a
 * call that is not written exactly like that.
 */
function questionIn(call: ts.Node): string | null {
    if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== LOOKUP || call.arguments.length !== 3) {
        return null;
    }
    const [prototype, name, part] = call.arguments;
    if (
        prototype === undefined ||
        name === undefined ||
        part === undefined ||
        !ts.isPropertyAccessExpression(prototype) ||
        prototype.name.text !== "prototype" ||
        !ts.isIdentifier(prototype.expression) ||
        !PROTOTYPES.includes(prototype.expression.text) ||
        !isText(name) ||
        !isText(part) ||
        !["get", "value"].includes(part.text)
    ) {
        return null;
    }
    return `${prototype.expression.text}.prototype ${name.text} ${part.text}`;
}

/**
 * Reads TypeScript by its names and lists what breaks the rules above.
 *
 * @param reads True for the one file that reads the document.
 */
function findings(code: string, reads: boolean): Finding[] {
    const source = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true);
    const found: Finding[] = [];
    const report = (node: ts.Node, what: string): void => {
        found.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, what });
    };
    /** True for the name in `own(Node.prototype, "name", …)`. */
    const isLookedUp = (node: ts.Node): boolean =>
        ts.isCallExpression(node.parent) && node.parent.arguments[1] === node && questionIn(node.parent) !== null;

    const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
            const name = node.text.replace(/^#/, "");
            if (MEMBERS.includes(name)) {
                report(node, `names ${name}`);
            } else if (!reads && (PLATFORM.includes(name) || PLATFORM_PATTERN.test(name))) {
                report(node, `reaches for ${name}`);
            }
        } else if (ts.isElementAccessExpression(node) && reads) {
            report(node, "reads a property in brackets");
        } else if (ts.isElementAccessExpression(node) && !ts.isNumericLiteral(node.argumentExpression)) {
            if (isText(node.argumentExpression) || ts.isTemplateExpression(node.argumentExpression)) {
                report(node, "reads a property by a written-out name");
            }
        } else if (reads && isText(node) && MEMBERS.includes(node.text) && !isLookedUp(node)) {
            report(node, `writes ${node.text} where it is not looked up on a prototype`);
        } else if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
            report(node, "writes markup");
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
}

function whatIsWrong(code: string, reads = false): string[] {
    return findings(code, reads).map((finding) => finding.what);
}

/** The questions a file puts to the platform, as `QUESTIONS` lists them. */
function questionsIn(code: string): string[] {
    const source = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true);
    const asked: string[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === LOOKUP) {
            asked.push(questionIn(node) ?? `not a question: ${node.getText(source)}`);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return asked.sort();
}

/** The bodies of the functions of one name in a file: the code in them, without its comments and its line breaks. */
function bodiesOf(code: string, name: string): string[] {
    const source = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true);
    const written = ts.createPrinter({ removeComments: true });
    const bodies: string[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isFunctionDeclaration(node) && node.name?.text === name) {
            bodies.push(node.body === undefined ? "" : written.printNode(ts.EmitHint.Unspecified, node.body, source).replace(/\s+/g, " "));
        } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
            bodies.push("a variable");
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return bodies;
}

/**
 * What is wrong with a function that asks a question and has to count the
 * answer before it hands it on; nothing for one that does.
 *
 * The count has to be a step of the function itself, with the answer in it and
 * under no condition, and no `return` may stand in front of it.
 */
function uncounted(code: string, name: string, question: string, count: string): string[] {
    const source = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true);
    const asking = source.statements.filter(ts.isFunctionDeclaration).find((one) => one.name?.text === name);
    const steps = asking?.body?.statements ?? [];
    const has = (node: ts.Node, wanted: (inner: ts.Node) => boolean): boolean =>
        wanted(node) || (ts.forEachChild(node, (child) => has(child, wanted) || undefined) ?? false);

    const answers = steps.flatMap((step) =>
        ts.isVariableStatement(step)
            ? step.declarationList.declarations.flatMap((declaration) =>
                  ts.isIdentifier(declaration.name) &&
                  declaration.initializer !== undefined &&
                  has(declaration.initializer, (inner) => ts.isPropertyAccessExpression(inner) && inner.name.text === question)
                      ? [declaration.name.text]
                      : []
              )
            : []
    );
    const answer = answers[0];
    if (answer === undefined || answers.length > 1) {
        return ["does not keep the one answer it gets"];
    }
    const counted = steps.findIndex(
        (step) =>
            ts.isExpressionStatement(step) &&
            ts.isCallExpression(step.expression) &&
            ts.isPropertyAccessExpression(step.expression.expression) &&
            step.expression.expression.name.text === count &&
            step.expression.arguments.some((argument) => has(argument, (inner) => ts.isIdentifier(inner) && inner.text === answer))
    );
    if (counted < 0) {
        return ["does not count the answer"];
    }
    return steps.slice(0, counted).some((step) => has(step, ts.isReturnStatement)) ? ["can return before it has counted"] : [];
}

/** What a file takes from other files, however it is written. */
function importsOf(code: string): string[] {
    const source = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true);
    const taken: string[] = [];
    const visit = (node: ts.Node): void => {
        const isCallForFile =
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"));
        if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node) || isCallForFile) {
            taken.push(node.getText(source));
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
            taken.push(node.getText(source));
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return [...taken, ...source.referencedFiles.map((file) => file.fileName)];
}

/** The bodies of the functions called `own` in a file. */
function lookupsIn(code: string): string[] {
    return bodiesOf(code, LOOKUP);
}

/**
 * Where a file takes a question out of the list of its questions: the names of
 * the functions it does that in, once for every time. Taking it by a dot and
 * taking it apart both count; brackets are not written in the reading file.
 */
function takenIn(code: string, question: string): string[] {
    const source = ts.createSourceFile("code.ts", code, ts.ScriptTarget.Latest, true);
    const places: string[] = [];
    const visit = (node: ts.Node, inside: string): void => {
        const here = ts.isFunctionDeclaration(node) && node.name !== undefined ? node.name.text : inside;
        if (ts.isPropertyAccessExpression(node) && node.name.text === question) {
            places.push(here);
        } else if (ts.isBindingElement(node) && (node.propertyName ?? node.name).getText(source) === question) {
            places.push(here);
        }
        ts.forEachChild(node, (child) => {
            visit(child, here);
        });
    };
    visit(source, "the file");
    return places;
}

// ---------------------------------------------------------------------------
// The second reading: by the types.
// ---------------------------------------------------------------------------

/** The declarations of the platform, as the compiler ships them. */
const PLATFORM_LIBRARY = /[\\/]lib\.dom(?:\.[a-z]+)*\.d\.ts$/;

/** What a line of code in the first block may take for granted. */
const SETTING = [
    "export {};",
    "declare const node: Element;",
    "declare const form: HTMLFormElement;",
    "declare const page: Document;",
    "declare const nodes: NodeListOf<Element>;",
    "declare const key: string;",
    "declare const loose: any;",
    "declare const firstIn: (this: Node) => Node | null;",
    'declare function own<Asked>(prototype: object, name: string, part: "get" | "value"): Asked;',
    "declare function keep(element: Element | null): void;",
    "declare function lose(thing: object): void;",
    "",
].join("\n");

const ASKS = (name: string): string => `asks the platform for ${name}`;
const FORGETS = "forgets that a value comes from the platform";
const HANDS_ON = "hands a value of the platform to what does not know it is one";
const ANSWERS = (name: string): string => `takes the answer to ${name} for something else than it is`;

/** Lines of code, whether they stand in the file that reads the document, and what the second reading says of them. */
const LINES: readonly (readonly [string, boolean, readonly string[]])[] = [
    // Names no list has: a form answers for these as for any other.
    ["const found = node.id;", true, [ASKS("id")]],
    ["const found = node.id;", false, [ASKS("id")]],
    ["const found = node?.title;", true, [ASKS("title")]],
    ['const found = node.matches("a");', true, [ASKS("matches")]],
    ["const found = node.contains(node);", true, [ASKS("contains")]],
    ["const found = form.elements;", true, [ASKS("elements")]],
    ["const found = page.head;", true, [ASKS("head")]],
    ["const found = node.constructor;", true, [ASKS("constructor")]],
    ["const count = nodes.length;", true, [ASKS("length")]],
    // In brackets, whatever stands in them.
    ['const found = node[key as "id"];', true, [ASKS("a property in brackets")]],
    ["const found = nodes[0];", true, [ASKS("a property in brackets")]],
    // Through something that has forgotten what it holds.
    ["const found = (node as unknown as Record<string, unknown>)[key];", true, [FORGETS]],
    ["const found = node as never;", true, [FORGETS]],
    ["const found = <object>node;", true, [FORGETS]],
    ["const found: object = node;", true, [HANDS_ON]],
    ["let found: unknown; found = node;", true, [HANDS_ON]],
    ["const found: { source: object } = { source: node };", true, [HANDS_ON]],
    ["const source = node; const found: { source: object } = { source };", true, [HANDS_ON]],
    ["function found(): object { return node; }", true, [HANDS_ON]],
    ["const found: object[] = [node];", true, [HANDS_ON]],
    // Handed on without a word that says so: by an arrow, as what is taken when nothing is given, in a class.
    ["const plain = (from: Element): object => from; const found = (plain(node) as { id: string }).id;", true, [HANDS_ON]],
    ["const plain: (from: Element) => object = (from) => from;", true, [HANDS_ON]],
    ["const plain = (from: Element): object => (from);", true, [HANDS_ON]],
    ["function found(from: object = node): void {}", true, [HANDS_ON]],
    ["const found = (from: { id: string } = node): string => from.id;", true, [HANDS_ON]],
    ["function found({ from = node }: { from?: object }): void {}", true, [HANDS_ON]],
    ["class Found { public from: object = node; }", true, [HANDS_ON]],
    ["class Found { public static readonly from: { id: string } = node; }", true, [HANDS_ON]],
    ["const same = (from: Element): Element => from; function kept(from: Element = node): void {} class Kept { public from: Element = node; }", true, []],
    ["lose(node);", true, [HANDS_ON]],
    ['const found = Reflect.get(node, "id");', true, [HANDS_ON]],
    ["const found = Object.keys(node);", true, [HANDS_ON]],
    ["const found = Object.entries(node);", true, [HANDS_ON]],
    ["const found = String(node);", true, [HANDS_ON]],
    ["const found = JSON.stringify(node);", true, [HANDS_ON]],
    ["const found = Array.from(nodes);", true, [HANDS_ON]],
    // A function that takes whatever it is given says nothing about a node either.
    ["const found = Object.assign({}, node);", true, [HANDS_ON]],
    ["const found = Object.freeze(node);", true, [HANDS_ON]],
    ["const found = Promise.resolve(node);", true, [HANDS_ON]],
    ["const found = structuredClone(node);", true, [HANDS_ON]],
    ["function same<Kind>(thing: Kind): Kind { return thing; } const found = same(node);", true, [HANDS_ON]],
    ["function same<Kind extends Node>(thing: Kind): Kind { return thing; } keep(same(node));", true, []],
    // Without asking for anything by name.
    ["const { id } = node;", true, ["takes a value of the platform apart"]],
    ["const [first] = nodes;", true, ["takes a value of the platform apart"]],
    ["function found({ id }: Element): string { return id; }", true, ["takes a value of the platform apart"]],
    ["let id: string; ({ id } = node);", true, [HANDS_ON]],
    // Inside of something else, in a list, as what a function is given for each of them.
    ["const known = { source: node }; const { source: { id } } = known;", true, ["takes a value of the platform apart"]],
    ["const known = { source: node }; const { source } = known; keep(source);", true, []],
    ["const all = [node]; for (const { id } of all) {}", true, ["takes a value of the platform apart"]],
    ["const all = [node]; const [{ id } = form] = all;", true, ["takes a value of the platform apart", HANDS_ON]],
    ["const all = [node]; const ids = all.map(({ id }) => id);", true, ["takes a value of the platform apart"]],
    ["const all = [nodes]; const [[first]] = all;", true, ["takes a value of the platform apart"]],
    ["const known = { source: node }; for (const { id } of Object.values<any>(known)) {}", true, ["takes something of no known type apart"]],
    ["const found = { ...node };", true, ["spreads a value of the platform"]],
    ["const found = [...nodes];", true, ["spreads a value of the platform"]],
    ["for (const each of nodes) {}", true, ["walks a value of the platform"]],
    ["for (const name in node) {}", true, ["walks a value of the platform"]],
    ["const found = `${node}`;", true, ["writes a value of the platform out as text"]],
    ['const found = "" + node;', true, ["puts a value of the platform to +"]],
    ["const found = +node;", true, ["puts a value of the platform to +"]],
    ["const found = !node;", true, []],
    ['const found = "id" in node;', true, ["puts a value of the platform to in"]],
    ["const found = node instanceof Object;", true, ["puts a value of the platform to instanceof"]],
    ["async function found(): Promise<void> { await node; }", true, ["waits for a value of the platform"]],
    // Something of no known type can be a node.
    ["const found = loose.id;", true, ["asks something of no known type for id"]],
    ["const found = loose[key];", true, ["asks something of no known type for a property in brackets"]],
    // The parser is asked like everything else.
    ['const found = new DOMParser().parseFromString("", "text/html");', true, [ASKS("parseFromString")]],
    // A prototype is where the questions come from, in the one file, and only as the first thing `own` is given.
    ['const kindOf = own<(this: Node) => number>(Node.prototype, "nodeType", "get");', true, []],
    ['const kindOf = own<(this: Node) => number>(Node.prototype, "nodeType", "get");', false, [ASKS("prototype"), HANDS_ON]],
    ["const found = Node.prototype.nodeType;", true, [ASKS("nodeType")]],
    // What a question answers is what the platform says it does.
    ['const firstOf = own<(this: Node) => Node | null>(Node.prototype, "firstChild", "get");', true, []],
    ['const firstOf = own<(this: Node) => { id: string } | null>(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const firstOf = own<(this: Node) => Node | { id: string } | null>(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const firstOf = own<(this: Node) => unknown>(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const firstOf = own<(this: Node) => any>(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const firstOf = own<(this: Node) => Node>(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const rootOf = own<(this: Document) => Element | null>(Document.prototype, "documentElement", "get");', true, []],
    ['const firstOf = own<object>(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const firstOf: (this: Node) => { id: string } | null = own(Node.prototype, "firstChild", "get");', true, [ANSWERS("firstChild")]],
    ['const textOf = own<(this: Element, name: string) => string | null>(Element.prototype, "getAttribute", "value");', true, []],
    ['const textOf = own<(this: Element, name: string) => string>(Element.prototype, "getAttribute", "value");', true, [ANSWERS("getAttribute")]],
    ['const idOf = own<(this: Element) => string>(Element.prototype, "nothing of the kind", "get");', true, [ANSWERS("nothing of the kind")]],
    ["const found = node.prototype;", true, [ASKS("prototype")]],
    ["lose(Node.prototype);", true, [HANDS_ON]],
    ['const kindOf = own<(this: Node) => number>(node, "nodeType", "get");', true, [HANDS_ON]],
    // What is left: keeping a value, comparing it, and handing it to a question taken from a prototype.
    ["const next = firstIn.call(node); if (next !== null && next === node) { keep(next); }", true, []],
    ["const next = firstIn.call(node); if (next !== null && next === node) { keep(next); }", false, []],
    ["const kept: Element | null = node; const held = { source: node, all: [node] }; keep(held.source);", true, []],
    ["const firstOf = (from: Element): Node | null => firstIn.call(from); keep(firstOf(node) === null ? null : node);", true, []],
    // A question is no way around the rule: what is handed to it has to be what it asks.
    ["declare const ask: (this: object) => unknown; const found = ask.call(node);", true, [HANDS_ON]],
    ["let next: Node | null = node; next = firstIn.call(next); keep(next as Element);", true, []],
    ["function found(): Element { return node; }", true, []],
];

/** Lines of code for the file that reads the document, and what is in them that a value of the platform could hide in. */
const HIDING: readonly (readonly [string, readonly string[]])[] = [
    ["const { source }: { source: object } = { source: node };", ["object"]],
    ["const all = [node]; const others: object[] = all;", ["object"]],
    ["const all = [node]; const others: { id: string }[] = all;", ["{ id: string }"]],
    ["const all = [node]; const others: readonly unknown[] = all;", ["unknown"]],
    ["const all = [node]; const others = all as any[];", ["any"]],
    ["const all = [node]; const others: Object[] = all;", ["Object"]],
    ["const all = [node]; const others: Readonly<Element>[] = all;", ["Readonly<Element>"]],
    ["const all = [node]; const others: Partial<Document>[] = [];", ["Partial<Document>"]],
    ["const first: (this: Node) => object | null = firstIn;", ["object | null", "object"]],
    ["function* each(): Generator<object> { yield node; }", ["object"]],
    ["interface Named { readonly id: string } const all = [node]; const others: readonly Named[] = all;", ["Named"]],
    ["type Named = { id: string };", ["{ id: string }"]],
    ["class Held { own(from: object): void {} }", ["object"]],
    // Functions of the language that take anything read what is in it.
    ["const all = [node]; const text = JSON.stringify(all);", ["all, for a function that takes anything"]],
    ["const all = [node]; const text = String(all);", ["all, for a function that takes anything"]],
    ["const known = { source: node }; const all = Object.values(known);", ["known, for a function that takes anything"]],
    // What only some elements have is no less a way to one of them.
    ["const all = [form]; const others: { readonly action: string }[] = all;", ["{ readonly action: string }"]],
    ["const all = [nodes]; const others: { readonly length: number }[] = all;", ["{ readonly length: number }"]],
    // Text is made of a list by asking each thing in it.
    ["const all = [node]; const text = `${all}`;", ["all, written out as text"]],
    ['const all = [node]; const text = "" + all;', ["all, written out as text"]],
    ["const all = [node]; const text = all.join();", ["all, written out as text"]],
    ["const all = [node]; const text = all.toString();", ["all, written out as text"]],
    // Taken apart into what is there already, or by a name that is worked out, no type says what it was.
    ["let id: string; const known = { source: node }; ({ source: { id } } = known);", ["({ source: { id } } = known), taken apart into what is there"]],
    ["let id: string; const all = [node]; [{ id }] = all;", ["[{ id }] = all, taken apart into what is there"]],
    ["let id: string; const all = [node]; for ({ id } of all) {}", ["for ({ id } of all) {}, taken apart into what is there"]],
    [
        "function read<Kind, Key extends keyof Kind>(all: readonly Kind[], name: Key): Kind[Key][] { return all.map(({ [name]: found }) => found); }",
        ["[name]: found, by a name that is worked out"],
    ],
    // What the platform calls a node, records with a kind, names and numbers.
    ["const all = [node]; const others: Element[] = all; const last: Node | null = firstIn.call(node);", []],
    ['interface Read { readonly kind: "element"; readonly source: Element } const read: Read = { kind: "element", source: node };', []],
    ['const textOf = own<(this: Element, name: string) => string | null>(Element.prototype, "getAttribute", "value"); textOf.call(node, "a");', []],
    ["const all: string[] = []; all.push(key); const known = new WeakMap<Element, number>(); known.set(node, 1);", []],
    ["const all = [key]; const text = `${key} ${all.length}` + all.join() + key.toString(); const { length } = all;", []],
    // `own` is left out: what a prototype holds under a name has no type, and it is compared as it is written.
    ["export function own<Asked>(prototype: object): Asked { let held: unknown; return held as Asked; }", []],
];

/** Compiles the files of the conversion, and the lines above as files of their own. */
function compile(): ts.Program {
    const options: ts.CompilerOptions = {
        exactOptionalPropertyTypes: true,
        lib: ["lib.es2020.d.ts", "lib.dom.d.ts"],
        module: ts.ModuleKind.ES2020,
        moduleResolution: ts.ModuleResolutionKind.Node10,
        noEmit: true,
        noUncheckedIndexedAccess: true,
        skipLibCheck: true,
        strict: true,
        target: ts.ScriptTarget.ES2015,
        types: [],
    };
    const lines = new Map([...LINES, ...HIDING].map(([code], index) => [lineFile(index), SETTING + code]));
    const host = ts.createCompilerHost(options, true);
    const onDisk = {
        fileExists: host.fileExists.bind(host),
        getSourceFile: host.getSourceFile.bind(host),
        readFile: host.readFile.bind(host),
    };
    host.fileExists = (file) => lines.has(file) || onDisk.fileExists(file);
    host.readFile = (file) => lines.get(file) ?? onDisk.readFile(file);
    host.getSourceFile = (file, version, ...rest) => {
        const code = lines.get(file);
        return code === undefined ? onDisk.getSourceFile(file, version, ...rest) : ts.createSourceFile(file, code, version, true);
    };
    return ts.createProgram({ rootNames: [...lines.keys(), ...FILES.map((file) => path.join(DOMAIN, file))], options, host });
}

function lineFile(index: number): string {
    return path.join(DOMAIN, "paste", `line-${index}.of-this-test.ts`);
}

/**
 * Reads a compiled file by its types and lists what breaks the rules above.
 *
 * @param reads True for the one file that reads the document.
 */
function typedFindings(program: ts.Program, file: string, reads: boolean): Finding[] {
    const source = program.getSourceFile(file);
    if (source === undefined) {
        throw new Error(`${file} was not compiled.`);
    }
    const checker = program.getTypeChecker();
    const found: Finding[] = [];
    const report = (node: ts.Node, what: string): void => {
        found.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, what });
    };

    const isDeclaredByPlatform = (symbol: ts.Symbol | undefined): boolean =>
        symbol?.declarations?.some((declaration) => PLATFORM_LIBRARY.test(declaration.getSourceFile().fileName)) ?? false;
    /** True for a type the platform declares, or one that can be such a type. */
    const isOfPlatform = (type: ts.Type, seen = new Set<ts.Type>()): boolean => {
        if (seen.has(type)) {
            return false;
        }
        seen.add(type);
        if (type.isUnionOrIntersection()) {
            return type.types.some((part) => isOfPlatform(part, seen));
        }
        if ((type.flags & ts.TypeFlags.TypeParameter) !== 0) {
            // Whatever a function is given: it is of the platform only where it says it has to be.
            const bound = type.getConstraint();
            return bound !== undefined && isOfPlatform(bound, seen);
        }
        return (
            isDeclaredByPlatform(type.aliasSymbol) ||
            isDeclaredByPlatform(type.getSymbol()) ||
            (type.isClassOrInterface() && checker.getBaseTypes(type).some((base) => isOfPlatform(base, seen)))
        );
    };
    const isUntyped = (type: ts.Type): boolean => (type.flags & ts.TypeFlags.Any) !== 0;
    const holds = (node: ts.Node): boolean => isOfPlatform(checker.getTypeAtLocation(node));

    /** `Node.prototype`: where the one file takes its questions from. */
    const isPrototype = (node: ts.Node): boolean =>
        reads &&
        ts.isPropertyAccessExpression(node) &&
        node.name.text === "prototype" &&
        ts.isIdentifier(node.expression) &&
        PROTOTYPES.includes(node.expression.text);
    /** The first thing `own` is given. */
    const isAsked = (node: ts.Node): boolean => isPrototype(node) && questionIn(node.parent) !== null;
    /**
     * The type a function says it takes in the place of an argument — as it
     * is declared, so that one which takes whatever it is given does not count
     * as taking a node. For `question.call(node)` it is the `this` the
     * question is declared with.
     */
    const takenBy = (call: ts.CallExpression | ts.NewExpression, place: number): ts.Type | undefined => {
        const callee = call.expression;
        if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(callee) && callee.name.text === "call" && place === 0) {
            const asked = checker
                .getSignaturesOfType(checker.getTypeAtLocation(callee.expression), ts.SignatureKind.Call)
                .map((signature) => (signature.thisParameter === undefined ? undefined : checker.getTypeOfSymbolAtLocation(signature.thisParameter, call)));
            const first = asked[0];
            return first !== undefined && asked.every((type) => type !== undefined && isOfPlatform(type)) ? first : checker.getAnyType();
        }
        const declared = checker.getResolvedSignature(call)?.getDeclaration()?.parameters.filter((parameter) => parameter.name.getText() !== "this") ?? [];
        const parameter = declared[Math.min(place, declared.length - 1)];
        if (parameter === undefined) {
            return checker.getAnyType();
        }
        const type = checker.getTypeAtLocation(parameter);
        return parameter.dotDotDotToken === undefined ? type : (type.getNumberIndexType() ?? type);
    };
    /** The type a value is expected to have where it stands, or undefined where nothing expects one. */
    const expectedOf = (node: ts.Node): ts.Type | undefined => {
        const parent = node.parent;
        if (ts.isShorthandPropertyAssignment(parent)) {
            const member = checker.getContextualType(parent.parent)?.getProperty(parent.name.text);
            return member === undefined ? undefined : checker.getTypeOfSymbolAtLocation(member, parent);
        }
        if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
            const place = (parent.arguments ?? []).findIndex((argument) => argument === node);
            return place < 0 ? undefined : takenBy(parent, place);
        }
        const isHandedOn =
            (ts.isVariableDeclaration(parent) && parent.initializer === node && parent.type !== undefined) ||
            (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
            (ts.isReturnStatement(parent) && parent.expression === node) ||
            (ts.isArrowFunction(parent) && parent.body === node) ||
            ((ts.isParameter(parent) || ts.isPropertyDeclaration(parent)) && parent.initializer === node && parent.type !== undefined) ||
            (ts.isBindingElement(parent) && parent.initializer === node) ||
            (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === node) ||
            ts.isArrayLiteralExpression(parent);
        return isHandedOn && ts.isExpression(node) ? checker.getContextualType(node) : undefined;
    };
    /**
     * True where the answer of a question is said to be what the platform says it
     * is: the same type, or for a node a more general one of the platform. That
     * there may be no answer can be said in any case; that there is one cannot.
     */
    const isAnsweredAs = (call: ts.CallExpression): boolean => {
        const [prototype, name, part] = call.arguments;
        if (prototype === undefined || !ts.isPropertyAccessExpression(prototype) || name === undefined || part === undefined || !isText(name) || !isText(part)) {
            return false;
        }
        const member = checker.getTypeAtLocation(prototype).getProperty(name.text);
        const [said, ...others] = checker.getSignaturesOfType(checker.getTypeAtLocation(call), ts.SignatureKind.Call);
        if (member === undefined || said === undefined || others.length > 0) {
            return false;
        }
        const real = checker.getTypeOfSymbolAtLocation(member, call);
        const answers = part.text === "get" ? [real] : checker.getSignaturesOfType(real, ts.SignatureKind.Call).map((signature) => signature.getReturnType());
        const taken = said.getReturnType();
        const partsOfTaken = taken.isUnion() ? taken.types : [taken];
        const isKnown = (type: ts.Type): boolean =>
            (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0 &&
            ((type.flags & ts.TypeFlags.Null) !== 0 || isOfPlatform(type) || answers.every((answer) => checker.isTypeAssignableTo(type, answer)));
        return answers.length > 0 && partsOfTaken.every(isKnown) && answers.every((answer) => checker.isTypeAssignableTo(answer, taken));
    };
    const COMPARES = [
        ts.SyntaxKind.EqualsToken,
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
        ts.SyntaxKind.CommaToken,
    ];

    const visit = (node: ts.Node): void => {
        if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
            const from = checker.getTypeAtLocation(node.expression);
            const what = ts.isPropertyAccessExpression(node) ? node.name.text : "a property in brackets";
            if (isUntyped(from)) {
                report(node, `asks something of no known type for ${what}`);
            } else if (isOfPlatform(from) && !isPrototype(node)) {
                report(node, ASKS(what));
            }
        } else if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
            if (holds(node.expression) && !isOfPlatform(checker.getTypeFromTypeNode(node.type))) {
                report(node, FORGETS);
            }
        } else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
            // The type of a pattern is that of what it takes apart, however deep it stands.
            if (holds(node)) {
                report(node, "takes a value of the platform apart");
            } else if (isUntyped(checker.getTypeAtLocation(node))) {
                report(node, "takes something of no known type apart");
            }
        } else if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) {
            if (holds(node.expression)) {
                report(node, "spreads a value of the platform");
            }
        } else if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
            if (holds(node.expression)) {
                report(node, "walks a value of the platform");
            }
        } else if (ts.isTemplateSpan(node)) {
            if (holds(node.expression)) {
                report(node, "writes a value of the platform out as text");
            }
        } else if (ts.isAwaitExpression(node)) {
            if (holds(node.expression)) {
                report(node, "waits for a value of the platform");
            }
        } else if (ts.isBinaryExpression(node) && !COMPARES.includes(node.operatorToken.kind)) {
            if (holds(node.left) || holds(node.right)) {
                report(node, `puts a value of the platform to ${node.operatorToken.getText(source)}`);
            }
        } else if (ts.isPrefixUnaryExpression(node) && node.operator !== ts.SyntaxKind.ExclamationToken) {
            if (holds(node.operand)) {
                report(node, `puts a value of the platform to ${ts.tokenToString(node.operator) ?? "a sign"}`);
            }
        }
        if (reads && ts.isCallExpression(node) && questionIn(node) !== null && !isAnsweredAs(node)) {
            const [, name] = node.arguments;
            report(node, ANSWERS(name !== undefined && isText(name) ? name.text : "a question"));
        }
        if (!ts.isSourceFile(node)) {
            const expected = expectedOf(node);
            if (expected !== undefined && holds(node) && !isOfPlatform(expected) && !isAsked(node)) {
                report(node, HANDS_ON);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
}

/** The types of all that a document is made of: every kind of node, and the lists the platform hands them out in. */
function documentTypes(program: ts.Program): ts.Type[] {
    const checker = program.getTypeChecker();
    const declared = new Map(
        program
            .getSourceFiles()
            .filter((each) => PLATFORM_LIBRARY.test(each.fileName))
            .flatMap((each) => each.statements.filter(ts.isInterfaceDeclaration))
            .map((each) => [each.name.text, checker.getTypeAtLocation(each)] as const)
    );
    const node = declared.get("Node");
    if (node === undefined) {
        throw new Error("The platform does not declare a node.");
    }
    const isNode = (type: ts.Type): boolean =>
        type === node || (type.isClassOrInterface() && checker.getBaseTypes(type).some(isNode));
    const lists = ["HTMLCollection", "NamedNodeMap", "NodeList"];
    return [...declared].filter(([name, type]) => lists.includes(name) || isNode(type)).map(([, type]) => type);
}

/**
 * Lists where a value of the platform can be taken for something else with
 * nothing said about it. The reading above sees a node that is handed to what
 * does not know it is one, but not a list, a function or a record with a node in
 * it. So in the file that reads the document there is no type that a node of any
 * kind would do for, but for those of the platform; only text and numbers go to
 * a function that takes anything or are written out as text; and nothing is taken
 * apart where no type says what it is.
 */
function hidingPlaces(program: ts.Program, file: string, kinds: readonly ts.Type[]): string[] {
    const source = program.getSourceFile(file);
    if (source === undefined) {
        throw new Error(`${file} was not compiled.`);
    }
    const checker = program.getTypeChecker();
    const isOfPlatform = (type: ts.Type): boolean =>
        type.isUnion()
            ? type.types.every((part) => (part.flags & ts.TypeFlags.Null) !== 0 || isOfPlatform(part))
            : type.aliasSymbol === undefined &&
              (type.getSymbol()?.declarations?.some((declaration) => PLATFORM_LIBRARY.test(declaration.getSourceFile().fileName)) ?? false);
    const wouldTakeOne = (type: ts.Type): boolean => !isOfPlatform(type) && kinds.some((kind) => checker.isTypeAssignableTo(kind, type));
    const PLAIN = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined;
    const isPlain = (type: ts.Type): boolean => (type.isUnion() ? type.types.every(isPlain) : (type.flags & PLAIN) !== 0);
    const isPlainAt = (node: ts.Node): boolean => isPlain(checker.getTypeAtLocation(node));
    const takesAnything = (call: ts.CallExpression | ts.NewExpression, place: number): boolean => {
        const parameters = checker.getResolvedSignature(call)?.getDeclaration()?.parameters ?? [];
        const parameter = parameters[Math.min(place, parameters.length - 1)];
        const type = parameter === undefined ? undefined : checker.getTypeAtLocation(parameter);
        const taken = parameter?.dotDotDotToken === undefined ? type : type?.getNumberIndexType();
        return taken !== undefined && wouldTakeOne(taken);
    };
    const isPattern = (node: ts.Node): boolean => ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);

    const found: string[] = [];
    const report = (node: ts.Node, what: string): void => {
        found.push(`${node.getText(source)}, ${what}`);
    };
    const visit = (node: ts.Node): void => {
        if (ts.isFunctionDeclaration(node) && node.name?.text === "own") {
            return;
        }
        if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) {
            if (wouldTakeOne(checker.getTypeFromTypeNode(node))) {
                found.push(node.getText(source));
            }
        } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
            // What `own` is given is held against the list of questions, one by one.
            (questionIn(node) === null ? (node.arguments ?? []) : []).forEach((argument, place) => {
                if (takesAnything(node, place) && !isPlainAt(argument)) {
                    report(argument, "for a function that takes anything");
                }
            });
        } else if (ts.isTemplateSpan(node)) {
            if (!isPlainAt(node.expression)) {
                report(node.expression, "written out as text");
            }
        } else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.PlusEqualsToken].includes(node.operatorToken.kind)) {
            [node.left, node.right].filter((side) => !isPlainAt(side)).forEach((side) => {
                report(side, "written out as text");
            });
        } else if (ts.isPropertyAccessExpression(node) && ["join", "toLocaleString", "toString"].includes(node.name.text)) {
            const each = checker.getTypeAtLocation(node.expression).getNumberIndexType();
            if (!isPlainAt(node.expression) && (each === undefined || !isPlain(each))) {
                report(node.expression, "written out as text");
            }
        } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isPattern(node.left)) {
            report(ts.isParenthesizedExpression(node.parent) ? node.parent : node, "taken apart into what is there");
        } else if (ts.isForOfStatement(node) && isPattern(node.initializer)) {
            report(node, "taken apart into what is there");
        } else if (ts.isBindingElement(node) && node.propertyName !== undefined && ts.isComputedPropertyName(node.propertyName)) {
            report(node, "by a name that is worked out");
        }
        ts.forEachChild(node, visit);
    };
    // The first lines are what an example takes for granted.
    const isExample = path.basename(file).startsWith("line-");
    source.statements.filter((each) => !isExample || !each.getText(source).startsWith("declare ")).forEach(visit);
    return found;
}

describe("the reader of this test, by the names", () => {
    it("knows the names the rule was written for", () => {
        // The least that has to be on the list, whatever is added to it.
        for (const name of [
            "childNodes", "children", "firstChild", "lastChild", "previousSibling", "nextSibling", "firstElementChild",
            "nextElementSibling", "parentNode", "nodeType", "localName", "getAttribute", "hasAttribute", "querySelector",
            "querySelectorAll", "body", "documentElement",
        ]) {
            expect(MEMBERS).toContain(name);
        }
        expect(new Set(MEMBERS).size).toBe(MEMBERS.length);
    });

    it.each(MEMBERS)("finds %s read from a node, however it is written", (name) => {
        for (const reads of [false, true]) {
            expect(whatIsWrong(`const found = node.${name};`, reads)).toEqual([`names ${name}`]);
            expect(whatIsWrong(`const found = node?.${name};`, reads)).toEqual([`names ${name}`]);
            expect(whatIsWrong(`node.${name}("a");`, reads)).toEqual([`names ${name}`]);
            expect(whatIsWrong(`const { ${name} } = node;`, reads)).toEqual([`names ${name}`]);
            expect(whatIsWrong(`const { ${name}: found } = node;`, reads)).toEqual([`names ${name}`]);
            expect(whatIsWrong(`for (let next = first; next !== null; next = next.${name}) {}`, reads)).toEqual([`names ${name}`]);
            expect(whatIsWrong(`interface Block { readonly ${name}: readonly Block[] }`, reads)).toEqual([`names ${name}`]);
        }
    });

    it.each(MEMBERS)("finds %s read in brackets", (name) => {
        expect(whatIsWrong(`const found = node["${name}"];`)).toEqual(["reads a property by a written-out name"]);
        expect(whatIsWrong(`const found = node['${name}'];`)).toEqual(["reads a property by a written-out name"]);
        expect(whatIsWrong(`const found = node[\`${name}\`];`)).toEqual(["reads a property by a written-out name"]);
        expect(whatIsWrong(`const found = node["${name}"];`, true)).toEqual([
            "reads a property in brackets",
            `writes ${name} where it is not looked up on a prototype`,
        ]);
    });

    it("finds a name put together in brackets", () => {
        expect(whatIsWrong("const found = node[`first${suffix}`];")).toEqual(["reads a property by a written-out name"]);
    });

    it("finds anything in brackets in the file that reads the document, where a name can come from anywhere", () => {
        expect(whatIsWrong("const found = source[key];", true)).toEqual(["reads a property in brackets"]);
        expect(whatIsWrong("const found = held?.[part];", true)).toEqual(["reads a property in brackets"]);
        expect(whatIsWrong("const found = open[0];", true)).toEqual(["reads a property in brackets"]);
        expect(whatIsWrong("const found = source[key];")).toEqual([]);
    });

    it.each(PLATFORM)("finds %s outside the file that reads the document, and allows it there", (name) => {
        expect(whatIsWrong(`const found = ${name};`)).toEqual([`reaches for ${name}`]);
        expect(whatIsWrong(`function read(from: ${name}): void {}`)).toEqual([`reaches for ${name}`]);
        expect(whatIsWrong(`const found = value.${name};`)).toEqual([`reaches for ${name}`]);
        expect(whatIsWrong(`const found = ${name};`, true)).toEqual([]);
    });

    it("finds the element types of the platform by their pattern", () => {
        expect(whatIsWrong("function read(from: HTMLFormElement): void {}")).toEqual(["reaches for HTMLFormElement"]);
        expect(whatIsWrong("function read(from: SVGElement): void {}")).toEqual(["reaches for SVGElement"]);
        expect(whatIsWrong("function read(from: HTMLFormControlsCollection): void {}")).toEqual([
            "reaches for HTMLFormControlsCollection",
        ]);
    });

    it("allows the file that reads the document to look a name up on a prototype, and nothing else with it", () => {
        const misplaced = ["writes firstChild where it is not looked up on a prototype"];

        expect(whatIsWrong('const firstIn = own(Node.prototype, "firstChild", "get");', true)).toEqual([]);
        expect(whatIsWrong('const firstIn = own<(this: Node) => Node | null>(Node.prototype, "firstChild", "get");', true)).toEqual([]);
        expect(whatIsWrong('const firstIn = own(Node.prototype, "firstChild", "get");')).toEqual([
            "reaches for Node",
            "reaches for prototype",
        ]);
        expect(whatIsWrong('const name = "firstChild";', true)).toEqual(misplaced);
        expect(whatIsWrong('const firstIn = other(Node.prototype, "firstChild", "get");', true)).toEqual(misplaced);
        expect(whatIsWrong('const firstIn = own("firstChild", Node.prototype, "get");', true)).toEqual(misplaced);
        // Looked up on something that is no prototype, or not one of the known ones.
        expect(whatIsWrong('const firstIn = own(source, "firstChild", "get");', true)).toEqual(misplaced);
        expect(whatIsWrong('const firstIn = own(source.prototype.other, "firstChild", "get");', true)).toEqual(misplaced);
        expect(whatIsWrong('const firstIn = own(Window.prototype, "firstChild", "get");', true)).toEqual(misplaced);
        // Not said whether it is a property or a method, or more said than that.
        expect(whatIsWrong('const firstIn = own(Node.prototype, "firstChild");', true)).toEqual(misplaced);
        expect(whatIsWrong('const firstIn = own(Node.prototype, "firstChild", part);', true)).toEqual(misplaced);
        expect(whatIsWrong('const firstIn = own(Node.prototype, "firstChild", "get", source);', true)).toEqual(misplaced);
    });

    it("lists the questions a file puts to the platform, and what only looks like one", () => {
        expect(questionsIn('const a = own(Node.prototype, "nodeType", "get"); const b = own<A>(Element.prototype, "getAttribute", "value");')).toEqual([
            "Element.prototype getAttribute value",
            "Node.prototype nodeType get",
        ]);
        expect(questionsIn("const a = own(source, name, part);")).toEqual(["not a question: own(source, name, part)"]);
        expect(questionsIn('// own(Node.prototype, "nodeType", "get")\nconst a = 1;')).toEqual([]);
    });

    it("finds the function that looks a name up, and not a comment about it", () => {
        expect(lookupsIn("function own(prototype: object, name: string): unknown {\n    return Object.getOwnPropertyDescriptor(prototype, name);\n}")).toEqual([
            "{ return Object.getOwnPropertyDescriptor(prototype, name); }",
        ]);
        expect(lookupsIn("// function own() { Object.getOwnPropertyDescriptor(prototype, name) }\nconst a = 1;")).toEqual([]);
        expect(
            lookupsIn("function own(source: Element, name: string): unknown {\n    // Object.getOwnPropertyDescriptor(prototype, name);\n    return 1; /* held?.get */\n}")
        ).toEqual(["{ return 1; }"]);
        expect(lookupsIn("const own = (source: Element, name: string) => source.getAttribute(name);")).toEqual(["a variable"]);
    });

    it.each([
        ["const v = x.ask(); r.count(v); return v;", ["does not keep the one answer it gets"]],
        ["return x.attribute();", ["does not keep the one answer it gets"]],
        ["const v = x.attribute(); return v;", ["does not count the answer"]],
        ["const v = x.attribute(); r.count(1); return v;", ["does not count the answer"]],
        ["const v = x.attribute(); r.other(v); return v;", ["does not count the answer"]],
        ["const v = x.attribute(); if (first) { r.count(v); } return v;", ["does not count the answer"]],
        ["const v = x.attribute(); if (first) { return v; } r.count(v); return v;", ["can return before it has counted"]],
        ["const v = x.attribute(); return v; r.count(v);", ["can return before it has counted"]],
        ["const other = x.attribute.call(y, name); r.count(other?.length ?? 0); return other;", []],
    ])("finds an answer that is handed on without being counted: %s", (body, expected) => {
        expect(uncounted(`function a() { ${body} }`, "a", "attribute", "count")).toEqual(expected);
    });

    it("lists what a file takes from others, however it is written", () => {
        for (const code of ['import { a } from "./a";', 'import "./a";', 'import type { A } from "./a";', 'export { a } from "./a";', 'export * from "./a";', 'import a = require("./a");', 'const a = require("./a");', 'const a = import("./a");', 'let a: import("./a").A;', '/// <reference path="./a.ts" />']) {
            expect([code, importsOf(code).length > 0]).toEqual([code, true]);
        }
        expect(importsOf('// import "./a"\nexport const a = 1; export { b }; const b = "import";')).toEqual([]);
    });

    it("leaves alone what is no name of the DOM: the names of elements as text, lists read by their place", () => {
        expect(whatIsWrong('const DROPPED = new Set(["head", "body", "form"]);')).toEqual([]);
        expect(whatIsWrong("const last = items[items.length - 1];")).toEqual([]);
        expect(whatIsWrong("const cell = row[column];")).toEqual([]);
        expect(whatIsWrong("// node.firstChild\n/* node.childNodes */ const a = 1;")).toEqual([]);
    });

    it("says where it found something", () => {
        expect(findings("const a = 1;\n\nconst found = node\n    .firstChild;", false)).toEqual([{ line: 4, what: "names firstChild" }]);
    });
});

describe("the source of the conversion", () => {
    const codeOf = (file: string): string => fs.readFileSync(path.join(DOMAIN, file), "utf8");
    let program: ts.Program;
    let kinds: readonly ts.Type[];

    // Compiling takes the time the compiler takes; nothing here is measured.
    beforeAll(() => {
        program = compile();
        kinds = documentTypes(program);
    }, 600_000);

    it("is the files this test knows, the one that reads the document among them", () => {
        expect(FILES.length).toBeGreaterThanOrEqual(10);
        expect(FILES).toContain(NODES);
        expect(FILES.every((file) => file.endsWith(".ts"))).toBe(true);
    });

    describe("read by the types", () => {
        it("is compiled with the platform's declarations and without an error", () => {
            const declared = program.getSourceFiles().map((file) => path.basename(file.fileName));

            expect(declared).toContain("lib.dom.d.ts");
            expect(program.getOptionsDiagnostics()).toEqual([]);
            expect(program.getGlobalDiagnostics()).toEqual([]);
            for (const file of FILES) {
                const source = program.getSourceFile(path.join(DOMAIN, file));
                const errors = source === undefined ? ["not compiled"] : program.getSemanticDiagnostics(source).map((error) => error.messageText);

                expect([file, errors]).toEqual([file, []]);
            }
        });

        it.each(LINES.map(([code, reads, expected], index) => [code, reads ? "in the file that reads the document" : "elsewhere", expected, index] as const))(
            "%s %s: %j",
            (_code, where, expected, index) => {
                const found = typedFindings(program, lineFile(index), where !== "elsewhere");

                expect(found.map((finding) => finding.what)).toEqual(expected);
                // A finding is in the line itself, not in what the line takes for granted.
                expect(found.every((finding) => finding.line === SETTING.split("\n").length)).toBe(true);
            }
        );

        it.each(HIDING.map(([code, expected], index) => [code, expected, LINES.length + index] as const))(
            "%s has places to hide a node: %j",
            (_code, expected, index) => {
                expect(hidingPlaces(program, lineFile(index), kinds)).toEqual(expected);
            }
        );
    });

    it.each(FILES)("%s asks no node and no document", (file) => {
        expect(findings(codeOf(file), file === NODES)).toEqual([]);
        expect(typedFindings(program, path.join(DOMAIN, file), file === NODES)).toEqual([]);
    });

    it("puts exactly the questions it is known to put, each to a prototype", () => {
        expect(questionsIn(codeOf(NODES))).toEqual(QUESTIONS);
        for (const file of FILES.filter((other) => other !== NODES)) {
            expect([file, questionsIn(codeOf(file))]).toEqual([file, []]);
        }
    });

    it("asks for an attribute in one place, and counts there what it is told before it hands that on", () => {
        // What an element says in its attributes is counted against a limit. A second
        // place that asked without counting would be a way around it.
        expect(takenIn("function a(x: Q) { return x.attribute.call(1); }\nfunction b(x: Q) { const { attribute: c } = x; return c; }", "attribute")).toEqual([
            "a",
            "b",
        ]);
        expect(takenIn("const d = { attribute: 1 };\ninterface Q { attribute: number }\n// x.attribute", "attribute")).toEqual([]);

        expect(takenIn(codeOf(NODES), "attribute")).toEqual(["attributeOf"]);
        expect(uncounted(codeOf(NODES), "attributeOf", "attribute", "countCharacters")).toEqual([]);
    });

    it("imports nothing into the file that reads the document", () => {
        expect(importsOf(codeOf(NODES))).toEqual([]);
        expect(importsOf(codeOf("pasteToMarkdown.ts")).length).toBeGreaterThan(2);
    });

    it("has no type in the file that reads the document that a node could hide in", () => {
        expect(hidingPlaces(program, path.join(DOMAIN, NODES), kinds)).toEqual([]);
    });

    it("looks a name up on the prototype itself", () => {
        const lookups = lookupsIn(codeOf(NODES));

        // All of it: this is the one function no other rule looks into.
        expect(lookups).toEqual([
            "{ const held: { readonly get?: unknown; readonly value?: unknown; } | undefined = Object.getOwnPropertyDescriptor(prototype, name); " +
                'const found = part === "get" ? held?.get : held?.value; ' +
                'if (typeof found !== "function") { throw new TypeError(`This platform does not answer "${name}" the way a browser does.`); } ' +
                "return found as Asked; }",
        ]);
    });
});
