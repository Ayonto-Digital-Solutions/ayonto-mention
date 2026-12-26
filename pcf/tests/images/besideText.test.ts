/**
 * Images in the middle of what somebody writes: next to links, bold text and
 * people, in lists, tasks, quotes and headings. Whatever is typed, taken away,
 * cut, dragged or dressed there, an image is whole or gone, and never a word of
 * how it is written is seen.
 */
import { undo, undoDepth } from "@codemirror/commands";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { imageMarkdown } from "../../src/domain/imageReference";
import { MAX_TEXT_LENGTH } from "../../src/domain/plainText";
import { fieldReading, setFocused } from "../../src/editor/fieldState";
import { hasFormat } from "../../src/editor/formatting/inline";
import { writtenIn } from "../../src/editor/formatting/written";
import { images } from "../../src/editor/images/images";
import { ownImage } from "../../src/editor/images/ownImage";
import { textWithImages } from "../../src/editor/images/textWithImages";
import { pictureElement } from "../../src/services/images/pictureElement";
import { act, seen } from "../editor/formatting/keys";
import { carrier, mount, paste, settle, take, treeOf, unmountAll } from "../editor/support";
import { DANA_WINTER, ERIKA, Field, personOf } from "../mentions/support";
import { LOOP_TIMEOUT_MS, seededRandom } from "../support/randomText";
import { STRINGS, ServiceByHand, imageId } from "./support";

afterEach(() => {
    unmountAll();
});

/** Files as people have them: the second name is full of signs that mean something in Markdown. */
const NAMES = { "▣": "a.png", "◈": "Besuch_2026 (1)=a*b.jpg" } as const;
const WRITTEN = Object.entries(NAMES).map(([sign, name], index) => {
    const markdown = imageMarkdown(name, imageId(index + 1));
    if (markdown === null) {
        throw new Error(`${name} cannot be written`);
    }
    return { sign, name, imageId: imageId(index + 1), markdown };
});

/** The text with its images as they are written, and back. */
const written = (text: string): string => WRITTEN.reduce((all, { sign, markdown }) => all.split(sign).join(markdown), text);
const short = (text: string): string => WRITTEN.reduce((all, { sign, markdown }) => all.split(markdown).join(sign), text);

const withImages = (): Extension => images({ service: new ServiceByHand(), picture: pictureElement, enabled: () => true, strings: STRINGS });

/** An editor with the caret where the bar is, or a selection between two of them. */
function fieldAt(marked: string): EditorView {
    const parts = written(marked).split("‖");
    const view = mount(parts.join(""), { additions: [withImages()] });
    view.dispatch({ effects: setFocused.of(true) });
    const from = parts[0]?.length ?? 0;
    view.dispatch({ selection: { anchor: from, head: parts.length > 2 ? from + (parts[1]?.length ?? 0) : from } });
    settle(view);
    return view;
}

function marked(view: EditorView): string {
    const text = view.state.doc.toString();
    const { from, to, empty } = view.state.selection.main;
    return short(`${text.slice(0, from)}‖${empty ? "" : `${text.slice(from, to)}‖`}${text.slice(to)}`);
}

/** What is wrong with the images of an editor, or null. */
function wrongWith(view: EditorView): string | null {
    const text = view.state.doc.toString();
    const found: string[] = [];
    treeOf(view.state)?.iterate({
        enter: (node) => {
            const image = ownImage(node.node, (from, to) => text.slice(from, to));
            if (image !== null) {
                found.push(text.slice(node.from, node.to));
                if (WRITTEN.every(({ name, imageId: id }) => name !== image.name || id !== image.imageId)) {
                    found.push(`renamed: ${image.name}`);
                }
            }
        },
    });
    const foreign = found.find((one) => WRITTEN.every(({ markdown }) => markdown !== one));
    if (foreign !== undefined) {
        return `holds ${foreign}`;
    }
    if (text.split("ayonto-image:").length - 1 !== found.length) {
        return "holds the rest of an image";
    }
    // A heading of the first level stands in the column in capitals.
    const plainText = view.state.field(fieldReading).plainText.toLowerCase();
    const named = WRITTEN.reduce((count, { name, imageId: id }) => count + plainText.split(`[bild: ${name} (${id})]`.toLowerCase()).length - 1, 0);
    if (named !== found.length) {
        return `names ${named.toString()} of ${found.length.toString()} images in the column`;
    }
    const drawn = view.contentDOM.querySelectorAll(".cm-ay-picture").length;
    return drawn === found.length ? null : `shows ${drawn.toString()} of ${found.length.toString()} images`;
}

