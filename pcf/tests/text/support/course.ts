/**
 * Whole courses of a field, played against the fake with versions.
 *
 * A course is a list of steps: what the user does in the editor, what the form
 * does, what somebody else does, and how the net behaves meanwhile. It is drawn
 * from a number, so the same number is the same course, and it is plain data,
 * so one that fails can be cut down to the steps it needs (`shortened`).
 *
 * What is looked at is what a user would complain about. The text they typed
 * is never set back, and their formatting not without a word. What they made of
 * the formatting is stored, or a hint says that it is not. No older state of
 * theirs replaces a newer one. And nothing hangs.
 *
 * A course can also be played in a field where people are mentioned, with
 * formatting or without (`Course.features`). Then the version names whoever
 * stands in its text, whoever was picked is registered once for each time they
 * were, and nobody else ever is.
 */
import { isSameUser, peopleIn, readMentions } from "../../../src/domain/mentionDirectory";
import type { FieldFeatures, MentionDirectory, MentionPerson } from "../../../src/domain/mentionTypes";
import { applyOutsideChange } from "../../../src/domain/outsideChanges";
import { canonicalMarkdown, canonicalPlainText, readMarkdown } from "../../../src/domain/plainText";
import { COLUMN, LIMITS } from "../../../src/services/text/contract";
import { FakeTextFields } from "../../../src/services/text/fake/fakeTextFields";
import type { FakeField, FakeVersion } from "../../../src/services/text/fake/fakeTextFields";
import type { FakeFault } from "../../../src/services/text/fake/fakeTextWebApi";
import type { TextRow, TextWebApi } from "../../../src/services/text/webApi";
import { isIn } from "../../../src/textfield/people";
import type { TextFieldController } from "../../../src/textfield/textFieldController";
import type { TextFieldInput, TextFieldSnapshot } from "../../../src/textfield/types";
import {
    DANA,
    KIM,
    OTHER_RECORD,
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    USER,
    bench,
    expectRowsToFollowContract,
    makeField,
    settingsWith,
} from "./harness";
import type { Bench } from "./harness";

/** How a call goes wrong: as the fake lets it, or because it reaches the server only later. */
export type NetFault = FakeFault | { readonly arrivesAfter: number };

export type Step =
    /** The user adds a word, or takes one away. `at` is where, from 0 to 1. */
    | { readonly do: "type"; readonly at: number }
    | { readonly do: "erase"; readonly at: number }
    /**
     * The user pastes a word that makes the text longer than a field with formatting may be, and removes it. The
     * editor of these two goes on with its Markdown, and reports it as it is written while it is too long.
     */
    | { readonly do: "grow"; readonly at: number }
    | { readonly do: "shrink" }
    /**
     * The user adds a word whose formatting makes the Markdown too long, but not the text: a long link, say. The
     * editor goes on without formatting and reports the text it has then. The next change is brought into the
     * Markdown it had last.
     */
    | { readonly do: "overflow"; readonly at: number }
    /** The user gives a word a formatting, or takes it. */
    | { readonly do: "format"; readonly at: number }
    /** The user picks somebody, and their name is put into the text. `who` says whom, from 0 to 1. */
    | { readonly do: "pick"; readonly at: number; readonly who: number }
    /** The user takes the name of somebody who is mentioned out of the text. */
    | { readonly do: "unpick"; readonly at: number }
    /** Time passes. */
    | { readonly do: "wait"; readonly milliseconds: number }
    /** The form stores the column. The control hears of it with `report`. */
    | { readonly do: "save" }
    /** The control is told of the oldest save it was not told of yet. */
    | { readonly do: "report" }
    /** The form has refreshed its data and hands them to the control. */
    | { readonly do: "opened" }
    /** The field loses the focus. */
    | { readonly do: "leave" }
    /** The user leaves the field for the other control that shows it. */
    | { readonly do: "switch" }
    /** Somebody else gives the stored text another formatting. */
    | { readonly do: "other" }
    /** Something else writes the column, and the form takes it over. */
    | { readonly do: "outside" }
    /** The form shows another record and comes back. */
    | { readonly do: "away" }
    /** The next call of this name goes wrong. */
    | { readonly do: "fault"; readonly call: "createRecord" | "retrieveRecord"; readonly fault: NetFault };

