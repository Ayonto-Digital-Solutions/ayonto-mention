/**
 * The text of a column that is set up without formatting (contract, section
 * 6.14): plain text on purpose, in which "**" is two asterisks.
 *
 * To the controller such a text is a document like any other. Its source is
 * the canonical plain text, which is its own projection, so everything that
 * holds for drafts, commits, saves and fields that are left holds for it too.
 * What is stored has no Markdown, and what is shown says that there is none;
 * both is done where it goes out.
 */
import type { OutsideChangeResult } from "../domain/outsideChanges";
import { canonicalPlainText, withinLengthLimit } from "../domain/plainText";
import type { MarkdownReading, PlainTextProjection } from "../domain/plainText";

function projectionOf(text: string): PlainTextProjection {
    return { text, segments: [], blocks: [], links: [], footnotesFrom: text.length };
}

/** A text as it stands is what it means. Only its length can be in the way. */
export function readUnformatted(source: string): MarkdownReading {
    const text = canonicalPlainText(source);
    return withinLengthLimit(text)
        ? { projection: projectionOf(text), failure: null }
        : { projection: null, failure: "too-long" };
}

/** A text that was changed outside takes the place of the one before, whole. There is nothing to carry over. */
export function takeUnformatted(source: string, plainText: string): OutsideChangeResult {
    const text = canonicalPlainText(plainText);
    const { projection, failure } = readUnformatted(text);
    return {
        markdown: text,
        plainText: text,
        outcome: failure !== null ? "replaced" : text === source ? "unchanged" : "carried",
        reason: failure,
        unformatted: [],
        joined: [],
        projection,
    };
}
