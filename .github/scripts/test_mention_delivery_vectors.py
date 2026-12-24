#!/usr/bin/env python3
"""The shared cases for delivering a mention agree with the `ayonto_text` contract.

`testvectors/mention-delivery.json` says which texts, links and HTML a message
gets, and what the asynchronous step does and writes from its first query to its
last write. The plug-in is tested against it. What a case expects was written
down by hand; this test works it out a second time from `mentionDelivery` in the
contract and from §10.2 and §10.3 of the document, and reads no line of the
plug-in.
"""

from __future__ import annotations

import copy
import json
import re
import unittest
import uuid
from datetime import datetime, timedelta

from test_text_protocol_scenarios import ROOT, default_settings, is_identifier, is_time, load_contract, units
from text_contract import as_of

VECTORS_PATH = ROOT / "testvectors" / "mention-delivery.json"
SECONDS_PER_DAY = 86400
#: What stands for a sign HTML knows. The document writes it in §10.3.
MASKS = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}
#: The language of a text by the lower ten bits of the LCID.
PRIMARY = {"de": 7, "en": 9}

FIELDS = {
    "texts": ["channel", "settings", "languageId", "baseLanguageId", "actor", "record", "mayRead", "table", "field"],
    "links": ["webApplication", "appId", "table", "recordId"],
    "html": ["body", "linkText", "link"],
    "runs": ["now", "settings", "mention", "table", "field", "record", "actor", "recipient", "environment", "activity", "creates", "fails", "changed"],
}
MENTION = ["mentionId", "genuine", "table", "recordId", "field", "actorUserId", "recipientUserId", "episode", "eventId", "requestedOn", "statuses", "data"]
RECIPIENT = ["active", "languageId", "hasAddress", "reads", "ownShare", "sharedMeanwhile"]
OWN_SHARES = ["none", "read", "write"]
READS = ["already", "whenShared", "never"]
ENVIRONMENT = ["webApplication", "baseLanguageId", "queues", "teamsInstalled"]
#: What can fail. The first group only asks, and nobody expects it to fail; the second does something.
ASKS = ["askSettings", "askRecord", "askRecipient", "askRead", "askMayShare", "askOwnShare", "askEffect", "askShare", "askQueue", "askAddress",
        "askTeamsTable", "askActivity"]
DOES = ["writeGranted", "grantRead", "revokeRead", "notify", "writeSending", "createEmail", "sendEmail", "deleteEmail", "createTeamsMessage", "writeEnd"]
#: The call gets no answer. With the second one the share is there all the same.
UNANSWERED = {"grantReadUnanswered": "grantRead", "grantReadUnansweredButShared": "grantRead",
              "createEmailUnanswered": "createEmail", "sendEmailUnanswered": "sendEmail",
              "notifyUnanswered": "notify", "createTeamsMessageUnanswered": "createTeamsMessage"}
#: The status of an e-mail activity nobody has handed over yet.
DRAFT = 1
#: How long ago the delivery was requested may be off by nothing.
TIME = "%Y-%m-%dT%H:%M:%SZ"


# --------------------------------------------------------------------------- #
# Texts, links, HTML
# --------------------------------------------------------------------------- #

def language_of(delivery: dict, language_id: int | None) -> str:
    return next((name for name, bits in PRIMARY.items() if language_id is not None and language_id & 0x3FF == bits), delivery["language"]["otherwise"])


def display_name(delivery: dict, about: dict, language: str, language_id: int | None, base: int) -> str:
    labels = {int(number): label for number, label in about["labels"].items()}
    names = {
        "textLanguage": next((labels[number] for number in [language_id, *sorted(labels)] if number in labels and number & 0x3FF == PRIMARY[language]), None),
        "baseLanguage": labels.get(base),
        "logicalName": about["logicalName"],
    }
    return next(names[source] for source in delivery["language"]["names"] if names[source])


def cut(text: str, most: int) -> str:
    if units(text) <= most:
        return text
    kept = ""
    for character in text:
        if units(kept + character) > most - 1:
            break
        kept += character
    return kept + "\u2026"


def written(contract: dict, channel: str, settings: dict, language_id, base: int, actor: str, record, may_read: bool, table: dict, field: dict) -> dict:
    """The texts of one channel, as they go out."""
    delivery = contract["mentionDelivery"]
    limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
    language = language_of(delivery, language_id)
    of_table = display_name(delivery, table, language, language_id, base)
    values = {"actor": actor, "record": record if may_read and record else of_table, "table": of_table,
              "field": display_name(delivery, field, language, language_id, base)}
    token = re.compile("|".join(re.escape("{{" + name + "}}") for name in delivery["placeholders"]))
    texts = {}
    for name in delivery["data"]["texts"][channel]:
        default = next(text[language] for text in delivery["defaultTexts"] if text["path"] == f"mentions.{channel}.{name}")
        text = token.sub(lambda found: values[found[0][2:-2]], settings[name] or default)
        if name != "body":
            text = re.sub(r"[\r\n]+", " ", text)
        limit = delivery["cut"].get(f"{channel}.{name}")
        texts[name] = cut(text, limits[limit]) if limit else text
    return texts


def link_of(delivery: dict, kind: str, web: str, app: str, table: str, record_id: str) -> str:
    return delivery["links"][kind + ("WithApp" if app else "")].format(webApplication=web.rstrip("/"), appId=app, table=table, recordId=record_id)


