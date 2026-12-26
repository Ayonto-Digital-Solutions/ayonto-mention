import { COLUMN, LIMITS } from "../../../src/services/text/contract";
import type { RequestKind } from "../../../src/services/text/contract";
import type { TextRow } from "../../../src/services/text/webApi";
import type { TextFieldHint } from "../../../src/textfield/types";
import { contractM2 } from "./contractFiles";
import {
    DANA,
    GRACE_SECONDS,
    RECORD,
    SETTINGS_CLEANUP_DUE,
    answerAsUsual,
    input,
    loadedField,
    makeField,
    pick,
    settingsWith,
} from "./harness";
import type { Bench, FieldUnderTest } from "./harness";

/**
 * The longest a request can take, each call to its time limit: the create, the
 * one look for its row, the second create, and the reads after it.
 */
export const LONGEST_REQUEST = LIMITS.callTimeoutSeconds * 1000 * (LIMITS.createAttempts + 1 + LIMITS.retrieveAttempts);

/** What the user makes of the stored version in these tests, and the plain text of it. */
export const EDITED = "**Hallo** neue Welt";
export const EDITED_TEXT = "Hallo neue Welt";
/** The same with somebody the user picked. */
export const MENTIONING = "**Hallo** neue Welt @Dana Winter";

/**
 * A control that has just sent one request of a kind, on a page with a second
 * field that was loaded before and works.
 */
export interface Staged {
    readonly on: Bench;
    readonly kind: RequestKind;
    /** The field whose request it is. */
    readonly field: FieldUnderTest;
    /** Another field of the same record on the same page. */
    readonly other: FieldUnderTest;
    /** How many calls the fake had seen before the request went out. */
    readonly mark: number;
    /** The Markdown the user has made by then. */
    readonly markdown: string;
}

/**
 * The kinds of the requests that went out since a mark, in order. A request
 * the transport created a second time under its id is one request.
 */
export function kindsSince(on: Bench, mark: number): string[] {
    const seen = new Set<string>();
    const kinds: string[] = [];
    for (const call of on.api.calls.slice(mark)) {
        if (call.call === "createRecord" && !seen.has(call.id)) {
            seen.add(call.id);
            kinds.push(call.kind ?? "");
        }
    }
    return kinds;
}

/** Drafts and what makes them the version: kind, number, base version and Markdown, in the order they went out. */
export function draftRequests(on: Bench, mark: number): readonly (readonly unknown[])[] {
    const seen = new Set<string>();
    const requests: (readonly unknown[])[] = [];
    for (const call of on.api.calls.slice(mark)) {
        if (call.call === "createRecord" && call.kind?.startsWith("draft.") === true && !seen.has(call.id)) {
            seen.add(call.id);
            const row: TextRow = call.row ?? {};
            requests.push([call.kind, row[COLUMN.sequence], row[COLUMN.version], row[COLUMN.markdown]]);
        }
    }
    return requests;
}

/**
 * Brings a control to send exactly one request of the kind, the way a form
 * does, and lets it end.
 *
 * @param arrange Tells the fake how this one request ends; called right before it goes out.
 * @param wait    How long the clock runs afterwards. Only a request nobody answers needs time.
 */
export async function stage(on: Bench, kind: RequestKind, arrange: (on: Bench) => void, wait = 0): Promise<Staged> {
    answerAsUsual(on);
    if (kind === "mention.register") {
        on.api.answerAlways("settings.read", settingsWith(true, true));
    }
    const other = await loadedField(on, { sourceField: "name" });
    const field = makeField(on);
    const saved = { recordId: RECORD, columnText: EDITED_TEXT };
    let mark = 0;

    const begin = (): void => {
        arrange(on);
        mark = on.api.calls.length;
    };

    switch (kind) {
        case "settings.read":
        case "field.read":
            begin();
            void field.controller.load(input());
            break;
        case "cleanup.run":
            on.api.answer("settings.read", SETTINGS_CLEANUP_DUE);
            begin();
            void field.controller.load(input());
            break;
        case "draft.save":
            await field.controller.load(input());
            begin();
            field.controller.change({ markdown: EDITED });
            await on.clock.advance(300);
            break;
        case "draft.commit":
            await field.controller.load(input());
            field.controller.change({ markdown: EDITED });
            await on.clock.advance(300);
            begin();
            void field.controller.saved(saved);
            break;
        case "draft.bind":
            await field.controller.load(input({ recordId: null }));
            field.controller.change({ markdown: EDITED });
            await on.clock.advance(300);
            begin();
            void field.controller.saved(saved);
            break;
        case "mention.register":
            await field.controller.load(input());
            pick(field, { markdown: MENTIONING }, DANA);
            await on.clock.advance(300);
            begin();
            field.controller.leave();
            break;
    }
    await on.clock.advance(wait);
    await on.clock.settle();
    return { on, kind, field, other, mark, markdown: kind === "mention.register" ? MENTIONING : EDITED };
}

