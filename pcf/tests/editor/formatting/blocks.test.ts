import { Text } from "@codemirror/state";

import { toPlainText } from "../../../src/domain/plainText";
import { formatBlocks, isBlockOn } from "../../../src/editor/formatting/blocks";
import type { BlockCommand } from "../../../src/editor/formatting/blocks";
import { readAs } from "../../../src/editor/formatting/written";

const H1: BlockCommand = { block: "heading", level: 1 };
const H2: BlockCommand = { block: "heading", level: 2 };
const BULLET: BlockCommand = { block: "list", kind: "bullet" };
const ORDERED: BlockCommand = { block: "list", kind: "ordered" };
const TASK: BlockCommand = { block: "list", kind: "task" };
const QUOTE: BlockCommand = { block: "quote" };
const TEXT: BlockCommand = { block: "text" };

/** What a command makes of a document with the selection between two bars, or the caret at one. */
function run(source: string, command: BlockCommand): string | null {
    const from = source.indexOf("‖");
    const second = source.indexOf("‖", from + 1);
    const text = source.replace(/‖/g, "");
    const selection = { from, to: second === -1 ? from : second - 1 };
    const changes = formatBlocks(readAs(text), selection, command);
    return changes === null ? null : changes.apply(Text.of(text.split("\n"))).toString();
}

