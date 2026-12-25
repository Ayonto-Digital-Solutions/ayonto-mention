/**
 * What the picker of one editor is built from, where every part of it can ask.
 */
import { Facet } from "@codemirror/state";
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

/**
 * Whether somebody can be mentioned here now: the field may change, and mentions
 * are on. Nobody can where that is not to be found out. The button above the
 * text asks this, too, and the text must not be lost over the answer.
 */
export function canMention(state: EditorState): boolean {
    if (isLocked(state)) {
        return false;
    }
    try {
        return state.facet(mentionConfig)?.setup.enabled() === true;
    } catch {
        return false;
    }
}