/** Changes the Markdown of a field, waits for the draft delay, and says what was sent. */
export async function changeAndWait(on: Bench, field: FieldUnderTest, markdown: string): Promise<string[]> {
    const mark = on.api.calls.length;
    field.controller.change({ markdown });
    await on.clock.advance(300);
    await on.clock.settle();
    return kindsSince(on, mark);
}

export interface ReactionDetail {
    /** The code the request ended with; null when it had none. */
    readonly code: string | null;
    /** True when the row came back without a status. */
    readonly pluginInactive?: boolean;
    /** The sequence number a rejection reported; null when it reported none. */
    readonly reportedSequence?: number | null;
}

function hintsOf(field: FieldUnderTest): readonly TextFieldHint[] {
    return field.controller.snapshot.hints;
}

const DRAFT_KINDS: readonly RequestKind[] = ["draft.save", "draft.commit", "draft.bind"];

function last<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

const REGISTRATION_PROBES: readonly (string | null)[] = [
    null,
    "pageOff",
    "fieldOff",
    "noDraft",
    "registerAgain",
    "notNotified",
    "mentionsOff",
    "keepAndHint",
];

/** Whether `expectReaction` can check this reaction after a request of this kind. */
export function hasProbe(kind: RequestKind, reaction: string | null): boolean {
    if (kind === "mention.register") {
        return REGISTRATION_PROBES.includes(reaction);
    }
    switch (reaction) {
        case null:
        case "pageOff":
            return true;
        case "fieldOff":
            return kind !== "cleanup.run";
        case "nothing":
            return kind === "cleanup.run";
        case "noDraft":
        case "later":
        case "plainText":
        case "keepAndHint":
        case "keepAndSendWithNextChange":
        case "rereadOnce":
            return DRAFT_KINDS.includes(kind);
        case "resendOnce":
            return kind === "draft.save" || kind === "draft.commit";
        case "plainTextUntilReload":
            return kind === "field.read";
        default:
            return false;
    }
}

const LATER_CODES = contractM2.client.reactions.classes.find((entry) => entry.name === "later")?.codes ?? [];

/**
 * What the control does for the person it asked to have registered. Whatever
 * the answer: the name stays in the text and in the directory.
 */
