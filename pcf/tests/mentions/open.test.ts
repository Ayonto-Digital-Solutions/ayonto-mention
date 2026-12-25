/** Opening somebody who is mentioned: when, by what, and what a name says about it. */
import { Prec, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { reconfigure } from "../../src/editor/setup";
import { openPersonAt } from "../../src/editor/mentions/open";
import { focus, press, saidBy, setupFor, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, ERIKA, Field, STRINGS, flush, personOf } from "./support";
import type { FieldOptions } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

const PEOPLE = [personOf(DANA), personOf(ERIKA)];
const READING = STRINGS.openPerson(DANA.name);
const EDITING = STRINGS.openPersonHint(DANA.name);

/** The names on the page. A name can be in more than one piece. */
function names(field: Field): readonly HTMLElement[] {
    return [...field.view.contentDOM.querySelectorAll<HTMLElement>(".cm-ay-mention")];
}

function titles(field: Field): readonly (string | null)[] {
    return names(field).map((name) => name.getAttribute("title"));
}

/** Clicks on the first name, or on the element given. Returns whether the browser was kept from acting on it. */
function click(field: Field, modifiers: MouseEventInit = {}, element?: Element | null): boolean {
    const target = element ?? names(field)[0];
    if (target === undefined) {
        throw new Error("no name is shown");
    }
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...modifiers });
    target.dispatchEvent(event);
    return event.defaultPrevented;
}

