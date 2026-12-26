/** Images that come back from the column as words: which of them are images again, and that nothing else changes. */
import { applyOutsideChange } from "../../src/domain/outsideChanges";
import type { OutsideChangeResult } from "../../src/domain/outsideChanges";
import { imageMarkdown } from "../../src/domain/imageReference";
import * as plainText from "../../src/domain/plainText";
import { MAX_TEXT_LENGTH, canonicalPlainText, projectMarkdown, toPlainText } from "../../src/domain/plainText";
import { KnownImages } from "../../src/editor/images/knownImages";
import { imageId, reference } from "./support";

const [A, B, C] = [reference("a.png", 1), reference("b.png", 2), reference("c.png", 3)];
/** What the column says for an image. */
const words = (image: string): string => toPlainText(image);

/** Knows the images of these texts. */
function knowing(...markdowns: string[]): KnownImages {
    const known = new KnownImages();
    markdowns.forEach((markdown) => {
        known.saw(markdown);
    });
    return known;
}

/** Brings a text into Markdown, and checks what has to hold for every one. */
function bring(text: string, before: string, known: KnownImages): OutsideChangeResult {
    const plain = applyOutsideChange(before, text);
    const result = known.broughtBack(plain, before);
    expect(result.plainText).toBe(canonicalPlainText(text));
    expect(result.projection).toEqual(result.projection === null ? null : projectMarkdown(result.markdown));
    expect(result.projection?.text ?? result.plainText).toBe(result.plainText);
    expect({ ...result, markdown: "", projection: null }).toEqual({ ...plain, markdown: "", projection: null });
    return result;
}

const brought = (text: string, before = "", known = knowing(A, B, C)): string => bring(text, before, known).markdown;

describe("an image the field knows", () => {
    it("is one again, wherever a text can have one", () => {
        expect(brought(words(A))).toBe(A);
        expect(brought(`Vor ${words(A)} nach`, "Vor nach")).toBe(`Vor ${A} nach`);
        expect(brought(`Eins\n${words(A)}\nZwei`, "Eins\nZwei")).toBe(`Eins\n${A}\nZwei`);
        expect(brought(`fett ${words(A)}`, "**fett**")).toBe(`**fett ${A}**`);
        expect(brought(`• eins ${words(A)}\n• zwei`, "- eins\n- zwei")).toBe(`- eins ${A}\n- zwei`);
        expect(brought(`${words(A)}${words(B)}, ${words(A)}`)).toBe(`${A}${B}, ${A}`);
    });

    it("is one again where only the text before had it", () => {
        expect(brought(`${words(A)} Vor nach fett`, `Vor ${A} nach **fett**`, new KnownImages())).toBe(
            `${A} Vor nach **fett**`,
        );
    });

    it("keeps the name the column has for it", () => {
        expect(brought(words(A).replace("a.png", "Neuer Name.png"))).toBe(reference("Neuer Name.png", 1));
        for (const name of ["a (1)_x.png", "[Entwurf] *neu* `x`.png", "a]b[c.png", "50 € & mehr.png", "a|b.png", "‹x›.png", "www.example.com.png"]) {
            const image = imageMarkdown(name, imageId(1)) ?? "";
            expect(image).toContain(imageId(1));
            expect(brought(`Vor ${words(image)} nach`)).toBe(`Vor ${image} nach`);
        }
    });

    it("begins at the word closest to its number", () => {
        expect(brought(`[Bild: ohne Nummer] und ${words(A)}`)).toBe(`\\[Bild: ohne Nummer\\] und ${A}`);
        expect(brought(`[Bild: ohne Ende\n${words(A)}`)).toBe(`\\[Bild: ohne Ende\n${A}`);
    });

    it("stands behind a backslash of the text, too", () => {
        const markdown = brought(`C:\\${words(A)}`);
        expect(markdown).toBe(`C:\\\\${A}`);
    });

    it("comes back in a cell of a table and in a footnote", () => {
        const table = "| a | b |\n| - | - |\n| x | y |";
        const cell = projectMarkdown(table).text.replace("x", `x ${words(A)}`);
        expect(brought(cell, table)).toContain(`x ${A}`);
        const note = "Text[^1] und[^2]\n\n[^1]: Eins\n[^2]: Zwei";
        const noted = projectMarkdown(note).text.replace("Eins", `Eins ${words(A)}`).replace("und", `und ${words(B)}`);
        const markdown = brought(noted, note);
        expect(markdown).toContain(`Eins ${A}`);
        expect(markdown).toContain(`und ${B}`);
    });
});

