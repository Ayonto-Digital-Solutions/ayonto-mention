import { COLUMN, REQUEST_KINDS, ROW_KIND_REQUEST, TEXT_SCHEMA_VERSION } from "../../../src/services/text/contract";
import { FakeClock } from "../../../src/services/text/fake/fakeClock";
import { FakeTextWebApi } from "../../../src/services/text/fake/fakeTextWebApi";
import type { FakeAnswer, FakeAnswerSource, FakeFault } from "../../../src/services/text/fake/fakeTextWebApi";
import { createPageMemory } from "../../../src/services/text/pageMemory";
import type { PageMemory } from "../../../src/services/text/pageMemory";
import { requestKey } from "../../../src/services/text/transport";
import { TextFieldController } from "../../../src/textfield/textFieldController";
import type { TextFieldControllerOptions } from "../../../src/textfield/textFieldController";
import type { TextFieldEdit, TextFieldInput, TextFieldSnapshot } from "../../../src/textfield/types";
import type { MentionDirectory, MentionPerson } from "../../../src/domain/mentionTypes";
import { doneAnswer, withResult } from "./contractFiles";
import { complaintsAbout } from "./rowRules";

/** Invented values, the same the shared scenarios use. */
export const USER = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER = "22222222-2222-4222-8222-222222222222";
export const RECORD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OTHER_RECORD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const START = "2026-12-22T19:30:00Z";

/** The Markdown of the valid version in the scenarios, and the plain text that belongs to it. */
export const STORED_MARKDOWN = "**Hallo** Welt";
export const STORED_TEXT = "Hallo Welt";

/** People to mention, invented as well. */
export const DANA: MentionPerson = { name: "Dana Winter", userId: "55555555-5555-4555-8555-555555555555" };
export const KIM: MentionPerson = { name: "Kim Berg", userId: "66666666-6666-4666-8666-666666666666" };

/** A call that gets no answer at all. */
export const UNANSWERED: FakeFault = { takesEffect: false, answer: "never" };
/** A call that fails on its way and does nothing on the server. */
export const NOT_SENT: FakeFault = { takesEffect: false, answer: "transportError" };
/** A call that does its work, but whose answer is lost. */
export const ANSWER_LOST: FakeFault = { takesEffect: true, answer: "transportError" };

/** Everything one page of tests shares: one clock, one fake, one page memory. */
export interface Bench {
    readonly clock: FakeClock;
    readonly api: FakeTextWebApi;
    readonly page: PageMemory;
    readonly newId: () => string;
    readonly controllers: TextFieldController[];
}

export function bench(start: string = START): Bench {
    const clock = new FakeClock(start);
    let count = 0;
    return {
        clock,
        api: new FakeTextWebApi(clock, { caller: USER }),
        page: createPageMemory(),
        newId: () => {
            count += 1;
            return `00000000-0000-4000-9000-${String(count).padStart(12, "0")}`;
        },
        controllers: [],
    };
}

export interface FieldUnderTest {
    readonly controller: TextFieldController;
    /** Every snapshot the controller published, in order. */
    readonly snapshots: TextFieldSnapshot[];
}

export function makeField(on: Bench, options: Partial<TextFieldControllerOptions> = {}): FieldUnderTest {
    const snapshots: TextFieldSnapshot[] = [];
    const controller = new TextFieldController({
        api: on.api,
        scheduler: on.clock,
        page: on.page,
        newId: on.newId,
        userId: USER,
        onChange: (snapshot) => snapshots.push(snapshot),
        ...options,
    });
    on.controllers.push(controller);
    return { controller, snapshots };
}

/** The field of the scenarios: a saved record whose column holds the stored text. */
export function input(change: Partial<TextFieldInput> = {}): TextFieldInput {
    return { recordTable: "account", recordId: RECORD, sourceField: "description", columnText: STORED_TEXT, ...change };
}

// --- answers of the plug-in, taken from the shared scenarios -------------------

/**
 * The column uses the tool, and no clean-up is due. This is what a plug-in of
 * 2.0 answers, which says nothing about Markdown: the text is formatted, and
 * nobody can be mentioned.
 */
export const SETTINGS_ENABLED: FakeAnswer = doneAnswer("settings.read", (result) => {
    const cleanup = result.cleanup as { due?: unknown } | undefined;
    return result.enabled === true && cleanup?.due === false;
});

/** The column uses the tool, and a clean-up is due. */
export const SETTINGS_CLEANUP_DUE: FakeAnswer = withResult(SETTINGS_ENABLED, {
    cleanup: { lastRunOn: null, due: true },
});

