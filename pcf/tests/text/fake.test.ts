import * as fs from "node:fs";
import * as path from "node:path";

import { COLUMN, REQUEST_STATUS, ROW_KIND_REQUEST, TEXT_TABLE } from "../../src/services/text/contract";
import { FakeClock } from "../../src/services/text/fake/fakeClock";
import {
    CONTENT_COLUMNS,
    FakeTextWebApi,
    OPEN_REQUESTS_PER_USER,
    REQUEST_TTL_MINUTES,
} from "../../src/services/text/fake/fakeTextWebApi";
import type { FakeAnswer } from "../../src/services/text/fake/fakeTextWebApi";
import { draftSaveColumns, fieldReadColumns, settingsReadColumns } from "../../src/services/text/requests";
import { pluginCodeOf, requestRow, retrieveOptions } from "../../src/services/text/transport";
import { contract } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    START,
    STORED_MARKDOWN,
    USER,
    draftSaved,
    exception,
    rejected,
} from "./support/harness";

const HOST = { recordTable: "account", sourceField: "description" };
const ID = "00000000-0000-4000-9000-000000000001";
const SECOND_ID = "00000000-0000-4000-9000-000000000002";
const TTL = REQUEST_TTL_MINUTES * 60_000;

function settingsRow(id = ID) {
    return requestRow("settings.read", id, settingsReadColumns(HOST));
}

function fieldRow(id = ID) {
    return requestRow("field.read", id, fieldReadColumns({ ...HOST, recordId: RECORD }));
}

function draftRow(id = ID) {
    return requestRow(
        "draft.save",
        id,
        draftSaveColumns({
            ...HOST,
            recordId: RECORD,
            draftId: null,
            plainHash: "0".repeat(64),
            sequence: 3,
            baseVersion: 5,
            markdown: "**Hallo**",
            directory: [],
        })
    );
}

/** The error a call was rejected with. */
async function errorOf(call: Promise<unknown>): Promise<unknown> {
    try {
        await call;
    } catch (error) {
        return error;
    }
    throw new Error("the call was answered, an error was expected");
}

