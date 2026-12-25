/**
 * Typing in the middle of a text. What stands there already, and looks like a
 * sign, stays what it is: the asterisks of "Kolleg*innen und Freund*innen" are
 * no two halves of anything, in whatever order they are written.
 */
import {
    cursorCharLeft,
    deleteCharBackward,
    deleteCharForward,
    redo,
    undo,
} from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { toPlainText } from "../../../src/domain/plainText";
import { bringsFormatting } from "../../../src/editor/fieldState";
import { INLINE_KINDS } from "../../../src/editor/formatting/inline";
import type { InlineKind } from "../../../src/editor/formatting/inline";
import { toggleInline } from "../../../src/editor/formatting/tools";
import { LOOP_TIMEOUT_MS, seededRandom } from "../../support/randomText";
import { caretAt, docOf, mount, unmountAll } from "../support";

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

function at(marked: string): EditorView {
    const view = mount(marked.replace("‖", ""));
    caretAt(view, marked.indexOf("‖"));
    return view;
}

function marked(view: EditorView): string {
    const { head } = view.state.selection.main;
    return `${docOf(view).slice(0, head)}‖${docOf(view).slice(head)}`;
}

function write(view: EditorView, text: string, userEvent = "input.type"): void {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent });
}

/** A word an input method writes step by step, as the keyboard of a phone does. */
function compose(view: EditorView, text: string): void {
    Array.from(text).forEach((char) => {
        write(view, char, "input.type.compose");
    });
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    jest.advanceTimersByTime(100);
}

function type(view: EditorView, text: string): void {
    Array.from(text).forEach((char) => {
        write(view, char);
    });
}

const plain = (view: EditorView): string => toPlainText(docOf(view));

describe("signs in words", () => {
    test.each([
        ["Kolleg‖ und Freund*innen", "*innen", "Kolleg*innen und Freund*innen"],
        ["Kolleg*innen und Freund‖", "*innen", "Kolleg*innen und Freund*innen"],
        ["‖ und Freund*innen", "Kolleg*innen", "Kolleg*innen und Freund*innen"],
        ["Kolleg‖\nFreund*innen", "*innen", "Kolleg*innen\nFreund*innen"],
        ["‖ und 5*6", "3*4", "3*4 und 5*6"],
        ["‖ und a==b", "x==y", "x==y und a==b"],
        ["‖ und a~~b", "x~~y", "x~~y und a~~b"],
        ["‖", "_id und user_name", "_id und user_name"],
        ["‖", "__init und foo__bar", "__init und foo__bar"],
        ["Kolleg*innen ‖", "https://x.de/b*c d", "Kolleg*innen https://x.de/b*c d"],
        ["‖https://x.de/a*b 3*4", "ab ", "ab https://x.de/a*b 3*4"],
        ["bis ‖Fr*", "3*4 ", "bis 3*4 Fr*"],
    ])("%s + %s", (start, typed, text) => {
        const view = at(start);
        type(view, typed);
        expect(plain(view)).toBe(text);
        while (undo(view)) {
            // Back to where it began.
        }
        expect(docOf(view)).toBe(start.replace("‖", ""));
    });

    test("in one piece, as from a keyboard that suggests words", () => {
        const view = at("‖ und Freund*innen");
        write(view, "Kolleg*innen");
        expect(plain(view)).toBe("Kolleg*innen und Freund*innen");
    });

    test.each([
        ["with Backspace", "Kolleg*innen \n\n‖Freund*innen", deleteCharBackward],
        ["with Delete", "Kolleg*innen ‖\n\nFreund*innen", deleteCharForward],
    ])("on two lines that are joined %s", (_how, start, command) => {
        const view = at(start);
        command(view);
        command(view);
        expect(plain(view)).toBe("Kolleg*innen Freund*innen");
    });
});

