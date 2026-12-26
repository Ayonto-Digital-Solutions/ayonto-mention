/**
 * The connection between the editor of a field and the controller that keeps
 * its Markdown in the tool table.
 *
 * It turns what the controller says into what the field shows, and what the
 * user does into calls of the controller. The bound column is not its business:
 * the control writes that itself, before anything in here is asked, and goes on
 * doing so when everything in here has failed. The text of the user never
 * depends on the tool table.
 */
import type { MentionChange, MentionDirectory } from "../src/domain/mentionTypes";
import { applyOutsideChange } from "../src/domain/outsideChanges";
import { canonicalPlainText, readMarkdown } from "../src/domain/plainText";
import { contentAfter, contentFromStored, formattingFor, plainContent } from "../src/editor/content";
import type { EditorChange, EditorContent, PlainReason } from "../src/editor/content";
import type { FieldNotice, FieldSource, FieldView, NotTold } from "../src/editor/fieldView";
import { KnownImages } from "../src/editor/images/images";
import { TextFieldController } from "../src/textfield";
import type { UnclearSave } from "../src/textfield";
import type {
    TextCore,
    TextFieldControllerOptions,
    TextFieldInput,
    TextFieldSaved,
    TextFieldSnapshot,
    TextFieldState,
    TextWebApi,
} from "../src/textfield";
import { groupNotTold } from "./notTold";

/** What the controller runs on. The Web API can be missing: not every host has one. */
export interface ConnectionOptions extends Omit<TextFieldControllerOptions, "api" | "onChange"> {
    readonly api?: TextWebApi | null | undefined;
}

/** What a snapshot without formatting is shown as. */
interface PlainShowing {
    readonly reason: PlainReason;
    readonly notices: readonly FieldNotice[];
}

const NOTHING_TO_SAY: PlainShowing = { reason: "unformatted", notices: [] };
const NOT_AVAILABLE: PlainShowing = { reason: "unformatted", notices: ["unavailable"] };
const NO_MENTIONS: PlainShowing = { reason: "unformatted", notices: ["mentions-unavailable"] };

/** The states in which nothing is stored for a field, and nothing will be. */
const OFF: ReadonlySet<TextFieldState> = new Set(["notEnabled", "unavailable", "pluginInactive"]);

/** Why a field has no formatting, as far as it is known, and what is to be said about it. */
function plainShowing({ state, hints }: TextFieldSnapshot): PlainShowing {
    if (hints.some((hint) => hint.kind === "unavailable" || hint.kind === "error")) {
        return NOT_AVAILABLE;
    }
    switch (state) {
        case "unavailable":
        case "pluginInactive":
            return NOT_AVAILABLE;
        case "tooLong":
            return { reason: "too-long", notices: [] };
        case "plainText": {
            // The column's text could not be brought into the Markdown, or the plug-in called that too long.
            const hint = hints.find((candidate) => candidate.kind === "outsideChange");
            const reason = hint?.kind === "outsideChange" ? hint.reason : null;
            return { reason: reason === null || reason === "rewritten" ? "too-long" : reason, notices: [] };
        }
        default:
            return NOTHING_TO_SAY;
    }
}

/**
 * What is to be said about the formatting a field shows. A text that is edited
 * without formatting says so itself, and nothing about formatting besides.
 * What the plug-in gave as a reason is nothing the user could use. A field that
 * was locked says of all this only that something of the user's is not stored.
 */
function formattedNotices({ state, hints }: TextFieldSnapshot, { kind }: EditorContent): readonly FieldNotice[] {
    if ((state !== "formatted" && state !== "readOnly") || kind !== "markdown") {
        return [];
    }
    const said = state === "readOnly" ? hints.filter((hint) => hint.kind === "notStored") : hints;
    return said.flatMap((hint): readonly FieldNotice[] => {
        switch (hint.kind) {
            case "otherVersion":
                return ["other-version"];
            case "outsideChange":
                // Formatting that was carried over whole is no news.
                return hint.outcome === "carried" ? [] : [hint.outcome === "partly" ? "outside-partly" : "outside-replaced"];
            case "notStored":
                return [hint.reaction === "noDraft" ? "not-stored-any-more" : "not-stored"];
            case "unavailable":
            case "error":
                return ["unavailable"];
        }
    });
}

