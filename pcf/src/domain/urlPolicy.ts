/**
 * The one check every link and image address has to pass.
 *
 * Whatever draws an address — the editor preview, the read mode, the HTML
 * download, the paste conversion — asks here first, and then uses the address
 * this returns, never the one it was handed. That second half is the point: an
 * address is not judged and then passed along untouched, it is taken apart,
 * held to a narrow shape and written out again. A browser reading the result
 * has nothing left to interpret differently from how it was judged here.
 *
 * The shape is deliberately narrower than what a browser accepts. Browsers
 * repair addresses — they drop tabs out of a scheme, read a backslash as a
 * slash, turn `0x7f.1` into a loopback address — and every repair is a place
 * where two readers can disagree about where an address leads. Nothing is
 * repaired here; what would need it is refused, with a reason the user can be
 * shown.
 *
 * Free of DOM, React and platform dependencies. The rules are written down in
 * `testvectors/README.md` and held by the shared vectors in
 * `testvectors/url-policy.json`, so that a second implementation — one in C#,
 * should the server ever check addresses itself — can be held to the very same
 * decisions. Nothing here is left to what the platform happens to do: what
 * counts as whitespace, which characters a host must not hold and how often a
 * hidden scheme is looked for are all stated as lists and numbers.
 */

/** What an address is about to be used for. */
export type UrlContext = "link" | "image";

/**
 * Why an address was refused. Stable identifiers, not sentences: the interface
 * maps each one to a text in the user's language.
 */
export const URL_REJECTION_REASONS = [
    /** Nothing but whitespace. */
    "empty",
    /** Longer than MAX_URL_LENGTH. */
    "too-long",
    /** A control character somewhere in the address, or percent-encoded in a mail link. */
    "control-characters",
    /** No scheme as written, but one appears once entities or percent-escapes are decoded. */
    "obfuscated",
    /** No scheme at all: a path, a bare host name, a fragment. */
    "relative",
    /** Starts with two slashes and would borrow the scheme of the page. */
    "protocol-relative",
    /** A scheme this context does not allow. */
    "scheme-not-allowed",
    /** An allowed scheme, but not in the shape this check accepts. */
    "malformed",
    /** A user name or password in front of the host. */
    "credentials",
    /** The host is not a plain host name or dotted IPv4 address. */
    "invalid-host",
    /** An external image, and no host has been released for images. */
    "external-images-off",
    /** An external image from a host that has not been released. */
    "host-not-allowed",
    /** `ayonto-richtextfile:` or `ayonto-image:` in another spelling, or without a well-formed identifier behind it. */
    "invalid-image-reference",
] as const;

export type UrlRejectionReason = (typeof URL_REJECTION_REASONS)[number];

export type UrlScheme = "https" | "http" | "mailto" | "tel" | ImageScheme;

/** The schemes of a reference to an image that is kept in this environment. */
export type ImageScheme = "ayonto-richtextfile" | "ayonto-image";

export interface AllowedUrl {
    readonly allowed: true;
    /** The address in its canonical form. This, not the input, is what gets used. */
    readonly url: string;
    readonly scheme: UrlScheme;
    /** For an image kept in this environment only — its identifier, as it stands behind the colon. */
    readonly imageId?: string;
}

export interface RejectedUrl {
    readonly allowed: false;
    readonly reason: UrlRejectionReason;
}

export type UrlDecision = AllowedUrl | RejectedUrl;

export interface UrlPolicy {
    /**
     * Hosts external images may be loaded from, as `host` or `host:port`. Without
     * a port an entry stands for the default HTTPS port only. Empty or absent
     * means external images are switched off, which is the default: reading a
     * text must not make the browser call out to somebody else's server.
     *
     * An entry that is not a plain host — a pattern, an address with a scheme or
     * a path — matches nothing.
     */
    readonly allowedImageHosts?: readonly string[];
}

/**
 * Addresses longer than this are refused. Generous for real links, including
 * the wrapped ones mail gateways produce, and still a bound on what is stored
 * and compared.
 */
export const MAX_URL_LENGTH = 4096;

