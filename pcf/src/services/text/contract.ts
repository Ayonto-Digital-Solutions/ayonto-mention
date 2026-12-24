/**
 * The values of the data contract that the control needs, as constants.
 *
 * The contract is `powerplatform/contract/ayonto_text.contract.json`, explained
 * in `docs/v2-data-contract.de.md`. It does not go into the bundle: every value
 * stands here once more, and `tests/text/contract.test.ts` holds each of them
 * against the file. A value that is changed in one place only fails that test.
 *
 * Nothing in this module decides anything. What a code means is the contract's
 * to say; `reactions.ts` only looks it up here.
 */

/** Logical name of the tool table, as `context.webAPI` wants it. */
export const TEXT_TABLE = "ayonto_text";

/** The schema version every request row names. */
export const TEXT_SCHEMA_VERSION = 1;

/** The columns of the tool table the control sets or reads. */
export const COLUMN = {
    id: "ayonto_textid",
    key: "ayonto_key",
    name: "ayonto_name",
    kind: "ayonto_kind",
    schemaVersion: "ayonto_schemaversion",
    requestKind: "ayonto_requestkind",
    requestStatus: "ayonto_requeststatus",
    errorCode: "ayonto_errorcode",
    result: "ayonto_result",
    recordTable: "ayonto_recordtable",
    recordId: "ayonto_recordid",
    sourceField: "ayonto_sourcefield",
    draftId: "ayonto_draftid",
    recipientUserId: "ayonto_recipientuserid",
    plainHash: "ayonto_plainhash",
    sequence: "ayonto_sequence",
    rulesVersion: "ayonto_rulesversion",
    version: "ayonto_version",
    markdown: "ayonto_markdown",
    data: "ayonto_data",
} as const;

/**
 * The six columns the control sets on every request row, in the contract's
 * order. A request row carries these and the input columns of its kind, and
 * nothing else: anything more is refused by the plug-in.
 */
export const CLIENT_COLUMNS = [
    COLUMN.id,
    COLUMN.key,
    COLUMN.name,
    COLUMN.kind,
    COLUMN.schemaVersion,
    COLUMN.requestKind,
] as const;

/** The columns of the answer the control asks for with every retrieve. */
export const ANSWER_COLUMNS = [COLUMN.requestStatus, COLUMN.errorCode, COLUMN.result] as const;

/** Choice value of the row kind `request`. */
export const ROW_KIND_REQUEST = 141440006;

/** The placeholder in the key format of a request row. */
export const REQUEST_KEY_PLACEHOLDER = "{requestId}";

/** Key format of a request row; the name of the row is the same value. */
export const REQUEST_KEY_FORMAT = "r|{requestId}";

/** Choice values of `ayonto_requeststatus` the control tells apart. */
export const REQUEST_STATUS = {
    done: 141440002,
    rejected: 141440003,
} as const;

/** The request kinds the control sends in this milestone. */
export type RequestKind =
    | "settings.read"
    | "field.read"
    | "draft.save"
    | "draft.commit"
    | "draft.bind"
    | "cleanup.run";

/** How strictly a kind wants an input column. */
export type InputNeed = "required" | "oneOf" | "optional";

export interface RequestInput {
    readonly column: string;
    readonly need: InputNeed;
}

/**
 * One case of a result with status `done`: which fields `ayonto_result` then
 * carries, and which output columns the row. `when` names the fields of the
 * result that tell the case apart; a kind with one case has an empty `when`.
 */
export interface ResultCase {
    readonly when: Readonly<Record<string, string | boolean>>;
    readonly fields: readonly string[];
    readonly outputColumns: readonly string[];
}

export interface RequestKindContract {
    /** Choice value of `ayonto_requestkind`. */
    readonly value: number;
    /** True when the result is worked out at the moment of the retrieve. */
    readonly computed: boolean;
    readonly input: readonly RequestInput[];
    /** Every output column a row of this kind can carry. */
    readonly outputColumns: readonly string[];
    readonly cases: readonly ResultCase[];
}

