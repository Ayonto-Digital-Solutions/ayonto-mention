/**
 * What the tests of the picker share: a field with mentions, people to mention,
 * and a search whose answers the test gives itself, when it wants to.
 *
 * Nothing here waits for a clock. The delay before people are looked up is let
 * pass with Jest's own timers, which `useFakeTimers` in each test file turns on.
 */
import { EditorSelection } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import type { MentionChange, MentionPerson, MentionSetup, MentionStrings } from "../../src/domain/mentionTypes";
import type { UserSearchProvider, UserSearchResult, UserSuggestion } from "../../src/domain/userSearch";
import { plainContent } from "../../src/editor/content";
import { fieldReading } from "../../src/editor/fieldState";
import { LOOKUP_DELAY } from "../../src/editor/mentions/lookup";
import { mentionPicker } from "../../src/editor/mentions/mentionPicker";
import { mentions } from "../../src/editor/mentions/tracking";
import { contentTakenUp } from "../../src/editor/takeOver";
import { mount, settle } from "../editor/support";
import type { SetupOverrides } from "../editor/support";

function user(digit: string, name: string, more: Partial<UserSuggestion> = {}): UserSuggestion {
    const four = digit.repeat(4);
    return { id: `${digit.repeat(8)}-${four}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`, name, ...more };
}

export const DANA = user("1", "Dana", { jobTitle: "Einkauf", email: "dana@example.com" });
export const DANA_WINTER = user("2", "Dana Winter", { email: "dana.winter@example.com" });
export const ERIKA = user("3", "Erika Muster");
export const ERIKA_LONG = user("4", "Erika Musterfrau");
export const OTHER_DANA_WINTER = user("8", "Dana Winter", { email: "winter@example.com" });

export function personOf({ name, id }: UserSuggestion): MentionPerson {
    return { name, userId: id };
}

export const STRINGS: MentionStrings = {
    people: "Personen",
    who: "Wen erwähnen?",
    searching: "Suche läuft",
    noMatches: "Niemand gefunden",
    searchFailed: "Suche fehlgeschlagen",
    moreMatches: "Es gibt weitere Treffer",
    peopleFound: (count) => `${count.toString()} gefunden`,
    openPerson: (name) => `${name} öffnen`,
    openPersonKeys: "Ctrl+Enter opens the person at the caret",
    openPersonHint: (name) => `Strg+Klick öffnet ${name}`,
    refusals: {
        "same-name": "Name schon vergeben",
        "too-long": "Kein Platz mehr",
        "too-many": "Zu viele Personen",
        "unusable-name": "Name nicht verwendbar",
        "read-otherwise": "Mit dem Text daneben wäre jemand anderes gemeint",
    },
};

/** Lets every promise that is ready go on. */
export async function flush(): Promise<void> {
    for (let turn = 0; turn < 12; turn++) {
        await Promise.resolve();
    }
}

/** A search that answers when it is told to. */
export class ManualSearch implements UserSearchProvider {
    /** Everything that was asked for, in order. */
    public readonly asked: string[] = [];
    /** Most questions that were open at one time. */
    public mostOpen = 0;
    private readonly open: { resolve: (result: UserSearchResult) => void; reject: (error: Error) => void }[] = [];

    public search(term: string): Promise<UserSearchResult> {
        this.asked.push(term);
        return new Promise((resolve, reject) => {
            this.open.push({ resolve, reject });
            this.mostOpen = Math.max(this.mostOpen, this.open.length);
        });
    }

    /** Answers the oldest question that is still open. */
    public async answer(users: readonly UserSuggestion[], hasMore = false): Promise<void> {
        this.take().resolve({ users, hasMore });
        await flush();
    }

    public async fail(message = "https://org.example.com/api failed"): Promise<void> {
        this.take().reject(new Error(message));
        await flush();
    }

    private take(): { resolve: (result: UserSearchResult) => void; reject: (error: Error) => void } {
        const oldest = this.open.shift();
        if (oldest === undefined) {
            throw new Error("nobody was looked up");
        }
        return oldest;
    }
}

export interface FieldOptions extends Omit<SetupOverrides, "content" | "formatting" | "additions"> {
    readonly formatting?: boolean;
    readonly people?: readonly MentionPerson[];
    readonly setup?: Partial<MentionSetup>;
    /** What the editor has beside the picker of people. */
    readonly beside?: Extension;
}

