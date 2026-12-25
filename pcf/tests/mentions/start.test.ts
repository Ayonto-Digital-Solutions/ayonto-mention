/** The button that begins to mention somebody. */
import { EditorView } from "@codemirror/view";

import { editorNotice } from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
import { canMention } from "../../src/editor/mentions/config";
import { startMention } from "../../src/editor/mentions/start";
import { focus, press, unmountAll } from "../editor/support";
import { DANA, Field, STRINGS, personOf } from "./support";
import type { FieldOptions } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

describe.each([
    ["with formatting", true],
    ["without formatting", false],
])("the button in a field %s", (_kind, formatting) => {
    const fieldOf = (text: string, options: FieldOptions = {}): Field => new Field(text, { formatting, ...options });

    it.each([
        ["an empty field", "", 0, "@"],
        ["behind a blank", "Hallo ", 6, "Hallo @"],
        ["behind a word, with a blank between", "Hallo", 5, "Hallo @"],
        ["in front of a word", "Hallo Welt", 6, "Hallo @Welt"],
    ])("writes the sign, and says what to type: %s", async (_where, text, caret, after) => {
        const field = fieldOf(text);
        await focus(field.view);
        field.caret(caret);

        expect(startMention(field.view)).toBe(true);

        expect(field.doc).toBe(after);
        expect(field.head).toBe(after.indexOf("@") + 1);
        expect(field.status).toBe(STRINGS.who);
        expect(field.spoken).toBe(STRINGS.who);
        await field.pause();
        expect(field.search.asked).toEqual([]);
    });

    it("asks for people in front of a name that is known, too, and makes no mention of that", async () => {
        const people = [personOf(DANA)];
        for (const [text, after] of [["Hallo ¦Dana", "Hallo @ Dana"], ["Hallo¦Dana", "Hallo @ Dana"]] as const) {
            const field = fieldOf(text.replace("¦", ""), { people });
            await focus(field.view);
            field.caret(text.indexOf("¦"));

            expect(startMention(field.view)).toBe(true);

            expect(field.doc).toBe(after);
            expect(field.head).toBe(7);
            expect(field.status).toBe(STRINGS.who);
            expect(field.shown).toEqual([]);
        }
    });

    it("leaves a mention behind the caret what it is", async () => {
        const field = fieldOf("Hallo @Dana", { people: [personOf(DANA)] });
        await focus(field.view);
        field.caret(6);

        expect(startMention(field.view)).toBe(true);

        expect(field.doc).toBe("Hallo @ @Dana");
        expect(field.head).toBe(7);
        expect(field.shown).toEqual(["@Dana"]);
        expect(field.status).toBe(STRINGS.who);
    });

    it("goes on like an @ that was typed", async () => {
        const field = fieldOf("Hallo");
        await focus(field.view);
        startMention(field.view);

        await field.ask("Da", [DANA]);
        press(field.view, "Enter");

        expect(field.doc).toBe("Hallo @Dana ");
        expect(field.shown).toEqual(["@Dana"]);
    });

    it("writes behind what is selected, and never over it", async () => {
        const field = fieldOf("Hallo Welt");
        await focus(field.view);
        field.select(0, 5);

        startMention(field.view);

        expect(field.doc).toBe("Hallo @ Welt");
    });

    it("writes at the end of a text nobody has been in", () => {
        const field = fieldOf("Hallo Welt");
        field.caret(0);

        startMention(field.view);

        expect(field.doc).toBe("Hallo Welt @");
    });

    it("writes no second one, and asks again where Escape put it away", async () => {
        const field = fieldOf("");
        await focus(field.view);
        startMention(field.view);
        startMention(field.view);
        expect(field.doc).toBe("@");

        press(field.view, "Escape");
        expect(field.box).toBeNull();
        startMention(field.view);

        expect(field.doc).toBe("@");
        expect(field.status).toBe(STRINGS.who);
    });

    it.each([
        ["in an empty field", "", 0],
        ["behind a word, with the blank it put in between", "Hallo", 5],
        ["between words", "Hallo Welt", 6],
        ["where a word is selected, which is selected again", "Hallo Welt", 5],
    ])("takes its sign back when Escape is pressed right after: %s", async (_where, text, caret) => {
        const field = fieldOf(text);
        await focus(field.view);
        field.select(caret === 5 && text !== "Hallo" ? 0 : caret, caret);
        const { selection } = field.view.state;
        startMention(field.view);

        press(field.view, "Escape");

        expect(field.doc).toBe(text);
        expect(field.box).toBeNull();
        expect(field.view.state.selection.eq(selection)).toBe(true);
    });

    it("leaves what was typed right before, and the caret where the sign was in a text nobody had been in", async () => {
        const typed = fieldOf("");
        await focus(typed.view);
        typed.view.dispatch(typed.view.state.replaceSelection("Ha"), { userEvent: "input.type" });
        startMention(typed.view);
        press(typed.view, "Escape");
        expect(typed.doc).toBe("Ha");

        const untouched = fieldOf("Hallo Welt");
        startMention(untouched.view);
        await focus(untouched.view);
        press(untouched.view, "Escape");
        expect(untouched.doc).toBe("Hallo Welt");
        expect(untouched.head).toBe(10);
    });

    it("leaves a sign that was typed, and one a name was begun behind", async () => {
        const typed = fieldOf("");
        await focus(typed.view);
        typed.view.dispatch(typed.view.state.replaceSelection("@"), { userEvent: "input.type" });
        press(typed.view, "Escape");
        expect(typed.doc).toBe("@");
        startMention(typed.view);
        press(typed.view, "Escape");
        expect(typed.doc).toBe("@");

        const begun = fieldOf("");
        await focus(begun.view);
        startMention(begun.view);
        begun.view.dispatch(begun.view.state.replaceSelection("Da"), { userEvent: "input.type" });
        press(begun.view, "Escape");
        expect(begun.doc).toBe("@Da");
    });

    it("does nothing where nobody can be mentioned", () => {
        for (const options of [{ setup: { enabled: () => false } }, { readOnly: true }, { mode: "read" }] satisfies FieldOptions[]) {
            const field = fieldOf("Hallo", options);
            expect(startMention(field.view)).toBe(false);
            expect(field.doc).toBe("Hallo");
        }
    });

    it("is taken back in one step", async () => {
        const field = fieldOf("Hallo", { people: [personOf(DANA)] });
        await focus(field.view);
        startMention(field.view);

        press(field.view, "z", { ctrlKey: true });

        expect(field.doc).toBe("Hallo");
    });
});

