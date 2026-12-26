/**
 * What a button or a paste writes around a text is never seen, whatever keys
 * follow, no address is lost while there is text of its link, and no letter
 * goes that no key was to delete. Asked of
 * texts as buttons make them, with random keys pressed in them. Whoever was
 * mentioned still is, or is gone with the whole name.
 */
import { undo, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

import { setFocused } from "../../../src/editor/fieldState";
import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import { DANA_WINTER, ERIKA, Field, personOf } from "../../mentions/support";
import { settle, treeOf, unmountAll } from "../support";
import { act, marked, seen } from "./keys";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

/** Letters that stand in the text of a link, each with the address it belongs to. Nothing else has them. */
const LINKED: Readonly<Record<string, string>> = {
    ö: "https://example.com/a_b?id=5&x=*y*",
    ß: "https://example.com/a_b?id=5&x=*y*",
    ü: "https://example.org/b",
    ä: "https://example.org/b",
};

const PEOPLE = [DANA_WINTER, ERIKA].map(personOf);

const PIECES = [
    "ab",
    "c d",
    "**ef**",
    "*gh*",
    "~~ij~~",
    "==kl==",
    "`qr`",
    "**m *n* o**",
    "***p***",
    "[öß](https://example.com/a_b?id=5&x=*y*)",
    "[ü **ä**](https://example.org/b)",
    "**[ö](https://example.com/a_b?id=5&x=*y*) e**",
];
const NAMED = ["@Dana Winter", "**@Erika Muster**"];

const STEPS = [
    ..."'a|'a|' |Backspace|Backspace|Delete|Ctrl+Backspace|Ctrl+Delete|Enter|Enter|ArrowLeft|ArrowRight".split("|"),
    ..."Shift+ArrowLeft|Shift+ArrowRight|Shift+ArrowRight|caret|caret|selection|selection".split("|"),
    ..."!bold|!italic|!code|!list|!numbers|!tasks|!quote|!heading|!text|!undo".split("|"),
    ..."§zz|§x\ny|§x\n\ny".split("|"),
];

/** Every character that means something in Markdown, and an address. Bullets, numbers and boxes are drawn. */
const RAW = /[*~=`[\]()>\\#|]|^\s*-(?:\s|$)|https?:/;

/** Four blanks at the start of a line make code of it, which is another matter. */
const INDENTED = /^(?:[ \t]|>|[-+*] |\d+[.)] |\[[ x]\] )* {4}/m;

type Random = () => number;

function pick<T>(random: Random, items: readonly T[]): T {
    return items[Math.floor(random() * items.length)] as T;
}

function textOf(random: Random, pieces: readonly string[]): string {
    const line = (): string => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(random, pieces)).join(" ");
    const lines = (front: (index: number) => string): string =>
        Array.from({ length: 1 + Math.floor(random() * 3) }, (_, index) => front(index) + line()).join("\n");
    const blocks: readonly (() => string)[] = [
        () => lines(() => "- "),
        () => lines((index) => `${(index + 1).toString()}. `),
        () => lines((index) => (index % 2 === 0 ? "- [ ] " : "- [x] ")),
        () => lines(() => "> "),
        () => `> ${line()}\n>\n> ${line()}`,
        () => `# ${line()}`,
        () => `${line()}\\\n${line()}`,
        () => lines(() => ""),
    ];
    return Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(random, blocks)()).join("\n\n");
}

/** Where a mouse can put the caret: never into the middle of what is one thing. */
function reachable(view: EditorView, random: Random): number {
    let place = Math.floor(random() * (view.state.doc.length + 1));
    for (const atoms of view.state.facet(EditorView.atomicRanges)) {
        atoms(view).between(place, place, (from, to) => {
            place = from < place && place < to ? from : place;
        });
    }
    return place;
}

function step(view: EditorView, name: string, random: Random): void {
    if (name === "caret") {
        view.dispatch({ selection: { anchor: reachable(view, random) }, userEvent: "select.pointer" });
    } else if (name === "selection") {
        view.dispatch({ selection: { anchor: reachable(view, random), head: reachable(view, random) }, userEvent: "select.pointer" });
    } else {
        act(view, name);
    }
    settle(view);
}

