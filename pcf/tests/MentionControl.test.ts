import * as fs from "node:fs";
import * as path from "node:path";

import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { undo } from "@codemirror/commands";
import { forceParsing } from "@codemirror/language";
import { EditorView } from "@codemirror/view";

import { AyontoMentionControl } from "../MentionControl/index";
import type { IInputs } from "../MentionControl/generated/ManifestTypes";
import type { MarkdownFieldProps } from "../src/components/MarkdownField";
import * as outsideChanges from "../src/domain/outsideChanges";
import { MAX_TEXT_LENGTH, canonicalPlainText, readMarkdown } from "../src/domain/plainText";
import type { MentionRecordContext } from "../src/domain/recordContext";
import { withoutKeyborgNoise } from "./editor/support";
import { readResources, resourceValue } from "./support/resources";

withoutKeyborgNoise();

const RECORD_A = "aaaaaaaa-1111-2222-3333-444444444444";
const RECORD_B = "bbbbbbbb-5555-6666-7777-888888888888";

interface HostOptions {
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
}

/** Everything the control asked of the framework beyond its own parameters. */
let touched: string[];

/** A part of the framework the control has no business with: it writes down every use. */
function untouchable(name: string): unknown {
    return new Proxy(
        {},
        {
            get: (_target, property) => {
                touched.push(`${name}.${String(property)}`);
                // Answers like a host would, so that a use shows as what it is: written down, and found.
                return (): Promise<unknown> => Promise.resolve({ entities: [], nextLink: "" });
            },
        },
    );
}

/** A host context. Every value is fictional. */
function makeContext(options: HostOptions = {}): ComponentFramework.Context<IInputs> {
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
        webAPI: untouchable("webAPI"),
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
            touched.push("parameters.mentionMetadata");
            return { raw: "Daten aus 1.x" };
        },
    });
    return context as unknown as ComponentFramework.Context<IInputs>;
}

let container: HTMLDivElement;
let notifyCount: number;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    notifyCount = 0;
    touched = [];
});

afterEach(() => {
    act(() => {
        ReactDOM.unmountComponentAtNode(container);
    });
    container.remove();
    jest.restoreAllMocks();
});

function render(control: AyontoMentionControl, context: ComponentFramework.Context<IInputs>, into: HTMLElement = container): void {
    act(() => {
        ReactDOM.render(control.updateView(context), into);
    });
}

function start(options: HostOptions = {}, into: HTMLElement = container): AyontoMentionControl {
    const control = new AyontoMentionControl();
    const context = makeContext(options);
    control.init(context, () => {
        notifyCount += 1;
    });
    render(control, context, into);
    return control;
}

/** What the host does after an update: it draws the control again with what it holds now. */
function host(control: AyontoMentionControl, options: HostOptions): void {
    render(control, makeContext(options));
}

function editor(root: HTMLElement = container): EditorView {
    const dom = root.querySelector<HTMLElement>(".cm-editor");
    const view = dom === null ? null : EditorView.findFromDOM(dom);
    if (view === null) {
        throw new Error("no editor is mounted");
    }
    forceParsing(view, view.state.doc.length, 600_000);
    return view;
}

/** The Markdown the editor holds. */
function held(root: HTMLElement = container): string {
    return editor(root).state.doc.toString();
}

/** Types into the editor, at the end unless told otherwise, as one keystroke's change. */
function type(insert: string, from: number = editor().state.doc.length, to: number = from): void {
    act(() => {
        editor().dispatch({ changes: { from, to, insert }, userEvent: "input.type" });
    });
}

/** Replaces the whole text, as selecting all and typing does. */
function retype(text: string): void {
    type(text, 0, editor().state.doc.length);
}

async function focusEditor(): Promise<void> {
    await act(async () => {
        const view = editor();
        view.focus();
        view.dispatch({});
        await Promise.resolve();
        await Promise.resolve();
    });
}

async function blurEditor(): Promise<void> {
    await act(async () => {
        editor().contentDOM.blur();
        await Promise.resolve();
        await Promise.resolve();
    });
}

/** The props the adapter hands to the field, without rendering them. */
function fieldProps(control: AyontoMentionControl, options: HostOptions): MarkdownFieldProps {
    return control.updateView(makeContext(options)).props as MarkdownFieldProps;
}

/**
 * TEST ONLY. Reads the adapter's private record context.
 *
 * `private` is a compile-time notion, so the field is there at runtime. Reaching
 * it through a cast confined to this file keeps the production class API to the
 * four framework lifecycle methods.
 */
function recordContextOf(control: AyontoMentionControl): MentionRecordContext | null {
    return (control as unknown as { recordContext: MentionRecordContext | null }).recordContext;
}

