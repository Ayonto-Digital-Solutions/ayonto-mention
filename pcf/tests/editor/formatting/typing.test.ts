import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { deleteCharBackward, insertNewlineAndIndent, undo } from "@codemirror/commands";

import { toPlainText } from "../../../src/domain/plainText";
import { INLINE_KINDS } from "../../../src/editor/formatting/inline";
import type { InlineKind } from "../../../src/editor/formatting/inline";
import { choose, kindsAtCaret } from "../../../src/editor/formatting/typing";
import { writtenIn } from "../../../src/editor/formatting/written";
import { mount, unmountAll } from "../support";
import { afterOne } from "./keys";

afterEach(unmountAll);

/** An editor with the caret where the bar stands. */
function at(source: string): EditorView {
    const caret = source.indexOf("‖");
    const view = mount(source.replace("‖", ""));
    view.dispatch({ selection: EditorSelection.cursor(caret) });
    return view;
}

/** What the editor holds, with a bar at the caret. */
function shown(view: EditorView): string {
    const { head } = view.state.selection.main;
    const text = view.state.doc.toString();
    return `${text.slice(0, head)}‖${text.slice(head)}`;
}

/** Types a text the way the editor takes it: character by character. */
function type(view: EditorView, text: string): void {
    for (const char of text) {
        if (char === "\n") {
            insertNewlineAndIndent(view);
            continue;
        }
        const { from, to } = view.state.selection.main;
        view.dispatch({
            changes: { from, to, insert: char },
            selection: { anchor: from + char.length },
            userEvent: "input.type",
        });
    }
}

/** Presses the button of a formatting at the caret. */
function press(view: EditorView, kind: InlineKind): void {
    const { state } = view;
    const kinds = new Set(kindsAtCaret(state));
    if (!kinds.delete(kind)) {
        kinds.add(kind);
    }
    view.dispatch({ effects: choose(writtenIn(state), state.selection.main.head, kinds) });
}

test("a formatting chosen at the caret writes nothing until something is typed", () => {
    const view = at("a ‖");
    press(view, "strong");
    expect(shown(view)).toBe("a ‖");
    expect([...kindsAtCaret(view.state)]).toEqual(["strong"]);
    type(view, "x");
    expect(shown(view)).toBe("a **x‖**");
});

test("a chosen formatting is forgotten when the caret goes elsewhere", () => {
    const view = at("a ‖");
    press(view, "strong");
    view.dispatch({ selection: { anchor: 0 } });
    view.dispatch({ selection: { anchor: 2 } });
    type(view, "x");
    expect(shown(view)).toBe("a x‖");
});

test("several words are one stretch of bold text, whatever is typed between them", () => {
    const view = at("‖");
    press(view, "strong");
    type(view, "sehr");
    expect(shown(view)).toBe("**sehr‖**");
    type(view, " ");
    expect(shown(view)).toBe("**sehr** ‖");
    type(view, " w");
    expect(shown(view)).toBe("**sehr  w‖**");
    type(view, "ichtig, ja!");
    expect(shown(view)).toBe("**sehr  wichtig, ja!‖**");
    press(view, "strong");
    type(view, " und normal");
    expect(shown(view)).toBe("**sehr  wichtig, ja!** und normal‖");
});

test("taken back at the end of a bold word, the next letter is not bold", () => {
    const view = at("**fett‖**");
    press(view, "strong");
    type(view, "es");
    expect(shown(view)).toBe("**fett**es‖");
});

test("taken back between two blanks of bold text, only what is typed there is not bold", () => {
    const view = at("**eins ‖ zwei**");
    press(view, "strong");
    type(view, "x");
    expect(shown(view)).toBe("**eins** x‖ **zwei**");
});

test("two formattings at once, one of them taken back", () => {
    const view = at("‖");
    press(view, "strong");
    press(view, "emphasis");
    type(view, "a b");
    expect(toPlainText(view.state.doc.toString())).toBe("a b");
    expect([...kindsAtCaret(view.state)].sort()).toEqual(["emphasis", "strong"]);
    press(view, "strong");
    type(view, " c");
    expect(shown(view)).toBe("***a b** c‖*");
});

test("a line break ends the signs on its line, and the next line goes on in bold", () => {
    const view = at("**eins‖**");
    type(view, "\n");
    expect(shown(view)).toBe("**eins**\n‖");
    type(view, "zwei");
    expect(shown(view)).toBe("**eins**\n**zwei‖**");
});

