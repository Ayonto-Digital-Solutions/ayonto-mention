import { act } from "react-dom/test-utils";
import { undo } from "@codemirror/commands";
import { StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import type { AyontoMentionControl } from "../MentionControl/index";
import * as pickerModule from "../src/editor/mentions/mentionPicker";
import { COLUMN } from "../src/services/text/contract";
import type { FakeAnswer } from "../src/services/text/fake/fakeTextWebApi";
import type { FakeField } from "../src/services/text/fake/fakeTextFields";
import { TextFieldController } from "../src/textfield";
import {
    RECORD_A,
    RECORD_B,
    begin,
    blurEditor,
    draw,
    editor,
    fieldNotices,
    focusEditor,
    held,
    host,
    formattingBar,
    pass,
    settle,
    stage,
    start,
    type,
    useControlStage,
} from "./editor/controlStage";
import type { HostOptions } from "./editor/controlStage";
import { withoutKeyborgNoise } from "./editor/support";
import { resourceValue } from "./support/resources";
import { DANA, SETTINGS_ENABLED, SETTINGS_NOT_ENABLED, STORED_MARKDOWN, STORED_TEXT, expectRowsToFollowContract, settingsWith } from "./text/support/harness";

/**
 * What a column is set up for: formatting, mentions, both or neither. It is
 * known only once the field was read, and somebody can be typing by then.
 */

withoutKeyborgNoise();
useControlStage();

const FIELD: FakeField = { recordTable: "account", recordId: RECORD_A, sourceField: "description" };
const FORM: HostOptions = { recordId: RECORD_A, value: STORED_TEXT };

/** The column is set up like this, and the record has a version with formatting from before. */
function setUp(settings: FakeAnswer): void {
    stage.on.api.answerAlways("settings.read", settings);
    stage.fields.save(RECORD_A, STORED_TEXT).putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT);
}

/** Puts a control on the form whose settings take a second to come: until then the field is being read. */
function beginSlowly(options: HostOptions): AyontoMentionControl {
    stage.on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "settings.read");
    return begin(options);
}

function select(anchor: number, head = anchor): void {
    act(() => {
        editor().dispatch({ selection: { anchor, head } });
    });
}

function selection(): readonly [number, number] {
    const { anchor, head } = editor().state.selection.main;
    return [anchor, head];
}

/** Whether the focus is in the text. */
function isInText(): boolean {
    return document.activeElement === editor().contentDOM;
}

/** Every word the field shows beside its text. */
function said(): string {
    return [...stage.container.querySelectorAll('[role="status"]')].map((place) => place.textContent).join("");
}

afterEach(() => {
    expectRowsToFollowContract(stage.on.api);
});

describe("the four ways a column can be set up", () => {
    const FORMATTED = { shown: STORED_MARKDOWN, switch: "in use", asked: ["settings.read", "field.read"] } as const;

    it.each([
        ["for both", settingsWith(true, true), FORMATTED],
        ["for formatting alone", settingsWith(true, false), FORMATTED],
        ["for mentions alone", settingsWith(false, true), { shown: STORED_TEXT, switch: "none", asked: ["settings.read", "field.read"] }],
        ["for neither", settingsWith(false, false), { shown: STORED_TEXT, switch: "none", asked: ["settings.read"] }],
        ["not at all", SETTINGS_NOT_ENABLED, { shown: STORED_TEXT, switch: "none", asked: ["settings.read"] }],
        ["by a plug-in of 2.0, which does not name formatting", SETTINGS_ENABLED, FORMATTED],
    ] as const)("%s: the field is what that says, and says nothing about it", async (_how, settings, expected) => {
        setUp(settings);
        const control = await start(FORM);

        expect(held()).toBe(expected.shown);
        expect(formattingBar()).toBe(expected.switch);
        expect(stage.on.api.sentKinds).toEqual(expected.asked);
        expect(said()).toBe("");

        type(" **neu** <b>");
        const isFormatted = expected.switch === "in use";
        expect(control.getOutputs().field).toBe(isFormatted ? `${STORED_TEXT} neu <b>`.replace(/<b>/, "‹b›") : `${STORED_TEXT} **neu** ‹b›`);
        await pass(1000);
        expect(said()).toBe("");
    });

    it("sends Markdown only where there is formatting", async () => {
        setUp(settingsWith(false, true));
        stage.fields.putVersion(FIELD, "", `${STORED_TEXT} @${DANA.name}`, undefined, [DANA]);
        await start({ ...FORM, value: `${STORED_TEXT} @${DANA.name}` });

        type(" **neu**");
        await pass(300);

        const drafts = stage.on.api.sent("draft.save");
        expect(drafts).toHaveLength(1);
        expect(drafts[0]).not.toHaveProperty(COLUMN.markdown);
        expect(String(drafts[0]?.[COLUMN.data])).toContain(DANA.userId);
    });
});