const HTTPS_PORT = 443;
const DEFAULT_PORTS = { https: HTTPS_PORT, http: 80 } as const;

/** A scheme as RFC 3986 writes it, up to and including the colon. */
const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/** Two slashes — or backslashes, which browsers read as slashes here. */
const DOUBLE_SLASH = /^[/\\]{2}/;

/**
 * What follows the scheme of a reference to an image kept in this environment,
 * and nothing else: the identifier of the image.
 *
 * `ayonto-richtextfile` is a row of the table the rich text editor of the
 * platform keeps its images in, named by its GUID: hexadecimal digits in lower
 * case with the four hyphens, without braces. This is what is written today.
 *
 * `ayonto-image` was planned for images in the table of this product, named by
 * the SHA-256 of the file. Nothing writes it and nothing shows it; it stays
 * reserved, so that it never comes to mean something else.
 */
const IMAGE_IDS: Readonly<Record<ImageScheme, RegExp>> = {
    "ayonto-richtextfile": /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    "ayonto-image": /^[0-9a-f]{64}$/,
};

/** A surrogate that is not half of a pair. Only in Unicode mode does the class match just those. */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/**
 * Characters written out as they are behind the host. Everything else is
 * percent-encoded — more than a browser would encode, on purpose: quotes, angle
 * brackets, the backtick, the pipe and the space never reach a renderer, so a
 * careless one has nothing to trip over. A browser leaves an existing escape
 * alone, so encoding more than it would changes nothing about where the address
 * leads.
 *
 * Parentheses are among the encoded ones. A Markdown link ends at a closing
 * parenthesis, and an address that carries one could close the link it is
 * written into and open another: `[text](https://example.com/a)[x](javascript:…)`.
 */