test("a line break in the middle leaves both lines bold", () => {
    const view = at("**eins‖zwei**");
    type(view, "\n");
    expect(shown(view)).toBe("**eins**\n**‖zwei**");
    type(view, "\n");
    expect(shown(view)).toBe("**eins**\n\n**‖zwei**");
});

test("a line break behind code ends the code", () => {
    const view = at("`code‖`");
    type(view, "\nx");
    expect(shown(view)).toBe("`code`\nx‖");
});

test("deleting the last letter leaves no signs behind, and the next one is formatted again", () => {
    const view = at("a **x‖**");
    deleteCharBackward(view);
    expect(shown(view)).toBe("a ‖");
    type(view, "y");
    expect(shown(view)).toBe("a **y‖**");
});

test("signs with nothing between them go, also where they are read as something else", () => {
    for (const [before, key, expected] of [
        ["1. ~~a‖~~", "Backspace", "1. ‖"],
        ["***‖a‖*** b", "'x", "***x‖*** b"],
        // Right below a text it would make a heading of that, and nobody would see it any more.
        ["Text\n==‖a‖==", "'=", "Text\n\\=‖"],
    ] as const) {
        expect(afterOne(before, key)).toBe(expected);
    }
});

test("deleting back to a blank keeps the word in front of it bold", () => {
    const view = at("**eins z‖**");
    deleteCharBackward(view);
    expect(shown(view)).toBe("**eins** ‖");
    type(view, "x");
    expect(shown(view)).toBe("**eins x‖**");
});

test("deleting what is between two bold words makes them one", () => {
    const view = at("**eins** ‖**zwei**");
    deleteCharBackward(view);
    expect(toPlainText(view.state.doc.toString())).toBe("einszwei");
    expect(view.state.doc.toString()).toBe("**einszwei**");
});

test("a letter right behind bold text that ends in punctuation does not undo it", () => {
    const view = at("**Achtung!**‖");
    type(view, "x");
    expect(shown(view)).toBe("**Achtung**!x‖");
});

test("whoever writes the signs by hand is left alone", () => {
    const view = at("‖");
    type(view, "**fett** *kursiv* und 2 * 3");
    expect(shown(view)).toBe("**fett** *kursiv* und 2 * 3‖");
});

test("deleting a sign takes the formatting off, not half of its signs", () => {
    const view = at("a **fett**‖ b");
    deleteCharBackward(view);
    expect(shown(view)).toBe("a fett‖ b");
});

test("in the source a sign is a character like any other", () => {
    const view = mount("**fett**", { mode: "source" });
    view.dispatch({ selection: { anchor: 8 } });
    deleteCharBackward(view);
    expect(shown(view)).toBe("**fett*‖");
});

test("what is typed over a selection is as its first letter was", () => {
    const view = mount("a **fett** b");
    view.dispatch({ selection: { anchor: 6, head: 12 } });
    type(view, "x");
    expect(shown(view)).toBe("a **fex‖**");
    view.dispatch({ selection: { anchor: 0, head: 5 } });
    type(view, "y");
    expect(shown(view)).toBe("y‖**ex**");
});

test.each([
    ["from the middle to behind it", "a **fe‖tt** b‖ c", "a **fe**‖ c"],
    ["from in front of it to the middle", "a‖ **fe‖tt** c", "a‖**tt** c"],
    ["from one into another", "**ei‖ns** a **zw‖ei**", "**ei‖ei**"],
    ["from bold into italic text", "**ei‖ns** a *zw‖ei*", "**ei**‖*ei*"],
    ["with all of it", "a ‖**fett**‖ c", "a ‖ c"],
])("a stretch deleted %s leaves no sign behind", (_name, source, expected) => {
    const from = source.indexOf("‖");
    const to = source.indexOf("‖", from + 1) - 1;
    const view = mount(source.replace(/‖/g, ""));
    view.dispatch({ selection: { anchor: from, head: to } });
    deleteCharBackward(view);
    expect(view.state.doc.toString()).toBe(expected.replace("‖", ""));
});

test("one step back undoes the letter together with its formatting", () => {
    const view = at("a ‖");
    press(view, "strong");
    type(view, "x");
    undo(view);
    expect(view.state.doc.toString()).toBe("a ");
});

