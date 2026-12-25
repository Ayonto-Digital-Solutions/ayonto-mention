/** Asking for people, being offered them, and picking one: with formatting and without. */
import { redo, undo } from "@codemirror/commands";
import { Prec, StateEffect } from "@codemirror/state";
import { keymap } from "@codemirror/view";

import * as mentionDirectory from "../../src/domain/mentionDirectory";
import type { MentionRefusal } from "../../src/domain/mentionTypes";
import { MAX_TEXT_LENGTH, canonicalPlainText } from "../../src/domain/plainText";
import type { UserSearchProvider } from "../../src/domain/userSearch";
import { fieldReading, setFocused } from "../../src/editor/fieldState";
import { lock } from "../../src/editor/lock";
import { ANSWER_LIMIT } from "../../src/editor/mentions/lookup";
import { focus, press, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, ERIKA, ERIKA_LONG, Field, OTHER_DANA_WINTER, STRINGS, flush, personOf } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

const KINDS = [
    ["with formatting", true],
    ["without formatting", false],
] as const;

describe.each(KINDS)("a field %s", (_name, formatting) => {
    it("offers people for what is typed behind an @, and writes the one picked", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA, DANA_WINTER]);

        expect(field.search.asked).toEqual(["Da"]);
        expect(field.offered).toEqual(["Dana", "Dana Winter"]);
        expect(field.active).toBe("Dana");
        expect(field.status).toBeNull();

        press(field.view, "ArrowDown");
        press(field.view, "Enter");

        expect(field.doc).toBe("Hallo @Dana Winter ");
        expect(field.head).toBe(field.doc.length);
        expect(field.shown).toEqual(["@Dana Winter"]);
        expect(field.box).toBeNull();
        expect(field.changes).toEqual([
            { directory: [personOf(DANA_WINTER)], picked: personOf(DANA_WINTER) },
        ]);
    });

    it("uses the space that is there", async () => {
        const field = new Field("Hallo  und danke", { formatting });
        field.caret(6);
        await field.ask("@Da", [DANA]);
        press(field.view, "Tab");

        expect(field.doc).toBe("Hallo @Dana und danke");
        expect(field.head).toBe("Hallo @Dana ".length);
    });

    it("looks nobody up before the first character behind the @, and says that a name is to be typed", async () => {
        const field = new Field("", { formatting });
        field.type("@");
        await field.pause();

        expect(field.search.asked).toEqual([]);
        expect(field.status).toBe(STRINGS.who);
        expect(field.list).toBeNull();
        expect(field.attribute("aria-haspopup")).toBeNull();

        field.type(" ");
        expect(field.box).toBeNull();
    });

    it("leaves Enter to the text while there is only the @, and has Escape put away what it says", async () => {
        const field = new Field("", { formatting });
        field.type("@");

        expect(press(field.view, "Escape")).toBe(true);
        expect(field.box).toBeNull();
        press(field.view, "Enter");
        expect(field.doc.split("\n").length).toBeGreaterThan(1);
        await field.pause();
        expect(field.search.asked).toEqual([]);
    });

    it("waits until the typing settles, and asks for what stands there then", async () => {
        const field = new Field("", { formatting });
        field.type("@D");
        jest.advanceTimersByTime(200);
        field.type("a");
        jest.advanceTimersByTime(200);
        await flush();
        expect(field.search.asked).toEqual([]);

        await field.pause();
        expect(field.search.asked).toEqual(["Da"]);
    });

    it("asks one question at a time, and then only the newest", async () => {
        const field = new Field("", { formatting });
        field.type("@D");
        await field.pause();
        field.type("a");
        await field.pause();
        field.type("n");
        await field.pause();
        expect(field.search.asked).toEqual(["D"]);

        await field.search.answer([ERIKA]);
        expect(field.offered).toEqual([]);
        expect(field.status).toBe(STRINGS.searching);
        expect(field.search.asked).toEqual(["D", "Dan"]);

        await field.search.answer([DANA]);
        expect(field.offered).toEqual(["Dana"]);
        expect(field.search.mostOpen).toBe(1);
    });

    it("does not ask while the typing goes on, even when an answer comes", async () => {
        const field = new Field("", { formatting });
        field.type("@D");
        await field.pause();
        field.type("a");
        await field.search.answer([DANA]);
        expect(field.search.asked).toEqual(["D"]);
        expect(field.offered).toEqual([]);

        await field.pause();
        expect(field.search.asked).toEqual(["D", "Da"]);
    });

    it("takes an answer for the question it was given to, when that is the one again", async () => {
        const field = new Field("", { formatting });
        field.type("@D");
        await field.pause();
        field.type("a");
        press(field.view, "Backspace");
        await field.search.answer([DANA]);
        expect(field.offered).toEqual(["Dana"]);

        await field.pause();
        expect(field.search.asked).toEqual(["D"]);
    });

    it("drops an answer that comes when nobody is asked for any more", async () => {
        const field = new Field("", { formatting });
        field.type("@Da");
        await field.pause();
        press(field.view, "Escape");
        await field.search.answer([DANA]);

        expect(field.box).toBeNull();
        expect(field.spoken).toBe("");
    });

    it("says that nobody was found", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Xy", []);

        expect(field.status).toBe(STRINGS.noMatches);
        expect(field.spoken).toBe(STRINGS.noMatches);
        expect(field.list).toBeNull();
        // Nobody is offered, so the key does what it always does.
        press(field.view, "Enter");
        expect(field.doc).toBe("@Xy\n");
        expect(field.box).toBeNull();
    });

    it("says that looking up failed, without the error, and looks again for the next question", async () => {
        const logged = [
            jest.spyOn(console, "error").mockImplementation(),
            jest.spyOn(console, "warn").mockImplementation(),
            jest.spyOn(console, "log").mockImplementation(),
        ];
        const field = new Field("", { formatting });
        field.type("@Da");
        await field.pause();
        await field.search.fail();

        expect(field.status).toBe(STRINGS.searchFailed);
        expect(field.spoken).toBe(STRINGS.searchFailed);
        expect(field.view.dom.textContent).not.toContain("example.com");
        for (const spy of logged) {
            expect(spy).not.toHaveBeenCalled();
        }

        await field.ask("n", [DANA]);
        expect(field.offered).toEqual(["Dana"]);
    });

    it("takes a search that throws at once like one that failed", async () => {
        const search: UserSearchProvider = {
            search: () => {
                throw new Error("https://org.example.com");
            },
        };
        const field = new Field("", { formatting, setup: { search } });
        field.type("@Da");
        await field.pause();

        expect(field.status).toBe(STRINGS.searchFailed);
    });

    it("gives up on an answer that does not come, and looks again for the next question", async () => {
        const field = new Field("", { formatting });
        field.type("@Da");
        await field.pause();
        jest.advanceTimersByTime(ANSWER_LIMIT - 1);
        await flush();
        expect(field.status).toBe(STRINGS.searching);
        jest.advanceTimersByTime(1);
        await flush();
        expect(field.status).toBe(STRINGS.searchFailed);
        expect(field.spoken).toBe(STRINGS.searchFailed);

        field.type("n");
        await field.pause();
        expect(field.search.asked).toEqual(["Da", "Dan"]);
        // The first one, after all.
        await field.search.answer([ERIKA]);
        expect(field.status).toBe(STRINGS.searching);
        await field.search.answer([DANA]);
        expect(field.offered).toEqual(["Dana"]);
    });

    it("says when there are more matches than it holds", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA, DANA_WINTER], true);

        expect(field.status).toBe(STRINGS.moreMatches);
        expect(field.spoken).toContain("2 gefunden");
        expect(field.spoken).toContain(STRINGS.moreMatches);
    });

    it("leaves what was typed as it is when nobody is picked", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Dana", [DANA]);
        press(field.view, "Escape");
        field.type(" danke");

        expect(field.plainText).toBe("@Dana danke");
        expect(field.shown).toEqual([]);
        expect(field.changes).toEqual([]);
    });

    it("stays closed after Escape for this @, and opens for the next", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Escape");
        field.type("na");
        await field.pause();
        expect(field.box).toBeNull();
        expect(field.search.asked).toEqual(["Da"]);

        field.type(" W");
        await field.pause();
        expect(field.search.asked).toEqual(["Da"]);

        field.type("inter und @Er");
        await field.pause();
        expect(field.search.asked).toEqual(["Da", "Er"]);
    });

    it("goes on over the space between two names, and not over a second one", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Dana", [DANA, DANA_WINTER]);
        field.type(" ");
        expect(field.box).toBeNull();

        await field.ask("W", [DANA_WINTER]);
        expect(field.search.asked).toEqual(["Dana", "Dana W"]);
        expect(field.offered).toEqual(["Dana Winter"]);

        field.type(" x");
        expect(field.box).toBeNull();
    });

    it("does not open because the caret comes by", async () => {
        const field = new Field("Hallo @Da und", { formatting });
        field.caretBehind("@Da");
        await field.pause();
        expect(field.box).toBeNull();
        expect(field.search.asked).toEqual([]);
    });

    it("does not open for a text that is pasted or comes back", async () => {
        const field = new Field("", { formatting });
        field.view.dispatch(field.view.state.replaceSelection("@Da"), { userEvent: "input.paste" });
        await field.pause();
        undo(field.view);
        redo(field.view);
        await field.pause();
        expect(field.box).toBeNull();
        expect(field.search.asked).toEqual([]);
    });

    it("closes when the caret leaves the name", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA]);
        field.caret(2);
        expect(field.box).toBeNull();
    });

    it("stays as it is while the caret stays where it is", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA, DANA_WINTER]);
        press(field.view, "ArrowDown");
        field.caret(field.head);
        await field.pause();
        expect(field.offered).toEqual(["Dana", "Dana Winter"]);
        expect(field.active).toBe("Dana Winter");
        expect(field.search.asked).toEqual(["Da"]);
    });

    it("asks for what is in front of the caret when that moves within the name", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA]);
        field.caret(field.head - 1);
        await field.pause();
        expect(field.search.asked).toEqual(["Da", "D"]);
    });

    it("closes when the caret goes to another @, and does not ask for what stands there", async () => {
        const field = new Field("Hallo @Er und ", { formatting });
        await field.ask("@Da", [DANA]);
        field.caretBehind("@Er");
        await field.pause();
        expect(field.box).toBeNull();
        expect(field.search.asked).toEqual(["Da"]);
    });

    it("closes when something is selected", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA]);
        field.select(7, 9);
        expect(field.box).toBeNull();
    });

    it("closes when the field loses the focus", async () => {
        const field = new Field("Hallo ", { formatting });
        await field.ask("@Da", [DANA]);
        field.view.dispatch({ effects: setFocused.of(false) });
        expect(field.box).toBeNull();
    });

    it("does not ask again for somebody who stands there when the sentence goes on", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("W");
        await field.pause();

        expect(field.doc).toBe("@Dana W");
        expect(field.box).toBeNull();
        expect(field.search.asked).toEqual(["Da"]);
    });

    it("asks again once a name was changed by hand", async () => {
        const field = new Field("@Dana ", { formatting, people: [personOf(DANA)] });
        field.caretBehind("@Dana");
        field.type("X");
        await field.pause();
        expect(field.search.asked).toEqual(["DanaX"]);
        expect(field.changes).toEqual([{ directory: [], picked: null }]);
    });

    it("starts at the top again with every new answer", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA, DANA_WINTER]);
        press(field.view, "ArrowDown");
        expect(field.active).toBe("Dana Winter");

        await field.ask("n", [DANA, DANA_WINTER]);
        expect(field.offered).toEqual(["Dana", "Dana Winter"]);
        expect(field.active).toBe("Dana");
        press(field.view, "Enter");
        expect(field.changes.map(({ picked }) => picked)).toEqual([personOf(DANA)]);
    });

    it("has no line for details nobody has, and nothing the tab key would stop at", async () => {
        const field = new Field("", { formatting });
        const { id, name } = ERIKA;
        await field.ask("@a", [{ id, name }, { id: DANA.id, name: DANA.name, jobTitle: "", email: "" }, DANA_WINTER]);

        expect(field.options.map((option) => option.querySelectorAll(".cm-ay-person-details").length)).toEqual([0, 0, 1]);
        const inside = [field.box, ...(field.box?.querySelectorAll("*") ?? [])];
        expect(inside.filter((element) => element?.hasAttribute("tabindex") === true || element?.matches("a, button, input") === true)).toEqual([]);
    });

    it("writes the one of two people of the same name who was chosen", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA_WINTER, OTHER_DANA_WINTER]);
        expect(field.offered).toEqual(["Dana Winter", "Dana Winter"]);
        // Only what stands under the name tells them apart.
        expect(field.options.map((option) => option.querySelector(".cm-ay-person-details")?.textContent)).toEqual([
            "dana.winter@example.com",
            "winter@example.com",
        ]);
        expect(field.options[0]?.id).not.toBe(field.options[1]?.id);

        press(field.view, "ArrowDown");
        press(field.view, "Enter");
        expect(field.changes).toEqual([{ directory: [personOf(OTHER_DANA_WINTER)], picked: personOf(OTHER_DANA_WINTER) }]);
    });

    describe("a person who cannot be written", () => {
        async function refused(field: Field, reason: MentionRefusal): Promise<void> {
            const { doc, head } = field;
            press(field.view, "Enter");
            await flush();
            expect(field.doc).toBe(doc);
            expect(field.head).toBe(head);
            expect(field.status).toBe(STRINGS.refusals[reason]);
            expect(field.spoken).toBe(STRINGS.refusals[reason]);
            expect(field.changes).toEqual([]);
            // The others are still there to be picked.
            expect(field.offered.length).toBeGreaterThan(0);
        }

        it("because somebody else of that name stands there", async () => {
            const field = new Field("@Dana Winter und ", { formatting, people: [personOf(DANA_WINTER)] });
            await field.ask("@Da", [OTHER_DANA_WINTER, DANA]);
            await refused(field, "same-name");

            press(field.view, "ArrowDown");
            press(field.view, "Enter");
            expect(field.names).toEqual(["Dana Winter", "Dana"]);
        });

        it("because the name differs from that of somebody else in capitals alone", async () => {
            const weiss = { ...ERIKA, name: "Weiss" };
            const field = new Field("@Weiß und ", { formatting, people: [{ name: "Weiß", userId: DANA.id }] });
            await field.ask("@We", [weiss]);
            await refused(field, "same-name");
        });

        it("because with the words behind it, it is the name of somebody else", async () => {
            const field = new Field("@Dana Winter und  Winter", { formatting, people: [personOf(DANA_WINTER)] });
            field.caretBehind("und ");
            await field.ask("@Da", [DANA]);
            await refused(field, "read-otherwise");
        });

        it.each([
            ["the only mention of somebody", "@Dana Winter und "],
            ["one mention of somebody who has another", "@Dana, @Dana Winter und "],
        ])("because it would make %s mean this person", async (_what, before) => {
            const field = new Field(before, { formatting, people: [personOf(DANA)] });
            await field.ask("@Da", [DANA_WINTER]);
            await refused(field, "read-otherwise");
            expect(field.names).toEqual(["Dana"]);
        });

        it("and shows whom it was about when the mouse chose", async () => {
            const field = new Field("@Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
            await field.ask("@Da", [DANA, OTHER_DANA_WINTER]);
            field.options[1]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
            expect(field.doc).toBe("@Dana Winter @Da");
            expect(field.status).toBe(STRINGS.refusals["same-name"]);
            expect(field.active).toBe("Dana Winter");
        });

        it("because the column has no room", async () => {
            const field = new Field("Hallo ", { formatting, columnLimit: 11 });
            await field.ask("@Da", [DANA]);
            await refused(field, "too-long");
        });

        it("because the field names as many as it may", async () => {
            const field = new Field("@Dana und ", { formatting, people: [personOf(DANA)], setup: { maxPeople: 1 } });
            await field.ask("@Er", [ERIKA, DANA]);
            await refused(field, "too-many");

            // Somebody who stands there already is one person still.
            press(field.view, "ArrowDown");
            press(field.view, "Enter");
            expect(field.doc).toBe("@Dana und @Dana ");
            expect(field.changes).toEqual([{ directory: [personOf(DANA)], picked: personOf(DANA) }]);
        });

        it.each([
            ["is empty", "  "],
            ["has a line break", "Dana\nWinter"],
            ["is too long", "x".repeat(201)],
        ])("because the name %s", async (_what, name) => {
            const field = new Field("", { formatting });
            await field.ask("@Da", [{ ...DANA, name }]);
            await refused(field, "unusable-name");
        });
    });

    it("takes a pick that fills the column to the last character", async () => {
        const field = new Field("Hallo ", { formatting, columnLimit: 12 });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        expect(field.plainText.trimEnd()).toBe("Hallo @Dana");
    });

    it("takes another person of the same name once the first is gone", async () => {
        const field = new Field("@Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
        field.select(0, field.doc.length);
        field.view.dispatch(field.view.state.replaceSelection(""), { userEvent: "delete.selection" });
        await field.ask("@Da", [OTHER_DANA_WINTER]);
        press(field.view, "Enter");

        expect(field.changes.at(-1)).toEqual({
            directory: [personOf(OTHER_DANA_WINTER)],
            picked: personOf(OTHER_DANA_WINTER),
        });
    });

    it("does not count the name it replaces", async () => {
        const field = new Field("@Dana", { formatting, people: [personOf(DANA)], setup: { maxPeople: 1 } });
        press(field.view, "ArrowLeft");
        field.caret(3);
        field.type("x");
        field.caret(4);
        await field.pause();
        expect(field.search.asked).toEqual(["Dax"]);
        await field.search.answer([ERIKA]);
        press(field.view, "Enter");
        expect(field.names).toEqual(["Erika Muster"]);
    });

    it("takes another person of the name that was typed in full", async () => {
        const field = new Field("Hallo ", { formatting, people: [personOf(DANA_WINTER)] });
        await field.ask("@Dana Winter", [DANA_WINTER, OTHER_DANA_WINTER]);
        expect(field.changes.at(-1)).toEqual({ directory: [personOf(DANA_WINTER)], picked: null });
        press(field.view, "ArrowDown");
        press(field.view, "Enter");
        expect(field.doc).toBe("Hallo @Dana Winter ");
        expect(field.changes.at(-1)).toEqual({
            directory: [personOf(OTHER_DANA_WINTER)],
            picked: personOf(OTHER_DANA_WINTER),
        });
    });

    it("does not count somebody whose name was typed out where the pick is written", async () => {
        const field = new Field("", { formatting, people: [personOf(DANA)], setup: { maxPeople: 1 } });
        await field.ask("@Dana", [ERIKA]);
        expect(field.names).toEqual(["Dana"]);
        press(field.view, "Enter");
        expect(field.names).toEqual(["Erika Muster"]);
    });

    it("is a step of its own in the history, however fast the typing goes on", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("x");
        undo(field.view);
        expect(field.doc).toBe("@Dana ");
        undo(field.view);
        expect(field.doc).toBe("@Da");
    });

    it("writes nobody who could not be read back", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        const reading = jest.spyOn(mentionDirectory, "readMentions").mockReturnValue([]);
        press(field.view, "Enter");
        reading.mockRestore();
        expect(field.doc).toBe("@Da");
        expect(field.status).toBe(STRINGS.refusals["read-otherwise"]);
    });

    it("tells two names that begin alike apart", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Er", [ERIKA, ERIKA_LONG]);
        press(field.view, "Enter");
        field.type("und ");
        await field.ask("@Er", [ERIKA, ERIKA_LONG]);
        press(field.view, "ArrowDown");
        press(field.view, "Enter");

        expect(field.shown).toEqual(["@Erika Muster", "@Erika Musterfrau"]);
        expect(field.names).toEqual(["Erika Muster", "Erika Musterfrau"]);
    });

    describe("in a field that must not change", () => {
        it("nothing is offered and nobody looked up", async () => {
            const field = new Field("Hallo ", { formatting, readOnly: true });
            field.type("@Da");
            await field.pause();
            expect(field.doc).toBe("Hallo ");
            expect(field.search.asked).toEqual([]);
            expect(field.box).toBeNull();
        });

        it("nothing is deleted", () => {
            const field = new Field("Hallo @Dana", { formatting, readOnly: true, people: [personOf(DANA)] });
            press(field.view, "Backspace");
            press(field.view, "Delete");
            field.view.dispatch({ changes: { from: 10, to: 11 }, userEvent: "delete.backward" });
            expect(field.doc).toBe("Hallo @Dana");
            expect(field.changes).toEqual([]);
        });

        it("a list that was open is closed, and a late answer changes nothing", async () => {
            const field = new Field("Hallo ", { formatting });
            field.type("@Da");
            await field.pause();
            field.view.dispatch({ effects: StateEffect.appendConfig.of(lock()) });
            expect(field.box).toBeNull();
            await field.search.answer([DANA]);
            expect(field.box).toBeNull();
            press(field.view, "Enter");
            expect(field.doc).toBe("Hallo @Da");
        });
    });

    describe("when mentions are turned off", () => {
        it("nobody is offered, and a name that stands there stays a mention", async () => {
            const field = new Field("@Dana ", { formatting, people: [personOf(DANA)], setup: { enabled: () => false } });
            field.type("@Er");
            await field.pause();
            expect(field.search.asked).toEqual([]);
            expect(field.box).toBeNull();
            expect(field.shown).toEqual(["@Dana"]);
        });

        it("a list that is open writes nobody any more", async () => {
            let on = true;
            const field = new Field("", { formatting, setup: { enabled: () => on } });
            await field.ask("@Da", [DANA]);
            on = false;
            press(field.view, "Enter");
            expect(field.doc).toBe("@Da");
            expect(field.box).toBeNull();
        });

        it("a question that waits is not asked any more", async () => {
            let on = true;
            const field = new Field("", { formatting, setup: { enabled: () => on } });
            field.type("@Da");
            on = false;
            expect(field.status).toBe(STRINGS.searching);
            await field.pause();
            expect(field.search.asked).toEqual([]);
            expect(field.box).toBeNull();
        });

        it("an answer that comes is not read out", async () => {
            let on = true;
            const field = new Field("", { formatting, setup: { enabled: () => on } });
            field.type("@Da");
            await field.pause();
            on = false;
            await field.search.answer([DANA]);
            expect(field.box).toBeNull();
            expect(field.spoken).toBe("");
        });
    });

    describe("for the keyboard and the screen reader", () => {
        it("names the list and the active person from the text field", async () => {
            const field = new Field("", { formatting });
            expect(field.attribute("aria-activedescendant")).toBeNull();
            await field.ask("@Da", [DANA, DANA_WINTER]);

            const { list, options } = field;
            expect(list?.getAttribute("aria-label")).toBe(STRINGS.people);
            expect(list?.id).not.toBe("");
            expect(field.attribute("aria-controls")).toBe(list?.id);
            expect(field.attribute("aria-haspopup")).toBe("listbox");
            expect(field.attribute("aria-autocomplete")).toBe("list");
            expect(field.attribute("aria-activedescendant")).toBe(options[0]?.id);
            expect(options.map((option) => option.parentElement)).toEqual([list, list]);
            expect(field.spoken).toBe("2 gefunden");

            press(field.view, "ArrowDown");
            expect(field.attribute("aria-activedescendant")).toBe(options[1]?.id);
            press(field.view, "Escape");
            for (const name of ["aria-controls", "aria-haspopup", "aria-autocomplete", "aria-activedescendant"]) {
                expect(field.attribute(name)).toBeNull();
            }
        });

        it("leaves the list where it is while the active person changes", async () => {
            const field = new Field("@Dana Winter ", { formatting, people: [personOf(DANA_WINTER)] });
            await field.ask("@Da", [DANA, OTHER_DANA_WINTER]);
            const { box } = field;
            const moved: MutationRecord[] = [];
            const observer = new MutationObserver((records) => moved.push(...records));
            observer.observe(box ?? document.body, { childList: true });
            press(field.view, "ArrowDown");
            moved.push(...observer.takeRecords());
            expect(moved).toEqual([]);

            // The line that says why somebody is refused comes in under the list.
            press(field.view, "Enter");
            moved.push(...observer.takeRecords());
            expect(moved.flatMap(({ removedNodes }) => [...removedNodes])).toEqual([]);
            expect([...(box?.children ?? [])]).toEqual([field.list, box?.querySelector(".cm-ay-people-status")]);
            observer.disconnect();
        });

        it("leaves the list alone for a key that means nothing to it", async () => {
            const field = new Field("", { formatting });
            await field.ask("@Da", [DANA, DANA_WINTER]);
            press(field.view, "ArrowDown");
            for (const key of ["Shift", "F2", "a"]) {
                expect(press(field.view, key)).toBe(false);
            }
            expect(field.active).toBe("Dana Winter");
            expect(field.doc).toBe("@Da");
        });

        it("scrolls the list to the active person, and nothing around it", async () => {
            // jsdom lays nothing out: every person is 40 high, and the list shows two of them.
            const height = (element: HTMLElement): number => (element.getAttribute("role") === "listbox" ? 80 : 40);
            const layout = {
                offsetTop: (element: HTMLElement) => 10 + 40 * Array.from(element.parentElement?.children ?? []).indexOf(element),
                offsetHeight: height,
                clientHeight: height,
            };
            const before = Object.keys(layout).map((name) => {
                const owner = name === "clientHeight" ? Element.prototype : HTMLElement.prototype;
                return [owner, name, Object.getOwnPropertyDescriptor(owner, name)] as const;
            });
            for (const [owner, name] of before) {
                Object.defineProperty(owner, name, {
                    configurable: true,
                    get(this: HTMLElement) {
                        return layout[name as keyof typeof layout](this);
                    },
                });
            }
            try {
                const field = new Field("", { formatting });
                await field.ask("@Da", [DANA, DANA_WINTER, ERIKA, ERIKA_LONG]);
                const seen = [field.list?.scrollTop];
                for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp"]) {
                    press(field.view, key);
                    seen.push(field.list?.scrollTop);
                }
                expect(seen).toEqual([0, 0, 40, 80, 80, 40, 0, 80]);
                expect(field.box?.scrollTop).toBe(0);
                expect(field.view.scrollDOM.scrollTop).toBe(0);
            } finally {
                for (const [owner, name, descriptor] of before) {
                    Object.defineProperty(owner, name, descriptor ?? {});
                }
            }
        });

        it("goes round at both ends", async () => {
            const field = new Field("", { formatting });
            await field.ask("@Da", [DANA, DANA_WINTER, ERIKA]);
            press(field.view, "ArrowUp");
            expect(field.active).toBe("Erika Muster");
            press(field.view, "ArrowDown");
            expect(field.active).toBe("Dana");
        });

        it("keeps Escape from the form while the list is open, and only then", async () => {
            const field = new Field("", { formatting });
            const heard = jest.fn();
            field.view.dom.parentElement?.addEventListener("keydown", heard);
            await field.ask("@Da", [DANA]);
            press(field.view, "Escape");
            expect(heard).not.toHaveBeenCalled();
            press(field.view, "Escape");
            expect(heard).toHaveBeenCalledTimes(1);
        });

        it("leaves the keys alone while nobody is offered", async () => {
            const field = new Field("eins", { formatting });
            field.type("\n@Da");
            await field.pause();
            expect(field.status).toBe(STRINGS.searching);
            press(field.view, "ArrowUp");
            expect(field.box).toBeNull();
            expect(press(field.view, "Tab")).toBe(false);
        });

        it("leaves Enter with a modifier to the editor, whether the list is there or not", async () => {
            const field = new Field("", { formatting });
            // Asked right behind the picker, and in front of the editor.
            const heard = jest.fn(() => true);
            field.view.dispatch({
                effects: StateEffect.appendConfig.of(Prec.highest(keymap.of([{ key: "Ctrl-Enter", run: heard }]))),
            });
            press(field.view, "Enter", { ctrlKey: true });
            expect(heard).toHaveBeenCalledTimes(1);
            await field.ask("@Da", [DANA]);
            press(field.view, "Enter", { ctrlKey: true });
            expect(heard).toHaveBeenCalledTimes(2);
            expect(field.doc).toBe("@Da");
            expect(field.offered).toEqual(["Dana"]);
        });

        it("gives every field a list of its own", async () => {
            const fields = [new Field("", { formatting }), new Field("", { formatting })];
            const ids = new Set<string | undefined>();
            for (const field of fields) {
                await field.ask("@Da", [DANA]);
                ids.add(field.list?.id);
            }
            expect(ids.size).toBe(2);
        });
    });

    describe("for the mouse", () => {
        function pressOn(element: Element | undefined, button = 0): boolean {
            const event = new MouseEvent("mousedown", { button, bubbles: true, cancelable: true });
            element?.dispatchEvent(event);
            return event.defaultPrevented;
        }

        it("picks the person pressed on, and keeps the focus in the text", async () => {
            const field = new Field("", { formatting });
            await field.ask("@Da", [DANA, DANA_WINTER]);
            expect(pressOn(field.options[1]?.firstElementChild ?? undefined)).toBe(true);
            expect(field.names).toEqual(["Dana Winter"]);
        });

        it("picks nobody with another button, or beside the people", async () => {
            const field = new Field("", { formatting });
            await field.ask("@Da", [DANA], true);
            expect(pressOn(field.options[0], 2)).toBe(true);
            expect(pressOn(field.view.dom.querySelector(".cm-ay-people-status") ?? undefined)).toBe(true);
            expect(field.doc).toBe("@Da");
            expect(field.box).not.toBeNull();
        });
    });

    it("shows names and details as text", async () => {
        const field = new Field("", { formatting });
        const name = "<img src=x onerror=alert(1)>";
        await field.ask("@im", [{ ...DANA, name, jobTitle: "<b>Einkauf</b>" }]);

        expect(field.offered).toEqual([name]);
        expect(field.options[0]?.textContent).toContain("<b>Einkauf</b> · dana@example.com");
        expect(field.box?.querySelector("img, b")).toBeNull();
    });

    describe("while an input method is composing", () => {
        /** What an input method does: it changes the page, and the editor reads the change from there. */
        async function compose(field: Field, text: string): Promise<void> {
            const line = field.view.contentDOM.querySelector(".cm-line");
            const node = line?.firstChild;
            if (!(node instanceof Text)) {
                throw new Error("the line has no text to compose in");
            }
            node.data = text;
            document.getSelection()?.collapse(node, text.length);
            await flush();
        }

        it("follows what is composed, and leaves the keys to the input method", async () => {
            const field = new Field("", { formatting });
            await focus(field.view);
            field.type("@");
            field.view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
            await compose(field, "@D");
            await compose(field, "@Da");
            expect(field.view.composing).toBe(true);
            await field.pause();
            await field.search.answer([DANA, DANA_WINTER]);
            expect(field.offered).toEqual(["Dana", "Dana Winter"]);

            for (const key of ["ArrowDown", "Enter", "Tab", "Escape"]) {
                press(field.view, key, { isComposing: true });
            }
            expect(field.doc).toBe("@Da");
            expect(field.active).toBe("Dana");

            field.view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
            // jsdom passes for Safari, where the key that ends composing comes once more right after it.
            jest.advanceTimersByTime(200);
            press(field.view, "Enter");
            expect(field.doc).toBe("@Dana ");
        });

        it("leaves it the first key, too, before anything is composed", async () => {
            const field = new Field("", { formatting });
            await field.ask("@Da", [DANA, DANA_WINTER]);
            field.view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
            for (const key of ["ArrowDown", "Tab", "Escape"]) {
                press(field.view, key, { isComposing: true });
            }
            expect(field.doc).toBe("@Da");
            expect(field.active).toBe("Dana");
        });
    });

    it("waits for nothing any more once the answer is there and the editor is gone", async () => {
        const field = new Field("", { formatting });
        await field.ask("@Da", [DANA]);
        unmountAll();
        expect(jest.getTimerCount()).toBe(0);
    });

    it("dispatches nothing once the editor is gone", async () => {
        const field = new Field("", { formatting });
        field.type("@Da");
        await field.pause();
        const { search, view } = field;
        const dispatch = jest.spyOn(view, "dispatch");
        view.destroy();
        await search.answer([DANA]);
        expect(dispatch).not.toHaveBeenCalled();

        const waiting = new Field("", { formatting });
        waiting.type("@Da");
        waiting.view.destroy();
        await waiting.pause();
        expect(waiting.search.asked).toEqual([]);
    });
});