export interface Course {
    readonly isNew: boolean;
    /** How many controls of the form show the field. */
    readonly controls: 1 | 2;
    readonly steps: readonly Step[];
    /** Whether the field is left at the end, or stays open. */
    readonly ends: "left" | "open";
    /** What the column is set up for. Without it the plug-in is one of 2.0: formatting, and nobody is mentioned. */
    readonly features?: FieldFeatures;
}

/** Numbers from 0 up to 1, the same ones for the same seed (mulberry32). */
export function randomNumbers(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
    };
}

const FAULTS: readonly NetFault[] = [
    // In time, but not at once.
    { takesEffect: true, answer: "late", delayMilliseconds: 200 },
    { takesEffect: true, answer: "late", delayMilliseconds: 1000 },
    { takesEffect: true, answer: "late", delayMilliseconds: 5000 },
    { arrivesAfter: 700 },
    { arrivesAfter: 4000 },
    // Later than the control waits.
    { takesEffect: true, answer: "late", delayMilliseconds: 33_000 },
    { arrivesAfter: 34_000 },
    // Not at all.
    { takesEffect: true, answer: "never" },
    { takesEffect: false, answer: "never" },
    { takesEffect: true, answer: "transportError" },
    { takesEffect: false, answer: "transportError" },
];

/** Whoever can be picked. The names are one word here, like everything else in these texts. */
const PEOPLE: readonly MentionPerson[] = [
    { name: "Dana", userId: DANA.userId },
    { name: "Kim", userId: KIM.userId },
    { name: "Kim2", userId: "77777777-7777-4777-8777-777777777777" },
];

/** Whom a text mentions, of everybody there is. */
function peopleOf(text: string): MentionDirectory {
    return peopleIn(readMentions(text, PEOPLE));
}

const WAITS = [0, 1, 100, 299, 300, 301, 700, 1500, 6000, 31_000] as const;

/** One word that is too long on its own. */
const LONG_WORD = "x".repeat(LIMITS.markdownMaxLength + 1);

/** The Markdown as the editor reads it; null when it is too long to be read. */
function readText(markdown: string): string | null {
    return readMarkdown(canonicalMarkdown(markdown)).projection?.text ?? null;
}

/** The Markdown an editor had, with a text that was edited without it; null when the two do not come together. */
function formattingFor(text: string, markdown: string): string | null {
    if (text.length > LIMITS.markdownMaxLength) {
        return null;
    }
    const { projection, markdown: made } = applyOutsideChange(markdown, text);
    return projection === null ? null : made;
}

/** The text of what an editor shows: Markdown it cannot read is shown, and reported, as it is written. */
function textIn(markdown: string): string {
    return readText(markdown) ?? canonicalPlainText(canonicalMarkdown(markdown));
}

/** What becomes too long on the way, and mostly short enough again: the text, or only its Markdown. */
export type Growth = "nothing" | "text" | "markdown";

/**
 * The same course in a field where people are mentioned: somebody is picked, and
 * sometimes taken out again, in between what happens anyway.
 */
export function withPeople(course: Course, seed: number, formatting: boolean): Course {
    // Numbers of its own, so the course stays the one it is without them.
    const next = randomNumbers(seed + 1_000_000);
    const steps = [...course.steps];
    const count = 1 + Math.floor(next() * 4);
    for (let index = 0; index < count; index += 1) {
        const at = Math.floor(next() * (steps.length + 1));
        steps.splice(at, 0, next() < 0.7 ? { do: "pick", at: next(), who: next() } : { do: "unpick", at: next() });
    }
    return { ...course, steps, features: { formatting, mentions: true, images: false } };
}

