import { MAX_TEXT_LENGTH, PLAIN_TEXT_RULES_VERSION } from "../../src/domain/plainText";
import {
    AFTER_FAILED,
    AFTER_FAILED_M2,
    AFTER_REREAD,
    ANSWER_COLUMNS,
    CLEANUP_STATE_RUNNING,
    CLIENT_COLUMNS,
    CODE_DRAFT_OUTDATED,
    COLUMN,
    DEFAULT_CLASS,
    DEFAULT_REACTION,
    ERROR_CODE_PATTERN,
    FIELD_STATE_PLAIN,
    LIMITS,
    MENTION_OUTCOME,
    NEVER_RETRIED,
    PLUGIN_INACTIVE_REACTION,
    REACTION_CLASSES,
    REACTION_CLASSES_M2,
    REACTION_OVERRIDES,
    REACTION_OVERRIDES_M2,
    REQUEST_KEY_FORMAT,
    REQUEST_KEY_PLACEHOLDER,
    REQUEST_KINDS,
    REQUEST_KINDS_M2,
    REQUEST_STATUS,
    REREAD_CLASSES,
    REREAD_FAILED_REACTION,
    RETRY_AFTER,
    RETRY_CODES,
    ROW_KIND_REQUEST,
    SENT_REQUEST_KINDS,
    SENT_REQUEST_KINDS_M2,
    SETTINGS_MARKDOWN_FIELD,
    SETTINGS_WITHOUT_MARKDOWN,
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
import type { Contract, ContractReactions } from "./support/contractFiles";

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

/** One entry of `additions`: what a later milestone adds to a list or an object of the file (contract, section 15). */
interface Addition {
    readonly from: string;
    readonly path: string;
    readonly at?: number;
    readonly name?: string;
    readonly entry: unknown;
}

const MILESTONES = ["M1", "M2", "M3"];
const IDENTITIES = ["name", "path", "request"];

function misplaced(addition: Addition): Error {
    return new Error(`the contract has no place for this addition: ${JSON.stringify(addition)}`);
}

/** The entry one part of a path leads to: a key of an object, or an entry of a list by its name or position. */
function step(node: unknown, part: string, addition: Addition): unknown {
    if (Array.isArray(node)) {
        const entries = node as readonly unknown[];
        const named = entries.find((entry) => {
            const fields = entry as Readonly<Record<string, unknown>> | null;
            const identity = IDENTITIES.find((key) => typeof entry === "object" && fields !== null && key in fields);
            return identity !== undefined && fields?.[identity] === part;
        });
        const found = named ?? (/^[0-9]+$/.test(part) ? entries[Number(part)] : undefined);
        if (found !== undefined) {
            return found;
        }
    } else if (typeof node === "object" && node !== null && part in node) {
        return (node as Readonly<Record<string, unknown>>)[part];
    }
    throw misplaced(addition);
}

/** The contract with everything that is added up to a milestone. The one handed over stays as it is. */
function asOf<T>(file: T, milestone: string): T {
    const whole = JSON.parse(JSON.stringify(file)) as T;
    const additions = (file as unknown as { additions: readonly Addition[] }).additions;
    for (const addition of additions) {
        if (MILESTONES.indexOf(addition.from) > MILESTONES.indexOf(milestone)) {
            continue;
        }
        const target = addition.path.split("/").reduce((node, part) => step(node, part, addition), whole as unknown);
        const entry = JSON.parse(JSON.stringify(addition.entry)) as unknown;
        if (Array.isArray(target) && addition.at !== undefined && addition.at <= target.length) {
            target.splice(addition.at, 0, entry);
        } else if (!Array.isArray(target) && addition.name !== undefined && !(addition.name in (target as object))) {
            (target as Record<string, unknown>)[addition.name] = entry;
        } else {
            throw misplaced(addition);
        }
    }
    return whole;
}

type ContractM2 = Contract & {
    readonly client: {
        readonly reactions: ContractReactions & { readonly notSentInM2: readonly string[] };
        readonly mentions: Readonly<Record<string, unknown>>;
        readonly withoutFormatting: Readonly<Record<string, unknown>>;
    };
};

describe("the constants of the second milestone against contract.json", () => {
    const whole = asOf(contract, "M2") as ContractM2;
    const allCodes = [...whole.errors.guard, ...whole.errors.rejection].map((entry) => entry.code);
    const kindNamed = (name: string) => {
        const found = whole.requestKinds.find((kind) => kind.name === name);
        if (found === undefined) {
            throw new Error(`the contract has no request kind named ${name}`);
        }
        return found;
    };

    it("nothing is added to the first milestone, and reading the file changes nothing in it", () => {
        const before = JSON.stringify(contract);
        expect(asOf(contract, "M1")).toEqual(contract);
        expect(whole).not.toEqual(contract);
        expect(JSON.stringify(contract)).toBe(before);
    });

    it("an addition goes where the file says, or the file is wrong", () => {
        const file = { list: [{ name: "a", of: [1] }, { path: "b" }], cases: [[1], [2]], object: { x: 1 } };
        const having = (addition: Addition) => {
            const { additions: _additions, ...rest } = asOf({ ...file, additions: [addition] }, "M2");
            return rest;
        };

        expect(having({ from: "M3", path: "list", at: 0, entry: 1 })).toEqual(file);
        expect(having({ from: "M2", path: "list/a/of", at: 0, entry: 0 }).list[0]).toEqual({ name: "a", of: [0, 1] });
        expect(having({ from: "M2", path: "cases/1", at: 1, entry: 3 }).cases).toEqual([[1], [2, 3]]);
        expect(having({ from: "M2", path: "object", name: "y", entry: [] }).object).toEqual({ x: 1, y: [] });
        for (const wrong of [
            { from: "M2", path: "list", at: 3, entry: 1 },
            { from: "M2", path: "list/c", at: 0, entry: 1 },
            { from: "M2", path: "nothing", at: 0, entry: 1 },
            { from: "M2", path: "object", name: "x", entry: 1 },
        ]) {
            expect(() => having(wrong)).toThrow("no place for this addition");
        }
    });

    it("the control sends the kinds the contract names, and leaves the others to the administration and to M3", () => {
        const { reactions } = whole.client;
        const notSent = whole.requestKinds
            .map((kind) => kind.name)
            .filter((name) => !(SENT_REQUEST_KINDS_M2 as readonly string[]).includes(name));

        expect(SENT_REQUEST_KINDS_M2).toEqual(reactions.kinds);
        expect(notSent).toEqual(["mention.list", "image.upload", "image.read", "settings.save", "shares.revoke"]);
        expect(reactions.notSentInM2).toEqual(["settings.save", "shares.revoke"]);
    });

    describe.each(SENT_REQUEST_KINDS_M2)("the request kind %s", (kind) => {
        const mine = REQUEST_KINDS_M2[kind];
        const theirs = kindNamed(kind);

        it("has the contract's value, delivery, input and output columns", () => {
            expect(mine.value).toBe(theirs.value);
            expect(mine.value).toBe(choiceValue("ayonto_requestkind", kind));
            expect(mine.computed).toBe(theirs.delivery === "computed");
            expect(mine.input).toEqual(theirs.input.map(({ column, need }) => ({ column, need })));
            expect(mine.outputColumns).toEqual(theirs.outputColumns);
        });

        it("has the contract's cases; only the field a plug-in of 2.0 does not send is not insisted on", () => {
            const cases = theirs.resultCases ?? [{ when: {}, fields: theirs.result, outputColumns: theirs.outputColumns }];
            const notInsistedOn = kind === "settings.read" ? [SETTINGS_MARKDOWN_FIELD] : [];

            expect(mine.cases).toEqual(
                cases.map((entry) => ({ ...entry, fields: entry.fields.filter((field) => !notInsistedOn.includes(field)) }))
            );
            for (const field of notInsistedOn) {
                expect(cases.every((entry) => entry.fields.includes(field))).toBe(true);
            }
        });
    });

    it("what holds when the settings do not say whether the column is formatted", () => {
        expect(whole.client.withoutFormatting.settingsWithoutMarkdown).toEqual(SETTINGS_WITHOUT_MARKDOWN);
    });

    it("the new state of field.read comes in front of the one an unknown state counts as", () => {
        const states = REQUEST_KINDS_M2["field.read"].cases.map((entry) => entry.when.state);
        expect(states.indexOf(FIELD_STATE_PLAIN)).toBe(states.indexOf(UNKNOWN_FIELD_STATE_COUNTS_AS) - 1);
        // That is how a control of 2.0 takes it: it has no case for it.
        expect(REQUEST_KINDS["field.read"].cases.map((entry) => entry.when.state)).not.toContain(FIELD_STATE_PLAIN);
    });

    it("the two outcomes of a registration are different words", () => {
        // The contract names them in its text only (section 6.8.6).
        expect(Object.entries(MENTION_OUTCOME)).toEqual([
            ["created", "created"],
            ["duplicate", "duplicate"],
        ]);
    });

    it("the classes of codes, and every code of mention.register has a class of its own or a reason to have none", () => {
        expect(REACTION_CLASSES_M2).toEqual(whole.client.reactions.classes);
        const classed = REACTION_CLASSES_M2.flatMap((entry) => entry.codes);
        expect(new Set(classed).size).toBe(classed.length);
        for (const code of classed) {
            expect(allCodes).toContain(code);
        }
        expect(kindNamed("mention.register").rejections.filter((code) => !classed.includes(code))).toEqual([]);
    });

    it("what follows a request without a result", () => {
        const rows = whole.client.reactions.afterFailed;
        const mine = rows.filter((row) => (SENT_REQUEST_KINDS_M2 as readonly string[]).includes(row.request));

        expect(Object.entries(AFTER_FAILED_M2)).toEqual(mine.map((row) => [row.request, row.reaction]));
        expect(rows.filter((row) => !mine.includes(row)).map((row) => row.request)).toEqual(
            whole.client.reactions.notSentInM2
        );
    });

    it("the request kinds that answer some classes with a reaction of their own", () => {
        expect(REACTION_OVERRIDES_M2).toEqual(whole.client.reactions.overrides);
    });

    it("the rules for mentions and for a column without formatting are the ones the control is built to", () => {
        expect(whole.client.mentions).toEqual({
            availableFrom: "M2",
            registers: "chosenInThisSession",
            onLoad: "nothing",
            when: ["graceOver", "formSaved", "fieldLeft"],
            onlyIf: "nameStandsInText",
            newRecord: "afterFirstSave",
            directory: "everyoneWhoseNameStandsInText",
            nameWrittenAs: "plainTextForm",
            sameNameOtherPerson: "refused",
            sameNameIf: "sameHeadingCapitals",
            opensJudgedBy: "plainText",
            opensAfter: ["textStart", "whiteSpace", "openingBracket"],
            openingBrackets: ["(", "[", "{", ">", "\u203a"],
            notIn: ["code", "codeBlock", "linkTarget"],
            nameEndsBefore: ["textEnd", "whiteSpace", "punctuation"],
            punctuation: [",", ".", ";", ":", "!", "?", "(", ")", "[", "]", "{", "}", '"'],
            nameReadAs: ["written", "headingCapitals"],
            samePlace: ["longest", "written", "firstInDirectory"],
        });
        expect(whole.client.withoutFormatting).toEqual({
            availableFrom: "M2",
            text: "canonicalPlainText",
            draftOnlyIf: ["textChanged", "oldOrNewDirectoryNotEmpty"],
            nothingToReadIf: "mentionsOff",
            notSavedHint: "notShown",
            afterReread: {
                lines: "none",
                text: "kept",
                directory: ["session", "read"],
                then: "saveWithNextChange",
                hint: "none",
                oversize: "asOnLoad",
            },
            settingsWithoutMarkdown: SETTINGS_WITHOUT_MARKDOWN,
        });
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
