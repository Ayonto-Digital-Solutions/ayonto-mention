#!/usr/bin/env python3
"""The generator of the plug-in's registration, run somewhere else and read.

`tools/powerplatform/generate-plugin-registration.py` turns `plugin` and `steps`
of the data contract into the files SolutionPackager reads. As with the tables,
there are two things to prove: that what is committed is what it writes, and that
what it writes follows the contract. A third one comes on top here: the full name
of the assembly is stated in the contract and decided by the build, so both are
held against the project file and the key the assembly is signed with.

Every test copies the generator and its inputs into a temporary tree and runs it
there. The repository's own files are only ever read.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from test_dotnet_assembly import public_key
from text_contract import as_of

ROOT = Path(__file__).resolve().parents[2]
#: How long a process started by a test may take, in seconds. Far more than it
#: needs on a busy machine: this is here so that a process that hangs ends the
#: test instead of the run, not to measure anything.
PATIENCE = 120

GENERATOR = Path("tools/powerplatform/generate-plugin-registration.py")
CONTRACT = Path("powerplatform/contract/ayonto_text.contract.json")
CONTRACT_READER = Path(".github/scripts/text_contract.py")
SOLUTION = Path("powerplatform/src/Other/Solution.xml")
ASSEMBLIES = Path("powerplatform/src/PluginAssemblies")
STEPS = Path("powerplatform/src/SdkMessageProcessingSteps")
PROJECT = Path("server/Ayonto.Mention.Ingest/Ayonto.Mention.Ingest.csproj")

FULL_NAME = "Ayonto.Mention.Ingest, Version=1.0.0.0, Culture=neutral, PublicKeyToken=0e66244ba4f12435"
#: Written out, not read from the generator. Dataverse knows a step by its
#: identifier: one that changes leaves the old step registered beside the new one.
ASSEMBLY_ID = "ffb3d092-8b71-45b7-bbbe-08bccad518ab"
TYPE_ID = "0b0e66e4-2c69-42de-a124-400a87753952"
STEP_IDS = {
    "guard": "9e2b7640-ef20-4766-acd7-81db37b2810d",
    "processing": "33747dac-bd2b-4574-98e6-21fdfd1efb2b",
    "writeProtection": "132463dd-d132-4f69-a7b3-c79989487a51",
    "deleteProtection": "2e9d5e22-54a8-4b48-bf4f-5971c4252768",
    "restoreBlock": "ac0a449b-7734-4d21-aec2-500ecb3a03d3",
    "result": "c8da6d70-de22-4a52-84cc-84c95f0c97f3",
    "delivery": "86e6ae88-218d-4936-948e-ff9ac80bd1d0",
}
#: Stage, invocation source, mode, the columns that start it and whether its
#: system job goes when it went well, of every step in the package.
PACKAGED = {
    "guard": ("10", "0", "0", "", "0"),
    "processing": ("20", "1", "0", "", "0"),
    "writeProtection": ("10", "0", "0", "", "0"),
    "deleteProtection": ("10", "0", "0", "", "0"),
    "result": ("40", "0", "0", "", "0"),
    "delivery": ("40", "1", "1", "ayonto_deliveryrequestedon", "1"),
}

PLUGIN_COMPONENT = re.compile(r'[ \t]*<RootComponent type="9[12]"[^>]*/>\n')
PLUGIN_NOTE = re.compile(r"[ \t]*<!-- type 91 = .*?-->\n", re.S)


def committed(path: Path) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def loaded(path: Path, name: str):
    """A script of this repository as a module, without running it."""
    specification = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(specification)
    sys.modules[name] = module
    specification.loader.exec_module(module)
    return module


def public_key_token(key_pair: bytes) -> str:
    """The token of a key pair: the end of the hash over its public half, back to front."""
    return hashlib.sha1(public_key(key_pair)).digest()[-8:][::-1].hex()


class Workspace:
    """A copy of what the generator reads, and nothing of what it writes."""

    def __init__(self, test: unittest.TestCase) -> None:
        directory = tempfile.TemporaryDirectory()
        test.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        for path in (GENERATOR, CONTRACT, CONTRACT_READER, SOLUTION):
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / path, self.root / path)
        # The manifest as it was before there was a plug-in, so that a run has to
        # add its components rather than find them.
        self.before = PLUGIN_NOTE.sub("", PLUGIN_COMPONENT.sub("", committed(SOLUTION)))
        self.write(SOLUTION, self.before)

    def read(self, path: Path) -> str:
        return (self.root / path).read_text(encoding="utf-8")

    def write(self, path: Path, text: str) -> None:
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text, encoding="utf-8")

    def contract(self) -> dict:
        return json.loads(self.read(CONTRACT))

    def change(self, change) -> None:
        contract = self.contract()
        change(contract)
        self.write(CONTRACT, json.dumps(contract))

    def run(self) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, "-B", str(self.root / GENERATOR)],
            capture_output=True,
            text=True,
            check=False,
            timeout=PATIENCE,
        )

    def registration(self) -> dict[str, str]:
        """Everything in the two folders the generator writes, by path."""
        return {
            str(path.relative_to(self.root)): path.read_text(encoding="utf-8")
            for folder in (ASSEMBLIES, STEPS)
            for path in sorted((self.root / folder).rglob("*"))
            if path.is_file()
        }


def every_step(contract: dict) -> list[dict]:
    """The steps as the contract holds them, to be changed there: in its list, and the ones added to it later."""
    return contract["steps"] + [addition["entry"] for addition in contract["additions"] if addition["path"] == "steps"]


def step_named(contract: dict, name: str) -> dict:
    return next(step for step in every_step(contract) if step["name"] == name)


class Registration(unittest.TestCase):
    """What the tests below have in common: a workspace, and how a refusal is read."""

    def setUp(self) -> None:
        self.workspace = Workspace(self)

    def generate(self) -> str:
        finished = self.workspace.run()
        self.assertEqual(finished.returncode, 0, finished.stderr)
        return finished.stdout

    def refused(self, *expected: str) -> str:
        """One line, exit 1, and not one file written or changed."""
        before = (self.workspace.registration(), self.workspace.read(SOLUTION))
        finished = self.workspace.run()
        self.assertEqual(finished.returncode, 1, finished.stdout)
        lines = finished.stderr.splitlines()
        self.assertEqual(len(lines), 1, finished.stderr)
        self.assertTrue(lines[0].startswith("::error::generate-plugin-registration: "), lines[0])
        for text in expected:
            self.assertIn(text, lines[0])
        self.assertEqual(before, (self.workspace.registration(), self.workspace.read(SOLUTION)))
        return lines[0]

    def steps(self) -> dict[str, ET.Element]:
        """The step files written, by the identifier in their name."""
        return {
            path.stem.strip("{}"): ET.parse(path).getroot()
            for path in (self.workspace.root / STEPS).glob("*.xml")
        }


class TheCommittedRegistrationIsTheGeneratedOne(Registration):
    """What CI checks with `git diff`, checkable on any machine."""

    def setUp(self) -> None:
        super().setUp()
        self.said = self.generate()

    def test_the_files(self) -> None:
        there = {
            str(path.relative_to(ROOT)): path.read_text(encoding="utf-8")
            for folder in (ASSEMBLIES, STEPS)
            for path in (ROOT / folder).rglob("*")
            if path.is_file() and path.name != ".DS_Store"
        }
        self.assertEqual(there, self.workspace.registration())

    def test_the_manifest(self) -> None:
        self.assertEqual(committed(SOLUTION), self.workspace.read(SOLUTION))

    def test_every_other_line_of_the_manifest_stays(self) -> None:
        written = self.workspace.read(SOLUTION)
        self.assertNotEqual(self.workspace.before, written)
        self.assertEqual(self.workspace.before, PLUGIN_NOTE.sub("", PLUGIN_COMPONENT.sub("", written)))

    def test_a_second_run_changes_nothing(self) -> None:
        first = (self.workspace.registration(), self.workspace.read(SOLUTION))
        self.generate()
        self.assertEqual(first, (self.workspace.registration(), self.workspace.read(SOLUTION)))

    def test_it_says_what_it_wrote(self) -> None:
        for text in (*self.workspace.registration(), str(SOLUTION), FULL_NAME, "not packaged: restoreBlock"):
            self.assertIn(text, self.said)


class TheNameIsTheOneTheBuildGives(unittest.TestCase):
    """The contract states the full name; the project and its key decide it."""

    def setUp(self) -> None:
        self.plugin = json.loads(committed(CONTRACT))["plugin"]
        self.project = committed(PROJECT)

    def stated(self, element: str) -> str:
        found = re.findall(rf"<{element}>([^<]*)</{element}>", self.project)
        self.assertEqual(1, len(found), f"{PROJECT} states <{element}> {len(found)} times")
        return found[0]

    def test_the_version(self) -> None:
        self.assertEqual(self.plugin["version"], self.stated("AssemblyVersion"))

    def test_the_token(self) -> None:
        self.assertEqual("true", self.stated("SignAssembly"))
        key = (ROOT / PROJECT.parent / self.stated("AssemblyOriginatorKeyFile")).read_bytes()
        self.assertEqual(self.plugin["publicKeyToken"], public_key_token(key))

    def test_the_name(self) -> None:
        self.assertEqual(self.plugin["assembly"], self.stated("AssemblyName"))
        self.assertEqual(self.plugin["targetFramework"], self.stated("TargetFramework"))


class WhatTheRegistrationPromises(Registration):
    """The values that decide which code runs, when, and as whom."""

    def setUp(self) -> None:
        super().setUp()
        self.generate()

    def test_one_assembly_with_one_type(self) -> None:
        folder = f"AyontoMentionIngest-{ASSEMBLY_ID.upper()}"
        path = self.workspace.root / ASSEMBLIES / folder / "Ayonto.Mention.Ingest.dll.data.xml"
        self.assertEqual([path], [entry for entry in (self.workspace.root / ASSEMBLIES).rglob("*") if entry.is_file()])
        root = ET.parse(path).getroot()
        self.assertEqual({"FullName": FULL_NAME, "PluginAssemblyId": ASSEMBLY_ID, "CustomizationLevel": "1"}, root.attrib)
        # The packer looks for the assembly under its own name, dots included.
        self.assertEqual(f"/PluginAssemblies/{folder}/Ayonto.Mention.Ingest.dll", root.findtext("FileName"))
        self.assertEqual(("2", "0"), (root.findtext("IsolationMode"), root.findtext("SourceType")))
        types = root.findall("PluginTypes/PluginType")
        self.assertEqual(
            [("Ayonto.Mention.Ingest.TextRequestPlugin", f"Ayonto.Mention.Ingest.TextRequestPlugin, {FULL_NAME}", TYPE_ID)],
            [(node.get("Name"), node.get("AssemblyQualifiedName"), node.get("PluginTypeId")) for node in types],
        )

    def test_the_steps_of_the_package(self) -> None:
        steps = self.steps()
        self.assertEqual({STEP_IDS[name] for name in PACKAGED}, set(steps))
        for name, (stage, invocation_source, mode, filtered, async_auto_delete) in PACKAGED.items():
            with self.subTest(name):
                step = steps[STEP_IDS[name]]
                self.assertEqual(f"{{{STEP_IDS[name]}}}", step.get("SdkMessageProcessingStepId"))
                self.assertEqual(
                    {
                        "Stage": stage,
                        "InvocationSource": invocation_source,
                        "Mode": mode,
                        "PrimaryEntity": "ayonto_text",
                        "PluginTypeId": TYPE_ID,
                        "PluginTypeName": f"Ayonto.Mention.Ingest.TextRequestPlugin, {FULL_NAME}",
                        "FilteringAttributes": filtered,
                        "AsyncAutoDelete": async_auto_delete,
                        "SdkMessageProcessingStepImages": "",
                    },
                    {
                        tag: step.findtext(tag)
                        for tag in (
                            "Stage",
                            "InvocationSource",
                            "Mode",
                            "PrimaryEntity",
                            "PluginTypeId",
                            "PluginTypeName",
                            "FilteringAttributes",
                            "AsyncAutoDelete",
                            "SdkMessageProcessingStepImages",
                        )
                    },
                )

    def test_every_step_runs_as_the_calling_user(self) -> None:
        for path, text in self.workspace.registration().items():
            self.assertNotIn("Impersonating", text, path)

    def test_the_manifest_declares_the_assembly_and_every_step(self) -> None:
        declared = [
            (node.get("type"), node.get("id"), node.get("schemaName"), node.get("behavior"))
            for node in ET.fromstring(self.workspace.read(SOLUTION)).iter("RootComponent")
            if node.get("type") in ("90", "91", "92")
        ]
        self.assertEqual(
            [("91", f"{{{ASSEMBLY_ID}}}", FULL_NAME, "0")]
            + [("92", f"{{{STEP_IDS[name]}}}", None, "0") for name in PACKAGED],
            declared,
        )

    def test_the_pinned_identifiers(self) -> None:
        generator = loaded(GENERATOR, "generate_plugin_registration")
        self.assertEqual((ASSEMBLY_ID, TYPE_ID, STEP_IDS), (generator.ASSEMBLY_ID, generator.TYPE_ID, generator.STEP_IDS))
        every = [ASSEMBLY_ID, TYPE_ID, generator.TYPE_FRIENDLY_NAME, *STEP_IDS.values()]
        self.assertEqual(len(every), len(set(every)))
        for identifier in every:
            self.assertRegex(identifier, r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
        self.assertEqual([step["name"] for step in as_of(self.workspace.contract())["steps"]], list(STEP_IDS))

    def test_the_generator_and_both_checkers_know_the_same_messages(self) -> None:
        generator = loaded(GENERATOR, "generate_plugin_registration")
        source = loaded(Path(".github/scripts/check-solution-source.py"), "check_solution_source")
        package = loaded(Path(".github/scripts/check-release-package.py"), "check_release_package")
        self.assertEqual(package.SDK_MESSAGE_IDS, generator.MESSAGE_IDS)
        self.assertEqual(package.SDK_MESSAGE_IDS, source.SDK_MESSAGE_IDS)
        self.assertEqual(generator.INVOCATION_SOURCES, source.INVOCATION_SOURCES)
        self.assertEqual(generator.INVOCATION_SOURCES, package.INVOCATION_SOURCES)
        self.assertEqual(generator.MODES, source.STEP_MODES)


class TheRegistrationFollowsTheContract(Registration):
    """Change the contract, and the registration changes with it, or is refused."""

    def test_the_step_that_is_held_back_comes_with_the_identifier_it_has(self) -> None:
        self.workspace.change(lambda contract: step_named(contract, "restoreBlock").update(packaged=True))
        self.assertIn("not packaged: none", self.generate())
        step = self.steps()[STEP_IDS["restoreBlock"]]
        self.assertEqual("47d627c8-a324-400e-a59f-d25877550f06", step.findtext("SdkMessageId"))
        self.assertIn(STEP_IDS["restoreBlock"], self.workspace.read(SOLUTION))

    def test_a_step_that_leaves_the_package_is_not_left_lying_there(self) -> None:
        # Nothing is deleted without a word: the file that would still be packed is named.
        self.generate()
        self.workspace.change(lambda contract: step_named(contract, "result").update(packaged=False))
        self.refused(STEP_IDS["result"], "is not written by this script and would be packed")
        (self.workspace.root / STEPS / f"{{{STEP_IDS['result']}}}.xml").unlink()
        self.generate()
        self.assertNotIn(STEP_IDS["result"], self.workspace.read(SOLUTION))

    def test_another_version_and_another_token(self) -> None:
        self.workspace.change(
            lambda contract: contract["plugin"].update(version="1.0.0.1", publicKeyToken="0123456789abcdef")
        )
        self.generate()
        name = "Ayonto.Mention.Ingest, Version=1.0.0.1, Culture=neutral, PublicKeyToken=0123456789abcdef"
        written = self.workspace.registration()
        self.assertEqual(len(PACKAGED) + 1, len(written))
        for path, text in written.items():
            self.assertIn(name, text, path)
        self.assertIn(name, self.workspace.read(SOLUTION))

    def test_a_built_assembly_in_the_source_is_refused(self) -> None:
        self.workspace.write(ASSEMBLIES / "x" / "Ayonto.Mention.Ingest.dll", "MZ")
        self.refused("Ayonto.Mention.Ingest.dll")

    def test_what_a_file_manager_leaves_behind_is_passed_over(self) -> None:
        self.workspace.write(STEPS / ".DS_Store", "Bud1")
        self.generate()

    def test_what_nobody_has_looked_up_is_refused(self) -> None:
        for changed, expected in (
            ({"message": "Merge"}, "identifier of its message"),
            ({"stage": 50}, "invocation source for its stage and mode"),
            ({"stage": 10, "mode": "asynchronous"}, "invocation source for its stage and mode"),
            ({"mode": "later"}, "mode"),
            ({"name": "guardAgain"}, "identifier"),
        ):
            with self.subTest(changed):
                self.workspace = Workspace(self)
                self.workspace.change(lambda contract: step_named(contract, "guard").update(changed))
                self.refused(f"has no {expected} here", *map(repr, changed.values()))

    def test_a_name_that_would_leave_its_folder_or_its_quotes_is_refused(self) -> None:
        for part, changed in (
            ("plugin", {"assembly": "../Ayonto"}),
            ("plugin", {"type": 'Ayonto"'}),
            ("plugin", {"version": "1.0"}),
            ("plugin", {"publicKeyToken": None}),
            ("plugin", {"publicKeyToken": "0E66244BA4F12435"}),
            ("guard", {"name": "guard/.."}),
            ("guard", {"table": "ayonto_text</PrimaryEntity>"}),
        ):
            with self.subTest(changed):
                self.workspace = Workspace(self)
                self.workspace.change(
                    lambda contract: (contract["plugin"] if part == "plugin" else step_named(contract, part)).update(changed)
                )
                self.refused("which this script writes into no path and no name")

    def test_a_step_that_is_half_packaged_is_refused(self) -> None:
        for value in ("false", 0, None):
            with self.subTest(value):
                self.workspace = Workspace(self)
                self.workspace.change(lambda contract: step_named(contract, "guard").update(packaged=value))
                self.refused("expected true or false")

    def test_a_guard_that_would_look_away_is_refused(self) -> None:
        # Whatever the contract says: a filter or a job of its own belongs to the
        # step that guards nothing.
        for name in ("guard", "writeProtection", "result"):
            for changed in ({"filter": ["ayonto_deliveryrequestedon"]}, {"asyncAutoDelete": True}):
                with self.subTest(name=name, changed=changed):
                    self.workspace = Workspace(self)
                    self.workspace.change(lambda contract: step_named(contract, name).update(changed))
                    self.refused(f"the step {name!r} is synchronous and has a filter or asyncAutoDelete")

    def test_what_starts_the_asynchronous_step_is_the_contract_s(self) -> None:
        self.workspace.change(
            lambda contract: step_named(contract, "delivery").update(filter=["ayonto_savedon", "ayonto_name"], asyncAutoDelete=False)
        )
        self.generate()
        step = self.steps()[STEP_IDS["delivery"]]
        self.assertEqual(
            ("ayonto_savedon,ayonto_name", "0"), (step.findtext("FilteringAttributes"), step.findtext("AsyncAutoDelete"))
        )

    def test_a_filter_that_names_no_column_is_refused(self) -> None:
        for filtered, expected in (
            (["ayonto_deliveryrequestedat"], "['ayonto_deliveryrequestedat'] is none"),
            (["ayonto_DeliveryRequestedOn"], "['ayonto_DeliveryRequestedOn'] is none"),
            (["ayonto_savedon", "ayonto_savedon"], "each of its columns once"),
            ("ayonto_deliveryrequestedon", "expected a list and true or false"),
            (None, "expected a list and true or false"),
        ):
            with self.subTest(filtered):
                self.workspace = Workspace(self)
                self.workspace.change(lambda contract: step_named(contract, "delivery").update(filter=filtered))
                self.refused("the step 'delivery'", expected)
        self.workspace = Workspace(self)
        self.workspace.change(lambda contract: step_named(contract, "delivery").update(asyncAutoDelete="yes"))
        self.refused("the step 'delivery'", "asyncAutoDelete 'yes'")

    def test_a_contract_without_what_was_added_to_it_has_the_steps_of_2_0(self) -> None:
        self.workspace.change(lambda contract: contract.pop("additions"))
        self.assertIn("5 step(s): guard, processing, writeProtection, deleteProtection, result;", self.generate())

    def test_an_addition_that_fits_nowhere_is_said_in_one_line(self) -> None:
        self.workspace.change(lambda contract: contract["additions"][0].update(path="stages"))
        self.refused("has no entry 'stages'")
        (self.workspace.root / CONTRACT_READER).unlink()
        self.refused("a file it reads or writes cannot be used")

    def test_a_step_that_is_there_twice_is_refused(self) -> None:
        self.workspace.change(lambda contract: contract["steps"].append(step_named(contract, "guard")))
        self.refused("names the step 'guard' twice")

    def test_a_contract_that_packages_nothing_is_refused(self) -> None:
        def nothing(contract: dict) -> None:
            for step in every_step(contract):
                step["packaged"] = False

        self.workspace.change(nothing)
        self.refused("packages no step")

    def test_a_contract_that_cannot_be_read_is_said_in_one_line(self) -> None:
        self.workspace.change(lambda contract: contract["plugin"].pop("publicKeyToken"))
        self.refused("has no entry 'publicKeyToken'")
        self.workspace.write(CONTRACT, "[]")
        self.refused("is not a JSON object")
        self.workspace.write(CONTRACT, "{")
        self.refused("cannot be read")
        self.workspace.write(CONTRACT, '{"plugin": 1, "steps": 2}')
        self.refused("did not foresee")

    def test_a_manifest_in_another_layout_is_refused(self) -> None:
        end = "    </RootComponents>\n"
        for another in ('<RootComponent type="92" id="{x}" />' + end.lstrip(), end.lstrip(), end + end):
            with self.subTest(another):
                self.workspace.write(SOLUTION, self.workspace.before.replace(end, another))
                self.refused("does not list its root components the way this script reads them")
        (self.workspace.root / SOLUTION).unlink()
        finished = self.workspace.run()
        self.assertEqual(finished.returncode, 1)
        self.assertIn("::error::generate-plugin-registration: a file it reads or writes cannot be used", finished.stderr)


if __name__ == "__main__":
    unittest.main()
