/**
 * A form for the control: a host that draws it, and behind that host a tool
 * table that answers as the plug-in does.
 *
 * Every test has a page of its own. Nothing waits for the system's clock: the
 * answers of the table come when a step is over, and time passes when a test
 * says so.
 */
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { forceParsing } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

import type { IInputs } from "../../MentionControl/generated/ManifestTypes";
import { AyontoMentionControl } from "../../MentionControl/index";
import type { ConnectedFieldProps } from "../../src/components/ConnectedField";
import type { MentionPerson } from "../../src/domain/mentionTypes";
import { ANSWER_LIMIT, LOOKUP_DELAY } from "../../src/editor/mentions/lookup";
import { FakeRichTextFiles } from "../../src/services/images/fake/fakeRichTextFiles";
import { IMAGE_TABLE } from "../../src/services/images/table";
import { COLUMN, TEXT_TABLE } from "../../src/services/text/contract";
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import type { FakeAnswerSource, FakeTextWebApi } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextRow, TextWebApi } from "../../src/services/text/webApi";
import type { ImageWebApi } from "../../src/services/images/richTextFiles";
import { resourceValue } from "../support/resources";
import { DANA, KIM, SETTINGS_ENABLED, USER, bench } from "../text/support/harness";
import type { Bench } from "../text/support/harness";

/** The column of the field, where a form has one. */
const FIELD_COLUMN = "description";

/** Invented records. */
export const RECORD_A = "aaaaaaaa-1111-2222-3333-444444444444";
export const RECORD_B = "bbbbbbbb-5555-6666-7777-888888888888";

export interface HostOptions {
    readonly value?: string | null;
    readonly disabled?: boolean;
    readonly editable?: boolean;
    readonly maxLength?: number;
    readonly label?: string;
    readonly recordId?: string | null;
    readonly recordTable?: string | null;
    /** Logical name of the bound column, as the field metadata reports it. */
    readonly logicalName?: string | null;
    /** Omits the field metadata entirely, as a host may do. */
    readonly withoutAttributes?: boolean;
    /** The host reports the client as offline. */
    readonly offline?: boolean;
    /** The host reports no network. */
    readonly networkAvailable?: boolean;
    /** The host does not implement the two questions about the connection. */
    readonly withoutConnectionAnswers?: boolean;
    /** The host says the bound column may not be read. */
    readonly readable?: boolean;
    /** The rows the maker configured; left out, the form has no such property. */
    readonly minRows?: number | null;
    /** The platform's Fluent theme, as a host with modern theming reports it. */
    readonly designTheme?: Record<string, string>;
    readonly isDarkTheme?: boolean;
    /** What the host has for a Web API; the tool table of the stage when left out. */
    readonly webAPI?: unknown;
    /** What the host has for a navigation; the one of the stage when left out. */
    readonly navigation?: unknown;
}

/** A reading of the bound column, as it came in. */
interface HostRead {
    readonly table: string;
    readonly id: string;
    readonly options: string | undefined;
    /** The time of the clock. */
    readonly at: number;
}

/** The table the records of the forms are in. Every save makes another version of a record. */
export class HostTable {
    readonly reads: HostRead[] = [];
    /** What becomes of a reading. */
    answers: "at once" | "late" | "never" | "with an error" | "with an exception" = "at once";
    /** Whether an answer names the version of the record. */
    namesVersions = true;
    private readonly rows = new Map<string, { readonly columns: Record<string, string | null>; readonly version: number }>();

    /** Saves columns of a record. An empty text is stored as none, as the platform does. */
    save(id: string, columns: Readonly<Record<string, string>>): void {
        const row = this.rows.get(id);
        const stored = Object.fromEntries(Object.entries(columns).map(([name, text]) => [name, text === "" ? null : text]));
        this.rows.set(id, { columns: { ...row?.columns, ...stored }, version: (row?.version ?? 0) + 1 });
    }

    retrieve(table: string, id: string, options: string | undefined): Promise<TextRow> {
        this.reads.push({ table, id, options, at: stage.on.clock.now() });
        if (this.answers === "with an exception") {
            throw new Error("not supported");
        }
        return this.answer(table, id, options);
    }