const FIELD_STATE_FULL = [
    "state",
    "version",
    "rulesVersion",
    "storedHash",
    "actorUserId",
    "modifiedOn",
    "directory",
    "withheld",
    "draftSequence",
] as const;

const SETTINGS_FIELDS = ["enabled", "version", "mentions", "images", "templates", "limits", "cleanup", "admin"] as const;

/** What the contract says about each request kind the control sends. */
export const REQUEST_KINDS: Readonly<Record<RequestKind, RequestKindContract>> = {
    "settings.read": {
        value: 141440001,
        computed: true,
        input: [
            { column: COLUMN.recordTable, need: "required" },
            { column: COLUMN.sourceField, need: "required" },
        ],
        outputColumns: [],
        cases: [
            { when: { admin: false }, fields: SETTINGS_FIELDS, outputColumns: [] },
            { when: { admin: true }, fields: [...SETTINGS_FIELDS, "settings"], outputColumns: [] },
        ],
    },
    "field.read": {
        value: 141440002,
        computed: true,
        input: [
            { column: COLUMN.recordTable, need: "required" },
            { column: COLUMN.recordId, need: "required" },
            { column: COLUMN.sourceField, need: "required" },
        ],
        outputColumns: [COLUMN.markdown],
        cases: [
            { when: { state: "current" }, fields: FIELD_STATE_FULL, outputColumns: [COLUMN.markdown] },
            {
                when: { state: "stale", withheld: false },
                fields: FIELD_STATE_FULL,
                outputColumns: [COLUMN.markdown],
            },
            { when: { state: "stale", withheld: true }, fields: ["state", "storedHash", "withheld"], outputColumns: [] },
            { when: { state: "none" }, fields: ["state", "version", "storedHash", "draftSequence"], outputColumns: [] },
            { when: { state: "oversize" }, fields: ["state"], outputColumns: [] },
        ],
    },
    "draft.save": {
        value: 141440003,
        computed: false,
        input: [
            { column: COLUMN.recordTable, need: "required" },
            { column: COLUMN.recordId, need: "oneOf" },
            { column: COLUMN.draftId, need: "oneOf" },
            { column: COLUMN.sourceField, need: "required" },
            { column: COLUMN.plainHash, need: "required" },
            { column: COLUMN.sequence, need: "required" },
            { column: COLUMN.rulesVersion, need: "required" },
            { column: COLUMN.version, need: "optional" },
            { column: COLUMN.markdown, need: "optional" },
            { column: COLUMN.data, need: "optional" },
        ],
        outputColumns: [],
        cases: [{ when: {}, fields: ["matchesStored", "expiresOn", "sequence"], outputColumns: [] }],
    },
    "draft.commit": {
        value: 141440004,
        computed: false,
        input: [
            { column: COLUMN.recordTable, need: "required" },
            { column: COLUMN.recordId, need: "required" },
            { column: COLUMN.sourceField, need: "required" },
            { column: COLUMN.version, need: "optional" },
            { column: COLUMN.sequence, need: "optional" },
        ],
        outputColumns: [],
        cases: [{ when: {}, fields: ["version"], outputColumns: [] }],
    },
    "draft.bind": {
        value: 141440005,
        computed: false,
        input: [
            { column: COLUMN.recordTable, need: "required" },
            { column: COLUMN.recordId, need: "required" },
            { column: COLUMN.sourceField, need: "required" },
            { column: COLUMN.draftId, need: "required" },
        ],
        outputColumns: [],
        cases: [{ when: {}, fields: ["bound", "committed", "version", "images"], outputColumns: [] }],
    },
    "cleanup.run": {
        value: 141440011,
        computed: false,
        input: [],
        outputColumns: [],
        cases: [{ when: {}, fields: ["state", "deleted", "emptied"], outputColumns: [] }],
    },
};

/** The request kinds the control sends, in the contract's order. */
export const SENT_REQUEST_KINDS = Object.keys(REQUEST_KINDS) as readonly RequestKind[];

/**
 * The state of `field.read` an unknown state is treated as. The contract says
 * so in words only (section 6.8.2); there is no value for it in the file.
 */
