import * as fs from "node:fs";
import * as path from "node:path";

import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { undo } from "@codemirror/commands";
import * as ts from "typescript";

import type { AyontoMentionControl } from "../MentionControl/index";
import { MAX_TEXT_LENGTH, canonicalPlainText, readMarkdown } from "../src/domain/plainText";
import type { MentionRecordContext } from "../src/domain/recordContext";
import {
    RECORD_A,
    RECORD_B,
    blurEditor,
    editor,
    fieldProps,
    focusEditor,
    held,
    host,
    makeContext,
    formattingBar,
    newControl,
    retype,
    stage,
    start,
    type,
    useControlStage,
} from "./editor/controlStage";
import { withoutKeyborgNoise } from "./editor/support";
import { readResources, resourceValue } from "./support/resources";

withoutKeyborgNoise();
useControlStage();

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
    it("shows the text of the bound column", async () => {
        await start({ value: "Ein Satz.\r\nNoch einer." });

        expect(held()).toBe("Ein Satz.\nNoch einer.");
        expect(readMarkdown(held()).projection?.text).toBe("Ein Satz.\nNoch einer.");
    });

    it("draws Markdown that is typed, by the classes the tests around here look for", async () => {
        await start({ value: "" });

        type("# Titel\n\n*kursiv* und **fett**\n\n![Bild](bild.png)\n\nEnde");

        for (const drawn of [".cm-ay-heading", ".cm-ay-em", ".cm-ay-strong", ".cm-ay-image"]) {
            expect({ drawn, there: stage.container.querySelector(drawn) !== null }).toEqual({ drawn, there: true });
        }
    });

    it("shows what looks like Markdown in the column as the text it is", async () => {
        await start({ value: "# kein Titel\n- [x] *keine* Aufgabe und [kein](ziel) Link, ![kein](bild.png) Bild" });

        expect(stage.container.querySelector(".cm-ay-heading, .cm-ay-em, .cm-ay-image, a, input")).toBeNull();
        expect(readMarkdown(held()).projection?.text).toBe("# kein Titel\n- [x] *keine* Aufgabe und [kein](ziel) Link, ![kein](bild.png) Bild");
    });

    it("links an address that stands in the column's text, as Markdown does anywhere, and only one the URL check allows", async () => {
        await start({ value: "Siehe https://example.com/seite und http://0x7f.0.0.1/admin." });

        const links = [...stage.container.querySelectorAll("a")].map((link) => link.getAttribute("href"));

        // The one the check refuses stays the ordinary text it is in the column.
        expect(links).toEqual(["https://example.com/seite"]);
        expect(stage.container.textContent).toContain("http://0x7f.0.0.1/admin");
    });

    it("treats an empty bound column as an empty field, with the placeholder of the resources", async () => {
        const control = await start({ value: null });

        expect(held()).toBe("");
        expect(control.getOutputs().field).toBe("");
        expect(stage.container.querySelector(".cm-placeholder")?.textContent).toBe(resourceValue("Editor_Placeholder"));
    });

    it("opens a column whose text is too long for formatting as plain text, and says so with the limit", async () => {
        const long = "a".repeat(MAX_TEXT_LENGTH + 1);

        await start({ value: long });

        expect(held()).toBe(long);
        expect(formattingBar()).toBe("none");
        expect(stage.container.textContent).toContain(resourceValue("Editor_PlainTooLong").replace("{0}", MAX_TEXT_LENGTH.toString()));
    });

    it("returns a React element from updateView", () => {
        const control = newControl();
        const context = makeContext({ value: "Hallo" });
        control.init(context, () => undefined);

        expect(typeof control.updateView(context).type).not.toBe("string");
        expect(control.updateView(context).props).toMatchObject({ label: "Comment", masked: false, readOnly: false });
    });

    it("never notifies the framework just for rendering", async () => {
        const control = await start({ value: "Hallo" });

        await host(control, { value: "Hallo" });
        await host(control, { value: "Hallo" });

        expect(stage.notified).toBe(0);
    });

    it("reports the column's text back exactly as the host holds it until somebody edits", async () => {
        // A record is opened, not rewritten: neither its line ends nor a character the editor would write differently.
        const control = await start({ value: "eins\r\nzwei <b> &amp;" });

        expect(control.getOutputs()).toEqual({ field: "eins\r\nzwei <b> &amp;" });
        expect(stage.notified).toBe(0);
    });
});

