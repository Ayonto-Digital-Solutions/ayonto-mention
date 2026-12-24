import { choiceValue, contract, contractKindM2, limit } from "./contractFiles";
import type { ContractColumn } from "./contractFiles";

/**
 * What the plug-in checks in the row of a request before it does anything with
 * it (contract, sections 3 and 6.4), read from the contract itself. A row it
 * refuses is refused with `PROTOCOL_FIELDS`, and that turns the whole page off.
 */

/** Section 3, the rules of form. They stand in the text of the contract only. */
const NAME = /^[a-z][a-z0-9_]{0,127}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const FORMS: Readonly<Record<string, RegExp>> = {
    ayonto_recordtable: NAME,
    ayonto_sourcefield: NAME,
    ayonto_recordid: ID,
    ayonto_draftid: ID,
    ayonto_recipientuserid: ID,
    ayonto_actoruserid: ID,
    ayonto_eventid: ID,
    ayonto_plainhash: HASH,
    ayonto_contenthash: HASH,
};

/** Section 6.4: how long the name of a person in the directory can be. */
const PERSON_MAX_LENGTH = 200;

type Row = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is Row {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsed(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

function wrongText(column: ContractColumn, value: unknown): string | null {
    if (typeof value !== "string") {
        return "is not a text";
    }
    if (value === "") {
        return "is empty";
    }
    if (column.maxLength !== undefined && value.length > column.maxLength) {
        return "is longer than the column";
    }
    const form = FORMS[column.logicalName];
    return form !== undefined && !form.test(value) ? "has not the form of the contract" : null;
}

function wrongNumber(column: ContractColumn, value: unknown): string | null {
    if (typeof value !== "number" || !Number.isInteger(value)) {
        return "is not a whole number";
    }
    const { minValue = -Infinity, maxValue = Infinity } = column;
    return value < minValue || value > maxValue ? "is out of the range of the column" : null;
}

function wrongValue(column: ContractColumn, value: unknown): string | null {
    switch (column.type) {
        case "primarykey":
            return typeof value === "string" && ID.test(value) ? null : "has not the form of the contract";
        case "nvarchar":
        case "ntext":
            return wrongText(column, value);
        case "int":
            return wrongNumber(column, value);
        case "picklist":
            return (contract.choices[column.choice ?? ""] ?? []).some((option) => option.value === value)
                ? null
                : "is none of the choices";
        default:
            return "is of a type no request has";
    }
}

/** The directory of a draft: exactly this one member, and each entry with exactly a name and a user id. */
function wrongDirectory(data: Row): string | null {
    const { directory } = data;
    if (Object.keys(data).length !== 1 || !Array.isArray(directory)) {
        return "does not hold the directory alone";
    }
    if (directory.length > limit("directoryMaxEntries")) {
        return "names too many people";
    }
    const isEntry = (entry: unknown): boolean =>
        isObject(entry) &&
        Object.keys(entry).length === 2 &&
        typeof entry.name === "string" &&
        entry.name.length >= 1 &&
        entry.name.length <= PERSON_MAX_LENGTH &&
        typeof entry.userId === "string" &&
        ID.test(entry.userId);
    return directory.every(isEntry) ? null : "has an entry that is not exactly a name and a user id";
}

function wrongData(kind: string, text: string): string | null {
    const data = parsed(text);
    if (!isObject(data)) {
        return "is not a JSON object";
    }
    if (kind !== "draft.save") {
        return null;
    }
    return text.length > limit("draftDataMaxLength") ? "is longer than a draft may be" : wrongDirectory(data);
}

/**
 * Everything the plug-in would refuse in this row, each as a sentence that
 * begins with the column. Empty when it would go on to the request itself.
 */
export function complaintsAbout(kind: string, row: Row): readonly string[] {
    const inputs = contractKindM2(kind).input;
    const { clientColumns } = contract.requestRow;
    const allowed = [...clientColumns, ...inputs.map((entry) => entry.column)];
    const complaints: string[] = [];

    for (const [name, value] of Object.entries(row)) {
        const column = contract.columns.find((entry) => entry.logicalName === name);
        if (column === undefined || !allowed.includes(name)) {
            complaints.push(`${name} does not belong to ${kind}`);
            continue;
        }
        const wrong =
            wrongValue(column, value) ??
            (name === "ayonto_data" && typeof value === "string" ? wrongData(kind, value) : null);
        if (wrong !== null) {
            complaints.push(`${name} ${wrong}`);
        }
    }
    const required = [...clientColumns, ...inputs.filter((entry) => entry.need === "required").map((entry) => entry.column)];
    for (const name of required.filter((column) => row[column] === undefined)) {
        complaints.push(`${name} is missing`);
    }
    const exclusive = inputs.filter((entry) => entry.need === "oneOf").map((entry) => entry.column);
    if (exclusive.length > 0 && exclusive.filter((column) => row[column] !== undefined).length !== 1) {
        complaints.push(`${exclusive.join(" and ")}: not exactly one of them`);
    }
    if (row.ayonto_requestkind !== undefined && row.ayonto_requestkind !== choiceValue("ayonto_requestkind", kind)) {
        complaints.push(`ayonto_requestkind is not the one of ${kind}`);
    }
    return complaints;
}
