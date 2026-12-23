import * as plainTextModule from "../src/domain/plainText";
import { MAX_TEXT_LENGTH, canonicalPlainText, projectMarkdown, readMarkdown, toPlainText } from "../src/domain/plainText";
import { escapePlainText, plainTextToMarkdown, writePlainText } from "../src/domain/plainTextEscape";
import { LOOP_TIMEOUT_MS, randomEdit, randomMarkdown, seededRandom } from "./support/randomText";
import { escapeVectors, projectionVectors } from "./support/testVectors";

describe("the shared escape vectors", () => {
    it.each(escapeVectors.map((vector) => [vector.name, vector] as const))("%s", (_name, vector) => {
        const markdown = plainTextToMarkdown(vector.plainText);

        expect(markdown).toBe(vector.markdown);
        // What the vector promises: Markdown that means exactly the text.
        expect(toPlainText(vector.markdown)).toBe(canonicalPlainText(vector.plainText));
    });
});

describe("plainTextToMarkdown", () => {
    it("gives every plain text back, on random texts full of markup characters", () => {
        const next = seededRandom(2);
        for (let run = 0; run < 2000; run++) {
            // Half of the texts are plain texts of real documents, half are raw Markdown taken as text.
            const base = randomMarkdown(next);
            const plainText = randomEdit(next, next() < 0.5 ? toPlainText(base) : base);
            const markdown = plainTextToMarkdown(plainText);

            if (toPlainText(markdown) !== canonicalPlainText(plainText)) {
                throw new Error(`${JSON.stringify(plainText)} became ${JSON.stringify(markdown)}`);
            }
        }
    }, LOOP_TIMEOUT_MS);

    it("gives back the plain text of every projection vector", () => {
        for (const vector of projectionVectors) {
            expect(toPlainText(plainTextToMarkdown(vector.plainText))).toBe(vector.plainText);
        }
    });

    it("takes raw Markdown as text: none of it is formatting afterwards", () => {
        for (const vector of projectionVectors) {
            expect(toPlainText(plainTextToMarkdown(vector.markdown))).toBe(canonicalPlainText(vector.markdown));
        }
    });

    it("leaves ordinary prose without a single backslash", () => {
        const prose = [
            "Guten Tag Frau Beispiel,",
            "anbei erhalten Sie das Angebot Nr. 2026-0815 (gültig bis 31.12.) - wie besprochen.",
            "Preis: 1.250,00 € zzgl. 19 % USt.; Rückfragen an post@example.com oder +49 30 23125 000.",
            "Siehe https://example.com/angebot?id=5&lang=de#preise",
            "Punkt 1: erledigt! Punkt 2: offen? Punkt 3: \"später\" / 'nie'.",
        ].join("\n");

        expect(plainTextToMarkdown(prose)).toBe(prose);
    });

    it("writes line ends and angle brackets in their canonical form", () => {
        expect(plainTextToMarkdown("a\r\n<b>")).toBe("a\n‹b›");
    });

    it("writes what looks like a character reference so that it is none", () => {
        expect(plainTextToMarkdown("&nbsp; und &#13;")).toBe("＆nbsp; und ＆#13;");
        expect(toPlainText(plainTextToMarkdown("&nbsp; und &#13;"))).toBe("＆nbsp; und ＆#13;");
    });
});

