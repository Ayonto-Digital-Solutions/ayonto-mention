#!/usr/bin/env python3
"""The scenarios of the second milestone agree with the contract, and with the ones of the first.

`testvectors/text-protocol.json` says what a plug-in of 2.0 answers and stays as
it is. `testvectors/text-protocol-m2.json` says what came with milestone 2 and
what ends differently since then. Three questions are asked here:

* Does a model that knows nothing but the contract (`text_protocol_model.py`)
  come to what the scenarios say? Its proof is the first file: with the contract
  of milestone 1 it has to come to every one of those expectations too.
* Is nothing of milestone 1 different by accident? The scenarios the second
  milestone answers differently are exactly the ones the second file replaces,
  and a replacement starts from the same state with the same request.
* Is the file sound in itself? Ids, keys, hashes, sizes, choice values, and no
  value outside the range of its column: the platform rejects such a request
  before the plug-in sees it.
"""

from __future__ import annotations

import copy
import functools
import json
import re
import unittest
import uuid
from datetime import timedelta

import text_protocol_model as model
from test_text_contract import SCENARIO_FORMAT, SCENARIOS_FILE_M2
from test_text_protocol_scenarios import (
    CALLER_FIELDS, EXPECT_FIELDS, HOST_RECORD_FIELDS, IDENTIFIER, KEY_PARTS, LEFT_OUT_FIELDS, NAME, OUTCOMES, PROCESSED_COLUMNS, REQUEST_FIELDS, ROOT,
    ROW_FIELDS, RUNS, SCENARIO_FIELDS, SYSTEM, SYSTEM_COLUMNS, TRANSPORTS, BEFORE_FIELDS, FAULTS,
    compact, draft_size, is_identifier, is_number, is_time, load_contract, load_scenarios, plain_hash, plain_text_of, reaction_class, units)
from text_contract import as_of

FORMAT = SCENARIO_FORMAT["addedInM2"]
SCENARIOS_PATH = ROOT / SCENARIOS_FILE_M2
#: `session` is no field of this file: `leftOut` says why.
OPTIONAL = ["note", "transport", "fault", "follows", "after", *FORMAT["scenarioOptional"]]
ID = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
KEYS = {**KEY_PARTS, "recipientUserId": IDENTIFIER, "episode": r"[1-9][0-9]*"}
IDENTIFIERS = ("ayonto_recordid", "ayonto_draftid", "ayonto_actoruserid", "ayonto_recipientuserid", "ayonto_eventid")
#: What a scenario replaces only the answer to.
SAME_IN_BOTH = ("runs", "now", "transport", "fault", "follows", "session", "caller", "request", "before")


def load_scenarios_m2() -> dict:
    return json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))


def together(first: dict, second: dict) -> dict:
    """Every scenario of both files by its id, a replacement in the place of what it replaces."""
    return {**{scenario["id"]: scenario for scenario in first["scenarios"]}, **{scenario["id"]: scenario for scenario in second["scenarios"]}}


def compared(contract: dict, milestone: str, scenario: dict, scenarios: dict, whole: bool) -> list[str]:
    """What the scenario and the model say differently. A scenario the model cannot work with is reported, too."""
    try:
        return model.differences(model.answer_to(contract, milestone, scenario, scenarios), scenario, whole)
    except (KeyError, ValueError, TypeError, AttributeError, StopIteration) as error:
        return [f"{scenario['id']}: the model cannot work it out: {type(error).__name__} {error}"]


@functools.lru_cache(maxsize=1)
def changed_since_m1() -> tuple:
    """The scenarios of the first file a plug-in of the second milestone answers differently."""
    contract, first = load_contract(), load_scenarios()
    scenarios = {scenario["id"]: scenario for scenario in first["scenarios"]}
    return tuple(scenario["id"] for scenario in first["scenarios"] if compared(contract, "M2", scenario, scenarios, False))


# --------------------------------------------------------------------------- #
# The form of the file
# --------------------------------------------------------------------------- #

def settings_paths(value: dict, prefix: str = "") -> list:
    """Every setting an object names, as its path."""
    found = []
    for name, held in value.items():
        found += settings_paths(held, f"{prefix}{name}.") if isinstance(held, dict) else [prefix + name]
    return found


