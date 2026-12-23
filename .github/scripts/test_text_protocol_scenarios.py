#!/usr/bin/env python3
"""The shared protocol scenarios agree with the `ayonto_text` contract.

`testvectors/text-protocol.json` is run twice: by the tests of the plug-in,
against a fake of the organization service, and by the tests of the control,
against a fake of the Web API. Each scenario names a request, the state before
it and the row or the error that is expected. If the two sides ran different
files, or a file that had drifted from the contract, they would agree with
themselves and disagree with each other.

This test holds the file against the contract: request kinds, columns, codes,
the fields of every result case, the reaction of the control, hashes, sizes,
and that the file covers what the contract says it covers. The check is a
function that returns what is wrong, so the last class can spoil a copy of the
file and prove that each kind of mistake is reported.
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
FILE_FIELDS = ["contract", "schemaVersion", "description", "scenarios"]
SCENARIO_FIELDS = ["id", "runs", "now", "caller", "request", "before", "expect"]
SCENARIO_OPTIONAL = ["note", "transport", "after"]
RUNS = ["organizationService", "webApi"]
CALLER_FIELDS = ["userId", "admin", "hostRead", "hostWrite", "hostCreate"]
REQUEST_FIELDS = ["kind", "columns"]
BEFORE_FIELDS = ["columnSupported", "hostRecord", "rows"]
HOST_RECORD_FIELDS = ["plainText", "createdBy", "createdOn", "modifiedBy", "modifiedOn"]
ROW_FIELDS = ["kind", "key", "genuine", "columns"]
EXPECT_FIELDS = ["outcome", "code", "result", "outputColumns", "reaction"]
OUTCOMES = ["done", "rejected", "exception", "failed"]
TRANSPORTS = ["answerLost", "unanswered", "pluginInactive"]

#: The parts of the result of `settings.read` and where their values come from.
SETTINGS_READ_PARTS = {
    "mentions": ("enabled", "graceSeconds", "maxRecipientsPerField"),
    "images": ("enabled", "maxBytes", "maxPerField", "allowedHosts"),
}
SETTINGS_READ_LIMITS = ("markdownMaxLength", "draftDataMaxLength", "directoryMaxEntries", "imageMaxBytes")
#: The one system column a scenario names: `overdue` hangs on the age of the settings row.
SYSTEM_COLUMNS = {"settings": ["createdon"]}
#: The columns that hold JSON. A scenario gives them as an object.
JSON_COLUMNS = ("ayonto_data",)
#: The six columns every request row carries. The one who runs a scenario sets them.
CLIENT_COLUMNS = ["ayonto_textid", "ayonto_key", "ayonto_name", "ayonto_kind", "ayonto_schemaversion", "ayonto_requestkind"]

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


def expected_reaction(contract: dict, kind: str, outcome: str, code, transport):
    """What the control does, read from `client.reactions`."""
    reactions = contract["client"]["reactions"]
    if outcome == "done":
        return None
    if transport == "pluginInactive":
        return "pageOff"
    if outcome == "failed":
        return next((entry["reaction"] for entry in reactions["afterFailed"] if entry["request"] == kind), None)
    name = next((entry["name"] for entry in reactions["classes"] if code in entry["codes"]), "default")
    for entry in reactions["overrides"]:
        if entry["request"] == kind and name in entry["classes"]:
            return entry["reaction"]
    return reactions["default"] if name == "default" else name


def expected_settings_result(contract: dict, scenario: dict) -> dict:
    """What `settings.read` answers for the state a scenario starts from (sections 6.8, 8.1 and 9.2)."""
    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    rows = scenario["before"]["rows"]
    admin = scenario["caller"]["admin"]
    now = moment(scenario["now"])
    row = next((r for r in rows if r["kind"] == "settings" and r["genuine"]), None)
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
        "templates": stored["templates"],
        "limits": {name: limit[name] for name in SETTINGS_READ_LIMITS},
        "cleanup": cleanup,
        "admin": admin,
    }
    for part, names in SETTINGS_READ_PARTS.items():
        result[part] = {name: stored[part][name] for name in names}
    if admin:
        result["settings"] = {name: value for name, value in stored.items() if name != "templates"}
    return result


def scenario_problems(contract: dict, document: dict) -> list[str]:
    """Everything in the scenario file that the contract does not bear out."""
    problems: list[str] = []
    say = problems.append

    limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
    kinds = {kind["name"]: kind for kind in contract["requestKinds"] if kind["availableFrom"] == MILESTONE}
    row_kinds = {kind["name"]: kind for kind in contract["rowKinds"]}
    column_types = {column["logicalName"]: column["type"] for column in contract["columns"]}
    guard_codes = [entry["code"] for entry in contract["errors"]["guard"]]
    exception_codes = guard_codes + ["CONCURRENT_UPDATE", "INTERNAL"]
    rejected_with = contract["requestRow"]["storedResult"]["rejectedWith"]
    after_failed = {entry["request"] for entry in contract["client"]["reactions"]["afterFailed"]}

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
            known = row_kinds[kind]["required"] + row_kinds[kind]["optional"] + SYSTEM_COLUMNS.get(kind, [])
            for column in columns:
                if column not in known:
                    say(f"{where}: {key} has the column {column}, which a {kind} row does not have")
            for column, value in columns.items():
                if column in JSON_COLUMNS and not isinstance(value, dict):
                    say(f"{where}: {key} gives {column} as an object")
                    broken = True
                if column_types.get(column) == "datetime" and value is not None and not is_time(value):
                    say(f"{where}: {key} gives {column} as a time in UTC")
                    broken = True
            if before:
                for column in row_kinds[kind]["required"]:
                    if columns.get(column) is None:
                        say(f"{where}: {key} lacks the required column {column}")
                        broken = True
        for key in sorted({key for key in keys if isinstance(key, str) and keys.count(key) > 1}):
            say(f"{where}: the key {key} is there twice")
        return broken

    def draft_size(columns: dict) -> int:
        return 2 * (units(columns.get("ayonto_markdown") or "") + units(compact(columns["ayonto_data"])))

    result_cases: dict = {}
    rejections: dict = {}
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
        runs, transport = scenario["runs"], scenario.get("transport")
        if not isinstance(runs, list) or not runs or [run for run in runs if run not in RUNS] or len(set(runs)) != len(runs):
            say(f"{name}: runs names who runs the scenario, out of {RUNS}")
            continue
        if "transport" in scenario and transport not in TRANSPORTS:
            say(f"{name}: {transport} is not a disturbance; there are {TRANSPORTS}")
            continue
        if (transport is not None) != (runs == ["webApi"]):
            say(f"{name}: a disturbance of the transport is run by the Web API fake alone, and everything else by the fake of the organization service too")
        if not is_time(scenario["now"]):
            say(f"{name}: now is the plug-in time in UTC")
            continue
        now = moment(scenario["now"])
        caller = scenario["caller"]
        if (not isinstance(caller, dict) or list(caller) != CALLER_FIELDS or not is_identifier(caller["userId"])
                or [field for field in CALLER_FIELDS[1:] if not isinstance(caller[field], bool)]):
            say(f"{name}: the caller has {CALLER_FIELDS}: an id and four rights")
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
        expect = scenario["expect"]
        if not isinstance(expect, dict) or list(expect) != EXPECT_FIELDS:
            say(f"{name}: the expectation has {EXPECT_FIELDS}")
            continue
        outcome, code, result, output, reaction = (expect[field] for field in EXPECT_FIELDS)
        if outcome not in OUTCOMES:
            say(f"{name}: {outcome} is not an outcome; there are {OUTCOMES}")
            continue
        breaks_the_form = outcome == "exception" and code == "PROTOCOL_FIELDS"
        needs = {entry["column"]: entry["need"] for entry in kind["input"]}
        for column in columns:
            if column in CLIENT_COLUMNS:
                say(f"{name}: {column} is one of the six columns of every request row; the one who runs the scenario sets it")
            elif column not in needs and not breaks_the_form:
                say(f"{name}: {kind['name']} does not take the column {column}")
        if not breaks_the_form:
            missing = [column for column, need in needs.items() if need == "required" and column not in columns]
            either = [column for column, need in needs.items() if need == "oneOf"]
            if missing or (either and len([column for column in either if column in columns]) != 1):
                say(f"{name}: {kind['name']} needs {[c for c, need in needs.items() if need == 'required']} and exactly one of {either}")
                continue
        wrong_form = False
        for column, value in columns.items():
            kind_of = column_types.get(column)
            if column in JSON_COLUMNS:
                wrong_form = wrong_form or not isinstance(value, dict)
            elif kind_of == "int":
                wrong_form = wrong_form or isinstance(value, bool) or not isinstance(value, int) or value < 1
            elif column in ("ayonto_recordid", "ayonto_draftid"):
                wrong_form = wrong_form or not is_identifier(value)
            elif column in ("ayonto_recordtable", "ayonto_sourcefield"):
                wrong_form = wrong_form or not isinstance(value, str) or not re.fullmatch(NAME, value)
            elif column == "ayonto_plainhash":
                wrong_form = wrong_form or not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value)
            else:
                wrong_form = wrong_form or not isinstance(value, str)
        if wrong_form:
            say(f"{name}: a column of the request does not have the form the contract gives it (section 3)")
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

        # The expectation.
        if reaction != expected_reaction(contract, kind["name"], outcome, code, transport):
            say(f"{name}: after {code or outcome} the control reacts with {expected_reaction(contract, kind['name'], outcome, code, transport)} (client.reactions)")
        if transport is not None:
            seen_transports.add(transport)
            if (outcome == "failed") != (transport in ("unanswered", "pluginInactive")):
                say(f"{name}: an unanswered request and an inactive plug-in end as failed; a lost answer is found by reading")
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
            if outcome == "exception" and code not in exception_codes:
                say(f"{name}: {code} is not a code an exception carries")
            if outcome == "failed" and code is not None:
                say(f"{name}: failed has no code")
            if outcome == "failed" and transport == "unanswered":
                timed_out.add(kind["name"])

        # The state after.
        after = scenario.get("after")
        if "after" in scenario and rows_wrong(f"{name}, after", after, False):
            continue
        left = {row["key"]: row["columns"] for row in after or []}
        if after is not None and transport is not None:
            say(f"{name}: after is what the plug-in leaves; the Web API fake has nothing to compare it with")

        # What a result says, worked out from the state before.
        genuine_settings = next((row for row in before["rows"] if row["kind"] == "settings" and row["genuine"]), None)
        if outcome != "done" or transport is not None:
            continue
        if kind["name"] == "settings.read":
            if result != expected_settings_result(contract, scenario):
                say(f"{name}: settings.read answers {expected_settings_result(contract, scenario)}")
            if genuine_settings is None:
                without_row.add(caller["admin"])
        if kind["name"] == "field.read":
            plain = record["plainText"] if record else None
            if plain is None or ("storedHash" in result and result["storedHash"] != plain_hash(plain)):
                say(f"{name}: storedHash is the hash of the plain text the host record holds")
            elif (result["state"] == "oversize") != (units(plain.replace("\r\n", "\n").replace("\r", "\n")) > limit["markdownMaxLength"]):
                say(f"{name}: oversize is the state of a plain text longer than {limit['markdownMaxLength']}, and of no other")
        if kind["name"] == "draft.save":
            fits = record is not None and columns["ayonto_plainhash"] == plain_hash(record["plainText"])
            if (result["expiresOn"], result["sequence"], result["matchesStored"]) != (
                    stamp(now + timedelta(hours=limit["draftTtlHours"])), columns["ayonto_sequence"], fits):
                say(f"{name}: draft.save answers the sequence it was sent, the expiry {limit['draftTtlHours']} hours from now, and whether the hash fits the stored text")
            saved = [held for held in left.values() if held and held.get("ayonto_sequence") == columns["ayonto_sequence"] and "ayonto_size" in held]
            if not saved or saved[0]["ayonto_size"] != draft_size({"ayonto_markdown": columns.get("ayonto_markdown"), "ayonto_data": columns.get("ayonto_data", {"directory": []})}):
                say(f"{name}: after names the draft that was saved, with its size")
        if kind["name"] == "draft.commit":
            state_key = "|".join(["f", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"]])
            draft_key = "|".join(["d", columns["ayonto_recordtable"], columns["ayonto_recordid"], columns["ayonto_sourcefield"], caller["userId"]])
            if (left.get(state_key) or {}).get("ayonto_version") != result["version"] or left.get(draft_key, 0) is not None:
                say(f"{name}: after shows what adopting does: the field state has the new version, and the draft is gone")
        if kind["name"] == "draft.bind":
            if result["bound"] is not True or result["images"] != 0 or (result["committed"] is True) != (result["version"] > 0):
                say(f"{name}: draft.bind answers bound, no images before M3, and a version exactly if it adopted")
        if kind["name"] == "settings.save":
            counter = genuine_settings["columns"]["ayonto_version"] if genuine_settings else 0
            if result["version"] != counter + 1:
                say(f"{name}: settings.save answers the counter of the settings row plus one, and 1 without a genuine row")
        if kind["name"] == "cleanup.run":
            counts = [result["deleted"], result["emptied"]]
            if (result["state"] not in ("running", "finished", "skipped") or [n for n in counts if isinstance(n, bool) or not isinstance(n, int) or n < 0]
                    or (result["state"] == "skipped" and counts != [0, 0])):
                say(f"{name}: cleanup.run answers running, finished or skipped and two counts; a skipped call did nothing")

    # What the file covers (fakes.scenarioFormat.covers).
    for kind in kinds.values():
        wanted = range(len(kind["resultCases"])) if kind.get("resultCases") else [0]
        for index in wanted:
            if index not in result_cases.get(kind["name"], set()):
                say(f"coverage: {kind['name']} has no scenario for its result case {index + 1}")
        steps = [entry["rejection"] for entry in kind["order"]]
        for code in kind["rejections"]:
            if rejections.get(kind["name"], []).count(code) < steps.count(code):
                say(f"coverage: {kind['name']} rejects with {code} at {steps.count(code)} step(s) and needs a scenario for each")
        if kind["name"] in after_failed and kind["name"] not in timed_out:
            say(f"coverage: {kind['name']} has no scenario that stays unanswered")
    for admin in (False, True):
        if admin not in without_row:
            say(f"coverage: settings.read without a settings row is missing for admin = {admin}")
    for transport in TRANSPORTS:
        if transport not in seen_transports:
            say(f"coverage: no scenario has the disturbance {transport}")
    return problems


class TheScenariosAgreeWithTheContract(unittest.TestCase):
    def test_the_file_is_there_under_the_name_the_contract_gives(self):
        self.assertEqual(load_contract()["fakes"]["scenarios"], SCENARIOS_PATH.relative_to(ROOT).as_posix())
        self.assertTrue(SCENARIOS_PATH.is_file(), "testvectors/text-protocol.json is missing")

    def test_the_scenarios_have_the_form_the_contract_lays_down(self):
        form = load_contract()["fakes"]["scenarioFormat"]
        self.assertEqual(
            [form[name] for name in ("file", "scenario", "scenarioOptional", "runs", "caller", "request", "before", "hostRecord", "row", "expect", "outcomes", "transports")],
            [FILE_FIELDS, SCENARIO_FIELDS, SCENARIO_OPTIONAL, RUNS, CALLER_FIELDS, REQUEST_FIELDS, BEFORE_FIELDS, HOST_RECORD_FIELDS, ROW_FIELDS, EXPECT_FIELDS, OUTCOMES, TRANSPORTS],
        )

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

    def test_a_spoilt_file(self):
        slips = {
            "its fields are": lambda d: d.update(extra=1),
            "name the contract": lambda d: d.update(schemaVersion=2),
            "says what the file is": lambda d: d.update(description=" "),
            "there are no scenarios": lambda d: d.update(scenarios=[]),
            "the id is used twice": lambda d: d["scenarios"].append(copy.deepcopy(d["scenarios"][0])),
            "lower case words joined by hyphens": lambda d: d["scenarios"][0].update(id="Settings Read"),
        }
        for words, spoil in slips.items():
            with self.subTest(words):
                self.assertReported(spoil, words)

    def test_a_spoilt_scenario(self):
        s = self.scenario
        slips = {
            "a scenario has": lambda d: s(d, "draft-save").update(expected={}),
            "runs names who runs": lambda d: s(d, "draft-save").update(runs=["webApi", "browser"]),
            "is not a disturbance": lambda d: s(d, "transport-answer-lost").update(transport="slow"),
            "run by the Web API fake alone": lambda d: s(d, "transport-answer-lost").update(runs=["organizationService", "webApi"]),
            "now is the plug-in time": lambda d: s(d, "draft-save").update(now="2026-12-22 19:30"),
            "an id and four rights": lambda d: s(d, "draft-save")["caller"].update(hostWrite="yes"),
            "a request has": lambda d: s(d, "draft-save")["request"].update(columns=[]),
            "is not a request kind of M1": lambda d: s(d, "draft-save")["request"].update(kind="mention.register"),
            "the expectation has": lambda d: s(d, "draft-save")["expect"].pop("reaction"),
            "is not an outcome": lambda d: s(d, "draft-save")["expect"].update(outcome="ok"),
            "one of the six columns": lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_schemaversion=1),
            "does not take the column": lambda d: s(d, "field-read-current")["request"]["columns"].update(ayonto_markdown="x"),
            "and exactly one of": lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_draftid="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
            "does not have the form": lambda d: s(d, "draft-save")["request"]["columns"].update(ayonto_sequence=0),
            "the state before has": lambda d: s(d, "draft-save")["before"].update(columnSupported="yes"),
            "the host record is null or has": lambda d: s(d, "draft-save")["before"]["hostRecord"].update(modifiedOn="yesterday"),
            "but the request names none": lambda d: s(d, "settings-read-enabled")["before"].update(hostRecord=copy.deepcopy(s(d, "draft-save")["before"]["hostRecord"])),
        }
        for words, spoil in slips.items():
            with self.subTest(words):
                self.assertReported(spoil, words)

    def test_a_request_that_lacks_a_required_column(self):
        self.assertReported(lambda d: self.scenario(d, "field-read-current")["request"]["columns"].pop("ayonto_recordid"), "and exactly one of")

    def test_a_form_of_every_kind_of_column(self):
        columns = {"ayonto_data": "{}", "ayonto_recordid": "42", "ayonto_recordtable": "Account", "ayonto_plainhash": "abc", "ayonto_markdown": 7, "ayonto_version": True}
        for column, value in columns.items():
            with self.subTest(column):
                self.assertReported(lambda d: self.scenario(d, "draft-save")["request"]["columns"].update({column: value}), "does not have the form")

    def test_spoilt_rows(self):
        s, row = self.scenario, self.row
        slips = {
            "the rows are a list": lambda d: s(d, "draft-save")["before"].update(rows={}),
            "a row has the fields": lambda d: row(s(d, "draft-save"), "settings").pop("genuine"),
            "is not a row kind": lambda d: row(s(d, "draft-save"), "settings").update(kind="setting"),
            "is not a key of a": lambda d: row(s(d, "draft-save"), "settings").update(key="s|Account|description"),
            "is a row that is gone, in after": lambda d: row(s(d, "draft-save"), "settings").update(columns=None),
            "what the plug-in leaves is genuine": lambda d: row(s(d, "draft-save"), "usage", "after").update(genuine=False),
            "which a settings row does not have": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(ayonto_markdown="x"),
            "as an object": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(ayonto_data="{}"),
            "as a time in UTC": lambda d: row(s(d, "draft-save"), "settings")["columns"].update(ayonto_savedon="2026-12-02"),
            "lacks the required column": lambda d: row(s(d, "draft-save"), "fieldstate")["columns"].pop("ayonto_plainhash"),
            "is there twice": lambda d: s(d, "draft-save")["before"]["rows"].append(copy.deepcopy(row(s(d, "draft-save"), "settings"))),
            "does not name what the columns of the draft name": lambda d: row(s(d, "draft-commit"), "draft")["columns"].update(ayonto_actoruserid="22222222-2222-4222-8222-222222222222"),
            "UTF-16 units of Markdown and ayonto_data": lambda d: row(s(d, "draft-commit"), "draft")["columns"].update(ayonto_size=1),
            "hours after it was saved": lambda d: row(s(d, "draft-commit"), "draft")["columns"].update(ayonto_expireson="2026-12-22T19:30:00Z"),
            "does not name what the columns of the row name": lambda d: row(s(d, "draft-commit"), "fieldstate")["columns"].update(ayonto_sourcefield="name"),
            "hours after its day began": lambda d: row(s(d, "draft-save-replaces-draft"), "usage")["columns"].update(ayonto_expireson="2026-12-23T00:00:00Z"),
        }
        for words, spoil in slips.items():
            with self.subTest(words):
                self.assertReported(spoil, words)

    def test_a_gone_row_that_claims_to_be_genuine(self):
        def spoil(document):
            gone = next(row for row in self.scenario(document, "draft-commit")["after"] if row["columns"] is None)
            gone["genuine"] = True
        self.assertReported(spoil, "is a row that is gone, in after")

    def test_a_spoilt_expectation(self):
        s = self.scenario
        slips = {
            "the control reacts with": lambda d: s(d, "draft-save-limit-drafts")["expect"].update(reaction="fieldOff"),
            "end as failed": lambda d: s(d, "transport-answer-lost")["expect"].update(outcome="failed", result=None, reaction="keepAndSendWithNextChange"),
            "failed needs a disturbance": lambda d: s(d, "draft-save")["expect"].update(outcome="failed", result=None),
            "outputColumns is an object": lambda d: s(d, "draft-save")["expect"].update(outputColumns=[]),
            "done has no code and a result": lambda d: s(d, "draft-save")["expect"].update(code="INTERNAL"),
            "exactly the fields of one result case": lambda d: s(d, "field-read-none")["expect"]["result"].update(withheld=False),
            "this result case delivers the columns": lambda d: s(d, "field-read-current")["expect"].update(outputColumns={}),
            "does not reject with": lambda d: s(d, "draft-save-not-writable")["expect"].update(code="COMMIT_DENIED"),
            "a rejection has an empty result": lambda d: s(d, "draft-save-not-writable")["expect"].update(result={"sequence": 1}),
            "leaves no row": lambda d: s(d, "exception-limit-requests")["expect"].update(result={}),
            "is not a code an exception carries": lambda d: s(d, "exception-limit-requests")["expect"].update(code="HASH_MISMATCH"),
            "failed has no code": lambda d: s(d, "transport-unanswered-draft-save")["expect"].update(code="INTERNAL"),
            "the Web API fake has nothing to compare it with": lambda d: s(d, "transport-answer-lost").update(after=[]),
        }
        for words, spoil in slips.items():
            with self.subTest(words):
                self.assertReported(spoil, words)

    def test_a_result_in_another_order(self):
        def spoil(document):
            expect = self.scenario(document, "draft-save")["expect"]
            expect["result"] = dict(reversed(list(expect["result"].items())))
        self.assertReported(spoil, "exactly the fields of one result case")

    def test_a_rejection_that_drops_the_stored_sequence(self):
        self.assertReported(lambda d: self.scenario(d, "draft-save-outdated")["expect"].update(result={}), "a rejection has an empty result")

    def test_the_reaction_after_every_way_a_request_ends(self):
        for name in ("draft-save-outdated", "field-read-not-enabled", "exception-positive-list", "transport-unanswered-cleanup-run", "transport-plugin-inactive-draft-save"):
            with self.subTest(name):
                self.assertReported(lambda d: self.scenario(d, name)["expect"].update(reaction="retryOnce"), "the control reacts with")
        self.assertReported(lambda d: self.scenario(d, "draft-save")["expect"].update(reaction="keepAndHint"), "the control reacts with")

    def test_a_result_that_does_not_follow_from_the_state_before(self):
        s = self.scenario
        slips = {
            "settings.read answers": lambda d: s(d, "settings-read-overdue-without-run")["expect"]["result"]["cleanup"].update(overdue=False),
            "storedHash is the hash": lambda d: s(d, "field-read-none")["expect"]["result"].update(storedHash="0" * 64),
            "oversize is the state": lambda d: s(d, "field-read-oversize")["before"]["hostRecord"].update(plainText="short"),
            "draft.save answers the sequence": lambda d: s(d, "draft-save")["expect"]["result"].update(matchesStored=False),
            "after names the draft that was saved": lambda d: self.row(s(d, "draft-save"), "draft", "after")["columns"].update(ayonto_size=2),
            "after shows what adopting does": lambda d: self.row(s(d, "draft-commit"), "fieldstate", "after")["columns"].update(ayonto_version=5),
            "draft.bind answers bound": lambda d: s(d, "draft-bind-not-committed")["expect"]["result"].update(version=1),
            "settings.save answers the counter": lambda d: s(d, "settings-save-change")["expect"]["result"].update(version=3),
            "cleanup.run answers running": lambda d: s(d, "cleanup-run-skipped")["expect"]["result"].update(deleted=1),
        }
        for words, spoil in slips.items():
            with self.subTest(words):
                self.assertReported(spoil, words)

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
        ]
        for number, spoil in enumerate(slips):
            with self.subTest(number):
                self.assertReported(spoil, "settings.read answers")

    def test_a_file_that_covers_less(self):
        def without(test):
            def spoil(document):
                document["scenarios"] = [scenario for scenario in document["scenarios"] if not test(scenario)]
            return spoil

        slips = {
            "field.read has no scenario for its result case 3": without(lambda s: s["id"] == "field-read-stale-withheld"),
            "draft.bind has no scenario for its result case 1": without(lambda s: s["request"]["kind"] == "draft.bind" and s["expect"]["outcome"] == "done"),
            "draft.save rejects with NAME_CONFLICT": without(lambda s: s["expect"]["code"] == "NAME_CONFLICT"),
            "draft.commit rejects with VERSION_CONFLICT at 2 step(s)": without(lambda s: s["id"] == "draft-commit-version-moved-on"),
            "settings.save has no scenario that stays unanswered": without(lambda s: s["id"] == "transport-unanswered-settings-save"),
            "without a settings row is missing for admin = True": without(lambda s: s["id"] == "settings-read-without-row-admin"),
            "without a settings row is missing for admin = False": without(lambda s: s["id"] in ("settings-read-without-row", "settings-read-planted-row")),
            "no scenario has the disturbance answerLost": without(lambda s: s.get("transport") == "answerLost"),
            "no scenario has the disturbance pluginInactive": without(lambda s: s.get("transport") == "pluginInactive"),
            "no scenario has the disturbance unanswered": without(lambda s: s.get("transport") == "unanswered"),
        }
        for words, spoil in slips.items():
            with self.subTest(words):
                self.assertReported(spoil, words)

    def test_a_contract_that_moved_on(self):
        """The file is held against the contract, so a changed contract shows in the file."""
        changes = {
            "the control reacts with": lambda c: c["client"]["reactions"]["classes"][2]["codes"].remove("LIMIT_DRAFTS"),
            "does not reject with": lambda c: next(k for k in c["requestKinds"] if k["name"] == "draft.bind")["rejections"].remove("BIND_DENIED"),
            "exactly the fields of one result case": lambda c: next(k for k in c["requestKinds"] if k["name"] == "draft.save")["result"].append("size"),
            "settings.read answers": lambda c: next(e for e in c["limits"] if e["name"] == "cleanupOverdueDays").update(value=30),
            "hours after it was saved": lambda c: next(e for e in c["limits"] if e["name"] == "draftTtlHours").update(value=48),
            "oversize is the state": lambda c: next(e for e in c["limits"] if e["name"] == "markdownMaxLength").update(value=20000),
            "has no scenario for its result case": lambda c: next(k for k in c["requestKinds"] if k["name"] == "field.read")["resultCases"].append(
                {"when": {"state": "locked"}, "fields": ["state"], "outputColumns": []}),
        }
        for words, change in changes.items():
            with self.subTest(words):
                contract = copy.deepcopy(self.contract)
                change(contract)
                problems = scenario_problems(contract, self.document)
                self.assertTrue([problem for problem in problems if words in problem], f"nothing says '{words}': {problems[:3]}")


if __name__ == "__main__":
    unittest.main()
