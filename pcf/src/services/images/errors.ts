/**
 * What an error of the Web API means for an image. Only its number is read. Its
 * text is not: it is in the language of the server, and may name a record.
 */

/** The number an error carries, without a sign, or null. The platform gives it both ways. */
export function errorNumber(error: unknown): number | null {
    if (typeof error !== "object" || error === null) {
        return null;
    }
    const { errorCode, code } = error as { readonly errorCode?: unknown; readonly code?: unknown };
    for (const value of [errorCode, code]) {
        const number = typeof value === "string" && /^(?:0x[0-9a-f]+|-?\d+)$/i.test(value) ? Number(value) : value;
        if (typeof number === "number" && Number.isInteger(number) && number !== 0) {
            return number >>> 0;
        }
    }
    return null;
}

const NO_RIGHTS: ReadonlySet<number> = new Set([
    0x80040220, // PrivilegeDenied
    0x80048306, // unManagedIdsAccessDenied
    0x80042f09, // UserNotAssignedRoles
]);

const NO_TABLE: ReadonlySet<number> = new Set([
    0x80041102, // QueryBuilderNoEntity
    0x80094005, // EntityNotFound
    0x80060888, // CrmHttpClientError: the address names nothing the environment has
]);

/** ObjectDoesNotExist. Said of a row, and of a table as well where no row is asked for. */
const NOT_THERE = 0x80040217;

const TOO_LARGE = 0x80044a02;
/** ProcessImageFailure: neither the right kind nor the right size, and it does not say which. */
const NOT_AN_IMAGE = 0x80072553;

export type ErrorMeaning = "no-rights" | "no-table" | "not-there" | "too-large" | "refused" | "unreachable" | "failed";

export function meaningOf(error: unknown): ErrorMeaning {
    const number = errorNumber(error);
    if (number === null) {
        // The platform numbers its answers. Without a number there was none.
        return "unreachable";
    }
    if (NO_RIGHTS.has(number)) {
        return "no-rights";
    }
    if (NO_TABLE.has(number)) {
        return "no-table";
    }
    switch (number) {
        case NOT_THERE:
            return "not-there";
        case TOO_LARGE:
            return "too-large";
        case NOT_AN_IMAGE:
            return "refused";
        default:
            return "failed";
    }
}
