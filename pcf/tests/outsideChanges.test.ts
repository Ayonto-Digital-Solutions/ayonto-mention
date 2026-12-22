import { applyOutsideChange } from "../src/domain/outsideChanges";
import type { OutsideChangeResult } from "../src/domain/outsideChanges";
import * as plainTextModule from "../src/domain/plainText";
import { canonicalPlainText, toPlainText } from "../src/domain/plainText";
import { randomEdit, randomMarkdown, seededRandom } from "./support/randomText";
import { outsideChangeVectors } from "./support/testVectors";

/**
 * Fails unless a result keeps the one promise that matters: its Markdown has
 * exactly the plain text the column holds. Also checks that what it says about
 * lost formatting is consistent.
 */
function expectSoundResult(markdown: string, plainText: string, result: OutsideChangeResult): void {
    const context = `${JSON.stringify(markdown)} + ${JSON.stringify(plainText)} => ${JSON.stringify(result)}`;

    if (result.plainText !== canonicalPlainText(plainText)) {
        throw new Error(`the result names another plain text: ${context}`);
    }
    if (toPlainText(result.markdown) !== result.plainText) {
        throw new Error(`the Markdown does not have the plain text: ${context}`);
    }

    let position = 0;
    for (const range of result.unformatted) {
        if (range.from < position || range.to <= range.from || range.to > result.plainText.length) {
            throw new Error(`the stretches are not in order, empty or outside the text: ${context}`);
        }
        position = range.to;
    }

    const lost = result.unformatted.length > 0;
    const says = result.outcome === "partly" || (result.outcome === "replaced" && result.plainText !== "");
    if (lost !== says) {
        throw new Error(`the outcome and the stretches disagree: ${context}`);
    }
    if (result.outcome === "unchanged" && result.markdown !== markdown) {
        throw new Error(`"unchanged" changed the Markdown: ${context}`);
    }
}

/** The stretches of the result's plain text that lost their formatting, as text. */
function lostText(result: OutsideChangeResult): string[] {
    return result.unformatted.map((range) => result.plainText.slice(range.from, range.to));
}

describe("the shared outside change vectors", () => {
    it.each(outsideChangeVectors.map((vector) => [vector.name, vector] as const))("%s", (_name, vector) => {
        const result = applyOutsideChange(vector.markdown, vector.plainText);

        expect({
            markdown: result.markdown,
            plainText: result.plainText,
            outcome: result.outcome,
            unformatted: result.unformatted.map((range) => [range.from, range.to]),
        }).toEqual(vector.result);
        expectSoundResult(vector.markdown, vector.plainText, result);
    });

    it("are themselves sound: each result's Markdown has the result's plain text", () => {
        for (const vector of outsideChangeVectors) {
            expect(toPlainText(vector.result.markdown)).toBe(vector.result.plainText);
            expect(vector.result.plainText).toBe(canonicalPlainText(vector.plainText));
        }
    });

    it("cover every outcome", () => {
        const outcomes = new Set(outsideChangeVectors.map((vector) => vector.result.outcome));
        expect([...outcomes].sort()).toEqual(["carried", "partly", "replaced", "unchanged"]);
    });
});