describe("a pick next to formatting", () => {
    it.each([
        // The space comes behind the signs, or nothing would be bold any more.
        ["**@Da¦**", "**@Dana** ¦"],
        ["**@Da¦** und", "**@Dana** ¦und"],
        ["***@Da¦***", "***@Dana*** ¦"],
        ["**a ~~@Da¦~~**", "**a ~~@Dana~~** ¦"],
        ["a ==@Da¦==, b", "a ==@Dana== ¦, b"],
        ["*@Da¦*", "*@Dana* ¦"],
        ["_@Da¦_", "_@Dana_ ¦"],
        // In the middle of bold text there is no sign to go behind.
        ["**@Da¦ und Co**", "**@Dana ¦und Co**"],
        ["**@Da¦, Co**", "**@Dana ¦, Co**"],
        ["@Da¦**und**", "@Dana ¦**und**"],
        ["[@Da¦](https://example.com)", "[@Dana ¦](https://example.com)"],
        ["[**@Da¦**](https://example.com)", "[**@Dana** ¦](https://example.com)"],
        ["| a |\n|---|\n|@Da¦|", "| a |\n|---|\n|@Dana ¦|"],
    ])("%j becomes %j", async (before, after) => {
        const caret = before.indexOf("¦");
        // Everything but the last letter stands there, and that one is typed.
        const field = new Field(before.replace("a¦", ""), {});
        field.caret(caret - 1);
        await field.ask("a", [DANA]);
        press(field.view, "Enter");

        expect(`${field.doc.slice(0, field.head)}¦${field.doc.slice(field.head)}`).toBe(after);
        expect(field.shown).toEqual(["@Dana"]);
        expect(field.changes).toEqual([{ directory: [personOf(DANA)], picked: personOf(DANA) }]);
    });
});