describe("signs in words that are not typed key by key", () => {
    test.each([
        ["Kolleg‖ und Freund*innen", "*", "innen", "Kolleg*innen und Freund*innen"],
        ["‖ und Freund*innen", "Kolleg*", "innen", "Kolleg*innen und Freund*innen"],
        ["3‖ und 5*6", "*", "4", "3*4 und 5*6"],
        ["Freund*innen und ‖", "Kolleg*", "innen", "Freund*innen und Kolleg*innen"],
    ])("%s + %s, and an input method writes %s", (start, typed, composed, text) => {
        jest.useFakeTimers();
        const view = at(start);
        type(view, typed);
        compose(view, composed);
        expect(plain(view)).toBe(text);
        type(view, " ");
        expect(plain(view).replace(/ +/g, " ").trim()).toBe(text);
    });

    test.each([
        ["Kolleg‖ und Freund*innen", "*innen", "Kolleg*innen und Freund*innen"],
        ["Freund*innen und ‖", "Kolleg*innen", "Freund*innen und Kolleg*innen"],
        ["Rechnung 3*4 und ‖", "5*6", "Rechnung 3*4 und 5*6"],
        ["Kolleg*innen\n‖", "Freund*innen", "Kolleg*innen\nFreund*innen"],
        ["‖", "Kolleg*innen ".repeat(40).trim(), "Kolleg*innen ".repeat(40).trim()],
        ["‖", "https://x.de/a*b und 3*4 und `5*6*7` und 8*9", "https://x.de/a*b und 3*4 und 5*6*7 und 8*9"],
        ["‖", "Das ist **fett** und *kursiv*.", "Das ist fett und kursiv."],
        ["Vorher ‖ nachher", `**Monitor 27 "** neu`, `Vorher Monitor 27 " neu nachher`],
        ["bis ‖Fr*", "(*) Pflicht ", "bis (*) Pflicht Fr*"],
        ["‖bis Fr*", "(a+b)*(c+d) ", "(a+b)*(c+d) bis Fr*"],
        ["*Liebe Kolleg‖ im Haus*", "*innen", "Liebe Kolleg*innen im Haus"],
        ["*Hallo‖*", " Kolleg*innen", "Hallo Kolleg*innen"],
        ["## *Hallo ‖ da*", "3*4", "Hallo 3*4 da"],
        ["*kursiv ‖ kursiv*", "Kolleg*innen und Freund*innen", "kursiv Kolleg*innen und Freund*innen kursiv"],
        ["~~weg ‖ weg~~", "a~~b", "weg a~~b weg"],
        ["==gelb ‖ gelb==", "a==b", "gelb a==b gelb"],
        ["**fett ‖ x**", "a**b", "fett a**b x"],
        ["**fett ‖ x**", "Preis**", "fett Preis** x"],
        ["*kursiv ‖ kursiv*", "**fett**", "kursiv fett kursiv"],
        ["***beides ‖ beides*** und 5*6", "5€*3 5€*3", "beides 5€*3 5€*3 beides und 5*6"],
        ["***beides ‖ beides*** bis Fr*", "Kolleg*innen und 3*4", "beides Kolleg*innen und 3*4 beides bis Fr*"],
    ])("%s, and %s is pasted", (start, pasted, text) => {
        const view = at(start);
        write(view, pasted, "input.paste");
        expect(plain(view)).toBe(text);
    });

    test.each([
        ["‖", "3*4*5 ", "3*4*5 "],
        ["Freund*innen ‖", "Kolleg*innen ", "Freund*innen Kolleg*innen "],
        ["‖", "Kolleg*innen", "Kolleg*innen"],
        ["‖", "https://x.de/b*c", "https://x.de/b*c"],
        ["(*) a ‖", "(a+b)*(c+d) (*)", "(*) a (a+b)*(c+d) (*)"],
    ])("%s with the button for bold, and %s comes in one piece", (start, typed, text) => {
        const view = at(start);
        toggleInline("strong")(view);
        write(view, typed);
        expect([plain(view).trim(), docOf(view).includes("**")]).toEqual([text.trim(), true]);
        write(view, " neu");
        expect([plain(view), docOf(view).endsWith("neu**")]).toEqual([`${text} neu`, true]);
    });
});

test("a sum in front of another one, in one piece with the button for italic", () => {
    const view = at("‖ 3*4");
    toggleInline("emphasis")(view);
    write(view, "5€*3");
    expect(plain(view)).toBe("5€*3 3*4");
});

