import { applyOutsideChange } from "../../../src/domain/outsideChanges";
import { canonicalMarkdown, readMarkdown } from "../../../src/domain/plainText";
import { plainTextHash } from "../../../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../../../src/services/text/contract";
import type { RereadKind, RereadRow } from "../../../src/services/text/contract";
import type { FakeAnswer } from "../../../src/services/text/fake/fakeTextWebApi";
import type { TextFieldSnapshot } from "../../../src/textfield/types";
import { doneAnswer, withResult } from "./contractFiles";
import { FIELD_CURRENT, NOT_SENT, RECORD, STORED_MARKDOWN, answerAsUsual, input, makeField } from "./harness";
import type { Bench, FieldUnderTest } from "./harness";
import { changeAndWait, kindsSince } from "./stage";

/**
 * What a session knows when it reads its field again: the request that was
 * not done, the draft n it was about, the Markdown stored with that draft and
 * the version B the draft is based on.
 */
export interface SessionFacts {
    readonly after: RereadKind;
    readonly baseVersion: number;
    readonly sequence: number;
    readonly markdown: string;
    /**
     * What the session has had since B: first the Markdown it read with B, unless B is 0, then that of the
     * drafts right before the n-th, in the order they were sent.
     */
    readonly remembered?: readonly string[];
}

/** The code each kind is refused with when the plug-in will not do it. */
export const DENIED: Readonly<Record<RereadKind, string>> = { "draft.commit": "COMMIT_DENIED", "draft.bind": "BIND_DENIED" };

/** What the control does after a reading, and what it says. */
export interface WhatFollows {
    readonly then: RereadRow["then"];
    readonly hint: RereadRow["hint"];
}

/**
 * What follows from a row, seen together with how the first request ended.
 * One that was refused with a code would be refused again: it is not sent
 * once more, and that is said.
 */
export function whatFollows(row: RereadRow, unanswered: boolean): WhatFollows {
    return row.then === "sendOnceMore" && !unanswered
        ? { then: "saveWithNextChange", hint: "notSaved" }
        : { then: row.then, hint: row.hint };
}

/** A control whose commit or bind was not done and that has read its field again. */
export interface RereadStage {
    readonly on: Bench;
    readonly field: FieldUnderTest;
    readonly facts: SessionFacts;
    /**
     * The request that was not done, as the control sends it. A draft is bound
     * once: with the first bind the field is the record's, and so are the
     * drafts after it. What the form saves then is committed.
     */
    readonly kind: RereadKind;
    /** How many calls the fake had seen before the request went out that was not done. */
    readonly mark: number;
    /** What the control showed before that request. */
    readonly before: TextFieldSnapshot;
}

/** How the first request ends, and what the reading after it finds. */
export interface RereadCourse {
    /** `unanswered`: it fails without an answer. An answer: the plug-in refuses it so. */
    readonly first: "unanswered" | FakeAnswer;
    /** Tells the fake what the reading finds, and whatever follows it. Called right before the first request. */
    readonly arrange: (on: Bench) => void;
    /** What the user does while the first request is under way. */
    readonly meanwhile?: (field: FieldUnderTest) => void;
    /** How long the clock runs afterwards. Only a request nobody answers needs time. */
    readonly wait?: number;
}

/** The plain text that belongs to a Markdown. */
export function plainTextOf(markdown: string): string {
    return readMarkdown(canonicalMarkdown(markdown)).projection?.text ?? "";
}

/** Lets the next request of a kind fail on its way, both times it is created: it has no answer and no effect. */
export function failOnce(on: Bench, kind: string): void {
    on.api.fault("createRecord", NOT_SENT, LIMITS.createAttempts, kind).fault("retrieveRecord", NOT_SENT, LIMITS.createAttempts, kind);
}

function last<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

/**
 * Brings a control into the state the facts describe, the way a form does —
 * the field is loaded at the version B, the user's n-th draft holds the
 * Markdown — then has the form saved, lets the request that follows end as
 * the course says, and the reading after it.
 */
