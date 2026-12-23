#!/usr/bin/env python3
"""The shared protocol scenarios agree with the `ayonto_text` contract.

`testvectors/text-protocol.json` is run twice: by the tests of the plug-in,
against a fake of the organization service, and by the tests of the control,
against a fake of the Web API. Each scenario names a request, the state before
it and the row or the error that is expected. If the two sides ran different
files, or a file that had drifted from the contract, they would agree with
themselves and disagree with each other.

This test holds the file against the contract: request kinds, columns, choice
values, codes, the fields of every result case, the reaction of the control,
hashes, sizes, and that the file covers what the contract says it covers. Where
the state before a request settles what follows, the test works it out: the
code the guard ends a request with, the result of `settings.read`, the state of
`field.read`, whether a draft may be adopted, the version after `draft.commit`,
what becomes of the draft a `draft.save` replaces, what a request leaves in other rows. The check is a function that returns what is wrong, so the last class can
spoil a copy of the file and prove that each kind of mistake is reported.
"""

from __future__ import annotations

import copy
import hashlib
import json
import re
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTRACT_PATH = ROOT / "powerplatform" / "contract" / "ayonto_text.contract.json"
#: Written out, not read from the contract: the contract test holds the
#: contract to the same path, and both packages open the file under it.
SCENARIOS_PATH = ROOT / "testvectors" / "text-protocol.json"

#: The milestone the scenarios are for.
MILESTONE = "M1"
#: What a scenario is made of. The contract test holds `fakes.scenarioFormat`
#: to the same lists; here they are what the file is read by.
FILE_FIELDS = ["contract", "schemaVersion", "description", "leftOut", "scenarios"]
LEFT_OUT_FIELDS = ["item", "reason"]
SCENARIO_FIELDS = ["id", "runs", "now", "caller", "request", "before", "expect"]
SCENARIO_OPTIONAL = ["note", "transport", "fault", "follows", "session", "after"]
RUNS = ["organizationService", "webApi"]
CALLER_FIELDS = ["userId", "admin", "hostRead", "hostWrite", "hostCreate"]
REQUEST_FIELDS = ["kind", "columns"]
#: Columns a request may name to break the protocol: the value counts instead of the runner's.
MAY_OVERRIDE = ["ayonto_kind", "ayonto_schemaversion", "ayonto_requestkind", "ownerid"]
BEFORE_FIELDS = ["columnSupported", "hostRecord", "rows"]
HOST_RECORD_FIELDS = ["plainText", "createdBy", "createdOn", "modifiedBy", "modifiedOn"]
ROW_FIELDS = ["kind", "key", "genuine", "columns"]
EXPECT_FIELDS = ["outcome", "code", "result", "outputColumns", "reaction"]
EXPECT_WITH_SESSION = ["afterReread", "then", "hint"]
OUTCOMES = ["done", "rejected", "exception", "failed", "notSent"]
TRANSPORTS = ["answerLost", "unanswered", "pluginInactive", "retryFails"]
#: The disturbances after which the control has no result in its hand.
FAILING = ("unanswered", "pluginInactive", "retryFails")
#: What happens on the server and the state before does not show, and the code it ends with.
FAULTS = {
    "keyIndexInactive": "KEY_INDEX_INACTIVE",
    "otherInitiatingUser": "PROTOCOL_CALLER",
    "serviceCallFails": "INTERNAL",
    "rowChangedSinceRead": "CONCURRENT_UPDATE",
}
SESSION_FIELDS = ["after", "first", "baseVersion", "sequence", "markdown", "remembered"]
#: How the request ended that the control reads after.
SESSION_FIRST = ["failed", "rejected"]
#: What the scenarios that follow another one have to show between them.
FOLLOWS = ["nothing sent after pageOff", "nothing sent after fieldOff in the same field", "sent after fieldOff in another field"]
#: The marks the Markdown of the scenarios is formatted with. Without them it is its plain text.
MARKS = "*~`"
#: The word that stands wherever the id of the SYSTEM user would.
SYSTEM = "SYSTEM"

#: The one system column a scenario names: `overdue` hangs on the age of the settings row,
#: and a request row that no plug-in has worked on is dead by its age.
SYSTEM_COLUMNS = {"settings": ["createdon"], "request": ["createdon"]}
#: What the plug-in writes into a request row. A row without both was created while it was not active.
PROCESSED_COLUMNS = ["ayonto_requeststatus", "ayonto_expireson"]
#: The columns that hold JSON. A scenario gives them as an object.
JSON_COLUMNS = ("ayonto_data",)
#: What a draft holds when the request names no `ayonto_data`.
EMPTY_DATA = {"directory": []}

IDENTIFIER = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
NAME = r"[a-z][a-z0-9_]{0,127}"
KEY_PARTS = {"table": NAME, "field": NAME, "recordId": IDENTIFIER, "userId": IDENTIFIER, "draftId": IDENTIFIER,
             "requestId": IDENTIFIER, "eventId": IDENTIFIER, "day": r"[0-9]{8}", "sha256": r"[0-9a-f]{64}"}
TIME = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$")


def load_contract() -> dict:
    return json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))


def load_scenarios() -> dict:
    return json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))


def plain_hash(text: str) -> str:
    """The hash of a plain text as the contract lays it down (section 11)."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def units(text: str) -> int:
    """UTF-16 code units, the way the contract counts length."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def compact(value) -> str:
    """How a JSON column is written when a scenario is run: no white space, the order of the file."""
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def draft_size(columns: dict) -> int:
    """The size a draft counts with: the UTF-16 units of its Markdown and its `ayonto_data`, times two."""
    return 2 * (units(columns.get("ayonto_markdown") or "") + units(compact(columns.get("ayonto_data", EMPTY_DATA))))


def moment(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def stamp(value: datetime) -> str:
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def is_time(value) -> bool:
    return isinstance(value, str) and bool(TIME.match(value))


def is_identifier(value) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(IDENTIFIER, value))


def is_number(value, least: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= least


def key_pattern(key_format: str) -> str:
    return "".join(KEY_PARTS[part[1:-1]] if part.startswith("{") else re.escape(part) for part in re.split(r"(\{[A-Za-z0-9]+\})", key_format))


def apart(now: datetime, text: str) -> timedelta:
    """How far a stored time is from the time of the request, whichever of the two is the later one (section 8.1).

    A call that waited at the lock reads times its predecessor wrote after it had
    taken its own: they lie a little ahead, and the answer is still `skipped`.
    """
    return abs(now - moment(text))


def same(left, right) -> bool:
    """Equal as JSON writes it: in Python `False == 0`, in the file they are not the same."""
    return json.dumps(left) == json.dumps(right)


def plain_text_of(markdown: str) -> str:
    """The plain text of a Markdown of the scenario file.

    The check works out no Markdown: that is the plain-text core's. The
    scenarios format with the marks in `MARKS` alone, so that leaving them out
    gives the plain text, and a Markdown can be held against the hash it comes with.
    """
    return "".join(character for character in markdown if character not in MARKS)


def default_settings(contract: dict) -> dict:
    out: dict = {}
    for setting in contract["settings"]:
        node = out
        *parents, leaf = setting["path"].split(".")
        for parent in parents:
            node = node.setdefault(parent, {})
        node[leaf] = copy.deepcopy(setting["default"])
    return out


def reaction_class(contract: dict, code) -> str:
    """The class of a code, or `default` for a code no class names."""
    return next((entry["name"] for entry in contract["client"]["reactions"]["classes"] if code in entry["codes"]), "default")


def expected_reaction(contract: dict, kind: str, outcome: str, code, transport, reread: bool = False, followed=None):
    """What the control does, read from `client.reactions`.

    `reread` says that the request is the read after `draft.commit` or
    `draft.bind`; `followed` is the reaction of the scenario this one follows.
    """
    reactions = contract["client"]["reactions"]
    after_reread = reactions["afterReread"]
    if kind in reactions["notSentInM1"] or outcome == "done":
        return None
    if outcome == "notSent":
        return followed
    if transport == "pluginInactive":
        return after_reread["pluginInactive"] if reread else "pageOff"
    if outcome == "failed":
        if reread:
            return after_reread["rereadFailed"]
        return next((entry["reaction"] for entry in reactions["afterFailed"] if entry["request"] == kind), None)
    name = reaction_class(contract, code)
    if reread:
        return name if name in after_reread["classesThatApply"] else after_reread["rereadFailed"]
    for entry in reactions["overrides"]:
        if entry["request"] == kind and name in entry["classes"]:
            return entry["reaction"]
    return reactions["default"] if name == "default" else name


def reread_outcome(contract: dict, session: dict, caller: str, result: dict, output: dict):
    """The line of `client.reactions.afterReread` that applies to what the reread delivered."""
    holds = {
        "current": result.get("state") == "current",
        "versionAboveBase": is_number(result.get("version"), 0) and result["version"] > session["baseVersion"],
        "versionIsBase": result.get("version") == session["baseVersion"],
        "markdownIsTheSessions": output.get("ayonto_markdown") == session["markdown"],
        "markdownIsRemembered": output.get("ayonto_markdown") in session["remembered"],
        "oversize": result.get("state") == "oversize",
        "draftSequenceIsOwn": result.get("draftSequence") == session["sequence"],
        "draftSequenceIsOther": "draftSequence" in result and result["draftSequence"] != session["sequence"],
    }
    lines = contract["client"]["reactions"]["afterReread"][session["after"]]
    return next((line["name"] for line in lines if all(holds.get(name, False) for name in line["when"])), None)


def reread_effect(contract: dict, session: dict, name):
    """What the control does after a reread and the hint it shows.

    They are those of the line, unless the line sends the request once more and
    the first one was rejected: a second request follows a failed one alone.
    """
    after_reread = contract["client"]["reactions"]["afterReread"]
    line = next((line for line in after_reread[session["after"]] if line["name"] == name), None)
    if line is None:
        return None, None
    once = after_reread["onceMore"]
    if line["then"] == "sendOnceMore" and session["first"] != once["onlyAfter"]:
        return once["afterRejection"]["then"], once["afterRejection"]["hint"]
    return line["then"], line["hint"]


def settings_row_of(scenario: dict):
    """The genuine settings row of the column the request names."""
    columns = scenario["request"]["columns"]
    key = f"s|{columns.get('ayonto_recordtable')}|{columns.get('ayonto_sourcefield')}"
    return next((row for row in scenario["before"]["rows"] if row["key"] == key and row["genuine"]), None)


def expected_settings_result(contract: dict, scenario: dict) -> dict:
    """What `settings.read` answers for the state a scenario starts from (sections 6.8, 8.1 and 9.2)."""
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    parts = next(kind for kind in contract["requestKinds"] if kind["name"] == "settings.read")["resultParts"]
    rows = scenario["before"]["rows"]
    admin = scenario["caller"]["admin"]
    now = moment(scenario["now"])
    row = settings_row_of(scenario)
    lock = next((r for r in rows if r["kind"] == "maintenance" and r["genuine"]), None)
    stored = row["columns"]["ayonto_data"] if row else default_settings(contract)
    empty = {"runStartedOn": None, "runOpen": False, "lastFinishedOn": None}
    state = lock["columns"]["ayonto_data"] if lock else empty
    started, finished = state["runStartedOn"], state["lastFinishedOn"]
    cleanup = {
        "lastRunOn": started,
        "due": started is None or state["runOpen"] or apart(now, started) >= timedelta(hours=limit["cleanupDueHours"]),
    }
    if admin:
        since = finished if finished is not None else (row["columns"].get("createdon") if row else None)
        cleanup["overdue"] = since is not None and apart(now, since) >= timedelta(days=limit["cleanupOverdueDays"])
    result = {
        "enabled": bool(row) and stored["enabled"] is True and scenario["before"]["columnSupported"] is True,
        "version": row["columns"]["ayonto_version"] if row else 0,
        "admin": admin,
    }
    for part, source in parts.items():
        if part == "limits":
            result[part] = {name: limit[name] for name in source}
        elif isinstance(source, list):
            result[part] = {name: stored[part][name] for name in source}
        elif source == "stored":
            result[part] = stored[part]
        elif source == "cleanup.reported":
            result[part] = cleanup
        elif source == "storedWithoutTemplates":
            if admin:
                result[part] = {name: value for name, value in stored.items() if name != "templates"}
        else:
            raise ValueError(f"settings.read takes its part {part} from {source}, a source this check does not know")
    return result


def field_state_of(scenario: dict):
    """The columns of the genuine field state row of the field a request names, or None."""
    columns = scenario["request"]["columns"]
    key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
    return next((row["columns"] for row in scenario["before"]["rows"] if row["key"] == key and row["genuine"]), None)


def alternatives_met(contract: dict, scenario: dict, draft: dict) -> list[str]:
    """The names of the alternatives of the adoption rule the editor of a draft meets (section 6.6, condition 2)."""
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    record, caller, editor = scenario["before"]["hostRecord"], scenario["caller"], draft["ayonto_actoruserid"]
    state = field_state_of(scenario)
    holds = {
        # A scenario gives rights to its caller alone.
        "S": editor == caller["userId"] and caller["hostRead"] and caller["hostWrite"],
        "M": record["modifiedBy"] == editor,
        "K": state is None or state["ayonto_plainhash"] != plain_hash(record["plainText"]),
        "N": state is None,
        "C": record["createdBy"] == editor,
    }
    at = {"modifiedon": record["modifiedOn"], "createdon": record["createdOn"]}
    grace = timedelta(seconds=limit[contract["adoption"]["grace"]])
    met = []
    for alternative in contract["adoption"]["alternatives"]:
        if [code for code in alternative["checks"] if code not in holds]:
            raise ValueError(f"alternative {alternative['name']} of the adoption rule asks {alternative['checks']}, and this check does not know them all")
        within = alternative["savedWithinGraceOf"]
        if all(holds[code] for code in alternative["checks"]) and (
                within is None or moment(draft["ayonto_savedon"]) <= moment(at[within]) + grace):
            met.append(alternative["name"])
    return met


def late_adoption(contract: dict, scenario: dict):
    """The key and the columns of the draft a `field.read` adopts, or None (section 6.9, steps 3 and 4).

    Only for a plain text within the length limit that the field state does not fit.
    """
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    before, now = scenario["before"], moment(scenario["now"])
    columns, record = scenario["request"]["columns"], before["hostRecord"]
    fitting = [(row["key"], row["columns"]) for row in before["rows"] if row["kind"] == "draft" and row["genuine"]
               and moment(row["columns"]["ayonto_expireson"]) > now and row["columns"]["ayonto_plainhash"] == plain_hash(record["plainText"])]
    bound = "|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]]) + "|"
    # Step 3: the drafts to this record and this column, the one saved last first.
    latest = sorted((entry for entry in fitting if entry[0].startswith(bound)), key=lambda entry: entry[1]["ayonto_savedon"], reverse=True)
    adopted = next((entry for entry in latest[:limit["adoptionCandidates"]] if alternatives_met(contract, scenario, entry[1])), None)
    if adopted is not None or field_state_of(scenario) is not None or record["plainText"] == "":
        return adopted
    # Step 4: a draft that fits and that step 3 did not adopt does not stand in the way of the creator's.
    creators = [entry for entry in fitting if (parts := entry[0].split("|"))[0] == "dn" and len(parts) == 5
                and [parts[1], parts[2], parts[4]] == [record["createdBy"], columns["ayonto_recordtable"], columns["ayonto_sourcefield"]]]
    of_creator = next(entry["name"] for entry in contract["adoption"]["alternatives"] if "C" in entry["checks"])
    return creators[0] if len(creators) == 1 and of_creator in alternatives_met(contract, scenario, creators[0][1]) else None


def adopted_by_save(contract: dict, scenario: dict, replaced: dict):
    """What a `draft.save` leaves of the living draft it replaces: the columns of the field state it becomes, or
    None (section 6.8.3).

    Only for a saved record, only if the new draft does not belong to the stored text, and only by the whole
    adoption rule (section 6.6).
    """
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    columns, record = scenario["request"]["columns"], scenario["before"]["hostRecord"]
    if "ayonto_recordid" not in columns or record is None:
        return None
    plain = record["plainText"].replace("\r\n", "\n").replace("\r", "\n")
    stored, state = plain_hash(plain), field_state_of(scenario)
    allowed = (
        columns["ayonto_plainhash"] != stored
        and units(plain) <= limit["markdownMaxLength"]
        and replaced["ayonto_plainhash"] == stored
        and bool(alternatives_met(contract, scenario, replaced))
        and (state is None or state["ayonto_plainhash"] != stored or state["ayonto_version"] == replaced.get("ayonto_version")))
    if not allowed:
        return None
    return {
        "ayonto_version": (state["ayonto_version"] if state else 0) + 1,
        "ayonto_markdown": replaced.get("ayonto_markdown"),
        **{column: replaced[column] for column in ("ayonto_plainhash", "ayonto_rulesversion", "ayonto_actoruserid", "ayonto_data")},
        "ayonto_savedon": scenario["now"],
        "ayonto_stalesince": None,
    }


def expected_read(contract: dict, scenario: dict):
    """What `field.read` answers and adopts: state (by `fieldStateRank`, section 6.8), version, editor, the
    number of the caller's own draft, and the draft it adopted as key and columns, or None (section 6.9)."""
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    before, now = scenario["before"], moment(scenario["now"])
    plain = before["hostRecord"]["plainText"].replace("\r\n", "\n").replace("\r", "\n")
    columns = scenario["request"]["columns"]
    state = field_state_of(scenario)
    too_long = units(plain) > limit["markdownMaxLength"]
    fits = state is not None and state["ayonto_plainhash"] == plain_hash(plain)
    has_markdown = state is not None and bool(state.get("ayonto_markdown"))
    version = state["ayonto_version"] if state else 0
    actor = state["ayonto_actoruserid"] if state else None
    adopted = None
    if not too_long and not fits:
        if has_markdown and plain == "":
            # Step 2: the read replaces the version by the empty one, and that one fits the empty text.
            fits, has_markdown, version, actor = True, False, version + 1, SYSTEM
        elif (adopted := late_adoption(contract, scenario)) is not None:
            fits, has_markdown, version, actor = True, bool(adopted[1].get("ayonto_markdown")), version + 1, adopted[1]["ayonto_actoruserid"]
    own_key = "|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"], scenario["caller"]["userId"]])
    sequence = next((row["columns"]["ayonto_sequence"] for row in before["rows"] if row["key"] == own_key and row["genuine"]
                     and moment(row["columns"]["ayonto_expireson"]) > now and (adopted is None or adopted[0] != own_key)), 0)
    stale_since = state.get("ayonto_stalesince") if state else None
    holds = {
        "plainTooLong": too_long,
        "noFieldState": state is None and adopted is None,
        "matches": fits,
        "emptyFieldState": not has_markdown,
        "staleTooLong": stale_since is not None and now - moment(stale_since) > timedelta(days=limit["staleVersionDays"]),
        "otherwise": True,
    }
    name = next(entry["state"] for entry in contract["fieldStateRank"] if holds[entry["when"]])
    return name, version, actor, sequence, adopted


def expected_cleanup(contract: dict, scenario: dict):
    """What a `cleanup.run` that works does, by the state before and the time (section 8.1).

    Returns the keys it deletes, the keys it empties, the state it leaves in
    the lock row and its answer. The two shares of a phase end it differently.
    A query that fills the share of rows to look at leaves the phase open, even
    with nothing behind it: the call cannot know. The share of rows to change
    stops it only at a further row that would have to be changed.
    """
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    cleanup = contract["cleanup"]
    before, now = scenario["before"], moment(scenario["now"])
    lock = next((row["columns"]["ayonto_data"] for row in before["rows"] if row["key"] == cleanup["lockKey"] and row["genuine"]), None)
    if lock is None:
        # No lock row, or a planted one: there has been no run yet.
        lock = {"runStartedOn": None, "runOpen": False, "cursors": {}, "lastCallOn": None, "lastFinishedOn": None}
    phases = [phase for phase in cleanup["phases"] if phase["availableFrom"] == MILESTONE]
    cursors = dict(lock["cursors"]) if lock["runOpen"] else {phase["name"]: "" for phase in phases}
    open_phases = [phase for phase in phases if phase["name"] in cursors]
    change_share = limit["cleanupRowsPerCall"] // max(len(open_phases), 1)
    look_share = limit["cleanupScanRowsPerCall"] // max(len(open_phases), 1)

    def dead(row: dict, reasons: list) -> bool:
        held = row["columns"]
        expires, stale, created = held.get("ayonto_expireson"), held.get("ayonto_stalesince"), held.get("createdon")
        holds = {
            "expired": expires is not None and moment(expires) <= now,
            "planted": row["genuine"] is False,
            "columnNotSupported": before["columnSupported"] is False,
            # The record a stale version points to is gone: a scenario of cleanup.run names no host record.
            "staleTooLong": stale is not None and now - moment(stale) > timedelta(days=limit["staleVersionDays"]),
            "noExpiryAndOld": expires is None and created is not None and now - moment(created) > timedelta(minutes=limit["requestTtlMinutes"]),
        }
        return any(holds[reason] for reason in reasons)

    deleted, emptied = [], []
    for phase in open_phases:
        prefixes = phase["keyPrefixes"]

        def place(row_key: str):
            return prefixes.index(row_key.split("|")[0]), row_key

        rows = sorted((row for row in before["rows"] if row["key"].split("|")[0] in prefixes), key=lambda row: place(row["key"]))
        cursor = cursors[phase["name"]]
        if cursor:
            rows = [row for row in rows if place(row["key"]) > place(cursor)]
        if phase["action"] == "empty":
            # The query of this phase asks for versions with Markdown and for planted rows alone.
            rows = [row for row in rows if row["columns"].get("ayonto_markdown") or row["genuine"] is False]
        changed = 0
        through = len(rows) < look_share
        for row in rows[:look_share]:
            if dead(row, phase["when"]):
                if changed == change_share:
                    through = False
                    break
                changed += 1
                (emptied if phase["action"] == "empty" and row["genuine"] else deleted).append(row["key"])
            cursor = row["key"]
        if through:
            del cursors[phase["name"]]
        else:
            cursors[phase["name"]] = cursor
    finished = not cursors
    left = {
        "runStartedOn": lock["runStartedOn"] if lock["runOpen"] else stamp(now),
        "runOpen": not finished,
        "cursors": cursors,
        "lastCallOn": stamp(now),
        "lastFinishedOn": stamp(now) if finished else lock["lastFinishedOn"],
    }
    return deleted, emptied, left, "finished" if finished else "running"