export const UNKNOWN_FIELD_STATE_COUNTS_AS = "none";

/**
 * How a code of the plug-in stands in the text of an error: anywhere in it,
 * not necessarily at its start. This is the one way the control reads a code.
 */
export const ERROR_CODE_PATTERN = "AYONTO_TEXT\\|([A-Z][A-Z0-9_]*)\\|";

/** The codes after which the control sends a request once more. */
export const RETRY_CODES = ["INTERNAL", "CONCURRENT_UPDATE"] as const;

/** After what the control repeats a request at all (`client.retryAfter`). */
export const RETRY_AFTER = ["transport", ...RETRY_CODES, "unknown"] as const;

/** The request kinds that are never sent a second time. */
export const NEVER_RETRIED: readonly RequestKind[] = ["cleanup.run"];

/** The limits of the contract the control keeps to, by their names there. */
export const LIMITS = {
    /** Longest the control waits for one call. A later answer is discarded. */
    callTimeoutSeconds: 30,
    /** Most times the control creates the row of one request. */
    createAttempts: 2,
    /** Most times the control reads the row of one request after it was created. */
    retrieveAttempts: 2,
    /** Earliest a request is sent again after a limit was reached. */
    retryLaterSeconds: 60,
    /** Shortest time between the starts of two sequences of `cleanup.run`. */
    cleanupIntervalMinutes: 60,
    /** Most `cleanup.run` requests a control sends one after the other. */
    cleanupCallsInARow: 5,
    /** How long the control waits before its next `cleanup.run`. */
    cleanupCallGapSeconds: 10,
    /** Longest Markdown and longest plain text of one field. */
    markdownMaxLength: 10000,
    /** Longest `ayonto_data` of a `draft.save` request. */
    draftDataMaxLength: 65536,
    /** Most people the directory of one field may name. */
    directoryMaxEntries: 200,
} as const;

/** The states a `cleanup.run` reports. Only `running` asks for another call. */
export const CLEANUP_STATE_RUNNING = "running";

/** What the control does after a request, by the names of the contract. */
export type Reaction =
    | "pageOff"
    | "fieldOff"
    | "noDraft"
    | "later"
    | "rereadOnce"
    | "resendOnce"
    | "plainText"
    | "retryOnce"
    | "keepAndHint"
    | "plainTextUntilReload"
    | "keepAndSendWithNextChange"
    | "nothing";

/** The classes of codes (`client.reactions.classes`), in the contract's order. */
export const REACTION_CLASSES: readonly { readonly name: Reaction; readonly codes: readonly string[] }[] = [
    { name: "fieldOff", codes: ["COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE"] },
    { name: "noDraft", codes: ["HOST_NOT_WRITABLE", "HOST_CREATE_DENIED"] },
    { name: "later", codes: ["LIMIT_DRAFTS", "LIMIT_REQUESTS", "LIMIT_DAILY_BYTES"] },
    {
        name: "rereadOnce",
        codes: ["COMMIT_DENIED", "BIND_DENIED", "VERSION_CONFLICT", "HASH_MISMATCH", "DRAFT_NOT_FOUND"],
    },
    { name: "pageOff", codes: ["KEY_INDEX_INACTIVE", "PROTOCOL_VERSION"] },
    { name: "resendOnce", codes: ["DRAFT_OUTDATED"] },
    { name: "plainText", codes: ["MARKDOWN_TOO_LONG"] },
    { name: "retryOnce", codes: ["INTERNAL", "CONCURRENT_UPDATE"] },
];

/** The reaction to a code no class names, known to the control or not. */
export const DEFAULT_REACTION: Reaction = "keepAndHint";

/**
 * The name the contract's overrides use for that default
 * (`client.reactions.overrides[].classes`).
 */
export const DEFAULT_CLASS = "default";

/** What follows a request that has no result, by request kind. */
export const AFTER_FAILED: Readonly<Record<RequestKind, Reaction>> = {
    "settings.read": "fieldOff",
    "field.read": "plainTextUntilReload",
    "draft.save": "keepAndSendWithNextChange",
    "draft.commit": "rereadOnce",
    "draft.bind": "rereadOnce",
    "cleanup.run": "nothing",
};

