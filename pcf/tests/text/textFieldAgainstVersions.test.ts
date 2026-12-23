import { PLAIN_TEXT_RULES_VERSION } from "../../src/domain/plainText";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN } from "../../src/services/text/contract";
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import type { FakeField } from "../../src/services/text/fake/fakeTextFields";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import {
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    USER,
    input,
    makeField,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { draftRequests } from "./support/stage";

/**
 * Courses in which it matters what the table really holds: the fake with
 * versions refuses a commit where the plug-in would, and lets one through where
 * it would.
 */

const FIELD: FakeField = { recordTable: "account", recordId: RECORD, sourceField: "description" };
const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
/** Somebody else wrote this text into the column. */
const OUTSIDE_TEXT = "Hallo neue Welt";
const TYPED = "**Hallo** neue *Welt*";
const HOUR = 3_600_000;

/** A field with a version that belongs to its text. */
function fieldsOf(on: Bench): FakeTextFields {
    on.api.answerAlways("settings.read", SETTINGS_ENABLED);
    const fields = new FakeTextFields(on.api, on.clock);
    return fields.save(RECORD, STORED_TEXT, OTHER_USER).putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
}

function kinds(on: Bench, mark: number): readonly unknown[] {
    return draftRequests(on, mark).map(([kind]) => kind);
}

describe("a change from outside, and a draft the user stored in another window meanwhile", () => {
    const bench = useBench();

    const OTHER_DRAFT = "Hallo neue Welt, *anders*";

    /**
     * The version is stale when the field is loaded. Before what was brought in
     * line is stored, another window of the user stores a newer draft.
     */
    async function overtaken(on: Bench, fields: FakeTextFields): Promise<FieldUnderTest> {
        fields.save(RECORD, OUTSIDE_TEXT, OTHER_USER);
        const field = makeField(on);
        on.api.fault("retrieveRecord", LATE, 1, "field.read");
        void field.controller.load(input({ columnText: OUTSIDE_TEXT }));
        await on.clock.settle();
        fields.setDraft(
            { [COLUMN.recordTable]: "account", [COLUMN.recordId]: RECORD, [COLUMN.sourceField]: "description" },
            {
                markdown: OTHER_DRAFT,
                plainHash: plainTextHash("Hallo neue Welt, anders"),
                data: JSON.stringify({ directory: [] }),
                rulesVersion: PLAIN_TEXT_RULES_VERSION,
                sequence: 7,
                version: 1,
                user: USER,
                savedOn: on.clock.now(),
            }
        );
        return field;
    }

    it("lets the user's next change become the version: one that does not belong to the column protects nothing", async () => {
        const on = bench();
        const fields = fieldsOf(on);
        const field = await overtaken(on, fields);
        const mark = on.api.calls.length;

        // The attempt nobody asked for is refused with DRAFT_OUTDATED, and is given up.
        await on.clock.advance(1000);
        expect(kinds(on, mark)).toEqual(["draft.save"]);
        expect(fields.draftOf(FIELD)).toMatchObject({ markdown: OTHER_DRAFT, sequence: 7 });
        expect(fields.versionsOf(FIELD)).toHaveLength(1);

        field.controller.change({ markdown: TYPED });
        await on.clock.advance(300);

        expect(kinds(on, mark)).toEqual(["draft.save", "draft.save", "draft.commit"]);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 2, markdown: TYPED, actorUserId: USER });
        expect(field.controller.snapshot.hints).toEqual([expect.objectContaining({ kind: "outsideChange", stored: true })]);
    });

    it("refuses it once somebody stored a version for the text of the column, and shows that one", async () => {
        const on = bench();
        const fields = fieldsOf(on);
        const field = await overtaken(on, fields);
        await on.clock.advance(1000);
        fields.putVersion(FIELD, "Hallo *neue* Welt", OUTSIDE_TEXT, OTHER_USER);
        const mark = on.api.calls.length;

        field.controller.change({ markdown: TYPED });
        await on.clock.advance(300);

        // VERSION_CONFLICT, and what follows it.
        expect(kinds(on, mark)).toEqual(["draft.save", "draft.commit"]);
        expect(fields.versionsOf(FIELD).map((entry) => entry.markdown)).not.toContain(TYPED);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: "Hallo *neue* Welt", plainText: OUTSIDE_TEXT });
        expect(field.controller.snapshot.hints).toContainEqual({ kind: "otherVersion" });
    });
});

