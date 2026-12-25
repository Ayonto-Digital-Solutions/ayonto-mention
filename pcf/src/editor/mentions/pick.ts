/**
 * Writes the person who was picked into the text, or says why not.
 *
 * The change is made first and looked at before it is applied: whether it fits
 * the field and the column is decided by the editor, and whether the name reads
 * as that person by the one rule there is for it. A pick that fails either
 * leaves the text as it was typed. It is never cut to fit.
 */
import { isolateHistory } from "@codemirror/commands";
import type { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { isSameUser, mentionName, refusalBeside } from "../../domain/mentionDirectory";
import type { MentionPerson, MentionRefusal, MentionSetup } from "../../domain/mentionTypes";
import { escapePlainText } from "../../domain/plainTextEscape";
import type { UserSuggestion } from "../../domain/userSearch";
import { fieldReading } from "../fieldState";
import { goOnFormatting } from "../formatting/typing";
import { spaceWritten } from "./closing";
import { canMention, mentionConfig } from "./config";
import { emphasisAt } from "./emphasis";
import { finish, offered, picker, setActive, setRefusal } from "./pickerState";
import type { Picker } from "./pickerState";
import { mentions, pickOf } from "./tracking";

/** Everyone the text names, except where the pick is about to write. */
function standingBeside(state: EditorState, at: number): readonly MentionPerson[] {
    const { directory, spans } = state.field(mentions);
    const here = spans.find((span) => span.at === at)?.person;
    return [
        ...spans.filter((span) => span.at !== at).map(({ person }) => person),
        ...directory.filter((person) => here === undefined || !isSameUser(person.userId, here.userId)),
    ];
}

/**
 * Where the space behind a name belongs: behind the signs that end bold text
 * and its like right there. "**@Dana **" is not bold, and nobody is mentioned
 * behind two asterisks.
 */
function placeOfSpace(state: EditorState, { at, to }: Picker): number {
    let place = to;
    for (const emphasis of emphasisAt(state, at, to)) {
        if (emphasis.insideFrom <= at && emphasis.insideTo === place) {
            place = emphasis.to;
        }
    }
    return place;
}

/**
 * The ways a name can be spelled in the document, in the order they are tried.
 * The last one is the name as it is: in a block of HTML a backslash hides
 * nothing and would be read as a part of the name.
 */
function spellingsOf(state: EditorState, name: string): readonly string[] {
    return state.field(fieldReading).kind === "plain"
        ? [name]
        : [escapePlainText(name, "light", false), escapePlainText(name, "full", false), name];
}

/** The change that writes a person as the document spells their name. */
function writing(state: EditorState, value: Picker, person: MentionPerson, spelling: string): Transaction {
    const { at, to } = value;
    const place = placeOfSpace(state, value);
    const space = state.doc.sliceString(place, place + 1) === " " ? "" : " ";
    const { effect, annotation } = pickOf(state, person);
    const behindName = at + 1 + spelling.length + (place - to);
    const changes = state.changes([
        { from: at, to, insert: `@${spelling}` },
        { from: place, insert: space },
    ]);
    return state.update({
        changes,
        // Behind the space: the one this writes, or the one that is there.
        selection: { anchor: behindName + 1 },
        effects: [
            effect,
            finish.of(null),
            spaceWritten(behindName),
            // Bold text goes on behind a name as it does behind any other word.
            ...goOnFormatting(state, changes.apply(state.doc).toString(), behindName + 1),
        ],
        // One pick, one step back, and the name that was typed is there again.
        annotations: [annotation, isolateHistory.of("full")],
        userEvent: "input.complete",
        scrollIntoView: true,
    });
}

/**
 * Whether everybody the text names besides what is written is still named by it,
 * at the same place. "@Dana" in front of a "Winter" means somebody else as soon as
 * there is a Dana Winter to be meant.
 */
export function keepsOthers(
    state: EditorState,
    { changes, state: after }: Transaction,
    { at, to }: { readonly at: number; readonly to: number },
): boolean {
    const { spans } = after.field(mentions);
    return state
        .field(mentions)
        .spans.filter((span) => span.to <= at || to <= span.from)
        .every(({ at: before, person }) => {
            const now = spans.find((span) => span.at === changes.mapPos(before, 1));
            return now !== undefined && isSameUser(now.person.userId, person.userId);
        });
}

/** The change that writes somebody into the text, or why there is none. */
function pickFor(
    state: EditorState,
    setup: MentionSetup,
    value: Picker,
    user: UserSuggestion,
): Transaction | MentionRefusal {
    const name = mentionName(user.name);
    if (name === null) {
        return "unusable-name";
    }
    const person: MentionPerson = { name, userId: user.id };
    const refusal = refusalBeside(person, standingBeside(state, value.at), setup.maxPeople);
    if (refusal !== null) {
        return refusal;
    }
    for (const spelling of spellingsOf(state, name)) {
        const transaction = writing(state, value, person, spelling);
        const { kind } = transaction.state.field(fieldReading);
        if (!transaction.docChanged || kind !== state.field(fieldReading).kind) {
            return "too-long";
        }
        const there = transaction.state.field(mentions).spans.find((span) => span.at === value.at);
        // With the words behind it the name can be the longer one of somebody else.
        const isMeant = there !== undefined && isSameUser(there.person.userId, person.userId);
        if (isMeant && keepsOthers(state, transaction, value)) {
            return transaction;
        }
    }
    return "read-otherwise";
}

/** Picks one of the people offered. Returns false when there is nobody at this place of the list. */
export function pickPerson(view: EditorView, index: number): boolean {
    const { state } = view;
    const value = state.field(picker);
    const setup = state.facet(mentionConfig)?.setup;
    const user = offered(value)[index];
    if (value === null || setup === undefined || user === undefined) {
        return false;
    }
    if (!canMention(state)) {
        // Turned off while the list was there.
        view.dispatch({ effects: finish.of(null) });
        return true;
    }
    const result = pickFor(state, setup, value, user);
    if (typeof result === "string") {
        view.dispatch({
            effects: [
                // The mouse can choose another one than the keys did.
                setActive.of(index),
                setRefusal.of(result),
                EditorView.announce.of(setup.strings.refusals[result]),
            ],
        });
    } else {
        view.dispatch(result);
    }
    return true;
}