class Form:
    """What is wrong with the form of one file, apart from what the model works out."""

    def __init__(self, contract: dict, document: dict):
        self.contract = as_of(contract, "M2")
        self.document = document
        self.columns = {column["logicalName"]: column for column in contract["columns"]}
        self.choices = {name: [entry["value"] for entry in entries] for name, entries in contract["choices"].items()}
        self.kinds = {kind["name"]: kind for kind in contract["rowKinds"]}
        self.requests = {kind["name"]: kind for kind in self.contract["requestKinds"]}
        self.not_sent = contract_not_sent(self.contract)
        self.problems: list[str] = []

    def say(self, text: str) -> None:
        self.problems.append(text)

    def check(self) -> list[str]:
        document = self.document
        if list(document) != FORMAT["file"]:
            self.say(f"the file: its fields are {FORMAT['file']}")
            return self.problems
        if (document["contract"], document["schemaVersion"]) != (self.contract["contract"], self.contract["schemaVersion"]):
            self.say("the file: contract and schemaVersion name the contract")
        if not str(document["description"]).strip():
            self.say("the file: description says what the file is")
        for name, fields in (("replaces", FORMAT["replaces"]), ("leftOut", LEFT_OUT_FIELDS)):
            for entry in document[name]:
                if list(entry) != fields or not all(isinstance(value, str) and value.strip() for value in entry.values()):
                    self.say(f"{name}: an entry has {fields}")
        seen: set = set()
        for scenario in document["scenarios"]:
            name = scenario.get("id")
            if not isinstance(name, str) or not ID.fullmatch(name):
                self.say(f"{name}: an id is lower case words joined by hyphens")
                continue
            if name in seen:
                self.say(f"{name}: the id is used twice")
            seen.add(name)
            self.scenario(name, scenario)
        return self.problems

    def scenario(self, name: str, scenario: dict) -> None:
        fields = set(scenario)
        if not set(SCENARIO_FIELDS) <= fields or not fields <= {*SCENARIO_FIELDS, *OPTIONAL}:
            self.say(f"{name}: a scenario has {SCENARIO_FIELDS} and may have {OPTIONAL}")
            return
        request, before, expect, caller = (scenario[part] for part in ("request", "before", "expect", "caller"))
        if list(request) != REQUEST_FIELDS or request["kind"] not in self.requests or self.requests[request["kind"]]["availableFrom"] == "M3":
            self.say(f"{name}: a request has {REQUEST_FIELDS}, and its kind is there in M2")
            return
        if list(expect) != EXPECT_FIELDS or expect["outcome"] not in OUTCOMES:
            self.say(f"{name}: the expectation has {EXPECT_FIELDS}, and its outcome is one of {OUTCOMES}")
        if scenario.get("transport") not in (None, *TRANSPORTS) or scenario.get("fault") not in (None, *FAULTS):
            self.say(f"{name}: a transport is one of {TRANSPORTS} and a fault one of {sorted(FAULTS)}")
        web_only = "transport" in scenario or "follows" in scenario
        server = ["organizationService"]
        wanted = [server] if request["kind"] in self.not_sent else [["webApi"]] if web_only else [RUNS, server]
        if scenario["runs"] not in wanted or (web_only and request["kind"] in self.not_sent):
            self.say(f"{name}: is run by {' or '.join(map(str, wanted))}")
        if not is_time(scenario["now"]):
            self.say(f"{name}: now is the plug-in time in UTC")
        rights = [field for field in caller if field != "userId"]
        if (list(caller) not in (CALLER_FIELDS, CALLER_FIELDS + FORMAT["callerOptional"]) or not is_identifier(caller["userId"])
                or not all(isinstance(caller[field], bool) for field in rights)):
            self.say(f"{name}: the caller has {CALLER_FIELDS} and may have {FORMAT['callerOptional']}")
        if web_only and "after" in scenario or expect["outcome"] == "exception" and "after" in scenario:
            self.say(f"{name}: says what is left, though nobody can compare it")
        self.before(name, before)
        self.request_columns(name, request, expect)
        for row in before["rows"]:
            self.row(name, row, True)
        keys = [row["key"] for row in before["rows"]]
        if len(set(keys)) != len(keys):
            self.say(f"{name}: two rows before have the same key")
        for row in scenario.get("after", []):
            self.row(name, row, False)
        outside = scenario.get("outside", {})
        if "outside" in scenario and (not outside or not set(outside) <= set(FORMAT["outside"]) or not all(outside.values())):
            self.say(f"{name}: outside names what was done, out of {FORMAT['outside']}")

    def before(self, name: str, before: dict) -> None:
        optional = [field for field in before if field not in BEFORE_FIELDS]
        if [field for field in before if field in BEFORE_FIELDS] != BEFORE_FIELDS or not set(optional) <= set(FORMAT["beforeOptional"]):
            self.say(f"{name}: the state before has {BEFORE_FIELDS} and may have {FORMAT['beforeOptional']}")
            return
        record = before["hostRecord"]
        if record is not None and (list(record) != HOST_RECORD_FIELDS or not all(is_identifier(record[field]) for field in ("createdBy", "modifiedBy"))
                                   or not all(is_time(record[field]) for field in ("createdOn", "modifiedOn"))):
            self.say(f"{name}: the host record is null or has {HOST_RECORD_FIELDS}")
        shapes = {
            "people": (FORMAT["person"], lambda e: is_identifier(e["userId"]) and e["is"] in FORMAT["personIs"]),
            "gone": (FORMAT["gone"], lambda e: re.fullmatch(NAME, e["table"]) and (e["recordId"] is None or is_identifier(e["recordId"]))),
            "shares": (FORMAT["share"], lambda e: is_identifier(e["recordId"]) and is_identifier(e["userId"]) and e["rights"]
                       and e["rights"] == [right for right in FORMAT["rights"] if right in e["rights"]]),
        }
        for field in optional:
            fields, sound = shapes[field]
            if not before[field] or not all(list(entry) == fields and sound(entry) for entry in before[field]):
                self.say(f"{name}: an entry of {field} has {fields} with values the format knows")

    def request_columns(self, name: str, request: dict, expect: dict) -> None:
        for column, value in request["columns"].items():
            if column not in self.columns:
                self.say(f"{name}: the request names {column}, which is no column")
            else:
                self.value(name, "the request", column, value)
        if request["kind"] == "settings.save" and expect["outcome"] == "done":
            self.settings(name, request["columns"]["ayonto_data"])
        if request["kind"] == "draft.save":
            self.content(name, "the request", request["columns"])

    def value(self, name: str, where: str, column: str, value) -> None:
        """Whether a value fits its column. An empty column is null."""
        about = self.columns[column]
        if value is None:
            return
        if about["type"] == "int":
            sound = is_number(value, about["minValue"]) and value <= about["maxValue"]
        elif about["type"] == "picklist":
            sound = value in self.choices[about["choice"]]
        elif about["type"] == "bit":
            sound = isinstance(value, bool)
        elif about["type"] == "datetime":
            sound = is_time(value)
        elif column == "ayonto_data":
            # Its size must not depend on who writes it.
            sound = isinstance(value, dict) and bool(re.fullmatch(r"[ -~]*", compact(value))) and not re.search(r"[<>&+'/\\]", compact(value))
        elif column in IDENTIFIERS:
            sound = is_identifier(value) or (column == "ayonto_actoruserid" and value == SYSTEM)
        else:
            sound = isinstance(value, str) and units(value) <= about["maxLength"]
        if not sound:
            self.say(f"{name}: {column} of {where} is {compact(value)[:80]}, which is no value of that column")

    def content(self, name: str, where: str, columns: dict) -> None:
        """The hash and the directory of a version beside its Markdown. Without Markdown there is no text to compare."""
        markdown = columns.get("ayonto_markdown")
        if markdown and "ayonto_data" in columns:
            for entry in columns["ayonto_data"]["directory"]:
                if "@" + entry["name"] not in plain_text_of(markdown):
                    self.say(f"{name}: the directory of {where} names {entry['name']}, who is not in its Markdown")
        if markdown and columns.get("ayonto_plainhash") and plain_hash(plain_text_of(markdown)) != columns["ayonto_plainhash"]:
            self.say(f"{name}: ayonto_plainhash of {where} is not the hash of its Markdown")

    def settings(self, name: str, data: dict) -> None:
        known = {setting["path"]: setting for setting in self.contract["settings"]}
        for path in settings_paths(data):
            setting = known.get(path)
            if setting is None:
                self.say(f"{name}: {path} is no setting")

    def row(self, name: str, row: dict, before: bool) -> None:
        if list(row) != ROW_FIELDS or row["kind"] not in self.kinds:
            self.say(f"{name}: a row has {ROW_FIELDS}, and its kind is one of the contract")
            return
        kind, key, columns = self.kinds[row["kind"]], row["key"], row["columns"]
        pattern = "|".join("".join(KEYS[part[1:-1]] if part.startswith("{") else re.escape(part) for part in re.split(r"(\{[A-Za-z0-9]+\})", form))
                           for form in kind["keyFormats"])
        if not re.fullmatch(pattern, key):
            self.say(f"{name}: {key} is no key of a {row['kind']} row")
            return
        if columns is None:
            if before or row["genuine"] is not None:
                self.say(f"{name}: {key} is not there, so genuine and columns are null, and only in after")
            return
        if not isinstance(row["genuine"], bool) or (not before and row["genuine"] is False):
            self.say(f"{name}: genuine of {key} is true or false, and true in after")
        for column, value in columns.items():
            if column in SYSTEM_COLUMNS.get(row["kind"], []) and before:
                if not is_time(value):
                    self.say(f"{name}: {column} of {key} is a time")
            elif column not in kind["required"] + kind["optional"]:
                self.say(f"{name}: {column} is no column of a {row['kind']} row")
            else:
                self.value(name, key, column, value)
        if before:
            missing = [column for column in kind["required"] if column not in columns]
            if missing and not (row["kind"] == "request" and not set(PROCESSED_COLUMNS) & set(columns)):
                self.say(f"{name}: {key} lacks {missing}")
        self.content(name, key, columns)
        self.key_columns(name, row)

    def key_columns(self, name: str, row: dict) -> None:
        """What a row says about itself has to be what its key says."""
        key, columns = row["key"], row["columns"]
        parts = key.split("|")
        named = {
            "s": ("ayonto_recordtable", "ayonto_sourcefield"),
            "f": ("ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield"),
            "d": ("ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield", "ayonto_actoruserid"),
            "dn": ("ayonto_actoruserid", "ayonto_recordtable", "ayonto_draftid", "ayonto_sourcefield"),
            "m": ("ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield", "ayonto_recipientuserid", "ayonto_episode"),
            "u": ("ayonto_actoruserid",),
        }.get(parts[0], ())
        for column, part in zip(named, parts[1:]):
            if column in columns and str(columns[column]) != part:
                self.say(f"{name}: {column} of {key} is {columns[column]}")
        if parts[0] == "m" and "ayonto_eventid" in columns:
            rule = self.contract["eventId"]
            text = rule["nameFormat"].format(table=parts[1], recordId=parts[2], field=parts[3], recipientUserId=parts[4], episode=parts[5])
            if columns["ayonto_eventid"] != str(uuid.uuid5(uuid.UUID(rule["namespace"]), text)):
                self.say(f"{name}: ayonto_eventid of {key} is not the one its key gives")
        if parts[0] == "m" and "ayonto_data" in columns:
            known, held = self.contract["mentionDelivery"]["data"], columns["ayonto_data"]
            if list(held) != list(known) or any(not set(about) <= set(known[part].get(channel, []))
                                                for part in known for channel, about in held[part].items()):
                self.say(f"{name}: ayonto_data of {key} holds what no delivery writes")
        if parts[0] in ("d", "dn") and {"ayonto_size", "ayonto_data"} <= set(columns) and columns["ayonto_size"] != draft_size(columns):
            self.say(f"{name}: ayonto_size of {key} is {columns['ayonto_size']}, and its content has {draft_size(columns)}")


