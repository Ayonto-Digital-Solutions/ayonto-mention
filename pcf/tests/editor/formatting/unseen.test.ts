/**
 * Writing next to signs that nobody sees: whatever a key does, it does to what
 * is shown.
 */
import { undo } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { previewOf } from "../../../src/editor/preview";
import { caretAt, docOf, mount, press, unmountAll } from "../support";
import type { SetupOverrides } from "../support";

afterEach(unmountAll);

function at(marked: string, setup: SetupOverrides = {}): EditorView {
    const view = mount(marked.replace(/‖/g, ""), setup);
    const from = marked.indexOf("‖");
    const second = marked.indexOf("‖", from + 1);
    if (second === -1) {
        caretAt(view, from);
    } else {
        view.dispatch({ selection: { anchor: from, head: second - 1 } });
    }
    return view;
}

function marked(view: EditorView): string {
    const { head } = view.state.selection.main;
    return `${docOf(view).slice(0, head)}‖${docOf(view).slice(head)}`;
}

function type(view: EditorView, text: string): void {
    for (const character of text) {
        view.dispatch(view.state.replaceSelection(character), { userEvent: "input.type" });
    }
}

/** Whether the caret stands in the middle of signs, or of a character with a backslash, where no key and no click puts it. */
function isInside(view: EditorView): boolean {
    const { head } = view.state.selection.main;
    let inside = false;
    for (const atoms of view.state.facet(EditorView.atomicRanges)) {
        atoms(view).between(head, head, (from, to) => {
            inside = inside || (from < head && head < to);
        });
    }
    return inside;
}

/** What is shown, with a dot for everything that is drawn in place of signs, and how much of it is in front of the caret. */
function shown(state: EditorState): { readonly text: string; readonly caret: number } {
    const { head } = state.selection.main;
    let text = "";
    let caret = 0;
    let place = 0;
    const take = (to: number): void => {
        if (place <= head) {
            caret = text.length + Math.max(0, Math.min(head, to) - place);
        }
        text += state.doc.sliceString(place, to);
        place = to;
    };
    const cursor = previewOf(state).iter();
    for (; cursor.value !== null; cursor.next()) {
        const { from, to, value } = cursor;
        if (value.point && to > from) {
            take(from);
            text += (value.spec as { widget?: unknown }).widget === undefined ? "" : "·";
            place = to;
        }
    }
    take(state.doc.length);
    return { text, caret };
}

describe("the caret", () => {
    test.each([
        ["‖# Titel", "# ‖Titel"],
        ["‖- eins", "- ‖eins"],
        ["-‖ eins", "- ‖eins"],
        ["‖- [x] eins", "- [x] ‖eins"],
        ["‖12. eins", "12. ‖eins"],
        ["‖> Zitat", "> ‖Zitat"],
        ["‖> - ## a", "> - ## ‖a"],
        ["Milch\\‖\nBrot", "Milch‖\\\nBrot"],
        // These are characters.
        ["‖-5 Grad", "‖-5 Grad"],
        ["‖#1", "‖#1"],
        ["C:\\\\‖", "C:\\\\‖"],
        ["```\n‖- a\n```", "```\n‖- a\n```"],
    ])("is not where nobody can see that it is: put at %j it is at %j", (before, after) => {
        expect(marked(at(before))).toBe(after);
    });

    test("keeps the column a key up or down goes by", () => {
        const view = mount("a\n# Titel");
        view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(2, 1, undefined, 42)]) });
        expect(marked(view)).toBe("a\n# ‖Titel");
        expect(view.state.selection.main).toMatchObject({ assoc: 1, goalColumn: 42 });
    });

    test("is where it is put with the signs shown, and in a field for reading", () => {
        expect(marked(at("‖# Titel", { mode: "source" }))).toBe("‖# Titel");
        expect(marked(at("‖# Titel", { mode: "read" }))).toBe("‖# Titel");
    });

    test.each([
        ["ArrowLeft", "a\n- ‖eins", "a‖\n- eins"],
        ["ArrowLeft", "- ‖eins", "- ‖eins"],
        ["ArrowRight", "a‖\n- eins", "a\n- ‖eins"],
        ["ArrowRight", "a‖\\\nb", "a\\\n‖b"],
        ["ArrowLeft", "a\\\n‖b", "a‖\\\nb"],
        ["ArrowLeft", "**ab**‖", "**a‖b**"],
        ["ArrowRight", "**ab‖** c", "**ab** ‖c"],
        ["ArrowLeft", "a \\*‖", "a ‖\\*"],
        ["ArrowLeft", "[Text](https://example.com/)‖", "[Tex‖t](https://example.com/)"],
        ["Home", "# Ti‖tel", "# ‖Titel"],
    ])("goes on by what is shown: %s in %j", (key, before, after) => {
        const view = at(before);
        press(view, key);
        expect(marked(view)).toBe(after);
    });
});