/** One field with mentions, and what a test does with it and asks of it. */
export class Field {
    public readonly search = new ManualSearch();
    public readonly changes: MentionChange[] = [];
    /** Whoever was opened, in order. */
    public readonly opened: MentionPerson[] = [];
    public readonly view: EditorView;
    /** How many of the questions asked were answered, for a test that keeps count. */
    public answered = 0;
    /** How often the field asked who belongs to its text. */
    public timesAsked = 0;
    /** Who the controller says belongs to the text. A test may exchange it. */
    public people: readonly MentionPerson[];

    public constructor(text: string, { formatting = true, people = [], setup = {}, beside = [], ...overrides }: FieldOptions = {}) {
        this.people = people;
        const picker = mentionPicker({
            directory: () => {
                this.timesAsked++;
                return this.people;
            },
            enabled: () => true,
            search: this.search,
            maxPeople: 100,
            strings: STRINGS,
            open: (person) => {
                this.opened.push(person);
            },
            onChange: (change) => {
                this.changes.push(change);
            },
            ...setup,
        });
        this.view = mount(text, {
            ...overrides,
            formatting,
            additions: [picker, beside],
            ...(formatting ? {} : { content: plainContent(text, "unformatted") }),
        });
        this.caret(this.view.state.doc.length);
    }

    public get doc(): string {
        return this.view.state.doc.toString();
    }

    public get plainText(): string {
        return this.view.state.field(fieldReading).plainText;
    }

    public get head(): number {
        return this.view.state.selection.main.head;
    }

    /** Hands the editor the text it has as a new revision, with the people who belong to it now. */
    public takeUp(people: readonly MentionPerson[]): void {
        this.people = people;
        this.view.dispatch({ effects: contentTakenUp.of(null) });
    }

    /** The text of every mention that is shown. */
    public get shown(): readonly string[] {
        return this.view.state.field(mentions).spans.map(({ from, to }) => this.view.state.doc.sliceString(from, to));
    }

    /** The names of everyone who stands in the text. */
    public get names(): readonly string[] {
        return this.view.state.field(mentions).directory.map(({ name }) => name);
    }

    public caret(position: number): void {
        this.view.dispatch({ selection: { anchor: position } });
        settle(this.view);
    }

    /** Puts the caret behind the first place a text stands at. */
    public caretBehind(text: string): void {
        const at = this.doc.indexOf(text);
        if (at === -1) {
            throw new Error(`the field does not say ${text}`);
        }
        this.caret(at + text.length);
    }

    public select(from: number, to: number): void {
        this.view.dispatch({ selection: EditorSelection.single(from, to) });
        settle(this.view);
    }

    /** Types, one character at a time, the way the editor takes it from the keyboard. */
    public type(text: string, userEvent = "input.type"): void {
        for (const character of text) {
            this.view.dispatch(this.view.state.replaceSelection(character), { userEvent, scrollIntoView: true });
        }
        settle(this.view);
    }

    /** Lets the typing settle, so that people are looked up. */
    public async pause(): Promise<void> {
        jest.advanceTimersByTime(LOOKUP_DELAY);
        await flush();
    }

    /** Types what asks for people, and has them found. */
    public async ask(text: string, users: readonly UserSuggestion[], hasMore = false): Promise<void> {
        this.type(text);
        await this.pause();
        await this.search.answer(users, hasMore);
    }

    /** The box under the "@", or null while there is none. */
    public get box(): HTMLElement | null {
        return this.view.dom.querySelector<HTMLElement>(".cm-ay-people");
    }

    public get list(): HTMLElement | null {
        return this.view.dom.querySelector<HTMLElement>("[role=listbox]");
    }

    public get options(): readonly HTMLElement[] {
        return Array.from(this.view.dom.querySelectorAll<HTMLElement>("[role=option]"));
    }

    /** The names offered. */
    public get offered(): readonly string[] {
        return this.options.map((option) => option.querySelector(".cm-ay-person-name")?.textContent ?? "");
    }

    /** The name of the person the keys would pick. */
    public get active(): string | null {
        const active = this.options.filter((option) => option.getAttribute("aria-selected") === "true");
        if (active.length > 1) {
            throw new Error("more than one person is the active one");
        }
        return active[0]?.querySelector(".cm-ay-person-name")?.textContent ?? null;
    }

    /** The line under the people, or in their place. */
    public get status(): string | null {
        return this.view.dom.querySelector(".cm-ay-people-status")?.textContent ?? null;
    }

    /** What was read out last. */
    public get spoken(): string {
        return this.view.dom.querySelector(".cm-announced")?.textContent ?? "";
    }

    public attribute(name: string): string | null {
        return this.view.contentDOM.getAttribute(name);
    }
}
