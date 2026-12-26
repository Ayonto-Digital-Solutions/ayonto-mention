import { act } from "react-dom/test-utils";
import { redo, undo } from "@codemirror/commands";

import { FieldConnection } from "../MentionControl/fieldConnection";
import type { MentionSetup } from "../src/domain/mentionTypes";
import { PLAIN_TEXT_RULES_VERSION, readMarkdown } from "../src/domain/plainText";
import { plainTextHash } from "../src/domain/plainTextHash";
import { ANSWER_LIMIT, LOOKUP_DELAY } from "../src/editor/mentions/lookup";
import * as pickerModule from "../src/editor/mentions/mentionPicker";
import { COLUMN, LIMITS } from "../src/services/text/contract";
import type { FakeField } from "../src/services/text/fake/fakeTextFields";
import type { TextWebApi } from "../src/services/text/webApi";
import {
    Form,
    RECORD_A,
    RECORD_B,
    blurEditor,
    begin,
    caret,
    draw,
    editor,
    fieldNotices,
    focusEditor,
    held,
    host,
    key,
    lookUp,
    mention,
    offered,
    pass,
    settle,
    stage,
    start,
    useControlStage,
    write,
} from "./editor/controlStage";
import type { HostOptions } from "./editor/controlStage";
import { saidBy, withoutKeyborgNoise } from "./editor/support";
import { resourceValue } from "./support/resources";
import {
    DANA,
    GRACE_SECONDS,
    KIM,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    expectRowsToFollowContract,
    registeredBy,
    rejected,
    settingsWith,
} from "./text/support/harness";

/**
 * Mentions through the whole control: who is offered, what the column and the
 * table are told, and who is registered. All of it holds in a field with
 * formatting and in one without.
 */

withoutKeyborgNoise();
useControlStage();

const FIELD: FakeField = { recordTable: "account", recordId: RECORD_A, sourceField: "description" };
const FORM: HostOptions = { recordId: RECORD_A, value: STORED_TEXT };
const GRACE = GRACE_SECONDS * 1000;
/** Longer than everything a field waits for by itself. */
const LONG = 120_000;
const NAMED = `${STORED_TEXT} @${DANA.name}`;

const KINDS = [
    ["with formatting", true],
    ["without formatting", false],
] as const;

/** The column can mention people. It has a version for its text, which names these. */
function setUp(formatting: boolean, text: string = STORED_TEXT, people = text === NAMED ? [DANA] : []): void {
    stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
    stage.fields.save(RECORD_A, text).putVersion(FIELD, formatting ? text.replace("Hallo", "**Hallo**") : "", text, undefined, people);
    stage.hostTable.save(RECORD_A, { description: text });
}

/** The plain text a field shows, whether it is formatted or not. */
function plainTextOf(formatting: boolean, root?: HTMLElement): string {
    return formatting ? (readMarkdown(held(root)).projection?.text ?? "") : held(root);
}

/** The names that are shown as mentions. */
function mentioned(root: HTMLElement = stage.container): string[] {
    return [...root.querySelectorAll(".cm-ay-mention")].map(saidBy);
}

/** Whom the drafts named, in the order they went out. */
function directories(): unknown[] {
    return stage.on.api.sent("draft.save").map((row) => (JSON.parse(String(row[COLUMN.data])) as { directory: unknown }).directory);
}

/** The first name that is shown as a mention. */
function nameOnPage(): HTMLElement {
    const name = stage.container.querySelector<HTMLElement>(".cm-ay-mention");
    if (name === null) {
        throw new Error("nobody is mentioned on the page");
    }
    return name;
}

function clickOn(element: Element, modifiers: MouseEventInit = {}): void {
    act(() => {
        element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...modifiers }));
    });
}

/** What the control hands to its picker for opening somebody, once it has made one. */
function pickerSetup(): () => MentionSetup["open"] {
    const made = jest.spyOn(pickerModule, "mentionPicker");
    return () => made.mock.calls[0]?.[0].open ?? null;
}

afterEach(() => {
    expectRowsToFollowContract(stage.on.api);
    expect(stage.touched).toEqual([]);
});