describe("typing, deleting and pressing buttons at random", () => {
    const KEYS = ["a", "b", "c", "ä", "x", " ", " ", ",", ".", "!", "(", ")", "\n"];
    const KINDS: readonly InlineKind[] = ["strong", "emphasis", "strikethrough", "highlight"];

    /** What people type, and what a reader sees of it. */
    const WORDS: readonly (readonly [typed: string, reader: string])[] = [
        ["Wort", "Wort"],
        ["Kolleg*innen", "Kolleg*innen"],
        ["3*4*5", "3*4*5"],
        ["5€*3*2,", "5€*3*2,"],
        ["(a+b)*(c+d)", "(a+b)*(c+d)"],
        ["a==b", "a==b"],
        ["x=", "x="],
        ["a_b_c", "a_b_c"],
        ["C:\\x", "C:\\x"],
        ["https://x.de/a_b?c=d", "https://x.de/a_b?c=d"],
        ["*kursiv*", "kursiv"],
        ["(*kursiv*)", "(kursiv)"],
        ["**fett**", "fett"],
        ["~~weg~~", "weg"],
        ["==gelb==", "gelb"],
        ["`a*b==c`", "a*b==c"],
    ];

    /** Whether a word is written with the signs of a formatting it would get anyway. */
    function isTwice(typed: string, kinds: ReadonlySet<InlineKind>): boolean {
        const signs = { strong: /^\*\*/, emphasis: /^\(?\*\w/, strikethrough: /^~~/, highlight: /^==/, code: /`/ };
        return [...kinds].some((kind) => signs[kind].test(typed));
    }

    test("words, signs written by hand and buttons go together", () => {
        const next = numbers(25);
        for (let round = 0; round < 500; round++) {
            const view = at("‖");
            const steps: string[] = [];
            let reader = "";
            for (let step = 2 + next(4); step > 0; step--) {
                if (next(2) === 0) {
                    const kind = INLINE_KINDS[next(INLINE_KINDS.length)] ?? "strong";
                    press(view, kind);
                    steps.push(`<${kind}>`);
                }
                const kinds = kindsAtCaret(view.state);
                const [typed, read] = WORDS[next(WORDS.length)] ?? ["Wort", "Wort"];
                if (!isTwice(typed, kinds)) {
                    type(view, `${typed} `);
                    steps.push(typed);
                    reader += `${kinds.has("code") ? typed : read} `;
                }
            }
            const markdown = view.state.doc.toString();
            expect({ steps, markdown, reader: toPlainText(markdown).trimEnd() }).toEqual({ steps, markdown, reader: reader.trimEnd() });
            unmountAll();
        }
    });

    /** The same numbers each time, from 0 up to a limit. */
    function numbers(seed: number): (below: number) => number {
        let state = seed;
        return (below) => {
            state = (state + 0x6d2b79f5) | 0;
            let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
            mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
            return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
        };
    }

    test("the text is the one that was typed, and no sign is ever left in it", () => {
        const next = numbers(2026);
        for (let round = 0; round < 250; round++) {
            const view = at("‖");
            let typed = "";
            const steps: string[] = [];
            for (let step = 0; step < 40; step++) {
                const what = next(10);
                if (what === 0) {
                    const kind = KINDS[next(KINDS.length)] ?? "strong";
                    press(view, kind);
                    steps.push(`<${kind}>`);
                } else if (what === 1 && typed !== "") {
                    // One character: the key itself takes a whole indent away.
                    const { head } = view.state.selection.main;
                    // Behind a sign it is the formatting that goes, and no letter.
                    const isSign = /[*~=]/.test(view.state.sliceDoc(head - 1, head));
                    view.dispatch({ changes: { from: head - 1, to: head }, userEvent: "delete.backward" });
                    typed = isSign ? typed : typed.slice(0, -1);
                    steps.push("<");
                } else {
                    const key = KEYS[next(KEYS.length)] ?? "a";
                    type(view, key);
                    typed += key;
                    steps.push(key);
                }
                const markdown = view.state.doc.toString();
                // Read line by line: how white space at the end of a line is read is not what this is about.
                const lines = (text: string): string[] => text.split("\n").map((line) => line.trimEnd());
                expect({ steps: steps.join(""), markdown, text: lines(toPlainText(markdown)) }).toEqual({
                    steps: steps.join(""),
                    markdown,
                    text: lines(typed),
                });
            }
            unmountAll();
        }
    });
});
