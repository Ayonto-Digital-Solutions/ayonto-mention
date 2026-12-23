/**
 * What the editor is given and what it gives back.
 *
 * Nothing here knows CodeMirror, React or Dataverse. These are the values that
 * cross the edge of the editor, and the rules for telling a field that has
 * formatting from one that is plain text.
 */
import { applyOutsideChange } from "../domain/outsideChanges";
import { MAX_TEXT_LENGTH, canonicalPlainText, readMarkdown } from "../domain/plainText";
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
 */
export type PlainReason = ReadingFailure | "limit" | "error";

/**
 * The content of a field, as the editor is handed it.
 *
 * Two kinds, because plain text cannot be handed over as Markdown: six thousand
 * asterisks are a text within the limit whose Markdown is not, and read as
 * Markdown they would be something else than the column says.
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
 * `forced` is the reason the content was handed over as plain text. Such a
 * field stays plain text however short it gets: what it holds was never
 * Markdown.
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
export function createFieldReader(forced: PlainReason | null): (text: string) => FieldReading {
    let lastText: string | null = null;
    let lastReading: FieldReading | null = null;
    return (text) => {
        if (lastReading === null || lastText !== text) {
            lastReading = readField(text, forced);
            lastText = text;
        }
        return lastReading;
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
 * Content that was handed over as plain text stays plain text. A field that
 * lost its formatting on its own, by growing past the length limit, is handed
 * back as the text it is and reads itself the same way again.
 */
export function contentAfter(previous: EditorContent, change: EditorChange): EditorContent {
    if (change.markdown !== null) {
        return { kind: "markdown", markdown: change.markdown };
    }
    return previous.kind === "plain"
        ? { kind: "plain", text: change.plainText, reason: previous.reason }
        : { kind: "markdown", markdown: change.plainText };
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

/**
 * The content of a field that has no stored Markdown: the text of its column,
 * written as Markdown that reads back as exactly that text.
 *
 * This is how a field opens as long as nothing but the column holds it. Where
 * the text cannot be had as Markdown — it is too long, or writing it ran into a
 * limit — the field is plain text. So it is when taking it over fails with an
 * error: the record has to open.
 */
export function contentFromColumn(columnText: string): EditorContent {
    try {
        const result = applyOutsideChange("", columnText);
        if (result.projection !== null) {
            return { kind: "markdown", markdown: result.markdown };
        }
        const reason = result.reason === null || result.reason === "rewritten" ? "error" : result.reason;
        return { kind: "plain", text: result.plainText, reason };
    } catch {
        return { kind: "plain", text: canonicalPlainText(columnText), reason: "error" };
    }
}
