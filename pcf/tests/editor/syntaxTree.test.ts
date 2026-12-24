import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import type { PartialParse, Tree } from "@lezer/common";

import { markdownParser } from "../../src/domain/markdownSyntax";
import { MAX_TEXT_LENGTH, readMarkdown } from "../../src/domain/plainText";
import { fieldReading } from "../../src/editor/fieldState";
import { markdownLanguage } from "../../src/editor/language";
import { isLinkWithin } from "../../src/editor/treeReading";
import { LOOP_TIMEOUT_MS, randomEdit, randomMarkdown, seededRandom } from "../support/randomText";
import { projectionVectors } from "../support/testVectors";
import { mount, parsed, settle, stateFor, treeOf, unmountAll } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

/** A tree written out: every node with its name and where it stands, in order. */
function written(tree: Tree): string[] {
    const nodes: string[] = [];
    let depth = 0;
    tree.iterate({
        enter(node) {
            nodes.push(`${"  ".repeat(depth)}${node.name} ${node.from.toString()}-${node.to.toString()}`);
            depth++;
        },
        leave() {
            depth--;
        },
    });
    return nodes;
}

/** The tree the editor holds for a document. */
function editorTree(markdown: string): Tree {
    const tree = treeOf(stateFor(markdown));
    if (tree === null) {
        throw new Error("the editor holds no syntax tree for this document");
    }
    return tree;
}

describe("the editor reads Markdown with the one parser", () => {
    it.each(projectionVectors.map((vector) => [vector.name, vector.markdown] as const))(
        "holds the tree of the plain text rules for %s",
        (_name, markdown) => {
            const text = markdown.replace(/\r\n?/g, "\n");

            expect(written(editorTree(markdown))).toEqual(written(markdownParser.parse(text)));
        },
    );

    it("holds a tree that is worth comparing", () => {
        // A comparison of two empty lists passes whatever the editor does.
        const nodes = written(editorTree("# Titel\n\n- [x] **fertig** ==gelb== [^1]\n\n[^1]: Note"));

        expect(nodes).toContain("Document 0-51");
        expect(nodes.join("\n")).toMatch(/ATXHeading1[\s\S]*Task[\s\S]*StrongEmphasis[\s\S]*Highlight[\s\S]*FootnoteReference/);
        expect(nodes.join("\n")).toMatch(/FootnoteDefinition/);
    });

    it("draws from that tree and not from another one", () => {
        const state = stateFor("**fett** und ==gelb==");

        expect(written(syntaxTree(state))).toEqual(written(markdownParser.parse("**fett** und ==gelb==")));
    });

    it(
        "holds the same tree after edits as a fresh parse of the result",
        () => {
            const next = seededRandom(20261223);
            for (let run = 0; run < 400; run++) {
                const start = randomMarkdown(next).replace(/\r\n?/g, "\n");
                const view = mount(start);
                let text = start;
                for (let edit = 0; edit < 4; edit++) {
                    const changed = randomEdit(next, text).replace(/\r\n?/g, "\n");
                    // The smallest change that turns one text into the other, as typing would make it.
                    let from = 0;
                    while (from < text.length && from < changed.length && text[from] === changed[from]) {
                        from++;
                    }
                    let tail = 0;
                    while (
                        tail < text.length - from &&
                        tail < changed.length - from &&
                        text[text.length - 1 - tail] === changed[changed.length - 1 - tail]
                    ) {
                        tail++;
                    }
                    view.dispatch({
                        changes: { from, to: text.length - tail, insert: changed.slice(from, changed.length - tail) },
                    });
                    settle(view);
                    text = changed;

                    expect(view.state.doc.toString()).toBe(text);
                    if (view.state.field(fieldReading).kind === "formatted") {
                        expect(written(syntaxTree(view.state))).toEqual(written(markdownParser.parse(text)));
                    }
                }
                unmountAll();
            }
        },
        LOOP_TIMEOUT_MS,
    );
});

describe("the editor's language adds nothing to the parser", () => {
    it("reads no superscript, subscript or emoji", () => {
        const nodes = written(editorTree("H~2~O und x^2^ und :smile: und ~~weg~~")).join("\n");

        expect(nodes).not.toMatch(/Superscript|Subscript|Emoji/);
        expect(nodes).toMatch(/Strikethrough/);
    });

});