test.each<[string, BlockCommand, string, string]>([
    // Headings
    ["makes a heading", H1, "Ti‖tel", "# Titel"],
    ["changes its level", H2, "# Ti‖tel", "## Titel"],
    ["takes it off", H2, "## Ti‖tel", "Titel"],
    ["takes the signs behind it off as well", H2, "## Ti‖tel ##", "Titel"],
    ["turns a heading with a line below it into the other kind", H2, "Ti‖tel\n===\nText", "## Titel\nText"],
    ["makes one of a single line of a paragraph", H1, "a\nb‖\nc", "a\n# b\nc"],
    ["makes one of an item, and keeps what is in it", H1, "- a‖\n  - b", "# a\n- b"],
    ["keeps a number sign at the end", H1, "Raum #‖", "# Raum \\#"],
    ["keeps text that would be a list", H1, "# 1. Mai‖", "1\\. Mai"],
    ["starts one on an empty line", H1, "a\n\n‖", "a\n\n# "],
    ["leaves blank lines alone", H1, "‖a\n\nb‖", "# a\n\n# b"],
    ["keeps the quote it stands in", H1, "> a‖", "> # a"],
    // Text again: only what is a heading changes.
    ["makes text of a heading of any level", TEXT, "#### Ti‖tel", "Titel"],
    ["makes text of a heading with a line below it", TEXT, "Ti‖tel\n===\nText", "Titel\nText"],
    ["makes text of the headings among other lines", TEXT, "‖# a\n\n- b\n\n> c\n\n## d‖", "a\n\n- b\n\n> c\n\nd"],
    ["makes text of a heading in a quote, and leaves the quote", TEXT, "> # a‖", "> a"],
    ["keeps text that would be a list when it is no heading any more", TEXT, "## 1. Mai‖", "1\\. Mai"],
    // A line that ends in a backslash goes on with the next one, until that is a block of its own.
    ["makes items of lines a backslash holds together", BULLET, "‖Milch\\\nBrot\\\nEier‖", "- Milch\n- Brot\n- Eier"],
    ["makes headings of them", H1, "‖Milch\\\nBrot‖", "# Milch\n# Brot"],
    ["takes one of them out", BULLET, "Milch\\\nBr‖ot\\\nEier", "Milch\n- Brot\n\nEier"],
    ["quotes one of them", QUOTE, "Milch\\\nBr‖ot\\\nEier", "Milch\n> Brot\n\nEier"],
    ["quotes all of them, and they still hold together", QUOTE, "‖Milch\\\nBrot‖", "> Milch\\\n> Brot"],
    ["keeps a backslash that is a character", BULLET, "‖C:\\\\\nD:‖", "- C:\\\\\n- D:"],
    // Formatting over several lines is written around each of them.
    ["makes items of bold lines", BULLET, "‖**eins\nzwei**‖", "- **eins**\n- **zwei**"],
    ["makes items of bold lines that hold together", BULLET, "‖**eins\\\n*zwei\\\ndrei***‖", "- **eins**\n- ***zwei***\n- ***drei***"],
    ["makes a heading of one bold line", H1, "**eins\nzw‖ei**", "**eins**\n# **zwei**"],
    ["makes items of lines of code", BULLET, "‖`eins\nzwei`‖", "- `eins`\n- `zwei`"],
    ["quotes a list with blank lines as one", QUOTE, "- a\n\n- b‖", "> - a\n>\n> - b"],
    ["takes that back", QUOTE, "> - a\n>\n> - b‖", "- a\n\n- b"],
    // Lists
    ["makes an item of every line", BULLET, "‖a\nb‖", "- a\n- b"],
    ["puts what follows behind a blank line", BULLET, "a\nb‖\nc", "a\n- b\n\nc"],
    ["takes the list off", BULLET, "‖- a\n- b‖", "a\nb"],
    ["takes one item out of a list", BULLET, "- a\n- b‖\n- c", "- a\n\nb\n- c"],
    ["counts", ORDERED, "‖a\nb\nc‖", "1. a\n2. b\n3. c"],
    ["counts on behind a list", ORDERED, "1. a\n2. b\nc‖", "1. a\n2. b\n3. c"],
    ["counts on without an item that leaves", ORDERED, "1. a\n2. b‖\n3. c", "1. a\n\nb\n\n2. c"],
    ["changes the kind of list", ORDERED, "‖- a\n- b‖", "1. a\n2. b"],
    ["takes what is in an item along", ORDERED, "- a‖\n  - b\n\n  c", "1. a\n   - b\n\n   c"],
    ["takes it out again", BULLET, "- a‖\n  - b", "a\n- b"],
    ["makes tasks", TASK, "‖a\nb‖", "- [ ] a\n- [ ] b"],
    ["makes tasks of items", TASK, "* a‖", "* [ ] a"],
    ["makes items of tasks", BULLET, "- [x] a‖", "- a"],
    ["takes the box off with the task", TASK, "- [x] a‖", "a"],
    ["makes an item of a heading", BULLET, "## a‖", "- a"],
    ["starts one on an empty line", BULLET, "‖", "- "],
    ["starts one below text", BULLET, "a\n‖", "a\n\n- "],
    ["starts a task on an empty line", TASK, "‖", "- [ ] "],
    ["belongs to the item a second line stands in", ORDERED, "- a\n  b‖", "1. a\n   b"],
    ["stays in the quote", BULLET, "> a‖\n> b", "> - a\n>\n> b"],
    ["goes on with the sign of the list above", BULLET, "* a\nb‖", "* a\n* b"],
    // Quotes
    ["quotes a line", QUOTE, "a‖", "> a"],
    ["quotes one line of several", QUOTE, "a\nb‖\nc", "a\n> b\n\nc"],
    ["quotes several with the blank lines between them", QUOTE, "‖a\n\nb‖", "> a\n>\n> b"],
    ["quotes a list as a whole", QUOTE, "- a\n- b‖", "> - a\n> - b"],
    ["quotes a block of code as a whole", QUOTE, "```\na‖\n```", "> ```\n> a\n> ```"],
    ["quotes one line of bold text that goes on over two", QUOTE, "**eins\nzwei‖**", "**eins**\n> **zwei**"],
    ["quotes both lines of it, and it stays in one piece", QUOTE, "‖**eins\nzwei**‖", "> **eins\n> zwei**"],
    ["takes the quote off", QUOTE, "> a‖", "a"],
    ["takes it off one line", QUOTE, "> a\n> b‖\n> c", "> a\n\nb\n> c"],
    ["takes a hint off with its word", QUOTE, "> [!NOTE]\n> a‖", "a"],
    ["takes a list out of it as a whole", QUOTE, "> - a‖\n>\n> - b", "- a\n\n- b"],
    ["takes only the empty line behind a list out of it", QUOTE, "> - a\n> - b\n>\n> ‖", "> - a\n> - b\n>\n"],
    ["and only the one between two items", QUOTE, "> - a\n>\n> ‖\n>\n> - b", "> - a\n>\n\n>\n> - b"],
    ["takes only the empty line out of a hint", QUOTE, "> [!NOTE]\n> a\n> ‖", "> [!NOTE]\n> a\n"],
    ["and the hint where there is nothing in it", QUOTE, "> [!NOTE]\n> ‖", ""],
    ["takes code out of it with its empty lines", QUOTE, "> ```\n> a\n> ‖\n> ```", "```\na\n\n```"],
    ["starts one on an empty line", QUOTE, "‖", "> "],
])("%s", (_name, command, source, expected) => {
    expect(run(source, command)).toBe(expected);
});

