#!/usr/bin/env python3
"""The generator of the ayonto_text table source, run somewhere else and read.

`tools/powerplatform/generate-text-entity.py` turns the data contract into the
table source, the table's ownership relationships and the two security roles. Its
output is committed, so there are two things to prove: that what is committed is
what it writes, and that what it writes follows the contract rather than something
the script remembers.

Every test copies the generator and its inputs into a temporary tree and runs it
there. The repository's own files are only ever read.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
#: How long a process started by a test may take, in seconds. Far more than it
#: needs on a busy machine: this is here so that a process that hangs ends the
#: test instead of the run, not to measure anything.
PATIENCE = 120

GENERATORS = Path("tools/powerplatform")
CONTRACT = Path("powerplatform/contract/ayonto_text.contract.json")
LEGACY = Path("powerplatform/src/Entities/ayonto_Mention/Entity.xml")
ENTITY = Path("powerplatform/src/Entities/ayonto_Text/Entity.xml")
RELATIONSHIPS = Path("powerplatform/src/Other/Relationships.xml")
ROLES = Path("powerplatform/src/Roles")

#: What the table says about itself, as it was decided. Written out here: the
#: generator is held against the decision, not against its own list.
TABLE_SWITCHES = (
    "IsActivity",
    "IsConnectionsEnabled",
    "IsDocumentManagementEnabled",
    "AutoCreateAccessTeams",
    "IsEnabledForExternalChannels",
    "IsMSTeamsIntegrationEnabled",
    "SyncToExternalSearchIndex",
    "ChangeTrackingEnabled",
    "CanModifyAuditSettings",
    "CanEnableSyncToExternalSearchIndex",
    "CanChangeTrackingBeEnabled",
)

#: One relationship in the layout the file is committed in.
RELATIONSHIP = re.compile(r'  <EntityRelationship Name="([^"]*)">.*?</EntityRelationship>\n', re.S)


def committed(path: Path) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def files_in(folder: Path) -> list[str]:
    """The files of a folder of the solution source, without what a file manager leaves there.

    A `.DS_Store` is not committed (`.gitignore`) and not the solution's; the
    source checker passes it over the same way.
    """
    return sorted(path.name for path in folder.iterdir() if path.name != ".DS_Store")


def error_lines(finished: subprocess.CompletedProcess) -> list[str]:
    return [line for line in finished.stderr.splitlines() if line.startswith("::error::")]


class Workspace:
    """A copy of what the generator reads, and nothing of what it writes."""

    def __init__(self, test: unittest.TestCase) -> None:
        directory = tempfile.TemporaryDirectory()
        test.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

        for name in ("generate-text-entity.py", "generate-mentionevent-entity.py"):
            self.copy(GENERATORS / name)
        self.copy(CONTRACT)
        self.copy(LEGACY)

        # The relationships as they were before this table existed, so that a
        # run has to add them rather than find them.
        text = committed(RELATIONSHIPS)
        without = RELATIONSHIP.sub(
            lambda match: "" if "ayonto_text" in match.group(1) else match.group(0), text
        )
        self.before = without
        target = self.root / RELATIONSHIPS
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(without, encoding="utf-8")

    def copy(self, path: Path) -> None:
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / path, target)

    def contract(self) -> dict:
        return json.loads((self.root / CONTRACT).read_text(encoding="utf-8"))

    def write_contract(self, contract: dict) -> None:
        (self.root / CONTRACT).write_text(json.dumps(contract), encoding="utf-8")

    def run(self, generator: str = "generate-text-entity.py") -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(self.root / GENERATORS / generator)],
            capture_output=True,
            text=True,
            check=False,
            timeout=PATIENCE,
        )

    def read(self, path: Path) -> str:
        return (self.root / path).read_text(encoding="utf-8")


class TheCommittedSourceIsTheGeneratedSource(unittest.TestCase):
    """What CI checks with `git diff`, checkable on any machine."""

    def setUp(self) -> None:
        self.workspace = Workspace(self)
        finished = self.workspace.run()
        self.assertEqual(finished.returncode, 0, finished.stderr)
        self.said = finished.stdout

    def test_the_table(self) -> None:
        self.assertEqual(committed(ENTITY), self.workspace.read(ENTITY))

    def test_the_relationships(self) -> None:
        self.assertEqual(committed(RELATIONSHIPS), self.workspace.read(RELATIONSHIPS))

    def test_the_roles(self) -> None:
        written = files_in(self.workspace.root / ROLES)
        self.assertEqual(files_in(ROOT / ROLES), written)
        for name in written:
            self.assertEqual(committed(ROLES / name), self.workspace.read(ROLES / name), name)

    def test_what_a_file_manager_leaves_behind_is_not_a_role(self) -> None:
        roles = self.workspace.root / ROLES
        before = files_in(roles)
        (roles / ".DS_Store").write_bytes(b"\x00\x00\x00\x01Bud1")
        self.assertEqual(before, files_in(roles))
        # By its exact name. Anything else that begins with a dot is an entry like any other.
        (roles / ".old").mkdir()
        self.assertEqual(sorted(before + [".old"]), files_in(roles))

    def test_a_second_run_changes_nothing(self) -> None:
        first = {
            path: self.workspace.read(path)
            for path in [ENTITY, RELATIONSHIPS]
            + [ROLES / path.name for path in (self.workspace.root / ROLES).iterdir()]
        }
        finished = self.workspace.run()
        self.assertEqual(finished.returncode, 0, finished.stderr)
        for path, text in first.items():
            self.assertEqual(text, self.workspace.read(path), str(path))

    def test_the_other_tables_relationships_stay_byte_for_byte(self) -> None:
        before = dict(
            (match.group(1), match.group(0)) for match in RELATIONSHIP.finditer(self.workspace.before)
        )
        after = dict(
            (match.group(1), match.group(0))
            for match in RELATIONSHIP.finditer(self.workspace.read(RELATIONSHIPS))
        )
        self.assertEqual(9, len(before))
        self.assertEqual(15, len(after))
        for name, block in before.items():
            self.assertEqual(block, after[name], name)

    def test_it_says_what_it_wrote(self) -> None:
        self.assertIn("ayonto_text: UserOwned", self.said)
        self.assertIn("alternate key ayonto_text_ak_key on ayonto_key", self.said)


class TheSourceFollowsTheContract(unittest.TestCase):
    """A changed contract is a changed table source, and nothing is remembered."""

    def setUp(self) -> None:
        self.workspace = Workspace(self)
        self.contract = self.workspace.contract()

    def column(self, schema_name: str) -> dict:
        return next(entry for entry in self.contract["columns"] if entry["schemaName"] == schema_name)

    def generate(self) -> ET.Element:
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertEqual(finished.returncode, 0, finished.stderr)
        return ET.fromstring(self.workspace.read(ENTITY))

    def attribute(self, root: ET.Element, schema_name: str) -> ET.Element:
        return next(
            node for node in root.iter("attribute") if node.get("PhysicalName") == schema_name
        )

    def test_a_length(self) -> None:
        self.column("ayonto_ErrorCode")["maxLength"] = 65
        attribute = self.attribute(self.generate(), "ayonto_ErrorCode")
        self.assertEqual("65", attribute.findtext("MaxLength"))
        # The export carries the byte length beside it, at twice the characters.
        self.assertEqual("130", attribute.findtext("Length"))

    def test_a_requirement(self) -> None:
        self.column("ayonto_RecordTable")["required"] = True
        attribute = self.attribute(self.generate(), "ayonto_RecordTable")
        self.assertEqual("required", attribute.findtext("RequiredLevel"))

    def test_a_whole_number_range(self) -> None:
        self.column("ayonto_SchemaVersion")["maxValue"] = 7
        attribute = self.attribute(self.generate(), "ayonto_SchemaVersion")
        self.assertEqual("7", attribute.findtext("MaxValue"))

    def test_a_further_choice_value(self) -> None:
        self.contract["choices"]["ayonto_requeststatus"].append(
            {"value": 141440099, "name": "parked", "label": "Parked", "description": "Set aside."}
        )
        attribute = self.attribute(self.generate(), "ayonto_RequestStatus")
        options = attribute.findall("./optionset/options/option")
        self.assertEqual("141440099", options[-1].get("value"))
        self.assertEqual("Parked", options[-1].find("./labels/label").get("description"))
        self.assertEqual("Set aside.", options[-1].find("./Descriptions/Description").get("description"))

    def test_a_further_column(self) -> None:
        extra = dict(self.column("ayonto_ErrorCode"))
        extra["schemaName"], extra["logicalName"] = "ayonto_Hint", "ayonto_hint"
        self.contract["columns"].append(extra)
        attribute = self.attribute(self.generate(), "ayonto_Hint")
        self.assertEqual("ayonto_hint", attribute.findtext("LogicalName"))

    def test_a_role(self) -> None:
        self.contract["roles"][0]["privileges"].append({"privilege": "Append", "depth": "Basic"})
        self.generate()
        role = ET.fromstring(self.workspace.read(ROLES / self.contract["roles"][0]["file"]))
        names = [node.get("name") for node in role.iter("RolePrivilege")]
        self.assertIn("prvAppendayonto_Text", names)

    def test_an_unknown_column_type_is_refused(self) -> None:
        self.column("ayonto_Size")["type"] = "money"
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertNotEqual(finished.returncode, 0)
        self.assertIn("unknown column type 'money'", finished.stderr)

    def test_another_ownership_model_is_refused(self) -> None:
        # The table is derived from a user-owned export. Any other model would
        # need another export to copy, not another word in the same one.
        self.contract["table"]["ownership"] = "OrganizationOwned"
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertNotEqual(finished.returncode, 0)
        self.assertIn("user-owned", finished.stderr)

    def test_a_key_name_is_text_and_not_markup(self) -> None:
        # The key's shape is a text template with one placeholder in an
        # attribute. A name with markup characters in it has to arrive as that
        # name, neither break the file nor be read as an entity.
        name = 'Row "Key" & <more> &lt;kept&gt;'
        self.contract["keys"][0]["displayName"] = name
        root = self.generate()
        key = root.find(".//EntityKey")
        self.assertEqual(name, key.find("./displaynames/displayname").get("description"))
        self.assertEqual("ayonto_key", key.findtext("./EntityKeyAttributes/AttributeName"))

    def test_an_audited_table_is_refused(self) -> None:
        # Every column is written unaudited whatever the contract says, so a
        # contract that asks for auditing is asking for another generator.
        self.contract["table"]["auditEnabled"] = True
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertNotEqual(finished.returncode, 0)
        self.assertIn("audited table", finished.stderr)

    def test_a_key_on_a_column_the_table_has_not_got_is_refused(self) -> None:
        self.contract["keys"][0]["columns"] = ["ayonto_nosuchcolumn"]
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertNotEqual(finished.returncode, 0)
        self.assertIn("ayonto_nosuchcolumn", finished.stderr)

    def refused(self, *expected: str) -> str:
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertNotEqual(finished.returncode, 0, finished.stdout)
        for words in expected:
            self.assertIn(words, finished.stderr)
        # A message, not the place in the script where something was missed,
        # and as the one line a workflow shows as an error.
        self.assertNotIn("Traceback", finished.stderr)
        self.assertEqual(1, finished.returncode, finished.stderr)
        self.assertEqual(1, len(error_lines(finished)), finished.stderr)
        self.assertEqual(finished.stderr.strip(), error_lines(finished)[0])
        self.assertTrue(error_lines(finished)[0].startswith("::error::generate-text-entity: "), finished.stderr)
        return finished.stderr

    def written(self) -> list[str]:
        """Every file below the workspace, as a path relative to it."""
        return sorted(
            str(path.relative_to(self.workspace.root)) for path in self.workspace.root.rglob("*") if path.is_file()
        )

    def test_a_role_file_that_leaves_its_folder_is_refused(self) -> None:
        before = self.written()
        for name in (
            "../Entities/ayonto_Mention/Entity.xml",
            "sub/Role.xml",
            "/tmp/Role.xml",
            "Role.txt",
            ".xml",
            "Rolle mit Leerzeichen.xml",
            "..xml",
        ):
            with self.subTest(name=name):
                self.contract["roles"][0]["file"] = name
                self.refused(f"the role file {name!r} is no file name this script writes")
                # Refused before anything was written, the table included.
                self.assertEqual(before, self.written())

    def test_a_table_name_that_leaves_its_folder_is_refused(self) -> None:
        before = self.written()
        for name in ("../ayonto_Mention", "ayonto/Text", "", "ayonto.Text"):
            with self.subTest(name=name):
                self.contract["table"]["schemaName"] = name
                self.refused(f"schemaName {name!r} is no name this script writes a folder for")
                self.assertEqual(before, self.written())

    def test_a_choice_the_contract_does_not_define_is_said_in_words(self) -> None:
        self.column("ayonto_Kind")["choice"] = "nosuchchoice"
        self.refused("has no entry 'nosuchchoice'", "ayonto_text.contract.json")

    def test_a_contract_without_its_choices_is_said_in_words(self) -> None:
        del self.contract["choices"]
        self.refused("has no entry 'choices'")

    def test_a_contract_without_its_roles_is_said_in_words(self) -> None:
        del self.contract["roles"]
        self.refused("has no entry 'roles'")

    def test_the_switches_of_the_table_are_written_and_not_inherited(self) -> None:
        # The export this table is derived from, with every switch the other way
        # round. What it says about itself is not what decides this table.
        legacy = self.workspace.root / LEGACY
        export = legacy.read_text(encoding="utf-8")
        for switch in TABLE_SWITCHES:
            self.assertEqual(1, len(re.findall(f"<{switch}>[01]</{switch}>", export)), switch)
            export = re.sub(f"<{switch}>[01]</{switch}>", f"<{switch}>1</{switch}>", export)
        legacy.write_text(export, encoding="utf-8")

        entity = self.generate().find("./EntityInfo/entity")
        for switch in TABLE_SWITCHES:
            self.assertEqual("0", entity.findtext(switch), switch)

    def test_an_export_that_lacks_a_switch_is_refused(self) -> None:
        legacy = self.workspace.root / LEGACY
        export = legacy.read_text(encoding="utf-8")
        legacy.write_text(re.sub("<IsActivity>[01]</IsActivity>", "", export), encoding="utf-8")
        self.refused("IsActivity")

    def test_an_export_with_a_document_type_is_not_parsed(self) -> None:
        legacy = self.workspace.root / LEGACY
        export = legacy.read_text(encoding="utf-8")
        declaration, _, rest = export.partition("?>")
        legacy.write_text(
            f'{declaration}?>\n<!DOCTYPE Entity [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>{rest}',
            encoding="utf-8",
        )
        self.refused("Entity.xml declares a DOCTYPE or an entity; refusing to parse it")
        self.assertFalse((self.workspace.root / ENTITY).exists())

    def test_the_ledger_s_generator_does_not_parse_one_either(self) -> None:
        legacy = self.workspace.root / LEGACY
        export = legacy.read_text(encoding="utf-8")
        declaration, _, rest = export.partition("?>")
        legacy.write_text(f"{declaration}?>\n<!doctype Entity>{rest}", encoding="utf-8")
        finished = self.workspace.run("generate-mentionevent-entity.py")
        self.assertEqual(finished.returncode, 1)
        self.assertIn("declares a DOCTYPE or an entity; refusing to parse it", finished.stderr)
        self.assertNotIn("Traceback", finished.stderr)
        self.assertEqual(1, len(error_lines(finished)), finished.stderr)
        self.assertTrue(error_lines(finished)[0].startswith("::error::generate-mentionevent-entity: "), finished.stderr)

    def refused_as_written(self, written: str | None, *expected: str) -> None:
        """Runs the generator on a contract file with exactly this text, or on none."""
        contract = self.workspace.root / CONTRACT
        if written is None:
            contract.unlink()
        else:
            contract.write_text(written, encoding="utf-8")
        finished = self.workspace.run()
        self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
        self.assertNotIn("Traceback", finished.stderr)
        self.assertEqual(1, len(error_lines(finished)), finished.stderr)
        self.assertEqual(finished.stderr.strip(), error_lines(finished)[0])
        for words in expected:
            self.assertIn(words, finished.stderr)
        self.assertFalse((self.workspace.root / ENTITY).exists())

    def test_a_contract_that_is_no_json_is_said_in_one_line(self) -> None:
        self.refused_as_written("{ not json", "::error::generate-text-entity: the data contract", "cannot be read")

    def test_a_contract_that_is_not_there_is_said_in_one_line(self) -> None:
        self.refused_as_written(None, "::error::generate-text-entity: the data contract", "cannot be read")

    def test_a_contract_that_is_not_utf_8_is_said_in_one_line(self) -> None:
        (self.workspace.root / CONTRACT).write_bytes(b'{"table": "\xff\xfe"}')
        finished = self.workspace.run()
        self.assertEqual(1, finished.returncode)
        self.assertNotIn("Traceback", finished.stderr)
        self.assertEqual(1, len(error_lines(finished)), finished.stderr)
        self.assertIn("cannot be read", finished.stderr)

    def test_a_contract_that_is_no_object_is_said_in_one_line(self) -> None:
        for written in ("[]", '"ayonto_text"', "7", "null"):
            with self.subTest(written):
                self.refused_as_written(written, "::error::generate-text-entity: the data contract", "is not a JSON object")

    def test_a_contract_of_a_shape_nobody_foresaw_is_one_line_too(self) -> None:
        self.contract["columns"] = 7
        self.workspace.write_contract(self.contract)
        finished = self.workspace.run()
        self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
        self.assertNotIn("Traceback", finished.stderr)
        self.assertEqual(1, len(error_lines(finished)), finished.stderr)
        self.assertEqual(finished.stderr.strip(), error_lines(finished)[0])
        self.assertIn("::error::generate-text-entity: stopped on something it did not foresee, TypeError", finished.stderr)

    def test_an_export_that_is_no_xml_is_said_in_one_line(self) -> None:
        legacy = self.workspace.root / LEGACY
        whole = legacy.read_text(encoding="utf-8")
        for generator in ("generate-text-entity.py", "generate-mentionevent-entity.py"):
            for label, spoil, words in (
                ("cut off", lambda: legacy.write_text(whole[: len(whole) // 2], encoding="utf-8"), "is not well-formed XML"),
                (
                    "not UTF-8",
                    lambda: legacy.write_bytes(whole.encode("utf-8").replace(b"<Entity", b"<Entity\xff", 1)),
                    "a file it reads or writes cannot be used",
                ),
                ("gone", legacy.unlink, "a file it reads or writes cannot be used"),
            ):
                with self.subTest(generator=generator, export=label):
                    spoil()
                    finished = self.workspace.run(generator)
                    self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
                    self.assertNotIn("Traceback", finished.stderr)
                    self.assertEqual(1, len(error_lines(finished)), finished.stderr)
                    self.assertEqual(finished.stderr.strip(), error_lines(finished)[0])
                    self.assertTrue(
                        error_lines(finished)[0].startswith(f"::error::{generator[: -len('.py')]}: "), finished.stderr
                    )
                    self.assertIn(words, finished.stderr)
                    legacy.write_text(whole, encoding="utf-8")

    def test_a_defect_of_a_generator_is_one_line_too(self) -> None:
        # Each generator with a defect put into it, run the way a workflow runs it.
        for generator in ("generate-text-entity.py", "generate-mentionevent-entity.py"):
            with self.subTest(generator):
                script = self.workspace.root / GENERATORS / generator
                source = script.read_text(encoding="utf-8")
                self.assertEqual(1, source.count("def main() -> int:\n"))
                script.write_text(
                    source.replace(
                        "def main() -> int:\n", 'def main() -> int:\n    raise ZeroDivisionError("nobody\\nforesaw this")\n'
                    ),
                    encoding="utf-8",
                )
                finished = self.workspace.run(generator)
                self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
                self.assertNotIn("Traceback", finished.stderr)
                self.assertEqual(1, len(finished.stderr.splitlines()), finished.stderr)
                self.assertIn(
                    f"::error::{generator[: -len('.py')]}: stopped on something it did not foresee, "
                    "ZeroDivisionError: nobody foresaw this",
                    finished.stderr,
                )

    def test_a_message_of_two_lines_is_one_line_too(self) -> None:
        # A workflow takes one line as the error and shows the rest as plain
        # output. No message of the generators has a line break today; a path
        # or the words of the system inside one may bring it.
        for generator in ("generate-text-entity.py", "generate-mentionevent-entity.py"):
            name = generator[: -len(".py")]
            for raised, line in (
                ('SystemExit("refused\\n  in two lines")', f"::error::{name}: refused in two lines"),
                (
                    'OSError("gone\\n  in two lines")',
                    f"::error::{name}: a file it reads or writes cannot be used: gone in two lines",
                ),
                # The runner turns `%0A` in the text of a command back into a line break.
                ('SystemExit("refused%0Ain two lines")', f"::error::{name}: refused%250Ain two lines"),
                (
                    'OSError("gone%0Ain two lines")',
                    f"::error::{name}: a file it reads or writes cannot be used: gone%250Ain two lines",
                ),
            ):
                with self.subTest(generator=generator, raised=raised):
                    script = self.workspace.root / GENERATORS / generator
                    source = script.read_text(encoding="utf-8")
                    self.assertEqual(1, source.count("def main() -> int:\n"))
                    script.write_text(
                        source.replace("def main() -> int:\n", f"def main() -> int:\n    raise {raised}\n"),
                        encoding="utf-8",
                    )
                    finished = self.workspace.run(generator)
                    script.write_text(source, encoding="utf-8")
                    self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
                    self.assertEqual([line], finished.stderr.splitlines())


class WhatTheTableSourcePromises(unittest.TestCase):
    """Read off the committed file, not off anybody's expectation of it."""

    def setUp(self) -> None:
        self.root = ET.fromstring(committed(ENTITY))
        self.entity = self.root.find("./EntityInfo/entity")
        self.custom = [
            node for node in self.entity.iter("attribute") if node.findtext("IsCustomField") == "1"
        ]

    def test_the_table_is_user_owned_and_carries_the_ownership_columns(self) -> None:
        self.assertEqual("UserOwned", self.entity.findtext("OwnershipTypeMask"))
        names = {node.get("PhysicalName") for node in self.entity.iter("attribute")}
        for column in ("OwnerId", "OwningUser", "OwningTeam", "OwningBusinessUnit"):
            self.assertIn(column, names)
        self.assertNotIn("OrganizationId", names)

    def test_nothing_is_audited(self) -> None:
        # The table, the two switches that would log who read a row, and every
        # column: the contract's, the primary key and the platform's. The export
        # this is derived from audits the owner and the state, among others.
        for switch in ("IsAuditEnabled", "IsRetrieveAuditEnabled", "IsRetrieveMultipleAuditEnabled"):
            self.assertEqual("0", self.entity.findtext(switch), switch)
        every = list(self.entity.iter("attribute"))
        self.assertEqual(51, len(every))
        audited = [
            node.get("PhysicalName") for node in every if node.findtext("IsAuditEnabled") != "0"
        ]
        self.assertEqual([], audited)

    def test_the_export_this_is_derived_from_audits_what_this_does_not(self) -> None:
        # What makes the test above worth having: the generator has something
        # to switch off. If the export ever stops auditing these, this says so.
        legacy = ET.fromstring(committed(LEGACY)).find("./EntityInfo/entity")
        audited = {
            node.get("PhysicalName")
            for node in legacy.iter("attribute")
            if node.findtext("IsCustomField") != "1" and node.findtext("IsAuditEnabled") == "1"
        }
        self.assertEqual(
            {
                "ImportSequenceNumber",
                "OverriddenCreatedOn",
                "OwnerId",
                "OwningBusinessUnit",
                "statecode",
                "statuscode",
            },
            audited,
        )

    def test_the_primary_name_is_what_the_export_s_primary_name_is(self) -> None:
        # Apart from its length and from auditing, which this table switches off.
        def shape(entity: ET.Element) -> dict:
            node = next(
                attribute
                for attribute in entity.iter("attribute")
                if (attribute.findtext("DisplayMask") or "").startswith("PrimaryName|")
            )
            return {
                child.tag: (child.text or "").strip()
                for child in node
                if len(child) == 0 and child.tag not in ("MaxLength", "Length", "IsAuditEnabled")
            }

        legacy = ET.fromstring(committed(LEGACY)).find("./EntityInfo/entity")
        expected = shape(legacy)
        self.assertEqual("1", expected["IsRetrievable"])
        self.assertEqual("1", expected["IsSearchable"])
        self.assertEqual(expected, shape(self.entity))

    def test_only_the_primary_name_is_searchable(self) -> None:
        searchable = [
            node.get("PhysicalName") for node in self.custom if node.findtext("IsSearchable") != "0"
        ]
        self.assertEqual(["ayonto_Name"], searchable)

    def test_no_column_is_a_lookup_of_its_own(self) -> None:
        lookups = [
            node.get("PhysicalName")
            for node in self.custom
            if node.findtext("Type") in ("lookup", "customer", "owner")
        ]
        self.assertEqual([], lookups)

    def test_the_three_channel_columns_carry_the_same_values(self) -> None:
        def values(schema_name: str) -> list[tuple[str, str]]:
            attribute = next(node for node in self.custom if node.get("PhysicalName") == schema_name)
            return [
                (option.get("value"), option.find("./labels/label").get("description"))
                for option in attribute.findall("./optionset/options/option")
            ]

        in_app = values("ayonto_InAppStatus")
        self.assertTrue(in_app)
        self.assertEqual(in_app, values("ayonto_EmailStatus"))
        self.assertEqual(in_app, values("ayonto_TeamsStatus"))

    def test_every_choice_value_carries_the_publisher_s_prefix(self) -> None:
        # By the column's type, not by the value: a choice that carried 0 or 1
        # would otherwise pass for a two-option column and never be looked at.
        choices = [node for node in self.custom if node.findtext("Type") == "picklist"]
        self.assertEqual(7, len(choices))
        for node in choices:
            values = [option.get("value") for option in node.iter("option")]
            self.assertTrue(values, node.get("PhysicalName"))
            for value in values:
                self.assertRegex(value, r"^14144\d{4}$", node.get("PhysicalName"))

    def test_a_two_option_column_carries_no_and_yes(self) -> None:
        columns = [node for node in self.custom if node.findtext("Type") == "bit"]
        self.assertEqual(["ayonto_EpisodeOpen"], [node.get("PhysicalName") for node in columns])
        options = [
            (option.get("value"), option.find("./labels/label").get("description"))
            for option in columns[0].iter("option")
        ]
        self.assertEqual([("1", "Yes"), ("0", "No")], options)
        self.assertEqual("0", columns[0].findtext("AppDefaultValue"))

    def test_every_option_set_is_named_after_this_table(self) -> None:
        for node in self.entity.iter("optionset"):
            self.assertTrue(node.get("Name", "").startswith("ayonto_text_"), node.get("Name"))

    def test_every_switch_of_the_table_is_off(self) -> None:
        for switch in TABLE_SWITCHES:
            self.assertEqual("0", self.entity.findtext(switch), switch)

    def test_no_column_is_secured(self) -> None:
        for node in self.entity.iter("attribute"):
            self.assertEqual("0", node.findtext("IsSecured"), node.get("PhysicalName"))

    def test_an_expiry_stays_a_point_in_time(self) -> None:
        dates = [node for node in self.custom if node.findtext("Type") == "datetime"]
        self.assertEqual(
            ["ayonto_DeliveryRequestedOn", "ayonto_ExpiresOn", "ayonto_SavedOn", "ayonto_StaleSince"],
            sorted(node.get("PhysicalName") for node in dates),
        )
        for node in dates:
            self.assertEqual("1", node.findtext("Behavior"), node.get("PhysicalName"))
            self.assertEqual("0", node.findtext("CanChangeDateTimeBehavior"), node.get("PhysicalName"))
            self.assertEqual("datetime", node.findtext("Format"), node.get("PhysicalName"))

    def test_the_view_shows_what_was_decided_and_fetches_nothing_else(self) -> None:
        shown = [cell.get("name") for cell in self.root.iter("cell")]
        self.assertEqual(
            ["ayonto_name", "ayonto_kind", "ayonto_recordtable", "ayonto_sourcefield", "createdon"], shown
        )
        fetched = [node.get("name") for node in self.root.find(".//fetchxml").iter("attribute")]
        self.assertEqual(sorted(["ayonto_textid", *shown]), sorted(fetched))

    def test_the_view_shows_no_content_column(self) -> None:
        shown = {cell.get("name") for cell in self.root.iter("cell")}
        fetched = {node.get("name") for node in self.root.iter("attribute") if node.get("name")}
        for column in ("ayonto_markdown", "ayonto_data", "ayonto_content", "ayonto_result"):
            self.assertNotIn(column, shown)
            self.assertNotIn(column, fetched)

    def test_nothing_of_the_legacy_table_is_left(self) -> None:
        # The table is derived from the export of another one. Its names, its
        # view and the wording Dataverse derives from a display name ("Status of
        # the Mention") all have to have become this table's.
        text = committed(ENTITY)
        for left in ("ayonto_mention", "ayonto_Mention", "Active Mentions", "of the Mention"):
            self.assertNotIn(left, text)
        name = self.root.find("Name")
        self.assertEqual("Ayonto Text Row", name.get("LocalizedName"))
        self.assertEqual("Ayonto Text Row", name.get("OriginalName"))
        self.assertIn("Status of the Ayonto Text Row", text)


