/**
 * What is typed stays the same when it becomes code, bold, italic or a link,
 * and when it is text again: no character goes, and none is added. That holds
 * for the keys after it as well, wherever in the field they are typed.
 *
 * The signs that make the formatting are the one exception. They are typed for
 * it, and nobody sees them any more.
 */
import { redo, undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";

import { toPlainText } from "../../../src/domain/plainText";
import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import { docOf, settle, unmountAll } from "../support";
import { act, after, fieldAt, marked, seen } from "./keys";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
    unmountAll();
});

interface Format {
    readonly open: string;
    readonly close: string;
    /** What cannot be in it, because it would end it or is no text there. */
    readonly without: RegExp;
    readonly button?: string;
    readonly address?: string;
}

const FORMATS: Readonly<Record<string, Format>> = {
    code: { open: "`", close: "`", without: /^ | $/, button: "!code" },
    "code with two signs": { open: "``", close: "``", without: /^ | $/, button: "!code" },
    bold: { open: "**", close: "**", without: /^\W|\W$|[*_]/, button: "!bold" },
    "bold with underscores": { open: "__", close: "__", without: /^\W|\W$|[*_]/, button: "!bold" },
    italic: { open: "*", close: "*", without: /^\W|\W$|[*_]/, button: "!italic" },
    "italic with an underscore": { open: "_", close: "_", without: /^\W|\W$|[*_]/, button: "!italic" },
    crossed: { open: "~~", close: "~~", without: /^\W|\W$/ },
    highlighted: { open: "==", close: "==", without: /^\W|\W$|=/ },
    // Brackets in it are its own only where nothing is in them. Others would be a link themselves.
    link: { open: "[", close: "](https://example.com/x)", without: /^ | $|\[x\]|\\\[|\]\[/, address: " (https://example.com/x)" },
};

const PIECES = ["\\", "\\\\", "D:\\Temp", "\\\\srv\\a", "&amp;", "&lt;", "#", "[ ]", "[x]", "*", "a*b", "_", "a", "b", " ", " ", ".", "\\.", "-", "\\[", "\\*", "="];

/** Formatting of its own in the middle, a link, and a backslash that is to make a character of a sign. */
const MEANT = /\*.*\*|_.*_|=.*=|\]\(|(?:^|[\s([<|])[*_~=]*\\[*_~=`]/;

function randomWords(random: () => number, { without }: Format): string {
    for (;;) {
        const words = Array.from({ length: 1 + Math.floor(random() * 6) }, () => PIECES[Math.floor(random() * PIECES.length)] ?? "").join("");
        if (!without.test(words) && !MEANT.test(words)) {
            return words;
        }
    }
}

/** A text with the characters that the plain text, and a button that makes text of code, write in place of a few others. */
function asTyped(text: string): string {
    return text.replace(/‹/g, "<").replace(/›/g, ">").replace(/＆/g, "&").replace(/ +/g, " ");
}

/** A field with three lines. Words are typed into the one in the middle. */
class Field {
    public readonly view = fieldAt("eins\n\nx ‖ y\n\ndrei");
    private front = "";
    private end = "";

    public key(step: string): void {
        // Whatever is typed within half a second is taken back together.
        jest.advanceTimersByTime(1000);
        act(this.view, step);
    }

    public again(step: (view: EditorView) => boolean, times = 1): void {
        for (let count = 0; count < times; count++) {
            step(this.view);
            settle(this.view);
        }
    }

    public expect(words: string, plain: string, when: string): void {
        const lines = (middle: string): string => [`${this.front}eins`, "", `x ${middle} y`, "", `drei${this.end}`].join("\n").replace(/ +/g, " ");
        const got = { seen: asTyped(seen(this.view).join("\n")), plain: asTyped(toPlainText(docOf(this.view))) };
        expect({ when, text: marked(this.view), ...got }).toEqual({ when, text: marked(this.view), seen: lines(words), plain: lines(plain) });
    }

    /** Three more keys, in front of all that or behind it. */
    public typeElsewhere(isInFront: boolean, words: string, plain: string, when: string): void {
        this.view.dispatch({ selection: { anchor: isInFront ? 0 : this.view.state.doc.length } });
        settle(this.view);
        const before = this.front;
        let typed = "";
        for (const character of "a\\b") {
            this.key(`'${character}`);
            typed += character;
            [this.front, this.end] = isInFront ? [typed + before, this.end] : [this.front, this.end + character];
            this.expect(words, plain, `${when}, then ${typed} elsewhere`);
        }
    }

    public forgetElsewhere(): void {
        [this.front, this.end] = ["", ""];
    }

    public selectWords(): void {
        const line = this.view.state.doc.line(3);
        this.view.dispatch({ selection: { anchor: line.from + 2, head: line.to - 2 } });
        settle(this.view);
    }
}

test.each(Object.entries(FORMATS))("no character goes and none is added in what becomes %s", (_name, format) => {
    const { open, close, button, address = "" } = format;
    for (let seed = 1; seed <= 40; seed++) {
        const random = seededRandom(seed);
        const words = randomWords(random, format);
        const plain = words + address;
        const isInFront = random() < 0.5;
        const typeAll = (): { readonly field: Field; readonly before: string } => {
            const field = new Field();
            for (const character of open + words + close.slice(0, -1)) {
                field.key(`'${character}`);
            }
            const before = docOf(field.view);
            field.key(`'${close.slice(-1)}`);
            field.expect(words, plain, `seed ${String(seed)}`);
            return { field, before };
        };

        const undone = typeAll();
        undone.field.again(undo);
        expect(docOf(undone.field.view)).toBe(undone.before);
        undone.field.again(redo);
        undone.field.typeElsewhere(isInFront, words, plain, "done again");
        undone.field.again(undo, 3);
        undone.field.forgetElsewhere();
        undone.field.expect(words, plain, "without what was typed elsewhere");
        undone.field.again(undo);
        expect(docOf(undone.field.view)).toBe(undone.before);

        if (address === "") {
            const deleted = typeAll();
            deleted.field.key("Backspace");
            expect(docOf(deleted.field.view)).toBe(deleted.before);
            if (close.length === 1) {
                deleted.field.typeElsewhere(isInFront, open + words, open + words, "text again");
            }
        }
        if (button !== undefined) {
            const { field } = typeAll();
            for (const when of ["taken off", "put on", "taken off again"]) {
                field.selectWords();
                field.key(button);
                field.expect(words, words, when);
                field.typeElsewhere(isInFront, words, words, when);
            }
        }
        unmountAll();
    }
}, LOOP_TIMEOUT_MS);

describe("code that was typed keeps its backslashes", () => {
    test.each([
        ["a folder of a server", "'`\\\\srv\\a`", "x `\\\\srv\\a` z‖ y"],
        ["a text with two of them each time", "'`\"D:\\\\Temp\\\\neu\"`", 'x `"D:\\\\Temp\\\\neu"` z‖ y'],
        ["four in a row", "'`\\\\\\\\`", "x `\\\\\\\\` z‖ y"],
        ["signs with one in front", "'`^\\[a\\]\\*\\_\\#$`", "x `^\\[a\\]\\*\\_\\#$` z‖ y"],
    ])("%s", (_what, typed, expected) => {
        expect(after("x ‖ y", typed, "' z")).toBe(expected);
    });

    test("wherever the next key is", () => {
        expect(after("x ‖", "'`\\\\srv\\a`", "Enter", "'b", "'c")).toBe("x `\\\\srv\\a`\nbc‖");
        expect(after("‖x", "'`\\\\a`", "Ctrl+Home", "'b", "'c")).toBe("bc‖`\\\\a`x");
        expect(after("x ‖ y", "§\\\\srv\\a", "!undo", "§\\\\srv\\a", "'` ")).toBe("x \\\\\\\\srv\\\\a` ‖ y");
    });
});

test("code that a pasted sign ends shows the backslashes that were typed in it", () => {
    expect(after("x ‖ y", "'`\\\\srv\\a", "§`", "' z")).toBe("x `\\\\srv\\a` z‖ y");
});

describe("code in front of other code changes nothing between the two", () => {
    test("in what was there", () => {
        expect(after("‖ und \\\\srv mit `b` da", "'`x`")).toBe("`x`‖ und \\\\srv mit `b` da");
    });

    test("in what was typed there", () => {
        expect(after("‖ mit `b` da", "'\\\\srv", "Ctrl+Home", "'`x`")).toBe("`x`‖\\\\\\\\srv mit `b` da");
    });
});

describe("Backspace right behind a key takes back all that the key did", () => {
    test.each([
        ["the name of a character", "a ‖", "'&amp;", "a &amp‖"],
        ["two hyphens below a text", "Text\n‖", "'--", "Text\n-‖"],
        ["three of them", "Text\n‖", "'---", "Text\n\\--‖"],
        ["an asterisk with a backslash in front", "a ‖", "'\\*", "a \\\\‖"],
        ["a backslash behind another one", "D:\\‖Temp", "'\\", "D:\\‖Temp"],
        ["a letter below a line that ends with a backslash", "D:\\\n‖", "'a", "D:\\\n‖"],
        ["both signs of bold text", "x ‖ y", "'__ab__", "x __ab_‖ y"],
    ])("%s", (_what, start, typed, expected) => {
        expect(after(start, typed, "Backspace")).toBe(expected);
    });
});

test("the name of a character in an address gets no backslash, which would be part of the address", () => {
    expect(after("a ‖", "'https://example.com/?a=1&amp;b=2 x")).toBe("a https://example.com/?a=1&amp;b=2 x‖");
    expect(after("a ‖", "'https://example.com/?a=1&amp;")).toBe("a https://example.com/?a=1&amp;‖");
});
