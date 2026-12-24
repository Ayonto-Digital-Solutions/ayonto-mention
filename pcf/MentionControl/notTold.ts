/**
 * What the plug-in said about people who were picked and will not hear of it,
 * as reasons there are words for. A code is nothing the user could read.
 */
import type { MentionNotTold } from "../src/domain/mentionTypes";
import type { NotTold, NotToldReason } from "../src/editor/fieldView";

const REASONS: ReadonlyMap<string, NotToldReason> = new Map([
    ["RECIPIENT_INVALID", "account"],
    ["LIMIT_COOLDOWN", "recently"],
    ["LIMIT_RECIPIENTS_FIELD", "field-full"],
    ["LIMIT_INITIATOR_HOUR", "hour-full"],
    ["NOT_AVAILABLE", "not-available"],
    ["MENTIONS_DISABLED", "turned-off"],
]);

/** Everybody the same is to be said about, together, in the order the reasons came up. */
export function groupNotTold(notTold: readonly MentionNotTold[]): readonly NotTold[] {
    const groups = new Map<NotToldReason, string[]>();
    for (const { person, code } of notTold) {
        const reason = REASONS.get(code) ?? "other";
        const names = groups.get(reason) ?? [];
        groups.set(reason, [...names, person.name]);
    }
    return [...groups].map(([reason, names]) => ({ reason, names }));
}
