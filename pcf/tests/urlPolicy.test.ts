import { MAX_URL_LENGTH, URL_REJECTION_REASONS, checkUrl } from "../src/domain/urlPolicy";
import type { UrlContext, UrlDecision, UrlPolicy } from "../src/domain/urlPolicy";

import { NEARLY_LINEAR, growth } from "./support/growth";
import { urlPolicyVectors as vectors } from "./support/pasteVectors";
import type { UrlVector } from "./support/pasteVectors";

/**
 * The URL check, held against the shared vectors.
 *
 * The vectors are the contract: `testvectors/url-policy.json` is read here,
 * and it is written so that another implementation of the same rules can be
 * held against it. What
 * cannot be written down as a vector — properties that have to hold for every
 * allowed address, and inputs JSON cannot carry — follows below them.
 */

/** Runs a vector the way a caller would: without a policy when the vector names none. */
function decide(vector: UrlVector): UrlDecision {
    return vector.allowedImageHosts === undefined
        ? checkUrl(vector.input, vector.context)
        : checkUrl(vector.input, vector.context, { allowedImageHosts: vector.allowedImageHosts });
}

/** The part of a decision a vector states, so the comparison is exact in both directions. */
function stated(decision: UrlDecision): UrlVector["expected"] {
    if (!decision.allowed) {
        return { allowed: false, reason: decision.reason };
    }
    return decision.imageId === undefined
        ? { allowed: true, url: decision.url }
        : { allowed: true, url: decision.url, imageId: decision.imageId };
}

function allowedUrl(input: string, context: UrlContext, policy?: UrlPolicy): string {
    const decision = policy === undefined ? checkUrl(input, context) : checkUrl(input, context, policy);
    if (!decision.allowed) {
        throw new Error(`expected ${JSON.stringify(input)} to be allowed, got ${decision.reason}`);
    }
    return decision.url;
}

function rejectionOf(input: string, context: UrlContext, policy?: UrlPolicy): string {
    const decision = policy === undefined ? checkUrl(input, context) : checkUrl(input, context, policy);
    if (decision.allowed) {
        throw new Error(`expected ${JSON.stringify(input)} to be refused, got ${decision.url}`);
    }
    return decision.reason;
}

describe("the vector file", () => {
    it("holds the vectors this test was written against", () => {
        expect(vectors.length).toBeGreaterThan(200);
    });

    it("stands on both sides of the length limit the code has", () => {
        const lengthOf = (allowed: boolean): number[] =>
            vectors.filter((vector) => vector.expected.allowed === allowed).map((vector) => vector.input.length);

        expect(lengthOf(true)).toContain(MAX_URL_LENGTH);
        expect(lengthOf(false)).toContain(MAX_URL_LENGTH + 1);
    });

    it("exercises every reason an address can be refused for", () => {
        const exercised = new Set(
            vectors.flatMap((vector) => (vector.expected.allowed ? [] : [vector.expected.reason]))
        );
        expect([...exercised].sort()).toEqual([...URL_REJECTION_REASONS].sort());
    });

    it("covers both uses, allowed and refused", () => {
        for (const context of ["link", "image"] as const) {
            const own = vectors.filter((vector) => vector.context === context);
            expect(own.some((vector) => vector.expected.allowed)).toBe(true);
            expect(own.some((vector) => !vector.expected.allowed)).toBe(true);
        }
    });
});

describe("checkUrl against the shared vectors", () => {
    it.each(vectors)("$context: $name", (vector) => {
        expect(stated(decide(vector))).toEqual(vector.expected);
    });
});