/** Whether two contents are the same text with the same formatting, whatever is said about either. */
function isSameText(one: EditorContent, other: EditorContent): boolean {
    const textOf = (content: EditorContent): string => (content.kind === "markdown" ? content.markdown : content.text);
    return one.kind === other.kind && textOf(one) === textOf(other);
}

export class FieldConnection implements FieldSource {
    private controller: TextFieldController | null = null;
    private shown: FieldView = {
        content: plainContent("", "loading"),
        revision: 0,
        formatting: null,
        readOnly: false,
        notices: [],
        notTold: [],
    };
    /** The plain text the field stands for: the user's newest, or the column's. It can be ahead of what is shown. */
    private text = "";
    /**
     * The newest Markdown of the field; null when there is none. It is kept
     * while a text that grew too long is edited without formatting, and is what
     * the text gets its formatting back from.
     */
    private markdown: string | null = null;
    /** The revision of the last snapshot whose Markdown was taken over. */
    private taken = 0;
    /** The revision of the last snapshot that was followed, with Markdown or without. */
    private followed = 0;
    /**
     * Whether the field has formatting, as it was known last; null until then.
     * The next record is most likely set up as the one before was, and is shown
     * that way until it was read.
     */
    private formatting: boolean | null = null;
    /** Whether people could be mentioned in it as long as the tool could be had. */
    private couldMention = false;
    private notTold: readonly NotTold[] = [];
    /** The images of this record's text. One the column names in words is shown as an image again. */
    private readonly images = new KnownImages();
    /**
     * False from the loading of a record on until it was read. An editor somebody is in still has the text of the
     * record before then, and its images are none of this one.
     */
    private isRead = false;
    /** How the controller reads texts: as ever, and with the images. */
    private readonly core: TextCore = {
        readMarkdown: (markdown) => readMarkdown(markdown),
        applyOutsideChange: (markdown, plainText) =>
            this.images.broughtBack(applyOutsideChange(markdown, plainText), markdown),
    };
    private readonly listeners = new Set<() => void>();
    /** True while nobody is told of a change (`quietly`). */
    private isQuiet = false;

    /**
     * @param onOtherText Told, at once and also while everything else is quiet, when the field is to hold a text that
     * is not what the person made of the one before. The editor can still show that one then, and go on with it.
     */
    constructor(
        private readonly options: ConnectionOptions,
        private readonly onOtherText: () => void = () => undefined,
    ) {}