/**
 * The request kinds that answer some classes with a reaction of their own
 * (`client.reactions.overrides`). `default` stands for the default reaction.
 */
export const REACTION_OVERRIDES: readonly {
    readonly request: RequestKind;
    readonly classes: readonly string[];
    readonly reaction: Reaction;
}[] = [
    {
        request: "settings.read",
        classes: ["noDraft", "later", "rereadOnce", "resendOnce", "plainText", "default"],
        reaction: "fieldOff",
    },
    { request: "field.read", classes: ["later", "default"], reaction: "plainTextUntilReload" },
    {
        request: "cleanup.run",
        classes: ["fieldOff", "noDraft", "later", "rereadOnce", "resendOnce", "plainText", "retryOnce", "default"],
        reaction: "nothing",
    },
];

/** The reaction when a row comes back unprocessed: the plug-in is not active. */
export const PLUGIN_INACTIVE_REACTION: Reaction = "pageOff";

// --- after the field was read again (`client.reactions.afterReread`) ----------

/** The request kinds after which the control reads the field once more. */
export type RereadKind = "draft.commit" | "draft.bind";

/**
 * What a reading after a commit or a bind that did not go through can show.
 * B is the version the draft of the session is based on, n its sequence
 * number, and the Markdown of the session the one stored with the draft n.
 *
 * `current`:                the reading has a version that belongs to the plain text.
 * `versionAboveBase`:       its version is greater than B.
 * `versionIsBase`:          its version is B.
 * `markdownIsTheSessions`:  its Markdown is the Markdown of the session.
 * `markdownIsRemembered`:   its Markdown is that of an earlier draft of the
 *                           session whose commit or bind ended without an answer.
 * `draftSequenceIsOwn`:     it names the sequence number n.
 * `draftSequenceIsOther`:   it names a sequence number, and not n.
 * `oversize`:               the plain text of the column is too long.
 */
export type RereadCondition =
    | "current"
    | "versionAboveBase"
    | "versionIsBase"
    | "markdownIsTheSessions"
    | "markdownIsRemembered"
    | "draftSequenceIsOwn"
    | "draftSequenceIsOther"
    | "oversize";

/** The names of the rows: what the reading means. */
export type RereadOutcome =
    | "ownAdopted"
    | "ownEarlierAdopted"
    | "foreignVersion"
    | "notAdopted"
    | "noOwnDraft"
    | "bound"
    | "notBound"
    | "oversize"
    | "otherState";

export interface RereadRow {
    readonly name: RereadOutcome;
    /** All of these hold. A row without conditions always fits. */
    readonly when: readonly RereadCondition[];
    /** What becomes of the Markdown of the session. */
    readonly markdown: "kept" | "replaced" | "plainText";
    readonly then:
        | "continue"
        | "saveAgainOnReadVersion"
        | "showReadVersion"
        | "sendOnceMore"
        | "saveWithNextChange"
        | "asOversizeOnLoad";
    readonly hint: "none" | "changedByOther" | "notSaved" | "asOnLoad";
}

const REREAD_OWN_ADOPTED: RereadRow = {
    name: "ownAdopted",
    when: ["current", "versionAboveBase", "markdownIsTheSessions"],
    markdown: "kept",
    then: "continue",
    hint: "none",
};
const REREAD_OWN_EARLIER_ADOPTED: RereadRow = {
    name: "ownEarlierAdopted",
    when: ["current", "versionAboveBase", "markdownIsRemembered"],
    markdown: "kept",
    then: "saveAgainOnReadVersion",
    hint: "none",
};
const REREAD_FOREIGN_VERSION: RereadRow = {
    name: "foreignVersion",
    when: ["current", "versionAboveBase"],
    markdown: "replaced",
    then: "showReadVersion",
    hint: "changedByOther",
};
const REREAD_OVERSIZE: RereadRow = {
    name: "oversize",
    when: ["oversize"],
    markdown: "plainText",
    then: "asOversizeOnLoad",
    hint: "asOnLoad",
};
/** The row every table ends with: whatever no row before it names. */
export const REREAD_OTHER_STATE: RereadRow = {
    name: "otherState",
    when: [],
    markdown: "kept",
    then: "saveWithNextChange",
    hint: "notSaved",
};