describe.each(KINDS)("mentioning somebody in a field %s", (_kind, formatting) => {
    it("offers people behind an @, writes the one who is picked, and goes on with the text", async () => {
        setUp(formatting);
        const control = await start(FORM);
        await focusEditor();
        caret();

        await lookUp("a");
        // Before the @ there has to be a boundary: "Welt@a" asks for nobody.
        expect(offered()).toEqual([]);
        expect(stage.users.lookups).toEqual([]);

        write(" ");
        await lookUp("a");
        expect(offered()).toEqual([DANA.name]);
        expect(stage.users.lookups.map(({ table }) => table)).toEqual(["systemuser"]);

        key("Enter");
        write("weiter");

        expect(control.getOutputs().field).toBe(`${STORED_TEXT}@a @${DANA.name} weiter`);
        expect(mentioned()).toEqual([`@${DANA.name}`]);
        await pass(300);
        expect(directories()).toEqual([[DANA]]);
        expect(registeredBy(stage.on)).toEqual([]);

        await pass(GRACE);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
    });

    it("takes a click as well, and the focus stays in the text", async () => {
        setUp(formatting);
        const control = await start(FORM);
        await focusEditor();
        caret();
        write(" ");
        await lookUp("ki");

        act(() => {
            stage.container
                .querySelector('[role="option"]')
                ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
        });

        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @${KIM.name} `);
        expect(document.activeElement).toBe(editor().contentDOM);
    });

    it("tells the host and the table nothing for a list that opens and closes again", async () => {
        setUp(formatting);
        const control = await start(FORM);
        await focusEditor();
        caret();
        write(" @Da");
        await pass(LOOKUP_DELAY - 1);
        expect(offered()).toEqual([]);
        const told = stage.notified;
        const text = control.getOutputs().field;

        await pass(1);
        expect(offered()).toEqual([DANA.name]);
        key("Escape");
        expect(offered()).toEqual([]);

        expect(stage.notified).toBe(told);
        expect(control.getOutputs().field).toBe(text);
        await pass(LONG);
        expect(stage.notified).toBe(told);
        expect(directories().flat()).toEqual([]);
        expect(registeredBy(stage.on)).toEqual([]);
    });

    it("shows who the version names, and registers nobody for being read, shown, locked or saved", async () => {
        setUp(formatting, NAMED);
        const control = await start({ ...FORM, value: NAMED });
        expect(mentioned()).toEqual([`@${DANA.name}`]);

        await host(control, { ...FORM, value: NAMED, disabled: true });
        await host(control, { ...FORM, value: NAMED });
        await host(control, { ...FORM, value: `${NAMED} von einer Regel` });
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        control.destroy();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.users.lookups).toEqual([]);
    });

    it("learns who a name means when only that is new, and keeps the text, the caret and the history", async () => {
        // The name stands there, and nobody said yet who it is.
        setUp(formatting, NAMED, []);
        const control = await start({ ...FORM, value: NAMED });
        await focusEditor();
        caret(3);
        write("!");
        expect(mentioned()).toEqual([]);
        const text = control.getOutputs().field ?? "";
        const before = held();
        await pass(300);
        await form(text);
        expect(mentioned()).toEqual([]);

        // Somebody else stored a version of the very same text that knows them.
        const version = stage.fields.versionOf(FIELD);
        stage.fields.putVersion(FIELD, version?.markdown ?? "", text, undefined, [DANA]);
        draw(control, { ...FORM, value: text, disabled: true });
        await settle();
        draw(control, { ...FORM, value: text });
        await settle();

        expect(mentioned()).toEqual([`@${DANA.name}`]);
        expect(held()).toBe(before);
        expect(editor().state.selection.main.head).toBe(4);
        act(() => {
            undo(editor());
        });
        expect(plainTextOf(formatting)).toBe(NAMED);
        expect(registeredBy(stage.on)).toEqual([]);

        /** The form is saved, and the control finds out. */
        async function form(value: string): Promise<void> {
            stage.fields.save(RECORD_A, value);
            stage.hostTable.save(RECORD_A, { description: value });
            draw(control, { ...FORM, value });
            await pass(5000);
        }
    });

    it("asks nobody while the field is read, and offers people once it was", async () => {
        setUp(formatting);
        stage.on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "settings.read");
        const control = begin(FORM);
        await focusEditor();
        caret();
        write(" @d");
        await pass(LOOKUP_DELAY);
        expect(stage.users.lookups).toEqual([]);

        await pass(1000);
        write("a");
        await pass(LOOKUP_DELAY);
        key("Enter");

        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @${DANA.name} `);
        await pass(GRACE + 1000);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
    });

    it("asks nobody in a field that must not change", async () => {
        setUp(formatting, NAMED);
        await start({ ...FORM, value: NAMED, disabled: true });
        await focusEditor();
        caret();
        write(" @d");
        await pass(LOOKUP_DELAY);

        expect(plainTextOf(formatting)).toBe(NAMED);
        expect(offered()).toEqual([]);
        expect(stage.users.lookups).toEqual([]);
    });

    it.each([
        ["the client is offline", { offline: true }, { offline: false }],
        ["there is no network", { networkAvailable: false }, { networkAvailable: true }],
    ])("asks nobody while %s, and offers people again after that", async (_why, without, again) => {
        setUp(formatting);
        const control = await start({ ...FORM, ...without });
        await focusEditor();
        caret();
        write(" ");
        await lookUp("da");
        expect(offered()).toEqual([]);
        expect(stage.users.lookups).toEqual([]);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @da`);
        expect(stage.container.textContent).toContain(resourceValue("Editor_OfflineNotice"));

        await host(control, { ...FORM, value: `${STORED_TEXT} @da`, ...again });
        write("n");
        await pass(LOOKUP_DELAY);
        expect(offered()).toEqual([DANA.name]);
    });

    it("takes a host that has no answer about the connection for one that is connected", async () => {
        setUp(formatting);
        await start({ ...FORM, withoutConnectionAnswers: true });
        await focusEditor();
        caret();
        write(" ");
        await lookUp("da");
        expect(offered()).toEqual([DANA.name]);
    });

    it("asks the host about the connection anew, and not only when the field is drawn", async () => {
        setUp(formatting);
        const form = { ...FORM, offline: false };
        await start(form);
        await focusEditor();
        caret();
        write(" ");
        await lookUp("d");
        expect(offered()).toEqual([DANA.name]);
        expect(stage.users.lookups).toHaveLength(1);

        // From here on the form does not draw the field again.
        form.offline = true;
        write("a");
        await pass(LOOKUP_DELAY);
        expect(offered()).toEqual([]);
        expect(stage.users.lookups).toHaveLength(1);

        form.offline = false;
        write("n");
        await pass(LOOKUP_DELAY);
        expect(offered()).toEqual([DANA.name]);
        expect(stage.users.lookups).toHaveLength(2);
    });

    it("closes a list that was there when the connection went, and writes nobody from it", async () => {
        setUp(formatting);
        const form = { ...FORM, offline: false };
        const control = await start(form);
        await focusEditor();
        caret();
        write(" ");
        await lookUp("da");
        expect(offered()).toEqual([DANA.name]);

        form.offline = true;
        act(() => {
            stage.container
                .querySelector('[role="option"]')
                ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
        });
        expect(offered()).toEqual([]);
        expect(mentioned()).toEqual([]);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @da`);
    });

    it("does not take whoever is known in one record for known in the next", async () => {
        setUp(formatting, NAMED);
        // The other record says the same, and nobody was mentioned there: the name was typed.
        const other: FakeField = { ...FIELD, recordId: RECORD_B };
        stage.fields.save(RECORD_B, NAMED).putVersion(other, formatting ? NAMED : "", NAMED, undefined, []);
        stage.hostTable.save(RECORD_B, { description: NAMED });
        const control = await start({ ...FORM, value: NAMED });
        expect(mentioned()).toEqual([`@${DANA.name}`]);

        await host(control, { recordId: RECORD_B, value: NAMED });
        await pass(LONG);
        expect(mentioned()).toEqual([]);

        await focusEditor();
        caret();
        write(" weiter");
        expect(mentioned()).toEqual([]);
        await pass(LONG);
        // Without formatting there is no draft to send for a text that names nobody.
        expect(directories()).toEqual(formatting ? [[]] : []);
        expect(registeredBy(stage.on)).toEqual([]);

        await host(control, { ...FORM, value: NAMED });
        await pass(LONG);
        expect(mentioned()).toEqual([`@${DANA.name}`]);
    });

    it("opens the record of whoever is mentioned, and says so in the language of the user", async () => {
        setUp(formatting, NAMED);
        const control = await start({ ...FORM, value: NAMED });
        const wanted = { entityName: "systemuser", entityId: DANA.userId };
        const reading = resourceValue("Editor_OpenPerson").replace("{0}", DANA.name);

        // As long as nobody is in the field it is a text that is read.
        expect(nameOnPage().title).toBe(reading);
        clickOn(nameOnPage());
        expect(stage.openedForms).toEqual([wanted]);

        await focusEditor();
        expect(nameOnPage().title).toBe(resourceValue("Editor_OpenPersonHint").replace("{0}", DANA.name));
        clickOn(nameOnPage());
        expect(stage.openedForms).toEqual([wanted]);
        clickOn(nameOnPage(), { ctrlKey: true });
        expect(stage.openedForms).toEqual([wanted, wanted]);

        await blurEditor();
        await host(control, { ...FORM, value: NAMED, disabled: true });
        expect(nameOnPage().title).toBe(reading);
        clickOn(nameOnPage());
        expect(stage.openedForms).toEqual([wanted, wanted, wanted]);

        // Nobody is told of it, and nothing is written.
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);
        expect(directories()).toEqual([]);
        expect(control.getOutputs().field).toBe(NAMED);
    });

    it.each(["with an error", "with an exception"] as const)("keeps to itself what went wrong when the record opens %s", async (answer) => {
        const said = [jest.spyOn(console, "error"), jest.spyOn(console, "warn"), jest.spyOn(console, "log")];
        setUp(formatting, NAMED);
        const control = await start({ ...FORM, value: NAMED, disabled: true });
        stage.openForm = answer;
        const before = stage.container.textContent;

        clickOn(nameOnPage());
        await settle();
        // A promise that fails with nobody listening fails the test, once Jest had a turn to hear of it.
        await new Promise((resolve) => {
            setTimeout(resolve, 0);
        });

        expect(stage.openedForms).toHaveLength(1);
        expect(stage.container.textContent).toBe(before);
        expect(control.getOutputs().field).toBe(NAMED);
        expect(said.flatMap((spy) => spy.mock.calls)).toEqual([]);
    });

    it("opens nothing for an id that is none, and one that is by its usual form", async () => {
        const open = pickerSetup();
        setUp(formatting, NAMED);
        await start({ ...FORM, value: NAMED });
        for (const userId of ["", "dana", "00000000-0000-4000-8000-00000000000", `${DANA.userId}/x`, "../systemusers"]) {
            open()?.({ ...DANA, userId });
        }
        await settle();
        expect(stage.openedForms).toEqual([]);

        // One that is, however it is written, goes out the way every id does.
        open()?.({ ...DANA, userId: " {ABCDEF01-0000-4000-8000-00000000000A} " });
        await settle();
        expect(stage.openedForms).toEqual([{ entityName: "systemuser", entityId: "abcdef01-0000-4000-8000-00000000000a" }]);
    });

    it.each([
        ["has no navigation", undefined],
        ["cannot open a form", {}],
    ])("does not offer to open anybody where the host %s", async (_why, navigation) => {
        setUp(formatting, NAMED);
        await start({ ...FORM, value: NAMED, disabled: true, navigation });
        expect(mentioned()).toEqual([`@${DANA.name}`]);
        expect(nameOnPage().getAttribute("title")).toBeNull();

        clickOn(nameOnPage());
        expect(stage.openedForms).toEqual([]);
    });

    it("says which key opens a person, where people are mentioned and a record can be opened", async () => {
        const own = formatting ? [resourceValue("Editor_KeyboardHint")] : [];
        const described = (): string | null => {
            const id = editor().contentDOM.getAttribute("aria-describedby");
            return id === null ? null : (document.getElementById(id)?.textContent ?? "");
        };
        setUp(formatting);
        const control = await start(FORM);
        expect(described()).toBe([...own, resourceValue("Editor_OpenPersonKeys")].join(" "));
        control.destroy();

        const unable = await start({ ...FORM, navigation: {} });
        expect(described()).toBe(own[0] ?? null);
        unable.destroy();

        stage.on.api.answerAlways("settings.read", settingsWith(formatting, false));
        await start(FORM);
        expect(described()).toBe(own[0] ?? null);
    });

    it("opens a record by the navigation the host handed over last", async () => {
        setUp(formatting, NAMED);
        const form = { ...FORM, value: NAMED, disabled: true };
        const control = await start(form);
        const openForm = jest.fn().mockResolvedValue({ savedEntityReference: [] });
        await host(control, { ...form, navigation: { openForm } });

        clickOn(nameOnPage());
        expect(openForm).toHaveBeenCalledTimes(1);
        expect(stage.openedForms).toEqual([]);
    });

    it("has nothing of the people on the page where the value may not be read, and asks for nobody", async () => {
        setUp(formatting, NAMED);
        const control = await start({ ...FORM, value: NAMED });
        await host(control, { ...FORM, value: NAMED, readable: false });
        await pass(LONG);

        expect(document.documentElement.outerHTML).not.toContain("Dana");
        expect(document.documentElement.outerHTML).not.toContain(DANA.userId);
        expect(stage.users.lookups).toEqual([]);

        await host(control, { ...FORM, value: NAMED });
        expect(mentioned()).toEqual([`@${DANA.name}`]);
        await focusEditor();
        caret();
        write(" ");
        await mention("Ki");
        expect(control.getOutputs().field).toBe(`${NAMED} @${KIM.name} `);
    });

    it("offers nobody any more once the plug-in said that mentions are off", async () => {
        setUp(formatting);
        const control = await start(FORM);
        stage.on.api.answerAlways("mention.register", rejected("MENTIONS_DISABLED"));
        await focusEditor();
        caret();
        write(" ");
        await mention("Da");
        const asked = stage.users.lookups.length;
        await pass(GRACE);

        await lookUp("Ki");

        expect(stage.users.lookups).toHaveLength(asked);
        expect(offered()).toEqual([]);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @${DANA.name} @Ki`);
        expect(mentioned()).toEqual([`@${DANA.name}`]);
    });
});

describe("a column that mentions nobody", () => {
    it.each([
        ["because it is set up for formatting alone", settingsWith(true, false)],
        ["because it is set up for neither", settingsWith(false, false)],
        ["because the plug-in is of 2.0", SETTINGS_ENABLED],
    ])("%s asks for nobody: an @ is a character", async (_why, settings) => {
        setUp(true);
        stage.on.api.answerAlways("settings.read", settings);
        const control = await start(FORM);
        await focusEditor();
        caret();

        write(" ");
        await lookUp("Dana");
        key("Enter");
        await pass(LONG);

        expect(stage.users.lookups).toEqual([]);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @Dana\n`);
        expect(registeredBy(stage.on)).toEqual([]);
    });
});