def html_of(delivery: dict, body: str, link_text: str, link: str) -> str:
    def masked(text: str) -> str:
        return re.sub(r"\r\n|\r|\n", "<br>", "".join(MASKS.get(character, character) for character in text))

    parts = {"body": masked(body), "linkText": masked(link_text), "link": masked(link)}
    return re.sub(r"\{(\w+)\}", lambda place: parts[place[1]], delivery["emailHtml"])


# --------------------------------------------------------------------------- #
# A run
# --------------------------------------------------------------------------- #

class Failed(Exception):
    """The platform refuses. Nothing has happened."""


class Unanswered(Exception):
    """No answer. The call may have worked."""


def data_held(mention: dict) -> dict:
    """`ayonto_data` of a row. What nobody can read counts as empty."""
    held = mention["data"]
    whole = isinstance(held, dict) and all(isinstance(held.get(part), dict) for part in ("texts", "delivery"))
    return copy.deepcopy(held) if whole else {"texts": {}, "delivery": {}}


def can_read(recipient: dict) -> bool:
    """Whether the recipient can read the record before the step shares anything."""
    return recipient["reads"] == "already" or (recipient["reads"] == "whenShared" and recipient["ownShare"] == "read")


class Run:
    def __init__(self, contract: dict, case: dict):
        self.contract, self.delivery, self.case = contract, contract["mentionDelivery"], case
        self.limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
        self.does: list[dict] = []
        self.statuses: dict[str, str] = {}
        self.data = data_held(case["mention"]) if case["mention"] else {}
        self.settings = stored_settings(contract, case["settings"])
        self.codes = {entry["code"]: entry for entry in self.delivery["codes"]}
        self.readable = False
        self.conflicts = 0
        self.deleted = False

    def ask(self, name: str) -> None:
        if name in self.case["fails"]:
            raise Failed(name)

    def do(self, what: str, failing: str | None = None, **with_: object) -> None:
        self.does.append({"do": what, **with_})
        self.ask(failing or what)
        if any(UNANSWERED.get(name) == what for name in self.case["fails"]):
            raise Unanswered(what)

    def close(self, channel: str, status: str | None = None, code: str | None = None, **ids: str) -> None:
        """What becomes of a channel. A code brings its status along."""
        if code is not None:
            assert channel in self.codes[code]["channels"], (channel, code)
            status = self.codes[code]["status"]
        if channel == "share" and status == "skipped":
            status = self.delivery["run"]["skippedShare"]
        self.statuses[channel] = status
        self.data["delivery"][channel] = {"on": self.case["now"], **({"code": code} if code else {}), **ids}

    def longer_ago(self, limit: str) -> bool:
        return (datetime.strptime(self.case["now"], TIME) - datetime.strptime(self.case["mention"]["requestedOn"], TIME)
                > timedelta(hours=self.limits[limit]))

    def common(self) -> str | None:
        """The code everything pending ends with, in the order of the document."""
        try:
            self.ask("askSettings")
            if not self.settings["enabled"] or not self.settings["mentions"]["enabled"]:
                return "MENTIONS_DISABLED"
            self.ask("askRecord")
            if self.case["record"] is None:
                return "RECORD_GONE"
            self.ask("askRecipient")
            if self.case["recipient"] is None or not self.case["recipient"]["active"]:
                return "RECIPIENT_INVALID"
        except Failed:
            return "INTERNAL"
        return None

    def go(self) -> list[dict]:
        mention, run = self.case["mention"], self.delivery["run"]
        if mention is None or not mention["genuine"]:
            return []
        pending = [channel for channel in self.delivery["order"] if mention["statuses"][channel] == run["worksOn"]]
        late = self.longer_ago(run["tooLate"])
        confirms = mention["statuses"]["email"] == run["confirms"]
        # A run writes the outcome of an e-mail together with everything else. Alone it stands there after a confirmation.
        finished = mention["statuses"]["email"] in ("delivered", "failed")
        delivers = bool(pending) and not late and not confirms and not finished
        if confirms:
            self.confirm()
        if late:
            for channel in pending:
                self.close(channel, code="TIMED_OUT")
        elif delivers:
            self.deliver(pending)
        # A run that has found out nothing writes nothing.
        if self.statuses:
            assert run["rowVersion"] == "checkedUnlessDelivering"
            self.write_end(ifUnchanged=not delivers)
            if not delivers and self.case["changed"]:
                self.conflict(self.case["changed"])
        return self.does

    def write_end(self, ifUnchanged: bool) -> None:
        statuses = {channel: self.statuses[channel] for channel in self.delivery["order"] if channel in self.statuses}
        self.does.append({"do": "write", **({"ifUnchanged": True} if ifUnchanged else {}), "statuses": statuses, "data": copy.deepcopy(self.data)})

    def conflict(self, changed: list[dict]) -> None:
        """Somebody else has changed the row. Whoever has deleted the activity is the last to know what became of the e-mail."""
        assert self.delivery["run"]["afterConflict"] == "confirmsOnceMore"
        self.conflicts = 1
        if not self.deleted or changed[0]["statuses"]["email"] != self.delivery["run"]["confirms"]:
            return
        outcome = self.data["delivery"]["email"]
        self.statuses, self.data = {"email": self.statuses["email"]}, data_held(changed[0])
        self.data["delivery"]["email"] = outcome
        self.write_end(ifUnchanged=True)
        self.conflicts = min(2, len(changed))

    def deliver(self, pending: list[str]) -> None:
        code = self.common()
        # Whoever cannot be asked about is told no name.
        if code is None and "askRead" not in self.case["fails"]:
            self.readable = can_read(self.case["recipient"])
        for channel in pending:
            if code is not None:
                self.close(channel, code=code)
            elif not self.settings["mentions"][channel]["enabled"]:
                self.close(channel, code="CHANNEL_DISABLED")
            else:
                try:
                    getattr(self, channel)()
                except Failed:
                    self.close(channel, code="INTERNAL")

    def confirm(self) -> None:
        """What has become of an e-mail that was handed over. Settings, record and recipient do not matter."""
        rule = self.delivery["emailConfirmation"]
        ends, activity = self.longer_ago(rule["endsAfter"]), self.case["activity"]
        try:
            self.ask("askActivity")
        except Failed:
            if ends:
                self.delete_email()
                self.close("email", code="INTERNAL")
            return None
        if (activity is None or activity == DRAFT) and not self.longer_ago(rule["missingOrDraftAfter"]):
            return None
        if activity is None:
            return self.close("email", code="ACTIVITY_GONE")
        sent = activity in rule["activityStatus"]["sent"]
        if not sent and activity not in rule["activityStatus"]["failed"] and not ends:
            assert rule["otherwise"] == "leave"
            return None
        assert rule["activityAfterwards"] == "deleted"
        if self.delete_email() or ends:
            return self.close("email", "delivered") if sent else self.close("email", code="NOT_SENT")
        return None

    def delete_email(self) -> bool:
        try:
            self.do("deleteEmail", activityId=self.activity_id())
        except Failed:
            return False
        self.deleted = True
        return True

    def activity_id(self) -> str:
        assert self.delivery["emailConfirmation"]["activityId"] == "ayonto_textid"
        return self.case["mention"]["mentionId"]

    def texts(self, channel: str) -> dict:
        case = self.case
        return written(self.contract, channel, self.settings["mentions"][channel], case["recipient"]["languageId"], case["environment"]["baseLanguageId"],
                       case["actor"]["name"], case["record"]["name"], self.readable, case["table"], case["field"])

    def link(self, kind: str) -> str:
        if kind == "absolute":
            self.ask("askAddress")
        mention = self.case["mention"]
        return link_of(self.delivery, kind, self.case["environment"]["webApplication"], self.settings["mentions"]["appId"], mention["table"], mention["recordId"])

    def share(self) -> None:
        recipient = self.case["recipient"]
        self.ask("askRead")
        for asked in self.delivery["run"]["sharesIf"]:
            if asked == "noOwnShare" and "askOwnShare" in self.case["fails"]:
                return self.close("share", code="SHARE_FAILED")
            if asked == "actorMayShare":
                self.ask("askMayShare")
            holds, otherwise = {
                "cannotRead": (not can_read(recipient), "existing"),
                "actorMayShare": (self.case["actor"]["mayShare"], "denied"),
                "noOwnShare": (recipient["ownShare"] == "none", "existing"),
            }[asked]
            if not holds:
                return self.close("share", otherwise)
        try:
            self.do("write", "writeGranted", statuses={"share": "granted"})
        except Failed:
            return self.close("share", code="SHARE_FAILED")
        try:
            self.do("grantRead")
        except Failed:
            return self.close("share", code="SHARE_FAILED")
        except Unanswered:
            assert self.delivery["run"]["unanswered"] == "mayHaveHappened"
            return self.take_back("SHARE_FAILED", there="grantReadUnansweredButShared" in self.case["fails"])
        try:
            self.ask("askEffect")
        except Failed:
            return self.close("share", "granted")
        self.readable = recipient["reads"] == "whenShared"
        return self.close("share", "granted") if self.readable else self.take_back("SHARE_INEFFECTIVE", there=True)

    def take_back(self, code: str, there: bool) -> None:
        """Nothing is shared afterwards, and the code says why. Or the row says `granted` still."""
        assert self.delivery["run"]["takesBack"] == "readAccessAlone"
        try:
            self.ask("askShare")
            # A share that is not there yet can still come: `granted` lets somebody find it.
            if not there or self.case["recipient"]["sharedMeanwhile"]:
                return self.close("share", "granted")
            self.do("revokeRead")
        except Failed:
            return self.close("share", "granted")
        return self.close("share", code=code)

    def inApp(self) -> None:
        texts, language = self.texts("inApp"), language_of(self.delivery, self.case["recipient"]["languageId"])
        link = self.link("inApp")
        self.data["texts"]["inApp"] = texts
        try:
            self.do("notify", **texts, link=link, actionText=self.delivery["inAppAction"][language],
                    ttlSeconds=self.settings["mentions"]["inApp"]["expiryDays"] * SECONDS_PER_DAY)
        except (Failed, Unanswered):
            return self.close("inApp", code="NOTIFICATION_FAILED")
        return self.close("inApp", "delivered", notificationId=self.case["creates"]["notificationId"])

    def email(self) -> None:
        queue = self.settings["mentions"]["email"]["senderQueueId"]
        self.ask("askQueue")
        if queue not in self.case["environment"]["queues"]:
            return self.close("email", code="SENDER_MISSING")
        if not self.case["recipient"]["hasAddress"]:
            return self.close("email", code="ADDRESS_MISSING")
        texts, link = self.texts("email"), self.link("absolute")
        waits = self.delivery["emailConfirmation"]["status"]
        # Written down before it exists, or nobody would find it after a run that was cut off.
        try:
            self.do("write", "writeSending", statuses={"email": waits})
        except Failed:
            return self.close("email", code="SEND_FAILED")
        self.data["texts"]["email"] = texts
        try:
            self.do("createEmail", activityId=self.activity_id(), fromQueueId=queue, subject=texts["subject"],
                    html=html_of(self.delivery, texts["body"], texts["linkText"], link))
        except Failed:
            return self.close("email", code="SEND_FAILED")
        except Unanswered:
            return self.close("email", waits)
        try:
            self.do("sendEmail", activityId=self.activity_id())
        except Failed:
            return self.close("email", code="SEND_FAILED") if self.delete_email() else self.close("email", waits)
        except Unanswered:
            pass
        return self.close("email", waits)

    def teams(self) -> None:
        self.ask("askTeamsTable")
        if not self.case["environment"]["teamsInstalled"]:
            return self.close("teams", code="TEAMS_NOT_INSTALLED")
        mention, texts, link = self.case["mention"], self.texts("teams"), self.link("absolute")
        self.data["texts"]["teams"] = texts
        holds = {"eventId": mention["eventId"], "mentionId": mention["mentionId"], "recipientUserId": mention["recipientUserId"], "link": link, **texts}
        try:
            self.do("createTeamsMessage", columns={column["logicalName"]: holds[column["holds"]] for column in self.delivery["teamsTable"]["columns"]})
        except (Failed, Unanswered):
            return self.close("teams", code="HANDOVER_FAILED")
        return self.close("teams", "delivered")


