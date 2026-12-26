import { NewRecordTexts } from "../../src/textfield/newRecord";

/** What became of a new record once there is an id: told by the texts alone, without a form or a field around it. */

const TYPED = "Bitte den Vorgang prüfen";

/** A record the user began with a text, or with what the form puts into every new one. */
function begun(typed: readonly string[] = [TYPED], openedWith = ""): NewRecordTexts {
    const texts = new NewRecordTexts(openedWith);
    typed.forEach((text) => {
        texts.typed(text, false);
    });
    return texts;
}

describe("a form that still shows what was typed", () => {
    it.each([
        ["the newest text", TYPED],
        ["an earlier one, because the user typed on", "Bitte den"],
        ["the text with the line ends and the space of the column", `${TYPED}  \r\n`],
    ])("saved the record with %s", (_what, columnText) => {
        expect(begun(["Bitte den", TYPED]).judge(columnText)).toBe("saved");
    });

    it("is taken for saved where the column cannot be read", () => {
        expect(begun().judge(null)).toBe("saved");
        expect(begun([]).judge(null)).toBe("saved");
    });

    it("saved it with a text the user typed when there was an id already", () => {
        const texts = begun();
        texts.typed(`${TYPED} bald`, true);

        expect(texts.judge(`${TYPED} bald`)).toBe("saved");
        expect(texts.judge(TYPED)).toBe("saved");
    });

    it.each([
        ["something changed", `${TYPED} (Vorgang 7)`],
        ["that has nothing to do with it", "Etwas ganz anderes"],
        ["that is empty, as any record can be", ""],
    ])("proves nothing where the column holds a text %s", (_what, columnText) => {
        expect(begun().judge(columnText)).toBe("unproven");
        expect(begun().isElsewhere).toBe(false);
    });

    it("can have saved it empty where the user took everything out again, as any other record can be", () => {
        expect(begun([TYPED, ""]).judge("")).toBe("common");
    });

    it("can have saved what every new one begins with", () => {
        const template = "Anlass:";

        expect(begun([template], template).judge(template)).toBe("common");
        expect(begun([`${template} offen`], template).judge(template)).toBe("unproven");
    });

    it.each([
        ["another text", `${TYPED} (Vorgang 7)`],
        ["an empty one", ""],
    ])("goes on with a record of its own once the user types on, where the column holds %s", (_what, columnText) => {
        const texts = begun();
        texts.typed(`${TYPED} bald`, true);

        expect(texts.judge(columnText)).toBe("typedOn");
    });

    it("knows a text that came into the new record from outside for one of its own", () => {
        const texts = begun();
        texts.given("Von einer Regel", false);

        expect(texts.judge("Von einer Regel")).toBe("saved");
        expect(texts.judge(TYPED)).toBe("saved");
    });

    it("can go anywhere with a record the user did not touch", () => {
        const texts = begun([]);
        expect(texts.judge("Etwas ganz anderes")).toBe("saved");

        texts.given("Etwas ganz anderes", true);
        expect(texts.judge("Etwas ganz anderes")).toBe("another");
    });
});

