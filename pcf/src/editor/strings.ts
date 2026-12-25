/**
 * The words the field shows, as one bag the caller fills from its resources.
 * The defaults are English and are what a test or a host without resources
 * gets.
 */
import type { ToldPlainReason } from "./content";
import { DEFAULT_PREVIEW_STRINGS } from "./fieldState";
import type { EditorNotice, PreviewStrings } from "./fieldState";
import type { FieldNotice, NotToldReason } from "./fieldView";
import type { HeadingLevel } from "./formatting/blocks";
import type { InlineKind } from "./formatting/inline";
import type { ListKind } from "./formatting/lines";

/** What the buttons above the text are called. */
export interface ToolbarStrings {
    readonly label: string;
    /** The key in front of a letter: "Ctrl". */
    readonly controlKey: string;
    /** What a line is: the button that says it, and opens the list to choose from. */
    readonly textStyle: string;
    readonly textStyleHint: string;
    /** By the level of the heading, 0 for text that is none. */
    readonly textStyles: Readonly<Record<0 | HeadingLevel, string>>;
    /** What the groups of buttons are called for whoever cannot see them. */
    readonly groups: Readonly<Record<"font" | "lists" | "insert" | "history", string>>;
    readonly more: string;
    /** The word on the button that mentions somebody, and what is said of it. */
    readonly mention: string;
    readonly mentionHint: string;
    /** The switch that shows the text with the signs it is written with. */
    readonly showSigns: string;
    readonly inline: Readonly<Record<InlineKind, string>>;
    /** The letters that stand for bold and italic text in this language. */
    readonly boldLetter: string;
    readonly italicLetter: string;
    readonly lists: Readonly<Record<ListKind, string>>;
    readonly quote: string;
    readonly rule: string;
    readonly undo: string;
    readonly redo: string;
    readonly link: string;
    /** The same button where the caret is in a link. */
    readonly linkEdit: string;
    readonly linkText: string;
    readonly linkAddress: string;
    readonly linkApply: string;
    readonly linkRemove: string;
    readonly linkCancel: string;
    /** Says that an address may not be linked to. */
    readonly linkRefused: string;
    /** The button that adds images, and what is said of it. */
    readonly image: string;
    readonly imageHint: string;
}

export interface MarkdownFieldStrings {
    readonly placeholder: string;
    /** Stands in for a value the user may not read. */
    readonly maskedValue: string;
    /** Says why the field is edited without formatting, by reason. */
    readonly plainNotices: Readonly<Record<ToldPlainReason, string>>;
    /** Says that a change just made cost the field its formatting, and how to get it back, by reason. */
    readonly droppedNotices: Readonly<Record<ToldPlainReason, string>>;
    /** Says that the field is close to the length limit. */
    readonly nearLimit: string;
    readonly charactersLeft: (remaining: number) => string;
    /** Below the text while it is written: how somebody is mentioned. */
    readonly mentionHint: string;
    /** Below the text while its signs are shown. */
    readonly signsHint: string;
    /** Below a text that cannot be changed. */
    readonly readOnlyHint: string;
    /** Says what there is to say about the field as a whole. */
    readonly fieldNotices: Readonly<Record<FieldNotice, string>>;
    /** Says who will not hear of being mentioned, and why. The names come as one text, and are never more than text. */
    readonly notTold: Readonly<Record<NotToldReason, (names: string) => string>>;
    /** Says what the editor did instead of what was asked. */
    readonly notices: Readonly<Record<EditorNotice, string>>;
    /** Describes the keys that do what a click does. */
    readonly keyboardHint: string;
    readonly toolbar: ToolbarStrings;
    readonly preview: PreviewStrings;
}

const DROPPED = "The formatting could not be kept. The text is edited as plain text; undo brings the formatting back.";

