/**
 * Which plain text belongs to a stretch of the Markdown: what goes when that
 * stretch is deleted, and what a copy of it reads as.
 */
import type { PlainTextProjection } from "../domain/plainText";

/** A stretch of plain text. */
interface Stretch {
    readonly from: number;
    readonly to: number;
}

/**
 * The plain text that belongs to a stretch of the Markdown, and goes when that
 * goes.
 *
 * Copied text goes character by character. What stands for a piece of Markdown
 * as a whole — a bullet, an address in brackets — goes when all of that piece
 * does, and stays when only a part of it was taken: better a word too many than
 * one nobody deleted. What was written in front of a piece without standing for
 * any of it, the indent of a line of code, goes with what it stands in front of.
 *
 * A list and not one stretch: the footnotes stand at the end of the plain text
 * and anywhere in the Markdown.
 */
export function plainStretches(projection: PlainTextProjection, from: number, to: number, sourceLength: number): Stretch[] {
    if (from === to) {
        return [];
    }
    if (from === 0 && to === sourceLength) {
        return projection.text === "" ? [] : [{ from: 0, to: projection.text.length }];
    }
    const stretches: Stretch[] = [];
    for (const segment of projection.segments) {
        if (segment.kind === "text") {
            const start = Math.max(from, segment.sourceFrom);
            const end = Math.min(to, segment.sourceTo);
            if (start < end) {
                const shift = segment.plainFrom - segment.sourceFrom;
                stretches.push({ from: start + shift, to: end + shift });
            }
        } else if (from <= segment.sourceFrom && segment.sourceTo <= to && segment.sourceFrom < to) {
            if (segment.plainFrom < segment.plainTo) {
                stretches.push({ from: segment.plainFrom, to: segment.plainTo });
            }
        }
    }
    return stretches;
}

/** The plain text of a stretch of the Markdown. */
export function plainTextOf(projection: PlainTextProjection, from: number, to: number, sourceLength: number): string {
    return plainStretches(projection, from, to, sourceLength)
        .map((stretch) => projection.text.slice(stretch.from, stretch.to))
        .join("");
}
