#!/usr/bin/env python3
"""The shared cases for mentions in a text agree with the `ayonto_text` contract.

`testvectors/mention-text.json` says where an "@" opens the list of people, who
is mentioned in a text, and what picking a person writes. The control is tested
against it. What a case expects was written down by hand; this test works it out
a second time from the characters and the rules in `client.mentions` of the
contract, so that a case and the contract cannot say two things.

Three things it takes from the case, because working them out needs a Markdown
parser: `where` a place in a Markdown text is, what stands `before` it in the
plain text once marks of formatting are looked past, and which `plainText` a `markdown` has. The tests of the control
check them.
"""

from __future__ import annotations

import copy
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTRACT_PATH = ROOT / "powerplatform" / "contract" / "ayonto_text.contract.json"
VECTORS_PATH = ROOT / "testvectors" / "mention-text.json"

#: What JavaScript calls white space, and the list `testvectors/README.md` gives.
WHITE_SPACE = "\t\n\v\f\r \u00a0\u1680" + "".join(map(chr, range(0x2000, 0x200B))) + "\u2028\u2029\u202f\u205f\u3000\ufeff"
IDENTIFIER = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$")
FIELDS = {
    "opens": ["text", "at", "formatting", "where", "before"],
    "reads": ["plainText", "directory"],
    "picks": ["text", "caret", "directory", "person"],
}
OPTIONAL = {"opens": ["note"], "reads": ["note", "markdown"], "picks": ["note"]}
#: Why the list does not write a person. The two reasons that hang on a limit have no case.
REFUSALS = ["same-name", "unusable-name", "read-otherwise"]