const WRITTEN_AS_IS = /[A-Za-z0-9\-._~!$&*+,;=:@/?#[\]%]/;
/** What `encodeURIComponent` leaves alone although it is not written as it is. */
const ENCODED_BY_HAND: Readonly<Record<string, string>> = { "'": "%27", "(": "%28", ")": "%29" };

const ASCII_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
/** Built from a string so the Unicode property classes do not depend on the compile target. */
const UNICODE_LABEL = new RegExp("^[\\p{L}\\p{N}\\p{M}_-]+$", "u");
/**
 * Characters a browser drops from a host name without a trace, such as the
 * variation selectors. A host is not allowed to hold any: the address written
 * here would name a host the browser never asks for.
 *
 * These are the code points Unicode calls "default ignorable", written out as
 * ranges, first and last of each. Not asked of the platform: not every platform
 * knows the property, and every implementation has to refuse the same hosts.
 */
const IGNORED_IN_HOSTS: readonly (readonly [number, number])[] = [
    [0x00ad, 0x00ad],
    [0x034f, 0x034f],
    [0x061c, 0x061c],
    [0x115f, 0x1160],
    [0x17b4, 0x17b5],
    [0x180b, 0x180f],
    [0x200b, 0x200f],
    [0x202a, 0x202e],
    [0x2060, 0x206f],
    [0x3164, 0x3164],
    [0xfe00, 0xfe0f],
    [0xfeff, 0xfeff],
    [0xffa0, 0xffa0],
    [0xfff0, 0xfff8],
    [0x1bca0, 0x1bca3],
    [0x1d173, 0x1d17a],
    [0xe0000, 0xe0fff],
];
/** The longest a label of a host name may be, and the longest a host name may be. */
const MAX_LABEL_LENGTH = 63;
const MAX_HOST_LENGTH = 253;
/** The dot between two labels, and the three full stops a browser reads as one. */
const LABEL_DOTS = /[.\u3002\uff0e\uff61]/g;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
/** A last label a browser would try to read as a number, in any of the notations it knows. */
const NUMERIC_LABEL = /^(?:\d+|0x[0-9a-f]*)$/;

const SINGLE_DOT = /^(?:\.|%2e)$/i;
const DOUBLE_DOT = /^(?:\.|%2e){2}$/i;

/** The address part in front of the `@`. Deliberately plain; anything unusual has to be percent-encoded. */
const MAIL_LOCAL_PART = new RegExp("^[\\p{L}\\p{N}._%+'-]+$", "u");
/**
 * The header fields a mailto link may prefill. Mail programs have honoured
 * others — attaching a local file, for one — and none of those belongs in a
 * link somebody else wrote.
 */
const MAIL_FIELDS: ReadonlySet<string> = new Set(["to", "cc", "bcc", "subject", "body"]);

/**
 * A percent-escape that stands for a control character. In a mail link these
 * are decoded by the mail program and become part of the message's headers,
 * where a line break starts a header of its own.
 */
const ENCODED_CONTROL = /%(?:[01][0-9a-f]|7f)/i;
/** The same, without the three a message body may hold: tab, line feed, carriage return. */
const ENCODED_CONTROL_IN_BODY = /%(?:0[0-8bcef]|1[0-9a-f]|7f)/i;

/** What people put between the digits of a phone number. Dropped, not judged. */
const PHONE_SEPARATORS = /%20|[ ().\-/]/g;
/** A plus in front of the number, behind nothing but separators: the number names its country. */
const INTERNATIONAL = /^(?:%20|[ ().\-/])*\+/;
/**
 * A single zero in parentheses, as in "+49 (0)30". It is the digit that is
 * dialled inside the country and left out from abroad, so in a number that
 * names its country it is no part of the number.
 */
const TRUNK_ZERO = /\((?:%20| )*0(?:%20| )*\)/g;
const PHONE_NUMBER = /^\+?[0-9]{1,20}$/;

function rejected(reason: UrlRejectionReason): RejectedUrl {
    return { allowed: false, reason };
}

/**
 * True for the whitespace that is taken off the two ends of an address: tab,
 * line feed, vertical tab, form feed, carriage return, space, no-break space,
 * U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and the
 * byte order mark U+FEFF.
 *
 * Named one by one and not left to the platform: what a platform trims differs
 * — one takes U+0085 off and leaves the byte order mark, another does the
 * opposite — and the same address has to get the same decision everywhere.
 */
function isEdgeWhitespace(code: number): boolean {
    return (
        (code >= 0x09 && code <= 0x0d) ||
        code === 0x20 ||
        code === 0xa0 ||
        code === 0x1680 ||
        (code >= 0x2000 && code <= 0x200a) ||
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0x202f ||
        code === 0x205f ||
        code === 0x3000 ||
        code === 0xfeff
    );
}

/** The text without the whitespace at its two ends. Read from the ends inwards, so its length is no concern. */
function withoutEdges(text: string): string {
    let start = 0;
    let end = text.length;
    while (start < end && isEdgeWhitespace(text.charCodeAt(start))) {
        start += 1;
    }
    while (end > start && isEdgeWhitespace(text.charCodeAt(end - 1))) {
        end -= 1;
    }
    return text.slice(start, end);
}

/**
 * True for C0 and C1 control characters and DEL. A browser silently drops a tab
 * or a line break out of an address, which is exactly how `java⇥script:` gets
 * past a check that only compares strings.
 */
function hasControlCharacter(text: string): boolean {
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
            return true;
        }
    }
    return false;
}

/** True for a character a browser drops from a host name without a trace. */
function isIgnorable(point: number): boolean {
    return IGNORED_IN_HOSTS.some(([first, last]) => point >= first && point <= last);
}

/**
 * True for characters that take no room on screen: control characters, the
 * whitespace that is taken off the ends of an address, and the characters that
 * are ignored in a host — joiners, direction marks, variation selectors.
 */
function isInvisible(point: number): boolean {
    return point < 0x20 || (point >= 0x7f && point <= 0x9f) || isEdgeWhitespace(point) || isIgnorable(point);
}

/** The few named entities that can stand in for a character an address is parsed by. */
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
    ["colon", ":"],
    ["sol", "/"],
    ["bsol", "\\"],
    ["amp", "&"],
    ["num", "#"],
    ["percnt", "%"],
    ["tab", ""],
    ["newline", ""],
]);

/**
 * How many layers of decoding a hidden scheme is looked for under. Four is more
 * than any chain of decoders an address passes on its way to a browser; under
 * more layers than that an address simply has no scheme.
 */
