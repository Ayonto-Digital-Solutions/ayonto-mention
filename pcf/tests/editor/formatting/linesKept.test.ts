/** What a line is, and what it stays, when a key does something to it or to the line next to it. */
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