describe.each(KINDS)("one registration for one pick, in a field %s", (_kind, formatting) => {
    async function opened(fields = ["description"]): Promise<Form> {
        setUp(formatting);
        const form = await Form.open({ recordId: RECORD_A, fields });
        caret(undefined, form.rootOf());
        write(" ", form.rootOf());
        return form;
    }

    it("when the form is saved and the field is left at the same moment", async () => {
        const form = await opened();
        await focusEditor();
        await mention("Da");
        await blurEditor();
        await form.save();
        await blurEditor();
        await pass(LONG);
        await form.save();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("also when that happens while the registration is still on its way", async () => {
        const form = await opened();
        await focusEditor();
        stage.on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 3000 }, 1, "mention.register");
        await mention("Da");
        await blurEditor();
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);

        await form.save();
        await pass(2000);
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        await form.save();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
    });

    /**
     * Kim is picked and saved with the form, Dana is picked right after that.
     * The control finds the save out then: that Kim is registered before her
     * own time is over shows that it did.
     */
    async function pickedBehindTheSave(): Promise<Form> {
        const form = await opened();
        await mention("Ki");
        await pass(400);
        await form.save();
        caret(undefined, form.rootOf());
        await mention("Da");
        await pass(GRACE - 2000);
        expect(registeredBy(stage.on)).toEqual([KIM.userId]);
        return form;
    }

    it("in their own time, where the form saved the text of before and that is only found out after the pick", async () => {
        await pickedBehindTheSave();

        await pass(1000);
        expect(registeredBy(stage.on)).toEqual([KIM.userId]);
        await pass(1000);
        expect(registeredBy(stage.on)).toEqual([KIM.userId, DANA.userId]);
    });

    it("and none, where the form saved the text of before and the name was taken out again in time", async () => {
        const form = await pickedBehindTheSave();
        act(() => {
            undo(editor(form.rootOf()));
        });
        expect(form.values.get("description")).not.toContain(DANA.name);

        await pass(LONG);
        await form.save();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([KIM.userId]);
    });

    it("in a record that is new, as soon as there is one, where their own time was over before it was stored", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null });
        form.type("neu ");
        await pass(400);
        const store = form.startSaving(RECORD_A);
        caret();
        await mention("Da");
        await pass(GRACE + 1000);
        expect(registeredBy(stage.on)).toEqual([]);

        // The form saved the text without them. They are registered with the next occasion, and not before.
        await store();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);
        await focusEditor();
        await blurEditor();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        await form.save();
        await pass(LONG);
        await form.close();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("in a record that was saved empty: once their time is over, as in any other", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null });
        await form.save(RECORD_A);
        await pass(LONG);
        caret();
        await mention("Da");
        await pass(GRACE + 1000);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        await form.close();
    });

    it("in a record that is new: at once for whoever is in the text it was saved with, later for who came after", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null });
        caret();
        await mention("Ki");
        await pass(400);
        const store = form.startSaving(RECORD_A);
        caret();
        await mention("Da");
        await pass(LONG);

        await store();
        await settle();
        expect(registeredBy(stage.on)).toEqual([KIM.userId]);

        await form.save();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([KIM.userId, DANA.userId]);
        await form.close();
    });

    it("however often the form draws the field with what it holds", async () => {
        const form = await opened();
        await mention("Da");
        for (let count = 0; count < 5; count++) {
            form.draw();
            await pass(GRACE / 2);
        }
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
    });

    it("in a record that is new: once it is saved, and not before", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null });
        await focusEditor();
        await mention("Da");
        await blurEditor();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);

        await form.save(RECORD_A);
        await pass(LONG);
        await form.save();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(stage.on.api.sent("mention.register")[0]).toMatchObject({ [COLUMN.recordId]: RECORD_A });
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("in a record that is new, for that record only, where the one before it was new as well and nobody was told its id", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null });
        await focusEditor();
        await mention("Da", form.rootOf());
        await pass(1000);

        // Whoever was picked there is not told: there is no record to name. That is written down as a limit.
        await form.saveAndNew(RECORD_A);
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);

        form.type(`@${DANA.name} und `);
        caret(undefined, form.rootOf());
        await mention("Ki", form.rootOf());
        await form.save(RECORD_B);
        await pass(LONG);
        await form.close();
        await pass(LONG);

        // The name that was only typed means nobody here.
        expect(registeredBy(stage.on)).toEqual([KIM.userId]);
        expect(stage.on.api.sent("mention.register")[0]).toMatchObject({ [COLUMN.recordId]: RECORD_B });
        expect(stage.fields.directoryOf({ ...FIELD, recordId: RECORD_B })).toEqual([KIM]);
        const first = await Form.open({ recordId: RECORD_A });
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);
        await first.close();
    });

    it("where two controls show the column: both know who is meant, and one says so", async () => {
        const form = await opened(["description", "description"]);
        await mention("Da", form.rootOf(0));
        await pass(300);
        expect(mentioned(form.rootOf(1))).toEqual([`@${DANA.name}`]);

        await form.save();
        await pass(LONG);
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("and none where the name was taken out again, in the control it was picked in or in the other one", async () => {
        const form = await opened(["description", "description"]);
        await mention("Da", form.rootOf(0));
        await settle();
        const other = editor(form.rootOf(1));
        act(() => {
            other.dispatch({ changes: { from: other.state.doc.length - DANA.name.length - 2, to: other.state.doc.length }, userEvent: "delete" });
        });
        await settle();
        await form.save();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.fields.directoryOf(FIELD)).toEqual([]);
    });

    it("and none where the other control takes the name out while the first save of a new record is looked up", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null, fields: ["description", "description"] });
        await mention("Da", form.rootOf(0));
        write("und mehr", form.rootOf(0));
        await pass(300);
        stage.hostTable.answers = "never";
        await form.save(RECORD_A);

        const other = editor(form.rootOf(1));
        act(() => {
            other.dispatch({ changes: { from: 0, to: DANA.name.length + 2 }, userEvent: "delete" });
        });
        await settle();
        expect(plainTextOf(formatting, form.rootOf(1))).toBe("und mehr");
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
    });

    it("also where the other control goes on with the text, before the first save and right after it", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null, fields: ["description", "description"] });
        await mention("Da", form.rootOf(0));
        await settle();
        caret(undefined, form.rootOf(1));
        write("und mehr", form.rootOf(1));
        await pass(300);
        stage.hostTable.answers = "late";
        await form.save(RECORD_A);
        write("!", form.rootOf(1));
        await pass(LONG);
        write("!", form.rootOf(1));
        await pass(LONG);
        await form.save();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("also when it is undone and done again", async () => {
        const form = await opened();
        await mention("Da");
        act(() => {
            undo(editor());
        });
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);

        act(() => {
            redo(editor());
        });
        await form.save();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
    });
});

