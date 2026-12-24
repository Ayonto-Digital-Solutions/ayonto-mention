import { act } from "react-dom/test-utils";
import { redo, undo } from "@codemirror/commands";

import { FieldConnection } from "../MentionControl/fieldConnection";
import type { MentionSetup } from "../src/domain/mentionTypes";
import { readMarkdown } from "../src/domain/plainText";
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
import { withoutKeyborgNoise } from "./editor/support";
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
    return [...root.querySelectorAll(".cm-ay-mention")].map((place) => place.textContent ?? "");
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
        expect(nameOnPage().title).toBe(resourceValue("Editor_OpenPersonHint").replace("{0}", DANA.name));

        clickOn(nameOnPage());
        expect(stage.openedForms).toEqual([]);
        clickOn(nameOnPage(), { ctrlKey: true });
        expect(stage.openedForms).toEqual([wanted]);

        await host(control, { ...FORM, value: NAMED, disabled: true });
        expect(nameOnPage().title).toBe(resourceValue("Editor_OpenPerson").replace("{0}", DANA.name));
        clickOn(nameOnPage());
        expect(stage.openedForms).toEqual([wanted, wanted]);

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

        await store();
        await pass(LONG);

        expect(registeredBy(stage.on)).toEqual([DANA.userId]);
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