const DECODING_LAYERS = 4;

/**
 * One layer of decoding, in this order: percent-escapes below 0x80, then
 * numeric character references, then the few named ones, and at the end
 * everything invisible is dropped. What one step produces the next step of the
 * same layer still sees — `%26%2358;` is a colon after one layer.
 */
function decodeOnce(text: string): string {
    const decoded = text
        .replace(/%([0-9a-f]{2})/gi, (whole, hex: string) => {
            const code = parseInt(hex, 16);
            return code < 0x80 ? String.fromCharCode(code) : whole;
        })
        .replace(/&#(x[0-9a-f]{1,6}|[0-9]{1,7});?/gi, (whole, digits: string) => {
            const code = /^x/i.test(digits) ? parseInt(digits.slice(1), 16) : parseInt(digits, 10);
            // Half of a surrogate pair is no character, and two references must not
            // make one between them: they stay as they are written.
            return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? whole : String.fromCodePoint(code);
        })
        .replace(/&([a-z]+);/gi, (whole, name: string) => NAMED_ENTITIES.get(name.toLowerCase()) ?? whole);

    let visible = "";
    for (const character of decoded) {
        const point = character.codePointAt(0);
        if (point === undefined || !isInvisible(point)) {
            visible += character;
        }
    }
    return visible;
}

/**
 * True when the address has no scheme as written, but shows one to the most
 * forgiving reader there is: one that decodes entities and percent-escapes,
 * several layers deep, and ignores everything invisible.
 *
 * Nothing is ever allowed on the strength of this reading. It only tells an
 * address that hides its scheme from one that simply has none, so the user is
 * told the truth about why it was refused.
 */
function hidesScheme(text: string): boolean {
    let current = text;
    for (let round = 0; round < DECODING_LAYERS; round += 1) {
        current = decodeOnce(current);
        if (SCHEME.test(current) || DOUBLE_SLASH.test(current)) {
            return true;
        }
    }
    return false;
}

function reasonWithoutScheme(text: string): UrlRejectionReason {
    if (DOUBLE_SLASH.test(text)) {
        return "protocol-relative";
    }
    return hidesScheme(text) ? "obfuscated" : "relative";
}

function punycodeDigit(value: number): string {
    return String.fromCharCode(value < 26 ? 97 + value : 22 + value);
}

function punycodeAdapt(delta: number, points: number, first: boolean): number {
    let rest = first ? Math.floor(delta / 700) : delta >> 1;
    rest += Math.floor(rest / points);
    let k = 0;
    while (rest > 455) {
        rest = Math.floor(rest / 35);
        k += 36;
    }
    return k + Math.floor((36 * rest) / (rest + 38));
}

/**
 * The Punycode form of one label, without the `xn--` in front (RFC 3492).
 *
 * Written out rather than left to the platform's URL class: the host is what
 * the image list is compared against, and every implementation has to arrive
 * at the very same string from the very same input.
 */
function punycode(label: string): string {
    const points = Array.from(label, (character) => character.codePointAt(0)).filter(
        (point): point is number => point !== undefined
    );
    const basic = points.filter((point) => point < 0x80);
    let output = basic.map((point) => String.fromCharCode(point)).join("");
    if (basic.length > 0) {
        output += "-";
    }

    let handled = basic.length;
    let n = 0x80;
    let delta = 0;
    let bias = 72;

    while (handled < points.length) {
        const next = points.reduce((least, point) => (point >= n && point < least ? point : least), Infinity);
        delta += (next - n) * (handled + 1);
        n = next;

        for (const point of points) {
            if (point < n) {
                delta += 1;
            }
            if (point === n) {
                let q = delta;
                for (let k = 36; ; k += 36) {
                    const threshold = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
                    if (q < threshold) {
                        break;
                    }
                    output += punycodeDigit(threshold + ((q - threshold) % (36 - threshold)));
                    q = Math.floor((q - threshold) / (36 - threshold));
                }
                output += punycodeDigit(q);
                bias = punycodeAdapt(delta, handled + 1, handled === basic.length);
                delta = 0;
                handled += 1;
            }
        }

        delta += 1;
        n += 1;
    }

    return output;
}