describe("opening a field", () => {
    it("shows the text of the bound column", () => {
        start({ value: "Ein Satz.\r\nNoch einer." });

        expect(held()).toBe("Ein Satz.\nNoch einer.");
        expect(readMarkdown(held()).projection?.text).toBe("Ein Satz.\nNoch einer.");
    });

    it("takes the column's text over the one way an outside change is taken over", () => {
        const taken = jest.spyOn(outsideChanges, "applyOutsideChange");

        start({ value: "Text der Spalte" });

        expect(taken.mock.calls).toEqual([["", "Text der Spalte"]]);
    });

    it("draws Markdown that is typed, by the classes the tests around here look for", () => {
        start({ value: "" });

        type("# Titel\n\n*kursiv* und **fett**\n\n![Bild](bild.png)\n\nEnde");

        for (const drawn of [".cm-ay-heading", ".cm-ay-em", ".cm-ay-strong", ".cm-ay-image"]) {
            expect({ drawn, there: container.querySelector(drawn) !== null }).toEqual({ drawn, there: true });
        }
    });

    it("shows what looks like Markdown in the column as the text it is", () => {
        start({ value: "# kein Titel\n- [x] *keine* Aufgabe und [kein](ziel) Link, ![kein](bild.png) Bild" });

        expect(container.querySelector(".cm-ay-heading, .cm-ay-em, .cm-ay-image, a, input")).toBeNull();
        expect(readMarkdown(held()).projection?.text).toBe("# kein Titel\n- [x] *keine* Aufgabe und [kein](ziel) Link, ![kein](bild.png) Bild");
    });

    it("links an address that stands in the column's text, as Markdown does anywhere, and only one the URL check allows", () => {
        start({ value: "Siehe https://example.com/seite und http://0x7f.0.0.1/admin." });

        const links = [...container.querySelectorAll("a")].map((link) => link.getAttribute("href"));

        // The one the check refuses stays the ordinary text it is in the column.
        expect(links).toEqual(["https://example.com/seite"]);
        expect(container.textContent).toContain("http://0x7f.0.0.1/admin");
    });

    it("treats an empty bound column as an empty field, with the placeholder of the resources", () => {
        const control = start({ value: null });

        expect(held()).toBe("");
        expect(control.getOutputs().field).toBe("");
        expect(container.querySelector(".cm-placeholder")?.textContent).toBe(resourceValue("Editor_Placeholder"));
    });

    it("opens a column whose text is too long for formatting as plain text, and says so with the limit", () => {
        const long = "a".repeat(MAX_TEXT_LENGTH + 1);

        start({ value: long });

        expect(held()).toBe(long);
        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(container.textContent).toContain(resourceValue("Editor_PlainTooLong").replace("{0}", MAX_TEXT_LENGTH.toString()));
    });

    it("returns a React element from updateView", () => {
        const control = new AyontoMentionControl();
        const context = makeContext({ value: "Hallo" });
        control.init(context, () => undefined);

        expect(typeof control.updateView(context).type).not.toBe("string");
        expect(control.updateView(context).props).toMatchObject({ label: "Comment", masked: false, readOnly: false });
    });

    it("never notifies the framework just for rendering", () => {
        const control = start({ value: "Hallo" });

        host(control, { value: "Hallo" });
        host(control, { value: "Hallo" });

        expect(notifyCount).toBe(0);
    });

    it("reports the column's text back exactly as the host holds it until somebody edits", () => {
        // A record is opened, not rewritten: neither its line ends nor a character the editor would write differently.
        const control = start({ value: "eins\r\nzwei <b> &amp;" });

        expect(control.getOutputs()).toEqual({ field: "eins\r\nzwei <b> &amp;" });
        expect(notifyCount).toBe(0);
    });
});

describe("an edit made in the field", () => {
    it("notifies the framework exactly once", () => {
        start({ value: "Hallo" });

        type(" Welt");

        expect(notifyCount).toBe(1);
    });

    it("reports the plain text as the output, not the Markdown", () => {
        const control = start({ value: "" });

        const markdown = "# Titel\n\nEin **fetter** Satz mit [Link](https://example.com/).";

        type(markdown);

        // The rules of the plain text are not this control's: it reports what they give.
        expect(control.getOutputs()).toEqual({ field: readMarkdown(markdown).projection?.text });
        expect(control.getOutputs().field).toBe("TITEL\n\nEin fetter Satz mit Link (https://example.com/).");
    });

    it("tells the host nothing when only the formatting changed", () => {
        const control = start({ value: "fett" });

        type("**", 0);
        type("**");

        expect(held()).toBe("**fett**");
        expect(control.getOutputs().field).toBe("fett");
        // The first of the two changed the text for a moment: "**fett" is no formatting yet.
        expect(notifyCount).toBe(2);
    });

    it("says nothing at all for formatting that leaves the text as it was from the first keystroke", () => {
        const control = start({ value: "a b" });

        // One change, as a paste or a shortcut makes it: both signs at once.
        act(() => {
            editor().dispatch({ changes: [{ from: 0, insert: "*" }, { from: 1, insert: "*" }], userEvent: "input" });
        });

        expect(held()).toBe("*a* b");
        expect(control.getOutputs().field).toBe("a b");
        expect(notifyCount).toBe(0);
    });

    it("brings a column into the one form plain text has with the first change, also when that is formatting alone", () => {
        const control = start({ value: "a <b> c" });
        host(control, { value: "a <b> c" });
        // Opening a record writes nothing.
        expect(notifyCount).toBe(0);
        expect(control.getOutputs().field).toBe("a <b> c");

        const at = held().lastIndexOf("c");
        act(() => {
            editor().dispatch({ changes: [{ from: at, insert: "**" }, { from: at + 1, insert: "**" }], userEvent: "input" });
        });

        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("c");
        expect(control.getOutputs().field).toBe("a ‹b› c");
        expect(notifyCount).toBe(1);

        // From then on formatting is no news.
        act(() => {
            editor().dispatch({ changes: [{ from: 0, insert: "*" }, { from: 1, insert: "*" }], userEvent: "input" });
        });
        expect(notifyCount).toBe(1);
    });

    it("writes the one form plain text has: its own line ends, and no character that could be read as markup", () => {
        const control = start({ value: "" });

        type("eins\nzwei \\<b\\> &amp;");

        expect(control.getOutputs().field).toBe("eins\nzwei ‹b› &");
    });
});

