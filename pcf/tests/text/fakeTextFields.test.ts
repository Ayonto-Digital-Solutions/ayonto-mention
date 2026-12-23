import { COLUMN } from "../../src/services/text/contract";
import { FakeClock } from "../../src/services/text/fake/fakeClock";
import { ADOPTION_GRACE_SECONDS, FakeTextFields, SYSTEM_USER } from "../../src/services/text/fake/fakeTextFields";
import type { FakeDraft, FakeField, FakeVersion } from "../../src/services/text/fake/fakeTextFields";
import { FakeTextWebApi } from "../../src/services/text/fake/fakeTextWebApi";
import { requestRow } from "../../src/services/text/transport";
import type { RequestKind } from "../../src/services/text/contract";
import { limit, requestColumns, scenarios } from "./support/contractFiles";
import type { Scenario, ScenarioRow } from "./support/contractFiles";

/**
 * The fake with versions answers as the plug-in does: every shared scenario
 * about fields and drafts it has a model for is run against it, with what
 * there is before and after.
 */

const KINDS: readonly string[] = ["field.read", "draft.save", "draft.commit", "draft.bind"];
/** The refusals that follow from versions, drafts and lengths. Rights, limits and settings the fake does not have. */
const REFUSALS: readonly (string | null)[] = [
    "MARKDOWN_TOO_LONG",
    "DRAFT_NOT_FOUND",
    "DRAFT_OUTDATED",
    "VERSION_CONFLICT",
    "HASH_MISMATCH",
];
const REQUEST_ID = "00000000-0000-4000-9000-000000000001";

function timeOf(value: unknown): number {
    return typeof value === "string" ? Date.parse(value) : 0;
}

/** Whether something in the scenario hangs on a term that is over: the fake lets nothing expire. */
function hasExpired(scenario: Scenario): boolean {
    const now = timeOf(scenario.now);
    return scenario.before.rows.some(
        ({ columns }) =>
            (columns?.ayonto_expireson !== undefined && timeOf(columns.ayonto_expireson) <= now) ||
            (columns?.ayonto_stalesince !== undefined && columns.ayonto_stalesince !== null)
    );
}

/**
 * Whether it matters what somebody may who is neither the caller nor created or
 * saved the record: the fake lets everybody write.
 */
function hangsOnTheRightsOfOthers({ before, caller }: Scenario): boolean {
    const known = [caller.userId, before.hostRecord?.createdBy, before.hostRecord?.modifiedBy];
    return before.rows.some(
        ({ kind, columns }) =>
            kind === "draft" &&
            columns !== null &&
            textIn(columns, COLUMN.recordId) !== "" &&
            !known.includes(textIn(columns, "ayonto_actoruserid"))
    );
}

function isModelled(scenario: Scenario): boolean {
    const { expect: expected } = scenario;
    return (
        KINDS.includes(scenario.request.kind) &&
        scenario.transport === undefined &&
        scenario.fault === undefined &&
        scenario.follows === undefined &&
        !hasExpired(scenario) &&
        !hangsOnTheRightsOfOthers(scenario) &&
        (expected.outcome === "done"
            ? expected.result?.withheld !== true
            : expected.outcome === "rejected" && REFUSALS.includes(expected.code))
    );
}

const MODELLED = scenarios.filter(isModelled);

function textIn(columns: Readonly<Record<string, unknown>>, column: string): string {
    const value = columns[column];
    return typeof value === "string" ? value : "";
}

function fieldIn(columns: Readonly<Record<string, unknown>>): FakeField {
    return {
        recordTable: textIn(columns, COLUMN.recordTable),
        recordId: textIn(columns, COLUMN.recordId),
        sourceField: textIn(columns, COLUMN.sourceField),
    };
}

function contentOf(columns: Readonly<Record<string, unknown>>): Omit<FakeDraft, "sequence" | "version" | "user"> {
    return {
        markdown: textIn(columns, COLUMN.markdown),
        plainHash: textIn(columns, COLUMN.plainHash),
        data: JSON.stringify(columns[COLUMN.data] ?? { directory: [] }),
        rulesVersion: Number(columns[COLUMN.rulesVersion]),
        savedOn: timeOf(columns.ayonto_savedon),
    };
}

/** What the fake holds, in the columns of the table; an empty one is null. */
function columnsOf(held: FakeVersion | FakeDraft | null): Readonly<Record<string, unknown>> | null {
    if (held === null) {
        return null;
    }
    return {
        [COLUMN.markdown]: held.markdown === "" ? null : held.markdown,
        [COLUMN.plainHash]: held.plainHash,
        [COLUMN.version]: held.version ?? undefined,
        ...("sequence" in held ? { [COLUMN.sequence]: held.sequence } : {}),
    };
}

