/** The picker against `testvectors/mention-text.json`, which the server's side reads as well. */
import * as fs from "node:fs";
import * as path from "node:path";

import { peopleIn, readMentions } from "../../src/domain/mentionDirectory";
import type { MentionDirectory, MentionPerson, MentionRefusal } from "../../src/domain/mentionTypes";
import { readMarkdown } from "../../src/domain/plainText";
import { plainContent } from "../../src/editor/content";
import { opensPickerAt } from "../../src/editor/mentions/trigger";
import { press, stateFor, unmountAll } from "../editor/support";
import { Field, STRINGS } from "./support";

interface OpensCase {
    readonly name: string;
    readonly rule: "opens";
    readonly text: string;
    readonly at: number;
    readonly formatting: boolean;
    readonly expected: { readonly opens: boolean };
}

interface ReadsCase {
    readonly name: string;
    readonly rule: "reads";
    readonly markdown?: string;
    readonly plainText: string;
    readonly directory: MentionDirectory;
    readonly expected: {
        readonly mentions: readonly { readonly start: number; readonly end: number; readonly userId: string }[];
        readonly directory: readonly string[];
    };
}

interface PicksCase {
    readonly name: string;
    readonly rule: "picks";
    readonly text: string;
    readonly caret: number;
    readonly directory: MentionDirectory;
    readonly person: MentionPerson;
    readonly expected:
        | { readonly text: string; readonly caret: number; readonly directory: readonly string[] }
        | { readonly refused: MentionRefusal };
}

type MentionCase = OpensCase | ReadsCase | PicksCase;

const FILE = path.join(__dirname, "..", "..", "..", "testvectors", "mention-text.json");
const { cases } = JSON.parse(fs.readFileSync(FILE, "utf8")) as { readonly cases: readonly MentionCase[] };

/** The cases of one rule, by name. Jest refuses a table without any, so an emptied file fails. */
function of<R extends MentionCase["rule"]>(rule: R): (readonly [string, Extract<MentionCase, { rule: R }>])[] {
    return cases
        .filter((vector): vector is Extract<MentionCase, { rule: R }> => vector.rule === rule)
        .map((vector) => [vector.name, vector] as const);
}

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

it("knows every rule of the file", () => {
    expect(new Set(cases.map(({ rule }) => rule))).toEqual(new Set(["opens", "reads", "picks"]));
});

describe("where an @ opens the picker", () => {
    it.each(of("opens"))("%s", (_name, { text, at, formatting, expected }) => {
        const state = stateFor(text, formatting ? {} : { formatting, content: plainContent(text, "unformatted") });
        expect(opensPickerAt(state, at)).toBe(expected.opens);
    });
});

describe("who is mentioned", () => {
    it.each(of("reads"))("%s", (_name, { markdown, plainText, directory, expected }) => {
        if (markdown !== undefined) {
            expect(readMarkdown(markdown).projection?.text).toBe(plainText);
        }
        const places = readMentions(plainText, directory);
        expect(places.map(({ start, end, person }) => ({ start, end, userId: person.userId }))).toEqual(
            expected.mentions,
        );
        expect(peopleIn(places).map(({ userId }) => userId)).toEqual(expected.directory);
    });
});

describe("what a pick writes", () => {
    it.each(of("picks"))("%s", async (_name, { text, caret, directory, person, expected }) => {
        jest.useFakeTimers();
        // The last character is typed, so that somebody is asked for.
        const field = new Field(text.slice(0, caret - 1) + text.slice(caret), { formatting: false, people: directory });
        field.caret(caret - 1);
        await field.ask(text.slice(caret - 1, caret), [{ id: person.userId, name: person.name }]);
        press(field.view, "Enter");

        if ("refused" in expected) {
            expect(field.doc).toBe(text);
            expect(field.status).toBe(STRINGS.refusals[expected.refused]);
        } else {
            expect(field.doc).toBe(expected.text);
            expect(field.head).toBe(expected.caret);
            expect(field.changes.at(-1)?.directory.map(({ userId }) => userId)).toEqual(expected.directory);
            expect(field.changes.at(-1)?.picked).toEqual(person);
        }
    });
});