describe.each(KINDS)("a new record that is given up for another one, in a field %s", (_kind, formatting) => {
    const OTHER: FakeField = { ...FIELD, recordId: RECORD_B };
    const RECORD_C = "cccccccc-5555-6666-7777-888888888888";

    /** Dana is picked in a record that is new, and nothing is saved. */
    async function pickedInNew(until: () => Promise<void>, there: string, people: (typeof DANA)[] | null = []): Promise<Form> {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        stage.fields.save(RECORD_B, there);
        if (there !== "" && people !== null) {
            stage.fields.putVersion(OTHER, formatting ? there.replace("Vorgang", "*Vorgang*") : "", there, undefined, people);
        }
        stage.hostTable.save(RECORD_B, { description: there });
        const form = await Form.open({ recordId: null });
        await focusEditor();
        write("Bitte ");
        await mention("Da");
        await until();
        expect(registeredBy(stage.on)).toEqual([]);
        return form;
    }

    /** What was sent for a record that changes something there. */
    function sentTo(recordId: string): unknown[] {
        return stage.on.api.calls
            .filter((call) => call.row?.[COLUMN.recordId] === recordId && call.kind !== "field.read")
            .map((call) => call.kind);
    }

    /** The user has a draft of their own for the other record. */
    function draftThere(text: string, version: number | null): void {
        stage.fields.setDraft(
            { [COLUMN.recordTable]: OTHER.recordTable, [COLUMN.recordId]: RECORD_B, [COLUMN.sourceField]: OTHER.sourceField },
            {
                markdown: formatting ? `**${text}**` : "",
                plainHash: plainTextHash(text),
                data: JSON.stringify({ directory: [DANA] }),
                rulesVersion: PLAIN_TEXT_RULES_VERSION,
                sequence: 4,
                version,
                user: stage.on.api.caller,
                savedOn: stage.on.clock.now(),
            },
        );
    }

    const UNTIL = [
        ["their time was over", () => pass(GRACE + 1000)],
        ["the field was left", () => blurEditor()],
    ] as const;
    const THERE = [
        ["with a text", "Anderer Vorgang"],
        ["without one", ""],
    ] as const;

    it.each(UNTIL.flatMap(([when, until]) => THERE.map(([what, there]) => [when, what, until, there] as const)))(
        "tells nobody of the other one, after %s, for a record %s",
        async (_when, _what, until, there) => {
            const form = await pickedInNew(until, there);

            await form.goTo(RECORD_B);
            await blurEditor();
            await pass(LONG);
            await focusEditor();
            await blurEditor();
            form.draw();
            await pass(LONG);

            expect(plainTextOf(formatting)).toBe(there);
            expect(form.values.get("description")).toBe(there);
            expect(registeredBy(stage.on)).toEqual([]);
            expect(stage.on.api.sentKinds).not.toContain("draft.bind");
            expect(stage.on.api.sent("draft.save").filter((row) => row[COLUMN.recordId] === RECORD_B)).toEqual([]);
            expect(stage.fields.draftOf(OTHER)).toBeNull();
            expect(stage.fields.versionOf(OTHER)?.version ?? 0).toBe(there === "" ? 0 : 1);

            // What is written there from here on is that record's, and no pick of before comes along.
            caret();
            write("!");
            await form.save();
            await form.close();
            await pass(LONG);
            expect(stage.fields.columnOf(RECORD_B)).toBe(`${there}!`);
            expect(registeredBy(stage.on)).toEqual([]);
            expect(stage.fields.directoryOf(OTHER)).toEqual([]);
        },
    );

    it("tells nobody of the other one either, where that mentions the same person already", async () => {
        const form = await pickedInNew(() => blurEditor(), `Der Vorgang ist erledigt, danke @${DANA.name}`, [DANA]);

        await form.goTo(RECORD_B);
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        expect(held()).toBe(formatting ? `Der *Vorgang* ist erledigt, danke @${DANA.name}` : `Der Vorgang ist erledigt, danke @${DANA.name}`);
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(stage.fields.directoryOf(OTHER)).toEqual([DANA]);
    });

    it.each([
        ["that belongs to a version", true, () => pass(LONG)],
        ["of a field without a version", false, () => pass(LONG)],
        ["also where the form is closed before the field was read", false, () => {
            expect(stage.on.api.sentKinds).toContain("field.read");
            return Promise.resolve();
        }],
        ["even where the user typed until then", false, () => {
            caret();
            write("!");
            return Promise.resolve();
        }],
    ])("tells nobody of the other one and leaves its draft alone, %s, where the texts are nearly the same", async (_what, hasVersion, next) => {
        const there = `Bitte @${DANA.name} zum Vorgang`;
        const form = await pickedInNew(() => blurEditor(), there, hasVersion ? [DANA] : null);
        draftThere(`${there} heute`, hasVersion ? 1 : null);
        const before = stage.fields.draftOf(OTHER);
        expect(before).not.toBeNull();
        stage.on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");

        await form.goTo(RECORD_B);
        await next();
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(stage.fields.draftOf(OTHER)).toEqual(before);
        expect(sentTo(RECORD_B)).toEqual([]);
    });

    describe("that is named before its text is there", () => {
        const TEXTS = [
            ["with another text", "Anderer Vorgang", false],
            ["with a draft and another text", "Anderer Vorgang", true],
            ["with nearly the same text and a draft", `Bitte @${DANA.name} zum Vorgang`, true],
            ["without a text", "", false],
        ] as const;

        it.each(TEXTS)("gets nothing of the new one: %s", async (_what, there, hasDraft) => {
            const form = await pickedInNew(() => pass(GRACE + 1000), there, hasDraft ? [DANA] : null);
            if (hasDraft) {
                draftThere(`${there} heute`, 1);
            }
            const before = stage.fields.draftOf(OTHER);
            const versions = stage.fields.versionsOf(OTHER).length;

            await form.goTo(RECORD_B, async () => {
                // The column is read long since, the field is left, and the form draws it once more.
                await pass(LONG);
                await focusEditor();
                await blurEditor();
                form.draw();
                await pass(LONG);
                expect(registeredBy(stage.on)).toEqual([]);
            });
            await focusEditor();
            await blurEditor();
            await pass(LONG);
            expect(plainTextOf(formatting)).toBe(there);
            expect(form.values.get("description")).toBe(there);
            await form.close();
            await pass(LONG);

            expect(registeredBy(stage.on)).toEqual([]);
            expect(sentTo(RECORD_B)).toEqual([]);
            expect(stage.fields.draftOf(OTHER)).toEqual(before);
            expect(stage.fields.versionsOf(OTHER)).toHaveLength(versions);
        });

        it.each(TEXTS)("gets nothing where the form is closed before that: %s", async (_what, there, hasDraft) => {
            const form = await pickedInNew(() => blurEditor(), there, hasDraft ? [DANA] : null);
            if (hasDraft) {
                draftThere(`${there} heute`, 1);
            }
            const before = stage.fields.draftOf(OTHER);

            form.recordId = RECORD_B;
            form.draw();
            await pass(LONG);
            await form.close();
            await pass(LONG);

            expect(registeredBy(stage.on)).toEqual([]);
            expect(sentTo(RECORD_B)).toEqual([]);
            expect(stage.fields.draftOf(OTHER)).toEqual(before);
        });
    });

    it.each([
        ["the form is closed", (form: Form) => form.close()],
        ["it goes on to a third one", (form: Form) => form.goTo(RECORD_C)],
    ])("gets nothing where %s before its column was read", async (_what, next) => {
        const form = await pickedInNew(() => blurEditor(), `Danke @${DANA.name}`, [DANA]);
        stage.hostTable.answers = "late";

        await form.goTo(RECORD_B);
        await next(form);
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(sentTo(RECORD_B)).toEqual([]);
    });

    const SHOWN = [
        ["another text", "Anderer Vorgang"],
        ["nearly the same text", `Bitte @${DANA.name} zum Vorgang`],
        ["no text", ""],
    ] as const;

    it.each(
        (["with an error", "with an exception", "never"] as const).flatMap((answers) =>
            SHOWN.map(([what, there]) => [answers, what, there] as const)
        )
    )("gets nothing where its column answers %s and the form shows its text already: %s", async (answers, _what, there) => {
        const form = await pickedInNew(() => pass(GRACE + 1000), there, null);
        draftThere(`${there} heute`, null);
        const before = stage.fields.draftOf(OTHER);
        stage.hostTable.answers = answers;

        await form.goTo(RECORD_B);
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        expect(plainTextOf(formatting)).toBe(there);
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(sentTo(RECORD_B)).toEqual([]);
        expect(stage.fields.draftOf(OTHER)).toEqual(before);
    });

    it("gets nothing either where the user goes on typing there before that is known", async () => {
        const form = await pickedInNew(() => blurEditor(), "Anderer Vorgang", null);
        stage.hostTable.answers = "never";

        await form.goTo(RECORD_B);
        caret();
        write("!");
        await pass(LONG);
        await form.save();
        await form.close();
        await pass(LONG);

        expect(stage.fields.columnOf(RECORD_B)).toBe("Anderer Vorgang!");
        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(stage.fields.directoryOf(OTHER)).toEqual([]);
    });

    it("tells nobody and stores nothing there while it is open, where the texts are nearly the same and nothing is there yet", async () => {
        const form = await pickedInNew(() => blurEditor(), `Bitte @${DANA.name} zum Vorgang`, null);

        await form.goTo(RECORD_B);
        await pass(LONG);
        expect(stage.on.api.sentKinds).toContain("field.read");
        expect(sentTo(RECORD_B)).toEqual([]);
        // The formatting goes on, as it does where a rule changed the text: the two cannot be told apart.
        await form.close();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
    });

    it("stores nothing there while the field cannot be read, where the texts are nearly the same", async () => {
        const there = `Bitte @${DANA.name} zum Vorgang`;
        const form = await pickedInNew(() => blurEditor(), there, null);
        draftThere(`${there} heute`, null);
        const before = stage.fields.draftOf(OTHER);
        stage.on.api.fault("createRecord", { takesEffect: false, answer: "transportError" }, 20, "field.read");

        await form.goTo(RECORD_B);
        await pass(LONG);
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        await form.close();
        await pass(LONG);

        expect(sentTo(RECORD_B)).toEqual([]);
        expect(stage.fields.draftOf(OTHER)).toEqual(before);
    });

    it("reads the field before it stores anything there, also where the user types on and a draft is under way", async () => {
        const there = `Bitte @${DANA.name} zum Vorgang`;
        stage.on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 3000 }, 1, "draft.save");
        const form = await pickedInNew(() => pass(400), there, null);

        await blurEditor();
        await form.goTo(RECORD_B);
        caret();
        write(" heute");
        await pass(LONG);

        const kinds = stage.on.api.calls.filter((call) => call.row?.[COLUMN.recordId] === RECORD_B).map((call) => call.kind);
        expect(kinds[0]).toBe("field.read");
        expect(kinds).toContain("draft.save");
        // With formatting the field is typed into before it shows the other text, and what is typed counts.
        expect(plainTextOf(formatting)).toBe(formatting ? `Bitte @${DANA.name}  heute` : `${there} heute`);
        expect(form.values.get("description")).toBe(plainTextOf(formatting));
        expect(registeredBy(stage.on)).toEqual([]);
        await form.close();
    });
});