describe("an edit made in the field", () => {
    it("notifies the framework exactly once", async () => {
        await start({ value: "Hallo" });

        type(" Welt");

        expect(stage.notified).toBe(1);
    });

    it("reports the plain text as the output, not the Markdown", async () => {
        const control = await start({ value: "" });

        const markdown = "# Titel\n\nEin **fetter** Satz mit [Link](https://example.com/).";

        type(markdown);

        // The rules of the plain text are not this control's: it reports what they give.
        expect(control.getOutputs()).toEqual({ field: readMarkdown(markdown).projection?.text });
        expect(control.getOutputs().field).toBe("TITEL\n\nEin fetter Satz mit Link (https://example.com/).");
    });

    it("tells the host nothing when only the formatting changed", async () => {
        const control = await start({ value: "fett" });

        type("**", 0);
        type("**");

        expect(held()).toBe("**fett**");
        expect(control.getOutputs().field).toBe("fett");
        // The first of the two changed the text for a moment: "**fett" is no formatting yet.
        expect(stage.notified).toBe(2);
    });

    it("says nothing at all for formatting that leaves the text as it was from the first keystroke", async () => {
        const control = await start({ value: "a b" });

        // One change, as a paste or a shortcut makes it: both signs at once.
        act(() => {
            editor().dispatch({ changes: [{ from: 0, insert: "*" }, { from: 1, insert: "*" }], userEvent: "input" });
        });

        expect(held()).toBe("*a* b");
        expect(control.getOutputs().field).toBe("a b");
        expect(stage.notified).toBe(0);
    });

    it("brings a column into the one form plain text has with the first change, also when that is formatting alone", async () => {
        const control = await start({ value: "a <b> c" });
        await host(control, { value: "a <b> c" });
        // Opening a record writes nothing.
        expect(stage.notified).toBe(0);
        expect(control.getOutputs().field).toBe("a <b> c");

        const at = held().lastIndexOf("c");
        act(() => {
            editor().dispatch({ changes: [{ from: at, insert: "**" }, { from: at + 1, insert: "**" }], userEvent: "input" });
        });

        expect(stage.container.querySelector(".cm-ay-strong")?.textContent).toBe("c");
        expect(control.getOutputs().field).toBe("a ‹b› c");
        expect(stage.notified).toBe(1);

        // From then on formatting is no news.
        act(() => {
            editor().dispatch({ changes: [{ from: 0, insert: "*" }, { from: 1, insert: "*" }], userEvent: "input" });
        });
        expect(stage.notified).toBe(1);
    });

    it("writes the one form plain text has: its own line ends, and no character that could be read as markup", async () => {
        const control = await start({ value: "" });

        type("eins\nzwei \\<b\\> &amp;");

        // Every character that was typed is there, the backslashes and the name of a character as well.
        expect(control.getOutputs().field).toBe("eins\nzwei \\‹b\\› ＆amp;");
    });
});

describe("a text that grows past what can be formatted", () => {
    const opening = "[Ticket 4711] 2*3*4 a|b <x> &lt;\r\n    - [x] # _so_\r\n";
    const column = opening + "Wort ".repeat(1960);

    it("reports the column's text and what was typed, without a character of masking", async () => {
        const control = await start({ value: column });
        const typed = "y [z] *".repeat(60);

        type(typed);

        expect(control.getOutputs().field).toBe(canonicalPlainText(column) + typed);
        expect(held()).toBe(canonicalPlainText(column) + typed);
        expect(stage.notified).toBe(1);
        expect(formattingBar()).toBe("none");
        expect(stage.container.textContent).toContain(resourceValue("Editor_DroppedTooLong").replace("{0}", MAX_TEXT_LENGTH.toString()));
    });

    it("reports formatted text without its markup, and gives the formatting back with one step", async () => {
        const control = await start({ value: "" });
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
        expect(formattingBar()).toBe("in use");
    });

    it("has its formatting back once it is short enough again, with what was typed on the way", async () => {
        const control = await start({ value: "" });
        type(`**fett** und ${"wort ".repeat(1995)}`);
        type("z".repeat(100));
        expect(formattingBar()).toBe("none");

        type("", 1000, 6000);

        expect(formattingBar()).toBe("in use");
        expect(stage.container.querySelector(".cm-ay-strong")?.textContent).toBe("fett");
        expect(held().endsWith("z".repeat(100))).toBe(true);
        expect(control.getOutputs().field).toBe(readMarkdown(held()).projection?.text);
    });

    it("is taken over as text where it never had any formatting", async () => {
        const control = await start({ value: "*".repeat(6000) });
        expect(formattingBar()).toBe("none");

        type("", 0, 5000);

        expect(formattingBar()).toBe("in use");
        expect(readMarkdown(held()).projection?.text).toBe("*".repeat(1000));
        expect(control.getOutputs().field).toBe("*".repeat(1000));
    });
});