describe("applyOutsideChange", () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    // The cases the concept names, written out by hand.
    it("changes nothing when the column holds the Markdown's own plain text", () => {
        const markdown = "# Titel\n\n- **a**\n- b";

        expect(applyOutsideChange(markdown, toPlainText(markdown))).toEqual({
            markdown,
            plainText: "TITEL\n\n• a\n• b",
            outcome: "unchanged",
            unformatted: [],
        });
    });

    it("takes the line ends Dataverse returns for no change", () => {
        const markdown = "Zeile eins\n\n**Zeile zwei**";

        expect(applyOutsideChange(markdown, "Zeile eins\r\n\r\nZeile zwei").outcome).toBe("unchanged");
    });

    it("adds a line a flow appended and keeps all formatting", () => {
        const markdown = "# Angebot\n\nMit **fett**, *kursiv* und [Link](https://example.com).\n\n- eins\n- zwei";
        const result = applyOutsideChange(markdown, `${toPlainText(markdown)}\r\nStatus: versendet`);

        expect(result.markdown).toBe(`${markdown}\nStatus: versendet`);
        expect(result.outcome).toBe("carried");
        expect(result.unformatted).toEqual([]);
    });

    it("keeps the formatting of a word that was corrected", () => {
        expect(applyOutsideChange("Das ist **wichtg**.", "Das ist wichtig.").markdown).toBe("Das ist **wichtig**.");
        expect(applyOutsideChange("Das ist ~~flasch~~.", "Das ist falsch.").markdown).toBe("Das ist ~~falsch~~.");
    });

    it("keeps formatting that the change does not touch", () => {
        const markdown = "**Erster** Absatz.\n\nZweiter *Absatz* hier.\n\n> Dritter";
        const result = applyOutsideChange(markdown, "Erster Absatz.\n\nZweiter Absatz dort.\n\n│ Dritter");

        expect(result.markdown).toBe("**Erster** Absatz.\n\nZweiter *Absatz* dort.\n\n> Dritter");
        expect(result.outcome).toBe("carried");
    });

    it("writes new text so that it stays text", () => {
        const result = applyOutsideChange("Notiz", "Notiz\n# 1\n- zwei\n**drei**\n[vier](x)\n1. fünf");

        expect(toPlainText(result.markdown)).toBe("Notiz\n# 1\n- zwei\n**drei**\n[vier](x)\n1. fünf");
        expect(result.outcome).toBe("carried");
    });

    it("does not escape what is typed into code", () => {
        const result = applyOutsideChange("`a + b`", "a * b * c");

        expect(result.markdown).toBe("`a * b * c`");
    });

    it("lets only the paragraph that cannot keep its formatting give it up", () => {
        const markdown = "# Titel\n\nSiehe [Handbuch](https://example.com) dort.\n\n- **eins**\n- zwei";
        const result = applyOutsideChange(markdown, "TITEL\n\nSiehe Handbuch dort.\n\n• eins\n• zwei");

        expect(result.markdown).toBe("# Titel\n\nSiehe Handbuch dort.\n\n- **eins**\n- zwei");
        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["Siehe Handbuch dort."]);
    });

    it("lets the block behind give up its formatting too when one block is not enough", () => {
        // The blank line between the quote and the heading is gone. Markdown
        // would now read the two as one, so neither can stay what it was —
        // but the paragraph in front of them can.
        const result = applyOutsideChange("**Vorab**\n\n> Zitat\n\nStraße\n===", "Vorab\n\n│ Zitat dazu\nSTRASSE");

        expect(result.markdown).toBe("**Vorab**\n\n│ Zitat dazu\nSTRASSE");
        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["│ Zitat dazu\nSTRASSE"]);
    });

    it("starts a new line behind the formatting the line before it closes", () => {
        expect(applyOutsideChange("Ende **fett**", "Ende fett\nNeue Zeile").markdown).toBe("Ende **fett**\nNeue Zeile");
        expect(applyOutsideChange("- *a*\n- b", "• a\nneu\n• b").markdown).toBe("- *a*\nneu\n- b");
    });

    it("gives text typed in front of a formatted word the formatting of what stands before it", () => {
        expect(applyOutsideChange("Das **Wort**", "Das neue Wort").markdown).toBe("Das neue **Wort**");
    });

    it("gives text that runs into the word behind it the formatting of that word", () => {
        expect(applyOutsideChange("Der **fall**", "Der Unfall").markdown).toBe("Der **Unfall**");
    });

    it("keeps the formatting behind a sign that was changed in itself", () => {
        // Only one digit of "10." was typed over. The sign goes as a whole and
        // what follows it stays as it was.
        const result = applyOutsideChange("10. **Erster** Punkt", "11. Erster Punkt");

        expect(result.markdown).toBe("11\\. **Erster** Punkt");
        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["11."]);
    });

    it("reports a sign that was typed over", () => {
        const result = applyOutsideChange("> Zitat\n\nText", "| Zitat\n\nText");

        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["|"]);
        expect(toPlainText(result.markdown)).toBe("| Zitat\n\nText");
    });

    it("does not report a sign that was deleted", () => {
        const result = applyOutsideChange("- eins\n- zwei", "• eins\nzwei");

        expect(result.outcome).toBe("carried");
        expect(toPlainText(result.markdown)).toBe("• eins\nzwei");
    });

    it("does not report a changed character that was merely spelled as an entity", () => {
        const result = applyOutsideChange("A &amp; B", "A + B");

        expect(result).toMatchObject({ markdown: "A + B", outcome: "carried" });
    });

    it("ticks a task in the Markdown, in a numbered list too", () => {
        expect(applyOutsideChange("- [ ] a\n- [ ] b", "☐ a\n☑ b").markdown).toBe("- [ ] a\n- [x] b");
        expect(applyOutsideChange("1. [X] a", "1. ☐ a").markdown).toBe("1. [ ] a");
        expect(applyOutsideChange("* [ ] a", "☑ a")).toMatchObject({ markdown: "* [x] a", outcome: "carried" });
    });

    it("takes a box typed where no task is for text", () => {
        const result = applyOutsideChange("- a", "☑ a");

        expect(toPlainText(result.markdown)).toBe("☑ a");
        expect(result.markdown).not.toContain("[x]");
    });

    it("leaves no empty heading behind when a heading is deleted", () => {
        expect(applyOutsideChange("# Titel\n\nText", "\n\nText").markdown).toBe("\n\nText");
        expect(applyOutsideChange("# Titel\n\nText", "Text").markdown).toBe("Text");
        expect(applyOutsideChange("# Titel\n\nText", "").markdown).toBe("");
    });

    it("leaves no empty markup behind when a formatted word is deleted", () => {
        expect(applyOutsideChange("a **b** c", "a c").markdown).toBe("a c");
        expect(applyOutsideChange("a `b` c", "a  c").markdown).toBe("a  c");
    });

    it("keeps the markup when only part of a formatted stretch is deleted", () => {
        expect(applyOutsideChange("**eins zwei drei**", "eins zwei").markdown).toBe("**eins zwei**");
        expect(applyOutsideChange("**eins zwei drei**", "zwei drei").markdown).toBe("**zwei drei**");
    });

    it("turns footnotes into text when a line is added behind their list, and keeps the rest", () => {
        const markdown = "# Titel\n\nEin **Satz**[^a] und noch einer[^b].\n\n[^a]: Erste\n[^b]: Zweite";
        const result = applyOutsideChange(markdown, `${toPlainText(markdown)}\nAngehängt`);

        expect(result.markdown).toBe(
            "# Titel\n\nEin **Satz**\\[1\\] und noch einer\\[2\\].\n\n\\[1\\] Erste\n\\[2\\] Zweite\nAngehängt",
        );
        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["[1]", "[2]", "[1] Erste\n[2] Zweite"]);
    });

    it("leaves footnotes alone when the change is somewhere else", () => {
        const markdown = "Ein Satz[^a].\n\n[^a]: Note";
        const result = applyOutsideChange(markdown, "Ein langer Satz[1].\n\n[1] Note");

        expect(result).toMatchObject({ markdown: "Ein langer Satz[^a].\n\n[^a]: Note", outcome: "carried" });
    });

    it("carries a word replaced in hundreds of places in one go", () => {
        const markdown = Array.from({ length: 400 }, (_value, index) => `- **Müller** Zeile ${index}`).join("\n");
        const plainText = toPlainText(markdown).split("Müller").join("Meier");
        const result = applyOutsideChange(markdown, plainText);

        expect(result.outcome).toBe("carried");
        expect(result.markdown).toBe(markdown.split("Müller").join("Meier"));
    });

    it("keeps all other formatting when a sign is typed over in a hundred places", () => {
        const markdown = Array.from({ length: 100 }, (_value, index) => `- **fett** ${index}`).join("\n");
        const plainText = toPlainText(markdown).split("• ").join("x ");
        const result = applyOutsideChange(markdown, plainText);

        expect(result.markdown).toBe(markdown.split("- ").join("x "));
        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(Array.from({ length: 100 }, () => "x"));
    });

    it("lets the whole document take the text when too many changes cannot be placed", () => {
        // A link whose address was removed cannot be kept. In 100 paragraphs,
        // that is a text rewritten rather than edited.
        const markdown = Array.from({ length: 100 }, (_value, index) => `**${index}** [a](https://example.com)`).join(
            "\n\n",
        );
        const plainText = toPlainText(markdown).split(" (https://example.com)").join("");
        const result = applyOutsideChange(markdown, plainText);

        expect(result.outcome).toBe("replaced");
        expect(result.markdown).not.toContain("**");
        expect(result.unformatted).toEqual([{ from: 0, to: plainText.length }]);
        expectSoundResult(markdown, plainText, result);
    });

    it("lets each paragraph give up its formatting on its own when they are few", () => {
        const markdown = Array.from({ length: 10 }, (_value, index) => `**${index}** [a](https://example.com)`).join(
            "\n\n",
        );
        const plainText = toPlainText(markdown)
            .split("\n\n")
            .map((line, index) => (index === 3 || index === 7 ? line.replace(" (https://example.com)", "") : line))
            .join("\n\n");
        const result = applyOutsideChange(markdown, plainText);

        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["3 a", "7 a"]);
        expect(result.markdown.split("**")).toHaveLength(1 + 2 * 8);
    });

    it("stops trying on a large document that resists, and still lands on the text", () => {
        // A link whose address was removed cannot be placed, and every attempt
        // on a document of this size means reading all of it again. The clock
        // stands still: this is about the allowance of work, not of time.
        jest.spyOn(Date, "now").mockReturnValue(0);
        const paragraphs = Array.from({ length: 1500 }, () => "Siehe [Handbuch](https://example.com) und **mehr** davon.");
        const markdown = paragraphs.join("\n\n");
        const withoutAddress = (wanted: (index: number) => boolean): string =>
            toPlainText(markdown)
                .split("\n\n")
                .map((line, index) => (wanted(index) ? line.replace(" (https://example.com)", "") : line))
                .join("\n\n");

        // Two such changes are within what is tried ...
        const few = withoutAddress((index) => index === 10 || index === 1400);
        expect(applyOutsideChange(markdown, few).outcome).toBe("partly");

        // ... ten are not.
        const many = withoutAddress((index) => index % 150 === 0);
        const result = applyOutsideChange(markdown, many);
        expect(result.outcome).toBe("replaced");
        expectSoundResult(markdown, many, result);
    });

    it("stops placing changes one by one when that takes too long", () => {
        // The two changes of the test above, which are placed one by one and
        // end as "partly". Here every look at the clock finds two seconds gone.
        const markdown = Array.from({ length: 10 }, (_value, index) => `**${index}** [a](https://example.com)`).join(
            "\n\n",
        );
        const plainText = toPlainText(markdown)
            .split("\n\n")
            .map((line, index) => (index === 3 || index === 7 ? line.replace(" (https://example.com)", "") : line))
            .join("\n\n");
        let now = 0;
        jest.spyOn(Date, "now").mockImplementation(() => (now += 2_000));

        const result = applyOutsideChange(markdown, plainText);
        jest.restoreAllMocks();

        expect(result.outcome).toBe("replaced");
        expectSoundResult(markdown, plainText, result);
    });

    it("carries a change to every line of a very long text in one pass", () => {
        // Thirty thousand changed lines in over a million characters.
        const markdown = Array.from(
            { length: 30_000 },
            (_value, index) => `Zeile ${index} mit **fett** und *kursiv*`,
        ).join("\n");
        const plainText = toPlainText(markdown).replace(/Zeile/g, "Reihe");

        const started = Date.now();
        const result = applyOutsideChange(markdown, plainText);
        const milliseconds = Date.now() - started;

        expect(result.outcome).toBe("carried");
        expect(result.markdown).toBe(markdown.replace(/Zeile/g, "Reihe"));
        // About a second. Finding the place of each change by going through
        // all the segments took close to a minute; the limit is far from both.
        // Measured here, because a test that never waits is not timed out.
        expect(milliseconds).toBeLessThan(20_000);
    });

    it("takes the plain text when the Markdown cannot be read at all", () => {
        jest.spyOn(plainTextModule, "projectMarkdown").mockImplementationOnce(() => {
            throw new RangeError("Maximum call stack size exceeded");
        });

        expect(applyOutsideChange("**unlesbar**", "Der Text der Spalte")).toEqual({
            markdown: "Der Text der Spalte",
            plainText: "Der Text der Spalte",
            outcome: "replaced",
            unformatted: [{ from: 0, to: 19 }],
        });
    });

    it("passes over an attempt whose Markdown cannot be read, and still lands on the text", () => {
        const read = plainTextModule.projectMarkdown;
        // The first call reads the stored Markdown; every one after it is an attempt.
        const failingAt = (failing: readonly number[]): OutsideChangeResult => {
            let calls = 0;
            jest.spyOn(plainTextModule, "projectMarkdown").mockImplementation((markdown) => {
                calls++;
                if (failing.includes(calls)) {
                    throw new RangeError("Maximum call stack size exceeded");
                }
                return read(markdown);
            });
            const result = applyOutsideChange("Das **alte** Wort", "Das neue Wort");
            jest.restoreAllMocks();
            return result;
        };

        // The attempt to place everything in one go fails: the change is placed on its own.
        const once = failingAt([2]);
        expect(once.markdown).toBe("Das **neue** Wort");
        expect(once.outcome).toBe("carried");

        // So does that one: the attempts after it still count.
        const twice = failingAt([2, 3]);
        expectSoundResult("Das **alte** Wort", "Das neue Wort", twice);
    });

    it("lands on the plain text whatever was done to it, on random documents", () => {
        const next = seededRandom(4);
        const outcomes = new Set<string>();

        for (let run = 0; run < 2500; run++) {
            const markdown = randomMarkdown(next);
            const plainText = randomEdit(next, toPlainText(markdown));
            const result = applyOutsideChange(markdown, plainText);

            expectSoundResult(markdown, plainText, result);
            outcomes.add(result.outcome);
        }
        // The run is only worth something if it reaches every path.
        expect([...outcomes].sort()).toEqual(["carried", "partly", "replaced", "unchanged"]);
    });

    it("lands on the plain text when the Markdown itself is random text", () => {
        const next = seededRandom(5);
        for (let run = 0; run < 500; run++) {
            const markdown = randomEdit(next, randomMarkdown(next));
            const plainText = randomEdit(next, randomEdit(next, toPlainText(markdown)));

            expectSoundResult(markdown, plainText, applyOutsideChange(markdown, plainText));
        }
    });

    it("gives the first Markdown of a field that has only plain text", () => {
        const plainText = "Bestehender Text\n- mit Strich\n* und Stern\n\n    und Einzug";
        const result = applyOutsideChange("", plainText);

        expect(toPlainText(result.markdown)).toBe(plainText);
        expect(result.unformatted).toEqual([]);
    });

    it("writes angle brackets from outside as the signs the plain text uses", () => {
        const result = applyOutsideChange("Text", "Text <b>");

        expect(result.plainText).toBe("Text ‹b›");
        expect(toPlainText(result.markdown)).toBe("Text ‹b›");
    });
});