describe.each(KINDS)("a new record whose text something else changed while it was saved, in a field %s", (_kind, formatting) => {
    const TYPED = `Bitte @${DANA.name} `;
    const RULED = `${TYPED}(Vorgang 7)`;

    /** The text is saved as something else made it. The form shows that right away, or goes on with what was typed. */
    async function savedAs(text: string, shows: "at once" | "not"): Promise<Form> {
        stage.on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const form = await Form.open({ recordId: null });
        await focusEditor();
        write("Bitte ");
        await mention("Da");
        await blurEditor();
        await pass(400);
        stage.fields.save(RECORD_A, text);
        stage.hostTable.save(RECORD_A, { description: text });
        if (shows === "at once") {
            form.values.set("description", text);
        }
        form.recordId = RECORD_A;
        form.draw();
        await settle();
        return form;
    }

    it.each(["at once", "not"] as const)("binds nothing and tells nobody of it unasked, where the form shows that %s", async (shows) => {
        const form = await savedAs(RULED, shows);
        await pass(LONG);

        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(registeredBy(stage.on)).toEqual([]);
        expect(form.values.get("description")).toBe(shows === "at once" ? RULED : TYPED);
        expect(plainTextOf(formatting)).toBe(shows === "at once" ? RULED : TYPED);
        expect(mentioned()).toEqual([`@${DANA.name}`]);
        await form.close();
    });

    it.each(["with an error", "never"] as const)("is taken for saved where its column answers %s and the form shows what was typed", async (answers) => {
        stage.hostTable.answers = answers;
        await savedAs(RULED, "not");
        await pass(LONG);

        // Nothing says that it is another one, and the formatting would be lost.
        expect(stage.on.api.sent("draft.bind")).toHaveLength(1);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
    });

    it.each(["with an error", "never"] as const)("keeps text and formatting where its column answers %s, and tells nobody unasked", async (answers) => {
        stage.hostTable.answers = answers;
        const form = await savedAs(RULED, "at once");
        const markdown = held();
        await pass(LONG);
        await focusEditor();
        await blurEditor();
        await pass(LONG);

        expect(held()).toBe(markdown);
        expect(plainTextOf(formatting)).toBe(RULED);
        expect(form.values.get("description")).toBe(RULED);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(registeredBy(stage.on)).toEqual([]);
        expect(fieldNotices()).toContain(resourceValue("Editor_NotToldOther").replace("{0}", DANA.name));
        await form.close();
    });

    it("tells whoever is in it with the next save, where the form still shows what was typed", async () => {
        const form = await savedAs(RULED, "not");
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        // The form can be on its way to another record, whose text is still to come.
        expect(registeredBy(stage.on)).toEqual([]);
        expect(fieldNotices()).toEqual([]);

        caret();
        write("bald ");
        await blurEditor();
        await form.save();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(stage.on.api.sent("mention.register")[0]).toMatchObject({ [COLUMN.recordId]: RECORD_A });
        expect(stage.fields.directoryOf(FIELD)).toEqual([DANA]);

        // From there on it is a record like any other.
        caret();
        await mention("Ki");
        await pass(GRACE + 1000);
        expect(registeredBy(stage.on)).toEqual([DANA.userId, KIM.userId]);
        await form.close();
        expect(fieldNotices()).toEqual([]);
    });

    it("finds out about that save also where the user types on before it is noticed", async () => {
        const form = await savedAs(RULED, "not");
        await pass(LONG);
        caret();
        write("bald ");
        const store = form.startSaving();
        write("und gern");
        await store("not");
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(plainTextOf(formatting)).toBe(`${TYPED}bald und gern`);
        await form.close();
    });

    it("tells whoever is picked from there on in their time, and the others when the field is left at the latest", async () => {
        const form = await savedAs(RULED, "not");
        await pass(LONG);
        await focusEditor();
        caret();
        await mention("Ki");
        await blurEditor();
        await pass(LONG);
        // Dana was picked before that, and no save said yet that it is the same record.
        expect(registeredBy(stage.on)).toEqual([KIM.userId]);

        await form.close();
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([KIM.userId, DANA.userId]);
    });

    it("says that nobody is told where the form shows the other text only later", async () => {
        const form = await savedAs(RULED, "not");
        await pass(LONG);
        form.values.set("description", RULED);
        form.draw();
        await pass(LONG);
        await focusEditor();
        await blurEditor();
        await pass(LONG);

        expect(plainTextOf(formatting)).toBe(RULED);
        expect(registeredBy(stage.on)).toEqual([]);
        expect(fieldNotices()).toContain(resourceValue("Editor_NotToldOther").replace("{0}", DANA.name));
        await form.close();
    });

    it.each([
        ["with something after it", RULED],
        ["with something at both ends", `Vorgang 7: ${TYPED}(neu)`],
    ])("tells nobody where the form shows the text %s, which can be another record's, and says so", async (_what, ruled) => {
        const form = await savedAs(ruled, "at once");
        await focusEditor();
        await blurEditor();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
        expect(fieldNotices()).toContain(resourceValue("Editor_NotToldOther").replace("{0}", DANA.name));

        // Picked once more, they hear of it, and the notice goes.
        caret();
        write(" ");
        await mention("Da");
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
        expect(fieldNotices()).not.toContain(resourceValue("Editor_NotToldOther").replace("{0}", DANA.name));
        await form.close();
    });

    it("tells nobody whom that took out of the text the form shows", async () => {
        const form = await savedAs("Bitte jemand anders (Vorgang 7)", "at once");
        await focusEditor();
        await blurEditor();
        await pass(LONG);
        expect(fieldNotices()).toEqual([]);
        await form.close();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([]);
    });
});

