/**
 * What the picker of one editor is built from, where every part of it can ask.
 */
import { Facet, StateEffect } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";

import type { MentionSetup } from "../../domain/mentionTypes";
import { isLocked } from "../lock";

export interface MentionConfig {
    readonly setup: MentionSetup;
    /** The id of the list of people. Every picker has its own, because a form can show many. */
    readonly listId: string;
    /**
     * The newest question, settled once it is answered. It outlives the state of
     * the editor: one that is given another text starts anew, and the question
     * of before may still be on its way.
     */
    readonly lane: { last: Promise<unknown> };
}

export const mentionConfig = Facet.define<MentionConfig, MentionConfig | null>({
    combine: (values) => values[0] ?? null,
});

/** Whether somebody can be mentioned here now: the field may change, and mentions are on. */
export function canMention(state: EditorState): boolean {
    return !isLocked(state) && state.facet(mentionConfig)?.setup.enabled() === true;
}

/**
 * Says that a new revision of the text was taken up which is the text the editor
 * holds already. Who belongs to it may have changed all the same.
 *
 * It stands here until the editor has it: `editor/takeOver.ts` is where whoever
 * takes a revision up says so.
 */
export const contentTakenUp = StateEffect.define<null>();