/** The lines a person sees, with a picture as a sign that means nothing. */
function linesOf(view: EditorView): readonly string[] {
    view.contentDOM.querySelectorAll(".cm-ay-picture").forEach((picture) => {
        picture.textContent = "▣";
    });
    return seen(view);
}

const RAW = /[*~=`[\]()>\\#|]|^\s*-(?:\s|$)|ayonto-image|https?:/;

describe.each(WRITTEN.map(({ sign, name }) => [name, sign] as const))("an image called %s", (_name, sign) => {
    const here = (text: string): string => text.replace(/▣/g, sign);

    it.each<[string, string, string]>([
        // Goes with one key, and takes nothing along.
        ["▣‖", "Backspace", "‖"],
        ["‖▣", "Delete", "‖"],
        ["a ▣‖ b", "Backspace", "a ‖ b"],
        ["a ‖▣ b", "Delete", "a ‖ b"],
        ["**a ▣‖ b**", "Backspace", "**a ‖ b**"],
        ["**▣‖**", "Backspace", "‖"],
        ["==‖▣==", "Delete", "‖"],
        ["[ab](https://example.com/)▣‖", "Backspace", "[ab](https://example.com/)‖"],
        ["▣‖[ab](https://example.com/)", "Backspace", "‖[ab](https://example.com/)"],
        ["▣‖▣", "Backspace", "‖▣"],
        ["==▣==‖**y**", "Backspace", "‖**y**"],
        ["==▣==**‖y**", "Ctrl+Backspace", "‖**y**"],
        ["***▣‖*** ‖**[ab](https://example.com/) ▣**", "Delete", "***▣‖*[ab](https://example.com/) ▣**"],
        ["- a\n- ▣‖", "Backspace", "- a\n- ‖"],
        ["- [ ] ▣‖ b", "Backspace", "- [ ] ‖ b"],
        ["> ▣‖", "Backspace", "> ‖"],
        ["# ▣‖", "Backspace", "# ‖"],
        // Stays where the key is about something else.
        ["‖▣", "Backspace", "‖▣"],
        ["▣‖", "Delete", "▣‖"],
        ["a ‖▣", "Backspace", "a‖▣"],
        ["▣‖ b", "Delete", "▣‖b"],
        ["*▣‖* b", "Delete", "▣‖b"],
        ["▣‖[ab](https://example.com/)", "Delete", "▣[‖b](https://example.com/)"],
        ["- ‖▣", "Backspace", "‖▣"],
        ["- [ ] ‖▣", "Backspace", "‖▣"],
        ["> ‖▣", "Backspace", "‖▣"],
        ["# ‖▣ b", "Backspace", "‖▣ b"],
        ["a\n\n‖▣", "Backspace", "a\n‖▣"],
        ["▣‖\n\nb", "Delete", "▣‖\nb"],
        // A new line in front of it and behind it.
        ["a ▣‖ b", "Enter", "a ▣\n‖b"],
        ["a ‖▣ b", "Enter", "a \n‖▣ b"],
        ["**a ▣‖ b**", "Enter", "**a ▣**\n**‖b**"],
        ["**▣‖**", "Enter", "**▣**\n‖"],
        ["▣‖[ab](https://example.com/)", "Enter", "▣\n‖[ab](https://example.com/)"],
        ["- ▣‖", "Enter", "- ▣\n- ‖"],
        ["1. ▣‖\n2. b", "Enter", "1. ▣\n2. ‖\n3. b"],
        ["- [ ] ▣‖ b", "Enter", "- [ ] ▣\n- [ ] ‖b"],
        ["> ▣‖", "Enter", "> ▣\n> ‖"],
        ["# ▣‖", "Enter", "# ▣\n‖"],
        // Text next to it.
        ["▣‖", "'x", "▣x‖"],
        ["‖▣", "'x", "x‖▣"],
        ["**▣‖**", "'x", "**▣x‖**"],
        ["**▣‖**", "' ", "**▣** ‖"],
        ["▣‖▣", "'x", "▣x‖▣"],
        ["# ▣‖", "§zz", "# ▣zz‖"],
        // By words. An image is none, and goes for itself.
        ["ab‖▣", "Ctrl+Delete", "ab‖"],
        ["ab ‖▣ b", "Ctrl+Delete", "ab ‖ b"],
        ["‖ ▣ b", "Ctrl+Delete", "‖ b"],
        ["**ab‖▣**", "Ctrl+Delete", "**ab‖**"],
        ["- ‖▣ b", "Ctrl+Delete", "-  ‖b"],
        ["ab ▣‖", "Ctrl+Backspace", "ab ‖"],
        ["ab ▣ ‖b", "Ctrl+Backspace", "ab ‖b"],
        ["ab‖ cd▣", "Ctrl+Delete", "ab‖▣"],
        ["▣ab‖", "Ctrl+Backspace", "▣‖"],
        ["▣▣‖", "Ctrl+Backspace", "▣‖"],
        ["‖▣▣ab", "Ctrl+Delete", "‖▣ab"],
        ["**ab▣cd‖**", "Ctrl+Backspace", "**ab▣‖**"],
        // Among what is selected.
        ["‖a ▣ b‖", "Backspace", "‖"],
        ["a‖ ▣ ‖b", "Delete", "a‖b"],
        ["**a‖ ▣** ‖b", "Backspace", "**a‖**b"],
        ["**a‖ ▣ ‖b**", "Enter", "**a**\n**‖b**"],
        ["a ‖▣‖ b", "'x", "a x‖ b"],
        ["‖a ▣ b‖", "!bold", "**‖a ▣ b‖**"],
        ["a ‖▣‖ b", "!italic", "a *‖▣‖* b"],
        ["**a‖ ▣ ‖b**", "!bold", "**a**‖ ▣ ‖**b**"],
        ["‖a\n▣‖", "!list", "‖- a\n- ▣‖"],
        ["a ▣‖", "!tasks", "- [ ] a ▣‖"],
        ["a ▣‖", "!quote", "> a ▣‖"],
        ["- ▣‖", "!list", "▣‖"],
        ["a ▣‖", "!heading", "# a ▣‖"],
        ["# a ▣‖", "!text", "a ▣‖"],
    ])("%s, %s: %s", (start, key, expected) => {
        const view = fieldAt(here(start));
        act(view, key);

        const result = marked(view);
        const text = view.state.doc.toString();
        // Around a whole list, the bars can stand in front of its signs or behind them.
        expect(result.replace(/‖(- )/, "$1‖")).toBe(here(expected).replace(/‖(- )/, "$1‖"));
        expect(wrongWith(view)).toBeNull();
        expect(linesOf(view).filter((line) => RAW.test(line))).toEqual([]);

        const before = written(here(start)).replace(/‖/g, "");
        if (text !== before) {
            undo(view);
            expect(view.state.doc.toString()).toBe(before);
        }
    });

    it.each<[string, string, string]>([
        ["a ‖▣‖ b und **c**", "a  b und **c**", "a  b und **▣c**"],
        ["‖a ▣‖ und **c**", " und **c**", " und **a ▣c**"],
        ["**a ‖▣‖** und **c**", "**a**  und **c**", "**a**  und **▣c**"],
    ])("is cut from %s, and pasted elsewhere as the same image", async (start, left, expected) => {
        const view = fieldAt(here(start));
        const clipboard = await take(view, "cut");
        expect(short(view.state.doc.toString())).toBe(left);

        view.dispatch({ selection: { anchor: view.state.doc.toString().lastIndexOf("c**") } });
        paste(view, clipboard);
        expect(short(view.state.doc.toString())).toBe(here(expected));
        expect(wrongWith(view)).toBeNull();

        undo(view);
        undo(view);
        expect(view.state.doc.toString()).toBe(written(here(start)).replace(/‖/g, ""));
    });

    // What cannot go on in bold text goes in as text: several entries of a list.
    it.each<[string, string, string]>([
        ["‖- a\n- ▣‖", "**x‖y**", "**x• a\n• ▣y**"],
        ["‖- ▣ a_b [ab](https://example.com/)\n- c‖", "**x‖y**", "**x• ▣ a_b ab (https://example.com/)\n• cy**"],
        // The address goes along where nothing but the text of a link was selected.
        ["- d\n- ‖▣ [ab](https://example.com/)\n- [ef‖](https://example.org/) g", "**x‖ y**", "**x▣ ab (https://example.com/)\n• ef (https://example.org/) y**"],
        // A sign that is text next to a letter is so next to the image, too.
        ["‖- ▣\\_neu\\_▣\n- c‖", "**x‖y**", "**x• ▣\\_neu\\_▣\n• cy**"],
        ["‖- ▣\\~~neu\\~~▣\n- c‖", "**x‖y**", "**x• ▣\\~\\~neu\\~\\~▣\n• cy**"],
        // What only looks like an image is the text it was.
        ["‖- [Bild: x] und ▣ [Bild: y (1)]\n- c‖", "**x‖y**", "**x• \\[Bild: x\\] und ▣ \\[Bild: y (1)\\]\n• cy**"],
    ])("is an image still where the rest of %s goes as text: into %s", async (start, there, expected) => {
        const clipboard = await take(fieldAt(here(start)));
        const view = fieldAt(there);
        paste(view, clipboard);

        expect(short(view.state.doc.toString())).toBe(here(expected));
        expect(wrongWith(view)).toBeNull();
        undo(view);
        expect(view.state.doc.toString()).toBe(there.replace("‖", ""));
    });

    it.each<[string, string, string]>([
        ["**‖▣**‖", "**a‖**", "**a▣**"],
        ["# ‖**▣**‖", "**a‖**", "**a▣**"],
        ["‖**▣ c**‖", "**‖a**", "**▣ ca**"],
        ["==‖▣== ‖b", "==‖x==", "==▣== ==x=="],
        ["‖▣ [ab‖](https://example.com/)", "x‖y", "x▣ [ab](https://example.com/)y"],
        ["‖▣ [ab‖](https://example.com/)", "a\n- ‖", "a\n- ▣ [ab](https://example.com/)"],
        // Alone it goes into the text of a link, as words do.
        ["‖▣‖", "[x‖y](https://example.org/)", "[x▣y](https://example.org/)"],
        ["‖▣ a_b [ab](https://example.com/)‖", "[x‖y](https://example.org/)", "[x](https://example.org/)▣ a_b [ab](https://example.com/)[y](https://example.org/)"],
    ])("goes along with the formatting of %s into %s", async (start, there, expected) => {
        const clipboard = await take(fieldAt(here(start)));
        const view = fieldAt(there);
        paste(view, clipboard);

        expect(short(view.state.doc.toString())).toBe(here(expected));
        expect(wrongWith(view)).toBeNull();
        undo(view);
        expect(view.state.doc.toString()).toBe(there.replace("‖", ""));
    });

    it.each([
        ["a backslash", "'\\", "a \\\\‖SIGN b"],
        ["an exclamation mark", "'!", "a !‖SIGN b"],
        ["an address", "§https://example.net/neu", "a https://example.net/neu‖ SIGN b"],
    ])("is still one behind %s that is put right in front of it", (_what, key, expected) => {
        for (const { sign } of WRITTEN) {
            const view = fieldAt(`a ‖${sign} b`);
            act(view, key);

            expect(marked(view)).toBe(expected.replace("SIGN", sign));
            expect(wrongWith(view)).toBeNull();
        }
    });

    it("stays text where an address in front of it would take it in", async () => {
        const clipboard = await take(fieldAt(here("‖- [https://example.com/](https://example.com/)▣ ab\n- c‖")));
        const view = fieldAt("**x-! ‖ y**");
        paste(view, clipboard);

        expect(view.contentDOM.querySelectorAll(".cm-ay-picture")).toHaveLength(0);
        expect(view.state.doc.toString()).not.toContain("ayonto-image:");
        expect(view.contentDOM.textContent).toMatch(/https:\/\/example\.com\/\[Bild: .* \([\da-f-]{36}\)\] ab/);
    });

    it("is named and not written out in an address, where every sign would show", async () => {
        const clipboard = await take(fieldAt(here("‖**▣**‖")));
        const view = fieldAt("[x](https://example.com/‖y)");
        paste(view, clipboard);

        expect(view.state.doc.toString()).toMatch(/^\[x\]\(https:\/\/example\.com\/\[Bild: .* \([\da-f-]{36}\)\]y\)$/);
    });

    it("is not looked for in a text that has the characters which stand for images meanwhile", () => {
        const { name, imageId: id, markdown } = WRITTEN.find((one) => one.sign === sign) ?? { name: "", imageId: "", markdown: "" };
        expect(textWithImages(`a ${markdown}`, `a [Bild: ${name} (${id})]`)).toBe(`a ${markdown}`);
        expect(textWithImages(`\ue000 ${markdown}`, `\ue000 [Bild: ${name} (${id})]`)).toBeNull();
    });

    it("does not become two where the same words stand beside it as text", async () => {
        const view = fieldAt(here("- ▣ `a‖b`\n- c"));
        paste(view, await take(fieldAt(here("‖▣‖"))));
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
        const there = fieldAt("**x‖y**");
        paste(there, await take(view));

        // Nothing says which of them is the image, so that both are the text they are in the column.
        expect(there.contentDOM.querySelectorAll(".cm-ay-picture")).toHaveLength(0);
        expect(there.contentDOM.textContent?.match(/\[Bild: /g)).toHaveLength(2);
    });

    it("is told from text that looks like one", () => {
        const view = fieldAt(here("[Bild: x] ==▣==‖**y** ▣"));
        act(view, "Backspace");
        expect(marked(view)).toBe(here("[Bild: x] ‖**y** ▣"));
    });

    it("goes as text into code, as everything does", async () => {
        const clipboard = await take(fieldAt(here("‖**▣**‖")));
        const view = fieldAt("`a‖b`");
        paste(view, clipboard);

        expect(view.contentDOM.querySelectorAll(".cm-ay-picture")).toHaveLength(0);
        expect(view.state.doc.toString()).toMatch(/^`a\[Bild: .* \([\da-f-]{36}\)\]b`$/);
    });

    it("is named as in the column once the text is too long for formatting, and is back with undo", () => {
        const start = here("**ab** ▣ [cd](https://example.com/) ");
        const filled = written(start) + "x".repeat(MAX_TEXT_LENGTH - written(start).length);
        const view = fieldAt(`${filled}‖`);
        expect(wrongWith(view)).toBeNull();
        act(view, "§yz");

        const { name, imageId: id } = WRITTEN.find((one) => one.sign === sign) ?? { name: "", imageId: "" };
        expect(view.state.field(fieldReading)).toMatchObject({ kind: "plain", reason: "too-long" });
        expect(view.state.doc.toString()).toMatch(/xyz$/);
        expect(view.state.doc.toString().startsWith(`ab [Bild: ${name} (${id})] cd (https://example.com/) x`)).toBe(true);
        expect(view.contentDOM.querySelectorAll(".cm-ay-picture")).toHaveLength(0);

        undo(view);
        expect(view.state.doc.toString()).toBe(filled);
        expect(wrongWith(view)).toBeNull();
    });

    it.each<[string, string, string]>([
        ["a ‖▣ [bc‖d](https://example.com/)", "**x|**", "a [d](https://example.com/)\n\n**x▣ [bc](https://example.com/)**"],
        ["**‖▣**‖ b", "**x|**", " b\n\n**x▣**"],
    ])("is an image still where %s is dragged to %s", (start, there, expected) => {
        const view = fieldAt(here(`${start}\n\n${there.replace("|", "")}`));
        move(view, view.state.doc.toString().lastIndexOf(there.slice(there.indexOf("|") + 1)));

        expect(short(view.state.doc.toString())).toBe(here(expected));
        expect(wrongWith(view)).toBeNull();
        undo(view);
        expect(view.state.doc.toString()).toBe(written(here(`${start}\n\n${there.replace("|", "")}`)).replace(/‖/g, ""));
    });

    it("is one step for the caret, whichever way", () => {
        const view = fieldAt(here("a ‖▣ b"));
        act(view, "ArrowRight");
        expect(marked(view)).toBe(here("a ▣‖ b"));
        act(view, "ArrowLeft");
        expect(marked(view)).toBe(here("a ‖▣ b"));
        act(view, "Shift+ArrowRight");
        expect(marked(view)).toBe(here("a ‖▣‖ b"));
    });
});