def scenario_problems(contract: dict, document: dict) -> list[str]:
    """Everything in the scenario file that the contract does not bear out."""
    problems: list[str] = []
    say = problems.append

    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    every_kind = {kind["name"]: kind for kind in contract["requestKinds"]}
    kinds = {name: kind for name, kind in every_kind.items() if kind["availableFrom"] == MILESTONE}
    row_kinds = {kind["name"]: kind for kind in contract["rowKinds"]}
    column_types = {column["logicalName"]: column["type"] for column in contract["columns"]}
    choices = {column: {entry["value"]: entry["name"] for entry in entries} for column, entries in contract["choices"].items()}
    request_row = contract["requestRow"]
    client_columns = request_row["clientColumns"]
    rejected_with = request_row["storedResult"]["rejectedWith"]
    writes = request_row["rejectionWrites"]["exceptions"]
    tolerated = request_row["toleratedDefaults"]
    directory_fields = ["name", "userId"]
    reactions = contract["client"]["reactions"]
    after_reread = reactions["afterReread"]
    not_sent = reactions["notSentInM1"]
    retry_codes = next(entry["codes"] for entry in reactions["classes"] if entry["name"] == "retryOnce")
    guard = contract["errors"]["guard"]
    #: The codes the creation of a request can end with, as an exception, in the order they are looked for.
    on_create = [entry["code"] for entry in guard if "Create" in entry["raisedOn"]]
    guard_order = contract["errors"]["guardOrder"] + [code for code in on_create if code not in contract["errors"]["guardOrder"]]

    # What the file has to cover: one scenario each, or an entry in leftOut.
    universe = (
        [f"class {entry['name']}" for entry in reactions["classes"]] + ["class default"]
        + [f"override {entry['request']}" for entry in reactions["overrides"]]
        + [f"afterFailed {entry['request']}" for entry in reactions["afterFailed"]]
        + [f"pageOff {case}" for case in reactions["pageOff"]]
        + [f"code {entry['code']}" for entry in guard]
        + [f"rereadOutcome {request} {line['name']}" for request, lines in after_reread.items() if request in every_kind for line in lines]
        # A request is sent once more after a first one that failed, and not after one that was rejected: both are shown.
        + [f"onceMore {request} {line['name']} after {first}" for request, lines in after_reread.items() if request in every_kind
           for line in lines if line["then"] == "sendOnceMore" for first in SESSION_FIRST]
        + ["rereadFailed", "reread pluginInactive"]
        + [f"follows: {case}" for case in FOLLOWS]
    )
    #: What no scenario can show, by the contract itself: nothing else may be left out.
    never_an_outcome = [f"code {entry['code']}" for entry in guard if "Create" not in entry["raisedOn"]] + [f"afterFailed {name}" for name in not_sent]
    covered: set = set()

    # The file.
    if list(document) != FILE_FIELDS:
        say(f"file: its fields are {FILE_FIELDS}")
        return problems
    if (document["contract"], document["schemaVersion"]) != (contract["contract"], contract["schemaVersion"]):
        say("file: contract and schemaVersion name the contract the scenarios are for")
    if not isinstance(document["description"], str) or not document["description"].strip():
        say("file: the description says what the file is")
    scenarios = document["scenarios"]
    if not isinstance(scenarios, list) or not scenarios:
        say("file: there are no scenarios")
        return problems
    names = [scenario.get("id") for scenario in scenarios if isinstance(scenario, dict)]
    for name in sorted({name for name in names if names.count(name) > 1}, key=str):
        say(f"{name}: the id is used twice")
    by_id = {scenario["id"]: scenario for scenario in scenarios if isinstance(scenario, dict) and isinstance(scenario.get("id"), str)}
    left_out = document["leftOut"]
    if not isinstance(left_out, list) or [entry for entry in left_out if not isinstance(entry, dict) or list(entry) != LEFT_OUT_FIELDS
                                           or not isinstance(entry["reason"], str) or not entry["reason"].strip()]:
        say(f"leftOut: an entry has {LEFT_OUT_FIELDS}: what is left out, and the reason")
        return problems
    left = [entry["item"] for entry in left_out]

    def rows_wrong(where: str, rows, before: bool) -> bool:
        """Says what is wrong with a list of rows. True if the list cannot be read further."""
        if not isinstance(rows, list):
            say(f"{where}: the rows are a list")
            return True
        broken = False
        keys = []
        for row in rows:
            if not isinstance(row, dict) or list(row) != ROW_FIELDS:
                say(f"{where}: a row has the fields {ROW_FIELDS}")
                broken = True
                continue
            kind, key, genuine, columns = (row[name] for name in ROW_FIELDS)
            keys.append(key)
            if kind not in row_kinds:
                say(f"{where}: {kind} is not a row kind")
                broken = True
                continue
            if not isinstance(key, str) or not any(re.fullmatch(key_pattern(form), key) for form in row_kinds[kind]["keyFormats"]):
                say(f"{where}: {key} is not a key of a {kind} row")
                broken = True
                continue
            if columns is None:
                if before or genuine is not None:
                    say(f"{where}: {key} without columns is a row that is gone, in after and with genuine null")
                    broken = broken or before
                continue
            if not isinstance(genuine, bool) or not isinstance(columns, dict) or (not before and genuine is not True):
                say(f"{where}: {key} says whether it is genuine and names its columns; what the plug-in leaves is genuine")
                broken = True
                continue
            if kind == "request" and genuine is not True:
                say(f"{where}: {key} is a request row and no service row: it belongs to its creator, and genuine is true")
            known = row_kinds[kind]["required"] + row_kinds[kind]["optional"] + SYSTEM_COLUMNS.get(kind, [])
            for column in columns:
                if column not in known:
                    say(f"{where}: {key} has the column {column}, which a {kind} row does not have")
            for column, value in columns.items():
                if column in JSON_COLUMNS and not isinstance(value, dict):
                    say(f"{where}: {key} gives {column} as an object")
                    broken = True
                if (column_types.get(column) == "datetime" or column in SYSTEM_COLUMNS.get(kind, [])) and value is not None and not is_time(value):
                    say(f"{where}: {key} gives {column} as a time in UTC")
                    broken = True
                if column in choices and value is not None and value not in choices[column]:
                    say(f"{where}: {key} gives {column} the value {value}, which the choice does not have (section 4)")
                    broken = True
                if column == "ayonto_actoruserid" and not is_identifier(value) and value != SYSTEM:
                    say(f"{where}: {key} names its editor by an id, or the SYSTEM user by the word {SYSTEM}")
                    broken = True
            if before:
                required = row_kinds[kind]["required"]
                if kind == "request":
                    written = [column for column in PROCESSED_COLUMNS if columns.get(column) is not None]
                    if len(written) not in (0, len(PROCESSED_COLUMNS)) or (not written and not is_time(columns.get("createdon"))):
                        say(f"{where}: {key} either has {PROCESSED_COLUMNS}, or it was created without the plug-in, has neither and names createdon")
                        broken = True
                    required = [column for column in required if column not in PROCESSED_COLUMNS]
                for column in required:
                    if columns.get(column) is None:
                        say(f"{where}: {key} lacks the required column {column}")
                        broken = True
        for key in sorted({key for key in keys if isinstance(key, str) and keys.count(key) > 1}):
            say(f"{where}: the key {key} is there twice")
        return broken

    def has_form(column: str, value) -> bool:
        """Whether a value of a request has the form and the range the guard asks for (sections 3 and 6.4)."""
        if column_types.get(column) == "int":
            return is_number(value, 1)
        if column in ("ayonto_recordid", "ayonto_draftid"):
            return is_identifier(value)
        if column in ("ayonto_recordtable", "ayonto_sourcefield"):
            return isinstance(value, str) and bool(re.fullmatch(NAME, value))
        if column == "ayonto_plainhash":
            return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-f]{64}", value))
        return isinstance(value, str)

    def is_directory(value: dict) -> bool:
        """Whether the data of a draft is what the guard lets through: the directory and nothing else (sections 5.3 and 6.4)."""
        entries = value.get("directory")
        return list(value) == ["directory"] and isinstance(entries, list) and len(entries) <= limit["directoryMaxEntries"] and not [
            entry for entry in entries if not isinstance(entry, dict) or sorted(entry) != directory_fields
            or not isinstance(entry["name"], str) or not 1 <= units(entry["name"]) <= 200 or not is_identifier(entry["userId"])]

    def unknown_settings(value: dict, path: str = "") -> list[str]:
        """The names in the data of `settings.save` section 9.2 does not have. A name with a dot is none of them: a dot parts the names of nested objects."""
        known = [setting["path"] for setting in contract["settings"]]
        found = []
        for name, held in value.items():
            here = path + name
            if "." in name or not [entry for entry in known if entry == here or entry.startswith(here + ".")]:
                found.append(here)
            elif here not in known and isinstance(held, dict):
                found += unknown_settings(held, here + ".")
        return found

    def field_of(scenario: dict):
        columns = scenario["request"]["columns"]
        return columns.get("ayonto_recordtable"), columns.get("ayonto_sourcefield")

    def filled(columns: dict) -> dict:
        """The columns of a row that hold something. In `after` an empty column is null, and before it is not named."""
        return {column: value for column, value in columns.items() if value is not None}

    def rows_before(scenario: dict) -> dict:
        return {row["key"]: (row["kind"], row["genuine"], filled(row["columns"])) for row in scenario["before"]["rows"]}

    def rows_left(scenario: dict) -> dict:
        """The rows a scenario leaves: its state before, with what `after` names laid over it."""
        rows = rows_before(scenario)
        for row in scenario.get("after") or []:
            if row["columns"] is None:
                rows.pop(row["key"], None)
            else:
                rows[row["key"]] = (row["kind"], True, filled({**rows.get(row["key"], (None, None, {}))[2], **row["columns"]}))
        return rows

    def continues(earlier: dict, later: dict) -> bool:
        """Whether `later` starts from what `earlier` left: the same host record, the same field, and its rows."""
        names = ("ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield")
        same_field = [earlier["request"]["columns"].get(name) for name in names] == [later["request"]["columns"].get(name) for name in names]
        same_record = earlier["before"]["hostRecord"] == later["before"]["hostRecord"]
        return same_field and same_record and rows_left(earlier) == rows_before(later)

    result_cases: dict = {}
    rejections: dict = {}
    #: The scenarios that went through and say what they left: what a chain is made of.
    whole: list = []
    timed_out: set = set()
    seen_transports: set = set()
    without_row: set = set()

    def check(scenario) -> None:
        """One scenario. It returns where the scenario cannot be read further."""
        name = scenario.get("id") if isinstance(scenario, dict) else None
        if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name):
            say(f"{name}: an id is lower case words joined by hyphens")
            return
        if [field for field in SCENARIO_FIELDS if field not in scenario] or [field for field in scenario if field not in SCENARIO_FIELDS + SCENARIO_OPTIONAL]:
            say(f"{name}: a scenario has {SCENARIO_FIELDS} and may have {SCENARIO_OPTIONAL}")
            return

        # The request.
        request = scenario["request"]
        if not isinstance(request, dict) or list(request) != REQUEST_FIELDS or not isinstance(request["columns"], dict):
            say(f"{name}: a request has {REQUEST_FIELDS}")
            return
        if request["kind"] not in kinds:
            say(f"{name}: {request['kind']} is not a request kind of {MILESTONE}")
            return
        kind, columns = kinds[request["kind"]], request["columns"]

        # Who runs it, and what is disturbed.
        runs, transport, fault, session = scenario["runs"], scenario.get("transport"), scenario.get("fault"), scenario.get("session")
        if not isinstance(runs, list) or not runs or [run for run in runs if run not in RUNS] or len(set(runs)) != len(runs):
            say(f"{name}: runs names who runs the scenario, out of {RUNS}")
            return
        if "transport" in scenario and transport not in TRANSPORTS:
            say(f"{name}: {transport} is not a disturbance; there are {TRANSPORTS}")
            return
        if "fault" in scenario and fault not in FAULTS:
            say(f"{name}: {fault} is not a fault; there are {sorted(FAULTS)}")
            return
        if "session" in scenario and (
            not isinstance(session, dict) or list(session) != SESSION_FIELDS
            or session["after"] not in every_kind or not isinstance(after_reread.get(session["after"]), list)
            or session["first"] not in SESSION_FIRST
            or not is_number(session["baseVersion"], 0) or not is_number(session["sequence"], 1) or not isinstance(session["markdown"], str)
            or not isinstance(session["remembered"], list) or [markdown for markdown in session["remembered"] if not isinstance(markdown, str)]
            or len(set(session["remembered"])) != len(session["remembered"]) or session["markdown"] in session["remembered"]
        ):
            say(f"{name}: a session has {SESSION_FIELDS}: the request the control reads after and how it ended ({SESSION_FIRST}), "
                "the version and number of its draft, its Markdown, and the other Markdown it remembers, each once")
            return
        if session is not None:
            # What was read with the version the draft rests on, and then each earlier draft (client.reactions.afterReread.remembered).
            read_first = 1 if session["baseVersion"] > 0 else 0
            if not read_first <= len(session["remembered"]) <= read_first + session["sequence"] - 1:
                say(f"{name}: a session remembers the Markdown it read with its base version, if there is one, and that of its earlier drafts: "
                    f"{read_first} to {read_first + session['sequence'] - 1} here, not {len(session['remembered'])}")
                return
        if session is not None and kind["name"] != "field.read":
            say(f"{name}: a session makes a field.read the reread after {session['after']}; {kind['name']} is no read")
            return
        web_only = transport is not None or "follows" in scenario or session is not None
        if kind["name"] in not_sent:
            if web_only or runs != ["organizationService"]:
                say(f"{name}: the control does not send {kind['name']} in {MILESTONE}: the fake of the organization service runs it alone")
        elif web_only != (runs == ["webApi"]):
            say(f"{name}: what only the control shows (transport, follows, session) is run by the Web API fake alone, and everything else by the fake of the organization service too")
        if not is_time(scenario["now"]):
            say(f"{name}: now is the plug-in time in UTC")
            return
        now = moment(scenario["now"])
        caller = scenario["caller"]
        if (not isinstance(caller, dict) or list(caller) != CALLER_FIELDS or not is_identifier(caller["userId"])
                or [field for field in CALLER_FIELDS[1:] if not isinstance(caller[field], bool)]):
            say(f"{name}: the caller has {CALLER_FIELDS}: an id and four rights")
            return

        expect = scenario["expect"]
        expect_fields = EXPECT_FIELDS + (EXPECT_WITH_SESSION if session is not None else [])
        if not isinstance(expect, dict) or list(expect) != expect_fields:
            say(f"{name}: the expectation has {EXPECT_FIELDS}, and with a session {EXPECT_WITH_SESSION} too")
            return
        outcome, code, result, output, reaction = (expect[field] for field in EXPECT_FIELDS)
        if outcome not in OUTCOMES:
            say(f"{name}: {outcome} is not an outcome; there are {OUTCOMES}")
            return

        # The columns of the request, and what about them breaks the form the guard asks for.
        needs = {entry["column"]: entry["need"] for entry in kind["input"]}
        breaks: list[str] = []
        unreadable = False
        for column, value in columns.items():
            if column in MAY_OVERRIDE:
                usual = {"ayonto_kind": next(value for value, row_kind in choices["ayonto_kind"].items() if row_kind == "request"),
                         "ayonto_schemaversion": contract["schemaVersion"], "ownerid": caller["userId"]}
                wrong = (value in [entry["value"] for entry in every_kind.values()] if column == "ayonto_requestkind" else value == usual[column])
                # null is a column that was not sent. An owner may be missing; of the others each is required.
                if wrong or (column == "ownerid" and not is_identifier(value)) or (column != "ownerid" and value is not None and not is_number(value, 0)):
                    say(f"{name}: {column} in a request is there to break the protocol: it names another value than the one who runs the scenario sets")
                    unreadable = True
            elif column in client_columns:
                say(f"{name}: {column} is one of the six columns of every request row; the one who runs the scenario sets it")
            elif column in JSON_COLUMNS and not isinstance(value, dict):
                say(f"{name}: the request gives {column} as an object")
                unreadable = True
            elif [entry for entry in tolerated if entry["column"] == column and same(entry["value"], value)]:
                # The platform may fill in this default before the guard runs: it counts as not sent (section 6.3).
                continue
            elif column not in needs:
                breaks.append(f"{kind['name']} does not take the column {column}")
            elif column not in JSON_COLUMNS and not has_form(column, value):
                breaks.append(f"{column} does not have the form or the range of section 3")
            elif column in JSON_COLUMNS and kind["name"] == "draft.save" and not is_directory(value):
                breaks.append(f"{column} of draft.save holds the directory and nothing else")
        missing = [column for column, need in needs.items() if need == "required" and column not in columns]
        either = [column for column, need in needs.items() if need == "oneOf"]
        if missing:
            breaks.append(f"the required column {missing[0]} is missing")
        if either and len([column for column in either if column in columns]) != 1:
            breaks.append(f"{kind['name']} needs exactly one of {either}")
        if unreadable:
            return
        if transport is not None or outcome == "notSent":
            overridden = [column for column in columns if column in MAY_OVERRIDE]
            wrong = (breaks[0] if breaks else f"{overridden[0]} breaks the protocol" if overridden
                     else f"the fault {fault} ends the creation with an exception" if fault is not None and transport != "retryFails" else None)
            if wrong:
                say(f"{name}: {wrong}; a request that is disturbed or not sent is one the guard lets through, and only retryFails takes a fault")
                return

        # The state before.
        before = scenario["before"]
        if not isinstance(before, dict) or list(before) != BEFORE_FIELDS or not isinstance(before["columnSupported"], bool):
            say(f"{name}: the state before has {BEFORE_FIELDS}")
            return
        record = before["hostRecord"]
        if record is not None and (
            not isinstance(record, dict) or list(record) != HOST_RECORD_FIELDS or not isinstance(record["plainText"], str)
            or not is_identifier(record["createdBy"]) or not is_identifier(record["modifiedBy"])
            or not is_time(record["createdOn"]) or not is_time(record["modifiedOn"])
        ):
            say(f"{name}: the host record is null or has {HOST_RECORD_FIELDS}")
            return
        if record is not None and "ayonto_recordid" not in columns:
            say(f"{name}: there is a host record, but the request names none")
        if rows_wrong(f"{name}, before", before["rows"], True):
            return
        for row in before["rows"]:
            key, held = row["key"], row["columns"]
            if row["kind"] == "draft" and row["genuine"]:
                user = held["ayonto_actoruserid"]
                keys = [f"d|{held['ayonto_recordtable']}|{held.get('ayonto_recordid')}|{held['ayonto_sourcefield']}|{user}",
                        f"dn|{user}|{held['ayonto_recordtable']}|{held.get('ayonto_draftid')}|{held['ayonto_sourcefield']}"]
                if key not in keys or ("ayonto_recordid" in held) == ("ayonto_draftid" in held):
                    say(f"{name}, before: the key {key} does not name what the columns of the draft name")
                if held["ayonto_size"] != draft_size(held):
                    say(f"{name}, before: the draft {key} has the size {draft_size(held)}: UTF-16 units of Markdown and ayonto_data, times two")
                if moment(held["ayonto_expireson"]) != moment(held["ayonto_savedon"]) + timedelta(hours=limit["draftTtlHours"]):
                    say(f"{name}, before: the draft {key} expires {limit['draftTtlHours']} hours after it was saved")
            if row["kind"] in ("settings", "fieldstate") and row["genuine"]:
                parts = [held["ayonto_recordtable"], held.get("ayonto_recordid"), held["ayonto_sourcefield"]]
                if key != "|".join([key.split("|")[0]] + [part for part in parts if part is not None]):
                    say(f"{name}, before: the key {key} does not name what the columns of the row name")
            if row["kind"] == "usage" and row["genuine"]:
                day = datetime.strptime(key.split("|")[2], "%Y%m%d").replace(tzinfo=timezone.utc)
                if key.split("|")[1] != held["ayonto_actoruserid"] or moment(held["ayonto_expireson"]) != day + timedelta(hours=limit["usageRowTtlHours"]):
                    say(f"{name}, before: the usage row {key} names its user and is dead {limit['usageRowTtlHours']} hours after its day began")
        marked = [(f"the row {row['key']}", row["columns"]) for row in before["rows"] if row["genuine"]] + [("the request", columns)]
        for where, held in marked:
            markdown, stored_hash = held.get("ayonto_markdown"), held.get("ayonto_plainhash")
            if (isinstance(markdown, str) and markdown and has_form("ayonto_plainhash", stored_hash)
                    and plain_hash(plain_text_of(markdown)) != stored_hash):
                say(f"{name}: the Markdown of {where} does not have the plain text its hash names; "
                    f"the scenarios format with {' '.join(MARKS)} alone, and without them a Markdown is its plain text")
        was = {row["key"]: row for row in before["rows"]}

        # What it follows: a page or a field that is off sends nothing.
        followed = None
        if "follows" in scenario:
            earlier = by_id.get(scenario["follows"]) if isinstance(scenario["follows"], str) else None
            followed = earlier["expect"].get("reaction") if earlier and isinstance(earlier.get("expect"), dict) else None
            if earlier is None or "follows" in earlier or followed not in ("pageOff", "fieldOff") or not isinstance(earlier.get("request"), dict):
                say(f"{name}: follows names a scenario of this file that switched the page or its field off")
                return
            silent = followed == "pageOff" or field_of(earlier) == field_of(scenario)
            if silent != (outcome == "notSent"):
                say(f"{name}: after {scenario['follows']} the control sends {'nothing' if silent else 'as usual'}: the page is off for every field, a field only for itself")
                return
            covered.add("follows: " + (FOLLOWS[0] if followed == "pageOff" else FOLLOWS[1] if silent else FOLLOWS[2]))
        elif outcome == "notSent":
            say(f"{name}: notSent needs follows: the scenario that switched the page or the field off")
            return

        # The code the creation ends with, in the order of the guard (section 6.4).
        causes: dict = {}
        if fault is not None:
            causes[FAULTS[fault]] = f"the fault {fault}"
        if "ayonto_schemaversion" in columns:
            causes["PROTOCOL_VERSION"] = "the schema version is missing or not the one of the contract"
        if "ayonto_kind" in columns or "ayonto_requestkind" in columns:
            causes["PROTOCOL_KIND"] = "the row is no request, or its request kind is missing or unknown"
        if breaks:
            causes["PROTOCOL_FIELDS"] = breaks[0]
        if "ownerid" in columns:
            causes["PROTOCOL_OWNER"] = "the row is meant for another owner"
        open_rows = [row for row in before["rows"] if row["kind"] == "request"
                     and (row["columns"].get("ayonto_expireson") is None or moment(row["columns"]["ayonto_expireson"]) > now)]
        if len(open_rows) >= limit[request_row["limit"]["name"]]:
            causes[request_row["limit"]["code"]] = f"{len(open_rows)} request rows of the caller have not expired"
        ends_with = next((entry for entry in guard_order if entry in causes), None)
        if outcome == "exception" and code not in on_create:
            say(f"{name}: {code} is not a code the creation of a request can end with (errors.guard, raisedOn)")
            return
        if transport == "retryFails":
            if ends_with not in retry_codes:
                say(f"{name}: retryFails needs a fault the control tries once more after: one that ends with one of {retry_codes}")
                return
        elif transport == "answerLost" and ends_with is not None:
            say(f"{name}: the creation of this request ends with {ends_with}, as an exception, and leaves no row whose answer could be lost: {causes[ends_with]}")
            return
        elif transport is None and outcome != "notSent":
            if ends_with is not None and (outcome, code) != ("exception", ends_with):
                say(f"{name}: the creation of this request ends with {ends_with}, as an exception: {causes[ends_with]}")
                return
            if ends_with is None and outcome == "exception":
                say(f"{name}: nothing in the scenario makes the creation of the request end with {code}")
                return

        # The expectation.
        wanted = expected_reaction(contract, kind["name"], outcome, code, transport, session is not None, followed)
        if reaction != wanted:
            say(f"{name}: after {code or outcome} the control reacts with {wanted} (client.reactions)")
        if session is not None:
            if transport == "pluginInactive":
                covered.add("reread pluginInactive")
            elif outcome != "done" and wanted == after_reread["rereadFailed"]:
                covered.add("rereadFailed")
        elif outcome != "notSent" and kind["name"] not in not_sent:
            # A code, a class and a page that is off count from a scenario nothing disturbs:
            # with a disturbance the outcome is what the control has in its hand, not what the request ends with.
            if code is not None and transport is None:
                group = reaction_class(contract, code)
                if wanted == (reactions["default"] if group == "default" else group):
                    covered.add(f"class {group}")
                if [entry for entry in reactions["overrides"] if entry["request"] == kind["name"] and group in entry["classes"]]:
                    covered.add(f"override {kind['name']}")
            if outcome == "exception" and transport is None:
                covered.add(f"code {code}")
                if code in reactions["pageOff"] and wanted == "pageOff":
                    covered.add(f"pageOff {code}")
            if transport == "pluginInactive":
                covered.add(f"pageOff {transport}")
            elif outcome == "failed":
                covered.add(f"afterFailed {kind['name']}")
        if transport is not None:
            seen_transports.add(transport)
            if outcome not in (("failed",) if transport in FAILING else ("done", "rejected")):
                say(f"{name}: an unanswered request, an inactive plug-in and a retry that fails end as failed; a lost answer is found by reading, "
                    "as a row that is done or rejected")
                return
        elif outcome == "failed":
            say(f"{name}: failed needs a disturbance of the transport")
        if not isinstance(output, dict):
            say(f"{name}: outputColumns is an object, empty if the row delivers none")
            return
        if outcome == "done":
            cases = kind.get("resultCases") or [{"when": {}, "fields": kind["result"], "outputColumns": kind["outputColumns"]}]
            if code is not None or not isinstance(result, dict):
                say(f"{name}: done has no code and a result")
                return
            fitting = [index for index, case in enumerate(cases)
                       if all(result.get(field) == value for field, value in case["when"].items())]
            if len(fitting) != 1 or list(result) != cases[fitting[0]]["fields"]:
                say(f"{name}: the result has exactly the fields of one result case of {kind['name']}, in the order of the contract")
                return
            if sorted(output) != sorted(cases[fitting[0]]["outputColumns"]):
                say(f"{name}: this result case delivers the columns {cases[fitting[0]]['outputColumns']}")
            if session is None and transport is None:
                result_cases.setdefault(kind["name"], set()).add(fitting[0])
        elif outcome == "rejected":
            if code not in kind["rejections"]:
                say(f"{name}: {kind['name']} does not reject with {code}")
                return
            if not isinstance(result, dict) or list(result) != rejected_with.get(code, []) or output:
                say(f"{name}: a rejection has an empty result and no output columns; only {sorted(rejected_with)} name {sorted(sum(rejected_with.values(), []))}")
            if transport is None:
                rejections.setdefault(kind["name"], []).append(code)
        else:
            if result is not None or output:
                say(f"{name}: {outcome} leaves no row: the result is null, and there are no output columns")
            if outcome != "exception" and code is not None:
                say(f"{name}: {outcome} has no code")
            if outcome == "failed" and transport == "unanswered" and session is None:
                timed_out.add(kind["name"])
        if session is not None:
            line = reread_outcome(contract, session, caller["userId"], result, output) if outcome == "done" else None
            then, hint = reread_effect(contract, session, line)
            if expect["afterReread"] != line:
                say(f"{name}: after this reread the control is at {line} (client.reactions.afterReread)")
            elif line is None and (expect["then"], expect["hint"]) != (None, None):
                say(f"{name}: a reread that delivers no result leaves the control at no line: then and hint are null")
            elif (expect["then"], expect["hint"]) != (then, hint):
                ended = "failed" if session["first"] == "failed" else "was rejected"
                say(f"{name}: at {line}, after a first request that {ended}, the control goes on with {then} and shows the hint {hint} "
                    "(client.reactions.afterReread, onceMore)")
            if line is not None:
                covered.add(f"rereadOutcome {session['after']} {line}")
                sends = next(entry["then"] for entry in after_reread[session["after"]] if entry["name"] == line) == "sendOnceMore"
                if sends:
                    covered.add(f"onceMore {session['after']} {line} after {session['first']}")

        # The state after.
        after = scenario.get("after")
        if "after" in scenario and web_only:
            say(f"{name}: after is what the plug-in leaves; the Web API fake has nothing to compare it with")
            return
        if "after" in scenario and outcome == "exception":
            say(f"{name}: an exception rolls everything back: there is no after")
            return
        if "after" in scenario and rows_wrong(f"{name}, after", after, False):
            return
        left_rows = {row["key"]: row["columns"] for row in after or []}
        for row in after or []:
            held = row["columns"] or {}
            markdown, stored_hash = held.get("ayonto_markdown"), held.get("ayonto_plainhash")
            if (isinstance(markdown, str) and markdown and has_form("ayonto_plainhash", stored_hash)
                    and plain_hash(plain_text_of(markdown)) != stored_hash):
                say(f"{name}, after: the Markdown of the row {row['key']} does not have the plain text its hash names")

        def unchanged(key: str, held) -> bool:
            """Whether a row of after says what the state before says already."""
            row = was.get(key)
            if held is None:
                return row is None
            return row is not None and row["genuine"] is True and all(row["columns"].get(column) == value for column, value in held.items())

        if outcome == "done" and not web_only:
            whole.append(scenario)

        if own := next((key for key in left_rows if key.startswith("r|") and key not in was), None):
            say(f"{name}: after names {own}, a request row that was not there: the own request row is never in after, expect speaks for it")

        # A rejection has written nothing, but for the one that locks the usage row first.
        if outcome == "rejected" and not web_only:
            wrote = writes.get(code)
            # The row that is locked is the caller's own of the day, not one of another user or another day.
            own = f"u|{caller['userId']}|{now.strftime('%Y%m%d')}"
            locked = [row for row in after or [] if wrote and row["kind"] == wrote["row"] and row["key"] == own and row["columns"] is not None]
            if wrote and (len(locked) != 1 or [column for column in wrote["columns"] if locked[0]["columns"].get(column) != stamp(now)]):
                say(f"{name}: {code} is the rejection that has written: after names the {wrote['row']} row with {wrote['columns']} at the time of the request")
            for row in after or []:
                held = row["columns"]
                if row in locked:
                    held = {column: value for column, value in held.items() if column not in wrote["columns"]}
                if not unchanged(row["key"], held):
                    say(f"{name}: a rejection writes nothing besides its own row (requestRow.rejectionWrites): {row['key']} is not as it was")

        # Whether the editor of the draft may, by the adoption rule (section 6.6): what is adopted, and what is denied for it.
        denied = {"draft.commit": "COMMIT_DENIED", "draft.bind": "BIND_DENIED"}.get(kind["name"])
        if denied and (outcome == "done" or code == denied):
            draft_key = ("|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"], caller["userId"]])
                         if kind["name"] == "draft.commit" else
                         "|".join(["dn", caller["userId"], columns["ayonto_recordtable"], columns["ayonto_draftid"], columns["ayonto_sourcefield"]]))
            draft = was.get(draft_key)
            if draft is None or not draft["genuine"] or moment(draft["columns"]["ayonto_expireson"]) <= now or record is None:
                say(f"{name}: {code or 'done'} needs a living draft {draft_key} and a host record: without them the request ends before the adoption rule")
                return
            met = alternatives_met(contract, scenario, draft["columns"])
            if bool(met) != (outcome == "done"):
                say(f"{name}: by the adoption rule the caller meets {met or 'no alternative'}: {kind['name']} ends with {'done' if met else denied} (section 6.6)")
                return

        # What a result says, worked out from the state before.
        if outcome != "done":
            return
        if kind["name"] == "settings.read":
            try:
                answer = expected_settings_result(contract, scenario)
            except ValueError as error:
                say(f"{name}: {error}")
                return
            if result != answer:
                say(f"{name}: settings.read answers {answer}")
            if settings_row_of(scenario) is None and not web_only:
                without_row.add(caller["admin"])
        if kind["name"] == "field.read":
            plain = record["plainText"] if record else None
            if plain is None or ("storedHash" in result and result["storedHash"] != plain_hash(plain)):
                say(f"{name}: storedHash is the hash of the plain text the host record holds")
                return
            if (result["state"] == "oversize") != (units(plain.replace("\r\n", "\n").replace("\r", "\n")) > limit["markdownMaxLength"]):
                say(f"{name}: oversize is the state of a plain text longer than {limit['markdownMaxLength']}, and of no other")
            state, version, actor, sequence, adopted = expected_read(contract, scenario)
            if result["state"] != state or result.get("version", version) != version or result.get("actorUserId", actor) != actor:
                say(f"{name}: by the state before, field.read answers {state} with version {version} and the editor {actor} (fieldStateRank)")
            if result.get("draftSequence", sequence) != sequence:
                say(f"{name}: draftSequence is the number of the caller's own living draft to this field, and 0 without one: {sequence}")
            state_key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
            held = (was.get(state_key) or {}).get("columns") or {}
            if "ayonto_markdown" in output and adopted is not None and output["ayonto_markdown"] != (adopted[1].get("ayonto_markdown") or ""):
                say(f"{name}: a field.read that adopts a draft delivers the Markdown of that draft: {adopted[0]}")
            if "ayonto_markdown" in output and version == held.get("ayonto_version") and output["ayonto_markdown"] != held.get("ayonto_markdown"):
                say(f"{name}: a field.read that leaves the version as it is delivers the Markdown the field state holds")
            marks = (state in ("stale", "oversize") and was.get(state_key, {}).get("genuine") is True
                     and bool(held.get("ayonto_markdown")) and held.get("ayonto_stalesince") is None)
            if marks and not web_only and (left_rows.get(state_key) or {}).get("ayonto_stalesince") != stamp(now):
                say(f"{name}: the first read that finds the version stale marks it: after names ayonto_stalesince at the time of the request")
            gone = sorted(key for key, row in left_rows.items() if row is None and key in was)
            if not web_only and (gone != ([adopted[0]] if adopted else [])
                                 or (adopted is not None and (left_rows.get(state_key) or {}).get("ayonto_version") != version)):
                say(f"{name}: by the state before, field.read adopts {adopted[0] if adopted else 'no draft'}: after names the draft it adopted as gone, "
                    "with the field state it became, and no other row as gone (section 6.9)")
        if kind["name"] == "draft.save":
            fits = record is not None and columns["ayonto_plainhash"] == plain_hash(record["plainText"])
            if (result["expiresOn"], result["sequence"], result["matchesStored"]) != (
                    stamp(now + timedelta(hours=limit["draftTtlHours"])), columns["ayonto_sequence"], fits):
                say(f"{name}: draft.save answers the sequence it was sent, the expiry {limit['draftTtlHours']} hours from now, and whether the hash fits the stored text")
            if web_only:
                return
            size = draft_size(columns)
            draft_key = ("|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"], caller["userId"]])
                         if "ayonto_recordid" in columns else
                         "|".join(["dn", caller["userId"], columns["ayonto_recordtable"], columns["ayonto_draftid"], columns["ayonto_sourcefield"]]))
            saved = left_rows.get(draft_key) or {}
            if saved.get("ayonto_size") != size or saved.get("ayonto_sequence") != columns["ayonto_sequence"]:
                say(f"{name}: after names the draft that was saved, with its size")
            if "ayonto_data" not in columns and saved.get("ayonto_data") != EMPTY_DATA:
                say(f"{name}: without ayonto_data the plug-in stores {compact(EMPTY_DATA)}, and after names it")
            replaced = was.get(draft_key)
            alive = replaced is not None and replaced["genuine"] and moment(replaced["columns"]["ayonto_expireson"]) > now
            growth = size - (replaced["columns"]["ayonto_size"] if alive else 0)
            usage_key = f"u|{caller['userId']}|{now.strftime('%Y%m%d')}"
            used = was.get(usage_key)
            amount = used["columns"]["ayonto_size"] if used is not None and used["genuine"] else 0
            counted = left_rows.get(usage_key)
            if growth > 0 and (counted is None or (counted.get("ayonto_size"), counted.get("ayonto_savedon")) != (amount + growth, stamp(now))):
                say(f"{name}: the draft grows by {growth}: after names the usage row with {amount + growth} and the time of the request")
            if growth <= 0 and usage_key in left_rows and not unchanged(usage_key, counted):
                say(f"{name}: a draft that does not grow leaves the usage row as it was")
            # What it replaces becomes the version first, or the field state is not touched.
            state_key = "|".join(["f", columns["ayonto_recordtable"], columns.get("ayonto_recordid", ""), columns["ayonto_sourcefield"]])
            becomes = adopted_by_save(contract, scenario, replaced["columns"]) if alive else None
            if becomes is not None and left_rows.get(state_key) != becomes:
                say(f"{name}: the replaced draft belongs to the stored text and the new one does not: after names the field state it becomes, "
                    f"with version {becomes['ayonto_version']} (section 6.8.3)")
            if becomes is None and state_key in left_rows and not unchanged(state_key, left_rows[state_key]):
                say(f"{name}: this draft.save adopts nothing, and the field state stays as it was (section 6.8.3)")
        if kind["name"] == "draft.commit":
            state_key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
            draft_key = "|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"], caller["userId"]])
            based_on = was[state_key]["columns"]["ayonto_version"] if state_key in was and was[state_key]["genuine"] else 0
            if result["version"] != based_on + 1:
                say(f"{name}: draft.commit answers the version of the field state plus one, and 1 without a genuine field state")
            if not web_only and ((left_rows.get(state_key) or {}).get("ayonto_version") != result["version"] or left_rows.get(draft_key, 0) is not None):
                say(f"{name}: after shows what adopting does: the field state has the new version, and the draft is gone")
        if kind["name"] == "draft.bind":
            if not is_number(result["version"], 0):
                say(f"{name}: draft.bind answers a version: a number, 0 if it adopted nothing")
                return
            if result["bound"] is not True or result["images"] != 0 or (result["committed"] is True) != (result["version"] > 0):
                say(f"{name}: draft.bind answers bound, no images before M3, and a version exactly if it adopted")
            unbound_key = "|".join(["dn", caller["userId"], columns["ayonto_recordtable"], columns["ayonto_draftid"], columns["ayonto_sourcefield"]])
            state, own = field_state_of(scenario), was[unbound_key]["columns"]
            plain = record["plainText"].replace("\r\n", "\n").replace("\r", "\n")
            fits = own["ayonto_plainhash"] == plain_hash(plain)
            current = state is None or state["ayonto_plainhash"] != plain_hash(plain) or state["ayonto_version"] == own.get("ayonto_version")
            version = (state["ayonto_version"] if state else 0) + 1 if fits and current and units(plain) <= limit["markdownMaxLength"] else 0
            if result["version"] != version:
                say(f"{name}: draft.bind adopts exactly if the other conditions of the adoption rule hold as well, and answers the version {version}")
            if not web_only and left_rows.get(unbound_key, 0) is not None:
                say(f"{name}: a bound draft no longer runs under its draftId: after names {unbound_key} as gone")
        if kind["name"] == "settings.save":
            stored = settings_row_of(scenario)
            if result["version"] != (stored["columns"]["ayonto_version"] if stored else 0) + 1:
                say(f"{name}: settings.save answers the counter of the settings row plus one, and 1 without a genuine row")
            settings_key = f"s|{columns['ayonto_recordtable']}|{columns['ayonto_sourcefield']}"
            if (left_rows.get(settings_key) or {}).get("ayonto_version") != result["version"]:
                say(f"{name}: after names the settings row that was saved, with its counter")
            if unknown := unknown_settings(columns["ayonto_data"]):
                say(f"{name}: section 9.2 has no setting {unknown[0]}: settings.save ends with SETTINGS_INVALID")
        if kind["name"] == "cleanup.run":
            counts = [result["deleted"], result["emptied"]]
            if (result["state"] not in ("running", "finished", "skipped") or [n for n in counts if not is_number(n, 0)]
                    or (result["state"] == "skipped" and counts != [0, 0])):
                say(f"{name}: cleanup.run answers running, finished or skipped and two counts; a skipped call did nothing")
                return
            lock_key = contract["cleanup"]["lockKey"]
            lock = was[lock_key]["columns"]["ayonto_data"] if lock_key in was and was[lock_key]["genuine"] else None
            state_fields = [entry["name"] for entry in contract["cleanup"]["state"]]
            if lock is not None and (list(lock) != state_fields or not isinstance(lock["runOpen"], bool) or not isinstance(lock["cursors"], dict)
                                     or [field for field in state_fields if field.endswith("On") and lock[field] is not None and not is_time(lock[field])]):
                say(f"{name}, before: the lock row holds the state of the run as {state_fields} (section 8.1)")
                return
            rests = lock is not None and (
                (not lock["runOpen"] and lock["runStartedOn"] is not None
                 and apart(now, lock["runStartedOn"]) < timedelta(minutes=limit["cleanupIntervalMinutes"]))
                or (lock["lastCallOn"] is not None and apart(now, lock["lastCallOn"]) < timedelta(seconds=limit["cleanupCallGapSeconds"]))
            )
            if rests != (result["state"] == "skipped"):
                say(f"{name}: cleanup.run is skipped exactly if no run is open and the last began less than {limit['cleanupIntervalMinutes']} minutes away, "
                    f"or the last call that worked began less than {limit['cleanupCallGapSeconds']} s away, in either direction")
            if web_only:
                return
            if rests:
                if [key for key, held in left_rows.items() if not unchanged(key, held)]:
                    say(f"{name}: a skipped call writes nothing: after names rows as they were")
                return
            deleted = [key for key, held in left_rows.items() if held is None and key in was]
            emptied = [key for key, held in left_rows.items() if held is not None and key.startswith("f|") and "ayonto_markdown" in held
                       and held["ayonto_markdown"] is None and key in was and was[key]["columns"].get("ayonto_markdown")]
            if counts != [len(deleted), len(emptied)] or left_rows.get(lock_key) is None:
                say(f"{name}: after names the lock row and every row the call deleted or emptied: {len(deleted)} deleted and {len(emptied)} emptied are named")
                return
            # The same, worked out from the state before and the time: which rows are dead, how far the shares reach, what the run is at.
            dead, cleared, state_left, answer = expected_cleanup(contract, scenario)
            if (sorted(deleted), sorted(emptied), left_rows[lock_key].get("ayonto_data"), result["state"]) != (sorted(dead), sorted(cleared), state_left, answer):
                say(f"{name}: by the state before and the time, cleanup.run deletes {sorted(dead)}, empties {sorted(cleared)}, "
                    f"answers {answer} and leaves the state {state_left} in the lock row (section 8.1)")

    for scenario in scenarios:
        try:
            check(scenario)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError) as error:
            # A scenario that is spoilt in a way no rule above names still ends with a sentence, not with a traceback.
            name = scenario.get("id") if isinstance(scenario, dict) else None
            say(f"{name}: the scenario cannot be checked to its end: a value is missing or has a form the format does not lay down "
                f"({type(error).__name__}: {error})")

    # What the file covers (fakes.scenarioFormat.covers).
    for kind in kinds.values():
        wanted_cases = range(len(kind["resultCases"])) if kind.get("resultCases") else [0]
        for index in wanted_cases:
            if index not in result_cases.get(kind["name"], set()):
                say(f"coverage: {kind['name']} has no scenario for its result case {index + 1}")
        steps = [entry["rejection"] for entry in kind["order"]]
        for code in kind["rejections"]:
            if rejections.get(kind["name"], []).count(code) < steps.count(code):
                say(f"coverage: {kind['name']} rejects with {code} at {steps.count(code)} step(s) and needs a scenario for each")
        if kind["name"] in reactions["kinds"] and kind["name"] not in timed_out:
            say(f"coverage: {kind['name']} has no scenario that stays unanswered")
    for admin in (False, True):
        if admin not in without_row:
            say(f"coverage: settings.read without a settings row is missing for admin = {admin}")
    for transport in TRANSPORTS:
        if transport not in seen_transports:
            say(f"coverage: no scenario has the disturbance {transport}")
    # What the control stores on load (client.storeOnLoad), as four scenarios that each start from what the one before left.
    def asked(scenario: dict, column: str):
        return scenario["request"]["columns"].get(column)

    def answered(scenario: dict, field: str):
        return scenario["expect"]["result"].get(field)

    by_kind = {name: [scenario for scenario in whole if scenario["request"]["kind"] == name] for name in ("field.read", "draft.save", "draft.commit")}
    # A read that withheld the Markdown names no version (result case 3), so it cannot begin a chain:
    # the draft that follows has to rest on the version that was read.
    # The chain begins where the control may store at all: the read names no living draft of the caller's own
    # (client.storeOnLoad.ownDraft), and the draft.save that follows carries the next number, which is the first.
    own_draft = contract["client"]["storeOnLoad"]["ownDraft"]

    chains = [
        (stale, save, commit, current)
        for stale in by_kind["field.read"]
        if answered(stale, "state") == "stale"
        and same(answered(stale, own_draft["field"]), own_draft["is"])
        for save in by_kind["draft.save"]
        if continues(stale, save) and save["caller"] == stale["caller"]
        and asked(save, "ayonto_plainhash") == answered(stale, "storedHash") and asked(save, "ayonto_version") == answered(stale, "version")
        and same(asked(save, "ayonto_sequence"), own_draft["is"] + 1)
        for commit in by_kind["draft.commit"]
        if continues(save, commit) and commit["caller"] == save["caller"] and asked(commit, "ayonto_sequence") == asked(save, "ayonto_sequence")
        for current in by_kind["field.read"]
        if continues(commit, current) and answered(current, "state") == "current" and answered(current, "version") == answered(commit, "version")
        and current["expect"]["outputColumns"].get("ayonto_markdown") == asked(save, "ayonto_markdown")
    ]
    if not chains:
        say("coverage: there is no chain from stale to current (client.storeOnLoad): a field.read that answers stale with its Markdown "
            "and names no draft of the caller's own, the draft.save with the next sequence number and the draft.commit of the same caller "
            "that store what was carried over, and a field.read that answers current with that Markdown, each starting from the rows "
            "and the host record the one before left")

    for item in sorted({item for item in left if left.count(item) > 1}, key=str):
        say(f"leftOut: {item} is there twice")
    for item in left:
        if item not in universe:
            say(f"leftOut: {item} is nothing the contract asks a scenario for")
        elif item not in never_an_outcome:
            say(f"leftOut: {item} has to have a scenario; only what no request can end with may be left out: {never_an_outcome}")
    for item in universe:
        if item not in covered and item not in left:
            say(f"coverage: there is no scenario for {item}, and leftOut does not name it")
    return problems