describe("what the host reports while somebody is typing", () => {
    it("does not let a stale host echo revert the local edit", async () => {
        const control = await start({ value: "Hallo" });
        type(" Welt");

        // The host re-renders with the value from before the edit.
        await host(control, { value: "Hallo" });

        expect(held()).toBe("Hallo Welt");
        expect(control.getOutputs().field).toBe("Hallo Welt");
    });

    it("treats the host reporting the local value as an acknowledgement, and keeps the formatting", async () => {
        const control = await start({ value: "" });
        type("Ein **fetter** Satz");

        await host(control, { value: "Ein fetter Satz" });

        expect(held()).toBe("Ein **fetter** Satz");
        expect(stage.container.querySelector(".cm-ay-strong")?.textContent).toBe("fetter");
        expect(stage.notified).toBe(1);
    });

    it("takes the line ends a column gives back for the same text, and keeps the formatting", async () => {
        const control = await start({ value: "" });
        type("**eins**\n\nzwei");
        expect(control.getOutputs().field).toBe("eins\n\nzwei");

        // Dataverse returns "\r\n" where "\n" was saved.
        await host(control, { value: "eins\r\n\r\nzwei" });
        await host(control, { value: "eins\r\n\r\nzwei" });

        expect(held()).toBe("**eins**\n\nzwei");
        expect(stage.notified).toBe(1);
    });

    it("accepts a previously used value again once the edit was acknowledged", async () => {
        const control = await start({ value: "A" });
        retype("B");
        await host(control, { value: "B" });

        // No edit outstanding: the host setting "A" again is a real change.
        await host(control, { value: "A" });

        expect(held()).toBe("A");
        expect(control.getOutputs().field).toBe("A");
    });

    it("ignores a host report of an earlier output while a newer one is pending", async () => {
        const control = await start({ value: "A" });
        retype("AB");
        retype("ABC");

        await host(control, { value: "AB" });

        expect(held()).toBe("ABC");
        expect(control.getOutputs().field).toBe("ABC");
    });

    it("keeps the edit outstanding after ignoring an earlier output echo", async () => {
        const control = await start({ value: "A" });
        retype("AB");
        retype("ABC");
        await host(control, { value: "AB" });

        // Still the same cycle: the value it started from is an echo too.
        await host(control, { value: "A" });

        expect(held()).toBe("ABC");
    });

    it("accepts an earlier output as a genuine host value once the cycle closed", async () => {
        const control = await start({ value: "A" });
        retype("AB");
        retype("ABC");
        await host(control, { value: "ABC" });

        await host(control, { value: "AB" });

        expect(held()).toBe("AB");
        expect(control.getOutputs().field).toBe("AB");
    });

    it("acknowledges an output that happens to equal the value the cycle started from", async () => {
        const control = await start({ value: "A" });
        retype("AB");
        retype("A");

        await host(control, { value: "A" });
        // The cycle is closed: a different value now is somebody else's.
        await host(control, { value: "X" });

        expect(held()).toBe("X");
    });

    it("closes the cycle on such an acknowledgement: what was typed on the way is no echo any more", async () => {
        const control = await start({ value: "A" });
        retype("AB");
        retype("A");

        await host(control, { value: "A" });
        // Taken for a late echo of the value the cycle started from, the cycle
        // would still be open, and "AB" one of its own outputs.
        await host(control, { value: "AB" });

        expect(held()).toBe("AB");
        expect(control.getOutputs().field).toBe("AB");
    });

    it("adopts a genuinely different host value while an edit is outstanding", async () => {
        const control = await start({ value: "Hallo" });
        type(" Welt");

        await host(control, { value: "Von einer Regel gesetzt" });

        expect(held()).toBe("Von einer Regel gesetzt");
        expect(control.getOutputs().field).toBe("Von einer Regel gesetzt");
    });

    it("shows a text somebody else decided as text, whatever looks like Markdown in it", async () => {
        const control = await start({ value: "" });
        type("Ein **fetter** Satz");
        await host(control, { value: "Ein fetter Satz" });

        await host(control, { value: "Ein fetter Satz mit *neuem* Ende" });

        expect(readMarkdown(held()).projection?.text).toBe("Ein fetter Satz mit *neuem* Ende");
        expect(stage.container.querySelector(".cm-ay-em")).toBeNull();
        // What it did not touch keeps its formatting.
        expect(stage.container.querySelector(".cm-ay-strong")?.textContent).toBe("fetter");
    });

    it("does not notify the framework for a value the host decided", async () => {
        const control = await start({ value: "Hallo" });

        await host(control, { value: "Anders" });

        expect(stage.notified).toBe(0);
    });

    it("lets a host value wait while the caret is in the text, and takes it when the caret leaves", async () => {
        const control = await start({ value: "Hallo" });
        await focusEditor();

        await host(control, { value: "Von einer Regel gesetzt" });
        expect(held()).toBe("Hallo");

        await blurEditor();

        expect(held()).toBe("Von einer Regel gesetzt");
        expect(control.getOutputs().field).toBe("Von einer Regel gesetzt");
        expect(stage.notified).toBe(0);
    });

    it("lets a newer edit supersede a host value that was waiting", async () => {
        const control = await start({ value: "Hallo" });
        await focusEditor();
        await host(control, { value: "Von einer Regel gesetzt" });

        type(" Welt");
        await blurEditor();

        expect(held()).toBe("Hallo Welt");
        expect(control.getOutputs().field).toBe("Hallo Welt");
        expect(stage.notified).toBe(1);
    });

    it("keeps a newer local edit ahead of an older host value", async () => {
        const control = await start({ value: "A" });
        retype("AB");
        await host(control, { value: "Extern" });

        retype("Extern und mehr");
        await host(control, { value: "Extern" });

        expect(held()).toBe("Extern und mehr");
        expect(control.getOutputs().field).toBe("Extern und mehr");
    });
});