def stored_settings(contract: dict, stored: dict | None) -> dict:
    """The settings of a row. What is missing has its default, and a row nobody can read counts as the defaults."""
    whole = default_settings(contract)

    def take(into: dict, values: dict) -> bool:
        for name, value in values.items():
            if name not in into or isinstance(into[name], dict) != isinstance(value, dict):
                return False
            if isinstance(value, dict):
                if not take(into[name], value):
                    return False
            else:
                into[name] = value
        return True

    return whole if stored is not None and take(whole, stored) else default_settings(contract)


# --------------------------------------------------------------------------- #
# The file
# --------------------------------------------------------------------------- #

def expected_of(contract: dict, case: dict) -> dict:
    delivery, rule = contract["mentionDelivery"], case["rule"]
    if rule == "texts":
        return written(contract, case["channel"], case["settings"], case["languageId"], case["baseLanguageId"], case["actor"], case["record"],
                       case["mayRead"], case["table"], case["field"])
    if rule == "links":
        return {kind: link_of(delivery, kind, case["webApplication"], case["appId"], case["table"], case["recordId"]) for kind in ("inApp", "absolute")}
    if rule == "html":
        return {"html": html_of(delivery, case["body"], case["linkText"], case["link"])}
    return {"does": Run(contract, case).go()}


