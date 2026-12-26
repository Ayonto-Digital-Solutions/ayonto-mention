import { act } from "react-dom/test-utils";

import type { AyontoMentionControl } from "../MentionControl/index";
import type { FakeField } from "../src/services/text/fake/fakeTextFields";
import type { FakeAnswer } from "../src/services/text/fake/fakeTextWebApi";
import {
    Form,
    RECORD_A,
    RECORD_B,
    begin,
    blurEditor,
    draw,
    editor,
    fieldProps,
    focusEditor,
    formattingBar,
    held,
    host,
    makeContext,
    newControl,
    pass,
    settle,
    stage,
    start,
    useControlStage,
} from "./editor/controlStage";
import type { HostOptions } from "./editor/controlStage";
import { transfer, withoutKeyborgNoise } from "./editor/support";
import { HEADS, fileOf, imageId, reference } from "./images/support";
import { resourceValue } from "./support/resources";
import { withResult } from "./text/support/contractFiles";
import { SETTINGS_ENABLED, settingsWith, settingsWithImages } from "./text/support/harness";

/**
 * Images in the field as a form has it: whether they can be added, by which
 * record they are kept, and what is said about them.
 */

withoutKeyborgNoise();
useControlStage();

const HINT = resourceValue("Editor_InsertImageHint");
/** Longer than anything the field waits for. */
const LONG = 120_000;
const FIELD: FakeField = { recordTable: "account", recordId: RECORD_A, sourceField: "description" };
const PLACE = { msdyn_parententityname: "account", msdyn_parententity_fieldname: "description" };

const png = (name = "Besuch.png"): File => fileOf(HEADS.png, name, 12, "image/png");

function setUp(settings: FakeAnswer = settingsWithImages(true)): void {
    stage.on.api.answerAlways("settings.read", settings);
}

const imageButton = (root: HTMLElement = stage.container): HTMLButtonElement | null =>
    root.querySelector<HTMLButtonElement>(`button[aria-label="${HINT}"]`);
const fileInput = (root: HTMLElement = stage.container): HTMLInputElement | null => root.querySelector('input[type="file"]');
const pictures = (root: HTMLElement = stage.container): (string | null)[] =>
    [...root.querySelectorAll(".cm-ay-picture img")].map((picture) => picture.getAttribute("src"));
const beside = (root: HTMLElement = stage.container): (string | null)[] =>
    [...root.querySelectorAll(".cm-ay-upload-text")].map((text) => text.textContent);

/** A record with a text in the column of the field. */
function keep(recordId: string, text: string): void {
    stage.fields.save(recordId, text);
    stage.hostTable.save(recordId, { description: text });
}