describe("every allowed address", () => {
    const allowed = vectors.filter((vector) => vector.expected.allowed).map((vector) => ({
        vector,
        decision: decide(vector),
    }));

    it.each(allowed)("is written in harmless characters only: $vector.name", ({ decision }) => {
        const url = decision.allowed ? decision.url : "";
        // No space, quote, angle bracket, backslash, backtick, pipe, brace, caret
        // or parenthesis, and nothing outside ASCII. Nothing in it ends a Markdown
        // link or an HTML attribute early. The one character left that both of them
        // read is the ampersand: whoever writes the address into either still has
        // to write that one the way the format asks.
        expect(url).toMatch(/^[A-Za-z0-9\-._~!$&*+,;=:@/?#[\]%]+$/);
    });

    it.each(allowed)("is read by a browser exactly as written: $vector.name", ({ decision }) => {
        const url = decision.allowed ? decision.url : "";
        // The URL parser of the platform is the reader that matters. If it would
        // serialize the address differently, it read something other than what
        // was judged.
        expect(new URL(url).href).toBe(url);
    });

    it.each(allowed)("passes the check again unchanged: $vector.name", ({ vector, decision }) => {
        const url = decision.allowed ? decision.url : "";
        expect(stated(decide({ ...vector, input: url }))).toEqual(vector.expected);
    });

    it.each(allowed.filter(({ decision }) => decision.allowed && /^https?$/.test(decision.scheme)))(
        "carries no credentials and leads where a browser would have gone: $vector.name",
        ({ vector, decision }) => {
            const parsed = new URL(decision.allowed ? decision.url : "");
            expect(parsed.username).toBe("");
            expect(parsed.password).toBe("");
            // The address as it came in, read by the platform's parser — a reader
            // that owes nothing to the check. It has to arrive at the same host.
            expect(parsed.host).toBe(new URL(vector.input.trim()).host);
        }
    );
});

describe("the scheme list", () => {
    /** Schemes a browser, an operating system or an office suite reacts to. */
    const OTHER_SCHEMES = [
        "javascript", "data", "vbscript", "file", "blob", "about", "ftp", "ftps", "sftp", "ws", "wss",
        "view-source", "filesystem", "chrome", "edge", "resource", "jar", "feed", "gopher", "ldap",
        "news", "nntp", "telnet", "ssh", "smb", "sms", "callto", "skype", "sip", "msteams", "im",
        "ms-word", "ms-excel", "ms-powerpoint", "ms-settings", "ms-msdt", "search-ms", "onenote",
        "intent", "market", "itms", "magnet", "cid", "mid", "livescript", "mocha", "x-javascript",
        "web+app", "urn", "tag", "geo", "bitcoin", "steam", "vscode", "zoommtg", "webcal", "image",
    ];

    it.each(OTHER_SCHEMES)("%s is no link target", (scheme) => {
        expect(rejectionOf(`${scheme}:target`, "link")).toBe("scheme-not-allowed");
        expect(rejectionOf(`${scheme}://example.com/x`, "link")).toBe("scheme-not-allowed");
        expect(rejectionOf(`${scheme.toUpperCase()}:target`, "link")).toBe("scheme-not-allowed");
    });

    it.each([...OTHER_SCHEMES, "http", "mailto", "tel"])("%s is no image source", (scheme) => {
        const policy = { allowedImageHosts: ["example.com"] };
        expect(rejectionOf(`${scheme}:target`, "image", policy)).toBe("scheme-not-allowed");
        expect(rejectionOf(`${scheme}://example.com/x.png`, "image", policy)).toBe("scheme-not-allowed");
    });

    it("lets exactly four schemes through as links", () => {
        expect(allowedUrl("https://example.com/", "link")).toBe("https://example.com/");
        expect(allowedUrl("http://example.com/", "link")).toBe("http://example.com/");
        expect(allowedUrl("mailto:a@example.com", "link")).toBe("mailto:a@example.com");
        expect(allowedUrl("tel:+493023125000", "link")).toBe("tel:+493023125000");
    });
});

describe("a scheme that is hidden rather than written", () => {
    const TARGET = "javascript:alert(1)";
    /** Everything a browser, an HTML parser or a careless decoder would skip or resolve. */
    const INSERTIONS = [
        "\t", "\n", "\r", "\u0000", "\u0001", "\u001f", "\u007f", " ", "\u00a0", "\u00ad", "\u200b",
        "\u200e", "\u202e", "\u2060", "\ufeff", "&#9;", "&#x0A;", "&Tab;", "&NewLine;", "%09", "%0a",
        "%0D", "%00", "%20", "&#0;",
    ];

    it("is refused wherever something is slipped into it", () => {
        for (const insertion of INSERTIONS) {
            for (let at = 0; at <= TARGET.indexOf(":"); at += 1) {
                const input = `${TARGET.slice(0, at)}${insertion}${TARGET.slice(at)}`;
                for (const context of ["link", "image"] as const) {
                    const decision = checkUrl(input, context, { allowedImageHosts: ["example.com"] });
                    expect({ input, context, allowed: decision.allowed }).toEqual({
                        input,
                        context,
                        allowed: false,
                    });
                }
            }
        }
    });

    it("is refused in every way of writing one of its characters", () => {
        for (let at = 0; at <= TARGET.indexOf(":"); at += 1) {
            const code = TARGET.charCodeAt(at);
            const spellings = [
                `&#${code};`,
                `&#${code}`,
                `&#x${code.toString(16)};`,
                `&#X${code.toString(16).toUpperCase()};`,
                `&#${String(code).padStart(7, "0")};`,
                `%${code.toString(16)}`,
                `%${code.toString(16).toUpperCase()}`,
                `%25${code.toString(16)}`,
                `&amp;#${code};`,
            ];
            for (const spelling of spellings) {
                const input = `${TARGET.slice(0, at)}${spelling}${TARGET.slice(at + 1)}`;
                expect({ input, reason: rejectionOf(input, "link") }).toEqual({ input, reason: "obfuscated" });
            }
        }
    });

    it("is refused in every mix of upper and lower case", () => {
        const letters = "javascript";
        for (let mask = 0; mask < 1 << letters.length; mask += 1) {
            const scheme = Array.from(letters, (letter, index) =>
                (mask >> index) & 1 ? letter.toUpperCase() : letter
            ).join("");
            expect(rejectionOf(`${scheme}:alert(1)`, "link")).toBe("scheme-not-allowed");
        }
    });
});

describe("hosts", () => {
    /** Host names in several scripts, with the Punycode form the platform's own URL parser gives them. */
    const INTERNATIONAL = [
        "bücher.example",
        "MÜNCHEN.example",
        "straße.example",
        "café.example",
        "żółć.example",
        "ελληνικά.example",
        "пример.испытание",
        "例え.テスト",
        "실례.테스트",
        "مثال.آزمایشی",
        "उदाहरण.परीक्षा",
        "a-ü-b.example",
        "über.über.über.example",
    ];

    it.each(INTERNATIONAL)("%s is encoded the way the platform encodes it", (host) => {
        const url = allowedUrl(`https://${host}/`, "link");
        expect(url).toBe(new URL(`https://${host}/`).href);
    });

    it("compares image hosts in that encoded form, in both directions", () => {
        for (const host of INTERNATIONAL) {
            const encoded = new URL(`https://${host}/`).hostname;
            expect(allowedUrl(`https://${host}/a.png`, "image", { allowedImageHosts: [encoded] })).toBe(
                `https://${encoded}/a.png`
            );
            expect(allowedUrl(`https://${encoded}/a.png`, "image", { allowedImageHosts: [host] })).toBe(
                `https://${encoded}/a.png`
            );
        }
    });

    it("never lets the platform's parser arrive at a host other than the one judged", () => {
        // Every one of these is read by a browser as a request to evil.example or
        // to a loopback address. None may come back allowed for a list that only
        // releases cdn.example.com.
        const policy = { allowedImageHosts: ["cdn.example.com", "127.0.0.1"] };
        const tricks = [
            "https://cdn.example.com@evil.example/a.png",
            "https://cdn.example.com:443@evil.example/a.png",
            "https://cdn.example.com\\@evil.example/a.png",
            "https://evil.example\\@cdn.example.com/a.png",
            "https://evil.example\\.cdn.example.com/a.png",
            "https://evil.example#@cdn.example.com/a.png",
            "https://evil.example?@cdn.example.com/a.png",
            "https://evil.example/@cdn.example.com/a.png",
            "https:\\\\evil.example\\cdn.example.com",
            "https:/evil.example/cdn.example.com",
            "https:evil.example/cdn.example.com",
            "https://%63dn.example.com.evil.example/a.png",
            "https://cdn.example.com%2eevil.example/a.png",
            "https://cdn.example.com\u3002evil.example/a.png",
            "https://cdn.example.com\uff0eevil.example/a.png",
            "https://cdn\u2024example\u2024com.evil.example/a.png",
            "https://0x7f.1/a.png",
            "https://2130706433/a.png",
            "https://0177.0.0.1/a.png",
            "https://127.1/a.png",
            "https://[::ffff:127.0.0.1]/a.png",
        ];
        for (const input of tricks) {
            // None of them names a released host the way the list does, so none gets through.
            expect({ input, allowed: checkUrl(input, "image", policy).allowed }).toEqual({ input, allowed: false });
        }
        // And the plain cases the list is there for still work.
        expect(allowedUrl("https://cdn.example.com/a.png", "image", policy)).toBe("https://cdn.example.com/a.png");
        expect(allowedUrl("https://127.0.0.1/a.png", "image", policy)).toBe("https://127.0.0.1/a.png");
    });
});

describe("the work an address takes", () => {
    it("refuses a label that is too long without encoding it first", () => {
        // Encoding a label takes the square of its length, and a label may be as
        // long as an address. Eight times the letters took sixty times as long;
        // refused by its length it takes eight. Compared with itself and not with
        // a clock, so a busy machine does not change the answer.
        const check = (letters: number): void => {
            const label = Array.from({ length: letters }, (_, index) => String.fromCodePoint(0x4e00 + index)).join("");
            for (let round = 0; round < 20; round += 1) {
                expect(rejectionOf(`https://${label}.example/`, "link")).toBe("invalid-host");
            }
        };

        expect(growth(check, 500)).toBeLessThan(NEARLY_LINEAR);
    });
});

describe("inputs a vector file cannot carry", () => {
    it("refuses half a surrogate pair instead of failing on it", () => {
        expect(rejectionOf("https://example.com/\ud83d", "link")).toBe("malformed");
        expect(rejectionOf("https://example.com/\ude00x", "link")).toBe("malformed");
        expect(rejectionOf("https://exa\ud83dmple.com/", "link")).toBe("malformed");
    });

    it("keeps a whole surrogate pair", () => {
        expect(allowedUrl("https://example.com/\ud83d\ude00", "link")).toBe(
            "https://example.com/%F0%9F%98%80"
        );
    });

    it("ignores a list entry with half a surrogate pair", () => {
        expect(
            rejectionOf("https://cdn.example.com/a.png", "image", { allowedImageHosts: ["cdn\ud83d.example.com"] })
        ).toBe("host-not-allowed");
    });

    it("treats the absence of a policy as external images switched off", () => {
        expect(rejectionOf("https://cdn.example.com/a.png", "image")).toBe("external-images-off");
        expect(rejectionOf("https://cdn.example.com/a.png", "image", {})).toBe("external-images-off");
    });
});