def form_problems(contract: dict, case: dict) -> list[str]:
    """What is wrong with the form of one case, before anybody asks what it expects."""
    rule = case.get("rule")
    if rule not in FIELDS:
        return [f"there is no rule {rule!r}"]
    if [field for field in case if field != "note"] != ["name", "rule", *FIELDS[rule], "expected"]:
        return [f"it has the fields {FIELDS[rule]}"]
    delivery, problems = contract["mentionDelivery"], []
    if rule == "texts":
        texts = delivery["data"]["texts"].get(case["channel"])
        if texts is None or list(case["settings"]) != texts:
            return ["its settings are the texts of its channel"]
        for name, value in case["settings"].items():
            most = next(setting["max"] for setting in contract["settings"] if setting["path"] == f"mentions.{case['channel']}.{name}")
            if units(value) > most:
                problems.append(f"the setting {name} may have {most} characters")
    if rule in ("texts", "runs"):
        for about in (case["table"], case["field"]):
            if list(about) != ["logicalName", "labels"] or not all(re.fullmatch(r"[0-9]+", number) for number in about["labels"]):
                problems.append("a table and a column have a logical name and labels by their language")
    if rule == "links" and not is_identifier(case["recordId"]):
        problems.append("the id of the record is none")
    if rule == "runs":
        problems += run_form_problems(contract, case)
    return problems


