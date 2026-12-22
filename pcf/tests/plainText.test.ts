import {
    canonicalPlainText,
    plainOffsetAt,
    projectMarkdown,
    segmentIndexAt,
    sourceOffsetAt,
    toPlainText,
} from "../src/domain/plainText";
import type { OffsetBias, PlainTextProjection } from "../src/domain/plainText";
import { randomEdit, randomMarkdown, seededRandom } from "./support/randomText";
import { projectionVectors } from "./support/testVectors";

/**
 * Fails unless the segments account for every character of the plain text and
 * of the Markdown exactly once, and every "text" segment is a
 * character-for-character copy.
 */
function expectSoundMapping(markdown: string, projection: PlainTextProjection): void {
    const context = JSON.stringify(markdown);
    const seen = new Uint8Array(markdown.length);
    let plain = 0;

    for (const segment of projection.segments) {
        if (segment.plainFrom !== plain || segment.plainTo < segment.plainFrom) {
            throw new Error(`plain text not covered in order at ${plain}: ${context}`);
        }
        plain = segment.plainTo;

        if (segment.sourceTo < segment.sourceFrom || segment.sourceTo > markdown.length) {
            throw new Error(`segment outside the Markdown: ${context}`);
        }
        for (let index = segment.sourceFrom; index < segment.sourceTo; index++) {
            if (seen[index] === 1) {
                throw new Error(`Markdown character ${index} used twice: ${context}`);
            }
            seen[index] = 1;
        }

        if (segment.kind === "text") {
            const shown = projection.text.slice(segment.plainFrom, segment.plainTo);
            const source = markdown.slice(segment.sourceFrom, segment.sourceTo);
            if (shown.length !== source.length) {
                throw new Error(`text segment changes length: ${context}`);
            }
            // The only differences allowed: the angle signs, and capitals.
            const expected = source.replace(/</g, "‹").replace(/>/g, "›");
            if (shown !== expected && shown.toLowerCase() !== expected.toLowerCase()) {
                throw new Error(`text segment is not a copy (${JSON.stringify(shown)}): ${context}`);
            }
        }
    }

    if (plain !== projection.text.length) {
        throw new Error(`plain text not covered to its end: ${context}`);
    }
    const missing = seen.indexOf(0);
    if (missing !== -1) {
        throw new Error(`Markdown character ${missing} belongs to no segment: ${context}`);
    }
}

describe("the shared projection vectors", () => {
    it.each(projectionVectors.map((vector) => [vector.name, vector] as const))("%s", (_name, vector) => {
        const projection = projectMarkdown(vector.markdown);

        expect(projection.text).toBe(vector.plainText);
        if (vector.segments !== undefined) {
            expect(
                projection.segments.map((segment) => [
                    segment.kind,
                    segment.plainFrom,
                    segment.plainTo,
                    segment.sourceFrom,
                    segment.sourceTo,
                ]),
            ).toEqual(vector.segments);
        }
        expectSoundMapping(vector.markdown, projection);
    });

    it("name every rule of the concept", () => {
        const rules = new Set(projectionVectors.map((vector) => vector.rule));
        for (const rule of ["heading", "emphasis", "list", "quote", "hint", "code", "table", "link", "image", "footnote", "angle"]) {
            expect(rules).toContain(rule);
        }
    });
});

