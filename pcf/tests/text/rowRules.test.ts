import { LIMITS } from "../../src/services/text/contract";
import { draftBindColumns, draftCommitColumns, draftSaveColumns, fieldReadColumns, settingsReadColumns } from "../../src/services/text/requests";
import { requestRow } from "../../src/services/text/transport";
import { choiceValue, limit } from "./support/contractFiles";
import { complaintsAbout } from "./support/rowRules";
import { RECORD, USER } from "./support/harness";

/**
 * The guard the tests of the control stand on: it refuses every row the plug-in
 * would refuse. One wrong row for each rule; the row beside it is a good one.
 */

const REQUEST = "99999999-9999-4999-8999-999999999999";
const DRAFT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const COLUMN_OF_FIELD = { recordTable: "account", sourceField: "description" };
const FIELD = { ...COLUMN_OF_FIELD, recordId: RECORD };
const PERSON = { name: "Some One", userId: USER };

function data(directory: unknown, more: Readonly<Record<string, unknown>> = {}): string {
    return JSON.stringify({ directory, ...more });
}

const DRAFT = requestRow(
    "draft.save",
    REQUEST,
    draftSaveColumns({
        ...FIELD,
        draftId: null,
        plainHash: "a".repeat(64),
        sequence: 1,
        baseVersion: 1,
        markdown: "**Hallo** Welt",
        directory: [PERSON],
    })
);

describe("the rows the control sends", () => {
    it.each([
        ["settings.read", settingsReadColumns(COLUMN_OF_FIELD)],
        ["field.read", fieldReadColumns(FIELD)],
        ["draft.commit", draftCommitColumns({ ...FIELD, baseVersion: 2, sequence: 3 })],
        ["draft.commit", draftCommitColumns({ ...FIELD, baseVersion: 0, sequence: 3 })],
        ["draft.bind", draftBindColumns(FIELD, DRAFT_ID)],
        ["cleanup.run", {}],
    ] as const)("are accepted: %s", (kind, columns) => {
        expect(complaintsAbout(kind, requestRow(kind, REQUEST, columns))).toEqual([]);
    });

    it("are accepted: draft.save", () => {
        expect(complaintsAbout("draft.save", DRAFT)).toEqual([]);
    });
});

describe("a row the plug-in would refuse", () => {
    it.each([
        ["a column that is not one of the kind", { ayonto_content: "eA==" }, "ayonto_content does not belong to draft.save"],
        ["a column the table does not have", { ayonto_other: "x" }, "ayonto_other does not belong to draft.save"],
        ["a column the plug-in writes", { ayonto_result: "{}" }, "ayonto_result does not belong to draft.save"],
        ["no value", { ayonto_markdown: null }, "ayonto_markdown is not a text"],
        ["an empty text", { ayonto_markdown: "" }, "ayonto_markdown is empty"],
        ["another type in a text column", { ayonto_plainhash: 7 }, "ayonto_plainhash is not a text"],
        ["a text in a number column", { ayonto_sequence: "1" }, "ayonto_sequence is not a whole number"],
        ["a fraction", { ayonto_sequence: 1.5 }, "ayonto_sequence is not a whole number"],
        ["a number below the range", { ayonto_version: 0 }, "ayonto_version is out of the range of the column"],
        ["a number above the range", { ayonto_rulesversion: 1001 }, "ayonto_rulesversion is out of the range of the column"],
        ["a value that is none of the choices", { ayonto_kind: 7 }, "ayonto_kind is none of the choices"],
        ["a text that is too long", { ayonto_markdown: "a".repeat(1_048_577) }, "ayonto_markdown is longer than the column"],
        ["a name with capitals", { ayonto_sourcefield: "Description" }, "ayonto_sourcefield has not the form of the contract"],
        ["a name with another character", { ayonto_recordtable: "account|a" }, "ayonto_recordtable has not the form of the contract"],
        ["an id in braces", { ayonto_recordid: `{${RECORD.slice(2)}}` }, "ayonto_recordid has not the form of the contract"],
        ["an id with capitals", { ayonto_recordid: "ABCDEFAB-1111-4111-8111-111111111111" }, "ayonto_recordid has not the form of the contract"],
        ["a hash that is too short", { ayonto_plainhash: "a".repeat(63) }, "ayonto_plainhash has not the form of the contract"],
        ["a hash with capitals", { ayonto_plainhash: "A".repeat(64) }, "ayonto_plainhash has not the form of the contract"],
        ["an id of the row that is none", { ayonto_textid: "1" }, "ayonto_textid has not the form of the contract"],
        ["data that is no JSON", { ayonto_data: "{" }, "ayonto_data is not a JSON object"],
        ["data that is a list", { ayonto_data: "[]" }, "ayonto_data is not a JSON object"],
        ["data without the directory", { ayonto_data: "{}" }, "ayonto_data does not hold the directory alone"],
        ["data with something else in it", { ayonto_data: data([], { more: 1 }) }, "ayonto_data does not hold the directory alone"],
        ["a directory that is no list", { ayonto_data: data({}) }, "ayonto_data does not hold the directory alone"],
        [
            "more people than allowed",
            { ayonto_data: data(Array.from({ length: limit("directoryMaxEntries") + 1 }, () => PERSON)) },
            "ayonto_data names too many people",
        ],
        [
            "data longer than a draft may have it",
            { ayonto_data: `${data([PERSON])}${" ".repeat(LIMITS.draftDataMaxLength)}` },
            "ayonto_data is longer than a draft may be",
        ],
        ...(
            [
                ["other members", { id: USER, name: "Some One" }],
                ["one member more", { ...PERSON, type: "systemuser" }],
                ["one member less", { name: "Some One" }],
                ["an empty name", { ...PERSON, name: "" }],
                ["a name that is too long", { ...PERSON, name: "N".repeat(201) }],
                ["a name that is no text", { ...PERSON, name: 7 }],
                ["an id that is none", { ...PERSON, userId: "someone" }],
                ["no object", "Some One"],
            ] as const
        ).map(
            ([what, entry]) =>
                [
                    `an entry with ${what}`,
                    { ayonto_data: data([entry]) },
                    "ayonto_data has an entry that is not exactly a name and a user id",
                ] as const
        ),
        [
            "the kind of another request",
            { ayonto_requestkind: choiceValue("ayonto_requestkind", "field.read") },
            "ayonto_requestkind is not the one of draft.save",
        ],
    ] as const)("%s", (_what, change, complaint) => {
        expect(complaintsAbout("draft.save", { ...DRAFT, ...change })).toEqual([expect.stringContaining(complaint)]);
    });

    it.each([
        ["a required input", "ayonto_sequence", "ayonto_sequence is missing"],
        ["a column every row has", "ayonto_name", "ayonto_name is missing"],
        ["either of two that exclude each other", "ayonto_recordid", "ayonto_recordid and ayonto_draftid: not exactly one of them"],
    ])("one without %s", (_what, column, complaint) => {
        const rest = Object.fromEntries(Object.entries(DRAFT).filter(([name]) => name !== column));

        expect(complaintsAbout("draft.save", rest)).toEqual([complaint]);
    });

    it("one with both of two that exclude each other", () => {
        expect(complaintsAbout("draft.save", { ...DRAFT, ayonto_draftid: DRAFT_ID })).toEqual([
            "ayonto_recordid and ayonto_draftid: not exactly one of them",
        ]);
    });
});
