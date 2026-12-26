import { IMAGE_MEDIA_TYPES, MAX_IMAGE_BYTES, MAX_IMAGE_NAME, SIGNATURE_LENGTH, imageKindOf, imageName } from "../src/domain/imageFile";
import { opensMention } from "../src/domain/mentionText";
import { seededRandom } from "./support/randomText";

const bytes = (text: string): number[] => Array.from(text, (character) => character.charCodeAt(0));

describe("what a file is", () => {
    it.each([
        ["png", bytes("\x89PNG\r\n\x1a\n")],
        ["jpeg", [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]],
        ["jpeg", [0xff, 0xd8, 0xff, 0xe1, 0, 0, 0, 0]],
        ["gif", bytes("GIF87a\x01\x00")],
        ["gif", bytes("GIF89a\x01\x00")],
    ])("%s by its first bytes", (kind, head) => {
        expect(imageKindOf(head)).toBe(kind);
        expect(head.length).toBeLessThanOrEqual(SIGNATURE_LENGTH);
    });

    it.each([
        ["SVG", bytes('<svg xmln')],
        ["SVG behind an XML declaration", bytes("<?xml ve")],
        ["HTML", bytes("<!DOCTYP")],
        ["BMP", bytes("BM\x00\x00\x00\x00\x00\x00")],
        ["WebP", bytes("RIFF\x00\x00\x00\x00")],
        ["HEIC", bytes("\x00\x00\x00\x18ftyp")],
        ["TIFF", bytes("II*\x00\x08\x00\x00\x00")],
        ["PDF", bytes("%PDF-1.7")],
        ["a GIF of no version there is", bytes("GIF88a\x01\x00")],
        ["a PNG whose line ends were changed on the way", bytes("\x89PNG\n\x1a\n\x00")],
        ["the start of a PNG", bytes("\x89PNG")],
        ["the start of a JPG", [0xff, 0xd8]],
        ["nothing", []],
    ])("not taken: %s", (_what, head) => {
        expect(imageKindOf(head)).toBeNull();
    });

    it("offers the same three types in the file dialog, and no SVG", () => {
        expect(IMAGE_MEDIA_TYPES).toEqual(["image/png", "image/jpeg", "image/gif"]);
    });

    it("takes what the image column takes, 10 240 KB", () => {
        expect(MAX_IMAGE_BYTES).toBe(10_485_760);
    });
});

describe("the name of an image", () => {
    const named = (name: string): string => imageName(name, "Bild.png");

    it.each([
        ["Besuch.jpg", "Besuch.jpg"],
        ["Übergabe Süd (2).PNG", "Übergabe Süd (2).PNG"],
        ["  a \t b\r\n.png ", "a b .png"],
        ["a\u2028b.png", "a b.png"],
        // Shown from the right to the left, the end of the name would read "gnp.exe".
        ["Rechnung\u202egnp.exe", "Rechnung gnp.exe"],
        ["\u200b\ufeff.png", ".png"],
        ["a\ud83db.png", "ab.png"],
        ["Foto \ud83d\ude00.png", "Foto \ud83d\ude00.png"],
        ["logo@2x.png", "logo@2x.png"],
        ["a`b``.png", "a'b''.png"],
    ])("%j is written as %j", (from, to) => {
        expect(named(from)).toBe(to);
    });

    it.each(["", "  ", "\u202e", "@", "\n\n"])("%j has none, and gets the one it is given", (name) => {
        expect(named(name)).toBe("Bild.png");
    });

    it("mentions nobody", () => {
        expect(named("@Alex Muster.png")).toBe("Alex Muster.png");
        expect(named("mit @Alex Muster (@Kim).png")).toBe("mit Alex Muster (Kim).png");
        expect(named("@@*@Alex.png")).toBe("*Alex.png");

        const next = seededRandom(5);
        for (let run = 0; run < 2000; run++) {
            const name = named(Array.from({ length: 12 }, () => "@@@ *_([>a\u202e".charAt(Math.floor(next() * 11))).join(""));
            const text = `[Bild: ${name}]`;
            expect(Array.from(text).some((_character, at) => opensMention(text, at))).toBe(false);
        }
    });

    it("is as long as the column takes, and keeps its ending", () => {
        const long = `${"a".repeat(300)}.jpeg`;

        expect(named("b".repeat(MAX_IMAGE_NAME))).toBe("b".repeat(MAX_IMAGE_NAME));
        expect(named(long)).toBe(`${"a".repeat(94)}….jpeg`);
        expect(named(long)).toHaveLength(MAX_IMAGE_NAME);
        expect(named("c".repeat(MAX_IMAGE_NAME + 1))).toBe(`${"c".repeat(99)}…`);
        // Cut in the middle of a character, half of it would be left.
        const cut = named(`${"a".repeat(94)}\ud83d\ude00${"b".repeat(20)}.png`);
        expect(cut).toBe(`${"a".repeat(94)}….png`);
    });
});