it("says so where a mention cannot stand, and writes nothing", async () => {
    const notices: EditorNotice[] = [];
    const field = new Field("`Code`");
    const heard = EditorView.updateListener.of(({ transactions }) => {
        transactions.forEach(({ effects }) => {
            effects.forEach((effect) => {
                if (effect.is(editorNotice)) {
                    notices.push(effect.value);
                }
            });
        });
    });
    const { StateEffect } = await import("@codemirror/state");
    field.view.dispatch({ effects: StateEffect.appendConfig.of(heard) });
    await focus(field.view);
    field.caret(3);

    startMention(field.view);

    expect(field.doc).toBe("`Code`");
    expect(notices).toEqual(["mention-not-possible"]);
});

describe("whether there is somebody to mention", () => {
    const can = (options: FieldOptions = {}): boolean => canMention(new Field("Hallo", options).view.state);

    it("is asked of the host, and never where the text is locked", () => {
        expect(can()).toBe(true);
        expect(can({ setup: { enabled: () => false } })).toBe(false);
        const enabled = jest.fn(() => true);
        expect(can({ readOnly: true, setup: { enabled } })).toBe(false);
        expect(can({ mode: "read", setup: { enabled } })).toBe(false);
        expect(enabled).not.toHaveBeenCalled();
    });

    it("is no where the host cannot say", () => {
        const enabled = (): boolean => {
            throw new Error("not to be had");
        };
        const field = new Field("Hallo", { setup: { enabled } });
        expect(canMention(field.view.state)).toBe(false);
        expect(startMention(field.view)).toBe(false);
        field.type(" @Da");
        expect(field.doc).toBe("Hallo @Da");
        expect(field.box).toBeNull();
    });
});
