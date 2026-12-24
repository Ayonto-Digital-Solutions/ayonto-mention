import { LIMITS, SENT_REQUEST_KINDS_M2 } from "../../src/services/text/contract";
import type { RequestKindM2 } from "../../src/services/text/contract";
import type { FakeAnswer } from "../../src/services/text/fake/fakeTextWebApi";
import { isPutOff, reactionTo, reactionToCode, reactionToFailure } from "../../src/services/text/reactions";
import { contractM2 as contract, doneAnswer } from "./support/contractFiles";
import { UNANSWERED, exception, rejected, useBench } from "./support/harness";
import type { Bench } from "./support/harness";
import { LONGEST_REQUEST, expectReaction, hasProbe, stage } from "./support/stage";

/**
 * What the control does after a request, row by row of `client.reactions`.
 * Which reaction belongs to a code and a request kind is read from the
 * contract file here, not from the control's copy of it; what a reaction is,
 * the checks in `support/stage.ts` say, by what the control shows and sends.
 */
const reactions = contract.client.reactions;
const guardCodes = contract.errors.guard.map((entry) => entry.code);
const knownCodes = [...guardCodes, ...contract.errors.rejection.map((entry) => entry.code)];
const classedCodes = reactions.classes.flatMap((entry) => entry.codes);
const rejectedWith = (contract.requestRow as unknown as { storedResult: { rejectedWith: Record<string, string[]> } })
    .storedResult.rejectedWith;

/** A code of the contract no class names, and one the contract has never heard of. */
const NAMED_DEFAULT_CODE = contract.errors.rejection.map((entry) => entry.code).find((code) => !classedCodes.includes(code)) ?? "";
const NAMED_DEFAULT_GUARD_CODE = guardCodes.find((code) => !classedCodes.includes(code)) ?? "";
const UNKNOWN_CODE = "SOME_NEW_CODE";
const REPORTED_SEQUENCE = 7;

/** The class of a code as the contract file has it; `default` when no class names it. */
function classOf(code: string): string {
    return reactions.classes.find((entry) => entry.codes.includes(code))?.name ?? "default";
}

/** The reaction the contract file names for a code after a request of a kind. */
function expectedReaction(kind: string, code: string): string {
    const name = classOf(code);
    const override = reactions.overrides.find((entry) => entry.request === kind && entry.classes.includes(name));
    return override?.reaction ?? (name === "default" ? reactions.default : name);
}

function afterFailed(kind: string): string {
    const row = reactions.afterFailed.find((entry) => entry.request === kind);
    if (row === undefined) {
        throw new Error(`the contract has no row for a failed ${kind}`);
    }
    return row.reaction;
}

/** The plug-in's answer with a code: an error for a code of the guard, a rejected row otherwise. */
function answerWith(code: string, asError = guardCodes.includes(code)): FakeAnswer {
    if (asError) {
        return exception(code);
    }
    return code in rejectedWith ? rejected(code, { sequence: REPORTED_SEQUENCE }) : rejected(code);
}

function detailOf(code: string | null) {
    return { code, reportedSequence: code !== null && code in rejectedWith ? REPORTED_SEQUENCE : null };
}

/** An answer the plug-in gives when a request of the kind was done. */
function doneFor(kind: RequestKindM2): FakeAnswer {
    return doneAnswer(kind, (result) => kind !== "settings.read" || result.enabled === true);
}

function createsOf(on: Bench, kind: string, mark: number) {
    return on.api.calls.slice(mark).filter((call) => call.call === "createRecord" && call.kind === kind);
}

const kinds: readonly RequestKindM2[] = SENT_REQUEST_KINDS_M2;

describe("the codes the tests stand on", () => {
    it("are what they are taken for", () => {
        expect(knownCodes).toContain(NAMED_DEFAULT_CODE);
        expect(guardCodes).toContain(NAMED_DEFAULT_GUARD_CODE);
        expect(knownCodes).not.toContain(UNKNOWN_CODE);
        for (const code of classedCodes) {
            expect(knownCodes).toContain(code);
        }
        expect(new Set(classedCodes).size).toBe(classedCodes.length);
    });

    it.each([
        ["field.read", "COLUMN_NOT_ENABLED", "fieldOff"],
        ["draft.save", "HOST_NOT_READABLE", "fieldOff"],
        ["draft.save", "HOST_NOT_WRITABLE", "noDraft"],
        ["draft.save", "HOST_CREATE_DENIED", "noDraft"],
        ["draft.save", "LIMIT_DRAFTS", "later"],
        ["draft.commit", "LIMIT_REQUESTS", "later"],
        ["draft.save", "DRAFT_OUTDATED", "resendOnce"],
        ["draft.commit", "DRAFT_OUTDATED", "resendOnce"],
        ["draft.save", "MARKDOWN_TOO_LONG", "plainText"],
        ["draft.commit", "MARKDOWN_TOO_LONG", "plainText"],
        ["draft.bind", "INTERNAL", "retryOnce"],
        ["settings.read", "CONCURRENT_UPDATE", "retryOnce"],
        ["field.read", "LIMIT_REQUESTS", "plainTextUntilReload"],
        ["cleanup.run", "INTERNAL", "nothing"],
        ["cleanup.run", "LIMIT_REQUESTS", "nothing"],
        ["draft.save", "NAME_CONFLICT", "keepAndHint"],
        ["draft.commit", UNKNOWN_CODE, "keepAndHint"],
        ["mention.register", "RECIPIENT_INVALID", "notNotified"],
        ["mention.register", "LIMIT_COOLDOWN", "notNotified"],
        ["mention.register", "MENTIONS_DISABLED", "mentionsOff"],
        ["mention.register", "LIMIT_REQUESTS", "registerAgain"],
        ["mention.register", "HOST_NOT_WRITABLE", "noDraft"],
        ["mention.register", UNKNOWN_CODE, "keepAndHint"],
    ] as const)("after %s the code %s means %s", (kind, code, reaction) => {
        expect(reactionToCode(kind, code)).toBe(reaction);
    });
});