/** Draws a course. One in which something grows is the course without it, with that in between. */
export function drawCourse(seed: number, grows: Growth = "nothing"): Course {
    const next = randomNumbers(seed);
    const oneOf = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    const steps: Step[] = [];
    const wait = (): Step => ({ do: "wait", milliseconds: oneOf(WAITS) });
    const edit = (): Step => {
        const at = next();
        return oneOf<Step>([
            { do: "type", at },
            { do: "type", at },
            { do: "format", at },
            { do: "format", at },
            { do: "erase", at },
        ]);
    };
    const drawn: readonly (() => readonly Step[])[] = [
        () => [edit()],
        () => [edit()],
        () => [edit(), wait()],
        () => [edit(), wait()],
        () => [wait()],
        () => [{ do: "save" }, { do: "report" }],
        () => [{ do: "save" }, { do: "report" }, edit()],
        () => [{ do: "save" }, edit(), wait(), { do: "report" }],
        () => [{ do: "save" }, { do: "report" }, { do: "opened" }, edit()],
        () => [{ do: "save" }, { do: "report" }, { do: "opened" }, wait(), edit()],
        () => [{ do: "opened" }],
        () => (controls === 2 ? [{ do: "switch" }, edit()] : [{ do: "leave" }]),
        () => [oneOf<Step>([{ do: "other" }, { do: "outside" }, { do: "away" }])],
        ...Array.from({ length: 6 }, () => () => [
            { do: "fault", call: oneOf(["createRecord", "createRecord", "retrieveRecord"] as const), fault: oneOf(FAULTS) } as const,
        ]),
    ];
    const isNew = next() < 0.3;
    const controls = next() < 0.25 ? 2 : 1;
    if (next() < 0.8) {
        // Mostly the field is there before anything happens to it.
        steps.push({ do: "wait", milliseconds: 1 });
    }
    const length = 3 + Math.floor(next() * 12);
    while (steps.length < length) {
        steps.push(...oneOf(drawn)());
    }
    const ends = next() < 0.5 ? "left" : "open";
    if (grows === "markdown") {
        const { length } = steps;
        steps.splice(Math.floor(next() * (length + 1)), 0, { do: "overflow", at: next() });
    }
    if (grows === "text") {
        const grown = Math.floor(next() * (steps.length + 1));
        steps.splice(grown, 0, { do: "grow", at: next() });
        if (next() < 0.7) {
            steps.splice(grown + 1 + Math.floor(next() * (steps.length - grown)), 0, { do: "shrink" });
        }
    }
    return { isNew, controls, steps, ends };
}

/** The Web API with a net in between that fails when a course says so. */
class Net implements TextWebApi {
    /** Whether a request was refused because the text is too long: the field is plain text then until it is loaded again. */
    refusedAsTooLong = false;

    private readonly waiting: { readonly call: string; readonly fault: NetFault }[] = [];

    constructor(private readonly on: Bench) {}

    fail(call: string, fault: NetFault): void {
        this.waiting.push({ call, fault });
    }

    /** From here on every call goes through. */
    heal(): void {
        this.waiting.length = 0;
    }

    createRecord(entityType: string, data: TextRow): Promise<unknown> {
        return this.through("createRecord", () => this.on.api.createRecord(entityType, data));
    }

    async retrieveRecord(entityType: string, id: string, options?: string): Promise<TextRow> {
        const row = await this.through("retrieveRecord", () => this.on.api.retrieveRecord(entityType, id, options));
        this.refusedAsTooLong ||= Object.values(row).includes("MARKDOWN_TOO_LONG");
        return row;
    }

    deleteRecord(entityType: string, id: string): Promise<unknown> {
        return this.on.api.deleteRecord(entityType, id);
    }

    private through<T>(call: "createRecord" | "retrieveRecord", work: () => Promise<T>): Promise<T> {
        const index = this.waiting.findIndex((entry) => entry.call === call);
        const fault = index < 0 ? undefined : this.waiting.splice(index, 1)[0]?.fault;
        if (fault === undefined) {
            return work();
        }
        if ("arrivesAfter" in fault) {
            return new Promise((resolve) => {
                this.on.clock.setTimeout(() => resolve(work()), fault.arrivesAfter);
            });
        }
        this.on.api.fault(call, fault);
        return work();
    }
}

const FIELD: FakeField = { recordTable: "account", recordId: RECORD, sourceField: "description" };

/** Longer than anything that can still be under way: two attempts of every call, and what follows them. */
const LONG_ENOUGH = 400_000;

