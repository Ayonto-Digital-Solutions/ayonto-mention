import { imageName } from "../src/domain/imageFile";
import { imageMarkdown } from "../src/domain/imageReference";
import { imageIdBehind, imageIdIn } from "../src/domain/imageTarget";
import { canonicalPlainText, projectMarkdown, toPlainText } from "../src/domain/plainText";
import { LOOP_TIMEOUT_MS, seededRandom } from "./support/randomText";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const HASH = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

describe("the image a destination refers to", () => {
    it("is the one behind the scheme", () => {
        expect(imageIdIn(`ayonto-richtextfile:${ID}`)).toBe(ID);
    });

    // The vectors hold every other spelling; here is that nothing else counts as one of ours.
    it.each([
        ["an identifier in capitals", `ayonto-richtextfile:${ID.toUpperCase()}`],
        ["a way out of the address", `ayonto-richtextfile:${ID})/$value`],
        ["an identifier alone", ID],
        ["the scheme that is not used", `ayonto-image:${HASH}`],
        ["an address elsewhere", "https://example.com/a.png"],
        ["an address of this page", `/api/data/v9.2/msdyn_richtextfiles(${ID})/msdyn_imageblob/$value`],
        ["an image in the text itself", "data:image/png;base64,iVBORw0KGgo="],
        ["a script", "javascript:alert(1)"],
        ["nothing", ""],
    ])("not taken: %s", (_what, destination) => {
        expect(imageIdIn(destination)).toBeNull();
    });
});

describe("what stands behind the name of an image", () => {
    it("names it in the one spelling there is", () => {
        expect(imageIdBehind(`](ayonto-richtextfile:${ID})`)).toBe(ID);
    });

    it.each([
        ["a title", `](ayonto-richtextfile:${ID} "Titel")`],
        ["angle brackets", `](<ayonto-richtextfile:${ID}>)`],
        ["a blank in front", `]( ayonto-richtextfile:${ID})`],
        ["a blank behind", `](ayonto-richtextfile:${ID} )`],
        ["a line break", `](\nayonto-richtextfile:${ID})`],
        ["an identifier in capitals", `](ayonto-richtextfile:${ID.toUpperCase()})`],
        ["a scheme in capitals", `](AYONTO-RICHTEXTFILE:${ID})`],
        ["a label", "][r]"],
        ["another address", "](a.png)"],
        ["no identifier", "](ayonto-richtextfile:)"],
        ["nothing", ""],
    ])("is nothing of ours with %s, and the column names no identifier", (_what, written) => {
        expect(imageIdBehind(written)).toBeNull();
        expect(toPlainText(`![a${written}`)).not.toContain(`(${ID})]`);
    });
});

describe("the Markdown of an image", () => {
    it("has one spelling, and the column shows the name and the identifier", () => {
        const markdown = imageMarkdown("Besuch.jpg", ID);

        expect(markdown).toBe(`![Besuch.jpg](ayonto-richtextfile:${ID})`);
        expect(toPlainText(markdown ?? "")).toBe(`[Bild: Besuch.jpg (${ID})]`);
    });

    it("leaves no address in the column", () => {
        const text = toPlainText(`Vorher ${imageMarkdown("a.png", ID) ?? ""} nachher`);

        expect(text).toBe(`Vorher [Bild: a.png (${ID})] nachher`);
        expect(text).not.toContain("ayonto-richtextfile");
    });

    it("is not written for what is no identifier", () => {
        for (const id of ["", "1", ID.toUpperCase(), `{${ID}}`, `${ID})`, ` ${ID}`, HASH]) {
            expect(imageMarkdown("a.png", id)).toBeNull();
        }
    });

    it.each([
        "a](https://example.com) [b.png",
        "a\\.png",
        "a\\",
        "![a](b).png",
        "`a`.png",
        "*a* _b_ ~~c~~ ==d==.png",
        "[^1].png",
        "a|b.png",
        "&amp;.png",
        "<img src=x onerror=alert(1)>.png",
        "https://example.com/a.png",
        "www.example.com.png",
        "name@example.com.png",
        "# a.png",
        "1. a.png",
    ])("names an image %j as it is called, and nothing else", (name) => {
        const markdown = imageMarkdown(name, ID) ?? "";

        expect(toPlainText(markdown)).toBe(`[Bild: ${canonicalPlainText(name)} (${ID})]`);
        expect(projectMarkdown(markdown).links).toEqual([]);
        expect(markdown.endsWith(`](ayonto-richtextfile:${ID})`)).toBe(true);
    });

    it("reads back as its name for whatever a file is called", () => {
        const next = seededRandom(7);
        const signs = [..."[]()!\\`*_~=<>|&;#^@:/.-\"' ", "a", "Bild", "https://", "www.", "&lt;", "😀", "\n", "\u202e"];
        for (let run = 0; run < 3000; run++) {
            const raw = Array.from({ length: 1 + Math.floor(next() * 14) }, () => signs[Math.floor(next() * signs.length)] ?? "").join("");
            const name = imageName(raw, "Bild.png");
            const markdown = imageMarkdown(name, ID);

            if (markdown === null || toPlainText(markdown) !== `[Bild: ${canonicalPlainText(name)} (${ID})]`) {
                throw new Error(`${JSON.stringify(name)} became ${JSON.stringify(markdown)}`);
            }
        }
    }, LOOP_TIMEOUT_MS);
});
