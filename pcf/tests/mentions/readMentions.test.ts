import { headingCapitals, isSameUser, peopleIn, readMentions } from "../../src/domain/mentionDirectory";
import type { MentionDirectory, MentionPerson } from "../../src/domain/mentionTypes";
import { readMarkdown } from "../../src/domain/plainText";
import { escapePlainText } from "../../src/domain/plainTextEscape";

/** Fictional people. */
const dana: MentionPerson = { name: "Dana", userId: "id-dana" };
const danaWinter: MentionPerson = { name: "Dana Winter", userId: "id-dana-winter" };
const erika: MentionPerson = { name: "Erika Muster", userId: "id-erika" };

/** Who is read where, as the text each place covers and the id of the person. */
function read(text: string, known: MentionDirectory): readonly (readonly [string, string])[] {
    return readMentions(text, known).map(({ start, end, person }) => [text.slice(start, end), person.userId]);
}

function plainTextOf(markdown: string): string {
    const { projection } = readMarkdown(markdown);
    if (projection === null) {
        throw new Error(`${JSON.stringify(markdown)} was not read`);
    }
    return projection.text;
}

describe("where a mention begins", () => {
    it.each(["", " ", "\t", "\n", "\u00a0", "(", "[", "{", ">", "\u203a", "*", " **", "(~~"])("reads a name behind %j", (before) => {
        expect(readMentions(`${before}@Dana`, [dana])).toEqual([
            { start: before.length, end: before.length + 5, person: dana },
        ]);
    });

    it.each(["x@Dana", "email@Dana", ".@Dana", "-@Dana", "x_@Dana", "/@Dana", ")@Dana", '"@Dana', "\u2039@Dana", "@@Dana"])(
        "reads nobody in %j",
        (text) => {
            expect(readMentions(text, [dana])).toEqual([]);
        },
    );
});

describe("where a mention ends", () => {
    it.each(["", " ", "\n", "\r\n", "\t", ",", ".", ";", ":", "!", "?", "(", ")", "[", "]", "{", "}", '"', "*", "** ", "_."])(
        "reads a name in front of %j",
        (behind) => {
            expect(read(`@Dana${behind}`, [dana])).toEqual([["@Dana", "id-dana"]]);
        },
    );

    it.each(["s", "2", "_x", "-Winter", "'s", "/", "*x", "@example.com", "\u00fc", "\u203a"])(
        "reads nobody whose name goes on with %j",
        (behind) => {
            expect(readMentions(`@Dana${behind}`, [dana])).toEqual([]);
        },
    );

    it("does not take Erika Musterfrau for Erika Muster", () => {
        expect(readMentions("Hallo @Erika Musterfrau", [erika])).toEqual([]);
    });
});

describe("who is meant", () => {
    it.each([[[dana, danaWinter]], [[danaWinter, dana]]])("is the one with the longer name, in whichever order they are known", (known) => {
        expect(read("@Dana Winter, @Dana und @Dana Winterberg", known)).toEqual([
            ["@Dana Winter", "id-dana-winter"],
            ["@Dana", "id-dana"],
            ["@Dana", "id-dana"],
        ]);
    });

    it("is nobody inside the name of somebody else", () => {
        const office: MentionPerson = { name: "Office", userId: "id-office" };
        const both: MentionPerson = { name: "Dana @Office", userId: "id-both" };

        expect(read("@Dana @Office @Office", [office, both])).toEqual([
            ["@Dana @Office", "id-both"],
            ["@Office", "id-office"],
        ]);
    });

    it("is nobody when nobody is known, and nobody without a name of one line", () => {
        const none: MentionPerson = { name: "", userId: "id-none" };
        const broken: MentionPerson = { name: "Dana\nWinter", userId: "id-broken" };

        expect(readMentions("@Dana", [])).toEqual([]);
        expect(readMentions("@ @\n@Dana\nWinter", [none, broken])).toEqual([]);
    });
});

describe("a name in a level 1 heading", () => {
    it("is read in its capitals, and the person keeps the name they are known by", () => {
        const text = plainTextOf("# Frage an @Dana Winter");

        expect(text).toBe("FRAGE AN @DANA WINTER");
        expect(readMentions(text, [dana, danaWinter])).toEqual([{ start: 9, end: 21, person: danaWinter }]);
    });

    // What one character becomes is not always one character, and not always what
    // the text as a whole would become.
    it.each([
        "Jo Wei\u00df",
        "\u0149gami \u01c6",
        "\ufb01nn \ufb03",
        "\u039f\u03b4\u03c5\u03c3\u03c3\u03b5\u03cd\u03c2",
        "\u0131\u0130i",
        "\u{1f600} \u{10428}",
        "J\u00f6rg Jo\u0308rg",
        "Dana O'Neil-M\u00fcller",
        "a_b *c* [d] e|f",
        "dana@example.com",
        "R\uff06D;",
        "1. Vorsitz",
    ])("is read in every spelling the plain text gives it: %j", (name) => {
        const person: MentionPerson = { name, userId: "id" };

        for (const level of ["#", "##"]) {
            const text = plainTextOf(`${level} An @${escapePlainText(name, "full", false)}: bitte`);
            const places = readMentions(text, [person]);

            expect(places).toHaveLength(1);
            expect(text.slice(places[0]?.end)).toMatch(/^: bitte$/i);
        }
    });

    it("counts only when all of the name has them", () => {
        expect(readMentions("@DANA Winter", [danaWinter])).toEqual([]);
    });

    it("comes behind somebody who is written in capitals everywhere", () => {
        const loud: MentionPerson = { name: "DANA", userId: "id-loud" };

        expect(read("@DANA und @Dana", [dana, loud])).toEqual([
            ["@DANA", "id-loud"],
            ["@Dana", "id-dana"],
        ]);
    });

    it("has the capitals of each character by itself", () => {
        expect(headingCapitals("Wei\u00df")).toBe("WEISS");
        expect(headingCapitals("")).toBe("");
    });
});

describe("the directory of a text", () => {
    it("names each person once, in the order they first stand in the text", () => {
        const text = "@Erika Muster an @Dana, @Erika Muster und @Dana";

        expect(peopleIn(readMentions(text, [dana, danaWinter, erika]))).toEqual([erika, dana]);
    });

    it("names a person with two names once, by the first", () => {
        const renamed: MentionPerson = { name: "Dana Sommer", userId: "ID-DANA" };

        expect(peopleIn(readMentions("@Dana Sommer, @Dana", [dana, renamed]))).toEqual([renamed]);
        expect(isSameUser(dana.userId, renamed.userId)).toBe(true);
        expect(isSameUser(dana.userId, erika.userId)).toBe(false);
    });
});