/** One control of the field, and what its editor shows. */
class Control {
    readonly controller: TextFieldController;
    /** What the editor shows; null while it edits plain text. */
    markdown: string | null = null;
    /** The Markdown the editor had last, while it goes on without formatting because of an `overflow`. */
    last: string | null = null;
    revision = 0;
    /** Whom its picker knows: who came with the text it was given, and who was picked in it since. */
    known: MentionDirectory = [];

    constructor(on: Bench, net: Net, show: (control: Control, snapshot: TextFieldSnapshot) => void) {
        this.controller = makeField(on, { api: net, onChange: (snapshot) => show(this, snapshot) }).controller;
    }
}

/** The form, the editors of the field, and the user in front of them. */
class Stage {
    readonly on = bench();
    readonly fields = new FakeTextFields(this.on.api, this.on.clock);
    readonly net = new Net(this.on);
    /** What went wrong so far, in words. */
    readonly complaints: string[] = [];

    private readonly controls: readonly Control[];
    /** The control the user works in, and the one they changed the field in last. */
    private active: Control;
    private edited: Control;
    /** The record as the form knows it. */
    private recordId: string | null;
    /** The id as the controls know it: that of a new record comes with `saved`, before anything else names it. */
    private toldId: string | null;
    /** What the bound column holds in the form. The editor writes it with every change. */
    private text: string;
    /** What the user made, the oldest first. */
    private readonly states: string[] = [];
    /** Saves the controls were not told of yet. */
    private readonly unreported: { readonly recordId: string; readonly columnText: string }[] = [];
    private words = 0;
    /** Whether the Markdown that is shown is the user's work, wholly or in part. */
    private touched = false;
    /** Whether the user changed a field that showed its formatting since the form was loaded. */
    private touchedFormatted = false;
    /** Whether the user wrote the text as it stands, and nothing else changed it since. */
    private isTyped = false;
    /** What the column is set up for. */
    private readonly formatting: boolean;
    private readonly mentions: boolean;
    /** How often each person was picked. */
    private readonly picks = new Map<string, number>();
    /** Whoever was picked last, stands in the text since, and is to be registered in the end. */
    private toTell: MentionDirectory = [];

    constructor(course: Course) {
        const { isNew } = course;
        this.formatting = course.features?.formatting ?? true;
        this.mentions = course.features?.mentions ?? false;
        this.recordId = isNew ? null : RECORD;
        this.toldId = this.recordId;
        this.text = isNew ? "" : STORED_TEXT;
        this.on.api.answerAlways(
            "settings.read",
            course.features === undefined ? SETTINGS_ENABLED : settingsWith(this.formatting, this.mentions)
        );
        this.fields.save(OTHER_RECORD, STORED_TEXT, OTHER_USER);
        if (!isNew) {
            this.fields.save(RECORD, STORED_TEXT, OTHER_USER).putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        }
        const show = (control: Control, snapshot: TextFieldSnapshot): void => this.show(control, snapshot);
        const first = new Control(this.on, this.net, show);
        this.controls = course.controls === 2 ? [first, new Control(this.on, this.net, show)] : [first];
        this.active = first;
        this.edited = first;
        this.eachControl((controller) => controller.load(this.input()));
    }

    /** Has every control of the field told something. */
    private eachControl(tell: (controller: TextFieldController) => Promise<void>): void {
        for (const { controller } of this.controls) {
            void tell(controller);
        }
    }

    dispose(): void {
        this.controls.forEach(({ controller }) => controller.dispose());
    }

    private input(): TextFieldInput {
        return { ...FIELD, recordId: this.toldId, columnText: this.text };
    }

