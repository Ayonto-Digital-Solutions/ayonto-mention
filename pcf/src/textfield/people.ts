/**
 * Whom a field mentions, and whom the user picked and has to be told of it.
 *
 * Two things are kept apart here. Everyone whose name stands in the text is
 * part of what is stored, whoever mentioned them and whenever. Told is only
 * who was picked in this session (contract, section 10.5): nobody is because a
 * field was opened, read again or changed from outside.
 *
 * Nothing in here sends anything or knows the state of the field; the
 * controller asks and does.
 */
import { canonicalPlainText } from "../domain/plainText";
import { MAX_NAME_LENGTH, isSameUser, peopleIn, readMentions } from "../domain/mentionDirectory";
import type { MentionDirectory, MentionNotTold, MentionPerson } from "../domain/mentionTypes";
import { isDataverseId, normalizeDataverseId } from "../domain/recordContext";

/** Everyone a plain text mentions, of the people known: the directory that belongs to it. */
export function directoryOf(plainText: string, known: MentionDirectory): MentionDirectory {
    return peopleIn(readMentions(plainText, known));
}

/**
 * Everyone known from two sides. A name stands for one person: where both know
 * somebody else by it, the first one counts. Large and small letters do not
 * make two names of one (contract, section 5.3).
 */
export function knownFrom(first: MentionDirectory, second: MentionDirectory): MentionDirectory {
    const known: MentionPerson[] = [];
    const owners = new Map<string, string>();
    for (const person of [...first, ...second]) {
        const key = person.name.toLowerCase();
        const owner = owners.get(key) ?? person.userId;
        owners.set(key, owner);
        if (isSameUser(owner, person.userId) && !known.some(({ name }) => name === person.name)) {
            known.push(person);
        }
    }
    return known;
}

/**
 * People as the picker reports them, in the form they are stored in. The
 * plug-in refuses a draft with an entry it cannot take, and with that the
 * whole page would be off: such an entry is left out.
 */
export function usablePeople(people: MentionDirectory): MentionDirectory {
    return people
        .map(({ name, userId }) => ({ name: canonicalPlainText(name), userId: normalizeDataverseId(userId) }))
        .filter(({ name, userId }) => name !== "" && name.length <= MAX_NAME_LENGTH && isDataverseId(userId));
}

/** Whether somebody is among these people. */
export function isIn(people: MentionDirectory, person: MentionPerson): boolean {
    return people.some((entry) => isSameUser(entry.userId, person.userId));
}

/**
 * When somebody is registered (contract, `client.mentions.when`): the time of
 * grace is over, or the form was saved or the field left, which ends it. The
 * first save of a record that was new is an occasion of its own: before it
 * there was no record anybody could have been mentioned in.
 */
export type Occasion = "graceOver" | "now" | "firstSave";

/** Somebody the user picked and who is still to be registered. */
export interface Pick {
    readonly person: MentionPerson;
    /** The scheduler's time at which the time of grace is over; null once it was, or was not waited for. */
    dueAt: number | null;
    /**
     * How many occasions there were that nothing was made of yet. The form can
     * be saved and the field left at the same moment: that is one registration,
     * also where it has no answer, so it uses all of them up. Where nothing can
     * be sent for one of them, the others still count: a record can get its id
     * in between.
     */
    occasions: number;
    /** True while the registration is under way. */
    isSending: boolean;
    /** True while it is open which record they were picked for: only a save that proves it is an occasion (`hold`). */
    isHeld: boolean;
}

/**
 * Who was picked in this loading of the form, until they are registered or it
 * is known that they will not be. The session of a field that is read again
 * takes it over from the one before.
 */
export class PickedPeople {
    private picks: readonly Pick[] = [];
    private left: readonly MentionNotTold[] = [];
    /** "Later": the scheduler's time before which nobody is registered. */
    private notBefore: number | null = null;
    private isOff: boolean;

    /** @param off Whether the plug-in said already that nobody can be mentioned here. */
    constructor(off = false) {
        this.isOff = off;
    }

    /** True once nobody can be mentioned here any more. It holds until the form is loaded again. */
    get off(): boolean {
        return this.isOff;
    }

    /** Those who will not be told, with the reason. */
    get notTold(): readonly MentionNotTold[] {
        return this.left;
    }

    /**
     * The user picked somebody. Whoever is picked again before their turn came
     * is one pick, and its time of grace begins anew. A registration that is
     * under way is not taken back, and this one follows it: the person can
     * have been taken out of the text and put in again.
     */
    add(person: MentionPerson, dueAt: number): void {
        if (isIn(this.left.map((entry) => entry.person), person)) {
            this.left = this.left.filter((entry) => !isSameUser(entry.person.userId, person.userId));
        }
        if (this.isOff) {
            return;
        }
        this.picks = [
            ...this.picks.filter((pick) => pick.isSending || !isSameUser(pick.person.userId, person.userId)),
            { person, dueAt, occasions: 0, isSending: false, isHeld: false },
        ];
    }

    /** The next moment a time of grace is over; null when nobody waits for one. */
    get nextDue(): number | null {
        const times = this.picks.flatMap((pick) => (pick.isSending || pick.dueAt === null ? [] : [pick.dueAt]));
        return times.length === 0 ? null : Math.min(...times);
    }

