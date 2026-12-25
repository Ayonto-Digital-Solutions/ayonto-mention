/**
 * People are offered exactly where a name is found again: whatever formatting
 * there is, and wherever the caret stands in it, somebody picked there is
 * mentioned there.
 */
import { readMentions } from "../../src/domain/mentionDirectory";
import type { UserSuggestion } from "../../src/domain/userSearch";
import { fieldReading } from "../../src/editor/fieldState";
import { mentions } from "../../src/editor/mentions/tracking";
import { press, unmountAll } from "../editor/support";
import { LOOP_TIMEOUT_MS, randomMarkdown, seededRandom } from "../support/randomText";
import { DANA, DANA_WINTER, Field, personOf } from "./support";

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
    { ...DANA, name: "Dana (Einkauf)" },
    { ...DANA, name: "Dana *Weiß* [IT]" },
    { ...DANA, name: "Dana_W_" },
];

const SIGNS = ["*", "_", "**", "__", "***", "~~", "==", "`", "[", "]", "(", ")", "|", "\\", ">", "# ", "- "];
const WORDS = ["a", "b c", " ", " ", ",", ".", "\n", "x"];

/** A short line in which signs stand close together, closed or not. */
function randomSigns(next: () => number): string {
    const oneOf = (items: readonly string[]): string => items[Math.floor(next() * items.length)] ?? "";
    let text = "";
    if (next() < 0.7) {
        // Signs that belong together, around a place to stand in.
        const [outer, inner] = [oneOf(SIGNS.slice(0, 7)), next() < 0.5 ? oneOf(SIGNS.slice(0, 7)) : ""];
        const [before, after] = [oneOf(["", "a ", "(", "x"]), oneOf(["", " b", ")", "x", ", c"])];
        const [head, tail] = [oneOf(["", "a ", " "]), oneOf(["", " b", " ", ".", "b"])];
        text = `${before}${outer}${inner}${head}¦${tail}${inner}${outer}${after}`;
    }
    for (let count = Math.floor(next() * 4); count > 0; count--) {
        text += next() < 0.6 ? oneOf(SIGNS) : oneOf(WORDS);
    }
    return text;
}

it(
    "mentions whoever is picked, wherever people are offered",
    async () => {
        const seen = { offered: 0, moved: 0 };
        for (let seed = 1; seed <= 1500; seed++) {
            const next = seededRandom(seed);
            const drafted = seed % 4 === 0 ? randomMarkdown(next) : randomSigns(next);
            const stroke = drafted.indexOf("¦");
            const text = drafted.replace("¦", "");
            const caret = stroke === -1 ? Math.floor(next() * (text.length + 1)) : stroke;
            const user = USERS[Math.floor(next() * USERS.length)] ?? DANA;
            const field = new Field(text, {});
            field.caret(Math.min(caret, field.view.state.doc.length));
            field.type("@Da");
            // Typing puts signs right that lose their hold, so the place is asked for behind it.
            const at = field.head - "@Da".length;
            await field.pause();
            if (field.search.asked.length > 0) {
                const typed = field.doc;
                const where = `seed ${seed.toString()}: ${JSON.stringify(typed)}, ${user.name}`;
                seen.offered++;
                await field.search.answer([user]);
                press(field.view, "Enter");
                if (field.status !== null) {
                    throw new Error(`refused with "${field.status}", ${where}`);
                }

                const { state } = field.view;
                const { plainText } = state.field(fieldReading);
                const said = JSON.stringify(field.doc);
                if (readMentions(plainText, [personOf(user)]).length !== 1) {
                    throw new Error(`nobody is mentioned in ${said}, ${where}`);
                }
                const span = state.field(mentions).spans[0];
                if (span?.at !== at) {
                    throw new Error(`somebody is mentioned elsewhere in ${said}, ${where}`);
                }
                // One space behind it, and the caret behind that.
                if (state.doc.sliceString(field.head - 1, field.head) !== " " || field.head <= span.to) {
                    throw new Error(`the caret is not behind the name in ${said}, ${where}`);
                }
                seen.moved += field.head > span.to + 1 ? 1 : 0;
                if (field.changes.length !== 1 || field.changes[0]?.picked?.name !== user.name) {
                    throw new Error(`the pick was not told, ${where}`);
                }
            }
            unmountAll();
        }
        // Enough of both kinds, or the loop above proves nothing.
        expect(seen.offered).toBeGreaterThan(400);
        expect(seen.moved).toBeGreaterThan(100);
    },
    LOOP_TIMEOUT_MS,
);