    private async answer(table: string, id: string, options: string | undefined): Promise<TextRow> {
        const { clock } = stage.on;
        // The answer is what the table held when it was asked.
        const row = this.rows.get(id);
        const { answers, namesVersions } = this;
        if (answers === "never") {
            await new Promise(() => undefined);
        }
        if (answers === "late") {
            await new Promise<void>((resolve) => {
                clock.setTimeout(resolve, 200);
            });
        }
        if (answers === "with an error" || row === undefined || table !== "account") {
            throw new Error("no such record");
        }
        const wanted = /^\?\$select=(\w+)$/.exec(options ?? "")?.[1] ?? "";
        return {
            [wanted]: row.columns[wanted] ?? null,
            accountid: id,
            ...(namesVersions ? { "@odata.etag": `W/"${row.version.toString()}"` } : {}),
        };
    }
}

/** The users of the environment, as the Web API finds them. */
export class UserTable {
    /** Whoever can be found. */
    readonly people: MentionPerson[] = [DANA, KIM];
    /** What was asked for, as it came in: the table and the query. */
    readonly lookups: { readonly table: string; readonly options: string }[] = [];
    /** What becomes of a question. */
    answers: "at once" | "never" | "with an error" | "with an exception" = "at once";

    retrieveMultiple(table: string, options = ""): Promise<{ entities: TextRow[]; nextLink: string }> {
        this.lookups.push({ table, options });
        if (this.answers === "with an exception") {
            throw new Error("not supported");
        }
        if (this.answers === "never") {
            return new Promise(() => undefined);
        }
        if (this.answers === "with an error" || table !== "systemuser") {
            return Promise.reject(new Error("https://org.example.com/api failed"));
        }
        const [, literal = ""] = /contains\(fullname,'(.*?)'\)/.exec(options) ?? [];
        const term = decodeURIComponent(literal).toLowerCase();
        const entities = this.people
            .filter(({ name }) => name.toLowerCase().includes(term))
            .map(({ name, userId }) => ({ systemuserid: userId, fullname: name, accessmode: 0 }));
        return Promise.resolve({ entities, nextLink: "" });
    }
}

export interface Stage {
    readonly container: HTMLDivElement;
    readonly on: Bench;
    /** The fields of the column a form with one field has. */
    readonly fields: FakeTextFields;
    /** The fields of any column. */
    readonly fieldsOf: (column: string) => FakeTextFields;
    readonly hostTable: HostTable;
    readonly users: UserTable;
    /** The table of the images. */
    readonly files: FakeRichTextFiles;
    /** The Web API a form hands to its controls: all four tables. */
    readonly webAPI: TextWebApi;
    /** The forms the control had opened, as it asked for them. */
    readonly openedForms: unknown[];
    /** What becomes of opening a form. */
    openForm: "at once" | "with an error" | "with an exception";
    /** How often the control told the framework of a new output. */
    notified: number;
    /** Everything the control asked of the framework beyond its parameters and the Web API. */
    readonly touched: string[];
}

export let stage: Stage;

/** The elements controls are drawn into right now. */
const drawnInto = new Set<HTMLElement>();

/** Takes a control off the page. */
function clear(root: HTMLElement): void {
    act(() => {
        ReactDOM.unmountComponentAtNode(root);
    });
    drawnInto.delete(root);
}

/**
 * Fields of several columns. The fake keeps one text for each record, so every
 * column gets one of its own, and a request goes to the one it names.
 */
function columns(on: Bench): (column: string) => FakeTextFields {
    const known = new Map<string, { readonly fields: FakeTextFields; readonly answers: Map<string, FakeAnswerSource> }>();
    const fieldsOf = (column: string): FakeTextFields => {
        const found = known.get(column);
        if (found !== undefined) {
            return found.fields;
        }
        const answers = new Map<string, FakeAnswerSource>();
        const api = {
            get caller(): string {
                return on.api.caller;
            },
            answerAlways(kind: string, source: FakeAnswerSource): unknown {
                answers.set(kind, source);
                return api;
            },
        };
        const fields = new FakeTextFields(api as unknown as FakeTextWebApi, on.clock);
        known.set(column, { fields, answers });
        return fields;
    };
    for (const kind of ["field.read", "draft.save", "draft.commit", "draft.bind", "mention.register"] as const) {
        on.api.answerAlways(kind, (request) => {
            const column = String(request.row[COLUMN.sourceField]);
            fieldsOf(column);
            const source = known.get(column)?.answers.get(kind);
            if (source === undefined) {
                throw new Error(`no answer for ${kind}`);
            }
            return typeof source === "function" ? source(request) : source;
        });
    }
    return fieldsOf;
}