export async function stageReread(on: Bench, facts: SessionFacts, course: RereadCourse): Promise<RereadStage> {
    const bind = facts.after === "draft.bind";
    const text = plainTextOf(facts.markdown);
    if (bind && facts.baseVersion !== 0) {
        throw new Error("the draft of a record that is not saved is based on no version");
    }
    const [asRead = STORED_MARKDOWN, ...drafts] =
        facts.baseVersion === 0 ? [STORED_MARKDOWN, ...(facts.remembered ?? [])] : (facts.remembered ?? []);
    answerAsUsual(on);
    on.api
        .answerAlways("field.read", {
            ...withResult(FIELD_CURRENT, { version: facts.baseVersion, storedHash: plainTextHash(plainTextOf(asRead)) }),
            outputColumns: { [COLUMN.markdown]: asRead },
        })
        .answerAlways("draft.bind", doneAnswer("draft.bind"));
    const field = makeField(on);
    await field.controller.load(input(bind ? { recordId: null, columnText: text } : { columnText: plainTextOf(asRead) }));
    if (!bind) {
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: asRead });
    }
    let kind = facts.after;
    // The drafts before the n-th hold something else: only the last one is the session's.
    for (let number = 1; number < facts.sequence; number += 1) {
        const earlier = drafts[number - (facts.sequence - drafts.length)];
        await changeAndWait(on, field, earlier ?? `${facts.markdown} (${String(number)})`);
        if (earlier !== undefined) {
            // The form saves it, and neither the request that follows nor the reading after it is answered.
            failOnce(on, kind);
            failOnce(on, "field.read");
            const sent = on.api.calls.length;
            await field.controller.saved({ recordId: RECORD, columnText: plainTextOf(earlier) });
            await on.clock.settle();
            expect(kindsSince(on, sent)).toEqual([kind, "field.read"]);
            kind = "draft.commit";
        }
    }
    await changeAndWait(on, field, facts.markdown);

    if (course.first === "unanswered") {
        failOnce(on, kind);
    } else {
        on.api.answer(kind, course.first);
    }
    course.arrange(on);
    const mark = on.api.calls.length;
    const before = field.controller.snapshot;
    void field.controller.saved({ recordId: RECORD, columnText: text });
    course.meanwhile?.(field);
    await on.clock.advance(course.wait ?? 0);
    await on.clock.settle();
    return { on, field, facts, kind, mark, before };
}

export interface RowDetail {
    /** What the reading found, as the fake answered it. */
    readonly reading: FakeAnswer;
    /** True when the first request ended without an answer; false when it was refused with a code. */
    readonly unanswered: boolean;
    /** The code the first request was refused with; null when it had no answer. */
    readonly firstCode: string | null;
}

/**
 * Checks that the control did what a row of the table says, by what it shows
 * and by what it sends from here on. It knows the rows by what they say
 * (`markdown`, `then`, `hint`), not by their names.
 */
