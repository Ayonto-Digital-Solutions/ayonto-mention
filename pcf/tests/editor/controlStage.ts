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
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import { resourceValue } from "../support/resources";
import { SETTINGS_ENABLED, USER, bench } from "../text/support/harness";
import type { Bench } from "../text/support/harness";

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
}

export interface Stage {
    readonly container: HTMLDivElement;
    readonly on: Bench;
    readonly fields: FakeTextFields;
    /** How often the control told the framework of a new output. */
    notified: number;
    /** Everything the control asked of the framework beyond its parameters and the Web API. */
    readonly touched: string[];
}

export let stage: Stage;

/** Sets up a form before each test, and takes it down after it. */
export function useControlStage(): void {
    beforeEach(() => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        stage = { container, on, fields: new FakeTextFields(on.api, on.clock), notified: 0, touched: [] };
    });

    afterEach(() => {
        act(() => {
            ReactDOM.unmountComponentAtNode(stage.container);
        });
        stage.container.remove();
        jest.restoreAllMocks();
        // Nothing was asked of the table that a test has no answer for.
        expect(stage.on.api.unanswered).toEqual([]);
    });
}

/** A part of the framework the control has no business with: it writes down every use. */
function untouchable(name: string): unknown {
    return new Proxy(
        {},
        {
            get: (_target, property) => {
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
        webAPI: "webAPI" in options ? options.webAPI : stage.on.api,
        userSettings: { userId: `{${USER.toUpperCase()}}` },
        navigation: untouchable("navigation"),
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

/** The switch between the modes: in use, there but out of use, or not there. */
export function modeSwitch(): "in use" | "out of use" | "none" {
    const tabs = [...stage.container.querySelectorAll('[role="tab"]')];
    if (tabs.length === 0) {
        return "none";
    }
    return tabs.every((tab) => tab.hasAttribute("disabled")) ? "out of use" : "in use";
}
