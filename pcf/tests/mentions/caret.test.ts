/** Where the caret stands at a name with its round sign: in front of the sign or in the name, and never between the two. */
import { cursorCharLeft, cursorCharRight, cursorGroupRight, selectCharRight } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";

import { press, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, Field, personOf } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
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

describe.each([
    ["with formatting", true],
    ["without formatting", false],
] as const)("a field %s", (_kind, formatting) => {
    it("puts the caret in front of the sign on a click behind it, wherever it was before", () => {
        for (const before of ["¦Hallo @Dana und", "Hallo @Dana und¦", "Hallo @Da¦na und"]) {
            const field = at(before, formatting);
            click(field, 7);
            expect(marked(field)).toBe("Hallo ¦@Dana und");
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

    it("comes to the end of the text by words, and stops nowhere", () => {
        const field = at("¦Hallo @Dana Winter und", formatting);
        const places: string[] = [];
        for (let step = 0; step < 10 && field.head < field.doc.length; step++) {
            cursorGroupRight(field.view);
            places.push(marked(field));
        }
        expect(places.at(-1)).toBe("Hallo @Dana Winter und¦");
        expect(places).not.toContain("Hallo @¦Dana Winter und");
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

    it("leaves a selection as it is", () => {
        const field = at("Hallo ¦@Dana und", formatting);
        selectCharRight(field.view);
        expect(field.view.state.selection.main).toMatchObject({ from: 6, to: 7 });
        field.view.dispatch({ selection: EditorSelection.range(0, 7), userEvent: "select.pointer" });
        expect(field.view.state.selection.main).toMatchObject({ from: 0, to: 7 });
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

    it("goes over a bracket the name starts with", () => {
        const field = at("¦@\\[IT\\] Dana", true, [{ name: "[IT] Dana", userId: DANA.id }]);
        expect(field.names).toEqual(["[IT] Dana"]);
        press(field.view, "ArrowRight");
        expect(marked(field)).toBe("@\\[¦IT\\] Dana");
    });

    it("comes from bold text into a name in it", () => {
        const field = at("Hallo ¦**@Dana** und");
        press(field.view, "ArrowRight");
        expect(marked(field)).toBe("Hallo **@D¦ana** und");
        press(field.view, "ArrowLeft");
        expect(marked(field)).toBe("Hallo **¦@Dana** und");
    });

    it("lets the caret stand behind the @ where that is shown", () => {
        const field = new Field("Hallo @Dana und", { mode: "source", people: PEOPLE });
        click(field, 7);
        expect(marked(field)).toBe("Hallo @¦Dana und");
    });
});