class WhatTheRolesPromise(unittest.TestCase):
    """Read off the committed role files."""

    def setUp(self) -> None:
        self.roles = {
            path.name: ET.fromstring(path.read_text(encoding="utf-8"))
            for path in sorted((ROOT / ROLES).glob("*.xml"))
        }

    def test_there_are_two(self) -> None:
        self.assertEqual(["AyontoTextBenutzer.xml", "AyontoTextVerwaltung.xml"], sorted(self.roles))

    def test_no_role_reaches_beyond_the_holder_s_own_rows(self) -> None:
        for name, role in self.roles.items():
            levels = {node.get("level") for node in role.iter("RolePrivilege")}
            self.assertEqual({"Basic"}, levels, name)

    def test_every_privilege_is_on_the_tool_table(self) -> None:
        for name, role in self.roles.items():
            for node in role.iter("RolePrivilege"):
                self.assertRegex(node.get("name"), r"^prv(Create|Read|Write|Delete)ayonto_Text$", name)

    def test_only_the_administrative_role_may_write(self) -> None:
        def may_write(name: str) -> bool:
            return any(
                node.get("name") == "prvWriteayonto_Text" for node in self.roles[name].iter("RolePrivilege")
            )

        self.assertFalse(may_write("AyontoTextBenutzer.xml"))
        self.assertTrue(may_write("AyontoTextVerwaltung.xml"))


if __name__ == "__main__":
    unittest.main()