describe("the plain text rules of the concept", () => {
    // Written out here by hand, independently of the vector files.
    it("sets a heading on a line of its own, level 1 in capitals, level 3 and deeper behind a sign", () => {
        expect(toPlainText("# Angebot\n\nText")).toBe("ANGEBOT\n\nText");
        expect(toPlainText("## Leistung")).toBe("Leistung");
        expect(toPlainText("### Preis")).toBe("▸ Preis");
        expect(toPlainText("#### Rabatt")).toBe("▸ Rabatt");
    });

    it("keeps only the text of bold, italic, struck and highlighted words", () => {
        expect(toPlainText("**fett** *kursiv* ~~weg~~ ==markiert==")).toBe("fett kursiv weg markiert");
    });

    it("writes lists and tasks with their signs", () => {
        expect(toPlainText("- a\n  - b\n\n1. c\n2. d\n\n- [ ] e\n- [x] f")).toBe("• a\n  ◦ b\n\n1. c\n2. d\n\n☐ e\n☑ f");
    });

    it("writes a quote behind a bar and a hint block behind its word", () => {
        expect(toPlainText("> Zitat")).toBe("│ Zitat");
        expect(toPlainText("> [!NOTE]\n> Text")).toBe("Hinweis: Text");
    });

    it("keeps code unchanged and indents a block", () => {
        expect(toPlainText("`a*b*c`")).toBe("a*b*c");
        expect(toPlainText("```\na*b*c\n```")).toBe("    a*b*c");
    });

    it("separates table cells with tabs", () => {
        expect(toPlainText("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("a\tb\n1\t2");
    });

    it("writes a link as its text and its address", () => {
        expect(toPlainText("[Text](https://example.com)")).toBe("Text (https://example.com)");
    });

    it("writes an image as its alternative text", () => {
        expect(toPlainText("![Alt-Text](bild.png)")).toBe("[Bild: Alt-Text]");
    });

    it("numbers footnotes and lists them at the end", () => {
        expect(toPlainText("Satz[^a].\n\n[^a]: Note")).toBe("Satz[1].\n\n[1] Note");
    });

    it("turns angle brackets into angle signs, everywhere", () => {
        expect(toPlainText("a < b, <b>, `<c>`, &lt;d&gt;")).toBe("a ‹ b, ‹b›, ‹c›, ‹d›");
    });
});

describe("projectMarkdown", () => {
    it("never leaves an angle bracket or a carriage return in the plain text", () => {
        for (const vector of projectionVectors) {
            expect(toPlainText(vector.markdown)).not.toMatch(/[<>\r]/);
        }
    });

    it("keeps one line of plain text per line of Markdown, apart from lines that are markup only", () => {
        const markdown = "# Titel\n\nText **fett**\nzweite Zeile\n\n- a\n- b\n\n> c";
        expect(toPlainText(markdown).split("\n")).toHaveLength(markdown.split("\n").length);

        // A fence, the rule under a table header and the underline of a heading disappear.
        expect(toPlainText("```\na\n```").split("\n")).toHaveLength(1);
        expect(toPlainText("| a |\n|---|\n| 1 |").split("\n")).toHaveLength(2);
        expect(toPlainText("Titel\n=====\nText").split("\n")).toHaveLength(2);
    });

    it("gives the same plain text for the same Markdown every time", () => {
        const markdown = "# A\n\n- b[^1]\n\n[^1]: c";
        expect(toPlainText(markdown)).toBe(toPlainText(markdown));
    });

    it("does not capitalize by the reader's language", () => {
        // A Turkish locale would write "İ" for "i". The rule is fixed.
        expect(toPlainText("# istanbul")).toBe("ISTANBUL");
    });

    it("treats a capital that is longer than its letter as a mark", () => {
        const projection = projectMarkdown("# Maß");

        expect(projection.text).toBe("MASS");
        expect(projection.segments.find((segment) => segment.sourceFrom === 4)).toEqual({
            kind: "mark",
            plainFrom: 2,
            plainTo: 4,
            sourceFrom: 4,
            sourceTo: 5,
        });
    });

    it("names the top-level blocks in source order", () => {
        const markdown = "# Titel\n\nAbsatz\n\n- a\n- b";
        const blocks = projectMarkdown(markdown).blocks.map((block) => markdown.slice(block.from, block.to));

        expect(blocks).toEqual(["# Titel", "Absatz", "- a\n- b"]);
    });

    it("says where the list of footnotes starts", () => {
        const projection = projectMarkdown("Satz[^1].\n\n[^1]: Note");
        expect(projection.text.slice(projection.footnotesFrom)).toBe("[1] Note");

        const without = projectMarkdown("Satz ohne Note.");
        expect(without.footnotesFrom).toBe(without.text.length);
    });

    it("separates the list of footnotes from text that does not end its line", () => {
        const projection = projectMarkdown("[^1]: Note\nText[^1]");

        expect(projection.text).toBe("Text[1]\n[1] Note");
        expect(projection.text.slice(projection.footnotesFrom)).toBe("\n[1] Note");
    });

    it("accounts for every character on random documents", () => {
        const next = seededRandom(1);
        for (let run = 0; run < 1500; run++) {
            const markdown = randomEdit(next, randomMarkdown(next));
            const projection = projectMarkdown(markdown);

            expectSoundMapping(markdown, projection);
            expect(projection.text).not.toMatch(/[<>]/);
        }
    });

    it("has a plain text for any input, however broken", () => {
        for (const markdown of ["***", "[", "](", "![", "```", "> ", "- ", "|", "[^", "==", "\\", "&", "<", "#", "1."]) {
            expect(() => projectMarkdown(markdown)).not.toThrow();
            expectSoundMapping(markdown, projectMarkdown(markdown));
        }
    });

    it("leaves a character reference alone whose name every object answers to", () => {
        // "constructor" is no character, though a table kept as a plain object
        // would have something to say about it.
        const markdown = "A &constructor; &toString; &__proto__; &hasOwnProperty; B";

        expect(toPlainText(markdown)).toBe(markdown);
        expect(toPlainText("> [!toString]\n> Text")).toBe("Hinweis: Text");
    });

    it("follows nesting only so deep, and leaves what lies deeper as typed", () => {
        // Five thousand quotes inside one another: nobody writes that, and
        // following it all the way down would use up the call stack.
        const markdown = `${"> ".repeat(5000)}x`;
        const projection = projectMarkdown(markdown);

        expect(projection.text).toBe(`${"│ ".repeat(199)}${"› ".repeat(4801)}x`);
        expectSoundMapping(markdown, projection);

        const lists = `${"- ".repeat(3000)}x`;
        expectSoundMapping(lists, projectMarkdown(lists));
    });

    it("lets reference links add only so much to the plain text", () => {
        // One definition can be referred to any number of times. Without a
        // limit, a short document could have a plain text of any size.
        const address = `https://example.com/${"a".repeat(60_000)}`;
        const markdown = `[eins][r] [zwei][r] [drei][r]\n\n[r]: ${address}`;
        const projection = projectMarkdown(markdown);

        expect(projection.text).toBe(`eins (${address}) [zwei][r] [drei][r]\n\n[r]: ${address}`);
        expectSoundMapping(markdown, projection);
    });

    it("gives a longer document more room for the addresses of its reference links", () => {
        const address = `https://example.com/${"a".repeat(60_000)}`;
        const markdown = `[eins][r] [zwei][r] [drei][r]\n\n[r]: ${address}\n\n${"Text. ".repeat(20_000)}`;

        expect(toPlainText(markdown).startsWith(`eins (${address}) zwei (${address}) [drei][r]\n\n`)).toBe(true);
    });
});

describe("canonicalPlainText", () => {
    it("brings line ends and angle brackets into the form the projection produces", () => {
        expect(canonicalPlainText("a\r\nb\rc < d > e")).toBe("a\nb\nc ‹ d › e");
    });

    it("leaves a projected text as it is", () => {
        for (const vector of projectionVectors) {
            expect(canonicalPlainText(vector.plainText)).toBe(vector.plainText);
        }
    });
});

describe("sourceOffsetAt", () => {
    // "Das ist **fett**." -> "Das ist fett."
    const bold = projectMarkdown("Das ist **fett**.");

    it("is exact inside copied text", () => {
        expect(sourceOffsetAt(bold, 3, "before")).toBe(3);
        expect(sourceOffsetAt(bold, 3, "after")).toBe(3);
        expect(sourceOffsetAt(bold, 10, "before")).toBe(12);
        expect(sourceOffsetAt(bold, 10, "after")).toBe(12);
    });

    it("answers a seam with the position in front of the markup or behind it", () => {
        // Between "ist " and "fett": in front of the asterisks, or behind them.
        expect(sourceOffsetAt(bold, 8, "before")).toBe(8);
        expect(sourceOffsetAt(bold, 8, "after")).toBe(10);
        // Between "fett" and ".".
        expect(sourceOffsetAt(bold, 12, "before")).toBe(14);
        expect(sourceOffsetAt(bold, 12, "after")).toBe(16);
    });

    it("answers a position inside a mark with the mark's start or end", () => {
        // "> [!NOTE]\n> Text" -> "Hinweis: Text"; offset 3 is inside "Hinweis:".
        const hint = projectMarkdown("> [!NOTE]\n> Text");

        expect(sourceOffsetAt(hint, 3, "before")).toBe(0);
        expect(sourceOffsetAt(hint, 3, "after")).toBe(9);
    });

    it("covers the start and the end of the text", () => {
        const heading = projectMarkdown("# Titel #");

        expect(sourceOffsetAt(heading, 0, "before")).toBe(0);
        expect(sourceOffsetAt(heading, 0, "after")).toBe(2);
        expect(sourceOffsetAt(heading, 5, "before")).toBe(7);
        expect(sourceOffsetAt(heading, 5, "after")).toBe(9);
    });

    it("takes a position outside the text as its nearest end", () => {
        expect(sourceOffsetAt(bold, -5, "before")).toBe(0);
        expect(sourceOffsetAt(bold, 999, "after")).toBe(17);
    });

    it("finds the text of a footnote where its definition stands", () => {
        const markdown = "Oben[^1].\n\n[^1]: Die Note\n\nUnten.";
        const projection = projectMarkdown(markdown);
        const inNote = projection.text.indexOf("Note");

        expect(markdown.slice(sourceOffsetAt(projection, inNote, "after"))).toMatch(/^Note\n\nUnten\.$/);
    });

    it("answers zero for an empty document", () => {
        const empty = projectMarkdown("");
        expect(sourceOffsetAt(empty, 0, "before")).toBe(0);
        expect(sourceOffsetAt(empty, 0, "after")).toBe(0);
    });

    it("gives what going through all segments gives, on random documents", () => {
        // The position is found by bisection. This is the same question,
        // answered the slow way.
        const scan = (projection: PlainTextProjection, plainOffset: number, bias: OffsetBias): number => {
            const { segments, text } = projection;
            const offset = Math.min(Math.max(plainOffset, 0), text.length);
            let left: number | undefined;
            let right: number | undefined;
            for (const segment of segments) {
                if (segment.plainFrom < offset && offset < segment.plainTo) {
                    if (segment.kind === "text") {
                        return segment.sourceFrom + (offset - segment.plainFrom);
                    }
                    return bias === "before" ? segment.sourceFrom : segment.sourceTo;
                }
                if (segment.plainFrom < offset && segment.plainTo === offset) {
                    left = segment.sourceTo;
                }
                if (right === undefined && segment.plainFrom === offset && segment.plainTo > offset) {
                    right = segment.sourceFrom;
                }
            }
            return bias === "before"
                ? (left ?? segments[0]?.sourceFrom ?? 0)
                : (right ?? segments[segments.length - 1]?.sourceTo ?? 0);
        };

        const next = seededRandom(6);
        for (let run = 0; run < 400; run++) {
            const markdown = randomEdit(next, randomMarkdown(next));
            const projection = projectMarkdown(markdown);
            for (let offset = -1; offset <= projection.text.length + 1; offset++) {
                for (const bias of ["before", "after"] as const) {
                    if (sourceOffsetAt(projection, offset, bias) !== scan(projection, offset, bias)) {
                        throw new Error(`differs at ${offset}, ${bias}: ${JSON.stringify(markdown)}`);
                    }
                }
            }
        }
    });
});

describe("segmentIndexAt", () => {
    // Five segments: "Das ist " | ** | "fett" | ** | "."
    const bold = projectMarkdown("Das ist **fett**.");

    it("names the segment a position lies in", () => {
        expect(segmentIndexAt(bold, 3)).toBe(0);
        expect(segmentIndexAt(bold, 10)).toBe(2);
    });

    it("names the segment that starts at a seam, passing over marks that show nothing", () => {
        expect(segmentIndexAt(bold, 0)).toBe(0);
        expect(segmentIndexAt(bold, 8)).toBe(2);
        expect(segmentIndexAt(bold, 12)).toBe(4);
    });

    it("answers the end of the text with the number of segments", () => {
        expect(bold.segments).toHaveLength(5);
        expect(segmentIndexAt(bold, 13)).toBe(5);
        expect(segmentIndexAt(projectMarkdown(""), 0)).toBe(0);
    });
});

describe("plainOffsetAt", () => {
    const bold = projectMarkdown("Das ist **fett**.");

    it("is exact inside copied text", () => {
        expect(plainOffsetAt(bold, 3, "before")).toBe(3);
        expect(plainOffsetAt(bold, 12, "after")).toBe(10);
    });

    it("answers a position inside hidden markup with the place it is hidden at", () => {
        // Offset 9 is between the two opening asterisks.
        expect(plainOffsetAt(bold, 9, "before")).toBe(8);
        expect(plainOffsetAt(bold, 9, "after")).toBe(8);
    });

    it("answers a position inside markup that shows a sign with the sign's start or end", () => {
        // "- [ ] offen" -> "☐ offen"; offset 3 is inside "- [ ]".
        const task = projectMarkdown("- [ ] offen");

        expect(plainOffsetAt(task, 3, "before")).toBe(0);
        expect(plainOffsetAt(task, 3, "after")).toBe(1);
    });

    it("covers the start and the end of the Markdown", () => {
        expect(plainOffsetAt(bold, 0, "before")).toBe(0);
        expect(plainOffsetAt(bold, 17, "after")).toBe(13);
    });

    it("is the inverse of sourceOffsetAt inside copied text, on random documents", () => {
        const next = seededRandom(7);
        for (let run = 0; run < 300; run++) {
            const projection = projectMarkdown(randomMarkdown(next));
            for (const segment of projection.segments) {
                if (segment.kind !== "text" || segment.plainTo - segment.plainFrom < 2) {
                    continue;
                }
                const inside = segment.plainFrom + 1;
                const source = sourceOffsetAt(projection, inside, "before");

                expect(source).toBe(segment.sourceFrom + 1);
                expect(plainOffsetAt(projection, source, "before")).toBe(inside);
                expect(plainOffsetAt(projection, source, "after")).toBe(inside);
            }
        }
    });
});