async function expectAboutPeople(staged: Staged, reaction: string | null, detail: ReactionDetail): Promise<void> {
    const { on, field, other, mark } = staged;
    const { controller } = field;
    const leave = async (): Promise<readonly string[]> => {
        const before = on.api.calls.length;
        controller.leave();
        await on.clock.settle();
        return kindsSince(on, before);
    };
    // The one request, and nothing by itself after it.
    expect(kindsSince(on, mark)).toEqual(["mention.register"]);
    expect(controller.snapshot.directory).toEqual([DANA]);
    const isTold = reaction === null || reaction === "registerAgain" || detail.code === null;
    expect(controller.snapshot.notTold).toEqual(isTold ? [] : [{ person: DANA, code: detail.code }]);

    switch (reaction) {
        case null:
            expect(hintsOf(field)).toEqual([]);
            expect(controller.snapshot.features).toEqual({ formatting: true, mentions: true, images: false });
            expect(await leave()).toEqual([]);
            return;
        case "registerAgain": {
            expect(hintsOf(field)).toEqual([]);
            expect(controller.snapshot.commitPending).toBe(true);
            on.api.stopFaulting("mention.register");
            if (detail.code !== null && LATER_CODES.includes(detail.code)) {
                // An occasion before the time is up is none.
                expect(await leave()).toEqual([]);
                await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            }
            const before = on.api.calls.length;
            await on.clock.advance(GRACE_SECONDS * 1000);
            expect(kindsSince(on, before)).toEqual([]);
            // The next occasion, and once that went through no further one.
            expect(await leave()).toEqual(["mention.register"]);
            expect(await leave()).toEqual([]);
            return;
        }
        case "notNotified":
        case "keepAndHint": {
            expect(hintsOf(field)).toEqual([]);
            expect(controller.snapshot.features).toEqual({ formatting: true, mentions: true, images: false });
            expect(await leave()).toEqual([]);
            // Picked anew, they get another turn, and the hint goes with that.
            const before = on.api.calls.length;
            pick(field, { markdown: `${MENTIONING}!` }, DANA);
            expect(controller.snapshot.notTold).toEqual([]);
            await on.clock.advance(GRACE_SECONDS * 1000);
            expect(kindsSince(on, before)).toEqual(["draft.save", "mention.register"]);
            return;
        }
        case "mentionsOff": {
            expect(on.page.off).toBeNull();
            expect(hintsOf(field)).toEqual([]);
            expect(controller.snapshot).toMatchObject({
                state: "formatted",
                features: { formatting: true, mentions: false, images: false },
            });
            expect(other.controller.snapshot.features).toEqual({ formatting: true, mentions: true, images: false });
            // Nobody is registered until the form is loaded again. Whom the text mentions is stored all the same.
            const before = on.api.calls.length;
            pick(field, { markdown: `${MENTIONING}!` }, DANA);
            await on.clock.advance(GRACE_SECONDS * 1000);
            controller.leave();
            await on.clock.settle();
            expect(kindsSince(on, before)).toEqual(["draft.save"]);
            expect(last(on.api.sent("draft.save"))?.[COLUMN.data]).toBe(JSON.stringify({ directory: [DANA] }));
            await controller.opened(input({ columnText: "Hallo neue Welt @Dana Winter!" }));
            expect(controller.snapshot.features).toEqual({ formatting: true, mentions: false, images: false });
            await controller.load(input());
            expect(controller.snapshot.features).toEqual({ formatting: true, mentions: true, images: false });
            return;
        }
        default:
            // Nothing is registered any more, for this field or for the page.
            expect(await leave()).toEqual([]);
    }
}

/**
 * Checks that the control did what a reaction of the contract says, by what
 * it shows and by what it sends from here on. It knows the reactions by their
 * names and no scenario; a reaction or a combination it has no check for fails.
 */