/** A timer that runs on the clock of the stage. */
class StageTimer {
    constructor(readonly handle: unknown) {}
}

/**
 * Has the picker of people wait by the clock of the stage. It is the one part of
 * the field that takes the timers of the browser, and is known by how long it
 * waits. Every other timer is left alone.
 */
function putPickerOnTheClock({ clock }: Bench): void {
    const start = globalThis.setTimeout.bind(globalThis);
    const stop = globalThis.clearTimeout.bind(globalThis);
    jest.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, delay?: number) =>
        delay === LOOKUP_DELAY || delay === ANSWER_LIMIT
            ? new StageTimer(clock.setTimeout(callback, delay))
            : start(callback, delay)) as unknown as typeof setTimeout);
    jest.spyOn(globalThis, "clearTimeout").mockImplementation((handle: unknown) => {
        if (handle instanceof StageTimer) {
            clock.clearTimeout(handle.handle);
        } else {
            stop(handle as number);
        }
    });
}

/** Sets up a form before each test, and takes it down after it. */
export function useControlStage(): void {
    beforeEach(() => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fieldsOf = columns(on);
        const hostTable = new HostTable();
        const users = new UserTable();
        const files = new FakeRichTextFiles();
        putPickerOnTheClock(on);
        const webAPI: TextWebApi & ImageWebApi = {
            createRecord: (table, row) => (table === IMAGE_TABLE ? files : on.api).createRecord(table, row),
            deleteRecord: (table, id) => (table === IMAGE_TABLE ? files : on.api).deleteRecord(table, id),
            // The control changes a row of nothing but an image.
            updateRecord: (table, id, row) => files.updateRecord(table, id, row),
            retrieveRecord: (table, id, options) =>
                table === IMAGE_TABLE
                    ? (files.retrieveRecord(table, id, options) as Promise<never>)
                    : table === TEXT_TABLE
                      ? on.api.retrieveRecord(table, id, options)
                      : hostTable.retrieve(table, id, options),
            retrieveMultipleRecords: (table, options, size) =>
                table === IMAGE_TABLE ? files.retrieveMultipleRecords(table, options, size) : users.retrieveMultiple(table, options),
        };
        stage = { container, on, fields: fieldsOf(FIELD_COLUMN), fieldsOf, hostTable, users, files, webAPI, openedForms: [], openForm: "at once", notified: 0, touched: [] };
    });

    afterEach(() => {
        [...drawnInto].forEach(clear);
        stage.container.remove();
        jest.restoreAllMocks();
        // Nothing was asked of the table that a test has no answer for.
        expect(stage.on.api.unanswered).toEqual([]);
    });
}

/** Opens a form, the way the platform does. */
function openForm(options: unknown): Promise<unknown> {
    stage.openedForms.push(options);
    if (stage.openForm === "with an exception") {
        throw new Error("https://org.example.com/main.aspx failed");
    }
    return stage.openForm === "with an error"
        ? Promise.reject(new Error("https://org.example.com/main.aspx failed"))
        : Promise.resolve({ savedEntityReference: [] });
}

/**
 * A part of the framework the control has no business with: it writes down
 * every use, but for what the control may ask for.
 */
function untouchable(name: string, allowed: Readonly<Record<string, unknown>> = {}): unknown {
    return new Proxy(
        {},
        {
            get: (_target, property) => {
                if (typeof property === "string" && property in allowed) {
                    return allowed[property];
                }
                stage.touched.push(`${name}.${String(property)}`);
                // Answers like a host would, so that a use shows as what it is: written down, and found.
                return (): Promise<unknown> => Promise.resolve({ entities: [], nextLink: "" });
            },
        },
    );
}

