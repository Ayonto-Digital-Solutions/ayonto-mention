import { COLUMN } from "../../src/services/text/contract";
import { FakeClock } from "../../src/services/text/fake/fakeClock";
import {
    ADOPTION_GRACE_SECONDS,
    FakeTextFields,
    OPEN_MENTIONS_SEEN,
    SYSTEM_USER,
    UNLISTED_MENTION_HOURS,
} from "../../src/services/text/fake/fakeTextFields";
import type { FakeDraft, FakeEpisode, FakeField, FakeVersion } from "../../src/services/text/fake/fakeTextFields";
import { FakeTextWebApi } from "../../src/services/text/fake/fakeTextWebApi";
import { requestRow } from "../../src/services/text/transport";
import type { RequestKind } from "../../src/services/text/contract";
import { limit, requestColumns, scenarios, scenariosM2 } from "./support/contractFiles";
import type { Scenario, ScenarioRow } from "./support/contractFiles";

/**
 * The fake with versions answers as the plug-in does: every shared scenario
 * about fields and drafts it has a model for is run against it, with what
 * there is before and after.
 */

const KINDS: readonly string[] = ["field.read", "draft.save", "draft.commit", "draft.bind"];
const KINDS_M2: readonly string[] = [...KINDS, "mention.register"];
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

/** Whether a version without formatting is kept from somebody who may only read: the fake lets everybody write. */
function isKeptFromReaders({ request, before, caller, expect: expected }: Scenario): boolean {
    const isPlain = ({ kind, columns }: ScenarioRow): boolean => kind === "fieldstate" && textIn(columns ?? {}, COLUMN.markdown) === "";
    return request.kind === "field.read" && !caller.hostWrite && expected.result?.state === "none" && before.rows.some(isPlain);
}

