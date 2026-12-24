"""What becomes of a request of the `ayonto_text` protocol, worked out from the contract.

The scenario files say by hand what is expected of a request. This model says
it a second time, from `ayonto_text.contract.json` and the rules of
`docs/v2-data-contract.de.md` alone: it takes the state before a scenario and
its request, and answers with the row or the error, the reaction of the control
and every row that is another one afterwards.

    answer = answer_to(contract, "M2", scenario)
    differences(contract, answer, scenario)     # [] when the scenario says the same

It works for each milestone, because the contract does (`text_contract.as_of`).
That is what it is good for besides checking:

* With the contract of M1 it has to come to what `text-protocol.json` says,
  which was written before this model. That is the proof of the model.
* With the contract of M2 it shows which of those scenarios end differently
  now. There are no others than the ones `text-protocol-m2.json` replaces.

It is no plug-in: no transactions, no two requests at a time, no metadata. What
a scenario cannot say, it does not know either.
"""

from __future__ import annotations

import copy
import json
import re
import uuid
from datetime import datetime, timedelta, timezone

from test_text_protocol_scenarios import (
    EMPTY_DATA, FAILING, FAULTS, IDENTIFIER, MAY_OVERRIDE, NAME, SYSTEM,
    apart, compact, default_settings, draft_size, moment, plain_hash, reaction_class, reread_effect, reread_outcome, stamp, units)
from text_contract import MILESTONES, as_of

HOST_NAME = re.compile(r"[a-z0-9.-]+")


def alike(left, right) -> bool:
    """Equal as JSON, where the order of the names in an object says nothing and `false` is not `0`."""
    return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)


