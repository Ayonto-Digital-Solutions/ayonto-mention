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
`field.read`, the version after `draft.commit`, what a request leaves in other
rows. The check is a function that returns what is wrong, so the last class can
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
EXPECT_WITH_SESSION = ["afterReread"]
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
SESSION_FIELDS = ["after", "baseVersion", "sequence", "markdown"]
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
        return "pageOff"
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
        "actorIsCaller": result.get("actorUserId") == caller,
        "markdownIsTheSessions": output.get("ayonto_markdown") == session["markdown"],
        "draftSequenceIsOwn": result.get("draftSequence") == session["sequence"],
        "draftSequenceIsOther": "draftSequence" in result and result["draftSequence"] != session["sequence"],
    }
    lines = contract["client"]["reactions"]["afterReread"][session["after"]]
    return next((line["name"] for line in lines if all(holds.get(name, False) for name in line["when"])), None)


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
        "due": started is None or state["runOpen"] or now - moment(started) > timedelta(hours=limit["cleanupDueHours"]),
    }
    if admin:
        since = finished if finished is not None else (row["columns"].get("createdon") if row else None)
        cleanup["overdue"] = since is not None and now - moment(since) > timedelta(days=limit["cleanupOverdueDays"])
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
        elif admin:
            result[part] = {name: value for name, value in stored.items() if name != "templates"}
    return result


