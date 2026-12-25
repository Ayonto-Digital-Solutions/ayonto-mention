#!/usr/bin/env python3
"""The `ayonto_text` data contract agrees with itself and with its document.

The contract exists twice: as prose for people in `docs/v2-data-contract.de.md`
and as data for programs in `powerplatform/contract/ayonto_text.contract.json`.
The control, the plug-in and the table source are each built from one of the two,
so a difference between them is a bug nobody would look for.

The JSON keeps every list as the first milestone delivered it and what came later
under `additions` (`text_contract.py`). Asked here is the whole: the lists with
everything that is added to them. Whether the additions themselves are sound is
asked once more on its own.

Two questions are asked here, both of the files in the repository:

* Is the JSON consistent in itself? A request kind must only use columns that
  exist, every key has to fit its column, the published check values have to be
  what the published algorithm produces.
* Does the document name the same things? Every table in the document that is
  preceded by a `<!-- contract:... -->` marker is compared with the JSON.

The checks are functions that return what is wrong. That lets the last test
class falsify the contract in memory and prove that each kind of mistake is
actually reported, instead of trusting a check that has only ever seen a
correct file.
"""

from __future__ import annotations

import copy
import hashlib
import json
import re
import tempfile
import unittest
import uuid
from pathlib import Path

from text_contract import MILESTONES, add, as_of, place

ROOT = Path(__file__).resolve().parents[2]
CONTRACT_PATH = ROOT / "powerplatform" / "contract" / "ayonto_text.contract.json"
DOCUMENT_PATH = ROOT / "docs" / "v2-data-contract.de.md"
#: The hash vectors of the plain text core, which control and server read in
#: their own tests. The contract carries an excerpt of them under the same names.
SHARED_HASH_VECTORS = ROOT / "testvectors" / "plain-text-hash.json"

#: The plug-in that carries the steps: the one signed assembly of the solution,
#: built for .NET Framework 4.8, and in it one type that handles every step on
#: the tool table. There is no second assembly. Stated here as well as in the
#: contract, because the plug-in package builds under these names and the
#: package checker looks for whatever the contract says. A contract that named
#: something else would lock every release, or accept another assembly.
PLUGIN_ASSEMBLY = "Ayonto.Mention.Ingest"
PLUGIN_TYPE = "Ayonto.Mention.Ingest.TextRequestPlugin"
#: What the assembly is registered under besides its name. The project file and
#: the key decide both; `test_plugin_registration.py` holds the contract to them.
PLUGIN_VERSION = "1.0.0.0"
PLUGIN_TOKEN = "0e66244ba4f12435"

#: When the step on Retrieve works a result out. Stated, not derived: a
#: condition that silently went missing would hand a result to somebody who did
#: not ask, or keep a dead row as a handle to read with.
RESULT_STEP_CONDITIONS = ["request", "done", "computed", "createdByCaller", "sameUser", "notExpired"]
#: What a field can be for the one who reads it.
FIELD_STATES = ["current", "stale", "plain", "none", "oversize"]
#: After what the control tries a request once more, and what it never repeats.
RETRY_AFTER = ["transport", "INTERNAL", "CONCURRENT_UPDATE", "unknown"]
NEVER_RETRIED = ["cleanup.run"]
#: The request kinds that ask whether the column is supported without the cache:
#: each of them changes a service row because of the host value or the settings.
UNCACHED_SUPPORT_CHECK = ["field.read", "draft.commit", "draft.bind", "settings.save", "cleanup.run"]
#: The same for the step on Retrieve. A column that has just been protected
#: comes back empty for a user without the right to it, not as an error: with a
#: cache that still calls it open, the read would hand out the old Markdown as stale.
UNCACHED_IN_RESULT_STEP = ["field.read"]

#: The one value of the one column a request may carry though its kind does not
#: take it. The platform may fill in the default of a yes-or-no column before
#: the guard runs. A longer list would open the closed list of columns.
TOLERATED_DEFAULTS = [{"column": "ayonto_episodeopen", "value": False}]
#: The steps that mark what the plug-in writes. Guard and processing both do: nobody has shown yet
#: whether a parent context is seen with a variable while its step still runs. The delivery runs on
#: its own, long after them, and writes the outcome itself.
OWN_WRITES_MARKED_IN = ["guard", "processing", "delivery"]
#: The steps of the contract the package does not carry yet. An environment that
#: does not offer the message for the table would refuse the whole import.
NOT_PACKAGED = ["restoreBlock"]

#: What one clean-up call does, in this order. The write of the second step is
#: the lock, and it is not the first step: a write to a row that is not there fails.
CLEANUP_PROTOCOL = ["readUnlocked", "lock", "readState", "work", "writeState"]

#: What the lock row keeps between two calls.
CLEANUP_STATE = ["runStartedOn", "runOpen", "cursors", "lastCallOn", "lastFinishedOn"]

#: The reasons a clean-up phase acts on a row.
CLEANUP_WHEN = ("expired", "noExpiryAndOld", "planted", "columnNotSupported", "staleTooLong", "pendingTooLong", "emailSending")

#: The order the guard looks in. The first violation decides the code.
GUARD_ORDER = [
    "KEY_INDEX_INACTIVE",
    "PROTOCOL_CALLER",
    "PROTOCOL_VERSION",
    "PROTOCOL_KIND",
    "PROTOCOL_FIELDS",
    "PROTOCOL_OWNER",
    "LIMIT_REQUESTS",
]

#: The searches that do not know the whole key, and how many rows each looks at.
#: Every one runs inside a request, so every one has an access path and an end.
SEARCHES = {
    "draftsOfField": "adoptionCandidates",
    "unboundDraftsOfCreator": 2,
    "unboundDraftsOfCaller": "unboundDraftsPerUser",
    "openRequestsOfCaller": "openRequestsPerUser",
    "lastEpisodeOfRecipient": 1,
    "recentMentionsOfRecipient": 1,
    "openMentionsOfField": "openMentionsSeen",
    "grantedShares": "sharesPerCall",
}
#: The searches that say which rows come first. Each of them stops at its end and works on what it found, so which rows
#: that are must not be left to the database. The others only count, or ask whether there is one.
SEARCH_ORDERS = {
    "draftsOfField": "savedOnDescending",
    "lastEpisodeOfRecipient": "episodeDescending",
    "openMentionsOfField": "keyAscending",
    "grantedShares": "keyAscending",
}
#: Where the keys of the rows begin that never expire on their own. A search among them cannot leave dead rows out,
#: and the last episode of a person has to be found even when it is over.
KEPT_ROWS_PREFIX = "m|"

#: Which state field.read reports. The first line that applies decides.
FIELD_STATE_RANK = [
    ("plainTooLong", "oversize"),
    ("noFieldState", "none"),
    # A version without formatting is never reported as current: a control of 2.0 would show an empty field.
    ("unformattedFits", "plain"),
    ("unformattedWithoutPeople", "none"),
    ("matches", "current"),
    ("unformattedForWriter", "plain"),
    ("emptyFieldState", "none"),
    ("staleTooLong", "none"),
    ("otherwise", "stale"),
]

#: The columns the adoption rule reads from a host record. A host table has to have them.
HOST_SYSTEM_COLUMNS = ("createdby", "createdon", "modifiedby", "modifiedon")

#: The two steps before hashing, in their order. Stated here as well as in the
#: contract: they are the plain text core's to decide, and a contract that
#: listed other steps would be describing a hash nobody computes. There is no
#: Unicode normal form among them: the plug-in runs on .NET Framework, where
#: Windows does the normalising and may differ from a browser or fail.
HASH_NORMALISATION = ["line-endings-to-lf", "lone-surrogate-to-replacement-character"]

#: What the plain text core decides and the contract takes over
#: (`MAX_TEXT_LENGTH`, `PLAIN_TEXT_RULES_VERSION`). Stated, not derived: the
#: core is TypeScript, and no test here can read it.
PLAIN_TEXT_MAX_LENGTH = 10000
PLAIN_TEXT_RULES_VERSION = 1

OPTION_BASE = 141440000
#: What Dataverse allows, not what the contract happens to use.
MAX_TEXT = 4000
MAX_MEMO = 1048576
MAX_KEY_BYTES = 900

COLUMN_TYPES = {"primarykey", "nvarchar", "ntext", "int", "bit", "picklist", "datetime"}
PRIVILEGES = ["Create", "Read", "Write", "Delete", "Append", "AppendTo", "Assign", "Share"]
DEPTHS = {"Basic": "Benutzer", "Local": "Unternehmenseinheit", "Deep": "Übergeordnet", "Global": "Organisation"}

#: How long each placeholder of a key format can get, as the column that carries
#: the same value. `requestId` has no column of its own: it only lives in the key.
PLACEHOLDER_COLUMNS = {
    "table": "ayonto_recordtable",
    "field": "ayonto_sourcefield",
    "recordId": "ayonto_recordid",
    "draftId": "ayonto_draftid",
    "userId": "ayonto_actoruserid",
    "sha256": "ayonto_contenthash",
    "recipientUserId": "ayonto_recipientuserid",
}
UUID_LENGTH = 36
#: Parts of a key that are no column of their own, with their length.
#: `requestId` only lives in the key, `day` is a UTC day written as yyyymmdd,
#: `episode` a whole number without leading zeros, at most 2147483647.
FIXED_PLACEHOLDERS = {"requestId": UUID_LENGTH, "day": 8, "episode": 10}

#: An entry of a directory at its longest: the name the document allows, a
#: user id and the JSON around them.
DIRECTORY_NAME_LENGTH = 200
LONGEST_DIRECTORY_ENTRY = len('{"name":"","userId":""},') + DIRECTORY_NAME_LENGTH + UUID_LENGTH
#: What an image at its largest has to leave free in the content column, for a
#: prefix or line breaks a client sends along.
IMAGE_COLUMN_RESERVE = 65536
#: The requests that add to what a user stores, and so count against the day.
COUNTED_REQUEST_KINDS = ["draft.save", "image.upload"]

# How the document words what the JSON encodes.
TYPE_WORDS = {
    "primarykey": "Primärschlüssel",
    "nvarchar": "Text",
    "ntext": "Mehrzeiliger Text",
    "int": "Ganzzahl",
    "bit": "Ja/Nein",
    "picklist": "Auswahl",
    "datetime": "Datum und Uhrzeit",
}
NEED_WORDS = {"required": "ja", "optional": "nein", "oneOf": "eines von beiden"}
OWNER_WORDS = {"system": "SYSTEM", "caller": "Aufrufer"}
WHEN_WORDS = {
    "always": "immer",
    "recordId": "mit `ayonto_recordid`",
    "draftId": "mit `ayonto_draftid`",
    "enabled": "mit `enabled: true`",
}
DELIVERY_WORDS = {"stored": "gespeichert", "computed": "beim Abruf"}
MODE_WORDS = {"synchronous": "synchron", "asynchronous": "asynchron"}
ACTION_WORDS = {"delete": "löschen", "empty": "leeren", "requestAgain": "erneut anfordern"}
STAGES = {10: "PreValidation (10)", 20: "PreOperation (20)", 40: "PostOperation (40)"}

#: The messages a step may be registered on. RetrieveMultiple is missing on
#: purpose: a step there would run for every view and every query of the table.
MESSAGES = {"Create", "Update", "Delete", "Restore", "Retrieve"}
#: What a draft's save may be measured against, besides nothing at all.
ADOPTION_REFERENCES = (None, "modifiedon", "createdon")

#: What the first milestone delivers. Stated, not derived: the plug-in package
#: and the control are built against exactly this, and a kind or a step that
#: silently moved to a later milestone would leave one of them without an answer.
M1_REQUEST_KINDS = [
    "settings.read",
    "field.read",
    "draft.save",
    "draft.commit",
    "draft.bind",
    "settings.save",
    "cleanup.run",
]
M1_STEPS = {("Create", 10), ("Create", 20), ("Update", 10), ("Delete", 10), ("Restore", 10), ("Retrieve", 40)}
#: A request kind no plug-in will ever know. The shared scenarios of the first milestone send it to show what follows an
#: unknown kind, and they have to keep saying so when kinds are added.
NEVER_ASSIGNED = {"ayonto_requestkind": [141440012]}
#: What the second milestone adds, and the milestones a control and a plug-in of today know.
M2_REQUEST_KINDS = ["mention.register", "shares.revoke"]
DELIVERED = ("M1", "M2")
#: The one step that does not run within the request. It is started by one column and by nothing else: filtered on a status,
#: writing the outcome would start it once more.
DELIVERY_STEP = {
    "name": "delivery",
    "message": "Update",
    "stage": 40,
    "mode": "asynchronous",
    "table": "ayonto_text",
    "availableFrom": "M2",
    "filter": ["ayonto_deliveryrequestedon"],
    "asyncAutoDelete": True,
}
#: Limits the document repeats in its sentences: the limit, the marked block the
#: sentence stands in, the words it uses there, and what the sentence is about.
#: A limit that changed in the JSON and in the table of limits would otherwise
#: still be stated the old way in the prose.
#:
#: The sentence is looked for in its block and nowhere else, and the number has
#: to stand alone. Searched in the whole document, "120 s" was stated by any
#: sentence that happened to hold it, "1120 s" among them.
LIMITS_IN_PROSE = (
    ("adoptionGraceSeconds", "adoption", "spätestens {} s nach `modifiedon`", "the grace of the adoption rule"),
    ("requestTtlMinutes", "rowkind request", "{} Minuten", "the lifetime of a request row"),
    ("cleanupScanRowsPerCall", "says cleanup quota", "sieht höchstens {} Zeilen an", "how many rows one clean-up call looks at"),
    ("cleanupRowsPerCall", "says cleanup quota", "löscht oder leert höchstens {}.", "how many rows one clean-up call removes"),
    ("cleanupIntervalMinutes", "says cleanup run", "mindestens {} Minuten", "the interval between two clean-up runs"),
    ("cleanupDueHours", "says cleanup due", "mindestens {} h entfernt", "when a clean-up run is due"),
    ("cleanupCallsInARow", "says cleanup calls", "höchstens {} Aufrufe", "how many clean-up calls a control sends in a row"),
    ("staleVersionDays", "cleanup phases", "älter als {} Tage", "how long a stale version is kept"),
    ("metadataCacheMinutes", "guardorder", "höchstens {} Minuten", "how long metadata is cached"),
    ("markdownMaxLength", "says length limit", "{} UTF-16-Einheiten", "the length limit"),
    ("draftDataMaxLength", "says directory", "höchstens {} Zeichen lang", "the longest data of a draft"),
    ("dailyBytesPerUser", "says quotas", "höchstens {} Bytes je Benutzer und Tag", "how much one user may store in a day"),
    ("imageMaxBytes", "says sizes", "je Bild sind {} Bytes", "the largest image"),
    ("callTimeoutSeconds", "says call timeout", "höchstens {} s", "how long the control waits for one call"),
    ("cleanupCallGapSeconds", "says cleanup calls", "wartet es {} s", "how long the control waits between two clean-up calls"),
    ("cleanupOverdueDays", "says cleanup due", "beendeten Laufs mindestens {} Tage entfernt", "when a clean-up run is overdue"),
    ("cleanupOverdueDays", "says cleanup due", "Anlegen mindestens {} Tage entfernt", "when it is overdue without a finished run"),
    ("adoptionCandidates", "says late adoption", "höchstens die {} zuletzt gespeicherten", "how many drafts the late adoption looks at"),
    ("settingsMaxLength", "on create settings.save", "länger als {} Zeichen", "the longest settings"),
    ("retryLaterSeconds", "reactions classes", "frühestens nach {} s", "how long the control waits after a limit was reached"),
    ("allowedHostMaxLength", "says settings values", "1 bis {} Zeichen aus", "the longest host images may come from"),
    ("allowedHostsMaxEntries", "on retrieve settings.read", "höchstens {} Einträge zu je", "how many hosts images may come from"),
    ("jsonMaxLength", "on retrieve settings.read", "unter den {} Zeichen der Spalte", "what the result of settings.read has to fit into"),
    ("openRequestsPerUser", "says quotas", "höchstens {} nicht abgelaufene Anfragezeilen", "how many open requests one user may have"),
    ("unboundDraftsPerUser", "says quotas", "höchstens {} je Benutzer (`LIMIT_DRAFTS`)", "how many drafts for new records one user may have"),
    ("unboundImagesPerUser", "says quotas", "höchstens {} je Benutzer (`LIMIT_DRAFT_IMAGES`)", "how many images for new records one user may have"),
    ("draftTtlHours", "rowkind draft", "Letztes Speichern + {} h", "how long a draft lives"),
    ("unboundImageTtlHours", "rowkind image", "Zeitpunkt + {} h", "how long an image without a reference lives"),
    ("usageRowTtlHours", "rowkind usage", "(UTC) + {} h", "how long a usage row lives"),
    ("directoryMaxEntries", "says directory", "Höchstens {} Einträge", "how many entries a directory has"),
    ("keyMaxLength", "says sizes", "einzeiliger Text mit {} Zeichen", "the length of the key column"),
    ("openMentionsSeen", "says closing", "höchstens {} offene Episoden", "how many open mentions an adoption looks at"),
    ("unlistedMentionHours", "says closing", "vor mehr als {} h", "how long a mention stays open that no version names"),
    ("unlistedMentionHours", "says episode over", "mehr als {} h zurück", "from when a registration takes such a mention for over"),
    ("pendingDeliveryHours", "says requesting again", "vor mehr als {} h", "from when a delivery counts as stuck"),
    ("pendingDeliveryHours", "says delivery run", "vor mehr als {} h", "from when nothing is delivered any more"),
    ("pendingDeliveryHours", "says confirming", "vor mehr als {} h", "from when an activity that is not there or a draft counts"),
    ("emailConfirmationHours", "says confirming", "vor mehr als {} h", "how long an e-mail waits for its confirmation"),
    ("sharesPerCall", "on create shares.revoke", "höchstens {} Freigaben", "how many shares one call takes back"),
    ("inAppTitleMaxLength", "says cutting", "Titel auf {} Zeichen", "the longest title of an in-app notification"),
    ("inAppBodyMaxLength", "says cutting", "Text auf {} Zeichen", "the longest text of an in-app notification"),
)
#: A letter or a digit. A value stated in prose has none of them right before or
#: right after it.
WORD = "0-9A-Za-zÄÖÜäöüß"

#: The requests whose result is worked out when the row is retrieved and never
#: stored. Everything that returns content of a host record belongs here.
COMPUTED_REQUEST_KINDS = ["settings.read", "field.read", "mention.list", "image.read"]

#: What the control does after a request failed or was rejected (document §6.1).
#: Stated here a second time: the control is built against exactly this, and a
#: class that silently lost a code would change what users see.
#:
#: The page goes off after three fixed states of the environment and after
#: nothing else. A single timeout of settings.read used to do it as well, and
#: then every field of every form was dead until the browser reloaded.
PAGE_OFF = ["pluginInactive", "KEY_INDEX_INACTIVE", "PROTOCOL_VERSION"]
#: The kinds the control sends, and the ones it leaves to the administration.
CONTROL_KINDS = ["settings.read", "field.read", "draft.save", "draft.commit", "draft.bind", "mention.register", "cleanup.run"]
NOT_SENT_IN_M1 = ["settings.save"]
NOT_SENT_IN_M2 = ["settings.save", "shares.revoke"]
REACTION_LASTS = {"pageOff": "untilPageReload", "fieldOff": "untilFormReload", "noDraft": "untilFormReload"}
#: The Markdown of a session stays. One line after a reread replaces it, and a text that is too long gives way to plain text.
#: What a failed draft.save left unsaved is sent with the next change, and also when the form is saved or the field is left:
#: who sets one last word in bold makes no next change.
MARKDOWN_OF_SESSION = {
    "rule": "kept",
    "replacedOnlyBy": "foreignVersion",
    "asPlainTextBy": ["oversize", "MARKDOWN_TOO_LONG"],
    "sendAgainWith": ["userChange", "formSaved", "fieldLeft"],
}
AFTER_FAILED = {
    "settings.read": "fieldOff",
    "field.read": "plainTextUntilReload",
    "draft.save": "keepAndSendWithNextChange",
    "draft.commit": "rereadOnce",
    "draft.bind": "rereadOnce",
    "settings.save": "rereadSettingsOnce",
    "cleanup.run": "nothing",
    "mention.register": "registerAgain",
    "shares.revoke": "sendAgainByHand",
}
REACTION_CLASSES = {
    "fieldOff": ["COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE"],
    "noDraft": ["HOST_NOT_WRITABLE", "HOST_CREATE_DENIED"],
    "later": ["LIMIT_DRAFTS", "LIMIT_REQUESTS", "LIMIT_DAILY_BYTES"],
    "rereadOnce": ["COMMIT_DENIED", "BIND_DENIED", "VERSION_CONFLICT", "HASH_MISMATCH", "DRAFT_NOT_FOUND"],
    "pageOff": ["KEY_INDEX_INACTIVE", "PROTOCOL_VERSION"],
    "resendOnce": ["DRAFT_OUTDATED"],
    "plainText": ["MARKDOWN_TOO_LONG"],
    "retryOnce": ["INTERNAL", "CONCURRENT_UPDATE"],
    "notNotified": ["RECIPIENT_INVALID", "LIMIT_COOLDOWN", "LIMIT_RECIPIENTS_FIELD", "LIMIT_INITIATOR_HOUR"],
    "mentionsOff": ["NOT_AVAILABLE", "MENTIONS_DISABLED"],
}
#: What follows the one reread after draft.commit and draft.bind: name, what
#: field.read delivers, what happens to the Markdown of the session, what the
#: control does then, and the hint. The first line that applies decides.
#: Without these lines a commit of a mere formatting change that failed without
#: effect lost the formatting of the session: the reread found the old version.
#: `ownAdopted` asks for the Markdown, not for the editor: another session that stored the same Markdown has done what
#: this one wanted. `ownEarlierAdopted` is a Markdown the session knows: the one it read, or an earlier draft of its own.
#: Without it the session's own adoption, or the same carried-over version stored by a second window, read as a foreign
#: version and cost the formatting made since.
AFTER_REREAD = {
    "draft.commit": [
        ("ownAdopted", ["current", "versionAboveBase", "markdownIsTheSessions"], "kept", "continue", "none"),
        ("ownEarlierAdopted", ["current", "versionAboveBase", "markdownIsRemembered"], "kept", "saveAgainOnReadVersion", "none"),
        ("foreignVersion", ["current", "versionAboveBase"], "replaced", "showReadVersion", "changedByOther"),
        ("notAdopted", ["current", "versionIsBase", "draftSequenceIsOwn"], "kept", "sendOnceMore", "none"),
        ("noOwnDraft", ["current", "versionIsBase"], "kept", "saveWithNextChange", "notSaved"),
        ("oversize", ["oversize"], "plainText", "asOversizeOnLoad", "asOnLoad"),
        ("otherState", [], "kept", "saveWithNextChange", "notSaved"),
    ],
    "draft.bind": [
        ("ownAdopted", ["current", "versionAboveBase", "markdownIsTheSessions"], "kept", "continue", "none"),
        ("ownEarlierAdopted", ["current", "versionAboveBase", "markdownIsRemembered"], "kept", "saveAgainOnReadVersion", "none"),
        ("foreignVersion", ["current", "versionAboveBase"], "replaced", "showReadVersion", "changedByOther"),
        ("bound", ["draftSequenceIsOwn"], "kept", "saveWithNextChange", "notSaved"),
        ("notBound", ["draftSequenceIsOther"], "kept", "sendOnceMore", "none"),
        ("oversize", ["oversize"], "plainText", "asOversizeOnLoad", "asOnLoad"),
        ("otherState", [], "kept", "saveWithNextChange", "notSaved"),
    ],
}
#: What holds for both tables. The second request follows a first one that failed, and none follows a rejection:
#: a rejection is an answer, and the same request would be rejected again.
REREAD_RULES = {
    "decides": "firstLineThatApplies",
    "remembered": {
        "what": ["markdownAsRead", "everyDraftSent"],
        "since": "baseVersion",
        "until": ["readShowsVersionAboveBase", "formReload"],
    },
    "sessionMarkdown": "ofDraftN",
    "userText": {
        "rule": "neverLost",
        "ifPlainTextDiffers": "carriedOntoReadVersion",
        "with": "textComparisonOfLoad",
        "ifPlainTextUnknown": {"markdown": "kept", "then": "saveWithNextChange", "hint": "notSaved"},
    },
    "base": {"ifNamed": "versionOfResult", "otherwise": "unchanged"},
    "sequence": "goesOn",
    # draft.save rejects with no code that asks for a reread; if one ever did, this is what would hold.
    "afterDraftSave": {"lines": "draft.commit", "onceMore": False},
    "onceMore": {
        "times": 1,
        "onlyAfter": "failed",
        "afterRejection": {"then": "saveWithNextChange", "hint": "notSaved"},
        "thenReread": False,
        "ifItFails": "keepAndHint",
    },
    "rereadFailed": "keepAndHint",
    "pluginInactive": "pageOff",
    "classesThatApply": ["fieldOff", "pageOff", "retryOnce"],
    "automaticMerge": "notInM1",
}
REREAD_MARKDOWN_WORDS = {"kept": "behalten", "replaced": "ersetzt", "plainText": "Klartext"}
#: When the control stores what it carried over while loading, without the user having changed anything.
STORE_ON_LOAD = {
    "requests": ["draft.save", "draft.commit"],
    "when": [
        "staleWithMarkdown", "carriedOrPartly", "columnNeedsNoRewrite", "hashesAgree", "fieldWritable", "settingsEnabled",
        "noLivingOwnDraft",
    ],
    # The three values that are one hash. The first is a field of what `field.read` answers.
    "hashes": ["storedHash", "columnAsSeen", "plainTextOfResult"],
    # A draft of the user's own may belong to another window whose form is not saved yet: storing here would replace it
    # with `draft.save` and delete it with `draft.commit`.
    "ownDraft": {"field": "draftSequence", "is": 0},
    "coreOutcomes": {"stored": ["carried", "partly"], "neverWithoutUserChange": ["replaced", "unchanged"]},
    "atMost": "oneAttemptPerFormLoadAndField",
    # A draft.save that is done says nothing yet: the text may have moved on meanwhile, and then there is nothing to adopt.
    "commitFollows": {"after": "draft.save", "resultField": "matchesStored", "is": True},
    "attempt": {"eachRequest": 1, "repeatedBy": "retryAfter"},
    # No pushing with a higher sequence number after DRAFT_OUTDATED: what is stored then is the newer draft of another session.
    # And no second request after the reread: a commit without effect leaves the version stale, not current.
    "notApplied": ["resendOnce", "onceMore"],
    "instead": "givesUpThisState",
    "stillApplied": ["retryAfter", "rereadOnce", "afterReread"],
    # Who has changed nothing is not told that something of theirs was not stored or not adopted. The effect of a reaction
    # and the states of the field stay as they are.
    "withoutUserChange": {
        "until": "firstUserChange",
        "hintsOfUnsavedFormatting": "none",
        "silences": ["afterReread", "rereadFailed", "later", "noDraft", "keepAndSendWithNextChange", "keepAndHint"],
        "effectOfReactions": "asAlways",
        "statesOfField": "shownAsAlways",
        "readCounts": "asOnLoad",
        "storesAgain": False,
    },
    "otherwise": "versionStaysStale",
    "staleLimit": "staleVersionDays",
}
#: Whom the control registers, and when. Nothing on load: opening a form must not send messages, least of all in the name of
#: whoever opens it.
CLIENT_MENTIONS = {
    "availableFrom": "M2",
    "registers": "chosenInThisSession",
    "onLoad": "nothing",
    "when": ["graceOver", "formSaved", "fieldLeft"],
    "onlyIf": "nameStandsInText",
    "newRecord": "afterFirstSave",
    "directory": "everyoneWhoseNameStandsInText",
    "nameWrittenAs": "plainTextForm",
    "sameNameOtherPerson": "refused",
    # In a level 1 heading nobody could tell two such names apart.
    "sameNameIf": "sameHeadingCapitals",
    # The same text the names are read from: whoever is picked where the list opens is read there afterwards.
    "opensJudgedBy": "plainText",
    "opensAfter": ["textStart", "whiteSpace", "openingBracket"],
    # The last one is how the plain text writes the ">" before it.
    "openingBrackets": ["(", "[", "{", ">", "\u203a"],
    # Whoever writes the marks of bold text by hand gets to the name before there is anything bold.
    "lookedPast": ["*", "_", "~", "="],
    "lookedPastAtMost": 8,
    "notIn": ["code", "codeBlock", "linkTarget"],
    "nameEndsBefore": ["textEnd", "whiteSpace", "punctuation"],
    "punctuation": [",", ".", ";", ":", "!", "?", "(", ")", "[", "]", "{", "}", '"'],
    # The plain text writes a level 1 heading in capitals, and with it the names in it.
    "nameReadAs": ["written", "headingCapitals"],
    "samePlace": ["longest", "written", "firstInDirectory"],
}
#: What the control does in a column without formatting. A result without the field comes from a plug-in that knows neither
#: the switch nor mentions.
WITHOUT_FORMATTING = {
    "availableFrom": "M2",
    "text": "canonicalPlainText",
    "draftOnlyIf": ["textChanged", "oldOrNewDirectoryNotEmpty"],
    "nothingToReadIf": "mentionsOff",
    # What is at stake after a failed adoption is the directory alone: the text is in the column of the host.
    "notSavedHint": "notShown",
    "afterReread": {
        "lines": "none",
        "text": "kept",
        "directory": ["session", "read"],
        "then": "saveWithNextChange",
        "hint": "none",
        "oversize": "asOnLoad",
    },
    "settingsWithoutMarkdown": {"markdown": True, "mentions": False},
}
#: The channels in the order they are worked on. The share comes first, so that the link of the others leads somewhere.
DELIVERY_ORDER = ["share", "inApp", "email", "teams"]
#: How the step runs. It never fails: a job that fails may be run again by the platform, and then a message goes out twice.
DELIVERY_RUN = {
    "worksOn": "pending",
    "confirms": "sending",
    # The first run is still at work or was cut off, and it may have sent a message already.
    "sendingBesidePending": "confirmsOnly",
    # Only a run that confirmed the e-mail of one that was cut off leaves this behind. It may have sent a message as well.
    "finishedEmailBesidePending": "deliversNothing",
    "tooLate": "pendingDeliveryHours",
    # A share or an e-mail nobody has written down is one nobody ever finds. So it is written down before it exists.
    "writes": ["grantedBeforeSharing", "sendingBeforeCreating", "everythingAtTheEnd"],
    # Only a run that delivers knows what it has sent. Any other gives way to whoever was faster.
    "rowVersion": "checkedUnlessDelivering",
    # Only for a run that has deleted the activity itself. Nobody else could find out what became of the e-mail.
    "afterConflict": "confirmsOnceMore",
    "ends": "alwaysSuccessfully",
    "attempts": "atMostOncePerRun",
    # Only what the platform refuses has been rolled back.
    "unanswered": "mayHaveHappened",
    "channelFails": "othersGoOn",
    "skippedShare": "none",
    # A share that was there before is never taken back. So nothing is added to one, whatever it allows.
    "sharesIf": ["cannotRead", "actorMayShare", "noOwnShare"],
    "failedShare": "onlyIfNothingIsShared",
    # What somebody else has shared is not the step's to take, as with `shares.revoke`.
    "takesBack": "readAccessAlone",
    "commonCheckFails": "everythingPending",
}
#: Whose language a message has. A table may have a name in the language of the environment alone.
DELIVERY_LANGUAGE = {"of": "recipient", "otherwise": "en", "names": ["textLanguage", "baseLanguage", "logicalName"]}
DELIVERY_REQUESTED_BY = {"request": "mention.register", "column": "ayonto_deliveryrequestedon", "writes": ["create", "update"], "again": "cleanup.run"}
#: What a mention starts with. A share that is not allowed is refused right away, with the rights of the author.
AT_REGISTRATION = {
    "channelOn": "pending",
    "channelOff": "notrequested",
    "shareOn": "pending",
    "shareOff": "none",
    "shareNotAllowed": "denied",
}
#: What a delivery keeps of each channel besides when it was worked on and the code.
#: The id of an e-mail is the one of the row, so there is none to keep.
DELIVERY_IDS = {"inApp": "notificationId"}
#: A placeholder that gave text of the field would send content to somebody who may not read the record.
PLACEHOLDERS = ["actor", "record", "table", "field"]
LANGUAGES = ["de", "en"]
DELIVERY_LINKS = {
    "inApp": "?pagetype=entityrecord&etn={table}&id={recordId}",
    "inAppWithApp": "?appid={appId}&pagetype=entityrecord&etn={table}&id={recordId}",
    "absolute": "{webApplication}/main.aspx?pagetype=entityrecord&etn={table}&id={recordId}",
    "absoluteWithApp": "{webApplication}/main.aspx?appid={appId}&pagetype=entityrecord&etn={table}&id={recordId}",
}
#: When an e-mail counts as sent. The numbers are the platform's values of `statuscode` on an e-mail: 1 draft, 2 completed,
#: 3 sent, 5 canceled, 8 failed. Pending (6) and sending (7) mean waiting, and so does a value nobody has listed.
EMAIL_CONFIRMATION = {
    "status": "sending",
    "by": "delivery",
    "activityId": "ayonto_textid",
    "activityStatus": {"sent": [2, 3], "failed": [1, 5, 8]},
    "otherwise": "leave",
    # Until then a run may still be at work, or a call without an answer may still work.
    "missingOrDraftAfter": "pendingDeliveryHours",
    "activityAfterwards": "deleted",
    "endsAfter": "emailConfirmationHours",
}
#: The one place the core solution and the optional Teams solution meet.
TEAMS_TABLE = "ayonto_teamsmessage"
TEAMS_CONTENT = ["eventId", "mentionId", "recipientUserId", "title", "body", "link", "linkText"]
#: What the core says about carrying a change from outside into the Markdown (`applyOutsideChange`).
CORE_OUTCOMES = ["unchanged", "carried", "partly", "replaced"]
#: When a control starts a sequence of clean-up calls.
CLEANUP_SEQUENCE = {
    "remembered": "startOfLastSequence",
    "keptIn": "module",
    "startsWhen": ["due", "intervalPassed"],
    "interval": "cleanupIntervalMinutes",
    "needsEnabledColumn": False,
}
#: From when a clean-up counts as overdue.
CLEANUP_OVERDUE = {
    "after": "cleanupOverdueDays",
    "since": "lastFinishedOn",
    "withoutFinishedRun": "settingsRowCreatedOn",
    "withoutSettingsRow": False,
}
#: What a rejection has written besides its request row: nothing, but for the
#: usage row, whose locking write comes before the daily amount is checked.
REJECTION_WRITES = {
    "otherwise": "nothing",
    "exceptions": {
        "LIMIT_DAILY_BYTES": {"row": "usage", "columns": ["ayonto_savedon"]},
        "LIMIT_INITIATOR_HOUR": {"row": "usage", "columns": ["ayonto_savedon"]},
    },
}
#: What settings.read delivers without a settings row, and the parts of its
#: result with where their values come from. The control and both fakes are
#: built against these names.
WITHOUT_SETTINGS_ROW = {"enabled": False, "version": 0, "values": "defaults"}
SETTINGS_READ_PARTS = {
    "mentions": ["enabled", "graceSeconds", "maxRecipientsPerField"],
    "images": ["enabled", "maxBytes", "maxPerField", "allowedHosts"],
    "templates": "stored",
    "limits": ["markdownMaxLength", "draftDataMaxLength", "directoryMaxEntries", "imageMaxBytes"],
    "cleanup": "cleanup.reported",
    "settings": "storedWithoutTemplates",
    "markdown": ["enabled"],
}
#: The message a call can end with each exception code on. Only Create is a
#: request: a code that is raised on another message is no outcome of one.
EVERY_MESSAGE = ["Create", "Update", "Delete", "Restore", "Retrieve"]
RAISED_ON = {
    "KEY_INDEX_INACTIVE": ["Create"],
    "PROTOCOL_CALLER": ["Create"],
    "PROTOCOL_VERSION": ["Create"],
    "PROTOCOL_KIND": ["Create"],
    "PROTOCOL_FIELDS": ["Create"],
    "PROTOCOL_OWNER": ["Create"],
    "PROTOCOL_WRITE": ["Update"],
    "PROTOCOL_DELETE": ["Delete"],
    "PROTOCOL_RESTORE": ["Restore"],
    "LIMIT_REQUESTS": ["Create"],
    "CONCURRENT_UPDATE": ["Create"],
    "INTERNAL": EVERY_MESSAGE,
}
#: The rows a request writes before it reads them, and the order of all writes.
LOCKING_ROWS = ["maintenance", "usage"]
WRITE_ORDER = ["maintenance", "usage", "settings", "fieldstate", "draft", "image", "mention", "request"]
#: The adoption rule by name: one precondition, three conditions.
ADOPTION_PRECONDITION = "plainLengthAllowed"
ADOPTION_CONDITIONS = ["hashMatches", "adoptionRight", "versionCurrent"]
#: The one way a length is counted, and the one form of an image reference.
LENGTH_COUNTED = {"unit": "utf16CodeUnits", "after": ["line-endings-to-lf"]}
IMAGE_REFERENCE = {"scheme": "ayonto-image:", "pattern": "^ayonto-image:[0-9a-f]{64}$", "idColumn": "ayonto_contenthash"}
#: Images as they are kept since 2.2.1.0: in the table the platform's own editor keeps its images in.
RICH_TEXT_FILE = {
    "since": "2.2.1.0",
    "scheme": "ayonto-image:",
    "pattern": "^ayonto-image:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    "table": "msdyn_richtextfile",
    "columns": {
        "image": "msdyn_imageblob",
        "name": "msdyn_name",
        "parentId": "msdyn_parentid",
        "parentEntity": "msdyn_parententityname",
        "parentColumn": "msdyn_parententity_fieldname",
    },
    "textColumnLength": 100,
    "maxBytes": 10240 * 1024,
    "types": ["image/png", "image/jpeg", "image/gif"],
    "address": "/api/data/v9.2/msdyn_richtextfiles(<imageId>)/msdyn_imageblob/$value?size=full",
    "switch": "images.enabled",
    "writtenBy": "control",
    "deletedWithReference": False,
    "deletedOnUninstall": False,
}
#: What a result of settings.read carries besides the stored settings and the
#: second copy of the image hosts: flags, limits and the state of the clean-up.
SETTINGS_RESULT_REST = 2000
#: The shared scenarios, and which fake copies which point of the document.
SCENARIOS_FILE = "testvectors/text-protocol.json"
#: What came with the second milestone, or ends differently since then. The first file stays the answers of 2.0.
SCENARIOS_FILE_M2 = "testvectors/text-protocol-m2.json"
FAKE_POINTS = [
    ("failedServiceCalls", "yes", "no"),
    ("settableClock", "yes", "yes"),
    ("pluginInactive", "yes", "yes"),
    ("computedAtEveryRetrieve", "yes", "yes"),
    ("secondCreateFails", "yes", "yes"),
    ("limitRequests", "yes", "singleRow"),
    ("errorForm", "yes", "yes"),
    ("hostRecordsAndRights", "yes", "no"),
    ("rowsWithOwnerCreatorShares", "yes", "no"),
    ("searches", "yes", "no"),
    ("cleanupRun", "yes", "no"),
    ("selectHonoured", "no", "yes"),
    ("errorObjectField", "no", "yes"),
    ("writeAndDeleteGuard", "yes", "yes"),
]
FAKE_WORDS = {"yes": "ja", "no": "nein", "singleRow": "nur einzelne Zeilen"}
SCENARIO_FORMAT = {
    "file": ["contract", "schemaVersion", "description", "leftOut", "scenarios"],
    "leftOut": ["item", "reason"],
    "scenario": ["id", "runs", "now", "caller", "request", "before", "expect"],
    "scenarioOptional": ["note", "transport", "fault", "follows", "session", "after"],
    "runs": ["organizationService", "webApi"],
    "caller": ["userId", "admin", "hostRead", "hostWrite", "hostCreate"],
    "request": ["kind", "columns"],
    "requestMayOverride": ["ayonto_kind", "ayonto_schemaversion", "ayonto_requestkind", "ownerid"],
    "before": ["columnSupported", "hostRecord", "rows"],
    "hostRecord": ["plainText", "createdBy", "createdOn", "modifiedBy", "modifiedOn"],
    "row": ["kind", "key", "genuine", "columns"],
    "expect": ["outcome", "code", "result", "outputColumns", "reaction"],
    "expectWithSession": ["afterReread", "then", "hint"],
    "outcomes": ["done", "rejected", "exception", "failed", "notSent"],
    "transports": ["answerLost", "unanswered", "pluginInactive", "retryFails"],
    "faults": {
        "keyIndexInactive": "KEY_INDEX_INACTIVE",
        "otherInitiatingUser": "PROTOCOL_CALLER",
        "serviceCallFails": "INTERNAL",
        "rowChangedSinceRead": "CONCURRENT_UPDATE",
    },
    "session": ["after", "first", "baseVersion", "sequence", "markdown", "remembered"],
    "sessionFirst": ["failed", "rejected"],
    "system": "SYSTEM",
    "covers": [
        "everyResultCaseOfM1",
        "everyRejectionOfM1",
        "withoutSettingsRow",
        "answerLost",
        "unanswered",
        "pluginInactive",
        "everyReactionClass",
        "everyOverride",
        "everyAfterFailed",
        "everyPageOffCase",
        "everyCodeOfCreate",
        "everyRereadOutcome",
        "onceMoreAfterEachFirstOutcome",
        "rereadWithPluginInactive",
        "staleToCurrentChain",
        "nothingSentAfterPageOff",
        "nothingSentAfterFieldOff",
        "otherFieldStillSends",
    ],
    "addedInM2": {
        "file": ["contract", "schemaVersion", "description", "replaces", "leftOut", "scenarios"],
        "replaces": ["id", "reason"],
        "callerOptional": ["hostShare"],
        "beforeOptional": ["people", "gone", "shares"],
        "person": ["userId", "is"],
        "personIs": ["gone", "disabled", "notReadable", "applicationUser", "supportUser", "nonInteractive"],
        "gone": ["table", "recordId"],
        "share": ["table", "recordId", "userId", "rights"],
        "rights": ["read", "write", "append", "appendTo", "delete", "assign", "share"],
        "scenarioOptional": ["outside"],
        "outside": ["sharesRevoked", "deliveriesRequested"],
        "after": "everyChangedColumn",
        "covers": [
            "everyScenarioThatChanged",
            "everySwitchCombination",
            "everyResultCaseAddedInM2",
            "everyRejectionAddedInM2",
            "everyRegisterOutcome",
            "everyInvalidRecipient",
            "bothClosingRules",
            "changeOfHour",
            "everyConditionOfRequestingAgain",
            "extendedShare",
            "everyAfterFailedAddedInM2",
            "everyClassAddedInM2",
            "runLeftOpenByM1",
        ],
    },
}