/** Waits for something that hangs on the browser reading a file, which no clock of a test moves. */
async function until(isThere: () => boolean): Promise<void> {
    for (let turn = 0; turn < 200 && !isThere(); turn++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
    expect(isThere()).toBe(true);
}

const rows = (): number => stage.files.rows.size;
const created = (): unknown[] => stage.files.calls.filter(({ name }) => name === "createRecord").map(({ args }) => args[1]);

/** The record every image belongs to by its row, in the order they were added. */
const parents = (): unknown[] => [...stage.files.rows.values()].map((row) => row.msdyn_parentid);

/** Chooses files by the button, as somebody does it in the window the browser shows. */
function choose(files: readonly File[], root?: HTMLElement): void {
    const input = fileInput(root);
    const button = imageButton(root);
    if (input === null || button === null) {
        throw new Error("there is no button for images");
    }
    const shown = jest.spyOn(input, "click").mockImplementation(() => undefined);
    act(() => {
        button.click();
    });
    expect(shown).toHaveBeenCalledTimes(1);
    shown.mockRestore();
    Object.defineProperty(input, "files", { value: files, configurable: true });
    act(() => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

/** Adds an image and waits until it stands in the text. */
async function add(name = "Besuch.png", root?: HTMLElement): Promise<string> {
    const before = held(root).split("ayonto-image:").length;
    choose([png(name)], root);
    await until(() => held(root).split("ayonto-image:").length > before);
    await settle();
    return imageId(rows());
}

/** Hands the text a file the way a browser does. Returns whether the field took it. */
function give(how: "paste" | "drop", files: readonly File[]): boolean {
    const event = new Event(how, { bubbles: true, cancelable: true });
    Object.defineProperty(event, how === "paste" ? "clipboardData" : "dataTransfer", { value: transfer({}, files) });
    Object.defineProperty(event, "clientX", { value: 1 });
    Object.defineProperty(event, "clientY", { value: 1 });
    act(() => {
        editor().contentDOM.dispatchEvent(event);
    });
    return event.defaultPrevented;
}

/** Chooses files, and has the first of them sent. Its row is asked for, and the answer is kept back. */
async function send(files: readonly File[], root?: HTMLElement): Promise<void> {
    const before = created().length;
    const asked = stage.files.calls.length;
    stage.files.hold();
    choose(files, root);
    await until(() => stage.files.calls.length > asked);
    if (created().length === before) {
        // Whether there is a table was asked first.
        stage.files.release();
        stage.files.hold();
        await until(() => created().length > before);
    }
}

/** Lets the answers go, and gives everything the time to come of it. */
async function arrive(): Promise<void> {
    stage.files.release();
    for (let turn = 0; turn < 5; turn++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
    await pass(LONG);
}

const interrupted = (...names: string[]): string[] =>
    names.map((name) => resourceValue("Editor_ImageInterrupted").replace("{0}", name));

const FORM: HostOptions = { recordId: RECORD_A, value: "Hallo" };

/** A control the form makes anew in place of the one before. */
function newControlOn(options: HostOptions): AyontoMentionControl {
    const control = newControl();
    control.init(makeContext(options), () => undefined);
    return control;
}

describe("whether images can be added", () => {
    it("is said by the settings of the column: the button is there, in the group of what is inserted", async () => {
        setUp();
        await start(FORM);

        const button = imageButton();
        expect(button?.disabled).toBe(false);
        expect(button?.dataset.tip).toBe(HINT);
        expect(button?.closest('[role="group"]')?.getAttribute("aria-label")).toBe(resourceValue("Editor_GroupInsert"));
        expect(fileInput()?.hidden).toBe(true);
    });

    it("is not asked of the table before somebody adds one", async () => {
        setUp();
        await start(FORM);
        await pass(5000);

        expect(stage.files.calls).toEqual([]);
    });

    const { images, ...unsaid } = settingsWithImages(true).result ?? {};
    const without: readonly (readonly [string, FakeAnswer])[] = [
        ["they are off", settingsWithImages(false)],
        ["the plug-in says nothing of them", { ...settingsWithImages(true), result: unsaid }],
        ["what it says of them has no such value", withResult(settingsWithImages(true), { images: { maxBytes: 737_280 } })],
        ["what it says cannot be read", withResult(settingsWithImages(true), { images: "on" })],
        ["the plug-in is one of 2.0", withResult(SETTINGS_ENABLED, { images: images })],
        ["the text has no formatting", settingsWithImages(true, false)],
        ["the text has mentions alone", withResult(settingsWith(false, true), { images: images })],
    ];

    it.each(without)("where %s, there is no button, and files do what they did before there were images", async (_why, settings) => {
        setUp(settings);
        await start(FORM);

        expect(imageButton()).toBeNull();
        expect(fileInput()).toBeNull();
        const taken = [give("paste", [png()]), give("drop", [png()])];
        await pass(1000);
        expect(held()).toBe("Hallo");
        expect(beside()).toEqual([]);
        expect(stage.files.calls).toEqual([]);

        // A host that cannot keep an image has a field with nothing of this in it.
        const plain = { ...FORM, webAPI: { ...stage.webAPI, updateRecord: undefined } };
        const other = await start(plain);
        expect(fieldProps(other, plain).images).toBeNull();
        expect([give("paste", [png()]), give("drop", [png()])]).toEqual(taken);
    });

    it.each(["createRecord", "updateRecord", "retrieveRecord", "retrieveMultipleRecords", "deleteRecord"] as const)(
        "is no where the host has no %s, whatever the settings say",
        (missing) => {
            const options = { ...FORM, webAPI: { ...stage.webAPI, [missing]: undefined } };
            const control = newControl();
            control.init(makeContext(options), () => undefined);

            expect(fieldProps(control, options).images).toBeNull();
        },
    );

    it("is no where the host has no Web API at all", () => {
        const options = { ...FORM, webAPI: undefined };
        const control = newControl();
        control.init(makeContext(options), () => undefined);

        expect(fieldProps(control, options).images).toBeNull();
    });

    it("is not said while the field is read: there is a bar out of use, and no button for images yet", async () => {
        setUp();
        keep(RECORD_A, "Hallo");
        begin(FORM);
        expect(formattingBar()).toBe("out of use");
        expect(imageButton()).toBeNull();

        await settle();
        expect(imageButton()).not.toBeNull();
    });

    it("ends when the page is turned off, and the text is that of the column again, with the names of its images", async () => {
        setUp();
        const options = { ...FORM, value: `[Bild: a.png (${imageId(7)})]` };
        stage.fields.putVersion(FIELD, reference("a.png", 7), options.value);
        await start(options);
        expect(imageButton()).not.toBeNull();
        expect(pictures()).toHaveLength(1);

        act(() => {
            stage.on.page.turnOff({ pluginInactive: true, code: null });
        });
        await host(newControlOn(options), options);
        expect(imageButton()).toBeNull();
        expect(held()).toBe(options.value);
    });
});

describe("an image that is added", () => {
    it("is kept with the record, the table and the column of the field, and the column names it", async () => {
        setUp();
        keep(RECORD_A, "");
        const form = await Form.open({ recordId: RECORD_A });
        form.type("Vor Ort: ");
        const id = await add("Besuch.png", form.rootOf());

        expect(form.held()).toBe(`Vor Ort: ${reference("Besuch.png", 1)}`);
        expect(form.values.get("description")).toBe(`Vor Ort: [Bild: Besuch.png (${id})]`);
        expect(created()).toEqual([{ msdyn_name: "Besuch.png", msdyn_parentid: RECORD_A, ...PLACE }]);
        expect(stage.files.rows.get(id)).toMatchObject({ msdyn_imageblob: expect.any(String) as unknown });
        expect(pictures(form.rootOf())).toHaveLength(1);
        await form.save();
        await pass(LONG);
        expect(stage.files.calls.map(({ name }) => name)).toEqual([
            "retrieveMultipleRecords",
            "createRecord",
            "updateRecord",
            "retrieveRecord",
        ]);
        await form.close();
    });

    it("comes from the clipboard and from a file that is dropped as well", async () => {
        setUp();
        await start({ ...FORM, value: "" });

        expect(give("paste", [png("a.png")])).toBe(true);
        await until(() => held().includes(imageId(1)));
        expect(give("drop", [png("b.png")])).toBe(true);
        await until(() => held().includes(imageId(2)));

        expect(parents()).toEqual([RECORD_A, RECORD_A]);
    });

    it.each([
        ["for two switches", withResult(settingsWith(true, true), { images: { enabled: true } })],
        ["for images alone", settingsWithImages(true)],
    ])("leaves the field as it is while it is on its way, %s", async (_what, settings) => {
        setUp(settings);
        stage.files.hold();
        const control = await start(FORM);
        choose([png()]);
        await until(() => beside().length === 1);

        expect(held()).toBe("Hallo");
        expect(control.getOutputs().field).toBe("Hallo");
        act(() => {
            editor().dispatch({ changes: { from: 5, insert: " Welt" }, userEvent: "input.type" });
        });
        stage.files.release();
        await until(() => held().includes("ayonto-image:"));
        expect(control.getOutputs().field).toContain("Hallo");
        expect(control.getOutputs().field).toContain("Welt");
    });
});

describe("the record an image is kept with", () => {
    /** What was put into which row, but for its image. */
    const entered = (): unknown[] =>
        stage.files.calls
            .filter(({ name, args }) => name === "updateRecord" && !("msdyn_imageblob" in (args[2] as object)))
            .map(({ args }) => args.slice(1));

    it("is entered once a new record is saved, and only once", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        const id = await add("a.png", form.rootOf());
        expect(created()).toEqual([expect.not.objectContaining({ msdyn_parentid: expect.anything() as unknown })]);
        await pass(LONG);
        expect(entered()).toEqual([]);

        await form.save(RECORD_A);
        await pass(LONG);
        expect(entered()).toEqual([[id, { msdyn_parentid: RECORD_A }]]);

        form.type("!");
        await form.save();
        await add("b.png", form.rootOf());
        await form.save();
        await pass(LONG);
        expect(entered()).toHaveLength(1);
        expect(parents()).toEqual([RECORD_A, RECORD_A]);
        await form.close();
    });

    it("is entered by the save that has the image in it, where it was on its way during the first one", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        form.type("Vor Ort");
        await add("a.png", form.rootOf());
        stage.files.hold();
        choose([png("b.png")], form.rootOf());
        await until(() => created().length === 2);

        await form.save(RECORD_A);
        await pass(1000);
        stage.files.release();
        await until(() => form.held().includes(imageId(2)));
        await form.save();
        await pass(LONG);

        expect(parents()).toEqual([RECORD_A, RECORD_A]);
        await form.close();
    });

    it.each([
        ["and somebody left the field before", () => blurEditor()],
        ["at once", () => Promise.resolve()],
        ["after a while", () => pass(LONG)],
    ])("is never the next one, where a new record is given up for another, %s", async (_when, before) => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        await add("a.png", form.rootOf());
        await before();

        await form.goTo(RECORD_B);
        // The other text is there once the focus is not in the field any more.
        await blurEditor();
        await pass(LONG);
        form.type("!");
        await form.save();
        await pass(LONG);

        expect(form.held()).toBe("Anderer Vorgang!");
        expect(entered()).toEqual([]);
        expect(parents()).toEqual([undefined]);

        // One that is added there is that record's.
        await add("b.png", form.rootOf());
        expect(parents()).toEqual([undefined, RECORD_B]);
        await form.close();
    });

    it.each([
        ["and somebody left the field before", () => blurEditor()],
        ["at once", () => Promise.resolve()],
    ])("is not the one a copy of it is put into, where the new record was given up, %s", async (_when, before) => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        await add("a.png", form.rootOf());
        await before();
        await form.goTo(RECORD_B);
        await blurEditor();
        await pass(LONG);

        form.type(` ${reference("a.png", 1)}`);
        await form.save();
        await pass(LONG);
        expect(stage.fields.columnOf(RECORD_B)).toBe(`Anderer Vorgang [Bild: a.png (${imageId(1)})]`);
        expect(entered()).toEqual([]);
        await form.close();
    });

    it("is none while the form names another record already and still shows the text of the new one", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        form.type("Neu");
        await form.goTo(RECORD_B, async () => {
            await pass(1000);
            choose([png("a.png")], form.rootOf());
            await until(() => rows() === 1);
            await settle();
        });
        await pass(LONG);
        expect(parents()).toEqual([undefined]);

        // What was typed counts, and is saved in the other record: now that one's column names the image.
        form.type("!");
        await form.save();
        await pass(LONG);
        expect(stage.fields.columnOf(RECORD_B)).toBe(`Neu [Bild: a.png (${imageId(1)})]!`);
        expect(entered()).toEqual([[imageId(1), { msdyn_parentid: RECORD_B }]]);
        await form.close();
    });

    it("is the one it was added to, where that is left while the image is on its way", async () => {
        setUp();
        keep(RECORD_A, "Hallo");
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: RECORD_A });
        stage.files.hold();
        choose([png("a.png")], form.rootOf());
        // Whether there is a table is answered, and the image itself is kept back.
        await until(() => stage.files.calls.length === 1);
        stage.files.release();
        stage.files.hold();
        await until(() => created().length === 1);

        await form.goTo(RECORD_B);
        stage.files.release();
        await pass(LONG);

        expect(created()).toEqual([expect.objectContaining({ msdyn_parentid: RECORD_A })]);
        // The text it was meant for is gone, so nothing will ever refer to it.
        expect(form.held()).toBe("Anderer Vorgang");
        expect(rows()).toBe(0);
        expect(beside(form.rootOf())).toEqual(interrupted("a.png"));
        await form.close();
    });

    it("is none, too, while it is open what the column of that record holds", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        form.type("Neu");
        stage.hostTable.answers = "with an error";
        await form.goTo(RECORD_B, async () => {
            await pass(1000);
            choose([png("a.png")], form.rootOf());
            await until(() => created().length === 1);
            await settle();
        });
        await pass(LONG);

        expect(parents()).toEqual([undefined]);
        expect(entered()).toEqual([]);
        await form.close();
    });

    it("is none, too, where nobody had touched the new record", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        await form.goTo(RECORD_B, async () => {
            await pass(1000);
            choose([png("a.png")], form.rootOf());
            await until(() => created().length === 1);
            await settle();
        });
        await pass(LONG);

        expect(parents()).toEqual([undefined]);
        expect(entered()).toEqual([]);
        await form.close();
    });

    it("is none, too, where the image was on its way by then", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        stage.files.hold();
        choose([png("a.png")], form.rootOf());
        await until(() => stage.files.calls.length === 1);
        stage.files.release();
        stage.files.hold();
        await until(() => created().length === 1);
        await form.goTo(RECORD_B, async () => {
            await pass(1000);
            stage.files.release();
            await settle();
        });
        await pass(LONG);

        expect(entered()).toEqual([]);
        expect(parents().filter((parent) => parent !== undefined)).toEqual([]);
        await form.close();
    });

    it("is entered with the next save, where the column could not be read at the first one", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        form.type("Vor Ort ");
        const id = await add("a.png", form.rootOf());
        stage.hostTable.answers = "with an error";
        await form.save(RECORD_A);
        await pass(LONG);
        expect(entered()).toEqual([]);
        await add("b.png", form.rootOf());
        expect(parents()).toEqual([undefined, undefined]);

        stage.hostTable.answers = "at once";
        await form.save();
        await pass(LONG);
        expect(entered()).toEqual([
            [id, { msdyn_parentid: RECORD_A }],
            [imageId(2), { msdyn_parentid: RECORD_A }],
        ]);
        // From here on it is certain.
        await add("c.png", form.rootOf());
        expect(parents()).toEqual([RECORD_A, RECORD_A, RECORD_A]);
        await form.close();
    });

    it("is entered, too, where the form is saved before the formatting was stored", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        form.type("Vor Ort ");
        await add("a.png", form.rootOf());
        stage.files.hold();
        choose([png("b.png")], form.rootOf());
        await until(() => created().length === 2);
        await form.save(RECORD_A);
        await pass(LONG);
        expect(stage.fields.columnOf(RECORD_A)).not.toContain(imageId(2));

        stage.files.release();
        await until(() => form.held().includes(imageId(2)));
        // At once, without the moment a change waits for.
        await form.save();
        await pass(LONG);
        expect(parents()).toEqual([RECORD_A, RECORD_A]);
        await form.close();
    });

    it("has nobody read the column for it any more once it is", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        await add("a.png", form.rootOf());
        await form.save(RECORD_A);
        await pass(LONG);
        expect(parents()).toEqual([RECORD_A]);

        const before = stage.hostTable.reads.length;
        form.draw();
        await pass(LONG);
        expect(stage.hostTable.reads).toHaveLength(before);
        await form.close();
    });

    it("is its own for each of two new records, one after the other", async () => {
        setUp();
        const control = await start({ recordId: null, value: "" });
        await add("a.png");
        const [first = ""] = [control.getOutputs().field];
        await host(control, { recordId: null, value: first });
        await host(control, { recordId: RECORD_A, value: first });
        await pass(LONG);
        expect(parents()).toEqual([RECORD_A]);

        await host(control, { recordId: null, value: "" });
        await pass(LONG);
        await add("b.png");
        const second = control.getOutputs().field ?? "";
        expect(second).toBe(`[Bild: b.png (${imageId(2)})]`);
        expect(parents()).toEqual([RECORD_A, undefined]);
        await host(control, { recordId: null, value: second });
        await host(control, { recordId: RECORD_B, value: second });
        await pass(LONG);

        expect(parents()).toEqual([RECORD_A, RECORD_B]);
    });

    it("is never the next new one, where nobody is told the id of the first, and the image is still in that one", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        form.type("Vor Ort ");
        await add("a.png", form.rootOf());
        const kept = form.held();
        await pass(1000);

        await form.saveAndNew(RECORD_A);
        expect(form.held()).toBe("");
        form.type("Zweiter ");
        await add("b.png", form.rootOf());
        await pass(1000);
        await form.save(RECORD_B);
        await pass(LONG);

        // Who saved the first one so fast has its row name no record: that is written down as a limit.
        expect(parents()).toEqual([undefined, RECORD_B]);
        await form.close();
        const again = await Form.open({ recordId: RECORD_A });
        expect(again.held()).toBe(kept);
        await again.close();
    });

    it("is not the next one, either, where the save of a new record was never proven", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        await add("a.png", form.rootOf());
        stage.hostTable.answers = "with an error";
        await form.save(RECORD_A);
        await pass(LONG);
        stage.hostTable.answers = "at once";
        await form.goTo(RECORD_B);
        await blurEditor();
        await pass(LONG);

        form.type(` ${reference("a.png", 1)}`);
        await form.save();
        await pass(LONG);
        expect(stage.fields.columnOf(RECORD_B)).toContain(imageId(1));
        expect(entered()).toEqual([]);
        await form.close();
    });

    it("is not entered where the column cannot be read, for nothing proves the save then", async () => {
        setUp();
        const control = await start({ recordId: null, value: "" });
        await add("a.png");
        const text = control.getOutputs().field ?? "";
        stage.hostTable.answers = "with an error";
        await act(async () => {
            draw(control, { recordId: RECORD_A, value: text });
            await Promise.resolve();
        });
        await pass(LONG);

        expect(entered()).toEqual([]);
        expect(parents()).toEqual([undefined]);
    });
});