    /** What the editor does with a snapshot. */
    private show(control: Control, snapshot: TextFieldSnapshot): void {
        if (snapshot.state === "loading") {
            // The editor goes on showing what it shows.
            return;
        }
        if (snapshot.markdown === null) {
            // The editor goes on with the plain text it is given.
            control.markdown = null;
            if (snapshot.hints.some((hint) => hint.kind === "notStored") && !this.formatting) {
                this.complain("a field without formatting says that its formatting is not stored");
            }
            if (snapshot.state === "tooLong") {
                // Over the limit there is no formatting to keep.
                this.touchedFormatted = false;
            } else {
                control.last = null;
            }
            if (snapshot.plainText !== this.text && this.isTyped && control === this.edited) {
                this.complain(`the text "${this.text}" was set back to "${snapshot.plainText}"`);
            }
        } else if (snapshot.revision !== control.revision) {
            const before = control.markdown;
            control.markdown = snapshot.markdown;
            control.last = null;
            const shown = textIn(snapshot.markdown);
            // What was the version once is nobody's to keep: whoever stored the next one saw it.
            const isReplaced =
                before !== null &&
                canonicalMarkdown(before) !== canonicalMarkdown(snapshot.markdown) &&
                !this.fields.versionsOf(FIELD).some((entry) => entry.markdown === canonicalMarkdown(before));
            const isSaid = snapshot.hints.some((hint) => hint.kind === "otherVersion" || hint.kind === "outsideChange");
            if (isReplaced && !isSaid && shown === this.text && this.isTyped && control === this.edited) {
                this.complain(`the formatting "${before}" was set back to "${snapshot.markdown}", and nothing says so`);
            }
            // A text that something else wrote may still be on its way through `opened`. What was typed is there.
            if (shown !== this.text && this.isTyped && control === this.edited) {
                this.complain(`the text "${this.text}" was set back to "${shown}"`);
            }
            // One that shows a text the user has left behind meanwhile is no newer state of theirs.
            if (this.touched && shown === this.text) {
                this.states.push(canonicalMarkdown(snapshot.markdown));
            }
        }
        if (snapshot.revision !== control.revision) {
            control.known = snapshot.directory;
        }
        control.revision = snapshot.revision;
    }

    private complain(what: string): void {
        this.complaints.push(what.split(LONG_WORD).join("[long]"));
    }

    async take(step: Step): Promise<void> {
        switch (step.do) {
            case "type":
            case "erase":
            case "format":
            case "grow":
            case "overflow":
                this.edit(step.do, step.at);
                return;
            case "shrink":
                this.edit(step.do, 0);
                return;
            case "pick":
                // There is no picker before the field was read, nor where nobody can be mentioned any more.
                if (this.active.controller.snapshot.features?.mentions !== true) {
                    return;
                }
                this.edit(step.do, step.at, PEOPLE[Math.floor(step.who * PEOPLE.length)]);
                return;
            case "unpick":
                this.edit(step.do, step.at);
                return;
            case "wait":
                await this.on.clock.advance(step.milliseconds);
                return;
            case "save":
                this.recordId ??= RECORD;
                this.fields.save(this.recordId, this.text);
                this.unreported.push({ recordId: this.recordId, columnText: this.text });
                return;
            case "report": {
                const saved = this.unreported.shift();
                if (saved !== undefined) {
                    this.toldId = saved.recordId;
                    this.eachControl((controller) => controller.saved(saved));
                }
                return;
            }
            case "opened":
                // A new record gets its id with `saved`; before that the form has nothing to refresh.
                if (this.unreported.length === 0) {
                    this.eachControl((controller) => controller.opened(this.input()));
                }
                return;
            case "leave":
                this.active.controller.leave();
                return;
            case "switch":
                this.active.controller.leave();
                this.active = this.controls.find((control) => control !== this.active) ?? this.active;
                return;
            case "other": {
                const stored = this.fields.columnOf(RECORD);
                if (stored !== null && stored !== "" && readText(stored) !== null) {
                    this.fields.putVersion(FIELD, `*${stored}*`, stored, OTHER_USER, peopleOf(stored));
                }
                return;
            }
            case "outside":
                // The form takes it over only when it has nothing of its own to save.
                if (this.fields.columnOf(RECORD) === this.text && this.unreported.length === 0) {
                    this.words += 1;
                    this.text = `${this.text} o${String(this.words)}`.trim();
                    this.isTyped = false;
                    this.fields.save(RECORD, this.text, OTHER_USER);
                    this.eachControl((controller) => controller.opened(this.input()));
                }
                return;
            case "away":
                // The form asks first when something is not saved.
                if (this.recordId !== null && this.fields.columnOf(RECORD) === this.text) {
                    this.unreported.length = 0;
                    this.toldId = this.recordId;
                    this.eachControl((controller) =>
                        controller.load({ ...FIELD, recordId: OTHER_RECORD, columnText: STORED_TEXT })
                    );
                    this.controls.forEach((control) => {
                        control.markdown = null;
                        control.last = null;
                    });
                    this.touched = false;
                    this.touchedFormatted = false;
                    this.net.refusedAsTooLong = false;
                    this.eachControl((controller) => controller.load(this.input()));
                }
                return;
            case "fault":
                this.net.fail(step.call, step.fault);
                return;
        }
    }