def expected_read(contract: dict, scenario: dict):
    """State, version and editor `field.read` answers, by `fieldStateRank` (section 6.8).

    None where the read may adopt a draft: then the adoption rule decides, and
    the state before alone does not say (section 6.9, steps 3 and 4).
    """
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    before, now = scenario["before"], moment(scenario["now"])
    plain = before["hostRecord"]["plainText"].replace("\r\n", "\n").replace("\r", "\n")
    columns = scenario["request"]["columns"]
    key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
    state = next((row["columns"] for row in before["rows"] if row["key"] == key and row["genuine"]), None)
    too_long = units(plain) > limit["markdownMaxLength"]
    fits = state is not None and state["ayonto_plainhash"] == plain_hash(plain)
    has_markdown = state is not None and bool(state.get("ayonto_markdown"))
    version = state["ayonto_version"] if state else 0
    actor = state["ayonto_actoruserid"] if state else None
    if not too_long and not fits:
        alive = [row["columns"] for row in before["rows"] if row["kind"] == "draft" and row["genuine"]
                 and moment(row["columns"]["ayonto_expireson"]) > now]
        if [draft for draft in alive if draft["ayonto_plainhash"] == plain_hash(plain)]:
            return None
        if has_markdown and plain == "":
            # Step 2: the read replaces the version by the empty one, and that one fits the empty text.
            fits, has_markdown, version, actor = True, False, version + 1, SYSTEM
    stale_since = state.get("ayonto_stalesince") if state else None
    holds = {
        "plainTooLong": too_long,
        "noFieldState": state is None,
        "matches": fits,
        "emptyFieldState": not has_markdown,
        "staleTooLong": stale_since is not None and now - moment(stale_since) > timedelta(days=limit["staleVersionDays"]),
        "otherwise": True,
    }
    name = next(entry["state"] for entry in contract["fieldStateRank"] if holds[entry["when"]])
    return name, version, actor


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
        + ["rereadFailed"]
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

    def draft_size(columns: dict) -> int:
        return 2 * (units(columns.get("ayonto_markdown") or "") + units(compact(columns.get("ayonto_data", EMPTY_DATA))))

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

    for scenario in scenarios:
        name = scenario.get("id") if isinstance(scenario, dict) else None
        if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name):
            say(f"{name}: an id is lower case words joined by hyphens")
            continue
        if [field for field in SCENARIO_FIELDS if field not in scenario] or [field for field in scenario if field not in SCENARIO_FIELDS + SCENARIO_OPTIONAL]:
            say(f"{name}: a scenario has {SCENARIO_FIELDS} and may have {SCENARIO_OPTIONAL}")
            continue

        # The request.
        request = scenario["request"]
        if not isinstance(request, dict) or list(request) != REQUEST_FIELDS or not isinstance(request["columns"], dict):
            say(f"{name}: a request has {REQUEST_FIELDS}")
            continue
        if request["kind"] not in kinds:
            say(f"{name}: {request['kind']} is not a request kind of {MILESTONE}")
            continue
        kind, columns = kinds[request["kind"]], request["columns"]

        # Who runs it, and what is disturbed.
        runs, transport, fault, session = scenario["runs"], scenario.get("transport"), scenario.get("fault"), scenario.get("session")
        if not isinstance(runs, list) or not runs or [run for run in runs if run not in RUNS] or len(set(runs)) != len(runs):
            say(f"{name}: runs names who runs the scenario, out of {RUNS}")
            continue
        if "transport" in scenario and transport not in TRANSPORTS:
            say(f"{name}: {transport} is not a disturbance; there are {TRANSPORTS}")
            continue
        if "fault" in scenario and fault not in FAULTS:
            say(f"{name}: {fault} is not a fault; there are {sorted(FAULTS)}")
            continue
        if "session" in scenario and (
            not isinstance(session, dict) or list(session) != SESSION_FIELDS
            or session["after"] not in every_kind or not isinstance(after_reread.get(session["after"]), list)
            or not is_number(session["baseVersion"], 0) or not is_number(session["sequence"], 1) or not isinstance(session["markdown"], str)
        ):
            say(f"{name}: a session has {SESSION_FIELDS}: the request the control reads after, the version and number of its draft, and its Markdown")
            continue
        if session is not None and kind["name"] != "field.read":
            say(f"{name}: a session makes a field.read the reread after {session['after']}; {kind['name']} is no read")
            continue
        web_only = transport is not None or "follows" in scenario or session is not None
        if kind["name"] in not_sent:
            if web_only or runs != ["organizationService"]:
                say(f"{name}: the control does not send {kind['name']} in {MILESTONE}: the fake of the organization service runs it alone")
        elif web_only != (runs == ["webApi"]):
            say(f"{name}: what only the control shows (transport, follows, session) is run by the Web API fake alone, and everything else by the fake of the organization service too")
        if not is_time(scenario["now"]):
            say(f"{name}: now is the plug-in time in UTC")
            continue
        now = moment(scenario["now"])
        caller = scenario["caller"]
        if (not isinstance(caller, dict) or list(caller) != CALLER_FIELDS or not is_identifier(caller["userId"])
                or [field for field in CALLER_FIELDS[1:] if not isinstance(caller[field], bool)]):
            say(f"{name}: the caller has {CALLER_FIELDS}: an id and four rights")
            continue

        expect = scenario["expect"]
        expect_fields = EXPECT_FIELDS + (EXPECT_WITH_SESSION if session is not None else [])
        if not isinstance(expect, dict) or list(expect) != expect_fields:
            say(f"{name}: the expectation has {EXPECT_FIELDS}, and with a session {EXPECT_WITH_SESSION} too")
            continue
        outcome, code, result, output, reaction = (expect[field] for field in EXPECT_FIELDS)
        if outcome not in OUTCOMES:
            say(f"{name}: {outcome} is not an outcome; there are {OUTCOMES}")
            continue

        # The columns of the request, and what about them breaks the form the guard asks for.
        needs = {entry["column"]: entry["need"] for entry in kind["input"]}
        breaks: list[str] = []
        unreadable = False
        for column, value in columns.items():
            if column in MAY_OVERRIDE:
                usual = {"ayonto_kind": next(value for value, row_kind in choices["ayonto_kind"].items() if row_kind == "request"),
                         "ayonto_schemaversion": contract["schemaVersion"], "ownerid": caller["userId"]}
                wrong = (value in [entry["value"] for entry in every_kind.values()] if column == "ayonto_requestkind" else value == usual[column])
                if wrong or (column == "ownerid" and not is_identifier(value)) or (column != "ownerid" and not is_number(value, 0)):
                    say(f"{name}: {column} in a request is there to break the protocol: it names another value than the one who runs the scenario sets")
                    unreadable = True
            elif column in client_columns:
                say(f"{name}: {column} is one of the six columns of every request row; the one who runs the scenario sets it")
            elif column in JSON_COLUMNS and not isinstance(value, dict):
                say(f"{name}: the request gives {column} as an object")
                unreadable = True
            elif column not in needs:
                breaks.append(f"{kind['name']} does not take the column {column}")
            elif column not in JSON_COLUMNS and not has_form(column, value):
                breaks.append(f"{column} does not have the form or the range of section 3")
        missing = [column for column, need in needs.items() if need == "required" and column not in columns]
        either = [column for column, need in needs.items() if need == "oneOf"]
        if missing:
            breaks.append(f"the required column {missing[0]} is missing")
        if either and len([column for column in either if column in columns]) != 1:
            breaks.append(f"{kind['name']} needs exactly one of {either}")
        if unreadable:
            continue

        # The state before.
        before = scenario["before"]
        if not isinstance(before, dict) or list(before) != BEFORE_FIELDS or not isinstance(before["columnSupported"], bool):
            say(f"{name}: the state before has {BEFORE_FIELDS}")
            continue
        record = before["hostRecord"]
        if record is not None and (
            not isinstance(record, dict) or list(record) != HOST_RECORD_FIELDS or not isinstance(record["plainText"], str)
            or not is_identifier(record["createdBy"]) or not is_identifier(record["modifiedBy"])
            or not is_time(record["createdOn"]) or not is_time(record["modifiedOn"])
        ):
            say(f"{name}: the host record is null or has {HOST_RECORD_FIELDS}")
            continue
        if record is not None and "ayonto_recordid" not in columns:
            say(f"{name}: there is a host record, but the request names none")
        if rows_wrong(f"{name}, before", before["rows"], True):
            continue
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
        was = {row["key"]: row for row in before["rows"]}

        # What it follows: a page or a field that is off sends nothing.
        followed = None
        if "follows" in scenario:
            earlier = by_id.get(scenario["follows"]) if isinstance(scenario["follows"], str) else None
            followed = earlier["expect"].get("reaction") if earlier and isinstance(earlier.get("expect"), dict) else None
            if earlier is None or "follows" in earlier or followed not in ("pageOff", "fieldOff") or not isinstance(earlier.get("request"), dict):
                say(f"{name}: follows names a scenario of this file that switched the page or its field off")
                continue
            silent = followed == "pageOff" or field_of(earlier) == field_of(scenario)
            if silent != (outcome == "notSent"):
                say(f"{name}: after {scenario['follows']} the control sends {'nothing' if silent else 'as usual'}: the page is off for every field, a field only for itself")
                continue
        elif outcome == "notSent":
            say(f"{name}: notSent needs follows: the scenario that switched the page or the field off")
            continue

        # The code the creation ends with, in the order of the guard (section 6.4).
        causes: dict = {}
        if fault is not None:
            causes[FAULTS[fault]] = f"the fault {fault}"
        if "ayonto_schemaversion" in columns:
            causes["PROTOCOL_VERSION"] = "the schema version is not the one of the contract"
        if "ayonto_kind" in columns or "ayonto_requestkind" in columns:
            causes["PROTOCOL_KIND"] = "the row is no request, or its request kind is unknown"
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
            continue
        if transport == "retryFails":
            if ends_with not in retry_codes:
                say(f"{name}: retryFails needs a fault the control tries once more after: one that ends with one of {retry_codes}")
                continue
        elif transport is None and outcome != "notSent":
            if ends_with is not None and (outcome, code) != ("exception", ends_with):
                say(f"{name}: the creation of this request ends with {ends_with}, as an exception: {causes[ends_with]}")
                continue
            if ends_with is None and outcome == "exception":
                say(f"{name}: nothing in the scenario makes the creation of the request end with {code}")
                continue

        # The expectation.
        wanted = expected_reaction(contract, kind["name"], outcome, code, transport, session is not None, followed)
        if reaction != wanted:
            say(f"{name}: after {code or outcome} the control reacts with {wanted} (client.reactions)")
        if session is not None:
            if outcome != "done" and wanted == after_reread["rereadFailed"]:
                covered.add("rereadFailed")
        elif outcome != "notSent" and kind["name"] not in not_sent:
            if code is not None:
                group = reaction_class(contract, code)
                if wanted == (reactions["default"] if group == "default" else group):
                    covered.add(f"class {group}")
                if [entry for entry in reactions["overrides"] if entry["request"] == kind["name"] and group in entry["classes"]]:
                    covered.add(f"override {kind['name']}")
            if outcome == "exception":
                covered.add(f"code {code}")
                if code in reactions["pageOff"] and wanted == "pageOff":
                    covered.add(f"pageOff {code}")
            if transport == "pluginInactive":
                covered.add(f"pageOff {transport}")
            elif outcome == "failed":
                covered.add(f"afterFailed {kind['name']}")
        if transport is not None:
            seen_transports.add(transport)
            if (outcome == "failed") != (transport in FAILING):
                say(f"{name}: an unanswered request, an inactive plug-in and a retry that fails end as failed; a lost answer is found by reading")
        elif outcome == "failed":
            say(f"{name}: failed needs a disturbance of the transport")
        if not isinstance(output, dict):
            say(f"{name}: outputColumns is an object, empty if the row delivers none")
            continue
        if outcome == "done":
            cases = kind.get("resultCases") or [{"when": {}, "fields": kind["result"], "outputColumns": kind["outputColumns"]}]
            if code is not None or not isinstance(result, dict):
                say(f"{name}: done has no code and a result")
                continue
            fitting = [index for index, case in enumerate(cases)
                       if all(result.get(field) == value for field, value in case["when"].items())]
            if len(fitting) != 1 or list(result) != cases[fitting[0]]["fields"]:
                say(f"{name}: the result has exactly the fields of one result case of {kind['name']}, in the order of the contract")
                continue
            if sorted(output) != sorted(cases[fitting[0]]["outputColumns"]):
                say(f"{name}: this result case delivers the columns {cases[fitting[0]]['outputColumns']}")
            if session is None:
                result_cases.setdefault(kind["name"], set()).add(fitting[0])
        elif outcome == "rejected":
            if code not in kind["rejections"]:
                say(f"{name}: {kind['name']} does not reject with {code}")
                continue
            if not isinstance(result, dict) or list(result) != rejected_with.get(code, []) or output:
                say(f"{name}: a rejection has an empty result and no output columns; only {sorted(rejected_with)} name {sorted(sum(rejected_with.values(), []))}")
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
            if expect["afterReread"] != line:
                say(f"{name}: after this reread the control is at {line} (client.reactions.afterReread)")
            if line is not None:
                covered.add(f"rereadOutcome {session['after']} {line}")

        # The state after.
        after = scenario.get("after")
        if "after" in scenario and web_only:
            say(f"{name}: after is what the plug-in leaves; the Web API fake has nothing to compare it with")
            continue
        if "after" in scenario and outcome == "exception":
            say(f"{name}: an exception rolls everything back: there is no after")
            continue
        if "after" in scenario and rows_wrong(f"{name}, after", after, False):
            continue
        left_rows = {row["key"]: row["columns"] for row in after or []}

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
            locked = [row for row in after or [] if wrote and row["kind"] == wrote["row"] and row["columns"] is not None]
            if wrote and (len(locked) != 1 or [column for column in wrote["columns"] if locked[0]["columns"].get(column) != stamp(now)]):
                say(f"{name}: {code} is the rejection that has written: after names the {wrote['row']} row with {wrote['columns']} at the time of the request")
            for row in after or []:
                held = row["columns"]
                if row in locked:
                    held = {column: value for column, value in held.items() if column not in wrote["columns"]}
                if not unchanged(row["key"], held):
                    say(f"{name}: a rejection writes nothing besides its own row (requestRow.rejectionWrites): {row['key']} is not as it was")

        # What a result says, worked out from the state before.
        if outcome != "done":
            continue
        if kind["name"] == "settings.read":
            if result != expected_settings_result(contract, scenario):
                say(f"{name}: settings.read answers {expected_settings_result(contract, scenario)}")
            if settings_row_of(scenario) is None and not web_only:
                without_row.add(caller["admin"])
        if kind["name"] == "field.read":
            plain = record["plainText"] if record else None
            if plain is None or ("storedHash" in result and result["storedHash"] != plain_hash(plain)):
                say(f"{name}: storedHash is the hash of the plain text the host record holds")
                continue
            if (result["state"] == "oversize") != (units(plain.replace("\r\n", "\n").replace("\r", "\n")) > limit["markdownMaxLength"]):
                say(f"{name}: oversize is the state of a plain text longer than {limit['markdownMaxLength']}, and of no other")
            read = expected_read(contract, scenario)
            if read is not None:
                state, version, actor = read
                if result["state"] != state or result.get("version", version) != version or result.get("actorUserId", actor) != actor:
                    say(f"{name}: by the state before, field.read answers {state} with version {version} and the editor {actor} (fieldStateRank)")
                state_key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
                held = (was.get(state_key) or {}).get("columns") or {}
                marks = (state in ("stale", "oversize") and was.get(state_key, {}).get("genuine") is True
                         and bool(held.get("ayonto_markdown")) and held.get("ayonto_stalesince") is None)
                if marks and not web_only and (left_rows.get(state_key) or {}).get("ayonto_stalesince") != stamp(now):
                    say(f"{name}: the first read that finds the version stale marks it: after names ayonto_stalesince at the time of the request")
        if kind["name"] == "draft.save":
            fits = record is not None and columns["ayonto_plainhash"] == plain_hash(record["plainText"])
            if (result["expiresOn"], result["sequence"], result["matchesStored"]) != (
                    stamp(now + timedelta(hours=limit["draftTtlHours"])), columns["ayonto_sequence"], fits):
                say(f"{name}: draft.save answers the sequence it was sent, the expiry {limit['draftTtlHours']} hours from now, and whether the hash fits the stored text")
            if web_only:
                continue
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
        if kind["name"] == "draft.commit":
            state_key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
            draft_key = "|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"], caller["userId"]])
            based_on = was[state_key]["columns"]["ayonto_version"] if state_key in was and was[state_key]["genuine"] else 0
            if result["version"] != based_on + 1:
                say(f"{name}: draft.commit answers the version of the field state plus one, and 1 without a genuine field state")
            if not web_only and ((left_rows.get(state_key) or {}).get("ayonto_version") != result["version"] or left_rows.get(draft_key, 0) is not None):
                say(f"{name}: after shows what adopting does: the field state has the new version, and the draft is gone")
        if kind["name"] == "draft.bind":
            if result["bound"] is not True or result["images"] != 0 or (result["committed"] is True) != (result["version"] > 0):
                say(f"{name}: draft.bind answers bound, no images before M3, and a version exactly if it adopted")
            unbound_key = "|".join(["dn", caller["userId"], columns["ayonto_recordtable"], columns["ayonto_draftid"], columns["ayonto_sourcefield"]])
            if not web_only and left_rows.get(unbound_key, 0) is not None:
                say(f"{name}: a bound draft no longer runs under its draftId: after names {unbound_key} as gone")
        if kind["name"] == "settings.save":
            stored = settings_row_of(scenario)
            if result["version"] != (stored["columns"]["ayonto_version"] if stored else 0) + 1:
                say(f"{name}: settings.save answers the counter of the settings row plus one, and 1 without a genuine row")
            settings_key = f"s|{columns['ayonto_recordtable']}|{columns['ayonto_sourcefield']}"
            if (left_rows.get(settings_key) or {}).get("ayonto_version") != result["version"]:
                say(f"{name}: after names the settings row that was saved, with its counter")
        if kind["name"] == "cleanup.run":
            counts = [result["deleted"], result["emptied"]]
            if (result["state"] not in ("running", "finished", "skipped") or [n for n in counts if not is_number(n, 0)]
                    or (result["state"] == "skipped" and counts != [0, 0])):
                say(f"{name}: cleanup.run answers running, finished or skipped and two counts; a skipped call did nothing")
                continue
            lock_key = contract["cleanup"]["lockKey"]
            lock = was[lock_key]["columns"]["ayonto_data"] if lock_key in was and was[lock_key]["genuine"] else None
            rests = lock is not None and (
                (not lock["runOpen"] and lock["runStartedOn"] is not None
                 and now - moment(lock["runStartedOn"]) < timedelta(minutes=limit["cleanupIntervalMinutes"]))
                or (lock["lastCallOn"] is not None and now - moment(lock["lastCallOn"]) < timedelta(seconds=limit["cleanupCallGapSeconds"]))
            )
            if rests != (result["state"] == "skipped"):
                say(f"{name}: cleanup.run is skipped exactly if no run is open and the last began less than {limit['cleanupIntervalMinutes']} minutes ago, "
                    f"or the last call that worked began less than {limit['cleanupCallGapSeconds']} s ago")
            if web_only:
                continue
            if rests:
                if [key for key, held in left_rows.items() if not unchanged(key, held)]:
                    say(f"{name}: a skipped call writes nothing: after names rows as they were")
                continue
            deleted = [key for key, held in left_rows.items() if held is None and key in was]
            emptied = [key for key, held in left_rows.items() if held is not None and key.startswith("f|") and "ayonto_markdown" in held
                       and held["ayonto_markdown"] is None and key in was and was[key]["columns"].get("ayonto_markdown")]
            if counts != [len(deleted), len(emptied)] or left_rows.get(lock_key) is None:
                say(f"{name}: after names the lock row and every row the call deleted or emptied: {len(deleted)} deleted and {len(emptied)} emptied are named")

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

    def exactly(left, right) -> bool:
        """Equal as JSON writes it: in Python `False == 0`, in the file they are not the same."""
        return json.dumps(left) == json.dumps(right)

    chains = [
        (stale, save, commit, current)
        for stale in by_kind["field.read"]
        if answered(stale, "state") == "stale"
        and exactly(answered(stale, own_draft["field"]), own_draft["is"])
        for save in by_kind["draft.save"]
        if continues(stale, save) and save["caller"] == stale["caller"]
        and asked(save, "ayonto_plainhash") == answered(stale, "storedHash") and asked(save, "ayonto_version") == answered(stale, "version")
        and exactly(asked(save, "ayonto_sequence"), own_draft["is"] + 1)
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
            "outcomes": OUTCOMES, "transports": TRANSPORTS, "faults": FAULTS, "session": SESSION_FIELDS, "system": SYSTEM,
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
            ("draft.commit is no read", lambda d: s(d, "reread-commit-not-adopted")["request"].update(kind="draft.commit")),
            ("the expectation has", lambda d: s(d, "reread-commit-not-adopted")["expect"].pop("afterReread")),
            ("the expectation has", lambda d: s(d, "field-read-current")["expect"].update(afterReread=None)),
        ])

    def test_the_outcome_of_a_reread(self):
        s = self.scenario
        words = "after this reread the control is at"
        self.assertAllReported([
            (words + " notAdopted", lambda d: s(d, "reread-commit-not-adopted")["expect"].update(afterReread="ownAdopted")),
            # The formatting of the session must not be lost: the own draft is still there.
            (words + " notAdopted", lambda d: s(d, "reread-commit-not-adopted")["expect"].update(afterReread="noOwnDraft")),
            (words + " noOwnDraft", lambda d: s(d, "reread-commit-not-adopted")["session"].update(sequence=3)),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-not-adopted")["session"].update(baseVersion=4)),
            (words + " foreignVersion", lambda d: s(d, "reread-commit-own-adopted")["session"].update(markdown="**Hallo**")),
            (words + " otherState", lambda d: s(d, "reread-commit-other-state")["expect"].update(afterReread="notAdopted")),
            (words + " notBound", lambda d: s(d, "reread-bind-not-bound")["expect"].update(afterReread="bound")),
            (words + " bound", lambda d: s(d, "reread-bind-bound")["expect"].update(afterReread="otherState")),
            (words + " None", lambda d: s(d, "reread-unanswered")["expect"].update(afterReread="otherState")),
            (words + " None", lambda d: s(d, "reread-column-switched-off")["expect"].update(afterReread="noOwnDraft")),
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
        ])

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
        # A draft that fits the text may be adopted by the read: then the state before alone does not say.
        for name in ("field-read-catches-up", "field-read-binds-creators-draft"):
            self.assertIsNone(expected_read(self.contract, self.scenario(self.document, name)), name)
        self.assertEqual(("stale", 5, self.OTHER), expected_read(self.contract, self.scenario(self.document, "field-read-stale")))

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

    def test_when_the_clean_up_rests(self):
        s, row = self.scenario, self.row
        words = "cleanup.run is skipped exactly if"
        self.assertAllReported([
            (words, lambda d: row(s(d, "cleanup-run-continues"), "maintenance")["columns"]["ayonto_data"].update(lastCallOn="2026-12-22T19:29:55Z")),
            (words, lambda d: row(s(d, "cleanup-run-skipped-recent-call"), "maintenance")["columns"]["ayonto_data"].update(lastCallOn="2026-12-22T19:29:50Z")),
            (words, lambda d: row(s(d, "cleanup-run-skipped"), "maintenance")["columns"]["ayonto_data"].update(runStartedOn="2026-12-22T18:30:00Z")),
            # A planted lock row counts as none.
            (words, lambda d: row(s(d, "cleanup-run-skipped"), "maintenance").update(genuine=False)),
            (words, lambda d: s(d, "cleanup-run-first-call")["expect"]["result"].update(state="skipped", deleted=0, emptied=0)),
            ("a skipped call writes nothing", lambda d: s(d, "cleanup-run-skipped")["after"].append(
                {"kind": "usage", "key": "u|11111111-1111-4111-8111-111111111111|20261222", "genuine": True, "columns": {"ayonto_size": 1}})),
            ("a skipped call writes nothing", lambda d: row(s(d, "cleanup-run-skipped"), "maintenance", "after")["columns"].update(ayonto_savedon="2026-12-22T19:30:00Z")),
        ])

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
            "draft.commit rejects with VERSION_CONFLICT at 2 step(s)": without(lambda s: s["id"] == "draft-commit-version-moved-on"),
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
            missing + "rereadFailed": without(lambda s: "session" in s and s["expect"]["reaction"] == "keepAndHint"),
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
        asked = (
            len(reactions["classes"]) + 1 + len(reactions["overrides"]) + len(reactions["afterFailed"]) + len(reactions["pageOff"])
            + len(self.contract["errors"]["guard"]) + sum(len(reactions["afterReread"][name]) for name in ("draft.commit", "draft.bind")) + 1
        )
        document = copy.deepcopy(self.document)
        document["scenarios"] = [self.scenario(document, "settings-read-enabled")]
        document["leftOut"] = []
        problems = [problem for problem in scenario_problems(self.contract, document) if "there is no scenario for " in problem]
        self.assertEqual(asked, len(problems))
        self.assertEqual(9 + 3 + 7 + 3 + 12 + 10 + 1, asked)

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
            ("there is no scenario for rereadOutcome draft.commit newLine", lambda c: reactions(c)["afterReread"]["draft.commit"].insert(
                0, {"name": "newLine", "when": ["current", "versionIsBase", "actorIsCaller"], "markdown": "kept", "then": "continue", "hint": "none"})),
            ("after this reread the control is at noOwnDraft", lambda c: reactions(c)["afterReread"]["draft.commit"].pop(2)),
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