def contract_not_sent(contract: dict) -> list:
    """The kinds the control of the second milestone does not send."""
    return contract["client"]["reactions"]["notSentInM2"]


# --------------------------------------------------------------------------- #
# What the file has to cover
# --------------------------------------------------------------------------- #

def asked_for(contract: dict) -> dict:
    """By entry of `covers`: what has to be there, one item for each case."""
    first, second = as_of(contract, "M1"), as_of(contract, "M2")
    added = [addition for addition in contract["additions"] if addition["from"] == "M2"]

    def new(path: str) -> list:
        return [addition["entry"] for addition in added if addition["path"] == path]

    kinds = {kind["name"]: kind for kind in second["requestKinds"]}
    new_kinds = [name for name, kind in kinds.items() if kind["availableFrom"] == "M2"]
    codes_before = {code for entry in first["client"]["reactions"]["classes"] for code in entry["codes"]}
    phase = next(phase for phase in second["cleanup"]["phases"] if phase["name"] == "mention")
    return {
        "everyScenarioThatChanged": [f"scenario {name}" for name in changed_since_m1()],
        "everySwitchCombination": [f"switches {one}, {other}" for one in ("on", "off") for other in ("on", "off")],
        "everyResultCaseAddedInM2": [f"result field.read {compact(case['when'])}" for case in new("requestKinds/field.read/resultCases")]
        + [f"rank {entry['when']}" for entry in new("fieldStateRank")] + [f"result {name}" for name in new_kinds],
        "everyRejectionAddedInM2": [f"rejection {name} {step['rejection']}" for name in new_kinds for step in kinds[name]["order"]],
        "everyRegisterOutcome": ["registered created", "registered duplicate", "registered with every channel", "registered with no channel",
                                 "registered with a share that is not allowed", "registered after one that is over by its version",
                                 "registered after one that is over by its age", "registered after one that is over without a version"],
        "everyInvalidRecipient": ["recipient self"] + [f"recipient {word}" for word in FORMAT["personIs"]],
        "bothClosingRules": ["closed because removed", "closed because never listed", "open because registered lately"],
        "changeOfHour": ["hour that is full", "hour that is another"],
        "everyConditionOfRequestingAgain": [f"requested again {condition}" for condition in phase["when"]] + ["requested once for both"],
        "extendedShare": ["share kept", "share revoked", "share gone", "shares running"],
        "everyAfterFailedAddedInM2": [f"afterFailed {entry['request']}" for entry in new("client/reactions/afterFailed")],
        "everyClassAddedInM2": [f"class {entry['name']}" for entry in new("client/reactions/classes") if not set(entry["codes"]) & codes_before]
        + [f"override {entry['request']}" for entry in new("client/reactions/overrides")],
        "runLeftOpenByM1": ["run without the phase mention"],
    }