/** A host context. Every value is fictional. */
export function makeContext(options: HostOptions = {}): ComponentFramework.Context<IInputs> {
    const context = {
        parameters: {
            field: {
                raw: options.value === undefined ? "" : options.value,
                attributes:
                    options.withoutAttributes === true
                        ? undefined
                        : {
                              MaxLength: options.maxLength,
                              LogicalName: options.logicalName === undefined ? "description" : options.logicalName,
                          },
                security:
                    options.editable === undefined && options.readable === undefined
                        ? undefined
                        : { editable: options.editable ?? true, readable: options.readable ?? true, secured: false },
            },
            recordId: { raw: options.recordId === undefined ? "" : options.recordId },
            recordTable: { raw: options.recordTable === undefined ? "account" : options.recordTable },
            ...(options.minRows === undefined ? {} : { minRows: { raw: options.minRows } }),
        },
        mode: { isControlDisabled: options.disabled ?? false, label: options.label ?? "Comment" },
        client:
            options.withoutConnectionAnswers === true
                ? { disableScroll: false, getClient: () => "Web", getFormFactor: () => 1 }
                : {
                      disableScroll: false,
                      getClient: () => "Web",
                      getFormFactor: () => 1,
                      isOffline: () => options.offline === true,
                      isNetworkAvailable: () => options.networkAvailable !== false,
                  },
        resources: { getString: (id: string) => resourceValue(id) },
        formatting: { formatInteger: (value: number) => value.toString() },
        webAPI: "webAPI" in options ? options.webAPI : stage.webAPI,
        userSettings: { userId: `{${USER.toUpperCase()}}` },
        navigation: "navigation" in options ? options.navigation : untouchable("navigation", { openForm }),
        utils: untouchable("utils"),
        device: untouchable("device"),
        fluentDesignLanguage:
            options.designTheme === undefined && options.isDarkTheme === undefined
                ? undefined
                : { tokenTheme: options.designTheme, isDarkTheme: options.isDarkTheme },
    };
    // A form configured with 1.x still hands its companion column over. Asking for it is written down.
    Object.defineProperty(context.parameters, "mentionMetadata", {
        enumerable: true,
        get: () => {
            stage.touched.push("parameters.mentionMetadata");
            return { raw: "Daten aus 1.x" };
        },
    });
    return context as unknown as ComponentFramework.Context<IInputs>;
}

/** A control on the page of the stage. The framework makes one without handing it anything. */
export function newControl(): AyontoMentionControl {
    const { clock, page, newId } = stage.on;
    return new AyontoMentionControl({ scheduler: clock, page, newId });
}

function notified(): void {
    stage.notified += 1;
}

/** Draws a control with what the host holds, and leaves whatever that sets off where it is. */
export function draw(control: AyontoMentionControl, options: HostOptions, into: HTMLElement = stage.container): void {
    drawnInto.add(into);
    act(() => {
        ReactDOM.render(control.updateView(makeContext(options)), into);
    });
}

/** Puts a control on the form, which reads its field. The answers have not come yet. */
export function begin(options: HostOptions = {}, into: HTMLElement = stage.container): AyontoMentionControl {
    const control = newControl();
    control.init(makeContext(options), notified);
    draw(control, options, into);
    return control;
}

/** Lets everything that is on its way arrive. No time passes. */
export async function settle(): Promise<void> {
    await act(async () => {
        await stage.on.clock.settle();
    });
}

/** Lets time pass, and everything that falls due in it happen. */
export async function pass(milliseconds: number): Promise<void> {
    await act(async () => {
        await stage.on.clock.advance(milliseconds);
    });
}

/** What the record of a form holds in the table: the text of its bound column. */
function keepRecord({ recordId, value }: HostOptions): void {
    if (recordId !== undefined && recordId !== null && recordId !== "") {
        stage.fields.save(recordId, value ?? "");
        stage.hostTable.save(recordId, { [FIELD_COLUMN]: value ?? "" });
    }
}

/** What a form is opened with. */
export interface FormOptions {
    /** Null for a record that is new. */
    readonly recordId: string | null;
    /** The columns with a field on the form; the usual one when left out. A column can have two. */
    readonly fields?: readonly string[];
    /** Whether the form draws its fields again after a save. */
    readonly drawsAfterSaving?: boolean;
    /** The line ends the platform gives a text back with. */
    readonly lineEnds?: "\n" | "\r\n";
}

/**
 * A form that does what a form does: it takes what a control reports, hands it
 * to every field of that column, and stores it when it is saved.
 */
export class Form {
    recordId: string | null;
    /** How often a control reported that it has something new for its column. */
    reported = 0;
    /** The text of every column, as the form holds it. */
    readonly values = new Map<string, string>();
    private readonly fields: { readonly column: string; readonly control: AyontoMentionControl; readonly root: HTMLElement }[] = [];
    private isOpen = true;

