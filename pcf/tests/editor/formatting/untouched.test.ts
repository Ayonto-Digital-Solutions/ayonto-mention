/**
 * Only what a key touches is written anew: its own line, and the ones right
 * above and below it where a character of theirs would go otherwise. Everything
 * else in the field stays as it is written, also where it is read as something
 * else for a while: below a block of code that has no end yet, in a table that
 * is one no more, behind a comment. Other programs write the same text in other
 * ways, with a backslash in front of a full stop or an ampersand, and what they
 * wrote has to come out as it went in.
 */
import type { EditorView } from "@codemirror/view";

import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import { docOf, settle, unmountAll } from "../support";
import { act, after, fieldAt } from "./keys";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
    unmountAll();
});

const BLOCKS = [
    "Am 1\\. Mai \\*neu\\*, R\\&D",
    "\\[x\\] und &amp; a\\_b\\_c",
    "Ablage D:\\\\Temp und \\\\\\\\srv\\\\a",
    "Ablage D:\\Temp und \\\\srv\\a",
    "> Zitat D:\\\\x \\*\n> R\\&D \\*neu\\*",
    "- Punkt R\\&D\n- \\[x\\] D:\\\\y",
    "1. eins \\*a\\*\n2. zwei 1\\.",
    "| Name | a \\| b |\n| --- | --- |\n| D:\\Temp | \\\\srv\\a |\n| R\\&D | D:\\\\x |",
    "```\ncd \\\\srv\\a \\*.txt\ngit D:\\\\x\n```",
    "<!-- a \\* b -->",
    "<div>D:\\\\x \\*</div>",
    "# Titel \\# 1\\.",
    "Mit `D:\\\\x` und `\\\\srv\\.a` da \\*",
    "**fett\\*** und [a\\]b](https://example.com/a_b)",
    "Zeile\\\nUmbruch D:\\\\x\nEnde\\",
    "Drei \\\\\\srv und \\\\\\",
    "    Code D:\\\\x \\*",
    "Titel \\*\n===",
    "a*b*c und 2 * 3 * 4",
];
/** Typed into the field before, so that it has backslashes of the field itself. */
const TYPED = ["D:\\Temp \\\\srv [x] &amp; R\\&D", "a*b*c 2*3*4 \\*.txt", "x_y_z ~~ == # \\", "\\\\srv\\a\\*.log *x"];
const STEPS = [
    ...["Enter", "Enter", "Backspace", "Backspace", "Delete"],
    ...["'```", "'```", "'`", "'``", "'a", "'x ", "'|", "' | ", "'-", "'---", "'- ", "'<!--", "'-->", "'<div>", "'</div>", "'> ", "'#", "'# ", "'\\", "'\\\\"],
    ...["'*", "'**", "'_", "'~~", "'==", "'=", "'&amp;", "'[", "']", "'    ", "'1. ", "'(", "'https://example.com/a"],
];

/** Where a caret can be: not between a character and its backslash, nor in an address. */
function placesIn(line: string): readonly number[] {
    return Array.from({ length: line.length + 1 }, (_, at) => at).filter((at) => !/\\$|\]\([^)]*$|&\w*$/.test(line.slice(0, at)));
}

function rowOf(view: EditorView): number {
    return view.state.doc.lineAt(view.state.selection.main.head).number - 1;
}

test("a key changes nothing further away than the next line, and Backspace behind it brings back what was there", () => {
    for (let seed = 1; seed <= 150; seed++) {
        const random = seededRandom(seed);
        const pick = <Item>(from: readonly Item[], other: Item): Item => from[Math.floor(random() * from.length)] ?? other;
        const text = Array.from({ length: 6 }, () => pick(BLOCKS, "") + pick(["\n\n", "\n\n", "\n\n\n", "\n"], "")).join("");
        const isInFront = random() < 0.5;
        const view = fieldAt(isInFront ? `‖\n\n${text}` : `${text}\n\n‖`);
        act(view, `'${pick(TYPED, "")}`);
        const lines = docOf(view).split("\n");
        const row = Math.floor(random() * lines.length);
        const line = view.state.doc.line(row + 1);
        view.dispatch({ selection: { anchor: line.from + pick(placesIn(line.text), 0) } });
        settle(view);
        for (let count = 0; count < 9; count++) {
            const step = pick(STEPS, "'a");
            for (const key of step.startsWith("'") ? Array.from(step.slice(1), (character) => `'${character}`) : [step]) {
                const before = docOf(view);
                const rowBefore = rowOf(view);
                const inFront = view.state.sliceDoc(view.state.doc.line(rowBefore + 1).from, view.state.selection.main.head);
                const press = (pressed: string): void => {
                    // Whatever is typed within half a second is taken back together.
                    jest.advanceTimersByTime(1000);
                    act(view, pressed);
                };
                press(key);
                const [was, is] = [before.split("\n"), docOf(view).split("\n")];
                const [above, below] = [was.slice(0, Math.max(0, rowBefore - 1)), was.slice(rowBefore + 2)];
                expect({ seed, key, above: is.slice(0, above.length), below: below.length === 0 ? [] : is.slice(-below.length) }).toEqual({ seed, key, above, below });
                // Behind the signs of an item, a quote or a heading it takes these away, and behind code or an address a character of that.
                if (/^'[^\s`;]$/.test(key) && !/^[\s>#*+\-\d.]*$/.test(inFront) && !/[`*_~=]/.test(inFront)) {
                    const now = docOf(view);
                    press("Backspace");
                    expect({ seed, key, text: docOf(view) }).toEqual({ seed, key, text: before });
                    press("!undo");
                    expect({ seed, key, text: docOf(view) }).toEqual({ seed, key, text: now });
                }
            }
        }
        unmountAll();
    }
}, LOOP_TIMEOUT_MS);