describe("a column that turns out to be plain text", () => {
    const LONG = Array.from({ length: 60 }, (_, line) => `Zeile ${line.toString()}`).join("\n");

    it("has an editor for that, and what was typed meanwhile, with the focus and the caret where they were", async () => {
        setUp(settingsWith(false, true));
        const left = jest.spyOn(TextFieldController.prototype, "leave");
        const control = beginSlowly(FORM);
        const before = editor();
        await focusEditor();
        type(" **neu**", 5);
        select(9);

        expect(formattingBar()).toBe("out of use");
        await pass(1000);

        expect(editor() === before).toBe(false);
        expect(held()).toBe("Hallo **neu** Welt");
        expect(selection()).toEqual([9, 9]);
        expect(isInText()).toBe(true);
        expect(control.getOutputs().field).toBe("Hallo **neu** Welt");
        expect(formattingBar()).toBe("none");
        // Nobody left the field: the editor was exchanged.
        expect(left).not.toHaveBeenCalled();

        type("!");
        expect(control.getOutputs().field).toBe("Hallo **neu** Welt!");
    });

    it("has the focus and the caret where they were, too, when the picker has failed in both", async () => {
        setUp(settingsWith(false, true));
        const broken = StateField.define<null>({
            create: () => {
                throw new Error("not to be had");
            },
            update: () => null,
        });
        jest.spyOn(pickerModule, "mentionPicker").mockReturnValue(broken);
        const control = beginSlowly(FORM);
        const before = editor();
        await focusEditor();
        type(" neu", 5);
        select(9);

        await pass(1000);

        expect(editor() === before).toBe(false);
        expect(control.getOutputs().field).toBe("Hallo neu Welt");
        expect(selection()).toEqual([9, 9]);
        expect(isInText()).toBe(true);
    });

    it("keeps what was selected, in the direction it was selected in, and how far the text was scrolled", async () => {
        stage.on.api.answerAlways("settings.read", settingsWith(false, true));
        beginSlowly({ recordId: RECORD_A, value: LONG });
        stage.fields.save(RECORD_A, LONG);
        await focusEditor();
        select(20, 8);
        editor().scrollDOM.scrollTop = 120;

        expect(formattingBar()).toBe("out of use");
        await pass(1000);

        expect(selection()).toEqual([20, 8]);
        expect(editor().scrollDOM.scrollTop).toBe(120);
        expect(isInText()).toBe(true);
    });

    it("does not take the focus where nobody was in the field", async () => {
        setUp(settingsWith(false, true));
        await start(FORM);

        expect(document.activeElement).toBe(document.body);
    });

    it("waits while an input method is composing, and has the text whole after that", async () => {
        setUp(settingsWith(false, true));
        const control = beginSlowly(FORM);
        const before = editor();
        await focusEditor();
        const composing = jest.spyOn(EditorView.prototype, "composing", "get").mockReturnValue(true);
        type(" こ");
        await pass(1000);
        type("ん");

        expect(editor() === before).toBe(true);
        expect(control.getOutputs().field).toBe("Hallo Welt こん");

        composing.mockReturnValue(false);
        select(12);
        draw(control, { ...FORM, value: "Hallo Welt こん" });

        expect(editor() === before).toBe(false);
        expect(held()).toBe("Hallo Welt こん");
        expect(selection()).toEqual([12, 12]);
        expect(isInText()).toBe(true);
    });

    it("does not exchange the text somebody is in for one that was decided elsewhere: that waits until they leave", async () => {
        setUp(settingsWith(false, true));
        const control = beginSlowly(FORM);
        const before = editor();
        await focusEditor();
        draw(control, { ...FORM, value: "von einer Regel" });
        await pass(1000);

        expect(editor() === before).toBe(true);
        expect(held()).toBe(STORED_TEXT);
        expect(isInText()).toBe(true);

        // Whether leaving is news to anybody else does not matter.
        jest.spyOn(TextFieldController.prototype, "leave").mockImplementation(() => undefined);
        await blurEditor();
        await settle();

        expect(editor() === before).toBe(false);
        expect(held()).toBe("von einer Regel");
        expect(formattingBar()).toBe("none");
        expect(document.activeElement).toBe(document.body);
    });

    it("does not wait in a field that is locked: whoever is in it reads and types nothing", async () => {
        setUp(settingsWith(false, true));
        const control = beginSlowly({ ...FORM, disabled: true });
        await focusEditor();
        draw(control, { ...FORM, value: "von einer Regel", disabled: true });
        await pass(1000);

        expect(held()).toBe("von einer Regel");
        expect(formattingBar()).toBe("none");
        expect(isInText()).toBe(true);
    });

    it("is shown so at once in the next record, with nothing that comes and goes", async () => {
        setUp(settingsWith(false, true));
        const control = await start(FORM);

        draw(control, { recordId: RECORD_B, value: "Ein anderer Text" });
        expect(held()).toBe("Ein anderer Text");
        expect(formattingBar()).toBe("none");
        await settle();

        expect(held()).toBe("Ein anderer Text");
        expect(formattingBar()).toBe("none");
    });

    it("does not go back to an older text because something else became known of the field", async () => {
        setUp(settingsWith(false, true));
        const value = `${STORED_TEXT} @${DANA.name}`;
        stage.fields.save(RECORD_A, value).putVersion(FIELD, "", value, undefined, [DANA]);
        const control = await start({ ...FORM, value });
        type("!");
        // The draft is still on its way when somebody else's text arrives. That is read after it, and takes its time.
        stage.on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 });
        stage.on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
        await pass(1000);
        draw(control, { ...FORM, value: "von einer Regel" });

        for (let passed = 0; passed < 3000; passed += 100) {
            expect(held()).toBe("von einer Regel");
            await pass(100);
        }
    });

    it("says nothing about formatting where the controller fails, and the text goes on", async () => {
        setUp(settingsWith(false, true));
        const control = await start(FORM);
        jest.spyOn(TextFieldController.prototype, "change").mockImplementation(() => {
            throw new Error("https://org.example.com/api failed");
        });

        type("!");
        type("?");

        expect(said()).toBe(resourceValue("Editor_MentionsUnavailableNotice"));
        expect(held()).toBe(`${STORED_TEXT}!?`);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT}!?`);
    });

    it("is plain text for good: masked, shown again, locked and opened", async () => {
        setUp(settingsWith(false, true));
        const control = await start(FORM);
        type(" **neu**");
        const value = "Hallo Welt **neu**";

        await host(control, { ...FORM, value, readable: false });
        expect(stage.container.querySelector(".cm-editor")).toBeNull();
        await host(control, { ...FORM, value });
        expect(held()).toBe(value);
        expect(formattingBar()).toBe("none");

        await host(control, { ...FORM, value, disabled: true });
        type("!");
        expect(held()).toBe(value);
        await host(control, { ...FORM, value });
        type("!");
        expect(control.getOutputs().field).toBe(`${value}!`);
        expect(said()).toBe("");
    });

    it("keeps the text and the history when it is read again", async () => {
        setUp(settingsWith(false, true));
        const control = await start(FORM);
        type("!");
        await host(control, { ...FORM, value: "Hallo Welt!", disabled: true });
        await host(control, { ...FORM, value: "Hallo Welt!" });

        act(() => {
            undo(editor());
        });

        expect(held()).toBe(STORED_TEXT);
    });

    it("says nothing about formatting when the tool drops out", async () => {
        setUp(settingsWith(false, true));
        stage.fields.putVersion(FIELD, "", `${STORED_TEXT} @${DANA.name}`, undefined, [DANA]);
        const value = `${STORED_TEXT} @${DANA.name}`;
        const control = await start({ ...FORM, value });
        stage.on.api.pluginActive = false;

        type("!");
        await pass(1000);
        type("!");

        expect(said()).toBe(resourceValue("Editor_MentionsUnavailableNotice"));
        expect(control.getOutputs().field).toBe(`${value}!!`);
    });
});

describe("a column with formatting", () => {
    it("keeps the editor it had while it was read", async () => {
        setUp(settingsWith(true, true));
        begin(FORM);
        const before = editor();

        await settle();

        expect(held()).toBe(STORED_MARKDOWN);
        expect(editor() === before).toBe(true);
    });

    it("keeps it, too, where the settings cannot be had", async () => {
        stage.on.api.pluginActive = false;
        begin(FORM);
        const before = editor();

        await settle();

        expect(editor() === before).toBe(true);
        expect(held()).toBe(STORED_TEXT);
        expect(fieldNotices()).toHaveLength(1);
    });
});