export const DEFAULT_MARKDOWN_FIELD_STRINGS: MarkdownFieldStrings = {
    placeholder: "Enter text",
    maskedValue: "* * * * *",
    plainNotices: {
        "too-long": "This text is longer than the editor formats. It is edited as plain text.",
        unreadable: "This text has too many levels to be shown with its formatting. It is edited as plain text.",
        limit: "This text cannot be shown with its formatting. It is edited as plain text.",
        error: "This text could not be read. It is edited as plain text.",
    },
    droppedNotices: {
        "too-long":
            "The text has become too long for its formatting. It is edited as plain text; undo brings the formatting back.",
        unreadable: DROPPED,
        limit: DROPPED,
        error: DROPPED,
    },
    nearLimit: "This text is close to the length up to which it is formatted.",
    charactersLeft: (remaining) => `${remaining.toString()} characters left`,
    mentionHint: "Type @ to mention a person.",
    signsHint: "The same text, with its formatting marks visible.",
    readOnlyHint: "You can only read this field.",
    fieldNotices: {
        offline: "No connection. You can keep editing the text.",
        "offline-locked": "No connection. The text cannot be changed right now.",
        incomplete: "This field is not set up completely. The text is saved as usual, without formatting.",
        unavailable: "Formatting is not available at the moment. The text is saved as usual.",
        "mentions-unavailable": "Mentions are not available right now. The text is saved as usual.",
        "other-version":
            "A newer version has been saved in the meantime. The field shows its formatting; the formatting applied here was not kept.",
        "outside-partly": "The text was changed outside this field. Some of its formatting was lost.",
        "outside-replaced": "The text was changed outside this field. Its formatting could not be kept.",
        "not-stored": "The formatting is not saved yet. The text is not affected.",
        "not-stored-any-more":
            "The formatting is no longer saved until the form is loaded again. The text is not affected.",
        "not-stored-locked": "The formatting is not saved. The text is not affected.",
    },
    notTold: {
        account: (names) => `Not notified: ${names}. This works only for other people whose account is active and readable here.`,
        recently: (names) => `Not notified: ${names}. The last mention on this record was only a short while ago.`,
        "field-full": (names) => `Not notified: ${names}. This field already has as many open notifications as are allowed.`,
        "hour-full": (names) => `Not notified: ${names}. The number of mentions allowed per hour has been reached.`,
        "not-available": (names) => `Not notified: ${names}. Notifications are not available in this environment yet.`,
        "turned-off": (names) => `Not notified: ${names}. Mentions are turned off for this field.`,
        other: (names) => `Not notified: ${names}. The notification could not be set up.`,
    },
    notices: {
        "paste-too-large": "The copied content is too large or too complex to keep its formatting. It was pasted as plain text.",
        "paste-over-limit": "With its formatting the text would be too long. It was pasted as plain text.",
        "paste-failed": "The copied content could not be converted. Only its plain text was pasted, if it has any.",
        "column-full": "This field has no room for more text.",
        "format-not-possible": "This formatting is not possible at this place.",
        "format-in-code": "This formatting is not possible in code.",
        "format-in-table": "This formatting is not possible in a table.",
        "mention-not-possible": "Nobody can be mentioned at this place.",
        "mention-in-code": "Nobody can be mentioned in code.",
    },
    keyboardHint: "Ctrl+Enter opens the link at the cursor or ticks the task on this line.",
    toolbar: {
        label: "Formatting",
        controlKey: "Ctrl",
        textStyle: "Text style",
        textStyleHint: "Heading or normal text",
        textStyles: { 0: "Normal text", 1: "Large heading", 2: "Heading", 3: "Small heading" },
        groups: { font: "Font", lists: "Lists", insert: "Insert", history: "History" },
        more: "More",
        mention: "Mention",
        mentionHint: "Mention a person (type @)",
        showSigns: "Show formatting marks",
        inline: {
            strong: "Bold",
            emphasis: "Italic",
            strikethrough: "Strikethrough",
            highlight: "Highlight",
            code: "Code",
        },
        boldLetter: "B",
        italicLetter: "I",
        lists: { bullet: "Bulleted list", ordered: "Numbered list", task: "Checklist" },
        quote: "Quote",
        rule: "Horizontal line",
        undo: "Undo",
        redo: "Redo",
        link: "Link",
        linkEdit: "Edit link",
        linkText: "Text",
        linkAddress: "Address",
        linkApply: "Apply",
        linkRemove: "Remove link",
        linkCancel: "Cancel",
        linkRefused: "This address cannot be linked to. Allowed are web addresses and email addresses.",
        image: "Image",
        imageHint: "Insert an image (PNG, JPG, GIF, up to 10 MB)",
    },
    preview: DEFAULT_PREVIEW_STRINGS,
};
