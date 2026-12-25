/**
 * Formatting and mentions in one text, as close together as they get: a sign
 * right in front of an "@", a name inside of bold text, a list that starts with
 * somebody. Whatever a button does, whoever was mentioned still is.
 */
import type { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";

import { readMentions } from "../../../src/domain/mentionDirectory";
import { fieldReading } from "../../../src/editor/fieldState";
import type { BlockCommand } from "../../../src/editor/formatting/blocks";
import { INLINE_KINDS } from "../../../src/editor/formatting/inline";
import type { LinkDraft } from "../../../src/editor/formatting/link";
import { finishLink, insertRule, removeLink, toggleBlock, toggleInline, toolsOf } from "../../../src/editor/formatting/tools";
import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import { DANA, DANA_WINTER, ERIKA, Field, personOf } from "../../mentions/support";
import { press, unmountAll } from "../support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

const bold = toggleInline("strong");
const italic = toggleInline("emphasis");
const BLOCKS: readonly BlockCommand[] = [
    { block: "heading", level: 1 },
    { block: "heading", level: 2 },
    { block: "list", kind: "bullet" },
    { block: "list", kind: "ordered" },
    { block: "list", kind: "task" },
    { block: "quote" },
];

function plainText(view: EditorView): string {
    return view.state.field(fieldReading).plainText;
}

describe("somebody picked where formatting is", () => {
    test.each([
        ["with a button pressed before the @", "", [bold], "**@Dana Winter** "],
        ["with two buttons pressed", "Hallo ", [bold, italic], "Hallo ***@Dana Winter*** "],
        ["in a list just started", "", [toggleBlock({ block: "list", kind: "bullet" })], "- @Dana Winter "],
        ["in a task just started", "", [toggleBlock({ block: "list", kind: "task" })], "- [ ] @Dana Winter "],
        ["in a quote just started", "", [toggleBlock({ block: "quote" })], "> @Dana Winter "],
        ["in bold text in a list", "", [toggleBlock({ block: "list", kind: "ordered" }), bold], "1. **@Dana Winter** "],
    ])("%s", async (_name, text, buttons, expected) => {
        const field = new Field(text);
        buttons.forEach((button) => button(field.view));
        await field.ask("@Da", [DANA_WINTER]);
        press(field.view, "Enter");
        expect(field.doc).toBe(expected);
        expect(field.names).toEqual(["Dana Winter"]);
    });

    test.each([
        ["", [bold], "", "**@Dana Winter bitte** "],
        ["", [bold, italic], "", "***@Dana Winter bitte*** "],
        ["**Hallo **", [], "", "**Hallo @Dana Winter bitte** "],
        ["", [bold], " gern", "**@Dana Winter bitte** gern"],
    ])("behind the name the formatting goes on, as behind any other word (%#)", async (text, buttons, behind, expected) => {
        const field = new Field(text + behind);
        field.view.dispatch({ selection: { anchor: text.endsWith("**") ? text.length - 2 : text.length } });
        buttons.forEach((button) => button(field.view));
        await field.ask("@Da", [DANA_WINTER]);
        press(field.view, "Enter");
        expect([...toolsOf(field.view.state).inline]).not.toEqual([]);
        field.type("bitte ");
        expect(field.doc.trimEnd()).toBe(expected.trimEnd());
        expect(field.names).toEqual(["Dana Winter"]);
    });

    test("pressed again behind the name, the button ends it", async () => {
        const field = new Field("");
        bold(field.view);
        await field.ask("@Da", [DANA_WINTER]);
        press(field.view, "Enter");
        bold(field.view);
        expect([...toolsOf(field.view.state).inline]).toEqual([]);
        field.type("bitte");
        expect(field.doc).toBe("**@Dana Winter** bitte");
        expect(field.names).toEqual(["Dana Winter"]);
    });

    test.each(["*", "**", "_", "~~", "==", "(", "- ", "> ", "# ", "1. ", "- [ ] ", "| a |\n|---|\n| "])(
        "right behind %s written by hand",
        async (sign) => {
            const field = new Field("");
            field.type(sign);
            await field.ask("@Da", [DANA]);
            press(field.view, "Enter");
            expect(field.names).toEqual(["Dana"]);
            expect(field.doc).toContain("@Dana");
        },
    );
});

describe("a button pressed on somebody who is mentioned", () => {
    const people = [DANA, DANA_WINTER, ERIKA].map(personOf);

    test("takes the whole name, wherever in it the caret stands", () => {
        const field = new Field("Hallo @Dana Winter, bitte", { people });
        field.caretBehind("@Da");
        bold(field.view);
        expect(field.doc).toBe("Hallo **@Dana Winter**, bitte");
        expect(toolsOf(field.view.state).inline.has("strong")).toBe(true);
        bold(field.view);
        expect(field.doc).toBe("Hallo @Dana Winter, bitte");
    });

    test("takes the whole name when only a part of it is selected", () => {
        const field = new Field("Hallo @Dana Winter bitte", { people });
        field.select(12, 21);
        bold(field.view);
        expect(field.doc).toBe("Hallo **@Dana Winter bi**tte");
        expect(field.names).toEqual(["Dana Winter"]);
    });

    test.each(INLINE_KINDS.filter((kind) => kind !== "code"))("keeps them mentioned as %s", (kind) => {
        const field = new Field("@Dana Winter", { people });
        field.select(0, 12);
        toggleInline(kind)(field.view);
        expect(field.doc).not.toBe("@Dana Winter");
        expect(field.names).toEqual(["Dana Winter"]);
        expect(plainText(field.view)).toBe("@Dana Winter");
    });

    test("one step back takes the formatting off, and nobody goes with it", () => {
        const field = new Field("@Dana Winter", { people });
        field.select(0, 12);
        bold(field.view);
        undo(field.view);
        expect(field.doc).toBe("@Dana Winter");
        expect(field.names).toEqual(["Dana Winter"]);
    });

    test("two people right next to each other stay two people", () => {
        const field = new Field("@Dana @Erika Muster", { people });
        field.caretBehind("@Er");
        bold(field.view);
        field.caretBehind("@Da");
        italic(field.view);
        expect(field.doc).toBe("*@Dana* **@Erika Muster**");
        expect(field.names).toEqual(["Dana", "Erika Muster"]);
    });

    test.each(BLOCKS)("keeps everybody on lines a backslash holds together, as %j", (block) => {
        const field = new Field("@Dana\\\n@Erika Muster\\\n@Dana Winter", { people });
        field.select(0, field.doc.length);
        toggleBlock(block)(field.view);
        expect(field.names).toEqual(expect.arrayContaining(["Dana", "Erika Muster", "Dana Winter"]));
        expect(plainText(field.view)).not.toContain("\\");
    });

    test("a link can be made of somebody, and taken off again", () => {
        const field = new Field("Hallo @Dana Winter, bitte", { people });
        field.caretBehind("@Da");
        const { from, to } = { from: 6, to: 18 };
        const draft: LinkDraft = { from, to, text: "@Dana Winter", label: "@Dana Winter", address: "", isLink: false };
        expect(finishLink(field.view, draft, draft.text, "example.com")).toBe(true);
        expect(field.doc).toBe("Hallo [@Dana Winter](https://example.com/), bitte");
        expect(field.names).toEqual(["Dana Winter"]);
        removeLink(field.view, { ...draft, to: field.doc.indexOf(",") });
        expect(field.doc).toBe("Hallo @Dana Winter, bitte");
        expect(field.names).toEqual(["Dana Winter"]);
    });

    test("a letter typed next to bold text with a name does not take the name away", () => {
        const field = new Field("**@Dana Winter** ok", { people });
        field.caret(16);
        field.type(", a");
        expect(field.names).toEqual(["Dana Winter"]);
        expect(plainText(field.view)).toBe("@Dana Winter, a ok");
    });
});

test(
    "whoever is mentioned stays mentioned, whatever button is pressed",
    () => {
        const people = [DANA, DANA_WINTER, ERIKA].map(personOf);
        const PARTS = [
            "@Dana", "@Dana Winter", "@Erika Muster", " ", " ", " ", ", ", ".", "\n", "\n\n", "bitte", "*", "**", "_", "~~", "==",
            "(", ")", "- ", "> ", "1. ", "# ", "**a** ", "*b* ",
        ];
        let pressed = 0;
        for (let seed = 1; seed <= 1200; seed++) {
            const next = seededRandom(seed);
            const below = (limit: number): number => Math.floor(next() * limit);
            const text = Array.from({ length: 2 + below(9) }, () => PARTS[below(PARTS.length)] ?? "").join("");
            const field = new Field(text, { people });
            for (let round = 0; round < 3; round++) {
                const { length } = field.view.state.doc;
                const from = below(length + 1);
                field.select(from, next() < 0.4 ? from : from + below(length + 1 - from));
                const before = readMentions(plainText(field.view), people).map(({ person }) => person.name);
                const was = field.doc;
                const kind = INLINE_KINDS[below(4)] ?? "strong";
                const command = BLOCKS[below(BLOCKS.length)] ?? BLOCKS[0];
                const isInline = next() < 0.5;
                if (isInline) {
                    toggleInline(kind)(field.view);
                } else if (next() < 0.1) {
                    insertRule(field.view);
                } else if (command !== undefined) {
                    toggleBlock(command)(field.view);
                }
                if (field.doc !== was) {
                    pressed++;
                }
                const after = readMentions(plainText(field.view), people).map(({ person }) => person.name);
                expect({ seed, was, is: field.doc, after }).toEqual({ seed, was, is: field.doc, after: before });
                expect(field.names.length).toBe(new Set(after).size);
            }
            unmountAll();
        }
        expect(pressed).toBeGreaterThan(1200);
    },
    LOOP_TIMEOUT_MS,
);

describe("formatting written by hand around a pick", () => {
    test.each([
        ["*", "*"],
        ["**", "**"],
        ["***", "***"],
        ["_", "_"],
        ["__", "__"],
        ["~~", "~~"],
        ["==", "=="],
        ["**_", "_**"],
        ["~~**", "**~~"],
        ["(**", "**)"],
        ["- **", "**"],
        ["Hallo *", "*"],
        ["**Bitte ", "**"],
    ])("%s@Dana%s is closed in front of the space the pick wrote", async (open, close) => {
        const field = new Field("");
        field.type(open);
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        expect(field.doc).toBe(`${open}@Dana `);
        field.type(close.replace(")", ""));
        expect(field.doc).toBe(`${open}@Dana${close.replace(")", "")} `);
        expect(field.head).toBe(field.doc.length);
        expect(plainText(field.view)).not.toMatch(/[*_~=]/);
        expect(field.names).toEqual(["Dana"]);
        // What comes next is a text like any other.
        field.type("*x* **y**");
        expect(field.doc).toBe(`${open}@Dana${close.replace(")", "")} *x* **y**`);
        expect(field.names).toEqual(["Dana"]);
    });

    test("a space typed behind the closing sign is the one that is there, and only the first", async () => {
        const field = new Field("");
        field.type("**");
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("** bitte");
        expect(field.doc).toBe("**@Dana** bitte");
        const another = new Field("");
        another.type("**");
        await another.ask("@Da", [DANA]);
        press(another.view, "Enter");
        another.type("**  bitte");
        expect(another.doc).toBe("**@Dana**  bitte");
    });

    test.each(["Liebe Kolleg*innen, ", "5*3 m "])("a sign behind %sdoes not close what is none", async (front) => {
        const field = new Field("");
        field.type(front);
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("*bitte* **wichtig**");
        expect(field.doc).toBe(`${front}@Dana *bitte* **wichtig**`);
        expect(field.names).toEqual(["Dana"]);
    });

    test.each(["*", "**", "~~", "=="])("%s closes in front of the space that was there already", async (sign) => {
        const field = new Field("Hallo  bitte");
        field.caret(6);
        field.type(sign);
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type(sign);
        expect(field.doc).toBe(`Hallo ${sign}@Dana${sign} bitte`);
        expect(field.head).toBe(field.doc.length - "bitte".length);
        expect(field.names).toEqual(["Dana"]);
    });

    test.each([
        ["Einkauf", "strong", "(@Da", "Einkauf(**@Dana** "],
        ["Einkauf", "highlight", "[@Da", "Einkauf[==@Dana== "],
        ["Einkauf ", "strong", "(@Da", "Einkauf **(@Dana** "],
        ["Hallo ", "strong", "*@Da", "Hallo **\\*@Dana** "],
        ["Hallo ", "emphasis", "**@Da", "Hallo *\\*\\*@Dana* "],
        ["", "strong", "Hallo *@Da", "**Hallo \\*@Dana** "],
    ] as const)("behind %j and the button %s, %s finds somebody", async (front, kind, typed, written) => {
        const field = new Field("");
        field.type(front);
        toggleInline(kind)(field.view);
        await field.ask(typed, [DANA]);
        press(field.view, "Enter");
        expect(field.doc).toBe(written);
        expect(field.names).toEqual(["Dana"]);
    });

    test.each([
        ["strong", "*", "**Hallo *@Dana* weiter**"],
        ["emphasis", "**", "*Hallo **@Dana** weiter*"],
        ["highlight", "**", "==Hallo **@Dana** weiter=="],
        ["strong", "~~", "**Hallo ~~@Dana~~ weiter**"],
    ] as const)("in text formatted with the button %s, %s around somebody works by hand", async (kind, sign, written) => {
        const field = new Field("");
        toggleInline(kind)(field.view);
        await field.ask(`Hallo ${sign}@Da`, [DANA]);
        press(field.view, "Enter");
        field.type(`${sign} weiter`);
        expect(field.doc).toBe(written);
        expect(field.names).toEqual(["Dana"]);
    });

    test("a sign that closes nothing stays where it is typed", async () => {
        const field = new Field("");
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("*bitte*");
        expect(field.doc).toBe("@Dana *bitte*");
    });

    test("a space of one's own is not looked past", async () => {
        const field = new Field("");
        field.type("**");
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type(" *");
        expect(field.doc).toBe("**@Dana  *");
    });

    test("without formatting a sign is a character", async () => {
        const field = new Field("", { formatting: false });
        field.type("*");
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("*");
        expect(field.doc).toBe("*@Dana *");
        expect(field.names).toEqual(["Dana"]);
    });

    test("one step back takes the sign away again", async () => {
        const field = new Field("");
        field.type("*");
        await field.ask("@Da", [DANA]);
        press(field.view, "Enter");
        field.type("*");
        undo(field.view);
        expect(field.doc).toBe("*@Dana ");
    });
});