    private edit(
        how: "type" | "erase" | "format" | "grow" | "shrink" | "overflow" | "pick" | "unpick",
        at: number,
        person: MentionPerson | null = null
    ): void {
        const { controller } = this.active;
        if (how === "overflow" && this.active.markdown !== null && readText(this.active.markdown) !== null) {
            this.active.last = this.active.markdown;
            this.active.markdown = null;
        }
        const { markdown, last } = this.active;
        const words = (markdown ?? this.text).split(" ").filter((word) => word !== "");
        const index = Math.floor(at * words.length);
        const word = words[index] ?? "";
        const isPlain = /^\w+$/.test(word);
        const long = words.findIndex((entry) => entry.includes(LONG_WORD));
        const named = words.flatMap((entry, position) => (entry.startsWith("@") ? [position] : []));
        if ((how === "shrink" && long < 0) || (how === "unpick" && named.length === 0)) {
            return;
        }
        if (how === "pick" && person !== null) {
            words.splice(index, 0, `@${person.name}`);
        } else if (how === "unpick") {
            words.splice(named[Math.floor(at * named.length)] ?? 0, 1);
        } else if (how === "shrink") {
            words.splice(long, 1);
        } else if (how === "grow") {
            words.splice(index, 0, LONG_WORD);
        } else if (how === "format" && markdown !== null && isPlain) {
            words[index] = `*${word}*`;
        } else if (how === "format" && markdown !== null && /^\*+\w+\*+$/.test(word)) {
            words[index] = word.replace(/\*/g, "");
        } else if (how === "erase" && isPlain && words.length > 1) {
            words.splice(index, 1);
        } else {
            this.words += 1;
            words.splice(index, 0, `w${String(this.words)}`);
        }
        const made = words.join(" ");
        const before = this.text;
        this.touched = true;
        this.isTyped = true;
        this.edited = this.active;
        const back = markdown === null && last !== null && how !== "overflow" ? formattingFor(made, last) : null;
        if (back !== null) {
            this.active.markdown = back;
            this.active.last = null;
            this.text = made;
            this.states.push(canonicalMarkdown(back));
            controller.change({ markdown: back });
        } else if (markdown === null) {
            this.text = made;
            controller.change({ plainText: made });
        } else {
            this.active.markdown = made;
            this.touchedFormatted = true;
            this.text = textIn(made);
            if (readText(made) === null) {
                controller.change({ plainText: this.text });
            } else {
                this.states.push(canonicalMarkdown(made));
                controller.change({ markdown: made });
            }
        }
        this.report(person);
        if (this.text !== before) {
            // The form hands the column to every control. For the other one it is a text it did not write.
            for (const other of this.controls.filter((control) => control !== this.active)) {
                void other.controller.opened(this.input());
            }
        }
    }

    /** The picker says whom the text mentions now, in the same turn as the editor reports the text. */
    private report(picked: MentionPerson | null): void {
        const people = peopleOf(this.text);
        if (this.mentions) {
            const { active } = this;
            // Somebody picked in the other control is known here only if this one was told of them.
            active.known = PEOPLE.filter((person) => person === picked || isIn(active.known, person));
            active.controller.mentioned({ directory: peopleIn(readMentions(this.text, active.known)), picked });
        }
        this.toTell = this.toTell.filter((person) => people.includes(person));
        if (picked !== null) {
            this.picks.set(picked.userId, (this.picks.get(picked.userId) ?? 0) + 1);
            this.toTell = [...this.toTell.filter((person) => person !== picked), picked];
        }
    }

    // --- what has to hold in the end ---------------------------------------------