describe("a text that grows past what can be formatted", () => {
    const opening = "[Ticket 4711] 2*3*4 a|b <x> &lt;\r\n    - [x] # _so_\r\n";
    const column = opening + "Wort ".repeat(1960);

    it("reports the column's text and what was typed, without a character of masking", () => {
        const control = start({ value: column });
        const typed = "y [z] *".repeat(60);

        type(typed);

        expect(control.getOutputs().field).toBe(canonicalPlainText(column) + typed);
        expect(held()).toBe(canonicalPlainText(column) + typed);
        expect(notifyCount).toBe(1);
        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(container.textContent).toContain(resourceValue("Editor_DroppedTooLong").replace("{0}", MAX_TEXT_LENGTH.toString()));
    });

    it("reports formatted text without its markup, and gives the formatting back with one step", () => {
        const control = start({ value: "" });
        const markdown = `**fett** und [Link](https://example.com/) ${"wort ".repeat(1980)}`;
        type(markdown);
        const before = control.getOutputs().field;

        type("z".repeat(100));

        expect(control.getOutputs().field).toBe(`${before ?? ""}${"z".repeat(100)}`);
        expect(control.getOutputs().field).not.toContain("**");

        act(() => {
            undo(editor());
        });
        expect(held()).toBe(markdown);
        expect(control.getOutputs().field).toBe(before);
        expect(container.querySelector('[role="tablist"]')).not.toBeNull();
    });

    it("stays plain text when it is shorter again and the host takes it, until the field is loaded anew", () => {
        const control = start({ value: column, recordId: RECORD_A });
        type("y".repeat(200));
        type("", 0, 5000);
        const kept = control.getOutputs().field ?? "";
        expect(kept.length).toBeLessThan(MAX_TEXT_LENGTH);

        host(control, { value: kept, recordId: RECORD_A });
        host(control, { value: kept, recordId: RECORD_A, readable: false });
        host(control, { value: kept, recordId: RECORD_A });
        expect(held()).toBe(kept);
        expect(container.querySelector('[role="tablist"]')).toBeNull();

        host(control, { value: kept, recordId: RECORD_B });
        expect(readMarkdown(held()).projection?.text).toBe(kept);
        expect(container.querySelector('[role="tablist"]')).not.toBeNull();
    });
});

