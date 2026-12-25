/** One press deletes a mention as a whole, and leaves nothing of it behind. */
import { deleteGroupBackward, deleteLineBoundaryBackward, redo, undo } from "@codemirror/commands";

import * as emphasis from "../../src/editor/mentions/emphasis";
import { press, take, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, ERIKA, Field, personOf } from "./support";

afterEach(() => {
    jest.restoreAllMocks();
    unmountAll();
});

const PEOPLE = [personOf(DANA), personOf(DANA_WINTER), personOf(ERIKA)];

/** A field with the caret at the stroke. */
function at(marked: string, formatting: boolean): Field {
    const field = new Field(marked.replace("¦", ""), { formatting, people: PEOPLE });
    field.caret(marked.indexOf("¦"));
    return field;
}

/** The text with a stroke where the caret stands. */
function marked(field: Field): string {
    return `${field.doc.slice(0, field.head)}¦${field.doc.slice(field.head)}`;
}

const KINDS = [
    ["with formatting", true],
    ["without formatting", false],
] as const;

describe.each(KINDS)("a field %s", (_name, formatting) => {
    it.each([
        ["Hallo @Dana Winter¦", "Hallo ¦"],
        ["Hallo @Dana Win¦ter und", "Hallo ¦und"],
        ["Hallo @Dana Winter¦ und", "Hallo ¦und"],
        ["Hallo @¦Dana Winter und", "Hallo ¦und"],
        ["(@Dana¦)", "(¦)"],
        ["@Dana¦ und", "¦ und"],
        ["@Dana, @Erika Muster¦", "@Dana, ¦"],
        ["eins\n@Dana¦\nzwei", "eins\n¦\nzwei"],
    ])("Backspace: %j becomes %j", (before, after) => {
        const field = at(before, formatting);
        press(field.view, "Backspace");
        expect(marked(field)).toBe(after);
    });

    it.each([
        ["Hallo ¦@Dana Winter", "Hallo ¦"],
        ["Hallo @Dana Win¦ter und", "Hallo ¦und"],
        ["Hallo ¦@Dana und", "Hallo ¦und"],
    ])("Delete: %j becomes %j", (before, after) => {
        const field = at(before, formatting);
        press(field.view, "Delete");
        expect(marked(field)).toBe(after);
    });

    it.each([
        ["Backspace", "Hallo ¦@Dana", "Hallo¦@Dana"],
        ["Delete", "@Dana¦ und", "@Dana¦und"],
        ["Backspace", "Hallo @Danas¦", "Hallo @Dana¦"],
        ["Backspace", "Hallo x@Dana¦", "Hallo x@Dan¦"],
        ["Backspace", "Hallo @Niemand¦", "Hallo @Nieman¦"],
    ])("%s keeps its meaning beside a mention: %j becomes %j", (key, before, after) => {
        const field = at(before, formatting);
        press(field.view, key);
        expect(marked(field)).toBe(after);
    });

    it("deletes a character as anywhere else when what belongs to the name cannot be found out", () => {
        const field = at("Hallo @Dana Winter¦ und", formatting);
        jest.spyOn(emphasis, "emphasisAt").mockImplementation(() => {
            throw new Error("not to be had");
        });

        press(field.view, "Backspace");

        expect(marked(field)).toBe("Hallo @Dana Winte¦ und");
    });

    it.each(["*@Dana Winter¦", "**@Dana Winter*¦", "Hallo **@Dana Winter¦"])("keeps the name when a sign typed behind it is taken back: %s", (before) => {
        const field = at(before, formatting);
        field.type("*");
        press(field.view, "Backspace");
        expect(marked(field)).toBe(before);
        expect(field.names).toEqual(["Dana Winter"]);
        press(field.view, "Backspace");
        undo(field.view);
        expect(field.doc).toBe(before.replace("¦", ""));
        expect(field.names).toEqual(["Dana Winter"]);
    });

    it("takes the whole name when a word of it is deleted", () => {
        const field = at("Hallo @Dana Winter¦", formatting);
        deleteGroupBackward(field.view);
        expect(marked(field)).toBe("Hallo ¦");
    });

    it("takes the whole name when the line is deleted up to the caret in it", () => {
        const field = at("Hallo @Dana Win¦ter und", formatting);
        deleteLineBoundaryBackward(field.view);
        expect(field.doc.trimStart()).toBe("und");
        expect(field.names).toEqual([]);
    });

    it("takes just what was selected", () => {
        const field = at("Hallo @Dana Winter¦", formatting);
        field.select(11, 18);
        press(field.view, "Backspace");
        // What is left names somebody else.
        expect(field.doc).toBe("Hallo @Dana");
        expect(field.names).toEqual(["Dana"]);
    });

    it("cuts just what was selected", async () => {
        const field = at("Hallo @Dana Winter¦", formatting);
        field.select(14, 18);
        await take(field.view, "cut");
        expect(field.doc).toBe("Hallo @Dana Wi");
    });

    it("is one step in the history, whatever was deleted right before", () => {
        const field = at("Hallo @Dana Winter x¦", formatting);
        press(field.view, "Backspace");
        press(field.view, "Backspace");
        press(field.view, "Backspace");
        expect(field.doc).toBe("Hallo ");
        expect(field.names).toEqual([]);

        undo(field.view);
        expect(field.doc).toBe("Hallo @Dana Winter");
        expect(field.names).toEqual(["Dana Winter"]);
        redo(field.view);
        expect(field.doc).toBe("Hallo ");
    });

    it.each([
        ["a part of the name", 12],
        ["all of it", 6],
    ])("takes the name when the keyboard of a screen deletes %s at once", (_what, from) => {
        // Which the editor takes for typing.
        const field = at("Hallo @Dana Winter¦ und", formatting);
        field.view.dispatch({ changes: { from, to: 18 }, userEvent: "input.type" });
        expect(marked(field)).toBe("Hallo ¦und");
    });

    it("takes just what was selected, whatever the editor calls it", () => {
        const field = at("Hallo @Dana Winter¦", formatting);
        field.select(11, 18);
        field.view.dispatch({ changes: { from: 11, to: 18 }, userEvent: "input.type" });
        expect(field.doc).toBe("Hallo @Dana");
    });

    it.each([
        ["what is written over a part of a name", { from: 12, to: 18, insert: "x" }, "Hallo @Dana x und"],
        ["what goes away from elsewhere", { from: 9, to: 11 }, "Hallo @Da Winter und"],
    ])("leaves alone %s", (_what, changes, after) => {
        const field = at("Hallo @Dana Winter¦ und", formatting);
        field.view.dispatch({ changes, userEvent: "input.type" });
        expect(field.doc).toBe(after);
    });

    it("takes no more than the line up to the caret when a name ends there", () => {
        const field = at("Hallo @Dana¦ und", formatting);
        deleteLineBoundaryBackward(field.view);
        expect(marked(field)).toBe("¦ und");
    });

    it("deletes a mention while mentions are turned off", () => {
        const field = new Field("Hallo @Dana", { formatting, people: PEOPLE, setup: { enabled: () => false } });
        press(field.view, "Backspace");
        expect(field.doc).toBe("Hallo ");
    });
});