describe.each([
    ["with formatting", true],
    ["without formatting", false],
])("a name in a field %s", (_kind, formatting) => {
    const text = `Hallo @${DANA.name} und @${ERIKA.name}`;
    const fieldOf = (options: FieldOptions = {}, content = text): Field => new Field(content, { formatting, people: PEOPLE, ...options });

    it("opens the person on a click while the field is read, and says so", () => {
        const field = fieldOf({ mode: "read" });
        expect(titles(field)).toEqual([READING, STRINGS.openPerson(ERIKA.name)]);

        click(field);
        expect(field.opened).toEqual([personOf(DANA)]);
        click(field, {}, names(field)[1]);
        expect(field.opened).toEqual([personOf(DANA), personOf(ERIKA)]);
    });

    it("does so in a field that is locked", () => {
        const field = fieldOf({ readOnly: true });
        expect(titles(field)[0]).toBe(READING);

        click(field);
        expect(field.opened).toEqual([personOf(DANA)]);
        expect(field.doc).toBe(text);
    });

    it("opens the person on a click in a field nobody is in, and says so", () => {
        const field = fieldOf();
        expect(titles(field)[0]).toBe(READING);
        const pressed = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
        names(field)[0]?.dispatchEvent(pressed);

        click(field);

        expect(pressed.defaultPrevented).toBe(true);
        expect(field.view.hasFocus).toBe(false);
        expect(field.opened).toEqual([personOf(DANA)]);
    });

    it("opens the person on the round sign as on the name", async () => {
        const field = fieldOf({ mode: "read" });
        click(field, {}, field.view.contentDOM.querySelector(".cm-ay-avatar"));
        expect(field.opened).toEqual([personOf(DANA)]);

        const written = fieldOf();
        await focus(written.view);
        const writtenSign = written.view.contentDOM.querySelector(".cm-ay-avatar");
        click(written, {}, writtenSign);
        expect(written.opened).toEqual([]);
        click(written, { ctrlKey: true }, writtenSign);
        expect(written.opened).toEqual([personOf(DANA)]);
    });

    it("leaves a plain click to the caret while editing", async () => {
        const field = fieldOf();
        await focus(field.view);
        click(field);
        click(field, { shiftKey: true });
        click(field, { altKey: true });
        expect(field.opened).toEqual([]);
    });

    it.each(["ctrlKey", "metaKey"] as const)("opens the person on a click with %s while editing, and says so", async (modifier) => {
        const field = fieldOf();
        await focus(field.view);
        expect(titles(field)[0]).toBe(EDITING);

        click(field, { [modifier]: true });
        expect(field.opened).toEqual([personOf(DANA)]);
        expect(field.doc).toBe(text);
        expect(field.changes).toEqual([]);
    });

    it("says another thing as soon as the mode is another", () => {
        const field = fieldOf();
        const before = setupFor(text);
        field.view.dispatch({ effects: reconfigure(before, { ...before, mode: "read" }) });
        expect(titles(field)[0]).toBe(READING);

        click(field);
        expect(field.opened).toEqual([personOf(DANA)]);
    });

    it.each(["edit", "read"] as const)("opens the person from the keyboard in the %s mode, with the caret at the name", (mode) => {
        const field = fieldOf({ mode });
        for (const caret of [text.indexOf("@Dana"), text.indexOf("ana"), text.indexOf(" und")]) {
            field.caret(caret);
            expect(press(field.view, "Enter", { ctrlKey: true })).toBe(true);
        }
        expect(field.opened).toEqual([personOf(DANA), personOf(DANA), personOf(DANA)]);
        expect(field.doc).toBe(text);
    });

    it("opens nobody from the keyboard with the caret elsewhere, and the key puts no line into the text", () => {
        const field = fieldOf();
        for (const caret of [0, text.indexOf("@Dana") - 1, text.indexOf("und") + 1]) {
            field.caret(caret);
            expect(press(field.view, "Enter", { ctrlKey: true })).toBe(true);
        }
        expect(field.opened).toEqual([]);
        expect(field.doc).toBe(text);
    });

    it("leaves the key to an input method that is composing", () => {
        const field = fieldOf();
        field.caret(text.indexOf("ana"));
        jest.spyOn(field.view, "compositionStarted", "get").mockReturnValue(true);
        press(field.view, "Enter", { ctrlKey: true });
        expect(field.opened).toEqual([]);
    });

    it("opens nobody where only text stands, also when it looks like a name", () => {
        const field = fieldOf({ mode: "read" }, "Hallo @Kim und @Dana");
        const line = field.view.contentDOM.querySelector(".cm-line");
        click(field, {}, line);
        expect(openPersonAt(field.view, 7)).toBe(false);
        expect(field.opened).toEqual([]);
    });

    it.each(["edit", "read"] as const)("does not offer it in the %s mode where the host has no way to", (mode) => {
        const field = fieldOf({ mode, setup: { open: null } });
        expect(field.shown).toEqual([`@${DANA.name}`, `@${ERIKA.name}`]);
        expect(titles(field)).toEqual([null, null]);
        expect(names(field).map((name) => name.classList.contains("cm-ay-mention-opens"))).toEqual([false, false]);

        click(field, { ctrlKey: true });
        field.caret(text.indexOf("ana"));
        press(field.view, "Enter", { ctrlKey: true });
        expect(field.doc).toBe(text);
    });

    it("goes on where mentioning is turned off: whoever stands there can be opened", () => {
        const field = fieldOf({ mode: "read", setup: { enabled: () => false } });
        click(field);
        expect(field.opened).toEqual([personOf(DANA)]);
    });

    it("opens whoever was just picked", async () => {
        const field = fieldOf({ people: [] }, "");
        await focus(field.view);
        field.type("@Da");
        jest.advanceTimersByTime(250);
        await flush();
        await field.search.answer([DANA]);
        press(field.view, "Enter");
        expect(titles(field)).toEqual([EDITING]);

        click(field, { ctrlKey: true });
        expect(field.opened).toEqual([personOf(DANA)]);
    });

    it("has the name in its title as text, whatever it is", () => {
        const odd = { name: 'Dana" onclick="alert(1)', userId: DANA.id };
        const field = fieldOf({ mode: "read", people: [odd] }, `Hallo @${odd.name}`);
        expect(titles(field)).toEqual([STRINGS.openPerson(odd.name)]);
        expect(names(field)[0]?.getAttributeNames().sort()).toEqual(["class", "title"]);

        click(field);
        expect(field.opened).toEqual([odd]);
    });
});