describe("what the host reports while somebody is typing", () => {
    it("does not let a stale host echo revert the local edit", () => {
        const control = start({ value: "Hallo" });
        type(" Welt");

        // The host re-renders with the value from before the edit.
        host(control, { value: "Hallo" });

        expect(held()).toBe("Hallo Welt");
        expect(control.getOutputs().field).toBe("Hallo Welt");
    });

    it("treats the host reporting the local value as an acknowledgement, and keeps the formatting", () => {
        const control = start({ value: "" });
        type("Ein **fetter** Satz");

        host(control, { value: "Ein fetter Satz" });

        expect(held()).toBe("Ein **fetter** Satz");
        expect(container.querySelector(".cm-ay-strong")?.textContent).toBe("fetter");
        expect(notifyCount).toBe(1);
    });

    it("takes the line ends a column gives back for the same text, and keeps the formatting", () => {
        const control = start({ value: "" });
        type("**eins**\n\nzwei");
        expect(control.getOutputs().field).toBe("eins\n\nzwei");

        // Dataverse returns "\r\n" where "\n" was saved.
        host(control, { value: "eins\r\n\r\nzwei" });
        host(control, { value: "eins\r\n\r\nzwei" });

        expect(held()).toBe("**eins**\n\nzwei");
        expect(notifyCount).toBe(1);
    });

    it("accepts a previously used value again once the edit was acknowledged", () => {
        const control = start({ value: "A" });
        retype("B");
        host(control, { value: "B" });

        // No edit outstanding: the host setting "A" again is a real change.
        host(control, { value: "A" });

        expect(held()).toBe("A");
        expect(control.getOutputs().field).toBe("A");
    });

    it("ignores a host report of an earlier output while a newer one is pending", () => {
        const control = start({ value: "A" });
        retype("AB");
        retype("ABC");

        host(control, { value: "AB" });

        expect(held()).toBe("ABC");
        expect(control.getOutputs().field).toBe("ABC");
    });

    it("keeps the edit outstanding after ignoring an earlier output echo", () => {
        const control = start({ value: "A" });
        retype("AB");
        retype("ABC");
        host(control, { value: "AB" });

        // Still the same cycle: the value it started from is an echo too.
        host(control, { value: "A" });

        expect(held()).toBe("ABC");
    });

    it("accepts an earlier output as a genuine host value once the cycle closed", () => {
        const control = start({ value: "A" });
        retype("AB");
        retype("ABC");
        host(control, { value: "ABC" });

        host(control, { value: "AB" });

        expect(held()).toBe("AB");
        expect(control.getOutputs().field).toBe("AB");
    });

    it("acknowledges an output that happens to equal the value the cycle started from", () => {
        const control = start({ value: "A" });
        retype("AB");
        retype("A");

        host(control, { value: "A" });
        // The cycle is closed: a different value now is somebody else's.
        host(control, { value: "X" });

        expect(held()).toBe("X");
    });

    it("closes the cycle on such an acknowledgement: what was typed on the way is no echo any more", () => {
        const control = start({ value: "A" });
        retype("AB");
        retype("A");

        host(control, { value: "A" });
        // Taken for a late echo of the value the cycle started from, the cycle
        // would still be open, and "AB" one of its own outputs.
        host(control, { value: "AB" });

        expect(held()).toBe("AB");
        expect(control.getOutputs().field).toBe("AB");
    });

    it("adopts a genuinely different host value while an edit is outstanding", () => {
        const control = start({ value: "Hallo" });
        type(" Welt");

        host(control, { value: "Von einer Regel gesetzt" });

        expect(held()).toBe("Von einer Regel gesetzt");
        expect(control.getOutputs().field).toBe("Von einer Regel gesetzt");
    });

    it("shows a text somebody else decided as text, whatever formatting the field had", () => {
        const control = start({ value: "" });
        type("**fett**");
        host(control, { value: "fett" });

        host(control, { value: "*neu* von außen" });

        expect(container.querySelector(".cm-ay-strong, .cm-ay-em")).toBeNull();
        expect(readMarkdown(held()).projection?.text).toBe("*neu* von außen");
    });

    it("does not notify the framework for a value the host decided", () => {
        const control = start({ value: "Hallo" });

        host(control, { value: "Anders" });

        expect(notifyCount).toBe(0);
    });

    it("lets a host value wait while the caret is in the text, and takes it when the caret leaves", async () => {
        const control = start({ value: "Hallo" });
        await focusEditor();

        host(control, { value: "Von einer Regel gesetzt" });
        expect(held()).toBe("Hallo");

        await blurEditor();

        expect(held()).toBe("Von einer Regel gesetzt");
        expect(control.getOutputs().field).toBe("Von einer Regel gesetzt");
        expect(notifyCount).toBe(0);
    });

    it("lets a newer edit supersede a host value that was waiting", async () => {
        const control = start({ value: "Hallo" });
        await focusEditor();
        host(control, { value: "Von einer Regel gesetzt" });

        type(" Welt");
        await blurEditor();

        expect(held()).toBe("Hallo Welt");
        expect(control.getOutputs().field).toBe("Hallo Welt");
        expect(notifyCount).toBe(1);
    });

    it("keeps a newer local edit ahead of an older host value", () => {
        const control = start({ value: "A" });
        retype("AB");
        host(control, { value: "Extern" });

        retype("Extern und mehr");
        host(control, { value: "Extern" });

        expect(held()).toBe("Extern und mehr");
        expect(control.getOutputs().field).toBe("Extern und mehr");
    });
});

