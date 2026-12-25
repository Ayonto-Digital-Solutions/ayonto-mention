/** The round sign of a person: its letters, its colour, and where it stands for the "@". */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { Avatar, FluentProvider, teamsDarkTheme, teamsLightTheme, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import type { Theme } from "@fluentui/react-components";

import { avatarOf, initialsOf } from "../../src/editor/mentions/avatar";
import { press, saidBy, take, unmountAll } from "../editor/support";
import { DANA, DANA_WINTER, Field, personOf } from "./support";

afterEach(unmountAll);

describe("the letters", () => {
    it.each([
        ["one word", "Alex", "A"],
        ["two words", "Alex Muster", "AM"],
        ["four words", "Alex von der Muster", "AM"],
        ["small letters", "alex muster", "AM"],
        ["a double name", "Kim-Robin Beispiel-Muster", "KB"],
        ["a company behind the name", "Alex Muster (Beispiel GmbH)", "AM"],
        ["a department in other brackets", "Alex Muster [Vertrieb] {2}", "AM"],
        ["the last name first", "Muster, Alex", "MA"],
        ["the last name first and no space", "Muster,Alex", "MA"],
        ["the last name first, with a company", "Muster, Alex (Beispiel GmbH)", "MA"],
        ["a number", "Team 7", "T7"],
        ["an umlaut", "Özlem Übung", "ÖÜ"],
        ["accents that are characters of their own", "E\u0301lodie A\u030angstro\u0308m", "E\u0301A\u030a"],
        ["Greek", "Αλέξης Παράδειγμα", "ΑΠ"],
        ["Cyrillic", "Анна Пример", "АП"],
        ["Chinese", "王小明", "王"],
        ["Japanese", "山田 太郎", "山太"],
        ["Korean", "김민준", "김"],
        ["Arabic", "أحمد مثال", "أم"],
        ["letters beyond the first plane", "𠮷田 太郎", "𠮷太"],
    ])("of a name with %s", (_what, name, letters) => {
        expect(initialsOf(name)).toBe(letters);
    });

    it.each([
        ["all of it in brackets", "(Beispiel GmbH)", "BG"],
        ["digits alone", "4711", "4"],
        ["no letter and no digit", "***", "@"],
        ["a picture", "🙂", "@"],
        ["nothing", "", "@"],
    ])("are never none: a name with %s", (_what, name, letters) => {
        expect(initialsOf(name)).toBe(letters);
    });
});

/** Names enough to have every colour, and some that are not Latin. */
const NAMES = [
    ...Array.from({ length: 200 }, (_name, index) => `Person ${index.toString(36)} Muster`),
    "Alex Muster",
    "Kim Beispiel",
    "Robin Probe",
    "Özlem Übung",
    "王小明",
];

describe("the colour", () => {
    it("is the one Fluent gives a person of that name", () => {
        const container = document.createElement("div");
        document.body.append(container);
        act(() => {
            ReactDOM.render(
                <FluentProvider theme={webLightTheme}>
                    {NAMES.map((name) => (
                        <Avatar
                            color="colorful"
                            // Fluent has a picture for a name it finds no letters in.
                            icon={{ className: "letters" }}
                            initials={{ className: "letters" }}
                            key={name}
                            name={name}
                        />
                    ))}
                </FluentProvider>,
                container,
            );
        });
        const fluent = [...container.querySelectorAll(".letters")].map((letters) => {
            const { backgroundColor, color } = getComputedStyle(letters);
            return [backgroundColor, color];
        });
        const own = NAMES.map((name) => {
            const { backgroundColor, color } = avatarOf(name).style;
            return [backgroundColor, color];
        });

        expect(own).toEqual(fluent);
        expect(new Set(own.map(([background]) => background)).size).toBe(30);
        expect(own.flat().every((colour) => /^var\(--colorPalette\w+2\)$/.test(colour ?? ""))).toBe(true);

        act(() => {
            ReactDOM.unmountComponentAtNode(container);
        });
        container.remove();
    });

    /** How bright a colour is, as WCAG 2 measures it. */
    function brightnessOf(colour: string): number {
        const [red = 0, green = 0, blue = 0] = [1, 3, 5]
            .map((at) => parseInt(colour.slice(at, at + 2), 16) / 255)
            .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    }

    function contrastOf(theme: Theme, name: string): number {
        const [background, letters] = [avatarOf(name).style.backgroundColor, avatarOf(name).style.color].map((colour) => {
            const value = theme[/^var\(--(\w+)\)$/.exec(colour)?.[1] as keyof Theme];
            expect(value).toMatch(/^#[0-9a-f]{6}$/i);
            return brightnessOf(value as string);
        });
        const [dark = 0, light = 0] = [background ?? 0, letters ?? 0].sort((left, right) => left - right);
        return (light + 0.05) / (dark + 0.05);
    }

    it.each([
        ["light", webLightTheme],
        ["dark", webDarkTheme],
        ["light, in Teams", teamsLightTheme],
        ["dark, in Teams", teamsDarkTheme],
    ])("lets the letters be read: %s", (_what, theme) => {
        expect(Math.min(...NAMES.map((name) => contrastOf(theme, name)))).toBeGreaterThanOrEqual(4.5);
    });
});

const KINDS = [
    ["with formatting", true],
    ["without formatting", false],
] as const;

function signs(field: Field): readonly HTMLElement[] {
    return [...field.view.contentDOM.querySelectorAll<HTMLElement>(".cm-ay-avatar")];
}

describe.each(KINDS)("a name in a field %s", (_kind, formatting) => {
    const people = [personOf(DANA), personOf(DANA_WINTER)];
    const fieldOf = (text: string): Field => new Field(text, { formatting, people });

    it("has the sign in place of its @, and says it to whoever has the text read out", () => {
        const field = fieldOf("Hallo @Dana Winter und @Dana");
        expect(signs(field).map((sign) => sign.getAttribute("data-initials"))).toEqual(["DW", "D"]);
        expect(signs(field).map((sign) => [sign.getAttribute("role"), sign.getAttribute("aria-label")])).toEqual([
            ["img", "@"],
            ["img", "@"],
        ]);
        // The letters are no text: neither found, nor read out, nor copied.
        expect(field.view.contentDOM.textContent).toBe("Hallo Dana Winter und Dana");
        expect(saidBy(field.view.contentDOM)).toBe("Hallo @Dana Winter und @Dana");
        expect(signs(field).every((sign) => sign.closest(".cm-ay-mention") !== null)).toBe(true);
    });

    it("has letters that are for the eye alone", () => {
        fieldOf("Hallo @Dana");
        const rules = [...document.querySelectorAll("style")].map((style) => style.textContent).join("\n");
        expect(rules).toMatch(/\.cm-ay-avatar\[data-initials\]::before \{content: attr\(data-initials\) \/ "";\}/);
    });

    it("is held on one line with the name, which is one piece and goes on on the next as any text does", () => {
        const field = fieldOf("Hallo @Dana Winter und");
        const [name] = field.view.contentDOM.querySelectorAll(".cm-ay-mention");
        const text = name?.lastElementChild ?? null;
        expect(text?.childNodes).toHaveLength(1);
        expect(text?.textContent).toBe("Dana Winter");
        expect(name === undefined ? "" : getComputedStyle(name).whiteSpace).toBe("pre");
        expect(text === null ? "" : getComputedStyle(text).whiteSpace).toBe("break-spaces");
    });

    it("leaves a name whose @ is shown to the rules of any text", () => {
        const field = new Field("Hallo @Dana Winter", { formatting, mode: "source", people: [personOf(DANA_WINTER)] });
        expect([...field.view.contentDOM.querySelectorAll("[class*=mention-]")]).toEqual([]);
    });

    it("has none for an @ that names nobody", () => {
        const field = fieldOf("Hallo @Niemand, dana@example.com, @");
        expect(signs(field)).toEqual([]);
        expect(field.view.contentDOM.textContent).toBe("Hallo @Niemand, dana@example.com, @");
    });

    it("is copied with its @, whatever part of the text is taken", async () => {
        const field = fieldOf("Hallo @Dana Winter und");
        field.select(0, field.doc.length);
        expect((await take(field.view))["text/plain"]).toBe("Hallo @Dana Winter und");
        field.select(6, 18);
        expect((await take(field.view))["text/plain"]).toBe("@Dana Winter");
    });

    it.each([
        ["Delete", 6],
        ["Delete", 7],
        ["Backspace", 7],
        ["Backspace", 8],
    ])("goes as a whole with %s beside the sign (%i)", (key, caret) => {
        const field = fieldOf("Hallo @Dana Winter und");
        // Typing can leave the caret behind the "@".
        field.view.dispatch({ selection: { anchor: caret }, filter: false });
        expect(field.head).toBe(caret);
        press(field.view, key);
        expect(field.doc).toBe("Hallo und");
        expect(field.names).toEqual([]);
        expect(signs(field)).toEqual([]);
    });
});

it("is the same in the list of people, where the name alone is read out", async () => {
    jest.useFakeTimers();
    try {
        const field = new Field("");
        await field.ask("@Da", [DANA_WINTER]);
        const [offered] = [...field.view.dom.querySelectorAll<HTMLElement>("[role=option] .cm-ay-avatar")];
        expect(offered?.getAttribute("aria-hidden")).toBe("true");
        press(field.view, "Enter");
        const [written] = signs(field);
        expect(written?.getAttribute("style")).toBe(offered?.getAttribute("style"));
        expect(written?.getAttribute("data-initials")).toBe("DW");
        expect(offered?.getAttribute("data-initials")).toBe("DW");
    } finally {
        jest.useRealTimers();
    }
});

describe("a name in a field with formatting", () => {
    it("shows the @ and no sign where the text is shown as it is written", () => {
        const field = new Field("Hallo **@Dana**", { mode: "source", people: [personOf(DANA)] });
        expect(signs(field)).toEqual([]);
        expect(field.view.contentDOM.textContent).toBe("Hallo **@Dana**");
        expect(field.view.contentDOM.querySelector(".cm-ay-mention")?.textContent).toBe("@Dana");
    });

    it.each([
        ["in bold text", "Hallo **@Dana** und"],
        ["that is bold itself", "Hallo @**Dana** und"],
        ["that is bold in part", "Hallo @Da**na** und"],
        ["in a link", "Hallo [@Dana](https://example.com/) und"],
        ["with a backslash in front", "Hallo \\@Dana und"],
        ["in code", "Hallo `@Dana` und"],
    ])("has one sign and no other @: %s", (_what, markdown) => {
        for (const mode of ["edit", "read"] as const) {
            const field = new Field(markdown, { mode, people: [personOf(DANA)] });
            expect(signs(field)).toHaveLength(1);
            expect(field.view.contentDOM.textContent).toBe("Hallo Dana und");
            expect(saidBy(field.view.contentDOM)).toBe("Hallo @Dana und");
        }
    });

    it("has the letters of the name and not of the capitals it is read in", () => {
        const field = new Field("# Für @dana weiß", { people: [{ name: "dana weiß", userId: DANA.id }] });
        expect(signs(field).map((sign) => sign.getAttribute("data-initials"))).toEqual(["DW"]);
    });
});
