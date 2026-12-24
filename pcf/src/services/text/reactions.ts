/**
 * What the control does after a request, looked up in the contract.
 *
 * Nothing is decided here. The table is `client.reactions` of the contract as
 * the second milestone has it, copied into `contract.ts`: the classes of
 * codes, the request kinds that answer some classes differently, what follows
 * a request without a result, and the default for every code no class names —
 * one the control has never heard of included.
 */
import {
    AFTER_FAILED_M2,
    AFTER_REREAD,
    DEFAULT_CLASS,
    DEFAULT_REACTION,
    PLUGIN_INACTIVE_REACTION,
    REACTION_CLASSES_M2,
    REACTION_OVERRIDES_M2,
    REREAD_CLASSES,
    REREAD_FAILED_REACTION,
    REREAD_OTHER_STATE,
} from "./contract";
import type { Reaction, ReactionM2, RequestKindM2, RereadCondition, RereadKind, RereadRow } from "./contract";
import type { PageOffCause } from "./pageMemory";
import type { FieldReading } from "./requests";
import type { RequestOutcome } from "./transport";

/** What an outcome that turns the page off says about why. */
export function pageOffCauseOf(outcome: RequestOutcome): PageOffCause {
    return {
        pluginInactive: outcome.kind === "pluginInactive",
        code: outcome.kind === "rejected" ? outcome.code : null,
    };
}

/** The reaction to a code the plug-in answered a request of this kind with. */
export function reactionToCode(kind: RequestKindM2, code: string): ReactionM2 {
    const named = REACTION_CLASSES_M2.find((candidate) => candidate.codes.includes(code));
    const className = named?.name ?? DEFAULT_CLASS;
    const override = REACTION_OVERRIDES_M2.find(
        (candidate) => candidate.request === kind && candidate.classes.includes(className)
    );
    return override?.reaction ?? named?.name ?? DEFAULT_REACTION;
}

/** The reaction to a request of this kind that has no result. */
export function reactionToFailure(kind: RequestKindM2): ReactionM2 {
    return AFTER_FAILED_M2[kind];
}

/**
 * The reaction to the outcome of a request, or null when there is nothing to
 * react to: the request was done, or nobody is waiting for it any more.
 */
export function reactionTo(kind: RequestKindM2, outcome: RequestOutcome): ReactionM2 | null {
    switch (outcome.kind) {
        case "done":
        case "cancelled":
            return null;
        case "pluginInactive":
            return PLUGIN_INACTIVE_REACTION;
        case "rejected":
            return reactionToCode(kind, outcome.code);
        case "failed":
            return reactionToFailure(kind);
    }
}

/**
 * True when the plug-in asked to wait. For most kinds that is a reaction of its
 * own, "later". A registration goes out again at the next occasion like one that
 * failed, but not before the time is up.
 */
export function isPutOff(outcome: RequestOutcome): boolean {
    return (
        outcome.kind === "rejected" &&
        REACTION_CLASSES_M2.some((candidate) => candidate.name === "later" && candidate.codes.includes(outcome.code))
    );
}

// --- after the field was read again -------------------------------------------

/**
 * True when a request ended without an answer of the plug-in, so that nobody
 * knows whether it took effect: it failed, or it still ended with a code of
 * the class the transport retries, which counts as failed.
 */
export function hadNoAnswer(outcome: RequestOutcome): boolean {
    if (outcome.kind === "failed") {
        return true;
    }
    return (
        outcome.kind === "rejected" &&
        REACTION_CLASSES_M2.some((candidate) => candidate.name === "retryOnce" && candidate.codes.includes(outcome.code))
    );
}

/**
 * The reaction to the reading after a commit or a bind that did not go
 * through, and to the one request that may be sent once more after it. Only
 * "field off" and "page off" go on applying there; every other code, and a
 * request without a result, leaves the Markdown of the session as it is.
 */
export function reactionAfterReread(outcome: RequestOutcome): Reaction | null {
    switch (outcome.kind) {
        case "done":
        case "cancelled":
            return null;
        case "pluginInactive":
            return PLUGIN_INACTIVE_REACTION;
        case "failed":
            return REREAD_FAILED_REACTION;
        case "rejected": {
            const named = REACTION_CLASSES_M2.find((candidate) => candidate.codes.includes(outcome.code))?.name;
            // The one retry was the transport's: a code of that class that still arrives has no result either.
            return (
                REREAD_CLASSES.find((applies) => applies === named && applies !== "retryOnce") ?? REREAD_FAILED_REACTION
            );
        }
    }
}

/** What the session knows about the draft whose commit or bind was not done. */
export interface RereadFacts {
    /** The request kind that was not done. */
    readonly after: RereadKind;
    /** B: the version the draft is based on; 0 when it is based on none. */
    readonly baseVersion: number;
    /** n: the sequence number of the draft. */
    readonly sequence: number;
    /** The Markdown that was stored with the draft n. */
    readonly markdown: string;
    /**
     * What comes from the session, or what it goes on from, since B: the
     * Markdown of that version as it was read, and that of every draft sent.
     */
    readonly remembered: readonly string[];
}

function holds(condition: RereadCondition, facts: RereadFacts, reading: FieldReading): boolean {
    const versioned = reading.state === "version";
    const counted = reading.state === "version" || reading.state === "plain" || reading.state === "none";
    switch (condition) {
        case "current":
            return versioned && !reading.stale;
        case "versionAboveBase":
            return counted && reading.baseVersion > facts.baseVersion;
        case "versionIsBase":
            return counted && reading.baseVersion === facts.baseVersion;
        case "markdownIsTheSessions":
            return versioned && reading.markdown === facts.markdown;
        case "markdownIsRemembered":
            return versioned && facts.remembered.includes(reading.markdown);
        case "draftSequenceIsOwn":
            return counted && reading.draftSequence === facts.sequence;
        case "draftSequenceIsOther":
            return counted && reading.draftSequence !== facts.sequence;
        case "oversize":
            return reading.state === "oversize";
    }
}

/** The row of the contract's table that the reading falls under: the first one that fits. */
export function rereadRowFor(facts: RereadFacts, reading: FieldReading): RereadRow {
    const found = AFTER_REREAD[facts.after].find((row) => row.when.every((condition) => holds(condition, facts, reading)));
    // Each table ends with this row, which has no conditions: one is always found.
    return found ?? REREAD_OTHER_STATE;
}
