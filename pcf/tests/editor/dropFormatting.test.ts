/**
 * The change that costs a field its formatting: what it leaves in the field and
 * in the column, and what undoing it brings back.
 */
import { redo, undo } from "@codemirror/commands";
import type { ChangeSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import * as plainText from "../../src/domain/plainText";
import { MAX_TEXT_LENGTH, canonicalPlainText, plainOffsetAt, readMarkdown, sourceOffsetAt } from "../../src/domain/plainText";
import type { PlainTextProjection } from "../../src/domain/plainText";
import { changeOf, contentAfter, contentFromColumn } from "../../src/editor/content";
import type { EditorChange, EditorContent } from "../../src/editor/content";
import { columnRemaining, editorNotice, fieldReading, plainField } from "../../src/editor/fieldState";
import type { EditorNotice } from "../../src/editor/fieldState";
import { LOOP_TIMEOUT_MS, randomMarkdown, seededRandom } from "../support/randomText";
import { docOf, drawn, mount, paste, press, stateFor, treeOf, unmountAll } from "./support";
import type { SetupOverrides } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

interface Recorded {
    readonly view: EditorView;
    readonly changes: EditorChange[];
    readonly notices: EditorNotice[];
}

function record(content: EditorContent, overrides: SetupOverrides = {}): Recorded {
    const changes: EditorChange[] = [];
    const notices: EditorNotice[] = [];
    const listener = EditorView.updateListener.of((update) => {
        for (const transaction of update.transactions) {
            for (const effect of transaction.effects) {
                if (effect.is(editorNotice)) {
                    notices.push(effect.value);
                }
            }
        }
        if (update.docChanged) {
            changes.push(changeOf(update.state.field(fieldReading)));
        }
    });
    return { view: mount("", { ...overrides, content }, listener), changes, notices };
}

function markdown(text: string): EditorContent {
    return { kind: "markdown", markdown: text };
}

function projectionOf(view: EditorView): PlainTextProjection {
    const reading = view.state.field(fieldReading);
    if (reading.kind !== "formatted") {
        throw new Error("the field has no formatting");
    }
    return reading.projection;
}

/** Changes the field where a stretch of its plain text stands, as one keystroke or one deletion does. */
function change(view: EditorView, from: number, to: number, insert: string, userEvent = "input.type"): void {
    const projection = projectionOf(view);
    const start = sourceOffsetAt(projection, from, "after");
    const end = from === to ? start : sourceOffsetAt(projection, to, "before");
    view.dispatch({
        changes: { from: start, to: end, insert },
        selection: { anchor: start + insert.length },
        userEvent,
    });
}

/** What a column holds that has everything in it the Markdown has to write differently. */
const HEAD =
    "[Ticket 4711] 2*3*4 a|b <x> &lt; _so_ ~~da~~ `c` \\ # !\r\n    vier Leerzeichen\r\n\tTabulator\r\n- kein Punkt\r\n1. keine Zahl\r\n| a | b |\r\n";

/** A column of the given length that starts with it. */
function column(length: number, head = HEAD): string {
    return (head + "Wort ".repeat(Math.ceil(length / 5))).slice(0, length - 1) + ".";
}

describe("a column's text that grows past the limit", () => {
    // Its Markdown is longer than it is: every sign in it that could be read as markup has a backslash.
    const text = column(9_900);
    const canonical = canonicalPlainText(text);

    function open(overrides: SetupOverrides = {}): Recorded {
        const recorded = record(contentFromColumn(text), overrides);
        expect(recorded.view.state.field(fieldReading)).toMatchObject({ kind: "formatted", plainText: canonical });
        expect(docOf(recorded.view)).not.toBe(canonical);
        return recorded;
    }

    it.each([
        ["at the end", canonical.length],
        ["at the start", 0],
        ["in front of a sign that has a backslash", canonical.indexOf("*3")],
        ["behind one", canonical.indexOf("*3") + 1],
        ["in front of a character that is written as a reference", canonical.indexOf("‹")],
        ["in the indent of a line", canonical.indexOf("    vier") + 2],
        ["in front of a dash that is no list", canonical.indexOf("- kein")],
    ])("is that text with what was typed in it, as typed: %s", (_where, at) => {
        const { view, changes } = open();
        const typed = " neu [x] *y* a|b <z> &lt;".repeat(12);

        change(view, at, at, typed);

        const expected = canonical.slice(0, at) + typed + canonical.slice(at);
        expect(docOf(view)).toBe(expected);
        expect(changes).toEqual([
            { markdown: null, plainText: canonicalPlainText(expected), projection: null, reason: "too-long" },
        ]);
        expect(view.state.selection.main.head).toBe(at + typed.length);
    });

    it("is that text typed letter by letter", () => {
        const { view, changes } = open();

        for (const letter of " neu*[x]".repeat(40)) {
            const at = view.state.doc.length;
            view.dispatch({
                changes: { from: at, insert: letter },
                selection: { anchor: at + 1 },
                userEvent: "input.type",
            });
        }

        // What was typed before the limit was read as the Markdown it was, and is there as its text.
        const reported = changes[changes.length - 1]?.plainText ?? "";
        expect(reported.startsWith(canonical)).toBe(true);
        expect(reported).not.toContain("\\*");
        expect(reported).not.toContain("\\[");
        expect(reported.endsWith(" neu*[x] neu*[x] neu*[x]")).toBe(true);
        expect(view.state.field(plainField)).toEqual({ reason: "too-long", dropped: true });
    });

    it("is that text with a line break typed into it", () => {
        const { view, changes } = record(contentFromColumn(`${column(9_900)}${"*".repeat(20)}`));
        const plain = projectionOf(view).text;
        const room = MAX_TEXT_LENGTH - docOf(view).length;
        view.dispatch({ changes: { from: view.state.doc.length, insert: "x".repeat(room) } });
        expect(changes[changes.length - 1]?.markdown).not.toBeNull();
        view.dispatch({ selection: { anchor: view.state.doc.length } });

        press(view, "Enter");

        expect(changes[changes.length - 1]).toMatchObject({ markdown: null, plainText: `${plain}${"x".repeat(room)}\n` });
    });

    it("is that text with pasted text in it, as it was copied", () => {
        const { view, changes, notices } = open();
        const copied = "eingefügt [a] *b* c|d <e> &amp;\r\n".repeat(10);
        const at = canonical.indexOf("Wort");
        view.dispatch({ selection: { anchor: sourceOffsetAt(projectionOf(view), at, "after") } });

        paste(view, { "text/plain": copied });

        const pasted = copied.replace(/\r\n/g, "\n");
        expect(changes).toHaveLength(1);
        expect(changes[0]?.plainText).toBe(canonicalPlainText(canonical.slice(0, at) + pasted + canonical.slice(at)));
        expect(notices).toEqual([]);
    });

    it("is that text with the plain text of formatted content, not with its Markdown", () => {
        const { view, changes, notices } = open();
        view.dispatch({ selection: { anchor: view.state.doc.length } });
        const words = "fett kursiv ".repeat(20);

        paste(view, { "text/plain": words, "text/html": "<b>fett</b> <i>kursiv</i> ".repeat(20) });

        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ markdown: null, plainText: canonical + words });
        expect(notices).toEqual(["paste-over-limit"]);
    });

    it("is that text with the plain text the formatted content shows, when the clipboard brings none", () => {
        const { view, changes } = open();
        view.dispatch({ selection: { anchor: view.state.doc.length } });

        paste(view, { "text/html": "<b>fett</b> <a href=\"https://example.com/\">Link</a> ".repeat(10) });

        expect(changes[0]?.plainText).toBe(
            canonical + Array.from({ length: 10 }, () => "fett Link (https://example.com/)").join(" "),
        );
    });

    it("is what is left of it when much is replaced at once", () => {
        const { view, changes } = open();
        const from = canonical.indexOf("2*3");
        const to = canonical.indexOf("Tabulator") + 3;

        change(view, from, to, "[neu] ".repeat(100));

        expect(changes[0]?.plainText).toBe(canonical.slice(0, from) + "[neu] ".repeat(100) + canonical.slice(to));
    });

    it("is what replaces all of it", () => {
        const { view, changes } = open();
        const typed = "*a* ".repeat(2_600);

        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: typed }, userEvent: "input.paste" });

        expect(docOf(view)).toBe(typed);
        expect(changes[0]).toMatchObject({ markdown: null, plainText: typed });
    });

    it("changes in several places at once in each of them", () => {
        const { view, changes } = open();
        const projection = projectionOf(view);
        const at = [canonical.indexOf("*3"), canonical.indexOf("Tabulator"), canonical.indexOf("| a")];
        const specs: ChangeSpec[] = at.map((position) => ({
            from: sourceOffsetAt(projection, position, "after"),
            insert: "*neu* ".repeat(20),
        }));

        view.dispatch({ changes: specs });

        const insert = "*neu* ".repeat(20);
        const [one = 0, two = 0, three = 0] = at;
        expect(changes[0]?.plainText).toBe(
            canonical.slice(0, one) + insert + canonical.slice(one, two) + insert + canonical.slice(two, three) + insert + canonical.slice(three),
        );
    });

    it("counts against the column as that text, not with its backslashes", () => {
        // Six thousand and some characters of text, near ten thousand of Markdown.
        const starred = column(6_300, "*".repeat(3_600));
        const { view, changes, notices } = record(contentFromColumn(starred), { columnLimit: 6_400 });
        expect(docOf(view).length).toBeGreaterThan(9_800);

        change(view, starred.length, starred.length, "*".repeat(100));
        expect(notices).toEqual([]);
        expect(columnRemaining(view.state)).toBe(0);

        view.dispatch({ changes: { from: view.state.doc.length, insert: "x" }, userEvent: "input.type" });
        expect(notices).toEqual(["column-full"]);
        expect(changes.map((item) => item.plainText)).toEqual([starred + "*".repeat(100)]);
    });

    it("keeps its formatting where the column refuses the text", () => {
        const starred = column(6_300, "*".repeat(3_600));
        const { view, changes, notices } = record(contentFromColumn(starred), { columnLimit: 6_400 });
        const before = docOf(view);

        change(view, 0, 0, "a".repeat(200));

        expect(docOf(view)).toBe(before);
        expect(view.state.field(fieldReading).kind).toBe("formatted");
        expect(view.state.field(plainField)).toBeNull();
        expect(changes).toEqual([]);
        expect(notices).toEqual(["column-full"]);
    });

    it("fills a column of ten thousand to the last character, and no further", () => {
        const { view, changes, notices } = open({ columnLimit: MAX_TEXT_LENGTH });
        const room = columnRemaining(view.state) ?? 0;
        expect(room).toBeGreaterThan(50);

        change(view, canonical.length, canonical.length, "x".repeat(room));
        expect(changes[0]).toMatchObject({ markdown: null, plainText: canonical + "x".repeat(room) });
        expect(columnRemaining(view.state)).toBe(0);
        expect(notices).toEqual([]);

        view.dispatch({ changes: { from: 0, insert: "y" }, userEvent: "input.type" });
        expect(notices).toEqual(["column-full"]);
        expect(changes).toHaveLength(1);
    });
});