/** Puts a row a scenario begins with into the fake. */
function put(fields: FakeTextFields, { kind, columns }: ScenarioRow): void {
    if (columns === null) {
        return;
    }
    const user = textIn(columns, "ayonto_actoruserid");
    if (kind === "fieldstate") {
        fields.setVersion(fieldIn(columns), {
            ...contentOf(columns),
            version: Number(columns[COLUMN.version]),
            actorUserId: user,
        });
    } else if (kind === "draft") {
        const version = columns[COLUMN.version];
        fields.setDraft(columns, {
            ...contentOf(columns),
            sequence: Number(columns[COLUMN.sequence]),
            version: typeof version === "number" ? version : null,
            user,
        });
    }
}

describe("the fake with versions", () => {
    it("knows the scenarios about versions and drafts, of every kind and with every refusal it has", () => {
        for (const kind of KINDS) {
            expect(MODELLED.filter((scenario) => scenario.request.kind === kind).length).toBeGreaterThanOrEqual(3);
        }
        for (const code of REFUSALS) {
            expect(MODELLED.map((scenario) => scenario.expect.code)).toContain(code);
        }
        expect(ADOPTION_GRACE_SECONDS).toBe(limit("adoptionGraceSeconds"));
    });

    it.each(MODELLED.map((scenario) => [scenario.id, scenario] as const))("answers as the plug-in: %s", async (_id, scenario) => {
        const clock = new FakeClock(scenario.now);
        const api = new FakeTextWebApi(clock, { caller: scenario.caller.userId });
        const fields = new FakeTextFields(api, clock);
        const { hostRecord, rows } = scenario.before;
        const columns = requestColumns(scenario);
        const field = fieldIn(columns);
        if (hostRecord !== null) {
            fields.save(field.recordId, hostRecord.plainText, hostRecord.createdBy, timeOf(hostRecord.createdOn));
        }
        rows.forEach((row) => put(fields, row));
        const versionsBefore = fields.versionsOf(field);

        await api.createRecord("ayonto_text", requestRow(scenario.request.kind as RequestKind, REQUEST_ID, columns));
        const answer = await api.retrieveRecord("ayonto_text", REQUEST_ID);

        const result = answer[COLUMN.result];
        const { outcome, code, result: expected, outputColumns } = scenario.expect;
        expect({ code: answer[COLUMN.errorCode] ?? null }).toEqual({ code });
        const read = typeof result === "string" ? (JSON.parse(result) as Record<string, unknown>) : null;
        if (outcome === "done" || expected !== null) {
            // When a draft expires is nothing the fake has a model for.
            const inWords = read?.actorUserId === SYSTEM_USER ? { actorUserId: "SYSTEM" } : {};
            expect({ ...read, ...inWords, expiresOn: null }).toEqual({ ...expected, expiresOn: null });
        }
        for (const [column, value] of Object.entries(outputColumns)) {
            expect(answer[column] ?? null).toBe(value);
        }
        if (scenario.runs.includes("organizationService") && !(scenario.after ?? []).some(({ kind }) => kind === "fieldstate")) {
            // What `after` does not name is as it was: no version came about unseen.
            expect(fields.versionsOf(field)).toEqual(versionsBefore);
        }
        for (const { kind, key, columns: wanted } of scenario.after ?? []) {
            if (kind !== "fieldstate" && kind !== "draft") {
                continue;
            }
            const found =
                kind === "fieldstate"
                    ? columnsOf(fields.versionOf(field))
                    : columnsOf(field.recordId === "" ? (fields.unboundDrafts()[0] ?? null) : fields.draftOf(field, key.split("|").at(-1)));
            if (wanted === null) {
                // A row that is gone. Two rows of a kind have two keys: the draft of the record, and the one of before.
                const isUnbound = key.startsWith("dn|");
                expect(isUnbound ? fields.unboundDrafts(scenario.caller.userId) : [found].filter((row) => row !== null)).toEqual([]);
                continue;
            }
            // A scenario names the columns that matter, and only those.
            const compared = Object.keys(found ?? {}).filter((column) => column in wanted);
            expect(compared).not.toEqual([]);
            for (const column of compared) {
                expect({ kind, column, value: found?.[column] }).toEqual({ kind, column, value: wanted[column] });
            }
        }
    });
});
