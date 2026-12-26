/**
 * How often the text is read for one change. Reading takes time that grows
 * with the text, so a change that has it read once for every sign in it holds
 * the page up: with a long text of links or signs for as long as minutes. What
 * is counted is how often, and not how long, which depends on the computer.
 * Every case has a text of its own, as one that was read before is kept.
 */
import type { EditorView } from "@codemirror/view";

import { markdownLanguage } from "../../../src/editor/language";
import { docOf, settle, unmountAll } from "../support";
import { act, fieldAt } from "./keys";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
    unmountAll();
});

/** Text that comes in one piece, as from an input method or by dictation. */
function inOnePiece(view: EditorView, text: string): void {
    view.dispatch(view.state.replaceSelection(text), { userEvent: "input.type" });
    settle(view);
}

type Case = readonly [what: string, before: (many: number) => string, change: (view: EditorView, many: number) => void];

const CASES: readonly Case[] = [
    [
        "an address in front of links, which would take all of them",
        (many) => `Text ‖${"[a](b)".repeat(many)}`,
        (view) => {
            inOnePiece(view, "https://example.com/");
        },
    ],
    [
        "signs in one line, typed in one piece",
        () => "Text ‖",
        (view, many) => {
            inOnePiece(view, "&amp; ".repeat(many));
        },
    ],
    [
        "signs in many lines, typed in one piece",
        () => "‖",
        (view, many) => {
            inOnePiece(view, "# a #\n".repeat(many));
        },
    ],
    [
        "signs that are pasted",
        () => "Text ‖",
        (view, many) => {
            act(view, `§${"&lt; ".repeat(many)}`);
        },
    ],
];

test.each(CASES)("does not grow with the text: %s", (_what, before, change) => {
    const [few, more] = [20, 80].map((many) => {
        const view = fieldAt(before(many));
        const was = docOf(view);
        const parse = jest.spyOn(markdownLanguage.parser, "parse");
        change(view, many);
        const readings = parse.mock.calls.length;
        parse.mockRestore();
        expect(docOf(view)).not.toBe(was);
        return readings;
    });

    expect(few).toBeGreaterThan(0);
    expect(more).toBeLessThanOrEqual(few ?? 0);
});