    private constructor(private readonly options: FormOptions) {
        this.recordId = options.recordId;
        const columnsOfFields = options.fields ?? [FIELD_COLUMN];
        for (const column of columnsOfFields) {
            this.values.set(column, (this.recordId === null ? null : stage.fieldsOf(column).columnOf(this.recordId)) ?? "");
        }
        columnsOfFields.forEach((column) => {
            const root = document.createElement("div");
            stage.container.appendChild(root);
            const control = newControl();
            control.init(makeContext(this.contextOf(column)), () => {
                this.reported += 1;
                this.values.set(column, control.getOutputs().field ?? "");
                void this.drawLater();
            });
            this.fields.push({ column, control, root });
        });
    }

    static async open(options: FormOptions): Promise<Form> {
        const form = new Form(options);
        form.draw();
        await settle();
        return form;
    }

    contextOf(column: string): HostOptions {
        return { recordId: this.recordId, value: this.values.get(column) ?? "", logicalName: column };
    }

    draw(): void {
        if (this.isOpen) {
            this.fields.forEach(({ column, control, root }) => {
                draw(control, this.contextOf(column), root);
            });
        }
    }

    /** The framework draws a control after it was told of an output, and not within the call. */
    private async drawLater(): Promise<void> {
        await Promise.resolve();
        this.draw();
    }

    /** Types at the end of a field, as one keystroke's change. */
    type(insert: string, index = 0): void {
        const view = editor(this.fields[index]?.root);
        act(() => {
            view.dispatch({ changes: { from: view.state.doc.length, insert }, userEvent: "input.type" });
        });
    }

    held(index = 0): string {
        return held(this.rootOf(index));
    }

    /** What a field is drawn into. */
    rootOf(index = 0): HTMLElement {
        const field = this.fields[index];
        if (field === undefined) {
            throw new Error(`the form has no field ${index.toString()}`);
        }
        return field.root;
    }

    /** Stores what the form holds. A record that is new gets its id with that. */
    async save(newId?: string): Promise<void> {
        await this.startSaving(newId)();
    }

    /**
     * The same where storing takes its time: what the form holds now is on its
     * way, and is stored once the function that comes back is called. What was
     * typed until then is not in it. A form that repeats what it stored draws
     * its fields with that before it draws them with what it holds.
     */
    startSaving(newId?: string): (repeats?: "not" | "at once" | "for a moment") => Promise<void> {
        const recordId = this.recordId ?? newId ?? null;
        const { options } = this;
        if (recordId === null) {
            throw new Error("a new record needs an id to be saved under");
        }
        const sent = [...this.values].map(([column, text]) => ({
            column,
            text,
            saved: text.replace(/\n/g, options.lineEnds ?? "\n"),
        }));
        return async (repeats = "not") => {
            this.recordId = recordId;
            const held = new Map(this.values);
            for (const { column, text, saved } of sent) {
                stage.fieldsOf(column).save(recordId, saved);
                if (held.get(column) === text) {
                    held.set(column, saved);
                }
                this.values.set(column, saved);
            }
            stage.hostTable.save(recordId, Object.fromEntries(this.values));
            if (repeats !== "not") {
                this.draw();
            }
            if (repeats === "for a moment") {
                await settle();
            }
            held.forEach((text, column) => this.values.set(column, text));
            if (options.drawsAfterSaving !== false) {
                this.draw();
            }
            await settle();
        };
    }

    /**
     * Saves a record that is new, and goes on to the next new one with the same
     * controls. They are never told the id the record was saved under.
     *
     * @param opensWith What the form puts into every new record.
     */
    async saveAndNew(newId: string, opensWith = ""): Promise<void> {
        for (const [column, text] of this.values) {
            stage.fieldsOf(column).save(newId, text);
            this.values.set(column, opensWith);
        }
        this.draw();
        await settle();
    }

    /**
     * Goes on to another record without saving, and keeps its controls for that.
     *
     * @param between What happens while the form names the other record already and still shows the text of this one.
     */
    async goTo(recordId: string, between?: () => Promise<void>): Promise<void> {
        this.recordId = recordId;
        if (between !== undefined) {
            this.draw();
            await between();
        }
        for (const column of this.values.keys()) {
            this.values.set(column, stage.fieldsOf(column).columnOf(recordId) ?? "");
        }
        this.draw();
        await settle();
    }