describe("the record a field belongs to", () => {
    it("is resolved from the configured record, the table and the column of the field", async () => {
        const control = await start({ recordId: `{${RECORD_A.toUpperCase()}}`, recordTable: " Account ", logicalName: "description" });

        expect(recordContextOf(control)).toEqual({ recordId: RECORD_A, recordTable: "account", sourceField: "description" });
    });

    it("is unknown, without failing, while the record has no id", async () => {
        expect(recordContextOf(await start({ recordId: "" }))).toBeNull();
        expect(recordContextOf(await start({ recordId: null }))).toBeNull();
    });

    it("is unknown when the host reports no field metadata or no table", async () => {
        expect(recordContextOf(await start({ recordId: RECORD_A, withoutAttributes: true }))).toBeNull();
        expect(recordContextOf(await start({ recordId: RECORD_A, logicalName: null }))).toBeNull();
        expect(recordContextOf(await start({ recordId: RECORD_A, recordTable: "" }))).toBeNull();
    });

    it("keeps the editor, the text and its formatting when the record is saved for the first time", async () => {
        const control = await start({ recordId: "", value: "" });
        type("Ein **fetter** Satz");
        const before = editor();

        await host(control, { recordId: RECORD_A, value: "Ein fetter Satz" });

        expect(editor() === before).toBe(true);
        expect(held()).toBe("Ein **fetter** Satz");
        expect(recordContextOf(control)?.recordId).toBe(RECORD_A);
    });

    it.each([
        ["another record", { recordId: RECORD_B }],
        ["another table", { recordId: RECORD_A, recordTable: "contact" }],
        ["another column", { recordId: RECORD_A, logicalName: "ayonto_note" }],
        ["no record at all", { recordId: "" }],
    ] as const)("builds the editor anew for %s, and shows that record's text", async (_what, next) => {
        const control = await start({ recordId: RECORD_A, value: "" });
        type("Text des **ersten** Datensatzes");
        const before = editor();

        await host(control, { ...next, value: "Text des zweiten" });

        expect(editor() === before).toBe(false);
        expect(held()).toBe("Text des zweiten");
        expect(control.getOutputs().field).toBe("Text des zweiten");
    });

    it("takes nothing of the record it leaves along: no formatting, no history, no mode", async () => {
        const control = await start({ recordId: RECORD_A, value: "" });
        type("**fett**");
        await host(control, { recordId: RECORD_A, value: "fett" });
        act(() => {
            stage.container.querySelector<HTMLElement>(`[aria-label="${resourceValue("Editor_ShowSigns")}"] button`)?.click();
        });
        expect(stage.container.querySelector("[data-ayonto-editor]")?.getAttribute("data-ayonto-editor")).toBe("source");

        await host(control, { recordId: RECORD_B, value: "fett" });
        act(() => {
            undo(editor());
        });

        expect(held()).toBe("fett");
        expect(stage.container.querySelector(".cm-ay-strong")).toBeNull();
        expect(stage.container.querySelector("[data-ayonto-editor]")?.getAttribute("data-ayonto-editor")).toBe("edit");
    });

    it("takes the new record's text as the truth even where the old record would call it an echo", async () => {
        const control = await start({ recordId: RECORD_A, value: "x" });
        type("y");

        // "x" is what the cycle of the first record started from.
        await host(control, { recordId: RECORD_B, value: "x" });

        expect(held()).toBe("x");
        expect(control.getOutputs().field).toBe("x");
    });

    it("does not let an edit of the old record wait for an answer in the new one", async () => {
        const control = await start({ recordId: RECORD_A, value: "x" });
        type("y");
        await host(control, { recordId: RECORD_B, value: "anders" });

        // No cycle is open: what the host sets now is the host's.
        await host(control, { recordId: RECORD_B, value: "xy" });

        expect(held()).toBe("xy");
    });

    it("shows the new record at once, also with the caret in the text and a host value waiting", async () => {
        const control = await start({ recordId: RECORD_A, value: "Hallo" });
        await focusEditor();
        await host(control, { recordId: RECORD_A, value: "Von einer Regel gesetzt" });
        expect(held()).toBe("Hallo");

        await host(control, { recordId: RECORD_B, value: "Der andere Datensatz" });

        expect(held()).toBe("Der andere Datensatz");
        expect(control.getOutputs().field).toBe("Der andere Datensatz");
        expect(stage.notified).toBe(0);
    });

    it("does not let the editor of the record it leaves speak once more on its way out", async () => {
        const failures = jest.spyOn(console, "error").mockImplementation(() => undefined);
        const control = await start({ recordId: RECORD_A, value: "Hallo" });
        await focusEditor();
        await host(control, { recordId: RECORD_A, value: "Von einer Regel gesetzt" });
        const leaving = editor();

        await host(control, { recordId: RECORD_B, value: "Der andere Datensatz" });

        expect(editor() === leaving).toBe(false);
        expect(leaving.state.doc.toString()).toBe("Hallo");
        // Fluent's two copies of keyborg take each other's leave badly in a test build; that line is theirs.
        expect(failures.mock.calls.filter(([line]) => !String(line).startsWith("Keyborg instance"))).toEqual([]);
    });

    it("does not notify the framework for a change of record", async () => {
        const control = await start({ recordId: RECORD_A, value: "eins" });

        await host(control, { recordId: RECORD_B, value: "zwei" });

        expect(stage.notified).toBe(0);
    });
});