    async end(how: Course["ends"]): Promise<void> {
        if (how === "left") {
            this.dispose();
        }
        // What is under way still goes wrong as it was said. Every call after this goes through.
        this.net.heal();
        await this.on.clock.advance(LONG_ENOUGH);
        await this.expectIdle();
        this.expectStored(how === "left" ? "after the field was left" : "in the end");
        this.expectNoStepBack();
        this.expectNobodyElseTold();
        if (how === "left") {
            this.expectTold("after the field was left");
        }
        expectRowsToFollowContract(this.on.api);
        if (how === "open") {
            await this.expectSavedForGood();
        }
    }

    private async expectIdle(): Promise<void> {
        for (const { controller } of this.controls) {
            let idle = false;
            const wait = async (): Promise<void> => {
                await controller.whenIdle();
                idle = true;
            };
            void wait();
            await this.on.clock.settle();
            if (!idle) {
                this.complain("something hangs");
            }
        }
    }

    /** The newest state of the user is a draft or the version, or a hint says that it is not. */
    private expectStored(when: string): void {
        const { controller, markdown } = this.edited;
        // A text that is too long is stored nowhere but in the column. The editor says so.
        if (!this.touched || markdown === null || readText(markdown) === null) {
            return;
        }
        if (this.net.refusedAsTooLong) {
            // Nothing more is stored before the field is loaded again.
            return;
        }
        const newest = canonicalMarkdown(markdown);
        // One that was the version once is, too: whoever replaced it since saw it.
        const held = [...this.fields.versionsOf(FIELD), this.fields.draftOf(FIELD, USER), ...this.fields.unboundDrafts(USER)];
        const isStored = held.some((entry) => entry?.markdown === newest);
        // Brought in line with what something else wrote it is held, and the hint about that says so.
        const isSaid =
            when === "in the end" &&
            controller.snapshot.hints.some((hint) => hint.kind === "notStored" || (hint.kind === "outsideChange" && !hint.stored));
        if (!isStored && !isSaid) {
            this.complain(`${when} "${newest}" is stored nowhere, and nothing says so`);
        }
    }

    /**
     * Nobody is registered who was not picked, and nobody more often than that: a registration that had no answer is
     * sent again, and the plug-in finds the first one. So it is the episodes that count, and not the requests.
     */
    private expectNobodyElseTold(): void {
        const asked = this.on.api.sent("mention.register").map((row) => String(row[COLUMN.recipientUserId]));
        for (const { name, userId } of PEOPLE) {
            const picks = this.picks.get(userId) ?? 0;
            const episodes = this.fields.episodesOf(FIELD, userId);
            if (episodes.length > picks || episodes.filter((episode) => episode.isOpen).length > 1) {
                this.complain(`${name} was picked ${String(picks)} times and told ${String(episodes.length)} times`);
            }
            if (picks === 0 && asked.some((id) => isSameUser(id, userId))) {
                this.complain(`${name} was never picked, and is registered`);
            }
        }
        if (!this.mentions && asked.length > 0) {
            this.complain("somebody is registered where nobody can be mentioned");
        }
    }

    /** Whoever was picked and stands in the text of the record since was registered. */
    private expectTold(when: string): void {
        if (!this.mentions || this.toldId === null) {
            return;
        }
        for (const person of this.toTell) {
            if (this.fields.episodesOf(FIELD, person.userId).length === 0) {
                this.complain(`${when} ${person.name} was not told`);
            }
        }
    }

    /** The versions of the user follow each other as they were made. */
    private expectNoStepBack(): void {
        let from = 0;
        for (const { version, markdown, actorUserId } of this.fields.versionsOf(FIELD)) {
            if (actorUserId !== USER || !this.states.includes(markdown)) {
                continue;
            }
            const index = this.states.indexOf(markdown, from);
            if (index < 0) {
                this.complain(`version ${String(version)} "${markdown}" replaced a newer one`);
                return;
            }
            from = index;
        }
    }

