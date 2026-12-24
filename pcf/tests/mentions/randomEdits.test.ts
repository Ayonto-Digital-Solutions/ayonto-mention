/**
 * Whatever is done to a text, in whatever order: who is in the directory is who
 * stands in the text, and what was told last is what is so.
 */
import {
    deleteCharBackward,
    deleteCharForward,
    deleteGroupBackward,
    deleteGroupForward,
    redo,
    undo,
    undoDepth,
} from "@codemirror/commands";
import type { Command } from "@codemirror/view";

import { isSameDirectory, peopleIn, readMentions } from "../../src/domain/mentionDirectory";
import type { MentionDirectory } from "../../src/domain/mentionTypes";
import type { UserSuggestion } from "../../src/domain/userSearch";
import { fieldReading } from "../../src/editor/fieldState";
import { mentions } from "../../src/editor/mentions/tracking";
import { press, unmountAll } from "../editor/support";
import { LOOP_TIMEOUT_MS, randomMarkdown, seededRandom } from "../support/randomText";
import { DANA, DANA_WINTER, ERIKA, ERIKA_LONG, Field, OTHER_DANA_WINTER, personOf } from "./support";

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    unmountAll();
    jest.useRealTimers();
});

const USERS: readonly UserSuggestion[] = [
    DANA,
    DANA_WINTER,
    ERIKA,
    ERIKA_LONG,
    OTHER_DANA_WINTER,
    { ...DANA, id: "55555555-5555-4555-8555-555555555555", name: "Weiß [IT] *neu*" },
];

/** What is typed and pasted: words, markup, names, and what may stand around them. */
const PIECES = ["a", " ", " ", "\n", "**", "*", "~~", "==", "`", "(", ")", ".", "@", "\\", "[", "](", "# ", "- ", "> ", "|"];
const NAMES = USERS.map(({ name }) => `@${name}`);

const DELETIONS: readonly Command[] = [deleteCharBackward, deleteCharForward, deleteGroupBackward, deleteGroupForward];

const RUNS = 60;
const STEPS = 40;

