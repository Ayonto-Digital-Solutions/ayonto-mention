/** Where the caret stands at a name with its round sign: in front of the sign or in the name, and never between the two. */
import { cursorCharLeft, cursorCharRight, selectCharRight } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";

import * as preview from "../../src/editor/preview";
import { reconfigure } from "../../src/editor/setup";
import { press, setupFor, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, Field, personOf } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.restoreAllMocks();
    unmountAll();
    jest.useRealTimers();
});

const PEOPLE = [personOf(DANA), personOf(DANA_WINTER)];

/** The text with a stroke where the caret stands. */
function marked(field: Field): string {
    return `${field.doc.slice(0, field.head)}¦${field.doc.slice(field.head)}`;
}

/** A field with the caret at the stroke. */
function at(text: string, formatting = true, people = PEOPLE): Field {
    const field = new Field(text.replace("¦", ""), { formatting, people });
    field.view.dispatch({ selection: { anchor: text.indexOf("¦") }, filter: false });
    expect(marked(field)).toBe(text);
    return field;
}

function click(field: Field, position: number): void {
    field.view.dispatch({ selection: { anchor: position }, userEvent: "select.pointer" });
}

/** A finger on a screen: the browser puts the caret there, and the editor sees where it has come to be. */
function tap(field: Field, position: number): void {
    field.view.dispatch({ selection: { anchor: position }, userEvent: "select" });
}

