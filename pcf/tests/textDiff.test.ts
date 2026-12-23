import { applyChanges, diffText } from "../src/domain/textDiff";
import type { TextChange } from "../src/domain/textDiff";
import { randomEdit, randomMarkdown, seededRandom } from "./support/randomText";

/** Fails unless the changes are in order, do not overlap, and turn `before` into `after`. */
function expectSoundChanges(before: string, after: string, changes: readonly TextChange[]): void {
    let position = 0;
    for (const change of changes) {
        expect(change.from).toBeGreaterThanOrEqual(position);
        expect(change.to).toBeGreaterThanOrEqual(change.from);
        expect(change.to).toBeLessThanOrEqual(before.length);
        // A change that changes nothing is no change.
        expect(before.slice(change.from, change.to)).not.toBe(change.insert);
        position = change.to;
    }
    expect(applyChanges(before, changes)).toBe(after);
}

describe("diffText", () => {
    it("finds nothing between equal texts", () => {
        expect(diffText("a\nb", "a\nb")).toEqual([]);
        expect(diffText("", "")).toEqual([]);
    });

    it("narrows a corrected word to the characters that changed", () => {
        expect(diffText("eins zwei drei", "eins zwo drei")).toEqual([{ from: 7, to: 9, insert: "o" }]);
    });

    it("looks at the cells of a table row one by one", () => {
        expect(diffText("Kopf\na1\tb\tc1", "Kopf\na2\tb\tc2")).toEqual([
            { from: 6, to: 7, insert: "2" },
            { from: 11, to: 12, insert: "2" },
        ]);
        // With another number of cells nobody can say which is which.
        expect(diffText("a1\tb\tc1", "a2\tc2")).toEqual([{ from: 1, to: 7, insert: "2\tc2" }]);
    });

    it("finds a replaced word", () => {
        expect(diffText("Kurs hoch heute", "Kurs tief heute")).toEqual([{ from: 5, to: 9, insert: "tief" }]);
    });

    it("finds a line appended to a text that does not end its last line", () => {
        expect(diffText("a\nb", "a\nb\nc")).toEqual([{ from: 3, to: 3, insert: "\nc" }]);
    });

    it("finds a line appended to a text that does", () => {
        expect(diffText("a\nb\n", "a\nb\nc\n")).toEqual([{ from: 4, to: 4, insert: "c\n" }]);
    });

    it("finds a line put in front", () => {
        expect(diffText("a\nb", "neu\na\nb")).toEqual([{ from: 0, to: 0, insert: "neu\n" }]);
    });

    it("finds a line inserted in the middle", () => {
        expect(diffText("a\nb\nc", "a\nb\nneu\nc")).toEqual([{ from: 4, to: 4, insert: "neu\n" }]);
    });

    it("finds a removed line", () => {
        expect(diffText("a\nb\nc", "a\nc")).toEqual([{ from: 2, to: 4, insert: "" }]);
    });

    it("keeps changes in different lines apart", () => {
        expect(diffText("eins\nzwei\ndrei\nvier", "EINS\nzwei\ndrei\nVIER")).toEqual([
            { from: 0, to: 4, insert: "EINS" },
            { from: 15, to: 19, insert: "VIER" },
        ]);
    });

    it("takes as many changed lines one by one", () => {
        expect(diffText("a1\nb1\nc", "a2\nb2\nc")).toEqual([
            { from: 1, to: 2, insert: "2" },
            { from: 4, to: 5, insert: "2" },
        ]);
    });

    it("finds an unchanged line between changed ones", () => {
        const before = "kopf\nalt eins\nbleibt\nalt zwei\nfuß";
        const after = "kopf\nneu eins\ndazu\nbleibt\nfuß";
        const changes = diffText(before, after);

        expectSoundChanges(before, after, changes);
        // "bleibt" is recognized: neither change reaches into it.
        const kept = before.indexOf("bleibt");
        expect(changes.some((change) => change.from < kept + 6 && change.to > kept)).toBe(false);
    });

    it("handles a text that becomes empty and one that was", () => {
        expect(diffText("alles weg", "")).toEqual([{ from: 0, to: 9, insert: "" }]);
        expect(diffText("", "ganz neu")).toEqual([{ from: 0, to: 0, insert: "ganz neu" }]);
    });

    it("does not cut a surrogate pair in two", () => {
        // 😀 and 😁 share their first half.
        const changes = diffText("a😀b", "a😁b");

        expect(changes).toEqual([{ from: 1, to: 3, insert: "😁" }]);
    });

    it("does not cut a surrogate pair at the end of a change either", () => {
        // Two characters that share their second half.
        const before = "x\ud83d\ude00";
        const after = "x\ud83c\ude00";

        expect(diffText(before, after)).toEqual([{ from: 1, to: 3, insert: "\ud83c\ude00" }]);
    });

    it("still turns one text into the other when there are too many lines to align", () => {
        const before = Array.from({ length: 2100 }, (_value, index) => `alt ${index}`).join("\n");
        const after = Array.from({ length: 2100 }, (_value, index) => `neu ${index * 7}`).join("\n") + "\nund mehr";
        const changes = diffText(before, after);

        expect(changes).toHaveLength(1);
        expectSoundChanges(before, after, changes);
    });

    it("turns one text into the other, on random texts", () => {
        const next = seededRandom(3);
        for (let run = 0; run < 2000; run++) {
            const before = randomMarkdown(next);
            const after = randomEdit(next, before);

            expectSoundChanges(before, after, diffText(before, after));
        }
    });

    it("finds a small change in a long text without touching the rest", () => {
        const lines = Array.from({ length: 500 }, (_value, index) => `Zeile ${index}`);
        const before = lines.join("\n");
        const after = [...lines.slice(0, 250), "Zeile 250 geändert", ...lines.slice(251)].join("\n");
        const changes = diffText(before, after);

        expect(changes).toHaveLength(1);
        expect(changes[0]?.insert).toBe(" geändert");
        expectSoundChanges(before, after, changes);
    });
});

describe("applyChanges", () => {
    it("applies changes given in ascending order", () => {
        expect(
            applyChanges("eins zwei drei", [
                { from: 0, to: 4, insert: "1" },
                { from: 10, to: 14, insert: "3" },
            ]),
        ).toBe("1 zwei 3");
    });

    it("returns the text when there is nothing to apply", () => {
        expect(applyChanges("Text", [])).toBe("Text");
    });
});