class TheScenariosAgreeWithTheContract(unittest.TestCase):
    def test_the_file_is_there_under_the_name_the_contract_gives(self):
        self.assertEqual(load_contract()["fakes"]["scenarios"], SCENARIOS_PATH.relative_to(ROOT).as_posix())
        self.assertTrue(SCENARIOS_PATH.is_file(), "testvectors/text-protocol.json is missing")

    def test_the_scenarios_have_the_form_the_contract_lays_down(self):
        form = load_contract()["fakes"]["scenarioFormat"]
        read_by = {
            "file": FILE_FIELDS, "leftOut": LEFT_OUT_FIELDS, "scenario": SCENARIO_FIELDS, "scenarioOptional": SCENARIO_OPTIONAL, "runs": RUNS,
            "caller": CALLER_FIELDS, "request": REQUEST_FIELDS, "requestMayOverride": MAY_OVERRIDE, "before": BEFORE_FIELDS,
            "hostRecord": HOST_RECORD_FIELDS, "row": ROW_FIELDS, "expect": EXPECT_FIELDS, "expectWithSession": EXPECT_WITH_SESSION,
            "outcomes": OUTCOMES, "transports": TRANSPORTS, "faults": FAULTS, "session": SESSION_FIELDS, "sessionFirst": SESSION_FIRST,
            "system": SYSTEM,
        }
        # Every part of the format but what the file covers, which the check works through itself.
        self.assertEqual(sorted(read_by), sorted(name for name in form if name != "covers"))
        for name, value in read_by.items():
            with self.subTest(name):
                self.assertEqual(form[name], value)

    def test_the_disturbances_that_fail_are_disturbances(self):
        self.assertEqual([], [name for name in FAILING if name not in TRANSPORTS])
        self.assertEqual(sorted(SYSTEM_COLUMNS), sorted(name for name in SYSTEM_COLUMNS if name in {kind["name"] for kind in load_contract()["rowKinds"]}))
        self.assertEqual(PROCESSED_COLUMNS, [name for name in load_contract()["requestRow"]["pluginColumns"] if name in PROCESSED_COLUMNS])

    def test_the_file_agrees_with_the_contract(self):
        self.assertEqual(scenario_problems(load_contract(), load_scenarios()), [])

    def test_the_hash_is_the_one_of_the_contract(self):
        for vector in load_contract()["plainHash"]["vectors"]:
            text = "".join(chr(unit) for unit in vector["codeUnits"]) if "codeUnits" in vector else vector["text"]
            self.assertEqual(plain_hash(text), vector["hash"], vector["name"])

    def test_the_values_are_ones_every_runner_writes_the_same_way(self):
        """JSON columns are written without white space when a scenario is run.

        The size of a draft counts that text, so it must not depend on who writes
        it: only ASCII, and none of the characters a JSON writer may escape.
        """
        for scenario in load_scenarios()["scenarios"]:
            for row in scenario["before"]["rows"] + [{"columns": scenario["request"]["columns"], "kind": "draft"}]:
                data = (row["columns"] or {}).get("ayonto_data")
                if row["kind"] == "draft" and data is not None:
                    self.assertRegex(compact(data), r"^[\x20-\x7e]*$", scenario["id"])
                    self.assertNotRegex(compact(data), r"[<>&+'/\\]", scenario["id"])