describe("the fake of the Web API (contract, section 6.13)", () => {
    let clock: FakeClock;
    let api: FakeTextWebApi;

    beforeEach(() => {
        clock = new FakeClock(START);
        api = new FakeTextWebApi(clock, { caller: USER });
    });

    describe("point 2: a clock that is set", () => {
        it("lets a request row live for ten minutes and not a moment longer", async () => {
            api.answer("settings.read", SETTINGS_ENABLED);
            await api.createRecord(TEXT_TABLE, settingsRow());

            await clock.advance(TTL - 1);
            expect((await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("settings.read")))[COLUMN.result]).not.toBeNull();

            await clock.advance(1);
            expect((await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("settings.read")))[COLUMN.result]).toBeNull();
        });

        it("moves only when it is told to, and runs what falls due in order", async () => {
            const ran: string[] = [];
            clock.setTimeout(() => ran.push("second"), 200);
            clock.setTimeout(() => {
                ran.push("first");
                clock.setTimeout(() => ran.push("started by the first"), 50);
            }, 100);
            const cancelled = clock.setTimeout(() => ran.push("cancelled"), 150);
            clock.clearTimeout(cancelled);

            await clock.settle();
            expect(ran).toEqual([]);
            await clock.advance(199);
            expect(ran).toEqual(["first", "started by the first"]);
            await clock.advance(1);

            expect(ran).toEqual(["first", "started by the first", "second"]);
            expect(clock.now()).toBe(Date.parse(START) + 200);
            expect(clock.waiting).toBe(0);
        });
    });

    describe("point 3: the plug-in is not active", () => {
        it("stores the row as it was sent: no status, the inputs not emptied", async () => {
            api.pluginActive = false;
            const row = draftRow();

            await api.createRecord(TEXT_TABLE, row);
            const read = await api.retrieveRecord(TEXT_TABLE, ID, `?$select=${Object.keys(row).join(",")},${COLUMN.requestStatus}`);

            expect(read).toMatchObject(row);
            expect(read[COLUMN.requestStatus]).toBeNull();
            expect(api.unanswered).toEqual([]);
        });
    });

    describe("point 4: a result that is worked out at every retrieve", () => {
        it("asks for the answer anew each time the row is read", async () => {
            let version = 5;
            api.answer("field.read", () => ({ ...FIELD_CURRENT, result: { ...FIELD_CURRENT.result, version } }));
            await api.createRecord(TEXT_TABLE, fieldRow());

            const first = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read"));
            version = 6;
            const second = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read"));

            expect(JSON.parse(first[COLUMN.result] as string)).toMatchObject({ version: 5 });
            expect(JSON.parse(second[COLUMN.result] as string)).toMatchObject({ version: 6 });
            // Nothing of it is stored in the row.
            expect(api.rowOf(ID)?.columns[COLUMN.result]).toBeUndefined();
            expect(api.rowOf(ID)?.columns[COLUMN.markdown]).toBeUndefined();
        });

        it("can refuse a reading request, or let it fail, when the row is read and not before", async () => {
            let asked = 0;
            api.answer("field.read", () => {
                asked += 1;
                return asked === 1 ? FIELD_CURRENT : asked === 2 ? exception("INTERNAL") : rejected("HOST_NOT_READABLE");
            });
            await api.createRecord(TEXT_TABLE, fieldRow());

            const failed = await errorOf(api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read")));
            const refused = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read"));

            expect(pluginCodeOf(failed)).toBe("INTERNAL");
            expect(refused).toMatchObject({
                [COLUMN.requestStatus]: REQUEST_STATUS.rejected,
                [COLUMN.errorCode]: "HOST_NOT_READABLE",
            });
            expect(refused[COLUMN.result]).toBeNull();
            // The row itself still says what the create left in it.
            expect(api.rowOf(ID)?.columns[COLUMN.requestStatus]).toBe(REQUEST_STATUS.done);
        });

        it("answers only the one who created the row", async () => {
            api.answer("field.read", FIELD_CURRENT);
            await api.createRecord(TEXT_TABLE, fieldRow());

            api.caller = OTHER_USER;
            const foreign = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read"));
            api.caller = USER;
            api.actingForAnother = true;
            const impersonated = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read"));

            for (const read of [foreign, impersonated]) {
                expect(read[COLUMN.requestStatus]).toBe(REQUEST_STATUS.done);
                expect(read[COLUMN.result]).toBeNull();
                expect(read[COLUMN.markdown]).toBeNull();
            }
        });

        it("stores the result of a writing request when it is created, and empties its content", async () => {
            api.answer("draft.save", draftSaved(true));

            await api.createRecord(TEXT_TABLE, draftRow());
            const stored = api.rowOf(ID)?.columns ?? {};

            expect(stored[COLUMN.requestStatus]).toBe(REQUEST_STATUS.done);
            expect(JSON.parse(stored[COLUMN.result] as string)).toMatchObject({ matchesStored: true, sequence: 3 });
            for (const column of CONTENT_COLUMNS) {
                expect(stored[column]).toBeUndefined();
            }
        });

        it("stores a rejection with its code, and a result only where the answer names one", async () => {
            api.answer("draft.save", rejected("HOST_NOT_WRITABLE")).answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 }));

            await api.createRecord(TEXT_TABLE, draftRow(ID));
            await api.createRecord(TEXT_TABLE, draftRow(SECOND_ID));

            expect(api.rowOf(ID)?.columns).toMatchObject({
                [COLUMN.requestStatus]: REQUEST_STATUS.rejected,
                [COLUMN.errorCode]: "HOST_NOT_WRITABLE",
            });
            expect(api.rowOf(ID)?.columns[COLUMN.result]).toBeUndefined();
            expect(api.rowOf(SECOND_ID)?.columns[COLUMN.result]).toBe('{"sequence":7}');
        });
    });

    describe("point 5: a second create of the same id", () => {
        it("fails, and not with a code of the plug-in", async () => {
            api.answerAlways("settings.read", SETTINGS_ENABLED);
            await api.createRecord(TEXT_TABLE, settingsRow());

            const error = await errorOf(api.createRecord(TEXT_TABLE, settingsRow()));

            expect(pluginCodeOf(error)).toBeNull();
            expect(api.rowIds).toEqual([ID]);
        });
    });

    describe("point 6: the limit of open requests, for single rows", () => {
        it("refuses the request above the limit as an error, and writes no row", async () => {
            api.putOpenRequests(OPEN_REQUESTS_PER_USER - 1).answerAlways("settings.read", SETTINGS_ENABLED);

            await api.createRecord(TEXT_TABLE, settingsRow(ID));
            const error = await errorOf(api.createRecord(TEXT_TABLE, settingsRow(SECOND_ID)));

            expect(pluginCodeOf(error)).toBe("LIMIT_REQUESTS");
            expect(api.rowOf(SECOND_ID)).toBeUndefined();
        });

        it("counts neither rows that are dead nor rows of somebody else", async () => {
            api.putOpenRequests(OPEN_REQUESTS_PER_USER).answerAlways("settings.read", SETTINGS_ENABLED);
            api.caller = OTHER_USER;
            await expect(api.createRecord(TEXT_TABLE, settingsRow(ID))).resolves.toBeDefined();

            api.caller = USER;
            await clock.advance(TTL);

            await expect(api.createRecord(TEXT_TABLE, settingsRow(SECOND_ID))).resolves.toBeDefined();
        });
    });

    describe("points 7 and 13: the form of an error", () => {
        it("carries the code in the field message, in the contract's form, with text of the platform around it", async () => {
            api.answer("settings.read", { outcome: "exception", code: "PROTOCOL_VERSION" });

            const error = (await errorOf(api.createRecord(TEXT_TABLE, settingsRow()))) as Record<string, unknown>;
            const form = contract.errors.exceptionFormat.replace("{code}", "PROTOCOL_VERSION").replace("{detail}", "");

            expect(error).not.toBeInstanceOf(Error);
            expect(typeof error.message).toBe("string");
            expect(error.message).toContain(form);
            expect((error.message as string).indexOf(form)).toBeGreaterThan(0);
            expect((error.message as string).length).toBeGreaterThan((error.message as string).indexOf(form) + form.length + 10);
            expect(Object.entries(error).filter(([name, value]) => name !== "message" && String(value).includes("AYONTO_TEXT"))).toEqual([]);
        });

        it("names no code in a transport error", async () => {
            api.fault("createRecord", { takesEffect: false, answer: "transportError" });

            expect(pluginCodeOf(await errorOf(api.createRecord(TEXT_TABLE, settingsRow())))).toBeNull();
        });

        it("can leave a call unanswered", async () => {
            api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", { takesEffect: true, answer: "never" });
            let answered = false;
            void api.createRecord(TEXT_TABLE, settingsRow()).then(() => (answered = true));

            await clock.advance(3_600_000);

            expect(answered).toBe(false);
            // The request reached the server all the same.
            expect(api.rowIds).toEqual([ID]);
        });

        it("can answer late, by its own clock", async () => {
            api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 500 });
            let answered = false;
            void api.createRecord(TEXT_TABLE, settingsRow()).then(() => (answered = true));

            await clock.advance(499);
            expect(answered).toBe(false);
            await clock.advance(1);

            expect(answered).toBe(true);
        });

        it("lets only the calls of one request kind go wrong when it is told a kind", async () => {
            api.answerAlways("settings.read", SETTINGS_ENABLED)
                .answerAlways("field.read", FIELD_CURRENT)
                .fault("createRecord", { takesEffect: false, answer: "transportError" }, 1, "field.read")
                .faultAlways("draft.save", { takesEffect: false, answer: "transportError" });

            await expect(api.createRecord(TEXT_TABLE, settingsRow(ID))).resolves.toBeDefined();
            await expect(api.createRecord(TEXT_TABLE, fieldRow(SECOND_ID))).rejects.toBeDefined();
            await expect(api.createRecord(TEXT_TABLE, fieldRow(SECOND_ID))).resolves.toBeDefined();
            for (const id of ["00000000-0000-4000-9000-000000000011", "00000000-0000-4000-9000-000000000012"]) {
                await expect(api.createRecord(TEXT_TABLE, draftRow(id))).rejects.toBeDefined();
            }
        });
    });

    describe("point 12: $select", () => {
        it("returns only the columns it names", async () => {
            api.answer("field.read", FIELD_CURRENT);
            await api.createRecord(TEXT_TABLE, fieldRow());

            const read = await api.retrieveRecord(TEXT_TABLE, ID, `?$select=${COLUMN.requestStatus}`);

            expect(read).toEqual({ [COLUMN.id]: ID, [COLUMN.requestStatus]: REQUEST_STATUS.done });
        });

        it("sets a worked out value only when its column is named", async () => {
            api.answer("field.read", FIELD_CURRENT);
            await api.createRecord(TEXT_TABLE, fieldRow());

            const withoutMarkdown = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("settings.read"));
            const withMarkdown = await api.retrieveRecord(TEXT_TABLE, ID, retrieveOptions("field.read"));

            expect(withoutMarkdown[COLUMN.markdown]).toBeUndefined();
            expect(withoutMarkdown[COLUMN.result]).not.toBeNull();
            expect(withMarkdown[COLUMN.markdown]).toBe(STORED_MARKDOWN);
        });
    });

    describe("point 14: the guards against changing and deleting", () => {
        const foreignRow = (expiresOn: number | null, kind = ROW_KIND_REQUEST) => ({
            id: SECOND_ID,
            createdBy: OTHER_USER,
            columns: { [COLUMN.id]: SECOND_ID, [COLUMN.kind]: kind },
            expiresOn,
            kind: null,
            computedBy: null,
            request: null,
        });

        it("refuses every change of a row", async () => {
            api.answer("settings.read", SETTINGS_ENABLED);
            await api.createRecord(TEXT_TABLE, settingsRow());

            const error = await errorOf(api.updateRecord(TEXT_TABLE, ID, { [COLUMN.requestStatus]: REQUEST_STATUS.done }));

            expect(pluginCodeOf(error)).toBe("PROTOCOL_WRITE");
        });

        it("lets the caller delete an own request, also one that is not dead", async () => {
            api.answer("settings.read", SETTINGS_ENABLED);
            await api.createRecord(TEXT_TABLE, settingsRow());

            await api.deleteRecord(TEXT_TABLE, ID);

            expect(api.rowIds).toEqual([]);
        });

        it("refuses the delete of a living row of somebody else, and of an own row for somebody else", async () => {
            api.putRow(foreignRow(Date.parse(START) + TTL)).answer("settings.read", SETTINGS_ENABLED);
            await api.createRecord(TEXT_TABLE, settingsRow());

            const foreign = await errorOf(api.deleteRecord(TEXT_TABLE, SECOND_ID));
            api.actingForAnother = true;
            const impersonated = await errorOf(api.deleteRecord(TEXT_TABLE, ID));

            expect(pluginCodeOf(foreign)).toBe("PROTOCOL_DELETE");
            expect(pluginCodeOf(impersonated)).toBe("PROTOCOL_DELETE");
            expect(api.rowIds).toEqual([SECOND_ID, ID]);
        });

        it("refuses the delete of an own row that is no request", async () => {
            const own = { ...foreignRow(null, ROW_KIND_REQUEST + 1), createdBy: USER };
            api.putRow(own);

            expect(pluginCodeOf(await errorOf(api.deleteRecord(TEXT_TABLE, SECOND_ID)))).toBe("PROTOCOL_DELETE");
        });

        it("lets anybody delete a row that is dead", async () => {
            api.putRow(foreignRow(Date.parse(START) + TTL));

            await clock.advance(TTL);
            await api.deleteRecord(TEXT_TABLE, SECOND_ID);

            expect(api.rowIds).toEqual([]);
        });
    });

    it("has a group of tests here for every point the matrix gives to this fake, and for no other", () => {
        const given = contract.fakes.points.filter((point) => point.webApi !== "no").map((point) => point.point);
        const tested = new Set<number>();
        for (const title of fs.readFileSync(__filename, "utf8").matchAll(/describe\("points? ([0-9]+(?: and [0-9]+)*):/g)) {
            for (const point of (title[1] ?? "").split(" and ")) {
                tested.add(Number(point));
            }
        }

        expect([...tested].sort((one, other) => one - other)).toEqual(given);
    });

    it("says so when a test gave it no answer for a request", async () => {
        const error = await errorOf(api.createRecord(TEXT_TABLE, settingsRow()));

        expect(pluginCodeOf(error)).toBeNull();
        expect(api.unanswered.map((request) => request.kind)).toEqual(["settings.read"]);
    });

    it("answers a request once with a single answer and then with the standing one", async () => {
        const once: FakeAnswer = rejected("COLUMN_NOT_ENABLED");
        api.answerAlways("settings.read", SETTINGS_ENABLED).answer("settings.read", once);

        await api.createRecord(TEXT_TABLE, settingsRow(ID));
        await api.createRecord(TEXT_TABLE, settingsRow(SECOND_ID));

        expect(api.rowOf(ID)?.columns[COLUMN.requestStatus]).toBe(REQUEST_STATUS.rejected);
        expect(api.rowOf(SECOND_ID)?.columns[COLUMN.requestStatus]).toBe(REQUEST_STATUS.done);
        expect(api.sentKinds).toEqual(["settings.read", "settings.read"]);
    });
});