/**
 * What holds after the field was read again, by the request kind that was not
 * done. The first row that fits decides.
 */
export const AFTER_REREAD: Readonly<Record<RereadKind, readonly RereadRow[]>> = {
    "draft.commit": [
        REREAD_OWN_ADOPTED,
        REREAD_OWN_EARLIER_ADOPTED,
        REREAD_FOREIGN_VERSION,
        {
            name: "notAdopted",
            when: ["current", "versionIsBase", "draftSequenceIsOwn"],
            markdown: "kept",
            then: "sendOnceMore",
            hint: "none",
        },
        { name: "noOwnDraft", when: ["current", "versionIsBase"], markdown: "kept", then: "saveWithNextChange", hint: "notSaved" },
        REREAD_OVERSIZE,
        REREAD_OTHER_STATE,
    ],
    "draft.bind": [
        REREAD_OWN_ADOPTED,
        REREAD_OWN_EARLIER_ADOPTED,
        REREAD_FOREIGN_VERSION,
        { name: "bound", when: ["draftSequenceIsOwn"], markdown: "kept", then: "saveWithNextChange", hint: "notSaved" },
        { name: "notBound", when: ["draftSequenceIsOther"], markdown: "kept", then: "sendOnceMore", hint: "none" },
        REREAD_OVERSIZE,
        REREAD_OTHER_STATE,
    ],
};

/**
 * The classes that go on applying to the reading itself and to the request
 * that is sent once more (`classesThatApply`). The retry is the transport's.
 */
export const REREAD_CLASSES: readonly Reaction[] = ["fieldOff", "pageOff", "retryOnce"];

/** What every other code means there, and a reading or a second request without a result. */
export const REREAD_FAILED_REACTION: Reaction = "keepAndHint";

/** The code whose rejection carries the stored sequence number in its result. */
export const CODE_DRAFT_OUTDATED = "DRAFT_OUTDATED";

// --- what the second milestone adds -------------------------------------------
//
// The tables above are what a control of the first milestone goes by, and the
// scenarios of that milestone are run against them. Each table below is the
// whole table as the second milestone has it, so whoever moves on to it uses
// the one instead of the other and never both.

/** The request kinds the control sends in the second milestone. */
export type RequestKindM2 = RequestKind | "mention.register";

/** What the contract says about registering a mention. */
const MENTION_REGISTER: RequestKindContract = {
    value: 141440006,
    computed: false,
    input: [
        { column: COLUMN.recordTable, need: "required" },
        { column: COLUMN.recordId, need: "required" },
        { column: COLUMN.sourceField, need: "required" },
        { column: COLUMN.recipientUserId, need: "required" },
    ],
    outputColumns: [],
    cases: [{ when: {}, fields: ["eventId", "episode", "outcome"], outputColumns: [] }],
};

/**
 * What `outcome` of `mention.register` says. `duplicate` is no failure: the
 * person has been told about this field already, and nothing is sent again.
 */
export const MENTION_OUTCOME = { created: "created", duplicate: "duplicate" } as const;

/**
 * The state of `field.read` for a version without formatting that names
 * people. It carries the directory and no Markdown.
 */
export const FIELD_STATE_PLAIN = "plain";

const FIELD_READ_PLAIN: ResultCase = {
    when: { state: FIELD_STATE_PLAIN },
    fields: ["state", "version", "rulesVersion", "storedHash", "modifiedOn", "directory", "draftSequence"],
    outputColumns: [],
};

/**
 * The field of `settings.read` that says whether the column is formatted:
 * `{ enabled }`. It is not among the fields the control insists on. A plug-in
 * of 2.0 does not send it, and that is no incomplete result.
 */
export const SETTINGS_MARKDOWN_FIELD = "markdown";

/**
 * What holds when the result has no such field
 * (`client.withoutFormatting.settingsWithoutMarkdown`): formatting as before,
 * and no mentions whatever `mentions.enabled` says, because a plug-in that does
 * not name the field does not answer `mention.register` either.
 */