describe("the record a field belongs to", () => {
    it("is resolved from the configured record, the table and the column of the field", () => {
        const control = start({ recordId: `{${RECORD_A.toUpperCase()}}`, recordTable: " Account ", logicalName: "description" });

        expect(recordContextOf(control)).toEqual({ recordId: RECORD_A, recordTable: "account", sourceField: "description" });
    });

    it("is unknown, without failing, while the record has no id", () => {
        expect(recordContextOf(start({ recordId: "" }))).toBeNull();
        expect(recordContextOf(start({ recordId: null }))).toBeNull();
    });

    it("is unknown when the host reports no field metadata or no table", () => {
        expect(recordContextOf(start({ recordId: RECORD_A, withoutAttributes: true }))).toBeNull();
        expect(recordContextOf(start({ recordId: RECORD_A, logicalName: null }))).toBeNull();
        expect(recordContextOf(start({ recordId: RECORD_A, recordTable: "" }))).toBeNull();
    });

    it("keeps the editor, the text and its formatting when the record is saved for the first time", () => {
        const control = start({ recordId: "", value: "" });
        type("Ein **fetter** Satz");
        const before = editor();

        host(control, { recordId: RECORD_A, value: "Ein fetter Satz" });

        expect(editor() === before).toBe(true);
        expect(held()).toBe("Ein **fetter** Satz");
        expect(recordContextOf(control)?.recordId).toBe(RECORD_A);
    });

    it.each([
        ["another record", { recordId: RECORD_B }],
        ["another table", { recordId: RECORD_A, recordTable: "contact" }],
        ["another column", { recordId: RECORD_A, logicalName: "ayonto_note" }],
        ["no record at all", { recordId: "" }],
    ] as const)("builds the editor anew for %s, and shows that record's text", (_what, next) => {
        const control = start({ recordId: RECORD_A, value: "" });
        type("Text des **ersten** Datensatzes");
        const before = editor();

        host(control, { ...next, value: "Text des zweiten" });

        expect(editor() === before).toBe(false);
        expect(held()).toBe("Text des zweiten");
        expect(control.getOutputs().field).toBe("Text des zweiten");
    });

    it("takes nothing of the record it leaves along: no formatting, no history, no mode", () => {
        const control = start({ recordId: RECORD_A, value: "" });
        type("**fett**");
        host(control, { recordId: RECORD_A, value: "fett" });
        act(() => {
            [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.getAttribute("value") === "source")?.click();
        });
        expect(container.querySelector("[data-ayonto-editor]")?.getAttribute("data-ayonto-editor")).toBe("source");

        host(control, { recordId: RECORD_B, value: "fett" });
        act(() => {
            undo(editor());
        });

        expect(held()).toBe("fett");
        expect(container.querySelector(".cm-ay-strong")).toBeNull();
        expect(container.querySelector("[data-ayonto-editor]")?.getAttribute("data-ayonto-editor")).toBe("edit");
    });

    it("takes the new record's text as the truth even where the old record would call it an echo", () => {
        const control = start({ recordId: RECORD_A, value: "x" });
        type("y");

        // "x" is what the cycle of the first record started from.
        host(control, { recordId: RECORD_B, value: "x" });

        expect(held()).toBe("x");
        expect(control.getOutputs().field).toBe("x");
    });

    it("does not let an edit of the old record wait for an answer in the new one", () => {
        const control = start({ recordId: RECORD_A, value: "x" });
        type("y");
        host(control, { recordId: RECORD_B, value: "anders" });

        // No cycle is open: what the host sets now is the host's.
        host(control, { recordId: RECORD_B, value: "xy" });

        expect(held()).toBe("xy");
    });

    it("shows the new record at once, also with the caret in the text and a host value waiting", async () => {
        const control = start({ recordId: RECORD_A, value: "Hallo" });
        await focusEditor();
        host(control, { recordId: RECORD_A, value: "Von einer Regel gesetzt" });
        expect(held()).toBe("Hallo");

        host(control, { recordId: RECORD_B, value: "Der andere Datensatz" });

        expect(held()).toBe("Der andere Datensatz");
        expect(control.getOutputs().field).toBe("Der andere Datensatz");
        expect(notifyCount).toBe(0);
    });

    it("does not let the editor of the record it leaves speak once more on its way out", async () => {
        const failures = jest.spyOn(console, "error").mockImplementation(() => undefined);
        const control = start({ recordId: RECORD_A, value: "Hallo" });
        await focusEditor();
        host(control, { recordId: RECORD_A, value: "Von einer Regel gesetzt" });
        const leaving = editor();

        host(control, { recordId: RECORD_B, value: "Der andere Datensatz" });

        expect(editor() === leaving).toBe(false);
        expect(leaving.state.doc.toString()).toBe("Hallo");
        // Fluent's two copies of keyborg take each other's leave badly in a test build; that line is theirs.
        expect(failures.mock.calls.filter(([line]) => !String(line).startsWith("Keyborg instance"))).toEqual([]);
    });

    it("does not notify the framework for a change of record", () => {
        const control = start({ recordId: RECORD_A, value: "eins" });

        host(control, { recordId: RECORD_B, value: "zwei" });

        expect(notifyCount).toBe(0);
    });
});

