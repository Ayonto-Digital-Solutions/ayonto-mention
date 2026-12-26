/** What a line is, and what it stays, when a key does something to it or to the line next to it. */
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH } from "../../../src/domain/plainText";
import { fieldReading } from "../../../src/editor/fieldState";
import { withoutEmptyItem } from "../../../src/editor/formatting/enter";
import { insertRule } from "../../../src/editor/formatting/tools";
import { readAs } from "../../../src/editor/formatting/written";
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
});

describe("a backslash that stands for a line break goes with it", () => {
    test.each([
        ["Milch\\\n‖Brot", "Enter", "Milch\n\n‖Brot"],
        ["Milch\\\nB‖", "Backspace", "Milch\n‖"],
        ["Milch\\\n‖B", "Delete", "Milch\n‖"],
        ["Milch\\\nBrot‖", "Ctrl+Backspace", "Milch\n‖"],
        ["Milch\\\n-‖Brot", "' ", "Milch\n- ‖Brot"],
        ["Milch\\\n‖Brot‖", "Delete", "Milch\n‖"],
    ])("%j and %s", (before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test.each(["'x", "'!", "§x"])("and what is written over a line that has nothing else stands there: %s", (key) => {
        const view = fieldAt("a\\\n‖\\\n‖b");
        act(view, key);
        expect(marked(view)).toBe(`a\\\n${key.slice(1)}‖\nb`);
        undo(view);
        expect(docOf(view)).toBe("a\\\n\\\nb");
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

test("a rule that would make a text too long is refused, and no line break is taken to make room for it", () => {
    const start = `eins\\\nzwei\\\ndrei\\\n${"x".repeat(MAX_TEXT_LENGTH - 21)}`;
    const view = fieldAt(`${start}‖`);
    insertRule(view);
    expect(docOf(view)).toBe(start);
});

describe("Enter behind a backslash that ends a line", () => {
    test.each([
        ["C:\\Temp\\‖", "C:\\Temp\\\\\n‖"],
        ["- C:\\Temp\\‖", "- C:\\Temp\\\\\n- ‖"],
        ["- C:\\Temp\\ ‖x", "- C:\\Temp\\\\\n- ‖x"],
        ["> a\\‖", "> a\\\\\n> ‖"],
        ["a\\‖b", "a\\\\\n‖b"],
        ["a\\‖bc‖d", "a\\\\\n‖d"],
    ])("keeps it as a character: %j", (before, expected) => {
        expect(afterOne(before, "Enter")).toBe(expected);
    });

    test.each([
        ["one that is a character already", "a\\\\‖", "a\\\\\n‖"],
        ["one that is a line break", "a\\‖\nb", "a\n‖\\\nb"],
        ["one that is a line break, with the line below selected", "a\\‖\nb‖", "a\n‖"],
        ["in code", "`a\\‖` b", "`a\\`\n‖ b"],
        ["in a block of code", "```\na\\‖\n```", "```\na\\\n‖\n```"],
        ["in an address", "https://example.com/a\\‖", "https://example.com/a\\\n‖"],
    ])("adds none to %s", (_what, before, expected) => {
        expect(afterOne(before, "Enter")).toBe(expected);
    });

    test("it is seen on, and one key deletes it", () => {
        const view = fieldAt("C:‖");
        act(view, "'\\");
        act(view, "Enter");
        act(view, "'x");
        expect(seen(view)).toEqual(["C:\\", "x"]);
        ["Backspace", "Backspace", "Backspace"].forEach((key) => {
            act(view, key);
        });
        expect(marked(view)).toBe("C:‖");
    });

    test("the one that was added goes again where the line becomes code", () => {
        const view = fieldAt("`a\\‖");
        act(view, "Enter");
        expect(marked(view)).toBe("`a\\\\\n‖");
        act(view, "Backspace");
        act(view, "'`");
        expect(marked(view)).toBe("`a\\`‖");
        expect(seen(view)).toEqual(["a\\"]);
    });

    test("in the source nothing is added", () => {
        for (const [before, expected] of [
            ["a\\‖", "a\\\n"],
            ["- a\\‖", "- a\\\n- "],
        ] as const) {
            const view = fieldAt(before, { mode: "source" });
            act(view, "Enter");
            expect(docOf(view)).toBe(expected);
        }
    });
});

describe("formatting that goes on over two lines somewhere else in the text", () => {
    test.each(["edit", "source"] as const)("is not touched by Enter: %s", (mode) => {
        for (const start of ["abc‖", "abc‖ **x**", "**a‖b**"]) {
            const view = fieldAt(`${start}\n\nlang **eins\nzwei** ende\n\n**Punkt\nund** a [Preis\nliste](…)`, { mode });
            act(view, "Enter");
            expect(marked(view)).toContain("\n\nlang **eins\nzwei** ende\n\n**Punkt\nund** a [Preis\nliste](…)");
        }
    });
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

    test.each([
        ["Einkauf‖\n\n- ", "Einkauf‖\n", "Einkauf‖"],
        ["Einkauf\n‖\n- ", "Einkauf\n‖", "Einkauf\n‖"],
        ["**Einkauf‖**\n\n* ", "**Einkauf**‖\n", "**Einkauf**‖"],
        ["Einkauf‖\n\n1. \n2. b", "Einkauf‖\n\n1. b", "Einkauf‖\n1. b"],
        ["Einkauf‖\n\n- \n  - b", "Einkauf‖\n\n- b", "Einkauf‖\n- b"],
        ["> Einkauf‖\n>\n> - ", "> Einkauf‖\n> ", "> Einkauf‖"],
    ])("Delete in front of an empty item takes the item along, instead of doing nothing: %j", (before, once, twice) => {
        expect(after(before, "Delete")).toBe(once);
        expect(after(before, "Ctrl+Delete")).toBe(once);
        expect(after(before, "Delete", "Delete")).toBe(twice);
        const view = fieldAt(before);
        const start = docOf(view);
        act(view, "Delete");
        undo(view);
        expect(docOf(view)).toBe(start);
    });

    test("Delete takes the empty line and nothing else where the item has a text", () => {
        expect(after("Einkauf‖\n\n- a", "Delete")).toBe("Einkauf‖\n- a");
        expect(after("Einkauf‖\n\n\n- ", "Delete")).toBe("Einkauf‖\n\n- ");
        expect(withoutEmptyItem(readAs("Einkauf\n\n- a"), 7)).toBeNull();
        expect(withoutEmptyItem(readAs("Einkauf\n\n- "), 7)).not.toBeNull();
    });

    test("Delete at the end of the text does nothing, and nothing goes wrong", () => {
        const failed = jest.spyOn(console, "error").mockImplementation(() => undefined);
        expect(after("- \n\nEinkauf‖", "Delete")).toBe("- \n\nEinkauf‖");
        expect(failed).not.toHaveBeenCalled();
        failed.mockRestore();
    });

    test("a button takes the quote away from both", () => {
        expect(after("> Einkauf‖\n> - ", "!quote")).toBe("Einkauf‖\n\n- ");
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
        ["a heading and an empty line", "‖# Titel\n‖", "# N‖\n"],
    ])("typed over, as three clicks select them, leave the next one alone: %s", (_what, before, expected) => {
        expect(afterOne(before, "'N")).toBe(expected);
    });

    test.each([
        ["‖# Titel\nText\n‖", "N‖"],
        ["‖- a\n- ‖", "N‖"],
    ])("typed over leave nothing behind when that is all there is: %j", (before, expected) => {
        expect(afterOne(before, "'N")).toBe(expected);
    });
});

test("Backspace takes the box of an empty task in a quote off as a whole, whatever stands below", () => {
    expect(afterOne("> - [ ] ‖\ny", "Backspace")).toBe("> ‖\ny");
    expect(afterOne("> - [ ] ‖\n> y", "Backspace")).toBe("> ‖\n> y");
});

describe("Enter in code", () => {
    test.each([
        ["**`y‖ter`** **e** c", "**`y`**\n**`‖ter`** **e** c"],
        ["***`y‖ter`*** *e* c", "***`y`***\n***`‖ter`*** *e* c"],
        ["**`y`**\n**`‖ter`** x", "**`y`**\n\n**`‖ter`** x"],
    ])("leaves each line whole: %j", (before, expected) => {
        expect(afterOne(before, "Enter")).toBe(expected);
    });

    test("in front of code it goes in front of its sign, and what is typed then is code", () => {
        expect(after("> a `‖ter` b", "Enter")).toBe("> a \n> `‖ter` b");
        expect(after("> a `‖ter` b", "Enter", "'x")).toBe("> a \n> `x‖ter` b");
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