const PIECES = [
    ..."▣|◈|▣|◈|◈▣|ab|c d|**ef**|*gh*|==kl==|~~ij~~|`qr`".split("|"),
    "**m ◈ o**",
    "**▣**",
    "***p ◈***",
    "==◈==",
    "[öß](https://example.com/a_b?id=5&x=*y*)",
    "**[ö](https://example.com/a_b?id=5&x=*y*) ▣**",
    "◈[ü **ä**](https://example.org/b)",
];
const NAMED = ["@Dana Winter", "**@Erika Muster ◈**", "▣@Dana Winter"];

const STEPS = [
    ..."'a|'a|' |Backspace|Backspace|Delete|Ctrl+Backspace|Ctrl+Delete|Enter|Enter|ArrowLeft|ArrowRight".split("|"),
    ..."Shift+ArrowLeft|Shift+ArrowRight|caret|caret|selection|selection|cut|move|move".split("|"),
    ..."!bold|!italic|!code|!list|!numbers|!tasks|!quote|!heading|!text|!undo".split("|"),
    ..."§zz|§x\ny|§x\n\ny".split("|"),
];

/** Four blanks at the start of a line make code of it, which is another matter. */
const INDENTED = /^(?:[ \t]|>|[-+*] |\d+[.)] |\[[ x]\] )* {4}/m;