describe("a column the user may not read", () => {
    const secret = "Geheimer Wert 4711";

    it("never puts the value anywhere on the page", async () => {
        await start({ value: secret, readable: false });

        expect(stage.container.querySelector(".cm-editor")).toBeNull();
        expect(document.body.innerHTML).not.toContain("Geheim");
        expect(document.body.innerHTML).not.toContain("4711");
    });

    it("shows the masked placeholder instead, under the field's name", async () => {
        await start({ value: secret, readable: false, label: "Internal note" });

        expect(stage.container.querySelector('[aria-label="Internal note"]')?.textContent).toBe(resourceValue("Editor_MaskedValue"));
    });

    it("gives the placeholder a role, so that its name is read out", async () => {
        await start({ value: secret, readable: false, label: "Internal note" });

        expect(stage.container.querySelector('[aria-label="Internal note"]')?.getAttribute("role")).toBe("img");
    });

    it("does not hand the value to the field at all", () => {
        const control = newControl();
        control.init(makeContext({ value: secret, readable: false }), () => undefined);

        const props = fieldProps(control, { value: secret, readable: false });

        expect(props.masked).toBe(true);
        expect(JSON.stringify(props)).not.toContain("Geheim");
        expect(props.source).toBeNull();
    });

    it("keeps the value exactly as the host holds it, and says nothing to the host", async () => {
        const control = await start({ value: secret, readable: false });

        await host(control, { value: secret, readable: false });

        expect(control.getOutputs().field).toBe(secret);
        expect(stage.notified).toBe(0);
    });

    it("shows the value once the column becomes readable", async () => {
        const control = await start({ value: secret, readable: false });

        await host(control, { value: secret, readable: true });

        expect(readMarkdown(held()).projection?.text).toBe(secret);
    });

    it("takes the value off the page when the column is masked while it is shown, and brings back what was typed", async () => {
        const control = await start({ value: "" });
        type("Ein **fetter** Satz 4711");
        await host(control, { value: "Ein fetter Satz 4711" });

        await host(control, { value: "Ein fetter Satz 4711", readable: false });
        expect(document.body.innerHTML).not.toContain("4711");
        expect(control.getOutputs().field).toBe("Ein fetter Satz 4711");

        await host(control, { value: "Ein fetter Satz 4711", readable: true });

        expect(held()).toBe("Ein **fetter** Satz 4711");
        expect(stage.notified).toBe(1);
    });

    it("shows what the host decided in the meantime when it is readable again", async () => {
        const control = await start({ value: "alt" });
        await host(control, { value: "alt", readable: false });
        await host(control, { value: "neu 4711", readable: false });
        expect(document.body.innerHTML).not.toContain("4711");

        await host(control, { value: "neu 4711", readable: true });

        expect(held()).toBe("neu 4711");
    });
});

describe("a field that must not change", () => {
    it.each([
        ["the host disables the control", { disabled: true }],
        ["the user may not write to the column", { editable: false }],
    ] as const)("is locked in the editor itself when %s", async (_why, options) => {
        const control = await start({ value: "Text", ...options });

        type(" und mehr");

        expect(editor().state.readOnly).toBe(true);
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("false");
        expect(held()).toBe("Text");
        expect(control.getOutputs().field).toBe("Text");
        expect(stage.notified).toBe(0);
    });

    it("offers no editing, and is shown for reading", async () => {
        await start({ value: "Text", disabled: true });

        expect(formattingBar()).toBe("none");
        expect(stage.container.textContent).toContain(resourceValue("Editor_FooterReadOnly"));
        expect(stage.container.querySelector("[data-ayonto-editor]")?.getAttribute("data-ayonto-editor")).toBe("read");
    });

    it("can be edited again once the host allows it", async () => {
        const control = await start({ value: "Text", disabled: true });

        await host(control, { value: "Text" });
        type(" und mehr");

        expect(held()).toBe("Text und mehr");
        expect(stage.notified).toBe(1);
    });
});

describe("a client with no connection", () => {
    it("says so, in the words of the resources", async () => {
        await start({ value: "Text", offline: true });

        expect(stage.container.textContent).toContain(resourceValue("Editor_OfflineNotice"));
    });

    it("treats an unavailable network the same way", async () => {
        await start({ value: "Text", networkAvailable: false });

        expect(stage.container.textContent).toContain(resourceValue("Editor_OfflineNotice"));
    });

    it("leaves the text editable, and still reports what is typed", async () => {
        const control = await start({ value: "Text", offline: true });

        type(" und mehr");

        expect(control.getOutputs().field).toBe("Text und mehr");
        expect(stage.notified).toBe(1);
    });

    it("takes the notice away when the connection is back", async () => {
        const control = await start({ value: "Text", offline: true });

        await host(control, { value: "Text" });

        expect(stage.container.textContent).not.toContain(resourceValue("Editor_OfflineNotice"));
    });

    it("says nothing when the host does not answer the question", async () => {
        await start({ value: "Text", withoutConnectionAnswers: true });

        expect(stage.container.textContent).not.toContain(resourceValue("Editor_OfflineNotice"));
    });
});

describe("what the control asks of the framework", () => {
    it("is its parameters and the Web API: no navigation while nobody is opened, no device, no companion column, with or without a connection", async () => {
        for (const options of [{}, { offline: true }, { recordId: RECORD_A }, { readable: false }, { disabled: true }] as const) {
            const control = await start({ value: "Text mit [Link](https://example.com/)", ...options });
            await host(control, { value: "Anders", ...options });
            if (options === undefined || !("readable" in options)) {
                await focusEditor();
                type(" und mehr");
                await blurEditor();
            }
            // Nor is there anything the host would write into that column.
            expect(Object.keys(control.getOutputs())).toEqual(["field"]);
            control.destroy();
        }

        expect(stage.openedForms).toEqual([]);
        expect(stage.touched).toEqual([]);
    });

    it("keeps nothing in the browser", async () => {
        const control = await start({ value: "Text", recordId: RECORD_A });
        type(" und mehr");
        await host(control, { value: "Anders", recordId: RECORD_B });

        expect(window.sessionStorage).toHaveLength(0);
        expect(window.localStorage).toHaveLength(0);
    });

    it("can be destroyed after initialization, and before it was ever drawn", () => {
        const control = newControl();
        control.init(makeContext({ value: "Hallo" }), () => undefined);

        expect(() => {
            control.destroy();
        }).not.toThrow();
    });
});

