/**
 * Whether a record that has an id now is the one that was new a moment ago.
 *
 * Nobody says so. A form that saved a new record and a form that left it for
 * another one look the same to a control: there was no id, and now there is
 * one. What tells them apart is the text. The column of a record that was just
 * saved holds what the user had in the field at some time since they began, and
 * the form goes on showing it. Everything that hangs on the answer, the draft
 * and whoever was picked, would otherwise go to a record the user never meant.
 */
import { canonicalPlainText } from "../domain/plainText";
import { plainTextHash } from "../domain/plainTextHash";
import { diffText } from "../domain/textDiff";

/**
 * `saved`:    the form saved a text of the user, and what belongs to it is the
 *             record's.
 * `common`:   the column holds what the form shows, but any record can hold
 *             that: nothing, or what the form puts into every new one.
 * `unproven`: nothing speaks against it, and nothing proves it either: the
 *             column holds another text than the form. Something changed it
 *             while it was saved, or the text of another record is still on its
 *             way to the form.
 * `typedOn`:  the same, but the user went on typing since there is an id. That
 *             is a text of this record, whichever it is.
 * `similar`:  the form shows another text, and that is mostly the user's.
 *             Something changed it, or another record has much the same.
 * `another`:  it is another record, as far as anybody can tell.
 */
export type FirstSave = "saved" | "common" | "unproven" | "typedOn" | "similar" | "another";

/** What leaves it open whether it is the same record. */
export type UnclearSave = Exclude<FirstSave, "saved" | "another">;

/** So many characters of the user, whole in another text, speak for themselves, however long that is. */
const TELLING_LENGTH = 30;

/** The text without its line ends' own ways, and without the space around it, which a form may take off. */
function plain(text: string): string {
    return canonicalPlainText(text).trim();
}

/** The texts a field had while its record was new. All but two are kept as hashes: every keystroke makes one. */
export class NewRecordTexts {
    /** What the user made of the text while there was no record. */
    private readonly own = new Set<string>();
    /** Every text the field had, whoever made it and when. */
    private readonly known = new Set<string>();
    /** Those of them that say nothing about a record: an empty one, and what the form puts into every new one. */
    private readonly common = new Set<string>([plainTextHash("")]);
    /** What was there before the user began. */
    private opening: string;
    /** The last text while there was no record. */
    private newest: string;
    private isTouched = false;
    private isTypedOn = false;
    /** The text the form shows although there is a record, while that is none of the user's; null otherwise. */
    private shown: string | null = null;

    /** @param openedWith What the form began with: nothing, or what it puts into every new record. */
    constructor(openedWith: string) {
        this.opening = plain(openedWith);
        this.newest = this.opening;
        this.common.add(plainTextHash(this.opening));
    }

    /** The user changed the field, and this is its text now. */
    typed(text: string, hasRecord: boolean): void {
        const hash = plainTextHash(plain(text));
        this.isTouched = true;
        this.isTypedOn ||= hasRecord;
        this.known.add(hash);
        if (!hasRecord) {
            this.own.add(hash);
            this.newest = plain(text);
        }
    }

    /**
     * The form says the text is this, and did not get it from this control.
     * While the record is new it is a text of the record all the same: a rule
     * made it, or the user did in a second control of the field. Before the
     * user began it is one more text the form puts into new records.
     */
    given(text: string, hasRecord: boolean): void {
        const hash = plainTextHash(plain(text));
        if (hasRecord) {
            this.shown = this.isOwn(hash) ? null : text;
            return;
        }
        this.newest = plain(text);
        this.known.add(hash);
        if (!this.isTouched) {
            this.opening = this.newest;
            this.common.add(hash);
        }
    }

    /**
     * Whether a text the form gives while there is still no record is the start
     * of the next new one: the user had something in the field, and now it holds
     * what the form begins every new record with. That is what a form shows after
     * "save and new", and a control is told no more of it. Where something only
     * cleared the field, nothing of the user's is in it either. To be asked before
     * `given`.
     */
    isNextNew(text: string): boolean {
        return this.isTouched && this.newest !== plain(text) && this.common.has(plainTextHash(plain(text)));
    }

    /** Whether the form shows a text that is none of the user's although there is a record. */
    get isElsewhere(): boolean {
        return this.shown !== null;
    }

    /** Whether a text can be one the form only repeats: the field had it, or any record can have it. */
    canRepeat(text: string): boolean {
        const hash = plainTextHash(plain(text));
        return this.known.has(hash) || this.common.has(hash);
    }

    /** Whether a text is one the field had and any other record hardly has. */
    knows(text: string): boolean {
        const hash = plainTextHash(plain(text));
        return this.known.has(hash) && !this.common.has(hash);
    }

    /**
     * What became of the new record, now that there is an id.
     *
     * @param columnText What its column holds; null when that cannot be had. Then the text of somebody else that the
     * form shows stands for it. Where it shows none there is nothing to judge by, and it is taken for saved: that is
     * what an id most often means, and otherwise the formatting would stay with a record that does not exist.
     */
    judge(columnText: string | null): FirstSave {
        const told = columnText ?? this.shown;
        if (told === null) {
            return "saved";
        }
        const text = plain(told);
        const hash = plainTextHash(text);
        if (!this.isTouched) {
            // There is nothing that could go to the wrong record.
            return this.isElsewhere ? "another" : "saved";
        }
        const open = this.isTypedOn ? "typedOn" : "unproven";
        if (this.common.has(hash)) {
            return text === this.newest && !this.isElsewhere ? "common" : open;
        }
        if (this.own.has(hash) || text === this.newest) {
            return "saved";
        }
        if (this.known.has(hash)) {
            // Typed since there is an id, or made by something else before that. It proves something where the form
            // does not show the text of somebody else.
            return this.isElsewhere ? open : "saved";
        }
        if (!this.isElsewhere) {
            return open;
        }
        return this.isMostlyIn(text) ? "similar" : "another";
    }

    private isOwn(hash: string): boolean {
        return this.own.has(hash) && !this.common.has(hash);
    }

    /**
     * Whether three quarters of what the user added to the opening text are
     * still there, and are no small part of the text: a word or two stand in
     * many records. More than that is telling also in a long one.
     */
    private isMostlyIn(text: string): boolean {
        const { opening, newest } = this;
        const parts = diffText(opening, newest);
        const added = parts.reduce((sum, { insert }) => sum + insert.length, 0);
        const [only] = parts;
        const isWhole = parts.length === 1 && only !== undefined && text.includes(only.insert);
        if (added === 0 || (added * 3 < text.length && !(isWhole && added >= TELLING_LENGTH))) {
            return false;
        }
        if (isWhole) {
            return true;
        }
        // Where the parts of the user stand in the newest text, and how much of them is gone from there.
        let shift = 0;
        const own = parts.map(({ from, to, insert }) => {
            const start = from + shift;
            shift += insert.length - (to - from);
            return { from: start, to: start + insert.length };
        });
        const lost = diffText(newest, text).reduce(
            (sum, change) =>
                sum + own.reduce((part, { from, to }) => part + Math.max(0, Math.min(to, change.to) - Math.max(from, change.from)), 0),
            0
        );
        return lost * 4 <= added;
    }
}
