/**
 * Writing text so that Markdown shows it exactly as it is.
 *
 * The dialect this is written for is the one the product parses: CommonMark and
 * GFM — tables, task lists, strikethrough, bare links — plus footnotes and
 * `==highlighted==` text. Escaping is by backslash throughout, which every one
 * of those constructs honours and which the plain-text derivation resolves like
 * any other escape.
 *
 * Only what would otherwise be read as markup is escaped. A document that is
 * escaped wholesale is correct and unreadable in source view, and people do
 * open the source view.
 */

/** Built from a string so the Unicode property classes do not depend on the compile target. */
const LETTER_OR_DIGIT = new RegExp("[\\p{L}\\p{N}]", "u");

/**
 * `&` followed by something a parser may resolve to a character. Wider than the
 * list of names HTML knows: the product's parser takes any word between `&` and
 * `;` for an entity, and an escape too many does no harm.
 */
const ENTITY = /&(?:#[0-9]+|#[xX][0-9a-fA-F]+|\w+);/y;
const ENTITIES = /&(?=(?:#[0-9]+|#[xX][0-9a-fA-F]+|\w+);)/g;

/** Where GFM starts reading a bare link. */
const BARE_LINK = /https?:\/\/|ftp:\/\/|www\.|mailto:|xmpp:/gi;
/** As far as a bare link can reach: up to the next space or `<`. */
const STRETCH = /[^\s<]+/g;

function needsEscape(raw: string, index: number): boolean {
    switch (raw.charAt(index)) {
        case "\\":
        case "`":
        case "*":
        case "[":
        case "]":
        case "<":
        case "|":
        case "~":
            return true;
        case "_":
            // Inside a word an underscore is never emphasis, and file_names stay
            // readable. At the edge of this run it is escaped, because what stands
            // on the other side of the edge is not text.
            return !(
                LETTER_OR_DIGIT.test(raw.charAt(index - 1)) && LETTER_OR_DIGIT.test(raw.charAt(index + 1))
            );
        case "&":
            ENTITY.lastIndex = index;
            return ENTITY.test(raw);
        case "=":
            // Two of them delimit highlighted text; a row of them under a line
            // makes that line a heading.
            return raw.charAt(index - 1) === "=" || raw.charAt(index + 1) === "=";
        default:
            return false;
    }
}

/**
 * Keeps a bare link from being recognized where it would swallow markup.
 *
 * GFM turns `https://…` into a link on sight, and the address runs on to the
 * next space or `<`, taking every character on the way as it stands. A
 * backslash in that stretch is part of the address and escapes nothing. So
 * `https://example.com/a\<b>` is a link followed by the tag `<b>` — the escape
 * that should have kept the tag from being one has gone into the address. The
 * same happens to the asterisks that close bold text, to a code span, and to
 * the backslash that makes a line break.
 *
 * Wherever the stretch holds an escape, ends at a `<`, or runs into markup, the
 * colon (or the dot of `www.`) is escaped. The text then is no bare link any
 * more, every escape in it works as one, and it reads exactly as it was. In the
 * source it was not a link either: it was text that looked like an address.
 */
function defuseBareLinks(raw: string, pieces: string[], runsIntoMarkup: boolean): void {
    for (const stretch of raw.matchAll(STRETCH)) {
        const triggers = Array.from(stretch[0].matchAll(BARE_LINK));
        const [first] = triggers;
        if (first === undefined) {
            continue;
        }
        const end = stretch.index + stretch[0].length;
        let swallows = raw.charAt(end) === "<" || (end === raw.length && runsIntoMarkup);
        for (let index = stretch.index + first.index; index < end && !swallows; index += 1) {
            swallows = pieces[index] !== raw.charAt(index);
        }
        if (swallows) {
            // Every one of them: behind an escaped "https://", "www." starts a link of its own.
            for (const trigger of triggers) {
                const at = stretch.index + trigger.index + trigger[0].search(/[:.]/);
                pieces[at] = `\\${raw.charAt(at)}`;
            }
        }
    }
}

/**
 * The text, one entry per character, each either the character itself or its
 * escaped form. Kept apart rather than joined so that the start of a line can
 * still be looked at afterwards (see guardLineStart).
 *
 * `runsIntoMarkup` says that a bare link at the very end of this text would not
 * end there: markup follows it without a space in between.
 */
export function escapeCharacters(raw: string, runsIntoMarkup: boolean): string[] {
    const pieces: string[] = [];
    for (let index = 0; index < raw.length; index += 1) {
        pieces.push(needsEscape(raw, index) ? `\\${raw.charAt(index)}` : raw.charAt(index));
    }
    defuseBareLinks(raw, pieces, runsIntoMarkup);
    return pieces;
}

/**
 * Escapes what only means something directly behind an opening bracket: a
 * caret, which makes `[^1]` a footnote and not the text of a link.
 */
export function guardLabelStart(pieces: string[], raw: string): void {
    if (raw.startsWith("^")) {
        pieces[0] = "\\^";
    }
}

/**
 * The text in its escaped form, as it is written between the brackets of a
 * link or an image.
 */
export function escapeLabel(raw: string): string {
    const pieces = escapeCharacters(raw, false);
    guardLabelStart(pieces, raw);
    return pieces.join("");
}

/**
 * Escapes what only means something at the start of a line: a heading, a quote,
 * a list item, a rule, the underline of a heading.
 *
 * `endsLine` says that nothing follows this text on its line. A lone `-` is a
 * list item only then; in front of more markup it is a hyphen.
 */
export function guardLineStart(pieces: string[], raw: string, endsLine: boolean): void {
    const first = raw.charAt(0);
    /** True when a space follows at this position, or the line ends there. */
    const blankAt = (index: number): boolean =>
        raw.charAt(index) === " " || (endsLine && index >= raw.length);

    if (first === ">") {
        pieces[0] = "\\>";
    } else if (first === "#") {
        // Up to six open a heading; a seventh makes it text again.
        if (blankAt(raw.length - raw.replace(/^#{1,6}/, "").length)) {
            pieces[0] = "\\#";
        }
    } else if (first === "+" || first === "-") {
        // A list item — or, for a line of nothing but hyphens, a rule or the
        // underline that turns the line above into a heading. A rule may have
        // spaces between its hyphens.
        if (blankAt(1) || (endsLine && /^[- ]+$/.test(raw))) {
            pieces[0] = `\\${first}`;
        }
    } else if (first === "=") {
        // A single one. Longer rows are escaped already, sign by sign.
        if (endsLine && raw === "=") {
            pieces[0] = "\\=";
        }
    } else {
        const marker = /^\d{1,9}[.)]/.exec(raw);
        if (marker !== null && blankAt(marker[0].length)) {
            const at = marker[0].length - 1;
            pieces[at] = `\\${raw.charAt(at)}`;
        }
    }
}

/**
 * An address as the destination of a link or image.
 *
 * It comes from the URL check and is plain ASCII without spaces, quotes or
 * angle brackets. What is left to guard are the brackets that would end the
 * destination early and the ampersand that would be read as an entity.
 */
export function escapeDestination(url: string): string {
    return url.replace(/[()]/g, "\\$&").replace(ENTITIES, "\\&");
}

/**
 * A code span. Nothing can be escaped inside one, so the fence is made longer
 * than any run of backticks in the text, and padded where the text begins or
 * ends with a backtick.
 *
 * In a table cell a pipe has to be escaped even here — the table is cut into
 * cells before any of its content is read.
 */
export function codeSpan(text: string, inTableCell: boolean): string {
    const content = inTableCell ? text.replace(/\|/g, "\\|") : text;
    const longest = Math.max(0, ...Array.from(content.matchAll(/`+/g), (run) => run[0].length));
    const fence = "`".repeat(longest + 1);
    const padding = content.startsWith("`") || content.endsWith("`") ? " " : "";
    return `${fence}${padding}${content}${padding}${fence}`;
}
