import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import type { FakeField } from "../../src/services/text/fake/fakeTextFields";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextFieldInput } from "../../src/textfield/types";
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
import { plainTextOf } from "./support/reread";
import { draftRequests } from "./support/stage";

/**
 * A form can show one field in two controls. They share the user, the draft on
 * the server and the queue of the page. What the user made last, in whichever
 * of the two, is what is stored in the end.
 */

const FIELD: FakeField = { recordTable: "account", recordId: RECORD, sourceField: "description" };
const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const FIRST = "**Hallo** neue Welt";
const SECOND = "Hallo *neueste* Welt";

describe("two controls on the same field", () => {
    const bench = useBench();

    async function twoFields(
        on: Bench,
        change: Partial<TextFieldInput> = {}
    ): Promise<{ fields: FakeTextFields; one: FieldUnderTest; two: FieldUnderTest }> {
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        if (change.recordId !== null) {
            fields.save(RECORD, STORED_TEXT, OTHER_USER).putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        }
        const one = makeField(on);
        const two = makeField(on);
        await one.controller.load(input(change));
        await two.controller.load(input(change));
        return { fields, one, two };
    }

    it("stores what the user made last, also when the control with the older change is left after it", async () => {
        const on = bench();
        const { fields, one, two } = await twoFields(on);

        one.controller.change({ markdown: FIRST });
        two.controller.change({ markdown: SECOND });
        // The one that was changed last is left first.
        two.controller.dispose();
        one.controller.dispose();
        await on.clock.advance(3_600_000);

        expect(fields.draftOf(FIELD)?.markdown).toBe(SECOND);
        // Something newer went out for the field already, so the older one is not sent at all.
        expect(draftRequests(on, 0)).toEqual([["draft.save", 1, 1, SECOND]]);
    });

    it("does not send an older draft again in a control that stays open, and says that it is not stored", async () => {
        const on = bench();
        const { fields, one, two } = await twoFields(on);

        two.controller.change({ markdown: SECOND });
        await on.clock.advance(150);
        one.controller.change({ markdown: FIRST });
        two.controller.change({ markdown: SECOND });
        one.controller.leave();
        two.controller.leave();
        await on.clock.advance(1000);

        expect(fields.draftOf(FIELD)?.markdown).toBe(SECOND);
        expect(two.controller.snapshot.hints).toEqual([]);
    });

    it("sends the newest draft again under the next number, when the other control stored an older one", async () => {
        const on = bench();
        const { fields, one, two } = await twoFields(on);

        one.controller.change({ markdown: FIRST });
        await on.clock.advance(300);
        two.controller.change({ markdown: SECOND });
        two.controller.dispose();
        await on.clock.advance(3_600_000);

        expect(fields.draftOf(FIELD)).toMatchObject({ markdown: SECOND, sequence: 2 });
        expect(draftRequests(on, 0)).toEqual([
            ["draft.save", 1, 1, FIRST],
            ["draft.save", 1, 1, SECOND],
            ["draft.save", 2, 1, SECOND],
        ]);
    });

    it("sends it only once more", async () => {
        const on = bench();
        const { one } = await twoFields(on);
        on.api.answerAlways("draft.save", { outcome: "rejected", code: "DRAFT_OUTDATED", result: { sequence: 7 } });
        const mark = on.api.calls.length;

        one.controller.change({ markdown: FIRST });
        one.controller.dispose();
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark).map(([kind, sequence]) => [kind, sequence])).toEqual([
            ["draft.save", 1],
            ["draft.save", 8],
        ]);
    });

    it("makes no older state the version, whichever control is told of the save first", async () => {
        const on = bench();
        const { fields, one, two } = await twoFields(on);

        one.controller.change({ markdown: FIRST });
        one.controller.leave();
        void two.controller.opened(input({ columnText: plainTextOf(FIRST) }));
        await on.clock.settle();
        two.controller.change({ markdown: SECOND });
        two.controller.leave();
        void one.controller.opened(input({ columnText: plainTextOf(SECOND) }));
        await on.clock.settle();
        fields.save(RECORD, plainTextOf(SECOND));
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: plainTextOf(SECOND) });
        }
        await on.clock.advance(5000);

        const own = fields.versionsOf(FIELD).filter((entry) => entry.actorUserId === USER);
        expect(plainTextOf(own.at(-1)?.markdown ?? "")).toBe(plainTextOf(SECOND));
        expect(own.map((entry) => entry.markdown)).not.toContain(FIRST);
    });
});