describe("a key next to signs", () => {
    test.each([
        ["Backspace", "**fett**‖", "**fet‖t**".replace("‖t", "‖")],
        ["Backspace", "***fett***‖", "***fet‖***"],
        ["Backspace", "[Text](https://example.com/)‖", "[Tex‖](https://example.com/)"],
        ["Backspace", "**a**‖", "‖"],
        ["Delete", "‖**fett**", "**‖ett**"],
        ["Delete", "ab‖\n- cd", "ab‖cd"],
        ["Delete", "ab‖\n## cd", "ab‖cd"],
        ["Delete", "ab‖\\\ncd", "ab‖cd"],
        ["Backspace", "> ‖Zitat", "‖Zitat"],
        ["Backspace", "##### ‖Titel", "‖Titel"],
        ["Backspace", "a\n\n> ‖Zitat", "a\n\n‖Zitat"],
        ["Backspace", "x\\*‖", "x‖"],
        ["Backspace", "‖**fett**", "‖**fett**"],
        ["Backspace", "`ab`‖", "`a‖`"],
    ])("%s deletes what is shown: %j becomes %j", (key, before, after) => {
        const view = at(before);
        press(view, key);
        expect(marked(view)).toBe(after);
    });

    test.each([
        ["Backspace", "eins **zwei drei**‖", "eins **zwei**‖ "],
        ["Delete", "‖**eins zwei** drei", "‖ **zwei** drei"],
    ])("with Ctrl, %s deletes the word that is shown: %j", (key, before, after) => {
        const view = at(before);
        press(view, key, { ctrlKey: true });
        expect(docOf(view)).toBe(after.replace("‖", ""));
    });

    test("types behind what a line starts with, also where nobody has put the caret yet", () => {
        for (const [text, after] of [
            ["# Titel", "# xTitel"],
            ["- [ ] eins", "- [ ] xeins"],
            ["> Zitat", "> xZitat"],
        ] as const) {
            const view = mount(text);
            type(view, "x");
            expect(docOf(view)).toBe(after);
        }
    });

    test.each([
        ["- ‖ab‖c", "x", "- xc"],
        ["‖- ab‖c", "x", "- xc"],
        ["‖## ab‖c", "", "## c"],
        ["ab‖c\n‖- de", "", "abde"],
        ["ab‖c\n- d‖e", "x", "abxe"],
        ["‖abc\n‖- de", "", "- de"],
        ["‖# Titel‖", "", ""],
        ["- ‖ab\n‖- cd", "", "- cd"],
    ])("a selection from %j replaced by %j is %j", (before, text, after) => {
        const view = at(before);
        if (text === "") {
            press(view, "Delete");
        } else {
            type(view, text);
        }
        expect(docOf(view)).toBe(after);
        undo(view);
        expect(docOf(view)).toBe(before.replace(/‖/g, ""));
    });

    test.each([
        ["-", "5 Grad", "-5 Grad"],
        ["#", "1", "#1"],
        ["*", "*fett**", "**fett**"],
        ["1", ". Mai", "1. Mai"],
    ])("leaves a sign that is written by hand in front of a blank alone: %s and %s", (sign, rest, after) => {
        const view = at("‖ ist da");
        type(view, sign);
        type(view, rest);
        expect(docOf(view)).toBe(`${after} ist da`);
    });

    test("does as it always did with the signs shown", () => {
        const view = at("**fett**‖", { mode: "source" });
        press(view, "Backspace");
        expect(docOf(view)).toBe("**fett*");
    });
});

test("whatever stands there, one key changes one character that is shown, and no other", () => {
    const PIECES = ["**ab**", "*cd*", "~~ef~~", "==gh==", "`ij`", "***kl***", "[mn](https://example.com/)", "\\*", "op", " ", "3 \\* 4", "**qr *st***", "ä"];
    const FRONT = ["", "", "", "# ", "- ", "> ", "1. ", "- [ ] "];
    let state = 25;
    const next = (below: number): number => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
    };
    let tried = 0;
    const failed: unknown[] = [];
    for (let round = 0; round < 1500; round++) {
        const line = Array.from({ length: 1 + next(4) }, () => PIECES[next(PIECES.length)] ?? "")
            .join(" ")
            .trim();
        const front = FRONT[next(FRONT.length)] ?? "";
        const doc = `${front}${line}`;
        const view = mount(doc);
        caretAt(view, next(doc.length + 1));
        if (isInside(view)) {
            continue;
        }
        const before = shown(view.state);
        const first = shown(at(`‖${doc}`).state).caret;
        const { text, caret } = before;
        const key = ["Backspace", "Delete", "ArrowLeft", "ArrowRight", "x"][next(5)] ?? "x";
        let expected: { text: string; caret: number };
        if (key === "x") {
            expected = { text: `${text.slice(0, caret)}x${text.slice(caret)}`, caret: caret + 1 };
        } else if (key === "Backspace") {
            if (caret === first && front !== "") {
                unmountAll();
                continue;
            }
            expected = caret === 0 ? before : { text: text.slice(0, caret - 1) + text.slice(caret), caret: caret - 1 };
        } else if (key === "Delete") {
            expected = { text: text.slice(0, caret) + text.slice(caret + 1), caret };
        } else {
            expected = { text, caret: key === "ArrowLeft" ? Math.max(first, caret - 1) : Math.min(text.length, caret + 1) };
        }
        if (front !== "" && expected.text.charAt(first) === " ") {
            // A blank a line starts with belongs to its sign.
            continue;
        }
        const from = marked(view);
        if (key === "x") {
            type(view, key);
        } else {
            press(view, key);
        }
        const now = shown(view.state);
        if (now.text !== expected.text || now.caret !== expected.caret) {
            failed.push({ from, key, after: marked(view), now, expected });
        }
        tried++;
        unmountAll();
    }
    expect(failed).toEqual([]);
    expect(tried).toBeGreaterThan(800);
});

test("in plain text every backslash is a character of its own", () => {
    const text = "\\\\server\\*x";
    const view = mount("", { content: { kind: "plain", text, reason: "limit" } });
    view.dispatch({ selection: { anchor: 2 } });
    press(view, "Backspace");
    expect(docOf(view)).toBe("\\server\\*x");
    view.dispatch({ selection: { anchor: view.state.doc.length - 1 } });
    press(view, "Backspace");
    expect(docOf(view)).toBe("\\server\\x");
});