describe("a column the user may not read", () => {
    const secret = "Geheimer Wert 4711";

    it("never puts the value anywhere on the page", () => {
        start({ value: secret, readable: false });

        expect(container.querySelector(".cm-editor")).toBeNull();
        expect(document.body.innerHTML).not.toContain("Geheim");
        expect(document.body.innerHTML).not.toContain("4711");
    });

    it("shows the masked placeholder instead, under the field's name", () => {
        start({ value: secret, readable: false, label: "Internal note" });

        expect(container.querySelector('[aria-label="Internal note"]')?.textContent).toBe(resourceValue("Editor_MaskedValue"));
    });

    it("gives the placeholder a role, so that its name is read out", () => {
        start({ value: secret, readable: false, label: "Internal note" });

        expect(container.querySelector('[aria-label="Internal note"]')?.getAttribute("role")).toBe("img");
    });

    it("does not hand the value to the field at all", () => {
        const control = new AyontoMentionControl();
        control.init(makeContext({ value: secret, readable: false }), () => undefined);

        const props = fieldProps(control, { value: secret, readable: false });

        expect(props.masked).toBe(true);
        expect(JSON.stringify(props)).not.toContain("Geheim");
        expect(props.content).toEqual({ kind: "markdown", markdown: "" });
    });

    it("keeps the value exactly as the host holds it, and says nothing to the host", () => {
        const control = start({ value: secret, readable: false });

        host(control, { value: secret, readable: false });

        expect(control.getOutputs().field).toBe(secret);
        expect(notifyCount).toBe(0);
    });

    it("shows the value once the column becomes readable", () => {
        const control = start({ value: secret, readable: false });

        host(control, { value: secret, readable: true });

        expect(readMarkdown(held()).projection?.text).toBe(secret);
    });

    it("takes the value off the page when the column is masked while it is shown, and brings back what was typed", () => {
        const control = start({ value: "" });
        type("Ein **fetter** Satz 4711");
        host(control, { value: "Ein fetter Satz 4711" });

        host(control, { value: "Ein fetter Satz 4711", readable: false });
        expect(document.body.innerHTML).not.toContain("4711");
        expect(control.getOutputs().field).toBe("Ein fetter Satz 4711");

        host(control, { value: "Ein fetter Satz 4711", readable: true });

        expect(held()).toBe("Ein **fetter** Satz 4711");
        expect(notifyCount).toBe(1);
    });

    it("shows what the host decided in the meantime when it is readable again", () => {
        const control = start({ value: "alt" });
        host(control, { value: "alt", readable: false });
        host(control, { value: "neu 4711", readable: false });
        expect(document.body.innerHTML).not.toContain("4711");

        host(control, { value: "neu 4711", readable: true });

        expect(held()).toBe("neu 4711");
    });
});

describe("a field that must not change", () => {
    it.each([
        ["the host disables the control", { disabled: true }],
        ["the user may not write to the column", { editable: false }],
    ] as const)("is locked in the editor itself when %s", (_why, options) => {
        const control = start({ value: "Text", ...options });

        type(" und mehr");

        expect(editor().state.readOnly).toBe(true);
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("false");
        expect(held()).toBe("Text");
        expect(control.getOutputs().field).toBe("Text");
        expect(notifyCount).toBe(0);
    });

    it("offers no editing, and is shown for reading", () => {
        start({ value: "Text", disabled: true });

        const values = [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute("value"));

        expect(values).toEqual(["source", "read"]);
        expect(container.querySelector("[data-ayonto-editor]")?.getAttribute("data-ayonto-editor")).toBe("read");
    });

    it("can be edited again once the host allows it", () => {
        const control = start({ value: "Text", disabled: true });

        host(control, { value: "Text" });
        type(" und mehr");

        expect(held()).toBe("Text und mehr");
        expect(notifyCount).toBe(1);
    });
});

describe("a client with no connection", () => {
    it("says so, in the words of the resources", () => {
        start({ value: "Text", offline: true });

        expect(container.textContent).toContain(resourceValue("Editor_OfflineNotice"));
    });

    it("treats an unavailable network the same way", () => {
        start({ value: "Text", networkAvailable: false });

        expect(container.textContent).toContain(resourceValue("Editor_OfflineNotice"));
    });

    it("leaves the text editable, and still reports what is typed", () => {
        const control = start({ value: "Text", offline: true });

        type(" und mehr");

        expect(control.getOutputs().field).toBe("Text und mehr");
        expect(notifyCount).toBe(1);
    });

    it("takes the notice away when the connection is back", () => {
        const control = start({ value: "Text", offline: true });

        host(control, { value: "Text" });

        expect(container.textContent).not.toContain(resourceValue("Editor_OfflineNotice"));
    });

    it("says nothing when the host does not answer the question", () => {
        start({ value: "Text", withoutConnectionAnswers: true });

        expect(container.textContent).not.toContain(resourceValue("Editor_OfflineNotice"));
    });
});

describe("what the control asks of the framework", () => {
    it("is nothing but its parameters: no Web API, no navigation, no device, no companion column, with or without a connection", async () => {
        for (const options of [{}, { offline: true }, { recordId: RECORD_A }, { readable: false }, { disabled: true }] as const) {
            const control = start({ value: "Text mit [Link](https://example.com/)", ...options });
            host(control, { value: "Anders", ...options });
            if (options === undefined || !("readable" in options)) {
                await focusEditor();
                type(" und mehr");
                await blurEditor();
            }
            // Nor is there anything the host would write into that column.
            expect(Object.keys(control.getOutputs())).toEqual(["field"]);
            control.destroy();
        }

        expect(touched).toEqual([]);
    });

    it("keeps nothing in the browser", () => {
        const control = start({ value: "Text", recordId: RECORD_A });
        type(" und mehr");
        host(control, { value: "Anders", recordId: RECORD_B });

        expect(window.sessionStorage).toHaveLength(0);
        expect(window.localStorage).toHaveLength(0);
    });

    it("can be destroyed after initialization, and before it was ever drawn", () => {
        const control = new AyontoMentionControl();
        control.init(makeContext({ value: "Hallo" }), () => undefined);

        expect(() => {
            control.destroy();
        }).not.toThrow();
    });
});