describe.each([
    ["with formatting", true],
    ["without formatting", false],
] as const)("a field %s", (_kind, formatting) => {
    it("puts the caret in front of the sign on a click behind it, wherever it was before", () => {
        for (const before of ["¦Hallo @Dana und", "Hallo @Dana und¦", "Hallo @Da¦na und", "Hallo ¦@Dana und"]) {
            for (const put of [click, tap]) {
                const field = at(before, formatting);
                // Moving the mouse while it is pressed asks for the same place again and again.
                for (let time = 0; time < 3; time++) {
                    put(field, 7);
                    expect(marked(field)).toBe("Hallo ¦@Dana und");
                }
            }
        }
    });

    it("leaves the name a mention when somebody writes there", () => {
        const field = at("Hallo @Dana und¦", formatting);
        click(field, 7);
        field.type("an ");
        expect(field.doc).toBe("Hallo an @Dana und");
        expect(field.names).toEqual(["Dana"]);
    });

    it("goes over the sign with the first letter, in both directions", () => {
        const field = at("Hallo¦ @Dana und", formatting);
        const places = ["Hallo ¦@Dana und", "Hallo @D¦ana und", "Hallo @Da¦na und"];
        for (const place of places) {
            cursorCharRight(field.view);
            expect(marked(field)).toBe(place);
        }
        for (const place of ["Hallo @D¦ana und", "Hallo ¦@Dana und", "Hallo¦ @Dana und"]) {
            cursorCharLeft(field.view);
            expect(marked(field)).toBe(place);
        }
    });

    it("goes by words, the sign with the first one", () => {
        const field = at("¦Hallo @Dana Winter und", formatting);
        const goOn = (key: string): string => {
            press(field.view, key, { ctrlKey: true });
            return marked(field);
        };
        expect(Array.from({ length: 5 }, () => goOn("ArrowRight"))).toEqual([
            "Hallo¦ @Dana Winter und",
            "Hallo ¦@Dana Winter und",
            "Hallo @Dana¦ Winter und",
            "Hallo @Dana Winter¦ und",
            "Hallo @Dana Winter und¦",
        ]);
        expect(Array.from({ length: 4 }, () => goOn("ArrowLeft"))).toEqual([
            "Hallo @Dana Winter ¦und",
            "Hallo @Dana ¦Winter und",
            "Hallo ¦@Dana Winter und",
            "¦Hallo @Dana Winter und",
        ]);
    });

    it("goes behind a name of one letter", () => {
        const field = at("¦@Q und", formatting, [{ name: "Q", userId: DANA.id }]);
        cursorCharRight(field.view);
        expect(marked(field)).toBe("@Q¦ und");
    });

    it("takes a letter with its accent as one", () => {
        const field = at("¦@E\u0301lodie", formatting, [{ name: "E\u0301lodie", userId: DANA.id }]);
        cursorCharRight(field.view);
        expect(marked(field)).toBe("@E\u0301¦lodie");
    });

    it("stands on the side of the sign, and keeps the column of a key up or down", () => {
        const field = at("Hallo @Dana und¦", formatting);
        field.view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(7, -1, undefined, 42)]) });
        expect(marked(field)).toBe("Hallo ¦@Dana und");
        expect(field.view.state.selection.main).toMatchObject({ assoc: 1, goalColumn: 42 });
        cursorCharRight(field.view);
        expect(field.view.state.selection.main).toMatchObject({ head: 8, assoc: -1 });
    });

    it("leaves a selection as it is", () => {
        const field = at("Hallo ¦@Dana und", formatting);
        selectCharRight(field.view);
        expect(field.view.state.selection.main).toMatchObject({ from: 6, to: 7 });
        field.view.dispatch({ selection: EditorSelection.range(0, 7), userEvent: "select.pointer" });
        expect(field.view.state.selection.main).toMatchObject({ from: 0, to: 7 });
    });

    it("goes on into the name with an arrow when the sign alone was selected", () => {
        const field = at("Hallo ¦@Dana und", formatting);
        selectCharRight(field.view);
        cursorCharRight(field.view);
        expect(marked(field)).toBe("Hallo @D¦ana und");

        field.select(6, 7);
        cursorCharLeft(field.view);
        expect(marked(field)).toBe("Hallo ¦@Dana und");
    });

    it.each([
        ["at the start of the text", "@Dana und", 0],
        ["at the start of a line", "eins\n@Dana und", 5],
        ["right behind another", "@Dana Winter @Dana und", 13],
        ["in an entry of a list", "- @Dana", 2],
        ["in a quote", "> @Dana", 2],
        ["in a heading", "# @Dana", 2],
    ])("stands in front of a sign %s, and goes on from there", (_where, text, sign) => {
        const field = new Field(text, { formatting, people: PEOPLE });
        click(field, sign + 1);
        expect(field.head).toBe(sign);
        cursorCharRight(field.view);
        expect(field.head).toBe(sign + 2);
        cursorCharLeft(field.view);
        expect(field.head).toBe(sign);
    });

    it("does so in a name that is written from right to left", () => {
        const field = new Field("@أحمد مثال", { formatting, people: [{ name: "أحمد مثال", userId: DANA.id }] });
        expect(field.names).toEqual(["أحمد مثال"]);
        click(field, 1);
        expect(field.head).toBe(0);
        field.type("a ");
        expect(field.names).toEqual(["أحمد مثال"]);
    });

    it("is in front of a sign that comes to be by deleting next to it", () => {
        const field = at("Hallo @ ¦Dana und", formatting);
        expect(field.shown).toEqual([]);
        press(field.view, "Backspace");
        expect(field.shown).toEqual(["@Dana"]);
        expect(marked(field)).toBe("Hallo ¦@Dana und");
    });

    it("is in front of a sign that comes to be because the person is known now", () => {
        const field = at("Hallo @¦Dana und", formatting, []);
        field.takeUp(PEOPLE);
        expect(field.shown).toEqual(["@Dana"]);
        expect(marked(field)).toBe("Hallo ¦@Dana und");
    });

    it("stays behind an @ in front of a known name when the text is taken up as it is", () => {
        const field = at("Hallo ¦Dana und", formatting);
        field.type("@");
        expect(marked(field)).toBe("Hallo @¦Dana und");
        field.takeUp([...PEOPLE]);
        expect(marked(field)).toBe("Hallo @¦Dana und");
        field.type("K");
        expect(field.doc).toBe("Hallo @KDana und");
        expect(field.status).not.toBe("");
    });

    it("goes in front of the sign on the way back through a name that is asked for, and nobody is asked for any more", async () => {
        const field = at("Hallo ¦", formatting);
        await field.ask("@Dana", [DANA]);
        expect(field.shown).toEqual(["@Dana"]);
        expect(field.box).not.toBeNull();
        for (const place of ["Hallo @Dan¦a", "Hallo @Da¦na", "Hallo @D¦ana"]) {
            cursorCharLeft(field.view);
            expect(marked(field)).toBe(place);
        }
        cursorCharLeft(field.view);
        expect(marked(field)).toBe("Hallo ¦@Dana");
        expect(field.box).toBeNull();
    });

    it("stays behind the @ while people are asked for, also when a letter is taken back", async () => {
        const field = at("Hallo ¦Dana und", formatting);
        await field.ask("@D", [DANA_WINTER]);
        expect(field.box).not.toBeNull();
        press(field.view, "Backspace");
        expect(marked(field)).toBe("Hallo @¦Dana und");
        expect(field.box).not.toBeNull();
    });

    it("leaves the caret behind an @ that names nobody", () => {
        const field = at("Hallo @Niemand und¦", formatting);
        click(field, 7);
        expect(marked(field)).toBe("Hallo @¦Niemand und");
    });

    it("leaves the caret behind an @ that is typed in front of a known name, and people are asked for", async () => {
        const field = at("¦Dana", formatting);
        field.type("@");
        expect(marked(field)).toBe("@¦Dana");
        await field.ask("Da", [DANA_WINTER]);
        expect(field.offered).toEqual([DANA_WINTER.name]);
        press(field.view, "Enter");
        expect(field.doc).toBe("@Dana Winter Dana");
    });
});

