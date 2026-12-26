/**
 * What is typed is there: no character ever goes, whatever it means in Markdown
 * and whatever stands around it. A person sees it from the moment it is typed,
 * and the plain text of the field has it.
 *
 * What is typed to format something is the one exception. Everything that
 * counts as that is named one by one below.
 */
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH, toPlainText } from "../../../src/domain/plainText";
import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import { docOf, mount, settle, unmountAll } from "../support";
import { act, after, afterOne, fieldAt, marked, seen } from "./keys";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
    unmountAll();
});

const PLACES: Readonly<Record<string, string>> = {
    "the first line": "x‖",
    "the last line": "eins ‖",
    "a line above text": "eins ‖\nzwei",
    "a line above a link": "eins ‖\n[ab](…) y",
    "a line above bold text": "eins‖\n**ab** y",
    "a line between two breaks": "eins\\\ndrei ‖\\\nzwei",
    "a line above an empty one": "eins ‖\n\nzwei",
    "a line below text": "eins\nx‖",
    "the middle of a word": "eins‖zwei",
    "in front of a full stop": "eins ‖. zwei",
    "a quote": "> eins ‖\n> zwei",
    "a list": "- eins ‖\n- zwei",
    "an item of two lines": "- eins ‖\n  zwei",
    "a task": "- [ ] eins ‖\n- [ ] zwei",
    "a heading": "# eins ‖\nzwei",
    "a table": "| a | b |\n| - | - |\n| c ‖ | d |",
    "bold text": "x **ab‖** y",
    "the start of a bold word": "x **‖ab** y",
    "in front of bold text": "x ‖**ab** y",
    "behind bold text": "x **ab** ‖y",
    "highlighted text": "x ==a‖b== y",
    "the text of a link": "x [a‖b](…) y",
    "in front of a link": "x ‖ [ab](…) y",
    "behind a link": "x [ab](…)‖ y",
    "in front of an image": "x ‖ ![ab](https://example.com/b.png) y",
    "behind an image": "x ![ab](https://example.com/b.png)‖ y",
    "in front of a mention": "x ‖ [@Dana Winter](https://example.com/dana) y",
    "behind a mention": "x [@Dana Winter](https://example.com/dana)‖ y",
    "between two backslashes": "a\\\\‖\\\\b",
    "in front of an asterisk": "a ‖\\*b",
};

/** Signs that format something only together with another one like them. There is at most one of them in what is typed. */
const PAIRED = ["*", "_", "~", "=", "`"];
const OTHERS = ["\\", "\\", "\\", "[", "]", "(", ")", "<", ">", "#", "-", "+", ".", "!", "|", "&", "@", ":", "/", ";"];
const LETTERS = ["a", "b", "D", "1", " ", " ", "amp"];

/** What somebody types to format something: a link, an address, an asterisk that is to be one. */
const MEANT = /\]\(|<[^<>\s]*[@:][^<>\s]*>|(?:^|[\s([<|])\\[*_~=`]/;

function randomTyping(random: () => number): string {
    const pick = (from: readonly string[]): string => from[Math.floor(random() * from.length)] ?? "";
    for (;;) {
        const parts = Array.from({ length: 1 + Math.floor(random() * 7) }, () => pick(random() < 0.6 ? OTHERS : LETTERS));
        if (random() < 0.5) {
            parts.splice(Math.floor(random() * (parts.length + 1)), 0, pick(PAIRED));
        }
        if (!MEANT.test(parts.join(""))) {
            return parts.join("");
        }
    }
}

const HERE = "ω";

/** The plain text, with the characters it writes in place of a few others. It has headings in capital letters. */
function plainOf(text: string): string {
    return toPlainText(text).toLowerCase().replace(/‹/g, "<").replace(/›/g, ">").replace(/＆/g, "&");
}

/** What there is to see and to read with a text typed at a place. */
function expected(place: string): (text: string) => { readonly seen: readonly string[]; readonly plain: string } {
    const view = fieldAt(place.replace("‖", `${HERE}‖`));
    const [lines, plain] = [seen(view), plainOf(docOf(view))];
    return (text) => ({ seen: lines.map((line) => line.replace(HERE, () => text)), plain: plain.replace(HERE, () => text.toLowerCase()) });
}

const trimmed = (text: string): string => text.replace(/[ \t]+/g, " ").replace(/ $/gm, "");

const WAYS = ["typed", "pasted", "typed, taken back and typed again"] as const;

test.each(Object.entries(PLACES))("no character is lost in %s", (name, place) => {
    const wanted = expected(place);
    const isTable = name === "a table";
    for (let seed = 1; seed <= 60; seed++) {
        const random = seededRandom(seed);
        const text = randomTyping(random);
        if (isTable && text.includes("|")) {
            continue;
        }
        for (const way of WAYS) {
            const view = fieldAt(place);
            const check = (typed: string): void => {
                const want = wanted(typed);
                const got = { seen: seen(view), plain: plainOf(docOf(view)) };
                expect({ seed, way, typed, text: marked(view), seen: got.seen.map(trimmed), plain: isTable ? "" : trimmed(got.plain) }).toEqual({
                    seed,
                    way,
                    typed,
                    text: marked(view),
                    seen: want.seen.map(trimmed),
                    plain: isTable ? "" : trimmed(want.plain),
                });
            };
            if (way === "pasted") {
                act(view, `§${text}`);
                check(text);
                continue;
            }
            let typed = "";
            for (const character of text) {
                // Whatever is typed within half a second is taken back together.
                jest.advanceTimersByTime(1000);
                act(view, `'${character}`);
                check(typed + character);
                if (way !== "typed" && random() < 0.4) {
                    if (random() < 0.5) {
                        act(view, "Backspace");
                    } else {
                        undo(view);
                    }
                    check(typed);
                    jest.advanceTimersByTime(1000);
                    act(view, `'${character}`);
                }
                typed += character;
            }
            check(typed);
        }
        unmountAll();
    }
}, LOOP_TIMEOUT_MS);