def run_form_problems(contract: dict, case: dict) -> list[str]:
    delivery, problems = contract["mentionDelivery"], []
    mention, recipient = case["mention"], case["recipient"]
    if not is_time(case["now"]):
        problems.append("now is the time of the plug-in in UTC")
    if mention is not None:
        if list(mention) != MENTION or list(mention["statuses"]) != delivery["order"]:
            return [f"a mention has {MENTION}, and a status for {delivery['order']}"]
        known = {name: [entry["name"] for entry in contract["choices"][name]] for name in ("ayonto_sharestatus", "ayonto_channelstatus")}
        for channel, status in mention["statuses"].items():
            if status not in known["ayonto_sharestatus" if channel == "share" else "ayonto_channelstatus"]:
                problems.append(f"{status} is no status of {channel}")
        rule = contract["eventId"]
        name = rule["nameFormat"].format(**{part: mention[part] for part in ("table", "recordId", "field", "recipientUserId", "episode")})
        if not is_time(mention["requestedOn"]) or not is_identifier(mention["mentionId"]):
            problems.append("a mention has the id of its row and the time its delivery was requested")
        if mention["eventId"] != str(uuid.uuid5(uuid.UUID(rule["namespace"]), name)):
            problems.append("the event id is not the one of the mention")
    if recipient is not None and (list(recipient) != RECIPIENT or recipient["reads"] not in READS or recipient["ownShare"] not in OWN_SHARES):
        problems.append(f"a recipient has {RECIPIENT}, reads one of {READS} and has a share of {OWN_SHARES}")
    if list(case["environment"]) != ENVIRONMENT:
        problems.append(f"an environment has {ENVIRONMENT}")
    if case["activity"] is not None and not isinstance(case["activity"], int):
        problems.append("the activity is null or has the number of its status")
    if list(case["creates"]) != ["notificationId"]:
        problems.append("what is created has the id of the notification")
    for row in case["changed"]:
        if list(row) != ["statuses", "data"] or list(row["statuses"]) != delivery["order"]:
            return [*problems, "a changed row has its statuses and its data"]
    if not set(case["fails"]) <= {*ASKS, *DOES, *UNANSWERED}:
        problems.append(f"what fails is one of {[*ASKS, *DOES, *UNANSWERED]}")
    elif not problems:
        problems += [f"{name} fails, and nobody notices" for name in case["fails"] if not matters(contract, case, name)]
        if case["changed"]:
            run = Run(contract, case)
            run.go()
            if run.conflicts != len(case["changed"]):
                problems.append("the row changes more often than somebody tries to write it")
    return problems


def matters(contract: dict, case: dict, name: str) -> bool:
    """Whether a fake ever throws this: a step has to be tried, and a question, which nobody sees, has to change what is done."""
    does = Run(contract, case).go()
    if name in ASKS:
        return Run(contract, {**case, "fails": [other for other in case["fails"] if other != name]}).go() != does
    writes = {"writeGranted": {"share": "granted"}, "writeSending": {"email": "sending"}}
    if name in writes:
        return {"do": "write", "statuses": writes[name]} in does
    if name == "writeEnd":
        return bool(does) and "data" in does[-1]
    return UNANSWERED.get(name, name) in {step["do"] for step in does}


def done_by(case: dict) -> set:
    """What a case expects to be tried."""
    return {step["do"] for step in case["expected"].get("does") or []}


def coverage_problems(contract: dict, cases: list[dict]) -> list[str]:
    """What the file has to show."""
    delivery = contract["mentionDelivery"]
    runs = [case for case in cases if case["rule"] == "runs"]
    ends = [step for case in runs for step in case["expected"]["does"] if step["do"] == "write" and "data" in step]
    codes = {(channel, about.get("code")) for step in ends for channel, about in step["data"]["delivery"].items()}
    statuses = {(channel, status) for step in ends for channel, status in step["statuses"].items()}
    known = {status for statuses in delivery["emailConfirmation"]["activityStatus"].values() for status in statuses}
    asked = [case for case in runs if case["mention"] and case["mention"]["statuses"]["email"] == delivery["run"]["confirms"]]
    texts = [case for case in cases if case["rule"] == "texts"]
    limits = {limit["name"]: limit["value"] for limit in contract["limits"]}

    def longest(case: dict, name: str) -> bool:
        return (datetime.strptime(case["now"], TIME) - datetime.strptime(case["mention"]["requestedOn"], TIME)) == timedelta(hours=limits[name])

    wanted = {
        **{f"ends {channel} with {entry['code']}": (channel, entry["code"]) in codes
           for entry in delivery["codes"] for channel in entry["channels"]},
        **{f"shares and ends with {status}": ("share", status) in statuses for status in ("none", "existing", "granted", "denied", "failed")},
        **{f"shows what happens when {name} fails": any(name in case["fails"] for case in runs) for name in [*ASKS, *DOES, *UNANSWERED]},
        **{f"finds an activity with the status {status}": any(case["activity"] == status for case in asked) for status in [*sorted(known), None]},
        "finds an activity that is on its way": any(case["activity"] not in {*known, None} for case in asked),
        **{f"waits for an activity that is {name} up to 24 hours": any(
            case["activity"] == status and longest(case, "pendingDeliveryHours") for case in asked) for name, status in (("a draft", DRAFT), ("not there", None))},
        **{f"delivers nothing beside an e-mail that is {status}": any(
            case["mention"] and case["mention"]["statuses"]["email"] == status and "pending" in case["mention"]["statuses"].values()
            and not case["expected"]["does"] for case in runs) for status in ("delivered", "failed")},
        **{f"is {name} old to the second": any(case["mention"] and longest(case, name) for case in runs) for name in ("pendingDeliveryHours", "emailConfirmationHours")},
        **{f"writes the default of {channel} in {language}": any(
            case["channel"] == channel and not any(case["settings"].values()) and language_of(delivery, case["languageId"]) == language for case in texts)
           for channel in delivery["data"]["texts"] for language in PRIMARY},
        **{f"cuts {path}": any(
            path.startswith(case["channel"] + ".") and units(case["expected"][path.split(".")[1]]) == limits[limit]
            and case["expected"][path.split(".")[1]].endswith("\u2026") for case in texts) for path, limit in delivery["cut"].items()},
        **{f"uses the placeholder {name}": any("{{" + name + "}}" in value for case in texts for value in case["settings"].values())
           for name in delivery["placeholders"]},
        **{f"finds a name by {source}": any(
            expected_with(contract, case, source) for case in texts) for source in delivery["language"]["names"]},
        "leaves what somebody else has shared meanwhile": any(
            case["recipient"] and case["recipient"]["sharedMeanwhile"] and "grantRead" in done_by(case) for case in runs),
        **{f"shares nothing beside a share to {own}": any(
            case["recipient"] and case["recipient"]["ownShare"] == own and case["recipient"]["reads"] != "already" and not can_read(case["recipient"]) and case["actor"]["mayShare"]
            and case["mention"]["statuses"]["share"] == "pending" for case in runs) for own in OWN_SHARES if own != "none"},
        "meets a row somebody else has changed twice": any(len(case["changed"]) == 2 for case in runs),
        "gives way to whoever has confirmed the e-mail": any(
            case["changed"] and case in asked and case["changed"][0]["statuses"]["email"] != delivery["run"]["confirms"] for case in runs),
        "gives way when it has not deleted the activity": any(
            case["changed"] and case in asked and case["changed"][0]["statuses"]["email"] == "sending"
            and "deleteEmail" not in done_by(case) and "email" in case["expected"]["does"][-1]["statuses"] for case in runs),
        "gives way when it could not delete the activity": any(
            case["changed"] and case in asked and case["changed"][0]["statuses"]["email"] == "sending" and "deleteEmail" in case["fails"] for case in runs),
        "gives way when it only gives up": any(
            case["changed"] and case not in asked and case["changed"][0]["statuses"]["share"] == "granted" for case in runs),
        "gives way when somebody has begun to send the e-mail": any(
            case["changed"] and case not in asked and case["changed"][0]["statuses"]["email"] == "sending" for case in runs),
        "delivers beside an e-mail that is skipped": any(
            case["mention"] and case["mention"]["statuses"]["email"] == "skipped" and "notify" in done_by(case) for case in runs),
        "does nothing at all": any(not case["expected"]["does"] for case in runs),
        "links with an app": any(case["appId"] for case in cases if case["rule"] == "links"),
        "masks every sign": all(any(sign in case["body"] for case in cases if case["rule"] == "html") for sign in MASKS),
    }
    return [f"no case {what}" for what, there in wanted.items() if not there]


