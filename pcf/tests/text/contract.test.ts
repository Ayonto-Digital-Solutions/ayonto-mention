import { MAX_TEXT_LENGTH, PLAIN_TEXT_RULES_VERSION } from "../../src/domain/plainText";
import {
    AFTER_FAILED,
    AFTER_REREAD,
    ANSWER_COLUMNS,
    CLEANUP_STATE_RUNNING,
    CLIENT_COLUMNS,
    CODE_DRAFT_OUTDATED,
    COLUMN,
    DEFAULT_CLASS,
    DEFAULT_REACTION,
    ERROR_CODE_PATTERN,
    LIMITS,
    NEVER_RETRIED,
    PLUGIN_INACTIVE_REACTION,
    REACTION_CLASSES,
    REACTION_OVERRIDES,
    REQUEST_KEY_FORMAT,
    REQUEST_KEY_PLACEHOLDER,
    REQUEST_KINDS,
    REQUEST_STATUS,
    REREAD_CLASSES,
    REREAD_FAILED_REACTION,
    RETRY_AFTER,
    RETRY_CODES,
    ROW_KIND_REQUEST,
    SENT_REQUEST_KINDS,
    TEXT_SCHEMA_VERSION,
    TEXT_TABLE,
    UNKNOWN_FIELD_STATE_COUNTS_AS,
} from "../../src/services/text/contract";
import type { RequestKind, RereadKind } from "../../src/services/text/contract";
import {
    CODE_LIMIT_REQUESTS,
    CODE_PROTOCOL_DELETE,
    CODE_PROTOCOL_WRITE,
    CONTENT_COLUMNS,
    EXPIRES_ON_COLUMN,
    OPEN_REQUESTS_PER_USER,
    REQUEST_TTL_MINUTES,
} from "../../src/services/text/fake/fakeTextWebApi";
import { choiceValue, contract, contractKind, limit, scenarioFile, scenarios } from "./support/contractFiles";

/**
 * The contract does not go into the bundle, so every value the control takes
 * from it stands in the code once more. Each of them is held against the file
 * here: a value changed on one side only fails.
 */