describe("in a field with formatting", () => {
    it.each([
        // The signs around a name that was all there was between them go along.
        ["Hallo **@Dana¦** und", "Hallo ¦und"],
        ["Hallo ***@Dana¦***", "Hallo ¦"],
        ["Hallo ~~@Dana¦~~ und", "Hallo ¦und"],
        ["Hallo ==@Dana¦== und", "Hallo ¦und"],
        // A blank next to a sign would end what the sign began.
        ["**@Dana¦ danke**", "**¦danke**"],
        ["**danke @Dana¦**", "**danke¦**"],
        ["**a @Dana¦ b**", "**a ¦b**"],
        // A name that is partly bold takes the bold along.
        ["Hallo @Dana **Winter¦** und", "Hallo ¦und"],
        ["Hallo **@Dana** Winter¦ und", "Hallo ¦und"],
        ["Hallo @Dana **Winter¦ und** mehr", "Hallo ¦und mehr"],
        ["**a @Dana** Winter¦ b", "a ¦b"],
        // What hides in front of the sign, and inside the name.
        ["Hallo \\@Dana¦ und", "Hallo ¦und"],
        ["# @Dana¦", "# ¦"],
        ["- @Dana¦", "- ¦"],
        ["| a |\n|---|\n| @Dana¦ |", "| a |\n|---|\n| ¦|"],
    ])("%j becomes %j", (before, after) => {
        const field = at(before, true);
        press(field.view, "Backspace");
        expect(marked(field)).toBe(after);
        expect(field.names).toEqual([]);
    });

    // White space next to a sign ends what the sign began, whatever kind it is. What is left of the text keeps its formatting.
    it.each([
        ["**@Dana¦\ndanke**", "¦\n**danke**"],
        ["*@Dana¦\ndanke*", "¦\n*danke*"],
        ["~~@Dana¦\ndanke~~", "¦\n~~danke~~"],
        ["==@Dana¦\ndanke==", "¦\n==danke=="],
        ["**Bitte:\n@Dana¦**", "**Bitte:**\n¦"],
        ["> **@Dana¦\n> danke**", "> ¦\n> **danke**"],
        ["> **Bitte:\n> @Dana¦**", "> **Bitte:**\n>¦"],
        ["***@Dana¦\ndanke***", "¦\n***danke***"],
        ["**a *b\n@Dana¦* c**", "**a *b***\n¦ **c**"],
        ["**@Dana¦\u00a0danke**", "**¦danke**"],
        ["**danke\u00a0@Dana¦**", "**danke¦**"],
    ])("leaves no sign behind that formats nothing any more: %j becomes %j", (before, after) => {
        const field = at(before, true);
        press(field.view, "Backspace");
        expect(marked(field)).toBe(after);
        undo(field.view);
        expect(field.doc).toBe(before.replace("¦", ""));
    });

    it.each([
        ["Hallo `@Dana¦` und", "Hallo ¦und"],
        ["Hallo `a @Dana¦` und", "Hallo `a¦` und"],
    ])("takes the signs of code along like others: %j becomes %j", (before, after) => {
        const field = at(before, true);
        press(field.view, "Backspace");
        expect(marked(field)).toBe(after);
    });

    it.each([
        ["Backspace", "Hallo **@Dana**¦ und", "Hallo ¦und"],
        ["Backspace", "Hallo **@Dana*¦* und", "Hallo ¦und"],
        ["Backspace", "Hallo ***@Dana***¦", "Hallo ¦"],
        ["Delete", "Hallo ¦**@Dana** und", "Hallo ¦und"],
        // Nobody sees them, so the key means the name also where there is more between them.
        ["Backspace", "**a @Dana**¦", "**a¦**"],
        ["Delete", "¦**@Dana a**", "**¦a**"],
    ])("%s on the signs around a name: %j becomes %j", (key, before, after) => {
        const field = at(before, true);
        press(field.view, key);
        expect(marked(field)).toBe(after);
    });

    it("takes the signs along when the line is deleted up to the caret behind the name", () => {
        const field = at("Hallo **@Dana¦** und", true);
        deleteLineBoundaryBackward(field.view);
        expect(marked(field)).toBe("¦ und");
    });

    it("deletes a name with signs of its own as a whole", () => {
        const field = new Field("Hallo @Dana \\[IT\\] und", { people: [{ name: "Dana [IT]", userId: DANA.id }] });
        field.caretBehind("IT");
        press(field.view, "Backspace");
        expect(field.doc).toBe("Hallo und");
    });
});