describe("the reaction to a code, class by class", () => {
    const bench = useBench();
    const direct = reactions.classes.filter((entry) => entry.name !== "retryOnce");

    describe.each(direct.map((entry) => [entry.name, entry.codes] as const))("the class %s", (name, codes) => {
        const cases = codes.flatMap((code) => kinds.map((kind) => [code, kind, expectedReaction(kind, code)] as const));

        it.each(cases)("%s after %s is %s", (code, kind, expected) => {
            expect(reactionToCode(kind, code)).toBe(expected);
            expect(reactionTo(kind, { kind: "rejected", code, result: {}, from: "row" })).toBe(expected);
        });

        it.each(cases.filter(([, kind, expected]) => hasProbe(kind, expected)))(
            "%s after %s: the control does what %s says",
            async (code, kind, expected) => {
                const staged = await stage(bench(), kind, (on) => on.api.answer(kind, answerWith(code)));

                await expectReaction(staged, expected, detailOf(code));
            }
        );

        it("is carried out by the control under its own name after at least one request kind", () => {
            expect(cases.filter(([, kind, expected]) => expected === name && hasProbe(kind, expected)).length).toBeGreaterThan(0);
        });
    });
});

describe("the class retryOnce", () => {
    const bench = useBench();
    const codes = reactions.classes.find((entry) => entry.name === "retryOnce")?.codes ?? [];
    const cases = codes.flatMap((code) => kinds.map((kind) => [code, kind, expectedReaction(kind, code)] as const));
    const retried = cases.filter(([, , expected]) => expected === "retryOnce");

    it("has codes, and every one of them is thrown by the guard", () => {
        expect(codes.length).toBeGreaterThan(0);
        expect(retried.length).toBeGreaterThan(0);
        for (const code of codes) {
            expect(guardCodes).toContain(code);
        }
    });

    it.each(cases)("%s after %s is %s", (code, kind, expected) => {
        expect(reactionToCode(kind, code)).toBe(expected);
    });

    it.each(retried)("%s after %s: the request is created once more, and its answer counts", async (code, kind) => {
        const staged = await stage(bench(), kind, (on) => on.api.answer(kind, exception(code)).answer(kind, doneFor(kind)));
        const creates = createsOf(staged.on, kind, staged.mark);

        expect(creates).toHaveLength(2);
        expect(creates[0]?.id).toBe(creates[1]?.id);
        expect(creates[1]?.row).toEqual(creates[0]?.row);
        await expectReaction(staged, null, detailOf(null));
    });

    it.each(retried)("%s twice after %s: no third time, the request has failed", async (code, kind) => {
        const staged = await stage(bench(), kind, (on) => on.api.answer(kind, exception(code)).answer(kind, exception(code)));
        const creates = createsOf(staged.on, kind, staged.mark);

        expect(creates).toHaveLength(LIMITS.createAttempts);
        await expectReaction(staged, afterFailed(kind), detailOf(null));
    });

    it.each(cases.filter(([, , expected]) => expected !== "retryOnce"))(
        "%s after %s: not created again, and %s follows",
        async (code, kind, expected) => {
            const staged = await stage(bench(), kind, (on) => on.api.answer(kind, exception(code)));

            expect(createsOf(staged.on, kind, staged.mark)).toHaveLength(1);
            await expectReaction(staged, expected, detailOf(null));
        }
    );
});

describe("a registration the plug-in puts off", () => {
    it("is told by the class of the code, because its reaction is the one of a request that failed", () => {
        const putOff = reactions.classes.find((entry) => entry.name === "later")?.codes ?? [];

        for (const code of knownCodes) {
            expect({ code, isPutOff: isPutOff({ kind: "rejected", code, result: {}, from: "row" }) }).toEqual({
                code,
                isPutOff: putOff.includes(code),
            });
        }
        expect(isPutOff({ kind: "failed", cause: "transport" })).toBe(false);
    });
});