test.each([
    ["‖ab ▣ cd‖", "`‖ab` ▣ `cd‖`"],
    ["ab ‖▣ cd‖", "ab ‖▣ `cd‖`"],
    ["‖a▣◈b‖", "`‖a`▣◈`b‖`"],
    ["**‖ab ▣ cd‖**", "**`‖ab` ▣ `cd‖`**"],
    ["‖- ab ▣\n- ◈ cd‖", "‖- `ab` ▣\n- ◈ `cd‖`"],
    ["‖[ab ▣](https://example.com/)‖", "‖[`ab` ▣](https://example.com/)‖"],
])("the text beside an image becomes code, and the image stays one: %j", (before, expected) => {
    const view = fieldAt(before);
    const has = hasFormat(writtenIn(view.state), view.state.selection.main, "code");
    act(view, "!code");

    expect(marked(view)).toBe(expected);
    expect(wrongWith(view)).toBeNull();
    // The button says so, and takes back what it did.
    expect([has, hasFormat(writtenIn(view.state), view.state.selection.main, "code")]).toEqual([false, true]);
    act(view, "!code");
    expect(marked(view)).toBe(before);
    undo(view);
    expect(marked(view)).toBe(expected);
});

test.each(["ab ‖▣‖ cd", "ab‖ ▣ ◈ ‖cd", "a **‖▣‖** b"])("an image without text beside it cannot be code: %j", (text) => {
    const view = fieldAt(text);
    act(view, "!code");
    expect(marked(view)).toBe(text);
    expect(hasFormat(writtenIn(view.state), view.state.selection.main, "code")).toBe(false);
});