/** The text of a source file without its comments. */
function codeOf(file: string): string {
    return fs
        .readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
}

function sourceFiles(folder: string): string[] {
    return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
            return sourceFiles(full);
        }
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

describe("what belongs into the bundle and what does not", () => {
    const root = path.join(__dirname, "..", "..");
    const fakeFolder = path.join(root, "src", "services", "text", "fake");
    const shipped = [...sourceFiles(path.join(root, "src")), ...sourceFiles(path.join(root, "MentionControl"))].filter(
        (file) => !file.startsWith(fakeFolder + path.sep)
    );
    const mine = shipped.filter(
        (file) =>
            file.startsWith(path.join(root, "src", "services", "text") + path.sep) ||
            file.startsWith(path.join(root, "src", "textfield") + path.sep)
    );

    it("finds the files it is to look at", () => {
        expect(sourceFiles(fakeFolder).length).toBeGreaterThanOrEqual(2);
        expect(mine.length).toBeGreaterThanOrEqual(8);
        expect(shipped.length).toBeGreaterThan(mine.length);
    });

    it("no file outside the fake's folder imports the fake", () => {
        // Whichever way a module is taken in: `from "…"`, a bare `import "…"`, `import("…")` or `require("…")`.
        const importing = shipped.filter((file) =>
            /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'][^"']*\/fake(\/[^"']*)?["']|\bFakeTextWebApi\b|\bFakeClock\b/.test(
                codeOf(file)
            )
        );

        expect(importing.map((file) => path.relative(root, file))).toEqual([]);
    });

    it("no file of the connection names a store of the browser or the contract file", () => {
        const naming = mine.filter((file) => /sessionStorage|localStorage|indexedDB|document\.cookie|contract\.json/.test(codeOf(file)));

        expect(naming.map((file) => path.relative(root, file))).toEqual([]);
    });

    it("no file of the connection reads the clock of the system past the scheduler", () => {
        const reading = mine
            .filter((file) => path.basename(file) !== "webApi.ts")
            .filter((file) => /\bDate\.now\b|\bnew Date\b|\bsetTimeout\(|\bsetInterval\(|\bperformance\.now\b/.test(codeOf(file).replace(/scheduler\.setTimeout\(/g, "")));

        expect(reading.map((file) => path.relative(root, file))).toEqual([]);
    });
});