    get view(): FieldView {
        return this.shown;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /** Whether anything is kept for this field beside the column, now or later. */
    get isInUse(): boolean {
        return this.controller !== null && !OFF.has(this.controller.snapshot.state);
    }

    /** Whether a save of the form would bring anything about. */
    get commitPending(): boolean {
        return this.controller?.snapshot.commitPending ?? false;
    }

    /** Whether people can be mentioned in this field right now. */
    get canMention(): boolean {
        return this.controller?.snapshot.features?.mentions === true;
    }

    /** Whether images can be added to this field right now. */
    get canAddImages(): boolean {
        return this.controller?.snapshot.features?.images === true;
    }

    /**
     * Who belongs to the text the field is to show. It is the controller's
     * newest answer: after a new revision the one for that text, and after a
     * change of the user the one for theirs. Asking brings nothing about.
     */
    get directory(): MentionDirectory {
        return this.controller?.snapshot.directory ?? [];
    }

    // --- what the form does ------------------------------------------------------

    /**
     * Has something done while the control draws itself. It shows the outcome
     * anyway, and a framework that draws it within its own drawing must not be
     * asked to draw once more in the middle of that.
     */
    quietly(action: () => void): void {
        this.isQuiet = true;
        try {
            action();
        } finally {
            this.isQuiet = false;
        }
    }

    /**
     * Another field is shown, or the first one. Until it was read it is its
     * plain text, and nobody is offered a formatting that would be lost.
     */
    load(input: TextFieldInput): void {
        this.markdown = null;
        this.notTold = [];
        this.images.forget();
        this.isRead = false;
        this.showText(input.columnText ?? "", { reason: "loading", notices: [] });
        this.ask((controller) => controller.load(input));
    }

    /**
     * The form holds another text for the same field, or changed whether it may
     * be edited. A field with formatting stays as it is until it was read
     * again. A field without has nothing to wait for.
     */
    opened(input: TextFieldInput): void {
        const { content, notices } = this.shown;
        const text = input.columnText ?? "";
        if (content.kind === "plain") {
            this.showText(text, { reason: content.reason, notices });
        } else {
            // Not shown yet, but what the field goes on with should the reading fail.
            if (canonicalPlainText(text) !== canonicalPlainText(this.text)) {
                this.onOtherText();
            }
            this.text = text;
        }
        if (this.controller !== null) {
            this.ask((controller) => controller.opened(input));
        }
    }

    /** The form saved the record. What belongs to the text it saved becomes the valid version. */
    saved(info: TextFieldSaved): void {
        this.tell((controller) => {
            void controller.saved(info);
        });
    }

    /** There is an id where there was none, and its column holds another text than the user had. */
    savedOtherwise(recordId: string, became: UnclearSave): void {
        this.tell((controller) => {
            void controller.savedOtherwise(recordId, became);
        });
    }

    /** Whether a text is an earlier one of the user, which the form can have saved while they typed on. */
    wasStored(columnText: string): boolean {
        let answer = false;
        this.tell((controller) => {
            answer = controller.wasStored(columnText);
        });
        return answer;
    }

    /** The form does not say what the field belongs to. It is edited as plain text, and nothing is asked. */
    openWithoutTarget(columnText: string): void {
        this.end();
        this.showText(columnText, { reason: "unformatted", notices: ["incomplete"] });
    }

    /** The control is taken off the form. What the user changed is still sent by the controller. */
    dispose(): void {
        this.listeners.clear();
        this.end();
    }

    // --- what the user does ------------------------------------------------------

    /** One change made in the editor. */
    change(change: EditorChange): void {
        const before = this.shown.content;
        // The editor holds it already: this is for one that is built anew.
        this.shown = { ...this.shown, content: contentAfter(change) };
        this.text = change.plainText;
        if (before.kind !== this.shown.content.kind) {
            this.reviseNotices();
        }
        if (change.markdown !== null) {
            if (this.isRead) {
                this.images.saw(change.markdown);
            }
            this.report(change.markdown);
            return;
        }
        // The change that costs a field its formatting is reported as what it
        // leaves. Undoing it is the way back, and is not cut off here.
        const isLoss = before.kind === "markdown" && change.reason !== "loading";
        const markdown = isLoss || this.markdown === null ? null : formattingFor(change.plainText, this.markdown);
        if (markdown === null) {
            this.tell((controller) => {
                controller.change({ plainText: change.plainText });
            });
            return;
        }
        // Edited without formatting where there is some: the text is short
        // enough again, or the field was read while the user typed on.
        this.show({ kind: "markdown", markdown }, this.shown);
        this.report(markdown);
    }

    /** What the picker says about the people of the text, in the same turn as the change it belongs to. */
    mentioned(change: MentionChange): void {
        this.tell((controller) => {
            controller.mentioned(change);
        });
    }

    /** The focus left the field. Content that waited for that is in place. */
    leave(): void {
        this.tell((controller) => {
            controller.leave();
        });
    }

    private report(markdown: string): void {
        this.markdown = markdown;
        this.tell((controller) => {
            controller.change({ markdown });
        });
    }

    // --- the controller ----------------------------------------------------------

    /** Asks for the field, with a controller made for it if there is none. */
    private ask(call: (controller: TextFieldController) => unknown): void {
        try {
            const { api, ...options } = this.options;
            if (this.controller === null && api !== undefined && api !== null) {
                this.taken = 0;
                this.followed = 0;
                this.controller = new TextFieldController({ core: this.core, ...options, api, onChange: this.follow });
            }
            if (this.controller === null) {
                this.giveUp();
                return;
            }
            call(this.controller);
        } catch {
            this.giveUp();
        }
    }

    /** Tells the controller something, if there is one. */
    private tell(call: (controller: TextFieldController) => void): void {
        if (this.controller === null) {
            return;
        }
        try {
            call(this.controller);
        } catch {
            this.giveUp();
        }
    }

    /**
     * The controller failed, or there is nothing it could run on. The field
     * goes on as plain text with what the user has, until another is loaded.
     */
    private giveUp(): void {
        this.end();
        this.showText(this.text, this.asSetUp(NOT_AVAILABLE));
    }

    private end(): void {
        const { controller } = this;
        this.controller = null;
        this.markdown = null;
        this.notTold = [];
        try {
            controller?.dispose();
        } catch {
            // It is not asked for anything any more.
        }
    }

    /** What the controller says becomes what the field shows. */
    private readonly follow = (snapshot: TextFieldSnapshot): void => {
        const { state, features, markdown, plainText, revision } = snapshot;
        if (state === "loading") {
            // What it shows until then was settled when it was asked for.
            return;
        }
        this.isRead = true;
        this.formatting = features?.formatting ?? this.formatting;
        this.notTold = groupNotTold(snapshot.notTold);
        const isNews = revision !== this.followed;
        this.followed = revision;
        const readOnly = state === "readOnly";
        if (markdown === null || state === "tooLong") {
            if (state !== "tooLong") {
                this.markdown = null;
            }
            // In a field without formatting the text is the user's, unless it was replaced.
            const text = this.formatting === false && !isNews ? this.text : plainText;
            const showing = plainShowing(snapshot);
            if (showing !== NOT_AVAILABLE) {
                this.couldMention = features?.mentions === true;
            }
            this.showText(text, this.asSetUp(showing), { readOnly, isNews });
            return;
        }
        if (revision === this.taken) {
            // The text and its formatting are the user's.
            const { content } = this.shown;
            this.show(content, { readOnly, notices: formattedNotices(snapshot, content) });
            return;
        }
        this.taken = revision;
        this.images.saw(markdown);
        const content = contentFromStored(markdown, plainText);
        this.markdown = content.kind === "markdown" ? markdown : null;
        this.text = content.kind === "markdown" ? plainText : content.text;
        this.show(content, { readOnly, notices: formattedNotices(snapshot, content) });
    };

    // --- the view ------------------------------------------------------------------

    /** A field that was set up without formatting is not missing any, whatever becomes of it. It can be missing the mentions. */
    private asSetUp(showing: PlainShowing): PlainShowing {
        if (this.formatting !== false) {
            return showing;
        }
        return showing === NOT_AVAILABLE && this.couldMention ? NO_MENTIONS : NOTHING_TO_SAY;
    }

    /** The user's change took the formatting off the field, or brought it back: what is said about it goes and comes with it. */
    private reviseNotices(): void {
        const { content, readOnly, notices } = this.shown;
        const snapshot = this.controller?.snapshot;
        if (snapshot?.state === "formatted") {
            const next = formattedNotices(snapshot, content);
            if (next.length > 0 || notices.length > 0) {
                this.show(content, { readOnly, notices: next });
            }
        }
    }

    /** `isNews` has it counted as replaced where the text is the same: who is mentioned in it can be somebody else. */
    private showText(text: string, { reason, notices }: PlainShowing, { readOnly = false, isNews = false } = {}): void {
        const { content } = this.shown;
        const next = plainContent(text, reason);
        const isSame =
            content.kind === "plain" && next.kind === "plain" && content.text === next.text && content.reason === reason;
        this.text = next.kind === "plain" ? next.text : text;
        this.show(isSame && !isNews ? content : next, { readOnly, notices });
    }

    private show(content: EditorContent, { readOnly, notices }: Pick<FieldView, "readOnly" | "notices">): void {
        const { revision } = this.shown;
        const isOther = !isSameText(content, this.shown.content);
        this.shown = {
            content,
            revision: content === this.shown.content ? revision : revision + 1,
            formatting: this.formatting,
            readOnly,
            notices,
            notTold: this.notTold,
        };
        if (isOther) {
            this.onOtherText();
        }
        if (!this.isQuiet) {
            this.listeners.forEach((listener) => {
                listener();
            });
        }
    }
}