describe("a record that is new, in two controls", () => {
    const bench = useBench();

    it("stores the newest change after the draft was bound, when the field is left meanwhile", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        const one = makeField(on);
        const two = makeField(on);
        await one.controller.load(input({ recordId: null, columnText: "" }));
        await two.controller.load(input({ recordId: null, columnText: "" }));
        one.controller.change({ markdown: "eins" });
        two.controller.change({ markdown: "zwei" });
        await on.clock.advance(300);
        fields.save(RECORD, "zwei");

        // The first one binds, slowly; the second one waits for it in the queue of the record.
        on.api.fault("createRecord", LATE, 1, "draft.bind");
        void one.controller.saved({ recordId: RECORD, columnText: "zwei" });
        void two.controller.saved({ recordId: RECORD, columnText: "zwei" });
        await on.clock.settle();
        two.controller.change({ markdown: "zwei *drei*" });
        two.controller.dispose();
        await on.clock.advance(3_600_000);

        expect(fields.draftOf(FIELD)?.markdown).toBe("zwei *drei*");
        // The older draft of the first control is not bound over it. It runs out where it is.
        expect(fields.unboundDrafts().map((draft) => draft.markdown)).toEqual(["eins"]);
    });

    it("leaves the draft to the later save when the form saves again before it is stored", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        const { controller } = makeField(on);
        await controller.load(input({ recordId: null, columnText: "" }));
        on.api.fault("createRecord", LATE, 1, "draft.save");
        controller.change({ markdown: "eins" });
        fields.save(RECORD, "eins");
        void controller.saved({ recordId: RECORD, columnText: "eins" });
        await on.clock.settle();
        const mark = on.api.calls.length;

        controller.change({ markdown: "*eins* zwei" });
        fields.save(RECORD, "eins zwei");
        void controller.saved({ recordId: RECORD, columnText: "eins zwei" });
        await on.clock.advance(5000);

        // Nothing is bound for the text that is not in the column any more.
        const sent = draftRequests(on, mark).map(([kind, , , markdown]) => [kind, markdown]);
        expect(sent).toEqual([
            ["draft.save", "*eins* zwei"],
            ["draft.bind", undefined],
        ]);
        expect(fields.versionOf(FIELD)?.markdown).toBe("*eins* zwei");
        expect(controller.snapshot).toMatchObject({ markdown: "*eins* zwei", hints: [], commitPending: false });
    });
});

describe("a version of somebody else that is found while a save waits for its turn", () => {
    const bench = useBench();

    it("keeps its formatting under the text the form saved, and the newer text of the user follows", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        fields.save(RECORD, STORED_TEXT, OTHER_USER).putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        const { controller } = makeField(on);
        await controller.load(input());
        // Only the formatting changes, so its draft is committed at once. Somebody else is faster, and the answer
        // that says so comes only after the form saved.
        on.api.fault("createRecord", LATE, 1, "draft.save").fault("retrieveRecord", LATE, 1, "field.read");
        controller.change({ markdown: "Hallo **Welt**" });
        await on.clock.advance(300);
        fields.putVersion(FIELD, "*Hallo* Welt", STORED_TEXT, OTHER_USER);
        await on.clock.advance(1000);
        expect(draftRequests(on, 0).map(([kind]) => kind)).toEqual(["draft.save", "draft.commit"]);
        expect(on.api.sent("field.read")).toHaveLength(2);

        controller.change({ markdown: "Hallo neue **Welt**" });
        fields.save(RECORD, "Hallo neue Welt");
        void controller.saved({ recordId: RECORD, columnText: "Hallo neue Welt" });
        controller.change({ markdown: "Hallo neueste **Welt**" });
        await on.clock.advance(5000);

        expect(controller.snapshot).toMatchObject({ plainText: "Hallo neueste Welt", hints: [{ kind: "otherVersion" }] });
        // The text the form saved has a version, and that one has the formatting of the other user.
        expect(fields.versionsOf(FIELD).slice(2)).toEqual([
            expect.objectContaining({ markdown: "*Hallo* neue Welt", actorUserId: USER }),
        ]);
        expect(fields.draftOf(FIELD)).toMatchObject({ markdown: "*Hallo* neueste Welt" });
    });
});