describe("the default for a code no class names", () => {
    const bench = useBench();
    const codes = [
        [NAMED_DEFAULT_CODE, false],
        [NAMED_DEFAULT_GUARD_CODE, true],
        [UNKNOWN_CODE, false],
        [UNKNOWN_CODE, true],
    ] as const;
    const cases = codes.flatMap(([code, asError]) =>
        kinds.map((kind) => [code, asError ? "as an error" : "in the row", kind, expectedReaction(kind, code), asError] as const)
    );

    it("is one reaction for every such code, known or not", () => {
        for (const [code] of codes) {
            expect(classOf(code)).toBe("default");
        }
    });

    it.each(cases)("%s %s after %s is %s", (code, _how, kind, expected) => {
        expect(reactionToCode(kind, code)).toBe(expected);
    });

    it.each(cases.filter(([, , kind, expected]) => hasProbe(kind, expected)))(
        "%s %s after %s: the control does what %s says, without sending the request again",
        async (code, _how, kind, expected, asError) => {
            const staged = await stage(bench(), kind, (on) => on.api.answer(kind, answerWith(code, asError)));

            expect(createsOf(staged.on, kind, staged.mark)).toHaveLength(1);
            await expectReaction(staged, expected, detailOf(code));
        }
    );
});

describe("the request kinds that answer some classes differently", () => {
    it.each(reactions.overrides.map((row) => [row.request, row.reaction, row.classes] as const))(
        "%s answers with %s instead of every class the contract lists",
        (kind, reaction, classes) => {
            for (const name of classes) {
                const codes = name === "default" ? [NAMED_DEFAULT_CODE, UNKNOWN_CODE] : (reactions.classes.find((entry) => entry.name === name)?.codes ?? []);

                expect({ name, codes: codes.length > 0 }).toEqual({ name, codes: true });
                for (const code of codes) {
                    expect({ code, reaction: reactionToCode(kind as RequestKindM2, code) }).toEqual({ code, reaction });
                }
            }
        }
    );

    it("leaves every other class of these kinds as it is", () => {
        for (const row of reactions.overrides) {
            for (const entry of reactions.classes.filter((candidate) => !row.classes.includes(candidate.name))) {
                for (const code of entry.codes) {
                    expect({ kind: row.request, code, reaction: reactionToCode(row.request as RequestKindM2, code) }).toEqual({
                        kind: row.request,
                        code,
                        reaction: entry.name,
                    });
                }
            }
        }
    });
});

describe("a request without a result", () => {
    const bench = useBench();
    const cases = kinds.map((kind) => [kind, afterFailed(kind)] as const);

    it.each(cases)("%s is followed by %s", (kind, expected) => {
        expect(reactionToFailure(kind)).toBe(expected);
        for (const cause of ["transport", "incomplete", "status"] as const) {
            expect(reactionTo(kind, { kind: "failed", cause })).toBe(expected);
        }
    });

    it.each(cases)("%s that nobody answers: the control does what %s says", async (kind, expected) => {
        const staged = await stage(bench(), kind, (on) => on.api.faultAlways(kind, UNANSWERED), LONGEST_REQUEST + 1000);

        await expectReaction(staged, expected, detailOf(null));
    });

    it.each(cases)("%s whose result lacks its fields: the same, %s", async (kind, expected) => {
        const staged = await stage(bench(), kind, (on) => on.api.answer(kind, { outcome: "done", result: {} }));

        await expectReaction(staged, expected, detailOf(null));
    });

    it.each(cases)("%s whose row says rejected without a code: the same, %s", async (kind, expected) => {
        const staged = await stage(bench(), kind, (on) => on.api.answer(kind, rejected("")));

        await expectReaction(staged, expected, detailOf(null));
    });
});

describe("the plug-in is not active", () => {
    const bench = useBench();

    it("means the page is off, whatever the request", () => {
        for (const kind of kinds) {
            expect(reactionTo(kind, { kind: "pluginInactive" })).toBe("pageOff");
        }
    });

    it.each(kinds)("is seen at a %s: the row is deleted and nothing more is sent on the page", async (kind) => {
        const staged = await stage(bench(), kind, (on) => {
            on.api.pluginActive = false;
        });

        expect(staged.on.api.rowIds).toEqual([]);
        await expectReaction(staged, "pageOff", { code: null, pluginInactive: true });
    });
});

describe("a request that was done or cancelled", () => {
    it("asks for no reaction", () => {
        for (const kind of kinds) {
            expect(reactionTo(kind, { kind: "done", result: {}, outputColumns: {} })).toBeNull();
            expect(reactionTo(kind, { kind: "cancelled" })).toBeNull();
        }
    });
});