describe("a text the parser must not be handed", () => {
    const tooLong = "a ".repeat(MAX_TEXT_LENGTH / 2 + 1);

    it("is not parsed by the editor's language", () => {
        expect(readMarkdown(tooLong).failure).toBe("too-long");

        const tree = markdownLanguage.parser.parse(tooLong);

        expect(tree.length).toBe(tooLong.length);
        expect(written(tree)).toEqual([]);
        // The same parser does read a text that is short enough.
        expect(written(markdownLanguage.parser.parse("# a"))).toEqual(written(markdownParser.parse("# a")));
    });

    it("has no language at all in the editor", () => {
        const state = parsed(stateFor(tooLong));

        expect(state.field(fieldReading).kind).toBe("plain");
        expect(treeOf(state)).toBeNull();
        expect(written(syntaxTree(state))).toEqual([]);
    });
});

describe("a parser that fails", () => {
    // What the parser throws on a document nested deeper than the call stack allows.
    const failure = (): never => {
        throw new RangeError("Maximum call stack size exceeded");
    };
    const text = "# Titel\n\nEin *Satz*.";

    it("gives an empty tree when it fails at its start, and no error", () => {
        jest.spyOn(markdownParser, "startParse").mockImplementation(failure);

        const tree = markdownLanguage.parser.parse(text);

        expect(tree.length).toBe(text.length);
        expect(written(tree)).toEqual([]);
    });

    it("gives an empty tree when it fails on its way, and no error", () => {
        const failing: PartialParse = { advance: failure, parsedPos: 0, stoppedAt: null, stopAt: () => undefined };
        jest.spyOn(markdownParser, "startParse").mockImplementation(() => failing);

        const tree = markdownLanguage.parser.parse(text);

        expect(tree.length).toBe(text.length);
        expect(written(tree)).toEqual([]);
    });

    it.each([
        ["at its start", (): PartialParse => failure()],
        ["on its way", (): PartialParse => ({ advance: failure, parsedPos: 0, stoppedAt: null, stopAt: () => undefined })],
    ] as const)("leaves a state that can be made and changed when it fails %s", (_when, start) => {
        jest.spyOn(markdownParser, "startParse").mockImplementation(start);

        const state = EditorState.create({ doc: text, extensions: [markdownLanguage] });
        const next = state.update({ changes: { from: 0, insert: "x" } }).state;

        expect(written(ensureSyntaxTree(state, text.length, 1000) ?? syntaxTree(state))).toEqual([]);
        expect(next.doc.toString()).toBe(`x${text}`);
        expect(written(ensureSyntaxTree(next, next.doc.length, 1000) ?? syntaxTree(next))).toEqual([]);
    });

    it("reads the same text once the parser works again", () => {
        const spy = jest.spyOn(markdownParser, "startParse").mockImplementation(failure);
        expect(written(markdownLanguage.parser.parse(text))).toEqual([]);

        spy.mockRestore();

        expect(written(markdownLanguage.parser.parse(text))).toEqual(written(markdownParser.parse(text)));
    });
});

describe("a link within a stretch of the document", () => {
    const markdown = "vor [Text](https://example.com/a) und <https://example.com/b> und https://example.com/c [kein] [Wort][eins]\n\n> [!NOTE]\n> x\n\n[eins]: https://example.com/d";
    const tree = editorTree(markdown);
    const within = (from: number, to: number): boolean => isLinkWithin(tree, (start, end) => markdown.slice(start, end), from, to);
    const at = (text: string): readonly [number, number] => [markdown.indexOf(text), markdown.indexOf(text) + text.length];

    it.each(["Text", "vor [Te", ") und", "example.com/a", "example.com/b", "example.com/c", "Wort", "example.com/d", markdown])("is one for %j", (text) => {
        expect(within(...at(text))).toBe(true);
    });

    it.each(["vor ", " und", "kein", "[kein]", "[!NOTE]"])("is none for %j", (text) => {
        expect(within(...at(text))).toBe(false);
    });

    it("is none where the link only begins or ends beside it", () => {
        const [from, to] = at("[Text](https://example.com/a)");
        expect(within(from - 2, from)).toBe(false);
        expect(within(to, to + 2)).toBe(false);
        expect(within(from - 2, from + 1)).toBe(true);
        expect(within(to - 1, to + 2)).toBe(true);
    });
});