type Random = () => number;

const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;

function textOf(random: Random, pieces: readonly string[]): string {
    const line = (): string => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(random, pieces)).join(" ");
    const lines = (front: (index: number) => string): string =>
        Array.from({ length: 1 + Math.floor(random() * 3) }, (_, index) => front(index) + line()).join("\n");
    const blocks: readonly (() => string)[] = [
        () => lines(() => "- "),
        () => lines((index) => `${(index + 1).toString()}. `),
        () => lines((index) => (index % 2 === 0 ? "- [ ] " : "- [x] ")),
        () => lines(() => "> "),
        () => `# ${line()}`,
        () => lines(() => ""),
    ];
    return Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(random, blocks)()).join("\n\n");
}

/** Where a mouse can put the caret: never into the middle of what is one thing. */
function reachable(view: EditorView, at: number): number {
    let place = Math.min(at, view.state.doc.length);
    for (const atoms of view.state.facet(EditorView.atomicRanges)) {
        atoms(view).between(place, place, (from, to) => {
            place = from < place && place < to ? from : place;
        });
    }
    return place;
}

/** Drags what is selected to a place of the same editor. */
function move(view: EditorView, to: number): void {
    const { transfer } = carrier();
    const send = (type: string): void => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, { dataTransfer: { value: transfer }, clientX: { value: 1 }, clientY: { value: 1 } });
        view.contentDOM.dispatchEvent(event);
        settle(view);
    };
    const place = jest.spyOn(view, "posAtCoords").mockImplementation((() => to));
    send("dragstart");
    send("drop");
    send("dragend");
    place.mockRestore();
}

