/** Who may stand in a directory together, and by which names. How a text is read is in `readMentions.test.ts`. */
import {
    MAX_NAME_LENGTH,
    isSameDirectory,
    isSameUser,
    knownBesides,
    knownWith,
    mentionName,
    refusalBeside,
} from "../../src/domain/mentionDirectory";
import type { MentionPerson } from "../../src/domain/mentionTypes";

const person = (name: string, userId: string): MentionPerson => ({ name, userId });

const DANA = person("Dana", "aaaaaaaa-0000-4000-8000-000000000001");
const DANA_WINTER = person("Dana Winter", "aaaaaaaa-0000-4000-8000-000000000002");
const ERIKA = person("Erika Muster", "aaaaaaaa-0000-4000-8000-000000000003");

describe("the name somebody is mentioned by", () => {
    it.each([
        ["Dana Winter", "Dana Winter"],
        ["  Dana Winter ", "Dana Winter"],
        ["Dana <Extern>", "Dana ‹Extern›"],
        ["x".repeat(MAX_NAME_LENGTH), "x".repeat(MAX_NAME_LENGTH)],
    ])("%j is %j", (displayName, expected) => {
        expect(mentionName(displayName)).toBe(expected);
    });

    it.each(["", "   ", "Dana\nWinter", "Dana\r\nWinter", "x".repeat(MAX_NAME_LENGTH + 1)])("%j is none", (displayName) => {
        expect(mentionName(displayName)).toBeNull();
    });
});

describe("whether somebody can stand beside others", () => {
    it("takes somebody new, and somebody who is there", () => {
        expect(refusalBeside(ERIKA, [DANA, DANA_WINTER], 3)).toBeNull();
        expect(refusalBeside(DANA, [DANA, DANA_WINTER], 2)).toBeNull();
        expect(refusalBeside({ ...DANA, userId: DANA.userId.toUpperCase() }, [DANA], 1)).toBeNull();
    });

    it.each(["Dana Winter", "dana winter", "DANA WINTER"])("refuses somebody else by the name %s", (name) => {
        expect(refusalBeside({ ...ERIKA, name }, [DANA_WINTER], 100)).toBe("same-name");
    });

    it("refuses a name that is the same in capitals", () => {
        expect(refusalBeside({ ...ERIKA, name: "Weiss" }, [{ ...DANA, name: "Weiß" }], 100)).toBe("same-name");
    });

    it("refuses one more than there may be, counting each person once", () => {
        expect(refusalBeside(ERIKA, [DANA, DANA_WINTER], 2)).toBe("too-many");
        expect(refusalBeside(ERIKA, [DANA, DANA, { ...DANA, name: "Dana W." }], 2)).toBeNull();
    });
});

describe("who is known after a pick", () => {
    it("adds the person", () => {
        expect(knownWith([DANA], ERIKA)).toEqual([DANA, ERIKA]);
    });

    it("gives a name to the one person who was picked by it", () => {
        const other = { ...ERIKA, name: "dana winter" };
        expect(knownWith([DANA, DANA_WINTER], other)).toEqual([DANA, other]);
    });

    it("keeps the other names of the same person", () => {
        const renamed = { ...DANA_WINTER, name: "Dana Sommer" };
        expect(knownWith([DANA_WINTER], renamed)).toEqual([DANA_WINTER, renamed]);
        expect(knownWith([DANA_WINTER], DANA_WINTER)).toEqual([DANA_WINTER]);
    });
});

describe("who is known besides", () => {
    it("adds those whose names are not taken", () => {
        expect(knownBesides([DANA], [ERIKA, { ...DANA_WINTER, name: "DANA" }])).toEqual([DANA, ERIKA]);
    });

    it("is the same list when there is nobody to add", () => {
        const known = [DANA, ERIKA];
        expect(knownBesides(known, [{ ...DANA }])).toBe(known);
    });
});

describe("whether two directories are the same", () => {
    it("compares names, ids and the order", () => {
        expect(isSameDirectory([], [])).toBe(true);
        expect(isSameDirectory([DANA, ERIKA], [{ ...DANA }, { ...ERIKA }])).toBe(true);
        expect(isSameDirectory([DANA, ERIKA], [ERIKA, DANA])).toBe(false);
        expect(isSameDirectory([DANA], [DANA, ERIKA])).toBe(false);
        expect(isSameDirectory([DANA], [{ ...DANA, name: "Dana W." }])).toBe(false);
        expect(isSameDirectory([DANA], [{ ...DANA, userId: ERIKA.userId }])).toBe(false);
    });
});

it("takes an id for the same however it is written", () => {
    expect(isSameUser(DANA.userId, DANA.userId.toUpperCase())).toBe(true);
    expect(isSameUser(DANA.userId, ERIKA.userId)).toBe(false);
});