describe("a field with formatting", () => {
    it("sees no place between the sign and the name where signs of formatting are", () => {
        for (const position of [7, 9]) {
            const field = at("Hallo @**Dana** und¦");
            click(field, position);
            expect(marked(field)).toBe("Hallo ¦@**Dana** und");
        }
        const field = at("Hallo ¦@**Dana** und");
        press(field.view, "ArrowRight");
        expect(marked(field)).toBe("Hallo @**D¦ana** und");
    });

    it("sees no place in front of the @ behind a backslash", () => {
        for (const position of [7, 8]) {
            const field = at("Hallo \\@Dana und¦");
            click(field, position);
            expect(marked(field)).toBe("Hallo ¦\\@Dana und");
        }
    });

    it("stands in front of a sign in code", () => {
        const field = at("`@Dana` und¦");
        click(field, 2);
        expect(marked(field)).toBe("`¦@Dana` und");
    });

    it("goes over a bracket the name starts with", () => {
        const field = at("¦@\\[IT\\] Dana", true, [{ name: "[IT] Dana", userId: DANA.id }]);
        expect(field.names).toEqual(["[IT] Dana"]);
        press(field.view, "ArrowRight");
        expect(marked(field)).toBe("@\\[¦IT\\] Dana");
    });

    it("goes over a character that is written as a reference in one step", () => {
        const field = at("Hallo ¦@&amp;Co und", true, [{ name: "&Co", userId: DANA.id }]);
        press(field.view, "ArrowRight");
        expect(marked(field)).toBe("Hallo @&amp;¦Co und");
        press(field.view, "ArrowLeft");
        press(field.view, "ArrowLeft");
        expect(marked(field)).toBe("Hallo¦ @&amp;Co und");
    });

    it("comes from bold text into a name in it", () => {
        const field = at("Hallo ¦**@Dana** und");
        press(field.view, "ArrowRight");
        expect(marked(field)).toBe("Hallo **@D¦ana** und");
        press(field.view, "ArrowLeft");
        expect(marked(field)).toBe("Hallo **¦@Dana** und");
    });

    it("goes by words from bold text into a name in it, and where the @ is shown stops behind that", () => {
        const field = at("Hallo ¦**@Dana Winter** und");
        press(field.view, "ArrowRight", { ctrlKey: true });
        expect(marked(field)).toBe("Hallo **@Dana¦ Winter** und");

        const source = new Field("@Dana und", { mode: "source", people: PEOPLE });
        source.caret(0);
        press(source.view, "ArrowRight", { ctrlKey: true });
        expect(marked(source)).toBe("@¦Dana und");
    });

    it("lets the caret stand behind the @ where that is shown, and not any longer", () => {
        const field = new Field("Hallo @Dana und", { mode: "source", people: PEOPLE });
        click(field, 7);
        expect(marked(field)).toBe("Hallo @¦Dana und");

        const before = setupFor(field.doc, { mode: "source" });
        field.view.dispatch({ effects: reconfigure(before, { ...before, mode: "edit" }) });
        expect(marked(field)).toBe("Hallo ¦@Dana und");
    });

    it("goes on with the key when the place cannot be found out", () => {
        const field = at("Hallo ¦@Dana und");
        jest.spyOn(preview, "pastUnseen").mockImplementation(() => {
            throw new Error("not to be had");
        });
        cursorCharRight(field.view);
        expect(marked(field)).toBe("Hallo @¦Dana und");
    });
});