/** The link a place is in, with something of it on either side. */
function linkAround(view: EditorView, place: number): boolean {
    for (let node = treeOf(view.state)?.resolveInner(place, 1) ?? null; node !== null; node = node.parent) {
        if (node.name === "Link") {
            return node.from < place;
        }
    }
    return false;
}

/** The signs a line starts with. */
const SIGNS = /^(?:[ \t]|>|[-+*] |\d+[.)] |\[[ x]\] |#+ )*/;

/**
 * Whether what is selected can stand at a place as it is. Other things go as
 * text, as they do without an image: several paragraphs within bold text, the
 * sign of a list, a link that is cut through or comes into another, a blank
 * with the signs next to it. And nothing is put between the signs a line
 * starts with.
 */
function canStandAt(view: EditorView, place: number): boolean {
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    const target = view.state.doc.lineAt(place);
    const selected = view.state.sliceDoc(from, to);
    const hasLink = selected.includes("](https://");
    return (
        /[^\s*~=]/.test(selected) &&
        to <= line.to &&
        from >= line.from + (SIGNS.exec(line.text)?.[0].length ?? 0) &&
        (place === target.from || place >= target.from + (SIGNS.exec(target.text)?.[0].length ?? 0)) &&
        !linkAround(view, from) &&
        !linkAround(view, to) &&
        !(hasLink && linkAround(view, place))
    );
}