describe("an image that is on its way when the field gets another text", () => {
    const INSIDE = [
        ["with somebody in the text", () => focusEditor()],
        ["with nobody in the text", () => blurEditor()],
    ] as const;

    it.each(INSIDE.flatMap(([who, where]) => ["", "Neu "].map((typed) => [typed, who, where] as const)))(
        "never comes into the next record, where a new one with “%s” is given up for it %s",
        async (typed, _who, where) => {
            setUp();
            keep(RECORD_B, "Wichtiger Text");
            const form = await Form.open({ recordId: null });
            if (typed !== "") {
                form.type(typed);
            }
            await focusEditor();
            await send([png("a.png"), png("b.png")], form.rootOf());
            await where();
            const { reported } = form;

            await form.goTo(RECORD_B);
            await arrive();
            expect(form.reported).toBe(reported);
            expect(form.values.get("description")).toBe("Wichtiger Text");
            expect(beside(form.rootOf())).toEqual(interrupted("a.png", "b.png"));
            // The second one was not even sent, and the row of the first is gone.
            expect(created()).toHaveLength(1);
            expect(rows()).toBe(0);

            await blurEditor();
            expect(form.held()).toBe("Wichtiger Text");
            await form.save();
            await pass(LONG);
            expect(stage.fields.columnOf(RECORD_B)).toBe("Wichtiger Text");
            expect(form.reported).toBe(reported);
            await form.close();
        },
    );

    it.each(INSIDE.flatMap(([who, where]) => ["", "Vorlage"].map((text) => [text, who, where] as const)))(
        "does not come into a record that holds the same as every new one, “%s”, %s",
        async (text, _who, where) => {
            setUp();
            const control = await start({ recordId: null, value: text });
            await focusEditor();
            await send([png("a.png"), png("b.png")]);
            await where();

            await host(control, { recordId: RECORD_B, value: text });
            await arrive();

            expect(control.getOutputs().field).toBe(text);
            expect(held()).toBe(text);
            expect(beside()).toEqual(interrupted("a.png", "b.png"));
            expect(created()).toHaveLength(1);
            expect(rows()).toBe(0);
        },
    );

    it.each([
        ["the column cannot be read", "with an error"],
        ["nobody answers what is in the column", "never"],
    ] as const)("does not come into a record that is only taken for the new one: %s", async (_why, answers) => {
        setUp();
        const form = await Form.open({ recordId: null });
        form.type("Vor Ort ");
        await send([png("a.png")], form.rootOf());
        stage.hostTable.answers = answers;
        await form.save(RECORD_A);
        await arrive();

        expect(form.held()).toBe("Vor Ort ");
        expect(beside(form.rootOf())).toEqual(interrupted("a.png"));
        expect(rows()).toBe(0);
        // The record is the one there is, and takes the next one.
        await add("b.png", form.rootOf());
        expect(form.values.get("description")).toContain(`[Bild: b.png (${imageId(2)})]`);
        await form.close();
    });

    it("waits for what the column holds, and comes into the text once that proves the save", async () => {
        setUp();
        // The platform gives a line back with another end than it was given.
        const form = await Form.open({ recordId: null, lineEnds: "\r\n" });
        form.type("Heute\n\nVor Ort ");
        await send([png("a.png"), png("b.png")], form.rootOf());
        stage.hostTable.answers = "late";
        await form.save(RECORD_A);
        stage.files.release();
        await until(() => rows() === 1);
        await settle();
        expect(form.held()).toBe("Heute\n\nVor Ort ");
        expect(beside(form.rootOf())).toHaveLength(2);

        await pass(1000);
        await until(() => form.held().includes(imageId(2)));
        await form.save();
        await pass(LONG);
        expect(form.held().replace(/!\[[^)]*\)\s*/g, "")).toBe("Heute\n\nVor Ort ");
        expect(parents()).toEqual([RECORD_A, RECORD_A]);
        await form.close();
    });

    it.each(INSIDE)("leaves the text alone that somebody else gave the record meanwhile, %s", async (_who, where) => {
        setUp();
        const control = await start(FORM);
        await focusEditor();
        await send([png("a.png"), png("b.png")]);
        await where();

        await host(control, { ...FORM, value: "Von anderen" });
        await arrive();
        expect(control.getOutputs().field).toBe("Von anderen");
        expect(rows()).toBe(0);
        expect(beside()).toEqual(interrupted("a.png", "b.png"));

        await blurEditor();
        expect(held()).toBe("Von anderen");
        expect(beside()).toEqual(interrupted("a.png", "b.png"));
    });

    it("leaves it alone, too, while the formatting of that text is still read", async () => {
        setUp();
        const control = await start(FORM);
        await focusEditor();
        await send([png("a.png")]);
        stage.on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
        await host(control, { ...FORM, value: "Von anderen" });
        stage.files.release();
        await until(() => rows() === 0 && beside()[0] === interrupted("a.png")[0]);
        expect(control.getOutputs().field).toBe("Von anderen");

        // One that is added now is added to the text that is about to go.
        await send([png("b.png")]);
        await pass(1000);
        await arrive();
        expect(control.getOutputs().field).toBe("Von anderen");
        expect(rows()).toBe(0);
        await blurEditor();
        expect(held()).toBe("Von anderen");
        expect(beside()).toEqual(interrupted("a.png", "b.png"));
    });

    it("leaves the text alone that is there again once the changes are discarded", async () => {
        setUp();
        keep(RECORD_A, "Hallo");
        const form = await Form.open({ recordId: RECORD_A });
        await focusEditor();
        form.type(" Welt");
        await send([png("a.png")], form.rootOf());

        await form.goTo(RECORD_A);
        await arrive();
        expect(form.values.get("description")).toBe("Hallo");
        await blurEditor();
        expect(form.held()).toBe("Hallo");
        expect(rows()).toBe(0);
        await form.close();
    });

    it("comes into the text where the form only repeats it, and what somebody writes makes no other of it", async () => {
        setUp();
        const control = await start(FORM);
        await send([png("a.png")]);
        act(() => {
            editor().dispatch({ changes: { from: 5, insert: " Welt" }, userEvent: "input.type" });
        });
        await host(control, FORM);
        await host(control, { ...FORM, value: "Hallo Welt" });
        await host(control, { ...FORM, value: "Hallo Welt", disabled: true });
        await host(control, { ...FORM, value: "Hallo Welt" });
        await arrive();

        expect(control.getOutputs().field).toContain(imageId(1));
        expect(control.getOutputs().field).toContain("Welt");
        expect(rows()).toBe(1);
    });

    it("comes into the text, too, where the column writes the same one in another way", async () => {
        setUp();
        const text = "Hallo\r\n<Welt>";
        const control = await start({ ...FORM, value: text });
        await send([png("a.png")]);
        await host(control, { ...FORM, value: text, disabled: true });
        await host(control, { ...FORM, value: text });
        await arrive();

        expect(control.getOutputs().field).toContain(imageId(1));
        expect(beside()).toEqual([]);
    });

    it("does not come into a field that was locked or hidden meanwhile", async () => {
        setUp();
        const control = await start(FORM);
        await send([png("a.png")]);
        await host(control, { ...FORM, disabled: true });
        await arrive();
        expect(held()).toBe("Hallo");
        expect(beside()).toEqual([resourceValue("Editor_ImageLocked").replace("{0}", "a.png")]);
        expect(rows()).toBe(0);

        await host(control, FORM);
        await send([png("b.png")]);
        await host(control, { ...FORM, readable: false });
        await arrive();
        expect(rows()).toBe(0);
        await host(control, FORM);
        await pass(1000);
        expect(held()).toBe("Hallo");
        expect(control.getOutputs().field).toBe("Hallo");
        expect(beside()).toEqual(interrupted("b.png"));
    });

    it("has what became of it said on one record only", async () => {
        setUp();
        const control = await start(FORM);
        await send([png("a.png")]);
        await host(control, { ...FORM, value: "Von anderen" });
        await arrive();
        expect(beside()).toEqual(interrupted("a.png"));

        await host(control, { recordId: RECORD_B, value: "Anderer Vorgang" });
        await pass(LONG);
        expect(held()).toBe("Anderer Vorgang");
        expect(beside()).toEqual([]);
    });

    it("holds nothing up on the next record, where it was never found out what an id meant", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        form.type("Neu");
        stage.hostTable.answers = "never";
        await form.save(RECORD_A);
        await form.goTo(RECORD_B);
        await blurEditor();
        await add("a.png", form.rootOf());

        expect(form.held()).toContain(imageId(1));
        expect(parents()).toEqual([RECORD_B]);
        await form.close();
    });

    it("is given up when the control is, before the page takes the field away", async () => {
        setUp();
        const control = await start(FORM);
        await send([png("a.png"), png("b.png")]);
        control.destroy();
        await arrive();

        expect(created()).toHaveLength(1);
        expect(rows()).toBe(0);
        expect(control.getOutputs().field).toBe("Hallo");
    });

    it("is given up with the field", async () => {
        setUp();
        const form = await Form.open({ recordId: null });
        form.type("Neu");
        await send([png("a.png"), png("b.png")], form.rootOf());
        const { reported } = form;
        await form.close();
        await arrive();

        expect(form.reported).toBe(reported);
        expect(created()).toHaveLength(1);
        expect(rows()).toBe(0);
    });
});

