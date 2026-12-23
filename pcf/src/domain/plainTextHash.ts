/**
 * The fingerprint that ties a Markdown draft to the plain text it belongs to.
 *
 * A draft becomes the valid version of a field only when the plain text the
 * record really holds is the plain text the draft was written for. That is
 * decided by comparing hashes, on the client and on the server, so both sides
 * must hash the same bytes for the same text.
 *
 * One thing changes a text on its way through Dataverse without changing what
 * it says: the line ends, which come back as "\r\n". The text is therefore
 * normalized first:
 *
 *   1. every line end ("\r\n" or a lone "\r") becomes "\n"
 *   2. a surrogate without its partner, which is no character, becomes U+FFFD
 *
 * and the hash is SHA-256 over the UTF-8 bytes of that, written as 64 lower-case
 * hexadecimal digits.
 *
 * The Unicode form of a character is left as it is, on purpose. "é" as one
 * code point and as two are two texts here, with two hashes. Bringing them to
 * one form would need the same Unicode tables on both sides, and a browser and
 * the server's runtime do not have them: a character newer than the older of
 * the two tables would be composed on one side and not on the other, and the
 * hashes would differ for a text nobody changed. Nothing on the way through
 * Dataverse changes the form either, so there is nothing to undo.
 *
 * The hash is written out here rather than taken from Web Crypto. That one is
 * asynchronous and missing where a page is not a secure context, and this is a
 * comparison of two texts, not a secret: what matters is that the same function
 * runs in the editor, in the tests and — from the shared test vectors — on the
 * server.
 */

const SURROGATES = /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g;

/** The text as it is hashed: "\n" line ends and well-formed. Nothing else changes. */
export function normalizePlainText(text: string): string {
    return text.replace(/\r\n?/g, "\n").replace(SURROGATES, (match) => (match.length === 2 ? match : "\ufffd"));
}

/** True when two texts are the same but for their line ends. */
export function samePlainText(left: string, right: string): boolean {
    return normalizePlainText(left) === normalizePlainText(right);
}

/** The UTF-8 bytes of a text. A lone surrogate is encoded as U+FFFD, as `TextEncoder` does. */
function utf8(text: string): Uint8Array {
    // No character takes more than three bytes per UTF-16 unit.
    const bytes = new Uint8Array(text.length * 3);
    let length = 0;

    for (let index = 0; index < text.length; index++) {
        let code = text.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
            const low = text.charCodeAt(index + 1);
            if (low >= 0xdc00 && low <= 0xdfff) {
                code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
                index++;
            } else {
                code = 0xfffd;
            }
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            code = 0xfffd;
        }

        if (code < 0x80) {
            bytes[length++] = code;
        } else if (code < 0x800) {
            bytes[length++] = 0xc0 | (code >> 6);
            bytes[length++] = 0x80 | (code & 0x3f);
        } else if (code < 0x10000) {
            bytes[length++] = 0xe0 | (code >> 12);
            bytes[length++] = 0x80 | ((code >> 6) & 0x3f);
            bytes[length++] = 0x80 | (code & 0x3f);
        } else {
            bytes[length++] = 0xf0 | (code >> 18);
            bytes[length++] = 0x80 | ((code >> 12) & 0x3f);
            bytes[length++] = 0x80 | ((code >> 6) & 0x3f);
            bytes[length++] = 0x80 | (code & 0x3f);
        }
    }
    return bytes.subarray(0, length);
}

/** The round constants of SHA-256 (FIPS 180-4, section 4.2.2). */
const ROUND_CONSTANTS: readonly number[] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
    0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
    0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
    0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2,
];

function rotateRight(value: number, bits: number): number {
    return (value >>> bits) | (value << (32 - bits));
}

function sha256Hex(message: Uint8Array): string {
    // Padding: one 1 bit, zeros, and the message length in bits as 64 bits.
    const paddedLength = (((message.length + 8) >> 6) + 1) << 6;
    const padded = new Uint8Array(paddedLength);
    padded.set(message);
    padded[message.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLength - 8, Math.floor(message.length / 0x20000000));
    view.setUint32(paddedLength - 4, (message.length << 3) >>> 0);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    const schedule = new Array<number>(64).fill(0);

    for (let block = 0; block < paddedLength; block += 64) {
        for (let index = 0; index < 64; index++) {
            if (index < 16) {
                schedule[index] = view.getUint32(block + index * 4);
                continue;
            }
            const w15 = schedule[index - 15] ?? 0;
            const w2 = schedule[index - 2] ?? 0;
            const s0 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3);
            const s1 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10);
            schedule[index] = ((schedule[index - 16] ?? 0) + s0 + (schedule[index - 7] ?? 0) + s1) | 0;
        }

        let a = h0;
        let b = h1;
        let c = h2;
        let d = h3;
        let e = h4;
        let f = h5;
        let g = h6;
        let h = h7;

        for (let index = 0; index < 64; index++) {
            const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
            const choice = (e & f) ^ (~e & g);
            const t1 = (h + s1 + choice + (ROUND_CONSTANTS[index] ?? 0) + (schedule[index] ?? 0)) | 0;
            const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
            const majority = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (s0 + majority) | 0;

            h = g;
            g = f;
            f = e;
            e = (d + t1) | 0;
            d = c;
            c = b;
            b = a;
            a = (t1 + t2) | 0;
        }

        h0 = (h0 + a) | 0;
        h1 = (h1 + b) | 0;
        h2 = (h2 + c) | 0;
        h3 = (h3 + d) | 0;
        h4 = (h4 + e) | 0;
        h5 = (h5 + f) | 0;
        h6 = (h6 + g) | 0;
        h7 = (h7 + h) | 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7].map((word) => (word >>> 0).toString(16).padStart(8, "0")).join("");
}

/**
 * The hash of a plain text: SHA-256 over the UTF-8 bytes of the normalized
 * text, as 64 lower-case hexadecimal digits.
 */
export function plainTextHash(text: string): string {
    return sha256Hex(utf8(normalizePlainText(text)));
}