export async function expectRow(staged: RereadStage, row: RereadRow, detail: RowDetail): Promise<void> {
    const { on, field, facts, kind: sent, mark, before } = staged;
    const snapshot = field.controller.snapshot;
    const atOnce = kindsSince(on, mark);
    const read = detail.reading.result ?? {};
    // A reading that names a version names the base of the next draft. One that hands nothing out does not.
    const readVersion = typeof read.version === "number" && read.withheld !== true ? read.version : null;
    const merged = applyOutsideChange(detail.reading.outputColumns?.[COLUMN.markdown] ?? "", plainTextOf(facts.markdown));
    const { then, hint } = whatFollows(row, detail.unanswered);

    // The request that was not done, and the one reading after it.
    expect(atOnce.slice(0, 2)).toEqual([sent, "field.read"]);
    expect(atOnce.filter((kind) => kind === "field.read")).toHaveLength(1);
    expect(on.page.off).toBeNull();

    switch (row.markdown) {
        case "kept":
            expect(snapshot).toMatchObject({ state: "formatted", markdown: facts.markdown, revision: before.revision });
            break;
        case "replaced":
            // The version that was read, with the text of the session: nothing the user typed is lost.
            expect(snapshot).toMatchObject({
                state: "formatted",
                markdown: merged.markdown,
                plainText: merged.plainText,
                revision: before.revision + 1,
            });
            expect(merged.plainText).toBe(plainTextOf(facts.markdown));
            break;
        case "plainText":
            expect(snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: plainTextOf(facts.markdown) });
            break;
    }

    const said = snapshot.hints.filter((each) => each.kind === "notStored" || each.kind === "otherVersion");
    switch (hint) {
        case "none":
        case "asOnLoad":
            // A column that is too long is a state of the field, when it is loaded so as well: no hint of these.
            expect(said).toEqual([]);
            break;
        case "changedByOther":
            expect(said).toEqual([{ kind: "otherVersion" }]);
            break;
        case "notSaved":
            expect(said).toEqual([{ kind: "notStored", reaction: "keepAndSendWithNextChange", code: detail.firstCode }]);
            break;
    }

    let based: number | null = readVersion ?? facts.baseVersion;
    switch (then) {
        case "continue":
        case "saveWithNextChange":
        case "asOversizeOnLoad":
            // Nothing is sent by itself, whatever time passes.
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            expect(kindsSince(on, mark)).toEqual([sent, "field.read"]);
            break;
        case "sendOnceMore": {
            // The same request once more, as a new one, for the same draft; and nothing is read after it.
            const requests = on.api.callsOf("createRecord", sent);
            const first = requests.find((call) => on.api.calls.indexOf(call) >= mark);
            const second = last(requests);
            expect(atOnce).toEqual([sent, "field.read", sent]);
            expect(second?.id).not.toBe(first?.id);
            for (const column of [COLUMN.sequence, COLUMN.version, COLUMN.draftId, COLUMN.recordId]) {
                expect(second?.row?.[column]).toEqual(first?.row?.[column]);
            }
            if (sent === "draft.commit") {
                expect(second?.row).toMatchObject({ [COLUMN.sequence]: facts.sequence, [COLUMN.version]: facts.baseVersion });
            }
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            expect(kindsSince(on, mark)).toEqual(atOnce);
            // What the second request made of it decides the base from here on.
            based = null;
            break;
        }
        case "showReadVersion": {
            const typedOn = merged.outcome !== "unchanged";
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            // Text the user had typed on is a change of theirs: its draft follows by itself.
            expect(kindsSince(on, mark).slice(2)).toEqual(typedOn ? ["draft.save"] : []);
            if (typedOn) {
                expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.markdown]: merged.markdown });
            }
            break;
        }
        case "saveAgainOnReadVersion": {
            // The Markdown of the session, once more as a draft on top of the version that was read, and committed.
            const number = facts.sequence + 1;
            expect(atOnce).toEqual([sent, "field.read", "draft.save", "draft.commit"]);
            expect(last(on.api.sent("draft.save"))).toMatchObject({
                [COLUMN.markdown]: facts.markdown,
                [COLUMN.sequence]: number,
                [COLUMN.version]: readVersion,
            });
            expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sequence]: number, [COLUMN.version]: readVersion });
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
            expect(kindsSince(on, mark)).toEqual(atOnce);
            // The version that commit made is what the next draft is based on.
            based = null;
            break;
        }
    }

    if (field.controller.snapshot.state !== "formatted") {
        return;
    }
    // The next draft counts on, and is based on the version the reading named.
    expect(await changeAndWait(on, field, `${facts.markdown} und mehr`)).toContain("draft.save");
    const next = last(on.api.sent("draft.save")) ?? {};
    expect(next[COLUMN.sequence]).toBeGreaterThan(facts.sequence);
    if (based !== null) {
        expect(next[COLUMN.version] ?? 0).toBe(based);
    }
}
