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
 *   - Such a value is not taken apart, spread, walked, written out as text,
 *     waited for or put to any operator but a comparison.
 *   - It is not handed to anything that would not know what it is: not cast to
 *     another type, not assigned to one, not passed to a function that takes
 *     any object or whatever it is given. What it is handed to has to say so
 *     where it is declared, and is then held to the same rule. A question
 *     taken from a prototype says so in the `this` it is called on.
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
    ["const found = { ...node };", true, ["spreads a value of the platform"]],
    ["const found = [...nodes];", true, ["spreads a value of the platform"]],
    ["for (const each of nodes) {}", true, ["walks a value of the platform"]],
    ["for (const name in node) {}", true, ["walks a value of the platform"]],
    ["const found = `${node}`;", true, ["writes a value of the platform out as text"]],
    ['const found = "" + node;', true, ["puts a value of the platform to +"]],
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
    const lines = new Map(LINES.map(([code], index) => [lineFile(index), SETTING + code]));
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
            (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === node) ||
            ts.isArrayLiteralExpression(parent);
        return isHandedOn && ts.isExpression(node) ? checker.getContextualType(node) : undefined;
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
        } else if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && !ts.isIdentifier(node.name)) {
            const taken = node.type ?? node.initializer;
            if (taken !== undefined && (ts.isTypeNode(taken) ? isOfPlatform(checker.getTypeFromTypeNode(taken)) : holds(taken))) {
                report(node, "takes a value of the platform apart");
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

    // Compiling takes the time the compiler takes; nothing here is measured.
    beforeAll(() => {
        program = compile();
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
        expect(bodiesOf(codeOf(NODES), "attributeOf")).toEqual([
            "{ const known = knownOf(element); const value = known.reading.ask.attribute.call(known.source, name); " +
                "known.reading.countCharacters(value?.length ?? 0); return value; }",
        ]);
    });

    it("looks a name up on the prototype itself", () => {
        const lookups = lookupsIn(codeOf(NODES));

        expect(lookups).toHaveLength(1);
        expect(lookups[0]).toContain("= Object.getOwnPropertyDescriptor(prototype, name);");
        expect(lookups[0]).toContain('const found = part === "get" ? held?.get : held?.value;');
        expect(lookups[0]).toContain('if (typeof found !== "function") { throw new TypeError(');
    });
});