def same(left, right) -> bool:
    """Equal as JSON writes it. In Python `False == 0` and `True == 1`; in the contract they are not the same."""
    return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)


def disguised_values(value, path: str = "") -> list[str]:
    """Where the contract writes a truth value or a number as a string."""
    if isinstance(value, dict):
        return [found for key, item in value.items() for found in disguised_values(item, f"{path}.{key}" if path else key)]
    if isinstance(value, list):
        return [found for index, item in enumerate(value) for found in disguised_values(item, f"{path}[{index}]")]
    if isinstance(value, str) and re.fullmatch(r"true|false|-?[0-9]+", value):
        return [path]
    return []


def load_file() -> dict:
    """The file as it is written: the lists of the first milestone, and the additions beside them."""
    return json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))


def load_contract() -> dict:
    """The whole contract, with every addition where it belongs."""
    return as_of(load_file())


def load_document() -> str:
    return DOCUMENT_PATH.read_text(encoding="utf-8")


# --------------------------------------------------------------------------- #
# The published algorithms, written out a second time on purpose.
# --------------------------------------------------------------------------- #


def normalise_plain_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # A surrogate without its partner becomes U+FFFD. Written through UTF-16,
    # which is where a surrogate means something.
    # Nothing else: the Unicode form stays as it was written.
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


def plain_hash(text: str) -> str:
    return hashlib.sha256(normalise_plain_text(text).encode("utf-8")).hexdigest()


def vector_input(vector: dict) -> str:
    """The text a hash vector starts from, given as text or as UTF-16 code units."""
    if "codeUnits" in vector:
        return "".join(chr(unit) for unit in vector["codeUnits"])
    return vector["text"]


def vector_input_as_written(vector: dict) -> str:
    """How the document shows a vector's input."""
    if "codeUnits" in vector:
        return json.dumps(vector["codeUnits"])
    return json.dumps(vector["text"], ensure_ascii=True)


def shared_hash_problems(contract: dict, shared: Path = SHARED_HASH_VECTORS) -> list[str]:
    """What keeps the check values of the contract from being those of the plain text core.

    A shared file that is not there is a problem and not a reason to skip: the
    hash is what control and plug-in have to agree on, and a comparison nobody
    makes looks the same as one that holds. `shared` stands in for the file
    where a test gives it another one.
    """
    problems = []
    rules = contract["plainHash"]
    expected = SHARED_HASH_VECTORS.relative_to(ROOT).as_posix()
    if rules.get("source") != expected:
        problems.append(f"plainHash names {rules.get('source')!r} as the source of its vectors, expected {expected!r}")

    try:
        cases = json.loads(shared.read_text(encoding="utf-8"))["cases"]
        by_name = {case["name"]: case for case in cases}
    except (OSError, ValueError, KeyError, TypeError) as error:
        return [*problems, f"the shared hash vectors in {shared.name} cannot be read: {error!r}"]
    if not cases:
        problems.append(f"{shared.name} holds no case")

    for vector in rules["vectors"]:
        case = by_name.get(vector["name"])
        if case is None:
            problems.append(f"{vector['name']} is no case of the shared file")
            continue
        for here, there in (("text", "text"), ("codeUnits", "codeUnits"), ("normalised", "normalized"), ("hash", "sha256")):
            if vector.get(here) != case.get(there):
                problems.append(f"{vector['name']}: {here} is not that of the shared file")

    # And the other way round: the rules as this file writes them give the
    # shared file's answer for every case it has, not only for the excerpt.
    for case in cases:
        if case.get("normalized") != normalise_plain_text(vector_input(case)):
            problems.append(f"{case['name']}: the rules written here normalise it to something else")
        if case.get("sha256") != plain_hash(vector_input(case)):
            problems.append(f"{case['name']}: the rules written here hash it to something else")
    return problems


def event_id(namespace: str, name: str) -> str:
    return str(uuid.uuid5(uuid.UUID(namespace), name))


def longest_key(contract: dict) -> int:
    lengths = {column["logicalName"]: column.get("maxLength", 0) for column in contract["columns"]}
    longest = 0
    for kind in contract["rowKinds"]:
        for key_format in kind["keyFormats"]:
            length = len(re.sub(r"\{[^}]*\}", "", key_format))
            for placeholder in re.findall(r"\{([^}]*)\}", key_format):
                column = PLACEHOLDER_COLUMNS.get(placeholder)
                length += lengths.get(column, 0) if column else FIXED_PLACEHOLDERS.get(placeholder, 0)
            longest = max(longest, length)
    return longest


# --------------------------------------------------------------------------- #
# Is the JSON consistent in itself?
# --------------------------------------------------------------------------- #


def duplicates(values: list) -> list:
    seen, twice = set(), []
    for value in values:
        if value in seen and value not in twice:
            twice.append(value)
        seen.add(value)
    return twice


