/**
 * A blank between a name and the word it is put next to.
 *
 * A double click selects a name and nothing around it, and a drop lands right
 * in front of a word or right behind one. "@Dana Winterund" mentions nobody, and
 * nothing would say so. So what is pasted or dropped gets a blank at each end
 * where a mention takes one to stay one. A name that would mean somebody else
 * with the words next to it is left as it is.
 */
import { ChangeSet, EditorState } from "@codemirror/state";
import type { Extension, Transaction } from "@codemirror/state";

import { readMentions } from "../../domain/mentionDirectory";
import type { MentionDirectory } from "../../domain/mentionTypes";
import { columnLength, columnLimit, fieldReader, fieldReading, keepingApart, readingAfter } from "../fieldState";
import { behindSigns } from "../formatting/wrapped";
import { readAs } from "../formatting/written";
import { mentions } from "./tracking";

/** The ways text comes from somewhere else. What is typed next to a name is meant to be there. */
const WAYS = ["input.paste", "input.drop", "move.drop"];

type Count = ReadonlyMap<string, number>;

function countOf(people: readonly { readonly userId: string }[]): Count {
    const count = new Map<string, number>();
    for (const { userId } of people) {
        count.set(userId, (count.get(userId) ?? 0) + 1);
    }
    return count;
}

/** How many of the people who should be mentioned are, less those who should not. */
function rightOnes(expected: Count, state: EditorState): number {
    let right = 0;
    for (const [userId, count] of countOf(state.field(mentions).spans.map(({ person }) => person))) {
        const wanted = Math.min(count, expected.get(userId) ?? 0);
        right += wanted - (count - wanted);
    }
    return right;
}

/** Who is mentioned in what a change leaves of the text, and in what it brings. */
function expectedOf(asked: Transaction, known: MentionDirectory): Count {
    const { startState } = asked;
    const read = startState.facet(fieldReader);
    const reason = startState.field(fieldReading).kind === "plain" ? "unformatted" : null;
    const taken: { from: number; to: number }[] = [];
    const texts: string[] = [];
    asked.changes.iterChanges((from, to, _from, _to, inserted) => {
        taken.push({ from, to });
        texts.push(inserted.toString());
    });
    texts.push(startState.changes(taken).apply(startState.doc).toString());
    return countOf(texts.flatMap((text) => readMentions(read(text, reason).plainText, known)).map(({ person }) => person));
}

function withBlanks(asked: Transaction): Transaction {
    const { known } = asked.startState.field(mentions);
    if (!asked.docChanged || known.length === 0 || !WAYS.some((event) => asked.isUserEvent(event))) {
        return asked;
    }
    const { newDoc } = asked;
    const kind = readingAfter(asked).kind;
    let places: number[] = [];
    asked.changes.iterChangedRanges((_from, _to, from, to) => {
        // Formatted text ends with a word, and not with a blank.
        const end = kind === "formatted" ? behindSigns(readAs(newDoc.toString()), to) : to;
        places.push(...(from < to ? [from, end] : []));
    });
    const expected = expectedOf(asked, known);
    const at = (blanks: readonly number[]): Transaction => {
        const changes = ChangeSet.of(
            blanks.map((from) => ({ from, insert: " " })),
            newDoc.length,
        );
        // Whoever goes on writing behind a name does so behind the blank, as after a pick.
        const { main } = asked.newSelection;
        const selection = main.empty ? { selection: { anchor: changes.mapPos(main.head, 1) } } : {};
        return asked.startState.update({ filter: false }, asked, { changes, sequential: true, ...selection });
    };
    const score = (blanks: readonly number[]): number => rightOnes(expected, at(blanks).state);
    const most = score(places);
    if (most <= rightOnes(expected, asked.state)) {
        return asked;
    }
    for (const place of places) {
        const fewer = places.filter((one) => one !== place);
        places = score(fewer) < most ? places : fewer;
    }
    const spaced = at(places);
    const { kind: now, plainText } = spaced.state.field(fieldReading);
    return kind === now && columnLength(plainText) <= (asked.startState.facet(columnLimit) ?? Infinity) ? spaced : asked;
}

/** The same change, and nothing worse than it where this cannot be found out. */
function apart(asked: Transaction): Transaction {
    try {
        return withBlanks(asked);
    } catch {
        return asked;
    }
}

export const namesApart: Extension = [keepingApart.of(apart), EditorState.transactionFilter.of(apart)];
