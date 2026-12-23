import { createHash } from "node:crypto";

import { normalizePlainText, plainTextHash, samePlainText } from "../src/domain/plainTextHash";
import { LOOP_TIMEOUT_MS, seededRandom } from "./support/randomText";
import { hashVectorText, hashVectors } from "./support/testVectors";

/** SHA-256 by Node's own implementation, over the UTF-8 bytes of a text that is already normalized. */
function referenceHash(normalized: string): string {
    return createHash("sha256").update(Buffer.from(normalized, "utf8")).digest("hex");
}

describe("the shared hash vectors", () => {
    it.each(hashVectors.map((vector) => [vector.name, vector] as const))("%s", (_name, vector) => {
        const text = hashVectorText(vector);

        expect(normalizePlainText(text)).toBe(vector.normalized);
        expect(plainTextHash(text)).toBe(vector.sha256);
    });

    it("are themselves right: each hash is the SHA-256 of the normalized text's UTF-8 bytes", () => {
        // Checked with Node's own hash, so the vectors cannot have been made to
        // fit the implementation they are meant to test.
        for (const vector of hashVectors) {
            expect(Buffer.from(vector.normalized, "utf8")).toHaveLength(vector.utf8Length);
            expect(referenceHash(vector.normalized)).toBe(vector.sha256);
        }
    });

    it("cover the cases that must hash alike", () => {
        const hashOf = (name: string): string => {
            const vector = hashVectors.find((candidate) => candidate.name === name);
            if (vector === undefined) {
                throw new Error(`no hash vector named ${name}`);
            }
            return vector.sha256;
        };

        expect(hashOf("line-ends-crlf")).toBe(hashOf("line-ends-lf"));
        expect(hashOf("line-ends-cr")).toBe(hashOf("line-ends-lf"));
        expect(hashOf("lone-low-surrogate")).toBe(hashOf("replacement-character"));
        expect(hashOf("lone-high-surrogate")).toBe(hashOf("replacement-character"));
    });

    it("cover the case that must not hash alike: one text in two Unicode forms", () => {
        const textOf = (name: string): string => {
            const vector = hashVectors.find((candidate) => candidate.name === name);
            if (vector === undefined) {
                throw new Error(`no hash vector named ${name}`);
            }
            return hashVectorText(vector);
        };
        const composed = textOf("umlauts-composed");
        const decomposed = textOf("umlauts-decomposed");

        // The vectors are what they say they are ...
        expect(composed.normalize("NFC")).toBe(composed);
        expect(decomposed.normalize("NFD")).toBe(decomposed);
        expect(decomposed.normalize("NFC")).toBe(composed);
        // ... and are two texts to the hash.
        expect(plainTextHash(decomposed)).not.toBe(plainTextHash(composed));
    });

    it("hold nothing a Unicode table would have to be asked about", () => {
        // The text that is hashed is the text that came in, but for line ends
        // and half surrogate pairs.
        for (const vector of hashVectors) {
            const text = hashVectorText(vector);
            if (!/[\r\ud800-\udfff]/.test(text)) {
                expect(vector.normalized).toBe(text);
            }
        }
    });
});