describe("words that stay words", () => {
    it("name an image the field does not know", () => {
        const text = `Vor [Bild: x.png (${imageId(9)})] nach ${words(A)}`;
        expect(brought(text)).toBe(`Vor \\[Bild: x.png (${imageId(9)})\\] nach ${A}`);
        expect(brought(words(A), "", new KnownImages())).toBe(`\\[Bild: a.png (${imageId(1)})\\]`);
    });

    it("name one of a record the field was at before", () => {
        const known = knowing(A);
        known.forget();
        known.saw(B);
        expect(brought(`${words(A)} ${words(B)}`, "", known)).toBe(`\\[Bild: a.png (${imageId(1)})\\] ${B}`);
    });

    it.each([
        `[Bild: a.png ${imageId(1)}]`,
        `[Bild: a.png (${imageId(1).slice(1)})]`,
        `Bild: a.png (${imageId(1)})`,
        `[Foto: a.png (${imageId(1)})]`,
        `[BILD: A.PNG (${imageId(1)})]`,
        `[Bild: a.png\n(${imageId(1)})]`,
        `[Bild: a.png (https://example.com/${imageId(1)})]`,
    ])("are not what the column says for an image: %s", (text) => {
        expect(brought(text)).not.toContain("ayonto-image");
    });

    it("stand in code, and do not keep the others from being images", () => {
        const code = "```\nCode\n```\n\nText";
        const text = projectMarkdown(code).text.replace("Code", `Code ${words(A)}`).replace("Text", `Text ${words(A)} ${words(B)}`);
        const markdown = brought(text, code);
        expect(markdown).toContain(`Text ${A} ${B}`);
        expect(markdown).toContain(`Code ${words(A)}`);
    });

    it("are what somebody wrote as text, as long as nobody changes the text from outside", () => {
        const markdown = `\\[Bild: a.png (${imageId(1)})\\] und ${A}`;
        expect(brought(toPlainText(markdown), markdown)).toBe(markdown);
    });

    it("are in a text that is too long with the image", () => {
        const image = words(A);
        // The Markdown of an image is longer than its words with their two escapes.
        const text = `${"a".repeat(MAX_TEXT_LENGTH - image.length - 3)} ${image}`;
        const result = bring(text, "", knowing(A));
        expect(result.projection).not.toBeNull();
        expect(result.markdown).not.toContain("ayonto-image");
        expect(brought(text.slice(10))).toContain(A);
    });

    it("are all there is in a text without formatting", () => {
        const text = `${"*".repeat(MAX_TEXT_LENGTH - 100)} ${words(A)}`;
        const result = bring(text, "", knowing(A));
        expect(result.projection).toBeNull();
        expect(result.markdown).not.toContain("ayonto-image");
    });
});

it("does not take long over a text that is made for that", () => {
    const code = "```\nx\n```";
    const times = Math.floor((MAX_TEXT_LENGTH - 1000) / (words(A).length + 1));
    const text = projectMarkdown(code).text.replace("x", Array.from({ length: times }, () => words(A)).join(" "));
    const plain = applyOutsideChange(code, text);
    expect(plain.markdown).toBe(code.replace("x", text.trim()));
    const read = jest.spyOn(plainText, "readMarkdown");
    expect(knowing(A).broughtBack(plain, code).markdown).toBe(plain.markdown);
    expect(times).toBeGreaterThan(100);
    expect(read.mock.calls.length).toBeGreaterThan(1);
    expect(read.mock.calls.length).toBeLessThanOrEqual(22);
    read.mockRestore();
});

it("keeps the words where something goes wrong", () => {
    const plain = applyOutsideChange("", words(A));
    const read = jest.spyOn(plainText, "readMarkdown").mockImplementation(() => {
        throw new Error("not to be seen");
    });
    expect(knowing(A).broughtBack(plain, "")).toBe(plain);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockRestore();
});
