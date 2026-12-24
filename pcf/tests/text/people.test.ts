import { PickedPeople, directoryOf, isIn, knownFrom, usablePeople } from "../../src/textfield/people";
import { DANA, KIM } from "./support/harness";

/** Whom a text mentions, and the turn of whoever was picked, without a field around it. */

const NOBODY = "77777777-7777-4777-8777-777777777777";

describe("whom a text mentions", () => {
    it("is everybody known whose name stands in it as a mention, each once, in its order", () => {
        const known = [DANA, KIM];

        expect(directoryOf(`@${KIM.name}, @${DANA.name} und @${KIM.name}`, known)).toEqual([KIM, DANA]);
        expect(directoryOf(`${KIM.name} a@${DANA.name}`, known)).toEqual([]);
        expect(directoryOf("", known)).toEqual([]);
    });
});

describe("whom two sides know", () => {
    it("is one person for a name, the one of the first side, also with other capitals", () => {
        const other = { name: DANA.name.toUpperCase(), userId: NOBODY };

        expect(knownFrom([DANA], [other, KIM])).toEqual([DANA, KIM]);
        expect(knownFrom([other], [DANA, KIM])).toEqual([other, KIM]);
    });

    it("may know one person by two names, and lists each name once", () => {
        const married = { ...DANA, name: "Dana Sommer" };

        expect(knownFrom([DANA], [DANA, married])).toEqual([DANA, married]);
    });

    it("keeps two people whose names differ in more than large and small letters: neither falls out of the text", () => {
        const sharp = { ...DANA, name: "Dana Weiß" };
        const double = { name: "Dana Weiss", userId: NOBODY };

        expect(directoryOf("@Dana Weiss und @Dana Weiß", knownFrom([sharp], [double]))).toEqual([double, sharp]);
    });

    it("never makes a directory with one name for two people", () => {
        const known = knownFrom([DANA], [{ name: "DANA WINTER", userId: NOBODY }]);

        expect(directoryOf("@Dana Winter @DANA WINTER", known)).toEqual([DANA]);
    });
});

describe("people as the picker reports them", () => {
    it("get the form they are stored in", () => {
        expect(usablePeople([{ name: DANA.name, userId: `{${DANA.userId.toUpperCase()}}` }])).toEqual([DANA]);
    });

    it.each([
        ["without a name", { ...DANA, name: "" }],
        ["with a name that is too long", { ...DANA, name: "x".repeat(201) }],
        ["with an id that is none", { ...DANA, userId: "dana" }],
        ["without an id", { ...DANA, userId: "" }],
    ])("are left out %s", (_what, person) => {
        expect(usablePeople([person, KIM])).toEqual([KIM]);
    });

    it("may have the longest name there is", () => {
        expect(usablePeople([{ ...DANA, name: "x".repeat(200) }])).toHaveLength(1);
    });
});

