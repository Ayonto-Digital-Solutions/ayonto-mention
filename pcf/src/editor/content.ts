/**
 * What the editor is given and what it gives back.
 *
 * Nothing here knows CodeMirror, React or Dataverse. These are the values that
 * cross the edge of the editor, and the rules for telling a field that has
 * formatting from one that is plain text.
 */
import { applyOutsideChange } from "../domain/outsideChanges";
import { MAX_TEXT_LENGTH, canonicalPlainText, readMarkdown, withinLengthLimit } from "../domain/plainText";
import type { PlainTextProjection, ReadingFailure } from "../domain/plainText";

/**
 * `edit`:   Markdown with the live preview; markup shows on the line being edited.
 * `source`: Markdown as it is written, highlighted, nothing hidden.
 * `read`:   the preview alone, and nothing can be changed.
 */
export type EditorMode = "edit" | "source" | "read";

export const EDITOR_MODES: readonly EditorMode[] = ["edit", "source", "read"];

/**
 * Why a field is edited as plain text, without formatting.
 *
 * `too-long`:   the Markdown or the plain text derived from it is longer than
 *               may be read.
 * `unreadable`: the Markdown nests deeper than this browser can follow.
 * `limit`:      taking the column's text over ran into a limit of work or time.
 * `error`:      reading failed with an error in this code. The field stays
 *               usable; the text is not looked at.
 * `loading`:    the field is still being read. Nobody knows its formatting yet,
 *               so none is offered.
 * `unformatted`: there is no formatting to be had for this field. Whoever hands
 *               it over says why, where there is something to say.
 *
 * The editor itself speaks about all of them but the last two.
 */
export type PlainReason = ToldPlainReason | "loading" | "unformatted";

/** The reasons the editor gives to the user. */
export type ToldPlainReason = ReadingFailure | "limit" | "error";

/** Whether the editor says why a field is plain text, or leaves that to others. */
export function isTold(reason: PlainReason): reason is ToldPlainReason {
    return reason !== "loading" && reason !== "unformatted";
}

/**
 * The content of a field, as the editor is handed it.
 *
 * Two kinds, because plain text cannot be handed over as Markdown: six thousand
 * asterisks are a text within the limit whose Markdown is not, and read as
 * Markdown they would be something else than the column says.
 *
 * Whoever holds Markdown that cannot be read hands over the text of the column
 * instead, as plain text. The editor has no other text to show than the one it
 * is given, and would show, and report, the Markdown as it is written.
 */
export type EditorContent =
    | { readonly kind: "markdown"; readonly markdown: string }
    | { readonly kind: "plain"; readonly text: string; readonly reason: PlainReason };

/**
 * One change made in the editor.
 *
 * With formatting: the Markdown, the plain text derived from it and the
 * projection that says which part of one belongs to which part of the other.
 * Without: the text alone. `markdown` is null then, on purpose — what the field
 * holds is no Markdown, and nothing may store it as such.
 */
export type EditorChange =
    | {
          readonly markdown: string;
          readonly plainText: string;
          readonly projection: PlainTextProjection;
      }
    | {
          readonly markdown: null;
          readonly plainText: string;
          readonly projection: null;
          readonly reason: PlainReason;
      };

/** What reading the editor's document gave. */
export type FieldReading =
    | {
          readonly kind: "formatted";
          readonly markdown: string;
          readonly plainText: string;
          readonly projection: PlainTextProjection;
      }
    | { readonly kind: "plain"; readonly plainText: string; readonly reason: PlainReason };

function plain(text: string, reason: PlainReason): FieldReading {
    // The text goes out in the one form plain text has everywhere else. Every
    // swap is one character for one, so no position moves.
    return { kind: "plain", plainText: canonicalPlainText(text), reason };
}

/**
 * Reads the document of the editor.
 *
 * This is the one place the editor reads a field's content, and the one place
 * that catches what `readMarkdown` throws: an error in the reading must not
 * leave a record that cannot be opened. The field is plain text then, and says
 * so.
 *
 * `forced` is the reason the document is plain text, whether it was handed over
 * as that or became it. Such a field stays plain text however short it gets:
 * what it holds is no Markdown.
 */
export function readField(text: string, forced: PlainReason | null): FieldReading {
    if (forced !== null) {
        return plain(text, forced);
    }
    try {
        const reading = readMarkdown(text);
        return reading.projection === null
            ? plain(text, reading.failure)
            : { kind: "formatted", markdown: text, plainText: reading.projection.text, projection: reading.projection };
    } catch {
        return plain(text, "error");
    }
}

/**
 * A reader that remembers its last answer.
 *
 * One change is asked about more than once on its way through the editor —
 * whether it fits the column, whether the field keeps its formatting, what to
 * report — and the text is parsed once for all of them.
 */
export function createFieldReader(): (text: string, forced: PlainReason | null) => FieldReading {
    let last: { readonly text: string; readonly forced: PlainReason | null; readonly reading: FieldReading } | null = null;
    return (text, forced) => {
        if (last?.text !== text || last.forced !== forced) {
            last = { text, forced, reading: readField(text, forced) };
        }
        return last.reading;
    };
}

/** The change a reading is reported as. */
export function changeOf(reading: FieldReading): EditorChange {
    return reading.kind === "formatted"
        ? { markdown: reading.markdown, plainText: reading.plainText, projection: reading.projection }
        : { markdown: null, plainText: reading.plainText, projection: null, reason: reading.reason };
}

/**
 * What a field holds after a change, in the form it can be handed to an editor
 * again.
 *
 * The editor owns its document for as long as it lives, but it does not always
 * live as long as the form: whoever shows it may build it anew, and must then
 * hand it what it last reported, not what it was first given.
 *
 * A field without formatting is handed back as the plain text it is, whether it
 * was that from the start or became it. Read as Markdown, the same characters
 * would be another text.
 */
export function contentAfter(change: EditorChange): EditorContent {
    return change.markdown === null
        ? { kind: "plain", text: change.plainText, reason: change.reason }
        : { kind: "markdown", markdown: change.markdown };
}

/**
 * How much of the length limit a field with formatting uses, from 0 to 1 and
 * beyond. The longer of its two texts counts: both are held to the limit.
 */
export function lengthShare(reading: FieldReading): number {
    return reading.kind === "formatted"
        ? Math.max(reading.markdown.length, reading.plainText.length) / MAX_TEXT_LENGTH
        : 0;
}

/** The content of a field that is handed over as plain text, in the one form plain text has. */
export function plainContent(text: string, reason: PlainReason): EditorContent {
    return { kind: "plain", text: canonicalPlainText(text), reason };
}

/**
 * The content of a field whose Markdown was stored.
 *
 * Markdown that cannot be read is never shown as if it were the text: the field
 * is the text of its column then, without formatting.
 */
export function contentFromStored(markdown: string, columnText: string): EditorContent {
    const reading = readField(markdown, null);
    return reading.kind === "formatted" ? { kind: "markdown", markdown } : plainContent(columnText, reading.reason);
}

/**
 * Markdown brought in line with a text that was edited without its formatting;
 * null where the two do not come together in Markdown that can be read. Then
 * the field stays the plain text it is.
 */
export function formattingFor(text: string, markdown: string): string | null {
    if (!withinLengthLimit(text)) {
        return null;
    }
    try {
        const result = applyOutsideChange(markdown, text);
        return result.projection === null ? null : result.markdown;
    } catch {
        return null;
    }
}