def units(text: str) -> int:
    """UTF-16 code units, the way every position counts."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def at_unit(text: str, position: int) -> int | None:
    """The index in this Python string of a position in UTF-16 units, or None inside a character or behind the end."""
    index = passed = 0
    while passed < position and index < len(text):
        passed += units(text[index])
        index += 1
    return index if passed == position else None


def heading_capitals(text: str) -> str:
    """How the plain text writes a level 1 heading: each character by itself."""
    return "".join(character.upper() for character in text)


def before_marks(rules: dict, text: str, index: int) -> str:
    """What stands before a place, past the marks of formatting in between. At the start of the text it is empty."""
    lowest = max(0, index - rules["lookedPastAtMost"])
    while index > lowest and text[index - 1] in rules["lookedPast"]:
        index -= 1
    return text[index - 1] if index else ""


def behind_marks(rules: dict, text: str, index: int) -> str:
    """What stands behind a place, past the marks of formatting in between. At the end of the text it is empty."""
    highest = index + rules["lookedPastAtMost"]
    while index < highest and text[index : index + 1] in rules["lookedPast"]:
        index += 1
    return text[index : index + 1]


def opens_behind(rules: dict, before: str) -> bool:
    """Whether a mention may begin behind this character of the plain text. At the start of the text it is empty."""
    allowed = {
        "textStart": before == "",
        "whiteSpace": before != "" and before in WHITE_SPACE,
        "openingBracket": before in rules["openingBrackets"],
    }
    return any(allowed[place] for place in rules["opensAfter"])


def opens(rules: dict, text: str, index: int) -> bool:
    """Whether the "@" at this place of a plain text stands where a mention may begin."""
    return text[index : index + 1] == "@" and opens_behind(rules, before_marks(rules, text, index))


def same_name(rules: dict, one: str, other: str) -> bool:
    """Whether two people cannot be told apart by their names."""
    return {"sameHeadingCapitals": heading_capitals(one) == heading_capitals(other), "sameCharacters": one == other}[rules["sameNameIf"]]


def ends(rules: dict, text: str, index: int) -> bool:
    """Whether a name may end in front of this place."""
    behind = behind_marks(rules, text, index)
    allowed = {
        "textEnd": behind == "",
        "whiteSpace": behind != "" and behind in WHITE_SPACE,
        "punctuation": behind in rules["punctuation"],
    }
    return any(allowed[place] for place in rules["nameEndsBefore"])


def read(rules: dict, text: str, directory: list[dict]) -> list[dict]:
    """Everyone who is mentioned in this plain text, in its order."""
    forms = {"written": lambda name: name, "headingCapitals": heading_capitals}
    found, index = [], 0
    while index < len(text):
        candidates = []
        if opens(rules, text, index):
            for position, person in enumerate(directory):
                for rank, form in enumerate(rules["nameReadAs"]):
                    name = forms[form](person["name"])
                    if text.startswith(name, index + 1) and ends(rules, text, index + 1 + len(name)):
                        order = {"longest": -len(name), "written": rank, "firstInDirectory": position}
                        candidates.append(([order[by] for by in rules["samePlace"]], index + 1 + len(name), person))
        if candidates:
            _, end, person = min(candidates, key=lambda candidate: candidate[0])
            found.append({"start": units(text[:index]), "end": units(text[:end]), "userId": person["userId"]})
            index = end
        else:
            index += 1
    return found


def once_each(mentions: list[dict]) -> list[str]:
    return list(dict.fromkeys(mention["userId"] for mention in mentions))


def picked(rules: dict, case: dict) -> dict:
    """What writing the person of a case into its text gives."""
    text, person = case["text"], case["person"]
    caret = at_unit(text, case["caret"])
    if not person["name"].strip(WHITE_SPACE) or re.search(r"[\r\n]", person["name"]):
        return {"refused": "unusable-name"}
    names = {entry["userId"]: entry["name"] for entry in case["directory"]}
    # What was typed is replaced. A whole name that stands there is none of the text any more.
    place = text.rindex("@", 0, caret)
    elsewhere = [mention for mention in read(rules, text, case["directory"]) if mention["start"] != units(text[:place])]
    for other in once_each(elsewhere):
        if other != person["userId"] and same_name(rules, names[other], person["name"]):
            return {"refused": "same-name"}
    head = text[:place] + "@" + person["name"] + " "
    tail = text[caret:]
    tail = tail[1:] if tail.startswith(" ") else tail
    # Whoever is known by this name and does not stand in the text is not meant by it.
    known = [person] + [entry for entry in case["directory"] if not same_name(rules, entry["name"], person["name"])]
    mentions = read(rules, head + tail, known)
    if not any(mention["start"] == units(text[:place]) and mention["userId"] == person["userId"] for mention in mentions):
        return {"refused": "read-otherwise"}
    return {"text": head + tail, "caret": units(head), "directory": once_each(mentions)}


def is_directory(value) -> bool:
    return (
        isinstance(value, list)
        and all(is_person(entry) for entry in value)
        and len({entry["name"] for entry in value}) == len(value)
        and len({entry["userId"] for entry in value}) == len(value)
    )


def is_person(value) -> bool:
    return (
        isinstance(value, dict)
        and list(value) == ["name", "userId"]
        and all(isinstance(part, str) for part in value.values())
        and IDENTIFIER.match(value["userId"]) is not None
    )


def is_place(text, position) -> bool:
    return isinstance(text, str) and type(position) is int and position >= 0 and at_unit(text, position) is not None


def case_problems(rules: dict, case: dict) -> list[str]:
    """What is wrong with one case."""
    rule = case.get("rule")
    if rule not in FIELDS:
        return [f"there is no rule {rule!r}"]
    fields = [field for field in case if field not in OPTIONAL[rule]]
    if fields != ["name", "rule", *FIELDS[rule], "expected"]:
        return [f"it has the fields {fields}"]
    if any(field in case and not isinstance(case[field], str) for field in ("note", "markdown", "plainText", "text")):
        return ["a text of it is none"]
    if "directory" in FIELDS[rule] and not is_directory(case["directory"]):
        return ["its directory does not name each person once, by a name of their own"]

    if rule == "opens":
        if not is_place(case["text"], case["at"]) or case["text"][at_unit(case["text"], case["at"]) :][:1] != "@":
            return ["there is no \"@\" at its place"]
        if not isinstance(case["formatting"], bool) or case["where"] not in ["text", *rules["notIn"]]:
            return [f"it is nowhere: {case['where']!r}"]
        if not case["formatting"] and case["where"] != "text":
            return ["without formatting everything is text"]
        index = at_unit(case["text"], case["at"])
        in_text = before_marks(rules, case["text"], index)
        if not isinstance(case["before"], str) or len(case["before"]) > 1:
            return ["what stands before it is one character, or nothing"]
        if not case["formatting"] and case["before"] != in_text:
            return ["without formatting the text is the plain text"]
        before = {"plainText": case["before"], "markdown": in_text}[rules["opensJudgedBy"]]
        expected = {"opens": case["where"] == "text" and opens_behind(rules, before)}
    elif rule == "reads":
        mentions = read(rules, case["plainText"], case["directory"])
        expected = {"mentions": mentions, "directory": once_each(mentions)}
    else:
        if not is_place(case["text"], case["caret"]) or "@" not in case["text"][: at_unit(case["text"], case["caret"])]:
            return ["there is no \"@\" before its caret"]
        if not is_person(case["person"]):
            return ["it picks nobody"]
        expected = picked(rules, case)
    if case["expected"] != expected:
        return [f"it expects {json.dumps(case['expected'])}, and the rules give {json.dumps(expected)}"]
    return []


def vector_problems(contract: dict, document: dict) -> list[str]:
    """Everything that is wrong with the file."""
    rules = contract["client"]["mentions"]
    if list(document) != ["cases"] or not isinstance(document["cases"], list):
        return ["the file is not one object with its cases"]
    cases = document["cases"]
    names = [case.get("name") for case in cases]
    problems = [f"{name!r} is there more than once" for name in sorted({str(name) for name in names if names.count(name) > 1})]
    for case in cases:
        problems += [f"{case.get('name')}: {problem}" for problem in case_problems(rules, case)]
    if problems:
        return problems

    # What the file has to show. A rule nobody has a case for is one nobody tests.
    by_rule = {rule: [case for case in cases if case["rule"] == rule] for rule in FIELDS}
    before = {case["before"] for case in by_rule["opens"] if case["expected"]["opens"]}
    behind = set()
    for case in by_rule["reads"]:
        for mention in case["expected"]["mentions"]:
            end = at_unit(case["plainText"], mention["end"])
            behind.add(case["plainText"][end : end + 1])
    plain = [case for case in by_rule["opens"] if not case["formatting"]]
    wanted = {
        "opens at the start of a text": "" in before,
        "opens behind white space": bool(before & set(WHITE_SPACE)),
        **{f"opens behind {sign}": sign in before for sign in rules["openingBrackets"]},
        **{f"reads a name before {sign}": sign in behind for sign in [*rules["punctuation"], *rules["lookedPast"]]},
        **{
            f"opens past {sign}": any(sign + "@" in case["text"] and case["expected"]["opens"] for case in by_rule["opens"])
            for sign in rules["lookedPast"]
        },
        **{
            f"shows where looking past marks ends, where it says {opened}": any(
                case_problems({**rules, "lookedPastAtMost": rules["lookedPastAtMost"] + by}, case) for case in plain
            )
            for opened, by in ((True, -1), (False, 1))
        },
        "reads a name at the end of a text": "" in behind,
        **{f"does not open in {place}": any(case["where"] == place for case in by_rule["opens"]) for place in rules["notIn"]},
        "opens without formatting where it would not with it": any(
            not case["formatting"] and case["expected"]["opens"] and any(
                other["formatting"] and other["text"] == case["text"] and not other["expected"]["opens"] for other in by_rule["opens"]
            )
            for case in by_rule["opens"]
        ),
        **{f"refuses a person: {why}": any(case["expected"].get("refused") == why for case in by_rule["picks"]) for why in REFUSALS},
    }
    # Leaving out one part of the reading rule has to change what some case gives.
    for part, shorter in (
        ("nameReadAs", ["written"]),
        ("samePlace", ["written", "firstInDirectory"]),
        ("samePlace", ["longest", "firstInDirectory"]),
    ):
        without = {**rules, part: shorter}
        wanted[f"shows what {part} is for, more than {shorter}"] = any(
            read(without, case["plainText"], case["directory"]) != case["expected"]["mentions"] for case in by_rule["reads"]
        )
    wanted["shows that the order of the directory can decide"] = any(
        read(rules, case["plainText"], case["directory"][::-1]) != case["expected"]["mentions"] for case in by_rule["reads"]
    )
    # Judging by the Markdown has to be wrong in both directions somewhere, and so has comparing names as they are written.
    markdown = {**rules, "opensJudgedBy": "markdown"}
    for opened in (True, False):
        wanted[f"shows that the plain text decides, where it says {opened}"] = any(
            case_problems(markdown, case) and case["expected"]["opens"] is opened for case in by_rule["opens"]
        )
    wanted["shows two names that are the same in a heading alone"] = any(
        case_problems({**rules, "sameNameIf": "sameCharacters"}, case) for case in by_rule["picks"]
    )
    return [f"no case {what}" for what, there in wanted.items() if not there]


class TheCasesAgreeWithTheContract(unittest.TestCase):
    maxDiff = None

    def setUp(self) -> None:
        self.contract = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))
        self.text = VECTORS_PATH.read_text(encoding="utf-8")
        self.document = json.loads(self.text)

    def test_every_case_follows_from_the_rules(self) -> None:
        self.assertEqual([], vector_problems(self.contract, self.document))

    def test_the_file_is_ascii(self) -> None:
        self.assertTrue(self.text.isascii(), "a character that is not ASCII is written as an escape")

    def test_a_spoilt_file_is_reported(self) -> None:
        def first(cases, rule, **wanted):
            return next(
                case for case in cases if case["rule"] == rule and all(case["expected"].get(key) == value for key, value in wanted.items())
            )

        def drop(cases, unwanted):
            cases[:] = [case for case in cases if not unwanted(case)]

        spoilt = {
            "a second case of the same name": lambda cases: cases.append(copy.deepcopy(cases[0])),
            "an unknown rule": lambda cases: cases[0].update(rule="guesses"),
            "a field too many": lambda cases: cases[0].update(extra=1),
            "a place without an @": lambda cases: first(cases, "opens", opens=True).update(at=99),
            "an unknown place": lambda cases: cases[0].update(where="footnote"),
            "code without formatting": lambda cases: cases[0].update(formatting=False, where="code"),
            "something else before it without formatting": lambda cases: next(
                case for case in cases if case["rule"] == "opens" and not case["formatting"]
            ).update(before="x"),
            "more than one character before it": lambda cases: cases[0].update(before="xy"),
            "no case for marks of formatting": lambda cases: drop(
                cases, lambda case: case["rule"] == "opens" and case["expected"]["opens"] and set("*~=|;") & set(case["text"])
            ),
            "no case for a bracket the plain text does not show": lambda cases: drop(cases, lambda case: "a[@" in case.get("text", "")),
            "no case for the capitals of a name": lambda cases: drop(
                cases, lambda case: case.get("person", {}).get("name") in ("Jo Gross", "Dana winter")
            ),
            "opening where it must not": lambda cases: first(cases, "opens", opens=False)["expected"].update(opens=True),
            "a mention moved by one": lambda cases: next(
                case for case in cases if case["rule"] == "reads" and case["expected"]["mentions"]
            )["expected"]["mentions"][0].update(start=1),
            "two people of one name": lambda cases: first(cases, "picks", refused="same-name")["directory"].append(
                {"name": "Dana Winter", "userId": "99999999-9999-4999-8999-999999999999"}
            ),
            "an id that is none": lambda cases: first(cases, "picks", refused="same-name")["person"].update(userId="1"),
            "a person written in spite of the name": lambda cases: first(cases, "picks", refused="same-name").update(
                expected={"text": "", "caret": 0, "directory": []}
            ),
            "no case for a line": lambda cases: drop(cases, lambda case: case.get("where") == "codeBlock"),
            "no case for a bracket": lambda cases: drop(cases, lambda case: "{" in case.get("text", "")),
            "no case for a mark": lambda cases: drop(cases, lambda case: "; " in case.get("plainText", "")),
            "no case for a heading": lambda cases: drop(cases, lambda case: "@DANA" in case.get("plainText", "") or "@JO" in case.get("plainText", "")),
            "no case for the longer name": lambda cases: drop(
                cases, lambda case: any(entry["name"] in ("Dana Winter", "Dana (extern)", "Dana O'Neil") for entry in case.get("directory", []))
            ),
            "no case for the written name": lambda cases: drop(cases, lambda case: any(entry["name"] == "DANA" for entry in case.get("directory", []))),
            "no case for the first of two": lambda cases: drop(cases, lambda case: any(entry["name"] == "Dana winter" for entry in case.get("directory", []))),
        }
        for what, spoil in spoilt.items():
            with self.subTest(what):
                document = copy.deepcopy(self.document)
                spoil(document["cases"])
                self.assertNotEqual([], vector_problems(self.contract, document))

    def test_a_contract_that_moved_on_is_reported(self) -> None:
        for part, value in (
            ("opensAfter", ["textStart", "whiteSpace"]),
            ("openingBrackets", ["(", "[", "{"]),
            ("nameEndsBefore", ["textEnd", "whiteSpace"]),
            ("punctuation", [",", "."]),
            ("nameReadAs", ["written"]),
            ("samePlace", ["written", "firstInDirectory", "longest"]),
            ("samePlace", ["longest", "firstInDirectory", "written"]),
            ("notIn", ["code", "codeBlock"]),
            ("opensJudgedBy", "markdown"),
            ("sameNameIf", "sameCharacters"),
        ):
            with self.subTest(part):
                contract = copy.deepcopy(self.contract)
                contract["client"]["mentions"][part] = value
                self.assertNotEqual([], vector_problems(contract, self.document))


if __name__ == "__main__":
    unittest.main()
