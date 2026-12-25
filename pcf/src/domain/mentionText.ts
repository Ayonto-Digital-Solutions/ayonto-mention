/**
 * Where a mention may begin and end in a text, and what an "@" in front of the
 * caret asks for.
 *
 * Pure: nothing here knows the editor, React or Dataverse. Who is meant by a
 * name that stands in a text is said in `mentionDirectory.ts`.
 */

/**
 * Characters that may precede an "@" for it to start a mention. "\u203a" is what
 * the plain text of 2.0 writes for ">", and counts like it.
 */
const MENTION_BOUNDARY = /[\s([{>\u203a]/;

/**
 * Characters that end a mention. Anything else — a letter, a digit, a hyphen —
 * continues the name, so "@Dana Winter" is not a mention of "Dana".
 */
const MENTION_END = /[\s,.;:!?()[\]{}"]/;

/**
 * Signs people write formatting with. Whoever writes "**@Dana**" by hand gets to
 * the "@" and to the end of the name before there is anything bold, so signs
 * that stand in the text next to a name are looked past.
 */
const FORMAT_SIGN = /[*_~=]/;

/** More signs than this in a row are no formatting anybody writes. */
const MAX_SIGNS = 8;

/**
 * True when an "@" at this index could have opened a mention.
 *
 * The one rule: it stands at the beginning of the text, or behind whitespace or
 * an opening bracket, with or without signs of formatting in between. That is
 * what keeps the "@" of an e-mail address from reading as a mention of the
 * domain behind it.
 */
export function opensMention(text: string, at: number): boolean {
    if (text[at] !== "@") {
        return false;
    }
    let before = at - 1;
    while (before >= Math.max(0, at - MAX_SIGNS) && FORMAT_SIGN.test(text.charAt(before))) {
        before--;
    }
    return before < 0 || MENTION_BOUNDARY.test(text.charAt(before));
}

/**
 * True when a mention may end just before this index: at a boundary or the end,
 * with or without signs of formatting in front of it.
 */
export function endsMention(text: string, at: number): boolean {
    let behind = at;
    while (behind < Math.min(text.length, at + MAX_SIGNS) && FORMAT_SIGN.test(text.charAt(behind))) {
        behind++;
    }
    return behind >= text.length || MENTION_END.test(text.charAt(behind));
}

/**
 * True when this stretch of text reads as a whole mention, from its "@" to its
 * last character.
 *
 * For a position that comes from a stored payload of 1.x, in text somebody else
 * may have edited since. On its own it proves nothing, so it is held to what the
 * editor would have produced: an "@" that could have opened a mention, at least
 * one character of a name, an end where a mention may end, and no line break in
 * between.
 *
 * The control reads no such payload any more. The server does, and holds it to a
 * copy of this rule, `server/Ayonto.Mention.Ingest/Text/MentionSpans.cs`. The
 * tests of both sides go through the same cases. "\u203a" and the signs of
 * formatting are not in the copy: no text of 1.x was written with them.
 *
 * `"@Alex Rivera"` in `"@Alex RiveraX"` fails here, and is meant to: drawing the
 * first twelve characters as a person would show a name the text does not have.
 */
export function readsAsMentionSpan(text: string, span: TextSpan): boolean {
    if (span.end <= span.start + 1 || span.end > text.length) {
        return false;
    }
    if (!opensMention(text, span.start) || !endsMention(text, span.end)) {
        return false;
    }

    return !/[\r\n]/.test(text.slice(span.start, span.end));
}

/** A mention query never spans more characters than this. */
export const MAX_QUERY_LENGTH = 40;

export interface MentionTrigger {
    /** Index of the "@" that opened the mention. */
    readonly start: number;
    /** Index just past the last character belonging to the query. */
    readonly end: number;
    /** The text typed after the "@", without the "@" itself. */
    readonly query: string;
}

/**
 * Finds the mention the caret currently sits in, or null when the caret is not
 * inside one.
 *
 * A mention starts at an "@" that is either at the beginning of the text or
 * preceded by whitespace or an opening bracket — which is what keeps an e-mail
 * address from triggering one. User names contain a space, so the query may hold
 * one too, but not more and not a trailing one. Without that bound the query
 * would keep swallowing the rest of the sentence and every further keystroke
 * would trigger another lookup. The query also never crosses a line break and
 * never grows past MAX_QUERY_LENGTH.
 *
 * `opens` answers for the one "@" that is looked at. Left out, the text itself
 * is asked. An editor whose text is Markdown asks the plain text instead: there
 * the asterisks in front of a bold name are no character of the text.
 */
export function findMentionTrigger(
    text: string,
    caret: number,
    opens: (text: string, at: number) => boolean = opensMention
): MentionTrigger | null {
    if (caret < 0 || caret > text.length) {
        return null;
    }

    const lowerBound = Math.max(0, caret - (MAX_QUERY_LENGTH + 1));
    for (let i = caret - 1; i >= lowerBound; i--) {
        const character = text[i];

        if (character === "\n" || character === "\r") {
            return null;
        }

        if (character === "@") {
            if (!opens(text, i)) {
                return null;
            }

            const query = text.slice(i + 1, caret);
            if (query.endsWith(" ") || query.split(" ").length > 2) {
                return null;
            }

            return { start: i, end: caret, query };
        }
    }

    return null;
}

/** A stretch of text, from `start` up to but not including `end`. */
export interface TextSpan {
    readonly start: number;
    readonly end: number;
}

/**
 * The stretch that goes when a mention is deleted.
 *
 * A mention standing in a sentence has a space on either side of it. Leaving
 * both behind would put a double space where the name was, so the one behind
 * the mention goes with it.
 */
export function withFollowingSpace(text: string, span: TextSpan): TextSpan {
    const takesIt = span.start > 0 && text[span.start - 1] === " " && text[span.end] === " ";
    return takesIt ? { start: span.start, end: span.end + 1 } : span;
}
