import { markdownParser } from "../src/domain/markdownSyntax";
import { applyOutsideChange } from "../src/domain/outsideChanges";
import type { OutsideChangeLimits, OutsideChangeResult } from "../src/domain/outsideChanges";
import * as plainTextModule from "../src/domain/plainText";
import * as plainTextEscapeModule from "../src/domain/plainTextEscape";
import {
    MAX_TEXT_LENGTH,
    canonicalMarkdown,
    canonicalPlainText,
    projectMarkdown,
    readMarkdown,
    sourceOffsetAt,
    toPlainText,
} from "../src/domain/plainText";
import type { MarkdownReading, PlainTextProjection } from "../src/domain/plainText";
import { diffText } from "../src/domain/textDiff";
import type { TextChange } from "../src/domain/textDiff";
import { LINK_DEFINITION, LOOP_TIMEOUT_MS, namesOf, randomEdit, randomLink, randomMarkdown, seededRandom } from "./support/randomText";
import { outsideChangeVectors } from "./support/testVectors";

/**
 * A clock that stands still. The vectors and every test that goes through a
 * large document or through many take their time from it, so that none of them
 * depends on how busy the machine is.
 */
const STILL: OutsideChangeLimits = { now: () => 0 };

/** Room for the tests that are about something else than the limit on length, or on time. */
const ROOMY: OutsideChangeLimits = { ...STILL, maxLength: 5_000_000 };

/**
 * The kind of block a position of a plain text lies in, if it is one that
 * takes in lines; null if it is not. Looked up block by block. The kinds are
 * the names the parser has — a list with bullets and one with numbers are two —
 * and of the two blocks it calls a quote, the hint block is one of its own.
 */
function joiningKindAt(projection: PlainTextProjection, plainOffset: number): string | null {
    const source = sourceOffsetAt(projection, plainOffset, "after");
    const block = projection.blocks.find((candidate) => candidate.from <= source && source < candidate.to);
    if (block === undefined || !["Table", "Blockquote", "BulletList", "OrderedList"].includes(block.name)) {
        return null;
    }
    return block.hint ? "hint block" : block.name;
}

/**
 * The lines a table, a quote, a hint block or a list took in, worked out the
 * slow way: character by character, with a note for each of where it came
 * from.
 *
 * A line was where the first of its characters was that is still there. A
 * line that is new as a whole was nowhere when it came with a line break or
 * replaced nothing, and else where the text was that it replaced. A line is
 * taken in when it was nowhere, or in no block of the kind it is in now.
 */
function joinedTheSlowWay(markdown: string, resultMarkdown: string): { from: number; to: number }[] {
    const before = projectMarkdown(canonicalMarkdown(markdown));
    const after = projectMarkdown(resultMarkdown);

    // For every character of the new text: where it stood in the old one, and
    // for new text the change that brought it and where the text it replaced began.
    const stood: number[] = [];
    const brought: (TextChange | null)[] = [];
    let old = 0;
    for (const change of diffText(before.text, after.text)) {
        for (; old < change.from; old++) {
            stood.push(old);
            brought.push(null);
        }
        stood.push(...new Array<number>(change.insert.length).fill(change.from));
        brought.push(...new Array<TextChange>(change.insert.length).fill(change));
        old = change.to;
    }
    for (; old < before.text.length; old++) {
        stood.push(old);
        brought.push(null);
    }

    const joined: { from: number; to: number }[] = [];
    let from = 0;
    for (const line of after.text.split("\n")) {
        const to = from + line.length;
        const kind = line.trim() === "" ? null : joiningKindAt(after, from);
        if (kind !== null) {
            const origins = brought.slice(from, to);
            const firstKept = origins.indexOf(null);
            const change = origins[0] ?? null;
            const added = firstKept === -1 && change !== null && (change.insert.includes("\n") || change.to === change.from);
            const was = stood[from + Math.max(firstKept, 0)] ?? 0;
            if (added || joiningKindAt(before, was) !== kind) {
                joined.push({ from, to });
            }
        }
        from = to + 1;
    }
    return joined;
}

/**
 * Fails unless a result keeps the one promise that matters: its Markdown has
 * exactly the plain text the column holds. Also checks that everything else it
 * says is consistent.
 */
function expectSoundResult(markdown: string, plainText: string, result: OutsideChangeResult): void {
    const { projection, ...said } = result;
    const context = `${JSON.stringify(markdown)} + ${JSON.stringify(plainText)} => ${JSON.stringify(said)}`;
    const text = result.plainText;

    if (text !== canonicalPlainText(plainText)) {
        throw new Error(`the result names another plain text: ${context}`);
    }
    // Read here, by the test, whether or not the result was read back.
    const read = projectMarkdown(result.markdown);
    if (read.text !== text) {
        throw new Error(`the Markdown does not have the plain text: ${context}`);
    }
    if (projection !== null && JSON.stringify(projection) !== JSON.stringify(read)) {
        throw new Error(`the projection is not the one of the Markdown: ${context}`);
    }
    if (projection === null && result.outcome !== "replaced") {
        throw new Error(`a result that kept formatting was not read back: ${context}`);
    }

    let position = 0;
    for (const range of result.unformatted) {
        if (range.from < position || range.to <= range.from || range.to > text.length) {
            throw new Error(`the stretches are not in order, empty or outside the text: ${context}`);
        }
        position = range.to;
    }

    const lost = result.unformatted.length > 0;
    const says = result.outcome === "partly" || (result.outcome === "replaced" && text !== "");
    if (lost !== says) {
        throw new Error(`the outcome and the stretches disagree: ${context}`);
    }
    if (result.outcome === "unchanged" && result.markdown !== canonicalMarkdown(markdown)) {
        throw new Error(`"unchanged" changed the Markdown: ${context}`);
    }
    if ((result.reason !== null) !== (result.outcome === "replaced")) {
        throw new Error(`the outcome and the reason disagree: ${context}`);
    }
    if (result.reason === "rewritten" && projection === null) {
        throw new Error(`a text that was not read back is called rewritten: ${context}`);
    }

    position = 0;
    for (const line of result.joined) {
        const whole =
            (line.from === 0 || text[line.from - 1] === "\n") && (line.to === text.length || text[line.to] === "\n");
        const content = text.slice(line.from, line.to);
        if (line.from < position || !whole || content.includes("\n") || content.trim() === "") {
            throw new Error(`a joined line is not one line of the text, or out of order: ${context}`);
        }
        position = line.to;
    }
    if (result.joined.length > 0 && result.outcome !== "carried" && result.outcome !== "partly") {
        throw new Error(`lines joined a block in a document that kept none: ${context}`);
    }
    if (result.outcome === "carried" || result.outcome === "partly") {
        const slow = joinedTheSlowWay(markdown, result.markdown);
        if (JSON.stringify(result.joined) !== JSON.stringify(slow)) {
            throw new Error(`the joined lines are ${JSON.stringify(slow)} the slow way: ${context}`);
        }
    }
}

/** The stretches of the result's plain text that lost their formatting, as text. */
function lostText(result: OutsideChangeResult): string[] {
    return result.unformatted.map((range) => result.plainText.slice(range.from, range.to));
}

/** The lines of the result's plain text that the block in front of them took in. */
function joinedText(result: OutsideChangeResult): string[] {
    return result.joined.map((range) => result.plainText.slice(range.from, range.to));
}

/** Every Markdown that is read from here on, in order. The readings themselves are the real ones. */
function watchReadings(): string[] {
    const read = plainTextModule.readMarkdown;
    const seen: string[] = [];
    jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((markdown, maxLength) => {
        seen.push(markdown);
        return read(markdown, maxLength);
    });
    return seen;
}

/**
 * Ten blocks, two of them headings with a word in small letters now. A level 1
 * heading has capitals only, so it cannot stay one: placed one by one, with
 * many readings.
 */
function resistingDocument(): { markdown: string; plainText: string } {
    const resists = (index: number): boolean => index === 3 || index === 7;
    const markdown = Array.from({ length: 10 }, (_value, index) => `${resists(index) ? "# " : ""}**${index}** Wort dazu`).join(
        "\n\n",
    );
    return { markdown, plainText: toPlainText(markdown).replace(/DAZU/g, "dazu") };
}

/** Three blocks, the first a heading with a word in small letters now: it is written anew as text, all sixty characters of it. */
function longParagraphDocument(): { markdown: string; plainText: string } {
    const sentence = "Ein ganzer Satz, der nach der Änderung als Text dasteht";
    const markdown = [`# **1** ${sentence}`, `**2** ${sentence}`, "**3** Ende"].join("\n\n");
    return { markdown, plainText: toPlainText(markdown).replace("DASTEHT", "dasteht") };
}

/** Two footnotes and a line behind their list: the footnotes become text, and the list is written anew. */
function footnoteDocument(): { markdown: string; plainText: string } {
    const markdown = "# Titel\n\nEin **Satz**[^a] und noch einer[^b].\n\n[^a]: Erste\n[^b]: Zweite";
    return { markdown, plainText: `${toPlainText(markdown)}\nAngehängt` };
}

/**
 * The address the one link in a document opens, null when there is none left.
 * Read off the syntax tree, where the address of a link is its last one. An
 * address in the text is a link to itself and not looked for.
 */
