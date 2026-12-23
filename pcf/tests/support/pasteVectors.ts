import * as fs from "node:fs";
import * as path from "node:path";

import type { UrlContext } from "../../src/domain/urlPolicy";

/**
 * The test vectors for the URL check and for pasted HTML. They live at the top
 * of the repository, outside this project, so that another implementation of
 * the same rules — the server's URL check — reads the very same files.
 */
const DIRECTORY = path.join(__dirname, "..", "..", "..", "testvectors");

export interface UrlVector {
    readonly name: string;
    /** Why the result is what it is, where that is not plain. Not read by any test. */
    readonly note?: string;
    readonly input: string;
    readonly context: UrlContext;
    /** The image hosts the policy releases. Left out where the caller passes no policy at all. */
    readonly allowedImageHosts?: readonly string[];
    readonly expected:
        | { readonly allowed: true; readonly url: string; readonly imageId?: string }
        | { readonly allowed: false; readonly reason: string };
}

export interface PasteVector {
    readonly name: string;
    /** Where the markup comes from or what it is meant to show. */
    readonly note?: string;
    readonly html: string;
    readonly allowedImageHosts?: readonly string[];
    readonly markdown: string;
}

/**
 * Reads one vector file — the real one, and refuses an empty one, so a file
 * that was moved or emptied fails the tests instead of passing them vacuously.
 */
function readVectors<T extends { readonly name: string }>(file: string): readonly T[] {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(DIRECTORY, file), "utf8"));
    const cases: unknown = typeof parsed === "object" && parsed !== null && "cases" in parsed ? parsed.cases : undefined;
    if (!Array.isArray(cases) || cases.length === 0) {
        throw new Error(`${file} holds no test vectors`);
    }
    // The shape is the file's contract; the tests that use the vectors check it by using them.
    const vectors = cases as readonly T[];
    if (new Set(vectors.map((vector) => vector.name)).size !== vectors.length) {
        throw new Error(`${file} names a test vector twice`);
    }
    return vectors;
}

export const urlPolicyVectors = readVectors<UrlVector>("url-policy.json");
export const pasteVectors = readVectors<PasteVector>("paste-html.json");