describe("an image that comes back from the column in words", () => {
    const words = (name: string, number: number): string => `[Bild: ${name} (${imageId(number)})]`;
    const stored = (recordId = RECORD_A): string | undefined =>
        stage.fields.versionOf({ ...FIELD, recordId })?.markdown ?? undefined;
    /** The table of the formatting takes a second for the next answer about a field. */
    const readSlowly = (): unknown =>
        stage.on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");

    it.each([
        ["with somebody in the text", () => focusEditor()],
        ["with nobody in the text", () => blurEditor()],
    ])("is an image again after a save, where the form repeats what it saved for a moment, %s", async (_who, where) => {
        setUp();
        keep(RECORD_A, "Hallo");
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" vorher");
        await settle();
        await where();
        await send([png("a.png")], form.rootOf());
        const finish = form.startSaving();
        stage.files.release();
        await until(() => form.held().includes(imageId(1)));
        await settle();
        const { reported } = form;

        await finish("for a moment");
        await pass(LONG);
        expect(form.held()).toContain(reference("a.png", 1));
        expect(form.held()).not.toContain("Bild:");
        expect(form.values.get("description")).toContain(words("a.png", 1));
        // Nothing of this is a change anybody made.
        expect(form.reported).toBe(reported);
        await form.save();
        await pass(LONG);
        expect(stored()).toContain(reference("a.png", 1));
        await form.close();
    });

    it("is one again where somebody else moved it", async () => {
        setUp();
        const control = await start(FORM);
        await add("a.png");
        await blurEditor();

        await host(control, { ...FORM, value: `Neu: ${words("a.png", 1)}, danach Hallo` });
        await pass(LONG);
        expect(held()).toBe(`Neu: ${reference("a.png", 1)}, danach Hallo`);
        expect(pictures()).toHaveLength(1);
        expect(control.getOutputs().field).toBe(`Neu: ${words("a.png", 1)}, danach Hallo`);
        expect(stage.files.calls.filter(({ name }) => name === "deleteRecord")).toEqual([]);
    });

    it("is one, too, where it was in the formatting that was stored and the column changed since", async () => {
        setUp();
        keep(RECORD_A, "Vor nach");
        const first = await Form.open({ recordId: RECORD_A });
        first.type(" ");
        await add("a.png", first.rootOf());
        await first.save();
        await pass(LONG);
        await first.close();
        expect(stored()).toContain(reference("a.png", 1));

        keep(RECORD_A, `Vor nach ${words("a.png", 1)} und ${words("a.png", 1)}`);
        const form = await Form.open({ recordId: RECORD_A });
        await pass(LONG);
        expect(form.held()).toBe(`Vor nach ${reference("a.png", 1)} und ${reference("a.png", 1)}`);
        // Nobody has to touch the field for that.
        expect(stored()).toBe(form.held());
        await form.close();
    });

    it("is one again where somebody else took it out and put it back, though nobody added it here", async () => {
        setUp();
        keep(RECORD_A, "Vor nach");
        const first = await Form.open({ recordId: RECORD_A });
        first.type(" ");
        await add("a.png", first.rootOf());
        await first.save();
        await pass(LONG);
        await first.close();

        const value = stage.fields.columnOf(RECORD_A) ?? "";
        const control = await start({ recordId: RECORD_A, value });
        expect(held()).toBe(`Vor nach ${reference("a.png", 1)}`);
        await host(control, { recordId: RECORD_A, value: "Vor nach" });
        await pass(LONG);
        expect(held()).toBe("Vor nach");
        await host(control, { recordId: RECORD_A, value });
        await pass(LONG);
        expect(held()).toBe(`Vor nach ${reference("a.png", 1)}`);
    });

    it("stays words where it is none of this field", async () => {
        setUp();
        const control = await start(FORM);
        await add("a.png");
        await blurEditor();
        const text = `${words("x.png", 9)} ${words("a.png", 1)}`;
        await host(control, { ...FORM, value: text });
        await pass(LONG);
        expect(held()).toBe(`\\${words("x.png", 9).slice(0, -1)}\\] ${reference("a.png", 1)}`);
        expect(control.getOutputs().field).toBe(text);
    });

    it("stays words on another record", async () => {
        setUp();
        keep(RECORD_A, "Hallo");
        keep(RECORD_B, `Kopie ${words("a.png", 1)}`);
        const form = await Form.open({ recordId: RECORD_A });
        await add("a.png", form.rootOf());
        await form.save();
        await pass(LONG);
        await form.goTo(RECORD_B);
        await pass(LONG);
        expect(form.held()).toContain("Kopie ");
        expect(form.held()).not.toContain("ayonto-image");
        await form.close();
    });

    it("stays words where the text of a new record is taken along to the next one", async () => {
        setUp();
        keep(RECORD_B, "Anderer Vorgang");
        const form = await Form.open({ recordId: null });
        await focusEditor();
        await add("a.png", form.rootOf());
        readSlowly();
        await form.goTo(RECORD_B);
        // Whoever types on in the text that is still there makes it the text of the other record.
        form.type("!");
        form.type("!");
        await pass(LONG);
        await blurEditor();
        await pass(LONG);
        expect(form.values.get("description")).toBe(`${words("a.png", 1)}!!`);
        expect(form.held()).not.toContain("ayonto-image");
        expect(parents()).toEqual([undefined]);
        await form.close();
    });
});

