/** Where an "@" in the editor asks for somebody, and what stands behind it then. */
import { plainContent } from "../../src/editor/content";
import { opensPickerAt, triggerAt, wholeTree } from "../../src/editor/mentions/trigger";
import { createEditorState } from "../../src/editor/setup";
import { setupFor, stateFor } from "../editor/support";

/** The text with a stroke where the "@" that is asked about stands. */
function opens(marked: string, formatting = true): boolean {
    const at = marked.indexOf("¦");
    const text = marked.replace("¦", "");
    if (text[at] !== "@") {
        throw new Error("the stroke has to stand in front of an @");
    }
    return opensPickerAt(stateFor(text, formatting ? {} : { content: plainContent(text, "unformatted") }), at);
}

describe("an @ in a field with formatting", () => {
    it.each([
        "¦@",
        "Hallo ¦@",
        "(¦@",
        "[¦@",
        "{¦@",
        "Hallo\n¦@",
        "Hallo\t¦@",
        // Markup in front of it does not count.
        "**¦@**",
        "a ~~¦@~~",
        "==¦@==",
        "**¦@Dana**",
        "*¦@Dana*",
        "a **¦@Dana** b",
        "a (**¦@**)",
        "~~¦@Dana~~",
        "***¦@Dana***",
        "[**¦@**](https://example.com)",
        "# ¦@",
        "- ¦@",
        "1. ¦@",
        "- [ ] ¦@",
        "> ¦@",
        ">¦@",
        "| a | b |\n|---|---|\n|¦@Dana | 2 |",
        "| a | b |\n|---|---|\n| 1 | ¦@Dana |",
        "[¦@Dana](https://example.com)",
        "[Profil](https://example.com) ¦@",
        "`npm` ¦@",
        "`npm ¦@",
        "\\`npm ¦@x\\`",
        "```\na\n```\n\n¦@",
        "Text[^1] ¦@\n\n[^1]: Note",
        "Text[^1]\n\n[^1]: ¦@",
        // Signs that format nothing yet: whoever writes them by hand is not done.
        "**¦@",
        "a ~~¦@",
        "a ==¦@",
        "a *¦@",
        "**¦@Dana **",
        "a \\*¦@",
        "\\**¦@",
        "(*¦@",
        "**Bitte ~~¦@",
    ])("opens: %j", (marked) => {
        expect(opens(marked)).toBe(true);
    });

    it.each([
        "x¦@Dana",
        "email¦@Dana",
        "name¦@example.com",
        ".¦@",
        "-¦@",
        "a_¦@",
        "@¦@",
        "x**¦@",
        "x**¦@Dana**",
        "**x**¦@",
        "**x¦@Dana**",
        "a *b*¦@",
        "`npm`¦@",
        "`¦@example`",
        "Aufruf von `npm ¦@example/paket`",
        "```\n¦@Dana\n```",
        "```ts\n¦@",
        "```¦@x\na\n```",
        "Davor\n\n    ¦@Dana",
        "[Profil](¦@dana)",
        "[Profil](¦@",
        "[Profil](<https://example.com/a ¦@dana>)",
        '[Profil](https://example.com "¦@dana")',
        "[a]: ¦@dana",
        // What is asked about is hidden, and the "@" that is seen next is another one.
        '[a]: https://example.com/ "¦@t"\n\n@Dana',
        '[](<> "¦@t")@Dana',
        "[¦@a]: https://example.com/\n\n@Dana",
        '[a]: https://example.com/ "¦@dana"',
        "https://example.com/¦@dana",
        "<https://example.com/¦@dana>",
    ])("does not open: %j", (marked) => {
        expect(opens(marked)).toBe(false);
    });
});

describe("an @ in a field without formatting", () => {
    it.each(["¦@", "a ¦@", "`npm ¦@example`", "```\n¦@Dana\n```", "[Profil](¦@dana)", "a ›¦@", "a >¦@", "    ¦@", "**¦@", "a ~~¦@"])(
        "opens: %j",
        (marked) => {
            expect(opens(marked, false)).toBe(true);
        },
    );

    it.each(["x¦@", "x**¦@", "|¦@", "email¦@Dana"])("does not open: %j", (marked) => {
        expect(opens(marked, false)).toBe(false);
    });
});

describe("what is asked for", () => {
    /** The query at the stroke, or null. */
    function query(marked: string, formatting = true): string | null {
        const caret = marked.indexOf("¦");
        const text = marked.replace("¦", "");
        const state = stateFor(text, formatting ? {} : { content: plainContent(text, "unformatted") });
        return triggerAt(state, caret)?.query ?? null;
    }

    it.each([
        ["@¦", ""],
        ["Hallo @Da¦", "Da"],
        ["@Dana Wi¦nter", "Dana Wi"],
        ["**@Da¦**", "Da"],
        ["**@Da¦", "Da"],
        ["@Dana_W¦", "Dana_W"],
        ["erste Zeile\n@Da¦", "Da"],
        ["@O'Br¦", "O'Br"],
    ])("%j asks for %j", (marked, expected) => {
        expect(query(marked)).toBe(expected);
    });

    it.each([
        "Hallo¦",
        "@Dana ¦",
        "@Dana Winter x¦",
        "@Da\n¦",
        "**@Dana**¦",
        "~~@Dana~~¦",
        "| @Dana |¦",
        "`@Da¦`",
        "x@Da¦",
        "x**@Da¦",
        `@${"x".repeat(41)}¦`,
    ])("%j asks for nobody", (marked) => {
        expect(query(marked)).toBeNull();
    });

    it("counts markup as a part of the name where there is no formatting", () => {
        expect(query("@Dana**¦", false)).toBe("Dana**");
    });
});

it("reads the whole document, however far the editor has parsed it", () => {
    const text = `${"Absatz mit **fett** und `code`.\n\n".repeat(200)}\`\`\`\n@Dana`;
    const state = createEditorState(setupFor(text));
    const clock = jest.spyOn(Date, "now");
    let now = 0;
    // Every look at the clock finds that a second has gone by.
    clock.mockImplementation(() => (now += 1000));
    try {
        expect(wholeTree(state).length).toBe(text.length);
        expect(opensPickerAt(state, text.indexOf("@"))).toBe(false);
    } finally {
        clock.mockRestore();
    }
});
