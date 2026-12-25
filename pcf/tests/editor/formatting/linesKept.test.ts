/** What a line is, and what it stays, when a key does something to it or to the line next to it. */
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH } from "../../../src/domain/plainText";
import { fieldReading } from "../../../src/editor/fieldState";
import { docOf, unmountAll } from "../support";
import { act, after, afterOne, fieldAt, marked, seen } from "./keys";

afterEach(unmountAll);

describe("a blank line in a quote", () => {
    test("shows nothing, and the caret is never in front of its sign", () => {
        for (const place of ["> a\n‖>\n> b", "> a\n>‖\n> b"]) {
            const view = fieldAt(place);
            expect(marked(view)).toBe("> a\n>‖\n> b");
            expect(seen(view)).toEqual(["a", "", "b"]);
        }
    });

    test.each([
        ["what is typed goes behind the sign", "> a\n>‖\n> b", "'x", "> a\n> x‖\n> b"],
        ["also with the caret put in front of it", "> a\n‖>\n> b", "'x", "> a\n> x‖\n> b"],
        ["Delete at the end of the line above takes it away", "> a‖\n>\n> b", "Delete", "> a‖\n> b"],
    ])("%s", (_what, before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test("is reached by the arrows", () => {
        expect(after("> a\n>\n> ‖b", "ArrowLeft")).toBe("> a\n>‖\n> b");
        expect(after("> a\n>\n> ‖b", "ArrowLeft", "ArrowLeft")).toBe("> a‖\n>\n> b");
    });

    test("is what Enter puts above a text, and nothing of it is seen", () => {
        const view = fieldAt("> ‖b");
        act(view, "Enter");
        expect(seen(view)).toEqual(["", "b"]);
    });
});

describe("a backslash that stands for a line break goes with it", () => {
    test.each([
        ["Milch\\\n‖Brot", "Enter", "Milch\n\n‖Brot"],
        ["Milch\\\nB‖", "Backspace", "Milch\n‖"],
        ["Milch\\\n‖B", "Delete", "Milch\n‖"],
        ["Milch\\\nBrot‖", "Ctrl+Backspace", "Milch\n‖"],
        ["Milch\\\n-‖Brot", "' ", "Milch\n- ‖Brot"],
        ["Milch\\\n‖Brot‖", "Delete", "Milch\n‖"],
        ["Milch\\\n‖Brot", "Backspace", "Milch‖Brot"],
    ])("%j and %s", (before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test("and one written by hand somewhere else stays", () => {
        expect(after("C:\\\\Daten‖\n\nB", "'x")).toBe("C:\\\\Datenx‖\n\nB");
        expect(after("Milch\\\nBrot‖", "'x")).toBe("Milch\\\nBrotx‖");
        const view = fieldAt("Milch\\\nB‖", { mode: "source" });
        act(view, "Backspace");
        expect(docOf(view)).toBe("Milch\\\n");
    });
});

test("a text that becomes too long for its formatting keeps every line break", () => {
    const start = `eins\\\nzwei **drei**\n${"x".repeat(MAX_TEXT_LENGTH - 24)}`;
    for (const key of ["'x", "§xy", "Enter"]) {
        const view = fieldAt(`${start}‖${"y".repeat(MAX_TEXT_LENGTH - start.length)}`);
        expect(view.state.doc).toHaveLength(MAX_TEXT_LENGTH);
        act(view, key);
        expect(view.state.field(fieldReading).kind).toBe("plain");
        expect(docOf(view).startsWith("eins\nzwei drei\n")).toBe(true);
        undo(view);
        expect(docOf(view).startsWith("eins\\\nzwei **drei**\n")).toBe(true);
    }
});

describe("no text becomes a heading by what happens below it", () => {
    test.each([
        ["an item loses its last letter", "Einkauf\n- M‖", "Backspace", "Einkauf\n\n- ‖"],
        ["an item loses its last word", "Einkauf\n- Milch‖", "Ctrl+Backspace", "Einkauf\n\n- ‖"],
        ["an item gets an empty one above", "Einkauf\n- ‖M", "Enter", "Einkauf\n\n- \n- ‖M"],
        ["an item below a numbered one", "1. a\n- b‖", "Backspace", "1. a\n\n- ‖"],
        ["in a quote", "> Einkauf\n> - M‖", "Backspace", "> Einkauf\n>\n> - ‖"],
        ["an item is begun by hand", "Text\n-‖", "' ", "Text\n\n- ‖"],
        ["the blank line in front of a rule is deleted", "a‖\n\n---", "Delete", "a‖\n***"],
        ["and from behind", "a\n‖\n---", "Backspace", "a‖\n***"],
        ["text is typed right above a rule", "a\n\n‖\n---\nb", "'x", "a\n\nx‖\n***\nb"],
        ["an item with a heading gets an empty one above", "- eins\n- # ‖T", "Enter", "- eins\n- \n- # ‖T"],
        ["and right below text", "Text\n- # ‖T", "Enter", "Text\n\n- \n- # ‖T"],
    ])("%s", (_what, before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test("an item among others is left as it is", () => {
        expect(after("- a\n- b‖", "Backspace")).toBe("- a\n- ‖");
        expect(after("- a\n  - b‖", "Backspace")).toBe("- a\n  - ‖");
    });

    test("a heading written with a line below it stays one", () => {
        expect(after("Titel‖\n---", "'x")).toBe("Titelx‖\n---");
        expect(after("Text\n-‖", "'-", "'-")).toBe("Text\n---‖");
    });

    test("in the source nothing is put in between", () => {
        const view = fieldAt("Einkauf\n- M‖", { mode: "source" });
        act(view, "Backspace");
        expect(docOf(view)).toBe("Einkauf\n- ");
    });

    test("a word that is written, made an item and deleted again", () => {
        expect(after("Einkauf‖", "Enter", "'M", "!list", "Backspace", "'x")).toBe("Einkauf\n\n- x‖");
    });
});

describe("whole lines", () => {
    test.each([
        ["# Titel\nText", "‖# Titel\n‖Text", "# N‖\nText"],
        ["- eins\n- zwei", "‖- eins\n‖- zwei", "- N‖\n- zwei"],
        ["two of three items", "‖- eins\n- zwei\n‖- drei", "- N‖\n- drei"],
    ])("typed over, as three clicks select them, leave the next one alone: %s", (_what, before, expected) => {
        expect(afterOne(before, "'N")).toBe(expected);
    });

    test("deleted go with their line break", () => {
        expect(afterOne("‖- eins\n‖- zwei", "Delete")).toBe("- ‖zwei");
    });
});

test("Backspace takes the box of an empty task in a quote off as a whole, whatever stands below", () => {
    expect(afterOne("> - [ ] ‖\ny", "Backspace")).toBe("> ‖\ny");
    expect(afterOne("> - [ ] ‖\n> y", "Backspace")).toBe("> ‖\n> y");
});

describe("Enter in code that is bold", () => {
    test.each([
        ["**`y‖ter`** **e** c", "**`y`**\n**`‖ter`** **e** c"],
        ["***`y‖ter`*** *e* c", "***`y`***\n***`‖ter`*** *e* c"],
        ["**`y`**\n**`‖ter`** x", "**`y`**\n\n**`‖ter`** x"],
    ])("leaves each line whole: %j", (before, expected) => {
        expect(afterOne(before, "Enter")).toBe(expected);
    });

    test("again and again, and with a button pressed in between", () => {
        expect(after("**`y‖ter`** x", "Enter", "Enter")).toBe("**`y`**\n\n**`‖ter`** x");
        expect(after("**`‖ter`** x", "!code", "Enter", "'y")).toBe("\n**y‖`ter`** x");
    });
});

test("ending a list in a quote with a formatting chosen writes no sign as text", () => {
    expect(after("> 1. ‖", "!code", "Enter")).toBe("> ‖");
    expect(after("> 1. ‖", "!code", "Enter", "'x")).toBe("> `x‖`");
});
