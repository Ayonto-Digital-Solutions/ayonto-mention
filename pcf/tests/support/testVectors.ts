import * as fs from "node:fs";
import * as path from "node:path";

/**
 * The test vectors every implementation of the plain text rules is checked
 * against. They live at the top of the repository, outside this project, so
 * that the server's tests read the very same files.
 */
const DIRECTORY = path.join(__dirname, "..", "..", "..", "testvectors");

export interface HashVector {
    readonly name: string;
    readonly note: string;
    /** The text, when it is valid Unicode. */
    readonly text?: string;
    /** The text as UTF-16 code units, when it is not: JSON cannot carry a lone surrogate safely. */
    readonly codeUnits?: readonly number[];
    readonly normalized: string;
    readonly sha256: string;
    readonly utf8Length: number;
}

export type SegmentVector = readonly ["text" | "mark", number, number, number, number];

export interface ProjectionVector {
    readonly name: string;
    readonly rule: string;
    readonly markdown: string;
    readonly plainText: string;
    readonly segments?: readonly SegmentVector[];
}

export interface EscapeVector {
    readonly name: string;
    readonly plainText: string;
    readonly markdown: string;
}

export interface OutsideChangeVector {
    readonly name: string;
    readonly note: string;
    readonly markdown: string;
    readonly plainText: string;
    readonly result: {
        readonly markdown: string;
        readonly plainText: string;
        readonly outcome: "unchanged" | "carried" | "partly" | "replaced";
        readonly reason: "rewritten" | "limit" | "unreadable" | "too-long" | null;
        readonly unformatted: readonly (readonly [number, number])[];
        readonly joined: readonly (readonly [number, number])[];
    };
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

export const hashVectors = readVectors<HashVector>("plain-text-hash.json");
export const projectionVectors = readVectors<ProjectionVector>("plain-text-projection.json");
export const escapeVectors = readVectors<EscapeVector>("plain-text-escape.json");
export const outsideChangeVectors = readVectors<OutsideChangeVector>("outside-changes.json");

/** The input of a hash vector as a string, whichever way the file carries it. */
export function hashVectorText(vector: HashVector): string {
    if (vector.text !== undefined) {
        return vector.text;
    }
    if (vector.codeUnits === undefined) {
        throw new Error(`hash vector "${vector.name}" has neither text nor codeUnits`);
    }
    return String.fromCharCode(...vector.codeUnits);
}
