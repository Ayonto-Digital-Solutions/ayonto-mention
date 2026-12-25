/**
 * Characters that are typed into formatted text and look like signs of it: the
 * asterisk of "Kolleg*innen" in bold text, a backslash at the end of it. What
 * a reader sees is what was typed, in the order it was typed in.
 */
import type { EditorView } from "@codemirror/view";
import { deleteCharBackward, undo } from "@codemirror/commands";

import { toPlainText } from "../../../src/domain/plainText";
import type { InlineKind } from "../../../src/editor/formatting/inline";
import { toggleInline, toolsOf } from "../../../src/editor/formatting/tools";
import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import type { SetupOverrides } from "../support";
import { caretAt, docOf, mount, press, unmountAll } from "../support";

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

function at(marked: string, setup: SetupOverrides = {}): EditorView {
    const view = mount(marked.replace("‖", ""), setup);
    caretAt(view, marked.indexOf("‖"));
    return view;
}

function marked(view: EditorView): string {
    const { head } = view.state.selection.main;
    return `${docOf(view).slice(0, head)}‖${docOf(view).slice(head)}`;
}

function write(view: EditorView, text: string, userEvent = "input.type"): void {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent });
}

function type(view: EditorView, text: string): void {
    Array.from(text).forEach((char) => {
        write(view, char);
    });
}

const plain = (view: EditorView): string => toPlainText(docOf(view));

describe("a sign typed into text that is formatted with it", () => {
    test.each<[InlineKind, string]>([
        ["strong", "Liebe Kolleg*innen"],
        ["strong", "Kolleg*innen und Freund*innen, bitte"],
        ["strong", "Maß 3*4 = 12"],
        ["strong", "Preis* und (a)* b"],
        ["strong", "C:\\"],
        ["strong", "C:\\ und D:\\x"],
        ["strong", "3 * 4"],
        ["strong", "eins – zwei"],
        ["emphasis", "3*4*5"],
        ["emphasis", "Liebe Kolleg*innen"],
        ["emphasis", "snake_case_name"],
        ["strikethrough", "a~~b~c"],
        ["strikethrough", "Kolleg*innen"],
        ["highlight", "a==b"],
        ["highlight", "x=5"],
        ["highlight", "x="],
        ["highlight", "x== y"],
        ["highlight", "a = b"],
        ["code", "a`b"],
        ["code", "a``b`"],
        ["code", "a\\b*c*\\"],
    ])("%s: %s", (kind, text) => {
        const view = at("‖");
        toggleInline(kind)(view);
        type(view, text);
        // Code that ends in a backtick has a blank between it and the signs.
        expect(kind === "code" ? plain(view).trim() : plain(view)).toBe(text);
        expect([...toolsOf(view.state).inline]).toEqual([kind]);
        view.dispatch({ selection: { anchor: 0, head: docOf(view).length } });
        expect([...toolsOf(view.state).inline]).toEqual([kind]);
    });

    test.each([
        ["in the middle of bold text", "**Liebe ‖ alle**", "Kolleg*innen", "Liebe Kolleg*innen alle"],
        ["in bold and italic text", "***wort‖***", "*x", "wort*x"],
        ["in bold text around italic text", "**a *b‖* c**", "*x", "a b*x c"],
        ["in code", "`a‖c`", "`b", "a`bc"],
    ])("%s", (_name, before, text, expected) => {
        const view = at(before);
        type(view, text);
        expect(plain(view)).toBe(expected);
    });

    test.each([
        ["in front of a letter it stands behind the formatted text", "*ab‖*c", "*", "*ab*\\*‖c"],
        ["so does an equals sign", "==ab‖==c", "=", "==ab==\\=‖c"],
        ["at the start of a word it is one until something ends it", "**fett ‖mehr**", "*", "**fett \\*‖mehr**"],
    ])("%s", (_name, before, text, after) => {
        const view = at(before);
        type(view, text);
        expect(marked(view)).toBe(after);
    });

    test.each([
        ["**Kolleg‖**", "*", "**Kolleg‖**"],
        ["==x‖==", "=", "==x‖=="],
        ["**C:‖**", "\\", "**C:‖**"],
    ])("goes with one Backspace: %s and %s", (before, text, after) => {
        const view = at(before);
        type(view, text);
        press(view, "Backspace");
        expect(marked(view)).toBe(after);
    });

    test("is taken back with one step", () => {
        const view = at("**Kolleg‖**");
        type(view, "*");
        expect(plain(view)).toBe("Kolleg*");
        undo(view);
        expect(docOf(view)).toBe("**Kolleg**");
    });

    test("leaves text alone that somebody else wrote without a backslash", () => {
        const view = at("**Liebe Kolleg*‖**");
        type(view, "innen");
        expect(marked(view)).toBe("**Liebe Kolleg*innen‖**");
    });

    test.each([
        ["behind a blank", "**fett ‖ mehr**", "*kursiv*", "**fett *kursiv*‖ mehr**"],
        ["behind a bracket", "**fett (‖) mehr**", "*kursiv*", "**fett (*kursiv*‖) mehr**"],
        ["with two signs in italic text", "*a ‖ c*", "**b**", "*a **b**‖ c*"],
    ])("opens and closes formatting written by hand %s", (_name, before, text, after) => {
        const view = at(before);
        type(view, text);
        expect(marked(view)).toBe(after);
    });

    test.each([
        ["Kolleg*innen und Freund*innen", "Kolleg*innen und Freund\\*innen"],
        ["2*3*4 cm", "2*3\\*4 cm"],
        ["a**b**c", "a**b*\\*c"],
        ["x==1 und y==2", "x==1 und y=\\=2"],
        ["*kursiv* und Kolleg*innen, **fett**", "*kursiv* und Kolleg*innen, **fett**"],
        ["Preis* und Menge*", "Preis* und Menge*"],
    ])("in the middle of words it is one where nothing is formatted: %s", (text, written) => {
        const view = at("‖");
        type(view, text);
        expect(docOf(view)).toBe(written);
        expect(plain(view)).toBe(text.replace("*kursiv*", "kursiv").replace("**fett**", "fett"));
    });

    test("is one in front of another one in the middle of a word", () => {
        const view = at("Kolleg‖innen und Freund*innen");
        type(view, "*");
        expect(marked(view)).toBe("Kolleg\\*‖innen und Freund*innen");
    });

    test("is a sign in the source", () => {
        const view = at("**fett‖**", { mode: "source" });
        type(view, "*");
        expect(marked(view)).toBe("**fett*‖**");
    });
});

