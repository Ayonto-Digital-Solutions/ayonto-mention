/**
 * Who is mentioned in a plain text.
 *
 * A mention has no sign of its own in the text. It is the "@name" of somebody
 * the field knows, at a place where a mention may begin and end; the directory
 * says who that name is. So the question who is mentioned is always answered
 * from two things, the text and the people known, and always by `readMentions`:
 * for what is shown as a mention, for what one press of a key deletes, and for
 * what is stored and registered.
 *
 * Where a mention may begin and end is said in `mentionText.ts`, once.
 *
 * Nothing here knows the editor, React or Dataverse.
 */
import { endsMention, opensMention } from "./mentionText";
import type { MentionDirectory, MentionPerson, MentionPlace, MentionRefusal, ReadMentions } from "./mentionTypes";
import { canonicalPlainText } from "./plainText";

/**
 * A name in the capitals the plain text writes a level 1 heading in.
 *
 * One character at a time, as the plain text does it, because the capital of a
 * character can be longer than the character: "Weiß" becomes "WEISS".
 */
export function headingCapitals(name: string): string {
    let capitals = "";
    for (const character of name) {
        capitals += character.toUpperCase();
    }
    return capitals;
}

/** One way a person can stand in a text. */
interface WrittenName {
    readonly text: string;
    readonly person: MentionPerson;
}

/**
 * Every way the people known can stand in a text, in the order they are tried:
 * the longest first, a name as it is written before one in capitals, and then
 * whoever is known first. The first one that fits a place is the one meant.
 *
 * A name nobody could have written is left out: an empty one, and one with a
 * line break, because a mention stands on one line.
 */
function writtenNames(known: MentionDirectory): readonly WrittenName[] {
    const usable = known.filter(({ name }) => name !== "" && !/[\r\n]/.test(name));
    const written = usable.map((person) => ({ text: person.name, person }));
    const capitals = usable.map((person) => ({ text: headingCapitals(person.name), person }));
    // Sorting keeps the order of what is equally long.
    return [...written, ...capitals].sort((left, right) => right.text.length - left.text.length);
}

/**
 * Every place in a plain text where somebody known is mentioned, in the order
 * of the text. See `ReadMentions` for the rule, and `testvectors/mention-text.json`
 * for its cases.
 *
 * Reading goes on behind a name that was found: an "@" inside the name of
 * somebody mentions nobody else.
 */
export const readMentions: ReadMentions = (plainText, known) => {
    const places: MentionPlace[] = [];
    let names: readonly WrittenName[] | null = null;
    for (let at = plainText.indexOf("@"); at !== -1; at = plainText.indexOf("@", at + 1)) {
        if (!opensMention(plainText, at)) {
            continue;
        }
        names ??= writtenNames(known);
        const found = names.find(
            ({ text }) => plainText.startsWith(text, at + 1) && endsMention(plainText, at + 1 + text.length),
        );
        if (found !== undefined) {
            const end = at + 1 + found.text.length;
            places.push({ start: at, end, person: found.person });
            at = end - 1;
        }
    }
    return places;
};

/** Whether two ids are those of one user. The platform writes them in small letters, others may not. */
export function isSameUser(left: string, right: string): boolean {
    return left.toLowerCase() === right.toLowerCase();
}

/**
 * The people a text mentions, each once, in the order they first stand in it:
 * the directory that belongs to the text. Somebody who stands there under two
 * names is in it under the first.
 */
export function peopleIn(places: readonly MentionPlace[]): MentionDirectory {
    const seen = new Set<string>();
    const people: MentionPerson[] = [];
    for (const { person } of places) {
        const id = person.userId.toLowerCase();
        if (!seen.has(id)) {
            seen.add(id);
            people.push(person);
        }
    }
    return people;
}

/** Whether two directories name the same people by the same names, in the same order. */
export function isSameDirectory(left: MentionDirectory, right: MentionDirectory): boolean {
    return (
        left.length === right.length &&
        left.every((person, index) => person.name === right[index]?.name && person.userId === right[index].userId)
    );
}

/** The longest name a directory takes, in UTF-16 units: section 5.3 of the data contract. */
export const MAX_NAME_LENGTH = 200;

/**
 * The name somebody is mentioned by: their display name in the one form plain
 * text has, so that it is found again in the text it is written into. Null for
 * one that could not be: an empty one, one that is too long, and one with a line
 * break.
 */
export function mentionName(displayName: string): string | null {
    const name = canonicalPlainText(displayName.trim());
    return name === "" || name.length > MAX_NAME_LENGTH || name.includes("\n") ? null : name;
}

/**
 * Whether two names cannot be told apart in every text. Names that differ in
 * capitals alone look the same in a level 1 heading.
 */
function isSameName(left: string, right: string): boolean {
    return headingCapitals(left) === headingCapitals(right);
}

/**
 * Why somebody cannot be mentioned next to the people who stand in the text
 * already, or null when they can.
 */
export function refusalBeside(
    person: MentionPerson,
    standing: MentionDirectory,
    maxPeople: number,
): Extract<MentionRefusal, "same-name" | "too-many"> | null {
    if (standing.some((other) => !isSameUser(other.userId, person.userId) && isSameName(other.name, person.name))) {
        return "same-name";
    }
    const stands = standing.some((other) => isSameUser(other.userId, person.userId));
    const people = new Set(standing.map((other) => other.userId.toLowerCase())).size;
    return !stands && people >= maxPeople ? "too-many" : null;
}

/**
 * The people known once somebody was picked. Whoever else was known by that name
 * is not meant by it any more: they do not stand in the text, or the pick would
 * have been refused.
 */
export function knownWith(known: MentionDirectory, person: MentionPerson): MentionDirectory {
    const others = known.filter(
        (other) =>
            other.name !== person.name && (isSameUser(other.userId, person.userId) || !isSameName(other.name, person.name)),
    );
    return [...others, person];
}

/** The people known, and those of a directory whose names nobody of them has. */
export function knownBesides(known: MentionDirectory, directory: MentionDirectory): MentionDirectory {
    const others = directory.filter(({ name }) => !known.some((person) => isSameName(person.name, name)));
    return others.length === 0 ? known : [...known, ...others];
}