describe("what the control hands to the field", () => {
    it("is the column's length limit, counted on the plain text", async () => {
        await start({ value: "", maxLength: 100 });

        type("**fett**");

        expect(stage.container.textContent).toContain(resourceValue("Editor_CharactersLeft").replace("{0}", "96"));
    });

    it("is no limit where the column sets none", async () => {
        const control = await start({ value: "Text" });

        expect(fieldProps(control, { value: "Text" }).columnLimit).toBeUndefined();
        expect(fieldProps(control, { value: "Text", withoutAttributes: true }).columnLimit).toBeUndefined();
    });

    it("refuses what the column has no room for, and says so", async () => {
        const control = await start({ value: "12345678", maxLength: 10 });

        type("901");

        expect(held()).toBe("12345678");
        expect(control.getOutputs().field).toBe("12345678");
        expect(stage.notified).toBe(0);
        expect(stage.container.textContent).toContain(resourceValue("Editor_ColumnFull"));
    });

    it("is the host's label as the accessible name", async () => {
        await start({ value: "Text", label: "Internal note" });

        expect(editor().contentDOM.getAttribute("aria-label")).toBe("Internal note");
    });

    it("is a neutral name when the host label is empty", async () => {
        await start({ value: "Text", label: "   " });

        expect(editor().contentDOM.getAttribute("aria-label")).toBe("Ayonto Mention");
    });

    it("is the platform's Fluent theme", async () => {
        const control = await start({ value: "Text" });
        const theme = { colorNeutralBackground1: "rgb(1, 2, 3)" };

        const props = fieldProps(control, { value: "Text", designTheme: theme, isDarkTheme: true });

        expect(props.theme).toBe(theme);
        expect(props.isDarkTheme).toBe(true);
    });

    it("is no theme when the host reports no design language", async () => {
        const control = await start({ value: "Text" });

        const props = fieldProps(control, { value: "Text" });

        expect(props.theme).toBeUndefined();
        expect(props.isDarkTheme).toBeUndefined();
    });

    it("follows a theme the host changes under a running control", async () => {
        const control = await start({ value: "Text", designTheme: { colorNeutralBackground1: "rgb(1, 2, 3)" } });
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
    ] as const)("is a height in rows: %s", async (_case, minRows, rows) => {
        const control = await start({ value: "Text" });

        expect(fieldProps(control, { value: "Text", ...(minRows === undefined ? {} : { minRows }) }).minRows).toBe(rows);
    });

    it("is another height as soon as the form has another, and no edit", async () => {
        const height = (): string => stage.container.querySelector<HTMLElement>("[data-ayonto-editor]")?.style.minHeight ?? "";
        const control = await start({ value: "Text", minRows: 4 });
        expect(height()).toContain("calc(4 *");

        await host(control, { value: "Text", minRows: 9 });
        expect(height()).toContain("calc(9 *");
        expect(stage.notified).toBe(0);
        expect(control.getOutputs().field).toBe("Text");
    });

    it("is every word the field shows, from the resources", async () => {
        await start({ value: "Text" });

        const names = [...stage.container.querySelectorAll('[role="toolbar"] [role="group"]')].map((group) => group.getAttribute("aria-label"));

        expect(names).toEqual(
            [
                "Editor_TextStyle",
                "Editor_GroupFont",
                "Editor_GroupLists",
                "Editor_GroupInsert",
                "Editor_More",
                "Editor_GroupHistory",
                "Editor_ShowSigns",
            ].map(resourceValue),
        );
        expect(stage.container.querySelector('[role="toolbar"]')?.textContent).toContain(resourceValue("Editor_StyleText"));
        expect(stage.container.textContent).toContain(resourceValue("Editor_KeyboardHint"));
    });
});