describe("a name in a field with formatting", () => {
    it.each([
        "Dana *Stern* Winter",
        "Dana_Winter_",
        "_Dana_",
        "Dana [IT]",
        "Dana (Einkauf)",
        "Dana `x`",
        "A&amp;B Dana",
        "Dana ~~alt~~",
        "Dana ==neu==",
        "Dana | Winter",
        "Dana \\ Winter",
        "O'Brien, Dana",
        "Dana https://example.com/a_b",
        "Dana <Extern>",
        "1. Dana",
        "# Dana",
        "Dana  Winter",
        "Дана Зимняя",
        "Dana 😀",
        "Dana !",
    ])("arrives unchanged in the plain text: %s", async (name) => {
        const field = new Field("Hallo ", {});
        await field.ask("@Da", [{ ...DANA, name }]);
        press(field.view, "Enter");
        field.type("danke");

        const { directory } = field.changes[0] ?? { directory: [] };
        const [person] = directory;
        expect(field.plainText).toBe(`Hallo @${person?.name ?? ""} danke`);
        // As plain text writes it, which has signs of its own for angle brackets.
        expect(person?.name).toBe(canonicalPlainText(name));
        expect(field.names).toHaveLength(1);
        expect(field.view.state.field(fieldReading).kind).toBe("formatted");
    });

    it("is written as it is where a backslash would show", async () => {
        const field = new Field("<div>\n", {});
        await field.ask("@Da", [{ ...DANA, name: "Dana_W_" }]);
        press(field.view, "Enter");
        expect(field.doc).toBe("<div>\n@Dana_W_ ");
        expect(field.names).toEqual(["Dana_W_"]);
    });

    it("is not taken for somebody else because of a backslash that shows", async () => {
        const field = new Field("<div>\n", { people: [personOf(DANA)] });
        await field.ask("@Da", [{ ...ERIKA, name: "Dana [IT]" }]);
        press(field.view, "Enter");
        expect(field.doc).toBe("<div>\n@Dana [IT] ");
        expect(field.names).toEqual(["Dana [IT]"]);
    });

    it("is refused when it would cost the field its formatting", async () => {
        const text = `${"a".repeat(MAX_TEXT_LENGTH - 10)} `;
        const field = new Field(text);
        await field.ask("@Da", [{ ...DANA, name: "Dana Sommer" }]);
        press(field.view, "Enter");

        expect(field.doc).toBe(`${text}@Da`);
        expect(field.status).toBe(STRINGS.refusals["too-long"]);
        expect(field.view.state.field(fieldReading).kind).toBe("formatted");
    });
});