    /**
     * Whose turn it is. Their time of grace is over with that: who is not
     * registered now, because the name does not stand in the text or because
     * there is no record yet, waits for the form to be saved or the field to
     * be left.
     *
     * @param inSaved Whom the text mentions that the form saved, where that is the occasion and it is known. The user
     * can have typed on since: for whoever does not stand in it the time of grace goes on. With the first save it is
     * nobody else's turn, also where their time is over: the record was not saved with them. The next occasion is theirs.
     */
    turn(occasion: Occasion, now: number, inSaved: MentionDirectory | null = null): readonly Pick[] {
        const due = this.picks.filter(({ isSending, isHeld, dueAt, person }) => {
            if (isSending || isHeld) {
                return false;
            }
            const isOver = dueAt !== null && dueAt <= now;
            const isMeant = inSaved === null || isIn(inSaved, person);
            switch (occasion) {
                case "graceOver":
                    return isOver;
                case "firstSave":
                    return isMeant;
                case "now":
                    return isOver || dueAt === null || isMeant;
            }
        });
        const isPutOff = this.isPutOff(now);
        for (const pick of due) {
            pick.dueAt = null;
            pick.occasions += isPutOff ? 0 : 1;
        }
        return isPutOff ? [] : due;
    }

    /**
     * Those of these people who are still to be registered when the field is
     * left for good. There is no occasion after that one. A registration that
     * is under way is among them, because it can still turn out to have failed.
     */
    lastTurn(inText: MentionDirectory): readonly Pick[] {
        const due = this.picks.filter((pick) => isIn(inText, pick.person));
        for (const pick of due) {
            pick.occasions = Math.max(1, pick.occasions);
        }
        return due;
    }

    /**
     * It is open which record those were picked for who wait now. It is not
     * their turn before `release`, or before the field is left for good.
     * Whoever is picked from here on is not among them.
     */
    hold(): void {
        for (const pick of this.picks) {
            pick.dueAt = null;
            pick.isHeld = true;
        }
    }

    /** It is known now. */
    release(): void {
        for (const pick of this.picks) {
            pick.isHeld = false;
        }
    }

    /** Whether the plug-in asked to wait, and the time is not up. */
    isPutOff(now: number): boolean {
        return this.notBefore !== null && now < this.notBefore;
    }

    /** Whether it is still the turn of a pick: it can have been registered, picked anew or be over meanwhile. */
    isDue(pick: Pick): boolean {
        return pick.occasions > 0 && !pick.isSending && this.picks.includes(pick);
    }

    /** Whether somebody of these people is still to be registered. */
    isPending(people: MentionDirectory): boolean {
        return this.picks.some((pick) => pick.isSending || isIn(people, pick.person));
    }

    /** Nothing is sent for this occasion after all: the next one asks again. */
    skip(pick: Pick): void {
        pick.occasions = Math.max(0, pick.occasions - 1);
    }

    /** The registration goes out. */
    send(pick: Pick): void {
        pick.occasions = 0;
        pick.isSending = true;
    }

    /** The registration is through, and nothing follows it. */
    done(pick: Pick): void {
        this.picks = this.picks.filter((entry) => entry !== pick);
    }

    /**
     * It did not go through. The next occasion tries again.
     *
     * @param notBefore The scheduler's time before which nobody is registered; null when nobody has to wait.
     */
    again(pick: Pick, notBefore: number | null): void {
        pick.isSending = false;
        this.notBefore = notBefore ?? this.notBefore;
        // Picked anew while it was under way: then that pick is the one that waits.
        if (this.picks.some((entry) => entry !== pick && isSameUser(entry.person.userId, pick.person.userId))) {
            this.done(pick);
        }
    }

    /**
     * They will not hear of it, and the user is told why, as long as the name
     * stands in the text.
     *
     * @param code The code the plug-in gave; null when it gave none, and there is nothing to say about the person.
     */
    refuse(pick: Pick, code: string | null, inText: MentionDirectory): void {
        this.done(pick);
        if (code !== null && isIn(inText, pick.person)) {
            this.leaveOut(pick.person, code);
        }
    }

    /**
     * Nobody is registered for this field any more. Everybody who still waits
     * and stands in the text will not hear of it either. A registration that is
     * under way can have taken effect: nothing is said about that one.
     */
    turnOff(code: string | null, inText: MentionDirectory): void {
        this.isOff = true;
        for (const pick of this.picks) {
            if (pick.isSending) {
                this.done(pick);
            } else {
                this.refuse(pick, code, inText);
            }
        }
    }

    /** Nobody who was picked so far is registered. Who still waits and stands in the text is said not to hear of it. */
    refuseAll(code: string, inText: MentionDirectory): void {
        for (const pick of this.picks) {
            this.refuse(pick, code, inText);
        }
    }

    /** Whoever does not stand in the text any more needs no hint. Returns true when that changed something. */
    keepOnly(inText: MentionDirectory): boolean {
        const kept = this.left.filter((entry) => isIn(inText, entry.person));
        const changed = kept.length !== this.left.length;
        this.left = changed ? kept : this.left;
        return changed;
    }

    private leaveOut(person: MentionPerson, code: string): void {
        this.left = [...this.left.filter((entry) => !isSameUser(entry.person.userId, person.userId)), { person, code }];
    }
}
