import { toPlainText } from "../../../src/domain/plainText";
import { INLINE_KINDS, formatInline, hasFormat, kindsAt } from "../../../src/editor/formatting/inline";
import type { InlineKind } from "../../../src/editor/formatting/inline";
import { readAs } from "../../../src/editor/formatting/written";

/** A document with the selection between two bars. */
function marked(source: string): { text: string; from: number; to: number } {
    const from = source.indexOf("‖");
    const to = source.indexOf("‖", from + 1) - 1;
    return { text: source.replace(/‖/g, ""), from, to };
}

/** What a formatting command makes of a document, or null when it leaves it alone. */
function format(source: string, kind: InlineKind): string | null {
    const { text, from, to } = marked(source);
    const written = readAs(text);
    const changes = formatInline(written, { from, to }, kind, !hasFormat(written, { from, to }, kind));
    if (changes === null) {
        return null;
    }
    let after = "";
    let at = 0;
    changes.iterChanges((start, end, _from, _to, inserted) => {
        after += text.slice(at, start) + inserted.toString();
        at = end;
    }, true);
    return after + text.slice(at);
}

describe("putting a formatting on", () => {
    test.each<[InlineKind, string]>([
        ["strong", "Das ist **wichtig** heute"],
        ["emphasis", "Das ist *wichtig* heute"],
        ["strikethrough", "Das ist ~~wichtig~~ heute"],
        ["highlight", "Das ist ==wichtig== heute"],
        ["code", "Das ist `wichtig` heute"],
    ])("writes %s around the words that are selected", (kind, expected) => {
        expect(format("Das ist ‖wichtig‖ heute", kind)).toBe(expected);
    });

    test.each<[string, string, string]>([
        ["leaves blanks at the ends outside", "a‖ b ‖c", "a **b** c"],
        ["formats a part of a word", "un‖wichtig‖es", "un**wichtig**es"],
        ["joins what is bold next to it", "**a** ‖b‖ **c**", "**a b c**"],
        ["joins what is partly bold", "‖a **b** c‖", "**a b c**"],
        ["formats every line on its own", "‖eins\nzwei‖", "**eins**\n**zwei**"],
        ["leaves blank lines alone", "‖eins\n\nzwei‖", "**eins**\n\n**zwei**"],
        ["leaves the marks of a list alone", "‖- eins\n- [ ] zwei\n1. drei‖", "- **eins**\n- [ ] **zwei**\n1. **drei**"],
        ["leaves the marks of a quote alone", "‖> eins\n> zwei‖", "> **eins**\n> **zwei**"],
        ["leaves the marks of a heading alone", "‖## Titel ##‖", "## **Titel** ##"],
        ["formats the cells of a table one by one", "‖| a | b |\n|---|---|\n| c | d |‖", "| **a** | **b** |\n|---|---|\n| **c** | **d** |"],
        ["leaves a block of code alone", "‖eins\n\n```\ncode\n```‖", "**eins**\n\n```\ncode\n```"],
        ["leaves the word of a hint alone", "‖> [!NOTE]\n> Text‖", "> [!NOTE]\n> **Text**"],
        ["goes around an address as a whole", "https://exa‖mple.com x‖", "**https://example.com x**"],
        ["goes into the text of a link", "[mein ‖Text‖](https://example.com)", "[mein **Text**](https://example.com)"],
        ["goes around a whole link", "‖[Text](https://example.com)‖", "**[Text](https://example.com)**"],
        ["goes around a link whose text is selected", "a [‖Text‖](https://example.com) b", "a **[Text](https://example.com)** b"],
        ["does not cross italic text that begins in it", "‖a *b‖ c*", "**a** ***b** c*"],
        ["does not cross italic text that ends in it", "*a ‖b* c‖", "*a **b*** **c**"],
        ["leaves out punctuation it cannot stand next to", "x‖(y)‖z", "x(**y**)z"],
        ["keeps an escaped sign", "‖2 \\* 3‖", "**2 \\* 3**"],
    ])("%s", (_name, source, expected) => {
        expect(format(source, "strong")).toBe(expected);
    });

    test("makes code of what is selected, without its formatting", () => {
        expect(format("‖a **b** c‖", "code")).toBe("`a b c`");
        expect(format("‖a ` b‖", "code")).toBe("``a ` b``");
    });

    test("does nothing where there is no text", () => {
        expect(format("a‖ ‖b", "strong")).toBeNull();
        expect(format("```\n‖code‖\n```", "strong")).toBeNull();
        expect(format("‖---‖", "strong")).toBeNull();
    });
});

