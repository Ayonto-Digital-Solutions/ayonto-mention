import {
    MAX_QUERY_LENGTH,
    endsMention,
    findMentionTrigger,
    opensMention,
    readsAsMentionSpan,
    withFollowingSpace,
} from "../src/domain/mentionText";

describe("where a mention may open", () => {
    // A ">" stands in a text that was written before 2.0. In the plain text of 2.0 it is a "\u203a".
    it.each([" ", "\t", "\n", "\u00a0", "(", "[", "{", ">", "\u203a"])("is behind %j", (before) => {
        expect(opensMention(`a${before}@Dana`, 2)).toBe(true);
    });

    it.each(["a", "1", ".", ",", "-", "_", ")", "*", "@", '"'])("is not behind %j", (before) => {
        expect(opensMention(`a${before}@Dana`, 2)).toBe(false);
    });

    it.each(["*", "**", "***", "_", "__", "~~", "==", "**_", "~~**"])("looks past %j in front of it", (signs) => {
        expect(opensMention(`${signs}@Dana`, signs.length)).toBe(true);
        expect(opensMention(`a (${signs}@Dana`, signs.length + 3)).toBe(true);
        expect(opensMention(`a${signs}@Dana`, signs.length + 1)).toBe(false);
        expect(opensMention(`a.${signs}@Dana`, signs.length + 2)).toBe(false);
    });

    it("does not look past a long row of signs", () => {
        expect(opensMention(`${"*".repeat(8)}@Dana`, 8)).toBe(true);
        expect(opensMention(`${"*".repeat(9)}@Dana`, 9)).toBe(false);
        expect(opensMention(`${"_".repeat(100_000)}@Dana`, 100_000)).toBe(false);
    });

    it("is at the start of the text, and nowhere without an @", () => {
        expect(opensMention("@Dana", 0)).toBe(true);
        expect(opensMention("Dana", 0)).toBe(false);
        expect(opensMention("", 0)).toBe(false);
    });
});

describe("where a mention may end", () => {
    it.each(["", " ", ",", "*", "**", "**, bitte", "_ ", "==.", "~~)", "******** "])("is in front of %j", (behind) => {
        expect(endsMention(`@Dana${behind}`, 5)).toBe(true);
    });

    it.each(["x", "-Winter", "'s", "*x", "_w", "**Winter**", "********* "])("is not in front of %j", (behind) => {
        expect(endsMention(`@Dana${behind}`, 5)).toBe(false);
    });
});

describe("findMentionTrigger, told where a mention may open", () => {
    it("asks about the one @ in front of the caret, and takes the word for it", () => {
        const asked: number[] = [];
        const opens = (answer: boolean) => (_text: string, at: number) => {
            asked.push(at);
            return answer;
        };

        // The code around it would keep it from opening, were the text itself asked.
        expect(findMentionTrigger("@a.`@Dana", 9)).toBeNull();
        expect(findMentionTrigger("@a.``@Dana", 10, opens(true))).toEqual({ start: 5, end: 10, query: "Dana" });
        expect(findMentionTrigger("@a @Dana", 8, opens(false))).toBeNull();
        expect(asked).toEqual([5, 3]);
    });
});

describe("findMentionTrigger", () => {
    it("finds a trigger at the start of the text", () => {
        expect(findMentionTrigger("@Ale", 4)).toEqual({ start: 0, end: 4, query: "Ale" });
    });

    it("finds a trigger that follows whitespace", () => {
        expect(findMentionTrigger("hi @Ale", 7)).toEqual({ start: 3, end: 7, query: "Ale" });
    });

    it("allows one space inside the query, because user names contain one", () => {
        expect(findMentionTrigger("cc @Alex Riv", 12)).toEqual({
            start: 3,
            end: 12,
            query: "Alex Riv",
        });
    });

    it("stops at a second space, so the query cannot swallow the sentence", () => {
        expect(findMentionTrigger("cc @Alex and please look", 24)).toBeNull();
    });

    it("closes on a trailing space, so a finished mention stops searching", () => {
        expect(findMentionTrigger("cc @Alex Rivera ", 16)).toBeNull();
    });

    it("ignores an @ that is glued to a word, so e-mail addresses do not trigger it", () => {
        expect(findMentionTrigger("mail alex@example", 17)).toBeNull();
    });

    it("does not look across a line break", () => {
        expect(findMentionTrigger("@Ale\nmore", 9)).toBeNull();
    });

    it("gives up once the query grows past the maximum length", () => {
        const text = `@${"x".repeat(MAX_QUERY_LENGTH + 5)}`;
        expect(findMentionTrigger(text, text.length)).toBeNull();
    });

    it("returns null when there is no @ at all", () => {
        expect(findMentionTrigger("plain text", 10)).toBeNull();
    });

    it("uses the @ closest to the caret", () => {
        expect(findMentionTrigger("@Da @Al", 7)).toEqual({ start: 4, end: 7, query: "Al" });
    });

    it("returns null for a caret outside the text", () => {
        expect(findMentionTrigger("@Ale", 99)).toBeNull();
    });
});

/**
 * The cases are those of `MentionSpansTests.cs`: the server holds the payload of
 * 1.x to a copy of this rule, and the two have to stay one.
 */
describe("a position a stored payload names", () => {
    const reads = (text: string, start: number, length: number): boolean =>
        readsAsMentionSpan(text, { start, end: start + length });

    it.each([
        ["at the start of the text", "@Alex Rivera said so", 0],
        ["behind white space", "ask @Alex Rivera", 4],
        ["behind an opening bracket", "(@Alex Rivera)", 1],
        ["in front of a comma", "@Alex Rivera, please", 0],
        ["in front of a full stop", "@Alex Rivera.", 0],
        ["behind a no-break space", "ask\u00a0@Alex Rivera", 4],
        ["in front of a no-break space", "@Alex Rivera\u00a0now", 0],
    ])("reads as a mention %s", (_where, text, start) => {
        expect(reads(text, start, 12)).toBe(true);
    });

    it.each([
        ["at the @ of an e-mail address", "alex@example.com", 4, 12],
        ["behind a hyphen", "ask-@Alex Rivera", 4, 12],
        ["when it stops inside a longer name", "@Alex RiveraX", 0, 12],
        ["across a line break", "@Alex\nRivera", 0, 12],
        ["when it does not begin at the @", "ask @Alex Rivera", 5, 11],
        ["without a character of a name", "@ hello", 0, 1],
        ["without any length", "@ hello", 0, 0],
        ["past the end of the text", "@Alex", 0, 12],
        ["in front of the text", "@Alex", -1, 3],
        ["backwards", "@Alex", 0, -3],
    ])("reads as none %s", (_where, text, start, length) => {
        expect(reads(text, start, length)).toBe(false);
    });
});

describe("the space that goes with a name", () => {
    it("is the one behind it, where there is one on either side", () => {
        expect(withFollowingSpace("Hallo @Dana und", { start: 6, end: 11 })).toEqual({ start: 6, end: 12 });
    });

    it.each([
        ["at the start of the text", "@Dana und", 0],
        ["behind a line break", "a\n@Dana und", 2],
        ["in front of a comma", "Hallo @Dana, und", 6],
        ["at the end of the text", "Hallo @Dana", 6],
    ])("is none %s", (_where, text, start) => {
        const span = { start, end: start + 5 };
        expect(withFollowingSpace(text, span)).toEqual(span);
    });
});