def shown_by(contract: dict, scenario: dict) -> set:
    """Which of those items one scenario is an example of. Read from the state before it and what it says, not from the model."""
    contract = as_of(contract, "M2")
    status = {column: {entry["name"]: entry["value"] for entry in entries} for column, entries in contract["choices"].items()}
    kind, columns, before, expect = scenario["request"]["kind"], scenario["request"]["columns"], scenario["before"], scenario["expect"]
    rows = {row["key"]: row for row in before["rows"]}
    after = {row["key"]: row["columns"] for row in scenario.get("after", [])}
    result, shows = expect["result"] or {}, {f"scenario {scenario['id']}"}
    settings = next((row["columns"]["ayonto_data"] for row in before["rows"] if row["kind"] == "settings"), {})
    new_kinds = [entry["name"] for entry in contract["requestKinds"] if entry["availableFrom"] == "M2"]

    if expect["outcome"] == "rejected":
        shows.add(f"rejection {kind} {expect['code']}")
    if expect["outcome"] == "failed" and scenario.get("transport") == "unanswered":
        shows.add(f"afterFailed {kind}")
    if expect["code"] is not None and expect["reaction"] is not None:
        name = reaction_class(contract, expect["code"])
        shows |= {f"class {name}"} if name == expect["reaction"] else set()
        shows |= {f"override {entry['request']}" for entry in contract["client"]["reactions"]["overrides"]
                  if entry["request"] == kind and name in entry["classes"]}
    if kind in new_kinds and expect["outcome"] == "done":
        shows.add(f"result {kind}")
    if kind == "settings.read" and "markdown" in settings and result.get("enabled"):
        shows.add("switches {}, {}".format(*("on" if settings[name]["enabled"] else "off" for name in ("markdown", "mentions"))))
    if kind == "field.read" and result:
        state = next((row["columns"] for row in before["rows"] if row["kind"] == "fieldstate"), None)
        shows.add("result field.read " + compact({"state": result["state"]}))
        if state is not None and "ayonto_markdown" not in state and before["hostRecord"]["plainText"] and not after:
            fits = state["ayonto_plainhash"] == result["storedHash"]
            if result["state"] == "plain":
                shows.add("rank unformattedFits" if fits else "rank unformattedForWriter")
            elif fits:
                shows.add("rank unformattedWithoutPeople")
    if kind == "mention.register":
        shows |= shown_by_register(contract, status, scenario, settings, rows, after)
    if kind in ("draft.save", "draft.commit", "draft.bind", "field.read"):
        shows |= shown_by_closing(rows, after)
    if kind == "shares.revoke" and result:
        shows |= {"share kept"} if result["kept"] else set()
        revoked = len(scenario.get("outside", {}).get("sharesRevoked", []))
        shows |= ({"share revoked"} if revoked else set()) | ({"share gone"} if result["revoked"] > revoked else set())
        shows |= {"shares running"} if result["state"] == "running" else set()
    if kind == "cleanup.run":
        shows |= shown_by_requesting_again(contract, status, scenario, rows, after)
    return shows