/**
 * The host in the one spelling it is compared and written in — lower case,
 * international labels in their `xn--` form — or null when it is not a plain
 * host name or a dotted IPv4 address.
 *
 * Refused on purpose, although a browser would take them: a percent-encoded
 * host, an IPv6 literal, a trailing dot, and every number a browser would
 * quietly turn into a different IPv4 address (`0x7f.1`, `2130706433`, `010.1.1.1`).
 */
function canonicalHost(text: string): string | null {
    for (const character of text) {
        const point = character.codePointAt(0);
        if (point !== undefined && isIgnorable(point)) {
            return null;
        }
    }
    // Lower case letter by letter, the way a browser maps a host name. Taken as a
    // whole word, a Greek capital sigma at the end would become the final form of
    // the letter, and that is a different host.
    let lowered = "";
    for (const character of text.normalize("NFKC")) {
        const lower = character.toLowerCase();
        // One letter becomes two when it is made lower case: the capital I with a
        // dot, U+0130. Platforms do not agree on what it turns into, so a host
        // that holds it is refused rather than mapped.
        if (lower.length > character.length) {
            return null;
        }
        lowered += lower;
    }
    const mapped = lowered.normalize("NFKC");
    // Other characters fall apart into something with a dot in it — the one dot
    // leader, the ellipsis, a digit with its full stop. A browser does not take
    // those for the end of a label, so neither does this.
    if (mapped.split(".").length !== text.split(LABEL_DOTS).length) {
        return null;
    }
    const labels: string[] = [];
    let last = "";

    for (const label of mapped.split(".")) {
        last = label;
        if (ASCII_LABEL.test(label)) {
            labels.push(label);
            continue;
        }
        if (!UNICODE_LABEL.test(label) || label.startsWith("-") || label.endsWith("-")) {
            return null;
        }
        // The encoded form is never shorter than the label has characters. A label
        // that is too long as it stands is refused before the work of encoding it,
        // which grows with the square of its length.
        if (Array.from(label).length > MAX_LABEL_LENGTH) {
            return null;
        }
        const encoded = `xn--${punycode(label)}`;
        if (encoded.length > MAX_LABEL_LENGTH) {
            return null;
        }
        labels.push(encoded);
    }

    const host = labels.join(".");
    if (host.length > MAX_HOST_LENGTH) {
        return null;
    }
    if (NUMERIC_LABEL.test(last) && !IPV4.test(host)) {
        return null;
    }
    return host;
}

interface Authority {
    readonly host: string;
    /** Null when none was written. */
    readonly port: number | null;
}

/** Reads `host` or `host:port`. Returns the reason when it is neither. */
function readAuthority(text: string): Authority | UrlRejectionReason {
    // An IPv6 literal. Its colons are not a port, so it is turned away before one is looked for.
    if (/[[\]]/.test(text)) {
        return "invalid-host";
    }
    const colon = text.lastIndexOf(":");
    const hostText = colon === -1 ? text : text.slice(0, colon);
    let port: number | null = null;

    if (colon !== -1) {
        const portText = text.slice(colon + 1);
        port = /^[0-9]{1,5}$/.test(portText) ? parseInt(portText, 10) : 0;
        if (port < 1 || port > 65535) {
            return "malformed";
        }
    }

    const host = canonicalHost(hostText);
    return host === null ? "invalid-host" : { host, port };
}

/**
 * Takes `.` and `..` out of a path the way a browser does, the percent-encoded
 * spellings included, so the address written out is the one the browser ends
 * up requesting.
 */
function withoutDotSegments(path: string): string {
    const segments = path.split("/").slice(1);
    const kept: string[] = [];

    segments.forEach((segment, index) => {
        const last = index === segments.length - 1;
        if (DOUBLE_DOT.test(segment)) {
            kept.pop();
            if (last) {
                kept.push("");
            }
        } else if (SINGLE_DOT.test(segment)) {
            if (last) {
                kept.push("");
            }
        } else {
            kept.push(segment);
        }
    });

    return `/${kept.join("/")}`;
}