describe("the constants of the control against contract.json", () => {
    const columnNames = contract.columns.map((column) => column.logicalName);
    const guardCodes = contract.errors.guard.map((entry) => entry.code);
    const allCodes = [...guardCodes, ...contract.errors.rejection.map((entry) => entry.code)];

    it("the table and the schema version", () => {
        expect(contract.contract).toBe(TEXT_TABLE);
        expect(contract.table.logicalName).toBe(TEXT_TABLE);
        expect(contract.schemaVersion).toBe(TEXT_SCHEMA_VERSION);
    });

    it.each(Object.entries(COLUMN))("the column %s is a column of the table", (_name, column) => {
        expect(columnNames).toContain(column);
    });

    it("the six columns the control sets on every request row, in order", () => {
        expect(CLIENT_COLUMNS).toEqual(contract.requestRow.clientColumns);
    });

    it("the columns of the answer are the plug-in's, all but the expiry", () => {
        const notAskedFor = contract.requestRow.pluginColumns.filter(
            (column) => !(ANSWER_COLUMNS as readonly string[]).includes(column)
        );
        expect(contract.requestRow.pluginColumns).toEqual(expect.arrayContaining([...ANSWER_COLUMNS]));
        expect(notAskedFor).toEqual([EXPIRES_ON_COLUMN]);
    });

    it("the row kind and the key format of a request", () => {
        const request = contract.rowKinds.find((kind) => kind.name === "request");

        expect(ROW_KIND_REQUEST).toBe(choiceValue("ayonto_kind", "request"));
        expect(request?.keyFormats).toEqual([REQUEST_KEY_FORMAT]);
        expect(REQUEST_KEY_FORMAT).toContain(REQUEST_KEY_PLACEHOLDER);
    });

    it("the two states of a request the control tells apart", () => {
        expect(REQUEST_STATUS.done).toBe(choiceValue("ayonto_requeststatus", "done"));
        expect(REQUEST_STATUS.rejected).toBe(choiceValue("ayonto_requeststatus", "rejected"));
    });

    describe.each(SENT_REQUEST_KINDS)("the request kind %s", (kind) => {
        const mine = REQUEST_KINDS[kind];
        const theirs = contractKind(kind);

        it("has the contract's value, and the same in the choice", () => {
            expect(mine.value).toBe(theirs.value);
            expect(mine.value).toBe(choiceValue("ayonto_requestkind", kind));
        });

        it("has its result worked out when the contract says so", () => {
            expect(mine.computed).toBe(theirs.delivery === "computed");
        });

        it("has the contract's input columns, with what each is needed for", () => {
            expect(mine.input).toEqual(theirs.input.map(({ column, need }) => ({ column, need })));
        });

        it("has the contract's output columns", () => {
            expect(mine.outputColumns).toEqual(theirs.outputColumns);
        });

        it("has the contract's cases, with every required field", () => {
            const cases = theirs.resultCases ?? [
                { when: {}, fields: theirs.result, outputColumns: theirs.outputColumns },
            ];
            expect(mine.cases).toEqual(cases);
        });
    });

    it("the control sends every kind of the contract but those of later milestones", () => {
        const notSent = contract.requestKinds
            .map((kind) => kind.name)
            .filter((name) => !(SENT_REQUEST_KINDS as readonly string[]).includes(name));

        expect(notSent).toEqual(["mention.register", "mention.list", "image.upload", "image.read", "settings.save"]);
    });

    it("the state of field.read an unknown one counts as is a state the contract has a case for", () => {
        const states = (contractKind("field.read").resultCases ?? []).map((entry) => entry.when.state);
        expect(states).toContain(UNKNOWN_FIELD_STATE_COUNTS_AS);
    });

    it("the pattern a code is read with, which finds the code in the contract's own form", () => {
        expect(ERROR_CODE_PATTERN).toBe(contract.errors.codePattern);
        const text = contract.errors.exceptionFormat.replace("{code}", "SOME_CODE_1").replace("{detail}", "why");
        expect(new RegExp(ERROR_CODE_PATTERN).exec(`before ${text} after`)?.[1]).toBe("SOME_CODE_1");
    });

    it("after what a request is sent once more", () => {
        expect(RETRY_AFTER).toEqual(contract.client.retryAfter);
        expect(RETRY_CODES).toEqual(contract.client.retryAfter.filter((entry) => allCodes.includes(entry)));
        for (const code of RETRY_CODES) {
            expect(guardCodes).toContain(code);
        }
    });

    it("the request kinds that are never sent twice", () => {
        expect(NEVER_RETRIED).toEqual(contract.client.neverRetried);
    });

    it.each(Object.entries(LIMITS))("the limit %s", (name, value) => {
        expect(value).toBe(limit(name));
    });

    it("the length limit and the rules version are the plain text core's", () => {
        expect(contract.plainText.maxLength).toBe("markdownMaxLength");
        expect(LIMITS.markdownMaxLength).toBe(MAX_TEXT_LENGTH);
        expect(contract.plainText.rulesVersion).toBe(PLAIN_TEXT_RULES_VERSION);
    });

    it("the classes of codes, in order, and every code in them is one of the contract", () => {
        expect(REACTION_CLASSES).toEqual(contract.client.reactions.classes);
        for (const code of REACTION_CLASSES.flatMap((entry) => entry.codes)) {
            expect(allCodes).toContain(code);
        }
    });

    it("the default for every code no class names", () => {
        expect(DEFAULT_REACTION).toBe(contract.client.reactions.default);
        expect(REACTION_CLASSES.map((entry) => entry.name)).not.toContain(DEFAULT_CLASS);
    });

    it("what follows a request without a result, for every kind the control sends", () => {
        const rows = contract.client.reactions.afterFailed;
        const mine = rows.filter((row) => (SENT_REQUEST_KINDS as readonly string[]).includes(row.request));

        expect(Object.entries(AFTER_FAILED)).toEqual(mine.map((row) => [row.request, row.reaction]));
        // The one row the control has no use for belongs to the administration page.
        expect(rows.filter((row) => !mine.includes(row)).map((row) => row.request)).toEqual(
            contract.client.reactions.notSentInM1
        );
    });

    it("the request kinds the reactions are stated for are the ones the control sends", () => {
        expect(contract.client.reactions.kinds).toEqual(SENT_REQUEST_KINDS);
        expect(contract.client.reactions.notSentInM1).toEqual(["settings.save"]);
    });

    describe.each(Object.keys(AFTER_REREAD) as RereadKind[])("what holds after the field was read again, after %s", (kind) => {
        it("is the table of the file, row by row and in its order", () => {
            expect(AFTER_REREAD[kind]).toEqual(contract.client.reactions.afterReread[kind]);
        });

        it("ends with a row that always fits", () => {
            expect(AFTER_REREAD[kind][AFTER_REREAD[kind].length - 1]?.when).toEqual([]);
        });
    });

    it("the rules for the reading itself and for the one request after it", () => {
        const { afterReread } = contract.client.reactions;

        expect(Object.keys(AFTER_REREAD)).toEqual(Object.keys(afterReread).filter((key) => key.includes(".")));
        expect(afterReread.rereadFailed).toBe(REREAD_FAILED_REACTION);
        expect(afterReread.pluginInactive).toBe(PLUGIN_INACTIVE_REACTION);
        expect(afterReread.classesThatApply).toEqual(REREAD_CLASSES);
        for (const name of REREAD_CLASSES) {
            expect(REACTION_CLASSES.map((entry) => entry.name)).toContain(name);
        }
        expect(afterReread.onceMore).toEqual({
            times: 1,
            onlyAfter: "failed",
            afterRejection: { then: "saveWithNextChange", hint: "notSaved" },
            thenReread: false,
            ifItFails: REREAD_FAILED_REACTION,
        });
        expect(afterReread.afterDraftSave).toEqual({ lines: "draft.commit", onceMore: false });
    });

    it("what the control goes by when it compares the reading, and what becomes of the user's text", () => {
        const { afterReread } = contract.client.reactions;

        expect(afterReread.decides).toBe("firstLineThatApplies");
        expect(afterReread.sessionMarkdown).toBe("ofDraftN");
        // `textFieldReread.test.ts` shows it on the control.
        expect(afterReread.remembered).toEqual({
            what: ["markdownAsRead", "everyDraftSent"],
            since: "baseVersion",
            until: ["readShowsVersionAboveBase", "formReload"],
        });
        expect(afterReread.userText).toEqual({
            rule: "neverLost",
            ifPlainTextDiffers: "carriedOntoReadVersion",
            with: "textComparisonOfLoad",
            ifPlainTextUnknown: { markdown: "kept", then: "saveWithNextChange", hint: "notSaved" },
        });
        expect(afterReread.base).toEqual({ ifNamed: "versionOfResult", otherwise: "unchanged" });
        expect(afterReread.sequence).toBe("goesOn");
        expect(afterReread.automaticMerge).toBe("notInM1");
    });

    it("the request kinds that answer some classes with a reaction of their own", () => {
        expect(REACTION_OVERRIDES).toEqual(contract.client.reactions.overrides);
        const names = [...REACTION_CLASSES.map((entry) => entry.name as string), DEFAULT_CLASS];
        for (const name of REACTION_OVERRIDES.flatMap((entry) => entry.classes)) {
            expect(names).toContain(name);
        }
    });

    it("a row without a status turns the page off", () => {
        expect(contract.client.reactions.pageOff).toContain("pluginInactive");
        expect(PLUGIN_INACTIVE_REACTION).toBe("pageOff");
    });

    it("the rules the control follows are still the ones the contract states", () => {
        const { client } = contract;

        expect(client.storage).toBe("memory");
        expect(client.incompleteResult).toBe("unavailable");
        expect(client.overdue).toBe("notEvaluatedBeforeM3");
        expect(client.cleanupSequence).toEqual({
            remembered: "startOfLastSequence",
            keptIn: "module",
            startsWhen: ["due", "intervalPassed"],
            interval: "cleanupIntervalMinutes",
            needsEnabledColumn: false,
        });
        expect(client.reactions.failedMeans).toBe("thisRequestOnly");
        expect(client.reactions.effectAfterFailed).toBe("unknown");
        expect(client.reactions.markdownOfSession).toEqual({
            rule: "kept",
            replacedOnlyBy: "foreignVersion",
            asPlainTextBy: ["oversize", "MARKDOWN_TOO_LONG"],
            // `textFieldUnstored.test.ts` and `textFieldLeft.test.ts` show each of the three.
            sendAgainWith: ["userChange", "formSaved", "fieldLeft"],
        });
        expect(client.reactions.laterAfter).toBe("retryLaterSeconds");
        expect(client.reactions.lasts).toEqual({
            pageOff: "untilPageReload",
            fieldOff: "untilFormReload",
            noDraft: "untilFormReload",
        });
    });

    it("when loading stores a change from outside unasked, and how it goes on", () => {
        // `textFieldOutsideStore.test.ts` shows each of these rules on the control.
        expect(contract.client.storeOnLoad).toEqual({
            requests: ["draft.save", "draft.commit"],
            when: [
                "staleWithMarkdown",
                "carriedOrPartly",
                "columnNeedsNoRewrite",
                "hashesAgree",
                "fieldWritable",
                "settingsEnabled",
                "noLivingOwnDraft",
            ],
            hashes: ["storedHash", "columnAsSeen", "plainTextOfResult"],
            ownDraft: { field: "draftSequence", is: 0 },
            coreOutcomes: { stored: ["carried", "partly"], neverWithoutUserChange: ["replaced", "unchanged"] },
            atMost: "oneAttemptPerFormLoadAndField",
            commitFollows: { after: "draft.save", resultField: "matchesStored", is: true },
            attempt: { eachRequest: 1, repeatedBy: "retryAfter" },
            notApplied: ["resendOnce", "onceMore"],
            instead: "givesUpThisState",
            stillApplied: ["retryAfter", "rereadOnce", "afterReread"],
            withoutUserChange: {
                until: "firstUserChange",
                hintsOfUnsavedFormatting: "none",
                silences: ["afterReread", "rereadFailed", "later", "noDraft", "keepAndSendWithNextChange", "keepAndHint"],
                effectOfReactions: "asAlways",
                statesOfField: "shownAsAlways",
                readCounts: "asOnLoad",
                storesAgain: false,
            },
            otherwise: "versionStaysStale",
            staleLimit: "staleVersionDays",
        });
    });

    it("what the file of the scenarios leaves out is nothing the control would have to show", () => {
        const items = scenarioFile.leftOut.map((entry) => entry.item);

        // A request kind the control does not send, and codes no request ends with.
        expect(items).toEqual(["afterFailed settings.save", "code PROTOCOL_WRITE", "code PROTOCOL_DELETE", "code PROTOCOL_RESTORE"]);
        for (const entry of scenarioFile.leftOut) {
            expect(entry.reason.length).toBeGreaterThan(0);
        }
    });

    it("the code whose rejection reports the stored sequence number", () => {
        const rejectedWith = (contract.requestRow as unknown as { storedResult: { rejectedWith: Record<string, string[]> } })
            .storedResult.rejectedWith;

        expect(rejectedWith).toEqual({ [CODE_DRAFT_OUTDATED]: ["sequence"] });
    });

    it("the state of a clean-up call that asks for another one is one the scenarios show", () => {
        // The contract names the three states in its text only (section 6.8.11).
        const states = scenarios
            .filter((scenario) => scenario.request.kind === "cleanup.run" && scenario.expect.result !== null)
            .map((scenario) => scenario.expect.result?.state);

        expect(new Set(states)).toEqual(new Set([CLEANUP_STATE_RUNNING, "finished", "skipped"]));
    });
});