function openedBy(markdown: string): string | null {
    let opened: string | null = null;
    markdownParser.parse(markdown).iterate({
        enter: ({ name, node }) => {
            if (name === "Link" || name === "Autolink") {
                const address = node.getChildren("URL").pop();
                const byReference = node.getChild("LinkLabel") !== null || address === undefined;
                opened = byReference ? "https://example.com/r" : markdown.slice(address.from, address.to).replace(/^<|>$/g, "");
            }
        },
    });
    return opened;
}

/** How many bold or coloured stretches, pieces of code and links there are in a line. */
function marksIn(markdown: string): number {
    const names: string[] = [];
    markdownParser.parse(markdown).iterate({ enter: ({ name }) => void names.push(name) });
    return names.filter((name) => /^(?:StrongEmphasis|Emphasis|Highlight|InlineCode|Link|Autolink)$/.test(name)).length;
}

describe("the shared outside change vectors", () => {
    it.each(outsideChangeVectors.map((vector) => [vector.name, vector] as const))("%s", (_name, vector) => {
        const result = applyOutsideChange(vector.markdown, vector.plainText, STILL);

        expect({
            markdown: result.markdown,
            plainText: result.plainText,
            outcome: result.outcome,
            reason: result.reason,
            unformatted: result.unformatted.map((range) => [range.from, range.to]),
            joined: result.joined.map((range) => [range.from, range.to]),
        }).toEqual(vector.result);
        expectSoundResult(vector.markdown, vector.plainText, result);
    });

    it("are themselves sound: each result's Markdown has the result's plain text", () => {
        for (const vector of outsideChangeVectors) {
            expect(toPlainText(vector.result.markdown)).toBe(vector.result.plainText);
            expect(vector.result.plainText).toBe(canonicalPlainText(vector.plainText));
        }
    });

    it("cover every outcome, and lines that joined a block", () => {
        const outcomes = new Set(outsideChangeVectors.map((vector) => vector.result.outcome));
        expect([...outcomes].sort()).toEqual(["carried", "partly", "replaced", "unchanged"]);
        expect(outsideChangeVectors.filter((vector) => vector.result.joined.length > 0).length).toBeGreaterThanOrEqual(4);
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
            reason: null,
            unformatted: [],
            joined: [],
            projection: projectMarkdown(markdown),
        });
    });

    it("takes Markdown with the line ends Dataverse returns for the same Markdown", () => {
        const result = applyOutsideChange("# Titel\r\n\r\n**fett**\r\n", "TITEL\r\n\r\nfett\r\n");

        expect(result).toMatchObject({ markdown: "# Titel\n\n**fett**\n", plainText: "TITEL\n\nfett\n", outcome: "unchanged" });

        // And carries a change into it like into any other.
        const changed = applyOutsideChange("# Titel\r\n\r\n**fett**", "TITEL\r\n\r\nfetter");
        expect(changed).toMatchObject({ markdown: "# Titel\n\n**fetter**", outcome: "carried" });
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
        // The list in front of the line took it in, and the result says so.
        expect(joinedText(result)).toEqual(["Status: versendet"]);
    });

    it("says which added lines the block in front of them took in", () => {
        const table = applyOutsideChange("| a | b |\n|---|---|\n| 1 | 2 |", "a\tb\n1\t2\nStatus: versendet\nNoch eine");
        expect(table.outcome).toBe("carried");
        expect(table.markdown).toBe("| a | b |\n|---|---|\n| 1 | 2 |\nStatus: versendet\nNoch eine");
        expect(joinedText(table)).toEqual(["Status: versendet", "Noch eine"]);

        expect(joinedText(applyOutsideChange("> Zitat", "│ Zitat\nneu"))).toEqual(["neu"]);
        expect(joinedText(applyOutsideChange("> [!TIP]\n> Rat", "Tipp: Rat\nneu"))).toEqual(["neu"]);
        expect(joinedText(applyOutsideChange("1. a\n2. b", "1. a\n2. b\nneu"))).toEqual(["neu"]);
        expect(joinedText(applyOutsideChange("- a\n- b\n\nEnde", "• a\nneu\n• b\n\nEnde"))).toEqual(["neu"]);
    });

    it("says which lines slid into a block because what kept them apart went away", () => {
        const table = "| a | b |\n|---|---|\n| 1 | 2 |";

        // The empty line removed: nothing was added, and both lines are rows now.
        const removed = applyOutsideChange(`${table}\n\nText\nmehr\n\nEnde`, "a\tb\n1\t2\nText\nmehr\n\nEnde");
        expect(removed).toMatchObject({ markdown: `${table}\nText\nmehr\n\nEnde`, outcome: "carried" });
        expect(joinedText(removed)).toEqual(["Text", "mehr"]);

        // The empty line filled: the new line and the one it had kept apart.
        const filled = applyOutsideChange(`${table}\n\nText`, "a\tb\n1\t2\nneu\nText");
        expect(filled).toMatchObject({ markdown: `${table}\nneu\nText`, outcome: "carried" });
        expect(joinedText(filled)).toEqual(["neu", "Text"]);

        expect(joinedText(applyOutsideChange("- a\n- b\n\nText", "• a\n• b\nText"))).toEqual(["Text"]);
        expect(joinedText(applyOutsideChange("1. a\n2. b\n\nText\n\nEnde", "1. a\n2. b\nText\n\nEnde"))).toEqual(["Text"]);
        expect(joinedText(applyOutsideChange("> Zitat\n\nText", "│ Zitat\nText"))).toEqual(["Text"]);
        expect(joinedText(applyOutsideChange("> [!NOTE]\n> Achtung\n\nText", "Hinweis: Achtung\nText"))).toEqual(["Text"]);
        // Text typed into the empty line of a list, without a line break of its own.
        expect(joinedText(applyOutsideChange("- a\n\n- b", "• a\nneu\n• b"))).toEqual(["neu"]);
        // An indented paragraph further down belongs to the item as well, once the first one does.
        expect(joinedText(applyOutsideChange("- a\n\nText\n\n  mehr", "• a\nText\n\n  mehr"))).toEqual(["Text", "  mehr"]);

        // The item and the paragraph under it changed in one go, the empty line
        // between them gone: the line starts with new text and goes on with
        // text of the paragraph.
        const both = applyOutsideChange("- a\n\nAbsatz", "• Z\nXbsatz");
        expect(both).toMatchObject({ markdown: "- Z\nXbsatz", outcome: "carried" });
        expect(joinedText(both)).toEqual(["Xbsatz"]);
        const row = applyOutsideChange(`${table}\n\nText`, "a\tb\n1\tZ\nXext");
        expect(row).toMatchObject({ markdown: "| a | b |\n|---|---|\n| 1 | Z\nXext", outcome: "carried" });
        expect(joinedText(row)).toEqual(["Xext"]);
    });

    it("reports no line that was in the block before, however it changed", () => {
        // A whole row typed over, a whole item, a whole line of a quote.
        const row = applyOutsideChange("| a | b |\n|---|---|\n| 1 | 2 |", "a\tb\nneu");
        expect(row).toMatchObject({ markdown: "| a | b |\n|---|---|\n| neu |", outcome: "partly", joined: [] });
        expect(applyOutsideChange("- a\n- b", "• a\n• neu").joined).toEqual([]);
        expect(applyOutsideChange("> a\n> b", "│ a\n│ neu").joined).toEqual([]);
        // Lines in front of the changed one, and behind it.
        expect(applyOutsideChange("- a\n- b\n- c", "• a\n• neu\n• c").joined).toEqual([]);
        // An item split in two lines, the second starting with new text: it goes on with text of the item.
        expect(applyOutsideChange("- a b", "• a\nneu b")).toMatchObject({ markdown: "- a\nneu b", joined: [] });
        // Two paragraphs that became one: no block took anything in.
        expect(applyOutsideChange("Absatz\n\nText", "Absatz\nText")).toMatchObject({ outcome: "carried", joined: [] });
        expect(applyOutsideChange("# Titel\n\nText", "TITEL\nText").joined).toEqual([]);
    });

    it("says which lines went from a block of one kind into a block of another", () => {
        // The empty line between a list and a quote removed, and the bar of
        // the quote with it: the line goes on the item now.
        const item = applyOutsideChange("- a\n\n> b", "• a\nb");
        expect(item).toMatchObject({ markdown: "- a\nb", outcome: "carried", joined: [{ from: 4, to: 5 }] });

        // A quote that slid into the hint block in front of it ...
        const hint = applyOutsideChange("> [!NOTE]\n> a\n\n> b", "Hinweis: a\n│ b");
        expect(hint).toMatchObject({ markdown: "> [!NOTE]\n> a\n> b", outcome: "carried" });
        expect(joinedText(hint)).toEqual(["│ b"]);
        // ... and a hint block that cannot be one behind the line of a quote.
        const quote = applyOutsideChange("> a\n\n> [!NOTE]\n> b", "│ a\nHinweis: b");
        expect(quote).toMatchObject({ markdown: "> a\nHinweis: b", outcome: "partly" });
        expect(joinedText(quote)).toEqual(["Hinweis: b"]);

        // An item with a number that goes on the item with a bullet in front of
        // it, and an item that lost its bullet under one with a number.
        const numbered = applyOutsideChange("- a\n\n2. b", "• a\n2. b");
        expect(numbered).toMatchObject({ markdown: "- a\n2. b", outcome: "carried" });
        expect(joinedText(numbered)).toEqual(["2. b"]);
        expect(joinedText(applyOutsideChange("1. a\n\n- b", "1. a\nb"))).toEqual(["b"]);
    });

    it("reports no line that went from a block into another of its kind", () => {
        // Two quotes that became one, two lists.
        expect(applyOutsideChange("> a\n\n> b", "│ a\n│ b")).toMatchObject({ markdown: "> a\n> b", outcome: "carried", joined: [] });
        expect(applyOutsideChange("- a\n\n\n- b", "• a\n• b")).toMatchObject({ outcome: "carried", joined: [] });
        // A block of another kind right behind one, each still its own.
        expect(applyOutsideChange("> a\n\n- b", "│ a\n• b")).toMatchObject({ markdown: "> a\n- b", joined: [] });
        expect(applyOutsideChange("1. a\n\n- b", "1. a\n• b")).toMatchObject({ markdown: "1. a\n- b", joined: [] });
        expect(applyOutsideChange("| a |\n|---|\n| 1 |\n\n> b", "a\n1\n│ b").joined).toEqual([]);
    });

    it("counts a row typed over with two lines as lines that were added", () => {
        const result = applyOutsideChange("| a | b |\n|---|---|\n| 1 | 2 |\n\nText", "a\tb\nx\ny\n\nText");

        expect(result.outcome).toBe("partly");
        expect(joinedText(result)).toEqual(["x", "y"]);
    });

    it("reports no line that stands on its own, or that only changed", () => {
        // Behind a blank line, under a paragraph, under a heading, in front of the block.
        expect(applyOutsideChange("| a |\n|---|\n| 1 |", "a\n1\n\nneu").joined).toEqual([]);
        expect(applyOutsideChange("**Absatz**", "Absatz\nneu").joined).toEqual([]);
        expect(applyOutsideChange("# Titel", "TITEL\nneu").joined).toEqual([]);
        expect(applyOutsideChange("- a\n- b", "neu\n\n• a\n• b").joined).toEqual([]);
        // A row that was there before, a line that grew, a blank line.
        expect(applyOutsideChange("| a |\n|---|\n| 1 |", "a\n1 und mehr").joined).toEqual([]);
        expect(applyOutsideChange("> a\n> b", "│ a\n│ b dazu").joined).toEqual([]);
        expect(applyOutsideChange("- a\n- b", "• a\n• b\n").joined).toEqual([]);
        expect(applyOutsideChange("- a\n- b", "• a\n\n• b")).toMatchObject({ markdown: "- a\n\n- b", joined: [] });
        expect(applyOutsideChange("- a\n- b", "• a\n \n• b").joined).toEqual([]);
    });

    it("places a joined line where it stands once other changes are made too", () => {
        const result = applyOutsideChange("**Vorab** Text\n\n> Zitat", "Vorab langer Text\n\n│ Zitat\nneu");

        expect(result.markdown).toBe("**Vorab** langer Text\n\n> Zitat\nneu");
        expect(result.joined).toEqual([{ from: 27, to: 30 }]);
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

    it("lets only the block that cannot keep its formatting give it up", () => {
        const markdown = "# Der **neue** Titel\n\nSiehe *dort*.\n\n- **eins**\n- zwei";
        const result = applyOutsideChange(markdown, "DER NEUE Titel\n\nSiehe dort.\n\n• eins\n• zwei");

        expect(result.markdown).toBe("DER NEUE Titel\n\nSiehe *dort*.\n\n- **eins**\n- zwei");
        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["DER NEUE Titel"]);
    });

    it("lets only the link that cannot stay one give up its formatting", () => {
        for (const [markdown, from, to, expected, lost] of [
            // Its address deleted, or half of the signs around it.
            ["Siehe **heute** [Handbuch](https://example.com) *dort*.", " (https://example.com)", "", "Siehe **heute** Handbuch *dort*.", "Handbuch"],
            ["Siehe **heute** [Handbuch](https://example.com) *dort*.", "com)", "com", "Siehe **heute** Handbuch (https://example.com *dort*.", "Handbuch (https://example.com"],
            // The address that is its text changed: in bold, in a hint block, in a footnote, in a heading.
            ["**Web: [www.example.com](https://www.example.com/)** *dort*", "com", "org", "**Web: www.example.org** *dort*", "www.example.org"],
            ["> [!NOTE]\n> **Web** [www.example.com](https://www.example.com/)", "com", "org", "> [!NOTE]\n> **Web** www.example.org", "www.example.org"],
            ["**Satz**[^1]\n\n[^1]: *Web* [www.example.com](https://www.example.com/)", "com", "org", "**Satz**[^1]\n\n[^1]: *Web* www.example.org", "www.example.org"],
            ["# Das *Web* [www.example.com](https://www.example.com/)", "com", "org", "# Das *Web* www.example.org", "www.example.org"],
            ["**Web** <https://example.com/a>.", "/a.", "/a.b", "**Web** https://example.com/a.b", "https://example.com/a.b"],
            // Another link next to it stays one.
            [
                "[m@example.com](mailto:m@example.com), [n@example.com](mailto:n@example.com)",
                "m@",
                "k@",
                "k@example.com, [n@example.com](mailto:n@example.com)",
                "k@example.com",
            ],
        ] as const) {
            const plainText = toPlainText(markdown).replace(from, to);
            const result = applyOutsideChange(markdown, plainText, STILL);

            expect({ markdown: result.markdown, lost: lostText(result) }).toEqual({ markdown: expected, lost: [lost] });
            expect(result.outcome).toBe("partly");
            expectSoundResult(markdown, plainText, result);
        }
    });

    it("lets the block give up its formatting where giving up the link is not enough", () => {
        // As text, the address would take the capitals of the heading.
        const markdown = "**Vorab**\n\n# Siehe *hier* [example.com/a](https://example.com/a)";
        const result = applyOutsideChange(markdown, "Vorab\n\nSIEHE HIER example.com/b", STILL);

        expect(result.markdown).toBe("**Vorab**\n\nSIEHE HIER example.com/b");
        expect(lostText(result)).toEqual(["SIEHE HIER example.com/b"]);
    });

    it("lets fifty links that cannot stay give up their formatting with four readings", () => {
        const document = Array.from(
            { length: 50 },
            (_value, index) => `**${index}** Mail an [m${index}@example.com](mailto:m${index}@example.com) und *weiter* im Text.`,
        ).join("\n\n");
        const text = toPlainText(document);

        for (const [change, outcome, readings] of [
            // Another address: the Markdown, all changes, the links as text, all changes again.
            [(address: string) => `k${address.slice(1)}`, "partly", 4],
            [(address: string) => `vor${address}`, "partly", 4],
            // The same address: at the first go, inside the link and in front of it.
            [(address: string) => `mailto:${address}`, "carried", 2],
            [(address: string) => `E-Mail:${address}`, "carried", 2],
            [(address: string) => `(${address})`, "carried", 2],
        ] as const) {
            const plainText = text.replace(/m\d+@example\.com/g, change);
            const seen = watchReadings();
            const result = applyOutsideChange(document, plainText, STILL);
            jest.restoreAllMocks();

            expect(result).toMatchObject({ outcome, reason: null });
            expect(result.unformatted).toHaveLength(outcome === "partly" ? 50 : 0);
            expect(result.markdown.split("**")).toHaveLength(1 + 2 * 50);
            expect(result.markdown.split("*weiter*")).toHaveLength(1 + 50);
            expect(seen).toHaveLength(readings);
            expectSoundResult(document, plainText, result);
        }
    });

    it("changes two cells of one row of a table and leaves the border between them", () => {
        const result = applyOutsideChange("| a | b |\n| --- | --- |\n| **1** | *2* |", "a\tb\n3\t4", STILL);

        expect(result).toMatchObject({ markdown: "| a | b |\n| --- | --- |\n| **3** | *4* |", outcome: "carried" });
    });

    it("says so whenever markup goes with the text that was typed over, on random lines", () => {
        const marks = ["StrongEmphasis", "Emphasis", "Strikethrough", "Highlight", "InlineCode", "Link", "Autolink"];
        const count = (markdown: string): number => {
            let found = 0;
            markdownParser.parse(markdown).iterate({
                enter: ({ name }) => {
                    found += marks.includes(name) ? 1 : 0;
                },
            });
            return found;
        };
        const words = [
            "eins", "zwei", "**drei**", "*vier*", "`fünf`", "~~sechs~~", "==sieben==", "**acht *neun* zehn**", "<name@example.com>",
            "[www.example.com](https://www.example.com/)", "[Wort](https://example.com/a)", "[](https://example.com/b)", "a\\_b", "AT&amp;T",
        ];
        const next = seededRandom(47);
        const some = (from: readonly string[]): string => from[Math.floor(next() * from.length)] ?? "";
        const reached = { lost: 0, kept: 0 };

        for (let run = 0; run < 3000; run++) {
            const markdown = Array.from({ length: 3 + Math.floor(next() * 4) }, () => some(words)).join(" ");
            const text = toPlainText(markdown);
            const from = Math.floor(next() * text.length);
            const to = from + Math.floor(next() * (text.length - from + 1));
            const plainText = `${text.slice(0, from)}${some(["neu", "x y", "Ende", "7"])}${text.slice(to)}`;
            const result = applyOutsideChange(markdown, plainText, STILL);

            expectSoundResult(markdown, plainText, result);
            // Text that was only removed leaves nothing to point at.
            const removed = diffText(text, plainText).every((change) => change.insert === "");
            const lost = count(result.markdown) < count(markdown) && !removed;
            expect({ markdown, plainText, result: result.markdown, silent: lost && result.unformatted.length === 0 }).toEqual({
                markdown,
                plainText,
                result: result.markdown,
                silent: false,
            });
            reached[lost ? "lost" : "kept"]++;
        }
        expect(Math.min(reached.lost, reached.kept)).toBeGreaterThan(200);
    }, LOOP_TIMEOUT_MS);

    it("says so when a formatted word stands on the other side of a link now", () => {
        const link = "[a@example.com](mailto:a@example.com)";
        const result = applyOutsideChange(`**Dringend** ${link}`, "a@example.com Dringend", STILL);

        expect(result).toMatchObject({ markdown: `${link} Dringend`, outcome: "partly" });
        expect(lostText(result)).toEqual([" Dringend"]);
    });

    it("says so in the line it happened in, and also when the changes are made one by one", () => {
        const [a, b] = ["[a@example.com](mailto:a@example.com)", "[b@example.com](mailto:b@example.com)"];
        const markdown = `${a} hier\n\n${a}, ${b}\n\n${a} dort`;
        const plainText = "Neu: a@example.com hier\n\nb@example.com, a@example.com\n\nNeu: a@example.com dort";
        const lines = `Neu: ${a} hier\n\n${b}, a@example.com\n\nNeu: ${a} dort`;

        const atOnce = applyOutsideChange(markdown, plainText, STILL);
        // The end of the bold word is not where the first try looks for it.
        const oneByOne = applyOutsideChange(`${markdown}\n\n**fett** weg`, `${plainText}\n\nfett`, STILL);

        expect(atOnce).toMatchObject({ markdown: lines, outcome: "partly" });
        expect(lostText(atOnce)).toEqual([", a@example.com"]);
        expect(oneByOne).toMatchObject({ markdown: `${lines}\n\n**fett**`, outcome: "partly" });
        expect(lostText(oneByOne)).toEqual([", a@example.com"]);
    });

    it("does not report what was only removed next to a link, nor what was only added there", () => {
        const a = "[a@example.com](mailto:a@example.com)";

        const removed = applyOutsideChange(`**Mail** an ${a}, *sofort*.`, "an a@example.com.", STILL);
        const added = applyOutsideChange(`an ${a} alt`, "Mail an a@example.com neu", STILL);
        const both = applyOutsideChange(`an ${a} alt`, "Mail an a@example.com", STILL);

        expect(removed).toMatchObject({ markdown: `an ${a}.`, outcome: "carried", unformatted: [] });
        expect(added).toMatchObject({ markdown: `Mail an ${a} neu`, outcome: "carried", unformatted: [] });
        expect(both).toMatchObject({ markdown: `Mail an ${a}`, outcome: "carried", unformatted: [] });
    });

    it("says so whenever words around a link lose their formatting by changing places, on random lines", () => {
        const words = [
            "eins", "zwei", "**drei**", "*vier*", "`fünf`", "==sieben==", "**acht *neun* zehn**", "<name@example.com>",
            "[www.example.com](https://www.example.com/)", "[a@example.com](mailto:a@example.com)", "[Wort](https://example.com/a)",
        ];
        const next = seededRandom(53);
        const some = (count: number): number => Math.floor(next() * count);
        const reached = { lost: 0, kept: 0 };

        for (let run = 0; run < 3000; run++) {
            const line = Array.from({ length: 2 + some(4) }, () => words[some(words.length)] ?? "");
            const moved = [...line];
            moved.splice(some(moved.length), 0, ...moved.splice(some(moved.length), 1));
            const markdown = line.join(" ");
            const plainText = toPlainText(moved.join(" "));
            const result = applyOutsideChange(markdown, plainText, STILL);

            expectSoundResult(markdown, plainText, result);
            const lost = marksIn(result.markdown) < marksIn(markdown);
            expect({ markdown, plainText, result: result.markdown, silent: lost && result.unformatted.length === 0 }).toEqual({
                markdown,
                plainText,
                result: result.markdown,
                silent: false,
            });
            reached[lost ? "lost" : "kept"]++;
        }
        expect(Math.min(reached.lost, reached.kept)).toBeGreaterThan(200);
    }, LOOP_TIMEOUT_MS);

    it("looks for addresses with steps in proportion to the length, however many links there are", () => {
        // Counted, not timed: every sign looked at is put to a pattern.
        const stepsFor = (markdown: string, plainText: string): number => {
            let steps = 0;
            const spy = jest.spyOn(RegExp.prototype, "test").mockImplementation(function (this: RegExp, text: string) {
                steps++;
                return this.exec(text) !== null;
            });
            try {
                applyOutsideChange(markdown, plainText, STILL);
            } finally {
                spy.mockRestore();
            }
            return steps;
        };

        for (const [name, markdown, plainText] of [
            // One address in the new line, and many links that look for theirs in it.
            ["signs in front", (size: number) => "<ab:c> ".repeat(size), (size: number) => `x${".".repeat(8 * size)}ab:c`],
            ["colons in front", (size: number) => "<a@b> ".repeat(size), (size: number) => `://${":".repeat(94)}a@b`.repeat(size / 10)],
            // Many links typed over at once, next to signs that stay.
            [
                "signs that stay",
                (size: number) => `x${".".repeat(4 * size)}${"<ab:c>".repeat(size / 2)}${".".repeat(4 * size)}x`,
                (size: number) => `x${".".repeat(4 * size)}q${".".repeat(4 * size)}x`,
            ],
        ] as const) {
            const once = stepsFor(markdown(200), plainText(200));
            const twice = stepsFor(markdown(400), plainText(400));

            expect({ name, growsInProportion: twice < 2.5 * once }).toEqual({ name, growsInProportion: true });
        }
    }, LOOP_TIMEOUT_MS);

    it("reports new text that took the place of a whole link", () => {
        const result = applyOutsideChange("Siehe <https://example.com/a>, **fett**.", "Siehe Neu, fett.", STILL);

        expect(result).toMatchObject({ markdown: "Siehe Neu, **fett**.", outcome: "partly" });
        expect(lostText(result)).toEqual(["Neu"]);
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
        // A level 1 heading with a small letter cannot be kept. In 100 of
        // them, that is a text rewritten rather than edited.
        const markdown = Array.from({ length: 100 }, (_value, index) => `# **${index}** Wort`).join("\n\n");
        const plainText = toPlainText(markdown).split("WORT").join("Wort");
        const result = applyOutsideChange(markdown, plainText);

        expect(result.outcome).toBe("replaced");
        expect(result.reason).toBe("limit");
        expect(result.markdown).not.toContain("**");
        expect(result.unformatted).toEqual([{ from: 0, to: plainText.length }]);
        expectSoundResult(markdown, plainText, result);
    });

    it("lets the caller say how many changes are placed one by one", () => {
        const { markdown, plainText } = resistingDocument();

        expect(applyOutsideChange(markdown, plainText).outcome).toBe("partly");
        expect(applyOutsideChange(markdown, plainText, { maxChanges: 2 }).outcome).toBe("partly");
        expect(applyOutsideChange(markdown, plainText, { maxChanges: 1 })).toMatchObject({
            outcome: "replaced",
            reason: "limit",
        });
    });

    it("says that a text was rewritten when no block can keep its formatting", () => {
        // The only block there is loses the capitals of its heading.
        const one = applyOutsideChange("# **Siehe** dort", "SIEHE dort");
        expect(one).toMatchObject({ markdown: "SIEHE dort", outcome: "replaced", reason: "rewritten" });

        const all = applyOutsideChange("# Alt\n\n- eins\n- zwei", "Ganz neuer Text\nohne jede Ähnlichkeit");
        expect(all).toMatchObject({ outcome: "replaced", reason: "rewritten" });
        expectSoundResult("# Alt\n\n- eins\n- zwei", "Ganz neuer Text\nohne jede Ähnlichkeit", all);
    });

    it("lets each paragraph give up its formatting on its own when they are few", () => {
        const { markdown, plainText } = resistingDocument();
        const result = applyOutsideChange(markdown, plainText, STILL);

        expect(result.outcome).toBe("partly");
        expect(lostText(result)).toEqual(["3 WORT dazu", "7 WORT dazu"]);
        expect(result.markdown.split("**")).toHaveLength(1 + 2 * 8);
    });

    it("stops trying on a large document that resists, and still lands on the text", () => {
        // A heading with a small letter cannot be placed, and every attempt on
        // a document of this size means reading all of it again. The clock
        // stands still: this is about the allowance of work, not of time.
        const still: OutsideChangeLimits = { ...ROOMY, now: () => 0 };
        const paragraphs = Array.from({ length: 1500 }, (_value, index) =>
            index % 150 === 0 ? "# Siehe **mehr** davon" : "Siehe [Handbuch](https://example.com) und **mehr** davon.",
        );
        const markdown = paragraphs.join("\n\n");
        const withSmallLetters = (wanted: (index: number) => boolean): string =>
            toPlainText(markdown)
                .split("\n\n")
                .map((line, index) => (wanted(index) ? line.replace("DAVON", "davon") : line))
                .join("\n\n");

        // Two such changes are within what is tried ...
        const few = withSmallLetters((index) => index === 150 || index === 1350);
        expect(applyOutsideChange(markdown, few, still).outcome).toBe("partly");

        // ... ten are not.
        const many = withSmallLetters((index) => index % 150 === 0);
        const result = applyOutsideChange(markdown, many, still);
        expect(result).toMatchObject({ outcome: "replaced", reason: "limit" });
        expectSoundResult(markdown, many, result);

        // With more of an allowance they are.
        expect(applyOutsideChange(markdown, many, { ...still, maxWork: 50_000_000 }).outcome).toBe("partly");
    }, LOOP_TIMEOUT_MS);

    it("never does more work than its allowance, whatever the allowance", () => {
        // Every allowance from none to plenty, in steps small enough that one
        // ends inside each stage: the first reading, the comparison, placing
        // all at once, each attempt, a block or the footnotes written as text.
        // Work is every character that is read, one more for each reading, and
        // the two texts that are compared once the first reading is done.
        const sweeps = [
            { ...resistingDocument(), upTo: 16_000, step: 7 },
            { ...longParagraphDocument(), upTo: 2_500, step: 1 },
            { ...footnoteDocument(), upTo: 2_500, step: 1 },
        ];
        for (const { markdown, plainText, upTo, step } of sweeps) {
            const comparison = toPlainText(markdown).length + plainText.length + 1;
            const outcomes = new Set<string>();
            for (let maxWork = 0; maxWork <= upTo; maxWork += step) {
                const seen = watchReadings();
                const result = applyOutsideChange(markdown, plainText, { maxWork, now: () => 0 });
                jest.restoreAllMocks();

                const read = seen.reduce((sum, text) => sum + text.length + 1, 0);
                const work = read + (seen.length > 1 ? comparison : 0);
                if (work > maxWork) {
                    throw new Error(`${work} characters of work with an allowance of ${maxWork}`);
                }
                if (result.outcome === "replaced" && result.reason !== "limit") {
                    throw new Error(`replaced for ${String(result.reason)} with an allowance of ${maxWork}`);
                }
                outcomes.add(result.outcome);
            }
            // The smallest allowances end the attempt, the largest do not.
            expect([...outcomes].sort()).toEqual(["partly", "replaced"]);
        }
    }, LOOP_TIMEOUT_MS);

    it("lands on the text with any allowance of work", () => {
        for (const { markdown, plainText } of [resistingDocument(), longParagraphDocument(), footnoteDocument()]) {
            for (const maxWork of [0, 1, 100, 200, 300, 400, 800, 1_200, 2_000, 4_000, 8_000, 16_000, 100_000]) {
                expectSoundResult(markdown, plainText, applyOutsideChange(markdown, plainText, { maxWork, now: () => 0 }));
            }
        }
    }, LOOP_TIMEOUT_MS);

    it("does not count a text against the allowance that was too long to be read", () => {
        // All four words keep their markup when the new text is placed, which
        // makes 43 characters: more than may be read, so it is not looked at.
        const markdown = "**a** **b** **c** **d**";
        const plainText = `a b c d ${"x".repeat(19)}`;
        const first = markdown.length + 1;
        const comparison = "a b c d".length + plainText.length + 1;
        const written = plainText.length + 1;

        const seen = watchReadings();
        const result = applyOutsideChange(markdown, plainText, {
            maxLength: 40,
            maxWork: first + comparison + written + 3,
            now: () => 0,
        });

        // What is left of the allowance is enough to read back the text as it is written.
        expect(seen).toEqual([markdown, plainText]);
        expect(result).toMatchObject({ markdown: plainText, outcome: "replaced", reason: "limit" });
        expect(result.projection).toEqual(projectMarkdown(plainText));
    });

    it("says that a limit had its part when a step was too long to be read and the result is not", () => {
        // With its markup the first paragraph makes any Markdown that keeps it
        // 34 characters long: more than may be read. Without it the text is 22.
        const markdown = "**a** **b** **c**\n\nx";
        const plainText = "a b c\n\nx und noch mehr";

        const result = applyOutsideChange(markdown, plainText, { maxLength: 30 });
        expect(result).toMatchObject({ markdown: plainText, outcome: "replaced", reason: "limit" });
        // Read back: the limit was in the way of the formatting, not of the result.
        expect(result.projection).toEqual(projectMarkdown(plainText));
        expectSoundResult(markdown, plainText, result);

        expect(applyOutsideChange(markdown, plainText)).toMatchObject({
            markdown: "**a** **b** **c**\n\nx und noch mehr",
            outcome: "carried",
        });
    });

    it("counts every reading and the comparison of the two texts against the allowance", () => {
        const { markdown, plainText } = resistingDocument();
        const first = markdown.length + 1;
        const comparison = toPlainText(markdown).length + plainText.length + 1;
        const readingsWith = (maxWork: number): number => {
            const seen = watchReadings();
            const result = applyOutsideChange(markdown, plainText, { maxWork, now: () => 0 });
            jest.restoreAllMocks();
            expect(result).toMatchObject({ outcome: "replaced", reason: "limit", projection: null });
            return seen.length;
        };

        // Enough to read the Markdown twice, but the comparison comes in between.
        expect(readingsWith(first + first)).toBe(1);
        // Enough for the first reading and the comparison, and nothing to speak of after it.
        expect(readingsWith(first + comparison + 10)).toBe(1);
        // Enough for the attempt to place everything at once, and nothing after it.
        expect(readingsWith(first + comparison + first + 10)).toBe(2);
    });

    it("counts the first reading of the Markdown against the allowance", () => {
        const seen = watchReadings();
        const result = applyOutsideChange("**alt**", "neu", { maxWork: 5 });

        // Seven characters of Markdown and an allowance of five: nothing is read at all.
        expect(seen).toEqual([]);
        expect(result).toEqual({
            markdown: "neu",
            plainText: "neu",
            outcome: "replaced",
            reason: "limit",
            unformatted: [{ from: 0, to: 3 }],
            joined: [],
            projection: null,
        });
    });

    it("calls a text rewritten only when the result was read back", () => {
        // A heading with a small letter: nothing of the one block can be kept.
        const markdown = "# **Siehe** das Handbuch dort";
        const plainText = "SIEHE DAS HANDBUCH dort";
        const seen = new Map<string, number>();

        // The allowance ends before the first reading, in the middle, in the
        // last reading of all — the one that checks the text as it was written.
        for (let maxWork = 0; maxWork <= 400; maxWork++) {
            const result = applyOutsideChange(markdown, plainText, { maxWork, now: () => 0 });
            expectSoundResult(markdown, plainText, result);
            const kind = `${String(result.reason)}, ${result.projection === null ? "not read back" : "read back"}`;
            seen.set(kind, (seen.get(kind) ?? 0) + 1);
        }

        expect([...seen.keys()].sort()).toEqual(["limit, not read back", "rewritten, read back"]);
        expect(applyOutsideChange(markdown, plainText)).toMatchObject({
            markdown: "SIEHE DAS HANDBUCH dort",
            outcome: "replaced",
            reason: "rewritten",
        });
    }, LOOP_TIMEOUT_MS);

    it("throws when the text as it was written reads back as another text", () => {
        const markdown = "Siehe [Handbuch](https://example.com) dort.";
        const read = plainTextModule.readMarkdown;
        // Whatever is written for the new text reads back wrong, lightly escaped or fully.
        jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength) =>
            text.startsWith("Siehe Handbuch") ? read("anders", maxLength) : read(text, maxLength),
        );

        expect(() => applyOutsideChange(markdown, "Siehe Handbuch dort.")).toThrow("does not read back");
        // Where a limit kept it from being read, there is nothing to hold against it.
        expect(applyOutsideChange(markdown, "Siehe Handbuch dort.", { maxWork: 60 })).toMatchObject({
            outcome: "replaced",
            reason: "limit",
            projection: null,
        });
    });

    it("throws for a text that reads back as another even when a step before it was too long to be read", () => {
        // With its markup the first paragraph makes any Markdown that keeps it
        // 34 characters long: more than may be read. The text as it is written
        // is 22, and is read.
        const markdown = "**a** **b** **c**\n\nx";
        const plainText = "a b c\n\nx und noch mehr";
        const limits: OutsideChangeLimits = { ...STILL, maxLength: 30 };
        expect(applyOutsideChange(markdown, plainText, limits)).toMatchObject({ outcome: "replaced", reason: "limit" });

        const read = plainTextModule.readMarkdown;
        const refused: string[] = [];
        jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength) => {
            const reading = text.startsWith("a b c") ? read("anders", maxLength) : read(text, maxLength);
            if (reading.failure !== null) {
                refused.push(text);
            }
            return reading;
        });

        // That a limit was in the way earlier excuses nothing: this was read.
        expect(() => applyOutsideChange(markdown, plainText, limits)).toThrow("does not read back");
        expect(refused).toEqual([]);
    });

    it("throws for a text that reads back as one that is too long to be the text", () => {
        const markdown = "Siehe [Handbuch](https://example.com) dort.";
        const read = plainTextModule.readMarkdown;
        // What is written for the new text is short enough to be read, and what is read is too long.
        jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength) =>
            text.startsWith("Siehe Handbuch") ? { projection: null, failure: "too-long" } : read(text, maxLength),
        );

        expect(() => applyOutsideChange(markdown, "Siehe Handbuch dort.", STILL)).toThrow("does not read back");
    });

    it.each([
        ["a document that resists", resistingDocument()],
        ["footnotes that become text", footnoteDocument()],
    ])("reads nothing more once the time is up, at whatever point that is: %s", (_name, { markdown, plainText }) => {
        const outcomes = new Set<string>();

        // The time is up at the first look at the clock, at the second, ...
        for (let looks = 1; looks <= 60; looks++) {
            let looked = 0;
            let late = 0;
            let lateWrites = 0;
            const read = plainTextModule.readMarkdown;
            const write = plainTextEscapeModule.writePlainText;
            jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength) => {
                late += looked > looks ? 1 : 0;
                return read(text, maxLength);
            });
            jest.spyOn(plainTextEscapeModule, "writePlainText").mockImplementation((text, reader) => {
                lateWrites += looked > looks ? 1 : 0;
                return write(text, reader);
            });
            const result = applyOutsideChange(markdown, plainText, {
                maxMilliseconds: 1_000,
                now: () => (++looked > looks ? 5_000 : 0),
            });
            jest.restoreAllMocks();

            expect(late).toBe(0);
            // Nor is anything tried: the text is written once, as the result.
            expect(lateWrites).toBeLessThanOrEqual(1);
            expectSoundResult(markdown, plainText, result);
            if (looked > looks) {
                // Out of time: the text was written without being read back.
                expect(result).toMatchObject({ outcome: "replaced", reason: "limit", projection: null });
            }
            outcomes.add(result.outcome);
        }
        expect([...outcomes].sort()).toEqual(["partly", "replaced"]);
    }, LOOP_TIMEOUT_MS);

    it("takes its time from the clock it is given, and the system clock when it is given none", () => {
        const { markdown, plainText } = resistingDocument();
        const system = jest.spyOn(Date, "now");

        applyOutsideChange(markdown, plainText, { now: () => 0 });
        expect(system).not.toHaveBeenCalled();

        let now = 1_000_000;
        system.mockImplementation(() => (now += 2_000));
        expect(applyOutsideChange(markdown, plainText)).toMatchObject({ outcome: "replaced", reason: "limit" });
    });

    it("carries a change to every line of a long text with two readings", () => {
        // Five thousand changed lines. Counted, not timed: one reading of the
        // stored Markdown, one of the result, and no going through all the
        // segments for every change.
        const markdown = Array.from({ length: 5_000 }, (_value, index) => `Zeile ${index} mit **fett** und *kursiv*`).join(
            "\n",
        );
        const plainText = toPlainText(markdown).replace(/Zeile/g, "Reihe");

        const read = plainTextModule.readMarkdown;
        let readings = 0;
        let looks = 0;
        let segments = 0;
        jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength): MarkdownReading => {
            readings++;
            const reading = read(text, maxLength);
            if (reading.projection === null) {
                return reading;
            }
            segments = reading.projection.segments.length;
            const counted = new Proxy(reading.projection.segments, {
                get(target, key, receiver): unknown {
                    looks += typeof key === "string" && /^\d+$/.test(key) ? 1 : 0;
                    return Reflect.get(target, key, receiver);
                },
            });
            return { projection: { ...reading.projection, segments: counted }, failure: null };
        });
        const result = applyOutsideChange(markdown, plainText, ROOMY);
        jest.restoreAllMocks();

        expect(result.outcome).toBe("carried");
        expect(result.markdown).toBe(markdown.replace(/Zeile/g, "Reihe"));
        expect(readings).toBe(2);
        // Forty thousand segments and five thousand changes. Finding each
        // change by bisection looks at about a hundred segments; going through
        // them all would look at a hundred million.
        expect(segments).toBeGreaterThan(20_000);
        expect(looks).toBeLessThan(5_000 * 200);
    }, LOOP_TIMEOUT_MS);

    it("takes the plain text when the Markdown cannot be read at all", () => {
        jest.spyOn(plainTextModule, "readMarkdown").mockReturnValueOnce({ projection: null, failure: "unreadable" });

        expect(applyOutsideChange("**unlesbar**", "Der Text der Spalte")).toEqual({
            markdown: "Der Text der Spalte",
            plainText: "Der Text der Spalte",
            outcome: "replaced",
            reason: "unreadable",
            unformatted: [{ from: 0, to: 19 }],
            joined: [],
            projection: projectMarkdown("Der Text der Spalte"),
        });
    });

    it("takes the plain text for Markdown that nests deeper than the call stack allows", () => {
        const markdown = `${"*".repeat(100_000)}a${"*".repeat(100_000)}`;
        const result = applyOutsideChange(markdown, "Der Text der Spalte", ROOMY);

        expect(result).toMatchObject({ markdown: "Der Text der Spalte", outcome: "replaced", reason: "unreadable" });
    });

    it("passes over an attempt whose Markdown cannot be read, and still lands on the text", () => {
        const read = plainTextModule.readMarkdown;
        // The first call reads the stored Markdown; every one after it is an attempt.
        const failingAt = (failing: readonly number[]): OutsideChangeResult => {
            let calls = 0;
            jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((markdown, maxLength) => {
                calls++;
                return failing.includes(calls) ? { projection: null, failure: "unreadable" } : read(markdown, maxLength);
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

    it("does not take an error in the code for a text that lost its formatting", () => {
        for (const failing of [1, 2, 3]) {
            let calls = 0;
            const read = plainTextModule.readMarkdown;
            jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((markdown, maxLength) => {
                if (++calls === failing) {
                    throw new TypeError("x is not a function");
                }
                return read(markdown, maxLength);
            });

            expect(() => applyOutsideChange("Das **alte** [Wort](x)", "Das neue Wort")).toThrow(TypeError);
            jest.restoreAllMocks();
        }
    });

    it("does not read a plain text that is longer than the limit", () => {
        const seen = watchReadings();
        const plainText = `${"x".repeat(MAX_TEXT_LENGTH)}*`;
        const result = applyOutsideChange("**kurz**", plainText);

        expect(seen).toEqual([]);
        expect(result).toEqual({
            markdown: `${"x".repeat(MAX_TEXT_LENGTH)}\\*`,
            plainText,
            outcome: "replaced",
            reason: "too-long",
            unformatted: [{ from: 0, to: plainText.length }],
            joined: [],
            projection: null,
        });
    });

    it("does not read Markdown that is longer than the limit", () => {
        const seen = watchReadings();
        const markdown = `**fett** ${"x".repeat(MAX_TEXT_LENGTH)}`;
        const result = applyOutsideChange(markdown, "kurz *und* gut");

        // What was read is the short text written anew, never the stored Markdown.
        expect(seen).toEqual(["kurz \\*und\\* gut"]);
        expect(result).toMatchObject({ markdown: "kurz \\*und\\* gut", outcome: "replaced", reason: "too-long" });
        expect(result.projection).toEqual(projectMarkdown("kurz \\*und\\* gut"));

        // Longer than the whole allowance of work, too: the reason is its length all the same.
        const huge = applyOutsideChange("x".repeat(2_000_000), "kurz");
        expect(huge).toMatchObject({ markdown: "kurz", outcome: "replaced", reason: "too-long" });
    });

    it("takes a field for too long whose own plain text is longer than the limit", () => {
        // Code is indented in the plain text: three thousand lines of it are
        // 6,007 characters of Markdown and 17,999 of plain text.
        const markdown = `\`\`\`\n${"a\n".repeat(3_000)}\`\`\``;
        const plainText = projectMarkdown(markdown).text;
        expect(markdown).toHaveLength(6_007);
        expect(plainText).toHaveLength(17_999);
        expect(readMarkdown(markdown)).toEqual({ projection: null, failure: "too-long" });

        // With the text the Markdown has itself: the two are not compared, and nothing is read.
        const seen = watchReadings();
        const result = applyOutsideChange(markdown, plainText, STILL);
        expect(seen).toEqual([]);
        expect(result).toMatchObject({ plainText, outcome: "replaced", reason: "too-long", projection: null });
        expect(result.unformatted).toEqual([{ from: 0, to: 17_999 }]);
        // Not to be kept: the field is plain text from here on.
        expect(result.markdown).toHaveLength(29_999);
        expect(toPlainText(result.markdown)).toBe(plainText);
    });

    it("gives up the formatting of Markdown whose plain text is too long, whatever the column holds", () => {
        // An image shows as more text than it takes to write: nine characters for seven.
        expect(toPlainText("![a](x)")).toBe("[Bild: a]");
        expect(applyOutsideChange("![a](x)", "[Bild: a]", { maxLength: 9 }).outcome).toBe("unchanged");

        const seen = watchReadings();
        const result = applyOutsideChange("![a](x)", "kurz", { maxLength: 8 });
        // The Markdown is short enough to be read; then the text as it was written is.
        expect(seen).toEqual(["![a](x)", "kurz"]);
        expect(result).toEqual({
            markdown: "kurz",
            plainText: "kurz",
            outcome: "replaced",
            reason: "too-long",
            unformatted: [{ from: 0, to: 4 }],
            joined: [],
            projection: projectMarkdown("kurz"),
        });
    });

    it("takes an attempt that reads as a text longer than the limit for one that failed, not for a limit", () => {
        // The line break behind the code removed: placed as it is, that takes
        // the closing fence with it, and all that follows reads as code, four
        // characters longer per line. That is another text, with or without
        // a limit on its length.
        const markdown = "**x**\n\n```\na\n```\nb\nc\nd\ne\nf\ng";
        const plainText = toPlainText(markdown).replace("a\nb", "ab");
        expect(plainText).toBe("x\n\n    ab\nc\nd\ne\nf\ng");

        const read = plainTextModule.readMarkdown;
        let tooLong = 0;
        jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength) => {
            const reading = read(text, maxLength);
            tooLong += reading.failure === "too-long" ? 1 : 0;
            return reading;
        });
        const tight = applyOutsideChange(markdown, plainText, { ...STILL, maxLength: markdown.length });
        expect(tooLong).toBeGreaterThan(0);
        expect(tight).toMatchObject({ outcome: "partly", reason: null });
        expect(tight.markdown.startsWith("**x**\n\n")).toBe(true);
        expectSoundResult(markdown, plainText, tight);

        // The same result as with all the room there is.
        tooLong = 0;
        expect(applyOutsideChange(markdown, plainText, ROOMY)).toEqual(tight);
        expect(tooLong).toBe(0);
    });

    it("forgets an attempt that read as a text too long once the next text is not read", () => {
        // As above, in a document that gives up all its formatting. With the
        // allowance ending anywhere: after an attempt that read as a longer
        // text, the text as it is written may be left unread, and that is no
        // error in the escaping.
        const markdown = "```\na\n```\nb\nc\nd";
        const plainText = "    ab\nc\nd";
        const limits: OutsideChangeLimits = { ...STILL, maxLength: markdown.length };
        expect(applyOutsideChange(markdown, plainText, limits)).toMatchObject({ outcome: "replaced", reason: "rewritten" });

        const kinds = new Set<string>();
        for (let maxWork = 0; maxWork <= 150; maxWork++) {
            const read = plainTextModule.readMarkdown;
            const failures: (string | null)[] = [];
            jest.spyOn(plainTextModule, "readMarkdown").mockImplementation((text, maxLength) => {
                const reading = read(text, maxLength);
                failures.push(reading.failure);
                return reading;
            });
            const result = applyOutsideChange(markdown, plainText, { ...limits, maxWork });
            jest.restoreAllMocks();

            expectSoundResult(markdown, plainText, result);
            const last = failures.length === 0 ? "nothing read" : (failures[failures.length - 1] ?? "read");
            kinds.add(`${String(result.reason)}, last reading: ${last}`);
        }
        expect([...kinds].sort()).toEqual([
            "limit, last reading: nothing read",
            "limit, last reading: read",
            "limit, last reading: too-long",
            "rewritten, last reading: read",
        ]);
    }, LOOP_TIMEOUT_MS);

    it("reads a text of exactly the length of the limit", () => {
        const markdown = `**fett** ${"x".repeat(MAX_TEXT_LENGTH - 9)}`;
        expect(markdown).toHaveLength(MAX_TEXT_LENGTH);

        expect(applyOutsideChange(markdown, toPlainText(markdown), STILL).outcome).toBe("unchanged");
        expect(applyOutsideChange("", "x".repeat(MAX_TEXT_LENGTH), STILL)).toMatchObject({ outcome: "carried", reason: null });
    });

    it("gives up the formatting when keeping it would make the Markdown too long", () => {
        // Six characters under the limit as Markdown; ten more of text are four too many.
        const markdown = `**fett** ${"x".repeat(MAX_TEXT_LENGTH - 15)}`;
        const plainText = `${toPlainText(markdown)} und mehr!`;
        expect(plainText).toHaveLength(MAX_TEXT_LENGTH);

        const result = applyOutsideChange(markdown, plainText, STILL);
        expect(result).toMatchObject({ markdown: plainText, outcome: "replaced", reason: "limit" });
        expectSoundResult(markdown, plainText, result);

        // With room for it, the formatting stays.
        expect(applyOutsideChange(markdown, plainText, { ...STILL, maxLength: MAX_TEXT_LENGTH + 4 })).toMatchObject({
            markdown: `${markdown} und mehr!`,
            outcome: "carried",
        });
    });

    it("says that the text is too long when it cannot be written as Markdown within the limit", () => {
        // Every one of these needs a backslash in front of it.
        const plainText = "*".repeat(MAX_TEXT_LENGTH - 10);
        const result = applyOutsideChange("Text", plainText);

        expect(result).toMatchObject({ outcome: "replaced", reason: "too-long", projection: null });
        expect(result.markdown).toBe("\\*".repeat(MAX_TEXT_LENGTH - 10));
    });

    it("lets the caller set the limit on length", () => {
        expect(applyOutsideChange("**a** b", "a c", { maxLength: 7 })).toMatchObject({ markdown: "**a** c", outcome: "carried" });
        expect(applyOutsideChange("**a** b", "a c", { maxLength: 6 })).toMatchObject({
            markdown: "a c",
            outcome: "replaced",
            reason: "too-long",
        });
    });

    it("writes what the column holds that looks like a reference, or that XML does not allow, as the plain text has it", () => {
        const reference = applyOutsideChange("**Preis**: 5", "Preis: 5&nbsp;&euro; &#13;");
        expect(reference).toMatchObject({
            markdown: "**Preis**: 5＆nbsp;＆euro; ＆#13;",
            plainText: "Preis: 5＆nbsp;＆euro; ＆#13;",
            outcome: "carried",
        });

        const control = applyOutsideChange("**a**", "a\u0001\u000b\ufffe");
        expect(control.plainText).toBe("a\ufffd\ufffd\ufffd");
        expectSoundResult("**a**", "a\u0001\u000b\ufffe", control);

        // What the Markdown holds as typed is the same text, not a change.
        expect(applyOutsideChange("a&#13;b `&nbsp;`", "a&#13;b &nbsp;").outcome).toBe("unchanged");
        expect(applyOutsideChange("a&#13;b `&nbsp;`", "a＆#13;b ＆nbsp;").outcome).toBe("unchanged");
    });

    it("ticks a box that stands further down in its item", () => {
        const result = applyOutsideChange("- Einkauf\n\n  [ ] Milch\n\n  [x] Brot", "• Einkauf\n\n  ☑ Milch\n\n  ☐ Brot");

        expect(result).toMatchObject({ markdown: "- Einkauf\n\n  [x] Milch\n\n  [ ] Brot", outcome: "carried" });
    });

    it("keeps a link when the text around it or its address changes, whatever stands in its text", () => {
        const next = seededRandom(32);
        const kinds = [0, 0, 0];

        for (let run = 0; run < 2000; run++) {
            const link = randomLink(next);
            const definition = `\n\n${LINK_DEFINITION}`;
            const markdown = `Vor ${link.markdown} nach.${definition}`;
            const plainText = `Vor ${link.shown} nach.${definition}`;
            const kind = Math.floor(next() * 3);
            let changed = [markdown, plainText];

            if (kind === 0) {
                changed = [markdown, plainText].map((text) => `Neu: ${text}`);
            } else if (kind === 1) {
                changed = [markdown, plainText].map((text) => text.replace(` nach.${definition}`, ` nach. Danke.${definition}`));
            } else if (link.addressFrom !== -1 && !link.shownOnce) {
                // One more sign at the end of the address the link points to.
                const inMarkdown = "Vor ".length + link.addressFrom + link.address.length;
                const inPlainText = "Vor ".length + link.shown.length - 1;
                changed = [
                    `${markdown.slice(0, inMarkdown)}7${markdown.slice(inMarkdown)}`,
                    `${plainText.slice(0, inPlainText)}7${plainText.slice(inPlainText)}`,
                ];
            } else {
                continue;
            }
            const result = applyOutsideChange(markdown, changed[1] ?? "", STILL);

            expect({ from: markdown, to: result.markdown, outcome: result.outcome }).toEqual({
                from: markdown,
                to: changed[0],
                outcome: "carried",
            });
            kinds[kind] = (kinds[kind] ?? 0) + 1;
        }
        expect(Math.min(...kinds)).toBeGreaterThan(300);
    }, LOOP_TIMEOUT_MS);

    it("never lets a link show another address than the one it points to", () => {
        // Shown once because the text is the address: typed over in the column,
        // the new address must not end up as the text of a link to the old one.
        for (const [text, address, other] of [
            ["https://example.com/a", "https://example.com/a", "https://example.com/b"],
            ["www.example.org", "www.example.org", "www.example.net"],
            ["name@example.com", "mailto:name@example.com", "nome@example.com"],
            ["name@example.com", "mailto:name@example.com", "vorname@example.com"],
            ["name@example.com", "mailto:name@example.com", "vor.name@example.com"],
            ["name@example.com", "mailto:name@example.com", "name@example.com.example"],
            ["www.example.com", "http://www.example.com/", "www.example.com/neu"],
            ["www.example.com", "http://www.example.com/", "www.example.com:8080"],
            ["www.example.com", "http://www.example.com/", "https://www.example.com"],
            ["https://example.com/a", "https://example.com/a", "https://example.com/a(b)"],
            ["https://example.com/a", "https://example.com/a", "https://example.com/a,b"],
            // Signs that end no sentence, an accent of its own, a letter of two halves.
            ...["/", "_", "-", "=", "%", "&", "#", "+", "~", "@", "\u0301", "./", "\ud835\udc9c", ".\ud835\udc9c"].map(
                (more) => ["https://example.com/a", "https://example.com/a", `https://example.com/a${more}`] as const,
            ),
            ...["_", "+", "-", "\ud835\udc9c", "https://a:", "https:"].map(
                (more) => ["name@example.com", "mailto:name@example.com", `${more}name@example.com`] as const,
            ),
            ["_info_@example.com", "mailto:_info_@example.com", "info@example.com"],
        ] as const) {
            const written = text.startsWith("_") ? text.replace(/_/g, "\\_") : text;
            const markdown = `**Siehe** [${written}](${address}).`;
            const plainText = `Siehe ${other}.`;
            const result = applyOutsideChange(markdown, plainText, STILL);

            expect(toPlainText(markdown)).toBe(`Siehe ${text}.`);
            expect({ other, opens: openedBy(result.markdown) }).toEqual({ other, opens: null });
            expect(result.markdown).toMatch(/^\*\*Siehe\*\* /);
            // A bracket at the end may end the sentence as well, and is not counted.
            expect({ outcome: result.outcome, lost: lostText(result) }).toEqual({ outcome: "partly", lost: [other.replace(/\)$/, "")] });
            expectSoundResult(markdown, plainText, result);
        }
    });

    it("keeps a link when what is added next to it does not belong to its address", () => {
        for (const [before, after] of [
            ["Siehe www.example.com.", "Siehe www.example.com!"],
            ["Siehe www.example.com.", "Siehe www.example.com, www.example.org."],
            ["Siehe www.example.com.", "Siehe www.example.com (neu)."],
            ["Siehe name@example.com.", "Siehe name@example.com,nome@example.com."],
            ["Siehe name@example.com.", "Siehe post@example.org;name@example.com."],
            ["Siehe name@example.com.", "Siehe name@example.com(neu)."],
            ["Siehe www.example.com.", "Siehe „www.example.com“."],
            ["Siehe www.example.com.", "Siehe (www.example.com)."],
            ["Siehe www.example.com.", "Siehe jetzt www.example.com."],
            ["Siehe www.example.com.", "Siehe www.example.com..."],
            ["Siehe www.example.com.", "Siehe www.example.com–hier."],
            ["Siehe www.example.com.", "Siehe Web—www.example.com."],
            ["Siehe name@example.com.", "Siehe E-Mail:name@example.com."],
            ["Siehe www.example.com.", "Siehe Web:www.example.com."],
            ["Siehe name@example.com.", "Siehe nome@example.com, name@example.com."],
            ["Siehe name@example.com.", "Siehe name@example.com—hier."],
        ] as const) {
            const markdown = before
                .replace("www.example.com", "[$&](https://$&/)")
                .replace("name@example.com", "[$&](mailto:$&)");
            const result = applyOutsideChange(markdown, after, STILL);

            expect({ after, outcome: result.outcome }).toEqual({ after, outcome: "carried" });
            expect(toPlainText(result.markdown)).toBe(after);
            expect({ after, opens: openedBy(result.markdown) }).toEqual({ after, opens: openedBy(markdown) });
        }
    });

    it("does not look for an address in a link that has none", () => {
        const result = applyOutsideChange("Ein [Wort]() **mehr**", "Ein Wort/Bild mehr", STILL);

        expect(result).toMatchObject({ outcome: "carried", unformatted: [] });
        expect(applyOutsideChange("Ein [Wort]()", "Ein/Wort", STILL)).toMatchObject({ markdown: "Ein/[Wort]()", outcome: "carried" });
    });

    it("leaves a link alone that somebody wrote next to a word, when the change is somewhere else", () => {
        const markdown = "Die [www.example.com](https://www.example.com/)-Seite und vor[name@example.com](mailto:name@example.com).";

        for (const [from, to] of [["-Seite", "-Seiten"], ["Die", "Neue"], ["und", "oder"], [").", "). Danke."]] as const) {
            const changed = markdown.replace(from, to);
            const result = applyOutsideChange(markdown, toPlainText(changed), STILL);

            expect(result.markdown).toBe(changed);
            expect(result.outcome).toBe("carried");
        }
    });

    it("never leaves a link that reads as another address than the one it opens, on random changes", () => {
        const links: readonly (readonly [markdown: string, shown: string])[] = [
            ["[name@example.com](mailto:name@example.com)", "name@example.com"],
            ["[www.example.com](https://www.example.com/)", "www.example.com"],
            ['[www.example.com](http://www.example.com "Titel")', "www.example.com"],
            ["[https://example.com](https://example.com/)", "https://example.com"],
            ["[example.com/a](<https://example.com/a>)", "example.com/a"],
            ["[example.com/r][r]", "example.com/r"],
            ["[](https://example.com/a)", "https://example.com/a"],
            ["<name@example.com>", "name@example.com"],
            ["<https://example.com/a>", "https://example.com/a"],
        ];
        const pieces = [
            "a", "7", ".example", "-neu", "/neu", "/", "vor", "vor.", "x@", "https://", "http://", "mailto:", ":80", "?x=1", "#b", "!", "_",
            ",b", "(b)", "-", "=", "&", "%", "+", "~", ".", "?", "\u0301", "\ud835\udc9c", "–b", "E-Mail:", "(", ")", " ", " neu ",
        ];
        // What a reader takes for the address at a place of the text: all up to
        // the next blank or dash, without the signs that end a sentence. In
        // running text a mail address holds no comma and no bracket. A word with
        // a colon in front of an address is no part of it.
        const withoutSigns = (text: string): string => text.replace(/^[.,;:!?()]+|[.,;:!?()]+$/g, "");
        const read = (text: string, from: number, to: number, opens: string): string => {
            // "<nE-Mail:ame@example.com>" is no mail address: it opens all it shows.
            const isMail = /^(?:mailto:)?[^/:]*@[^/]*$/.test(opens);
            const stop = isMail ? /[\s–,;()]/ : /[\s–]/;
            let [start, end] = [from, to];
            while (start > 0 && !stop.test(text.charAt(start - 1))) {
                start--;
            }
            while (end < text.length && !stop.test(text.charAt(end))) {
                end++;
            }
            const front = text.slice(start, from);
            const colon = front.lastIndexOf(":");
            const word = front.slice(0, colon);
            const isWord = colon !== -1 && !word.includes("://") && !/(?:mailto|https?)$/i.test(word);
            return withoutSigns(text.slice(isWord ? start + colon + 1 : start, end));
        };
        const next = seededRandom(33);
        const reached = { kept: 0, givenUp: 0 };

        for (let run = 0; run < 4000; run++) {
            const [link, shown] = links[Math.floor(next() * links.length)] ?? ["", ""];
            let address = shown;
            for (let edits = 1 + Math.floor(next() * 2); edits > 0; edits--) {
                // At the ends more often than anywhere else.
                const place = next();
                const at = place < 0.3 ? 0 : place < 0.6 ? address.length : Math.floor(next() * address.length);
                const piece = pieces[Math.floor(next() * pieces.length)] ?? "";
                address = address.slice(0, at) + piece + address.slice(at + (next() < 0.3 ? 1 + Math.floor(next() * 4) : 0));
            }
            const definition = `\n\n${LINK_DEFINITION}`;
            const markdown = `Vor ${link} **nach**.${definition}`;
            const plainText = `Vor ${address} nach.${definition}`;
            const result = applyOutsideChange(markdown, plainText, STILL);

            expectSoundResult(markdown, plainText, result);
            const opens = openedBy(result.markdown);
            if (opens === null) {
                reached.givenUp++;
                continue;
            }
            reached.kept++;
            const [kept] = result.projection?.links ?? [];
            const seen = kept && read(result.plainText, kept.plainFrom, kept.plainTo, opens);
            // With the texts next to it, so that a failure names its case.
            expect({ markdown, plainText, result: result.markdown, seen, same: namesOf(opens).map(withoutSigns).includes(seen ?? "") }).toEqual({
                markdown,
                plainText,
                result: result.markdown,
                seen,
                same: true,
            });
        }
        // The run is only worth something if links are kept and given up.
        expect(Math.min(reached.kept, reached.givenUp)).toBeGreaterThan(200);
    }, LOOP_TIMEOUT_MS);

    it("lands on the plain text whatever was done to it, on random documents", () => {
        const next = seededRandom(4);
        const outcomes = new Set<string>();

        for (let run = 0; run < 2500; run++) {
            const markdown = randomMarkdown(next);
            const plainText = randomEdit(next, toPlainText(markdown));
            const result = applyOutsideChange(markdown, plainText, STILL);

            expectSoundResult(markdown, plainText, result);
            outcomes.add(result.outcome);
        }
        // The run is only worth something if it reaches every path.
        expect([...outcomes].sort()).toEqual(["carried", "partly", "replaced", "unchanged"]);
    }, LOOP_TIMEOUT_MS);

    it("lands on the plain text with any limit in its way, on random documents", () => {
        // An allowance that ends somewhere in the middle, a clock that runs out,
        // a length that the document or an attempt on it does not fit.
        const next = seededRandom(12);
        const reasons = new Set<string>();

        for (let run = 0; run < 1500; run++) {
            const markdown = randomMarkdown(next);
            const plainText = randomEdit(next, toPlainText(markdown));
            const kind = Math.floor(next() * 3);
            let looked = 0;
            const looks = Math.floor(next() * 12);
            const limits: OutsideChangeLimits = {
                now: () => (kind === 1 && ++looked > looks ? 10_000 : 0),
                ...(kind === 0 ? { maxWork: Math.floor(next() * 3 * markdown.length) } : {}),
                ...(kind === 2 ? { maxLength: Math.floor(markdown.length * (0.5 + next())) } : {}),
            };
            const result = applyOutsideChange(markdown, plainText, limits);

            expectSoundResult(markdown, plainText, result);
            reasons.add(String(result.reason));
        }
        expect([...reasons].sort()).toEqual(["limit", "null", "rewritten", "too-long"]);
    }, LOOP_TIMEOUT_MS);

    it("lands on the plain text when the Markdown itself is random text", () => {
        const next = seededRandom(5);
        for (let run = 0; run < 500; run++) {
            const markdown = randomEdit(next, randomMarkdown(next));
            const plainText = randomEdit(next, randomEdit(next, toPlainText(markdown)));

            expectSoundResult(markdown, plainText, applyOutsideChange(markdown, plainText, STILL));
        }
    }, LOOP_TIMEOUT_MS);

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