test(
    "whatever is typed after a button was pressed, a reader sees just that",
    () => {
        const KINDS: readonly InlineKind[] = ["strong", "emphasis", "strikethrough", "highlight"];
        const PIECES = ["a", "ä", "bc", "b*c", "3*4*5", "x*", "a=b", "a==b", "a~~b", "C:\\", " ", " ", " ", ",", ".", "!", "(x)", "– ", "* ", "\na"];
        for (let seed = 1; seed <= 400; seed++) {
            const next = seededRandom(seed);
            const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
            const kind = pick(KINDS);
            const text = `a${Array.from({ length: 12 }, () => pick(PIECES)).join("")}`;
            const view = at("‖");
            toggleInline(kind)(view);
            for (const char of Array.from(text)) {
                if (char === "\n") {
                    press(view, "Enter");
                } else {
                    write(view, char);
                }
            }
            const lines = (shown: string): string[] => shown.split("\n").map((line) => line.trimEnd());
            expect({ seed, kind, text: lines(plain(view)) }).toEqual({ seed, kind, text: lines(text) });
            unmountAll();
        }
    },
    LOOP_TIMEOUT_MS,
);

describe("a formatting that was chosen", () => {
    test.each([
        ["(x) y", "wort(x) y", "wort(**x) y**"],
        ["-teil", "wort-teil", "wort-**teil**"],
        ["... und", "wort... und", "wort... **und**"],
    ])("waits behind a word until there is something to format: %s", (text, shown, written) => {
        const view = at("wort‖");
        toggleInline("strong")(view);
        type(view, text);
        expect(plain(view)).toBe(shown);
        expect(docOf(view)).toBe(written);
    });

    test("is still chosen while it waits", () => {
        const view = at("wort‖");
        toggleInline("strong")(view);
        type(view, "(");
        expect(marked(view)).toBe("wort(‖");
        expect([...toolsOf(view.state).inline]).toEqual(["strong"]);
        toggleInline("strong")(view);
        type(view, "x");
        expect(marked(view)).toBe("wort(x‖");
    });
});