export const SETTINGS_WITHOUT_MARKDOWN = { markdown: true, mentions: false } as const;

const { "field.read": FIELD_READ, "cleanup.run": CLEANUP_RUN, ...OTHER_KINDS } = REQUEST_KINDS;

/** What the contract says about each request kind the control sends, second milestone. */
export const REQUEST_KINDS_M2: Readonly<Record<RequestKindM2, RequestKindContract>> = {
    "settings.read": OTHER_KINDS["settings.read"],
    "field.read": {
        ...FIELD_READ,
        cases: FIELD_READ.cases.flatMap((entry) =>
            // The contract names it in front of the state an unknown one counts as.
            entry.when.state === UNKNOWN_FIELD_STATE_COUNTS_AS ? [FIELD_READ_PLAIN, entry] : [entry]
        ),
    },
    "draft.save": OTHER_KINDS["draft.save"],
    "draft.commit": OTHER_KINDS["draft.commit"],
    "draft.bind": OTHER_KINDS["draft.bind"],
    "mention.register": MENTION_REGISTER,
    "cleanup.run": CLEANUP_RUN,
};

/** The request kinds the control sends in the second milestone, in the contract's order. */
export const SENT_REQUEST_KINDS_M2 = Object.keys(REQUEST_KINDS_M2) as readonly RequestKindM2[];

/**
 * What the control does after a request, second milestone.
 *
 * `notNotified`:   the name stays in the text and in the directory, a hint says
 *                  that the person was not told, and they are registered again
 *                  only when they are picked again.
 * `mentionsOff`:   no picker and no registration until the form is loaded again.
 *                  The directory is carried on.
 * `registerAgain`: the person is registered at the next occasion, if their name
 *                  still stands in the text then. No hint.
 */
export type ReactionM2 = Reaction | "notNotified" | "mentionsOff" | "registerAgain";

const CLASS_NOT_NOTIFIED = "notNotified";
const CLASS_MENTIONS_OFF = "mentionsOff";

/** The classes of codes, second milestone, in the contract's order. */
export const REACTION_CLASSES_M2: readonly { readonly name: ReactionM2; readonly codes: readonly string[] }[] = [
    ...REACTION_CLASSES,
    {
        name: CLASS_NOT_NOTIFIED,
        codes: ["RECIPIENT_INVALID", "LIMIT_COOLDOWN", "LIMIT_RECIPIENTS_FIELD", "LIMIT_INITIATOR_HOUR"],
    },
    { name: CLASS_MENTIONS_OFF, codes: ["NOT_AVAILABLE", "MENTIONS_DISABLED"] },
];

/** What follows a request that has no result, second milestone. */
export const AFTER_FAILED_M2: Readonly<Record<RequestKindM2, ReactionM2>> = {
    "settings.read": AFTER_FAILED["settings.read"],
    "field.read": AFTER_FAILED["field.read"],
    "draft.save": AFTER_FAILED["draft.save"],
    "draft.commit": AFTER_FAILED["draft.commit"],
    "draft.bind": AFTER_FAILED["draft.bind"],
    "cleanup.run": AFTER_FAILED["cleanup.run"],
    "mention.register": "registerAgain",
};

/**
 * The reactions of their own, second milestone. A kind that answers every code
 * alike (`settings.read`, `cleanup.run`) does so for the new classes too.
 */
export const REACTION_OVERRIDES_M2: readonly {
    readonly request: RequestKindM2;
    readonly classes: readonly string[];
    readonly reaction: ReactionM2;
}[] = [
    ...REACTION_OVERRIDES.map((entry) =>
        entry.request === "field.read"
            ? entry
            : {
                  ...entry,
                  classes: entry.classes.flatMap((name) =>
                      name === DEFAULT_CLASS ? [CLASS_NOT_NOTIFIED, CLASS_MENTIONS_OFF, name] : [name]
                  ),
              }
    ),
    { request: "mention.register", classes: ["later"], reaction: "registerAgain" },
];