describe("what the control hands to the field", () => {
    it("is the column's length limit, counted on the plain text", () => {
        start({ value: "", maxLength: 100 });

        type("**fett**");

        expect(container.textContent).toContain(resourceValue("Editor_CharactersLeft").replace("{0}", "96"));
    });

    it("is no limit where the column sets none", () => {
        const control = start({ value: "Text" });

        expect(fieldProps(control, { value: "Text" }).columnLimit).toBeUndefined();
        expect(fieldProps(control, { value: "Text", withoutAttributes: true }).columnLimit).toBeUndefined();
    });

    it("refuses what the column has no room for, and says so", () => {
        const control = start({ value: "12345678", maxLength: 10 });

        type("901");

        expect(held()).toBe("12345678");
        expect(control.getOutputs().field).toBe("12345678");
        expect(notifyCount).toBe(0);
        expect(container.textContent).toContain(resourceValue("Editor_ColumnFull"));
    });

    it("is the host's label as the accessible name", () => {
        start({ value: "Text", label: "Internal note" });

        expect(editor().contentDOM.getAttribute("aria-label")).toBe("Internal note");
    });

    it("is a neutral name when the host label is empty", () => {
        start({ value: "Text", label: "   " });

        expect(editor().contentDOM.getAttribute("aria-label")).toBe("Ayonto Mention");
    });

    it("is the platform's Fluent theme", () => {
        const control = start({ value: "Text" });
        const theme = { colorNeutralBackground1: "rgb(1, 2, 3)" };

        const props = fieldProps(control, { value: "Text", designTheme: theme, isDarkTheme: true });

        expect(props.theme).toBe(theme);
        expect(props.isDarkTheme).toBe(true);
    });

    it("is no theme when the host reports no design language", () => {
        const control = start({ value: "Text" });

        const props = fieldProps(control, { value: "Text" });

        expect(props.theme).toBeUndefined();
        expect(props.isDarkTheme).toBeUndefined();
    });

    it("follows a theme the host changes under a running control", () => {
        const control = start({ value: "Text", designTheme: { colorNeutralBackground1: "rgb(1, 2, 3)" } });
        const next = { colorNeutralBackground1: "rgb(9, 8, 7)" };

        expect(fieldProps(control, { value: "Text", designTheme: next }).theme).toBe(next);
    });

    it.each([
        ["nothing was configured", null, 3],
        ["the form has no such property", undefined, 3],
        ["the maker configured seven", 7, 7],
        ["the maker configured more than a form can carry", 500, 30],
        ["the maker configured less than a row", -4, 1],
        ["the value is of no use", Number.NaN, 3],
    ] as const)("is a height in rows: %s", (_case, minRows, rows) => {
        const control = start({ value: "Text" });

        expect(fieldProps(control, { value: "Text", ...(minRows === undefined ? {} : { minRows }) }).minRows).toBe(rows);
    });

    it("is every word the field shows, from the resources", () => {
        start({ value: "Text" });

        const names = [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.firstElementChild?.textContent);

        expect(container.querySelector('[role="tablist"]')?.getAttribute("aria-label")).toBe(resourceValue("Editor_Modes"));
        expect(names).toEqual([resourceValue("Editor_ModeEdit"), resourceValue("Editor_ModeSource"), resourceValue("Editor_ModeRead")]);
        expect(container.textContent).toContain(resourceValue("Editor_KeyboardHint"));
    });
});

describe("two controls on one form", () => {
    it("keep their own text and their own ids", () => {
        const second = document.createElement("div");
        document.body.appendChild(second);
        const one = start({ value: "eins" });
        const two = start({ value: "zwei" }, second);

        type(" und mehr");
        const ids = [container, second].map((root) => root.querySelector(".cm-content")?.getAttribute("aria-describedby"));

        expect(one.getOutputs().field).toBe("eins und mehr");
        expect(two.getOutputs().field).toBe("zwei");
        expect(held(second)).toBe("zwei");
        expect(ids[0]).toBeTruthy();
        expect(ids[0]).not.toBe(ids[1]);
        act(() => {
            ReactDOM.unmountComponentAtNode(second);
        });
        second.remove();
    });
});