describe("writePlainText", () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it("returns the Markdown and what reading it back gave", () => {
        const written = writePlainText("# kein Titel\nmit *Stern*");

        expect(written.markdown).toBe("\\# kein Titel\nmit \\*Stern\\*");
        expect(written.projection).toEqual(projectMarkdown(written.markdown));
        expect(written.projection?.text).toBe("# kein Titel\nmit *Stern*");
        expect(written.readBack).toBe(true);
    });

    it("writes the canonical form of the text, and gives positions in that", () => {
        const written = writePlainText("a\r\n<b> &amp; \u0001");

        expect(written.markdown).toBe("a\n‹b› ＆amp; \ufffd");
        expect(written.projection?.text).toBe("a\n‹b› ＆amp; \ufffd");
        expect(written.projection?.text).toBe(canonicalPlainText("a\r\n<b> &amp; \u0001"));
    });

    it("escapes everything when the Markdown cannot be read back, and says that it was not checked", () => {
        const text = "Ein *Satz* mit [Klammern] und 1. Punkt\n- Strich";
        const asked: string[] = [];
        const written = writePlainText(text, (markdown) => {
            asked.push(markdown);
            return null;
        });

        expect(written.projection).toBeNull();
        expect(written.readBack).toBe(false);
        expect(written.markdown).toBe("Ein \\*Satz\\* mit \\[Klammern\\] und 1\\. Punkt\n\\- Strich");
        // Read by the reader of this test instead: it means the text.
        expect(toPlainText(written.markdown)).toBe(text);
        // Asked for the light writing and for the full one; nothing in between to try.
        expect(asked).toHaveLength(2);
    });

    it("falls back to full escaping when reading fails, without throwing", () => {
        jest.spyOn(plainTextModule, "readMarkdown").mockReturnValue({ projection: null, failure: "unreadable" });

        expect(plainTextToMarkdown("a *b* c")).toBe("a \\*b\\* c");
        expect(writePlainText("a *b* c")).toEqual({ markdown: "a \\*b\\* c", projection: null, readBack: false });
    });

    it("falls back to full escaping on any error while reading back", () => {
        jest.spyOn(plainTextModule, "readMarkdown").mockImplementation(() => {
            throw new TypeError("a defect nobody foresaw");
        });

        expect(plainTextToMarkdown("a *b* c\n- d")).toBe("a \\*b\\* c\n\\- d");
        expect(writePlainText("a *b* c")).toEqual({ markdown: "a \\*b\\* c", projection: null, readBack: false });
    });

    it("hands on no projection that is not of the text", () => {
        const other = projectMarkdown("etwas anderes");
        const written = writePlainText("a *b* c", () => other);

        // Fully escaped, as nothing that was read back gave the text, and without a projection.
        expect(written.markdown).toBe("a \\*b\\* c");
        expect(written.projection).toBeNull();
        // It was read, though: that tells an error in the escaping from a text that was not checked.
        expect(written.readBack).toBe(true);
    });

    it("says whether the last of its attempts was read, not an earlier one", () => {
        const other = projectMarkdown("etwas anderes");
        // The light writing is read and is another text; what is tried after it is not read.
        let readings = 0;
        const written = writePlainText("a *b* c", () => (++readings === 1 ? other : null));

        // Lightly escaped, the one line that differed escaped fully, and all of it escaped fully.
        expect(readings).toBe(3);
        expect(written).toEqual({ markdown: "a \\*b\\* c", projection: null, readBack: false });
    });

    it("leaves an error to a reader that was handed in", () => {
        // On the first reading or on a later one.
        for (const failsAt of [1, 2]) {
            let readings = 0;
            const failing = (): null => {
                if (++readings === failsAt) {
                    throw new TypeError("the caller's own");
                }
                return null;
            };

            expect(() => writePlainText("a *b* c", failing)).toThrow("the caller's own");
        }
    });

    it("does not read Markdown that is longer than the limit", () => {
        const text = "*".repeat(6_000);
        const written = writePlainText(text);

        // Twelve thousand characters once escaped: too long to be read back.
        expect(written.markdown).toBe("\\*".repeat(6_000));
        expect(written.projection).toBeNull();
        expect(written.readBack).toBe(false);
    });

    it("keeps to the limit that reading keeps to, counted the same way", () => {
        const read = jest.spyOn(plainTextModule, "readMarkdown");

        // At the limit and one over it.
        const fits = writePlainText("x".repeat(MAX_TEXT_LENGTH));
        expect(fits.projection?.text).toHaveLength(MAX_TEXT_LENGTH);
        expect(writePlainText(`${"x".repeat(MAX_TEXT_LENGTH)}y`)).toEqual({
            markdown: `${"x".repeat(MAX_TEXT_LENGTH)}y`,
            projection: null,
            readBack: false,
        });

        // A line end counts as one, as a column returns it or not: 9,995 units either way.
        const lines = `${"a\r\n".repeat(4_990)}${"x".repeat(15)}`;
        const written = writePlainText(lines);
        expect(written.markdown).toBe(lines.replace(/\r\n/g, "\n"));
        expect(written.projection?.text).toBe(written.markdown);
        expect(plainTextToMarkdown(lines)).toBe(written.markdown);

        // Every reading went through the one function that decides, with its own limit.
        const readings = [...read.mock.calls];
        read.mockRestore();
        // The text that is too long is handed over twice, lightly and fully escaped, and not looked at.
        expect(readings.map(([markdown]) => markdown.length)).toEqual([10_000, 10_001, 10_001, 9_995, 9_995]);
        for (const [markdown, maxLength] of readings) {
            expect(maxLength).toBeUndefined();
            expect(readMarkdown(markdown).failure).toBe(markdown.length > MAX_TEXT_LENGTH ? "too-long" : null);
        }
    });

    it("gives a text back from full escaping alone, on random texts", () => {
        // What is written when nothing can be read back has to be right
        // without a check. Here it is checked.
        const next = seededRandom(11);
        for (let run = 0; run < 2000; run++) {
            const base = randomMarkdown(next);
            const plainText = randomEdit(next, next() < 0.5 ? toPlainText(base) : base);
            const written = writePlainText(plainText, () => null);

            if (toPlainText(written.markdown) !== canonicalPlainText(plainText)) {
                throw new Error(`${JSON.stringify(plainText)} became ${JSON.stringify(written.markdown)}`);
            }
        }
    }, LOOP_TIMEOUT_MS);

    it("uses the reader it is given and no other", () => {
        const read = jest.spyOn(plainTextModule, "readMarkdown");
        const own = jest.fn((markdown: string) => projectMarkdown(markdown));

        writePlainText("# a\n*b*", own);

        expect(own).toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
    });
});