def shown_by_register(contract: dict, status: dict, scenario: dict, settings: dict, rows: dict, after: dict) -> set:
    columns, before, expect = scenario["request"]["columns"], scenario["before"], scenario["expect"]
    shows, person = set(), columns.get("ayonto_recipientuserid")
    if expect["code"] == "RECIPIENT_INVALID":
        shows.add("recipient self" if person == scenario["caller"]["userId"] else f"recipient {before['people'][0]['is']}")
    if expect["outcome"] == "done":
        shows.add(f"registered {expect['result']['outcome']}")
    # The one before it, which a registration may end, and the one it makes.
    for key, held in after.items():
        if key.startswith("m|") and held == {"ayonto_episodeopen": False}:
            state = next((row["columns"] for row in rows.values() if row["kind"] == "fieldstate" and row["genuine"]), None)
            longest = next(entry["value"] for entry in contract["limits"] if entry["name"] == "unlistedMentionHours")
            asked = model.moment(rows[key]["columns"]["ayonto_deliveryrequestedon"])
            is_old = model.moment(scenario["now"]) - asked > timedelta(hours=longest)
            shows.add(f"registered after one that is over {'without a version' if state is None else 'by its age' if is_old else 'by its version'}")
    made = next((held for key, held in after.items() if key.startswith("m|") and held and "ayonto_eventid" in held), None)
    if made is not None:
        channels = [made[f"ayonto_{channel}status"] for channel in ("inapp", "email", "teams")]
        if channels == [status["ayonto_channelstatus"]["pending"]] * 3:
            shows.add("registered with every channel")
        if channels == [status["ayonto_channelstatus"]["notrequested"]] * 3:
            shows.add("registered with no channel")
        if made["ayonto_sharestatus"] == status["ayonto_sharestatus"]["denied"]:
            shows.add("registered with a share that is not allowed")
    for row in rows.values():
        held = row["columns"].get("ayonto_data", {}).get("mentions") if row["kind"] == "usage" else None
        if held and "count" in held and held["count"] >= settings["mentions"]["maxPerInitiatorPerHour"]:
            same = held["hour"] == model.moment(scenario["now"]).hour
            if same and expect["code"] == "LIMIT_INITIATOR_HOUR":
                shows.add("hour that is full")
            if not same and made is not None:
                shows.add("hour that is another")
    return shows


def shown_by_closing(rows: dict, after: dict) -> set:
    """Which rule closed an episode, seen from the directory of the version that is replaced."""
    shows = set()
    state = next((row["columns"] for row in rows.values() if row["kind"] == "fieldstate"), {})
    replaced = [entry["userId"] for entry in state.get("ayonto_data", {"directory": []})["directory"]]
    new = next((held for key, held in after.items() if key.startswith("f|") and held and "ayonto_version" in held), None)
    if new is None:
        return shows
    named = [entry["userId"] for entry in new.get("ayonto_data", {"directory": []})["directory"]]
    for key, row in rows.items():
        if row["kind"] != "mention" or not row["columns"]["ayonto_episodeopen"]:
            continue
        person = row["columns"]["ayonto_recipientuserid"]
        if key in after:
            shows.add("closed because removed" if person in replaced else "closed because never listed")
        elif person not in replaced and person not in named:
            shows.add("open because registered lately")
    return shows


def shown_by_requesting_again(contract: dict, status: dict, scenario: dict, rows: dict, after: dict) -> set:
    shows, again = set(), scenario.get("outside", {}).get("deliveriesRequested", [])
    for key, row in rows.items():
        if row["kind"] == "maintenance" and row["columns"]["ayonto_data"]["runOpen"] and "mention" not in row["columns"]["ayonto_data"]["cursors"]:
            shows.add("run without the phase mention")
        if row["kind"] != "mention":
            continue
        if row["genuine"] is False:
            shows |= {"requested again planted"} if key in after else set()
            continue
        held = row["columns"]
        sends = held["ayonto_emailstatus"] == status["ayonto_channelstatus"]["sending"]
        hangs = any(held[column] == status["ayonto_sharestatus" if channel == "share" else "ayonto_channelstatus"]["pending"]
                    for channel, column in contract["mentionDelivery"]["statusColumns"].items())
        if key in again:
            shows |= {"requested again emailSending"} if sends else {"requested again pendingTooLong"}
            shows |= {"requested once for both"} if sends and hangs else set()
    return shows


# --------------------------------------------------------------------------- #
# The whole
# --------------------------------------------------------------------------- #

def scenario_problems(contract: dict, first: dict, second: dict) -> list[str]:
    """What is wrong with the scenarios of the second milestone."""
    problems = Form(contract, second).check()
    if problems:
        return problems
    old = {scenario["id"]: scenario for scenario in first["scenarios"]}
    new = {scenario["id"]: scenario for scenario in second["scenarios"]}
    scenarios = together(first, second)

    # What is replaced: the same question, another answer.
    listed = [entry["id"] for entry in second["replaces"]]
    if len(set(listed)) != len(listed):
        problems.append("replaces: an id is there twice")
    for name in sorted(set(listed) - (set(old) & set(new))):
        problems.append(f"replaces: {name} has to be a scenario of both files")
    for name in sorted((set(old) & set(new)) - set(listed)):
        problems.append(f"{name}: is a scenario of the first file, and replaces does not name it")
    for name in sorted(set(listed) & set(old) & set(new)):
        for part in SAME_IN_BOTH:
            if json.dumps(old[name].get(part)) != json.dumps(new[name].get(part)):
                problems.append(f"{name}: replaces the answer only, and {part} is another one")
    for name in changed_since_m1():
        if name not in listed:
            problems.append(f"{name}: ends differently in M2, and replaces does not name it")
    for name in listed:
        if name in old and name not in changed_since_m1():
            problems.append(f"{name}: ends in M2 as it did in M1, and is replaced for nothing")

    # What the model comes to.
    for scenario in second["scenarios"]:
        if "follows" in scenario and scenario["follows"] not in scenarios:
            problems.append(f"{scenario['id']}: follows {scenario['follows']}, which is a scenario of neither file")
            continue
        problems += compared(contract, "M2", scenario, scenarios, True)
    return problems + coverage_problems(contract, second)


def coverage_problems(contract: dict, second: dict) -> list[str]:
    """What has to be there. An entry of leftOut takes the place of a scenario, and only where there is none."""
    problems = []
    wanted = asked_for(contract)
    shown = set().union(*(shown_by(contract, scenario) for scenario in second["scenarios"]))
    left_out = [entry["item"] for entry in second["leftOut"]]
    for name in FORMAT["covers"]:
        if name not in wanted:
            problems.append(f"covers: nothing works out {name}")
        for item in wanted.get(name, []):
            called = "code NOT_AVAILABLE" if item.endswith(" NOT_AVAILABLE") else item
            if item not in shown and called not in left_out:
                problems.append(f"coverage: {name} asks for a scenario of: {item}")
            if item in shown and called in left_out:
                problems.append(f"leftOut: there is a scenario of {item}")
    everything = {item for items in wanted.values() for item in items} | {"field session", "code NOT_AVAILABLE"}
    problems += [f"leftOut: {item} is nothing the contract asks a scenario for" for item in left_out if item not in everything]
    return problems