def internal_problems(contract: dict) -> list[str]:
    problems: list[str] = []
    say = problems.append

    columns = {column["logicalName"]: column for column in contract["columns"]}
    choices = contract["choices"]
    table = contract["table"]

    # Columns.
    for name in duplicates([column["logicalName"] for column in contract["columns"]]):
        say(f"column {name} is defined twice")
    for column in contract["columns"]:
        name = column["logicalName"]
        if column["schemaName"].lower() != name:
            say(f"column {name}: logical name is not the lower-case schema name {column['schemaName']}")
        if not column["schemaName"].startswith("ayonto_"):
            say(f"column {name}: schema name lacks the publisher prefix")
        if column["type"] not in COLUMN_TYPES:
            say(f"column {name}: unknown type {column['type']}")
        if column["type"] == "nvarchar" and not 1 <= column.get("maxLength", 0) <= MAX_TEXT:
            say(f"column {name}: a text column needs a length between 1 and {MAX_TEXT}")
        if column["type"] == "ntext" and not 1 <= column.get("maxLength", 0) <= MAX_MEMO:
            say(f"column {name}: a multiline text column needs a length between 1 and {MAX_MEMO}")
        if column["type"] not in ("nvarchar", "ntext") and "maxLength" in column:
            say(f"column {name}: only text columns have a length")
        if column["type"] == "int" and not ("minValue" in column and "maxValue" in column):
            say(f"column {name}: a whole number needs minValue and maxValue")
        if column["type"] == "picklist":
            if column.get("choice") not in choices:
                say(f"column {name}: choice {column.get('choice')} is not defined")
        elif "choice" in column:
            say(f"column {name}: only choice columns name a choice")
    primary_keys = [c["logicalName"] for c in contract["columns"] if c["type"] == "primarykey"]
    if primary_keys != [table["primaryIdAttribute"]]:
        say(f"the table needs exactly one primary key column named {table['primaryIdAttribute']}, found {primary_keys}")
    primary_name = columns.get(table["primaryNameAttribute"])
    if not primary_name or primary_name["type"] != "nvarchar" or not primary_name["required"]:
        say("the primary name has to be a required text column")
    if table["schemaName"].lower() != table["logicalName"]:
        say("table: logical name is not the lower-case schema name")
    for choice in choices:
        if not any(column.get("choice") == choice for column in contract["columns"]):
            say(f"choice {choice} is used by no column")

    # Choices.
    if contract["publisher"]["optionValuePrefix"] * 10000 != OPTION_BASE:
        say("the option value prefix of the publisher does not match the option values")
    if contract.get("neverAssigned") != NEVER_ASSIGNED:
        say(f"choices: the values that never mean anything are {NEVER_ASSIGNED}, and the shared scenarios send them as unknown")
    for choice, options in choices.items():
        values = [option["value"] for option in options]
        skipped = NEVER_ASSIGNED.get(choice, [])
        counted = [value for value in range(OPTION_BASE + 1, OPTION_BASE + 1 + len(options) + len(skipped)) if value not in skipped]
        if values != counted[: len(options)]:
            say(f"choice {choice}: values are not {OPTION_BASE} plus 1, 2, 3 ... without the ones never assigned")
        for name in duplicates([option["name"] for option in options]):
            say(f"choice {choice}: name {name} is used twice")
        for option in options:
            if not option.get("label"):
                say(f"choice {choice}: option {option['name']} has no label")

    # Keys.
    for key in contract["keys"]:
        size = 0
        for name in key["columns"]:
            column = columns.get(name)
            if column is None:
                say(f"key {key['logicalName']}: column {name} does not exist")
                continue
            if not column["required"]:
                say(f"key {key['logicalName']}: column {name} is not required, so rows without a key value could exist")
            size += column.get("maxLength", 4) * 2
        if size > MAX_KEY_BYTES:
            say(f"key {key['logicalName']}: {size} bytes are more than the {MAX_KEY_BYTES} an index allows")
    key_column = columns.get("ayonto_key", {})

    # Row kinds.
    kind_names = [option["name"] for option in choices.get("ayonto_kind", [])]
    if [kind["name"] for kind in contract["rowKinds"]] != kind_names:
        say("the row kinds are not the options of ayonto_kind, in the same order")
    alphabet = set(contract["keyAlphabet"])
    prefixes: list[str] = []
    for kind in contract["rowKinds"]:
        name = kind["name"]
        if kind["owner"] not in OWNER_WORDS:
            say(f"row kind {name}: unknown owner {kind['owner']}")
        if (kind["owner"] == "caller") != (name == "request"):
            say(f"row kind {name}: only request rows belong to the caller")
        for column in kind["required"] + kind["optional"]:
            if column not in columns:
                say(f"row kind {name}: column {column} does not exist")
        for column in set(kind["required"]) & set(kind["optional"]):
            say(f"row kind {name}: column {column} is both required and optional")
        for column in duplicates(kind["required"] + kind["optional"]):
            say(f"row kind {name}: column {column} is listed twice")
        if not kind["keyFormats"]:
            say(f"row kind {name}: no key format")
        for key_format in kind["keyFormats"]:
            literal = re.sub(r"\{[^}]*\}", "", key_format)
            if set(literal) - alphabet:
                say(f"row kind {name}: key format {key_format} uses characters outside the key alphabet")
            for placeholder in re.findall(r"\{([^}]*)\}", key_format):
                if placeholder not in FIXED_PLACEHOLDERS and placeholder not in PLACEHOLDER_COLUMNS:
                    say(f"row kind {name}: key format {key_format} has the unknown part {placeholder}")
            prefixes.append(key_format.split("|", 1)[0])
        expiry = kind["expiry"]
        known = {limit["name"] for limit in contract["limits"]} | {s["path"].split(".")[-1] for s in contract["settings"]}
        if expiry != "never" and expiry not in known:
            say(f"row kind {name}: expiry {expiry} is neither a limit nor a setting")
    for prefix in duplicates(prefixes):
        say(f"two key formats start with {prefix}|, so two row kinds could produce the same key")
    if longest_key(contract) > key_column.get("maxLength", 0):
        say(f"the longest key has {longest_key(contract)} characters and does not fit ayonto_key")

    # Request kinds.
    request_row = next((kind for kind in contract["rowKinds"] if kind["name"] == "request"), None)
    request_columns = set(request_row["required"] + request_row["optional"]) if request_row else set()
    request_options = choices.get("ayonto_requestkind", [])
    if [(r["name"], r["value"]) for r in contract["requestKinds"]] != [(o["name"], o["value"]) for o in request_options]:
        say("the request kinds are not the options of ayonto_requestkind, with the same values in the same order")
    check_codes = [check["code"] for check in contract["checks"]]
    for code in duplicates(check_codes):
        say(f"check {code} is defined twice")
    for check in contract["checks"]:
        if not check.get("procedure"):
            say(f"check {check['code']} names no procedure, so nobody knows which call decides it")
    condition_names = [condition["name"] for condition in contract["conditions"]]
    for name in duplicates(condition_names):
        say(f"condition {name} is defined twice")
    for name in sorted(set(check_codes) & set(condition_names)):
        say(f"{name} is both a check and a condition")
    rejection_codes = [error["code"] for error in contract["errors"]["rejection"]]
    row = contract["requestRow"]
    used_rejections: set[str] = set()
    used_tests: set[str] = set()
    for request in contract["requestKinds"]:
        name = request["name"]
        inputs = [item["column"] for item in request["input"]]
        for column in inputs + request["outputColumns"]:
            if column not in columns:
                say(f"request {name}: column {column} does not exist")
            elif column not in request_columns:
                say(f"request {name}: column {column} is not a column of request rows")
        for column in duplicates(inputs):
            say(f"request {name}: input column {column} is listed twice")
        for item in request["input"]:
            column = item["column"]
            if item["need"] not in NEED_WORDS:
                say(f"request {name}: unknown need {item['need']} for {column}")
            if column in row["clientColumns"] or column in row["pluginColumns"]:
                say(f"request {name}: {column} is no input, every request row has it")
            if columns.get(column, {}).get("type") == "ntext" and column not in row["contentColumns"]:
                say(f"request {name}: {column} can hold content and is not emptied before the row is written")
        alternatives = [item["column"] for item in request["input"] if item["need"] == "oneOf"]
        if alternatives and sorted(alternatives) != ["ayonto_draftid", "ayonto_recordid"]:
            say(f"request {name}: oneOf has to offer exactly ayonto_recordid and ayonto_draftid")
        if request["availableFrom"] not in MILESTONES:
            say(f"request {name}: unknown milestone {request['availableFrom']}")
        if request["delivery"] not in DELIVERY_WORDS:
            say(f"request {name}: unknown delivery {request['delivery']}")
        if request["delivery"] == "stored" and request["outputColumns"]:
            say(f"request {name}: a stored result has no output columns, they would be content kept in the row")

        # The checks, in the order they are made.
        order = request["order"]
        whens = {entry["when"] for entry in order}
        for entry in order:
            if entry["when"] not in WHEN_WORDS:
                say(f"request {name}: unknown condition {entry['when']} for a check")
            test = entry["test"]
            used_tests.add(test)
            if test not in check_codes and test not in condition_names:
                say(f"request {name}: test {test} is neither a check nor a condition")
            if (entry["when"] == "enabled") != ((name, test) == ("settings.save", "U")):
                say(f"request {name}: U of settings.save is the one check that hangs on what is saved, and it always does")
            used_rejections.add(entry["rejection"])
            if entry["rejection"] not in rejection_codes:
                say(f"request {name}: rejection {entry['rejection']} is not defined")
        for when, test in duplicates([(entry["when"], entry["test"]) for entry in order]):
            say(f"request {name}: test {test} is made twice")
        if alternatives and not {"recordId", "draftId"} <= whens:
            say(f"request {name}: a request for a saved or an unsaved record needs a check for each")
        if not alternatives and whens - {"always", "enabled"}:
            say(f"request {name}: checks by record or draft need both columns as oneOf input")
        in_order = list(dict.fromkeys(entry["rejection"] for entry in order))
        if request["rejections"] != in_order:
            say(f"request {name}: the rejections are not those of its checks, in their order")
        for code in request["rejections"]:
            if code not in rejection_codes:
                say(f"request {name}: rejection {code} is not defined")
        starts_unavailable = bool(order) and (order[0]["test"], order[0]["rejection"]) == ("available", "NOT_AVAILABLE")
        if starts_unavailable != (request["availableFrom"] != "M1"):
            say(f"request {name}: a kind that comes later starts by answering NOT_AVAILABLE, and only such a kind does")
        if request["admin"] != any(entry["test"] == "V" for entry in order):
            say(f"request {name}: the admin flag and the check V disagree")

        for field in request["result"]:
            if not re.fullmatch(r"[a-z][A-Za-z0-9]*", field):
                say(f"request {name}: result field {field} is not camelCase")
        for field in duplicates(request["result"]):
            say(f"request {name}: result field {field} is listed twice")
    for code in rejection_codes:
        if code not in used_rejections:
            say(f"rejection {code} is used by no request kind")

    # The one rule by which a draft becomes the valid version.
    adoption = contract["adoption"]
    if adoption["grace"] not in {limit["name"] for limit in contract["limits"]}:
        say(f"adoption: the grace {adoption['grace']} is no limit")
    for name in duplicates([alternative["name"] for alternative in adoption["alternatives"]]):
        say(f"adoption: alternative {name} is there twice")
    for alternative in adoption["alternatives"]:
        for code in alternative["checks"]:
            used_tests.add(code)
            if code not in check_codes:
                say(f"adoption {alternative['name']}: check {code} is not defined")
        reference = alternative["savedWithinGraceOf"]
        if reference not in ADOPTION_REFERENCES:
            say(f"adoption {alternative['name']}: unknown time reference {reference}")
        if reference is None and "S" not in alternative["checks"]:
            say(
                f"adoption {alternative['name']}: counts for ever, because it asks neither for write access now "
                "nor for a draft saved close to the record"
            )
        # Whoever creates a record is also the one who changed it last: without this a creator who may not write
        # would replace the version somebody with the right has stored since.
        if "S" not in alternative["checks"] and not {"K", "N"} & set(alternative["checks"]):
            say(
                f"adoption {alternative['name']}: replaces a version of the very text of the record, because it asks neither "
                "for write access nor whether there is one"
            )
    for code in check_codes:
        if code not in used_tests:
            say(f"check {code} is used by no request kind")
    for name in condition_names:
        if name not in used_tests:
            say(f"condition {name} is used by no request kind")

    # What a request row is made of.
    for group in ("clientColumns", "pluginColumns", "contentColumns"):
        for column in row[group]:
            if column not in columns:
                say(f"request row: {column} in {group} does not exist")
            elif group != "clientColumns" and column not in request_columns:
                say(f"request row: {column} in {group} is not a column of request rows")
        for column in duplicates(row[group]):
            say(f"request row: {column} is listed twice in {group}")
    if table["primaryIdAttribute"] not in row["clientColumns"]:
        say("request row: the control does not set the primary key, so it could not find its row again")
    for column in sorted(set(row["clientColumns"]) & set(row["pluginColumns"])):
        say(f"request row: {column} is set by the control and by the plug-in")
    for column in row["contentColumns"]:
        if column in row["clientColumns"] or column in row["pluginColumns"]:
            say(f"request row: {column} is emptied, though every request row needs it")
    if not same(row.get("toleratedDefaults"), TOLERATED_DEFAULTS):
        say(f"request row: what the platform may have filled in is {TOLERATED_DEFAULTS} and nothing else")
    for entry in row.get("toleratedDefaults") or []:
        column = entry.get("column")
        if columns.get(column, {}).get("type") != "bit" or entry.get("value") is not False:
            say(f"request row: {column} is let through with the default of a yes-or-no column, which is false, and with nothing else")
        if column in row["clientColumns"] + row["pluginColumns"] + [item["column"] for r in contract["requestKinds"] for item in r["input"]]:
            say(f"request row: {column} is let through as a default, though a request can set it")
    if row["ownerColumn"] != "ownerid":
        say("request row: the owner column of a user-owned table is ownerid")

    # The steps of the plug-in.
    for name in duplicates([step["name"] for step in contract["steps"]]):
        say(f"step {name} is defined twice")
    for step in contract["steps"]:
        name = step["name"]
        if step["message"] not in MESSAGES:
            say(f"step {name}: unknown message {step['message']}")
        if step["stage"] not in STAGES:
            say(f"step {name}: unknown stage {step['stage']}")
        if step["mode"] not in MODE_WORDS:
            say(f"step {name}: unknown mode {step['mode']}")
        if step["table"] != table["logicalName"]:
            say(f"step {name}: is registered on {step['table']}, not on {table['logicalName']}")
        if step["availableFrom"] not in MILESTONES:
            say(f"step {name}: unknown milestone {step['availableFrom']}")
        if step["message"] == "Retrieve" and step["stage"] != 40:
            say(f"step {name}: a step on Retrieve can only change the answer after the operation")
        if step["mode"] == "asynchronous" and step != DELIVERY_STEP:
            say(f"step {name}: the one asynchronous step is {DELIVERY_STEP}")
        if step["mode"] != "asynchronous" and ("filter" in step or "asyncAutoDelete" in step):
            say(f"step {name}: a guard that runs only when certain columns change is no guard, and it leaves no job behind")
        for column in step.get("filter") or []:
            if column not in columns:
                say(f"step {name}: is filtered on {column}, which does not exist")
        if "packaged" in step and step["packaged"] is not False:
            say(f"step {name}: packaged is only written where it is false; every other step is in the package")
    if [step["name"] for step in contract["steps"] if step.get("packaged") is False] != NOT_PACKAGED:
        say(f"the steps the package does not carry yet are {NOT_PACKAGED}")
    for message, stage in duplicates([(step["message"], step["stage"]) for step in contract["steps"]]):
        say(f"two steps are registered on {message} in stage {stage}")
    first = {(step["message"], step["stage"]) for step in contract["steps"] if step["availableFrom"] == "M1"}
    for message, stage in sorted(M1_STEPS - first):
        say(f"the first milestone lacks the step on {message} in stage {stage}")
    if DELIVERY_STEP["name"] not in [step["name"] for step in contract["steps"]]:
        say("the second milestone lacks the step that delivers mentions")

    # The plug-in that carries them.
    plugin = contract.get("plugin") or {}
    if plugin.get("assembly") != PLUGIN_ASSEMBLY:
        say(f"plugin: the assembly is {plugin.get('assembly')}, and the plug-in package builds {PLUGIN_ASSEMBLY}")
    if plugin.get("type") != PLUGIN_TYPE:
        say(f"plugin: the type is {plugin.get('type')}, and every step is handled by {PLUGIN_TYPE}")
    if plugin.get("version") != PLUGIN_VERSION:
        say(f"plugin: the assembly has the version {plugin.get('version')}, and an update replaces only {PLUGIN_VERSION}")
    if plugin.get("publicKeyToken") != PLUGIN_TOKEN:
        say(f"plugin: the public key token is {plugin.get('publicKeyToken')}, and the assembly is signed as {PLUGIN_TOKEN}")
    if plugin.get("targetFramework") != "net48":
        say("plugin: a Dataverse plug-in is built for .NET Framework 4.8 (net48)")
    if plugin.get("signed") is not True:
        say("plugin: the assembly has to be signed")

    # How its own writes are told from anybody else's.
    own = contract["ownWrites"]
    if own.get("user") != "SYSTEM" or not re.fullmatch(r"[a-z][a-z0-9_.]*", own.get("sharedVariable", "")):
        say("own writes: they need the SYSTEM user and a named shared variable")
    if own.get("markedIn") != OWN_WRITES_MARKED_IN:
        say(f"own writes: the steps that mark them are {OWN_WRITES_MARKED_IN}")
    for name in own.get("markedIn") or []:
        if name not in [step["name"] for step in contract["steps"] if step["message"] == "Create" or step["mode"] == "asynchronous"]:
            say(f"own writes: {name} is no step on Create and none that runs on its own, and only those make the plug-in write")

    # The clean-up.
    cleanup = contract["cleanup"]
    maintenance = next((kind for kind in contract["rowKinds"] if kind["name"] == "maintenance"), {})
    if cleanup["lockKey"] not in maintenance.get("keyFormats", []):
        say(f"clean-up: the lock key {cleanup['lockKey']} is no key of the maintenance row")
    for name in duplicates([phase["name"] for phase in cleanup["phases"]]):
        say(f"clean-up phase {name} is defined twice")
    swept: list[str] = []
    for phase in cleanup["phases"]:
        if phase["action"] not in ACTION_WORDS:
            say(f"clean-up phase {phase['name']}: unknown action {phase['action']}")
        if phase["availableFrom"] not in MILESTONES:
            say(f"clean-up phase {phase['name']}: unknown milestone {phase['availableFrom']}")
        for prefix in phase["keyPrefixes"]:
            if prefix not in prefixes:
                say(f"clean-up phase {phase['name']}: no row kind has keys that start with {prefix}|")
            swept.append(prefix)
    for prefix in duplicates(swept):
        say(f"clean-up: keys that start with {prefix}| are swept by two phases")
    for kind in contract["rowKinds"]:
        if kind["name"] in ("request", "draft", "usage"):
            for key_format in kind["keyFormats"]:
                if key_format.split("|", 1)[0] not in swept:
                    say(f"clean-up: nothing sweeps the keys {key_format}, so dead rows of kind {kind['name']} stay for ever")

    # What the review of the protocol settled: the cases of a result.
    for request in contract["requestKinds"]:
        cases = request.get("resultCases")
        if cases is None:
            continue
        name = request["name"]
        in_a_case: set[str] = set()
        for case in cases:
            label = ", ".join(f"{key}={value}" for key, value in case["when"].items())
            for field in case["fields"]:
                if field not in request["result"]:
                    say(f"request {name}: case {label} names {field}, which is no result field")
            for key in case["when"]:
                if key not in case["fields"]:
                    say(f"request {name}: case {label} cannot be told from its result, {key} is not among its fields")
            for column in case["outputColumns"]:
                if column not in request["outputColumns"]:
                    say(f"request {name}: case {label} sets {column}, which is no output column")
            in_a_case |= set(case["fields"])
        for field in request["result"]:
            if field not in in_a_case:
                say(f"request {name}: result field {field} is in no case")
        for label in duplicates([json.dumps(case["when"], sort_keys=True) for case in cases]):
            say(f"request {name}: the case {label} is there twice")
        if name == "field.read":
            if list(dict.fromkeys(case["when"].get("state") for case in cases)) != FIELD_STATES:
                say(f"request {name}: the cases cover exactly the states {FIELD_STATES}")
            for case in cases:
                state, withheld = case["when"].get("state"), case["when"].get("withheld", False)
                with_text = state == "current" or (state == "stale" and withheld is False)
                if bool(case["outputColumns"]) != with_text:
                    say(f"request {name}: Markdown goes out with a version that is current, or stale and not withheld, and never else")

    # Service rows: the plug-in's own, or planted.
    service = contract.get("serviceRows") or {}
    if service.get("genuine") != {"owner": "SYSTEM", "createdBy": "SYSTEM"}:
        say("service rows: a row is only the plug-in's if SYSTEM owns it and SYSTEM created it")
    if service.get("planted") != {"whenRead": "absent", "whenWritten": "deleteAndCreate"}:
        say("service rows: a planted row counts as absent when read and is deleted and created anew when written, never adopted")
    if service.get("idAssignedBy") != "server":
        say("service rows: the server assigns their ids")

    # The step on Retrieve.
    result_step = contract.get("resultStep") or {}
    if result_step.get("answersIf") != RESULT_STEP_CONDITIONS:
        say(f"result step: it works a result out only if all of {RESULT_STEP_CONDITIONS} hold")
    if result_step.get("onRejection") != {"status": "rejected", "result": "empty"}:
        say("result step: a rejection at retrieval carries the status, the code and an empty result")
    if result_step.get("uncachedSupportCheck") != UNCACHED_IN_RESULT_STEP:
        say(f"result step: the kinds it asks for without the cache are {UNCACHED_IN_RESULT_STEP}")
    for name in result_step.get("uncachedSupportCheck") or []:
        if name not in [request["name"] for request in contract["requestKinds"] if request["delivery"] == "computed"]:
            say(f"result step: {name} has no result that is worked out at retrieval")
        if name not in (contract.get("uncachedSupportCheck") or []):
            say(f"result step: {name} asks without the cache at retrieval, but not when it is created")

    # What a request row keeps in ayonto_result.
    stored = row.get("storedResult") or {}
    if stored.get("computed") != "empty":
        say("request row: a reading request stores no result, the column stays empty")
    if stored.get("stored") != "fields" or stored.get("rejected") != "empty":
        say("request row: a writing request stores its result fields, and a rejection stores nothing")
    for code, fields in (stored.get("rejectedWith") or {}).items():
        users = [request for request in contract["requestKinds"] if code in request["rejections"]]
        if not users or any(request["delivery"] != "stored" for request in users):
            say(f"request row: {code} keeps something in the row, so it has to be a rejection of writing requests only")
        for field in fields:
            if not re.fullmatch(r"[a-z][A-Za-z0-9]*", field):
                say(f"request row: the field {field} kept with {code} is not camelCase")

    # One clock.
    limit_values = {limit["name"]: limit["value"] for limit in contract["limits"]}
    clock = contract.get("clock") or {}
    if clock.get("source") != "pluginUtc":
        say("clock: every time the plug-in writes or compares is its own UTC time")
    if not 0 < clock.get("toleratedSkewSeconds", 0) < limit_values.get(contract["adoption"]["grace"], 0):
        say("clock: the tolerated skew has to be shorter than the grace of the adoption rule")

    # What the control does around a request.
    client = contract.get("client") or {}
    if client.get("storage") != "memory":
        say("client: open requests are kept in the memory of the instance, never in the storage of the browser")
    if client.get("retryAfter") != RETRY_AFTER:
        say(f"client: a request is tried again after {RETRY_AFTER} and after nothing else")
    for code in client.get("retryAfter", []):
        if code in rejection_codes:
            say(f"client: {code} is a rejection, and a rejected request is never tried again")
    if client.get("neverRetried") != NEVER_RETRIED:
        say(f"client: {NEVER_RETRIED} are never tried again")
    if client.get("incompleteResult") != "unavailable":
        say("client: a result that lacks a field means not available, never not enabled")
    if (limit_values.get("createAttempts"), limit_values.get("retrieveAttempts")) != (2, 2):
        say("client: a request is created at most twice, and read at most twice once it was created")
    if not 0 < limit_values.get("callTimeoutSeconds", 0) < limit_values.get("requestTtlMinutes", 0) * 60:
        say("client: the time limit of a call has to be shorter than the lifetime of a request row")

    # Who asks whether the column is supported without the cache.
    uncached = contract.get("uncachedSupportCheck") or []
    for name in uncached:
        if name not in [request["name"] for request in contract["requestKinds"]]:
            say(f"uncached check: {name} is no request kind")
    if uncached != UNCACHED_SUPPORT_CHECK:
        say(f"uncached check: the kinds that ask without the cache are {UNCACHED_SUPPORT_CHECK}")

    # The message of an exception.
    pattern = contract["errors"].get("codePattern", "")
    for error in contract["errors"]["guard"]:
        message = "platform text " + contract["errors"]["exceptionFormat"].format(code=error["code"], detail=error["description"])
        found = re.search(pattern, message) if pattern else None
        if found is None or found.group(1) != error["code"]:
            say(f"errors: the pattern does not find {error['code']} in the message of its exception")
    if contract["errors"].get("detail") != "description":
        say("errors: the detail of an exception is the description of its code, and nothing that varies")

    # The clean-up: its lock, its state, its shares.
    if cleanup.get("protocol") != CLEANUP_PROTOCOL:
        say(f"clean-up: one call goes through {CLEANUP_PROTOCOL}, in this order")
    state = cleanup.get("state") or []
    if [field.get("name") for field in state] != CLEANUP_STATE:
        say(f"clean-up: the state in the lock row has the fields {CLEANUP_STATE}")
    for field in state:
        if field.get("type") not in ("datetime", "boolean", "object"):
            say(f"clean-up state {field.get('name')}: unknown type {field.get('type')}")
        if field.get("nullable") != (field.get("type") == "datetime"):
            say(f"clean-up state {field.get('name')}: a time may be missing, nothing else may")
    if cleanup.get("reported") != {"all": ["lastRunOn", "due"], "admin": ["overdue"]}:
        say("clean-up: everybody is told lastRunOn and due, the administration also overdue")
    if cleanup.get("quota") != "equalShare":
        say("clean-up: every phase gets the same share of a call, so that none starves the others")
    owner_of_prefix = {
        key_format.split("|")[0]: kind["owner"] for kind in contract["rowKinds"] for key_format in kind["keyFormats"]
    }
    for phase in cleanup["phases"]:
        when = phase.get("when") or []
        if not when:
            say(f"clean-up phase {phase['name']}: it does not say when it acts")
        for word in when:
            if word not in CLEANUP_WHEN:
                say(f"clean-up phase {phase['name']}: unknown reason {word}")
        service = all(owner_of_prefix.get(prefix) == "system" for prefix in phase["keyPrefixes"])
        if ("planted" in when) != service:
            say(f"clean-up phase {phase['name']}: planted rows go where service rows live, and only there")
        if phase["action"] == "delete" and "expired" not in when:
            say(f"clean-up phase {phase['name']}: it deletes, so it deletes what is dead")
        if phase["action"] == "requestAgain" and not {"pendingTooLong", "emailSending"} <= set(when):
            say(f"clean-up phase {phase['name']}: it requests again what is pending too long and every e-mail nobody has confirmed")
        if (phase["action"] == "requestAgain") != ("m" in phase["keyPrefixes"]):
            say(f"clean-up phase {phase['name']}: mentions are delivered again and never swept, and nothing else is delivered")
        if phase["action"] == "empty" and not {"columnNotSupported", "staleTooLong"} <= set(when):
            say(
                f"clean-up phase {phase['name']}: a version is emptied at once when its column is no longer "
                "supported, and when it was stale too long"
            )
    if not 0 < limit_values.get("cleanupCallGapSeconds", 0) < limit_values.get("cleanupIntervalMinutes", 0) * 60:
        say("clean-up: the gap between two calls has to be shorter than the interval between two runs")
    if limit_values.get("cleanupOverdueDays", 0) * 24 <= limit_values.get("cleanupDueHours", 0):
        say("clean-up: a run is overdue later than it is due")
    if limit_values.get("cleanupRowsPerCall", 0) < len(cleanup["phases"]):
        say("clean-up: one call has to be able to remove a row in every phase")

    # The limit on open requests, counted twice.
    exception_codes = [error["code"] for error in contract["errors"]["guard"]]
    open_limit = row.get("limit") or {}
    if open_limit.get("name") not in limit_values:
        say(f"request row: {open_limit.get('name')} is no limit")
    if open_limit.get("code") not in exception_codes:
        say("request row: too many open requests end the request as an exception, so that no row is left")
    if open_limit.get("countedIn") != ["guard", "processing"]:
        say("request row: open requests are counted by the guard and once more by the processing")
    if open_limit.get("counted") != "ownedByCallerNotExpired":
        say("request row: what counts are the rows the caller owns that are not expired")

    # The order the guard looks in.
    guard_order = contract["errors"].get("guardOrder") or []
    if guard_order != GUARD_ORDER:
        say(f"errors: the guard looks in this order: {GUARD_ORDER}")
    for code in guard_order:
        if code not in exception_codes:
            say(f"errors: {code} is in the guard's order, but is no code of an exception")

    # The searches that do not know the whole key.
    searches = contract.get("searches") or []
    if [search.get("name") for search in searches] != list(SEARCHES):
        say(f"searches: the searches without the whole key are {list(SEARCHES)}")
    key_formats = [key_format for kind in contract["rowKinds"] for key_format in kind["keyFormats"]]
    askers = [request["name"] for request in contract["requestKinds"]] + [step["name"] for step in contract["steps"]]
    for search in searches:
        name = search.get("name")
        filters = search.get("filters") or []
        if search.get("path") == "keyPrefix":
            if not any(key_format.startswith(search.get("prefix") or "?") for key_format in key_formats):
                say(f"search {name}: no key begins with {search.get('prefix')}")
            if "genuine" not in filters:
                say(f"search {name}: it has to leave planted rows out in the query itself")
        elif search.get("path") == "owner":
            if search.get("prefix") is not None:
                say(f"search {name}: a search by owner has no beginning of a key")
        else:
            say(f"search {name}: unknown access path {search.get('path')}")
        if ("notExpired" in filters) == (search.get("prefix") or "").startswith(KEPT_ROWS_PREFIX):
            say(f"search {name}: a dead row is no hit, and a mention is never dead")
        most = search.get("most")
        if most not in limit_values and not (isinstance(most, int) and not isinstance(most, bool) and most > 0):
            say(f"search {name}: {most} is neither a limit nor a number of rows")
        if name in SEARCHES and most != SEARCHES[name]:
            say(f"search {name}: it looks at {SEARCHES[name]} rows at most")
        if name in SEARCHES and search.get("order") != SEARCH_ORDERS.get(name, "none"):
            say(f"search {name}: its order is {SEARCH_ORDERS.get(name, 'none')}")
        for asker in search.get("usedBy") or ["nobody"]:
            if asker not in askers:
                say(f"search {name}: {asker} is neither a request kind nor a step")

    # Which state a reading reports.
    rank = [(entry.get("when"), entry.get("state")) for entry in contract.get("fieldStateRank") or []]
    if rank != FIELD_STATE_RANK:
        say(f"field states: the first of {FIELD_STATE_RANK} that applies decides")
    read_cases = next(
        (request.get("resultCases", []) for request in contract["requestKinds"] if request["name"] == "field.read"), []
    )
    if {state for _, state in rank} != {case["when"].get("state") for case in read_cases}:
        say("field states: the rank and the cases of field.read name different states")
    # A control of 2.0 does not know `plain` and takes it for `none`. It refuses a result that lacks a field of its case.
    fields_of = {case["when"].get("state"): set(case["fields"]) for case in read_cases}
    if not fields_of.get("none", set()) <= fields_of.get("plain", set()):
        say("field states: plain carries every field of none, which a control of 2.0 takes it for")
    if "directory" not in fields_of.get("plain", set()):
        say("field states: plain is there for the directory, and carries it")

    # What the checks rely on.
    described = {check["code"]: check for check in contract["checks"]}
    if "SYSTEM" not in described.get("E", {}).get("description", ""):
        say("check E: only a settings row that is the plug-in's own enables a column")
    for column in HOST_SYSTEM_COLUMNS:
        if column not in described.get("U", {}).get("description", "") or column not in described.get("L", {}).get(
            "procedure", ""
        ):
            say(f"checks U and L: a host table has to have {column}, because the query of L reads it")

    # Two limits that keep a request short.
    if not 0 < limit_values.get("settingsMaxLength", 0) < limit_values.get("jsonMaxLength", 0):
        say("limits: the settings have to fit into a result, which also carries what is no setting")
    if limit_values.get("adoptionCandidates", 0) < 1:
        say("limits: the late adoption has to look at one draft at least")

    # What the control does after a request failed or was rejected.
    reactions = client.get("reactions") or {}
    known_codes = exception_codes + rejection_codes
    limit_units = {limit["name"]: limit.get("unit") for limit in contract["limits"]}
    delivered_kinds = [request["name"] for request in contract["requestKinds"] if request["availableFrom"] in DELIVERED]
    if reactions.get("failedMeans") != "thisRequestOnly" or reactions.get("markdownOfSession") != MARKDOWN_OF_SESSION:
        say("reactions: failed is said of one request, never of the field for good, and the Markdown of the session stays")
    if reactions.get("kinds") != CONTROL_KINDS or reactions.get("notSentInM1") != NOT_SENT_IN_M1:
        say(f"reactions: the control sends {CONTROL_KINDS} and left {NOT_SENT_IN_M1} to the administration in M1")
    if reactions.get("notSentInM2") != NOT_SENT_IN_M2:
        say(f"reactions: in M2 the control leaves {NOT_SENT_IN_M2} to the administration")
    if sorted((reactions.get("kinds") or []) + (reactions.get("notSentInM2") or [])) != sorted(delivered_kinds):
        say("reactions: the kinds the control sends and the ones it does not send are together the kinds delivered so far")
    if reactions.get("lasts") != REACTION_LASTS:
        say(f"reactions: how long a switched-off page or field stays off is {REACTION_LASTS}")
    if reactions.get("effectAfterFailed") != "unknown":
        say("reactions: a request that failed may have worked all the same, the control cannot know")
    if reactions.get("pageOff") != PAGE_OFF:
        say(f"reactions: the control stops sending after {PAGE_OFF}, then for the whole page, and after nothing else")
    after_failed = {entry.get("request"): entry.get("reaction") for entry in reactions.get("afterFailed") or []}
    if after_failed != AFTER_FAILED:
        say(f"reactions: what follows a failed request is {AFTER_FAILED}")
    if sorted(after_failed) != sorted(delivered_kinds):
        say("reactions: every request kind delivered so far says what follows when it failed, and no other kind does")
    classes = {entry.get("name"): entry.get("codes") or [] for entry in reactions.get("classes") or []}
    if classes != REACTION_CLASSES:
        say(f"reactions: the classes of codes are {REACTION_CLASSES}")
    for code in duplicates([code for codes in classes.values() for code in codes]):
        say(f"reactions: {code} is in two classes")
    for name, codes in classes.items():
        for code in codes:
            if code not in known_codes:
                say(f"reactions: {code} in class {name} is no code of this contract")
    if sorted(classes.get("retryOnce", [])) != sorted(code for code in client.get("retryAfter", []) if code in known_codes):
        say("reactions: what is tried once more is what the retry rule names, and nothing else")
    if classes.get("pageOff") != [case for case in reactions.get("pageOff") or [] if case in known_codes]:
        say("reactions: a code turns the page off exactly when pageOff names it")
    if limit_units.get(reactions.get("laterAfter")) != "seconds":
        say("reactions: how long the class later waits is a limit in seconds")
    if reactions.get("default") != "keepAndHint":
        say("reactions: a code no class names keeps the state and shows a hint, and nothing is sent again by itself")
    overrides = {entry.get("request"): entry for entry in reactions.get("overrides") or []}
    every_class = set(classes) | {"default"}
    for name, entry in overrides.items():
        for word in entry.get("classes") or []:
            if word not in every_class:
                say(f"reactions: the override for {name} names the unknown class {word}")

    def overridden(name: str) -> tuple:
        entry = overrides.get(name) or {}
        return set(entry.get("classes") or []), entry.get("reaction")

    for name in overrides:
        if name not in (reactions.get("kinds") or []):
            say(f"reactions: the override for {name} is for a kind the control does not send")
    if overridden("settings.read") != (every_class - {"fieldOff", "pageOff", "retryOnce"}, after_failed.get("settings.read")):
        say("reactions: after settings.read every code turns the field off, but for those that turn the page off and the one retry")
    if overridden("field.read") != ({"later", "default"}, after_failed.get("field.read")):
        say("reactions: field.read has no state to keep, so later and the default mean what a failed field.read means")
    if overridden("cleanup.run") != (every_class - {"pageOff"}, "nothing"):
        say("reactions: after cleanup.run nothing follows any code, but for those that turn the page off")
    if overridden("mention.register") != ({"later"}, after_failed.get("mention.register")):
        say("reactions: a mention nobody could register now is registered at the next occasion, there is no state of the field to wait with")
    if sorted(overrides) != ["cleanup.run", "field.read", "mention.register", "settings.read"]:
        say("reactions: settings.read, field.read, cleanup.run and mention.register are the kinds that react in their own way")

    # What follows the one reread.
    after_reread = reactions.get("afterReread") or {}
    reread_lines = {name: lines for name, lines in after_reread.items() if isinstance(lines, list) and name not in REREAD_RULES}
    if sorted(reread_lines) != sorted(name for name, reaction in after_failed.items() if reaction == "rereadOnce"):
        say("reactions: afterReread has lines for every kind that is followed by a reread, and for no other")
    for name, lines in reread_lines.items():
        found = [tuple(line.get(key) for key in ("name", "when", "markdown", "then", "hint")) for line in lines]
        if found != AFTER_REREAD.get(name):
            say(f"reactions: after the reread that follows {name} the lines are {AFTER_REREAD.get(name)}")
        for outcome in duplicates([line.get("name") for line in lines]):
            say(f"reactions: after the reread that follows {name} the outcome {outcome} stands twice")
        if not lines or lines[-1].get("when"):
            say(f"reactions: the last line after the reread that follows {name} takes whatever is left, without a condition")
        for index, line in enumerate(lines):
            if any(set(earlier.get("when") or []) <= set(line.get("when") or []) for earlier in lines[:index]):
                say(f"reactions: after the reread that follows {name}, {line.get('name')} can never apply: an earlier line takes it first")
            if (line.get("markdown") == "replaced") != (line.get("name") == MARKDOWN_OF_SESSION["replacedOnlyBy"]):
                say(f"reactions: the Markdown of the session is replaced by {MARKDOWN_OF_SESSION['replacedOnlyBy']} alone ({name})")
            if (line.get("markdown") == "plainText") != ("oversize" in (line.get("when") or [])):
                say(f"reactions: after a reread the Markdown gives way to plain text exactly where the text is too long ({name}, {line.get('name')})")
    if not same({key: after_reread.get(key) for key in REREAD_RULES}, REREAD_RULES):
        say(f"reactions: the reread and the request that is sent once more follow {REREAD_RULES}")
    if sorted(key for key in after_reread if key not in reread_lines) != sorted(REREAD_RULES):
        say(f"reactions: besides its lines, afterReread has the rules {sorted(REREAD_RULES)} and no other")
    for word in after_reread.get("classesThatApply") or []:
        if word not in classes:
            say(f"reactions: {word}, which still applies after a reread, is no class")
    # What gives way to plain text: the lines for a text that is too long, and the codes of the class that says so.
    plain_lines = {line.get("name") for lines in reread_lines.values() for line in lines if line.get("markdown") == "plainText"}
    by_plain_text = (reactions.get("markdownOfSession") or {}).get("asPlainTextBy") or []
    if sorted(by_plain_text) != sorted(plain_lines | set(classes.get("plainText", []))):
        say("reactions: the Markdown of the session gives way to plain text by the lines after a reread that say so and by the codes of the class plainText, "
            "and markdownOfSession names them all")
    # A second request follows a first one that failed. After a rejection the control does what the line for the rest does.
    once_more = after_reread.get("onceMore") if isinstance(after_reread.get("onceMore"), dict) else {}
    first_ends = ((contract.get("fakes") or {}).get("scenarioFormat") or {}).get("sessionFirst") or []
    if once_more.get("onlyAfter") not in first_ends or len(first_ends) != 2:
        say("reactions: the second request follows one of the two ways the first can end that a scenario names (fakes.scenarioFormat.sessionFirst)")
    for name, lines in reread_lines.items():
        rest = lines[-1] if lines else {}
        if once_more.get("afterRejection") != {"then": rest.get("then"), "hint": rest.get("hint")}:
            say(f"reactions: after a rejection no second request follows, and the control goes on as in the line for the rest ({name})")
        if len([line for line in lines if line.get("then") == "sendOnceMore"]) != 1:
            say(f"reactions: after the reread that follows {name} exactly one line sends the request once more")
    # Where the plain text of the session cannot be told, the control does what the line for the rest does.
    unknown_text = (after_reread.get("userText") or {}).get("ifPlainTextUnknown")
    for name, lines in reread_lines.items():
        rest = lines[-1] if lines else {}
        if unknown_text != {key: rest.get(key) for key in ("markdown", "then", "hint")}:
            say(f"reactions: without a plain text of the session nothing is replaced, and the control goes on as in the line for the rest ({name})")
    after_save = after_reread.get("afterDraftSave") if isinstance(after_reread.get("afterDraftSave"), dict) else {}
    if after_save.get("lines") not in reread_lines:
        say("reactions: what would hold after a reread that follows draft.save is one of the tables of afterReread")
    save_rejections = next((request["rejections"] for request in contract["requestKinds"] if request["name"] == "draft.save"), [])
    if set(save_rejections) & set(classes.get("rereadOnce", [])):
        say("reactions: draft.save rejects with no code of the class rereadOnce, as the document says")
    # A row nobody worked on means the same after a reread as anywhere else.
    if (after_reread.get("pluginInactive") == "pageOff") != ("pluginInactive" in (reactions.get("pageOff") or [])) or (
        after_reread.get("pluginInactive") not in (after_reread.get("classesThatApply") or [])
    ):
        say("reactions: a plug-in that is not active turns the page off after a reread as after any request, and pageOff is a class that applies there")

    # What the control stores on load, unasked.
    store = client.get("storeOnLoad")
    if not same(store, STORE_ON_LOAD):
        say(f"client: what the control stores on load follows {STORE_ON_LOAD}")
    else:
        outcomes = store["coreOutcomes"]
        if sorted(outcomes["stored"] + outcomes["neverWithoutUserChange"]) != sorted(CORE_OUTCOMES):
            say(f"client: every outcome of the core is either stored on load or never stored without a change of the user: {CORE_OUTCOMES}")
        if [name for name in store["requests"] if name not in (reactions.get("kinds") or [])]:
            say("client: what is stored on load is stored with requests the control sends")
        if limit_units.get(store["staleLimit"]) != "days":
            say("client: the limit for a version that stays stale is one of the limits, in days")
        # The two values the control reads out of the answer are fields of the answer it stores on: a stale version with its Markdown.
        request_named = {request["name"]: request for request in contract["requestKinds"]}
        read_stale = next(
            (
                case["fields"]
                for case in request_named.get("field.read", {}).get("resultCases") or []
                if case.get("when") == {"state": "stale", "withheld": False}
            ),
            [],
        )
        if store["ownDraft"]["field"] not in read_stale:
            say("client: the field that tells of an own draft is a field of what field.read answers for a stale version with its Markdown")
        if store["hashes"][0] not in read_stale:
            say("client: the first of the hashes that agree is a field of what field.read answers for a stale version with its Markdown")
        # A class that is switched off here has to be one both requests can end in; otherwise the exception says nothing.
        # The other word is the rule of the second request, which hangs on no code.
        for word in store["notApplied"]:
            if word == "onceMore" and word in after_reread:
                continue
            if not classes.get(word) or [
                name for name in store["requests"] if not set(classes[word]) <= set(request_named.get(name, {}).get("rejections") or [])
            ]:
                say(f"client: {word}, which does not apply when storing on load, is a class whose codes both requests can end with")
        if store["attempt"]["repeatedBy"] not in client:
            say("client: what repeats a request of the attempt on load is a rule of the client")
        # What falls silent without a change of the user has to be something that shows a hint after one of the two requests.
        said = {"afterReread", "rereadFailed", reactions.get("default")} | {after_failed.get(name) for name in store["requests"]} | set(classes)
        for word in store["withoutUserChange"]["silences"]:
            if word not in said:
                say(f"client: {word}, whose hint is silent without a change of the user, is no reaction to one of the two requests")
        for word in ("fieldOff", "pageOff"):
            if word in store["withoutUserChange"]["silences"]:
                say(f"client: {word} is a state of the field, and the control shows it without a change of the user too")
        for word in store["stillApplied"]:
            if word not in classes and word not in client and word not in reactions:
                say(f"client: {word}, which still applies when storing on load, is a class, a rule of the client or a rule of the reactions")
        # The adoption follows the first of the two requests, and only if that one says the stored text is still the one it saw.
        follows = store["commitFollows"]
        if follows["after"] != store["requests"][0] or follows["resultField"] not in (request_named.get(follows["after"], {}).get("result") or []):
            say("client: the adoption on load follows the first of the two requests, by a field of what that request answers")

    # When the control starts cleaning up, and from when a clean-up is overdue.
    if not same(client.get("cleanupSequence"), CLEANUP_SEQUENCE):
        say(f"client: a sequence of clean-up calls follows {CLEANUP_SEQUENCE}")
    if client.get("overdue") != "notEvaluatedBeforeM3":
        say("client: the control does not look at overdue before M3, the administration reads it by hand")
    if not same(cleanup.get("overdue"), CLEANUP_OVERDUE):
        say(f"clean-up: overdue follows {CLEANUP_OVERDUE}")
    if (cleanup.get("overdue") or {}).get("since") not in [field.get("name") for field in cleanup.get("state") or []]:
        say("clean-up: overdue counts from a time the lock row keeps")

    # Which rows are written locking, and the order every request writes in.
    written = contract.get("serviceRows") or {}
    write_order = written.get("writeOrder") or []
    if written.get("writtenLocking") != LOCKING_ROWS:
        say(f"service rows: {LOCKING_ROWS} are written locking, and no other row is")
    if (written.get("usageWrittenWhen"), written.get("usageAlsoWrittenWhen")) != ("growth", "newMention"):
        say("service rows: the usage row is touched only by a request that stores more than before or that creates a mention")
    if write_order != WRITE_ORDER:
        say(f"service rows: every request writes in the order {WRITE_ORDER}")
    if sorted(write_order) != sorted(kind["name"] for kind in contract["rowKinds"]):
        say("service rows: the order of writes names every row kind once")
    if write_order[: len(written.get("writtenLocking") or [])] != written.get("writtenLocking"):
        say("service rows: what is written locking is written first")
    if written.get("withinKind") != "ascendingKey":
        say("service rows: several rows of one kind are written in ascending order of their keys")
    kind_of_prefix = {
        key_format.split("|")[0]: kind["name"] for kind in contract["rowKinds"] for key_format in kind["keyFormats"]
    }
    phase_ranks = [
        write_order.index(kind_of_prefix[prefix])
        for phase in cleanup["phases"]
        for prefix in phase["keyPrefixes"]
        if kind_of_prefix.get(prefix) in write_order
    ]
    if phase_ranks != sorted(phase_ranks):
        say("clean-up: the phases stand in the order of writes, so that the clean-up keeps it too")

    # The adoption rule by name.
    rule = [adoption.get("precondition")] + (adoption.get("conditions") or [])
    if rule != [ADOPTION_PRECONDITION] + ADOPTION_CONDITIONS:
        say(f"adoption: the rule is the precondition {ADOPTION_PRECONDITION} and then {ADOPTION_CONDITIONS}")
    commit_tests = [
        entry["test"] for request in contract["requestKinds"] if request["name"] == "draft.commit" for entry in request["order"]
    ]
    if [test for test in commit_tests if test in rule] != rule:
        say("adoption: draft.commit checks the precondition and the conditions of the rule, in the order of the rule")

    # One way to count a length, and one form of an image reference.
    counted = (contract.get("plainText") or {}).get("lengthCounted") or {}
    if counted != LENGTH_COUNTED:
        say(f"plain text: a length is counted as {LENGTH_COUNTED}")
    for step in counted.get("after") or []:
        if step not in contract["plainHash"]["normalisation"]:
            say(f"plain text: {step} is no step of the hash rules, so length and hash would see different texts")
    for where, entry in [("limit markdownMaxLength", limit) for limit in contract["limits"] if limit["name"] == "markdownMaxLength"] + [
        (f"condition {condition['name']}", condition)
        for condition in contract["conditions"]
        if condition["name"] in ("lengthAllowed", "plainLengthAllowed")
    ]:
        if "plainText.lengthCounted" not in entry.get("description", ""):
            say(f"{where}: it has to say how its length is counted (plainText.lengthCounted)")
    reference = dict(contract.get("imageReference") or {})
    rich_text_file = reference.pop("richTextFile", None) or {}
    if reference != IMAGE_REFERENCE:
        say(f"image reference: it is {IMAGE_REFERENCE}")
    id_length = columns.get(reference.get("idColumn"), {}).get("maxLength", 0)
    sample = reference.get("scheme", "") + "0a" * (id_length // 2)
    form = reference.get("pattern") or "$^"
    shouted = reference.get("scheme", "") + "0A" * (id_length // 2)
    if not re.fullmatch(form, sample) or re.fullmatch(form, shouted) or re.fullmatch(form, sample + "0"):
        say("image reference: the pattern takes the scheme and an id as long as its column, in lower case, and nothing else")

    # Images in the table of the platform, and what of the first plan nothing goes by any more.
    if not same({key: value for key, value in rich_text_file.items() if key != "notUsed"}, RICH_TEXT_FILE):
        say(f"images in the platform's table: they are {RICH_TEXT_FILE}")
    kept_in = rich_text_file.get("scheme", "") + "0f8fad5b-d9cb-469f-a165-70867728950e"
    taken = rich_text_file.get("pattern") or "$^"
    if (
        not re.fullmatch(taken, kept_in)
        or any(re.fullmatch(taken, other) for other in (kept_in.upper(), kept_in[:-1] + "E", kept_in + "0", kept_in.replace("-", ""), sample))
        or re.fullmatch(form, kept_in)
    ):
        say("images in the platform's table: the pattern takes the scheme and a GUID in lower case, and nothing else")
    if rich_text_file.get("switch") not in {setting["path"] for setting in contract["settings"]}:
        say("images in the platform's table: the switch is no setting")
    not_used = rich_text_file.get("notUsed") or []
    for path in not_used:
        try:
            place(contract, path)
        except KeyError:
            say(f"images in the platform's table: {path} is said to be unused, and the contract has none")
    about_images = (
        [f"imageReference/{key}" for key, value in reference.items() if rich_text_file.get(key) != value]
        + [f"rowKinds/{kind['name']}" for kind in contract["rowKinds"] if kind["name"] == "image"]
        + [f"requestKinds/{kind['name']}" for kind in contract["requestKinds"] if kind["name"].startswith("image.")]
        + [
            f"settings/{setting['path']}"
            for setting in contract["settings"]
            if setting["path"].startswith("images.") and setting["path"] != rich_text_file.get("switch")
        ]
        + [f"limits/{limit['name']}" for limit in contract["limits"] if "image" in limit["name"].lower()]
    )
    if not_used != about_images:
        say(f"images in the platform's table: not used is {about_images}")

    # settings.read for a column without a settings row, and a result that fits.
    settings_read = next((request for request in contract["requestKinds"] if request["name"] == "settings.read"), {})
    if not same(settings_read.get("withoutSettingsRow"), WITHOUT_SETTINGS_ROW):
        say("settings.read: without a settings row it delivers every field: not enabled, version 0, the defaults")
    parts = settings_read.get("resultParts") or {}
    if parts != SETTINGS_READ_PARTS:
        say(f"settings.read: the parts of its result are {SETTINGS_READ_PARTS}")
    setting_paths = [setting["path"] for setting in contract["settings"]]
    for part, names in parts.items():
        if part not in (settings_read.get("result") or []):
            say(f"settings.read: {part} is a part of the result that is no field of it")
        if part == "limits":
            for name in names:
                if name not in limit_values:
                    say(f"settings.read: the limit {name} it delivers is no limit of this contract")
        elif isinstance(names, list):
            for name in names:
                if f"{part}.{name}" not in setting_paths:
                    say(f"settings.read: {part}.{name}, which it delivers, is no setting of this contract")
    if parts.get("cleanup") == "cleanup.reported" and not (cleanup.get("reported") or {}).get("all"):
        say("settings.read: its part cleanup is what the clean-up reports, and that is missing")

    # What a rejection has written.
    rejection_writes = contract["requestRow"].get("rejectionWrites") or {}
    if rejection_writes != REJECTION_WRITES:
        say(f"request row: what a rejection has written besides its own row is {REJECTION_WRITES}")
    for code, written_row in (rejection_writes.get("exceptions") or {}).items():
        if code not in rejection_codes:
            say(f"request row: {code}, which is said to have written, is no rejection")
        if written_row.get("row") not in ((contract.get("serviceRows") or {}).get("writtenLocking") or []):
            say(f"request row: {code} can only have written a row that is written locking, before its limit is checked")
        kind_columns = next(
            (kind["required"] + kind["optional"] for kind in contract["rowKinds"] if kind["name"] == written_row.get("row")), []
        )
        for column in written_row.get("columns") or []:
            if column not in kind_columns:
                say(f"request row: {code} is said to write {column}, which a {written_row.get('row')} row does not have")
    largest_draft = 2 * (limit_values.get("markdownMaxLength", 0) + limit_values.get("draftDataMaxLength", 0))
    largest_image = 2 * (-(-limit_values.get("imageMaxBytes", 0) // 3) * 4)
    if max(largest_draft, largest_image) >= limit_values.get("dailyBytesPerUser", 0):
        say("limits: one draft or one image alone stays below the daily amount, or its rejection would create the usage row")

    # No truth value and no number in disguise.
    for path in disguised_values(contract):
        say(f"{path}: a truth value or a number is written as such, not as a string")
    for setting in contract["settings"]:
        if setting.get("default") is None:
            say(f"setting {setting['path']}: it has no default, so settings.read has nothing to deliver without a row")
    hosts_twice = limit_values.get("allowedHostsMaxEntries", 0) * (limit_values.get("allowedHostMaxLength", 0) + 3)
    if limit_values.get("settingsMaxLength", 0) + hosts_twice + SETTINGS_RESULT_REST >= limit_values.get("jsonMaxLength", 0):
        say("limits: the result of settings.read has to fit into ayonto_result with the image hosts in it twice")

    # The two fakes and the scenarios they share.
    fakes = contract.get("fakes") or {}
    if fakes.get("scenarios") != SCENARIOS_FILE:
        say(f"fakes: the scenarios both fakes run are {SCENARIOS_FILE}")
    if fakes.get("scenariosOfM2") != SCENARIOS_FILE_M2:
        say(f"fakes: the scenarios of the second milestone are {SCENARIOS_FILE_M2}")
    points = fakes.get("points") or []
    if [(point.get("name"), point.get("organizationService"), point.get("webApi")) for point in points] != FAKE_POINTS:
        say(f"fakes: the points and who copies them are {FAKE_POINTS}")
    if [point.get("point") for point in points] != list(range(1, len(points) + 1)):
        say("fakes: the points are numbered from 1 without a gap, as the document lists them")
    for point in points:
        if "yes" not in (point.get("organizationService"), point.get("webApi")):
            say(f"fakes: no fake copies {point.get('name')} in full")
    if fakes.get("scenarioFormat") != SCENARIO_FORMAT:
        say(f"fakes: a scenario has the form {SCENARIO_FORMAT}")
    statuses = [option["name"] for option in choices.get("ayonto_requeststatus", [])]
    for outcome in (fakes.get("scenarioFormat") or {}).get("outcomes") or []:
        if outcome not in statuses and outcome not in ("exception", "failed", "notSent"):
            say(f"fakes: the outcome {outcome} is neither a status of a request row nor exception, failed or notSent")
    for fault, code in ((fakes.get("scenarioFormat") or {}).get("faults") or {}).items():
        if "Create" not in RAISED_ON.get(code, []):
            say(f"fakes: the fault {fault} ends in {code}, which is no code a request can end on")
    request_columns = contract["requestRow"]["clientColumns"] + [contract["requestRow"]["ownerColumn"]]
    for column in (fakes.get("scenarioFormat") or {}).get("requestMayOverride") or []:
        if column not in request_columns:
            say(f"fakes: {column}, which a scenario may set, is no column the one who runs it sets")

    # Which message an exception code is raised on.
    raised_on = {error["code"]: error.get("raisedOn") for error in contract["errors"]["guard"]}
    if raised_on != RAISED_ON:
        say(f"errors: the messages the exception codes are raised on are {RAISED_ON}")
    on_create = [code for code, messages in raised_on.items() if "Create" in (messages or [])]
    if sorted(on_create) != sorted(contract["errors"]["guardOrder"] + classes.get("retryOnce", [])):
        say("errors: a request ends on the codes of the guard's order and on the two that mean nothing happened, and on no other")
    step_messages = {step["message"] for step in contract["steps"]}
    for code, messages in raised_on.items():
        for message in messages or ["nothing"]:
            if message not in step_messages:
                say(f"errors: {code} is raised on {message}, which no step is registered on")

    # Errors.
    all_codes = [error["code"] for error in contract["errors"]["guard"]] + rejection_codes
    for code in duplicates(all_codes):
        say(f"error code {code} is defined twice")
    code_length = columns.get("ayonto_errorcode", {}).get("maxLength", 0)
    for code in all_codes:
        if not re.fullmatch(r"[A-Z][A-Z0-9_]*", code):
            say(f"error code {code} is not upper case with underscores")
        if len(code) > code_length:
            say(f"error code {code} does not fit ayonto_errorcode")

    # Roles.
    for field in ("name", "id", "file"):
        for value in duplicates([role[field] for role in contract["roles"]]):
            say(f"two roles share the {field} {value}")
    for role in contract["roles"]:
        try:
            if str(uuid.UUID(role["id"])) != role["id"]:
                raise ValueError
        except ValueError:
            say(f"role {role['name']}: {role['id']} is not a lower-case UUID")
        for grant in role["privileges"]:
            if grant["privilege"] not in PRIVILEGES:
                say(f"role {role['name']}: unknown privilege {grant['privilege']}")
            if grant["depth"] not in DEPTHS:
                say(f"role {role['name']}: unknown depth {grant['depth']}")
        for privilege in duplicates([grant["privilege"] for grant in role["privileges"]]):
            say(f"role {role['name']}: privilege {privilege} is granted twice")

    # Limits.
    limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
    for name in duplicates([limit["name"] for limit in contract["limits"]]):
        say(f"limit {name} is defined twice")
    for name, value in limits.items():
        if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
            say(f"limit {name} is not a positive whole number")
    expected = {"keyMaxLength": key_column.get("maxLength")}
    for name, value in expected.items():
        if limits.get(name) != value:
            say(f"limit {name} is {limits.get(name)}, but the column holds {value}")
    for column in ("ayonto_data", "ayonto_result"):
        if columns.get(column, {}).get("maxLength") != limits.get("jsonMaxLength"):
            say(f"limit jsonMaxLength does not match the length of {column}")

    # Settings.
    for path in duplicates([setting["path"] for setting in contract["settings"]]):
        say(f"setting {path} is defined twice")
    for setting in contract["settings"]:
        path, kind, default = setting["path"], setting["type"], setting["default"]
        low, high = setting["min"], setting["max"]
        if kind not in ("boolean", "integer", "string", "array"):
            say(f"setting {path}: unknown type {kind}")
        elif kind == "boolean" and not isinstance(default, bool):
            say(f"setting {path}: the default is not a boolean")
        elif kind == "integer" and not (isinstance(low, int) and isinstance(high, int) and low <= default <= high):
            say(f"setting {path}: the default is not between min and max")
        elif kind in ("string", "array") and not (isinstance(high, int) and len(default) <= high):
            say(f"setting {path}: the default is longer than max")
    by_path = {setting["path"]: setting for setting in contract["settings"]}
    if by_path.get("images.maxBytes", {}).get("max") != limits.get("imageMaxBytes"):
        say("setting images.maxBytes may exceed the limit imageMaxBytes")
    for path, limit in (("images.allowedHosts", "allowedHostsMaxEntries"), ("templates", "templatesMaxEntries")):
        if by_path.get(path, {}).get("max") != limits.get(limit):
            say(f"setting {path} and limit {limit} disagree")

    # Length, exhaustion and history.
    plain_text = contract["plainText"]
    if plain_text.get("maxLength") != "markdownMaxLength" or "markdownMaxLength" not in limits:
        say("the plain text rules do not name markdownMaxLength as their length limit")
    if limits.get("markdownMaxLength", 0) > columns.get("ayonto_markdown", {}).get("maxLength", 0):
        say("limit markdownMaxLength is more than ayonto_markdown holds")
    rules_version = plain_text.get("rulesVersion")
    if not isinstance(rules_version, int) or isinstance(rules_version, bool) or rules_version < 1:
        say("the plain text rules have no version")
    for request in contract["requestKinds"]:
        tests = [entry["test"] for entry in request["order"]]
        if "hashMatches" in tests and "plainLengthAllowed" not in tests[: tests.index("hashMatches")]:
            say(f"request {request['name']}: adopts without asking first whether the plain text is within the length limit")
        if any(item["column"] == "ayonto_markdown" for item in request["input"]) and "lengthAllowed" not in tests:
            say(f"request {request['name']}: takes Markdown without checking its length")
    if limits.get("draftDataMaxLength", 0) > limits.get("jsonMaxLength", 0):
        say("limit draftDataMaxLength is more than ayonto_data holds")
    full_directory = limits.get("directoryMaxEntries", 0) * LONGEST_DIRECTORY_ENTRY + len('{"directory":[]}')
    if full_directory > limits.get("draftDataMaxLength", 0):
        say(f"a full directory has {full_directory} characters and does not fit draftDataMaxLength")
    free = columns.get("ayonto_content", {}).get("maxLength", 0) - -(-limits.get("imageMaxBytes", 0) // 3) * 4
    if free < 0:
        say("an image of imageMaxBytes does not fit ayonto_content as base64")
    elif free < IMAGE_COLUMN_RESERVE:
        say(f"an image of imageMaxBytes leaves only {free} characters of ayonto_content free")
    usage = next((kind for kind in contract["rowKinds"] if kind["name"] == "usage"), None)
    if usage is None or "dailyBytesPerUser" not in limits:
        say("nothing counts what a user stores in a day")
    else:
        for column in ("ayonto_actoruserid", "ayonto_size", "ayonto_expireson"):
            if column not in usage["required"]:
                say(f"row kind usage: {column} is not required, so the row could not be counted or swept")
        if not all("{userId}" in key_format and "{day}" in key_format for key_format in usage["keyFormats"]):
            say("row kind usage: the key does not name the user and the day")
    counted = [
        request["name"]
        for request in contract["requestKinds"]
        if any(entry["test"] == "dailyBytesWithinLimit" for entry in request["order"])
    ]
    if counted != COUNTED_REQUEST_KINDS:
        say(f"the daily amount is counted for {counted}, not for {COUNTED_REQUEST_KINDS}")
    for request in contract["requestKinds"]:
        if request["name"] in counted and request["order"][-1]["test"] != "dailyBytesWithinLimit":
            say(f"request {request['name']}: the daily amount is not the last thing checked, so a rejected request would count")
    draft = next((kind for kind in contract["rowKinds"] if kind["name"] == "draft"), {})
    if "ayonto_size" not in draft.get("required", []):
        say("row kind draft: without ayonto_size nobody knows what a replaced draft adds")
    stored_settings = next((kind for kind in contract["rowKinds"] if kind["name"] == "settings"), {})
    if "ayonto_actoruserid" not in stored_settings.get("required", []):
        say("row kind settings: nobody records who saved them, and the table is not audited")
    retention = by_path.get("mentions.retentionDays", {})
    if (retention.get("default"), retention.get("min")) != (0, 0):
        say("setting mentions.retentionDays: finished mentions have to be kept unless a period is set")

    # Published check values.
    identity = contract["eventId"]
    for vector in identity["vectors"]:
        name = identity["nameFormat"].format(**{k: v for k, v in vector.items() if k not in ("name", "eventId")})
        if vector["name"] != name:
            say(f"event id vector: the name {vector['name']} is not built by the name format")
        if vector["eventId"] != event_id(identity["namespace"], vector["name"]):
            say(f"event id vector: {vector['name']} does not give {vector['eventId']}")
    if not identity["vectors"]:
        say("the event id has no check values")
    if contract["plainHash"]["normalisation"] != HASH_NORMALISATION:
        say("the plain hash is normalised in other steps than the plain text core's")
    names = [vector["name"] for vector in contract["plainHash"]["vectors"]]
    for name in sorted({name for name in names if names.count(name) > 1}):
        say(f"plain hash vector {name!r} is there twice")
    for vector in contract["plainHash"]["vectors"]:
        if ("text" in vector) == ("codeUnits" in vector):
            say(f"plain hash vector {vector['name']!r}: needs either a text or code units")
            continue
        if vector["normalised"] != normalise_plain_text(vector_input(vector)):
            say(f"plain hash vector {vector['name']!r}: the normalised text is wrong")
        if vector["hash"] != plain_hash(vector_input(vector)):
            say(f"plain hash vector {vector['name']!r}: the hash is wrong")
    if not contract["plainHash"]["vectors"]:
        say("the plain hash has no check values")

    return problems + delivery_problems(contract)


def delivery_problems(contract: dict) -> list[str]:
    """What is wrong with what the contract says about delivering a mention."""
    problems: list[str] = []
    say = problems.append
    delivery = contract.get("mentionDelivery") or {}
    columns = {column["logicalName"]: column for column in contract["columns"]}
    settings = {setting["path"]: setting for setting in contract["settings"]}
    limits = {limit["name"]: limit for limit in contract["limits"]}
    statuses = {name: [option["name"] for option in options] for name, options in contract["choices"].items()}

    client = contract.get("client") or {}
    if not same(client.get("mentions"), CLIENT_MENTIONS):
        say(f"client: whom it registers and when follows {CLIENT_MENTIONS}")
    if not same(client.get("withoutFormatting"), WITHOUT_FORMATTING):
        say(f"client: a column without formatting follows {WITHOUT_FORMATTING}")

    # What starts the step, and how it runs.
    step = next((step for step in contract["steps"] if step["name"] == delivery.get("step")), {})
    if delivery.get("availableFrom") != "M2" or step.get("mode") != "asynchronous":
        say("delivery: it comes with M2, in the one step that runs on its own")
    if delivery.get("requestedBy") != DELIVERY_REQUESTED_BY:
        say(f"delivery: it is requested by {DELIVERY_REQUESTED_BY}")
    if step.get("filter") != [(delivery.get("requestedBy") or {}).get("column")]:
        say("delivery: the step is filtered on the column that requests it, and on nothing else")
    if delivery.get("run") != DELIVERY_RUN:
        say(f"delivery: the step runs like this: {DELIVERY_RUN}")
    if delivery.get("order") != DELIVERY_ORDER:
        say(f"delivery: the channels are worked on in the order {DELIVERY_ORDER}")
    mention = next((kind for kind in contract["rowKinds"] if kind["name"] == "mention"), {"required": [], "optional": []})
    if DELIVERY_REQUESTED_BY["column"] not in mention["optional"]:
        say("row kind mention: it is created without the column that requests the delivery, which is set by a second write")
    status_columns = delivery.get("statusColumns") or {}
    if list(status_columns) != DELIVERY_ORDER:
        say("delivery: every channel has a status column")
    for channel, name in status_columns.items():
        choice = "ayonto_sharestatus" if channel == "share" else "ayonto_channelstatus"
        if columns.get(name, {}).get("choice") != choice or name not in mention["required"]:
            say(f"delivery: {name} is no column of a mention that keeps the status of {channel}")
    if delivery.get("atRegistration") != AT_REGISTRATION:
        say(f"delivery: a mention starts with {AT_REGISTRATION}")
    for word, status in (delivery.get("atRegistration") or {}).items():
        if status not in statuses["ayonto_sharestatus" if word.startswith("share") else "ayonto_channelstatus"]:
            say(f"delivery: {status} is no status a mention can start with")

    # What the mention keeps of it.
    data = delivery.get("data") or {}
    texts = [f"{channel}.{field}" for channel, fields in (data.get("texts") or {}).items() for field in fields]
    for text in texts:
        if settings.get(f"mentions.{text}", {}).get("type") != "string":
            say(f"delivery: the text {text} is no setting of the column")
    for path, setting in settings.items():
        parts = path.split(".")
        if parts[0] == "mentions" and len(parts) == 3 and setting["type"] == "string" and parts[2] != "senderQueueId":
            if ".".join(parts[1:]) not in texts:
                say(f"delivery: the mention does not keep the text {path} it sent")
    kept = data.get("delivery") or {}
    if kept != {channel: ["on", "code"] + ([DELIVERY_IDS[channel]] if channel in DELIVERY_IDS else []) for channel in DELIVERY_ORDER}:
        say("delivery: of every channel the mention keeps when it was worked on, the code, and the id of what was created")

    # The texts nobody has set.
    if delivery.get("placeholders") != PLACEHOLDERS:
        say(f"delivery: the placeholders are {PLACEHOLDERS}, and none gives text of the field")
    if delivery.get("language") != DELIVERY_LANGUAGE:
        say(f"delivery: a message is written in the language {DELIVERY_LANGUAGE}")
    defaults = delivery.get("defaultTexts") or []
    if [text.get("path") for text in defaults] != [f"mentions.{text}" for text in texts]:
        say("delivery: every text that can be set has a default, in the same order")
    for text in defaults:
        if [key for key in text if key != "path"] != LANGUAGES:
            say(f"delivery: the default of {text.get('path')} is written in {LANGUAGES}")
        for language in LANGUAGES:
            wording = text.get(language) or ""
            if not 0 < len(wording) <= (settings.get(text.get("path"), {}).get("max") or 0):
                say(f"delivery: the default of {text.get('path')} in {language} is no value the setting could have")
            for placeholder in re.findall(r"\{\{(.*?)\}\}", wording):
                if placeholder not in PLACEHOLDERS:
                    say(f"delivery: the default of {text.get('path')} has the unknown placeholder {placeholder}")
    if sorted(delivery.get("inAppAction") or {}) != LANGUAGES:
        say(f"delivery: the action of a notification is written in {LANGUAGES}")
    for text, limit in (delivery.get("cut") or {}).items():
        if text not in texts:
            say(f"delivery: {text} is cut, and is no text it sends")
        if limits.get(limit, {}).get("unit") != "characters":
            say(f"delivery: {text} is cut to {limit}, which is no limit in characters")
    # An e-mail has room for whatever its body becomes; everything else ends in a column of a fixed length.
    if [text for text in texts if text not in (delivery.get("cut") or {})] != ["email.body", "email.linkText"]:
        say("delivery: every text but the body and the link of an e-mail is cut to what its column holds")
    if delivery.get("links") != DELIVERY_LINKS:
        say(f"delivery: the links are {DELIVERY_LINKS}")
    if re.findall(r"\{(.*?)\}", delivery.get("emailHtml") or "") != ["body", "link", "linkText"]:
        say("delivery: the HTML of an e-mail holds the body, the link and its text, and nothing else")

    if delivery.get("emailConfirmation") != EMAIL_CONFIRMATION:
        say(f"delivery: an e-mail is confirmed like this: {EMAIL_CONFIRMATION}")
    if EMAIL_CONFIRMATION["status"] not in statuses["ayonto_channelstatus"]:
        say(f"delivery: {EMAIL_CONFIRMATION['status']} is no status of a channel")
    if not 0 < limits.get("pendingDeliveryHours", {}).get("value", 0) < limits.get("emailConfirmationHours", {}).get("value", 0):
        say("delivery: an e-mail has longer to be confirmed than a message has to go out")

    # The codes, and what a column without a sender means.
    codes = delivery.get("codes") or []
    for code in duplicates([entry.get("code") for entry in codes]):
        say(f"delivery code {code} is defined twice")
    for entry in codes:
        code = entry.get("code")
        if not re.fullmatch(r"[A-Z][A-Z0-9_]*", code or ""):
            say(f"delivery code {code} is not upper case with underscores")
        if entry.get("status") not in ("failed", "skipped"):
            say(f"delivery code {code}: only what failed or was skipped has a code")
        named = entry.get("channels") or []
        if not named or named != [channel for channel in DELIVERY_ORDER if channel in named]:
            say(f"delivery code {code}: it names its channels in the order they are worked on")
    for code in ("TIMED_OUT", "INTERNAL"):
        if DELIVERY_ORDER not in [entry.get("channels") for entry in codes if entry.get("code") == code]:
            say(f"delivery code {code}: every channel can end with it")
    if (settings.get("mentions.email.senderQueueId", {}).get("default"), "SENDER_MISSING" in [entry.get("code") for entry in codes]) != ("", True):
        say("delivery: a column may have no queue that sends, and then the e-mail fails with a code of its own")

    # Where the optional Teams solution takes over.
    teams = delivery.get("teamsTable") or {}
    if teams.get("logicalName") != TEAMS_TABLE:
        say(f"delivery: the table of the Teams solution is {TEAMS_TABLE}")
    holds = [column.get("holds") for column in teams.get("columns") or []]
    if list(dict.fromkeys(holds)) != TEAMS_CONTENT or holds.count("eventId") != 2:
        say(f"delivery: the Teams solution is handed {TEAMS_CONTENT}, the event id also as the name of the row, and nothing else")

    # How far one request looks.
    most = settings.get("mentions.maxRecipientsPerField", {}).get("max") or 0
    if limits.get("openMentionsSeen", {}).get("value", 0) < most:
        say("limits: a request has to see as many open mentions as a field may have")
    if limits.get("unlistedMentionHours", {}).get("value") != limits.get("draftTtlHours", {}).get("value"):
        say("limits: a mention no version names is closed once every draft that could name it is dead")
    return problems


def addition_problems(written: dict) -> list[str]:
    """What is wrong with the additions of the file as it is written."""
    problems: list[str] = []
    say = problems.append
    whole = copy.deepcopy(written)
    reached = 0
    for number, addition in enumerate(written.get("additions") or [], 1):
        where = f"addition {number} ({addition.get('path')})"
        if addition.get("from") not in MILESTONES[1:]:
            say(f"{where}: comes from {addition.get('from')}, which is no later milestone")
            continue
        if MILESTONES.index(addition["from"]) < reached:
            say(f"{where}: stands behind one of a later milestone")
        reached = max(reached, MILESTONES.index(addition["from"]))
        if set(addition) not in ({"from", "path", "at", "entry"}, {"from", "path", "name", "entry"}):
            say(f"{where}: names a milestone, a path, an entry, and either a position or a name")
            continue
        try:
            add(whole, addition)
        except KeyError:
            say(f"{where}: fits nowhere in the contract")
            continue
        entry = addition["entry"]
        if isinstance(entry, dict) and entry.get("availableFrom", addition["from"]) != addition["from"]:
            say(f"{where}: is added with {addition['from']} and says it comes with {entry['availableFrom']}")
    # What a control or a plug-in of the first milestone counts through must not hold anything it does not know.
    for path in ("steps", "cleanup/phases"):
        for entry in place(written, path):
            if entry.get("availableFrom") != "M1":
                say(f"{path}: {entry.get('name')} comes with {entry.get('availableFrom')} and belongs under additions")
    return problems


# --------------------------------------------------------------------------- #
# Does the document name the same things?
# --------------------------------------------------------------------------- #

MARKER = re.compile(r"^<!-- contract:(.+?) -->$")


def marked_blocks(text: str) -> dict[str, list[str]]:
    """Everything between a marker and the next blank line, by marker."""
    blocks: dict[str, list[str]] = {}
    lines = text.splitlines()
    index = 0
    while index < len(lines):
        match = MARKER.match(lines[index].strip())
        index += 1
        if not match:
            continue
        body = []
        while index < len(lines) and lines[index].strip():
            body.append(lines[index])
            index += 1
        name = match.group(1)
        blocks[name if name not in blocks else f"{name} (again)"] = body
    return blocks


def table_rows(body: list[str]) -> list[list[str]]:
    """The cells of a Markdown table without its two header lines."""
    rows = []
    for line in body:
        if not line.startswith("|"):
            continue
        cells = re.split(r"(?<!\\)\|", line.strip())[1:-1]
        rows.append([cell.strip().replace("\\|", "|") for cell in cells])
    return rows[2:]


def code_spans(cell: str) -> list[str]:
    return re.findall(r"`([^`]*)`", cell)


def first_code(cell: str) -> str:
    spans = code_spans(cell)
    return spans[0] if spans else cell


def shown(value) -> str:
    if value is None:
        return "–"
    if value is True:
        return "ja"
    if value is False:
        return "nein"
    if value in ("", []):
        return "leer"
    return str(value)


def document_problems(contract: dict, text: str) -> list[str]:
    problems: list[str] = []
    blocks = marked_blocks(text)
    compared: set[str] = set()

    def compare(marker: str, expected: list, read) -> None:
        compared.add(marker)
        if marker not in blocks:
            problems.append(f"document: the table marked contract:{marker} is missing")
            return
        found = [read(row) for row in table_rows(blocks[marker])]
        if found == expected:
            return
        for line in expected:
            if line not in found:
                problems.append(f"document, contract:{marker}: missing or different: {line}")
        for line in found:
            if line not in expected:
                problems.append(f"document, contract:{marker}: not in the contract: {line}")
        if sorted(map(repr, found)) == sorted(map(repr, expected)):
            problems.append(f"document, contract:{marker}: same entries, different order")

    table = contract["table"]
    compare(
        "table",
        [
            [table["schemaName"]],
            [table["logicalName"]],
            [table["entitySetName"]],
            [],
            [table["ownership"]],
            [table["primaryIdAttribute"]],
            [table["primaryNameAttribute"]],
            # Every key, not the first: a second one in the contract would be a
            # second way to address a row, and the document would not know it.
            *([key["logicalName"]] + key["columns"] for key in contract["keys"]),
        ],
        lambda row: code_spans(row[1]),
    )

    def column_type(column: dict) -> str:
        word = TYPE_WORDS.get(column["type"], column["type"])
        return f"{word} (`{column['choice']}`)" if column["type"] == "picklist" else word

    compare(
        "columns",
        [
            [c["logicalName"], column_type(c), shown(c.get("maxLength")), "ja" if c["required"] else "nein"]
            for c in contract["columns"]
        ],
        lambda row: [first_code(row[0]), row[1], row[2], row[3]],
    )

    for choice, options in contract["choices"].items():
        compare(
            f"choice {choice}",
            [[str(option["value"]), option["name"]] for option in options],
            lambda row: [row[0], first_code(row[1])],
        )

    compare(
        "rowkinds",
        [[kind["name"], OWNER_WORDS.get(kind["owner"], kind["owner"]), kind["keyFormats"]] for kind in contract["rowKinds"]],
        lambda row: [first_code(row[1]), row[2], code_spans(row[3])],
    )
    for kind in contract["rowKinds"]:
        compare(
            f"rowkind {kind['name']}",
            [[column, "ja"] for column in kind["required"]] + [[column, "nein"] for column in kind["optional"]],
            lambda row: [first_code(row[0]), row[1]],
        )

    compare("checks", [[check["code"]] for check in contract["checks"]], lambda row: [first_code(row[0])])
    compare(
        "conditions",
        [[condition["name"]] for condition in contract["conditions"]],
        lambda row: [first_code(row[0])],
    )
    compare(
        "steps",
        [
            [
                step["name"],
                step["message"],
                STAGES.get(step["stage"], step["stage"]),
                MODE_WORDS.get(step["mode"], step["mode"]),
                step["availableFrom"],
                "**noch nicht**" if step.get("packaged") is False else "ja",
            ]
            for step in contract["steps"]
        ],
        lambda row: [first_code(row[1]), row[2], row[3], row[4], row[5], row[6]],
    )
    for group, key in (("client", "clientColumns"), ("plugin", "pluginColumns")):
        compare(
            f"requestrow {group}",
            [[column] for column in contract["requestRow"][key]],
            lambda row: [first_code(row[0])],
        )
    compare(
        "adoption",
        [
            [alternative["name"], alternative["checks"], [alternative["savedWithinGraceOf"]] if alternative["savedWithinGraceOf"] else []]
            for alternative in contract["adoption"]["alternatives"]
        ],
        lambda row: [first_code(row[0]), code_spans(row[1]), code_spans(row[2])],
    )
    compare(
        "cleanup phases",
        [
            [
                phase["name"],
                phase["keyPrefixes"],
                ACTION_WORDS.get(phase["action"], phase["action"]),
                phase["availableFrom"],
                phase.get("when") or [],
            ]
            for phase in contract["cleanup"]["phases"]
        ],
        lambda row: [first_code(row[1]), code_spans(row[2]), row[3], row[4], code_spans(row[5])],
    )
    compare(
        "cleanup protocol",
        [[step] for step in contract["cleanup"].get("protocol") or []],
        lambda row: [first_code(row[2])],
    )
    compare(
        "cleanup state",
        [[field["name"], shown(field["nullable"])] for field in contract["cleanup"].get("state") or []],
        lambda row: [first_code(row[0]), row[2]],
    )
    compare(
        "guardorder",
        [[code] for code in contract["errors"].get("guardOrder") or []],
        lambda row: [first_code(row[2])],
    )
    compare(
        "searches",
        [
            [
                search["name"],
                search["usedBy"],
                [search["path"]] + ([search["prefix"]] if search["prefix"] else []),
                search["filters"],
                search["order"],
                str(search["most"]),
            ]
            for search in contract.get("searches") or []
        ],
        lambda row: [
            first_code(row[0]),
            code_spans(row[1]),
            code_spans(row[2]),
            code_spans(row[3]),
            first_code(row[4]),
            first_code(row[5]),
        ],
    )
    compare(
        "fieldstaterank",
        [[entry["when"], entry["state"]] for entry in contract.get("fieldStateRank") or []],
        lambda row: [first_code(row[2]), first_code(row[3])],
    )

    def listed(marker: str, expected: list[str]) -> None:
        """A line of code spans instead of a table."""
        compared.add(marker)
        if marker not in blocks:
            problems.append(f"document: the line marked contract:{marker} is missing")
        elif code_spans(" ".join(blocks[marker])) != expected:
            problems.append(
                f"document, contract:{marker}: names {code_spans(' '.join(blocks[marker]))}, the contract {expected}"
            )

    listed("requestrow content", contract["requestRow"]["contentColumns"])
    listed("uncached", contract.get("uncachedSupportCheck") or [])
    listed("resultstep uncached", (contract.get("resultStep") or {}).get("uncachedSupportCheck") or [])

    def flat(value: dict, prefix: str = "") -> list:
        """A nested object as rows of a path and its values."""
        rows = []
        for key, item in value.items():
            if isinstance(item, dict):
                rows += flat(item, f"{prefix}{key}.")
            else:
                rows.append([prefix + key, [written(entry) for entry in (item if isinstance(item, list) else [item])]])
        return rows

    def written(entry) -> str:
        """A value as the contract file writes it: `false`, not `False`."""
        return json.dumps(entry) if isinstance(entry, bool) else str(entry)

    compare(
        "requestrow tolerated",
        [[entry.get("column"), written(entry.get("value"))] for entry in contract["requestRow"].get("toleratedDefaults") or []],
        lambda row: [first_code(row[0]), first_code(row[1])],
    )
    for marker, facts in (
        ("ownwrites", contract.get("ownWrites") or {}),
        ("servicerows", contract.get("serviceRows") or {}),
        ("resultstep rejection", {"onRejection": (contract.get("resultStep") or {}).get("onRejection") or {}}),
        ("requestrow result", contract["requestRow"].get("storedResult") or {}),
        ("clock", contract.get("clock") or {}),
        (
            "client",
            {
                key: item
                for key, item in (contract.get("client") or {}).items()
                if key not in ("reactions", "storeOnLoad", "mentions", "withoutFormatting")
            },
        ),
        ("client mentions", (contract.get("client") or {}).get("mentions") or {}),
        ("client withoutformatting", (contract.get("client") or {}).get("withoutFormatting") or {}),
        (
            "delivery",
            {
                key: item
                for key, item in (contract.get("mentionDelivery") or {}).items()
                if key in ("availableFrom", "step", "requestedBy", "run", "order", "statusColumns", "atRegistration", "emailConfirmation")
            },
        ),
        ("delivery data", (contract.get("mentionDelivery") or {}).get("data") or {}),
        (
            "delivery texts",
            {key: item for key, item in (contract.get("mentionDelivery") or {}).items() if key in ("placeholders", "language", "cut", "inAppAction")},
        ),
        (
            "delivery links",
            {**((contract.get("mentionDelivery") or {}).get("links") or {}), "emailHtml": (contract.get("mentionDelivery") or {}).get("emailHtml")},
        ),
        ("client storeonload", (contract.get("client") or {}).get("storeOnLoad") or {}),
        (
            "reactions",
            {
                key: item
                for key, item in ((contract.get("client") or {}).get("reactions") or {}).items()
                if key not in ("afterFailed", "classes", "overrides", "afterReread")
            },
        ),
        (
            "reactions reread",
            {
                key: item
                for key, item in (((contract.get("client") or {}).get("reactions") or {}).get("afterReread") or {}).items()
                if not isinstance(item, list) or key in REREAD_RULES
            },
        ),
        (
            "settingsread parts",
            next((r.get("resultParts") or {} for r in contract["requestKinds"] if r["name"] == "settings.read"), {}),
        ),
        ("requestrow rejectionwrites", contract["requestRow"].get("rejectionWrites") or {}),
        ("cleanup overdue", contract["cleanup"].get("overdue") or {}),
        (
            "settingsread norow",
            next((r.get("withoutSettingsRow") or {} for r in contract["requestKinds"] if r["name"] == "settings.read"), {}),
        ),
        ("plaintext counted", (contract.get("plainText") or {}).get("lengthCounted") or {}),
        ("imagereference", {key: value for key, value in (contract.get("imageReference") or {}).items() if key != "richTextFile"}),
        ("imagereference richtextfile", (contract.get("imageReference") or {}).get("richTextFile") or {}),
        ("scenario format", (contract.get("fakes") or {}).get("scenarioFormat") or {}),
        ("requestrow limit", contract["requestRow"].get("limit") or {}),
        ("cleanup reported", contract["cleanup"].get("reported") or {}),
    ):
        compare(marker, flat(facts), lambda row: [first_code(row[0]), code_spans(row[1])])
    compare(
        "resultstep",
        [[condition] for condition in (contract.get("resultStep") or {}).get("answersIf") or []],
        lambda row: [first_code(row[0])],
    )

    reactions = (contract.get("client") or {}).get("reactions") or {}
    compare(
        "reactions failed",
        [[entry["request"], entry["reaction"]] for entry in reactions.get("afterFailed") or []],
        lambda row: [first_code(row[0]), first_code(row[1])],
    )
    compare(
        "reactions classes",
        [[entry["name"], entry["codes"]] for entry in reactions.get("classes") or []],
        lambda row: [first_code(row[0]), code_spans(row[1])],
    )
    compare(
        "reactions overrides",
        [[entry["request"], entry["classes"], entry["reaction"]] for entry in reactions.get("overrides") or []],
        lambda row: [first_code(row[0]), code_spans(row[1]), first_code(row[2])],
    )
    for name, lines in (reactions.get("afterReread") or {}).items():
        if isinstance(lines, list) and name not in REREAD_RULES:
            compare(
                f"reactions reread {name}",
                [
                    [str(number), line.get("name"), REREAD_MARKDOWN_WORDS.get(line.get("markdown"))]
                    for number, line in enumerate(lines, 1)
                ],
                lambda row: [row[0], first_code(row[1]), next((word for word in ("ersetzt", "Klartext") if word in row[4]), row[4])],
            )
    compare(
        "adoption rule",
        [["Vorbedingung", contract["adoption"].get("precondition")]]
        + [[str(number), name] for number, name in enumerate(contract["adoption"].get("conditions") or [], 1)],
        lambda row: [row[0], first_code(row[1])],
    )
    compare(
        "fakes",
        [
            [str(point["point"]), point["name"], FAKE_WORDS.get(point["organizationService"]), FAKE_WORDS.get(point["webApi"])]
            for point in (contract.get("fakes") or {}).get("points") or []
        ],
        lambda row: [row[0], first_code(row[2]), row[3], row[4]],
    )

    compare(
        "never assigned",
        [[choice, value] for choice, values in (contract.get("neverAssigned") or {}).items() for value in values],
        lambda row: [first_code(row[0]), int(first_code(row[1]))],
    )
    delivery = contract.get("mentionDelivery") or {}
    compare(
        "delivery defaults",
        [[text["path"]] + [text.get(language, "").replace("\n", "⏎") for language in LANGUAGES] for text in delivery.get("defaultTexts") or []],
        lambda row: [first_code(row[0]), first_code(row[1]), first_code(row[2])],
    )
    compare(
        "delivery codes",
        [[entry["code"], entry["status"], entry["channels"]] for entry in delivery.get("codes") or []],
        lambda row: [first_code(row[0]), first_code(row[1]), code_spans(row[2])],
    )
    compare(
        "delivery teams",
        [[column["logicalName"], column["holds"]] for column in (delivery.get("teamsTable") or {}).get("columns") or []],
        lambda row: [first_code(row[0]), first_code(row[1])],
    )

    def called(addition: dict) -> str:
        """What an addition adds, in one word."""
        entry = addition.get("entry")
        if "name" in addition:
            return addition["name"]
        if isinstance(entry, dict):
            return next((entry[key] for key in ("name", "path", "request") if key in entry), None) or json.dumps(entry["when"]).strip('"')
        return str(entry)

    compare(
        "additions",
        [[addition["from"], addition["path"], called(addition)] for addition in contract.get("additions") or []],
        lambda row: [row[0], first_code(row[1]), first_code(row[2])],
    )

    compare(
        "requests",
        [
            [r["name"], str(r["value"]), DELIVERY_WORDS.get(r["delivery"], r["delivery"]), r["availableFrom"]]
            for r in contract["requestKinds"]
        ],
        lambda row: [first_code(row[0]), row[1], row[3], row[4]],
    )
    for request in contract["requestKinds"]:
        name = request["name"]
        compare(
            f"request {name}",
            [["Eingabe", item["column"], NEED_WORDS.get(item["need"], item["need"])] for item in request["input"]]
            + [["Ausgabespalte", column, "–"] for column in request["outputColumns"]]
            + [["Ergebnis", field, "–"] for field in request["result"]],
            lambda row: [row[0], first_code(row[1]), row[2]],
        )
        compare(
            f"order {name}",
            [[WHEN_WORDS.get(entry["when"], entry["when"]), entry["test"], entry["rejection"]] for entry in request["order"]],
            lambda row: [row[1], first_code(row[2]), first_code(row[3])],
        )
        listed(f"rejections {name}", request["rejections"])
        if "resultCases" in request:
            compare(
                f"cases {name}",
                [
                    [
                        [word for key, value in case["when"].items() for word in (key, json.dumps(value) if isinstance(value, bool) else value)],
                        case["fields"],
                        case["outputColumns"],
                    ]
                    for case in request["resultCases"]
                ],
                lambda row: [code_spans(row[0]), code_spans(row[1]), code_spans(row[2])],
            )

    compare(
        "errors guard",
        [[error["code"], error.get("raisedOn") or []] for error in contract["errors"]["guard"]],
        lambda row: [first_code(row[0]), code_spans(row[2])],
    )
    compare(
        "errors rejection",
        [[error["code"]] for error in contract["errors"]["rejection"]],
        lambda row: [first_code(row[0])],
    )

    def role_row(role: dict) -> list[str]:
        granted = {grant["privilege"]: grant["depth"] for grant in role["privileges"]}
        return [role["name"]] + [DEPTHS.get(granted[p], granted[p]) if p in granted else "–" for p in PRIVILEGES]

    compare("roles", [role_row(role) for role in contract["roles"]], lambda row: [first_code(row[0])] + row[1:])

    compare(
        "limits",
        [[limit["name"], str(limit["value"])] for limit in contract["limits"]],
        lambda row: [first_code(row[0]), row[1]],
    )
    compare(
        "settings",
        [[s["path"], shown(s["default"]), shown(s["min"]), shown(s["max"])] for s in contract["settings"]],
        lambda row: [first_code(row[0]), row[2], row[3], row[4]],
    )
    compare(
        "eventid",
        [[vector["name"], vector["eventId"]] for vector in contract["eventId"]["vectors"]],
        lambda row: [first_code(row[0]), first_code(row[1])],
    )
    compare(
        "plainhash",
        [
            [vector["name"], vector_input_as_written(vector), vector["hash"]]
            for vector in contract["plainHash"]["vectors"]
        ],
        lambda row: [first_code(row[0]), first_code(row[1]), first_code(row[2])],
    )

    # Values the document states in its prose. Each is looked for in the one
    # marked block that is the place to state it. The same words anywhere else
    # in the document do not count, and neither does a longer number or word
    # that happens to contain the value.
    limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
    for kind in contract["requestKinds"]:
        # What a kind does when its row is created, and when it is retrieved.
        # Every kind has the first; only some have something to say on the second.
        compared.update({f"on create {kind['name']}", f"on retrieve {kind['name']}"})
        if f"on create {kind['name']}" not in blocks:
            problems.append(f"document: the block marked contract:on create {kind['name']} is missing")
    for marker, value, what in (
        *((marker, wording.format(limits.get(name)), what) for name, marker, wording, what in LIMITS_IN_PROSE),
        ("says plugin", f"`{(contract.get('plugin') or {}).get('assembly')}`", "the plug-in assembly"),
        ("says plugin", f"`{(contract.get('plugin') or {}).get('type')}`", "the plug-in type"),
        ("says plugin", f"Version={(contract.get('plugin') or {}).get('version')},", "the version of the plug-in assembly"),
        ("says plugin", f"PublicKeyToken={(contract.get('plugin') or {}).get('publicKeyToken')}", "the token of the plug-in assembly"),
        ("says own writes", f"`{contract['ownWrites']['sharedVariable']}`", "the marker of the plug-in's own writes"),
        ("says planted rows", f"`{contract['cleanup']['lockKey']}`", "the key of the lock row"),
        ("says event id", contract["eventId"]["namespace"], "the namespace of the event id"),
        ("says event id", contract["eventId"]["nameFormat"], "the name format of the event id"),
        ("says exception", contract["errors"]["exceptionFormat"].split("{")[0], "the prefix of exception messages"),
        ("says exception detail", f"`{contract['errors'].get('codePattern')}`", "the pattern that finds the code in an exception"),
        ("says keys", f"{longest_key(contract)} Zeichen", "the length of the longest key"),
        ("says option base", str(OPTION_BASE), "the base of the option values"),
        ("request settings.read", "ohne `templates`", "that the administration gets its settings without the templates"),
        ("says teams table", f"`{(delivery.get('teamsTable') or {}).get('logicalName')}`", "the table of the Teams solution"),
    ):
        compared.add(marker)
        body = "\n".join(blocks.get(marker, []))
        if re.search(f"(?<![{WORD}]){re.escape(value)}(?![{WORD}])", body) is None:
            problems.append(f"document, contract:{marker}: {what} ({value}) is not stated")

    # Last, when every marker the contract knows has been looked at.
    for marker in blocks:
        if marker not in compared:
            problems.append(f"document: contract:{marker} marks something the contract does not know")

    return problems


# --------------------------------------------------------------------------- #
# Tests
# --------------------------------------------------------------------------- #


class TheContractIsConsistent(unittest.TestCase):
    def test_the_json_agrees_with_itself(self) -> None:
        self.assertEqual(internal_problems(load_contract()), [])

    def test_every_addition_fits(self) -> None:
        self.assertEqual(addition_problems(load_file()), [])

    def test_the_document_names_what_the_json_names(self) -> None:
        self.assertEqual(document_problems(load_contract(), load_document()), [])

    def test_the_contract_points_at_its_document(self) -> None:
        self.assertEqual(ROOT / load_contract()["document"], ROOT / "docs" / "v2-data-contract.de.md")

    def test_an_image_of_the_largest_size_leaves_room_in_the_content_column(self) -> None:
        contract = load_contract()
        limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
        content = next(c for c in contract["columns"] if c["logicalName"] == "ayonto_content")
        self.assertEqual(0, limits["imageMaxBytes"] % 3, "a size that is no multiple of three is padded in base64")
        self.assertEqual(IMAGE_COLUMN_RESERVE, content["maxLength"] - limits["imageMaxBytes"] * 4 // 3)

    def test_length_and_rules_version_are_the_plain_text_cores(self) -> None:
        contract = load_contract()
        limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
        self.assertEqual(PLAIN_TEXT_MAX_LENGTH, limits["markdownMaxLength"])
        self.assertEqual(PLAIN_TEXT_RULES_VERSION, contract["plainText"]["rulesVersion"])
        self.assertEqual("markdownMaxLength", contract["plainText"]["maxLength"])
        # The limit is told to the control, which reads nothing beyond it.
        self.assertIn("limits", next(r for r in contract["requestKinds"] if r["name"] == "settings.read")["result"])

    def test_nothing_is_adopted_above_the_length_limit(self) -> None:
        contract = load_contract()
        orders = {r["name"]: r["order"] for r in contract["requestKinds"]}
        too_long = {
            name: [entry["test"] for entry in order if entry["rejection"] == "MARKDOWN_TOO_LONG"]
            for name, order in orders.items()
        }
        self.assertEqual(
            {"draft.save": ["lengthAllowed"], "draft.commit": ["plainLengthAllowed"]},
            {name: tests for name, tests in too_long.items() if tests},
        )
        commit = [entry["test"] for entry in orders["draft.commit"]]
        self.assertEqual(commit.index("L") + 1, commit.index("plainLengthAllowed"))

    def test_the_history_of_mentions_is_kept_by_default(self) -> None:
        contract = load_contract()
        retention = next(s for s in contract["settings"] if s["path"] == "mentions.retentionDays")
        self.assertEqual((0, 0), (retention["default"], retention["min"]))
        mention = next(kind for kind in contract["rowKinds"] if kind["name"] == "mention")
        self.assertEqual("retentionDays", mention["expiry"])
        swept = [
            prefix for phase in contract["cleanup"]["phases"] if phase["action"] != "requestAgain" for prefix in phase["keyPrefixes"]
        ]
        self.assertNotIn("m", swept)

    def test_what_a_user_stores_in_a_day_is_counted(self) -> None:
        contract = load_contract()
        usage = next(kind for kind in contract["rowKinds"] if kind["name"] == "usage")
        self.assertEqual(("system", ["u|{userId}|{day}"]), (usage["owner"], usage["keyFormats"]))
        self.assertEqual("usageRowTtlHours", usage["expiry"])
        self.assertEqual(
            COUNTED_REQUEST_KINDS,
            [r["name"] for r in contract["requestKinds"] if "LIMIT_DAILY_BYTES" in r["rejections"]],
        )

    def test_no_key_can_be_mistaken_for_one_of_another_row_kind(self) -> None:
        prefixes = [f.split("|", 1)[0] for kind in load_contract()["rowKinds"] for f in kind["keyFormats"]]
        self.assertEqual(len(prefixes), len(set(prefixes)))

    def test_the_first_milestone_delivers_what_was_decided(self) -> None:
        contract = load_contract()
        self.assertEqual(
            M1_REQUEST_KINDS, [r["name"] for r in contract["requestKinds"] if r["availableFrom"] == "M1"]
        )
        self.assertEqual(
            M1_STEPS, {(s["message"], s["stage"]) for s in contract["steps"] if s["availableFrom"] == "M1"}
        )
        self.assertTrue(all(step["mode"] == "synchronous" for step in contract["steps"] if step["availableFrom"] == "M1"))
        self.assertEqual([DELIVERY_STEP], [step for step in contract["steps"] if step["availableFrom"] != "M1"])
        self.assertEqual(
            M2_REQUEST_KINDS, [r["name"] for r in contract["requestKinds"] if r["availableFrom"] == "M2"]
        )

    def test_the_lists_of_the_first_milestone_are_what_2_0_was_built_against(self) -> None:
        """A control and a plug-in of 2.0 count through these. Whatever came later stands beside them."""
        written = load_file()
        kinds = {request["name"]: request for request in written["requestKinds"]}
        self.assertEqual([], addition_problems(written))
        self.assertEqual(written["steps"], as_of(written, "M1")["steps"])
        self.assertNotIn(DELIVERY_STEP["name"], [step["name"] for step in written["steps"]])
        self.assertNotIn("markdown", kinds["settings.read"]["result"])
        self.assertNotIn(
            "plain", [case["when"].get("state") for case in kinds["field.read"]["resultCases"]]
        )
        self.assertNotIn("mention.register", written["client"]["reactions"]["kinds"])
        # Nothing of a later milestone is lost on the way, and reading the file changes nothing in it.
        before = copy.deepcopy(written)
        self.assertEqual(as_of(written, "M2"), as_of(written))
        self.assertEqual(before, written)

    def test_what_a_reading_request_returns_is_never_stored(self) -> None:
        contract = load_contract()
        self.assertEqual(
            COMPUTED_REQUEST_KINDS, [r["name"] for r in contract["requestKinds"] if r["delivery"] == "computed"]
        )
        for request in contract["requestKinds"]:
            if request["delivery"] == "stored":
                self.assertEqual([], request["outputColumns"], request["name"])
        # The four columns that can carry content of a host record, or a hash
        # that would confirm a guess of it.
        self.assertEqual(
            ["ayonto_markdown", "ayonto_plainhash", "ayonto_data", "ayonto_content"],
            contract["requestRow"]["contentColumns"],
        )

    def test_every_way_to_a_valid_version_goes_through_the_one_rule(self) -> None:
        contract = load_contract()
        orders = {r["name"]: [entry["test"] for entry in r["order"]] for r in contract["requestKinds"]}
        rule = ["hashMatches", "adoptionRight", "versionCurrent"]
        self.assertEqual(rule, orders["draft.commit"][-3:])
        self.assertIn("adoptionRight", orders["draft.bind"])
        for name, tests in orders.items():
            if name not in ("draft.commit", "draft.bind"):
                self.assertFalse(set(rule) & set(tests), name)
        alternatives = {a["name"]: a for a in contract["adoption"]["alternatives"]}
        self.assertEqual(["S"], alternatives["a"]["checks"])
        self.assertEqual((["M", "K"], "modifiedon"), (alternatives["b"]["checks"], alternatives["b"]["savedWithinGraceOf"]))
        self.assertEqual((["N", "C"], "createdon"), (alternatives["c"]["checks"], alternatives["c"]["savedWithinGraceOf"]))
        self.assertEqual("no version of this text", {check["code"]: check["name"] for check in contract["checks"]}["K"])

    def test_a_commit_says_which_save_it_means(self) -> None:
        """Two checks of the request stand before the rule, and neither is part of it."""
        contract = load_contract()
        commit = next(r for r in contract["requestKinds"] if r["name"] == "draft.commit")
        tests = [(entry["test"], entry["rejection"]) for entry in commit["order"]]
        found = tests.index(("draftExists", "DRAFT_NOT_FOUND"))
        self.assertEqual(
            [("sequenceExpected", "DRAFT_OUTDATED"), ("baseVersionSame", "VERSION_CONFLICT"), ("hashMatches", "HASH_MISMATCH")],
            tests[found + 1:found + 4],
        )
        optional = {item["column"] for item in commit["input"] if item["need"] == "optional"}
        self.assertEqual({"ayonto_version", "ayonto_sequence"}, optional)
        self.assertEqual({"DRAFT_OUTDATED": ["sequence"]}, contract["requestRow"]["storedResult"]["rejectedWith"])

    def test_settings_are_saved_against_the_version_that_was_read(self) -> None:
        contract = load_contract()
        save = next(r for r in contract["requestKinds"] if r["name"] == "settings.save")
        self.assertEqual(("settingsVersionExpected", "VERSION_CONFLICT"), (save["order"][-1]["test"], save["order"][-1]["rejection"]))
        self.assertIn({"column": "ayonto_version", "need": "optional"}, save["input"])
        read = next(r for r in contract["requestKinds"] if r["name"] == "settings.read")
        self.assertIn("version", read["result"])

    def test_a_planted_row_is_never_taken_over(self) -> None:
        contract = load_contract()
        self.assertEqual({"owner": "SYSTEM", "createdBy": "SYSTEM"}, contract["serviceRows"]["genuine"])
        self.assertEqual("deleteAndCreate", contract["serviceRows"]["planted"]["whenWritten"])
        document = load_document()
        for words in ("nie übernommen", "weist sie nie zu", "`s|…`", "die Sperrzeile `x|cleanup`"):
            self.assertIn(words, document)

    def test_the_expected_conflict_has_a_code_of_its_own(self) -> None:
        """Two requests on one service row: the later one is told so, and tried again."""
        contract = load_contract()
        exceptions = [error["code"] for error in contract["errors"]["guard"]]
        self.assertIn("CONCURRENT_UPDATE", exceptions)
        self.assertIn("INTERNAL", exceptions)
        self.assertIn("CONCURRENT_UPDATE", contract["client"]["retryAfter"])
        self.assertIn("Die Sperrzeile des Aufräumens ist ausgenommen", load_document())

    def test_the_control_keeps_nothing_in_the_browser(self) -> None:
        contract = load_contract()
        self.assertEqual("memory", contract["client"]["storage"])
        self.assertIn("weder `sessionStorage` noch `localStorage`", load_document())
        self.assertNotIn("Sitzungsspeicher", load_document())

    def test_a_request_is_found_again_by_its_id(self) -> None:
        contract = load_contract()
        self.assertEqual(contract["table"]["primaryIdAttribute"], contract["requestRow"]["clientColumns"][0])
        request = next(kind for kind in contract["rowKinds"] if kind["name"] == "request")
        self.assertEqual(["r|{requestId}"], request["keyFormats"])

    def test_rights_are_checked_before_anything_is_read_or_counted(self) -> None:
        """A rejection must not tell what a caller without rights could not see."""
        contract = load_contract()
        rights = {check["code"] for check in contract["checks"]}
        for request in contract["requestKinds"]:
            tests = [entry["test"] for entry in request["order"] if entry["test"] != "available"]
            seen_other = False
            for test in tests:
                if test in ("E", "U", "L", "S", "A", "V"):
                    self.assertFalse(seen_other, f"{request['name']}: {test} is checked after a condition")
                elif test not in rights:
                    seen_other = True


class TheHashIsThePlainTextCores(unittest.TestCase):
    """The contract repeats the hash rules; the plain text core decides them."""

    def setUp(self) -> None:
        self.contract = load_contract()

    def test_the_check_values_are_written_in_ascii(self) -> None:
        # A combining character or a line end an editor changed unseen would
        # still hash, just to something that no longer tests what its name says.
        raw = CONTRACT_PATH.read_text(encoding="utf-8")
        # The top-level entry, which is the last thing in the file. Request
        # kinds name a result field the same way further up.
        block = raw[raw.rindex('"plainHash": {') :]
        self.assertIn('"vectors"', block)
        self.assertTrue(block.isascii(), "the plainHash block holds characters that are not ASCII")

    def test_the_check_values_cover_what_the_rules_are_about(self) -> None:
        names = {vector["name"] for vector in self.contract["plainHash"]["vectors"]}
        for needed in (
            "empty",
            "line-ends-crlf",
            "line-ends-cr",
            "line-ends-mixed",
            "umlauts-composed",
            "umlauts-decomposed",
            "combining-order",
            "hangul",
            "trailing-blanks",
            "lone-high-surrogate",
            "noncharacter-ffff",
        ):
            self.assertIn(needed, names)

    def test_the_unicode_form_is_not_changed(self) -> None:
        """Composed and decomposed are two texts. With NFC they would be one."""
        self.assertNotEqual(plain_hash("\u00f6"), plain_hash("o\u0308"))
        vectors = {vector["name"]: vector for vector in self.contract["plainHash"]["vectors"]}
        self.assertNotEqual(vectors["umlauts-composed"]["hash"], vectors["umlauts-decomposed"]["hash"])
        for name in ("umlauts-decomposed", "combining-order", "hangul"):
            self.assertEqual(vectors[name]["text"], vectors[name]["normalised"], name)

    def test_blanks_at_the_end_are_part_of_the_text(self) -> None:
        self.assertNotEqual(plain_hash("a"), plain_hash("a "))
        self.assertNotEqual(plain_hash("a"), plain_hash("a\n"))

    def test_the_check_values_are_the_shared_ones(self) -> None:
        """Every vector here is a case of the shared file, and every case there hashes the same."""
        self.assertEqual([], shared_hash_problems(self.contract))
        self.assertIn(f"`{self.contract['plainHash']['source']}`", load_document())

    def test_every_way_to_drift_from_the_shared_file_is_reported(self) -> None:
        shared = json.loads(SHARED_HASH_VECTORS.read_text(encoding="utf-8"))
        named = self.contract["plainHash"]["vectors"][1]["name"]

        def in_contract(change) -> tuple[dict, str]:
            broken = copy.deepcopy(self.contract)
            change(broken["plainHash"])
            return broken, json.dumps(shared)

        def in_shared(change) -> tuple[dict, str]:
            broken = copy.deepcopy(shared)
            change(broken, {case["name"]: case for case in broken["cases"]})
            return self.contract, json.dumps(broken)

        cases = {
            "another file in the right folder": (
                in_contract(lambda rules: rules.update(source="testvectors/plain-text-escape.json")),
                "names 'testvectors/plain-text-escape.json' as the source",
            ),
            "the right file without its folder": (
                in_contract(lambda rules: rules.update(source="plain-text-hash.json")),
                "names 'plain-text-hash.json' as the source",
            ),
            "no source at all": (in_contract(lambda rules: rules.pop("source")), "names None as the source"),
            "a vector the core does not know": (
                in_contract(lambda rules: rules["vectors"][1].update(name="made-up")),
                "made-up is no case of the shared file",
            ),
            "a case that left the shared file": (
                in_shared(lambda file, by_name: file["cases"].remove(by_name[named])),
                f"{named} is no case of the shared file",
            ),
            "another text": (
                in_shared(lambda file, by_name: by_name[named].update(text="other")),
                f"{named}: text is not that of the shared file",
            ),
            "another normalised text": (
                in_shared(lambda file, by_name: by_name[named].update(normalized="other")),
                f"{named}: normalised is not that of the shared file",
            ),
            "another hash": (
                in_shared(lambda file, by_name: by_name[named].update(sha256="0" * 64)),
                f"{named}: hash is not that of the shared file",
            ),
            "other code units": (
                in_shared(lambda file, by_name: by_name["lone-high-surrogate"].update(codeUnits=[97])),
                "lone-high-surrogate: codeUnits is not that of the shared file",
            ),
            "a rule of the core this contract does not have": (
                in_shared(lambda file, by_name: by_name["ascii"].update(normalized="other")),
                "ascii: the rules written here normalise it to something else",
            ),
            "a hash of the core these rules do not give": (
                in_shared(lambda file, by_name: by_name["ascii"].update(sha256="0" * 64)),
                "ascii: the rules written here hash it to something else",
            ),
            "a shared file without a case": (
                in_shared(lambda file, by_name: file.update(cases=[])),
                "holds no case",
            ),
            "a shared file that is no JSON": ((self.contract, "{"), "cannot be read"),
            "a shared file of another shape": ((self.contract, "[]"), "cannot be read"),
        }
        with tempfile.TemporaryDirectory() as folder:
            for what, ((contract, text), sentence) in cases.items():
                with self.subTest(what):
                    path = Path(folder) / "shared.json"
                    path.write_text(text, encoding="utf-8")
                    problems = shared_hash_problems(contract, path)
                    self.assertTrue(any(sentence in problem for problem in problems), problems)

            with self.subTest("the shared file is not there"):
                problems = shared_hash_problems(self.contract, Path(folder) / "missing.json")
                self.assertEqual(1, len(problems), problems)
                self.assertIn("cannot be read", problems[0])


class EveryKindOfMistakeIsReported(unittest.TestCase):
    """A check that has only ever seen a correct contract proves nothing."""

    def setUp(self) -> None:
        self.contract = load_contract()
        self.document = load_document()
        self.broken = copy.deepcopy(self.contract)

    def column(self, name: str) -> dict:
        return next(c for c in self.broken["columns"] if c["logicalName"] == name)

    def phase(self, name: str) -> dict:
        return next(p for p in self.broken["cleanup"]["phases"] if p["name"] == name)

    def request(self, name: str) -> dict:
        return next(r for r in self.broken["requestKinds"] if r["name"] == name)

    def assertReported(self, problems: list[str], *needles: str) -> None:
        self.assertTrue(problems, "the falsified contract was accepted")
        for needle in needles:
            self.assertTrue(any(needle in problem for problem in problems), f"{needle!r} not in {problems}")

    # The rules the first version of the contract came with: each of them gets a
    # contract that breaks it and has to hear its own sentence.

    def kind(self, name: str) -> dict:
        return next(k for k in self.broken["rowKinds"] if k["name"] == name)

    def limit_entry(self, name: str) -> dict:
        return next(entry for entry in self.broken["limits"] if entry["name"] == name)

    def setting(self, path: str) -> dict:
        return next(s for s in self.broken["settings"] if s["path"] == path)

    def setting_of_type(self, kind: str) -> dict:
        return next(s for s in self.broken["settings"] if s["type"] == kind)

    def slips(self, cases: dict) -> None:
        """Each case spoils a fresh contract in one place and names the sentence that has to come."""
        for needle, spoil in cases.items():
            with self.subTest(needle):
                self.broken = copy.deepcopy(self.contract)
                self.assertEqual(internal_problems(self.broken), [], "the contract is not sound to begin with")
                spoil()
                self.assertReported(internal_problems(self.broken), needle)

    def test_every_slip_in_a_column(self) -> None:
        text, number, memo = "ayonto_plainhash", "ayonto_version", "ayonto_markdown"
        self.assertEqual(
            [self.column(name)["type"] for name in (text, number, memo)], ["nvarchar", "int", "ntext"]
        )
        table = self.contract["table"]
        self.slips({
            f"column {text} is defined twice":
                lambda: self.broken["columns"].append(copy.deepcopy(self.column(text))),
            f"column {text}: logical name is not the lower-case schema name ayonto_PlainHashes":
                lambda: self.column(text).update(schemaName="ayonto_PlainHashes"),
            f"column {text}: schema name lacks the publisher prefix":
                lambda: self.column(text).update(schemaName="other_PlainHash"),
            f"column {text}: unknown type varchar":
                lambda: self.column(text).update(type="varchar"),
            f"column {text}: a text column needs a length between 1 and {MAX_TEXT}":
                lambda: self.column(text).update(maxLength=MAX_TEXT + 1),
            f"column {memo}: a multiline text column needs a length between 1 and {MAX_MEMO}":
                lambda: self.column(memo).update(maxLength=MAX_MEMO + 1),
            f"column {number}: only text columns have a length":
                lambda: self.column(number).update(maxLength=10),
            f"column {number}: a whole number needs minValue and maxValue":
                lambda: self.column(number).pop("maxValue"),
            "column ayonto_kind: choice ayonto_nothing is not defined":
                lambda: self.column("ayonto_kind").update(choice="ayonto_nothing"),
            f"column {number}: only choice columns name a choice":
                lambda: self.column(number).update(choice="ayonto_kind"),
            "the table needs exactly one primary key column named ayonto_otherid":
                lambda: self.broken["table"].update(primaryIdAttribute="ayonto_otherid"),
            "the primary name has to be a required text column":
                lambda: self.column(table["primaryNameAttribute"]).update(required=False),
            "table: logical name is not the lower-case schema name":
                lambda: self.broken["table"].update(schemaName=table["schemaName"] + "s"),
        })

    def test_a_table_with_two_primary_keys(self) -> None:
        self.column("ayonto_version")["type"] = "primarykey"
        self.assertReported(internal_problems(self.broken), "the table needs exactly one primary key column")

    def test_a_primary_name_that_is_no_text(self) -> None:
        self.column(self.contract["table"]["primaryNameAttribute"])["type"] = "ntext"
        self.assertReported(internal_problems(self.broken), "the primary name has to be a required text column")

    def test_every_slip_in_a_choice(self) -> None:
        choice = "ayonto_channelstatus"
        first = self.contract["choices"][choice][0]["name"]
        self.slips({
            "choice ayonto_spare is used by no column":
                lambda: self.broken["choices"].update(ayonto_spare=copy.deepcopy(self.broken["choices"][choice])),
            "the option value prefix of the publisher does not match the option values":
                lambda: self.broken["publisher"].update(
                    optionValuePrefix=self.contract["publisher"]["optionValuePrefix"] + 1
                ),
            f"choice {choice}: name {first} is used twice":
                lambda: self.broken["choices"][choice][1].update(name=first),
            f"choice {choice}: option {first} has no label":
                lambda: self.broken["choices"][choice][0].update(label=""),
        })

    def test_every_slip_in_a_key_or_a_row_kind(self) -> None:
        key = self.contract["keys"][0]["logicalName"]
        required = self.kind("draft")["required"][0]
        optional = self.kind("draft")["optional"][0]
        self.slips({
            f"key {key}: column ayonto_missing does not exist":
                lambda: self.broken["keys"][0].update(columns=["ayonto_missing"]),
            "the row kinds are not the options of ayonto_kind, in the same order":
                lambda: self.broken["rowKinds"].insert(0, self.broken["rowKinds"].pop(1)),
            "row kind draft: unknown owner nobody":
                lambda: self.kind("draft").update(owner="nobody"),
            "row kind draft: only request rows belong to the caller":
                lambda: self.kind("draft").update(owner="caller"),
            "row kind request: only request rows belong to the caller":
                lambda: self.kind("request").update(owner="system"),
            "row kind draft: column ayonto_missing does not exist":
                lambda: self.kind("draft")["optional"].append("ayonto_missing"),
            f"row kind draft: column {required} is both required and optional":
                lambda: self.kind("draft")["optional"].append(required),
            f"row kind draft: column {optional} is listed twice":
                lambda: self.kind("draft")["optional"].append(optional),
            "row kind usage: no key format":
                lambda: self.kind("usage").update(keyFormats=[]),
            "row kind draft: expiry someday is neither a limit nor a setting":
                lambda: self.kind("draft").update(expiry="someday"),
        })

    def test_every_slip_in_the_error_codes_and_the_roles(self) -> None:
        code = self.contract["errors"]["rejection"][0]["code"]
        guard = self.contract["errors"]["guard"][0]["code"]
        role = self.contract["roles"][0]
        grants = lambda: self.broken["roles"][0]["privileges"]  # noqa: E731 - read when the case runs
        self.slips({
            f"error code {code} is defined twice":
                lambda: self.broken["errors"]["rejection"].append(copy.deepcopy(self.broken["errors"]["rejection"][0])),
            f"error code {guard} is defined twice":
                lambda: self.broken["errors"]["rejection"][0].update(code=guard),
            "error code Not_Upper is not upper case with underscores":
                lambda: self.broken["errors"]["rejection"][0].update(code="Not_Upper"),
            f"error code {guard} does not fit ayonto_errorcode":
                lambda: self.column("ayonto_errorcode").update(maxLength=len(guard) - 1),
            f"two roles share the name {role['name']}":
                lambda: self.broken["roles"][1].update(name=role["name"]),
            f"two roles share the id {role['id']}":
                lambda: self.broken["roles"][1].update(id=role["id"]),
            f"two roles share the file {role['file']}":
                lambda: self.broken["roles"][1].update(file=role["file"]),
            f"role {role['name']}: {role['id'].upper()} is not a lower-case UUID":
                lambda: self.broken["roles"][0].update(id=role["id"].upper()),
            f"role {role['name']}: not-an-id is not a lower-case UUID":
                lambda: self.broken["roles"][0].update(id="not-an-id"),
            f"role {role['name']}: unknown privilege Fly":
                lambda: grants()[0].update(privilege="Fly"),
            f"role {role['name']}: unknown depth Galaxy":
                lambda: grants()[0].update(depth="Galaxy"),
            f"role {role['name']}: privilege {role['privileges'][0]['privilege']} is granted twice":
                lambda: grants().append(copy.deepcopy(grants()[0])),
        })

    def test_every_slip_in_the_limits_and_the_settings(self) -> None:
        first = self.contract["limits"][0]["name"]
        path = self.contract["settings"][0]["path"]
        switch, number, listed = (self.setting_of_type(kind)["path"] for kind in ("boolean", "integer", "array"))
        self.slips({
            f"limit {first} is defined twice":
                lambda: self.broken["limits"].append(copy.deepcopy(self.broken["limits"][0])),
            f"limit {first} is not a positive whole number":
                lambda: self.limit_entry(first).update(value=0),
            "limit keyMaxLength is not a positive whole number":
                lambda: self.limit_entry("keyMaxLength").update(value=True),
            "limit jsonMaxLength is not a positive whole number":
                lambda: self.limit_entry("jsonMaxLength").update(value=1.5),
            "limit keyMaxLength is 399, but the column holds 400":
                lambda: self.limit_entry("keyMaxLength").update(value=399),
            "limit jsonMaxLength does not match the length of ayonto_data":
                lambda: self.column("ayonto_data").update(maxLength=self.column("ayonto_data")["maxLength"] - 1),
            "limit jsonMaxLength does not match the length of ayonto_result":
                lambda: self.column("ayonto_result").update(maxLength=self.column("ayonto_result")["maxLength"] - 1),
            f"setting {path} is defined twice":
                lambda: self.broken["settings"].append(copy.deepcopy(self.broken["settings"][0])),
            f"setting {path}: unknown type float":
                lambda: self.setting(path).update(type="float"),
            f"setting {switch}: the default is not a boolean":
                lambda: self.setting(switch).update(default="yes"),
            f"setting {number}: the default is not between min and max":
                lambda: self.setting(number).update(default=self.setting(number)["max"] + 1),
            f"setting {listed}: the default is longer than max":
                lambda: self.setting(listed).update(default=["x"] * (self.setting(listed)["max"] + 1)),
            "setting images.maxBytes may exceed the limit imageMaxBytes":
                lambda: self.setting("images.maxBytes").update(max=self.setting("images.maxBytes")["max"] + 1),
            "setting images.allowedHosts and limit allowedHostsMaxEntries disagree":
                lambda: self.setting("images.allowedHosts").update(max=self.setting("images.allowedHosts")["max"] + 1),
            "setting templates and limit templatesMaxEntries disagree":
                lambda: self.limit_entry("templatesMaxEntries").update(value=self.limit_entry("templatesMaxEntries")["value"] + 1),
        })

    def test_every_slip_in_the_check_values(self) -> None:
        vector = self.contract["eventId"]["vectors"][0]
        name = self.contract["plainHash"]["vectors"][0]["name"]
        hashes = lambda: self.broken["plainHash"]["vectors"]  # noqa: E731 - read when the case runs
        self.slips({
            f"event id vector: the name {vector['name']}x is not built by the name format":
                lambda: self.broken["eventId"]["vectors"][0].update(name=vector["name"] + "x"),
            "the event id has no check values":
                lambda: self.broken["eventId"].update(vectors=[]),
            f"plain hash vector {name!r} is there twice":
                lambda: hashes().append(copy.deepcopy(hashes()[0])),
            "the plain hash has no check values":
                lambda: self.broken["plainHash"].update(vectors=[]),
        })

    def test_a_renamed_column(self) -> None:
        self.column("ayonto_plainhash").update(schemaName="ayonto_TextHash", logicalName="ayonto_texthash")
        self.assertReported(internal_problems(self.broken), "ayonto_plainhash does not exist")
        self.assertReported(document_problems(self.broken, self.document), "contract:columns", "ayonto_texthash")

    def test_a_column_with_another_length(self) -> None:
        self.column("ayonto_recordtable")["maxLength"] = 100
        self.assertEqual(internal_problems(self.broken), [])
        self.assertReported(document_problems(self.broken, self.document), "contract:columns", "ayonto_recordtable")

    def test_a_column_that_is_no_longer_required(self) -> None:
        self.column("ayonto_key")["required"] = False
        self.assertReported(internal_problems(self.broken), "ayonto_key is not required")
        self.assertReported(document_problems(self.broken, self.document), "contract:columns")

    def test_a_column_with_another_type(self) -> None:
        column = self.column("ayonto_episode")
        column["type"] = "nvarchar"
        column["maxLength"] = 10
        self.assertReported(document_problems(self.broken, self.document), "contract:columns", "ayonto_episode")

    def test_a_column_the_document_does_not_have(self) -> None:
        self.broken["columns"].append(
            {"schemaName": "ayonto_Extra", "logicalName": "ayonto_extra", "type": "bit", "required": False}
        )
        self.assertReported(document_problems(self.broken, self.document), "contract:columns", "ayonto_extra")

    def test_a_key_that_no_longer_fits(self) -> None:
        self.column("ayonto_key")["maxLength"] = 300
        self.assertReported(internal_problems(self.broken), "does not fit ayonto_key")

    def test_a_key_that_is_too_wide_for_an_index(self) -> None:
        self.column("ayonto_key")["maxLength"] = 500
        self.assertReported(internal_problems(self.broken), "more than the 900")

    def test_a_key_format_with_a_character_dataverse_rejects(self) -> None:
        self.broken["rowKinds"][0]["keyFormats"] = ["s/{table}/{field}"]
        self.assertReported(internal_problems(self.broken), "outside the key alphabet")

    def test_two_row_kinds_with_the_same_key_prefix(self) -> None:
        self.broken["rowKinds"][1]["keyFormats"] = ["s|{table}|{recordId}|{field}"]
        self.assertReported(internal_problems(self.broken), "start with s|")

    def test_an_option_with_another_value(self) -> None:
        self.broken["choices"]["ayonto_kind"][2]["value"] = 141440099
        self.assertReported(internal_problems(self.broken), "choice ayonto_kind")
        self.assertReported(document_problems(self.broken, self.document), "contract:choice ayonto_kind")

    def test_a_request_kind_that_is_gone(self) -> None:
        del self.broken["requestKinds"][2]
        self.assertReported(internal_problems(self.broken), "not the options of ayonto_requestkind")
        self.assertReported(document_problems(self.broken, self.document), "contract:requests", "draft.save")

    def test_a_request_kind_the_document_does_not_have(self) -> None:
        extra = copy.deepcopy(self.request("mention.list"))
        extra.update(name="mention.history", value=141440014)
        self.broken["requestKinds"].append(extra)
        self.broken["choices"]["ayonto_requestkind"].append(
            {"value": 141440014, "name": "mention.history", "label": "History", "description": ""}
        )
        self.assertEqual(internal_problems(self.broken), [])
        self.assertReported(document_problems(self.broken, self.document), "contract:request mention.history")

    def test_a_request_with_another_input(self) -> None:
        self.request("draft.save")["input"][-1]["need"] = "required"
        self.assertReported(document_problems(self.broken, self.document), "contract:request draft.save")

    def test_a_request_that_uses_a_column_request_rows_do_not_have(self) -> None:
        self.request("field.read")["input"].append({"column": "ayonto_episode", "need": "optional"})
        self.assertReported(internal_problems(self.broken), "not a column of request rows")

    def test_a_request_with_weaker_rights(self) -> None:
        request = self.request("draft.save")
        request["order"] = [entry for entry in request["order"] if entry["test"] != "S"]
        self.assertReported(internal_problems(self.broken), "draft.save: the rejections are not those of its checks")
        self.assertReported(document_problems(self.broken, self.document), "contract:order draft.save")

    def test_checks_in_another_order(self) -> None:
        order = self.request("draft.commit")["order"]
        order[-3], order[-2] = order[-2], order[-3]
        self.assertReported(internal_problems(self.broken), "draft.commit: the rejections are not those of its checks")
        self.assertReported(document_problems(self.broken, self.document), "contract:order draft.commit", "different order")

    def test_a_check_nobody_defined(self) -> None:
        self.request("field.read")["order"].append({"when": "always", "test": "X", "rejection": "HOST_NOT_READABLE"})
        self.assertReported(internal_problems(self.broken), "test X is neither a check nor a condition")

    def test_a_condition_nobody_uses(self) -> None:
        self.broken["conditions"].append({"name": "neverAsked", "description": ""})
        self.assertReported(internal_problems(self.broken), "condition neverAsked is used by no request kind")
        self.assertReported(document_problems(self.broken, self.document), "contract:conditions")

    def test_a_check_without_a_procedure(self) -> None:
        self.broken["checks"][2]["procedure"] = ""
        self.assertReported(internal_problems(self.broken), "check L names no procedure")

    def test_an_adoption_that_counts_for_ever(self) -> None:
        self.broken["adoption"]["alternatives"][2]["savedWithinGraceOf"] = None
        self.assertReported(internal_problems(self.broken), "adoption c: counts for ever")
        self.assertReported(document_problems(self.broken, self.document), "contract:adoption")

    def test_an_adoption_that_no_longer_needs_the_first_version(self) -> None:
        self.broken["adoption"]["alternatives"][2]["checks"] = ["C"]
        self.assertReported(internal_problems(self.broken), "check N is used by no request kind")
        self.assertReported(document_problems(self.broken, self.document), "contract:adoption")

    def test_a_limit_the_sentences_still_state_the_old_way(self) -> None:
        # Named here once more: an entry dropped from the list would otherwise
        # take its own test with it.
        self.assertEqual(
            [
                "adoptionGraceSeconds",
                "requestTtlMinutes",
                "cleanupScanRowsPerCall",
                "cleanupRowsPerCall",
                "cleanupIntervalMinutes",
                "cleanupDueHours",
                "cleanupCallsInARow",
                "staleVersionDays",
                "metadataCacheMinutes",
                "markdownMaxLength",
                "draftDataMaxLength",
                "dailyBytesPerUser",
                "imageMaxBytes",
                "callTimeoutSeconds",
                "cleanupCallGapSeconds",
                "cleanupOverdueDays",
                "cleanupOverdueDays",
                "adoptionCandidates",
                "settingsMaxLength",
                "retryLaterSeconds",
                "allowedHostMaxLength",
                "allowedHostsMaxEntries",
                "jsonMaxLength",
                "openRequestsPerUser",
                "unboundDraftsPerUser",
                "unboundImagesPerUser",
                "draftTtlHours",
                "unboundImageTtlHours",
                "usageRowTtlHours",
                "directoryMaxEntries",
                "keyMaxLength",
                "openMentionsSeen",
                "unlistedMentionHours",
                "unlistedMentionHours",
                "pendingDeliveryHours",
                "pendingDeliveryHours",
                "pendingDeliveryHours",
                "emailConfirmationHours",
                "sharesPerCall",
                "inAppTitleMaxLength",
                "inAppBodyMaxLength",
            ],
            [name for name, _, _, _ in LIMITS_IN_PROSE],
        )
        for name, _, wording, what in LIMITS_IN_PROSE:
            with self.subTest(name):
                broken = copy.deepcopy(self.contract)
                next(limit for limit in broken["limits"] if limit["name"] == name)["value"] = 987
                self.assertReported(
                    document_problems(broken, self.document), "contract:limits", f"{what} ({wording.format(987)})"
                )

    def limit(self, name: str) -> int:
        return next(limit["value"] for limit in self.contract["limits"] if limit["name"] == name)

    def test_a_value_that_is_only_stated_somewhere_else(self) -> None:
        # The grace of the adoption rule is named in several places. The table
        # of the rule is the one that states it; the others only repeat it.
        grace = self.limit("adoptionGraceSeconds")
        stated = f"spätestens {grace} s nach `modifiedon`"
        document = self.document.replace(stated, f"spätestens {grace + 1} s nach `modifiedon`")
        self.assertNotEqual(document, self.document)
        self.assertIn(f"{grace} s", document)
        self.assertReported(
            document_problems(self.contract, document), "contract:adoption", f"the grace of the adoption rule ({stated})"
        )

    def test_a_longer_number_or_word_does_not_state_a_value(self) -> None:
        length = self.limit("markdownMaxLength")
        timeout = self.limit("callTimeoutSeconds")
        for stated, written, what in (
            (f"{length} UTF-16-Einheiten", f"1{length} UTF-16-Einheiten", "contract:says length limit"),
            (f"höchstens {timeout} s", f"höchstens {timeout} sek", "contract:says call timeout"),
        ):
            with self.subTest(written):
                document = self.document.replace(stated, written)
                self.assertNotEqual(document, self.document)
                self.assertIn(stated, document)
                self.assertReported(document_problems(self.contract, document), what, f"({stated}) is not stated")

    def test_a_sentence_about_something_else_does_not_state_a_value(self) -> None:
        rows = self.limit("cleanupRowsPerCall")
        document = self.document.replace(
            f"löscht oder leert höchstens {rows}.", f"löscht oder leert höchstens {rows + 1}. Eine Liste hat höchstens {rows}."
        )
        self.assertNotEqual(document, self.document)
        self.assertReported(
            document_problems(self.contract, document), "contract:says cleanup quota", "how many rows one clean-up call removes"
        )

    def test_a_second_key_the_document_does_not_know(self) -> None:
        self.broken["keys"].append(
            {
                "schemaName": "ayonto_Text_AK_Name",
                "logicalName": "ayonto_text_ak_name",
                "displayName": "Text Row Name",
                "columns": ["ayonto_name"],
            }
        )
        self.assertReported(document_problems(self.broken, self.document), "contract:table", "ayonto_text_ak_name")

    def test_a_block_of_prose_that_lost_its_marker(self) -> None:
        document = self.document.replace("<!-- contract:says cleanup quota -->\n", "")
        self.assertNotEqual(document, self.document)
        self.assertReported(document_problems(self.contract, document), "contract:says cleanup quota", "is not stated")
        document = self.document.replace("<!-- contract:on create settings.save -->\n", "")
        self.assertReported(document_problems(self.contract, document), "contract:on create settings.save is missing")

    def test_another_name_for_the_plug_in(self) -> None:
        self.broken["plugin"]["assembly"] = "Ayonto.Mention.Guard"
        self.assertReported(document_problems(self.broken, self.document), "the plug-in assembly (`Ayonto.Mention.Guard`)")
        self.broken = copy.deepcopy(self.contract)
        self.broken["plugin"]["type"] = "Ayonto.Mention.Ingest.Guard"
        self.assertReported(document_problems(self.broken, self.document), "the plug-in type (`Ayonto.Mention.Ingest.Guard`)")

    def test_another_marker_for_own_writes(self) -> None:
        self.broken["ownWrites"]["sharedVariable"] = "ayonto_text.mine"
        self.assertReported(document_problems(self.broken, self.document), "the marker of the plug-in's own writes")

    def test_a_reading_request_that_keeps_its_result(self) -> None:
        self.request("field.read")["delivery"] = "stored"
        self.assertReported(internal_problems(self.broken), "field.read: a stored result has no output columns")
        self.assertReported(document_problems(self.broken, self.document), "contract:requests", "field.read")

    def test_an_input_that_stays_in_the_row(self) -> None:
        self.broken["requestRow"]["contentColumns"].remove("ayonto_markdown")
        self.assertReported(internal_problems(self.broken), "ayonto_markdown can hold content and is not emptied")
        self.assertReported(document_problems(self.broken, self.document), "contract:requestrow content")

    def test_a_request_row_the_control_cannot_find_again(self) -> None:
        self.broken["requestRow"]["clientColumns"].remove("ayonto_textid")
        self.assertReported(internal_problems(self.broken), "the control does not set the primary key")
        self.assertReported(document_problems(self.broken, self.document), "contract:requestrow client")

    def test_an_input_every_request_row_has_anyway(self) -> None:
        self.request("draft.save")["input"].append({"column": "ayonto_expireson", "need": "optional"})
        self.assertReported(internal_problems(self.broken), "ayonto_expireson is no input")

    def test_a_kind_that_moved_to_a_later_milestone(self) -> None:
        self.request("draft.bind")["availableFrom"] = "M2"
        self.assertReported(internal_problems(self.broken), "draft.bind: a kind that comes later starts by answering")
        self.assertReported(document_problems(self.broken, self.document), "contract:requests", "draft.bind")

    def test_a_later_kind_that_answers_already(self) -> None:
        request = self.request("mention.list")
        request["order"] = request["order"][1:]
        self.assertReported(internal_problems(self.broken), "mention.list: a kind that comes later starts by answering")

    def test_a_step_that_is_gone(self) -> None:
        self.broken["steps"] = [step for step in self.broken["steps"] if step["message"] != "Restore"]
        self.assertReported(internal_problems(self.broken), "the first milestone lacks the step on Restore in stage 10")
        self.assertReported(document_problems(self.broken, self.document), "contract:steps", "restoreBlock")

    def test_a_step_in_another_stage(self) -> None:
        next(step for step in self.broken["steps"] if step["name"] == "guard")["stage"] = 20
        self.assertReported(internal_problems(self.broken), "two steps are registered on Create in stage 20")
        self.assertReported(document_problems(self.broken, self.document), "contract:steps")

    def test_a_step_on_another_table(self) -> None:
        self.broken["steps"][0]["table"] = "ayonto_mention"
        self.assertReported(internal_problems(self.broken), "step guard: is registered on ayonto_mention")

    def test_a_step_on_every_query(self) -> None:
        self.broken["steps"].append(
            {"name": "list", "message": "RetrieveMultiple", "stage": 40, "mode": "synchronous", "table": "ayonto_text", "availableFrom": "M1"}
        )
        self.assertReported(internal_problems(self.broken), "step list: unknown message RetrieveMultiple")

    def test_a_result_step_before_the_operation(self) -> None:
        next(step for step in self.broken["steps"] if step["name"] == "result")["stage"] = 20
        self.assertReported(internal_problems(self.broken), "a step on Retrieve can only change the answer after")

    def test_a_clean_up_that_misses_a_kind_of_draft(self) -> None:
        self.phase("draft")["keyPrefixes"] = ["d"]
        self.assertReported(internal_problems(self.broken), "nothing sweeps the keys dn|")
        self.assertReported(document_problems(self.broken, self.document), "contract:cleanup phases")

    def test_a_clean_up_of_keys_nobody_has(self) -> None:
        self.broken["cleanup"]["phases"][0]["keyPrefixes"] = ["q"]
        self.assertReported(internal_problems(self.broken), "no row kind has keys that start with q|")

    def test_a_clean_up_that_deletes_valid_versions(self) -> None:
        self.phase("stale")["action"] = "delete"
        self.assertReported(document_problems(self.broken, self.document), "contract:cleanup phases")

    def test_a_lock_row_that_is_no_row(self) -> None:
        self.broken["cleanup"]["lockKey"] = "x|sweep"
        self.assertReported(internal_problems(self.broken), "the lock key x|sweep is no key of the maintenance row")
        self.assertReported(document_problems(self.broken, self.document), "the key of the lock row")

    def test_every_slip_in_what_the_review_of_the_plug_in_settled(self) -> None:
        """The points the plug-in package brought back: each rule, spoilt once in the JSON, and once in the document."""

        def alternative(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["adoption"]["alternatives"] if entry["name"] == name)

        def step(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["steps"] if entry["name"] == name)

        tolerated = "what the platform may have filled in is"
        marked = "own writes: the steps that mark them are"
        uncached = "result step: the kinds it asks for without the cache are"
        kept = "never of the field for good, and the Markdown of the session stays"
        for words, slip in (
            # Without K a creator who may not write replaces the version of somebody who may.
            ("adoption b: replaces a version of the very text of the record", lambda c: alternative(c, "b")["checks"].remove("K")),
            ("adoption c: replaces a version of the very text of the record", lambda c: alternative(c, "c")["checks"].remove("N")),
            ("check K is used by no request kind", lambda c: alternative(c, "b")["checks"].remove("K")),
            # One value of one column, and false is not 0.
            (tolerated, lambda c: c["requestRow"].pop("toleratedDefaults")),
            (tolerated, lambda c: c["requestRow"].update(toleratedDefaults=[])),
            (tolerated, lambda c: c["requestRow"]["toleratedDefaults"][0].update(value=0)),
            (tolerated, lambda c: c["requestRow"]["toleratedDefaults"].append({"column": "ayonto_notified", "value": False})),
            ("ayonto_episodeopen is let through with the default", lambda c: c["requestRow"]["toleratedDefaults"][0].update(value=True)),
            ("ayonto_size is let through with the default", lambda c: c["requestRow"]["toleratedDefaults"].append({"column": "ayonto_size", "value": False})),
            ("ayonto_sequence is let through as a default, though a request can set it",
             lambda c: c["requestRow"]["toleratedDefaults"].append({"column": "ayonto_sequence", "value": False})),
            (marked, lambda c: c["ownWrites"].pop("markedIn")),
            (marked, lambda c: c["ownWrites"].update(markedIn=["processing"])),
            ("own writes: writeProtection is no step on Create", lambda c: c["ownWrites"]["markedIn"].append("writeProtection")),
            (uncached, lambda c: c["resultStep"].pop("uncachedSupportCheck")),
            (uncached, lambda c: c["resultStep"].update(uncachedSupportCheck=[])),
            ("result step: draft.commit has no result that is worked out at retrieval", lambda c: c["resultStep"]["uncachedSupportCheck"].append("draft.commit")),
            ("result step: mention.list asks without the cache at retrieval, but not when it is created",
             lambda c: c["resultStep"]["uncachedSupportCheck"].append("mention.list")),
            ("the steps the package does not carry yet are", lambda c: step(c, "restoreBlock").pop("packaged")),
            ("the steps the package does not carry yet are", lambda c: step(c, "result").update(packaged=False)),
            ("step guard: packaged is only written where it is false", lambda c: step(c, "guard").update(packaged=True)),
            (kept, lambda c: c["client"]["reactions"]["markdownOfSession"].pop("sendAgainWith")),
            (kept, lambda c: c["client"]["reactions"]["markdownOfSession"]["sendAgainWith"].remove("fieldLeft")),
        ):
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)
        for marker, slip in (
            ("contract:steps", lambda c: step(c, "restoreBlock").pop("packaged")),
            ("contract:steps", lambda c: step(c, "guard").update(packaged=False)),
            ("contract:requestrow tolerated", lambda c: c["requestRow"]["toleratedDefaults"][0].update(value=True)),
            ("contract:requestrow tolerated", lambda c: c["requestRow"]["toleratedDefaults"][0].update(column="ayonto_size")),
            ("contract:ownwrites", lambda c: c["ownWrites"].update(markedIn=["processing"])),
            ("contract:resultstep uncached", lambda c: c["resultStep"].update(uncachedSupportCheck=[])),
            ("contract:adoption", lambda c: alternative(c, "b")["checks"].remove("K")),
            ("contract:checks", lambda c: c["checks"].remove(next(check for check in c["checks"] if check["code"] == "K"))),
            ("contract:reactions", lambda c: c["client"]["reactions"]["markdownOfSession"]["sendAgainWith"].remove("formSaved")),
            ("contract:reactions reread", lambda c: c["client"]["reactions"]["afterReread"]["remembered"]["what"].remove("markdownAsRead")),
            ("contract:says cleanup due", lambda c: next(l for l in c["limits"] if l["name"] == "cleanupDueHours").update(value=48)),
            ("contract:says cleanup due", lambda c: next(l for l in c["limits"] if l["name"] == "cleanupOverdueDays").update(value=8)),
        ):
            with self.subTest(marker):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(document_problems(broken, self.document), marker)

    def test_own_writes_without_a_marker(self) -> None:
        self.broken["ownWrites"]["sharedVariable"] = ""
        self.assertReported(internal_problems(self.broken), "own writes")

    def test_a_request_with_another_result(self) -> None:
        self.request("field.read")["result"].remove("storedHash")
        self.assertReported(document_problems(self.broken, self.document), "contract:request field.read", "storedHash")

    def test_a_rejection_nobody_defined(self) -> None:
        self.request("image.read")["rejections"].append("IMAGE_GONE")
        self.assertReported(internal_problems(self.broken), "IMAGE_GONE is not defined")
        self.assertReported(document_problems(self.broken, self.document), "contract:rejections image.read")

    def test_an_error_code_nobody_uses(self) -> None:
        self.broken["errors"]["rejection"].append({"code": "NEVER_USED", "description": ""})
        self.assertReported(internal_problems(self.broken), "NEVER_USED is used by no request kind")
        self.assertReported(document_problems(self.broken, self.document), "contract:errors rejection")

    def test_a_role_that_may_read_more(self) -> None:
        self.broken["roles"][0]["privileges"][1]["depth"] = "Global"
        self.assertReported(document_problems(self.broken, self.document), "contract:roles")

    def test_a_limit_with_another_value(self) -> None:
        next(limit for limit in self.broken["limits"] if limit["name"] == "openRequestsPerUser")["value"] = 5000
        self.assertReported(document_problems(self.broken, self.document), "contract:limits", "openRequestsPerUser")

    def test_an_image_limit_the_column_cannot_hold(self) -> None:
        next(limit for limit in self.broken["limits"] if limit["name"] == "imageMaxBytes")["value"] = 1000000
        self.assertReported(internal_problems(self.broken), "does not fit ayonto_content")

    def test_a_hash_that_normalises_the_unicode_form_again(self) -> None:
        self.broken["plainHash"]["normalisation"].append("unicode-nfc")
        self.assertReported(internal_problems(self.broken), "other steps than the plain text core's")
        self.broken = copy.deepcopy(self.contract)
        vectors = {vector["name"]: vector for vector in self.broken["plainHash"]["vectors"]}
        vectors["umlauts-decomposed"]["hash"] = vectors["umlauts-composed"]["hash"]
        self.assertReported(internal_problems(self.broken), "'umlauts-decomposed': the hash is wrong")

    def test_every_slip_in_length_exhaustion_and_history(self) -> None:
        """One broken contract per rule that came with the length limit, the daily amount and the history."""

        def limit(contract: dict, name: str) -> dict:
            return next(item for item in contract["limits"] if item["name"] == name)

        def kind(contract: dict, name: str) -> dict:
            return next(item for item in contract["rowKinds"] if item["name"] == name)

        def order(contract: dict, name: str) -> list:
            return next(r for r in contract["requestKinds"] if r["name"] == name)["order"]

        def without(contract: dict, name: str, test: str) -> None:
            order(contract, name)[:] = [entry for entry in order(contract, name) if entry["test"] != test]

        def optional(contract: dict, name: str, column: str) -> None:
            kind(contract, name)["required"].remove(column)
            kind(contract, name)["optional"].append(column)

        def setting(contract: dict, path: str) -> dict:
            return next(item for item in contract["settings"] if item["path"] == path)

        slips = {
            "the plain text rules do not name markdownMaxLength": lambda c: c["plainText"].update(maxLength="jsonMaxLength"),
            "limit markdownMaxLength is more than ayonto_markdown holds": lambda c: limit(c, "markdownMaxLength").update(
                value=2000000
            ),
            "the plain text rules have no version": lambda c: c["plainText"].update(rulesVersion=0),
            "draft.commit: adopts without asking first": lambda c: without(c, "draft.commit", "plainLengthAllowed"),
            "draft.save: takes Markdown without checking its length": lambda c: without(c, "draft.save", "lengthAllowed"),
            "limit draftDataMaxLength is more than ayonto_data holds": lambda c: limit(c, "draftDataMaxLength").update(
                value=2000000
            ),
            "a full directory has 52016 characters and does not fit draftDataMaxLength": lambda c: limit(
                c, "draftDataMaxLength"
            ).update(value=50000),
            "an image of imageMaxBytes leaves only 0 characters": lambda c: limit(c, "imageMaxBytes").update(value=786432),
            "nothing counts what a user stores in a day": lambda c: c["limits"].remove(limit(c, "dailyBytesPerUser")),
            "row kind usage: ayonto_size is not required": lambda c: optional(c, "usage", "ayonto_size"),
            "row kind usage: the key does not name the user and the day": lambda c: kind(c, "usage").update(
                keyFormats=["u|{userId}"]
            ),
            "row kind usage: key format u|{userId}|{week} has the unknown part week": lambda c: kind(c, "usage").update(
                keyFormats=["u|{userId}|{week}"]
            ),
            "the daily amount is counted for ['image.upload']": lambda c: without(c, "draft.save", "dailyBytesWithinLimit"),
            "draft.save: the daily amount is not the last thing checked": lambda c: order(c, "draft.save").insert(
                0, order(c, "draft.save").pop()
            ),
            "row kind draft: without ayonto_size": lambda c: optional(c, "draft", "ayonto_size"),
            "row kind settings: nobody records who saved them": lambda c: optional(c, "settings", "ayonto_actoruserid"),
            "setting mentions.retentionDays: finished mentions have to be kept": lambda c: setting(
                c, "mentions.retentionDays"
            ).update(default=90),
            "nothing sweeps the keys u|{userId}|{day}": lambda c: c["cleanup"].update(
                phases=[phase for phase in c["cleanup"]["phases"] if phase["name"] != "usage"]
            ),
        }
        for words, slip in slips.items():
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_a_setting_with_another_default(self) -> None:
        next(s for s in self.broken["settings"] if s["path"] == "mentions.cooldownMinutes")["default"] = 5
        self.assertReported(document_problems(self.broken, self.document), "contract:settings", "mentions.cooldownMinutes")

    def test_another_namespace_for_the_event_id(self) -> None:
        self.broken["eventId"]["namespace"] = "00000000-0000-4000-8000-000000000000"
        self.assertReported(internal_problems(self.broken), "event id vector")
        self.assertReported(document_problems(self.broken, self.document), "the namespace of the event id")

    def test_a_check_value_that_is_wrong(self) -> None:
        self.broken["plainHash"]["vectors"][1]["hash"] = "0" * 64
        self.assertReported(internal_problems(self.broken), "the hash is wrong")
        self.assertReported(document_problems(self.broken, self.document), "contract:plainhash")

    def test_a_hash_that_drops_the_end_of_the_text_again(self) -> None:
        self.broken["plainHash"]["normalisation"].append("strip-trailing-space-tab-lf")
        self.assertReported(internal_problems(self.broken), "other steps than the plain text core's")

    def test_a_check_value_whose_normalised_text_is_wrong(self) -> None:
        vector = next(v for v in self.broken["plainHash"]["vectors"] if v["name"] == "trailing-blanks")
        vector["normalised"] = vector["normalised"].rstrip()
        self.assertReported(internal_problems(self.broken), "'trailing-blanks': the normalised text is wrong")

    def test_a_check_value_with_two_inputs(self) -> None:
        self.broken["plainHash"]["vectors"][0]["codeUnits"] = [97]
        self.assertReported(internal_problems(self.broken), "needs either a text or code units")

    def test_a_document_that_lost_a_column(self) -> None:
        lines = [line for line in self.document.splitlines() if not line.startswith("| `ayonto_expireson` | Datum")]
        self.assertReported(document_problems(self.contract, "\n".join(lines)), "contract:columns", "ayonto_expireson")

    def test_a_document_that_lost_a_table(self) -> None:
        text = self.document.replace("<!-- contract:roles -->", "")
        self.assertReported(document_problems(self.contract, text), "contract:roles is missing")

    def test_every_slip_in_the_protocol_part(self) -> None:
        """One broken contract per rule of the protocol part, each with the words it has to draw."""

        def request(contract: dict, name: str) -> dict:
            return next(r for r in contract["requestKinds"] if r["name"] == name)

        def twice(items: list, index: int = 0, **changes) -> None:
            items.append({**copy.deepcopy(items[index]), **changes})

        def order(contract: dict, name: str) -> list:
            return request(contract, name)["order"]

        slips = {
            "check E is defined twice": lambda c: twice(c["checks"]),
            "condition available is defined twice": lambda c: twice(c["conditions"]),
            "E is both a check and a condition": lambda c: c["conditions"].append({"name": "E", "description": ""}),
            "field.read: column ayonto_nothing does not exist": lambda c: request(c, "field.read")["input"].append(
                {"column": "ayonto_nothing", "need": "optional"}
            ),
            "field.read: input column ayonto_recordtable is listed twice": lambda c: twice(request(c, "field.read")["input"]),
            "field.read: unknown need maybe for ayonto_recordtable": lambda c: request(c, "field.read")["input"][0].update(
                need="maybe"
            ),
            "draft.save: oneOf has to offer exactly": lambda c: next(
                item for item in request(c, "draft.save")["input"] if item["column"] == "ayonto_sourcefield"
            ).update(need="oneOf"),
            "field.read: unknown milestone M4": lambda c: request(c, "field.read").update(availableFrom="M4"),
            "field.read: unknown delivery later": lambda c: request(c, "field.read").update(delivery="later"),
            "field.read: unknown condition sometimes for a check": lambda c: order(c, "field.read")[0].update(when="sometimes"),
            "field.read: rejection NOPE is not defined": lambda c: order(c, "field.read")[0].update(rejection="NOPE"),
            "field.read: test E is made twice": lambda c: twice(order(c, "field.read")),
            "draft.save: a request for a saved or an unsaved record needs a check for each": lambda c: request(
                c, "draft.save"
            ).update(order=[entry for entry in order(c, "draft.save") if entry["when"] != "draftId"]),
            "field.read: checks by record or draft need both columns as oneOf input": lambda c: order(c, "field.read")[
                2
            ].update(when="recordId"),
            "settings.save: the admin flag and the check V disagree": lambda c: request(c, "settings.save").update(admin=False),
            "field.read: result field Plain_Hash is not camelCase": lambda c: request(c, "field.read")["result"].append(
                "Plain_Hash"
            ),
            "field.read: result field state is listed twice": lambda c: request(c, "field.read")["result"].append("state"),
            "adoption: the grace someSeconds is no limit": lambda c: c["adoption"].update(grace="someSeconds"),
            "adoption: alternative a is there twice": lambda c: twice(c["adoption"]["alternatives"]),
            "adoption b: check Q is not defined": lambda c: c["adoption"]["alternatives"][1].update(checks=["Q"]),
            "adoption b: unknown time reference overriddencreatedon": lambda c: c["adoption"]["alternatives"][1].update(
                savedWithinGraceOf="overriddencreatedon"
            ),
            "request row: ayonto_nothing in pluginColumns does not exist": lambda c: c["requestRow"]["pluginColumns"].append(
                "ayonto_nothing"
            ),
            "request row: ayonto_sharestatus in pluginColumns is not a column of request rows": lambda c: c["requestRow"][
                "pluginColumns"
            ].append("ayonto_sharestatus"),
            "request row: ayonto_markdown is listed twice in contentColumns": lambda c: c["requestRow"][
                "contentColumns"
            ].append("ayonto_markdown"),
            "request row: ayonto_kind is set by the control and by the plug-in": lambda c: c["requestRow"][
                "pluginColumns"
            ].append("ayonto_kind"),
            "request row: ayonto_result is emptied, though every request row needs it": lambda c: c["requestRow"][
                "contentColumns"
            ].append("ayonto_result"),
            "request row: the owner column of a user-owned table is ownerid": lambda c: c["requestRow"].update(
                ownerColumn="createdby"
            ),
            "step guard is defined twice": lambda c: twice(c["steps"], message="Update", stage=20),
            "step guard: unknown stage 30": lambda c: c["steps"][0].update(stage=30),
            "step guard: unknown mode batch": lambda c: c["steps"][0].update(mode="batch"),
            "step guard: unknown milestone M0": lambda c: c["steps"][0].update(availableFrom="M0"),
            "plugin: the assembly is Ayonto.Mention.Text": lambda c: c["plugin"].update(assembly="Ayonto.Mention.Text"),
            "plugin: the assembly is None": lambda c: c.pop("plugin"),
            "plugin: the type is Ayonto.Mention.Ingest.Guard": lambda c: c["plugin"].update(type="Ayonto.Mention.Ingest.Guard"),
            "plugin: the assembly has the version 1.0.0.1": lambda c: c["plugin"].update(version="1.0.0.1"),
            "plugin: the public key token is None": lambda c: c["plugin"].pop("publicKeyToken"),
            "plugin: a Dataverse plug-in is built for .NET Framework 4.8": lambda c: c["plugin"].update(
                targetFramework="net8.0"
            ),
            "plugin: the assembly has to be signed": lambda c: c["plugin"].update(signed=False),
            "clean-up phase usage is defined twice": lambda c: twice(c["cleanup"]["phases"]),
            "clean-up phase usage: unknown action archive": lambda c: c["cleanup"]["phases"][0].update(action="archive"),
            "clean-up phase usage: unknown milestone M9": lambda c: c["cleanup"]["phases"][0].update(availableFrom="M9"),
            "clean-up: keys that start with d| are swept by two phases": lambda c: c["cleanup"]["phases"][1].update(
                keyPrefixes=["f", "d"]
            ),
        }
        self.assertEqual("state", self.request("field.read")["result"][0])
        self.assertEqual(("guard", "a", "usage", "stale"), (
            self.contract["steps"][0]["name"],
            self.contract["adoption"]["alternatives"][0]["name"],
            self.contract["cleanup"]["phases"][0]["name"],
            self.contract["cleanup"]["phases"][1]["name"],
        ))
        for words, slip in slips.items():
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_every_slip_in_what_the_review_settled(self) -> None:
        """One broken contract per rule that came with the review of the protocol."""

        def request(contract: dict, name: str) -> dict:
            return next(r for r in contract["requestKinds"] if r["name"] == name)

        def cases(contract: dict, name: str = "field.read") -> list:
            return request(contract, name)["resultCases"]

        def limit(contract: dict, name: str, value) -> None:
            next(entry for entry in contract["limits"] if entry["name"] == name)["value"] = value

        slips = {
            "case state=oversize names version, which is no result field": lambda c: (
                request(c, "field.read")["result"].remove("version"),
                [case["fields"].remove("version") for case in cases(c)[:2] + cases(c)[3:5]],
                cases(c)[5]["fields"].append("version"),
            ),
            "case state=none cannot be told from its result, state is not among its fields": lambda c: cases(c)[4][
                "fields"
            ].remove("state"),
            "case state=none sets ayonto_content, which is no output column": lambda c: cases(c)[4]["outputColumns"].append(
                "ayonto_content"
            ),
            "result field settings is in no case": lambda c: cases(c, "settings.read")[1]["fields"].remove("settings"),
            "is there twice": lambda c: cases(c).append(copy.deepcopy(cases(c)[5])),
            "the cases cover exactly the states": lambda c: cases(c).pop(),
            "Markdown goes out with a version that is current": lambda c: cases(c)[2]["outputColumns"].append("ayonto_markdown"),
            "a row is only the plug-in's if SYSTEM owns it and SYSTEM created it": lambda c: c["serviceRows"]["genuine"].pop(
                "createdBy"
            ),
            "never adopted": lambda c: c["serviceRows"]["planted"].update(whenWritten="assign"),
            "the server assigns their ids": lambda c: c["serviceRows"].update(idAssignedBy="plugin"),
            "result step: it works a result out only if all of": lambda c: c["resultStep"]["answersIf"].remove("notExpired"),
            "a rejection at retrieval carries the status, the code and an empty result": lambda c: c["resultStep"][
                "onRejection"
            ].update(result="fields"),
            "a reading request stores no result": lambda c: c["requestRow"]["storedResult"].update(computed="fields"),
            "a rejection stores nothing": lambda c: c["requestRow"]["storedResult"].update(rejected="detail"),
            "HOST_NOT_READABLE keeps something in the row": lambda c: c["requestRow"]["storedResult"]["rejectedWith"].update(
                HOST_NOT_READABLE=["sequence"]
            ),
            "the field Stored_Sequence kept with DRAFT_OUTDATED is not camelCase": lambda c: c["requestRow"]["storedResult"][
                "rejectedWith"
            ].update(DRAFT_OUTDATED=["Stored_Sequence"]),
            "every time the plug-in writes or compares is its own UTC time": lambda c: c["clock"].update(source="database"),
            "the tolerated skew has to be shorter than the grace": lambda c: c["clock"].update(toleratedSkewSeconds=120),
            "never in the storage of the browser": lambda c: c["client"].update(storage="session"),
            "and after nothing else": lambda c: c["client"]["retryAfter"].append("PROTOCOL_FIELDS"),
            "client: DRAFT_OUTDATED is a rejection": lambda c: c["client"]["retryAfter"].append("DRAFT_OUTDATED"),
            "are never tried again": lambda c: c["client"].update(neverRetried=[]),
            "means not available, never not enabled": lambda c: c["client"].update(incompleteResult="disabled"),
            "created at most twice": lambda c: limit(c, "createAttempts", 3),
            "has to be shorter than the lifetime of a request row": lambda c: limit(c, "callTimeoutSeconds", 600),
            "uncached check: draft.discard is no request kind": lambda c: c["uncachedSupportCheck"].append("draft.discard"),
            "the kinds that ask without the cache are": lambda c: c["uncachedSupportCheck"].remove("draft.commit"),
            "the pattern does not find INTERNAL": lambda c: c["errors"].update(codePattern="^AYONTO_TEXT\\|([A-Z_]+)\\|"),
            "the detail of an exception is the description of its code": lambda c: c["errors"].update(detail="message"),
            "condition sequenceExpected is used by no request kind": lambda c: request(c, "draft.commit").update(
                order=[entry for entry in request(c, "draft.commit")["order"] if entry["test"] != "sequenceExpected"],
                rejections=[code for code in request(c, "draft.commit")["rejections"] if code != "DRAFT_OUTDATED"],
            ),
        }
        self.assertEqual(
            ["current", "stale", "stale", "plain", "none", "oversize"],
            [case["when"]["state"] for case in cases(self.contract)],
        )
        for words, slip in slips.items():
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_every_slip_in_the_clean_up_the_searches_and_the_guard_s_order(self) -> None:
        """One broken contract per rule that came with the second part of the review."""

        def limit(contract: dict, name: str, value) -> None:
            next(entry for entry in contract["limits"] if entry["name"] == name)["value"] = value

        def phase(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["cleanup"]["phases"] if entry["name"] == name)

        def search(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["searches"] if entry["name"] == name)

        def check(contract: dict, code: str) -> dict:
            return next(entry for entry in contract["checks"] if entry["code"] == code)

        slips = {
            # The lock comes second: a write to a row that is not there fails.
            "clean-up: one call goes through": lambda c: c["cleanup"].update(
                protocol=["lock", "readState", "work", "writeState"]
            ),
            "clean-up: the state in the lock row has the fields": lambda c: c["cleanup"]["state"].pop(),
            "clean-up state cursors: unknown type list": lambda c: c["cleanup"]["state"][2].update(type="list"),
            "clean-up state runOpen: a time may be missing, nothing else may": lambda c: c["cleanup"]["state"][1].update(
                nullable=True
            ),
            "everybody is told lastRunOn and due, the administration also overdue": lambda c: c["cleanup"][
                "reported"
            ].update(all=["lastRunOn", "due", "overdue"], admin=[]),
            "so that none starves the others": lambda c: c["cleanup"].update(quota="inOrder"),
            "clean-up phase usage: it does not say when it acts": lambda c: phase(c, "usage").update(when=[]),
            "clean-up phase draft: unknown reason old": lambda c: phase(c, "draft")["when"].append("old"),
            "clean-up phase request: planted rows go where service rows live": lambda c: phase(c, "request")["when"].append(
                "planted"
            ),
            "clean-up phase draft: planted rows go where service rows live": lambda c: phase(c, "draft")["when"].remove(
                "planted"
            ),
            "clean-up phase request: it deletes, so it deletes what is dead": lambda c: phase(c, "request").update(
                when=["noExpiryAndOld"]
            ),
            # A column that was protected later is marked stale by nobody any more.
            "clean-up phase stale: a version is emptied at once when its column is no longer supported": lambda c: phase(
                c, "stale"
            )["when"].remove("columnNotSupported"),
            "the gap between two calls has to be shorter than the interval between two runs": lambda c: limit(
                c, "cleanupCallGapSeconds", 3600
            ),
            "a run is overdue later than it is due": lambda c: limit(c, "cleanupOverdueDays", 1),
            "one call has to be able to remove a row in every phase": lambda c: limit(c, "cleanupRowsPerCall", 3),
            "request row: requestsPerUser is no limit": lambda c: c["requestRow"]["limit"].update(name="requestsPerUser"),
            "too many open requests end the request as an exception": lambda c: c["requestRow"]["limit"].update(
                code="LIMIT_DRAFTS"
            ),
            # One call with many rows: the guard does not see the rows of its own call.
            "counted by the guard and once more by the processing": lambda c: c["requestRow"]["limit"].update(
                countedIn=["guard"]
            ),
            "what counts are the rows the caller owns that are not expired": lambda c: c["requestRow"]["limit"].update(
                counted="ownedByCaller"
            ),
            "errors: the guard looks in this order": lambda c: c["errors"]["guardOrder"].reverse(),
            "HOST_NOT_READABLE is in the guard's order, but is no code of an exception": lambda c: c["errors"][
                "guardOrder"
            ].append("HOST_NOT_READABLE"),
            "searches: the searches without the whole key are": lambda c: c["searches"].pop(0),
            # The key of a draft for an unsaved record has the user in front, or counting them is a scan.
            "search unboundDraftsOfCaller: no key begins with dn|{userId}|": lambda c: next(
                kind for kind in c["rowKinds"] if kind["name"] == "draft"
            ).update(keyFormats=["d|{table}|{recordId}|{field}|{userId}", "dn|{table}|{draftId}|{field}|{userId}"]),
            # Which rows a call takes when there are more than it handles is not up to the database.
            "search openMentionsOfField: its order is keyAscending": lambda c: search(c, "openMentionsOfField").update(order="none"),
            "search grantedShares: its order is keyAscending": lambda c: search(c, "grantedShares").update(order="none"),
            "search unboundDraftsOfCaller: its order is none": lambda c: search(c, "unboundDraftsOfCaller").update(order="keyAscending"),
            "search draftsOfField: it has to leave planted rows out in the query itself": lambda c: search(c, "draftsOfField")[
                "filters"
            ].remove("genuine"),
            "search openRequestsOfCaller: a search by owner has no beginning of a key": lambda c: search(
                c, "openRequestsOfCaller"
            ).update(prefix="r|"),
            "search draftsOfField: unknown access path scan": lambda c: search(c, "draftsOfField").update(path="scan"),
            "search unboundDraftsOfCaller: a dead row is no hit": lambda c: search(c, "unboundDraftsOfCaller")[
                "filters"
            ].remove("notExpired"),
            "search draftsOfField: all is neither a limit nor a number of rows": lambda c: search(c, "draftsOfField").update(
                most="all"
            ),
            "search unboundDraftsOfCreator: it looks at 2 rows at most": lambda c: search(c, "unboundDraftsOfCreator").update(
                most=200
            ),
            "search draftsOfField: draft.discard is neither a request kind nor a step": lambda c: search(
                c, "draftsOfField"
            ).update(usedBy=["draft.discard"]),
            "field states: the first of": lambda c: c["fieldStateRank"].insert(0, c["fieldStateRank"].pop(2)),
            "the rank and the cases of field.read name different states": lambda c: c["fieldStateRank"].pop(0),
            "check E: only a settings row that is the plug-in's own enables a column": lambda c: check(c, "E").update(
                description="A settings row for the host table and column exists and has enabled set to true."
            ),
            "checks U and L: a host table has to have modifiedby": lambda c: check(c, "U").update(
                description=check(c, "U")["description"].replace("modifiedby", "the one who saved")
            ),
            "the settings have to fit into a result": lambda c: limit(c, "settingsMaxLength", 2000000),
            "the late adoption has to look at one draft at least": lambda c: limit(c, "adoptionCandidates", 0),
        }
        for words, slip in slips.items():
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_a_planted_row_does_not_count_and_a_dead_one_neither(self) -> None:
        """What the review asked of the searches, said once more from the contract's side."""
        searches = {entry["name"]: entry for entry in self.contract["searches"]}
        for name in ("draftsOfField", "unboundDraftsOfCreator", "unboundDraftsOfCaller"):
            self.assertEqual("keyPrefix", searches[name]["path"], name)
            self.assertIn("genuine", searches[name]["filters"], name)
        draft_keys = next(kind for kind in self.contract["rowKinds"] if kind["name"] == "draft")["keyFormats"]
        self.assertIn("dn|{userId}|{table}|{draftId}|{field}", draft_keys)
        self.assertEqual(["guard", "processing"], searches["openRequestsOfCaller"]["usedBy"])

    def test_a_document_that_states_the_clean_up_the_searches_or_the_order_another_way(self) -> None:
        for marker, old, new, words in (
            ("cleanup protocol", "| 2 | Sperren | `lock` |", "| 2 | Sperren | `write` |", "contract:cleanup protocol"),
            ("cleanup state", "| `runOpen` | Ja/Nein | nein |", "| `runOpen` | Ja/Nein | ja |", "contract:cleanup state"),
            ("cleanup reported", "| `admin` | `overdue` |", "| `admin` | `due` |", "contract:cleanup reported"),
            (
                "cleanup phases",
                "| `columnNotSupported`, `staleTooLong`, `planted` |",
                "| `staleTooLong`, `planted` |",
                "contract:cleanup phases",
            ),
            ("guardorder", "| `PROTOCOL_OWNER` |\n| 7 |", "| `PROTOCOL_KIND` |\n| 7 |", "contract:guardorder"),
            (
                "requestrow limit",
                "| `countedIn` | `guard`, `processing` |",
                "| `countedIn` | `guard` |",
                "contract:requestrow limit",
            ),
            (
                "searches",
                "| `genuine`, `notExpired` | `none` | `unboundDraftsPerUser` |",
                "| `notExpired` | `none` | `unboundDraftsPerUser` |",
                "contract:searches",
            ),
            (
                "fieldstaterank",
                "| `emptyFieldState` | `none` |",
                "| `emptyFieldState` | `stale` |",
                "contract:fieldstaterank",
            ),
        ):
            with self.subTest(marker):
                self.assertEqual(1, self.document.count(old), old)
                self.assertReported(document_problems(self.contract, self.document.replace(old, new)), words)
        self.assertReported(
            document_problems(self.contract, self.document.replace("ohne `templates`", "mit `templates`")),
            "that the administration gets its settings without the templates",
        )

    def test_a_document_that_states_what_the_review_settled_another_way(self) -> None:
        for marker, old, new, words in (
            ("servicerows", "`deleteAndCreate`", "`assign`", "contract:servicerows"),
            ("resultstep", "| `notExpired` | Sie ist nicht tot", "| `alive` | Sie ist nicht tot", "contract:resultstep"),
            ("client", "`transport`, `INTERNAL`, `CONCURRENT_UPDATE`, `unknown`", "`transport`, `unknown`", "contract:client"),
            ("clock", "| `toleratedSkewSeconds` | `5` |", "| `toleratedSkewSeconds` | `50` |", "contract:clock"),
            ("requestrow result", "| `computed` | `empty` |", "| `computed` | `fields` |", "contract:requestrow result"),
            ("cases field.read", "| `state` = `oversize` | `state` |", "| `state` = `oversize` | `state`, `storedHash` |", "contract:cases field.read"),
            ("uncached", "`field.read`, `draft.commit`, `draft.bind`, `settings.save`, `cleanup.run`", "`field.read`", "contract:uncached"),
        ):
            with self.subTest(marker):
                self.assertEqual(1, self.document.count(old), old)
                self.assertReported(document_problems(self.contract, self.document.replace(old, new)), words)
        pattern = self.contract["errors"]["codePattern"]
        self.assertReported(
            document_problems(self.contract, self.document.replace(pattern, "AYONTO_TEXT")),
            "the pattern that finds the code in an exception",
        )
        self.assertReported(
            document_problems(self.contract, self.document.replace("höchstens 30 s", "höchstens 60 s")),
            "how long the control waits for one call",
        )

    def test_every_slip_in_what_the_third_rework_settled(self) -> None:
        """One broken contract per rule the third rework added, each with the words it has to draw."""

        def request(contract: dict, name: str) -> dict:
            return next(r for r in contract["requestKinds"] if r["name"] == name)

        def limit(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["limits"] if entry["name"] == name)

        def reactions(contract: dict) -> dict:
            return contract["client"]["reactions"]

        def named(items: list, name: str, key: str = "name") -> dict:
            return next(entry for entry in items if entry[key] == name)

        def format_of(contract: dict) -> dict:
            return contract["fakes"]["scenarioFormat"]

        slips = {
            # Switching a column off has to work for a column that is no longer supported.
            "settings.save: U of settings.save is the one check that hangs on what is saved": lambda c: named(
                request(c, "settings.save")["order"], "U", "test"
            ).update(when="always"),
            "field.read: U of settings.save is the one check that hangs on what is saved": lambda c: named(
                request(c, "field.read")["order"], "U", "test"
            ).update(when="enabled"),
            "failed is said of one request, never of the field for good": lambda c: reactions(c).update(failedMeans="field"),
            "a request that failed may have worked all the same": lambda c: reactions(c).update(effectAfterFailed="none"),
            "the control stops sending after": lambda c: reactions(c)["pageOff"].append("LIMIT_REQUESTS"),
            # A commit that timed out may have worked: sending it again would be a second commit.
            "what follows a failed request is": lambda c: named(reactions(c)["afterFailed"], "draft.commit", "request").update(
                reaction="retry"
            ),
            "every request kind delivered so far says what follows when it failed": lambda c: reactions(c)["afterFailed"].pop(),
            "the classes of codes are": lambda c: named(reactions(c)["classes"], "noDraft")["codes"].pop(),
            "INTERNAL is in two classes": lambda c: named(reactions(c)["classes"], "later")["codes"].append("INTERNAL"),
            "NOPE in class fieldOff is no code of this contract": lambda c: named(reactions(c)["classes"], "fieldOff")[
                "codes"
            ].append("NOPE"),
            "what is tried once more is what the retry rule names": lambda c: named(reactions(c)["classes"], "retryOnce")[
                "codes"
            ].pop(),
            "how long the class later waits is a limit in seconds": lambda c: reactions(c).update(laterAfter="cleanupDueHours"),
            "a code no class names keeps the state and shows a hint": lambda c: reactions(c).update(default="retry"),
            "the override for field.read names the unknown class soon": lambda c: named(
                reactions(c)["overrides"], "field.read", "request"
            )["classes"].append("soon"),
            "after settings.read every code turns the field off": lambda c: named(
                reactions(c)["overrides"], "settings.read", "request"
            ).update(reaction="nothing"),
            "field.read has no state to keep": lambda c: named(reactions(c)["overrides"], "field.read", "request")[
                "classes"
            ].remove("later"),
            # cleanup.run is never tried again, whatever the code.
            "after cleanup.run nothing follows any code": lambda c: named(reactions(c)["overrides"], "cleanup.run", "request")[
                "classes"
            ].remove("retryOnce"),
            "are the kinds that react in their own way": lambda c: reactions(c)["overrides"].append(
                {"request": "draft.save", "classes": ["later"], "reaction": "nothing"}
            ),
            # The clean-up must not hang on a column being enabled.
            "a sequence of clean-up calls follows": lambda c: c["client"]["cleanupSequence"].update(needsEnabledColumn="true"),
            "the control does not look at overdue before M3": lambda c: c["client"].update(overdue="shown"),
            # A clean-up whose first call fails every time has no run to count from.
            "clean-up: overdue follows": lambda c: c["cleanup"]["overdue"].update(withoutFinishedRun="never"),
            "overdue counts from a time the lock row keeps": lambda c: c["cleanup"]["overdue"].update(since="lastStartedOn"),
            "are written locking, and no other row is": lambda c: c["serviceRows"]["writtenLocking"].append("settings"),
            "the usage row is touched only by a request that stores more": lambda c: c["serviceRows"].update(
                usageWrittenWhen="always"
            ),
            "service rows: every request writes in the order": lambda c: c["serviceRows"]["writeOrder"].reverse(),
            "the order of writes names every row kind once": lambda c: c["serviceRows"]["writeOrder"].pop(),
            "what is written locking is written first": lambda c: c["serviceRows"]["writtenLocking"].reverse(),
            "several rows of one kind are written in ascending order": lambda c: c["serviceRows"].update(withinKind="any"),
            "the phases stand in the order of writes": lambda c: c["cleanup"]["phases"].reverse(),
            "adoption: the rule is the precondition": lambda c: c["adoption"].update(precondition="lengthAllowed"),
            "draft.commit checks the precondition and the conditions of the rule": lambda c: c["adoption"][
                "conditions"
            ].reverse(),
            "plain text: a length is counted as": lambda c: c["plainText"]["lengthCounted"].update(unit="characters"),
            "trim is no step of the hash rules": lambda c: c["plainText"]["lengthCounted"]["after"].append("trim"),
            "limit markdownMaxLength: it has to say how its length is counted": lambda c: limit(c, "markdownMaxLength").update(
                description="Longest Markdown of a field."
            ),
            "condition plainLengthAllowed: it has to say how its length is counted": lambda c: named(
                c["conditions"], "plainLengthAllowed"
            ).update(description="The plain text is not too long."),
            "image reference: it is": lambda c: c["imageReference"].update(scheme="image:"),
            # Upper case would make two references out of one image.
            "the pattern takes the scheme and an id as long as its column": lambda c: c["imageReference"].update(
                pattern="^ayonto-image:[0-9a-fA-F]{64}$"
            ),
            "images in the platform's table: they are": lambda c: c["imageReference"]["richTextFile"].update(maxBytes=737280),
            "images in the platform's table: the pattern takes": lambda c: c["imageReference"]["richTextFile"].update(
                pattern="^ayonto-image:[0-9a-fA-F-]{36}$"
            ),
            "images in the platform's table: the switch is no setting": lambda c: c["imageReference"]["richTextFile"].update(
                switch="images.on"
            ),
            "images in the platform's table: settings/images.size is said to be unused": lambda c: c["imageReference"][
                "richTextFile"
            ]["notUsed"].append("settings/images.size"),
            "images in the platform's table: not used is": lambda c: c["imageReference"]["richTextFile"]["notUsed"].remove(
                "requestKinds/image.upload"
            ),
            "without a settings row it delivers every field": lambda c: request(c, "settings.read")[
                "withoutSettingsRow"
            ].update(version="1"),
            "setting enabled: it has no default": lambda c: c["settings"][0].update(default=None),
            "has to fit into ayonto_result with the image hosts in it twice": lambda c: limit(
                c, "allowedHostMaxLength"
            ).update(value=2000),
            "the scenarios both fakes run are": lambda c: c["fakes"].update(scenarios="scenarios.json"),
            "the points and who copies them are": lambda c: c["fakes"]["points"][0].update(webApi="yes"),
            "the points are numbered from 1 without a gap": lambda c: c["fakes"]["points"][3].update(point=9),
            "no fake copies searches in full": lambda c: named(c["fakes"]["points"], "searches").update(
                organizationService="no"
            ),
            "a scenario has the form": lambda c: format_of(c)["scenario"].remove("before"),
            "the outcome ok is neither a status of a request row": lambda c: format_of(c)["outcomes"].append("ok"),
        }
        self.assertEqual("enabled", self.contract["settings"][0]["path"])
        for words, slip in slips.items():
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_a_document_that_states_the_third_rework_another_way(self) -> None:
        for marker, old, new in (
            ("reactions", "| `markdownOfSession.rule` | `kept` |", "| `markdownOfSession.rule` | `dropped` |"),
            ("reactions failed", "| `draft.commit` | `rereadOnce` |", "| `draft.commit` | `retryOnce` |"),
            ("reactions classes", "| `noDraft` | `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED` |", "| `noDraft` | `HOST_NOT_WRITABLE` |"),
            ("reactions overrides", "| `field.read` | `later`, `default` |", "| `field.read` | `later` |"),
            ("adoption rule", "| 2 | `adoptionRight` |", "| 2 | `versionCurrent` |"),
            ("fakes", "| `selectHonoured` | nein | ja |", "| `selectHonoured` | ja | ja |"),
            ("scenario format", "| `outcomes` | `done`, `rejected`, `exception`, `failed`, `notSent` |", "| `outcomes` | `done`, `rejected` |"),
            ("cleanup overdue", "| `withoutSettingsRow` | `false` |", "| `withoutSettingsRow` | `true` |"),
            ("settingsread norow", "| `version` | `0` | Der Zähler ohne Zeile.", "| `version` | `1` | Der Zähler ohne Zeile."),
            ("plaintext counted", "| `unit` | `utf16CodeUnits` |", "| `unit` | `characters` |"),
            ("imagereference", "| `idColumn` | `ayonto_contenthash` |", "| `idColumn` | `ayonto_key` |"),
            ("imagereference richtextfile", "| `deletedOnUninstall` | `false` |", "| `deletedOnUninstall` | `true` |"),
            ("imagereference richtextfile", "| `maxBytes` | `10485760` |", "| `maxBytes` | `737280` |"),
            ("servicerows", "| `usageWrittenWhen` | `growth` |", "| `usageWrittenWhen` | `always` |"),
            ("client", "| `overdue` | `notEvaluatedBeforeM3` |", "| `overdue` | `shown` |"),
            ("order settings.save", "| 2 | mit `enabled: true` | `U` Spalte", "| 2 | immer | `U` Spalte"),
        ):
            with self.subTest(marker):
                self.assertEqual(1, self.document.count(old), old)
                self.assertReported(document_problems(self.contract, self.document.replace(old, new)), f"contract:{marker}")

    def test_every_slip_in_what_the_fourth_rework_settled(self) -> None:
        """One broken contract per rule the fourth rework added, each with the words it has to draw."""

        def request(contract: dict, name: str) -> dict:
            return next(r for r in contract["requestKinds"] if r["name"] == name)

        def limit_entry(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["limits"] if entry["name"] == name)

        def reactions(contract: dict) -> dict:
            return contract["client"]["reactions"]

        def reread(contract: dict) -> dict:
            return contract["client"]["reactions"]["afterReread"]

        def named(items: list, name: str, key: str = "name") -> dict:
            return next(entry for entry in items if entry[key] == name)

        def format_of(contract: dict) -> dict:
            return contract["fakes"]["scenarioFormat"]

        def writes(contract: dict) -> dict:
            return contract["requestRow"]["rejectionWrites"]

        def swap_commit_lines(contract: dict) -> None:
            lines = reread(contract)["draft.commit"]
            lines[3], lines[4] = lines[4], lines[3]

        slips = {
            "and the Markdown of the session stays": lambda c: reactions(c)["markdownOfSession"].pop("replacedOnlyBy"),
            "reactions: the control sends [": lambda c: reactions(c)["kinds"].remove("cleanup.run"),
            "to the administration in M1": lambda c: reactions(c)["notSentInM1"].clear(),
            "in M2 the control leaves": lambda c: reactions(c).pop("notSentInM2"),
            "are together the kinds delivered so far": lambda c: reactions(c)["notSentInM2"].remove("shares.revoke"),
            "how long a switched-off page or field stays off": lambda c: reactions(c)["lasts"].update(fieldOff="untilPageReload"),
            # One timeout of settings.read must not switch every field of every form off.
            "the control stops sending after": lambda c: reactions(c)["pageOff"].insert(0, "settingsReadUnavailable"),
            "what follows a failed request is": lambda c: named(reactions(c)["afterFailed"], "settings.read", "request").update(
                reaction="pageOff"
            ),
            "a code turns the page off exactly when pageOff names it": lambda c: named(reactions(c)["classes"], "pageOff")[
                "codes"
            ].reverse(),
            "the override for settings.save is for a kind the control does not send": lambda c: reactions(c)["overrides"].append(
                {"request": "settings.save", "classes": ["later"], "reaction": "nothing"}
            ),
            "after settings.read every code turns the field off": lambda c: named(
                reactions(c)["overrides"], "settings.read", "request"
            ).update(reaction="pageOff"),
            "afterReread has lines for every kind that is followed by a reread": lambda c: reread(c).pop("draft.bind"),
            # The line that keeps a formatting change alive whose commit failed without effect.
            "after the reread that follows draft.commit the lines are": lambda c: named(reread(c)["draft.commit"], "notAdopted").update(
                then="saveWithNextChange"
            ),
            "after the reread that follows draft.bind the lines are": lambda c: reread(c)["draft.bind"].pop(2),
            "the outcome ownAdopted stands twice": lambda c: reread(c)["draft.commit"][1].update(name="ownAdopted"),
            "takes whatever is left, without a condition": lambda c: reread(c)["draft.bind"][-1].update(when=["current"]),
            "notAdopted can never apply": swap_commit_lines,
            "is replaced by foreignVersion alone (draft.commit)": lambda c: reread(c)["draft.commit"][-1].update(markdown="replaced"),
            "the reread and the request that is sent once more follow": lambda c: reread(c).update(rereadFailed="plainTextUntilReload"),
            "soon, which still applies after a reread, is no class": lambda c: reread(c)["classesThatApply"].append("soon"),
            "settings.read: the parts of its result are": lambda c: request(c, "settings.read")["resultParts"]["limits"].pop(),
            "extras is a part of the result that is no field of it": lambda c: request(c, "settings.read")["resultParts"].update(
                extras="stored"
            ),
            "the limit nope it delivers is no limit": lambda c: request(c, "settings.read")["resultParts"]["limits"].append("nope"),
            "mentions.nope, which it delivers, is no setting": lambda c: request(c, "settings.read")["resultParts"][
                "mentions"
            ].append("nope"),
            "its part cleanup is what the clean-up reports": lambda c: c["cleanup"]["reported"].update(all=[]),
            "what a rejection has written besides its own row is": lambda c: writes(c).update(otherwise="everything"),
            "NOPE, which is said to have written, is no rejection": lambda c: writes(c)["exceptions"].update(
                NOPE={"row": "usage", "columns": ["ayonto_savedon"]}
            ),
            "can only have written a row that is written locking": lambda c: writes(c)["exceptions"]["LIMIT_DAILY_BYTES"].update(
                row="draft"
            ),
            "is said to write ayonto_markdown, which a usage row does not have": lambda c: writes(c)["exceptions"][
                "LIMIT_DAILY_BYTES"
            ]["columns"].append("ayonto_markdown"),
            "one draft or one image alone stays below the daily amount": lambda c: limit_entry(c, "dailyBytesPerUser").update(
                value=151072
            ),
            "client.extra: a truth value or a number is written as such": lambda c: c["client"].update(extra="false"),
            "fakes.points[0].point: a truth value or a number is written as such": lambda c: c["fakes"]["points"][0].update(point="1"),
            "the outcome ok is neither a status of a request row nor exception, failed or notSent": lambda c: format_of(c)[
                "outcomes"
            ].append("ok"),
            "the fault keyIndexInactive ends in PROTOCOL_WRITE": lambda c: format_of(c)["faults"].update(
                keyIndexInactive="PROTOCOL_WRITE"
            ),
            "ayonto_markdown, which a scenario may set, is no column": lambda c: format_of(c)["requestMayOverride"].append(
                "ayonto_markdown"
            ),
            "the messages the exception codes are raised on are": lambda c: named(
                c["errors"]["guard"], "PROTOCOL_WRITE", "code"
            ).update(raisedOn=["Create"]),
            "a request ends on the codes of the guard's order": lambda c: named(c["errors"]["guard"], "PROTOCOL_DELETE", "code")[
                "raisedOn"
            ].append("Create"),
            "INTERNAL is raised on Merge, which no step is registered on": lambda c: named(c["errors"]["guard"], "INTERNAL", "code")[
                "raisedOn"
            ].append("Merge"),
        }
        for words, slip in slips.items():
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_every_slip_in_what_follows_a_reread(self) -> None:
        """Part K: whose version it is, what the user typed since, when a request is sent once more."""
        rules = "the reread and the request that is sent once more follow"

        def reactions(contract: dict) -> dict:
            return contract["client"]["reactions"]

        def reread(contract: dict) -> dict:
            return reactions(contract)["afterReread"]

        def line(contract: dict, name: str, request: str = "draft.commit") -> dict:
            return next(entry for entry in reread(contract)[request] if entry["name"] == name)

        def request(contract: dict, name: str) -> dict:
            return next(entry for entry in contract["requestKinds"] if entry["name"] == name)

        for words, slip in (
            # The session's own Markdown counts as adopted, whoever wrote the version, and so does an earlier one of its own.
            ("after the reread that follows draft.commit the lines are", lambda c: line(c, "ownAdopted")["when"].append("actorIsCaller")),
            ("after the reread that follows draft.commit the lines are", lambda c: reread(c)["draft.commit"].pop(1)),
            ("after the reread that follows draft.bind the lines are", lambda c: reread(c)["draft.bind"].pop(1)),
            ("after the reread that follows draft.commit the lines are", lambda c: line(c, "ownEarlierAdopted").update(then="continue")),
            ("after the reread that follows draft.commit the lines are", lambda c: line(c, "ownAdopted").update(hint="changedByOther")),
            (rules, lambda c: reread(c).pop("remembered")),
            (rules, lambda c: reread(c)["remembered"]["what"].remove("markdownAsRead")),
            (rules, lambda c: reread(c)["remembered"]["what"].remove("everyDraftSent")),
            (rules, lambda c: reread(c)["remembered"].update(since="formLoad")),
            (rules, lambda c: reread(c)["remembered"].update(whose="commitOrBindFailed")),
            (rules, lambda c: reread(c)["remembered"]["until"].remove("formReload")),
            (rules, lambda c: reread(c).update(sessionMarkdown="asTypedLast")),
            # The first line that applies decides.
            (rules, lambda c: reread(c).update(decides="anyLineThatApplies")),
            # What the user typed is never lost, and nothing is replaced where nobody can tell what it was.
            (rules, lambda c: reread(c).pop("userText")),
            (rules, lambda c: reread(c)["userText"].update(ifPlainTextDiffers="dropped")),
            (rules, lambda c: reread(c)["userText"].pop("ifPlainTextUnknown")),
            ("without a plain text of the session nothing is replaced", lambda c: reread(c)["userText"]["ifPlainTextUnknown"].update(markdown="replaced")),
            ("without a plain text of the session nothing is replaced", lambda c: reread(c)["userText"]["ifPlainTextUnknown"].update(hint="changedByOther")),
            # The version that was read is the base; where none is named, the base stays, and the numbers go on.
            (rules, lambda c: reread(c)["base"].update(ifNamed="unchanged")),
            (rules, lambda c: reread(c)["base"].update(otherwise="none")),
            (rules, lambda c: reread(c).update(sequence="startsAtOne")),
            # A text that has become too long is a line of its own.
            ("after the reread that follows draft.commit the lines are", lambda c: reread(c)["draft.commit"].remove(line(c, "oversize"))),
            ("gives way to plain text exactly where the text is too long (draft.commit, oversize)", lambda c: line(c, "oversize").update(markdown="kept")),
            ("gives way to plain text exactly where the text is too long (draft.bind, bound)", lambda c: line(c, "bound", "draft.bind").update(markdown="plainText")),
            ("and markdownOfSession names them all", lambda c: reactions(c)["markdownOfSession"]["asPlainTextBy"].remove("MARKDOWN_TOO_LONG")),
            ("and markdownOfSession names them all", lambda c: reactions(c)["markdownOfSession"]["asPlainTextBy"].remove("oversize")),
            # A second request only after a first one that failed, once, and never after a rejection.
            (rules, lambda c: reread(c)["onceMore"].update(onlyAfter="rejected")),
            (rules, lambda c: reread(c)["onceMore"].update(times=2)),
            ("the second request follows one of the two ways the first can end", lambda c: reread(c)["onceMore"].update(onlyAfter="notSent")),
            ("the second request follows one of the two ways the first can end", lambda c: c["fakes"]["scenarioFormat"]["sessionFirst"].remove("rejected")),
            ("after a rejection no second request follows", lambda c: reread(c)["onceMore"]["afterRejection"].update(then="sendOnceMore")),
            ("after a rejection no second request follows", lambda c: reread(c)["onceMore"]["afterRejection"].update(hint="none")),
            ("follows draft.commit exactly one line sends the request once more", lambda c: line(c, "noOwnDraft").update(then="sendOnceMore")),
            ("follows draft.bind exactly one line sends the request once more", lambda c: line(c, "notBound", "draft.bind").update(then="saveWithNextChange")),
            # What would hold after draft.save, whose list of rejections has no code that asks for a reread.
            (rules, lambda c: reread(c)["afterDraftSave"].update(onceMore=True)),
            ("follows draft.save is one of the tables of afterReread", lambda c: reread(c)["afterDraftSave"].update(lines="draft.save")),
            ("draft.save rejects with no code of the class rereadOnce", lambda c: request(c, "draft.save")["rejections"].append("HASH_MISMATCH")),
            # A row nobody worked on is no request that failed.
            ("a plug-in that is not active turns the page off after a reread", lambda c: reread(c).update(pluginInactive="keepAndHint")),
            ("a plug-in that is not active turns the page off after a reread", lambda c: reread(c)["classesThatApply"].remove("pageOff")),
            ("besides its lines, afterReread has the rules", lambda c: reread(c).update(onceAgain="always")),
        ):
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertNotEqual(self.contract, broken)
                self.assertReported(internal_problems(broken), words)

    def test_what_the_control_stores_on_load(self) -> None:
        """J8b: the block of its own under `client`, and each rule that holds it."""
        follows = "client: what the control stores on load follows"

        def store(contract: dict) -> dict:
            return contract["client"]["storeOnLoad"]

        for words, slip in (
            (follows, lambda c: c["client"].pop("storeOnLoad")),
            (follows, lambda c: store(c)["when"].remove("fieldWritable")),
            (follows, lambda c: store(c)["when"].remove("settingsEnabled")),
            (follows, lambda c: store(c)["when"].reverse()),
            (follows, lambda c: store(c)["requests"].reverse()),
            # Never without a change of the user: what replaces formatting, and what changes nothing.
            (follows, lambda c: store(c)["coreOutcomes"]["stored"].append("replaced")),
            (follows, lambda c: store(c)["coreOutcomes"]["neverWithoutUserChange"].remove("unchanged")),
            (follows, lambda c: store(c).update(atMost="oncePerChange")),
            # One attempt for each load of the form, not one for each read.
            (follows, lambda c: store(c).update(atMost="oncePerLoadAndField")),
            (follows, lambda c: store(c).update(staleLimit="cleanupOverdueDays")),
            (follows, lambda c: store(c).update(otherwise="versionIsEmptied")),
            # The seventh condition: no living draft of the user's own, read from `draftSequence`.
            (follows, lambda c: store(c)["when"].remove("noLivingOwnDraft")),
            (follows, lambda c: store(c).pop("ownDraft")),
            (follows, lambda c: store(c)["ownDraft"].update({"is": 1})),
            # In Python `False == 0`; the contract says the number.
            (follows, lambda c: store(c)["ownDraft"].update({"is": False})),
            # Three values are one hash, not two.
            (follows, lambda c: store(c)["hashes"].remove("columnAsSeen")),
            (follows, lambda c: store(c)["when"].remove("hashesAgree")),
            # No pushing after DRAFT_OUTDATED, and the commit only after a save that went through.
            (follows, lambda c: store(c)["notApplied"].clear()),
            (follows, lambda c: store(c).update(instead="resendsOnce")),
            (follows, lambda c: store(c).update(commitFollows="always")),
            (follows, lambda c: store(c)["commitFollows"].update({"is": False})),
            (follows, lambda c: store(c)["commitFollows"].update({"is": 1})),
            (follows, lambda c: store(c)["stillApplied"].remove("rereadOnce")),
            # One attempt is one save and one commit, and no second request after the reread.
            (follows, lambda c: store(c).pop("attempt")),
            (follows, lambda c: store(c)["attempt"].update(eachRequest=2)),
            (follows, lambda c: store(c)["notApplied"].remove("onceMore")),
            # Who has changed nothing hears nothing of formatting that was not stored, and nothing is stored a second time.
            (follows, lambda c: store(c).pop("withoutUserChange")),
            (follows, lambda c: store(c)["withoutUserChange"].update(until="formReload")),
            (follows, lambda c: store(c)["withoutUserChange"].update(hintsOfUnsavedFormatting="asAlways")),
            (follows, lambda c: store(c)["withoutUserChange"]["silences"].remove("later")),
            (follows, lambda c: store(c)["withoutUserChange"]["silences"].remove("rereadFailed")),
            (follows, lambda c: store(c)["withoutUserChange"].update(effectOfReactions="none")),
            (follows, lambda c: store(c)["withoutUserChange"].update(statesOfField="hidden")),
            (follows, lambda c: store(c)["withoutUserChange"].update(storesAgain=0)),
            (follows, lambda c: store(c)["withoutUserChange"].update(storesAgain=True)),
        ):
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)
        silent = STORE_ON_LOAD["withoutUserChange"]
        # The rules behind the statement, each with the statement moved along so that only the rule can speak.
        for words, change in (
            ("every outcome of the core is either stored on load or never stored", lambda: CORE_OUTCOMES.append("merged")),
            ("stored with requests the control sends", lambda: self.contract["client"]["reactions"]["kinds"].remove("draft.commit")),
            ("the limit for a version that stays stale is one of the limits, in days", lambda: STORE_ON_LOAD.update(staleLimit="staleDays")),
            ("the limit for a version that stays stale is one of the limits, in days", lambda: STORE_ON_LOAD.update(staleLimit="draftTtlHours")),
            (
                "the field that tells of an own draft is a field of what field.read answers",
                lambda: STORE_ON_LOAD.update(ownDraft={"field": "draftNumber", "is": 0}),
            ),
            (
                "the first of the hashes that agree is a field of what field.read answers",
                lambda: STORE_ON_LOAD.update(hashes=["plainHash", "columnAsSeen", "plainTextOfResult"]),
            ),
            # A class nobody defined, and a class whose codes `draft.save` never ends with.
            ("resendTwice, which does not apply when storing on load, is a class", lambda: STORE_ON_LOAD.update(notApplied=["resendTwice"])),
            ("rereadOnce, which does not apply when storing on load, is a class", lambda: STORE_ON_LOAD.update(notApplied=["rereadOnce"])),
            (
                "rereadTwice, which still applies when storing on load, is a class",
                lambda: STORE_ON_LOAD.update(stillApplied=["retryAfter", "rereadTwice", "afterReread"]),
            ),
            (
                "the adoption on load follows the first of the two requests",
                lambda: STORE_ON_LOAD.update(commitFollows={"after": "draft.commit", "resultField": "version", "is": True}),
            ),
            (
                "the adoption on load follows the first of the two requests",
                lambda: STORE_ON_LOAD.update(commitFollows={"after": "draft.save", "resultField": "version", "is": True}),
            ),
            (
                "what repeats a request of the attempt on load is a rule of the client",
                lambda: STORE_ON_LOAD.update(attempt={"eachRequest": 1, "repeatedBy": "retryForever"}),
            ),
            (
                "plainTextUntilReload, whose hint is silent without a change of the user, is no reaction to one of the two requests",
                lambda: STORE_ON_LOAD.update(withoutUserChange={**silent, "silences": ["afterReread", "plainTextUntilReload"]}),
            ),
            (
                "fieldOff is a state of the field, and the control shows it without a change of the user too",
                lambda: STORE_ON_LOAD.update(withoutUserChange={**silent, "silences": silent["silences"] + ["fieldOff"]}),
            ),
        ):
            with self.subTest(words):
                kept = (copy.deepcopy(self.contract), list(CORE_OUTCOMES), dict(STORE_ON_LOAD))
                try:
                    change()
                    broken = copy.deepcopy(self.contract)
                    broken["client"]["storeOnLoad"] = copy.deepcopy(STORE_ON_LOAD)
                    self.assertReported(internal_problems(broken), words)
                finally:
                    self.contract.clear()
                    self.contract.update(kept[0])
                    CORE_OUTCOMES[:] = kept[1]
                    STORE_ON_LOAD.clear()
                    STORE_ON_LOAD.update(kept[2])
        self.assertEqual([], internal_problems(self.contract))

    def test_false_and_zero_are_not_the_same_value(self) -> None:
        # In Python `False == 0`, so a plain comparison let the one stand for the other.
        for words, slip in (
            ("a sequence of clean-up calls follows", lambda c: c["client"]["cleanupSequence"].update(needsEnabledColumn=0)),
            ("clean-up: overdue follows", lambda c: c["cleanup"]["overdue"].update(withoutSettingsRow=0)),
            (
                "without a settings row it delivers every field",
                lambda c: next(r for r in c["requestKinds"] if r["name"] == "settings.read")["withoutSettingsRow"].update(
                    enabled=0, version=False
                ),
            ),
            (
                "the reread and the request that is sent once more follow",
                lambda c: c["client"]["reactions"]["afterReread"]["onceMore"].update(times=True, thenReread=0),
            ),
        ):
            with self.subTest(words):
                broken = copy.deepcopy(self.contract)
                slip(broken)
                self.assertReported(internal_problems(broken), words)

    def test_every_slip_in_the_step_that_delivers(self) -> None:
        def step(name: str = "delivery") -> dict:
            return next(step for step in self.broken["steps"] if step["name"] == name)

        def delivery() -> dict:
            return self.broken["mentionDelivery"]

        self.slips({
            # A filter on a status would start the step again with every outcome it writes.
            "step delivery: the one asynchronous step is": lambda: step().update(filter=["ayonto_inappstatus"]),
            "is filtered on ayonto_deliverywanted, which does not exist": lambda: step().update(filter=["ayonto_deliverywanted"]),
            "a guard that runs only when certain columns change is no guard": lambda: step("writeProtection").update(
                filter=["ayonto_data"]
            ),
            "and it leaves no job behind": lambda: step("guard").update(asyncAutoDelete=True),
            "the second milestone lacks the step that delivers mentions": lambda: self.broken["steps"].remove(step()),
            "delivery: it comes with M2, in the one step that runs on its own": lambda: delivery().update(step="processing"),
            "delivery: it is requested by": lambda: delivery()["requestedBy"].update(writes=["create"]),
            "delivery: the step is filtered on the column that requests it": lambda: step().update(
                filter=["ayonto_deliveryrequestedon", "ayonto_data"]
            ),
            # A job that fails is run again, and the message goes out twice.
            "delivery: the step runs like this": lambda: delivery()["run"].update(ends="failsWhenAChannelFails"),
            "delivery: the channels are worked on in the order": lambda: delivery()["order"].reverse(),
            "own writes: writeProtection is no step on Create and none that runs on its own": lambda: self.broken["ownWrites"][
                "markedIn"
            ].append("writeProtection"),
            "row kind mention: it is created without the column that requests the delivery": lambda: self.kind("mention")[
                "optional"
            ].remove("ayonto_deliveryrequestedon"),
        })
        # One attempt each, whatever else is said of the run.
        for key in DELIVERY_RUN:
            with self.subTest(key):
                self.broken = copy.deepcopy(self.contract)
                delivery()["run"].pop(key)
                self.assertReported(internal_problems(self.broken), "delivery: the step runs like this")

    def test_every_slip_in_what_a_mention_starts_with_and_keeps(self) -> None:
        def delivery() -> dict:
            return self.broken["mentionDelivery"]

        self.slips({
            "delivery: every channel has a status column": lambda: delivery()["statusColumns"].pop("teams"),
            "delivery: ayonto_sharestatus is no column of a mention that keeps the status of email": lambda: delivery()[
                "statusColumns"
            ].update(email="ayonto_sharestatus"),
            "delivery: a mention starts with": lambda: delivery()["atRegistration"].update(channelOff="skipped"),
            "delivery: notrequested is no status a mention can start with": lambda: delivery()["atRegistration"].update(
                shareOff="notrequested"
            ),
            "delivery: the text inApp.expiryDays is no setting of the column": lambda: delivery()["data"]["texts"]["inApp"].append(
                "expiryDays"
            ),
            "delivery: the mention does not keep the text mentions.email.subject it sent": lambda: delivery()["data"]["texts"][
                "email"
            ].remove("subject"),
            "delivery: of every channel the mention keeps when it was worked on": lambda: delivery()["data"]["delivery"][
                "inApp"
            ].remove("notificationId"),
        })

    def test_every_slip_in_the_texts_and_links_of_a_message(self) -> None:
        def delivery() -> dict:
            return self.broken["mentionDelivery"]

        def text(path: str) -> dict:
            return next(entry for entry in delivery()["defaultTexts"] if entry["path"] == path)

        self.slips({
            # Whoever is mentioned may not be allowed to read the record.
            "and none gives text of the field": lambda: delivery()["placeholders"].append("excerpt"),
            "delivery: a message is written in the language": lambda: delivery()["language"].update(of="author"),
            "delivery: every text that can be set has a default, in the same order": lambda: delivery()["defaultTexts"].reverse(),
            "delivery: the default of mentions.inApp.title is written in": lambda: text("mentions.inApp.title").update(fr="…"),
            "delivery: the default of mentions.inApp.title in en is no value the setting could have": lambda: text(
                "mentions.inApp.title"
            ).update(en="x" * (self.setting("mentions.inApp.title")["max"] + 1)),
            "delivery: the default of mentions.inApp.body in de is no value the setting could have": lambda: text(
                "mentions.inApp.body"
            ).update(de=""),
            "delivery: the default of mentions.teams.body has the unknown placeholder excerpt": lambda: text(
                "mentions.teams.body"
            ).update(en="{{excerpt}}"),
            "delivery: the action of a notification is written in": lambda: delivery()["inAppAction"].pop("de"),
            "delivery: inApp.link is cut, and is no text it sends": lambda: delivery()["cut"].update(
                {"inApp.link": "inAppTitleMaxLength"}
            ),
            "delivery: inApp.title is cut to draftTtlHours, which is no limit in characters": lambda: delivery()["cut"].update(
                {"inApp.title": "draftTtlHours"}
            ),
            "delivery: every text but the body and the link of an e-mail is cut": lambda: delivery()["cut"].pop("email.subject"),
            "delivery: the links are": lambda: delivery()["links"].update(absolute="{webApplication}/{table}/{recordId}"),
            "delivery: the HTML of an e-mail holds the body, the link and its text": lambda: delivery().update(
                emailHtml="<p>{body}</p>"
            ),
        })

    def test_every_slip_in_how_a_delivery_ends(self) -> None:
        def delivery() -> dict:
            return self.broken["mentionDelivery"]

        def code(name: str) -> dict:
            return next(entry for entry in delivery()["codes"] if entry["code"] == name)

        def columns() -> list:
            return delivery()["teamsTable"]["columns"]

        self.slips({
            "delivery: an e-mail is confirmed like this": lambda: delivery()["emailConfirmation"]["activityStatus"]["sent"].append(6),
            "delivery: an e-mail has longer to be confirmed than a message has to go out": lambda: self.limit_entry(
                "emailConfirmationHours"
            ).update(value=self.limit_entry("pendingDeliveryHours")["value"]),
            "delivery: sending is no status of a channel": lambda: next(
                option for option in self.broken["choices"]["ayonto_channelstatus"] if option["name"] == "sending"
            ).update(name="handedover"),
            "delivery code NOT_SENT is defined twice": lambda: delivery()["codes"].append(copy.deepcopy(code("NOT_SENT"))),
            "delivery code NotSent is not upper case with underscores": lambda: code("NOT_SENT").update(code="NotSent"),
            "delivery code NOT_SENT: only what failed or was skipped has a code": lambda: code("NOT_SENT").update(status="delivered"),
            "delivery code RECORD_GONE: it names its channels in the order they are worked on": lambda: code("RECORD_GONE")[
                "channels"
            ].reverse(),
            "delivery code NOT_SENT: it names its channels in the order they are worked on": lambda: code("NOT_SENT").update(
                channels=[]
            ),
            "delivery code TIMED_OUT: every channel can end with it": lambda: code("TIMED_OUT")["channels"].remove("share"),
            "delivery code INTERNAL: every channel can end with it": lambda: delivery()["codes"].remove(code("INTERNAL")),
            "and then the e-mail fails with a code of its own": lambda: delivery()["codes"].remove(code("SENDER_MISSING")),
            "delivery: the table of the Teams solution is": lambda: delivery()["teamsTable"].update(logicalName="ayonto_teams"),
            "delivery: the Teams solution is handed": lambda: columns().append({"logicalName": "ayonto_excerpt", "holds": "excerpt"}),
            "the event id also as the name of the row": lambda: columns().pop(0),
            "limits: a request has to see as many open mentions as a field may have": lambda: self.limit_entry(
                "openMentionsSeen"
            ).update(value=self.setting("mentions.maxRecipientsPerField")["max"] - 1),
            "limits: a mention no version names is closed once every draft that could name it is dead": lambda: self.limit_entry(
                "unlistedMentionHours"
            ).update(value=1),
        })

    def test_every_slip_in_what_the_second_milestone_adds_to_the_rest(self) -> None:
        def search(name: str) -> dict:
            return next(search for search in self.broken["searches"] if search["name"] == name)

        def case(state: str) -> dict:
            return next(case for case in self.request("field.read")["resultCases"] if case["when"].get("state") == state)

        def override(name: str) -> dict:
            return next(entry for entry in self.broken["client"]["reactions"]["overrides"] if entry["request"] == name)

        self.slips({
            # Opening a form must not notify anybody.
            "client: whom it registers and when follows": lambda: self.broken["client"]["mentions"].update(onLoad="everyone"),
            "client: a column without formatting follows": lambda: self.broken["client"]["withoutFormatting"][
                "settingsWithoutMarkdown"
            ].update(mentions=True),
            "field states: the first of": lambda: self.broken["fieldStateRank"].pop(2),
            "field states: plain carries every field of none": lambda: (
                case("plain")["fields"].remove("draftSequence"),
            ),
            "field states: plain is there for the directory": lambda: case("plain")["fields"].remove("directory"),
            "it requests again what is pending too long and every e-mail nobody has confirmed": lambda: self.phase("mention")[
                "when"
            ].remove("emailSending"),
            # The history of mentions stays.
            "mentions are delivered again and never swept": lambda: self.phase("mention").update(action="delete"),
            "and nothing else is delivered": lambda: self.phase("draft").update(
                action="requestAgain", when=["pendingTooLong", "emailSending"]
            ),
            "search draftsOfField: a dead row is no hit": lambda: search("draftsOfField")["filters"].remove("notExpired"),
            "search lastEpisodeOfRecipient: a dead row is no hit, and a mention is never dead": lambda: search(
                "lastEpisodeOfRecipient"
            )["filters"].append("notExpired"),
            "or that creates a mention": lambda: self.broken["serviceRows"].pop("usageAlsoWrittenWhen"),
            "a mention nobody could register now is registered at the next occasion": lambda: override("mention.register").update(
                reaction="keepAndHint"
            ),
            "fakes: the scenarios of the second milestone are": lambda: self.broken["fakes"].update(scenariosOfM2=SCENARIOS_FILE),
            "fakes: a scenario has the form": lambda: self.broken["fakes"]["scenarioFormat"]["addedInM2"].pop("replaces"),
        })

    def test_the_value_the_scenarios_send_as_unknown_stays_unknown(self) -> None:
        def fill_the_gap() -> None:
            self.broken["choices"]["ayonto_requestkind"][-1].update(value=141440012)
            self.broken["requestKinds"][-1].update(value=141440012)

        self.slips({
            "choices: the values that never mean anything are": lambda: self.broken.update(neverAssigned={}),
            "choice ayonto_requestkind: values are not 141440000 plus 1, 2, 3 ... without the ones never assigned": fill_the_gap,
        })
        spoiled = self.document.replace("| `ayonto_requestkind` | `141440012` |", "| `ayonto_requestkind` | `141440099` |")
        self.assertReported(document_problems(self.contract, spoiled), "contract:never assigned")

    def test_every_slip_in_an_addition(self) -> None:
        written = load_file()

        def addition(contract: dict, path: str) -> dict:
            return next(entry for entry in contract["additions"] if entry["path"] == path)

        for needle, spoil in {
            "comes from M1, which is no later milestone": lambda c: c["additions"][0].update({"from": "M1"}),
            "comes from M4, which is no later milestone": lambda c: c["additions"][0].update({"from": "M4"}),
            "stands behind one of a later milestone": lambda c: c["additions"][0].update({"from": "M3"}),
            "names a milestone, a path, an entry, and either a position or a name": lambda c: c["additions"][0].update(name="x"),
            "addition 1 (steps): fits nowhere in the contract": lambda c: c["additions"][0].update(at=99),
            "addition 1 (guards): fits nowhere in the contract": lambda c: c["additions"][0].update(path="guards"),
            "(ownWrites/markedIn): fits nowhere": lambda c: addition(c, "ownWrites/markedIn").update(at=True),
            # An object keeps what it has: an addition never changes a value 2.0 was built against.
            "(serviceRows): fits nowhere": lambda c: addition(c, "serviceRows").update(name="usageWrittenWhen"),
            "is added with M2 and says it comes with M3": lambda c: c["additions"][0]["entry"].update(availableFrom="M3"),
            "steps: delivery comes with M2 and belongs under additions": lambda c: c["steps"].append(
                c["additions"].pop(0)["entry"]
            ),
            "cleanup/phases: mention comes with M2 and belongs under additions": lambda c: c["cleanup"]["phases"].append(
                copy.deepcopy(addition(c, "cleanup/phases")["entry"])
            ),
        }.items():
            with self.subTest(needle):
                broken = copy.deepcopy(written)
                spoil(broken)
                self.assertReported(addition_problems(broken), needle)

    def test_a_place_is_found_by_name_and_only_when_there_is_one(self) -> None:
        contract = {"list": [{"name": "a", "in": []}, {"name": "b"}, {"name": "b"}], "plain": [[1], [2]]}
        self.assertEqual([], place(contract, "list/a/in"))
        self.assertEqual([2], place(contract, "plain/1"))
        for path in ("list/b", "list/c", "plain/2", "plain/x", "list/a/in/0/deeper", "nothing"):
            with self.subTest(path), self.assertRaises(KeyError):
                place(contract, path)

    def test_a_document_that_states_the_second_milestone_another_way(self) -> None:
        for marker, old, new in (
            ("steps", "| asynchron | M2 |", "| synchron | M2 |"),
            ("client mentions", "| `onLoad` | `nothing` |", "| `onLoad` | `everyone` |"),
            ("client withoutformatting", "| `settingsWithoutMarkdown.mentions` | `false` |", "| `settingsWithoutMarkdown.mentions` | `true` |"),
            ("delivery", "| `run.attempts` | `atMostOncePerRun` |", "| `run.attempts` | `untilItWorks` |"),
            ("delivery", "| `emailConfirmation.activityStatus.sent` | `2`, `3` |", "| `emailConfirmation.activityStatus.sent` | `3` |"),
            ("delivery data", "| `delivery.inApp` | `on`, `code`, `notificationId` |", "| `delivery.inApp` | `on`, `code` |"),
            ("delivery texts", "| `language.otherwise` | `en` |", "| `language.otherwise` | `de` |"),
            ("delivery defaults", "| `Open record` |", "| `Open` |"),
            ("delivery codes", "| `NOT_SENT` | `failed` |", "| `NOT_SENT` | `skipped` |"),
            ("delivery links", "| `inApp` | `?pagetype", "| `inApp` | `?page"),
            ("delivery teams", "| `ayonto_body` | `body` |", "| `ayonto_body` | `excerpt` |"),
            ("additions", "| M2 | `settings` | `markdown.enabled` |", "| M2 | `settings` | `markdown.on` |"),
        ):
            with self.subTest(marker=marker, old=old):
                block = self.document.index(f"<!-- contract:{marker} -->")
                self.assertIn(old, self.document[block:], marker)
                at = self.document.index(old, block)
                spoiled = self.document[:at] + new + self.document[at + len(old):]
                self.assertReported(document_problems(self.contract, spoiled), f"contract:{marker}")

    def test_a_document_that_states_the_fourth_rework_another_way(self) -> None:
        for marker, old, new in (
            (
                "reactions",
                "| `pageOff` | `pluginInactive`, `KEY_INDEX_INACTIVE`, `PROTOCOL_VERSION` |",
                "| `pageOff` | `settingsReadUnavailable`, `pluginInactive`, `KEY_INDEX_INACTIVE`, `PROTOCOL_VERSION` |",
            ),
            ("reactions failed", "| `settings.read` | `fieldOff` |", "| `settings.read` | `pageOff` |"),
            (
                "reactions overrides",
                "| `settings.read` | `noDraft`, `later`, `rereadOnce`, `resendOnce`, `plainText`, `notNotified`, `mentionsOff`, `default` | `fieldOff` |",
                "| `settings.read` | `noDraft`, `later`, `rereadOnce`, `resendOnce`, `plainText`, `notNotified`, `mentionsOff`, `default` | `pageOff` |",
            ),
            ("reactions reread draft.commit", "| 4 | `notAdopted` |", "| 4 | `noOwnDraft` |"),
            ("reactions reread draft.bind", "| 5 | `notBound` |", "| 5 | `unbound` |"),
            ("reactions", "| `markdownOfSession.asPlainTextBy` | `oversize`, `MARKDOWN_TOO_LONG` |", "| `markdownOfSession.asPlainTextBy` | `oversize` |"),
            ("reactions reread", "| `decides` | `firstLineThatApplies` |", "| `decides` | `anyLineThatApplies` |"),
            ("reactions reread", "| `remembered.until` | `readShowsVersionAboveBase`, `formReload` |", "| `remembered.until` | `formReload` |"),
            ("reactions reread", "| `sessionMarkdown` | `ofDraftN` |", "| `sessionMarkdown` | `asTypedLast` |"),
            ("reactions reread", "| `userText.rule` | `neverLost` |", "| `userText.rule` | `replaced` |"),
            ("reactions reread", "| `userText.ifPlainTextUnknown.markdown` | `kept` |", "| `userText.ifPlainTextUnknown.markdown` | `replaced` |"),
            ("reactions reread", "| `base.otherwise` | `unchanged` |", "| `base.otherwise` | `none` |"),
            ("reactions reread", "| `sequence` | `goesOn` |", "| `sequence` | `startsAtOne` |"),
            ("reactions reread", "| `onceMore.onlyAfter` | `failed` |", "| `onceMore.onlyAfter` | `rejected` |"),
            ("reactions reread", "| `afterDraftSave.onceMore` | `false` |", "| `afterDraftSave.onceMore` | `true` |"),
            ("reactions reread", "| `pluginInactive` | `pageOff` |", "| `pluginInactive` | `keepAndHint` |"),
            ("reactions reread", "| `onceMore.thenReread` | `false` |", "| `onceMore.thenReread` | `true` |"),
            ("reactions reread", "| `rereadFailed` | `keepAndHint` |", "| `rereadFailed` | `plainTextUntilReload` |"),
            (
                "settingsread parts",
                "| `limits` | `markdownMaxLength`, `draftDataMaxLength`, `directoryMaxEntries`, `imageMaxBytes` |",
                "| `limits` | `markdownMaxLength` |",
            ),
            (
                "requestrow rejectionwrites",
                "| `exceptions.LIMIT_DAILY_BYTES.columns` | `ayonto_savedon` |",
                "| `exceptions.LIMIT_DAILY_BYTES.columns` | `ayonto_size` |",
            ),
            ("errors guard", "| `Update` |", "| `Create` |"),
            ("scenario format", "| `faults.serviceCallFails` | `INTERNAL` |", "| `faults.serviceCallFails` | `CONCURRENT_UPDATE` |"),
            ("scenario format", "| `system` | `SYSTEM` |", "| `system` | `00000000-0000-0000-0000-000000000000` |"),
            # J8b: what the control stores on load.
            ("client storeonload", "| `coreOutcomes.stored` | `carried`, `partly` |", "| `coreOutcomes.stored` | `carried`, `partly`, `replaced` |"),
            ("client storeonload", "| `atMost` | `oneAttemptPerFormLoadAndField` |", "| `atMost` | `oncePerLoadAndField` |"),
            ("client storeonload", "`hashesAgree`, `fieldWritable`, `settingsEnabled`, `noLivingOwnDraft` |", "`hashesAgree`, `fieldWritable`, `settingsEnabled` |"),
            ("client storeonload", "| `ownDraft.is` | `0` |", "| `ownDraft.is` | `1` |"),
            ("client storeonload", "| `notApplied` | `resendOnce`, `onceMore` |", "| `notApplied` | `resendOnce` |"),
            ("client storeonload", "| `commitFollows.resultField` | `matchesStored` |", "| `commitFollows.resultField` | `expiresOn` |"),
            ("client storeonload", "| `commitFollows.is` | `true` |", "| `commitFollows.is` | `True` |"),
            ("client storeonload", "| `attempt.eachRequest` | `1` |", "| `attempt.eachRequest` | `2` |"),
            ("client storeonload", "| `withoutUserChange.hintsOfUnsavedFormatting` | `none` |", "| `withoutUserChange.hintsOfUnsavedFormatting` | `asAlways` |"),
            ("client storeonload", "| `withoutUserChange.storesAgain` | `false` |", "| `withoutUserChange.storesAgain` | `true` |"),
            ("scenario format", "| `expectWithSession` | `afterReread`, `then`, `hint` |", "| `expectWithSession` | `afterReread` |"),
            ("scenario format", "| `sessionFirst` | `failed`, `rejected` |", "| `sessionFirst` | `failed` |"),
            # A truth value the way Python prints it is not the way the contract file writes it.
            ("client", "| `cleanupSequence.needsEnabledColumn` | `false` |", "| `cleanupSequence.needsEnabledColumn` | `False` |"),
        ):
            with self.subTest(marker=marker, old=old):
                self.assertEqual(1, self.document.count(old), old)
                self.assertReported(document_problems(self.contract, self.document.replace(old, new)), f"contract:{marker}")
        # The table of the reread says what happens to the Markdown of the session.
        replaced = "| 3 | `foreignVersion` | `state` ist `current` und `version` ist größer als B | "
        self.assertEqual(2, self.document.count(replaced))
        for words in ("**ersetzt** durch die gelesene Fassung", "weicht dem **Klartext**"):
            self.assertEqual(2, self.document.count(words), words)
            document = self.document.replace(words, "behalten", 1)
            self.assertReported(document_problems(self.contract, document), "contract:reactions reread draft.commit")

    def test_values_the_sentences_repeat(self) -> None:
        self.broken["eventId"]["nameFormat"] = "ayonto_text|2|{table}|{recordId}"
        self.assertReported(document_problems(self.broken, self.document), "the name format of the event id")
        self.broken = copy.deepcopy(self.contract)
        self.broken["errors"]["exceptionFormat"] = "AYONTO_ERR|{code}|{detail}"
        self.assertReported(document_problems(self.broken, self.document), "the prefix of exception messages")
        longest = f"{longest_key(self.contract)} Zeichen"
        self.assertIn(longest, self.document)
        self.assertReported(
            document_problems(self.contract, self.document.replace(longest, "9 Zeichen")), "the length of the longest key"
        )
        self.assertReported(
            document_problems(self.contract, self.document.replace(str(OPTION_BASE), "100000000")),
            "the base of the option values",
        )

    def test_a_document_that_lost_a_check_order(self) -> None:
        text = self.document.replace("<!-- contract:order draft.commit -->", "")
        self.assertReported(document_problems(self.contract, text), "contract:order draft.commit is missing")

    def test_a_document_with_a_table_the_contract_does_not_know(self) -> None:
        text = self.document + "\n<!-- contract:request draft.discard -->\n| a | b |\n|---|---|\n| c | d |\n"
        self.assertReported(document_problems(self.contract, text), "draft.discard")


if __name__ == "__main__":
    unittest.main()