function isModelled(scenario: Scenario): boolean {
    const { expect: expected } = scenario;
    return (
        KINDS_M2.includes(scenario.request.kind) &&
        !isKeptFromReaders(scenario) &&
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
const MODELLED_M2 = scenariosM2.filter(isModelled);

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

function episodeIn(columns: Readonly<Record<string, unknown>>): FakeEpisode {
    return {
        eventId: textIn(columns, "ayonto_eventid"),
        episode: Number(columns.ayonto_episode),
        userId: textIn(columns, COLUMN.recipientUserId),
        actorUserId: textIn(columns, "ayonto_actoruserid"),
        requestedOn: timeOf(columns.ayonto_deliveryrequestedon),
        isOpen: columns.ayonto_episodeopen === true,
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
        [COLUMN.data]: JSON.parse(held.data) as unknown,
        ...("sequence" in held ? { [COLUMN.sequence]: held.sequence } : {}),
    };
}

/** Puts a row a scenario begins with into the fake. */
function put(fields: FakeTextFields, { kind, columns, genuine }: ScenarioRow): void {
    if (columns === null) {
        return;
    }
    const user = textIn(columns, "ayonto_actoruserid");
    if (kind === "mention") {
        // One somebody else put there counts as absent.
        if (genuine !== false) {
            fields.setEpisode(fieldIn(columns), episodeIn(columns));
        }
    } else if (kind === "fieldstate") {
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
        expect(UNLISTED_MENTION_HOURS).toBe(limit("unlistedMentionHours"));
        expect(OPEN_MENTIONS_SEEN).toBe(limit("openMentionsSeen"));
    });

    it("knows those of the second milestone about texts without formatting and about mentions", () => {
        for (const kind of KINDS_M2) {
            expect(MODELLED_M2.map((scenario) => scenario.request.kind)).toContain(kind);
        }
        for (const outcome of ["created", "duplicate"]) {
            expect(MODELLED_M2.map((scenario) => scenario.expect.result?.outcome)).toContain(outcome);
        }
        expect(MODELLED_M2.map((scenario) => scenario.expect.result?.state)).toContain("plain");
        const mentions = MODELLED_M2.flatMap((scenario) => scenario.after ?? []).filter((row) => row.kind === "mention");
        for (const isOpen of [true, false]) {
            expect(mentions.map((row) => row.columns?.ayonto_episodeopen)).toContain(isOpen);
        }
    });

    it.each([
        ...MODELLED.map((scenario) => [scenario.id, "M1", scenario] as const),
        ...MODELLED_M2.map((scenario) => [scenario.id, "M2", scenario] as const),
    ])("answers as the plug-in: %s (%s)", async (_id, _file, scenario) => {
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
            // The id of a new episode is the fake's own.
            const ownId = read?.outcome === "created" ? { eventId: expected?.eventId } : {};
            expect({ ...read, ...inWords, ...ownId, expiresOn: null }).toEqual({ ...expected, expiresOn: null });
        }
        for (const [column, value] of Object.entries(outputColumns)) {
            expect(answer[column] ?? null).toBe(value);
        }
        if (scenario.runs.includes("organizationService") && !(scenario.after ?? []).some(({ kind }) => kind === "fieldstate")) {
            // What `after` does not name is as it was: no version came about unseen.
            expect(fields.versionsOf(field)).toEqual(versionsBefore);
        }
        for (const { kind, key, columns: wanted } of scenario.after ?? []) {
            if (kind === "mention" && wanted !== null) {
                // Whose it is and its number stand in the key; the columns are those that change.
                const [userId, episode] = key.split("|").slice(-2);
                const found = fields.episodesOf(field, userId).find((entry) => entry.episode === Number(episode));
                expect({ key, isOpen: found?.isOpen }).toEqual({ key, isOpen: wanted.ayonto_episodeopen ?? true });
            }
        }
        if (scenariosM2.includes(scenario)) {
            // These name every row that changes: whoever is not named goes on as before.
            const changed = (scenario.after ?? []).filter((row) => row.kind === "mention").map((row) => row.key);
            for (const { kind, key, genuine, columns: held } of rows) {
                if (kind === "mention" && held !== null && genuine !== false && !changed.includes(key)) {
                    expect(fields.episodesOf(fieldIn(held))).toContainEqual(episodeIn(held));
                }
            }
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
            if (Object.keys(wanted).join() === "ayonto_stalesince") {
                // Since when a version is stale is nothing the fake has a model for either.
                expect(found).not.toBeNull();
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

    // Who wrote the last version, how long after the registration, whom it names, and how long ago the registration was.
    const ANN = "11111111-1111-4111-8111-111111111111";
    const BEN = "22222222-2222-4222-8222-222222222222";
    const DANA = "33333333-3333-4333-8333-333333333333";
    const KIM = "44444444-4444-4444-8444-444444444444";
    const DAY = 86_400_000;
    it.each([
        ["who registered them left them out", BEN, 1_000, KIM, 7_200_000, "created"],
        ["who registered them left them out within the same second", BEN, 499, KIM, 7_200_000, "duplicate"],
        ["who registered them had saved before", BEN, -1_000, KIM, 7_200_000, "duplicate"],
        ["who registered them left them in", BEN, 1_000, DANA, DAY + 1_000, "duplicate"],
        ["somebody else left them out", ANN, 1_000, KIM, DAY, "duplicate"],
        ["somebody else left them out, more than a day ago", ANN, 1_000, KIM, DAY + 1_000, "created"],
        ["nobody saved", null, 0, KIM, DAY, "duplicate"],
        ["nobody saved, for a day and a part of a second", null, 0, KIM, DAY + 500, "duplicate"],
        ["nobody saved, for more than a day", null, 0, KIM, DAY + 1_000, "created"],
    ] as const)("registers a person again or not: %s", async (_case, author, after, named, ago, outcome) => {
        // The clock runs in milliseconds, the times in the table are whole seconds.
        const clock = new FakeClock("2026-12-22T19:30:00.500Z");
        const api = new FakeTextWebApi(clock, { caller: ANN });
        const fields = new FakeTextFields(api, clock);
        const field = { recordTable: "account", recordId: BEN, sourceField: "description" };
        const requestedOn = clock.now() - ago;
        const episode = { eventId: KIM, episode: 1, userId: DANA, actorUserId: BEN, requestedOn, isOpen: true };
        fields.save(field.recordId, "Hallo").setEpisode(field, episode);
        if (author !== null) {
            fields.setVersion(field, {
                version: 1,
                markdown: "Hallo",
                plainHash: "",
                data: JSON.stringify({ directory: [{ userId: named, name: "Somebody" }] }),
                rulesVersion: 1,
                actorUserId: author,
                savedOn: requestedOn + after,
            });
        }

        const columns = {
            [COLUMN.recordTable]: field.recordTable,
            [COLUMN.recordId]: field.recordId,
            [COLUMN.sourceField]: field.sourceField,
            [COLUMN.recipientUserId]: DANA,
        };
        await api.createRecord("ayonto_text", requestRow("mention.register", REQUEST_ID, columns));
        const answer = await api.retrieveRecord("ayonto_text", REQUEST_ID);

        expect(JSON.parse(String(answer[COLUMN.result]))).toMatchObject({ outcome, episode: outcome === "created" ? 2 : 1 });
        const [first, ...others] = fields.episodesOf(field, DANA);
        expect(first).toEqual({ ...episode, isOpen: outcome === "duplicate" });
        expect(others).toMatchObject(outcome === "duplicate" ? [] : [{ actorUserId: ANN, requestedOn: clock.now(), isOpen: true }]);
    });
});