test("an asterisk as code in bold text takes nothing with it", () => {
    const view = at("**Hallo ‖Welt** bis Fr*");
    toggleInline("code")(view);
    type(view, "*");
    expect(marked(view)).toBe("**Hallo `*‖`Welt** bis Fr*");
});

test.each([
    ["*kursiv ‖ kursiv*", "3*4", "kursiv 3*4 kursiv"],
    ["*kursiv ‖ kursiv*", "Preis*", "kursiv Preis* kursiv"],
    ["*kursiv ‖ kursiv*", "Preis* und mehr", "kursiv Preis* und mehr kursiv"],
    ["*kursiv ‖ kursiv*", "(*) Pflicht", "kursiv (*) Pflicht kursiv"],
    ["*kursiv ‖ kursiv*", "Mo-Fr* 5€*3", "kursiv Mo-Fr* 5€*3 kursiv"],
    ["**fett ‖ fett**", "Preis**", "fett Preis** fett"],
    ["*kursiv ‖ kursiv*", "**fett** da", "kursiv fett da kursiv"],
    ["*Liebe Kund‖ im Haus*", "*innen", "Liebe Kund*innen im Haus"],
    ["***Liebe Kund‖ im Haus***", "*innen ", "Liebe Kund*innen  im Haus"],
    ["*Liebe Kund‖*", "*innen", "Liebe Kund*innen"],
    ["*kursiv ‖ kursiv*", "*inkl. MwSt.", "kursiv *inkl. MwSt. kursiv"],
    ["**Preis ‖ heute**", "*inkl. MwSt.", "Preis *inkl. MwSt. heute"],
])("%s and a copy of %s from the field", (start, copy, text) => {
    const view = at(start);
    view.dispatch({
        changes: { from: view.state.selection.main.head, insert: copy },
        annotations: bringsFormatting.of(true),
        userEvent: "input.paste",
    });
    expect(plain(view)).toBe(text);
});

describe("a sign that is taken back right away", () => {
    test.each([
        ["(*) Pflichtfeld‖", "*"],
        ["Preis gilt ‖bis Fr*", "*"],
        ["Der ‖Wert (*) ist", "*"],
        ["a `x‖ b", "`"],
        ["**fett‖**", "*"],
        ["==x‖==", "="],
        ["Kolleg‖ und Freund*innen", "*"],
        ["**fett‖** x, siehe `x*y` y", "`"],
    ])("%s + %s and Backspace", (start, sign) => {
        const view = at(start);
        type(view, sign);
        deleteCharBackward(view);
        expect(marked(view)).toBe(start);
    });

    test.each([
        ["siehe `‖x*y` y", "code", "*"],
        ["siehe `‖x*y` y", "code", "_"],
        ["==gelb‖== x", "strong", "="],
        ["==gelb‖== x", "emphasis", "="],
        ["**Hallo ‖Welt** bis Fr*", "code", "*"],
        ["Freund*innen und ***Hallo Welt‖***", "emphasis", "*"],
        ["**fett‖** x, siehe `x*y` y", "code", "`"],
    ] as const)("%s with the button %s + %s and Backspace", (start, button, sign) => {
        const view = at(start);
        toggleInline(button)(view);
        type(view, sign);
        const counted = jest.spyOn(EditorState.prototype, "update");
        deleteCharBackward(view);
        const changes = counted.mock.calls.length;
        counted.mockRestore();
        expect(marked(view)).toBe(start);
        // It is done once, and not looked at over and over again.
        expect(changes).toBeLessThan(5);
    });

    test("and so is what it ended", () => {
        const view = at("‖");
        toggleInline("strong")(view);
        type(view, "a *k");
        const before = marked(view);
        type(view, "*");
        deleteCharBackward(view);
        expect(marked(view)).toBe(before);
        type(view, "*");
        expect(plain(view)).toBe("a k");
    });
});