class TheModelIsTheContract(unittest.TestCase):
    def test_with_the_first_milestone_it_comes_to_every_scenario_of_2_0(self):
        contract, first = load_contract(), load_scenarios()
        scenarios = {scenario["id"]: scenario for scenario in first["scenarios"]}
        for scenario in first["scenarios"]:
            with self.subTest(scenario["id"]):
                self.assertEqual([], compared(contract, "M1", scenario, scenarios, False))

    def test_it_reports_a_difference_in_every_part_of_an_answer(self):
        """Compared with a spoilt scenario it must not agree: otherwise the test above proves nothing."""
        contract, first = load_contract(), load_scenarios()
        scenarios = {scenario["id"]: scenario for scenario in first["scenarios"]}
        spoil = {
            "outcome is": lambda s: s["expect"].update(outcome="rejected"),
            "code is": lambda s: s["expect"].update(code="INTERNAL"),
            "result is": lambda s: s["expect"]["result"].update(version=7),
            "outputColumns is": lambda s: s["expect"].update(outputColumns={"ayonto_markdown": "x"}),
            "reaction is": lambda s: s["expect"].update(reaction="pageOff"),
            "after does not name": lambda s: s["after"].pop(0),
            "after gives": lambda s: s["after"][0]["columns"].update(ayonto_version=7),
            "after names": lambda s: s["after"].append({"kind": "mention", "key": "m|x", "genuine": True, "columns": {}}),
            "outside is": lambda s: s.update(outside={"deliveriesRequested": ["x"]}),
        }
        for words, change in spoil.items():
            with self.subTest(words):
                broken = copy.deepcopy(scenarios["draft-commit"])
                change(broken)
                found = compared(contract, "M1", broken, scenarios, False)
                self.assertTrue([line for line in found if words in line], found)


class TheScenariosOfTheSecondMilestoneAgreeWithTheContract(unittest.TestCase):
    def test_the_file_is_there_under_the_name_the_contract_gives(self):
        self.assertEqual(as_of(load_contract(), "M2")["fakes"]["scenariosOfM2"], SCENARIOS_PATH.relative_to(ROOT).as_posix())
        self.assertEqual(as_of(load_contract(), "M2")["fakes"]["scenarioFormat"]["addedInM2"], FORMAT)

    def test_the_file_agrees_with_the_contract(self):
        self.assertEqual([], scenario_problems(load_contract(), load_scenarios(), load_scenarios_m2()))

    def test_everything_the_format_promises_is_worked_out(self):
        self.assertEqual(sorted(FORMAT["covers"]), sorted(asked_for(load_contract())))
        for name, items in asked_for(load_contract()).items():
            with self.subTest(name):
                self.assertTrue(items)