export async function expectReaction(staged: Staged, reaction: string | null, detail: ReactionDetail): Promise<void> {
    const { on, kind, field, other, mark } = staged;
    const snapshot = field.controller.snapshot;
    if (!hasProbe(kind, reaction)) {
        throw new Error(`there is no check for the reaction ${String(reaction)} to a request of the kind ${kind}`);
    }

    if (kind === "mention.register") {
        await expectAboutPeople(staged, reaction, detail);
        if (reaction === null || !["pageOff", "fieldOff", "noDraft"].includes(reaction)) {
            return;
        }
        // These say something about the field or the page as well, as they do after any request.
    }

    switch (reaction) {
        case null: {
            // Done: nothing is turned off. What the result means is checked where the kind is tested.
            expect(on.page.off).toBeNull();
            expect(["unavailable", "pluginInactive", "loading"]).not.toContain(snapshot.state);
            expect(hintsOf(field).filter((hint) => hint.kind === "unavailable" || hint.kind === "error")).toEqual([]);
            // A draft that was stored or committed is not shown as "not stored": the result was read.
            if (kind === "draft.save" || kind === "draft.commit") {
                expect(hintsOf(field).filter((hint) => hint.kind === "notStored")).toEqual([]);
            }
            return;
        }
        case "nothing": {
            expect(on.page.off).toBeNull();
            expect(snapshot.state).toBe("formatted");
            expect(hintsOf(field)).toEqual([]);
            expect(other.controller.snapshot.state).toBe("formatted");
            // Not sent a second time, whatever time passes.
            await on.clock.advance(LIMITS.cleanupCallGapSeconds * 1000 * LIMITS.cleanupCallsInARow);
            expect(kindsSince(on, mark).filter((sent) => sent === kind)).toHaveLength(1);
            return;
        }
        case "pageOff": {
            const state = detail.pluginInactive === true ? "pluginInactive" : "unavailable";
            expect(on.page.off).toEqual({ pluginInactive: detail.pluginInactive === true, code: detail.code });
            for (const each of [field, other]) {
                expect(each.controller.snapshot).toMatchObject({ state, markdown: null, rewriteColumn: false });
                expect(hintsOf(each)).toContainEqual({ kind: "unavailable", scope: "page", code: detail.code });
            }
            // Nothing more is sent on this page: by no field, old or new, and no clean-up either.
            const before = on.api.callsOf("createRecord").length;
            for (const each of [field, other]) {
                each.controller.change({ markdown: "*x*" });
                each.controller.change({ plainText: "x" });
                each.controller.leave();
                await each.controller.saved({ recordId: RECORD, columnText: "x" });
                await each.controller.opened(input());
            }
            const third = makeField(on);
            await third.controller.load(input({ sourceField: "telephone1" }));
            await on.clock.advance(LIMITS.cleanupIntervalMinutes * 60_000);
            expect(on.api.callsOf("createRecord")).toHaveLength(before);
            expect(third.controller.snapshot.state).toBe(state);
            return;
        }
        case "fieldOff": {
            expect(on.page.off).toBeNull();
            expect(snapshot).toMatchObject({ state: "unavailable", markdown: null, rewriteColumn: false });
            expect(hintsOf(field)).toContainEqual({ kind: "unavailable", scope: "field", code: detail.code });
            // Nothing more for this field, until the form is loaded again.
            const before = on.api.callsOf("createRecord").length;
            field.controller.change({ markdown: "*x*" });
            field.controller.change({ plainText: "x" });
            field.controller.leave();
            await field.controller.saved({ recordId: RECORD, columnText: "x" });
            await field.controller.opened(input());
            await on.clock.advance(1000);
            expect(on.api.callsOf("createRecord")).toHaveLength(before);
            expect(field.controller.snapshot.state).toBe("unavailable");
            // The other field of the page goes on.
            expect(other.controller.snapshot.state).toBe("formatted");
            expect(await changeAndWait(on, other, "**Hallo** andere Welt")).toEqual(["draft.save"]);
            // A new loading of the form asks again. Whether it is answered this time is not the point.
            const reload = on.api.calls.length;
            void field.controller.load(input());
            await on.clock.settle();
            expect(kindsSince(on, reload)[0]).toBe("settings.read");
            return;
        }
        case "noDraft": {
            expect(on.page.off).toBeNull();
            expect(snapshot).toMatchObject({ state: "formatted", markdown: staged.markdown });
            expect(hintsOf(field)).toContainEqual({ kind: "notStored", reaction, code: detail.code });
            // The field stays usable, but no further draft is sent for it.
            expect(await changeAndWait(on, field, "**Hallo** ganz neue Welt")).toEqual([]);
            field.controller.leave();
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            expect(await changeAndWait(on, field, "**Hallo** noch neuere Welt")).toEqual([]);
            expect(field.controller.snapshot.state).toBe("formatted");
            expect(await changeAndWait(on, other, "**Hallo** andere Welt")).toEqual(["draft.save"]);
            return;
        }
        case "later": {
            const pause = LIMITS.retryLaterSeconds * 1000;
            expect(snapshot).toMatchObject({ state: "formatted", markdown: EDITED });
            expect(hintsOf(field)).toContainEqual({ kind: "notStored", reaction, code: detail.code });
            // Not before the pause is over, and then only with a new change.
            expect(await changeAndWait(on, field, "**Hallo** Welt, eins")).toEqual([]);
            await on.clock.advance(pause - 300 - 300 - 1);
            expect(await changeAndWait(on, field, "**Hallo** Welt, zwei")).toEqual([]);
            const waiting = on.api.calls.length;
            await on.clock.advance(pause);
            expect(kindsSince(on, waiting)).toEqual([]);
            expect(await changeAndWait(on, field, "**Hallo** Welt, drei")).toEqual(["draft.save"]);
            expect(last(on.api.sent("draft.save"))?.[COLUMN.markdown]).toBe("**Hallo** Welt, drei");
            return;
        }
        case "rereadOnce": {
            // Not sent again; the field is read once, and nothing else happens by itself.
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            const sent = kindsSince(on, mark);
            expect(sent.filter((each) => each === kind)).toHaveLength(1);
            expect(sent.filter((each) => each === "field.read")).toHaveLength(1);
            expect(sent.indexOf("field.read")).toBeGreaterThan(sent.indexOf(kind));
            expect(field.controller.snapshot.state).toBe("formatted");
            expect(await changeAndWait(on, field, "**Hallo** Welt, danach")).toEqual(["draft.save"]);
            return;
        }
        case "resendOnce": {
            const expected = kind === "draft.save" ? ["draft.save", "draft.save"] : ["draft.commit", "draft.save", "draft.commit"];
            expect(kindsSince(on, mark)).toEqual(expected);
            const drafts = on.api.sent("draft.save");
            const resent = last(drafts) ?? {};
            if (detail.reportedSequence !== null && detail.reportedSequence !== undefined) {
                expect(resent[COLUMN.sequence]).toBe(detail.reportedSequence + 1);
            }
            expect(resent[COLUMN.markdown]).toBe(EDITED);
            if (kind === "draft.commit") {
                // The commit that follows names the draft that was just stored.
                expect(last(on.api.sent("draft.commit"))?.[COLUMN.sequence]).toBe(resent[COLUMN.sequence]);
            }
            expect(snapshot).toMatchObject({ state: "formatted", markdown: EDITED });
            expect(hintsOf(field).filter((hint) => hint.kind === "notStored")).toEqual([]);
            return;
        }
        case "plainText": {
            expect(on.page.off).toBeNull();
            expect(snapshot).toMatchObject({ state: "plainText", markdown: null, rewriteColumn: false });
            expect(hintsOf(field)).toContainEqual({ kind: "notStored", reaction, code: detail.code });
            expect(await changeAndWait(on, field, "*x*")).toEqual([]);
            field.controller.change({ plainText: "x" });
            field.controller.leave();
            await on.clock.advance(1000);
            expect(kindsSince(on, mark).filter((each) => each === kind)).toHaveLength(1);
            expect(field.controller.snapshot.state).toBe("plainText");
            return;
        }
        case "keepAndHint":
        case "keepAndSendWithNextChange": {
            expect(on.page.off).toBeNull();
            expect(snapshot).toMatchObject({ state: "formatted", markdown: EDITED });
            expect(hintsOf(field)).toContainEqual({ kind: "notStored", reaction, code: detail.code });
            // Nothing is sent again by itself. The next change sends.
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            expect(kindsSince(on, mark)).toEqual([kind]);
            expect(await changeAndWait(on, field, "**Hallo** Welt, danach")).toEqual(["draft.save"]);
            return;
        }
        case "plainTextUntilReload": {
            expect(on.page.off).toBeNull();
            expect(snapshot).toMatchObject({ state: "plainText", markdown: null, rewriteColumn: false });
            expect(hintsOf(field)).toContainEqual({ kind: "unavailable", scope: "field", code: detail.code });
            // Read again only with the next loading; until then nothing is sent for the field.
            expect(await changeAndWait(on, field, "*x*")).toEqual([]);
            field.controller.change({ plainText: "x" });
            field.controller.leave();
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            expect(kindsSince(on, mark).filter((each) => each === "field.read")).toHaveLength(1);
            expect(other.controller.snapshot.state).toBe("formatted");
            const reload = on.api.calls.length;
            void field.controller.load(input());
            await on.clock.settle();
            expect(kindsSince(on, reload)).toContain("field.read");
            return;
        }
        default:
            throw new Error(`the reaction ${String(reaction)} is not known here`);
    }
}