describe("two controls on one form", () => {
    it("keep their own text and their own ids", async () => {
        const second = document.createElement("div");
        document.body.appendChild(second);
        const one = await start({ value: "eins" });
        const two = await start({ value: "zwei" }, second);

        type(" und mehr");
        const ids = [stage.container, second].map((root) => root.querySelector(".cm-content")?.getAttribute("aria-describedby"));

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
        "Editor_Placeholder",
        "Editor_MaskedValue",
        "Editor_OfflineNotice",
        "Editor_IncompleteNotice",
        "Editor_UnavailableNotice",
        "Editor_OtherVersionNotice",
        "Editor_OutsidePartlyNotice",
        "Editor_OutsideReplacedNotice",
        "Editor_NotStoredNotice",
        "Editor_NotStoredAnyMoreNotice",
        "Editor_NotStoredLockedNotice",
        "Editor_OfflineLockedNotice",
        "Editor_CharactersLeft",
        "Editor_PlainTooLong",
        "Editor_PlainUnreadable",
        "Editor_PlainLimit",
        "Editor_PlainError",
        "Editor_NearLimit",
        "Editor_ColumnFull",
        "Editor_DroppedTooLong",
        "Editor_DroppedFormatting",
        "Editor_FormatNotPossible",
        "Editor_FormatInCode",
        "Editor_FormatInTable",
        "Editor_Toolbar",
        "Editor_ControlKey",
        "Editor_Bold",
        "Editor_Italic",
        "Editor_Strikethrough",
        "Editor_Highlight",
        "Editor_Code",
        "Editor_BoldLetter",
        "Editor_ItalicLetter",
        "Editor_BulletList",
        "Editor_OrderedList",
        "Editor_TaskList",
        "Editor_Quote",
        "Editor_Rule",
        "Editor_Undo",
        "Editor_Redo",
        "Editor_Link",
        "Editor_LinkEdit",
        "Editor_LinkText",
        "Editor_LinkAddress",
        "Editor_LinkApply",
        "Editor_LinkRemove",
        "Editor_LinkCancel",
        "Editor_LinkRefused",
        "Editor_PasteTooLarge",
        "Editor_PasteOverLimit",
        "Editor_PasteFailed",
        "Editor_KeyboardHint",
        "Editor_Image",
        "Editor_ImageNoText",
        "Editor_LinkBlocked",
        "Editor_OpenLinkHint",
        "Editor_Task",
        "Editor_HintNote",
        "Editor_HintTip",
        "Editor_HintImportant",
        "Editor_HintWarning",
        "Editor_HintCaution",
        "Editor_People",
        "Editor_Searching",
        "Editor_NoResults",
        "Editor_LookupFailed",
        "Editor_MoreResults",
        "Editor_SuggestionCount",
        "Editor_SuggestionCountOne",
        "Editor_MentionsUnavailableNotice",
        "Editor_NotToldAccount",
        "Editor_NotToldRecently",
        "Editor_NotToldFieldFull",
        "Editor_NotToldHourFull",
        "Editor_NotToldNotAvailable",
        "Editor_NotToldTurnedOff",
        "Editor_NotToldOther",
        "Editor_OpenPerson",
        "Editor_OpenPersonHint",
        "Editor_OpenPersonKeys",
        "Editor_MentionSameName",
        "Editor_MentionTooLong",
        "Editor_MentionTooMany",
        "Editor_MentionUnusableName",
        "Editor_MentionReadOtherwise",
        "Editor_TextStyle",
        "Editor_TextStyleHint",
        "Editor_StyleText",
        "Editor_StyleHeadingLarge",
        "Editor_StyleHeading",
        "Editor_StyleHeadingSmall",
        "Editor_GroupFont",
        "Editor_GroupLists",
        "Editor_GroupInsert",
        "Editor_GroupHistory",
        "Editor_More",
        "Editor_Mention",
        "Editor_MentionHint",
        "Editor_MentionWho",
        "Editor_MentionNotPossible",
        "Editor_MentionInCode",
        "Editor_ShowSigns",
        "Editor_FooterMention",
        "Editor_FooterSigns",
        "Editor_FooterReadOnly",
        "Editor_InsertImage",
        "Editor_InsertImageHint",
        "Editor_ImagePastedName",
        "Editor_ImageWaiting",
        "Editor_ImageUploading",
        "Editor_ImageInserted",
        "Editor_ImageCancel",
        "Editor_ImageCancelUpload",
        "Editor_ImageCancelled",
        "Editor_ImageDismiss",
        "Editor_ImageDismissFailure",
        "Editor_ImageLoading",
        "Editor_ImageWrongType",
        "Editor_ImageTooLarge",
        "Editor_ImageEmpty",
        "Editor_ImageUnreadable",
        "Editor_ImageNoTable",
        "Editor_ImageNoRights",
        "Editor_ImageRefused",
        "Editor_ImageUnreachable",
        "Editor_ImageTimeout",
        "Editor_ImageFailed",
        "Editor_ImageTooMany",
        "Editor_ImageNotHere",
        "Editor_ImageColumnFull",
        "Editor_ImageTooLong",
        "Editor_ImageNoFormatting",
        "Editor_ImageLocked",
        "Editor_ImageInterrupted",
        "Editor_ImageHidden",
        "Editor_ImageHiddenNoTable",
        "Editor_ImageGone",
        "Editor_ImageHiddenUnreachable",
        "Editor_ImageHiddenNoImage",
    ];

    it("are every string the control asks for, in both languages", () => {
        const source = fs.readFileSync(path.join(__dirname, "..", "MentionControl", "index.ts"), "utf8");
        const asked = [...source.matchAll(/(?:text|getString)\("([A-Za-z_]+)"\)/g)].map((match) => match[1] ?? "");

        expect([...new Set(asked)].sort()).toEqual([...editorKeys].sort());
        for (const key of asked) {
            expect({ key, english: (english.get(key) ?? "").length > 0, german: (german.get(key) ?? "").length > 0 }).toEqual({ key, english: true, german: true });
        }
    });

    it("are, with the texts the manifest names, all there are, in both languages alike", () => {
        const manifest = fs.readFileSync(path.join(__dirname, "..", "MentionControl", "ControlManifest.Input.xml"), "utf8");
        const named = [...manifest.matchAll(/(?:display-name|description)-key="([^"]+)"/g)].map((match) => match[1] ?? "");

        // The control and each of its properties: a name and a description.
        expect(named.length).toBeGreaterThan(10);
        expect(named.filter((key) => key.endsWith("_Display_Key"))).toHaveLength(named.length / 2);
        for (const strings of [english, german]) {
            expect([...strings.keys()].sort()).toEqual([...new Set([...named, ...editorKeys])].sort());
            expect(named.filter((key) => (strings.get(key) ?? "").trim() === "")).toEqual([]);
        }
    });

    it("keep the placeholder in the strings that take a value", () => {
        for (const key of ["Editor_CharactersLeft", "Editor_PlainTooLong", "Editor_DroppedTooLong", "Editor_NearLimit", "Editor_Image", "Editor_SuggestionCount", "Editor_SuggestionCountOne", "Editor_OpenPerson", "Editor_OpenPersonHint"]) {
            expect(english.get(key)).toContain("{0}");
            expect(german.get(key)).toContain("{0}");
        }
    });

    it("say of an image on its way that saving has to wait, and of one that did not make it what to do", () => {
        for (const [strings, wait, again] of [
            [english, /Please wait before you save\.$/, /Please try again\.$/],
            [german, /Bitte erst danach speichern\.$/, /Bitte erneut versuchen\.$/],
        ] as const) {
            expect(strings.get("Editor_ImageUploading")).toMatch(wait);
            for (const key of ["Editor_ImageUnreachable", "Editor_ImageTimeout", "Editor_ImageFailed"]) {
                expect(strings.get(key)).toMatch(again);
            }
            for (const key of ["Waiting", "Uploading", "CancelUpload", "Unreachable", "Timeout"]) {
                expect(strings.get(`Editor_Image${key}`)).toContain("{0}");
            }
            // The name somebody hears starts with what the button shows.
            expect(strings.get("Editor_ImageCancelUpload")).toMatch(new RegExp(`^${strings.get("Editor_ImageCancel") ?? "-"}: `));
        }
    });

    it("take a value as the characters it is: a dollar sign is no pattern", async () => {
        await start({ value: "Zeile" });

        type("\n\n![a$$b $& c](bild.png)");

        expect(stage.container.querySelector(".cm-ay-image")?.textContent).toBe(
            resourceValue("Editor_Image").split("{0}").join("a$$b $& c"),
        );
    });

    it("are translated, not copied", () => {
        // These are the same word in both.
        const shared = ["Editor_MaskedValue", "Editor_Task", "Editor_Code", "Editor_Link", "Editor_LinkText"];
        for (const key of editorKeys.filter((name) => !shared.includes(name))) {
            expect({ key, same: english.get(key) === german.get(key) }).toEqual({ key, same: false });
        }
    });

    it("say that the companion column of 1.x is not used and stays empty", () => {
        expect(english.get("MentionMetadata_Desc_Key")).toMatch(/^No longer used, leave empty\./);
        expect(german.get("MentionMetadata_Desc_Key")).toMatch(/^Nicht mehr verwendet, leer lassen\./);
    });

    it("tell a maker of formatting and mentions, and promise nothing about Teams", () => {
        for (const strings of [english, german]) {
            expect(strings.get("MentionControl_Desc_Key")).toMatch(/format/i);
            expect(strings.get("MentionControl_Desc_Key")).toMatch(/(?:mention|erwähn).*@/i);
            expect(strings.get("MentionControl_Desc_Key")).not.toMatch(/teams/i);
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

    /** The source without its comments, which may name what the code must not use. */
    function codeOf(file: string): string {
        return ts.transpile(fs.readFileSync(path.join(root, file), "utf8"), {
            jsx: ts.JsxEmit.React,
            removeComments: true,
            target: ts.ScriptTarget.ESNext,
        });
    }

    it("is the editor, what the editor is built from, and the connection to the tool table", () => {
        const files = reached();

        expect(files).toEqual(expect.arrayContaining(["MentionControl/fieldConnection.ts", "src/textfield/textFieldController.ts", "src/services/text/transport.ts"]));
        expect(files).toEqual(expect.arrayContaining(["MentionControl/index.ts", "src/components/MarkdownField.tsx", "src/components/MarkdownEditor.tsx", "src/editor/setup.ts", "src/domain/plainText.ts", "src/domain/pasteToMarkdown.ts", "src/domain/urlPolicy.ts"]));
        expect(files.length).toBeGreaterThan(20);
    });

    it("is the images as well, from the button to the table they are kept in", () => {
        expect(reached()).toEqual(
            expect.arrayContaining(["src/components/ImagePicker.tsx", "src/editor/images/images.ts", "src/services/images/pictureElement.ts", "src/services/images/richTextFiles.ts"]),
        );
    });

    it("keeps nothing in the browser, in none of the files it reaches", () => {
        const storage = /sessionStorage|localStorage|indexedDB|document\.cookie|caches\.open/;
        const files = reached();

        expect(files.filter((file) => storage.test(codeOf(file)))).toEqual([]);
        // The rule is worth nothing if the walk stops at the editor's door.
        expect(files.filter((file) => file.startsWith(`src${path.sep}domain${path.sep}`)).length).toBeGreaterThan(3);
    });

    it("is nothing of the fake the tests answer with", () => {
        expect(reached().filter((file) => file.split(path.sep).includes("fake"))).toEqual([]);
    });

    it("is what mentions are made of now, and not the payload of 1.x, which only the server reads", () => {
        const mention = /mention(?!Control)|userSearch/i;
        const picker = `src${path.sep}editor${path.sep}mentions${path.sep}`;
        const found = reached().filter((file) => mention.test(file));

        expect(found.filter((file) => !file.startsWith(picker)).map((file) => file.split(path.sep).join("/"))).toEqual([
            "src/domain/mentionDirectory.ts",
            "src/domain/mentionText.ts",
            "src/domain/mentionTypes.ts",
            "src/domain/userSearch.ts",
            "src/services/dataverseUserSearchService.ts",
        ]);
        expect(found.filter((file) => file.startsWith(picker)).length).toBeGreaterThan(5);
        // The server names this one as the format it reads, so it is still there.
        expect(fs.existsSync(path.join(root, "src", "domain", "mentionMetadata.ts"))).toBe(true);
    });
});