/** What the plain text of a field is after some keys. */
function plainAfter(start: string, ...steps: readonly string[]): string {
    const view = fieldAt(start);
    steps.forEach((step) => {
        act(view, step);
    });
    return toPlainText(docOf(view));
}

describe("what is typed to format something is no character", () => {
    test.each([
        ["the hyphen of a list", "‖", "'- a", "• a"],
        ["the plus sign of one", "‖", "'+ a", "• a"],
        ["the asterisk of one", "‖", "'* a", "• a"],
        ["the number of an item", "‖", "'1. a", "1. a"],
        ["the hyphen of a list below a text", "eins\n‖", "'- a", "eins\n\n• a"],
        ["the box of a task", "- ‖", "'[ ] a", "☐ a"],
        ["the sign of a quote", "‖", "'> a", "│ a"],
        ["the sign of a heading", "‖", "'# a", "A"],
        ["a line across the page", "‖", "'---", "───"],
        ["three hyphens below a text, which make a heading of it", "eins\n‖", "'---", "eins"],
        ["three equals signs below a text", "eins\n‖", "'===", "EINS"],
        ["two signs around a word", "a ‖", "'**b**", "a b"],
        ["a fence around code", "‖", "'```", ""],
        ["the brackets of a link", "a ‖", "'[b](https://example.com/)", "a b (https://example.com/)"],
        ["the brackets of an address", "a ‖", "'<https://example.com/>", "a https://example.com/"],
        ["the name of a footnote", "‖", "'[^1]: a", "[1] a"],
        ["a backslash that makes a character of the sign behind it", "a ‖\nb", "'\\*b", "a *b\nb"],
        ["a bar in a table", "| a | b |\n| - | - |\n| c ‖ | d |", "'|", "a\tb\nc\t\td"],
    ])("%s", (_what, place, step, expected) => {
        expect(plainAfter(place, step)).toBe(expected);
    });
});