describe("a field somebody only reads", () => {
    const COLUMN_TEXT = `Vor Ort: [Bild: a.png (${imageId(7)})]`;
    const LOCKED: HostOptions = { recordId: RECORD_A, value: COLUMN_TEXT, disabled: true };

    beforeEach(() => {
        setUp();
        stage.fields.putVersion(FIELD, `Vor Ort: ${reference("a.png", 7)}`, COLUMN_TEXT);
    });

    it("shows its images while it is locked, and takes none", async () => {
        await start(LOCKED);

        expect(pictures()).toHaveLength(1);
        expect(imageButton()?.disabled ?? true).toBe(true);
        give("paste", [png()]);
        give("drop", [png()]);
        await pass(1000);
        expect(rows()).toBe(0);
        expect(held()).toBe(`Vor Ort: ${reference("a.png", 7)}`);
    });

    it("shows them while nobody writes in it, and beside a caret", async () => {
        await start({ ...LOCKED, disabled: false });
        expect(pictures()).toHaveLength(1);
        await focusEditor();
        expect(pictures()).toHaveLength(1);
        await blurEditor();
        expect(pictures()).toHaveLength(1);
    });
});

describe("what is said about an image", () => {
    it("is in the words of the field, with the name of the file and what can be done", async () => {
        setUp();
        await start(FORM);
        stage.files.rights.delete("create");
        choose([png("Besuch.png")]);
        const refusal = resourceValue("Editor_ImageNoRights");
        await until(() => beside().includes(refusal));

        expect(beside()).toEqual([refusal]);
        expect(held()).toBe("Hallo");
    });

    it("is said where the platform keeps the row and not the image, and no text refers to the empty row", async () => {
        setUp();
        await start(FORM);
        stage.files.losesImages = true;
        choose([png("Besuch.png")]);
        await until(() => stage.files.calls.some(({ name }) => name === "retrieveRecord"));
        expect(held()).toBe("Hallo");
        // It is looked at twice, some time apart.
        await pass(LONG);
        await until(() => beside().includes(resourceValue("Editor_ImageFailed").replace("{0}", "Besuch.png")));
        await settle();

        expect(held()).toBe("Hallo");
        expect(rows()).toBe(0);
    });

    it("is said without a connection too, and nothing is lost of the text", async () => {
        setUp();
        const control = await start(FORM);
        stage.files.isOffline = true;
        await host(control, { ...FORM, offline: true });
        expect(imageButton()).not.toBeNull();
        choose([png("Besuch.png")]);
        await until(() => beside().includes(resourceValue("Editor_ImageUnreachable").replace("{0}", "Besuch.png")));

        expect(held()).toBe("Hallo");
    });

    it("carries nothing of the text and no address", async () => {
        setUp();
        const said = [jest.spyOn(console, "error"), jest.spyOn(console, "warn"), jest.spyOn(console, "log")];
        await start({ ...FORM, value: "Vertraulich" });
        stage.files.nextError = 0x80040216;
        choose([png("Besuch.png")]);
        await until(() => beside().length === 1);
        await settle();

        expect(JSON.stringify(stage.files.calls)).not.toContain("Vertraulich");
        expect(beside().join()).not.toMatch(/https?:|Vertraulich/);
        said.forEach((log) => {
            expect(log).not.toHaveBeenCalled();
        });
    });
});
