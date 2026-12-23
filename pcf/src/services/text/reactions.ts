/**
 * What the control does after a request, looked up in the contract.
 *
 * Nothing is decided here. The table is `client.reactions` of the contract,
 * copied into `contract.ts`: the classes of codes, the request kinds that
 * answer some classes differently, what follows a request without a result,
 * and the default for every code no class names — one the control has never
 * heard of included.
 */
import {
    AFTER_FAILED,
    DEFAULT_CLASS,
    DEFAULT_REACTION,
    PLUGIN_INACTIVE_REACTION,
    REACTION_CLASSES,
    REACTION_OVERRIDES,
} from "./contract";
import type { Reaction, RequestKind } from "./contract";
import type { PageOffCause } from "./pageMemory";
import type { RequestOutcome } from "./transport";

/** What an outcome that turns the page off says about why. */
export function pageOffCauseOf(outcome: RequestOutcome): PageOffCause {
    return {
        pluginInactive: outcome.kind === "pluginInactive",
        code: outcome.kind === "rejected" ? outcome.code : null,
    };
}

/** The reaction to a code the plug-in answered a request of this kind with. */
export function reactionToCode(kind: RequestKind, code: string): Reaction {
    const named = REACTION_CLASSES.find((candidate) => candidate.codes.includes(code));
    const className = named?.name ?? DEFAULT_CLASS;
    const override = REACTION_OVERRIDES.find(
        (candidate) => candidate.request === kind && candidate.classes.includes(className)
    );
    return override?.reaction ?? named?.name ?? DEFAULT_REACTION;
}

/** The reaction to a request of this kind that has no result. */
export function reactionToFailure(kind: RequestKind): Reaction {
    return AFTER_FAILED[kind];
}

/**
 * The reaction to the outcome of a request, or null when there is nothing to
 * react to: the request was done, or nobody is waiting for it any more.
 */
export function reactionTo(kind: RequestKind, outcome: RequestOutcome): Reaction | null {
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
