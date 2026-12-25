/**
 * The text a field holds, as far as files on their way into it are concerned.
 *
 * Storing a file takes a while, and a field can hold another text by the time
 * it is done: the form went on to another record, somebody else changed the
 * column, or the field was read again. An image that came into that one could
 * take its place, because whatever changes in the editor goes to the form. So
 * every file remembers the text it was taken for, and goes no further once the
 * field holds another. What the person writes makes no other text of it.
 *
 * Whoever hands texts to the editor knows of all this earlier than the editor
 * does, which leaves a new text aside as long as somebody is in the old one.
 */

/** One text, for as long as the field holds it. */
export interface TextOfFile {
    readonly isOver: boolean;
}

/** For one field. It outlives the editors of the field, and the states of each. */
export class HeldText {
    /** The files that ended with a text, by name, until an editor has said so. */
    unsaid: readonly string[] = [];
    private text = { isOver: false };
    private records = 0;
    /** Those who wait until it is settled whether this is still the text of the record; null when that is no question. */
    private waiting: (() => void)[] | null = null;
    private readonly listeners = new Set<() => void>();

    /** What a file that is taken now is taken for. */
    get current(): TextOfFile {
        return this.text;
    }

    /** Counts the records the field was on: what is said about files is said on one of them. */
    get record(): number {
        return this.records;
    }

    get isInDoubt(): boolean {
        return this.waiting !== null;
    }

    /** The field holds another text from now on, or is about to. Nothing that is on its way comes into it. */
    replaced(): void {
        this.text.isOver = true;
        this.text = { isOver: false };
        // A doubt stays, for what is taken from now on. Nobody has to wait for it with a text that is over.
        this.release(this.waiting === null ? null : []);
        this.listeners.forEach((listener) => {
            listener();
        });
    }

    /** The same, because the field goes on to another record. */
    recordLeft(): void {
        this.records++;
        this.replaced();
        this.confirmed();
    }

    /** It has to be found out whether the record is still the one the text belongs to. Until then nothing comes into it. */
    doubted(): void {
        this.waiting ??= [];
    }

    /** That is settled. Where it is another record, the text was replaced before. */
    confirmed(): void {
        this.release(null);
    }

    /** Waits as long as there is a doubt, and no longer than the text is there. */
    settled(): Promise<void> {
        return new Promise((resolve) => {
            if (this.waiting === null) {
                resolve();
            } else {
                this.waiting.push(resolve);
            }
        });
    }

    /** Has somebody told, at once, whenever the text is over. Returns what ends that. */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private release(next: (() => void)[] | null): void {
        const { waiting } = this;
        this.waiting = next;
        waiting?.forEach((go) => {
            go();
        });
    }
}