describe("an answer that comes after the control stopped waiting for it", () => {
    const bench = useBench();

    /** The platform worked on it, and answers a second after the 30 seconds. */
    const TOO_LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 31_000 };

    async function loaded(on: Bench): Promise<{ fields: FakeTextFields; field: FieldUnderTest }> {
        const fields = fieldsOf(on);
        const field = makeField(on);
        await field.controller.load(input());
        return { fields, field };
    }

    it("to draft.save: the row is found, the draft is stored once, and the save of the form commits it", async () => {
        const on = bench();
        const { fields, field } = await loaded(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", TOO_LATE, 1, "draft.save");

        field.controller.change({ markdown: TYPED });
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot).toMatchObject({ markdown: TYPED, hints: [], commitPending: true });
        expect(fields.draftOf(FIELD)).toMatchObject({ markdown: TYPED, sequence: 1 });

        fields.save(RECORD, OUTSIDE_TEXT);
        await field.controller.saved({ recordId: RECORD, columnText: OUTSIDE_TEXT });
        expect(kinds(on, mark)).toEqual(["draft.save", "draft.commit"]);
        expect(fields.versionOf(FIELD)?.markdown).toBe(TYPED);
    });

    it("to draft.save, and to every call after it: the user is told, and the save of the form sends it again", async () => {
        const on = bench();
        const { fields, field } = await loaded(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", TOO_LATE, 2, "draft.save").fault("retrieveRecord", TOO_LATE, 2, "draft.save");

        field.controller.change({ markdown: TYPED });
        // The last answer has arrived by then as well. It changes nothing any more.
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: TYPED, commitPending: true });
        expect(field.controller.snapshot.hints).toEqual([
            { kind: "notStored", reaction: "keepAndSendWithNextChange", code: null },
        ]);

        fields.save(RECORD, OUTSIDE_TEXT);
        await field.controller.saved({ recordId: RECORD, columnText: OUTSIDE_TEXT });
        // The first draft was stored after all, so its number is taken.
        expect(draftRequests(on, mark).map(([kind, sequence]) => [kind, sequence])).toEqual([
            ["draft.save", 1],
            ["draft.save", 2],
            ["draft.commit", 2],
        ]);
        expect(fields.versionOf(FIELD)?.markdown).toBe(TYPED);
        expect(field.controller.snapshot).toMatchObject({ hints: [], commitPending: false });
    });

    it.each([
        ["the row is found", 1, 0, ["draft.save", "draft.commit"]],
        ["the row cannot be read either, and the field is read again", 2, 2, ["draft.save", "draft.commit"]],
    ])("to draft.commit: it took effect, and is not sent a second time; %s", async (_how, creates, retrieves, sent) => {
        const on = bench();
        const { fields, field } = await loaded(on);
        const mark = on.api.calls.length;
        field.controller.change({ markdown: TYPED });
        await on.clock.advance(300);
        fields.save(RECORD, OUTSIDE_TEXT);
        on.api.fault("createRecord", TOO_LATE, creates, "draft.commit");
        if (retrieves > 0) {
            on.api.fault("retrieveRecord", TOO_LATE, retrieves, "draft.commit");
        }

        void field.controller.saved({ recordId: RECORD, columnText: OUTSIDE_TEXT });
        // The user types on while nobody answers.
        await on.clock.advance(5000);
        field.controller.change({ markdown: `${TYPED}!` });
        await on.clock.advance(HOUR);

        expect(kinds(on, mark)).toEqual([...sent, "draft.save"]);
        expect(fields.versionsOf(FIELD).map((entry) => entry.markdown)).toEqual([STORED_MARKDOWN, TYPED]);
        // The newer state is based on the version the late commit made.
        expect(fields.draftOf(FIELD)).toMatchObject({ markdown: `${TYPED}!`, version: 2 });
        expect(field.controller.snapshot).toMatchObject({ markdown: `${TYPED}!`, hints: [], commitPending: true });
    });
});
