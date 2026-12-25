/** Names that are pasted or dropped next to a word stay mentions, and nobody else is mentioned instead. */
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH } from "../../src/domain/plainText";
import { fieldReading } from "../../src/editor/fieldState";
import { dragTo } from "../editor/formatting/keys";
import { paste, press, take, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, ERIKA, Field, personOf } from "./support";
import type { FieldOptions } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

const PEOPLE = [DANA_WINTER, ERIKA].map(personOf);

/** A field with the caret where the bar is, or a selection between two of them. The "^" is the place something is dragged to. */
function fieldAt(marked: string, options: FieldOptions = {}): { readonly field: Field; readonly place: number } {
    const parts = marked.replace("^", "").split("‖");
    const field = new Field(parts.join(""), { people: PEOPLE, ...options });
    const from = parts[0]?.length ?? 0;
    field.select(from, parts.length > 2 ? from + (parts[1]?.length ?? 0) : from);
    return { field, place: marked.replace(/‖/g, "").indexOf("^") };
}

function markedIn({ doc, view }: Field): string {
    const { from, to, empty } = view.state.selection.main;
    return `${doc.slice(0, from)}‖${empty ? "" : `${doc.slice(from, to)}‖`}${doc.slice(to)}`;
}

describe.each([
    ["with formatting", true],
    ["without formatting", false],
])("a name in a field %s", (_name, formatting) => {
    it.each([
        ["in front of a word", "Hallo ‖@Dana Winter‖ und ^mehr", "Hallo  und ‖@Dana Winter‖ mehr"],
        ["behind a word", "Hallo^ ‖@Dana Winter‖ und mehr", "Hallo ‖@Dana Winter‖  und mehr"],
        ["into a word", "Hallo ‖@Dana Winter‖ und me^hr", "Hallo  und me ‖@Dana Winter‖ hr"],
        ["into a word, with words in front of it", "‖Hallo @Dana Winter‖ und me^hr", " und me‖Hallo @Dana Winter‖ hr"],
        ["between blanks", "Hallo ‖@Dana Winter‖ und ^ mehr", "Hallo  und ‖@Dana Winter‖ mehr"],
        ["in front of a full stop", "Hallo ‖@Dana Winter‖ und mehr ^.", "Hallo  und mehr ‖@Dana Winter‖."],
        ["with words around it", "‖Hallo @Dana Winter‖ und ^mehr", " und ‖Hallo @Dana Winter‖ mehr"],
        ["in front of another name", "^@Erika Muster ‖@Dana Winter‖", "‖@Dana Winter‖ @Erika Muster "],
        ["behind another name", "‖@Dana Winter‖ @Erika Muster^", " @Erika Muster ‖@Dana Winter‖"],
        ["on a line of its own", "Hallo ‖@Dana Winter‖\n^\nmehr", "Hallo \n‖@Dana Winter‖\nmehr"],
        ["next to another name, as a word", "Hallo @Dana Winter^ und ‖mehr‖", "Hallo @Dana Winter ‖mehr‖ und "],
    ])("stays one where it is dropped %s", (_where, start, expected) => {
        const { field, place } = fieldAt(start, { formatting });
        const { names, doc } = field;
        dragTo(field.view, place);

        expect(markedIn(field)).toBe(expected);
        expect([...field.names].sort()).toEqual([...names].sort());
        undo(field.view);
        expect(field.doc).toBe(doc);
        expect(field.names).toEqual(names);
    });

    it.each([
        ["in front of a word", "Hallo ‖und mehr", "Hallo @Dana Winter ‖und mehr"],
        ["behind a word", "Hallo‖ und mehr", "Hallo @Dana Winter‖ und mehr"],
        ["in place of a part of a word", "Hal‖lo u‖nd mehr", "Hal @Dana Winter ‖nd mehr"],
        ["in place of another name", "Hallo ‖@Erika Muster‖ und", "Hallo @Dana Winter‖ und"],
    ])("stays one where it is pasted %s", async (_where, start, expected) => {
        const copy = await take(fieldAt("‖@Dana Winter‖ und", { formatting }).field.view);
        const { field } = fieldAt(start, { formatting });
        const { doc } = field;
        paste(field.view, copy);

        expect(markedIn(field)).toBe(expected);
        expect(field.names).toEqual(["Dana Winter"]);
        undo(field.view);
        expect(field.doc).toBe(doc);
    });

    it("gets no blank from what is no paste and no drop", () => {
        const { field } = fieldAt("Hallo @Dana Winter‖ und", { formatting });
        field.type("s");
        expect(field.doc).toBe("Hallo @Dana Winters und");
        press(field.view, "Backspace");
        expect(field.names).toEqual(["Dana Winter"]);
    });

    it("gets none where somebody else would be meant then, or where there is no room", () => {
        const people = [DANA, DANA_WINTER].map(personOf);
        const { field, place } = fieldAt("‖@Dana‖ und ^Winter", { formatting, people });
        dragTo(field.view, place);
        expect(field.doc).toBe(" und @DanaWinter");
        expect(field.names).toEqual([]);

        const start = "‖@Dana Winter‖ und ^mehr";
        const full = fieldAt(start, { formatting, columnLimit: start.length - 3 });
        dragTo(full.field.view, full.place);
        expect(full.field.doc).toBe(" und @Dana Wintermehr");
    });

    it("gets none that would take the text over what a field with formatting can hold", () => {
        const start = `‖@Dana Winter‖ und ^mehr ${"Wort ".repeat(1500)}`;
        const filled = start + "x".repeat(MAX_TEXT_LENGTH - start.length + 3);
        const { field, place } = fieldAt(filled, { formatting });
        const { kind } = field.view.state.field(fieldReading);
        dragTo(field.view, place);
        expect(field.view.state.field(fieldReading).kind).toBe(kind);
        expect(field.doc.startsWith(` und @Dana Winter${formatting ? "" : " "}mehr`)).toBe(true);
    });

    it("gets none where there is no name", () => {
        const { field, place } = fieldAt("Hallo ‖Dana‖ und ^mehr @Erika Muster", { formatting });
        dragTo(field.view, place);
        expect(field.doc).toBe("Hallo  und Danamehr @Erika Muster");
    });
});

it.each([
    ["to the end of bold text", "**Hallo^** und ‖@Dana Winter‖", "**Hallo @Dana Winter** und "],
    ["to the start of bold text", "**^Hallo** und ‖@Dana Winter‖", "**@Dana Winter Hallo** und "],
    ["to the start of bold text right behind a word", "und**^Hallo** ‖@Dana Winter‖", "und @Dana Winter **Hallo** "],
    ["into the text of a link", "Siehe [^Preis](https://example.com/) ‖@Dana Winter‖", "Siehe [@Dana Winter Preis](https://example.com/) "],
    ["to the end of bold text right in front of a word", "**Hallo^**und ‖@Dana Winter‖", "**Hallo @Dana Winter** und "],
    ["out of bold text", "**Hallo ‖@Dana Winter‖** und ^mehr", "**Hallo**  und @Dana Winter mehr"],
    ["with its formatting", "Hallo ‖**@Dana Winter**‖ und ^mehr", "Hallo  und **@Dana Winter** mehr"],
])("a name stays one %s, and no sign comes to light", (_where, start, expected) => {
    const { field, place } = fieldAt(start);
    dragTo(field.view, place);

    expect(field.doc).toBe(expected);
    expect(field.names).toEqual(["Dana Winter"]);
    expect(field.view.contentDOM.textContent).not.toMatch(/[*[\]()]/);
});
