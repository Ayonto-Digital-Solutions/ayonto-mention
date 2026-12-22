#!/usr/bin/env python3
"""The `ayonto_text` data contract agrees with itself and with its document.

The contract exists twice: as prose for people in `docs/v2-data-contract.de.md`
and as data for programs in `powerplatform/contract/ayonto_text.contract.json`.
The control, the plug-in and the table source are each built from one of the two,
so a difference between them is a bug nobody would look for.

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
import os
import re
import unicodedata
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTRACT_PATH = Path(
    os.environ.get("TEXT_CONTRACT", ROOT / "powerplatform" / "contract" / "ayonto_text.contract.json")
)
DOCUMENT_PATH = Path(os.environ.get("TEXT_CONTRACT_DOCUMENT", ROOT / "docs" / "v2-data-contract.de.md"))
#: The hash vectors of the plain text core, which control and server read in
#: their own tests. The contract carries an excerpt of them under the same names.
SHARED_HASH_VECTORS = Path(
    os.environ.get("PLAIN_TEXT_HASH_VECTORS", ROOT / "testvectors" / "plain-text-hash.json")
)

#: The three steps before hashing, in their order. Stated here as well as in the
#: contract: they are the plain text core's to decide, and a contract that
#: listed other steps would be describing a hash nobody computes.
HASH_NORMALISATION = ["line-endings-to-lf", "lone-surrogate-to-replacement-character", "unicode-nfc"]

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
    "eventId": "ayonto_eventid",
}
UUID_LENGTH = 36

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
WHEN_WORDS = {"always": "", "recordId": "mit `ayonto_recordid`: ", "draftId": "mit `ayonto_draftid`: "}


def load_contract() -> dict:
    return json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))


def load_document() -> str:
    return DOCUMENT_PATH.read_text(encoding="utf-8")


# --------------------------------------------------------------------------- #
# The published algorithms, written out a second time on purpose.
# --------------------------------------------------------------------------- #


def normalise_plain_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # A surrogate without its partner becomes U+FFFD. Written through UTF-16,
    # which is where a surrogate means something.
    text = text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
    return unicodedata.normalize("NFC", text)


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
                length += lengths.get(column, 0) if column else UUID_LENGTH
            longest = max(longest, length)
    return longest


def rights_text(rules: list[dict]) -> str:
    """The one way the document writes down which rights a request needs."""
    if not rules:
        return "keine"
    parts = []
    for rule in rules:
        text = WHEN_WORDS.get(rule["when"], "?") + " ".join(f"`{code}`" for code in rule["all"])
        if rule.get("anyOf"):
            alternatives = " oder ".join("+".join(f"`{code}`" for code in option) for option in rule["anyOf"])
            text += f" und ({alternatives})"
        parts.append(text)
    return "; ".join(parts)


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
    for choice, options in choices.items():
        values = [option["value"] for option in options]
        if values != [OPTION_BASE + n for n in range(1, len(options) + 1)]:
            say(f"choice {choice}: values are not {OPTION_BASE} plus 1, 2, 3 ...")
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
                if placeholder != "requestId" and placeholder not in PLACEHOLDER_COLUMNS:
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
    rejection_codes = [error["code"] for error in contract["errors"]["rejection"]]
    used_rejections: set[str] = set()
    used_checks: set[str] = set()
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
            if item["need"] not in NEED_WORDS:
                say(f"request {name}: unknown need {item['need']} for {item['column']}")
        alternatives = [item["column"] for item in request["input"] if item["need"] == "oneOf"]
        if alternatives and sorted(alternatives) != ["ayonto_draftid", "ayonto_recordid"]:
            say(f"request {name}: oneOf has to offer exactly ayonto_recordid and ayonto_draftid")
        whens = [rule["when"] for rule in request["checks"]]
        if alternatives and sorted(whens) != ["draftId", "recordId"]:
            say(f"request {name}: a request for a saved or an unsaved record needs one rule for each")
        if not alternatives and whens not in ([], ["always"]):
            say(f"request {name}: rules by record or draft need both columns as oneOf input")
        for rule in request["checks"]:
            for code in rule["all"] + [code for option in rule.get("anyOf", []) for code in option]:
                used_checks.add(code)
                if code not in check_codes:
                    say(f"request {name}: check {code} is not defined")
        if request["admin"] != any("V" in rule["all"] for rule in request["checks"]):
            say(f"request {name}: the admin flag and the check V disagree")
        for field in request["result"]:
            if not re.fullmatch(r"[a-z][A-Za-z0-9]*", field):
                say(f"request {name}: result field {field} is not camelCase")
        for field in duplicates(request["result"]):
            say(f"request {name}: result field {field} is listed twice")
        for code in request["rejections"]:
            used_rejections.add(code)
            if code not in rejection_codes:
                say(f"request {name}: rejection {code} is not defined")
        for code in duplicates(request["rejections"]):
            say(f"request {name}: rejection {code} is listed twice")
    for code in rejection_codes:
        if code not in used_rejections:
            say(f"rejection {code} is used by no request kind")
    for code in check_codes:
        if code not in used_checks:
            say(f"check {code} is used by no request kind")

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
    expected = {
        "markdownMaxLength": columns.get("ayonto_markdown", {}).get("maxLength"),
        "keyMaxLength": key_column.get("maxLength"),
    }
    for name, value in expected.items():
        if limits.get(name) != value:
            say(f"limit {name} is {limits.get(name)}, but the column holds {value}")
    for column in ("ayonto_data", "ayonto_result"):
        if columns.get(column, {}).get("maxLength") != limits.get("jsonMaxLength"):
            say(f"limit jsonMaxLength does not match the length of {column}")
    image_bytes = limits.get("imageMaxBytes", 0)
    if -(-image_bytes // 3) * 4 > columns.get("ayonto_content", {}).get("maxLength", 0):
        say("an image of imageMaxBytes does not fit ayonto_content as base64")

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
    key = contract["keys"][0]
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
            [key["logicalName"]] + key["columns"],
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
        "requests",
        [[r["name"], str(r["value"]), rights_text(r["checks"])] for r in contract["requestKinds"]],
        lambda row: [first_code(row[0]), row[1], row[3]],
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
        marker = f"rejections {name}"
        compared.add(marker)
        if marker not in blocks:
            problems.append(f"document: the line marked contract:{marker} is missing")
        elif code_spans(" ".join(blocks[marker])) != request["rejections"]:
            problems.append(
                f"document, contract:{marker}: names {code_spans(' '.join(blocks[marker]))}, "
                f"the contract {request['rejections']}"
            )

    for group in ("guard", "rejection"):
        compare(
            f"errors {group}",
            [[error["code"]] for error in contract["errors"][group]],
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

    for marker in blocks:
        if marker not in compared:
            problems.append(f"document: contract:{marker} marks something the contract does not know")

    # Values the document states in its prose.
    for value, what in (
        (contract["eventId"]["namespace"], "the namespace of the event id"),
        (contract["eventId"]["nameFormat"], "the name format of the event id"),
        (contract["errors"]["exceptionFormat"].split("{")[0], "the prefix of exception messages"),
        (f"{longest_key(contract)} Zeichen", "the length of the longest key"),
        (str(OPTION_BASE), "the base of the option values"),
    ):
        if value not in text:
            problems.append(f"document: {what} ({value}) is not stated")

    return problems


# --------------------------------------------------------------------------- #
# Tests
# --------------------------------------------------------------------------- #


class TheContractIsConsistent(unittest.TestCase):
    def test_the_json_agrees_with_itself(self) -> None:
        self.assertEqual(internal_problems(load_contract()), [])

    def test_the_document_names_what_the_json_names(self) -> None:
        self.assertEqual(document_problems(load_contract(), load_document()), [])

    def test_the_contract_points_at_its_document(self) -> None:
        self.assertEqual(ROOT / load_contract()["document"], ROOT / "docs" / "v2-data-contract.de.md")

    def test_an_image_of_the_largest_size_fills_the_content_column_exactly(self) -> None:
        contract = load_contract()
        limits = {limit["name"]: limit["value"] for limit in contract["limits"]}
        content = next(c for c in contract["columns"] if c["logicalName"] == "ayonto_content")
        self.assertEqual(limits["imageMaxBytes"] * 4 // 3, content["maxLength"])

    def test_no_key_can_be_mistaken_for_one_of_another_row_kind(self) -> None:
        prefixes = [f.split("|", 1)[0] for kind in load_contract()["rowKinds"] for f in kind["keyFormats"]]
        self.assertEqual(len(prefixes), len(set(prefixes)))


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
            "umlauts-decomposed",
            "trailing-blanks",
            "lone-high-surrogate",
        ):
            self.assertIn(needed, names)

    def test_blanks_at_the_end_are_part_of_the_text(self) -> None:
        self.assertNotEqual(plain_hash("a"), plain_hash("a "))
        self.assertNotEqual(plain_hash("a"), plain_hash("a\n"))

    def test_the_check_values_are_the_shared_ones(self) -> None:
        """Every vector here is a case of the shared file, and every case there hashes the same.

        The shared file arrives with the plain text core. Until it is in the
        tree there is nothing to compare with, and the test says so instead of
        passing quietly.
        """
        if not SHARED_HASH_VECTORS.is_file():
            self.skipTest(f"{SHARED_HASH_VECTORS.name} is not in this tree yet")

        cases = json.loads(SHARED_HASH_VECTORS.read_text(encoding="utf-8"))["cases"]
        shared = {case["name"]: case for case in cases}

        for vector in self.contract["plainHash"]["vectors"]:
            case = shared.get(vector["name"])
            self.assertIsNotNone(case, f"{vector['name']} is no case of the shared file")
            self.assertEqual(case.get("text"), vector.get("text"), vector["name"])
            self.assertEqual(case.get("codeUnits"), vector.get("codeUnits"), vector["name"])
            self.assertEqual(case["normalized"], vector["normalised"], vector["name"])
            self.assertEqual(case["sha256"], vector["hash"], vector["name"])

        # And the other way round: the rules as this file writes them give the
        # shared file's answer for every case it has, not only for the excerpt.
        for case in cases:
            self.assertEqual(case["normalized"], normalise_plain_text(vector_input(case)), case["name"])
            self.assertEqual(case["sha256"], plain_hash(vector_input(case)), case["name"])


class EveryKindOfMistakeIsReported(unittest.TestCase):
    """A check that has only ever seen a correct contract proves nothing."""

    def setUp(self) -> None:
        self.contract = load_contract()
        self.document = load_document()
        self.broken = copy.deepcopy(self.contract)

    def column(self, name: str) -> dict:
        return next(c for c in self.broken["columns"] if c["logicalName"] == name)

    def request(self, name: str) -> dict:
        return next(r for r in self.broken["requestKinds"] if r["name"] == name)

    def assertReported(self, problems: list[str], *needles: str) -> None:
        self.assertTrue(problems, "the falsified contract was accepted")
        for needle in needles:
            self.assertTrue(any(needle in problem for problem in problems), f"{needle!r} not in {problems}")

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
        extra.update(name="mention.history", value=141440011)
        self.broken["requestKinds"].append(extra)
        self.broken["choices"]["ayonto_requestkind"].append(
            {"value": 141440011, "name": "mention.history", "label": "History", "description": ""}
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
        self.request("draft.save")["checks"][0]["all"].remove("S")
        self.assertReported(document_problems(self.broken, self.document), "contract:requests", "draft.save")

    def test_a_binding_that_no_longer_needs_the_first_version(self) -> None:
        self.request("draft.bind")["checks"][0]["anyOf"] = [["S", "SF"], ["C"], ["M"]]
        self.assertReported(internal_problems(self.broken), "check N is used by no request kind")
        self.assertReported(document_problems(self.broken, self.document), "contract:requests", "draft.bind")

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

    def test_a_document_with_a_table_the_contract_does_not_know(self) -> None:
        text = self.document + "\n<!-- contract:request draft.discard -->\n| a | b |\n|---|---|\n| c | d |\n"
        self.assertReported(document_problems(self.contract, text), "draft.discard")


if __name__ == "__main__":
    unittest.main()