describe("escapePlainText", () => {
    it("escapes at the start of a line only what would open a block there", () => {
        expect(escapePlainText("# Titel", "light", true)).toBe("\\# Titel");
        expect(escapePlainText("- Punkt", "light", true)).toBe("\\- Punkt");
        expect(escapePlainText("1. Punkt", "light", true)).toBe("1\\. Punkt");
    });

    it("leaves the same characters alone in the middle of a line", () => {
        expect(escapePlainText("# Titel", "light", false)).toBe("# Titel");
        expect(escapePlainText("- Punkt", "light", false)).toBe("- Punkt");
        expect(escapePlainText("1. Punkt", "light", false)).toBe("1. Punkt");
    });

    it("treats every further line of a piece as the start of a line", () => {
        expect(escapePlainText("mitten\n# Titel\n- Punkt", "light", false)).toBe("mitten\n\\# Titel\n\\- Punkt");
    });

    it("escapes inline markup wherever it stands", () => {
        expect(escapePlainText("a *b* `c` [d] e|f", "light", false)).toBe("a \\*b\\* \\`c\\` \\[d\\] e\\|f");
    });

    it("leaves an underscore inside a word and escapes one at its edge", () => {
        expect(escapePlainText("a_b _c_ d_", "light", false)).toBe("a_b \\_c\\_ d\\_");
    });

    it("escapes tildes and equals signs only where they come in pairs", () => {
        expect(escapePlainText("~5 = 5, ~~x~~ ==y==", "light", false)).toBe("~5 = 5, \\~\\~x\\~\\~ \\=\\=y\\=\\=");
    });

    it("escapes an ampersand only where it starts a character reference", () => {
        // Canonical plain text holds no such thing. A piece of it may, once it
        // stands in front of what the Markdown already holds.
        expect(escapePlainText("A&B &amp; &#65; &#x41; & Co", "light", false)).toBe("A&B \\&amp; \\&#65; \\&#x41; & Co");
    });

    it("keeps four columns of indentation from becoming code", () => {
        expect(escapePlainText("    Text", "light", true)).toBe("&#32;   Text");
        expect(escapePlainText("\tText", "light", true)).toBe("&#9;Text");
        expect(escapePlainText("  \tText", "full", true)).toBe("&#32; \tText");
        expect(escapePlainText("   Text", "light", true)).toBe("   Text");
    });

    it("leaves a line of blanks alone", () => {
        expect(escapePlainText("      ", "light", true)).toBe("      ");
        expect(escapePlainText("", "full", true)).toBe("");
    });

    it("escapes every ASCII punctuation mark at full strength, and nothing else", () => {
        expect(escapePlainText("a-b.c!d (e) é•│ 1", "full", false)).toBe("a\\-b\\.c\\!d \\(e\\) é•│ 1");
    });

    it("gives the text back at either strength", () => {
        const text = "# a *b* _c_ `d` [e](f) <g> | ~~h~~ ==i== &amp; 1. j\n- k\n    l\n---\n===";
        for (const strength of ["light", "full"] as const) {
            expect(toPlainText(escapePlainText(text, strength, true))).toBe(canonicalPlainText(text));
        }
    });
});