describe.each([
    ["with formatting", true],
    ["without formatting", false],
] as const)("a field %s", (_name, formatting) => {
    it(
        "keeps the directory in step with the text",
        async () => {
            for (let seed = 1; seed <= RUNS; seed++) {
                const next = seededRandom(seed);
                const below = (limit: number): number => Math.floor(next() * limit);
                const oneOf = <T>(items: readonly T[]): T => items[below(items.length)] as T;

                const known = [personOf(DANA), personOf(ERIKA)];
                const start = seed % 3 === 0 ? `${randomMarkdown(next)}\n\n@Dana` : "Hallo @Dana und **@Erika Muster**";
                const field = new Field(start, { formatting, people: known });
                let told: MentionDirectory = field.view.state.field(mentions).directory;
                const done: string[] = [];
                /** What the field held last at each depth of its history: where a step back or forth leads to. */
                const held = new Map<number, { readonly doc: string; readonly directory: MentionDirectory }>();
                const hold = (): void => {
                    held.set(undoDepth(field.view.state), {
                        doc: field.doc,
                        directory: field.view.state.field(mentions).directory,
                    });
                };
                hold();

                for (let step = 0; step < STEPS; step++) {
                    const { view } = field;
                    const kind = below(8);
                    done.push(kind.toString());
                    const before = field.changes.length;
                    const meant = view.state.field(mentions).directory;
                    if (kind === 0) {
                        field.caret(below(view.state.doc.length + 1));
                    } else if (kind <= 2) {
                        field.type(oneOf(PIECES));
                    } else if (kind === 3) {
                        view.dispatch(view.state.replaceSelection(oneOf(NAMES)), { userEvent: "input.paste" });
                    } else if (kind === 4) {
                        const from = below(view.state.doc.length + 1);
                        field.select(from, Math.min(view.state.doc.length, from + below(12)));
                        press(view, "Backspace");
                    } else if (kind === 5) {
                        oneOf(DELETIONS)(view);
                    } else if (kind === 6) {
                        (next() < 0.6 ? undo : redo)(view);
                    } else {
                        const user = oneOf(USERS);
                        field.type(` @${user.name.slice(0, 2)}`);
                        hold();
                        await field.pause();
                        if (field.search.asked.length > field.answered) {
                            await field.search.answer([user]);
                            field.answered = field.search.asked.length;
                        }
                        press(view, "Enter");
                    }

                    const where = `seed ${seed.toString()}, steps ${done.join(" ")}`;
                    const { state } = view;
                    const value = state.field(mentions);
                    const { plainText } = state.field(fieldReading);

                    // The one rule, asked about the text itself, names the same people.
                    const places = readMentions(plainText, value.known);
                    if (!isSameDirectory(value.directory, peopleIn(places))) {
                        throw new Error(`the directory is not that of the text: ${where}`);
                    }
                    // What was told last is what is so.
                    for (const change of field.changes.slice(before)) {
                        told = change.directory;
                    }
                    if (!isSameDirectory(told, value.directory)) {
                        throw new Error(`the directory was not told: ${where}`);
                    }
                    // A name means whom it meant, until somebody else of that name is picked.
                    const { picked = null } = field.changes.slice(before).find((change) => change.picked !== null) ?? {};
                    if (kind === 6) {
                        const then = held.get(undoDepth(state));
                        if (then?.doc !== field.doc || !isSameDirectory(then.directory, value.directory)) {
                            throw new Error(`a step in the history leads elsewhere: ${where}`);
                        }
                    } else {
                        for (const { name, userId } of value.directory) {
                            const earlier = name === picked?.name ? picked : meant.find((person) => person.name === name);
                            if (earlier !== undefined && earlier.userId !== userId) {
                                throw new Error(`a name means somebody else: ${where}`);
                            }
                        }
                    }
                    hold();
                    // No name means two people.
                    const names = value.directory.map(({ name }) => name);
                    if (new Set(names).size !== names.length) {
                        throw new Error(`one name for two people: ${where}`);
                    }
                    // What is shown as a mention says the name of that person.
                    let end = -1;
                    for (const span of value.spans) {
                        const inOrder = span.from >= end && span.from <= span.at && span.at < span.to;
                        if (!inOrder || state.doc.sliceString(span.at, span.at + 1) !== "@") {
                            throw new Error(`a mention is shown where none is: ${where}`);
                        }
                        end = span.to;
                    }
                }
                unmountAll();
            }
        },
        LOOP_TIMEOUT_MS,
    );

    it(
        "leaves no mention half deleted",
        () => {
            for (let seed = 1; seed <= RUNS * 3; seed++) {
                const next = seededRandom(seed);
                const below = (limit: number): number => Math.floor(next() * limit);
                const oneOf = <T>(items: readonly T[]): T => items[below(items.length)] as T;
                const text = oneOf([
                    "Hallo @Dana Winter und mehr",
                    "**@Dana Winter**",
                    "(@Erika Muster) @Dana",
                    "a **b @Dana c** d",
                ]);
                const field = new Field(text, { formatting, people: USERS.slice(0, 3).map(personOf) });
                const written = field.view.state
                    .field(mentions)
                    .spans.map(({ from, to }) => field.view.state.doc.sliceString(from, to));
                field.caret(below(text.length + 1));
                oneOf(DELETIONS)(field.view);

                // Every name is there as it was, or not at all.
                const rest = written.reduce((left, name) => left.replace(name, ""), field.doc);
                if (/@|Dana|Winter|Erika|Muster/.test(rest) && written.length > 0) {
                    throw new Error(`a part of a name is left: seed ${seed.toString()}, ${field.doc}`);
                }
                unmountAll();
            }
        },
        LOOP_TIMEOUT_MS,
    );
});