async function step(view: EditorView, name: string, random: Random): Promise<void> {
    const anywhere = (): number => reachable(view, Math.floor(random() * (view.state.doc.length + 1)));
    const { main } = view.state.selection;
    if (name === "caret") {
        view.dispatch({ selection: { anchor: anywhere() }, userEvent: "select.pointer" });
    } else if (name === "selection") {
        view.dispatch({ selection: { anchor: anywhere(), head: anywhere() }, userEvent: "select.pointer" });
    } else if (name === "cut" || name === "move") {
        const target = anywhere();
        const isOver = main.from <= target && target <= main.to;
        if (main.empty || isOver || !canStandAt(view, target)) {
            return;
        }
        if (name === "move") {
            move(view, target);
            return;
        }
        const there = view.state.changes({ from: main.from, to: main.to }).mapPos(target);
        const clipboard = await take(view, "cut");
        view.dispatch({ selection: { anchor: reachable(view, there) } });
        paste(view, clipboard);
    } else {
        act(view, name);
    }
    settle(view);
}

test.each([
    ["formatting and links", PIECES, 500],
    ["people as well", [...PIECES, ...NAMED, ...NAMED], 300],
])(
    "random keys in texts with images, %s",
    async (_with, pieces, rounds) => {
        const people = [DANA_WINTER, ERIKA].map(personOf);
        const failed: string[][] = [];
        let pressed = 0;
        let kept = 0;
        for (let round = 0; round < rounds; round++) {
            const random = seededRandom(331_000 + round);
            const start = written(textOf(random, pieces));
            const field = new Field(start, { people: people.filter(({ name }) => start.includes(`@${name}`)), beside: withImages() });
            const { view } = field;
            view.dispatch({ effects: setFocused.of(true) });
            await step(view, "caret", random);
            const course = [marked(view)];
            for (let count = 0; count < 12; count++) {
                const name = pick(random, STEPS);
                await step(view, name, random);
                course.push(`${name}: ${marked(view)}`);
                if (INDENTED.test(field.doc)) {
                    break;
                }
                pressed++;
                kept += field.doc.split("ayonto-image:").length - 1;
                const raw = linesOf(view).find((line) => RAW.test(line));
                const wrong = wrongWith(view) ?? (raw === undefined ? null : `shows ${raw}`);
                if (wrong !== null) {
                    failed.push([...course, wrong]);
                    break;
                }
            }
            while (undoDepth(view.state) > 0) {
                undo(view);
            }
            if (field.doc !== start) {
                failed.push([...course, `taken back: ${short(field.doc)}`]);
            }
            unmountAll();
        }
        expect(failed).toEqual([]);
        expect(pressed).toBeGreaterThan(rounds * 8);
        expect(kept).toBeGreaterThan(pressed);
    },
    LOOP_TIMEOUT_MS,
);