describe("a form that shows another text as soon as there is an id", () => {
    function shown(text: string, texts = begun()): NewRecordTexts {
        texts.given(text, true);
        expect(texts.isElsewhere).toBe(true);
        return texts;
    }

    it("saved the record where the column holds what was typed", () => {
        expect(shown("Etwas ganz anderes").judge(TYPED)).toBe("saved");
    });

    it("shows no other one where that is an earlier text of the user", () => {
        const texts = begun(["Bitte den", TYPED]);
        texts.given("Bitte den", true);

        expect(texts.isElsewhere).toBe(false);
        expect(texts.judge("Etwas ganz anderes")).toBe("unproven");
    });

    it.each([
        ["Etwas ganz anderes", "another"],
        [`${TYPED} (Vorgang 7)`, "similar"],
        ["", "unproven"],
    ])("is judged by that text where the column cannot be read: %j", (text, became) => {
        const texts = shown(text);
        expect(texts.judge(null)).toBe(became);

        // What the user makes of it is no sign, and once their own text is there again it is taken for a save.
        texts.typed(`${text} bald`, true);
        expect(texts.judge(null)).toBe(became === "unproven" ? "typedOn" : became);
        texts.given(TYPED, true);
        expect(texts.judge(null)).toBe("saved");
    });

    it("went on to another record where the texts have nothing to do with each other", () => {
        expect(shown("Etwas ganz anderes").judge("Etwas ganz anderes")).toBe("another");
    });

    it.each([
        ["with something after it", `${TYPED} (Vorgang 7)`],
        ["with something before it", `Vorgang 7: ${TYPED}`],
        ["with something at both ends", `Vorgang 7: ${TYPED} (neu)`],
        ["cut off", TYPED.slice(0, 19)],
        ["with a word changed", "Bitte die Akte prüfen", "Bitte den Akte prüfen"],
        ["with a word changed in two lines", "Bitte die Akte\nam Montag prüfen", "Bitte den Akte\nam Montag früfen"],
    ])("may have saved the text %s", (_what, text, typed = TYPED) => {
        expect(shown(text, begun([typed])).judge(text)).toBe("similar");
    });

    it("went on where less than three quarters of the text are left", () => {
        expect(shown(TYPED.slice(0, 17)).judge(TYPED.slice(0, 17))).toBe("another");
    });

    it("went on where the text is a small part of what the form shows", () => {
        const other = "Bestellung prüfen";

        expect(shown(other, begun(["Be"])).judge(other)).toBe("another");
    });

    it("may have saved a long text whole, however much was put around it", () => {
        const long = "Bitte den Vorgang bis morgen prüfen";
        const around = (text: string): string => `${"Hinweis der Regel. ".repeat(10)}${text}${" Ende.".repeat(10)}`;

        expect(shown(around(long), begun([long])).judge(around(long))).toBe("similar");
        expect(shown(around("Bitte prüfen"), begun(["Bitte prüfen"])).judge(around("Bitte prüfen"))).toBe("another");
    });

    it("saved the record where the column holds its last text, also if something else made that", () => {
        const texts = begun();
        texts.given(`${TYPED} im zweiten Feld`, false);

        expect(shown(`${TYPED} im zweiten Feld, und mehr`, texts).judge(`${TYPED} im zweiten Feld`)).toBe("saved");
    });

    it("can only be repeating what the field had, or what any record can have", () => {
        const texts = begun([TYPED], "Anlass:");

        expect([TYPED, "Anlass:", "", "Etwas ganz anderes"].map((text) => texts.canRepeat(text))).toEqual([true, true, true, false]);
    });

    it("takes nothing for a sign of the record that every new one begins with", () => {
        const template = "Anlass:\nErgebnis:";
        const other = "Anlass:\nErgebnis: erledigt";

        expect(shown(template, begun([`${template} offen`], template)).judge(template)).toBe("unproven");
        expect(shown(other, begun([`${template} offen`], template)).judge(other)).toBe("another");
        expect(shown(other, begun([], template)).judge(other)).toBe("another");
    });

    it("takes nothing for one either that a script put there before the user began", () => {
        const template = "Anlass:\nErgebnis:";
        const texts = begun([]);
        texts.given(template, false);
        texts.typed(`${template} offen`, false);

        expect(shown(template, texts).judge(template)).toBe("unproven");
        expect(texts.knows(template)).toBe(false);
        expect(texts.knows(`${template} offen`)).toBe(true);
    });

    it("is not told apart by what the user typed since", () => {
        const texts = shown("Etwas ganz anderes");
        texts.typed("Etwas ganz anderes ok", true);

        expect(texts.judge("Etwas ganz anderes")).toBe("another");
        expect(texts.judge("Etwas ganz anderes ok")).toBe("typedOn");
        const changed = shown(`${TYPED} (7)`);
        changed.typed(`${TYPED} (7), und noch einiges mehr, was dort nicht steht`, true);

        expect(changed.judge(`${TYPED} (7)`)).toBe("similar");
    });
});

describe("a form that has no id for the record yet", () => {
    it.each([
        ["nothing", "", ""],
        ["what it puts into every new one", "Anlass:", "Anlass:"],
        ["that with the line end of the column", "Anlass:", "Anlass:\r\n"],
        ["nothing, where that one began with a text", "Anlass:", ""],
    ])("went on to the next new one where it shows %s after the user typed", (_what, openedWith, text) => {
        expect(begun([`${openedWith} ${TYPED}`], openedWith).isNextNew(text)).toBe(true);
    });

    it.each([
        ["another text", `${TYPED} (Vorgang 7)`],
        ["a text that has nothing to do with it", "Etwas ganz anderes"],
        ["the text the user typed", TYPED],
    ])("is still at the same one where it shows %s", (_what, text) => {
        expect(begun().isNextNew(text)).toBe(false);
    });

    it("is still at the same one where the user did nothing, or took everything out again", () => {
        expect(begun([], "Anlass:").isNextNew("")).toBe(false);
        expect(begun([TYPED, ""]).isNextNew("")).toBe(false);
    });

    it("knows every text it put there before the user began", () => {
        const texts = new NewRecordTexts("");
        texts.given("Anlass:", false);
        texts.typed(`Anlass: ${TYPED}`, false);

        expect(texts.isNextNew("Anlass:")).toBe(true);
        expect(texts.isNextNew("")).toBe(true);
    });
});