describe("a formatted text that grows past the limit", () => {
    const formatted =
        "# Titel\n\nEin **fetter** Satz mit [Link](https://example.com/) und ~~weg~~.\n\n- eins\n- [x] zwei\n\n> [!NOTE]\n> Hinweis\n\n```js\nconst a = 1;\n```\n\nText[^1]\n\n[^1]: Die Note\n\n";
    // Exactly as long as a field with formatting may be: the next character is one too many.
    const long = (formatted + "Wort ".repeat(MAX_TEXT_LENGTH / 5)).slice(0, MAX_TEXT_LENGTH - 1) + ".";
    const shown = readMarkdown(long).projection?.text ?? "";

    it("is the text it showed, with the change in it", () => {
        const { view, changes } = record(markdown(long));
        const at = shown.indexOf("fetter");

        change(view, at, at, "*neu* ".repeat(5));

        expect(changes[0]).toEqual({
            markdown: null,
            plainText: shown.slice(0, at) + "*neu* ".repeat(5) + shown.slice(at),
            projection: null,
            reason: "too-long",
        });
        expect(changes[0]?.plainText).not.toMatch(/\*\*|~~|```|\[!NOTE\]|\]\(/);
        expect(treeOf(view.state)).toBeNull();
        expect(drawn(view.state)).toEqual([]);
    });

    it("keeps a piece that was only touched, and takes out one that was replaced as a whole", () => {
        const { view, changes } = record(markdown(long));
        const start = long.indexOf("[Link]");
        const end = start + "[Link](https://example.com/)".length;

        view.dispatch({ changes: { from: start + 3, to: start + 6, insert: "x".repeat(40) } });
        expect(changes[0]?.plainText).toContain(`Satz mit Li${"x".repeat(40)} (https://example.com/) und`);

        undo(view);
        view.dispatch({ changes: { from: start, to: end, insert: "y".repeat(40) } });
        expect(changes[changes.length - 1]?.plainText).toContain(`Satz mit ${"y".repeat(40)} und`);
    });

    it("takes a footnote out where its text stands, and nothing between", () => {
        const { view, changes } = record(markdown(long));
        const from = long.indexOf("Text[^1]");
        const to = long.indexOf("Die Note") + "Die Note".length;

        view.dispatch({ changes: { from, to, insert: "z".repeat(80) } });

        const plain = changes[0]?.plainText ?? "";
        expect(plain).toContain(`\n\n${"z".repeat(80)}`);
        expect(plain).not.toContain("Die Note");
        // The words stand between the two in the plain text and behind them in the Markdown.
        expect(plain.split("Wort")).toHaveLength(shown.split("Wort").length);
    });

    it("comes back whole with one undo, and the plain text with one redo", () => {
        const { view, changes } = record(markdown(long));
        const caret = long.indexOf("fetter");
        view.dispatch({ selection: { anchor: caret } });
        view.dispatch({ changes: { from: caret, insert: "a" }, selection: { anchor: caret + 1 }, userEvent: "input.type" });
        const typed = shown.replace("fetter", "afetter");
        expect(docOf(view)).toBe(typed);
        expect(view.state.selection.main.head).toBe(typed.indexOf("fetter"));

        // Typed on in one go. The history would take these for one step.
        for (const letter of "bcdefgh") {
            const at = view.state.selection.main.head;
            view.dispatch({ changes: { from: at, insert: letter }, selection: { anchor: at + 1 }, userEvent: "input.type" });
        }
        const last = docOf(view);
        expect(view.state.field(plainField)).toEqual({ reason: "too-long", dropped: true });
        expect(last).toBe(shown.replace("fetter", "abcdefghfetter"));

        // What was typed behind the switch is a step of its own, and the switch is one.
        undo(view);
        expect(docOf(view)).toBe(typed);
        undo(view);

        expect(docOf(view)).toBe(long);
        expect(view.state.field(plainField)).toBeNull();
        expect(view.state.selection.main.head).toBe(caret);
        expect(changes[changes.length - 1]).toMatchObject({ markdown: long, plainText: shown });
        expect(drawn(view.state).map((item) => item.name)).toContain("cm-ay-strong");
        expect(treeOf(view.state)).not.toBeNull();

        redo(view);
        expect(view.state.field(plainField)).toEqual({ reason: "too-long", dropped: true });
        expect(docOf(view)).toBe(typed);
        expect(treeOf(view.state)).toBeNull();
        redo(view);
        expect(docOf(view)).toBe(last);
    });

    it("stays plain text when it gets shorter again", () => {
        const { view, changes } = record(markdown(long));
        view.dispatch({ changes: { from: 0, insert: "x".repeat(20) } });

        view.dispatch({ changes: { from: 100, to: view.state.doc.length } });
        view.dispatch({ changes: { from: 0, insert: "**kurz** " } });

        expect(changes[changes.length - 1]).toMatchObject({ markdown: null, reason: "too-long" });
        expect(docOf(view).startsWith("**kurz** ")).toBe(true);
        expect(drawn(view.state)).toEqual([]);
    });

    it("is handed on as plain text, character for character", () => {
        const { view, changes } = record(markdown(`Siehe <https://example.com/> &lt;b&gt; ${long}`.slice(0, MAX_TEXT_LENGTH)));
        view.dispatch({ changes: { from: 0, insert: "<https://example.org/> &lt; " } });
        const last = changes[changes.length - 1];
        if (last === undefined) {
            throw new Error("nothing was reported");
        }

        const after = contentAfter(last);
        const again = stateFor("", { content: after });

        expect(after).toEqual({ kind: "plain", text: last.plainText, reason: "too-long" });
        expect(again.field(fieldReading)).toEqual({ kind: "plain", plainText: last.plainText, reason: "too-long" });
        // A new editor has no step that could be undone, and does not promise one.
        expect(again.field(plainField)).toEqual({ reason: "too-long", dropped: false });
        const shortened = again.update({ changes: { from: 40, to: again.doc.length } }).state;
        expect(shortened.field(fieldReading).kind).toBe("plain");
        expect(shortened.doc.toString()).toBe(last.plainText.slice(0, 40));
    });
});

describe("a formatted text whose plain text grows past the limit, the Markdown still short", () => {
    it("becomes the text it showed when a deletion does it", () => {
        // Behind the letter this is a line of text. Without it, it is the address of every "[r]".
        const { view, changes } = record(markdown(`x[r]: https://example.com/${"a".repeat(50)}\n\n${"[r]\n\n".repeat(150)}`));
        const before = projectionOf(view).text;
        expect(before.startsWith("x[r]: ")).toBe(true);

        view.dispatch({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" });

        expect(changes).toEqual([{ markdown: null, plainText: before.slice(1), projection: null, reason: "too-long" }]);
    });
});

describe("a field that loses its formatting for another reason than its length", () => {
    it.each([
        ["it nests too deeply", { projection: null, failure: "unreadable" } as const, "unreadable"],
        ["reading it fails", null, "error"],
    ])("becomes plain text the same way: %s", (_why, answer, reason) => {
        const { view, changes } = record(markdown("Ein **fetter** Satz \\[x\\]"));
        jest.spyOn(plainText, "readMarkdown").mockImplementation(() => {
            if (answer === null) {
                throw new TypeError("a fault in the reading");
            }
            return answer;
        });

        view.dispatch({ changes: { from: view.state.doc.length, insert: " *neu*" }, userEvent: "input.type" });

        expect(changes).toEqual([
            { markdown: null, plainText: "Ein fetter Satz [x] *neu*", projection: null, reason },
        ]);
        jest.restoreAllMocks();
        undo(view);
        expect(docOf(view)).toBe("Ein **fetter** Satz \\[x\\]");
        expect(view.state.field(fieldReading).kind).toBe("formatted");
    });
});

describe("Markdown that cannot be read when it is handed over", () => {
    it("is plain text from the start, and stays that until it is loaded again", () => {
        const { view } = record(markdown(`**b**${"a".repeat(MAX_TEXT_LENGTH)}`));
        expect(view.state.field(plainField)).toEqual({ reason: "too-long", dropped: false });

        view.dispatch({ changes: { from: 5, to: view.state.doc.length }, userEvent: "delete" });

        expect(view.state.field(fieldReading)).toEqual({ kind: "plain", plainText: "**b**", reason: "too-long" });
        undo(view);
        expect(view.state.field(plainField)).toEqual({ reason: "too-long", dropped: false });
    });
});

describe("random texts at the limit", () => {
    /** How often each character occurs. */
    function count(text: string): Map<string, number> {
        const counts = new Map<string, number>();
        for (const character of text) {
            counts.set(character, (counts.get(character) ?? 0) + 1);
        }
        return counts;
    }

    const INSERTS = ["*neu*", "[x](https://example.com/)", "a|b", "<b>", "&lt;", "    \n", "# ", "- ", "\n\n", "\\", "Wort "];

    it(
        "gain no character that was neither in the plain text before nor in what was put in",
        () => {
            const next = seededRandom(20261223);
            let dropped = 0;
            for (let round = 0; round < 150; round++) {
                const part = randomMarkdown(next);
                const fill = MAX_TEXT_LENGTH - part.length - 2 - Math.floor(next() * 30);
                const text = next() < 0.5 ? `${part}\n\n${"Wort ".repeat(fill / 5)}` : `${"Wort ".repeat(fill / 5)}\n\n${part}`;
                const state = stateFor(text);
                const before = state.field(fieldReading);
                if (before.kind !== "formatted") {
                    continue;
                }
                const length = state.doc.length;
                const from = Math.floor(next() * (length + 1));
                const to = next() < 0.5 ? from : Math.min(length, from + Math.floor(next() * 60));
                let insert = "";
                while (insert.length < 40 + (to - from)) {
                    insert += INSERTS[Math.floor(next() * INSERTS.length)] ?? "";
                }

                const after = state.update({ changes: { from, to, insert } }).state;

                const reading = after.field(fieldReading);
                if (reading.kind === "formatted") {
                    continue;
                }
                dropped++;
                const allowed = count(before.plainText + canonicalPlainText(insert));
                const extra = [...count(reading.plainText)].filter(([character, times]) => times > (allowed.get(character) ?? 0));
                expect({ round, text: part, from, to, insert, extra }).toEqual({ round, text: part, from, to, insert, extra: [] });
                expect(reading.plainText).toContain(canonicalPlainText(insert));
                // Nothing goes that was not in the stretch that was replaced.
                expect(reading.plainText.length).toBeGreaterThanOrEqual(before.plainText.length + insert.length - 2 * (to - from) - 40);
                if (from === to) {
                    // At the place it belongs to: what stood in front of the change is in
                    // front of it, and what stood behind it is behind it, but for the
                    // footnotes, which stand at the end whatever is written above them.
                    expect(reading.plainText).toHaveLength(before.plainText.length + insert.length);
                    const at = plainOffsetAt(before.projection, from, "after");
                    expect({ round, text: part, from, insert, plain: reading.plainText }).toEqual({
                        round,
                        text: part,
                        from,
                        insert,
                        plain: before.plainText.slice(0, at) + canonicalPlainText(insert) + before.plainText.slice(at),
                    });
                }
            }
            expect(dropped).toBeGreaterThan(100);
        },
        LOOP_TIMEOUT_MS,
    );

    it(
        "of a column are that text with the change in it, in canonical form",
        () => {
            const next = seededRandom(4711);
            const signs = ["[x]", "*", "|", "<b>", "&lt;", "\r\n    ", "\r\n", "Wort ", "a_b ", "\\", "`c`", "\r\n- ", "\r\n1. ", "~~", "&", "\t"];
            let dropped = 0;
            for (let round = 0; round < 80; round++) {
                let text = "";
                while (text.length < 500) {
                    text += signs[Math.floor(next() * signs.length)] ?? "";
                }
                const content = contentFromColumn(text);
                const room = MAX_TEXT_LENGTH - (content.kind === "markdown" ? content.markdown.length : 0);
                text += `\r\n${"Wort ".repeat((room - 20) / 5)}`;
                const canonical = canonicalPlainText(text);
                const state = stateFor("", { content: contentFromColumn(text) });
                const reading = state.field(fieldReading);
                if (reading.kind !== "formatted") {
                    throw new Error(`round ${round.toString()} does not start with formatting: ${reading.reason}`);
                }
                expect(reading.plainText).toBe(canonical);
                const from = Math.floor(next() * canonical.length);
                const to = Math.min(canonical.length, from + Math.floor(next() * 20));
                let insert = "";
                while (insert.length < 100) {
                    insert += INSERTS[Math.floor(next() * INSERTS.length)] ?? "";
                }

                const start = sourceOffsetAt(reading.projection, from, "after");
                const end = from === to ? start : sourceOffsetAt(reading.projection, to, "before");
                const after = state.update({ changes: { from: start, to: end, insert } }).state.field(fieldReading);

                expect(after.kind).toBe("plain");
                expect(after.plainText).toBe(canonicalPlainText(canonical.slice(0, from) + insert + canonical.slice(to)));
                dropped++;
            }
            expect(dropped).toBe(80);
        },
        LOOP_TIMEOUT_MS,
    );
});