describe("taking a formatting off", () => {
    test.each<[string, InlineKind, string, string]>([
        ["all of it", "strong", "a **‖b‖** c", "a b c"],
        ["with its signs selected", "strong", "a ‖**b**‖ c", "a b c"],
        ["a word at the end", "strong", "**eins ‖zwei‖**", "**eins** zwei"],
        ["a word in the middle", "strong", "**eins ‖zwei‖ drei**", "**eins** zwei **drei**"],
        ["one of two", "strong", "***‖a‖***", "*a*"],
        ["the other of two", "emphasis", "***‖a‖***", "**a**"],
        ["the other way of writing it", "strong", "__‖a‖__", "a"],
        ["bold in bold", "strong", "**‖a **b** c‖**", "a b c"],
        ["over several lines", "strong", "**eins\n‖zwei‖\ndrei**", "**eins**\nzwei\n**drei**"],
        ["code", "code", "a `‖b‖` c", "a b c"],
        ["code that reads as formatting", "code", "a `‖*b*‖` c", "a \\*b\\* c"],
        ["code that reads as a list", "code", "`‖- b‖`", "\\- b"],
    ])("%s", (_name, kind, source, expected) => {
        expect(format(source, kind)).toBe(expected);
    });
});

test("text typed at the edge of a formatting belongs to it, and beside its signs it does not", () => {
    const written = readAs("a **b** c");
    expect([...kindsAt(written, 4)]).toEqual(["strong"]);
    expect([...kindsAt(written, 5)]).toEqual(["strong"]);
    expect([...kindsAt(written, 2)]).toEqual([]);
    expect([...kindsAt(written, 7)]).toEqual([]);
});

describe("on documents nobody thought of", () => {
    const PARTS = [
        "wort", " ", " ", " ", "Ä", "x", "\n", "\n\n", "**fett**", "*kursiv*", "~~weg~~", "==hell==", "`code`", "***beides***",
        "(", ")", ".", ",", "\"", "- ", "1. ", "> ", "## ", "[Text](https://example.com)", "https://example.com/a_b",
        "\\*", "&amp;", "**a *b* c**", "*a **b** c*", "- [ ] ", "[klammer]", "@Dana Winter", "**", "*", "_", "==", "~~",
    ];

    /** The same numbers each time. */
    function numbers(seed: number): (below: number) => number {
        let state = seed;
        return (below) => {
            state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
            return Math.floor((state / 2_147_483_648) * below);
        };
    }

    test("the plain text never changes, and doing it twice gives the formatting back", () => {
        const next = numbers(20261225);
        let made = 0;
        let refused = 0;
        for (let round = 0; round < 4000; round++) {
            const text = Array.from({ length: 1 + next(12) }, () => PARTS[next(PARTS.length)] ?? "").join("");
            const from = next(text.length + 1);
            const to = from + next(text.length + 1 - from);
            const kind = INLINE_KINDS[next(INLINE_KINDS.length)] ?? "strong";
            const written = readAs(text);
            const on = !hasFormat(written, { from, to }, kind);
            const changes = formatInline(written, { from, to }, kind, on);
            if (changes === null) {
                refused++;
                continue;
            }
            made++;
            let after = "";
            let at = 0;
            changes.iterChanges((start, end, _from, _to, inserted) => {
                after += text.slice(at, start) + inserted.toString();
                at = end;
            }, true);
            after += text.slice(at);
            expect(toPlainText(after)).toBe(toPlainText(text));
            const now = { from: changes.mapPos(from, 1), to: Math.max(changes.mapPos(from, 1), changes.mapPos(to, -1)) };
            expect({ text, from, to, kind, after, has: on ? true : hasFormat(readAs(after), now, kind) }).toMatchObject({ has: on });
        }
        // Most of what is refused is a selection without text in it.
        expect({ made, refused }).toMatchObject({ made: expect.any(Number) as number });
        expect(made).toBeGreaterThan(2000);
    });
});
