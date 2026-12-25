/**
 * What the parts of a field with mentions hand each other. Types only: nothing
 * in here does anything, and nothing in here knows Dataverse, CodeMirror or
 * React.
 *
 * Four parts meet here, and every member below says which of them delivers it
 * and which reads it:
 *
 * - the picker:     `editor/mentions/` and `domain/mentionDirectory.ts`. It
 *                   writes a picked name into the text and follows it there.
 * - the editor:     `components/MarkdownEditor.tsx` and what it is built from.
 *                   It takes the picker as an addition and knows nothing of it.
 * - the controller: `textfield/`. It reads and stores the directory and
 *                   registers mentions.
 * - the control:    `MentionControl/` and `components/ConnectedField.tsx`. It
 *                   puts the other three together and has the words for the
 *                   user.
 *
 * The rules behind the types are in `docs/v2-data-contract.de.md`, sections
 * 5.3, 6.14 and 10.5.
 */
import type { TextSpan } from "./mentionText";
import type { UserSearchProvider } from "./userSearch";

/**
 * A person as a field names them: an entry of the directory.
 *
 * The name says where the person stands in the text, the id says who it is. No
 * two entries of one directory have the same name for two people.
 */
export interface MentionPerson {
    /**
     * What stands behind the "@" in the plain text, never the masked form the
     * Markdown may hold. Delivered by the picker for a person it wrote, by the
     * controller for one it read; read by both, and by the control for a hint.
     */
    readonly name: string;
    /** Id of the user. Delivered with the name; read by the controller, which stores and registers it. */
    readonly userId: string;
}

/** Everyone a field mentions, each person once, in the order their names first stand in the text. */
export type MentionDirectory = readonly MentionPerson[];

/** One place in a plain text where a person is mentioned. The span reaches from the "@" to the end of the name. */
export interface MentionPlace extends TextSpan {
    /** Who is meant there. Delivered by the picker; read by the picker for showing and deleting, and by the controller. */
    readonly person: MentionPerson;
}

/**
 * The one rule that says who is mentioned in a plain text: every place where
 * the "@name" of somebody known stands, in the order of the text. Where a
 * shorter and a longer name fit the same place, the longer one counts. A name
 * also counts in capitals, because that is how a plain text writes a level 1
 * heading; the person it comes with still has the name as it is known.
 * `testvectors/mention-text.json` holds the cases.
 *
 * Delivered by the picker, in `domain/mentionDirectory.ts`. Read by the picker
 * for what it shows and deletes, and by the controller for a text the picker
 * never saw: one that was loaded, or changed outside the editor. Nobody writes
 * the rule a second time.
 */
export type ReadMentions = (plainText: string, known: MentionDirectory) => readonly MentionPlace[];

/**
 * What a column is set up for. Delivered by the controller, from
 * `settings.read`, before there is an editor; it does not change while the form
 * is open, except that `mentions` and `images` can go from true to false.
 */
export interface FieldFeatures {
    /** Whether the text is formatted. Read by the control, which hands it to the editor as `formatting`. */
    readonly formatting: boolean;
    /** Whether people can be mentioned. Read by the control, which builds the picker only then. */
    readonly mentions: boolean;
    /** Whether images can be added. Read by the control; those a text has show either way. */
    readonly images: boolean;
}

/** Why the picker does not write a person into the text. The text stays as it was typed. */
export type MentionRefusal =
    /** Another person with this name stands in the text already. */
    | "same-name"
    /** The text would be longer than the field or the column takes. */
    | "too-long"
    /** The field names as many people as a directory may hold. */
    | "too-many"
    /** The name cannot be found again in a text: it is empty, too long, or has a line break. */
    | "unusable-name"
    /** With the text around it, the name or one that stands there already would mean somebody else. */
    | "read-otherwise";

/** What the picker says about the people it mentions, after one change of the text. */
export interface MentionChange {
    /**
     * Everyone whose name stands in the text now, the person of `picked`
     * included. Delivered by the picker with every change after which this is
     * another directory, undoing included; read by the controller, which stores
     * it with the next draft.
     */
    readonly directory: MentionDirectory;
    /**
     * The person the user has just picked, or null when the change was none.
     * Delivered by the picker once for every pick, also of somebody who stands
     * in the text already. Read by the controller, which registers nobody else.
     */
    readonly picked: MentionPerson | null;
}

/** The words of the picker, in the language of the user. Delivered by the control from its resources; read by the picker. */
export interface MentionStrings {
    /** The accessible name of the list of people. */
    readonly people: string;
    /** Shown behind an "@" as long as nothing is typed: whom to mention, and that the name is typed. */
    readonly who: string;
    /** Shown while people are being looked up. */
    readonly searching: string;
    /** Shown when nobody matches. */
    readonly noMatches: string;
    /** Shown when looking up failed. It never carries the error itself. */
    readonly searchFailed: string;
    /** Shown under the list when there are more matches than it holds. */
    readonly moreMatches: string;
    /** Read out when the list is there, with the number of people in it. */
    readonly peopleFound: (count: number) => string;
    /** The title of a name while the field is read: a click opens the person. */
    readonly openPerson: (name: string) => string;
    /** The title of a name while the field is edited: which click opens the person. */
    readonly openPersonHint: (name: string) => string;
    /** Which key opens the person at the caret, for whoever cannot see the title. */
    readonly openPersonKeys: string;
    /** Shown instead of writing a person into the text, by reason. */
    readonly refusals: Readonly<Record<MentionRefusal, string>>;
}

/**
 * Everything the picker is built from. The control puts it together and hands
 * what the picker makes of it to the editor as one of its `additions`. It is
 * read when the editor is built and at no other time, so what can change
 * meanwhile is asked for by a function.
 */
export interface MentionSetup {
    /**
     * Who is known to be meant by a name in the text the editor holds.
     * Delivered by the controller: the directory it read, and after a new
     * revision of the text the one that belongs to it. Read by the picker when
     * the editor is built and whenever the text is replaced from outside.
     */
    readonly directory: () => MentionDirectory;
    /**
     * Whether people can be mentioned at this moment. Delivered by the
     * control: false once a registration was answered with "mentions are off",
     * and while there is no connection. Read by the picker before it opens,
     * looks anybody up or writes somebody into the text; names that stand in
     * the text stay what they are.
     */
    readonly enabled: () => boolean;
    /** Looks people up. Delivered by the control, from `services/`; read by the picker, never before a character follows the "@". */
    readonly search: UserSearchProvider;
    /** Most people one directory may name. Delivered by the control, from the contract's limits; read by the picker. */
    readonly maxPeople: number;
    /** Delivered by the control; read by the picker. */
    readonly strings: MentionStrings;
    /**
     * Opens the record of somebody who is mentioned. Delivered by the control,
     * null where the host has no way to; called by the picker on the act that
     * opens a link. A name then says that it can be opened, and otherwise not.
     */
    readonly open: ((person: MentionPerson) => void) | null;
    /**
     * Told about a change of who is mentioned. Delivered by the control, which
     * passes it on to the controller; called by the picker. The editor reports
     * the text of the same change on its own, in the same turn and in no fixed
     * order: whoever reads both sends nothing between the two.
     */
    readonly onChange: (change: MentionChange) => void;
}

/** A person the user picked and who will not hear of it. Their name stays in the text and in the directory. */
export interface MentionNotTold {
    /** Who it is. Delivered by the controller; read by the control for its hint. */
    readonly person: MentionPerson;
    /** The code the plug-in gave. Delivered by the controller; read by the control, which has words for the codes it knows. */
    readonly code: string;
}