describe("an address with an asterisk", () => {
    test.each([
        ["https://x.de‖/a*b und 3*4", " "],
        ["Link: ‖https://x.de/a*b, 3*4 Stück", "x"],
        ["https://x.de‖/a*b und 3*4", "\n"],
    ])("%s: a key and Backspace leave no backslash in it", (start, key) => {
        const view = at(start);
        type(view, key);
        deleteCharBackward(view);
        expect(plain(view)).toBe(start.replace("‖", ""));
    });
});

describe("an asterisk alone in brackets", () => {
    test.each([
        ["‖", "(*) Pflichtfeld, Preis* zzgl. MwSt", "(*) Pflichtfeld, Preis* zzgl. MwSt"],
        ["‖", "„*“ heißt Pflicht, Preis* x", "„*“ heißt Pflicht, Preis* x"],
        ["‖(*) Pflichtfeld", "**Hinweis** ", "Hinweis (*) Pflichtfeld"],
        ["‖(*) Pflichtfeld", "Preis* ", "Preis* (*) Pflichtfeld"],
        ["‖", `"*" heißt Pflicht, Preis* x`, `"*" heißt Pflicht, Preis* x`],
        ["‖", `"*" oder "*" und '*'`, `"*" oder "*" und '*'`],
        ["‖", "»*« heißt Pflicht, Preis* x", "»*« heißt Pflicht, Preis* x"],
        ["‖", "“*” means mandatory, Price* x", "“*” means mandatory, Price* x"],
        ["‖", "*) Pflicht, Name*", "*) Pflicht, Name*"],
        ["‖", "(*Pflicht) Name*, Ort*", "(*Pflicht) Name*, Ort*"],
        ["‖", "(*Pflicht) und (Name*) x", "(*Pflicht) und (Name*) x"],
        ["‖", `"*wichtig*" und *er sagt "ja"* x`, `"wichtig" und er sagt "ja" x`],
        ["‖", `(*siehe "Titel"*) x`, `(siehe "Titel") x`],
        ["‖ ist da", `**Monitor 27 "**`, `Monitor 27 " ist da`],
        ["‖ x", `**« Ja »** und *5 '*`, `« Ja » und 5 ' x`],
        ["‖", `(*Smiley :)*) x`, `(Smiley :)) x`],
        ["‖", `*(so)* und (*so (und so)*) x`, `(so) und (so (und so)) x`],
    ])("%s + %s", (start, typed, text) => {
        const view = at(start);
        type(view, typed);
        expect(plain(view)).toBe(text);
    });
});

describe("formatting written by hand in front of other text", () => {
    test.each([
        ["bis ‖Fr*", "*k* ", "bis *k* ‖Fr*", "bis k Fr*"],
        ["bis ‖Fr*", "**k** ", "bis **k** ‖Fr*", "bis k Fr*"],
        ["3*4 ‖a~~b", "**f** ", "3*4 **f** ‖a~~b", "3*4 f a~~b"],
        ["‖ und `x`", "`y`", "`y`‖ und `x`", "y und x"],
        ["**fett‖***kursiv*", " *k* ", "**fett *k*** ‖*kursiv*", "fett k kursiv"],
    ])("%s + %s", (start, typed, end, text) => {
        const view = at(start);
        type(view, typed);
        expect([marked(view), plain(view)]).toEqual([end, text]);
    });

    test.each<[string, InlineKind, string, string]>([
        ["‖3*4", "emphasis", "5*6 ", "5*6 3*4"],
        ["‖a==b", "highlight", "w v ", "w v a==b"],
        ["‖3*4", "strikethrough", "*k* ", "k 3*4"],
        ["‖3*4", "highlight", "**f** ", "f 3*4"],
        ["‖bis Fr*", "strong", "*k* d ", "k d bis Fr*"],
        ["‖==gelb==", "emphasis", "**f** x", "f xgelb"],
        ["siehe ‖ `x` y a~~b", "strikethrough", "__i und u", "siehe __i und u x y a~~b"],
    ])("%s, with the button for %s, + %s", (start, kind, typed, text) => {
        const view = at(start);
        toggleInline(kind)(view);
        type(view, typed);
        expect(plain(view)).toBe(text);
    });

    test("in bold text on its second line", () => {
        const view = at("**eins\nzwei ‖**");
        type(view, "==wichtig== x");
        expect(plain(view)).toBe("eins\nzwei wichtig x");
    });
});

