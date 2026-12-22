import { canonicalPlainText, toPlainText } from "../src/domain/plainText";
import { escapePlainText, plainTextToMarkdown } from "../src/domain/plainTextEscape";
import { randomEdit, randomMarkdown, seededRandom } from "./support/randomText";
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
    });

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
            "Preis: 1.250,00 € zzgl. 19 % USt.; Rückfragen an post@example.com oder +49 30 1234567.",
            "Siehe https://example.com/angebot?id=5&lang=de#preise",
            "Punkt 1: erledigt! Punkt 2: offen? Punkt 3: \"später\" / 'nie'.",
        ].join("\n");

        expect(plainTextToMarkdown(prose)).toBe(prose);
    });

    it("writes line ends and angle brackets in their canonical form", () => {
        expect(plainTextToMarkdown("a\r\n<b>")).toBe("a\n‹b›");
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