/** Text of another program, and of this one. */
const REST = "Am 1\\. Mai \\*neu\\*, R\\&D, &amp; \\[x\\] in D:\\\\Temp und \\\\\\\\srv\\\\a **fett**";
const TABLE = "| Name | Ort |\n| --- | --- |\n| Ablage | \\\\srv\\a |\n| Git | D:\\.git |\n| Regel | a \\| b |";

describe("text that nobody touches stays as it is written", () => {
    test.each([
        ["below a block of code that is typed", `‖\n\n${REST}\n\n${REST}`, ["'```", "Enter", "'neu", "Enter", "'```"], `\`\`\`\nneu\n\`\`\`‖\n\n${REST}\n\n${REST}`],
        ["below a comment, right in the next line", `‖\n${REST}`, ["'<!-- a -->"], `<!-- a -->‖\n${REST}`],
        ["below the start of a block of HTML that goes again", `‖\n${REST}`, ["'<div>", ...Array.from("<div>", () => "Backspace")], `‖\n${REST}`],
        ["behind blanks that make code of it, and go again", `‖${REST}`, ["'    ", "Backspace", "Backspace"], `‖${REST}`],
        ["in other blocks of code", `‖\n\n\`\`\`\n${REST}\n\`\`\``, ["'```", "Enter", "'neu", "Enter", "'```"], `\`\`\`\nneu\n\`\`\`‖\n\n\`\`\`\n${REST}\n\`\`\``],
        ["in a table that is none for a moment", TABLE.replace("Ort |", "Ort |‖"), ["' x", "Backspace", "Backspace"], TABLE.replace("Ort |", "Ort |‖")],
        ["in a table whose line of hyphens is changed", TABLE.replace("---", "---‖"), ["'x", "'y", "Backspace", "Backspace"], TABLE.replace("---", "---‖")],
        ["where a line right below a table breaks with a backslash", `${TABLE.replace("---", "---‖")}\nneu\\\nzwei`, ["'x", "Backspace"], `${TABLE.replace("---", "---‖")}\nneu\\\nzwei`],
        ["where three backslashes are written for two", "‖ a \\\\\\srv\n\nb \\\\\\\n\nc", ["'x", "'y"], "xy‖ a \\\\\\srv\n\nb \\\\\\\n\nc"],
        ["in a table that is torn and put together again", TABLE.replace("Ort |", "Ort |‖"), ["Enter", "Backspace"], TABLE.replace("Ort |", "Ort |‖")],
    ])("%s", (_where, start, keys, expected) => {
        expect(after(start, ...keys)).toBe(expected);
    });

    // The same characters mean something else as text. That was so when they were written, and is not changed by who looks at them.
    test.each([
        ["code with three signs", "``‖`‖\na\\\\b\n```", "``‖\na\\\\b\n```"],
        ["code behind blanks", "x\n\n‖  ‖  a\\\\b", "x\n\n‖  a\\\\b"],
        ["HTML", "‖<‖div> a\\\\b", "‖div> a\\\\b"],
        ["a comment", "‖<‖!-- a\\\\b -->", "‖!-- a\\\\b -->"],
        ["an instruction", "‖<‖?x a\\\\b ?>", "‖?x a\\\\b ?>"],
        ["HTML in a line", 'x ‖<‖i a="\\\\"> y', 'x ‖i a="\\\\"> y'],
        ["a comment in a line", "x ‖<‖!-- a\\\\b --> y", "x ‖!-- a\\\\b --> y"],
        ["an instruction in a line", "x ‖<‖?x a\\\\b ?> y", "x ‖?x a\\\\b ?> y"],
        ["an address", "x ‖http‖s://example.com/a\\\\b y", "x ‖s://example.com/a\\\\b y"],
        ["a table", "| a\\\\b |\n| ‖-‖ |", "| a\\\\b |\n| ‖ |"],
    ])("in %s that is text now", (_what, start, expected) => {
        expect(after(start, "Delete")).toBe(expected);
    });

    test("and nor does what was typed there before", () => {
        const typed = after("\n\n‖", "'D:\\Temp a*b*c &amp; [x]");
        const text = typed.replace("‖", "").trimStart();
        expect(text).toBe("D:\\\\Temp a*b\\*c \\&amp; [x]");
        const keys = ["'D:\\Temp a*b*c &amp; [x]", "Ctrl+Home"];
        expect(after("\n\n‖", ...keys, "'```", "Enter", "'neu", "Enter", "'```")).toBe(`\`\`\`\nneu\n\`\`\`‖\n\n${text}`);
        expect(after("\n‖", ...keys, "'<!-- a -->")).toBe(`<!-- a -->‖\n${text}`);
        expect(after("‖", ...keys, "'    ", "Backspace", "Backspace")).toBe(`‖${text}`);
    });
});