describe("plainTextHash", () => {
    it("is 64 lower-case hexadecimal digits", () => {
        expect(plainTextHash("Ein Text")).toMatch(/^[0-9a-f]{64}$/);
    });

    it("matches the published SHA-256 test vectors", () => {
        // FIPS 180-4 / NIST example values.
        expect(plainTextHash("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        expect(plainTextHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        expect(plainTextHash("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
        );
        expect(plainTextHash("a".repeat(1_000_000))).toBe(
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
        );
    });

    it("agrees with Node's SHA-256 at every length around the block boundaries", () => {
        // The padding is where a hand-written SHA-256 goes wrong: 55, 56, 63, 64
        // and 119, 120 bytes each take a different path through it.
        for (let length = 0; length <= 200; length++) {
            const text = "x".repeat(length);
            expect(plainTextHash(text)).toBe(referenceHash(text));
        }
    });

    it("agrees with Node's SHA-256 and UTF-8 on random text of every byte width", () => {
        const next = seededRandom(20261222);
        const alphabet = [
            ..."aZ \näß€•│☑‹",
            "😀",
            "𝄞",
            "\u00a0",
            "\t",
            "é",
            "ñ",
            // Combining marks, a joiner, code points that are no characters, and one from Unicode 15.
            "u\u0308",
            "\u0301",
            "\u200d",
            "\ufdd0",
            "\uffff",
            "\u{1fae8}",
        ];

        for (let run = 0; run < 500; run++) {
            let text = "";
            const length = Math.floor(next() * 150);
            for (let index = 0; index < length; index++) {
                text += alphabet[Math.floor(next() * alphabet.length)] ?? "";
            }
            expect(plainTextHash(text)).toBe(referenceHash(text));
        }
    }, LOOP_TIMEOUT_MS);

    it("gives a different hash for a different text", () => {
        expect(plainTextHash("Text")).not.toBe(plainTextHash("Text "));
        expect(plainTextHash("Text")).not.toBe(plainTextHash("text"));
        expect(plainTextHash("a\nb")).not.toBe(plainTextHash("a\n\nb"));
    });

    it("gives the same hash whatever the line ends", () => {
        expect(plainTextHash("a\r\nb\r\n")).toBe(plainTextHash("a\nb\n"));
        expect(plainTextHash("a\rb")).toBe(plainTextHash("a\nb"));
    });

    it("gives another hash for another Unicode form of the same words", () => {
        expect(plainTextHash("Cafe\u0301")).not.toBe(plainTextHash("Caf\u00e9"));
        expect(plainTextHash("Cafe\u0301")).toBe(referenceHash("Cafe\u0301"));
    });

    it("never asks for a Unicode normalization form", () => {
        const normalize = jest.spyOn(String.prototype, "normalize");
        try {
            plainTextHash("Gro\u0308ße \u1112\u1161\u11ab \ufb01");
            samePlainText("e\u0301", "\u00e9");
            expect(normalize).not.toHaveBeenCalled();
        } finally {
            normalize.mockRestore();
        }
    });
});

describe("normalizePlainText", () => {
    it("turns every line end into a line feed", () => {
        expect(normalizePlainText("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
    });

    it("reads a carriage return next to a CR LF pair as a line end of its own", () => {
        expect(normalizePlainText("a\r\r\nb")).toBe("a\n\nb");
    });

    it("leaves the Unicode form of every character as it is", () => {
        expect(normalizePlainText("u\u0308")).toBe("u\u0308");
        expect(normalizePlainText("\u00fc")).toBe("\u00fc");
        expect(normalizePlainText("q\u0307\u0323")).toBe("q\u0307\u0323");
        expect(normalizePlainText("\ufb01")).toBe("\ufb01");
    });

    it("leaves code points alone that are no characters", () => {
        expect(normalizePlainText("a\uffffb\ufdd0c\u0000d")).toBe("a\uffffb\ufdd0c\u0000d");
    });

    it("replaces a surrogate without its partner and keeps a pair", () => {
        expect(normalizePlainText("a\ud83dz")).toBe("a\ufffdz");
        expect(normalizePlainText("a\ude00z")).toBe("a\ufffdz");
        expect(normalizePlainText("a\ud83d\ude00z")).toBe("a\ud83d\ude00z");
    });

    it("keeps blanks, tabs and blank lines", () => {
        expect(normalizePlainText("  a \t\n\n b  ")).toBe("  a \t\n\n b  ");
    });

    it("changes nothing in a text that is already normalized", () => {
        const normalized = normalizePlainText("Gro\u0308ße\r\n• Punkt");
        expect(normalizePlainText(normalized)).toBe(normalized);
    });
});

describe("samePlainText", () => {
    it("holds for texts that differ only in their line ends", () => {
        expect(samePlainText("a\r\nb", "a\nb")).toBe(true);
        expect(samePlainText("a\rb\r\n", "a\nb\n")).toBe(true);
    });

    it("does not hold for texts that differ in anything else, their Unicode form included", () => {
        expect(samePlainText("a\nb", "a\n b")).toBe(false);
        expect(samePlainText("a", "A")).toBe(false);
        expect(samePlainText("e\u0301", "\u00e9")).toBe(false);
    });
});