describe("a backslash is a character from the moment it is typed", () => {
    const FOLDERS = ["D:\\Temp", "D:\\Temp\\", "D:\\Temp\\neu", "\\\\srv\\a", "D:\\_x", "D:\\.git", "D:\\#1", "D:\\*.*"];

    test.each([
        ["above a text", "x ‖\nzwei", (folder: string): string => `x ${folder}\nzwei`],
        ["on the last line", "x ‖", (folder: string): string => `x ${folder}`],
        ["in a quote", "> x ‖\n> zwei", (folder: string): string => `│ x ${folder}\n│ zwei`],
        ["in an item", "- x ‖\n  zwei", (folder: string): string => `• x ${folder}\n  zwei`],
    ])("a folder %s", (_where, place, expected) => {
        for (const folder of FOLDERS) {
            expect(plainAfter(place, `'${folder}`)).toBe(expected(folder));
            expect(plainAfter(place, `§${folder}`)).toBe(expected(folder));
        }
    });

    test("the line below stays below, and one key takes it back", () => {
        const view = fieldAt("x‖\nzwei");
        act(view, "'\\");
        expect(seen(view)).toEqual(["x\\", "zwei"]);
        act(view, "Backspace");
        expect(marked(view)).toBe("x‖\nzwei");
        expect(afterOne("x‖\nzwei", "'\\")).toBe("x\\\\‖\nzwei");
        expect(afterOne("x‖\nzwei", "§\\a\\")).toBe("x\\\\a\\\\‖\nzwei");
    });

    test("and so it does behind Enter", () => {
        expect(plainAfter("x‖zwei", "'\\", "Enter", "'a")).toBe("x\\\nazwei");
    });

    test("one that broke the line does that still, whatever is typed in front of it", () => {
        expect(after("x‖\\\nzwei", "'a")).toBe("xa‖\\\nzwei");
        expect(after("x‖\\\nzwei", "'\\")).toBe("x\\\\‖\\\nzwei");
    });

    describe("an input method writes it as one, too", () => {
        /** Written with an input method, in one piece or a piece for each character. */
        function composed(place: string, pieces: Iterable<string>, mode: "edit" | "source" = "edit"): string {
            const view = fieldAt(place, { mode });
            for (const piece of pieces) {
                const { head } = view.state.selection.main;
                view.dispatch({ changes: { from: head, insert: piece }, selection: { anchor: head + piece.length }, userEvent: "input.type.compose" });
                view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
                jest.advanceTimersByTime(100);
                settle(view);
            }
            return marked(view);
        }

        test.each([
            ["at the end of a line", "a ‖\nb", "\\", "a \\\\‖\nb"],
            ["at the end of the text of a link", "[ab‖](https://example.com/b)", "D:\\", "[abD:\\\\‖](https://example.com/b)"],
            ["with a bracket behind it there", "[ab‖](https://example.com/b)", "\\]", "[ab\\\\\\]‖](https://example.com/b)"],
            ["with signs behind it", "a ‖", "D:\\*.*", "a D:\\\\\\*.*‖"],
            ["two in code", "a ‖", "`\\\\srv`", "a `\\\\srv`‖"],
        ])("%s", (_where, place, text, expected) => {
            expect(composed(place, [text])).toBe(expected);
            expect(composed(place, text)).toBe(expected);
        });

        test("but not in the source", () => {
            expect(composed("a ‖", ["D:\\Temp\\"], "source")).toBe("a D:\\Temp\\‖");
        });

        test("nor into code that was chosen", () => {
            const view = fieldAt("a ‖ b");
            act(view, "!code");
            view.dispatch({ changes: { from: 2, insert: "D:\\x" }, selection: { anchor: 6 }, userEvent: "input.type.compose" });
            view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
            jest.advanceTimersByTime(100);
            expect(marked(view)).toBe("a `D:\\x‖` b");
        });
    });

    test("one there is no room for as a character does not make plain text of the field", () => {
        const start = `**a** ${"x ".repeat(MAX_TEXT_LENGTH)}`.slice(0, MAX_TEXT_LENGTH - 1);
        for (const step of ["'\\", "§\\"]) {
            const view = mount(start);
            view.dispatch({ selection: { anchor: start.length } });
            act(view, step);
            expect(docOf(view).slice(start.length)).toBe("\\");
            unmountAll();
        }
    });

    test("in the source, in code and in a table it is what was typed", () => {
        const view = fieldAt("x‖\nzwei", { mode: "source" });
        act(view, "'\\");
        expect(marked(view)).toBe("x\\‖\nzwei");
        expect(after("`a‖` b", "'\\")).toBe("`a\\‖` b");
        expect(after("```\na‖\nb\n```", "'\\")).toBe("```\na\\‖\nb\n```");
        expect(after("a ‖\nb", "!code", "'\\")).toBe("a `\\‖`\nb");
        expect(after("a ‖\nb", "!code", "§\\x")).toBe("a `\\x‖`\nb");
        expect(after("| a |\n| - |\n| c ‖|", "'\\ ")).toBe("| a |\n| - |\n| c \\ ‖|");
        // In front of the end of a cell it belongs to a table that comes in one piece, also in its first line.
        const table = "| a \\| b | c |\n| - | - |\n| \\\\srv | d \\| e |";
        expect(after("x\n\n‖", `§${table}`)).toBe(`x\n\n${table}‖`);
        expect(after("‖| a | b |\n| - | - |", "§D:\\")).toBe("D:\\\\‖| a | b |\n| - | - |");
    });
});

describe("other signs that would go", () => {
    test.each([
        ["a number sign at the end of a heading", "# eins‖", "' #", "# eins \\#‖"],
        ["two hyphens below a text", "eins\n‖", "'--", "eins\n\\--‖"],
        ["two equals signs below one", "eins\n‖", "'==", "eins\n\\==‖"],
        ["the name of a character", "eins ‖", "'&amp;", "eins \\&amp;‖"],
        ["the number of one", "eins ‖", "'&#61;", "eins \\&#61;‖"],
        ["a bracket that would end bold text", "x **ab‖** y", "'\\[= ]", "x **ab\\\\[= \\]‖** y"],
        ["and one that ends up in code", "x **ab‖** y", "'`[= ]`", "x **ab`[= ]`‖** y"],
    ])("%s", (_what, place, step, expected) => {
        expect(after(place, step)).toBe(expected);
    });

    test.each([
        ["a third hyphen behind two that somebody else made characters", "eins\n\\--‖", "'-", "eins\n\\---‖"],
        ["an asterisk behind a backslash that somebody else wrote as one", "a \\\\‖ b", "'*", "a \\\\*‖ b"],
        ["a bracket that is one, behind a letter that is deleted", "a\\‖x‖\\[b](https://example.org/)", "Delete", "a\\\\‖\\[b](https://example.org/)"],
    ])("%s", (_what, place, step, expected) => {
        expect(after(place, step)).toBe(expected);
    });

    test("they are read as they were where somebody else wrote them", () => {
        for (const text of ["# eins ‖#", "ab‖\n--", "a‖ &amp;", "a‖ \\[b"]) {
            expect(after(text, "'x")).toBe(text.replace("‖", "x‖"));
        }
    });
});