function encode(text: string): string {
    let output = "";
    for (const character of text) {
        if (WRITTEN_AS_IS.test(character)) {
            output += character;
        } else {
            output += ENCODED_BY_HAND[character] ?? encodeURIComponent(character);
        }
    }
    return output;
}

function isReleasedImageHost(released: readonly string[], authority: Authority): boolean {
    const wanted = `${authority.host}:${authority.port ?? HTTPS_PORT}`;
    return released.some((entry) => {
        const read = readAuthority(withoutEdges(entry));
        return typeof read !== "string" && `${read.host}:${read.port ?? HTTPS_PORT}` === wanted;
    });
}

function checkWeb(
    scheme: "https" | "http",
    rest: string,
    context: UrlContext,
    policy: UrlPolicy
): UrlDecision {
    const releasedImageHosts = policy.allowedImageHosts ?? [];
    if (context === "image" && releasedImageHosts.length === 0) {
        return rejected("external-images-off");
    }
    // Exactly two slashes. `https:example.org` and `https:/example.org` work in a
    // browser too, and are not written by anybody who means well.
    if (!rest.startsWith("//")) {
        return rejected("malformed");
    }

    const afterSlashes = rest.slice(2);
    const authorityEnd = afterSlashes.search(/[/?#]/);
    const authorityText = authorityEnd === -1 ? afterSlashes : afterSlashes.slice(0, authorityEnd);
    // Everything up to the first slash counts, a backslash included: a browser
    // ends the host at `\`, other readers do not, and `good.example\@evil.example`
    // lives off that difference.
    if (authorityText.includes("@")) {
        return rejected("credentials");
    }
    const authority = readAuthority(authorityText);
    if (typeof authority === "string") {
        return rejected(authority);
    }
    if (context === "image" && !isReleasedImageHost(releasedImageHosts, authority)) {
        return rejected("host-not-allowed");
    }

    const tail = authorityEnd === -1 ? "" : afterSlashes.slice(authorityEnd);
    const pathEnd = tail.search(/[?#]/);
    const path = pathEnd === -1 ? tail : tail.slice(0, pathEnd);
    // In a path a browser reads a backslash as a slash. Encoding it would keep the
    // character and change the meaning, so the address is refused instead.
    if (path.includes("\\")) {
        return rejected("malformed");
    }

    const port =
        authority.port === null || authority.port === DEFAULT_PORTS[scheme]
            ? ""
            : `:${authority.port}`;
    const behindPath = pathEnd === -1 ? "" : tail.slice(pathEnd);

    return {
        allowed: true,
        url: `${scheme}://${authority.host}${port}${encode(withoutDotSegments(path))}${encode(behindPath)}`,
        scheme,
    };
}

function checkMail(rest: string): UrlDecision {
    if (rest.includes("#")) {
        return rejected("malformed");
    }
    const queryStart = rest.indexOf("?");
    const recipientText = queryStart === -1 ? rest : rest.slice(0, queryStart);
    const query = queryStart === -1 ? "" : rest.slice(queryStart + 1);
    if (recipientText === "" && query === "") {
        return rejected("malformed");
    }
    if (ENCODED_CONTROL.test(recipientText)) {
        return rejected("control-characters");
    }

    const recipients: string[] = [];
    for (const written of recipientText === "" ? [] : recipientText.split(",")) {
        const address = withoutEdges(written);
        const at = address.lastIndexOf("@");
        const local = address.slice(0, Math.max(at, 0));
        const host = canonicalHost(address.slice(at + 1));
        if (at === -1 || host === null || !MAIL_LOCAL_PART.test(local)) {
            return rejected("malformed");
        }
        recipients.push(`${encode(local)}@${host}`);
    }

    for (const field of query === "" ? [] : query.split("&")) {
        const equals = field.indexOf("=");
        const name = (equals === -1 ? field : field.slice(0, equals)).toLowerCase();
        if (!MAIL_FIELDS.has(name)) {
            return rejected("malformed");
        }
        // The name is one of the list as written, so only the value can hide anything.
        if ((name === "body" ? ENCODED_CONTROL_IN_BODY : ENCODED_CONTROL).test(field)) {
            return rejected("control-characters");
        }
    }

    return {
        allowed: true,
        url: `mailto:${recipients.join(",")}${query === "" ? "" : `?${encode(query)}`}`,
        scheme: "mailto",
    };
}

/**
 * A phone number: digits, an optional leading plus, and the separators people
 * write between them. No `*` and `#`, no pauses, no extensions — those dial
 * service codes, and a link is not the place to carry one.
 *
 * "+49 (0)30 …" is the one case where dropping the separators would change the
 * number: the zero in parentheses is not dialled together with the country
 * code. Behind a leading plus it goes with its parentheses. Without the plus
 * nothing says what the zero is, and it stays.
 */
function checkPhone(rest: string): UrlDecision {
    const written = INTERNATIONAL.test(rest) ? rest.replace(TRUNK_ZERO, "") : rest;
    const digits = written.replace(PHONE_SEPARATORS, "");
    return PHONE_NUMBER.test(digits)
        ? { allowed: true, url: `tel:${digits}`, scheme: "tel" }
        : rejected("malformed");
}

/**
 * `ayonto-richtextfile:<imageId>` — an image kept in this environment, shown
 * through its identifier and never through an address somebody wrote.
 *
 * There is one spelling, scheme and identifier in lower case, and it is not
 * brought into form when it is written otherwise: whoever counts or looks up
 * the images of a text looks for this very spelling, and a reference that is
 * shown here but not found there would lose its image. It is also what keeps
 * the identifier harmless where an address is built from it.
 */
function checkImageReference(scheme: ImageScheme, written: string, rest: string): UrlDecision {
    return written === scheme && IMAGE_IDS[scheme].test(rest)
        ? { allowed: true, url: `${scheme}:${rest}`, scheme, imageId: rest }
        : rejected("invalid-image-reference");
}

function isImageScheme(scheme: string): scheme is ImageScheme {
    return scheme === "ayonto-richtextfile" || scheme === "ayonto-image";
}

/**
 * Decides whether an address may be used as a link target or as an image
 * source, and returns the form it has to be used in.
 *
 * Links: `https`, `http`, `mailto`, `tel`. Images: `https` from a released host,
 * and `ayonto-richtextfile:<imageId>` for images kept in this environment.
 * Everything else is refused — relative addresses included, because inside a
 * model-driven app nobody can say what they would be relative to.
 */
export function checkUrl(input: string, context: UrlContext, policy: UrlPolicy = {}): UrlDecision {
    const decision = decide(input, context, policy);
    // Writing an address out can make it longer, every letter outside ASCII
    // several times so. The form that is handed on has to pass this check itself.
    return decision.allowed && decision.url.length > MAX_URL_LENGTH ? rejected("too-long") : decision;
}

function decide(input: string, context: UrlContext, policy: UrlPolicy): UrlDecision {
    const text = withoutEdges(input);
    if (text === "") {
        return rejected("empty");
    }
    if (text.length > MAX_URL_LENGTH) {
        return rejected("too-long");
    }
    if (hasControlCharacter(text)) {
        return rejected("control-characters");
    }
    if (LONE_SURROGATE.test(text)) {
        return rejected("malformed");
    }

    const written = SCHEME.exec(text)?.[1];
    if (written === undefined) {
        return rejected(reasonWithoutScheme(text));
    }
    // The scheme check. Everything below only ever sees a scheme from this list.
    const scheme = written.toLowerCase();
    const rest = text.slice(written.length + 1);

    if (context === "image") {
        if (isImageScheme(scheme)) {
            return checkImageReference(scheme, written, rest);
        }
        return scheme === "https" ? checkWeb(scheme, rest, context, policy) : rejected("scheme-not-allowed");
    }

    switch (scheme) {
        case "https":
        case "http":
            return checkWeb(scheme, rest, context, policy);
        case "mailto":
            return checkMail(rest);
        case "tel":
            return checkPhone(rest);
        default:
            return rejected("scheme-not-allowed");
    }
}