describe("code further behind", () => {
    test.each([
        ["‖ und `x`", "a`", "a` und x"],
        ["‖ und `x` und `y`", "a` b", "a` b und x und y"],
    ])("%s + %s", (start, typed, text) => {
        const view = at(start);
        type(view, typed);
        expect(plain(view)).toBe(text);
    });

    test.each([
        ["~~weg~~", "`~~weg~~`"],
        ["*", "`*`"],
        ["2 *x* 3", "`2 *x* 3`"],
        ["a*b*c", "`a*b*c`"],
        ["f(**k) ", "`f(**k)` "],
        ["a`b", "``a`b``"],
    ])("%s comes in one piece while the button for code is pressed", (typed, markdown) => {
        for (const how of ["input.type", "input.paste"]) {
            const view = at("‖ x");
            toggleInline("code")(view);
            write(view, typed, how);
            expect(docOf(view)).toBe(`${markdown} x`);
        }
    });

    test("written by hand in bold text it shows no backslash", () => {
        const view = at("‖");
        toggleInline("strong")(view);
        type(view, "`2*3*4` x");
        expect(plain(view)).toBe("2*3*4 x");
    });
});

describe("a character that is written with more than one", () => {
    test("is passed and deleted with one key", () => {
        const view = at("**a\\*‖b**");
        cursorCharLeft(view);
        expect(marked(view)).toBe("**a‖\\*b**");
        deleteCharForward(view);
        expect(marked(view)).toBe("**a‖b**");
    });

    test("is just what it looks like in code", () => {
        const view = at("`a&#61;‖b`");
        cursorCharLeft(view);
        expect(marked(view)).toBe("`a&#61‖;b`");
    });

    test("still gets its end after it was taken back and done again", () => {
        const view = at("‖");
        toggleInline("strong")(view);
        type(view, "a *k");
        while (undo(view)) {
            // Back to the empty field.
        }
        while (redo(view)) {
            // And to where it was.
        }
        type(view, "*");
        expect(plain(view)).toBe("a k");
    });
});

/** Words with signs in them, and what a reader sees of them. */
const WORDS = ["Kolleg*innen", "3*4*5", "x=", "a_b_c", "a==b", "c~~d", "_id und user_name", "Preis*", "(*) Pflicht", "Wort"];
const THERE = ["und Freund*innen", "3*4", "bis Fr*", "und a==b", "**fett** x", "a *kursiv* c", "siehe `x` y", "a~~b", "alt_neu.txt"];

test(
    "words typed anywhere in a text leave every character of it",
    () => {
        for (let seed = 1; seed <= 400; seed++) {
            const random = seededRandom(seed);
            const one = <Value>(values: readonly Value[]): Value => values[Math.floor(random() * values.length)] as Value;
            const parts = [one(THERE), one(THERE)];
            const place = Math.floor(random() * 3);
            const start = [...parts.slice(0, place), "‖", ...parts.slice(place)].join(one([" ", "\n"]));
            const text = start.replace("‖", "");
            if (toPlainText(text) !== parts.map((part) => toPlainText(part)).join(text.includes("\n") ? "\n" : " ")) {
                // Two signs that belong together already.
                continue;
            }
            const view = at(start);
            const kind = random() < 0.4 ? one(INLINE_KINDS.filter((each) => each !== "code")) : null;
            if (kind !== null) {
                toggleInline(kind)(view);
            }
            const word = one(WORDS);
            type(view, word);
            const seen = [...parts.slice(0, place), word, ...parts.slice(place)].map((part) => (part === word ? word : toPlainText(part)));
            expect({ seed, start, kind, word, text: plain(view).split(/\s/) }).toEqual({ seed, start, kind, word, text: seen.join(" ").split(/\s/) });
            while (undo(view)) {
                // Back to where it began.
            }
            expect(docOf(view)).toBe(text);
            unmountAll();
        }
    },
    LOOP_TIMEOUT_MS,
);