    async close(): Promise<void> {
        this.isOpen = false;
        this.fields.forEach(({ control, root }) => {
            control.destroy();
            clear(root);
            root.remove();
        });
        await settle();
    }
}

/** Puts a control on the form of a record that holds the text, and has its field read. */
export async function start(options: HostOptions = {}, into: HTMLElement = stage.container): Promise<AyontoMentionControl> {
    keepRecord(options);
    const control = begin(options, into);
    await settle();
    return control;
}

/** What the host does after an update: it draws the control again with what it holds now, and so does the record. */
export async function host(control: AyontoMentionControl, options: HostOptions): Promise<void> {
    keepRecord(options);
    draw(control, options);
    await settle();
}

export function editor(root: HTMLElement = stage.container): EditorView {
    const dom = root.querySelector<HTMLElement>(".cm-editor");
    const view = dom === null ? null : EditorView.findFromDOM(dom);
    if (view === null) {
        throw new Error("no editor is mounted");
    }
    forceParsing(view, view.state.doc.length, 600_000);
    return view;
}

/** The document the editor holds: Markdown, or the text of a field without formatting. */
export function held(root: HTMLElement = stage.container): string {
    return editor(root).state.doc.toString();
}

/** Types into the editor, at the end unless told otherwise, as one keystroke's change. */
export function type(insert: string, from: number = editor().state.doc.length, to: number = from): void {
    act(() => {
        editor().dispatch({ changes: { from, to, insert }, userEvent: "input.type" });
    });
}

/** Replaces the whole text, as selecting all and typing does. */
export function retype(text: string): void {
    type(text, 0, editor().state.doc.length);
}

/** Types where the caret is, one character at a time and as the keyboard does it. The caret goes along. */
export function write(text: string, root?: HTMLElement): void {
    for (const character of text) {
        act(() => {
            const view = editor(root);
            view.dispatch(view.state.replaceSelection(character), { userEvent: "input.type" });
        });
    }
}

/** Puts the caret somewhere; at the end when left out. */
export function caret(position?: number, root?: HTMLElement): void {
    act(() => {
        const view = editor(root);
        view.dispatch({ selection: { anchor: position ?? view.state.doc.length } });
    });
}

/** Presses a key in the text. */
export function key(name: string, root?: HTMLElement): void {
    act(() => {
        editor(root).contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    });
}

/** The names of whoever is offered under the "@". */
export function offered(root: HTMLElement = stage.container): string[] {
    return [...root.querySelectorAll('[role="option"] .cm-ay-person-name')].map((name) => name.textContent ?? "");
}

/** Types "@" and the beginning of a name where the caret is, and has people looked up for it. */
export async function lookUp(name: string, root?: HTMLElement): Promise<void> {
    write(`@${name}`, root);
    await pass(LOOKUP_DELAY);
}

/** Mentions somebody where the caret is, the way a person does it with the keyboard. */
export async function mention(name: string, root?: HTMLElement): Promise<void> {
    await lookUp(name, root);
    key("Enter", root);
}

export async function focusEditor(): Promise<void> {
    await act(async () => {
        const view = editor();
        view.focus();
        view.dispatch({});
        await Promise.resolve();
        await Promise.resolve();
    });
}

export async function blurEditor(): Promise<void> {
    await act(async () => {
        editor().contentDOM.blur();
        await Promise.resolve();
        await Promise.resolve();
    });
}

/** The props the adapter hands to the field, without rendering them. */
export function fieldProps(control: AyontoMentionControl, options: HostOptions): ConnectedFieldProps {
    return control.updateView(makeContext(options)).props as ConnectedFieldProps;
}

/** What the field says about itself as a whole, in order. */
export function fieldNotices(): string[] {
    return [...(stage.container.querySelector('[role="status"]')?.children ?? [])].map((notice) => notice.textContent ?? "");
}

/** The buttons above the text: in use, there but out of use, or not there. */
export function formattingBar(): "in use" | "out of use" | "none" {
    const buttons = [...stage.container.querySelectorAll('[role="toolbar"] button')];
    if (buttons.length === 0) {
        return "none";
    }
    return buttons.every((button) => button.hasAttribute("disabled")) ? "out of use" : "in use";
}