    /** With a net that works the form saves once more: then the newest state is the version, and every control shows the text. */
    private async expectSavedForGood(): Promise<void> {
        while (this.unreported.length > 0) {
            await this.take({ do: "report" });
        }
        await this.on.clock.advance(1000);
        await this.take({ do: "save" });
        await this.take({ do: "report" });
        await this.on.clock.advance(1000);
        await this.expectIdle();
        for (const { controller, markdown } of this.controls) {
            const { plainText } = controller.snapshot;
            if (plainText !== this.text || (markdown !== null && textIn(markdown) !== this.text)) {
                this.complain(`the field shows "${plainText}" instead of "${this.text}"`);
            }
        }
        if (readText(this.text) === null) {
            return;
        }
        this.expectTold("after the save");
        if (!this.formatting) {
            this.expectNamed();
            return;
        }
        const { controller, markdown, last } = this.edited;
        const { snapshot } = controller;
        if (snapshot.hints.some((hint) => hint.kind === "notStored" && hint.reaction === "plainText")) {
            return;
        }
        if (snapshot.state === "formatted" && markdown === null && last !== null) {
            // The editor has not got its formatting back. The next change does that, or the next reading.
            return;
        }
        if (snapshot.state !== "formatted" || markdown === null) {
            // Only a field that could not be read when it was loaded ends as plain text, and that is said.
            if (this.touchedFormatted || !snapshot.hints.some((hint) => hint.kind === "unavailable")) {
                this.complain(`the field ends as ${snapshot.state}: ${JSON.stringify(snapshot.hints)}`);
            }
            return;
        }
        if (!this.touched) {
            return;
        }
        // What somebody else stored after the newest state had become the version is not this session's to replace.
        const versions = this.fields.versionsOf(FIELD);
        const shown = versions.map((entry) => entry.markdown).lastIndexOf(canonicalMarkdown(markdown));
        const isVersion = shown >= 0 && versions.slice(shown + 1).every((entry) => entry.actorUserId !== USER);
        if (!isVersion && !this.isOnlyBroughtInLine(this.fields.versionOf(FIELD))) {
            this.complain(`after the save the version is "${String(versions.at(-1)?.markdown)}" and not "${markdown}"`);
        }
        if (snapshot.commitPending) {
            this.complain("something is still pending after the save");
        }
    }

    /**
     * Without formatting the version matters for whom it names alone. After the save of a text the user typed it is
     * whoever stands in that text; where it was not stored, because it names nobody and never did, that is nobody.
     */
    private expectNamed(): void {
        const { controller } = this.edited;
        const { snapshot } = controller;
        if (snapshot.state !== "unformatted") {
            if (!snapshot.hints.some((hint) => hint.kind === "unavailable")) {
                this.complain(`the field ends as ${snapshot.state}: ${JSON.stringify(snapshot.hints)}`);
            }
            return;
        }
        if (!this.touched || !this.isTyped) {
            return;
        }
        const names = (people: MentionDirectory): string => people.map((person) => person.name).join();
        const named = names(this.fields.directoryOf(FIELD));
        const expected = names(peopleOf(this.text));
        if (named !== expected) {
            this.complain(`after the save the version names "${named}" and not "${expected}"`);
        }
        if (snapshot.commitPending) {
            this.complain("something is still pending after the save");
        }
    }

    /**
     * Whether the field shows nothing but the version in line with what something else wrote into the column, and
     * says so: then there is nothing of the user's that could be stored.
     */
    private isOnlyBroughtInLine(version: FakeVersion | null): boolean {
        const { controller, markdown } = this.edited;
        const isSaid = controller.snapshot.hints.some((hint) => hint.kind === "outsideChange" && !hint.stored);
        return isSaid && version !== null && applyOutsideChange(version.markdown, this.text).markdown === markdown;
    }
}

/** Plays a course and answers with what went wrong; nothing when everything held. */
export async function play(course: Course): Promise<readonly string[]> {
    const stage = new Stage(course);
    for (const step of course.steps) {
        await stage.take(step);
    }
    await stage.end(course.ends);
    stage.dispose();
    return stage.complaints;
}

/** Leaves out every step the complaint does not need. */
export async function shortened(course: Course): Promise<Course> {
    let current = course;
    for (let index = 0; index < current.steps.length; ) {
        const shorter = { ...current, steps: current.steps.filter((_step, position) => position !== index) };
        if ((await play(shorter)).length > 0) {
            current = shorter;
        } else {
            index += 1;
        }
    }
    return current;
}