test.each<[string, BlockCommand, string]>([
    ["code", H1, "```\na‖\n```"],
    ["a table", BULLET, "| a‖ |\n|---|\n| b |"],
    ["a rule", ORDERED, "a\n\n---‖"],
])("nothing is changed in %s", (_name, command, source) => {
    expect(run(source, command)).toBeNull();
});

test("says whether all lines are what a command makes", () => {
    const written = readAs("- a\n- b\n\n## c");
    expect(isBlockOn(written, { from: 0, to: 6 }, BULLET)).toBe(true);
    expect(isBlockOn(written, { from: 0, to: 12 }, BULLET)).toBe(false);
    expect(isBlockOn(written, { from: 12, to: 12 }, H2)).toBe(true);
    expect(isBlockOn(written, { from: 12, to: 12 }, QUOTE)).toBe(false);
});

test("a number that becomes longer takes what is in the item along", () => {
    const list = Array.from({ length: 9 }, (_, index) => `${(index + 1).toString()}. x`).join("\n");
    expect(run(`‖a‖\n${list}\n   - tief`, ORDERED)).toBe(
        `1. a\n${Array.from({ length: 9 }, (_, index) => `${(index + 2).toString()}. x`).join("\n")}\n    - tief`,
    );
});

/** The letters of a plain text: what no button may ever change. */
function letters(markdown: string): string {
    return toPlainText(markdown).replace(/[^\p{L}]/gu, "");
}

test("no letter is lost, whatever the lines are", () => {
    const LINES = ["a", "b c", "- d", "- [ ] e", "1. f", "2. g", "  - h", "   i", "", "", "> j", "> - k", "# l", "m\n===", "**n**", "```\no\n```", "* p", "    q", ">", "> r\n> s"];
    const COMMANDS: readonly BlockCommand[] = [H1, H2, BULLET, ORDERED, TASK, QUOTE, TEXT];
    let state = 7;
    const next = (below: number): number => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
    };
    let made = 0;
    for (let round = 0; round < 3000; round++) {
        const text = Array.from({ length: 1 + next(7) }, () => LINES[next(LINES.length)] ?? "").join("\n");
        const from = next(text.length + 1);
        const to = from + next(text.length + 1 - from);
        const command = COMMANDS[next(COMMANDS.length)] ?? H1;
        const changes = formatBlocks(readAs(text), { from, to }, command);
        if (changes === null) {
            continue;
        }
        made++;
        const after = changes.apply(Text.of(text.split("\n"))).toString();
        // A heading is in capitals in the plain text.
        expect({ text, from, to, command, after, letters: letters(after).toLowerCase() }).toMatchObject({
            letters: letters(text).toLowerCase(),
        });
    }
    expect(made).toBeGreaterThan(2000);
});