describe("the strings the editor ships", () => {
    const english = readResources("1033");
    const german = readResources("1031");
    const editorKeys = [
        "Editor_Placeholder", "Editor_MaskedValue", "Editor_OfflineNotice", "Editor_CharactersLeft",
        "Editor_Modes", "Editor_ModeEdit", "Editor_ModeSource", "Editor_ModeRead",
        "Editor_PlainTooLong", "Editor_PlainUnreadable", "Editor_PlainLimit", "Editor_PlainError", "Editor_NearLimit", "Editor_ColumnFull",
        "Editor_DroppedTooLong", "Editor_DroppedFormatting",
        "Editor_PasteTooLarge", "Editor_PasteOverLimit", "Editor_PasteFailed", "Editor_KeyboardHint",
        "Editor_Image", "Editor_ImageNoText", "Editor_LinkBlocked", "Editor_OpenLinkHint", "Editor_Task",
        "Editor_HintNote", "Editor_HintTip", "Editor_HintImportant", "Editor_HintWarning", "Editor_HintCaution",
    ];

    it("are every string the control asks for, in both languages", () => {
        const source = fs.readFileSync(path.join(__dirname, "..", "MentionControl", "index.ts"), "utf8");
        const asked = [...source.matchAll(/(?:text|getString)\("([A-Za-z_]+)"\)/g)].map((match) => match[1] ?? "");

        expect([...new Set(asked)].sort()).toEqual([...editorKeys].sort());
        for (const key of asked) {
            expect({ key, english: (english.get(key) ?? "").length > 0, german: (german.get(key) ?? "").length > 0 }).toEqual({ key, english: true, german: true });
        }
    });

    it("keep the placeholder in the strings that take a value", () => {
        for (const key of ["Editor_CharactersLeft", "Editor_PlainTooLong", "Editor_DroppedTooLong", "Editor_NearLimit", "Editor_Image"]) {
            expect(english.get(key)).toContain("{0}");
            expect(german.get(key)).toContain("{0}");
        }
    });

    it("take a value as the characters it is: a dollar sign is no pattern", () => {
        start({ value: "Zeile" });

        type("\n\n![a$$b $& c](bild.png)");

        expect(container.querySelector(".cm-ay-image")?.textContent).toBe(
            resourceValue("Editor_Image").split("{0}").join("a$$b $& c"),
        );
    });

    it("are translated, not copied", () => {
        for (const key of editorKeys.filter((name) => !["Editor_MaskedValue", "Editor_Task"].includes(name))) {
            expect({ key, same: english.get(key) === german.get(key) }).toEqual({ key, same: false });
        }
    });

    it("say that the companion column of 1.x is not used and stays empty", () => {
        expect(english.get("MentionMetadata_Desc_Key")).toMatch(/^No longer used, leave empty\./);
        expect(german.get("MentionMetadata_Desc_Key")).toMatch(/^Nicht mehr verwendet, leer lassen\./);
    });

    it("promise a maker nothing this version does not do", () => {
        for (const strings of [english, german]) {
            expect(strings.get("MentionControl_Desc_Key")).toMatch(/format/i);
            expect(strings.get("MentionControl_Desc_Key")).not.toMatch(/@|mention|erwähn/i);
        }
    });
});

describe("what the control loads", () => {
    const root = path.join(__dirname, "..");

    /** Every source file the control's entry point reaches through its own imports. */
    function reached(): string[] {
        const seen = new Set<string>();
        const queue = [path.join(root, "MentionControl", "index.ts")];
        for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
            if (seen.has(file)) {
                continue;
            }
            seen.add(file);
            const source = fs.readFileSync(file, "utf8");
            for (const match of source.matchAll(/(?:from|import)\s+"(\.{1,2}\/[^"]+)"/g)) {
                const target = path.resolve(path.dirname(file), match[1] ?? "");
                const found = [`${target}.ts`, `${target}.tsx`, path.join(target, "index.ts")].find((candidate) => fs.existsSync(candidate));
                if (found !== undefined && !found.includes(`${path.sep}generated${path.sep}`)) {
                    queue.push(found);
                }
            }
        }
        return [...seen].map((file) => path.relative(root, file)).sort();
    }

    it("is the editor, and what the editor is built from", () => {
        const files = reached();

        expect(files).toEqual(expect.arrayContaining(["MentionControl/index.ts", "src/components/MarkdownField.tsx", "src/components/MarkdownEditor.tsx", "src/editor/setup.ts", "src/domain/plainText.ts", "src/domain/pasteToMarkdown.ts", "src/domain/urlPolicy.ts"]));
        expect(files.length).toBeGreaterThan(20);
    });

    it("keeps nothing in the browser, in none of the files it reaches", () => {
        const storage = /sessionStorage|localStorage|indexedDB|document\.cookie|caches\.open/;
        const files = reached();

        expect(files.filter((file) => storage.test(fs.readFileSync(path.join(root, file), "utf8")))).toEqual([]);
        // The rule is worth nothing if the walk stops at the editor's door.
        expect(files.filter((file) => file.startsWith(`src${path.sep}domain${path.sep}`)).length).toBeGreaterThan(3);
    });

    it("is nothing of the mentions of 1.x: they stay in the repository and come back with the next milestone", () => {
        const mention = /mention(?!Control)|userSearch|SuggestionList|eventId/i;

        expect(reached().filter((file) => mention.test(file))).toEqual([]);
        // What is not loaded is still there.
        for (const kept of ["src/domain/mentionEpisodes.ts", "src/domain/mentionMetadata.ts", "src/components/MentionEditor.tsx", "src/hooks/useMentionSearch.ts", "src/services/dataverseUserSearchService.ts"]) {
            expect({ kept, there: fs.existsSync(path.join(root, kept)) }).toEqual({ kept, there: true });
        }
    });
});