test("no image gets lost or doubled on its way elsewhere, whatever comes along and wherever it goes", async () => {
    const pictures = (view: EditorView): string[] => (view.state.doc.toString().match(/ayonto-image:[\da-f-]{36}/g) ?? []).sort();
    const failed: string[][] = [];
    let moved = 0;
    for (let round = 0; round < 700; round++) {
        const random = seededRandom(97_000 + round);
        const { view } = new Field(written(textOf(random, PIECES)), { beside: withImages() });
        view.dispatch({ effects: setFocused.of(true) });
        const place = (): number => reachable(view, Math.floor(random() * (view.state.doc.length + 1)));
        const start = marked(view);
        const before = pictures(view);
        view.dispatch({ selection: { anchor: place(), head: place() }, userEvent: "select.pointer" });
        const { from, to, empty } = view.state.selection.main;
        const target = place();
        const course = [start, marked(view)];
        // In code everything is text, an image as well.
        const isCode = treeOf(view.state)?.resolve(target).name === "InlineCode";
        if (!empty && !isCode && (target < from || target > to)) {
            if (round % 2 === 0) {
                move(view, target);
            } else {
                const there = view.state.changes({ from, to }).mapPos(target);
                const clipboard = await take(view, "cut");
                view.dispatch({ selection: { anchor: reachable(view, there) } });
                paste(view, clipboard);
            }
            moved++;
            if (pictures(view).join() !== before.join()) {
                failed.push([...course, `to ${target.toString()}`, marked(view)]);
            }
        }
        unmountAll();
    }
    expect(failed).toEqual([]);
    expect(moved).toBeGreaterThan(200);
}, LOOP_TIMEOUT_MS);