describe("the constants of the fake against contract.json", () => {
    it("the limit of open requests and the lifetime of a request row", () => {
        expect(OPEN_REQUESTS_PER_USER).toBe(limit("openRequestsPerUser"));
        expect(REQUEST_TTL_MINUTES).toBe(limit("requestTtlMinutes"));
    });

    it("the columns the plug-in empties, and the one that says when a row is dead", () => {
        expect(CONTENT_COLUMNS).toEqual(contract.requestRow.contentColumns);
        expect(contract.requestRow.pluginColumns).toContain(EXPIRES_ON_COLUMN);
    });

    it("the codes of its guards", () => {
        const guardCodes = contract.errors.guard.map((entry) => entry.code);
        expect(guardCodes).toEqual(
            expect.arrayContaining([CODE_PROTOCOL_WRITE, CODE_PROTOCOL_DELETE, CODE_LIMIT_REQUESTS])
        );
    });

    it("answers a reading request under the six conditions of the result step", () => {
        expect(contract.resultStep.answersIf).toEqual([
            "request",
            "done",
            "computed",
            "createdByCaller",
            "sameUser",
            "notExpired",
        ]);
    });

    it("knows the points the matrix gives to the fake of the Web API; fake.test.ts has a group of tests for each", () => {
        const mine = contract.fakes.points.filter((point) => point.webApi !== "no").map((point) => point.name);

        expect(mine).toEqual([
            "settableClock",
            "pluginInactive",
            "computedAtEveryRetrieve",
            "secondCreateFails",
            "limitRequests",
            "errorForm",
            "selectHonoured",
            "errorObjectField",
            "writeAndDeleteGuard",
        ]);
    });
});

/** Compile-time only: what the component framework hands over fits the interface of the control. */
export function frameworkWebApiFits(webApi: ComponentFramework.WebApi): import("../../src/services/text/webApi").TextWebApi {
    return webApi;
}

export type { RequestKind };