/** The column does not use the tool, and no clean-up is due. */
export const SETTINGS_NOT_ENABLED: FakeAnswer = withResult(
    doneAnswer("settings.read", (result) => result.enabled === false),
    { cleanup: SETTINGS_ENABLED.result?.cleanup }
);

/** How long the time of grace is in these tests, in seconds. */
export const GRACE_SECONDS = 5;

/** What a plug-in of 2.1 answers for a column that uses the tool, with its two switches. */
export function settingsWith(formatting: boolean, mentions: boolean, graceSeconds = GRACE_SECONDS): FakeAnswer {
    return withResult(SETTINGS_ENABLED, {
        markdown: { enabled: formatting },
        mentions: { enabled: mentions, graceSeconds, maxRecipientsPerField: 20 },
    });
}

/** What a plug-in of 2.2.1 answers for a column with formatting where images can be added, or cannot. */
export function settingsWithImages(images: boolean, formatting = true): FakeAnswer {
    return withResult(settingsWith(formatting, false), {
        images: { enabled: images, maxBytes: 10_485_760, maxPerField: 20, allowedHosts: [] },
    });
}

/** A valid version that belongs to the plain text, and no draft of the user. */
export const FIELD_CURRENT: FakeAnswer = doneAnswer(
    "field.read",
    (result) => result.state === "current" && result.draftSequence === 0
);

/** A valid version that does not belong to the plain text any more. */
export const FIELD_STALE: FakeAnswer = doneAnswer(
    "field.read",
    (result) => result.state === "stale" && result.withheld === false
);

export const FIELD_WITHHELD: FakeAnswer = doneAnswer("field.read", (result) => result.withheld === true);
export const FIELD_NONE: FakeAnswer = doneAnswer("field.read", (result) => result.state === "none");
export const FIELD_OVERSIZE: FakeAnswer = doneAnswer("field.read", (result) => result.state === "oversize");

const FIELD_PLAIN: FakeAnswer = doneAnswer("field.read", (result) => result.state === "plain");

/** A version without formatting that names these people. */
export function plainRead(directory: MentionDirectory, change: Readonly<Record<string, unknown>> = {}): FakeAnswer {
    return withResult(FIELD_PLAIN, { directory, ...change });
}

const DRAFT_SAVED: FakeAnswer = doneAnswer("draft.save");

/** A draft that is stored under the sequence number the request names. */
export function draftSaved(matchesStored: boolean): FakeAnswerSource {
    return (request) => withResult(DRAFT_SAVED, { matchesStored, sequence: request.row[COLUMN.sequence] });
}

const COMMITTED: FakeAnswer = doneAnswer("draft.commit");

/** A commit that made the draft the version with this number. */
export function committed(version: number): FakeAnswer {
    return withResult(COMMITTED, { version });
}

/** The person was registered, or had been already. */
export const REGISTERED: FakeAnswer = doneAnswer("mention.register", (result) => result.outcome === "created");
export const REGISTERED_BEFORE: FakeAnswer = doneAnswer("mention.register", (result) => result.outcome === "duplicate");

export const CLEANUP_RUNNING: FakeAnswer = doneAnswer("cleanup.run", (result) => result.state === "running");
export const CLEANUP_FINISHED: FakeAnswer = doneAnswer("cleanup.run", (result) => result.state === "finished");
export const CLEANUP_SKIPPED: FakeAnswer = doneAnswer("cleanup.run", (result) => result.state === "skipped");

export function rejected(code: string, result?: Readonly<Record<string, unknown>>): FakeAnswer {
    return { outcome: "rejected", code, ...(result === undefined ? {} : { result }) };
}

export function exception(code: string): FakeAnswer {
    return { outcome: "exception", code };
}

/**
 * The usual answers: an enabled column with a current version, drafts are
 * stored, commits go through, and a clean-up call finds nothing left to do.
 */
export function answerAsUsual(on: Bench): void {
    on.api
        .answerAlways("settings.read", SETTINGS_ENABLED)
        .answerAlways("field.read", FIELD_CURRENT)
        .answerAlways("draft.save", draftSaved(false))
        .answerAlways("draft.commit", committed(6))
        .answerAlways("mention.register", REGISTERED)
        .answerAlways("cleanup.run", CLEANUP_FINISHED);
}

