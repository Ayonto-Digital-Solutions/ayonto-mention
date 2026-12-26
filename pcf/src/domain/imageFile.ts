/**
 * Which files are taken as an image, and under which name.
 *
 * What a file is, its first bytes say. The type the system reports comes from
 * the ending of the name, and that is written by whoever named the file. SVG is
 * not among the types: it is a document that can hold scripts.
 */

import { opensMention } from "./mentionText";

export type ImageKind = "png" | "jpeg" | "gif";

/** The size the image column of the table takes: 10 240 KB. */
export const MAX_IMAGE_BYTES = 10_240 * 1024;

/** The types a file dialog offers. */
export const IMAGE_MEDIA_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif"];

/** The length of the name column of the table. The text names the image the same way. */
export const MAX_IMAGE_NAME = 100;

const SIGNATURES: readonly (readonly [ImageKind, readonly number[]])[] = [
    ["png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["jpeg", [0xff, 0xd8, 0xff]],
    // "GIF87a" and "GIF89a"
    ["gif", [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]],
    ["gif", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
];

/** So many bytes from the start of a file are enough to tell what it is. */
export const SIGNATURE_LENGTH = 8;

/** What a file is by its first bytes, or null for one that is not taken. */
export function imageKindOf(head: ArrayLike<number>): ImageKind | null {
    const match = SIGNATURES.find(([, signature]) => signature.every((byte, index) => head[index] === byte));
    return match?.[0] ?? null;
}

/**
 * Characters that show nothing and do something: control characters, line and
 * paragraph separators, and the marks that turn the direction of writing. With
 * one of those "gpj.exe" can be made to look like the end of another name.
 */
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufffe\uffff]/g;

/** Half of a surrogate pair. Only in Unicode mode does the class match just those. */
const LONE_SURROGATE = /[\ud800-\udfff]/gu;

/**
 * A name without each "@" that could mention somebody: the text around it may
 * hold a person of that name. An image mentions nobody.
 */
function withoutMentions(name: string): string {
    let kept = "";
    for (const character of name) {
        if (character !== "@" || !opensMention(`${kept}@`, kept.length)) {
            kept += character;
        }
    }
    return kept;
}

/**
 * A file name without what does not belong into a line of text; "" when nothing
 * is left. A backtick becomes an apostrophe: with one somebody types in front
 * of the image, everything between the two would be code, and the image words.
 */
function cleaned(name: string): string {
    const line = name.replace(LONE_SURROGATE, "").replace(UNSEEN, " ").replace(/`/g, "'").replace(/\s+/g, " ").trim();
    return withoutMentions(line).trim();
}

/** Cuts a name to the length of the column, and keeps its ending. No pair of surrogates is cut in half. */
function shortened(name: string): string {
    if (name.length <= MAX_IMAGE_NAME) {
        return name;
    }
    const ending = /\.[A-Za-z0-9]{1,5}$/.exec(name)?.[0] ?? "";
    const start = name.slice(0, MAX_IMAGE_NAME - ending.length - 1).replace(/[\ud800-\udbff]$/, "");
    return `${start.trimEnd()}…${ending}`;
}

/** The name an image goes by, in the table and in the text. `fallback` is for a file without a usable one. */
export function imageName(fileName: string, fallback: string): string {
    const name = shortened(cleaned(fileName));
    return name === "" ? fallback : name;
}