def expected_with(contract: dict, case: dict, source: str) -> bool:
    """Whether a case would expect something else if a name could not come from this source."""
    without = copy.deepcopy(contract)
    without["mentionDelivery"]["language"]["names"].remove(source)
    try:
        return expected_of(without, case) != case["expected"]
    except StopIteration:
        return True


def vector_problems(contract: dict, document: dict) -> list[str]:
    if list(document) != ["cases"] or not isinstance(document["cases"], list):
        return ["the file is not one object with its cases"]
    names = [case.get("name") for case in document["cases"]]
    problems = [f"{name!r} is there more than once" for name in sorted({str(name) for name in names if names.count(name) > 1})]
    for case in document["cases"]:
        wrong = form_problems(contract, case)
        if not wrong and (expected := expected_of(contract, case)) != case["expected"]:
            wrong = [f"it expects {json.dumps(case['expected'])}, and the rules give {json.dumps(expected)}"]
        problems += [f"{case.get('name')}: {problem}" for problem in wrong]
    return problems or coverage_problems(contract, document["cases"])


class TheCasesAgreeWithTheContract(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls) -> None:
        cls.contract = as_of(load_contract(), "M2")
        cls.text = VECTORS_PATH.read_text(encoding="utf-8")
        cls.document = json.loads(cls.text)

    def test_every_case_follows_from_the_rules(self) -> None:
        self.assertEqual([], vector_problems(self.contract, self.document))

    def test_the_file_is_ascii_and_the_order_of_what_is_done_counts(self) -> None:
        self.assertTrue(self.text.isascii(), "a character that is not ASCII is written as an escape")
        for case in self.document["cases"]:
            steps = [step["do"] for step in case["expected"].get("does", [])]
            with self.subTest(case["name"]):
                # Nothing anybody could lose sight of: it is written down before it exists.
                does, fails = case["expected"].get("does", []), case.get("fails", [])
                recipient = case.get("recipient")
                if recipient and recipient["ownShare"] != "none":
                    self.assertFalse({"grantRead", "revokeRead"} & {*steps}, "the share of a human being is none of the step's business")
                for done, column, status in (("grantRead", "share", "granted"), ("createEmail", "email", "sending")):
                    if done in steps:
                        self.assertEqual({"do": "write", "statuses": {column: status}}, does[steps.index(done) - 1])
                # One write at the end, unless nothing was found out but that an activity cannot be deleted.
                ends = [step for step in does if "data" in step]
                # Whoever delivers nothing gives way to a run that was faster.
                delivers = {"grantRead", "notify", "createEmail", "createTeamsMessage"} & {*steps}
                self.assertFalse(delivers and any("ifUnchanged" in step for step in does))
                self.assertTrue(all("ifUnchanged" in step for step in ends) or "deleteEmail" not in steps or delivers)
                # Whoever confirms an e-mail may try it twice.
                self.assertEqual(does[-max(1, len(ends)):] if steps and steps != ["deleteEmail"] else [], ends)
                self.assertTrue(len(ends) < 2 or (len(ends) == 2 and case["changed"] and all(list(step["statuses"]) == ["email"] for step in ends[1:])))
                status = ends[0]["statuses"] if ends else {}
                # `failed` says that nothing is shared. The platform refused it, or it was taken back, and that worked.
                if "grantRead" in steps and "grantRead" not in fails and status.get("share") == "failed":
                    self.assertTrue("revokeRead" in steps and "revokeRead" not in fails)
                # And no activity stays behind, unless waiting for it has come to its end.
                if "createEmail" in steps and "createEmail" not in fails and status.get("email") == "failed":
                    self.assertTrue("deleteEmail" in steps and "deleteEmail" not in fails)

    def spoil(self, name: str, change) -> list[str]:
        document = copy.deepcopy(self.document)
        change(next(case for case in document["cases"] if case["name"] == name))
        return vector_problems(self.contract, document)

    def test_a_spoilt_case_is_reported(self) -> None:
        everything = "delivers on every channel"
        for words, name, change in (
            ("there is no rule", everything, lambda c: c.update(rule="sends")),
            ("it has the fields", everything, lambda c: c.pop("actor")),
            ("its settings are the texts of its channel", "takes the default for the one text that is not set", lambda c: c["settings"].pop("body")),
            ("may have 200 characters", "takes the default for the one text that is not set", lambda c: c["settings"].update(title="a" * 201)),
            ("have a logical name and labels", everything, lambda c: c["table"].pop("labels")),
            ("the id of the record is none", "links to the record in the app somebody is in", lambda c: c.update(recordId="1")),
            ("now is the time", everything, lambda c: c.update(now="today")),
            ("a mention has", everything, lambda c: c["mention"]["statuses"].pop("teams")),
            ("skipped is no status of share", everything, lambda c: c["mention"]["statuses"].update(share="skipped")),
            ("the event id is not the one", everything, lambda c: c["mention"].update(episode=2)),
            ("a recipient has", everything, lambda c: c["recipient"].update(reads="perhaps")),
            ("a recipient has", everything, lambda c: c["recipient"].update(ownShare="delete")),
            ("an environment has", everything, lambda c: c["environment"].pop("queues")),
            ("what fails is one of", everything, lambda c: c.update(fails=["power"])),
            ("deleteEmail fails, and nobody notices", everything, lambda c: c.update(fails=["deleteEmail"])),
            ("askShare fails, and nobody notices", "keeps the status of a share without an answer that is not there yet", lambda c: c["fails"].append("askShare")),
            ("writeEnd fails, and nobody notices", "waits for an e-mail that is pending", lambda c: c.update(fails=["writeEnd"])),
            ("a mention has the id of its row", everything, lambda c: c["mention"].update(requestedOn="yesterday")),
            ("a changed row has", everything, lambda c: c["changed"].append({"statuses": {}})),
            ("the row changes more often", "confirms an e-mail that was sent", lambda c: c["changed"].extend([{"statuses": {**c["mention"]["statuses"], "email": "failed"}, "data": {}}] * 2)),
            ("the row changes more often", everything, lambda c: c["changed"].append({"statuses": c["mention"]["statuses"], "data": {}})),
            ("the activity is null or has", everything, lambda c: c.update(activity="sent")),
            ("what is created has", everything, lambda c: c["creates"].update(activityId=c["mention"]["mentionId"])),
            # The steps the order is about.
            ("and the rules give", everything, lambda c: c["expected"]["does"].pop(0)),
            ("and the rules give", everything, lambda c: c["expected"]["does"].insert(1, c["expected"]["does"].pop(0))),
            ("and the rules give", everything, lambda c: c["expected"]["does"][-1]["statuses"].update(email="delivered")),
            ("and the rules give", everything, lambda c: c["expected"]["does"][-1]["data"]["texts"].pop("email")),
            ("and the rules give", everything, lambda c: c["recipient"].update(languageId=1031)),
            ("and the rules give", "confirms an e-mail that was sent", lambda c: c["mention"].update(mentionId=c["mention"]["eventId"])),
            ("and the rules give", "confirms an e-mail that was sent", lambda c: c["expected"]["does"][-1]["data"].update(texts={})),
            ("and the rules give", "confirms an e-mail that was sent", lambda c: c["expected"]["does"][-1].pop("ifUnchanged")),
            ("and the rules give", "delivers nothing after more than 24 hours", lambda c: c["expected"]["does"][-1].pop("ifUnchanged")),
            ("and the rules give", everything, lambda c: c["expected"]["does"][-1].update(ifUnchanged=True)),
            ("and the rules give", "delivers up to 24 hours after it was asked for", lambda c: c["mention"].update(requestedOn="2026-12-21T19:30:04Z")),
            ("and the rules give", "cuts a title of 257 characters", lambda c: c["expected"].update(title="a" * 256)),
            ("and the rules give", "shows signs HTML knows as they are", lambda c: c["expected"].update(html=c["expected"]["html"].replace("&#39;", "'"))),
            ("and the rules give", "links once when the address ends in a slash", lambda c: c["expected"].update(absolute="//")),
        ):
            with self.subTest(words, case=name):
                problems = self.spoil(name, change)
                self.assertTrue([problem for problem in problems if words in problem], problems[:2])

    def test_a_case_that_is_missing_is_reported(self) -> None:
        for words, *names in (
            ("ends share with SHARE_INEFFECTIVE", "takes a share back that has no effect"),
            ("ends teams with TEAMS_NOT_INSTALLED", "skips Teams without the solution for it"),
            ("ends email with ADDRESS_MISSING", "sends no e-mail to somebody without an address"),
            ("shares and ends with denied", "shares nothing when the author may not share any more", "names the right to share before the share there is"),
            ("shows what happens when revokeRead fails", "keeps the status of a share it cannot take back", "keeps the status of a share that came to be without an answer and stays"),
            ("leaves what somebody else has shared meanwhile", "leaves what somebody else has shared meanwhile"),
            ("shares nothing beside a share to read", "leaves a share to read alone that has no effect"),
            ("shares nothing beside a share to write", "adds nothing to a share that does not allow reading"),
            ("shows what happens when askOwnShare fails", "shares nothing when it cannot tell whether there is a share"),
            ("shows what happens when writeGranted fails", "shares nothing it could not write down"),
            ("shows what happens when writeSending fails", "creates no e-mail it could not write down"),
            ("shows what happens when sendEmailUnanswered fails", "leaves an e-mail findable that was sent without an answer"),
            ("ends email with ACTIVITY_GONE", "gives up an e-mail that is not there", "gives way when it misses an e-mail that is there after all"),
            ("waits for an activity that is a draft up to 24 hours", "waits for an e-mail that is a draft"),
            ("waits for an activity that is not there up to 24 hours", "waits for an e-mail that is not there"),
            ("delivers nothing beside an e-mail that is delivered", "delivers nothing beside an e-mail that was confirmed"),
            ("delivers nothing beside an e-mail that is failed", "delivers nothing beside an e-mail that was given up"),
            ("shows what happens when notifyUnanswered fails", "goes on when the notification gets no answer"),
            ("finds an activity with the status 5", "gives up an e-mail that was cancelled"),
            ("is pendingDeliveryHours old to the second", "delivers up to 24 hours after it was asked for", "waits for an e-mail that is a draft",
             "waits for an e-mail that is not there"),
            ("meets a row somebody else has changed twice", "gives way when the row changes a second time"),
            ("gives way to whoever has confirmed the e-mail", "gives way to another run that has confirmed the e-mail"),
            ("gives way when it has not deleted the activity", "gives way when it misses an e-mail that is there after all"),
            ("gives way when it could not delete the activity", "gives way when it could not delete the e-mail after 72 hours and the row has changed",
             "gives way when it knows nothing and could not delete the e-mail either"),
            ("gives way when it only gives up", "gives way when it only gives up and the row has changed"),
            ("gives way when somebody has begun to send the e-mail", "gives way when it only gives up and somebody has begun to send the e-mail"),
            ("delivers beside an e-mail that is skipped", "delivers beside an e-mail that was skipped"),
            ("is emailConfirmationHours old to the second", "waits for an e-mail for 72 hours"),
            ("writes the default of teams in de", "writes the default texts for Teams in German"),
            ("cuts email.subject", "cuts a subject and no other text of an e-mail"),
            ("finds a name by logicalName", "takes the logical name when there is no other"),
            ("finds a name by baseLanguage", "takes the name in the language of the environment when there is none in that of the text"),
            ("links with an app", "links to the record in the app of the settings"),
            ("masks every sign", "shows signs HTML knows as they are"),
        ):
            with self.subTest(words):
                left = [case for case in self.document["cases"] if case["name"] not in names]
                self.assertIn(f"no case {words}", coverage_problems(self.contract, left))

    def test_a_contract_that_moved_on_is_reported(self) -> None:
        def reorder(delivery):
            delivery["order"] = ["inApp", "share", "email", "teams"]

        for what, change in {
            "the order": reorder,
            "a default text": lambda d: d["defaultTexts"][0].update(en="{{actor}} wrote to you"),
            "a limit": lambda d: d["cut"].pop("inApp.body"),
            "a link": lambda d: d["links"].update(absolute="{webApplication}/{table}/{recordId}"),
            "the action": lambda d: d["inAppAction"].update(en="Show"),
            "the language": lambda d: d["language"].update(otherwise="de"),
            "the source of a name": lambda d: d["language"].update(names=["baseLanguage", "textLanguage", "logicalName"]),
            "the HTML": lambda d: d.update(emailHtml="<div>{body}</div><a href=\"{link}\">{linkText}</a>"),
            "the status of a skipped share": lambda d: d["run"].update(skippedShare="denied"),
            "the status of a code": lambda d: next(code for code in d["codes"] if code["code"] == "TEAMS_NOT_INSTALLED").update(status="failed"),
            "when it shares": lambda d: d["run"].update(sharesIf=["cannotRead", "noOwnShare", "actorMayShare"]),
            "that it leaves a share alone": lambda d: d["run"].update(sharesIf=["cannotRead", "actorMayShare"]),
            "the status that waits": lambda d: d["emailConfirmation"].update(status="delivered"),
            "a column for Teams": lambda d: d["teamsTable"]["columns"].pop(),
        }.items():
            with self.subTest(what):
                contract = copy.deepcopy(self.contract)
                change(contract["mentionDelivery"])
                self.assertNotEqual([], vector_problems(contract, self.document))


if __name__ == "__main__":
    unittest.main()
