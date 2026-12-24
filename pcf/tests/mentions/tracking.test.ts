/** Who stands in the text of the editor, kept in step with it, and told about. */
import { redo, undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH } from "../../src/domain/plainText";
import { fieldReading } from "../../src/editor/fieldState";
import { press, take, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, ERIKA, Field, OTHER_DANA_WINTER, personOf } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

const KINDS = [
    ["with formatting", true],
    ["without formatting", false],
] as const;

describe.each(KINDS)("a field %s", (_name, formatting) => {
    it("knows who stands in the text it starts with, and tells nobody", () => {
        const field = new Field("Hallo @Dana und @Erika Muster", {
            formatting,
            people: [personOf(ERIKA), personOf(DANA), personOf(DANA_WINTER)],
        });
        expect(field.shown).toEqual(["@Dana", "@Erika Muster"]);
        expect(field.names).toEqual(["Dana", "Erika Muster"]);
        expect(field.changes).toEqual([]);
        expect(
            Array.from(field.view.dom.querySelectorAll(".cm-ay-mention")).map((element) => element.textContent),
        ).toEqual(["@Dana", "@Erika Muster"]);
    });

    it("tells once when somebody drops out of the text, and not about other changes", () => {
        const field = new Field("Hallo @Dana und mehr", { formatting, people: [personOf(DANA)] });
        field.type("!");
        field.caret(0);
        field.type("x");
        expect(field.changes).toEqual([]);
        expect(field.shown).toEqual(["@Dana"]);

        field.caretBehind("@Dana");
        field.type("s");
        expect(field.shown).toEqual([]);
        expect(field.changes).toEqual([{ directory: [], picked: null }]);

        press(field.view, "Backspace");
        expect(field.changes).toEqual([
            { directory: [], picked: null },
            { directory: [personOf(DANA)], picked: null },
        ]);
    });

    describe.each([
        ["at the start of the text", ""],
        ["behind a word and a space", "Hallo "],
    ])("a mention %s", (_where, text) => {
        it.each(["(", "[", "{", ">", " ", "\t", "\n"])("stays one when %j is typed in front of it", (before) => {
            const field = new Field(`${text}@Dana`, { formatting, people: [personOf(DANA)] });
            field.caret(text.length);
            field.type(before);
            expect(field.names).toEqual(["Dana"]);
            expect(field.changes).toEqual([]);
        });

        it.each(["x", "email", "."])("is none any more when %j is typed in front of it, and is one again without that", (before) => {
            const field = new Field(`${text}@Dana`, { formatting, people: [personOf(DANA)] });
            field.caret(text.length);
            field.type(before);
            expect(field.doc).toBe(`${text}${before}@Dana`);
            expect(field.shown).toEqual([]);
            expect(field.changes).toEqual([{ directory: [], picked: null }]);

            for (let left = before.length; left > 0; left--) {
                press(field.view, "Backspace");
            }
            expect(field.shown).toEqual(["@Dana"]);
            expect(field.changes.at(-1)).toEqual({ directory: [personOf(DANA)], picked: null });
        });
    });

    it("keeps somebody who stands there twice as long as one of the two is left, and tells nobody of the other", () => {
        const field = new Field("@Dana und @Dana", { formatting, people: [personOf(DANA)] });
        press(field.view, "Backspace");
        expect(field.shown).toEqual(["@Dana"]);
        expect(field.changes).toEqual([]);

        field.caretBehind("@Dana");
        press(field.view, "Backspace");
        expect(field.shown).toEqual([]);
        expect(field.changes).toEqual([{ directory: [], picked: null }]);
    });

    it("loses a mention whose space in front is deleted, and has it back with the next", () => {
        const field = new Field("Hallo @Dana", { formatting, people: [personOf(DANA)] });
        field.caret(6);
        press(field.view, "Backspace");
        expect(field.doc).toBe("Hallo@Dana");
        expect(field.names).toEqual([]);
        field.type(" ");
        expect(field.names).toEqual(["Dana"]);
    });

    it("gives the person back when a pick is undone and done again, and counts it as one pick", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        undo(field.view);
        expect(field.doc).toBe("Hallo @Da");
        expect(field.names).toEqual([]);
        redo(field.view);
        expect(field.doc).toBe("Hallo @Dana ");
        expect(field.names).toEqual(["Dana"]);

        expect(field.changes).toEqual([
            { directory: [personOf(DANA)], picked: personOf(DANA) },
            { directory: [], picked: null },
            { directory: [personOf(DANA)], picked: null },
        ]);
    });

    it("gives the name back to whoever had it when a pick is undone", async () => {
        const field = new Field("@Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
        press(field.view, "Backspace");
        press(field.view, "Backspace");
        expect(field.doc).toBe("");
        await field.ask("@Da", [OTHER_DANA_WINTER]);
        press(field.view, "Enter");
        expect(field.changes.at(-1)?.directory).toEqual([personOf(OTHER_DANA_WINTER)]);

        while (undo(field.view)) {
            // Back to the text the field started with.
        }
        expect(field.doc).toBe("@Dana Winter ");
        expect(field.changes.at(-1)?.directory).toEqual([personOf(DANA_WINTER)]);

        while (redo(field.view)) {
            // And forth again.
        }
        expect(field.changes.at(-1)?.directory).toEqual([personOf(OTHER_DANA_WINTER)]);
    });

    it("keeps somebody who is cut and pasted elsewhere", async () => {
        const field = new Field("Hallo @Dana und mehr", { formatting, people: [personOf(DANA)] });
        field.select(6, 12);
        const { "text/plain": text = "" } = await take(field.view, "cut");
        expect(field.names).toEqual([]);
        field.caret(field.doc.length);
        field.view.dispatch(field.view.state.replaceSelection(` ${text}`), { userEvent: "input.paste" });
        expect(field.names).toEqual(["Dana"]);
    });

    it("leaves a name nobody knows as text", () => {
        const field = new Field("", { formatting });
        field.view.dispatch(field.view.state.replaceSelection("@Dana und @Erika Muster"), { userEvent: "input.paste" });
        expect(field.names).toEqual([]);
        expect(field.view.dom.querySelector(".cm-ay-mention")).toBeNull();
    });

    it("counts a known name that is typed by hand", () => {
        const field = new Field("Hallo ", { formatting, people: [personOf(DANA)] });
        field.type("@Dana");
        expect(field.changes).toEqual([{ directory: [personOf(DANA)], picked: null }]);
    });

    it("asks who belongs to the text when it is handed the same text anew", () => {
        const field = new Field("Hallo @Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
        field.takeUp([personOf(OTHER_DANA_WINTER)]);
        expect(field.changes).toEqual([{ directory: [personOf(OTHER_DANA_WINTER)], picked: null }]);
    });

    it("asks who belongs to the text when it is built and when a revision is taken up, and never else", async () => {
        // Somebody else already belongs to a text that waits for the user to leave the field.
        const field = new Field("Hallo @Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
        expect(field.timesAsked).toBe(1);
        field.people = [personOf(OTHER_DANA_WINTER)];
        field.view.dispatch({});
        field.view.dispatch({ selection: { anchor: 0 } });
        field.caret(field.doc.length);
        await field.ask("@Er", [ERIKA]);
        press(field.view, "Enter");
        undo(field.view);
        redo(field.view);
        press(field.view, "Backspace");
        expect(field.timesAsked).toBe(1);
        expect(field.changes.flatMap(({ directory }) => directory)).not.toContainEqual(personOf(OTHER_DANA_WINTER));

        field.takeUp(field.people);
        expect(field.timesAsked).toBe(2);
        expect(field.changes.at(-1)?.directory[0]).toEqual(personOf(OTHER_DANA_WINTER));
    });

    it("keeps whoever was picked when it is handed the same text anew", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.takeUp([personOf(ERIKA)]);
        expect(field.names).toEqual(["Dana"]);
        expect(field.changes).toHaveLength(1);
    });

    it("does not take the word of a directory that was told before over a pick", async () => {
        const field = new Field("@Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
        press(field.view, "Backspace");
        press(field.view, "Backspace");
        await field.ask("@Da", [OTHER_DANA_WINTER]);
        press(field.view, "Enter");
        const told = field.changes.length;

        // The same people as at the start, in a list made anew.
        field.takeUp([personOf(DANA_WINTER)]);
        expect(field.changes).toHaveLength(told);
        expect(field.changes.at(-1)?.directory).toEqual([personOf(OTHER_DANA_WINTER)]);
    });

    it("keeps those it was told of meanwhile when a pick is undone", async () => {
        const field = new Field("@Erika Muster und ", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.takeUp([personOf(ERIKA)]);
        expect(field.names).toEqual(["Erika Muster", "Dana"]);

        undo(field.view);
        expect(field.names).toEqual(["Erika Muster"]);
        redo(field.view);
        expect(field.names).toEqual(["Erika Muster", "Dana"]);
    });

    it("does not go back to whom a name meant before it was told of somebody else", async () => {
        const field = new Field("Hallo @Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
        await field.ask("@Er", [ERIKA]);
        press(field.view, "Enter");
        field.takeUp([personOf(OTHER_DANA_WINTER), personOf(ERIKA)]);

        undo(field.view);
        expect(field.changes.at(-1)).toEqual({ directory: [personOf(OTHER_DANA_WINTER)], picked: null });
        redo(field.view);
        expect(field.changes.at(-1)).toEqual({
            directory: [personOf(OTHER_DANA_WINTER), personOf(ERIKA)],
            picked: null,
        });
    });

    it("tells of every pick, also of somebody who stands there already", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        expect(field.changes).toEqual([
            { directory: [personOf(DANA)], picked: personOf(DANA) },
            { directory: [personOf(DANA)], picked: personOf(DANA) },
        ]);
    });
});

describe("a field with formatting", () => {
    it("knows people in the capitals of a level 1 heading by the name they have", async () => {
        const field = new Field("# Für ", {});
        await field.ask("@We", [{ ...DANA, name: "Dana Weiß" }]);
        press(field.view, "Enter");
        expect(field.doc).toBe("# Für @Dana Weiß ");
        expect(field.plainText.trimEnd()).toBe("FÜR @DANA WEISS");
        expect(field.changes).toEqual([
            { directory: [{ name: "Dana Weiß", userId: DANA.id }], picked: { name: "Dana Weiß", userId: DANA.id } },
        ]);

        // As a paragraph and as a heading again.
        field.view.dispatch({ changes: { from: 0, to: 2 } });
        field.view.dispatch({ changes: { from: 0, insert: "# " } });
        expect(field.changes).toHaveLength(1);
        expect(field.shown).toEqual(["@Dana Weiß"]);
    });

    it("shows a mention with everything it is written with", () => {
        const people = [{ name: "Dana [IT]", userId: DANA.id }, personOf(DANA_WINTER)];
        const field = new Field("Hallo \\@Dana \\[IT\\] und @Dana **Winter**!", { people });
        expect(field.shown).toEqual(["\\@Dana \\[IT\\]", "@Dana **Winter"]);
    });

    it("reads a name in code like any other, and none in a link address", () => {
        const field = new Field("`x @Dana` und [a](https://example.com/@Dana)", { people: [personOf(DANA)] });
        // What the plain text says counts, and it says the code without its signs.
        expect(field.shown).toEqual(["@Dana"]);
    });

    it("goes on in the plain text when the field loses its formatting, and undoes it", () => {
        const text = `Hallo **@Dana** ${"a".repeat(MAX_TEXT_LENGTH - 20)}`;
        const field = new Field(text, { people: [personOf(DANA)] });
        expect(field.names).toEqual(["Dana"]);
        field.view.dispatch(field.view.state.replaceSelection("b".repeat(50)), { userEvent: "input.paste" });
        expect(field.view.state.field(fieldReading).kind).toBe("plain");
        expect(field.shown).toEqual(["@Dana"]);
        expect(field.changes).toEqual([]);
        undo(field.view);
        expect(field.view.state.field(fieldReading).kind).toBe("formatted");
        expect(field.shown).toEqual(["@Dana"]);
        expect(field.changes).toEqual([]);
    });
});