/** A field that was loaded with the usual answers and shows the stored version. */
export async function loadedField(
    on: Bench,
    change: Partial<TextFieldInput> = {},
    options: Partial<TextFieldControllerOptions> = {}
): Promise<FieldUnderTest> {
    const field = makeField(on, options);
    await field.controller.load(input(change));
    return field;
}

/** Picks somebody the way the picker does it: the text with the name in it, and who that is. */
export function pick(field: FieldUnderTest, edit: TextFieldEdit, person: MentionPerson, others: MentionDirectory = []): void {
    field.controller.change(edit);
    field.controller.mentioned({ directory: [...others, person], picked: person });
}

/** Whom the control registered, in order. A request the transport created twice counts once. */
export function registeredBy(on: Bench): readonly unknown[] {
    const creates = on.api.callsOf("createRecord", "mention.register");
    return creates
        .filter((call, index) => creates.findIndex((other) => other.id === call.id) === index)
        .map((call) => call.row?.[COLUMN.recipientUserId]);
}

/** Lets the time of the draft delay pass and everything it sets off settle. */
export async function afterDraftDelay(on: Bench): Promise<void> {
    await on.clock.advance(300);
}

// --- what every test checks at its end -----------------------------------------

/**
 * Every row the control created follows the contract: nothing in it is what the
 * plug-in would refuse (`rowRules.ts`), and what every request row has stands in
 * it with its value. An input without a value is left out: over the Web API a
 * null in a text column can arrive as an empty text, and that counts as a value.
 */
export function expectRowsToFollowContract(api: FakeTextWebApi): void {
    for (const call of api.callsOf("createRecord")) {
        const row = call.row ?? {};
        const kind = call.kind ?? "";

        expect({ kind, complaints: complaintsAbout(kind, row) }).toEqual({ kind, complaints: [] });
        expect(row).toMatchObject({
            [COLUMN.id]: call.id,
            [COLUMN.key]: requestKey(call.id),
            [COLUMN.name]: requestKey(call.id),
            [COLUMN.kind]: ROW_KIND_REQUEST,
            [COLUMN.schemaVersion]: TEXT_SCHEMA_VERSION,
            [COLUMN.requestKind]: REQUEST_KINDS[kind as keyof typeof REQUEST_KINDS].value,
        });
    }
}

/**
 * Watches the two stores of the browser. Reading the property counts already:
 * the control is not to touch them at all.
 */
export function watchBrowserStorage(): { readonly touched: string[]; stop(): void } {
    const touched: string[] = [];
    const names = ["localStorage", "sessionStorage"] as const;
    const originals = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    const stores = names.map((name) => globalThis[name]);
    names.forEach((name, index) => {
        Object.defineProperty(globalThis, name, {
            configurable: true,
            get: () => {
                touched.push(name);
                return stores[index];
            },
        });
    });
    const methods = (["getItem", "setItem", "removeItem", "clear", "key"] as const).map((method) =>
        jest.spyOn(Storage.prototype, method).mockImplementation((...parameters: unknown[]) => {
            touched.push(`${method}(${parameters.map(String).join(",")})`);
            return null;
        })
    );
    return {
        touched,
        stop: () => {
            methods.forEach((spy) => spy.mockRestore());
            names.forEach((name, index) => {
                const original = originals[index];
                if (original === undefined) {
                    delete (globalThis as Record<string, unknown>)[name];
                } else {
                    Object.defineProperty(globalThis, name, original);
                }
            });
        },
    };
}

/**
 * The checks every test of the control ends with: the rows follow the
 * contract, the fake had an answer for every request, and the browser's
 * stores were not touched.
 *
 * A rejection nobody handled needs no check of its own, and none written here
 * could see one: the `process` of a test file is a copy that hears nothing.
 * Jest itself fails the test that is running when Node reports one. The turns
 * the clock is left to settle at the end are what lets a late one be reported
 * while its test still runs.
 */
export function useBench(): () => Bench {
    let current: Bench | null = null;
    let storage: ReturnType<typeof watchBrowserStorage> | null = null;

    beforeEach(() => {
        current = bench();
        storage = watchBrowserStorage();
    });

    afterEach(async () => {
        const on = current;
        if (on === null) {
            return;
        }
        on.controllers.forEach((controller) => controller.dispose());
        await on.clock.settle();
        await on.clock.settle();
        const touched = storage?.touched ?? [];
        storage?.stop();

        expect(touched).toEqual([]);
        expect(on.api.unanswered).toEqual([]);
        expectRowsToFollowContract(on.api);
    });

    return () => {
        if (current === null) {
            throw new Error("the bench exists only inside a test");
        }
        return current;
    };
}