describe("a name in a field with formatting", () => {
    it("opens from every piece of it", () => {
        const field = new Field("Hallo @Da**na** und", { mode: "read", people: PEOPLE });
        expect(saidBy(field.view.contentDOM)).toContain("Hallo @Dana und");
        expect(titles(field).every((title) => title === READING)).toBe(true);

        const pieces = names(field).flatMap((name) => [name, ...name.querySelectorAll("*")]);
        pieces.forEach((piece) => click(field, {}, piece));
        expect(field.opened).toEqual(pieces.map(() => personOf(DANA)));
    });

    it("does not open in the source mode, and does not offer it", () => {
        for (const readOnly of [false, true]) {
            const field = new Field("Hallo @Dana", { mode: "source", readOnly, people: PEOPLE });
            expect(titles(field)).toEqual([null]);

            click(field, { ctrlKey: true });
            field.caret(8);
            expect(press(field.view, "Enter", { ctrlKey: true })).toBe(true);
            expect(field.opened).toEqual([]);
        }
    });

    describe.each([
        ["the text of a link", "Siehe [die Seite von @Dana hier](https://example.com/a)", "https://example.com/a"],
        ["a link that is defined elsewhere", "Siehe [@Dana][eins]\n\n[eins]: https://example.com/b", "https://example.com/b"],
        ["a link that has only a part of it", "Siehe @[Dana](https://example.com/c)", "https://example.com/c"],
    ])("that stands in %s", (_where, markdown, address) => {
        it.each(["read", "edit"] as const)("leaves the click and the key to the link in the %s mode", (mode) => {
            const links: string[] = [];
            const field = new Field(markdown, { mode, people: PEOPLE, openLink: (url) => links.push(url) });
            expect(field.shown).toHaveLength(1);
            expect(titles(field).every((title) => title === null)).toBe(true);

            const link = field.view.contentDOM.querySelector("a.cm-ay-link");
            click(field, { ctrlKey: true }, link?.querySelector(".cm-ay-mention") ?? link);
            expect(links).toEqual([address]);

            field.caret(markdown.indexOf("ana"));
            press(field.view, "Enter", { ctrlKey: true });
            expect(links).toEqual([address, address]);
            expect(field.opened).toEqual([]);
        });

        it("opens the link on the round sign as well, and only on a click that is meant to", async () => {
            const links: string[] = [];
            const field = new Field(markdown, { people: PEOPLE, openLink: (url) => links.push(url) });
            const sign = (): Element | null => field.view.contentDOM.querySelector(".cm-ay-avatar");
            const pressed = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
            sign()?.dispatchEvent(pressed);
            expect(pressed.defaultPrevented).toBe(true);
            click(field, {}, sign());
            expect(links).toEqual([address]);

            await focus(field.view);
            click(field, {}, sign());
            expect(links).toEqual([address]);
            click(field, { ctrlKey: true }, sign());
            expect(links).toEqual([address, address]);
            expect(field.opened).toEqual([]);

            // The middle button is one way more to open a link, and none to open a person.
            const middle = { bubbles: true, cancelable: true, button: 1 };
            sign()?.dispatchEvent(new MouseEvent("auxclick", middle));
            expect(links).toHaveLength(2);
            sign()?.dispatchEvent(new MouseEvent("auxclick", { ...middle, ctrlKey: true }));
            expect(links).toHaveLength(3);
        });
    });

    it("opens nobody in a link that is not opened: it says so, and nothing else", () => {
        const field = new Field("Siehe [@Dana](javascript:alert(1))", { mode: "read", people: PEOPLE });
        expect(field.shown).toEqual(["@Dana"]);
        expect(titles(field)).toEqual([null]);

        click(field);
        click(field, {}, field.view.contentDOM.querySelector(".cm-ay-avatar"));
        expect(field.opened).toEqual([]);
    });

    it.each([
        ["whose address is not allowed", "Siehe [@Dana](javascript:alert(1))"],
        ["that begins later in the name", "Siehe @Dana [Winter](https://example.com/)"],
    ])("leaves a press on the sign to the editor in a link %s", (_which, markdown) => {
        const field = new Field(markdown, { people: [personOf(DANA), personOf(DANA_WINTER)] });
        const pressed = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 1 });
        const own = jest.fn(() => true);
        field.view.dispatch({
            effects: StateEffect.appendConfig.of(Prec.lowest(EditorView.domEventHandlers({ mousedown: own }))),
        });
        field.view.contentDOM.querySelector(".cm-ay-avatar")?.dispatchEvent(pressed);
        expect(own).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["text in brackets that is no link", "Siehe [@Dana] dort"],
        ["text in front of a link", "@Dana, [hier](https://example.com/)"],
        ["text behind a link", "[hier](https://example.com/) @Dana"],
        ["a task", "- [ ] @Dana"],
    ])("opens in %s", async (_where, markdown) => {
        const field = new Field(markdown, { people: PEOPLE });
        await focus(field.view);
        expect(titles(field)).toEqual([EDITING]);

        field.caret(markdown.indexOf("ana"));
        press(field.view, "Enter", { ctrlKey: true });
        expect(field.opened).toEqual([personOf(DANA)]);
        expect(field.doc).toBe(markdown);
    });
});