class EveryKindOfMistakeIsReported(unittest.TestCase):
    """A check that has only ever seen a correct file proves nothing."""

    @classmethod
    def setUpClass(cls):
        cls.contract, cls.first, cls.document = load_contract(), load_scenarios(), load_scenarios_m2()

    def assertAllReported(self, slips: list, check=None):
        check = check or functools.partial(scenario_problems, self.contract, self.first)
        for words, name, spoil in slips:
            with self.subTest(words, scenario=name):
                document = copy.deepcopy(self.document)
                # Only the one scenario that is spoilt, unless the whole file is: the others have been checked above.
                spoil(document if name is None else next(entry for entry in document["scenarios"] if entry["id"] == name))
                if name is not None:
                    changed = next(entry for entry in document["scenarios"] if entry["id"] == name)
                    problems = Form(self.contract, {**document, "scenarios": [changed]}).check()
                    problems = problems or compared(self.contract, "M2", changed, together(self.first, document), True)
                else:
                    problems = check(document)
                self.assertTrue([problem for problem in problems if words in problem], f"nothing says '{words}': {problems[:3]}")

    @staticmethod
    def drop(*names: str):
        """Takes scenarios out of the file."""
        def spoil(document):
            document["scenarios"] = [scenario for scenario in document["scenarios"] if scenario["id"] not in names]
        return spoil

    def test_a_spoilt_file(self):
        self.assertAllReported([
            ("its fields are", None, lambda d: d.update(extra=1)),
            ("name the contract", None, lambda d: d.update(schemaVersion=2)),
            ("says what the file is", None, lambda d: d.update(description=" ")),
            ("replaces: an entry has", None, lambda d: d["replaces"][0].update(reason="")),
            ("leftOut: an entry has", None, lambda d: d["leftOut"][0].pop("reason")),
            ("the id is used twice", None, lambda d: d["scenarios"].append(copy.deepcopy(d["scenarios"][0]))),
            ("lower case words joined by hyphens", None, lambda d: d["scenarios"][0].update(id="Settings Read")),
        ])

    def test_what_is_replaced(self):
        def same_again(document):
            document["scenarios"].append(copy.deepcopy(next(entry for entry in self.first["scenarios"] if entry["id"] == "draft-commit")))
            document["replaces"].append({"id": "draft-commit", "reason": "No reason."})

        self.assertAllReported([
            ("an id is there twice", None, lambda d: d["replaces"].append(d["replaces"][0])),
            ("has to be a scenario of both files", None, lambda d: d["replaces"].append({"id": "field-read-plain", "reason": "It is new."})),
            ("is a scenario of the first file, and replaces does not name it", None, lambda d: d["replaces"].pop(0)),
            ("ends differently in M2, and replaces does not name it", None, lambda d: (d["replaces"].pop(0), d["scenarios"].pop(0))),
            ("replaces the answer only, and before is another one", None, lambda d: d["scenarios"][0]["before"]["rows"].pop()),
            ("replaces the answer only, and caller is another one", None, lambda d: d["scenarios"][0]["caller"].update(hostRead=True)),
            ("is replaced for nothing", None, same_again),
        ])

    def test_the_form_of_a_scenario(self):
        self.assertAllReported([
            ("a scenario has", "field-read-plain", lambda s: s.update(session={})),
            ("a scenario has", "field-read-plain", lambda s: s.pop("now")),
            ("its kind is there in M2", "field-read-plain", lambda s: s["request"].update(kind="mention.list")),
            ("the expectation has", "field-read-plain", lambda s: s["expect"].pop("reaction")),
            ("a transport is one of", "mention-register-unanswered", lambda s: s.update(transport="slow")),
            ("is run by ['organizationService']", "shares-revoke", lambda s: s.update(runs=["organizationService", "webApi"])),
            ("is run by ['webApi']", "mention-register-unanswered", lambda s: s.update(runs=["organizationService", "webApi"])),
            ("now is the plug-in time", "field-read-plain", lambda s: s.update(now="2026-12-22 19:30")),
            ("the caller has", "mention-register-every-channel", lambda s: s["caller"].update(hostShare="yes")),
            ("the caller has", "field-read-plain", lambda s: s["caller"].pop("hostRead")),
            ("though nobody can compare it", "mention-register-concurrent", lambda s: s.update(after=[])),
            ("the state before has", "field-read-plain", lambda s: s["before"].update(others=[])),
            ("the host record is null or has", "field-read-plain", lambda s: s["before"]["hostRecord"].update(modifiedOn="yesterday")),
            ("an entry of people has", "mention-register-recipient-gone", lambda s: s["before"]["people"][0].update({"is": "away"})),
            ("an entry of gone has", "shares-revoke", lambda s: s["before"]["gone"][0].pop("table")),
            ("an entry of shares has", "shares-revoke", lambda s: s["before"]["shares"][0].update(rights=["write", "read"])),
            ("an entry of shares has", "shares-revoke", lambda s: s["before"]["shares"][0].update(rights=[])),
            ("outside names what was done", "shares-revoke", lambda s: s["outside"].update(deliveriesRequested=[])),
        ])

    def test_a_value_its_column_does_not_take(self):
        """The platform answers a number below the least of its column itself, with 0x8004432F: no plug-in runs."""
        def row(scenario: dict, kind: str) -> dict:
            return next(row for row in scenario["before"]["rows"] if row["kind"] == kind)

        none = "which is no value of that column"
        self.assertAllReported([
            (none, "draft-commit-plain-first-version", lambda s: s["request"]["columns"].update(ayonto_version=0)),
            (none, "draft-save-plain", lambda s: s["request"]["columns"].update(ayonto_sequence=0)),
            (none, "draft-save-plain", lambda s: s["request"]["columns"].update(ayonto_rulesversion=1001)),
            (none, "draft-save-plain", lambda s: s["request"]["columns"].update(ayonto_sequence=True)),
            (none, "mention-register", lambda s: s["request"]["columns"].update(ayonto_recipientuserid="DANA")),
            (none, "mention-register", lambda s: s["after"][1]["columns"].update(ayonto_episode=0)),
            (none, "mention-register", lambda s: s["after"][1]["columns"].update(ayonto_inappstatus=141440009)),
            (none, "field-read-plain", lambda s: row(s, "fieldstate")["columns"].update(ayonto_version=0)),
            (none, "field-read-plain", lambda s: row(s, "fieldstate")["columns"]["ayonto_data"]["directory"][0].update(name="Dana O'Neil")),
            (none, "field-read-plain", lambda s: row(s, "fieldstate")["columns"].update(ayonto_savedon="yesterday")),
            ("which is no column", "field-read-plain", lambda s: s["request"]["columns"].update(ayonto_other="x")),
            ("is no setting", "settings-save-formatting-off", lambda s: s["request"]["columns"]["ayonto_data"].update(formatting=True)),
        ])

    def test_a_spoilt_row(self):
        def row(scenario: dict, kind: str) -> dict:
            return next(row for row in scenario["before"]["rows"] if row["kind"] == kind)

        self.assertAllReported([
            ("a row has", "field-read-plain", lambda s: row(s, "fieldstate").pop("genuine")),
            ("is no key of a fieldstate row", "field-read-plain", lambda s: row(s, "fieldstate").update(key="f|account|description")),
            ("is no key of a mention row", "mention-register-again", lambda s: row(s, "mention").update(key=row(s, "mention")["key"][:-1] + "01")),
            ("genuine and columns are null", "draft-commit-closes-who-was-removed", lambda s: s["after"][1].update(genuine=True)),
            ("genuine of", "mention-register", lambda s: s["after"][1].update(genuine=False)),
            ("is no column of a mention row", "mention-register", lambda s: s["after"][1]["columns"].update(ayonto_savedon="2026-12-22T19:30:00Z")),
            ("lacks ['ayonto_version']", "field-read-plain", lambda s: row(s, "fieldstate")["columns"].pop("ayonto_version")),
            ("is not the hash of its Markdown", "draft-commit-formatted-over-plain", lambda s: row(s, "draft")["columns"].update(ayonto_markdown="**Hallo**")),
            ("who is not in its Markdown", "draft-commit-formatted-over-plain", lambda s: row(s, "draft")["columns"].update(ayonto_markdown="**Hallo**")),
            ("ayonto_recipientuserid of m|", "mention-register-again", lambda s: row(s, "mention")["columns"].update(ayonto_recipientuserid=s["caller"]["userId"])),
            ("is not the one its key gives", "mention-register", lambda s: s["after"][1]["columns"].update(ayonto_eventid=s["caller"]["userId"])),
            ("holds what no delivery writes", "draft-commit-closes-who-was-removed",
             lambda s: [r["columns"]["ayonto_data"]["delivery"].update(email={"activityId": "1"}) for r in s["before"]["rows"] if r["kind"] == "mention"]),
            ("holds what no delivery writes", "mention-register-again", lambda s: row(s, "mention")["columns"]["ayonto_data"].pop("texts")),
            ("ayonto_size of", "draft-save-plain", lambda s: s["after"][1]["columns"].update(ayonto_size=1)),
            ("two rows before have the same key", "field-read-plain", lambda s: s["before"]["rows"].append(copy.deepcopy(row(s, "fieldstate")))),
        ])

    def test_an_answer_the_contract_does_not_give(self):
        self.assertAllReported([
            ("outcome is", "field-read-plain", lambda s: s["expect"].update(outcome="failed")),
            ("result is", "field-read-plain", lambda s: s["expect"]["result"].update(state="current")),
            ("result is", "field-read-plain-changed-outside-reader", lambda s: s["expect"]["result"].update(state="plain")),
            ("result is", "mention-register-again", lambda s: s["expect"]["result"].update(episode=1)),
            ("code is", "mention-register-cooldown", lambda s: s["expect"].update(code="LIMIT_RECIPIENTS_FIELD")),
            ("reaction is", "mention-register-limit-requests", lambda s: s["expect"].update(reaction="later")),
            ("after does not name", "mention-register-initiator-limit", lambda s: s.pop("after")),
            ("after does not say that ['ayonto_inappstatus']", "draft-commit-closes-with-mentions-off",
             lambda s: s["after"][-1]["columns"].pop("ayonto_inappstatus")),
            ("which stays as it was", "cleanup-run-requests-the-confirmation-of-emails", lambda s: s["after"].append(
                {**copy.deepcopy(s["before"]["rows"][-1]), "columns": {"ayonto_episodeopen": True}})),
            ("outside is", "cleanup-run-requests-the-confirmation-of-emails", lambda s: s["outside"]["deliveriesRequested"].pop()),
            ("outside is", "cleanup-run-requests-the-confirmation-of-emails", lambda s: s["outside"]["deliveriesRequested"].reverse()),
        ])

    def test_what_has_to_be_there(self):
        without = "coverage: "
        self.assertAllReported([
            (without + "everySwitchCombination asks for a scenario of: switches off, off", None, self.drop("settings-read-plain-field")),
            (without + "everyResultCaseAddedInM2 asks for a scenario of: rank unformattedForWriter", None, self.drop("field-read-plain-changed-outside-writer")),
            (without + "everyRejectionAddedInM2 asks for a scenario of: rejection shares.revoke ADMIN_REQUIRED", None, self.drop("shares-revoke-admin-required")),
            (without + "everyRegisterOutcome asks for a scenario of: registered duplicate", None,
             self.drop("mention-register-duplicate", "mention-register-duplicate-beside-planted", "mention-register-duplicate-in-no-version")),
            (without + "everyRegisterOutcome asks for a scenario of: registered after one that is over by its version", None,
             self.drop("mention-register-episode-over")),
            (without + "everyRegisterOutcome asks for a scenario of: registered after one that is over by its age", None,
             self.drop("mention-register-episode-over-by-age")),
            (without + "everyRegisterOutcome asks for a scenario of: registered after one that is over without a version", None,
             self.drop("mention-register-episode-over-without-version")),
            (without + "everyInvalidRecipient asks for a scenario of: recipient supportUser", None, self.drop("mention-register-recipient-support")),
            (without + "bothClosingRules asks for a scenario of: closed because never listed", None,
             self.drop("draft-commit-closes-who-was-never-saved", "draft-commit-first-version-closes", "draft-commit-closes-200-at-most", "draft-bind-closes")),
            (without + "changeOfHour asks for a scenario of: hour that is another", None, self.drop("mention-register-next-hour")),
            (without + "everyConditionOfRequestingAgain asks for a scenario of: requested again planted", None, self.drop("cleanup-run-requests-what-hangs")),
            (without + "everyConditionOfRequestingAgain asks for a scenario of: requested once for both", None, self.drop("cleanup-run-requests-both-at-once")),
            (without + "extendedShare asks for a scenario of: share kept", None, self.drop("shares-revoke")),
            (without + "everyAfterFailedAddedInM2 asks for a scenario of: afterFailed mention.register", None, self.drop("mention-register-unanswered")),
            (without + "everyClassAddedInM2 asks for a scenario of: override mention.register", None, self.drop("mention-register-limit-requests")),
            (without + "runLeftOpenByM1 asks for a scenario of", None, self.drop("cleanup-run-left-open-by-2-0")),
            (without + "everyAfterFailedAddedInM2 asks for a scenario of: afterFailed shares.revoke", None, lambda d: d["leftOut"].pop(1)),
            ("leftOut: there is a scenario of recipient gone", None, lambda d: d["leftOut"].append({"item": "recipient gone", "reason": "Too much work."})),
            ("is nothing the contract asks a scenario for", None, lambda d: d["leftOut"].append({"item": "class soon", "reason": "No such class."})),
        ], functools.partial(coverage_problems, self.contract))

    def test_what_only_the_check_of_the_whole_file_sees(self):
        self.assertAllReported([
            ("coverage: everySwitchCombination", None, self.drop("settings-read-plain-field")),
            ("which is a scenario of neither file", None, lambda d: next(
                s for s in d["scenarios"] if s["id"] == "mention-register-after-field-off").update(follows="nothing")),
        ])


if __name__ == "__main__":
    unittest.main()