describe("the turn of whoever was picked", () => {
    it("comes when the time of grace is over, and at once when the form is saved or the field left", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        picked.add(KIM, 200);

        expect(picked.nextDue).toBe(100);
        expect(picked.turn("graceOver", 99)).toEqual([]);
        expect(picked.turn("graceOver", 100).map((pick) => pick.person)).toEqual([DANA]);
        expect(picked.nextDue).toBe(200);
        expect(picked.turn("now", 101).map((pick) => pick.person)).toEqual([DANA, KIM]);
        expect(picked.nextDue).toBeNull();
    });

    it("comes with the first save of a new record only for whoever is in the text that was saved, however long they waited", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        picked.add(KIM, 100);
        picked.turn("graceOver", 100);

        expect(picked.turn("firstSave", 200, [KIM]).map((pick) => pick.person)).toEqual([KIM]);
        expect(picked.turn("firstSave", 200, [])).toEqual([]);
        // The next occasion is theirs. Where nobody knows what was saved, the first one was.
        expect(picked.turn("now", 200, []).map((pick) => pick.person)).toEqual([DANA, KIM]);
        expect(picked.turn("firstSave", 200).map((pick) => pick.person)).toEqual([DANA, KIM]);
    });

    it("never comes for those who were refused together, but for whoever is picked after that", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        picked.add(KIM, 100);
        picked.refuseAll("SOMETHING", [DANA]);

        expect(picked.off).toBe(false);
        expect(picked.notTold).toEqual([{ person: DANA, code: "SOMETHING" }]);
        expect(picked.turn("now", 1000)).toEqual([]);

        picked.add(DANA, 2000);
        expect(picked.notTold).toEqual([]);
        expect(picked.turn("graceOver", 2000)).toHaveLength(1);
    });

    it("does not come for those who are held, before they are released or the field is left for good", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        picked.hold();
        // Nobody waits for the time to be over, and a save still has to be found out.
        expect(picked.nextDue).toBeNull();
        expect(picked.isPending([DANA])).toBe(true);
        picked.add(KIM, 200);

        expect(picked.turn("graceOver", 300).map((pick) => pick.person)).toEqual([KIM]);
        expect(picked.turn("now", 300).map((pick) => pick.person)).toEqual([KIM]);
        expect(picked.lastTurn([DANA]).map((pick) => pick.person)).toEqual([DANA]);

        picked.release();
        expect(picked.turn("now", 300).map((pick) => pick.person)).toEqual([DANA, KIM]);
    });

    it("comes in their time again for whoever is picked anew while they are held", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        picked.hold();
        picked.add(DANA, 200);

        expect(picked.nextDue).toBe(200);
        expect(picked.turn("graceOver", 200)).toHaveLength(1);
    });

    it("is over once they were registered, and a second occasion at the same moment finds that out", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        const [first] = picked.turn("now", 0);
        const [second] = picked.turn("now", 0);
        if (first === undefined || second === undefined) {
            throw new Error("nobody's turn");
        }

        expect(picked.isDue(first)).toBe(true);
        picked.send(first);
        expect(picked.isDue(second)).toBe(false);
        picked.done(first);
        expect(picked.isDue(second)).toBe(false);
        expect(picked.isPending([DANA])).toBe(false);
    });

    it("is not lost when they are picked again while their registration is under way", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        const [first] = picked.turn("now", 0);
        if (first === undefined) {
            throw new Error("nobody's turn");
        }
        picked.send(first);
        picked.add(DANA, 500);
        picked.done(first);

        expect(picked.nextDue).toBe(500);
        expect(picked.turn("graceOver", 500)).toHaveLength(1);
    });

    it("comes once more, not twice, when a registration failed and they were picked again meanwhile", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        const [first] = picked.turn("now", 0);
        if (first === undefined) {
            throw new Error("nobody's turn");
        }
        picked.send(first);
        picked.add(DANA, 500);
        picked.again(first, null);

        expect(picked.turn("now", 200)).toHaveLength(1);
    });

    it("waits where the plug-in said later, and is not forgotten by that", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        const [first] = picked.turn("now", 0);
        if (first === undefined) {
            throw new Error("nobody's turn");
        }
        picked.send(first);
        picked.again(first, 1000);

        expect(picked.turn("now", 999)).toEqual([]);
        expect(picked.isPending([DANA])).toBe(true);
        expect(picked.turn("now", 1000)).toHaveLength(1);
    });

    it("never comes once nobody can be mentioned, and those who waited are named with the code", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 100);
        picked.add(KIM, 100);

        picked.turnOff("MENTIONS_DISABLED", [DANA]);
        picked.add(KIM, 200);

        expect(picked.off).toBe(true);
        // Kim does not stand in the text: there is nothing to say about them.
        expect(picked.notTold).toEqual([{ person: DANA, code: "MENTIONS_DISABLED" }]);
        expect(picked.turn("now", 1000)).toEqual([]);
    });

    it("says nothing about somebody without a code, and forgets whoever does not stand in the text", () => {
        const picked = new PickedPeople();
        picked.add(DANA, 0);
        const [first] = picked.turn("now", 0);
        if (first === undefined) {
            throw new Error("nobody's turn");
        }
        picked.refuse(first, null, [DANA]);
        expect(picked.notTold).toEqual([]);

        picked.add(DANA, 0);
        const [second] = picked.turn("now", 0);
        if (second === undefined) {
            throw new Error("nobody's turn");
        }
        picked.refuse(second, "RECIPIENT_INVALID", [DANA]);
        expect(picked.keepOnly([DANA])).toBe(false);
        expect(picked.keepOnly([KIM])).toBe(true);
        expect(picked.notTold).toEqual([]);
    });

    it("is somebody's by their id, whatever its letters", () => {
        expect(isIn([DANA], { name: "x", userId: DANA.userId.toUpperCase() })).toBe(true);
        expect(isIn([DANA], KIM)).toBe(false);
    });
});