describe("a line break in formatted text", () => {
    test.each([
        ["a list", "- **ab‖**", "- **ab**\n- **x‖**"],
        ["a list with asterisks", "* **ab‖**", "* **ab**\n* **x‖**"],
        ["a task", "- [ ] **ab‖**", "- [ ] **ab**\n- [ ] **x‖**"],
        ["a quote", "> **ab‖**", "> **ab**\n> **x‖**"],
        ["a list, in the middle", "* **ab‖cd**", "* **ab**\n* **x‖cd**"],
        ["a task, in the middle", "1. [ ] **ab‖cd**", "1. [ ] **ab**\n2. [ ] **x‖cd**"],
    ])("goes on with the formatting in %s", (_name, before, after) => {
        const view = at(before);
        press(view, "Enter");
        type(view, "x");
        expect(marked(view)).toBe(after);
    });

    test.each([
        ["**ab‖cd**", "**ab**\n**‖cd**"],
        ["***ab‖cd***", "***ab***\n***‖cd***"],
        ["- **ab‖cd**", "- **ab**\n- **‖cd**"],
    ])("and Backspace behind it take each other back: %s", (before, between) => {
        const view = at(before);
        press(view, "Enter");
        expect(marked(view)).toBe(between);
        press(view, "Backspace");
        if (before.startsWith("-")) {
            // As without the formatting: the sign of the item goes first.
            expect(docOf(view)).toBe("- **ab**\n\n**cd**");
        } else {
            expect(plain(view)).toBe("abcd");
            view.dispatch({ selection: { anchor: 0, head: docOf(view).length } });
            expect(toolsOf(view.state).inline.size).toBe(before.startsWith("***") ? 2 : 1);
        }
    });

    test.each([
        ["## **‖fett**", "**‖fett**"],
        ["- **‖fett**", "**‖fett**"],
        ["**‖fett**", "‖fett"],
        ["a **‖fett**", "a ‖fett"],
    ])("Backspace in front of the first letter of %s", (before, after) => {
        const view = at(before);
        press(view, "Backspace");
        expect(marked(view)).toBe(after);
    });
});

describe("what an input method writes into formatted text", () => {
    /** One composition: what it writes step by step, and its end. */
    function compose(view: EditorView, steps: readonly string[]): void {
        const { head } = view.state.selection.main;
        let to = head;
        steps.forEach((step) => {
            view.dispatch({
                changes: { from: head, to, insert: step },
                selection: { anchor: head + step.length },
                userEvent: "input.type.compose",
            });
            to = head + step.length;
        });
        view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        jest.advanceTimersByTime(100);
    }

    beforeEach(() => {
        jest.useFakeTimers();
    });

    test.each([
        ["a blank at the end of bold text", "**wort‖**", ["s", "s "], "**worts** ‖"],
        ["a letter in front of a bracket in bold text", "‖**(a)** b", ["´", "é"], "é‖(**a**) b"],
        ["a word in bold text", "**wort‖**", ["e", "er"], "**worter‖**"],
        ["a word in plain text", "wort‖", ["e", "er"], "worter‖"],
    ])("%s", (_name, before, steps, after) => {
        const view = at(before);
        compose(view, steps);
        expect(marked(view)).toBe(after);
    });

    test("goes on in bold behind that blank", () => {
        const view = at("**wort‖**");
        compose(view, ["s", "s "]);
        compose(view, ["n", "neu"]);
        expect(marked(view)).toBe("**worts neu‖**");
    });

    test("signs written by hand stay as they are", () => {
        const view = at("‖");
        compose(view, ["*", "**a", "**a "]);
        expect(marked(view)).toBe("**a ‖");
    });
});

describe("formatting that stands wall to wall with what is changed", () => {
    test("two buttons pressed in front of bold text that starts with a quotation mark", () => {
        const view = at("‖**„Zitat“** und");
        toggleInline("highlight")(view);
        toggleInline("code")(view);
        type(view, "b");
        expect(plain(view)).toBe("b„Zitat“ und");
    });

    test("a sign deleted next to highlighted text that ends in bold", () => {
        const view = at("==€! **ä**==*e*‖");
        deleteCharBackward(view);
        expect(plain(view)).toBe("€! äe");
    });
});
