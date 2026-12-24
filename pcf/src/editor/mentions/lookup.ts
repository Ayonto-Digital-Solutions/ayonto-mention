/**
 * Looks people up for what stands behind the "@".
 *
 * One question at a time. What is typed while an answer is on its way is asked
 * when that answer is there, and only the newest of it. An answer counts for the
 * question it was given to and for no other.
 */
import type { EditorState } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { PluginValue, ViewUpdate } from "@codemirror/view";

import type { MentionStrings } from "../../domain/mentionTypes";
import type { UserSearchProvider } from "../../domain/userSearch";
import { canMention, mentionConfig } from "./config";
import { openQuery, picker, setAnswer } from "./pickerState";
import type { Answer } from "./pickerState";

/**
 * How long the typing has to settle before people are looked up, in
 * milliseconds. Long enough that a name is not searched letter by letter, short
 * enough that the list still follows the caret.
 */
export const LOOKUP_DELAY = 250;

async function ask(search: UserSearchProvider, query: string): Promise<Answer> {
    try {
        const { users, hasMore } = await search.search(query);
        return { kind: "found", users, hasMore };
    } catch {
        // The error is dropped on purpose: it can carry the address of the
        // environment, and there is nothing in it for the user.
        return { kind: "failed" };
    }
}

/** What is read out when an answer is there. */
function spoken(answer: Answer, strings: MentionStrings): readonly string[] {
    if (answer.kind === "failed") {
        return [strings.searchFailed];
    }
    if (answer.users.length === 0) {
        return [strings.noMatches];
    }
    return [strings.peopleFound(answer.users.length), ...(answer.hasMore ? [strings.moreMatches] : [])];
}

/** What is asked for and has no answer yet. */
function unanswered(state: EditorState): string | null {
    const value = state.field(picker);
    return value?.answer === null ? openQuery(value) : null;
}

class Lookup implements PluginValue {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private isAsking = false;
    private isGone = false;

    public constructor(private readonly view: EditorView) {}

    public update(update: ViewUpdate): void {
        const query = unanswered(update.state);
        if (query === unanswered(update.startState)) {
            return;
        }
        this.stopWaiting();
        if (query !== null) {
            this.timer = setTimeout(() => {
                this.timer = null;
                void this.look();
            }, LOOKUP_DELAY);
        }
    }

    public destroy(): void {
        this.isGone = true;
        this.stopWaiting();
    }

    private stopWaiting(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }

    /** What to ask now. Nothing while the typing has not settled. */
    private get next(): string | null {
        const { state } = this.view;
        return this.isGone || this.timer !== null || !canMention(state) ? null : unanswered(state);
    }

    private async look(): Promise<void> {
        const setup = this.view.state.facet(mentionConfig)?.setup;
        if (this.isAsking || setup === undefined) {
            return;
        }
        this.isAsking = true;
        for (let query = this.next; query !== null; query = this.next) {
            const answer = await ask(setup.search, query);
            if (!this.isGone && query === unanswered(this.view.state)) {
                this.view.dispatch({
                    effects: [
                        setAnswer.of({ query, answer }),
                        ...spoken(answer, setup.strings).map((text) => EditorView.announce.of(text)),
                    ],
                });
            }
        }
        this.isAsking = false;
    }
}

export const lookup = ViewPlugin.fromClass(Lookup);