def is_whole(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


class Ended(Exception):
    """The request ends here: rejected with a code, or done before the last step of its order."""

    def __init__(self, code=None, result=None):
        super().__init__(code)
        self.code, self.result = code, result


class Answer:
    """What the control has in its hand, what it does then, and what is different afterwards."""

    def __init__(self, outcome, code=None, result=None, output=None):
        self.outcome, self.code, self.result, self.output = outcome, code, result, output or {}
        self.reaction = None
        self.reread = None
        #: By key: the kind of the row, the columns that changed, and all of its columns. None: the row is gone.
        self.changed: dict = {}
        self.outside: dict = {}


class Settings:
    """The settings of one column: what is stored, completed with the defaults (section 9.2)."""

    def __init__(self, contract: dict):
        self.contract = contract
        self.limits = {entry["name"]: entry["value"] for entry in contract["limits"]}
        self.known = {setting["path"]: setting for setting in contract["settings"]}
        self.values = default_settings(contract)

    def __getitem__(self, path: str):
        node = self.values
        for part in path.split("."):
            node = node[part]
        return node

    def knows(self, path: str) -> bool:
        return path in self.known

    def read(self, data) -> bool:
        """Takes over what an object says. False: nobody can read it, and nothing counts but the defaults."""
        if isinstance(data, dict) and self._group(data, "", self.values):
            return True
        self.values = default_settings(self.contract)
        return False

    def _group(self, group: dict, prefix: str, into: dict) -> bool:
        for name, value in group.items():
            path = prefix + name
            if "." in name:
                return False
            if path in self.known:
                if not self._fits(self.known[path], value):
                    return False
                into[name] = copy.deepcopy(value)
            elif not any(known.startswith(path + ".") for known in self.known):
                return False
            elif not isinstance(value, dict) or not self._group(value, path + ".", into[name]):
                return False
        return True

    def _fits(self, setting: dict, value) -> bool:
        path, kind, most = setting["path"], setting["type"], setting["max"]
        if path == "images.allowedHosts":
            return isinstance(value, list) and len(value) <= most and all(
                isinstance(host, str) and 1 <= len(host) <= self.limits["allowedHostMaxLength"] and HOST_NAME.fullmatch(host) for host in value)
        if path == "templates":
            return isinstance(value, list) and len(value) <= most and all(self._template(entry) for entry in value)
        if kind == "boolean":
            return isinstance(value, bool)
        if kind == "integer":
            return is_whole(value) and setting["min"] <= value <= most
        if path == "mentions.email.senderQueueId":
            return value == "" or (isinstance(value, str) and bool(re.fullmatch(IDENTIFIER, value)))
        return isinstance(value, str) and units(value) <= most

    def _template(self, entry) -> bool:
        return (isinstance(entry, dict) and sorted(entry) == ["id", "markdown", "name"] and all(isinstance(value, str) for value in entry.values())
                and bool(re.fullmatch(IDENTIFIER, entry["id"])) and 1 <= units(entry["name"]) <= 100
                and units(unified(entry["markdown"])) <= self.limits["markdownMaxLength"])


def unified(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


class Model:
    """One request against the state one scenario starts from."""

    def __init__(self, contract: dict, milestone: str, scenario: dict):
        self.milestone = milestone
        self.contract = as_of(contract, milestone)
        self.limit = {entry["name"]: entry["value"] for entry in contract["limits"]}
        self.choice = {column: {entry["name"]: entry["value"] for entry in entries} for column, entries in contract["choices"].items()}
        self.scenario = scenario
        self.now = moment(scenario["now"])
        self.caller = scenario["caller"]
        self.asked = scenario["request"]["columns"]
        self.kind = next(kind for kind in self.contract["requestKinds"] if kind["name"] == scenario["request"]["kind"])
        self.before = scenario["before"]
        self.record = self.before["hostRecord"]
        self.plain = unified(self.record["plainText"]) if self.record else None
        self.rows = {row["key"]: [row["kind"], row["genuine"], {name: copy.deepcopy(value) for name, value in row["columns"].items() if value is not None}]
                     for row in self.before["rows"]}
        self.emails = {email["activityId"]: email["statusCode"] for email in self.before.get("emails", [])}
        self.outside: dict = {}

    # ---- the rows ----

    def includes(self, milestone: str) -> bool:
        return MILESTONES.index(milestone) <= MILESTONES.index(self.milestone)

    def genuine(self, key: str):
        """The columns of a service row, or None. A planted row counts as absent (section 6.4)."""
        row = self.rows.get(key)
        return row[2] if row is not None and row[1] is True else None

    def of_kind(self, prefix: str) -> list:
        """The genuine service rows whose key begins like this, by key."""
        return [(key, row[2]) for key, row in sorted(self.rows.items()) if key.startswith(prefix) and row[1] is True]

    def write(self, kind: str, key: str, columns: dict) -> None:
        """Creates a row, replaces a planted one, or sets columns of the genuine one. None empties a column."""
        held = self.genuine(key)
        whole = {**(held or {}), **copy.deepcopy(columns)}
        self.rows[key] = [kind, True, {name: value for name, value in whole.items() if value is not None}]

    def field(self) -> tuple:
        return self.asked["ayonto_recordtable"], self.asked.get("ayonto_recordid"), self.asked["ayonto_sourcefield"]

    def column(self) -> tuple:
        """The column a page has switched off: whichever record it is on, and none for a request that names none."""
        return self.asked.get("ayonto_recordtable"), self.asked.get("ayonto_sourcefield")

    def state_key(self) -> str:
        return "|".join(["f", *self.field()])

    def draft_key(self) -> str:
        """Where the draft lies that the request is about."""
        table, record, field = self.field()
        user = self.caller["userId"]
        if "ayonto_draftid" in self.asked:
            return "|".join(["dn", user, table, self.asked["ayonto_draftid"], field])
        return "|".join(["d", table, record, field, user])

    def alive(self, key: str):
        """The columns of a genuine row that has not expired, or None."""
        held = self.genuine(key)
        return held if held is not None and moment(held["ayonto_expireson"]) > self.now else None

    def settings(self) -> Settings:
        table, _, field = self.field()
        settings = Settings(self.contract)
        row = self.genuine(f"s|{table}|{field}")
        settings.row = row
        settings.readable = row is not None and settings.read(row["ayonto_data"])
        return settings

    # ---- the guard (section 6.4) ----

    def stopped_with(self):
        """The code the creation of the row ends with, as an exception, or None."""
        errors = self.contract["errors"]
        found = set()
        if "fault" in self.scenario:
            found.add(FAULTS[self.scenario["fault"]])
        if "ayonto_schemaversion" in self.asked:
            found.add("PROTOCOL_VERSION")
        if "ayonto_kind" in self.asked or "ayonto_requestkind" in self.asked:
            found.add("PROTOCOL_KIND")
        if not self.columns_fit():
            found.add("PROTOCOL_FIELDS")
        if "ownerid" in self.asked:
            found.add("PROTOCOL_OWNER")
        open_rows = [row for row in self.rows.values() if row[0] == "request"
                     and ("ayonto_expireson" not in row[2] or moment(row[2]["ayonto_expireson"]) > self.now)]
        rule = self.contract["requestRow"]["limit"]
        if len(open_rows) >= self.limit[rule["name"]]:
            found.add(rule["code"])
        order = errors["guardOrder"] + [entry["code"] for entry in errors["guard"] if entry["code"] not in errors["guardOrder"]]
        return next((code for code in order if code in found), None)

    def columns_fit(self) -> bool:
        needs = {entry["column"]: entry["need"] for entry in self.kind["input"]}
        tolerated = self.contract["requestRow"]["toleratedDefaults"]
        types = {column["logicalName"]: column["type"] for column in self.contract["columns"]}
        for column, value in self.asked.items():
            if column in MAY_OVERRIDE or any(entry["column"] == column and alike(entry["value"], value) for entry in tolerated):
                continue
            if column not in needs or not self.has_form(column, types[column], value):
                return False
        either = [column for column, need in needs.items() if need == "oneOf"]
        return (all(column in self.asked for column, need in needs.items() if need == "required")
                and (not either or len([column for column in either if column in self.asked]) == 1))

    def has_form(self, column: str, kind: str, value) -> bool:
        if kind == "int":
            return is_whole(value) and value >= 1
        if column == "ayonto_data":
            return isinstance(value, dict) and (self.kind["name"] != "draft.save" or self.is_directory(value))
        if not isinstance(value, str):
            return False
        if column in ("ayonto_recordid", "ayonto_draftid", "ayonto_recipientuserid"):
            return bool(re.fullmatch(IDENTIFIER, value))
        if column in ("ayonto_recordtable", "ayonto_sourcefield"):
            return bool(re.fullmatch(NAME, value))
        if column == "ayonto_plainhash":
            return bool(re.fullmatch(r"[0-9a-f]{64}", value))
        return True

    def is_directory(self, value: dict) -> bool:
        entries = value.get("directory")
        return (list(value) == ["directory"] and isinstance(entries, list) and len(entries) <= self.limit["directoryMaxEntries"]
                and units(compact(value)) <= self.limit["draftDataMaxLength"]
                and all(isinstance(entry, dict) and sorted(entry) == ["name", "userId"] and isinstance(entry["name"], str)
                        and 1 <= units(entry["name"]) <= 200 and isinstance(entry["userId"], str) and re.fullmatch(IDENTIFIER, entry["userId"])
                        for entry in entries))

    # ---- the checks (sections 6.5 and 6.8) ----

    def applies(self, when: str) -> bool:
        if when == "always":
            return True
        if when in ("recordId", "draftId"):
            return f"ayonto_{when.lower()}" in self.asked
        if when == "enabled":
            return self.asked["ayonto_data"].get("enabled") is True
        raise ValueError(f"a step applies {when}, which this model does not know")

    def holds(self, test: str) -> bool:
        check = getattr(self, f"check_{test}", None)
        if check is None:
            raise ValueError(f"a step asks {test}, which this model does not know")
        return check()

    def check_available(self):
        return self.includes(self.kind["availableFrom"])

    def check_E(self):
        settings = self.settings()
        return settings.readable and settings["enabled"]

    def check_U(self):
        return self.before["columnSupported"]

    def check_L(self):
        return self.record is not None and self.caller["hostRead"]

    def check_S(self):
        return self.check_L() and self.caller["hostWrite"]

    def check_A(self):
        return self.caller["hostCreate"]

    def check_V(self):
        return self.caller["admin"]

    def check_lengthAllowed(self):
        return units(unified(self.asked.get("ayonto_markdown") or "")) <= self.limit["markdownMaxLength"]

    def check_plainLengthAllowed(self):
        return units(self.plain) <= self.limit["markdownMaxLength"]

    def check_directoryUnambiguous(self):
        people: dict = {}
        return all(people.setdefault(entry["name"].upper(), entry["userId"]) == entry["userId"]
                   for entry in self.asked.get("ayonto_data", EMPTY_DATA)["directory"])

    def check_sequenceNewer(self):
        draft = self.alive(self.draft_key())
        return draft is None or self.asked["ayonto_sequence"] > draft["ayonto_sequence"]

    def check_draftsWithinLimit(self):
        unbound = [held for _, held in self.of_kind(f"dn|{self.caller['userId']}|") if moment(held["ayonto_expireson"]) > self.now]
        return self.alive(self.draft_key()) is not None or len(unbound) < self.limit["unboundDraftsPerUser"]

    def check_dailyBytesWithinLimit(self):
        replaced = self.alive(self.draft_key())
        self.growth = max(draft_size(self.asked) - (replaced["ayonto_size"] if replaced else 0), 0)
        return self.growth == 0 or self.lock_usage()["ayonto_size"] + self.growth <= self.limit["dailyBytesPerUser"]

    def check_draftExists(self):
        return self.alive(self.draft_key()) is not None

    def check_sequenceExpected(self):
        return self.asked.get("ayonto_sequence") in (None, self.alive(self.draft_key())["ayonto_sequence"])

    def check_baseVersionSame(self):
        return self.asked.get("ayonto_version") == self.alive(self.draft_key()).get("ayonto_version")

    def check_hashMatches(self):
        return self.alive(self.draft_key())["ayonto_plainhash"] == plain_hash(self.plain)

    def check_adoptionRight(self):
        return self.may_adopt(self.alive(self.draft_key()))

    def check_versionCurrent(self):
        return self.rests_on_current(self.alive(self.draft_key()))

    def check_settingsValid(self):
        settings = Settings(self.contract)
        self.saved = settings
        return (settings.read(self.asked["ayonto_data"]) and units(compact(settings.values)) <= self.limit["settingsMaxLength"]
                and not (settings.knows("mentions.email.senderQueueId") and settings["mentions.email.enabled"]
                         and not settings["mentions.email.senderQueueId"]))

    def check_settingsVersionExpected(self):
        row = self.settings().row
        return self.asked.get("ayonto_version") in (None, row["ayonto_version"] if row else 0)

    def check_mentionsEnabled(self):
        return self.settings()["mentions.enabled"]

    def check_recipientValid(self):
        person = self.asked["ayonto_recipientuserid"]
        if person == self.caller["userId"] or person in [entry["userId"] for entry in self.before.get("people", [])]:
            return False
        # Between this step and the next: whoever is registered already uses up nothing (section 6.8.6).
        table, record, field = self.field()
        episodes = [held for _, held in self.of_kind(f"m|{table}|{record}|{field}|{person}|")]
        last = max(episodes, key=lambda held: held["ayonto_episode"], default=None)
        if last is not None and last["ayonto_episodeopen"]:
            raise Ended(result={"eventId": last["ayonto_eventid"], "episode": last["ayonto_episode"], "outcome": "duplicate"})
        self.episode = last["ayonto_episode"] + 1 if last else 1
        return True

    def check_cooldownOver(self):
        table, record, _ = self.field()
        since = self.now - timedelta(minutes=self.settings()["mentions.cooldownMinutes"])
        return not [held for _, held in self.of_kind(f"m|{table}|{record}|") if held["ayonto_recipientuserid"] == self.asked["ayonto_recipientuserid"]
                    and moment(held["ayonto_deliveryrequestedon"]) > since]

    def check_recipientsWithinLimit(self):
        return len(self.open_mentions()) < self.settings()["mentions.maxRecipientsPerField"]

    def check_initiatorWithinLimit(self):
        self.count = self.mentions_of_this_hour(self.lock_usage())
        return self.count < self.settings()["mentions.maxPerInitiatorPerHour"]

    # ---- the usage row (section 9.3) ----

    def usage_key(self) -> str:
        return f"u|{self.caller['userId']}|{self.now.strftime('%Y%m%d')}"

    def lock_usage(self) -> dict:
        """The write that locks comes before the read. What it left behind stays, whatever the check says then."""
        key = self.usage_key()
        columns = {"ayonto_savedon": stamp(self.now)}
        if self.genuine(key) is None:
            day = datetime(self.now.year, self.now.month, self.now.day, tzinfo=timezone.utc)
            columns.update(ayonto_actoruserid=self.caller["userId"], ayonto_size=0,
                           ayonto_expireson=stamp(day + timedelta(hours=self.limit["usageRowTtlHours"])))
        self.write("usage", key, columns)
        return self.genuine(key)

    def mentions_of_this_hour(self, usage: dict) -> int:
        held = usage.get("ayonto_data", {}).get("mentions")
        readable = isinstance(held, dict) and is_whole(held.get("hour")) and is_whole(held.get("count")) and held["count"] >= 0
        return held["count"] if readable and held["hour"] == self.now.hour else 0

    # ---- adopting (sections 6.6, 6.9 and 8.2) ----

    def may_adopt(self, draft: dict) -> bool:
        """Condition 2 of the adoption rule: the editor of the draft meets one of the alternatives."""
        editor, state, record = draft["ayonto_actoruserid"], self.genuine(self.state_key()), self.record
        meets = {
            # A scenario gives rights to its caller alone.
            "S": editor == self.caller["userId"] and self.check_S(),
            "M": record["modifiedBy"] == editor,
            "K": state is None or state["ayonto_plainhash"] != plain_hash(self.plain),
            "N": state is None,
            "C": record["createdBy"] == editor,
        }
        at = {"modifiedon": record["modifiedOn"], "createdon": record["createdOn"]}
        rule = self.contract["adoption"]
        grace = timedelta(seconds=self.limit[rule["grace"]])
        return any(all(meets[code] for code in way["checks"])
                   and (way["savedWithinGraceOf"] is None or moment(draft["ayonto_savedon"]) <= moment(at[way["savedWithinGraceOf"]]) + grace)
                   for way in rule["alternatives"])

    def rests_on_current(self, draft: dict) -> bool:
        """Condition 3: the field state does not belong to the text, or the draft rests on its version."""
        state = self.genuine(self.state_key())
        return state is None or state["ayonto_plainhash"] != plain_hash(self.plain) or state["ayonto_version"] == draft.get("ayonto_version")

    def become_version(self, version: dict) -> int:
        """Replaces the field state and closes the episodes of who is no longer in it. Answers the new number."""
        table, record, field = self.field()
        state = self.genuine(self.state_key()) or {}
        number = state.get("ayonto_version", 0) + 1
        self.write("fieldstate", self.state_key(), {
            "ayonto_recordtable": table, "ayonto_recordid": record, "ayonto_sourcefield": field, "ayonto_version": number,
            "ayonto_savedon": stamp(self.now), "ayonto_stalesince": None,
            **{column: version.get(column) for column in ("ayonto_markdown", "ayonto_plainhash", "ayonto_rulesversion", "ayonto_actoruserid", "ayonto_data")}})
        if self.includes("M2"):
            self.close_episodes(self.named_in(state), self.named_in(version))
        return number

    @staticmethod
    def named_in(version: dict) -> set:
        return {entry["userId"] for entry in version.get("ayonto_data", EMPTY_DATA)["directory"]}

    def open_mentions(self) -> list:
        table, record, field = self.field()
        return [(key, held) for key, held in self.of_kind(f"m|{table}|{record}|{field}|") if held["ayonto_episodeopen"]][:self.limit["openMentionsSeen"]]

    def close_episodes(self, replaced: set, new: set) -> None:
        columns = self.contract["mentionDelivery"]["statusColumns"]
        longest = timedelta(hours=self.limit["unlistedMentionHours"])
        for key, held in self.open_mentions():
            person = held["ayonto_recipientuserid"]
            if person in new or (person not in replaced and self.now - moment(held["ayonto_deliveryrequestedon"]) <= longest):
                continue
            ends: dict = {"ayonto_episodeopen": False}
            for channel, column in columns.items():
                if held[column] == self.status(column, "pending"):
                    ends[column] = self.status(column, "none" if channel == "share" else "skipped")
            self.write("mention", key, ends)

    def status(self, column: str, name: str) -> int:
        return self.choice["ayonto_sharestatus" if column == "ayonto_sharestatus" else "ayonto_channelstatus"][name]

    def emptied(self) -> dict:
        """The version of an empty text: written by the plug-in itself."""
        return {"ayonto_plainhash": plain_hash(""), "ayonto_rulesversion": self.contract["plainText"]["rulesVersion"], "ayonto_actoruserid": SYSTEM,
                "ayonto_data": copy.deepcopy(EMPTY_DATA)}

    # ---- the request kinds (section 6.8) ----

    def process(self) -> Answer:
        try:
            for step in self.kind["order"]:
                if self.applies(step["when"]) and not self.holds(step["test"]):
                    raise Ended(step["rejection"])
        except Ended as end:
            if end.code is None:
                return Answer("done", None, end.result)
            named = self.contract["requestRow"]["storedResult"]["rejectedWith"].get(end.code, [])
            return Answer("rejected", end.code, {name: self.alive(self.draft_key())[f"ayonto_{name}"] for name in named})
        result, output = getattr(self, "do_" + self.kind["name"].replace(".", "_"))()
        return Answer("done", None, result, output)

    def do_settings_read(self):
        settings, admin = self.settings(), self.caller["admin"]
        lock = self.lock_state()
        cleanup = {"lastRunOn": lock["runStartedOn"], "due": lock["runStartedOn"] is None or lock["runOpen"]
                   or apart(self.now, lock["runStartedOn"]) >= timedelta(hours=self.limit["cleanupDueHours"])}
        if admin:
            since = lock["lastFinishedOn"] or (settings.row or {}).get("createdon")
            cleanup["overdue"] = since is not None and apart(self.now, since) >= timedelta(days=self.limit["cleanupOverdueDays"])
        parts = {
            "enabled": settings.readable and settings["enabled"] and self.check_U(),
            "version": settings.row["ayonto_version"] if settings.row else 0,
            "admin": admin,
        }
        for part, source in self.kind["resultParts"].items():
            if part == "limits":
                parts[part] = {name: self.limit[name] for name in source}
            elif isinstance(source, list):
                parts[part] = {name: settings[f"{part}.{name}"] for name in source}
            else:
                parts[part] = {"stored": lambda: settings[part], "cleanup.reported": lambda: cleanup,
                               "storedWithoutTemplates": lambda: {name: value for name, value in settings.values.items() if name != "templates"}}[source]()
        case = next(case for case in self.kind["resultCases"] if case["when"] == {"admin": admin})
        return {name: parts[name] for name in case["fields"]}, {}

    def do_field_read(self):
        key = self.state_key()
        too_long = units(self.plain) > self.limit["markdownMaxLength"]
        if not too_long:
            self.catch_up()
        state = self.genuine(key)
        name = self.rank(state, too_long)
        has_markdown = state is not None and "ayonto_markdown" in state
        if name == "matches" and "ayonto_stalesince" in state:
            self.write("fieldstate", key, {"ayonto_stalesince": None})
        if name in ("plainTooLong", "otherwise") and has_markdown and "ayonto_stalesince" not in state:
            self.write("fieldstate", key, {"ayonto_stalesince": stamp(self.now)})
        # What follows is the retrieve: the same rights, the same moment.
        shown = next(entry["state"] for entry in self.contract["fieldStateRank"] if entry["when"] == name)
        state = self.genuine(key) or {}
        own = self.alive("|".join(["d", *self.field(), self.caller["userId"]]))
        parts = {
            "state": shown, "version": state.get("ayonto_version", 0), "rulesVersion": state.get("ayonto_rulesversion"),
            "storedHash": plain_hash(self.plain), "actorUserId": state.get("ayonto_actoruserid"), "modifiedOn": state.get("ayonto_savedon"),
            "directory": state.get("ayonto_data", EMPTY_DATA)["directory"], "withheld": shown == "stale" and not self.check_S(),
            "draftSequence": own["ayonto_sequence"] if own else 0,
        }
        case = next(case for case in self.kind["resultCases"] if all(alike(parts[field], value) for field, value in case["when"].items()))
        return {field: parts[field] for field in case["fields"]}, {column: state.get(column) for column in case["outputColumns"]}

    def rank(self, state, too_long: bool) -> str:
        """The name of the first line of `fieldStateRank` that holds."""
        state = state or {}
        fits = state.get("ayonto_plainhash") == plain_hash(self.plain)
        # A version without formatting to a text: it says something only by the people it names (section 6.14).
        unformatted = bool(state) and "ayonto_markdown" not in state and self.plain != ""
        people = bool(state) and bool(state["ayonto_data"]["directory"])
        stale = state.get("ayonto_stalesince")
        holds = {
            "plainTooLong": too_long,
            "noFieldState": not state,
            "unformattedFits": unformatted and fits and people,
            "unformattedWithoutPeople": unformatted and fits and not people,
            "matches": fits,
            "unformattedForWriter": unformatted and not fits and people and self.check_S(),
            "emptyFieldState": "ayonto_markdown" not in state,
            "staleTooLong": stale is not None and self.now - moment(stale) > timedelta(days=self.limit["staleVersionDays"]),
            "otherwise": True,
        }
        return next(entry["when"] for entry in self.contract["fieldStateRank"] if holds[entry["when"]])

    def catch_up(self) -> None:
        """What the control of the one who saved did not get done any more (section 6.9)."""
        table, record, field = self.field()
        stored, state = plain_hash(self.plain), self.genuine(self.state_key())
        if state is not None and state["ayonto_plainhash"] == stored:
            return
        if self.plain == "" and state is not None and ("ayonto_markdown" in state or (self.includes("M2") and self.named_in(state))):
            self.become_version(self.emptied())
            return

        def fitting(prefix: str) -> list:
            return [(key, held) for key, held in self.of_kind(prefix) if self.alive(key) is not None and held["ayonto_plainhash"] == stored]

        latest = sorted(fitting(f"d|{table}|{record}|{field}|"), key=lambda entry: entry[1]["ayonto_savedon"], reverse=True)
        chosen = next((entry for entry in latest[:self.limit["adoptionCandidates"]] if self.may_adopt(entry[1])), None)
        if chosen is None and state is None and self.plain != "":
            creators = [entry for entry in fitting(f"dn|{self.record['createdBy']}|{table}|") if entry[1]["ayonto_sourcefield"] == field]
            # With no field state, and saved by the creator: (c) and nothing else is what may hold here.
            within = moment(self.record["createdOn"]) + timedelta(seconds=self.limit[self.contract["adoption"]["grace"]])
            chosen = creators[0] if len(creators) == 1 and moment(creators[0][1]["ayonto_savedon"]) <= within else None
        if chosen is not None:
            self.become_version(chosen[1])
            del self.rows[chosen[0]]

    def do_draft_save(self):
        key, user = self.draft_key(), self.caller["userId"]
        replaced = self.alive(key)
        fits = "ayonto_recordid" in self.asked and self.asked["ayonto_plainhash"] == plain_hash(self.plain)
        if self.growth:
            self.write("usage", self.usage_key(), {"ayonto_size": self.genuine(self.usage_key())["ayonto_size"] + self.growth})
        if (replaced is not None and "ayonto_recordid" in self.asked and not fits and self.check_plainLengthAllowed()
                and replaced["ayonto_plainhash"] == plain_hash(self.plain) and self.may_adopt(replaced) and self.rests_on_current(replaced)):
            self.become_version(replaced)
        expires = stamp(self.now + timedelta(hours=self.limit["draftTtlHours"]))
        self.rows.pop(key, None)
        self.write("draft", key, {
            **{column: self.asked.get(column) for column in (
                "ayonto_recordtable", "ayonto_recordid", "ayonto_draftid", "ayonto_sourcefield", "ayonto_plainhash", "ayonto_sequence",
                "ayonto_rulesversion", "ayonto_version")},
            "ayonto_markdown": self.asked.get("ayonto_markdown") or None,
            "ayonto_data": self.asked.get("ayonto_data", EMPTY_DATA), "ayonto_actoruserid": user, "ayonto_size": draft_size(self.asked),
            "ayonto_savedon": stamp(self.now), "ayonto_expireson": expires})
        return {"matchesStored": fits, "expiresOn": expires, "sequence": self.asked["ayonto_sequence"]}, {}

    def do_draft_commit(self):
        key = self.draft_key()
        version = self.become_version(self.genuine(key))
        del self.rows[key]
        return {"version": version}, {}

    def do_draft_bind(self):
        table, record, field = self.field()
        unbound, bound = self.draft_key(), "|".join(["d", table, record, field, self.caller["userId"]])
        draft = self.genuine(unbound)
        version = 0
        if self.check_plainLengthAllowed() and draft["ayonto_plainhash"] == plain_hash(self.plain) and self.rests_on_current(draft):
            version = self.become_version(draft)
        self.rows.pop(bound, None)
        del self.rows[unbound]
        if not version:
            self.write("draft", bound, {**draft, "ayonto_recordid": record, "ayonto_draftid": None})
        return {"bound": True, "committed": version > 0, "version": version, "images": 0}, {}

    def do_mention_register(self):
        table, record, field = self.field()
        person, settings = self.asked["ayonto_recipientuserid"], self.settings()
        self.write("usage", self.usage_key(), {"ayonto_data": {"mentions": {"hour": self.now.hour, "count": self.count + 1}}})
        rule, delivery = self.contract["eventId"], self.contract["mentionDelivery"]
        name = rule["nameFormat"].format(table=table, recordId=record, field=field, recipientUserId=person, episode=self.episode)
        event = str(uuid.uuid5(uuid.UUID(rule["namespace"]), name))
        at, columns = delivery["atRegistration"], {}
        for channel, column in delivery["statusColumns"].items():
            on = settings[f"mentions.{channel}.enabled"]
            if channel == "share":
                columns[column] = self.status(column, at["shareOff"] if not on else at["shareOn"] if self.caller.get("hostShare") is True else at["shareNotAllowed"])
            else:
                columns[column] = self.status(column, at["channelOn" if on else "channelOff"])
        self.write("mention", "|".join(["m", table, record, field, person, str(self.episode)]), {
            "ayonto_recordtable": table, "ayonto_recordid": record, "ayonto_sourcefield": field, "ayonto_actoruserid": self.caller["userId"],
            "ayonto_recipientuserid": person, "ayonto_eventid": event, "ayonto_episode": self.episode, "ayonto_episodeopen": True, **columns,
            "ayonto_data": {"texts": {}, "delivery": {}}, "ayonto_deliveryrequestedon": stamp(self.now)})
        return {"eventId": event, "episode": self.episode, "outcome": "created"}, {}

    def do_settings_save(self):
        table, _, field = self.field()
        row = self.settings().row
        version = (row["ayonto_version"] if row else 0) + 1
        self.write("settings", f"s|{table}|{field}", {
            "ayonto_recordtable": table, "ayonto_sourcefield": field, "ayonto_data": self.saved.values, "ayonto_version": version,
            "ayonto_actoruserid": self.caller["userId"], "ayonto_savedon": stamp(self.now)})
        return {"version": version}, {}

    def do_shares_revoke(self):
        granted, existing, revoked = (self.choice["ayonto_sharestatus"][name] for name in ("granted", "existing", "revoked"))
        found = [(key, held) for key, held in self.of_kind("m|") if held["ayonto_sharestatus"] == granted][:self.limit["sharesPerCall"]]
        rights = {(share["table"], share["recordId"], share["userId"]): share["rights"] for share in self.before.get("shares", [])}
        gone = self.before.get("gone", [])
        nobody = [person["userId"] for person in self.before.get("people", []) if person["is"] == "gone"]
        counts = {"revoked": 0, "kept": 0}
        for key, held in found:
            table, record, person = held["ayonto_recordtable"], held["ayonto_recordid"], held["ayonto_recipientuserid"]
            there = person not in nobody and not [entry for entry in gone if entry["table"] == table and entry["recordId"] in (None, record)]
            has = rights.get((table, record, person)) if there else None
            kept = has is not None and has != ["read"]
            if has == ["read"]:
                self.outside.setdefault("sharesRevoked", []).append({"table": table, "recordId": record, "userId": person})
            counts["kept" if kept else "revoked"] += 1
            self.write("mention", key, {"ayonto_sharestatus": existing if kept else revoked})
        return {"state": "done" if len(found) < self.limit["sharesPerCall"] else "running", **counts}, {}

    # ---- the clean-up (section 8.1) ----

    def lock_state(self) -> dict:
        """The state in the lock row. One that is missing, planted or not readable is the empty one."""
        cleanup = self.contract["cleanup"]
        row = self.genuine(cleanup["lockKey"])
        held = row["ayonto_data"] if row else None
        known = [phase["name"] for phase in self.phases()]
        if isinstance(held, dict) and all(entry["name"] in held for entry in cleanup["state"]) and set(held["cursors"]) <= set(known):
            return held
        return {"runStartedOn": None, "runOpen": False, "cursors": {}, "lastCallOn": None, "lastFinishedOn": None}

    def phases(self) -> list:
        return [phase for phase in self.contract["cleanup"]["phases"] if self.includes(phase["availableFrom"])]

    def do_cleanup_run(self):
        lock, limit = self.lock_state(), self.limit
        if ((not lock["runOpen"] and lock["runStartedOn"] is not None
             and apart(self.now, lock["runStartedOn"]) < timedelta(minutes=limit["cleanupIntervalMinutes"]))
                or (lock["lastCallOn"] is not None and apart(self.now, lock["lastCallOn"]) < timedelta(seconds=limit["cleanupCallGapSeconds"]))):
            return {"state": "skipped", "deleted": 0, "emptied": 0}, {}
        cursors = dict(lock["cursors"]) if lock["runOpen"] else {phase["name"]: "" for phase in self.phases()}
        at_work = [phase for phase in self.phases() if phase["name"] in cursors]
        shares = [limit[name] // max(len(at_work), 1) for name in ("cleanupScanRowsPerCall", "cleanupRowsPerCall")]
        counts = {"deleted": 0, "emptied": 0}
        for phase in at_work:
            cursor = self.work(phase, cursors[phase["name"]], *shares, counts)
            if cursor is None:
                del cursors[phase["name"]]
            else:
                cursors[phase["name"]] = cursor
        self.write("maintenance", self.contract["cleanup"]["lockKey"], {"ayonto_savedon": stamp(self.now), "ayonto_data": {
            "runStartedOn": lock["runStartedOn"] if lock["runOpen"] else stamp(self.now), "runOpen": bool(cursors), "cursors": cursors,
            "lastCallOn": stamp(self.now), "lastFinishedOn": lock["lastFinishedOn"] if cursors else stamp(self.now)}})
        return {"state": "running" if cursors else "finished", **counts}, {}

    def work(self, phase: dict, cursor: str, look: int, change: int, counts: dict):
        """One phase in one call. The last key it handled, or None when it is through."""
        prefixes = phase["keyPrefixes"]

        def place(key: str) -> tuple:
            return prefixes.index(key.split("|")[0]), key

        keys = sorted((key for key in self.rows if key.split("|")[0] in prefixes), key=place)
        # What the query of the phase asks for already: a row that is done with never comes up again.
        keys = [key for key in keys if (not cursor or place(key) > place(cursor)) and self.asked_for(phase, key)]
        through = len(keys) < look
        for key in keys[:look]:
            does = self.what_happens_to(phase, key)
            if does is not None:
                if change == 0:
                    return cursor
                change -= 1
                does(counts)
            cursor = key
        return None if through else cursor

    def asked_for(self, phase: dict, key: str) -> bool:
        _, genuine, held = self.rows[key]
        if phase["action"] == "empty":
            return genuine is False or "ayonto_markdown" in held
        return phase["action"] != "settle" or genuine is False or self.hangs(held) or self.sends(held)

    def what_happens_to(self, phase: dict, key: str):
        kind, genuine, held = self.rows[key]

        def delete(counts):
            del self.rows[key]
            counts["deleted"] += 1

        def empty(counts):
            self.write(kind, key, {**self.emptied(), "ayonto_markdown": None, "ayonto_version": held["ayonto_version"] + 1,
                                   "ayonto_savedon": stamp(self.now), "ayonto_stalesince": None})
            counts["emptied"] += 1

        stale, expires, created = held.get("ayonto_stalesince"), held.get("ayonto_expireson"), held.get("createdon")
        if "planted" in phase["when"] and genuine is False:
            return delete
        if phase["action"] == "empty":
            # The records stale versions point to are gone: a scenario of cleanup.run names no host record.
            too_long = stale is not None and self.now - moment(stale) > timedelta(days=self.limit["staleVersionDays"])
            return empty if too_long or not self.check_U() else None
        if phase["action"] == "settle":
            return self.settles(key, held)
        expired = "expired" in phase["when"] and expires is not None and moment(expires) <= self.now
        old = ("noExpiryAndOld" in phase["when"] and expires is None and created is not None
               and self.now - moment(created) > timedelta(minutes=self.limit["requestTtlMinutes"]))
        return delete if expired or old else None

    def hangs(self, held: dict) -> bool:
        waits = [column for column in self.contract["mentionDelivery"]["statusColumns"].values() if held[column] == self.status(column, "pending")]
        return bool(waits) and self.now - moment(held["ayonto_deliveryrequestedon"]) > timedelta(hours=self.limit["pendingDeliveryHours"])

    def sends(self, held: dict) -> bool:
        return held["ayonto_emailstatus"] == self.status("ayonto_emailstatus", self.contract["mentionDelivery"]["emailConfirmation"]["status"])

    def settles(self, key: str, held: dict):
        """What the phase `mention` writes into one row, or None while its e-mail is still on its way."""
        rule, data = self.contract["mentionDelivery"], copy.deepcopy(held["ayonto_data"])
        ends: dict = {}
        if self.hangs(held):
            for channel, column in rule["statusColumns"].items():
                if held[column] == self.status(column, "pending"):
                    ends[column] = self.status(column, "failed")
                    data["delivery"][channel] = {"on": stamp(self.now), "code": "TIMED_OUT"}
        activity = None
        if self.sends(held):
            confirmation, email = rule["emailConfirmation"], data["delivery"]["email"]
            activity = email.get("activityId")
            found = self.emails.get(activity)
            code = "ACTIVITY_GONE" if found is None else "NOT_SENT" if found in confirmation["activityStatus"]["failed"] else None
            if code is not None:
                ends["ayonto_emailstatus"] = self.status("ayonto_emailstatus", "failed")
                data["delivery"]["email"] = {"on": stamp(self.now), "code": code}
            elif found in confirmation["activityStatus"]["sent"]:
                ends["ayonto_emailstatus"] = self.status("ayonto_emailstatus", "delivered")
                data["delivery"]["email"] = {name: value for name, value in email.items() if name != "activityId"}
            else:
                activity = None

        def write(_counts):
            if activity in self.emails:
                self.outside.setdefault("emailsDeleted", []).append(activity)
            self.write("mention", key, {**ends, "ayonto_data": data})

        return write if ends else None

    # ---- the whole ----

    def answer(self, followed=None) -> Answer:
        """`followed` is the reaction of the scenario this one follows, or None."""
        transport, session = self.scenario.get("transport"), self.scenario.get("session")
        if followed is not None and (followed["reaction"] == "pageOff" or followed["field"] == self.column()):
            answer = Answer("notSent")
            answer.reaction = followed["reaction"] if self.kind["name"] not in self.not_sent() else None
            return answer
        code = self.stopped_with()
        if transport in FAILING:
            answer = Answer("failed")
        elif code is not None:
            answer = Answer("exception", code)
        else:
            was = copy.deepcopy(self.rows)
            answer = self.process()
            answer.outside = self.outside
            for key in {**was, **self.rows}:
                old, new = was.get(key), self.rows.get(key)
                if new is None:
                    answer.changed[key] = (old[0], None, None)
                elif old is None or old[1] is not new[1] or not alike(old[2], new[2]):
                    held = old[2] if old is not None and old[1] is True else {}
                    changed = {name: new[2].get(name) for name in {**held, **new[2]} if not alike(held.get(name), new[2].get(name))}
                    answer.changed[key] = (new[0], changed, new[2])
        answer.reaction = self.reaction(answer, transport, session is not None)
        if session is not None:
            answer.reread = self.after_reread(session, answer)
        return answer

    def not_sent(self) -> list:
        return self.contract["client"]["reactions"][f"notSentIn{self.milestone}"]

    def reaction(self, answer: Answer, transport, reread: bool):
        """What the control does, by `client.reactions` (section 6.1)."""
        reactions, name = self.contract["client"]["reactions"], self.kind["name"]
        again = reactions["afterReread"]
        if name in self.not_sent() or answer.outcome == "done":
            return None
        if transport == "pluginInactive":
            return again["pluginInactive"] if reread else "pageOff"
        if answer.outcome == "failed":
            return again["rereadFailed"] if reread else next(entry["reaction"] for entry in reactions["afterFailed"] if entry["request"] == name)
        group = reaction_class(self.contract, answer.code)
        if reread:
            return group if group in again["classesThatApply"] else again["rereadFailed"]
        override = next((entry["reaction"] for entry in reactions["overrides"] if entry["request"] == name and group in entry["classes"]), None)
        return override or (reactions["default"] if group == "default" else group)

    def after_reread(self, session: dict, answer: Answer) -> tuple:
        if answer.outcome != "done":
            return None, None, None
        line = reread_outcome(self.contract, session, self.caller["userId"], answer.result, answer.output)
        return (line, *reread_effect(self.contract, session, line))


def answer_to(contract: dict, milestone: str, scenario: dict, scenarios: dict | None = None) -> Answer:
    """The answer to one scenario. `scenarios` are all of its file by id: it may follow one of them."""
    followed = None
    if "follows" in scenario:
        earlier = scenarios[scenario["follows"]]
        followed = {"reaction": answer_to(contract, milestone, earlier).reaction, "field": Model(contract, milestone, earlier).column()}
    return Model(contract, milestone, scenario).answer(followed)


def differences(answer: Answer, scenario: dict, whole: bool = False) -> list[str]:
    """Where a scenario says something else than the model.

    `whole` asks for more than the format does: `after` names every column that
    changed, and no row that did not.
    """
    expect, found = scenario["expect"], []

    def compare(what: str, says, comes_to) -> None:
        if json.dumps(says) != json.dumps(comes_to):
            found.append(f"{scenario['id']}: {what} is {compact(says)}, and by the contract it is {compact(comes_to)}")

    compare("outcome", expect["outcome"], answer.outcome)
    compare("code", expect["code"], answer.code)
    compare("result", expect["result"], answer.result)
    compare("outputColumns", expect["outputColumns"], answer.output)
    compare("reaction", expect["reaction"], answer.reaction)
    if "session" in scenario:
        compare("the line after the reread", [expect.get(name) for name in ("afterReread", "then", "hint")], list(answer.reread))
    if "transport" in scenario or "session" in scenario or "follows" in scenario or answer.outcome == "exception":
        # The fake of the Web API has no state to compare, and an exception leaves nothing.
        return found
    named = {row["key"]: row for row in scenario.get("after", [])}
    before = {row["key"]: row for row in scenario["before"]["rows"]}
    for key, (_, changed, held) in answer.changed.items():
        if key not in named:
            found.append(f"{scenario['id']}: after does not name {key}, which is {'gone' if held is None else 'another one'}")
        elif held is None or named[key]["columns"] is None:
            if (held is None) != (named[key]["columns"] is None):
                found.append(f"{scenario['id']}: after says {key} is {'gone' if held is not None else 'there'}, and by the contract it is not")
        else:
            for column, value in named[key]["columns"].items():
                if not alike(value, held.get(column)):
                    found.append(f"{scenario['id']}: after gives {key} the {column} {compact(value)}, and by the contract it is {compact(held.get(column))}")
            missing = sorted(column for column in changed if column not in named[key]["columns"])
            if whole and missing:
                found.append(f"{scenario['id']}: after does not say that {missing} of {key} changed")
    for key, row in named.items():
        if key in answer.changed:
            continue
        old = before.get(key)
        kept = old is None if row["columns"] is None else old is not None and all(
            alike(value, old["columns"].get(column)) for column, value in row["columns"].items())
        if whole or not kept:
            found.append(f"{scenario['id']}: after names {key}, which {'stays as it was' if kept else 'the request does not touch'}")
    compare("outside", scenario.get("outside", {}), answer.outside)
    return found