class EveryKindOfMistakeIsReported(unittest.TestCase):
    """A check that has only ever seen a correct file proves nothing."""

    OTHER = "22222222-2222-4222-8222-222222222222"

    @classmethod
    def setUpClass(cls):
        cls.contract = load_contract()
        cls.document = load_scenarios()

    def scenario(self, document: dict, name: str) -> dict:
        return next(scenario for scenario in document["scenarios"] if scenario["id"] == name)

    def row(self, scenario: dict, kind: str, where: str = "before") -> dict:
        rows = scenario["before"]["rows"] if where == "before" else scenario["after"]
        return next(row for row in rows if row["kind"] == kind)

    def assertReported(self, spoil, words: str):
        document = copy.deepcopy(self.document)
        spoil(document)
        problems = scenario_problems(self.contract, document)
        self.assertTrue([problem for problem in problems if words in problem], f"nothing says '{words}': {problems[:3]}")

    def assertAllReported(self, slips):
        """`slips` maps the words a problem has to carry to what spoils the file, or pairs them where words repeat."""
        for words, spoil in slips.items() if isinstance(slips, dict) else slips:
            with self.subTest(words):
                self.assertReported(spoil, words)

    def test_the_file_itself_is_what_the_spoilt_copies_start_from(self):
        self.assertEqual([], scenario_problems(self.contract, self.document))

    def test_a_spoilt_file(self):
        self.assertAllReported({
            "its fields are": lambda d: d.update(extra=1),
            "name the contract": lambda d: d.update(schemaVersion=2),
            "says what the file is": lambda d: d.update(description=" "),
            "there are no scenarios": lambda d: d.update(scenarios=[]),
            "the id is used twice": lambda d: d["scenarios"].append(copy.deepcopy(d["scenarios"][0])),
            "lower case words joined by hyphens": lambda d: d["scenarios"][0].update(id="Settings Read"),
        })

    def test_a_spoilt_list_of_what_is_left_out(self):
        self.assertAllReported([
            ("leftOut: an entry has", lambda d: d["leftOut"][0].update(reason=" ")),
            ("leftOut: an entry has", lambda d: d["leftOut"][0].pop("reason")),
            ("leftOut: an entry has", lambda d: d.update(leftOut={})),
            ("leftOut: code PROTOCOL_WRITE is there twice", lambda d: d["leftOut"].append({"item": "code PROTOCOL_WRITE", "reason": "Once more."})),
            ("leftOut: class soon is nothing the contract asks a scenario for", lambda d: d["leftOut"].append({"item": "class soon", "reason": "No such class."})),
            # Listing something is no way around a scenario for it.
            ("leftOut: class retryOnce has to have a scenario", lambda d: d["leftOut"].append({"item": "class retryOnce", "reason": "Too much work."})),
            ("leftOut: code PROTOCOL_OWNER has to have a scenario", lambda d: d["leftOut"].append({"item": "code PROTOCOL_OWNER", "reason": "Rare."})),
            ("there is no scenario for code PROTOCOL_RESTORE, and leftOut does not name it", lambda d: d.update(leftOut=d["leftOut"][:-1])),
            ("there is no scenario for afterFailed settings.save, and leftOut does not name it", lambda d: d.update(leftOut=d["leftOut"][1:])),
        ])

    def test_a_spoilt_scenario(self):
        s = self.scenario
        self.assertAllReported({
            "a scenario has": lambda d: s(d, "draft-save").update(expected={}),
            "runs names who runs": lambda d: s(d, "draft-save").update(runs=["webApi", "browser"]),
            "is not a disturbance": lambda d: s(d, "transport-answer-lost").update(transport="slow"),
            "is not a fault": lambda d: s(d, "exception-internal").update(fault="diskFull"),
            "now is the plug-in time": lambda d: s(d, "draft-save").update(now="2026-12-22 19:30"),
            "an id and four rights": lambda d: s(d, "draft-save")["caller"].update(hostWrite="yes"),
            "a request has": lambda d: s(d, "draft-save")["request"].update(columns=[]),
            "is not a request kind of M1": lambda d: s(d, "draft-save")["request"].update(kind="mention.register"),
            "the expectation has": lambda d: s(d, "draft-save")["expect"].pop("reaction"),
            "is not an outcome": lambda d: s(d, "draft-save")["expect"].update(outcome="ok"),
            "one of the six columns": lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_key="r|00000000-0000-4000-8000-000000000001"),
            "the request gives ayonto_data as an object": lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_data="{}"),
            "the state before has": lambda d: s(d, "draft-save")["before"].update(columnSupported="yes"),
            "the host record is null or has": lambda d: s(d, "draft-save")["before"]["hostRecord"].update(modifiedOn="yesterday"),
            "but the request names none": lambda d: s(d, "settings-read-enabled")["before"].update(hostRecord=copy.deepcopy(s(d, "draft-save")["before"]["hostRecord"])),
        })

    def test_who_runs_a_scenario(self):
        s = self.scenario
        alone = "is run by the Web API fake alone"
        self.assertAllReported([
            (alone, lambda d: s(d, "transport-answer-lost").update(runs=["organizationService", "webApi"])),
            (alone, lambda d: s(d, "page-off-no-cleanup").update(runs=["organizationService", "webApi"])),
            (alone, lambda d: s(d, "reread-commit-not-adopted").update(runs=["organizationService", "webApi"])),
            (alone, lambda d: s(d, "draft-save").update(runs=["webApi"])),
            # The control sends no settings.save in M1, so the Web API fake has nothing to answer.
            ("the fake of the organization service runs it alone", lambda d: s(d, "settings-save-enable").update(runs=["organizationService", "webApi"])),
            ("the fake of the organization service runs it alone", lambda d: s(d, "settings-save-enable").update(runs=["webApi"], transport="unanswered")),
        ])

    def test_a_spoilt_session(self):
        s = self.scenario
        form = "a session has"
        self.assertAllReported([
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(sequence=0)),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(baseVersion=-1)),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(baseVersion=True)),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(markdown=None)),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(after="draft.save")),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(after="classesThatApply")),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].pop("markdown")),
            # How the first request ended: it failed, or it was rejected.
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(first="lost")),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(first=None)),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].pop("first")),
            # What the session remembers besides: Markdown, each once, and not the one it holds now.
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(remembered=None)),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(remembered=[7])),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].pop("remembered")),
            (form, lambda d: s(d, "reread-commit-own-earlier-adopted")["session"].update(remembered=["**Hallo** Welt", "**Hallo** Welt"])),
            (form, lambda d: s(d, "reread-commit-not-adopted")["session"].update(remembered=["**Hallo** *Welt*"])),
            # The Markdown read with the base version comes first, and then no more than the drafts before this one.
            ("1 to 2 here, not 0", lambda d: s(d, "reread-commit-not-adopted")["session"].update(remembered=[])),
            ("1 to 2 here, not 3", lambda d: s(d, "reread-commit-second-window")["session"]["remembered"].append("Hallo neue Welt")),
            ("0 to 1 here, not 2", lambda d: s(d, "reread-bind-not-bound")["session"].update(remembered=["**Hallo**", "Hallo"])),
            ("1 to 1 here, not 2", lambda d: s(d, "reread-commit-second-window")["session"].update(sequence=1)),
            ("draft.commit is no read", lambda d: s(d, "reread-commit-not-adopted")["request"].update(kind="draft.commit")),
            ("the expectation has", lambda d: s(d, "reread-commit-not-adopted")["expect"].pop("afterReread")),
            ("the expectation has", lambda d: s(d, "reread-commit-not-adopted")["expect"].pop("then")),
            ("the expectation has", lambda d: s(d, "reread-commit-not-adopted")["expect"].pop("hint")),
            ("the expectation has", lambda d: s(d, "field-read-current")["expect"].update(afterReread=None)),
            ("the expectation has", lambda d: s(d, "field-read-current")["expect"].update(afterReread=None, then=None, hint=None)),
        ])

    def test_the_outcome_of_a_reread(self):
        s = self.scenario
        words = "after this reread the control is at"
        self.assertAllReported([
            (words + " notAdopted", lambda d: s(d, "reread-commit-not-adopted")["expect"].update(afterReread="ownAdopted")),
            # The formatting of the session must not be lost: the own draft is still there.
            (words + " notAdopted", lambda d: s(d, "reread-commit-not-adopted")["expect"].update(afterReread="noOwnDraft")),
            (words + " noOwnDraft", lambda d: s(d, "reread-commit-not-adopted")["session"].update(sequence=3)),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-not-adopted")["session"].update(baseVersion=4, remembered=["Hallo Welt"])),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-own-adopted")["session"].update(markdown="**Hallo**")),
            (words + " otherState", lambda d: s(d, "reread-commit-other-state")["expect"].update(afterReread="notAdopted")),
            (words + " notBound", lambda d: s(d, "reread-bind-not-bound")["expect"].update(afterReread="bound")),
            (words + " bound", lambda d: s(d, "reread-bind-bound")["expect"].update(afterReread="otherState")),
            (words + " None", lambda d: s(d, "reread-unanswered")["expect"].update(afterReread="otherState")),
            (words + " None", lambda d: s(d, "reread-column-switched-off")["expect"].update(afterReread="noOwnDraft")),
            (words + " None", lambda d: s(d, "reread-plugin-inactive")["expect"].update(afterReread="otherState")),
            # The Markdown decides, not the editor: a version above the base with the Markdown of the session is adopted.
            (words + " ownAdopted", lambda d: s(d, "reread-commit-same-markdown-of-other")["expect"].update(afterReread="foreignVersion")),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-same-markdown-of-other")["session"].update(markdown="**Hallo**")),
            # An earlier draft of the session whose answer was lost is no foreign version.
            (words + " ownEarlierAdopted", lambda d: s(d, "reread-commit-own-earlier-adopted")["expect"].update(afterReread="foreignVersion")),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-own-earlier-adopted")["session"].update(remembered=["**Hallo** Welt"])),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-own-earlier-adopted")["session"].update(remembered=["**Hallo**"])),
            # The same for a draft whose request went through, and for the Markdown the session read with its base version.
            (words + " foreignVersion", lambda d: s(d, "reread-commit-second-window")["session"].update(remembered=["**Hallo** Welt"])),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-version-as-read")["session"].update(remembered=["**Hallo**"])),
            (words + " ownEarlierAdopted", lambda d: s(d, "reread-commit-version-as-read")["expect"].update(afterReread="foreignVersion")),
            (words + " ownEarlierAdopted", lambda d: s(d, "reread-bind-own-earlier-adopted")["expect"].update(afterReread="ownAdopted")),
            (words + " foreignVersion", lambda d: s(d, "reread-bind-own-earlier-adopted")["session"].update(remembered=[])),
            # What the session holds now comes first: the line that keeps on, not the one that saves again.
            (words + " ownAdopted", lambda d: s(d, "reread-commit-own-earlier-adopted")["session"].update(
                markdown="**Hallo** *Welt*", remembered=["**Hallo** Welt"])),
            # A text that is too long has a line of its own; a version that is withheld has not.
            (words + " oversize", lambda d: s(d, "reread-commit-oversize")["expect"].update(afterReread="otherState")),
            (words + " oversize", lambda d: s(d, "reread-bind-oversize")["expect"].update(afterReread="otherState")),
            (words + " otherState", lambda d: s(d, "reread-bind-other-state")["expect"].update(afterReread="oversize")),
            (words + " otherState", lambda d: s(d, "reread-commit-other-state")["expect"].update(afterReread="oversize")),
        ])
        # The scenario for the Markdown of the session under another editor is one: the editor is not the caller.
        other = s(self.document, "reread-commit-same-markdown-of-other")
        self.assertNotEqual(other["caller"]["userId"], other["expect"]["result"]["actorUserId"])
        self.assertEqual(other["session"]["markdown"], other["expect"]["outputColumns"]["ayonto_markdown"])
        self.assertGreater(other["expect"]["result"]["version"], other["session"]["baseVersion"])
        # The scenarios for an earlier draft remember a Markdown the session no longer holds, and that one is delivered.
        for name in ("reread-commit-own-earlier-adopted", "reread-bind-own-earlier-adopted", "reread-commit-second-window", "reread-commit-version-as-read"):
            earlier = s(self.document, name)
            self.assertIn(earlier["expect"]["outputColumns"]["ayonto_markdown"], earlier["session"]["remembered"], name)
            self.assertNotEqual(earlier["expect"]["outputColumns"]["ayonto_markdown"], earlier["session"]["markdown"], name)

    def test_what_follows_a_reread(self):
        s = self.scenario
        goes = "the control goes on with "
        again = "saveWithNextChange and shows the hint notSaved"
        once = "sendOnceMore and shows the hint none"
        self.assertAllReported([
            # A second request follows a first one that failed, and none follows one that was rejected with a code.
            ("after a first request that was rejected, " + goes + again, lambda d: s(d, "reread-commit-not-adopted-after-code")["expect"].update(
                then="sendOnceMore", hint="none")),
            ("after a first request that was rejected, " + goes + again, lambda d: s(d, "reread-commit-not-adopted")["session"].update(first="rejected")),
            ("after a first request that failed, " + goes + once, lambda d: s(d, "reread-commit-not-adopted-after-code")["session"].update(first="failed")),
            ("after a first request that failed, " + goes + once, lambda d: s(d, "reread-commit-not-adopted")["expect"].update(
                then="saveWithNextChange", hint="notSaved")),
            ("after a first request that was rejected, " + goes + again, lambda d: s(d, "reread-bind-not-bound-after-code")["expect"].update(
                then="sendOnceMore", hint="none")),
            ("after a first request that was rejected, " + goes + again, lambda d: s(d, "reread-bind-not-bound")["session"].update(first="rejected")),
            ("after a first request that failed, " + goes + once, lambda d: s(d, "reread-bind-not-bound-after-code")["session"].update(first="failed")),
            ("after a first request that failed, " + goes + once, lambda d: s(d, "reread-bind-not-bound")["expect"].update(hint="notSaved")),
            # Every other line goes on as it says, however the first request ended.
            (goes + "showReadVersion and shows the hint changedByOther", lambda d: s(d, "reread-commit-foreign-version")["expect"].update(hint="none")),
            (goes + "showReadVersion and shows the hint changedByOther", lambda d: s(d, "reread-bind-foreign-version")["expect"].update(then="continue")),
            (goes + "saveAgainOnReadVersion and shows the hint none", lambda d: s(d, "reread-commit-own-earlier-adopted")["expect"].update(then="continue")),
            (goes + "saveAgainOnReadVersion and shows the hint none", lambda d: s(d, "reread-bind-own-earlier-adopted")["expect"].update(hint="notSaved")),
            (goes + "continue and shows the hint none", lambda d: s(d, "reread-commit-same-markdown-of-other")["expect"].update(hint="changedByOther")),
            (goes + "continue and shows the hint none", lambda d: s(d, "reread-commit-own-adopted")["expect"].update(then="saveAgainOnReadVersion")),
            (goes + "asOversizeOnLoad and shows the hint asOnLoad", lambda d: s(d, "reread-commit-oversize")["expect"].update(
                then="saveWithNextChange", hint="notSaved")),
            (goes + "asOversizeOnLoad and shows the hint asOnLoad", lambda d: s(d, "reread-bind-oversize")["expect"].update(hint="none")),
            (goes + again, lambda d: s(d, "reread-bind-other-state")["expect"].update(then="asOversizeOnLoad", hint="asOnLoad")),
            (goes + again, lambda d: s(d, "reread-commit-no-own-draft")["expect"].update(then="sendOnceMore", hint="none")),
            (goes + again, lambda d: s(d, "reread-bind-bound")["expect"].update(then="sendOnceMore", hint="none")),
            # A reread without a result leaves the control at no line.
            ("leaves the control at no line", lambda d: s(d, "reread-unanswered")["expect"].update(then="saveWithNextChange")),
            ("leaves the control at no line", lambda d: s(d, "reread-plugin-inactive")["expect"].update(hint="notSaved")),
            ("leaves the control at no line", lambda d: s(d, "reread-limit-requests")["expect"].update(then="sendOnceMore", hint="none")),
        ])

    def test_the_reaction_after_a_reread(self):
        s = self.scenario
        words = "the control reacts with"
        self.assertAllReported([
            # No plain text after a reread that failed: the Markdown of the session stays.
            (words + " keepAndHint", lambda d: s(d, "reread-unanswered")["expect"].update(reaction="plainTextUntilReload")),
            (words + " keepAndHint", lambda d: s(d, "reread-limit-requests")["expect"].update(reaction="plainTextUntilReload")),
            (words + " keepAndHint", lambda d: s(d, "reread-limit-requests")["expect"].update(reaction="later")),
            (words + " fieldOff", lambda d: s(d, "reread-column-switched-off")["expect"].update(reaction="keepAndHint")),
            # A row nobody worked on means that the page is off, on a reread as on every other request.
            (words + " pageOff", lambda d: s(d, "reread-plugin-inactive")["expect"].update(reaction="keepAndHint")),
            (words + " pageOff", lambda d: s(d, "reread-unanswered").update(transport="pluginInactive")),
            (words + " keepAndHint", lambda d: s(d, "reread-plugin-inactive").update(transport="unanswered")),
        ])

    def test_a_request_that_is_disturbed_or_not_sent(self):
        """Such a request never reaches the guard in the scenario, so the scenario has to be one the guard lets through."""
        s = self.scenario
        lets = "; a request that is disturbed or not sent is one the guard lets through, and only retryFails takes a fault"
        range_ = "ayonto_sequence does not have the form or the range of section 3" + lets
        open_rows = [row for row in s(self.document, "exception-limit-requests")["before"]["rows"] if row["kind"] == "request"]
        self.assertAllReported([
            # The form of the request, under each disturbance and where nothing is sent.
            (range_, lambda d: s(d, "transport-unanswered-draft-save")["request"]["columns"].update(ayonto_sequence=0)),
            (range_, lambda d: s(d, "transport-answer-lost")["request"]["columns"].update(ayonto_sequence=0)),
            (range_, lambda d: s(d, "transport-plugin-inactive-draft-save")["request"]["columns"].update(ayonto_sequence=0)),
            (range_, lambda d: s(d, "transport-retry-fails-draft-save")["request"]["columns"].update(ayonto_sequence=0)),
            ("the required column ayonto_sequence is missing" + lets, lambda d: s(d, "transport-answer-lost")["request"]["columns"].pop("ayonto_sequence")),
            ("the required column ayonto_recordid is missing" + lets, lambda d: s(d, "field-off-same-field-sends-nothing")["request"]["columns"].pop("ayonto_recordid")),
            ("the required column ayonto_recordid is missing" + lets, lambda d: s(d, "page-off-after-plugin-inactive")["request"]["columns"].pop("ayonto_recordid")),
            ("cleanup.run does not take the column ayonto_markdown" + lets, lambda d: s(d, "page-off-no-cleanup")["request"]["columns"].update(ayonto_markdown="x")),
            ("draft.save needs exactly one of", lambda d: s(d, "transport-unanswered-draft-save")["request"]["columns"].update(
                ayonto_draftid="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")),
            # A column that is there to break the protocol.
            ("ownerid breaks the protocol" + lets, lambda d: s(d, "transport-unanswered-draft-save")["request"]["columns"].update(ownerid=self.OTHER)),
            ("ayonto_schemaversion breaks the protocol" + lets, lambda d: s(d, "transport-answer-lost")["request"]["columns"].update(ayonto_schemaversion=2)),
            ("ayonto_kind breaks the protocol" + lets, lambda d: s(d, "transport-plugin-inactive")["request"]["columns"].update(ayonto_kind=141440003)),
            ("ayonto_requestkind breaks the protocol" + lets, lambda d: s(d, "page-off-no-cleanup")["request"]["columns"].update(ayonto_requestkind=141440099)),
            # A fault ends the creation with an exception. Only the retry that fails is made of one.
            ("the fault serviceCallFails ends the creation with an exception" + lets, lambda d: s(d, "transport-unanswered-draft-save").update(fault="serviceCallFails")),
            ("the fault keyIndexInactive ends the creation with an exception" + lets, lambda d: s(d, "transport-answer-lost").update(fault="keyIndexInactive")),
            ("the fault rowChangedSinceRead ends the creation with an exception" + lets, lambda d: s(d, "transport-plugin-inactive").update(fault="rowChangedSinceRead")),
            ("the fault serviceCallFails ends the creation with an exception" + lets, lambda d: s(d, "page-off-no-cleanup").update(fault="serviceCallFails")),
            # An answer is lost only where a row was created.
            ("transport-answer-lost: the creation of this request ends with LIMIT_REQUESTS, as an exception, and leaves no row whose answer could be lost",
             lambda d: s(d, "transport-answer-lost")["before"]["rows"].extend(copy.deepcopy(open_rows))),
        ])

    def test_a_lost_answer_is_a_row_that_is_done_or_rejected(self):
        s = self.scenario
        lost = "a lost answer is found by reading, as a row that is done or rejected"
        owner = expected_reaction(self.contract, "draft.save", "exception", "PROTOCOL_OWNER", "answerLost")
        self.assertAllReported([
            (lost, lambda d: s(d, "transport-answer-lost")["expect"].update(outcome="exception", code="PROTOCOL_OWNER", result=None, reaction=owner)),
            (lost, lambda d: s(d, "transport-answer-lost")["expect"].update(outcome="exception", code="INTERNAL", result=None, reaction="retryOnce")),
            (lost, lambda d: s(d, "transport-answer-lost")["expect"].update(outcome="failed", result=None, reaction="keepAndSendWithNextChange")),
        ])

    def lose_the_answer(self, document: dict, test) -> None:
        """Turns the scenarios `test` picks into ones whose answer is lost: the Web API fake runs them, and there is no after."""
        for scenario in document["scenarios"]:
            if test(scenario):
                scenario.update(transport="answerLost", runs=["webApi"])
                scenario.pop("after", None)

    def test_only_an_undisturbed_scenario_counts_for_a_code_a_class_a_step_and_a_result_case(self):
        """With a disturbance the outcome is what the control has in its hand, not a way the request ends that the fake of the service runs."""
        def problems_after(spoil):
            document = copy.deepcopy(self.document)
            spoil(document)
            return scenario_problems(self.contract, document)

        outdated = lambda s: s["expect"]["code"] == "DRAFT_OUTDATED" and "session" not in s  # noqa: E731
        self.assertTrue([scenario for scenario in self.document["scenarios"] if outdated(scenario)])
        # A lost answer to a rejection is a scenario of its own right, and it is one for the control alone.
        self.assertEqual(
            ["coverage: draft.save rejects with DRAFT_OUTDATED at 1 step(s) and needs a scenario for each"],
            problems_after(lambda d: self.lose_the_answer(d, lambda s: outdated(s) and s["request"]["kind"] == "draft.save")))
        self.assertIn("coverage: there is no scenario for class resendOnce, and leftOut does not name it",
                      problems_after(lambda d: self.lose_the_answer(d, outdated)))
        self.assertEqual(
            ["coverage: draft.bind has no scenario for its result case 1"],
            problems_after(lambda d: self.lose_the_answer(
                d, lambda s: s["request"]["kind"] == "draft.bind" and s["expect"]["outcome"] == "done" and "session" not in s)))
        self.assertIn("coverage: field.read has no scenario for its result case 3",
                      problems_after(lambda d: self.lose_the_answer(d, lambda s: s["id"] == "field-read-stale-withheld")))
        # An exception under a disturbance is no scenario at all, and it stands for no code and no page that is off.
        def unanswered(code):
            def spoil(document):
                for scenario in document["scenarios"]:
                    if scenario["expect"]["code"] == code and scenario["expect"]["outcome"] == "exception" and "session" not in scenario:
                        scenario.update(transport="unanswered", runs=["webApi"])
            return spoil
        self.assertIn("coverage: there is no scenario for code LIMIT_REQUESTS, and leftOut does not name it", problems_after(unanswered("LIMIT_REQUESTS")))
        self.assertIn("coverage: there is no scenario for override settings.read, and leftOut does not name it", problems_after(
            lambda d: [scenario.update(transport="unanswered", runs=["webApi"]) for scenario in d["scenarios"]
                       if scenario["request"]["kind"] == "settings.read" and scenario["expect"]["code"] is not None]))

    def test_what_follows_a_page_or_a_field_that_is_off(self):
        s = self.scenario
        names = "follows names a scenario of this file that switched the page or its field off"
        sends = "the page is off for every field, a field only for itself"
        self.assertAllReported([
            (names, lambda d: s(d, "page-off-no-cleanup").update(follows="no-such-scenario")),
            (names, lambda d: s(d, "page-off-no-cleanup").update(follows="draft-save")),
            (names, lambda d: s(d, "page-off-no-cleanup").update(follows="draft-save-limit-drafts")),
            (names, lambda d: s(d, "page-off-no-cleanup").update(follows="page-off-other-field-sends-nothing")),
            (names, lambda d: s(d, "page-off-no-cleanup").update(follows=7)),
            ("the control sends nothing: " + sends, lambda d: s(d, "field-off-other-field-still-sends")["request"]["columns"].update(ayonto_sourcefield="description")),
            ("the control sends nothing: " + sends, lambda d: s(d, "field-off-other-field-still-sends").update(follows="exception-key-index-inactive")),
            ("the control sends as usual: " + sends, lambda d: s(d, "field-off-same-field-sends-nothing")["request"]["columns"].update(ayonto_sourcefield="name")),
            ("notSent needs follows", lambda d: s(d, "page-off-no-cleanup").pop("follows")),
            ("the control reacts with pageOff", lambda d: s(d, "page-off-no-cleanup")["expect"].update(reaction=None)),
            ("the control reacts with fieldOff", lambda d: s(d, "field-off-same-field-sends-nothing")["expect"].update(reaction="pageOff")),
            ("notSent has no code", lambda d: s(d, "page-off-no-cleanup")["expect"].update(code="PROTOCOL_VERSION")),
            ("notSent leaves no row", lambda d: s(d, "page-off-no-cleanup")["expect"].update(result={})),
        ])

    def test_a_column_that_is_there_to_break_the_protocol(self):
        s = self.scenario
        words = "in a request is there to break the protocol"
        own = "11111111-1111-4111-8111-111111111111"
        self.assertAllReported([
            ("ayonto_schemaversion " + words, lambda d: s(d, "exception-protocol-version")["request"]["columns"].update(ayonto_schemaversion=1)),
            ("ayonto_schemaversion " + words, lambda d: s(d, "exception-protocol-version")["request"]["columns"].update(ayonto_schemaversion="2")),
            ("ayonto_kind " + words, lambda d: s(d, "exception-protocol-kind")["request"]["columns"].update(ayonto_kind=141440006)),
            # Another known request kind is another scenario, not a broken one.
            ("ayonto_requestkind " + words, lambda d: s(d, "exception-unknown-request-kind")["request"]["columns"].update(ayonto_requestkind=141440002)),
            ("ownerid " + words, lambda d: s(d, "exception-protocol-owner")["request"]["columns"].update(ownerid=own)),
            ("ownerid " + words, lambda d: s(d, "exception-protocol-owner")["request"]["columns"].update(ownerid="somebody")),
        ])
        self.assertEqual(own, self.scenario(self.document, "exception-protocol-owner")["caller"]["userId"])
        # Without a version or a kind the request breaks the protocol, too. Whose row it is the platform says if the request does not.
        ends = "the creation of this request ends with "
        self.assertAllReported([
            ("ownerid " + words, lambda d: s(d, "exception-protocol-owner")["request"]["columns"].update(ownerid=None)),
            (ends + "PROTOCOL_VERSION", lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_schemaversion=None)),
            (ends + "PROTOCOL_KIND", lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_requestkind=None)),
        ])

    def test_a_default_the_platform_filled_in(self):
        """Section 6.3: one value of one column counts as not sent. `requestRow.toleratedDefaults` names it."""
        s = self.scenario
        refused = "ends with PROTOCOL_FIELDS, as an exception: draft.save does not take the column "
        self.assertAllReported([
            (refused + "ayonto_episodeopen", lambda d: s(d, "draft-save-platform-default")["request"]["columns"].update(ayonto_episodeopen=True)),
            # 0 is not false.
            (refused + "ayonto_episodeopen", lambda d: s(d, "draft-save-platform-default")["request"]["columns"].update(ayonto_episodeopen=0)),
            (refused + "ayonto_size", lambda d: s(d, "draft-save-platform-default")["request"]["columns"].update(ayonto_size=0)),
            ("nothing in the scenario makes the creation of the request end with PROTOCOL_FIELDS",
             lambda d: s(d, "exception-platform-column-set")["request"]["columns"].update(ayonto_episodeopen=False)),
        ])
        contract = copy.deepcopy(self.contract)
        contract["requestRow"]["toleratedDefaults"] = []
        self.assertEqual(["draft-save-platform-default"], [problem.split(":")[0] for problem in scenario_problems(contract, self.document) if refused in problem])

    def test_the_directory_a_draft_brings(self):
        """Sections 5.3 and 6.4: exactly `directory`, a list of entries with exactly `name` and `userId`."""
        words = "ayonto_data of draft.save holds the directory and nothing else"
        entry = {"name": "Erika Muster", "userId": self.OTHER}
        slips = [{}, {"directory": {}}, {"directory": [], "more": 1}, {"directory": [{"name": "Erika Muster"}]}, {"directory": [{**entry, "name": ""}]},
                 {"directory": [{**entry, "name": "x" * 201}]}, {"directory": [{**entry, "userId": "somebody"}]}, {"directory": [{**entry, "more": 1}]},
                 {"directory": ["Erika Muster"]}, {"directory": [entry] * 201}]
        self.assertAllReported([
            (words, lambda d, data=data: self.scenario(d, "draft-save-text-changed")["request"]["columns"].update(ayonto_data=data)) for data in slips
        ])
        self.assertReported(lambda d: self.scenario(d, "exception-directory-missing")["request"]["columns"].update(ayonto_data={"directory": [entry] * 200}),
                            "nothing in the scenario makes the creation of the request end with PROTOCOL_FIELDS")

    def test_a_setting_there_is_none_of(self):
        words = "section 9.2 has no setting "
        spoil = lambda data: lambda d: self.scenario(d, "settings-save-enable")["request"]["columns"].update(ayonto_data=data)
        self.assertAllReported([
            # A name with a dot is not the nested form.
            (words + "mentions.enabled", spoil({"enabled": True, "mentions.enabled": True})),
            (words + "colour", spoil({"enabled": True, "colour": "red"})),
            (words + "mentions.colour", spoil({"enabled": True, "mentions": {"colour": "red"}})),
        ])

    def test_the_code_the_creation_of_a_request_ends_with(self):
        s = self.scenario
        ends = "the creation of this request ends with "
        open_rows = [row for row in s(self.document, "exception-limit-requests")["before"]["rows"] if row["kind"] == "request"]
        self.assertEqual(50, len(open_rows))
        self.assertAllReported([
            # What breaks the form: a foreign column, a missing one, both of two, a wrong form, a value below 1.
            (ends + "PROTOCOL_FIELDS, as an exception: field.read does not take the column ayonto_markdown",
             lambda d: s(d, "field-read-current")["request"]["columns"].update(ayonto_markdown="x")),
            (ends + "PROTOCOL_FIELDS, as an exception: the required column ayonto_recordid is missing",
             lambda d: s(d, "field-read-current")["request"]["columns"].pop("ayonto_recordid")),
            (ends + "PROTOCOL_FIELDS, as an exception: draft.save needs exactly one of",
             lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_draftid="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")),
            (ends + "PROTOCOL_FIELDS, as an exception: ayonto_sequence does not have the form or the range",
             lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_sequence=0)),
            # Each cause in turn, in a scenario that says the request went through.
            (ends + "INTERNAL, as an exception: the fault serviceCallFails", lambda d: s(d, "draft-save").update(fault="serviceCallFails")),
            (ends + "KEY_INDEX_INACTIVE", lambda d: s(d, "draft-save").update(fault="keyIndexInactive")),
            (ends + "PROTOCOL_VERSION", lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_schemaversion=2)),
            (ends + "PROTOCOL_KIND", lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_kind=141440003)),
            (ends + "PROTOCOL_KIND", lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_requestkind=141440099)),
            (ends + "PROTOCOL_OWNER", lambda d: s(d, "draft-save")["request"]["columns"].update(ownerid=self.OTHER)),
            (ends + "LIMIT_REQUESTS, as an exception: 50 request rows", lambda d: s(d, "field-read-current")["before"]["rows"].extend(copy.deepcopy(open_rows))),
            # The order of the guard: the earlier cause wins.
            (ends + "PROTOCOL_VERSION", lambda d: s(d, "exception-later-version-unknown-kind")["expect"].update(code="PROTOCOL_KIND", reaction="keepAndHint")),
            (ends + "PROTOCOL_KIND", lambda d: s(d, "exception-unknown-request-kind")["expect"].update(code="PROTOCOL_FIELDS")),
            (ends + "KEY_INDEX_INACTIVE", lambda d: s(d, "exception-protocol-version").update(fault="keyIndexInactive")),
            (ends + "PROTOCOL_FIELDS", lambda d: s(d, "exception-protocol-owner")["request"]["columns"].pop("ayonto_recordid")),
            (ends + "PROTOCOL_OWNER", lambda d: s(d, "exception-limit-requests")["request"]["columns"].update(ownerid=self.OTHER)),
            (ends + "LIMIT_REQUESTS", lambda d: s(d, "exception-internal")["before"]["rows"].extend(copy.deepcopy(open_rows))),
            # A rejection is no exception.
            (ends + "INTERNAL", lambda d: s(d, "exception-internal")["expect"].update(outcome="rejected", result={})),
        ])

    def test_an_exception_nothing_brings_about(self):
        s = self.scenario
        nothing = "nothing in the scenario makes the creation of the request end with "
        self.assertAllReported([
            # A scenario with PROTOCOL_FIELDS has to break the form for real.
            (nothing + "PROTOCOL_FIELDS", lambda d: s(d, "exception-positive-list")["request"]["columns"].pop("ayonto_markdown")),
            (nothing + "PROTOCOL_FIELDS", lambda d: s(d, "exception-required-column-missing")["request"]["columns"].update(
                ayonto_recordid="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")),
            (nothing + "INTERNAL", lambda d: s(d, "exception-internal").pop("fault")),
            (nothing + "PROTOCOL_OWNER", lambda d: s(d, "exception-protocol-owner")["request"]["columns"].pop("ownerid")),
            (nothing + "LIMIT_REQUESTS", lambda d: s(d, "exception-limit-requests")["before"]["rows"].pop()),
            # Codes of the guard that are raised when a row is changed, deleted or restored.
            ("PROTOCOL_WRITE is not a code the creation of a request can end with", lambda d: s(d, "exception-limit-requests")["expect"].update(code="PROTOCOL_WRITE")),
            ("PROTOCOL_DELETE is not a code the creation of a request can end with", lambda d: s(d, "exception-internal")["expect"].update(code="PROTOCOL_DELETE")),
            ("HASH_MISMATCH is not a code the creation of a request can end with", lambda d: s(d, "exception-limit-requests")["expect"].update(code="HASH_MISMATCH")),
            ("retryFails needs a fault", lambda d: s(d, "transport-retry-fails-draft-save").update(fault="keyIndexInactive")),
            ("retryFails needs a fault", lambda d: s(d, "transport-retry-fails-draft-save").pop("fault")),
        ])

    def test_a_spoilt_scenario_ends_with_a_sentence(self):
        """Whatever is taken out of a scenario or put into it: the check says so and goes on with the next one. It never stops with a traceback."""
        s = self.scenario
        end = ": the scenario cannot be checked to its end: a value is missing or has a form the format does not lay down"
        self.assertAllReported([
            # The two a reviewer found: each has a sentence of its own.
            ("transport-answer-lost: the required column ayonto_sequence is missing", lambda d: s(d, "transport-answer-lost")["request"]["columns"].pop("ayonto_sequence")),
            ("draft-bind-not-committed: draft.bind answers a version: a number, 0 if it adopted nothing",
             lambda d: s(d, "draft-bind-not-committed")["expect"]["result"].update(version=None)),
            ("draft-bind-not-committed: draft.bind answers a version: a number, 0 if it adopted nothing",
             lambda d: s(d, "draft-bind-not-committed")["expect"]["result"].update(version="1")),
            # What no rule of its own names ends with the sentence for the rest.
            ("settings-read-enabled" + end, lambda d: s(d, "settings-read-enabled")["before"]["rows"][0]["columns"].update(ayonto_data={})),
            ("field-read-current" + end, lambda d: s(d, "field-read-current")["before"]["rows"][1]["columns"].update(ayonto_sourcefield=0)),
            ("draft-save-replaces-draft" + end, lambda d: s(d, "draft-save-replaces-draft")["before"]["rows"][2]["columns"].update(ayonto_size="x")),
            ("settings-read-enabled" + end, lambda d: s(d, "settings-read-enabled")["request"].update(kind=[])),
        ])
        # A file spoilt from end to end: every scenario with rows or a result is named, and the check comes back.
        document = copy.deepcopy(self.document)
        spoilt = []
        for scenario in document["scenarios"]:
            for held in scenario["before"]["rows"]:
                held["columns"] = {}
            if isinstance(scenario["expect"]["result"], dict) and scenario["expect"]["result"]:
                scenario["expect"]["result"] = {field: None for field in scenario["expect"]["result"]}
                spoilt.append(scenario["id"])
            elif scenario["before"]["rows"]:
                spoilt.append(scenario["id"])
        problems = scenario_problems(self.contract, document)
        self.assertGreater(len(spoilt), 100)
        for name in spoilt:
            self.assertTrue([problem for problem in problems if problem.startswith(name + ":") or problem.startswith(name + ",")], name)

    def test_a_request_that_lacks_a_required_column(self):
        self.assertReported(lambda d: self.scenario(d, "field-read-current")["request"]["columns"].pop("ayonto_recordid"), "the required column ayonto_recordid is missing")

    def test_a_form_of_every_kind_of_column(self):
        columns = {"ayonto_recordid": "42", "ayonto_recordtable": "Account", "ayonto_plainhash": "abc", "ayonto_markdown": 7, "ayonto_version": True,
                   "ayonto_sequence": "1", "ayonto_rulesversion": 0}
        for column, value in columns.items():
            with self.subTest(column):
                self.assertReported(lambda d: self.scenario(d, "draft-save")["request"]["columns"].update({column: value}),
                                    f"PROTOCOL_FIELDS, as an exception: {column} does not have the form or the range")

    def test_spoilt_rows(self):
        s, row = self.scenario, self.row
        self.assertAllReported({
            "the rows are a list": lambda d: s(d, "draft-save")["before"].update(rows={}),
            "a row has the fields": lambda d: row(s(d, "draft-save"), "settings").pop("genuine"),
            "is not a row kind": lambda d: row(s(d, "draft-save"), "settings").update(kind="setting"),
            "is not a key of a": lambda d: row(s(d, "draft-save"), "settings").update(key="s|Account|description"),
            "is a row that is gone, in after": lambda d: row(s(d, "draft-save"), "settings").update(columns=None),
            "what the plug-in leaves is genuine": lambda d: row(s(d, "draft-save"), "usage", "after").update(genuine=False),
            "is a request row and no service row": lambda d: row(s(d, "exception-limit-requests"), "request").update(genuine=False),
            "which a settings row does not have": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(ayonto_markdown="x"),
            "s|account|description gives ayonto_data as an object": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(ayonto_data="{}"),
            "gives ayonto_savedon as a time in UTC": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(ayonto_savedon="2026-12-02"),
            "gives createdon as a time in UTC": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(createdon="2026-12-02"),
            "gives ayonto_requeststatus the value 5, which the choice does not have": lambda d: row(s(d, "exception-limit-requests"), "request")["columns"].update(ayonto_requeststatus=5),
            "gives ayonto_requestkind the value 141440099, which the choice does not have": lambda d: row(s(d, "exception-limit-requests"), "request")["columns"].update(ayonto_requestkind=141440099),
            "names its editor by an id, or the SYSTEM user by the word SYSTEM": lambda d: row(s(d, "draft-save"), "fieldstate")["columns"].update(ayonto_actoruserid="system"),
            "lacks the required column": lambda d: row(s(d, "draft-save"), "fieldstate")["columns"].pop("ayonto_plainhash"),
            "the key s|account|description is there twice": lambda d: s(d, "draft-save")["before"]["rows"].append(copy.deepcopy(row(s(d, "draft-save"), "settings"))),
            "does not name what the columns of the draft name": lambda d: row(s(d, "draft-commit"), "draft")["columns"].update(ayonto_actoruserid=self.OTHER),
            "UTF-16 units of Markdown and ayonto_data": lambda d: row(s(d, "draft-commit"), "draft")["columns"].update(ayonto_size=1),
            "hours after it was saved": lambda d: row(s(d, "draft-commit"), "draft")["columns"].update(ayonto_expireson="2026-12-22T19:30:00Z"),
            "does not name what the columns of the row name": lambda d: row(s(d, "draft-commit"), "fieldstate")["columns"].update(ayonto_sourcefield="name"),
            "hours after its day began": lambda d: row(s(d, "draft-save-replaces-draft"), "usage")["columns"].update(ayonto_expireson="2026-12-23T00:00:00Z"),
        })

    def test_a_request_row_the_plug_in_worked_on_or_not(self):
        s, row = self.scenario, self.row
        words = "or it was created without the plug-in, has neither and names createdon"
        self.assertAllReported([
            (words, lambda d: row(s(d, "exception-limit-requests"), "request")["columns"].pop("ayonto_expireson")),
            (words, lambda d: row(s(d, "exception-limit-requests"), "request")["columns"].pop("ayonto_requeststatus")),
            (words, lambda d: row(s(d, "cleanup-run-request-without-expiry"), "request")["columns"].pop("createdon")),
            (words, lambda d: row(s(d, "cleanup-run-request-without-expiry"), "request")["columns"].update(ayonto_requeststatus=141440002)),
            ("lacks the required column ayonto_requestkind", lambda d: row(s(d, "cleanup-run-request-without-expiry"), "request")["columns"].pop("ayonto_requestkind")),
        ])

    def test_a_gone_row_that_claims_to_be_genuine(self):
        def spoil(document):
            gone = next(row for row in self.scenario(document, "draft-commit")["after"] if row["columns"] is None)
            gone["genuine"] = True
        self.assertReported(spoil, "is a row that is gone, in after")

    def test_a_spoilt_expectation(self):
        s = self.scenario
        self.assertAllReported({
            "the control reacts with": lambda d: s(d, "draft-save-limit-drafts")["expect"].update(reaction="fieldOff"),
            "end as failed": lambda d: s(d, "transport-answer-lost")["expect"].update(outcome="failed", result=None, reaction="keepAndSendWithNextChange"),
            "a retry that fails end as failed": lambda d: s(d, "transport-retry-fails-draft-save")["expect"].update(outcome="exception", code="INTERNAL", reaction="retryOnce"),
            "failed needs a disturbance": lambda d: s(d, "draft-save")["expect"].update(outcome="failed", result=None),
            "outputColumns is an object": lambda d: s(d, "draft-save")["expect"].update(outputColumns=[]),
            "done has no code and a result": lambda d: s(d, "draft-save")["expect"].update(code="INTERNAL"),
            "exactly the fields of one result case": lambda d: s(d, "field-read-none")["expect"]["result"].update(withheld=False),
            "this result case delivers the columns": lambda d: s(d, "field-read-current")["expect"].update(outputColumns={}),
            "does not reject with": lambda d: s(d, "draft-save-not-writable")["expect"].update(code="COMMIT_DENIED"),
            "a rejection has an empty result": lambda d: s(d, "draft-save-not-writable")["expect"].update(result={"sequence": 1}),
            "exception leaves no row": lambda d: s(d, "exception-limit-requests")["expect"].update(result={}),
            "failed has no code": lambda d: s(d, "transport-unanswered-draft-save")["expect"].update(code="INTERNAL"),
        })

    def test_an_after_where_there_is_nothing_to_compare(self):
        s = self.scenario
        fake = "the Web API fake has nothing to compare it with"
        self.assertAllReported([
            (fake, lambda d: s(d, "transport-answer-lost").update(after=[])),
            (fake, lambda d: s(d, "field-off-other-field-still-sends").update(after=[])),
            (fake, lambda d: s(d, "reread-commit-own-adopted").update(after=[])),
            ("an exception rolls everything back: there is no after", lambda d: s(d, "exception-positive-list").update(after=[])),
            ("an exception rolls everything back: there is no after", lambda d: s(d, "exception-internal").update(
                after=copy.deepcopy(s(d, "draft-save")["after"]))),
        ])

    def test_a_result_in_another_order(self):
        def spoil(document):
            expect = self.scenario(document, "draft-save")["expect"]
            expect["result"] = dict(reversed(list(expect["result"].items())))
        self.assertReported(spoil, "exactly the fields of one result case")

    def test_a_rejection_that_drops_the_stored_sequence(self):
        self.assertReported(lambda d: self.scenario(d, "draft-save-outdated")["expect"].update(result={}), "a rejection has an empty result")

    def test_the_reaction_after_every_way_a_request_ends(self):
        for name in ("draft-save-outdated", "field-read-not-enabled", "exception-positive-list", "transport-unanswered-cleanup-run",
                     "transport-plugin-inactive-draft-save", "settings-read-limit-requests", "field-read-limit-requests", "cleanup-run-internal"):
            with self.subTest(name):
                self.assertReported(lambda d: self.scenario(d, name)["expect"].update(reaction="retryOnce"), "the control reacts with")
        s = self.scenario
        words = "the control reacts with"
        self.assertAllReported([
            (words + " None", lambda d: s(d, "draft-save")["expect"].update(reaction="keepAndHint")),
            # One timeout of settings.read switches one field off, not the page.
            (words + " fieldOff", lambda d: s(d, "transport-unanswered-settings-read")["expect"].update(reaction="pageOff")),
            (words + " fieldOff", lambda d: s(d, "exception-protocol-caller")["expect"].update(reaction="keepAndHint")),
            (words + " pageOff", lambda d: s(d, "exception-key-index-inactive")["expect"].update(reaction="fieldOff")),
            (words + " pageOff", lambda d: s(d, "exception-protocol-version")["expect"].update(reaction="keepAndHint")),
            (words + " retryOnce", lambda d: s(d, "exception-internal")["expect"].update(reaction="keepAndHint")),
            (words + " retryOnce", lambda d: s(d, "exception-concurrent-update")["expect"].update(reaction="rereadOnce")),
            # The retry failed as well: the request has failed, and what follows is what follows a failed request.
            (words + " keepAndSendWithNextChange", lambda d: s(d, "transport-retry-fails-draft-save")["expect"].update(reaction="retryOnce")),
            (words + " rereadOnce", lambda d: s(d, "transport-retry-fails-draft-commit")["expect"].update(reaction="retryOnce")),
            (words + " plainTextUntilReload", lambda d: s(d, "exception-protocol-owner")["expect"].update(reaction="keepAndHint")),
            (words + " nothing", lambda d: s(d, "cleanup-run-internal")["expect"].update(reaction="retryOnce")),
            # The control does not send settings.save in M1, so there is no reaction to lay down.
            (words + " None", lambda d: s(d, "settings-save-not-supported")["expect"].update(reaction="fieldOff")),
            (words + " None", lambda d: s(d, "settings-save-version-conflict")["expect"].update(reaction="rereadOnce")),
        ])

    def test_a_result_that_does_not_follow_from_the_state_before(self):
        s = self.scenario
        self.assertAllReported({
            "settings.read answers": lambda d: s(d, "settings-read-overdue-without-run")["expect"]["result"]["cleanup"].update(overdue=False),
            "storedHash is the hash": lambda d: s(d, "field-read-none")["expect"]["result"].update(storedHash="0" * 64),
            "oversize is the state": lambda d: s(d, "field-read-oversize")["before"]["hostRecord"].update(plainText="short"),
            "draft.save answers the sequence": lambda d: s(d, "draft-save")["expect"]["result"].update(matchesStored=False),
            "after names the draft that was saved": lambda d: self.row(s(d, "draft-save"), "draft", "after")["columns"].update(ayonto_size=2),
            "after shows what adopting does": lambda d: self.row(s(d, "draft-commit"), "fieldstate", "after")["columns"].update(ayonto_version=5),
            "draft.bind answers bound": lambda d: s(d, "draft-bind-not-committed")["expect"]["result"].update(version=1),
            "settings.save answers the counter": lambda d: s(d, "settings-save-change")["expect"]["result"].update(version=3),
            "cleanup.run answers running": lambda d: s(d, "cleanup-run-skipped")["expect"]["result"].update(deleted=1),
        })

    def test_the_settings_row_is_the_one_of_the_column(self):
        # A row of another column is no settings row of this one.
        def spoil(document):
            scenario = self.scenario(document, "settings-read-enabled")
            scenario["request"]["columns"]["ayonto_sourcefield"] = "name"
        self.assertReported(spoil, "settings.read answers")

    def test_the_state_field_read_answers(self):
        s, row = self.scenario, self.row
        words = "by the state before, field.read answers "

        def another_text(document, name, text):
            scenario = self.scenario(document, name)
            scenario["before"]["hostRecord"]["plainText"] = text
            scenario["expect"]["result"]["storedHash"] = plain_hash(text)

        self.assertAllReported([
            (words + "stale with version 5", lambda d: row(s(d, "field-read-none-after-seven-days"), "fieldstate")["columns"].update(
                ayonto_stalesince="2026-12-16T19:30:00Z")),
            (words + "none with version 5", lambda d: row(s(d, "field-read-stale"), "fieldstate")["columns"].update(ayonto_stalesince="2026-12-15T19:29:59Z")),
            (words + "none with version 5", lambda d: row(s(d, "field-read-stale"), "fieldstate")["columns"].pop("ayonto_markdown")),
            (words + "none with version 0", lambda d: row(s(d, "field-read-current"), "fieldstate").update(genuine=False)),
            (words + "stale with version 5", lambda d: another_text(d, "field-read-current", "Hallo Welt!")),
            (words + "current with version 5", lambda d: another_text(d, "field-read-stale", "Hallo Welt")),
            (words + "none with version 6", lambda d: s(d, "field-read-none-emptied")["expect"]["result"].update(version=5)),
            (words + "current with version 5 and the editor 22222222", lambda d: s(d, "field-read-current")["expect"]["result"].update(
                actorUserId="11111111-1111-4111-8111-111111111111")),
            # The text was deleted: the read empties the version, and SYSTEM is its editor.
            (words + "current with version 6 and the editor SYSTEM", lambda d: s(d, "field-read-emptied-text")["expect"]["result"].update(actorUserId=self.OTHER)),
            (words + "current with version 6 and the editor SYSTEM", lambda d: s(d, "field-read-emptied-text")["expect"]["result"].update(version=5)),
            (words + "none with version 0", lambda d: s(d, "reread-bind-not-bound")["expect"]["result"].update(version=1)),
        ])
        self.assertEqual(("stale", 5, self.OTHER, 0, None), expected_read(self.contract, self.scenario(self.document, "field-read-stale")))

    def test_the_draft_a_read_adopts(self):
        """Section 6.9, steps 3 and 4: which draft, by which alternative of the adoption rule, and what is left of it."""
        s, row = self.scenario, self.row
        words = "by the state before, field.read answers "
        third = "44444444-4444-4444-8444-444444444444"

        def host_record(name, **changes):
            return lambda d: s(d, name)["before"]["hostRecord"].update(changes)

        def spoil_draft(name, user, **columns):
            def spoil(document):
                held = next(held for held in s(document, name)["before"]["rows"] if held["kind"] == "draft" and held["columns"]["ayonto_actoruserid"] == user)
                held["columns"].update(columns)
            return spoil

        self.assertAllReported([
            # Alternative b: the editor saved the record last, and the draft is no later than the grace after that.
            (words + "stale with version 5", host_record("field-read-catches-up", modifiedBy=third)),
            (words + "stale with version 5", host_record("field-read-catches-up", modifiedOn="2026-12-22T19:17:39Z")),
            (words + "current with version 6 and the editor 22222222", lambda d: s(d, "field-read-catches-up")["expect"]["result"].update(version=5)),
            (words + "current with version 6 and the editor 22222222", lambda d: s(d, "field-read-catches-up")["expect"]["result"].update(actorUserId=third)),
            # A draft that has expired is not there.
            (words + "stale with version 5", spoil_draft(
                "field-read-catches-up", self.OTHER, ayonto_savedon="2026-12-21T19:19:40Z", ayonto_expireson="2026-12-22T19:19:40Z")),
            # Alternative c: the creator of the record, for the draft that waits under a draftId.
            (words + "none with version 0", host_record("field-read-binds-creators-draft", createdBy=third)),
            (words + "none with version 0", host_record("field-read-binds-creators-draft", createdOn="2026-12-22T19:27:19Z", modifiedOn="2026-12-22T19:27:19Z")),
            # A draft of somebody else that fits is no hit: without a right it does not stand in the way, and with one it comes first.
            (words + "current with version 1 and the editor 44444444", lambda d: s(d, "field-read-binds-creators-draft-beside-other")["before"]["hostRecord"].update(
                modifiedBy=third)),
            ("delivers the Markdown of that draft", lambda d: s(d, "field-read-catches-up")["expect"]["outputColumns"].update(ayonto_markdown="**Hallo** Welt")),
            ("field.read adopts d|account|", lambda d: s(d, "field-read-catches-up").update(after=s(d, "field-read-catches-up")["after"][:1])),
            ("field.read adopts d|account|", lambda d: row(s(d, "field-read-catches-up"), "fieldstate", "after")["columns"].pop("ayonto_version")),
            ("field.read adopts dn|22222222", lambda d: s(d, "field-read-binds-creators-draft-beside-other")["after"].append(
                {"kind": "draft", "key": f"d|account|aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa|description|{third}", "genuine": None, "columns": None})),
            ("field.read adopts no draft", lambda d: s(d, "field-read-expired-own-draft")["after"][0].update(genuine=None, columns=None)),
            # The number of the own draft: of a living one, and of the caller's.
            ("draftSequence is the number of the caller's own living draft", lambda d: s(d, "field-read-expired-own-draft")["expect"]["result"].update(draftSequence=4)),
            ("draftSequence is the number of the caller's own living draft", lambda d: s(d, "field-read-current-own-draft")["expect"]["result"].update(draftSequence=0)),
            ("draftSequence is the number of the caller's own living draft", lambda d: s(d, "reread-bind-not-bound")["expect"]["result"].update(draftSequence=2)),
        ])

    def test_who_may_adopt_a_draft(self):
        """Section 6.6, condition 2, for draft.commit and draft.bind. The rule is read from the contract."""
        s = self.scenario
        words = "by the adoption rule the caller meets "
        far = "2026-12-22T19:00:00Z"
        self.assertAllReported([
            (words + "['a']: draft.commit ends with done", lambda d: s(d, "draft-commit-denied")["caller"].update(hostWrite=True)),
            (words + "['b']: draft.commit ends with done", lambda d: s(d, "draft-commit-denied")["before"]["hostRecord"].update(
                modifiedBy="11111111-1111-4111-8111-111111111111")),
            (words + "no alternative: draft.commit ends with COMMIT_DENIED", lambda d: s(d, "draft-commit-by-last-modifier")["before"]["hostRecord"].update(
                modifiedBy=self.OTHER)),
            (words + "no alternative: draft.commit ends with COMMIT_DENIED", lambda d: s(d, "draft-commit-by-last-modifier")["before"]["hostRecord"].update(modifiedOn=far)),
            # A version of the very text of the record: whoever may not write does not replace it, not even who saved the record last.
            (words + "['b']: draft.commit ends with done", lambda d: self.row(s(d, "draft-commit-denied-version-fits"), "fieldstate")["columns"].update(
                ayonto_markdown="Hallo", ayonto_plainhash=plain_hash("Hallo"))),
            (words + "['b', 'c']: draft.bind ends with done", lambda d: self.row(s(d, "draft-bind-denied-version-fits"), "fieldstate").update(genuine=False)),
            (words + "['a']: draft.bind ends with done", lambda d: s(d, "draft-bind-denied-version-fits")["caller"].update(hostWrite=True)),
            (words + "no alternative: draft.bind ends with BIND_DENIED", lambda d: s(d, "draft-bind-committed")["before"]["hostRecord"].update(
                createdBy=self.OTHER, modifiedBy=self.OTHER)),
            ("without them the request ends before the adoption rule", lambda d: s(d, "draft-commit-denied")["before"].update(
                rows=[held for held in s(d, "draft-commit-denied")["before"]["rows"] if held["kind"] != "draft"])),
            ("draft.bind adopts exactly if the other conditions of the adoption rule hold as well, and answers the version 1",
             lambda d: s(d, "draft-bind-committed")["expect"]["result"].update(committed=False, version=0)),
            ("draft.bind adopts exactly if the other conditions of the adoption rule hold as well, and answers the version 0",
             lambda d: s(d, "draft-bind-not-committed")["expect"]["result"].update(committed=True, version=1)),
        ])
        # Without the part that looks at the text of the version, whoever created the record would replace what somebody else stored.
        contract = copy.deepcopy(self.contract)
        next(entry for entry in contract["adoption"]["alternatives"] if entry["name"] == "b")["checks"].remove("K")
        found = [problem.split(":")[0] for problem in scenario_problems(contract, self.document) if words + "['b']" in problem]
        self.assertEqual(["draft-commit-denied-version-fits", "draft-bind-denied-version-fits"], found)
        next(entry for entry in contract["adoption"]["alternatives"] if entry["name"] == "b")["checks"].append("Q")
        self.assertTrue([problem for problem in scenario_problems(contract, self.document) if "this check does not know them all" in problem])

    def with_a_fitting_draft(self, name: str, **changes) -> dict:
        """The scenario `name` with a living draft that fits the text of its host record; `changes` say where the draft belongs."""
        scenario = copy.deepcopy(self.scenario(self.document, name))
        text = scenario["before"]["hostRecord"]["plainText"]
        draft = copy.deepcopy(self.row(self.scenario(self.document, "field-read-catches-up"), "draft"))
        held = draft["columns"]
        held.update(ayonto_markdown=text, ayonto_plainhash=plain_hash(text))
        held.update({column: value for column, value in changes.items() if column != "ayonto_draftid"})
        if "ayonto_draftid" in changes:
            del held["ayonto_recordid"]
            held["ayonto_draftid"] = changes["ayonto_draftid"]
            draft["key"] = "|".join(["dn", held["ayonto_actoruserid"], held["ayonto_recordtable"], held["ayonto_draftid"], held["ayonto_sourcefield"]])
        else:
            draft["key"] = "|".join(["d", held["ayonto_recordtable"], held["ayonto_recordid"], held["ayonto_sourcefield"], held["ayonto_actoruserid"]])
        held["ayonto_size"] = draft_size(held)
        scenario["before"]["rows"].append(draft)
        return scenario

    def test_only_a_draft_of_this_field_can_be_adopted_by_the_read(self):
        """Section 6.9, steps 3 and 4: the drafts to this record and this column, and without a field state those of the creator under a draftId."""
        stale = ("stale", 5, self.OTHER, 0, None)
        new, creator = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", self.OTHER
        self.assertEqual(creator, self.scenario(self.document, "field-read-stale")["before"]["hostRecord"]["createdBy"])

        def read(scenario):
            return expected_read(self.contract, scenario)[:3]

        # A draft to this record and this column: the read adopts it, if it is from before the record was saved.
        early = {"ayonto_savedon": "2026-12-22T18:29:00Z"}
        self.assertEqual(("current", 6, self.OTHER), read(self.with_a_fitting_draft("field-read-stale", **early)))
        self.assertEqual(stale, expected_read(self.contract, self.with_a_fitting_draft("field-read-stale")))
        # A draft to another column, to another record or to another table is none of this field.
        self.assertEqual(stale, expected_read(self.contract, self.with_a_fitting_draft("field-read-stale", ayonto_sourcefield="name")))
        self.assertEqual(stale, expected_read(self.contract, self.with_a_fitting_draft("field-read-stale", ayonto_recordid=new)))
        self.assertEqual(stale, expected_read(self.contract, self.with_a_fitting_draft("field-read-stale", ayonto_recordtable="contact")))
        # With a field state, a draft under a draftId is not looked at, the creator's neither.
        self.assertEqual(stale, expected_read(self.contract, self.with_a_fitting_draft("field-read-stale", ayonto_draftid=new)))
        # Without one, the creator's draft under a draftId for this column is; another user's and another column's are not.
        none = ("none", 0, None, 0, None)
        created = {"ayonto_savedon": self.scenario(self.document, "field-read-none")["before"]["hostRecord"]["createdOn"]}
        self.assertEqual(none, expected_read(self.contract, self.scenario(self.document, "field-read-none")))
        self.assertEqual(("current", 1, creator), read(self.with_a_fitting_draft("field-read-none", ayonto_draftid=new, ayonto_actoruserid=creator, **created)))
        self.assertEqual(none, expected_read(self.contract, self.with_a_fitting_draft("field-read-none", ayonto_draftid=new, ayonto_actoruserid=creator)))
        self.assertEqual(none, expected_read(self.contract, self.with_a_fitting_draft(
            "field-read-none", ayonto_draftid=new, ayonto_actoruserid="33333333-3333-4333-8333-333333333333", **created)))
        self.assertEqual(none, expected_read(self.contract, self.with_a_fitting_draft(
            "field-read-none", ayonto_draftid=new, ayonto_actoruserid=creator, ayonto_sourcefield="name", **created)))
        self.assertEqual(none, expected_read(self.contract, self.with_a_fitting_draft(
            "field-read-none", ayonto_draftid=new, ayonto_actoruserid=creator, ayonto_recordtable="contact", **created)))
        # Two drafts of the creator that both fit: none is chosen.
        twice = self.with_a_fitting_draft("field-read-none", ayonto_draftid=new, ayonto_actoruserid=creator, **created)
        second = copy.deepcopy(twice["before"]["rows"][-1])
        second["columns"]["ayonto_draftid"] = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
        second["key"] = second["key"].replace(new, second["columns"]["ayonto_draftid"])
        twice["before"]["rows"].append(second)
        self.assertEqual(none, expected_read(self.contract, twice))

        # The same through the file: beside a draft of another column, a wrong answer of the read is still found.
        def problems_with(version):
            document = copy.deepcopy(self.document)
            position = next(index for index, scenario in enumerate(document["scenarios"]) if scenario["id"] == "field-read-stale")
            document["scenarios"][position] = self.with_a_fitting_draft("field-read-stale", ayonto_sourcefield="name")
            document["scenarios"][position]["expect"]["result"].update(version=version)
            return scenario_problems(self.contract, document)

        # The draft itself is a row the file may hold; all it costs is the chain this read begins.
        beside = problems_with(5)
        self.assertEqual(["coverage: there is no chain from stale to current"], [problem[:49] for problem in beside])
        wrong = [problem for problem in problems_with(4) if problem not in beside]
        self.assertEqual(1, len(wrong))
        self.assertIn("field-read-stale: by the state before, field.read answers stale with version 5", wrong[0])

    def test_the_markdown_a_read_delivers(self):
        s = self.scenario
        self.assertAllReported([
            ("a field.read that leaves the version as it is delivers the Markdown the field state holds",
             lambda d: s(d, "reread-commit-foreign-version")["expect"]["outputColumns"].update(ayonto_markdown="**Hallo** Welt")),
            ("a field.read that leaves the version as it is delivers the Markdown the field state holds",
             lambda d: s(d, "field-read-stale")["expect"]["outputColumns"].update(ayonto_markdown="Hallo Welt")),
        ])

    def test_a_markdown_has_the_plain_text_its_hash_names(self):
        """The check works out no Markdown. The file formats with three marks alone, and that much it can hold against the hash."""
        s, row = self.scenario, self.row
        words = "does not have the plain text its hash names"
        self.assertEqual("Hallo Welt, alt und neu", plain_text_of("**Hallo** *Welt*, ~~alt~~ und `neu`"))
        self.assertEqual("Hallo Welt", plain_text_of("~~**Hallo**~~ ***Welt***"))
        self.assertAllReported([
            # The data the check let through before: a Markdown with more text than the hash beside it names.
            ("reread-commit-foreign-version: the Markdown of the row f|account|", lambda d: row(s(d, "reread-commit-foreign-version"), "fieldstate")["columns"].update(
                ayonto_markdown="**Hallo** *Welt*, ~~alt~~ und `neu`")),
            ("field-read-current: the Markdown of the row f|account|", lambda d: row(s(d, "field-read-current"), "fieldstate")["columns"].update(
                ayonto_plainhash=plain_hash("Hallo Welt!"))),
            ("field-read-catches-up: the Markdown of the row d|account|", lambda d: row(s(d, "field-read-catches-up"), "draft")["columns"].update(
                ayonto_markdown="**Hallo** Welt")),
            ("draft-save: the Markdown of the request " + words, lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_plainhash=plain_hash("Hallo"))),
            ("draft-save, after: the Markdown of the row d|account|", lambda d: row(s(d, "draft-save"), "draft", "after")["columns"].update(
                ayonto_plainhash=plain_hash("Hallo"))),
            ("draft-commit, after: the Markdown of the row f|account|", lambda d: row(s(d, "draft-commit"), "fieldstate", "after")["columns"].update(
                ayonto_markdown="**Hallo**")),
        ])
        # A planted row may hold anything: it is not what the plug-in wrote.
        planted = [scenario for scenario in self.document["scenarios"]
                   for held in scenario["before"]["rows"] if held["genuine"] is False and held["columns"].get("ayonto_markdown")]
        self.assertTrue(planted)

    def test_what_a_request_leaves_in_other_rows(self):
        s, row = self.scenario, self.row

        def without(name, kind):
            def spoil(document):
                scenario = self.scenario(document, name)
                scenario["after"] = [entry for entry in scenario["after"] if entry["kind"] != kind]
            return spoil

        def without_gone(name, count=1):
            def spoil(document):
                scenario = self.scenario(document, name)
                gone = [entry for entry in scenario["after"] if entry["columns"] is None][:count]
                scenario["after"] = [entry for entry in scenario["after"] if entry not in gone]
            return spoil

        marks = "the first read that finds the version stale marks it"
        grows = "after names the usage row with"
        named = "after names the lock row and every row the call deleted or emptied"
        self.assertAllReported([
            (marks, lambda d: row(s(d, "field-read-stale"), "fieldstate", "after")["columns"].update(ayonto_stalesince=None)),
            (marks, lambda d: s(d, "field-read-stale-withheld").pop("after")),
            (marks, lambda d: s(d, "field-read-oversize").pop("after")),
            # The usage row a draft.save creates is a row the request wrote: after names it.
            ("the draft grows by 70: " + grows, without("draft-save-text-changed", "usage")),
            ("the draft grows by 64: " + grows + " 64", lambda d: row(s(d, "draft-save"), "usage", "after")["columns"].update(ayonto_size=65)),
            (grows, lambda d: row(s(d, "draft-save-replaces-draft"), "usage", "after")["columns"].pop("ayonto_savedon")),
            (grows + " 564", lambda d: row(s(d, "draft-save-over-dead-draft"), "usage", "after")["columns"].update(ayonto_size=500)),
            ("a draft that does not grow leaves the usage row as it was", lambda d: row(s(d, "draft-save-without-growth"), "usage", "after")["columns"].update(ayonto_size=501)),
            ("without ayonto_data the plug-in stores", lambda d: row(s(d, "draft-save-without-data"), "draft", "after")["columns"].update(ayonto_data={"directory": [], "more": 1})),
            ("without ayonto_data the plug-in stores", lambda d: row(s(d, "draft-save-without-data"), "draft", "after")["columns"].pop("ayonto_data")),
            ("draft.commit answers the version of the field state plus one", lambda d: s(d, "draft-commit")["expect"]["result"].update(version=7)),
            ("draft.commit answers the version of the field state plus one", lambda d: s(d, "draft-commit-first-version")["expect"]["result"].update(version=2)),
            ("a bound draft no longer runs under its draftId", without_gone("draft-bind-not-committed")),
            ("after names the settings row that was saved", lambda d: row(s(d, "settings-save-enable"), "settings", "after")["columns"].update(ayonto_version=2)),
            ("after names the settings row that was saved", without("settings-save-change", "settings")),
            (named + ": 49 deleted", without_gone("cleanup-run-running")),
            (named, without("cleanup-run-protected-column", "maintenance")),
            (named + ": 3 deleted and 0 emptied", lambda d: row(s(d, "cleanup-run-first-call"), "fieldstate", "after")["columns"].pop("ayonto_markdown")),
            (named + ": 2 deleted", without_gone("cleanup-run-planted-rows")),
            (named + ": 0 deleted", without_gone("cleanup-run-request-without-expiry")),
            ("the own request row is never in after", lambda d: s(d, "draft-save")["after"].append(
                {"kind": "request", "key": "r|00000000-0000-4000-8000-000000000999", "genuine": True, "columns": {"ayonto_requeststatus": 141440002}})),
        ])
        self.assertEqual(70, 2 * (units("**Hallo** neue Welt") + units(compact(EMPTY_DATA))))

    def test_what_becomes_of_the_draft_a_save_replaces(self):
        s, row = self.scenario, self.row
        becomes = "after names the field state it becomes, with version "
        nothing = "this draft.save adopts nothing"
        name = "draft-save-adopts-replaced"

        def adopts_as_well(other):
            """Puts the adoption of the one scenario that adopts into one that does not."""
            def spoil(document):
                s(document, other)["after"].append(copy.deepcopy(row(s(document, name), "fieldstate", "after")))
            return spoil

        self.assertAllReported([
            (becomes + "6", lambda d: s(d, name)["after"].remove(row(s(d, name), "fieldstate", "after"))),
            (becomes + "6", lambda d: row(s(d, name), "fieldstate", "after")["columns"].update(ayonto_version=7)),
            (becomes + "6", lambda d: row(s(d, name), "fieldstate", "after")["columns"].update(ayonto_savedon="2026-12-22T19:29:55Z")),
            (becomes + "6", lambda d: row(s(d, name), "fieldstate", "after")["columns"].pop("ayonto_stalesince")),
            (becomes + "1", lambda d: s(d, name)["before"]["rows"].remove(row(s(d, name), "fieldstate"))),
            (nothing, adopts_as_well("draft-save-replaced-new-one-fits")),
            (nothing, adopts_as_well("draft-save-replaced-does-not-fit")),
            (nothing, adopts_as_well("draft-save-replaced-version-moved-on")),
            (nothing, adopts_as_well("draft-save-replaced-plain-too-long")),
            # Without a living draft under the key there is nothing to adopt.
            (nothing, lambda d: row(s(d, name), "draft").update(genuine=False)),
            (nothing, lambda d: row(s(d, name), "draft")["columns"].update(
                ayonto_savedon="2026-12-21T19:30:00Z", ayonto_expireson="2026-12-22T19:30:00Z")),
            # The one thing that decides in the scenario where somebody else was first.
            (becomes + "7", lambda d: row(s(d, "draft-save-replaced-version-moved-on"), "draft")["columns"].update(ayonto_version=6)),
        ])

    def test_when_the_clean_up_rests(self):
        s, row = self.scenario, self.row
        words = "cleanup.run is skipped exactly if"
        self.assertAllReported([
            (words, lambda d: row(s(d, "cleanup-run-continues"), "maintenance")["columns"]["ayonto_data"].update(lastCallOn="2026-12-22T19:29:55Z")),
            (words, lambda d: row(s(d, "cleanup-run-skipped-recent-call"), "maintenance")["columns"]["ayonto_data"].update(lastCallOn="2026-12-22T19:29:50Z")),
            (words, lambda d: row(s(d, "cleanup-run-skipped"), "maintenance")["columns"]["ayonto_data"].update(runStartedOn="2026-12-22T18:30:00Z")),
            # The distance counts, whichever time is the later one: a few seconds ahead is too soon, an hour ahead is not.
            (words, lambda d: s(d, "cleanup-run-skipped-just-ahead")["expect"]["result"].update(state="finished")),
            (words, lambda d: row(s(d, "cleanup-run-skipped-just-ahead"), "maintenance")["columns"]["ayonto_data"].update(
                runStartedOn="2026-12-22T20:30:00Z", lastCallOn="2026-12-22T19:30:10Z")),
            (words, lambda d: row(s(d, "cleanup-run-start-far-ahead"), "maintenance")["columns"]["ayonto_data"].update(runStartedOn="2026-12-22T20:29:59Z")),
            (words, lambda d: row(s(d, "cleanup-run-start-far-ahead"), "maintenance")["columns"]["ayonto_data"].update(lastCallOn="2026-12-22T19:30:09Z")),
            # A planted lock row counts as none.
            (words, lambda d: row(s(d, "cleanup-run-skipped"), "maintenance").update(genuine=False)),
            (words, lambda d: s(d, "cleanup-run-first-call")["expect"]["result"].update(state="skipped", deleted=0, emptied=0)),
            ("a skipped call writes nothing", lambda d: s(d, "cleanup-run-skipped")["after"].append(
                {"kind": "usage", "key": "u|11111111-1111-4111-8111-111111111111|20261222", "genuine": True, "columns": {"ayonto_size": 1}})),
            ("a skipped call writes nothing", lambda d: row(s(d, "cleanup-run-skipped"), "maintenance", "after")["columns"].update(ayonto_savedon="2026-12-22T19:30:00Z")),
        ])

    def test_what_the_clean_up_does_follows_from_the_state_before(self):
        s, row = self.scenario, self.row
        words = "by the state before and the time, cleanup.run deletes "
        own = "11111111-1111-4111-8111-111111111111"

        def keyed(scenario: dict, end: str) -> dict:
            return next(held for held in scenario["before"]["rows"] if held["key"].endswith(end))

        def state(document, name: str, where: str = "before") -> dict:
            return row(s(document, name), "maintenance", where)["columns"]["ayonto_data"]

        self.assertAllReported([
            # Which rows are dead. A draft and a request that have expired go, whether after names them or not; one that lives stays.
            (words, lambda d: keyed(s(d, "cleanup-run-first-call"), "|description|" + own)["columns"].update(
                ayonto_savedon="2026-12-21T19:10:00Z", ayonto_expireson="2026-12-22T19:10:00Z")),
            (words, lambda d: keyed(s(d, "cleanup-run-first-call"), "000000000002")["columns"].update(ayonto_expireson="2026-12-22T19:30:00Z")),
            (words, lambda d: keyed(s(d, "cleanup-run-first-call"), "000000000001")["columns"].update(ayonto_expireson="2026-12-22T19:30:01Z")),
            # A request without an expiry is dead once it is older than a request lives.
            (words, lambda d: keyed(s(d, "cleanup-run-request-without-expiry"), "000000000002")["columns"].update(createdon="2026-12-22T19:19:59Z")),
            (words, lambda d: keyed(s(d, "cleanup-run-request-without-expiry"), "000000000001")["columns"].update(createdon="2026-12-22T19:20:00Z")),
            # A version keeps its Markdown for seven days after it was found stale, and for good in a column that is supported.
            (words, lambda d: row(s(d, "cleanup-run-first-call"), "fieldstate")["columns"].update(ayonto_stalesince="2026-12-15T19:30:00Z")),
            (words, lambda d: s(d, "cleanup-run-protected-column")["before"].update(columnSupported=True)),
            # A planted row goes, a genuine one beside it stays.
            (words, lambda d: keyed(s(d, "cleanup-run-planted-rows"), "22222222-2222-4222-8222-222222222222|20261222").update(genuine=False)),
            # How far a call gets: the share of each phase, the cursor it leaves, and what the run is at.
            (words, lambda d: state(d, "cleanup-run-running", "after")["cursors"].update(request="r|00000000-0000-4000-8000-000000000049")),
            (words, lambda d: state(d, "cleanup-run-running", "after").update(runOpen=False)),
            (words, lambda d: state(d, "cleanup-run-running", "after").update(lastFinishedOn="2026-12-22T19:30:00Z")),
            (words, lambda d: s(d, "cleanup-run-running")["expect"]["result"].update(state="finished")),
            (words, lambda d: s(d, "cleanup-run-first-call")["expect"]["result"].update(state="running")),
            (words, lambda d: state(d, "cleanup-run-first-call", "after").update(runStartedOn="2026-12-22T19:29:00Z")),
            # A run that is open goes on behind its cursor and keeps the time it began.
            (words, lambda d: state(d, "cleanup-run-continues")["cursors"].update(request="r|00000000-0000-4000-8000-000000000051")),
            (words, lambda d: state(d, "cleanup-run-continues").update(runStartedOn="2026-12-22T19:28:00Z")),
            (words, lambda d: state(d, "cleanup-run-continues", "after").update(lastFinishedOn=None)),
            # A planted lock row says nothing about a run: the call begins one of its own.
            (words, lambda d: row(s(d, "cleanup-run-continues"), "maintenance").update(genuine=False)),
            # A phase that deleted exactly its share is through if nothing is left that would have to go.
            (words, lambda d: s(d, "cleanup-run-share-just-enough")["expect"]["result"].update(state="running")),
            (words, lambda d: state(d, "cleanup-run-share-just-enough", "after").update(runOpen=True)),
            ("the lock row holds the state of the run as", lambda d: state(d, "cleanup-run-continues").pop("cursors")),
            ("the lock row holds the state of the run as", lambda d: state(d, "cleanup-run-continues").update(runOpen="yes")),
        ])
        # The scenarios show both ends of a share: one row more than a phase may delete in a call, and a run that ends.
        running = s(self.document, "cleanup-run-running")
        limit = {entry["name"]: entry["value"] for entry in self.contract["limits"]}
        phases = [phase for phase in self.contract["cleanup"]["phases"] if phase["availableFrom"] == MILESTONE]
        self.assertEqual(limit["cleanupRowsPerCall"] // len(phases) + 1, len([held for held in running["before"]["rows"] if held["kind"] == "request"]))
        deleted, emptied, left, answer = expected_cleanup(self.contract, running)
        share = limit["cleanupRowsPerCall"] // len(phases)
        self.assertEqual((share, [], "running", ["request"]), (len(deleted), emptied, answer, list(left["cursors"])))

        # The two shares end a phase differently (section 8.1). A row that stays, behind a share that is used up, holds nothing up.
        def with_requests(*lives: bool) -> dict:
            scenario = copy.deepcopy(running)
            scenario["before"]["rows"] = [
                {"kind": "request", "key": f"r|00000000-0000-4000-8000-{number:012d}", "genuine": True,
                 "columns": {"ayonto_requestkind": 1, "ayonto_requeststatus": 2, "ayonto_expireson": "2026-12-22T19:35:00Z" if alive else "2026-12-22T19:29:00Z"}}
                for number, alive in enumerate(lives, 1)]
            return scenario

        def ends(*lives: bool):
            deleted, _, left, answer = expected_cleanup(self.contract, with_requests(*lives))
            return len(deleted), answer, left["cursors"].get("request", "")[-4:]

        self.assertEqual((share, "finished", ""), ends(*[False] * share, *[True] * 5))
        self.assertEqual((share, "running", f"{share + 5:04d}"), ends(*[False] * share, *[True] * 5, False))
        # A query that comes back full does not say whether there is more: the next call finds out.
        look = limit["cleanupScanRowsPerCall"] // len(phases)
        self.assertEqual((0, "finished", ""), ends(*[True] * (look - 1)))
        self.assertEqual((0, "running", f"{look:04d}"), ends(*[True] * look))
        self.assertEqual((0, "running", f"{look:04d}"), ends(*[True] * look, False))

    def test_a_rejection_writes_nothing_but_for_the_one_that_locks(self):
        s, row = self.scenario, self.row
        nothing = "a rejection writes nothing besides its own row"
        locked = "LIMIT_DAILY_BYTES is the rejection that has written"
        self.assertAllReported([
            (nothing, lambda d: row(s(d, "draft-commit-denied"), "fieldstate", "after")["columns"].update(ayonto_version=6)),
            (nothing, lambda d: s(d, "draft-save-not-writable").update(after=copy.deepcopy(s(d, "draft-save")["after"]))),
            (nothing, lambda d: row(s(d, "settings-save-admin-required"), "settings", "after").update(
                genuine=True, columns={"ayonto_version": 1})),
            (nothing, lambda d: row(s(d, "draft-save-limit-daily-bytes"), "usage", "after")["columns"].update(ayonto_size=67108924)),
            (locked, lambda d: row(s(d, "draft-save-limit-daily-bytes"), "usage", "after")["columns"].update(ayonto_savedon="2026-12-22T19:28:00Z")),
            (locked, lambda d: s(d, "draft-save-limit-daily-bytes").pop("after")),
            # The row that is locked is the caller's own of the day.
            (locked, lambda d: s(d, "draft-save-limit-daily-bytes")["after"].pop(0)),
            (nothing, lambda d: s(d, "draft-save-limit-daily-bytes")["after"][1]["columns"].update(ayonto_savedon="2026-12-22T19:30:00Z")),
            (nothing, lambda d: s(d, "draft-save-limit-daily-bytes")["after"][2]["columns"].update(ayonto_savedon="2026-12-22T19:30:00Z")),
        ])

    def test_every_part_of_what_settings_read_answers(self):
        s = self.scenario
        slips = [
            lambda d: s(d, "settings-read-enabled")["expect"]["result"].update(enabled=False),
            lambda d: s(d, "settings-read-enabled")["expect"]["result"].update(version=4),
            lambda d: s(d, "settings-read-enabled")["expect"]["result"]["mentions"].update(graceSeconds=5),
            lambda d: s(d, "settings-read-enabled")["expect"]["result"]["images"].update(allowedHosts=[]),
            lambda d: s(d, "settings-read-enabled")["expect"]["result"].update(templates=[]),
            lambda d: s(d, "settings-read-enabled")["expect"]["result"]["limits"].update(markdownMaxLength=9999),
            lambda d: s(d, "settings-read-enabled")["expect"]["result"]["cleanup"].update(due=True),
            lambda d: s(d, "settings-read-run-open")["expect"]["result"]["cleanup"].update(lastRunOn=None),
            lambda d: s(d, "settings-read-admin")["expect"]["result"]["settings"]["mentions"].update(appId="x"),
            lambda d: s(d, "settings-read-without-row")["expect"]["result"].update(version=1),
            lambda d: s(d, "settings-read-without-row-admin")["expect"]["result"]["cleanup"].update(overdue=True),
            lambda d: s(d, "settings-read-planted-row")["expect"]["result"].update(enabled=True),
            lambda d: s(d, "settings-read-unsupported-column")["expect"]["result"].update(enabled=True),
            lambda d: s(d, "settings-read-due-after-a-day")["expect"]["result"]["cleanup"].update(due=False),
            lambda d: s(d, "settings-read-overdue-after-last-run")["expect"]["result"]["cleanup"].update(overdue=False),
            # Both limits are part of what they limit, and the distance counts, not the age.
            lambda d: s(d, "settings-read-not-due-before-a-day")["expect"]["result"]["cleanup"].update(due=True),
            lambda d: s(d, "settings-read-due-start-ahead")["expect"]["result"]["cleanup"].update(due=False),
            lambda d: s(d, "settings-read-overdue-without-run")["expect"]["result"]["cleanup"].update(overdue=False),
            lambda d: self.row(s(d, "settings-read-overdue-without-run"), "settings")["columns"].update(createdon="2026-12-15T19:30:01Z"),
            lambda d: self.row(s(d, "settings-read-overdue-after-last-run"), "maintenance")["columns"]["ayonto_data"].update(lastFinishedOn="2026-12-29T19:29:59Z"),
            lambda d: s(d, "field-off-other-field-still-sends")["expect"]["result"].update(enabled=True),
        ]
        for number, spoil in enumerate(slips):
            with self.subTest(number):
                self.assertReported(spoil, "settings.read answers")

    def test_a_file_that_covers_less(self):
        def without(test):
            def spoil(document):
                document["scenarios"] = [scenario for scenario in document["scenarios"] if not test(scenario)]
            return spoil

        def ends(*codes):
            return without(lambda s: s["expect"]["code"] in codes and "session" not in s)

        def reread(request, line):
            return without(lambda s: s.get("session", {}).get("after") == request and s["expect"].get("afterReread") == line)

        missing = "there is no scenario for "
        self.assertAllReported({
            "field.read has no scenario for its result case 3": without(lambda s: s["id"] == "field-read-stale-withheld"),
            "draft.bind has no scenario for its result case 1": without(lambda s: s["request"]["kind"] == "draft.bind" and s["expect"]["outcome"] == "done"),
            # A reread shows a result case to the control, but no fake of the organization service runs it.
            "field.read has no scenario for its result case 5": without(lambda s: s["id"] == "field-read-oversize"),
            "draft.save rejects with NAME_CONFLICT": without(lambda s: s["expect"]["code"] == "NAME_CONFLICT"),
            "draft.commit rejects with VERSION_CONFLICT at 2 step(s)": without(
                lambda s: s["id"] in ("draft-commit-version-moved-on", "draft-commit-back-at-adopted-text")),
            "draft.bind has no scenario that stays unanswered": without(lambda s: s["id"] == "transport-unanswered-draft-bind"),
            "field.read has no scenario that stays unanswered": without(lambda s: s["id"] == "transport-unanswered-field-read"),
            "without a settings row is missing for admin = True": without(lambda s: s["id"] == "settings-read-without-row-admin"),
            "without a settings row is missing for admin = False": without(lambda s: s["id"] in ("settings-read-without-row", "settings-read-planted-row")),
            "no scenario has the disturbance answerLost": without(lambda s: s.get("transport") == "answerLost"),
            "no scenario has the disturbance pluginInactive": without(lambda s: s.get("transport") == "pluginInactive"),
            "no scenario has the disturbance unanswered": without(lambda s: s.get("transport") == "unanswered"),
            "no scenario has the disturbance retryFails": without(lambda s: s.get("transport") == "retryFails"),
            # Every class of codes, and the code no class names.
            missing + "class retryOnce": without(lambda s: s["expect"]["reaction"] == "retryOnce"),
            missing + "class pageOff": ends("KEY_INDEX_INACTIVE", "PROTOCOL_VERSION"),
            missing + "class default": without(lambda s: s["expect"]["reaction"] == "keepAndHint" and "session" not in s),
            missing + "class later": without(lambda s: s["expect"]["reaction"] == "later"),
            missing + "class fieldOff": without(lambda s: s["expect"]["reaction"] == "fieldOff" and s["expect"]["outcome"] == "rejected" and "session" not in s),
            missing + "class resendOnce": ends("DRAFT_OUTDATED"),
            # Every request kind that reacts in its own way, after a code.
            missing + "override settings.read": without(lambda s: s["request"]["kind"] == "settings.read" and s["expect"]["code"] is not None),
            missing + "override field.read": without(lambda s: s["request"]["kind"] == "field.read" and s["expect"]["reaction"] == "plainTextUntilReload"
                                                     and s["expect"]["code"] is not None),
            missing + "override cleanup.run": without(lambda s: s["id"] == "cleanup-run-internal"),
            missing + "afterFailed draft.save": without(lambda s: s["request"]["kind"] == "draft.save" and s["expect"]["outcome"] == "failed"),
            missing + "afterFailed cleanup.run": without(lambda s: s["id"] == "transport-unanswered-cleanup-run"),
            # Every case that switches the page off.
            missing + "pageOff pluginInactive": without(lambda s: s.get("transport") == "pluginInactive"),
            missing + "pageOff KEY_INDEX_INACTIVE": ends("KEY_INDEX_INACTIVE"),
            missing + "pageOff PROTOCOL_VERSION": ends("PROTOCOL_VERSION"),
            # Every code the creation of a request can end with.
            missing + "code KEY_INDEX_INACTIVE": ends("KEY_INDEX_INACTIVE"),
            missing + "code PROTOCOL_CALLER": ends("PROTOCOL_CALLER"),
            missing + "code PROTOCOL_VERSION": ends("PROTOCOL_VERSION"),
            missing + "code PROTOCOL_KIND": ends("PROTOCOL_KIND"),
            missing + "code PROTOCOL_FIELDS": ends("PROTOCOL_FIELDS"),
            missing + "code PROTOCOL_OWNER": ends("PROTOCOL_OWNER"),
            missing + "code LIMIT_REQUESTS": ends("LIMIT_REQUESTS"),
            missing + "code CONCURRENT_UPDATE": ends("CONCURRENT_UPDATE"),
            missing + "code INTERNAL": ends("INTERNAL"),
            # Every way a reread ends.
            missing + "rereadOutcome draft.commit ownAdopted": reread("draft.commit", "ownAdopted"),
            missing + "rereadOutcome draft.commit foreignVersion": reread("draft.commit", "foreignVersion"),
            missing + "rereadOutcome draft.commit notAdopted": reread("draft.commit", "notAdopted"),
            missing + "rereadOutcome draft.commit noOwnDraft": reread("draft.commit", "noOwnDraft"),
            missing + "rereadOutcome draft.commit otherState": reread("draft.commit", "otherState"),
            missing + "rereadOutcome draft.bind ownAdopted": reread("draft.bind", "ownAdopted"),
            missing + "rereadOutcome draft.bind foreignVersion": reread("draft.bind", "foreignVersion"),
            missing + "rereadOutcome draft.bind bound": reread("draft.bind", "bound"),
            missing + "rereadOutcome draft.bind notBound": reread("draft.bind", "notBound"),
            missing + "rereadOutcome draft.bind otherState": reread("draft.bind", "otherState"),
            missing + "rereadOutcome draft.commit ownEarlierAdopted": reread("draft.commit", "ownEarlierAdopted"),
            missing + "rereadOutcome draft.commit oversize": reread("draft.commit", "oversize"),
            missing + "rereadOutcome draft.bind ownEarlierAdopted": reread("draft.bind", "ownEarlierAdopted"),
            missing + "rereadOutcome draft.bind oversize": reread("draft.bind", "oversize"),
            missing + "rereadFailed": without(lambda s: "session" in s and s["expect"]["reaction"] == "keepAndHint"),
            # A second request after a first one that failed, and none after one that was rejected: each has its scenario.
            missing + "onceMore draft.commit notAdopted after failed": without(lambda s: s["id"] == "reread-commit-not-adopted"),
            missing + "onceMore draft.commit notAdopted after rejected": without(lambda s: s["id"] == "reread-commit-not-adopted-after-code"),
            missing + "onceMore draft.bind notBound after failed": without(lambda s: s["id"] == "reread-bind-not-bound"),
            missing + "onceMore draft.bind notBound after rejected": without(lambda s: s["id"] == "reread-bind-not-bound-after-code"),
            missing + "reread pluginInactive": without(lambda s: s["id"] == "reread-plugin-inactive"),
            # What follows a page and a field that are off.
            missing + "follows: nothing sent after pageOff": without(lambda s: "follows" in s and s["expect"]["reaction"] == "pageOff"),
            missing + "follows: nothing sent after fieldOff in the same field": without(lambda s: s["id"] == "field-off-same-field-sends-nothing"),
            missing + "follows: sent after fieldOff in another field": without(lambda s: s["id"] == "field-off-other-field-still-sends"),
        })

    CHAIN = ("field-read-stale", "stored-on-load-draft-save", "stored-on-load-draft-commit", "stored-on-load-read-current")

    def test_the_chain_from_stale_to_current(self):
        s, row = self.scenario, self.row
        words = "there is no chain from stale to current (client.storeOnLoad)"

        def without(name):
            def spoil(document):
                document["scenarios"] = [scenario for scenario in document["scenarios"] if scenario["id"] != name]
            return spoil

        self.assertAllReported([(words, without(name)) for name in self.CHAIN] + [
            # A link that does not start from what the one before left: a row more, a row less, another value, another record.
            (words, lambda d: row(s(d, self.CHAIN[2]), "usage")["columns"].update(ayonto_size=72)),
            (words, lambda d: s(d, self.CHAIN[3])["before"]["rows"].pop()),
            (words, lambda d: row(s(d, self.CHAIN[1]), "fieldstate")["columns"].pop("ayonto_stalesince")),
            (words, lambda d: s(d, self.CHAIN[3])["before"]["hostRecord"].update(modifiedOn="2026-12-22T19:00:00Z")),
            (words, lambda d: s(d, self.CHAIN[3])["request"]["columns"].update(ayonto_sourcefield="name")),
            # What is stored is what was carried over: the hash of the column, on the version that was read.
            (words, lambda d: s(d, self.CHAIN[1])["request"]["columns"].update(ayonto_version=4)),
            (words, lambda d: s(d, self.CHAIN[1])["request"]["columns"].update(ayonto_plainhash=plain_hash("Hallo Welt"))),
            (words, lambda d: s(d, self.CHAIN[2])["request"]["columns"].update(ayonto_sequence=2)),
            # And the read at the end delivers it, as the version the commit answered.
            (words, lambda d: s(d, self.CHAIN[3])["expect"]["outputColumns"].update(ayonto_markdown="**Hallo** Welt")),
            (words, lambda d: s(d, self.CHAIN[3])["expect"]["result"].update(version=5)),
            # One caller reads, stores and adopts. Each of the two has a case of its own: the three later links by
            # another caller, and the adoption alone by another caller.
            (words, lambda d: [s(d, name)["caller"].update(admin=True) for name in self.CHAIN[1:]]),
            (words, lambda d: s(d, self.CHAIN[2])["caller"].update(admin=True)),
            # The chain begins with a version that is stale, not with any read.
            (words, lambda d: s(d, self.CHAIN[0])["expect"]["result"].update(state="current")),
            # It begins without a living draft of the caller's own: with one, the control does not store on load.
            (words, lambda d: s(d, self.CHAIN[0])["expect"]["result"].update(draftSequence=1)),
            # The draft.save carries the first number, not any number the two requests agree on.
            (words, lambda d: [s(d, name)["request"]["columns"].update(ayonto_sequence=2) for name in self.CHAIN[1:3]]),
            # No draft is the number 0. In Python `False == 0`; in the file they are not the same.
            (words, lambda d: s(d, self.CHAIN[0])["expect"]["result"].update(draftSequence=False)),
        ])
        # Somebody who gets no Markdown has nothing to carry a change into: such a read names no version to rest a draft on.
        read = next(kind for kind in self.contract["requestKinds"] if kind["name"] == "field.read")
        withheld = next(case for case in read["resultCases"] if case["when"] == {"state": "stale", "withheld": True})
        self.assertNotIn("version", withheld["fields"])
        self.assertEqual([], withheld["outputColumns"])
        # The file has exactly this one chain.
        chain = [self.scenario(self.document, name) for name in self.CHAIN]
        self.assertEqual(["field.read", "draft.save", "draft.commit", "field.read"], [link["request"]["kind"] for link in chain])
        self.assertEqual(["stale", "current"], [chain[0]["expect"]["result"]["state"], chain[3]["expect"]["result"]["state"]])
        self.assertEqual(chain[1]["request"]["columns"]["ayonto_markdown"], chain[3]["expect"]["outputColumns"]["ayonto_markdown"])

    def test_the_file_asks_for_every_item_the_contract_names(self):
        """The list above is written out; this holds it against the contract, so that a new class or code cannot go unasked."""
        reactions = self.contract["client"]["reactions"]
        lines = [line for name in ("draft.commit", "draft.bind") for line in reactions["afterReread"][name]]
        asked = (
            len(reactions["classes"]) + 1 + len(reactions["overrides"]) + len(reactions["afterFailed"]) + len(reactions["pageOff"])
            + len(self.contract["errors"]["guard"]) + len(lines)
            + len([line for line in lines if line["then"] == "sendOnceMore"]) * len(SESSION_FIRST) + 2 + len(FOLLOWS)
        )
        document = copy.deepcopy(self.document)
        document["scenarios"] = [self.scenario(document, "settings-read-enabled")]
        document["leftOut"] = []
        problems = [problem for problem in scenario_problems(self.contract, document) if "there is no scenario for " in problem]
        self.assertEqual(asked, len(problems))
        self.assertEqual(9 + 3 + 7 + 3 + 12 + 14 + 4 + 2 + 3, asked)

    def test_a_contract_that_moved_on(self):
        """The file is held against the contract, so a changed contract shows in the file."""

        def kind(contract, name):
            return next(k for k in contract["requestKinds"] if k["name"] == name)

        def limit(contract, name):
            return next(e for e in contract["limits"] if e["name"] == name)

        def reactions(contract):
            return contract["client"]["reactions"]

        def guard(contract, code):
            return next(e for e in contract["errors"]["guard"] if e["code"] == code)

        def swap(items, one, other):
            first, second = items.index(one), items.index(other)
            items[first], items[second] = items[second], items[first]

        def lines(contract, request):
            return reactions(contract)["afterReread"][request]

        def line(contract, request, name):
            return next(entry for entry in lines(contract, request) if entry["name"] == name)

        def phase(contract, name):
            return next(entry for entry in contract["cleanup"]["phases"] if entry["name"] == name)

        cleans = "by the state before and the time, cleanup.run deletes "

        changes = [
            ("the control reacts with", lambda c: reactions(c)["classes"][2]["codes"].remove("LIMIT_DRAFTS")),
            ("does not reject with", lambda c: kind(c, "draft.bind")["rejections"].remove("BIND_DENIED")),
            ("exactly the fields of one result case", lambda c: kind(c, "draft.save")["result"].append("size")),
            ("settings.read answers", lambda c: limit(c, "cleanupOverdueDays").update(value=30)),
            # What settings.read delivers is read from the contract, not from a list of this test.
            ("settings.read answers", lambda c: kind(c, "settings.read")["resultParts"]["limits"].append("jsonMaxLength")),
            ("settings.read answers", lambda c: kind(c, "settings.read")["resultParts"]["mentions"].remove("graceSeconds")),
            ("hours after it was saved", lambda c: limit(c, "draftTtlHours").update(value=48)),
            ("oversize is the state", lambda c: limit(c, "markdownMaxLength").update(value=20000)),
            ("has no scenario for its result case", lambda c: kind(c, "field.read")["resultCases"].append(
                {"when": {"state": "locked"}, "fields": ["state"], "outputColumns": []})),
            # One timeout of settings.read would switch the page off again.
            ("transport-unanswered-settings-read: after failed the control reacts with pageOff", lambda c: next(
                e for e in reactions(c)["afterFailed"] if e["request"] == "settings.read").update(reaction="pageOff")),
            ("settings-save-not-supported: after COLUMN_NOT_SUPPORTED the control reacts with fieldOff", lambda c: reactions(c).update(notSentInM1=[])),
            ("leftOut: afterFailed settings.save has to have a scenario", lambda c: reactions(c).update(notSentInM1=[])),
            ("there is no scenario for pageOff LIMIT_REQUESTS", lambda c: reactions(c)["pageOff"].append("LIMIT_REQUESTS")),
            ("there is no scenario for class soon", lambda c: reactions(c)["classes"].append({"name": "soon", "codes": []})),
            ("there is no scenario for override draft.bind", lambda c: reactions(c)["overrides"].append(
                {"request": "draft.bind", "classes": ["plainText"], "reaction": "nothing"})),
            ("there is no scenario for rereadOutcome draft.commit newLine", lambda c: lines(c, "draft.commit").insert(
                0, {"name": "newLine", "when": ["current", "oversize"], "markdown": "kept", "then": "continue", "hint": "none"})),
            ("after this reread the control is at noOwnDraft", lambda c: lines(c, "draft.commit").remove(line(c, "draft.commit", "notAdopted"))),
            # Without the line for an earlier draft of the session, its adoption reads as a foreign version, and the formatting is lost.
            ("reread-commit-own-earlier-adopted: after this reread the control is at foreignVersion",
             lambda c: lines(c, "draft.commit").remove(line(c, "draft.commit", "ownEarlierAdopted"))),
            ("reread-bind-own-earlier-adopted: after this reread the control is at foreignVersion",
             lambda c: lines(c, "draft.bind").remove(line(c, "draft.bind", "ownEarlierAdopted"))),
            # The first line that applies decides: behind the foreign version, the two lines for an own adoption never apply.
            ("reread-commit-own-adopted: after this reread the control is at foreignVersion",
             lambda c: swap(lines(c, "draft.commit"), line(c, "draft.commit", "ownAdopted"), line(c, "draft.commit", "foreignVersion"))),
            ("reread-commit-oversize: after this reread the control is at otherState", lambda c: lines(c, "draft.commit").remove(line(c, "draft.commit", "oversize"))),
            ("reread-bind-oversize: after this reread the control is at otherState", lambda c: lines(c, "draft.bind").remove(line(c, "draft.bind", "oversize"))),
            # A second request after a rejection, too: the scenarios after a code say otherwise.
            ("reread-commit-not-adopted-after-code: at notAdopted, after a first request that was rejected, the control goes on with sendOnceMore",
             lambda c: reactions(c)["afterReread"]["onceMore"].update(onlyAfter="rejected")),
            ("reread-commit-not-adopted: at notAdopted, after a first request that failed, the control goes on with saveWithNextChange",
             lambda c: reactions(c)["afterReread"]["onceMore"].update(onlyAfter="rejected")),
            ("reread-bind-not-bound-after-code: at notBound, after a first request that was rejected, the control goes on with keepAndHint and shows the hint notSaved",
             lambda c: reactions(c)["afterReread"]["onceMore"]["afterRejection"].update(then="keepAndHint")),
            ("reread-commit-not-adopted-after-code: at notAdopted, after a first request that was rejected, the control goes on with saveWithNextChange and shows the hint none",
             lambda c: reactions(c)["afterReread"]["onceMore"]["afterRejection"].update(hint="none")),
            ("reread-commit-foreign-version: at foreignVersion, after a first request that was rejected, the control goes on with showReadVersion and shows the hint none",
             lambda c: line(c, "draft.commit", "foreignVersion").update(hint="none")),
            ("reread-commit-own-earlier-adopted: at ownEarlierAdopted, after a first request that was rejected, the control goes on with continue",
             lambda c: line(c, "draft.commit", "ownEarlierAdopted").update(then="continue")),
            # A row nobody worked on, read after draft.commit: the page is off, as the contract says in so many words.
            ("reread-plugin-inactive: after failed the control reacts with keepAndHint", lambda c: reactions(c)["afterReread"].update(pluginInactive="keepAndHint")),
            ("reread-limit-requests: after LIMIT_REQUESTS the control reacts with later", lambda c: reactions(c)["afterReread"]["classesThatApply"].append("later")),
            ("reread-unanswered: after failed the control reacts with plainTextUntilReload", lambda c: reactions(c)["afterReread"].update(
                rereadFailed="plainTextUntilReload")),
            # The codes of an exception are read from errors.guard.
            ("leftOut: code PROTOCOL_WRITE has to have a scenario", lambda c: guard(c, "PROTOCOL_WRITE")["raisedOn"].append("Create")),
            ("PROTOCOL_OWNER is not a code the creation of a request can end with", lambda c: guard(c, "PROTOCOL_OWNER").update(raisedOn=["Update"])),
            ("there is no scenario for code PROTOCOL_NEW", lambda c: c["errors"]["guard"].append(
                {"code": "PROTOCOL_NEW", "description": "New.", "raisedOn": ["Create"]})),
            ("the creation of this request ends with PROTOCOL_KIND", lambda c: swap(c["errors"]["guardOrder"], "PROTOCOL_VERSION", "PROTOCOL_KIND")),
            ("the creation of this request ends with PROTOCOL_FIELDS", lambda c: swap(c["errors"]["guardOrder"], "PROTOCOL_KIND", "PROTOCOL_FIELDS")),
            ("exception-limit-requests: nothing in the scenario makes", lambda c: limit(c, "openRequestsPerUser").update(value=51)),
            ("the creation of this request ends with LIMIT_REQUESTS", lambda c: limit(c, "openRequestsPerUser").update(value=2)),
            ("by the state before, field.read answers stale", lambda c: limit(c, "staleVersionDays").update(value=9)),
            ("by the state before, field.read answers", lambda c: c["fieldStateRank"].reverse()),
            ("a rejection writes nothing besides its own row", lambda c: c["requestRow"]["rejectionWrites"]["exceptions"].clear()),
            ("is the rejection that has written", lambda c: c["requestRow"]["rejectionWrites"]["exceptions"]["LIMIT_DAILY_BYTES"]["columns"].append("ayonto_expireson")),
            ("cleanup.run is skipped exactly if", lambda c: limit(c, "cleanupIntervalMinutes").update(value=20)),
            ("cleanup.run is skipped exactly if", lambda c: limit(c, "cleanupCallGapSeconds").update(value=3)),
            # What the clean-up deletes and empties is worked out from the contract: the limits, the phases and what makes a row dead.
            ("cleanup-run-running: " + cleans, lambda c: limit(c, "cleanupRowsPerCall").update(value=100)),
            ("cleanup-run-running: " + cleans, lambda c: limit(c, "cleanupScanRowsPerCall").update(value=100)),
            ("cleanup-run-request-without-expiry: " + cleans, lambda c: limit(c, "requestTtlMinutes").update(value=12)),
            ("cleanup-run-first-call: " + cleans, lambda c: limit(c, "staleVersionDays").update(value=9)),
            ("cleanup-run-planted-rows: " + cleans, lambda c: phase(c, "draft")["when"].remove("planted")),
            ("cleanup-run-request-without-expiry: " + cleans, lambda c: phase(c, "request")["when"].remove("noExpiryAndOld")),
            ("cleanup-run-protected-column: " + cleans, lambda c: phase(c, "stale")["when"].remove("columnNotSupported")),
            ("cleanup-run-first-call: " + cleans, lambda c: phase(c, "stale").update(action="delete")),
            ("cleanup-run-first-call: " + cleans, lambda c: phase(c, "usage").update(availableFrom="M2")),
            # A part of settings.read from a source this check does not know is not taken for the settings.
            ("settings-read-enabled: settings.read takes its part cleanup from somewhere, a source this check does not know",
             lambda c: kind(c, "settings.read")["resultParts"].update(cleanup="somewhere")),
            ("settings-read-admin: settings.read takes its part settings from everything, a source this check does not know",
             lambda c: kind(c, "settings.read")["resultParts"].update(settings="everything")),
            ("which the choice does not have", lambda c: c["choices"]["ayonto_requeststatus"].pop(1)),
        ]
        for words, change in changes:
            with self.subTest(words):
                contract = copy.deepcopy(self.contract)
                change(contract)
                problems = scenario_problems(contract, self.document)
                self.assertTrue([problem for problem in problems if words in problem], f"nothing says '{words}': {problems[:3]}")


if __name__ == "__main__":
    unittest.main()