/** The letters of links that are in none, or in one with another address. */
function lostLetters(view: EditorView): readonly string[] {
    const text = view.state.doc.toString();
    const tree = treeOf(view.state);
    return Array.from(text.matchAll(/[ößüä]/g)).flatMap(({ index, 0: letter }) => {
        for (let node = tree?.resolveInner(index, 1) ?? null; node !== null; node = node.parent) {
            const address = node.name === "Link" ? node.getChild("URL") : null;
            if (address !== null) {
                return text.slice(address.from, address.to) === LINKED[letter] ? [] : [letter];
            }
        }
        return [letter];
    });
}

/** The letters whose address is nowhere in the text any more. In code it is read as text, but it is there. */
function goneAddresses(text: string): readonly string[] {
    return Object.entries(LINKED).flatMap(([letter, address]) => (text.includes(letter) && !text.includes(address) ? [letter] : []));
}

/** All letters of a text that are neither in an address nor in the box of a task, in no order. */
function lettersOf(text: string): string {
    const bare = text.replace(/\[x\] /g, "").replace(/\]\(https?:[^)\s]*\)/g, "]");
    return Array.from(bare.replace(/[^\p{L}]/gu, "")).sort().join("");
}

/** What a step puts into a text without taking any out of it, or null when it deletes something. */
function addedBy(name: string, view: EditorView): string | null {
    if (/^(?:Arrow|Shift\+Arrow|caret|selection)/.test(name) || (name.startsWith("!") && name !== "!undo")) {
        return "";
    }
    if (!view.state.selection.main.empty) {
        return null;
    }
    return name === "Enter" ? "" : /^['§]/.test(name) ? name.slice(1) : null;
}

/** What is wrong with a field, or null. */
function wrongWith(field: Field): string | null {
    const raw = seen(field.view).find((line) => RAW.test(line));
    if (raw !== undefined) {
        return `shows ${raw}`;
    }
    const lost = lostLetters(field.view);
    if (lost.length > 0) {
        return `lost the address of ${lost.join("")}`;
    }
    const names = field.names.map((name) => `@${name}`);
    // A name may have formatting in it.
    const shown = field.shown.map((name) => name.replace(/[*~=`]/g, ""));
    const isWhole = shown.every((name) => names.includes(name)) && names.every((name) => shown.includes(name));
    return isWhole ? null : `mentions ${names.join()} and shows ${shown.join()}`;
}

test.each([
    ["formatting and links", PIECES, 700],
    ["mentions as well", [...PIECES, ...NAMED, ...NAMED], 500],
])(
    "random keys in texts with %s",
    (_with, pieces, rounds) => {
        const failed: string[][] = [];
        let pressed = 0;
        for (let round = 0; round < rounds; round++) {
            const random = seededRandom(221_000 + round);
            const start = textOf(random, pieces);
            const field = new Field(start, { people: PEOPLE.filter(({ name }) => start.includes(`@${name}`)) });
            const { view } = field;
            view.dispatch({ effects: setFocused.of(true) });
            step(view, "caret", random);
            const course = [marked(view)];
            for (let count = 0; count < 12; count++) {
                const name = pick(random, STEPS);
                const added = addedBy(name, view);
                const letters = added === null ? null : lettersOf(field.doc + added);
                step(view, name, random);
                course.push(`${name}: ${marked(view)}`);
                const gone = goneAddresses(field.doc);
                if (gone.length > 0 || (letters !== null && lettersOf(field.doc) !== letters)) {
                    failed.push([...course, gone.length > 0 ? `no address for ${gone.join("")}` : "lost letters"]);
                    break;
                }
                if (INDENTED.test(field.doc)) {
                    break;
                }
                pressed++;
                const wrong = wrongWith(field);
                if (wrong !== null) {
                    failed.push([...course, wrong]);
                    break;
                }
            }
            while (undoDepth(view.state) > 0) {
                undo(view);
            }
            if (field.doc !== start) {
                failed.push([...course, `taken back: ${field.doc}`]);
            }
            unmountAll();
        }
        expect(failed).toEqual([]);
        expect(pressed).toBeGreaterThan(rounds * 8);
    },
    LOOP_TIMEOUT_MS,
);