describe("the text of the user", () => {
    /** Whether anything showed under the "@". */
    let looked = false;

    /** Works in the field, and says what the column has at the end. */
    async function work(options: HostOptions = FORM): Promise<string | undefined> {
        const control = await start(options);
        await focusEditor();
        caret();
        write(" ");
        await lookUp("Da");
        looked = stage.container.querySelector(".cm-ay-people") !== null;
        write(" und mehr");
        await pass(ANSWER_LIMIT);
        await blurEditor();
        await pass(LONG);
        expect(document.body.textContent).not.toMatch(/example\.com/);
        return control.getOutputs().field;
    }

    const WHOLE = `${STORED_TEXT} @Da und mehr`;

    it.each(["never", "with an error", "with an exception"] as const)("is whole where the search answers %s", async (answers) => {
        setUp(true);
        const warned = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        stage.users.answers = answers;

        expect(await work()).toBe(WHOLE);
        expect(looked).toBe(true);
        for (const [message] of warned.mock.calls) {
            expect(message).toBe("[AyontoMention] User lookup rejected the service-account filters; retrying without them.");
        }
    });

    it("is whole where the host cannot look anybody up, and there is no picker", async () => {
        setUp(true);
        const webAPI: TextWebApi = {
            createRecord: (table, data) => stage.webAPI.createRecord(table, data),
            deleteRecord: (table, id) => stage.webAPI.deleteRecord(table, id),
            retrieveRecord: (table, id, options) => stage.webAPI.retrieveRecord(table, id, options),
        };

        expect(await work({ ...FORM, webAPI })).toBe(WHOLE);
        expect(looked).toBe(false);
        expect(stage.fields.versionOf(FIELD)?.markdown).toBe(STORED_MARKDOWN);
        expect(stage.on.api.sent("draft.save").length).toBeGreaterThan(0);
    });

    it.each([undefined, null])("is whole where the host has no Web API at all (%s)", async (webAPI) => {
        expect(await work({ ...FORM, webAPI })).toBe(WHOLE);
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);
    });

    it("is whole where the picker cannot be built", async () => {
        setUp(true);
        jest.spyOn(pickerModule, "mentionPicker").mockImplementation(() => {
            throw new Error(STORED_TEXT);
        });

        expect(await work()).toBe(WHOLE);
        expect(stage.on.api.sent("draft.save").length).toBeGreaterThan(0);
    });

    it.each([
        ["whether anybody can be mentioned", "canMention"],
        ["who belongs to the text", "directory"],
    ] as const)("is whole where the picker cannot be told %s any more", async (_what, question) => {
        setUp(true);
        const asked = jest.spyOn(FieldConnection.prototype, question, "get").mockImplementation(() => {
            throw new Error(STORED_TEXT);
        });

        expect(await work()).toBe(WHOLE);
        expect(asked).toHaveBeenCalled();
        expect(stage.on.api.sent("draft.save").length).toBeGreaterThan(0);
        await pass(LONG);
        expect(registeredBy(stage.on)).toEqual([]);
    });

    it("lets the picker know as many people as the contract has room for", async () => {
        const built = jest.spyOn(pickerModule, "mentionPicker");
        await start(FORM);

        expect(built).toHaveBeenCalledTimes(1);
        expect(built.mock.calls[0]?.[0].maxPeople).toBe(LIMITS.directoryMaxEntries);
    });
});
