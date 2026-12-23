#!/usr/bin/env python3
"""Tests that the .NET SDK is pinned in one place and that every workflow obeys it.

Installing an SDK does not select it. The runner images carry a newer SDK of
their own, and without a global.json the newest installed SDK wins: from December
on, every release run stopped at the toolchain check with "dotnet is 11.0.100,
expected 10.0.401", although setup-dotnet had installed 10.0.401 as asked.

global.json is what selects the SDK, so it is the source of truth. These tests
hold the rest to it:

* global.json pins an exact SDK and does not roll forward, so a newer SDK on the
  machine cannot quietly take over;
* every setup-dotnet step installs from global.json instead of naming a version
  of its own, so installing and selecting cannot disagree;
* the release workflow's DOTNET_VERSION, which the toolchain check compares
  against, says the same as global.json.

The packages that pack the solution are pinned for the same reason, in the project
files that use them.

Standard library only: this runs in CI beside the other checks, and a check that
needs installing is a check that gets skipped.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

REPOSITORY = Path(__file__).resolve().parents[2]
GLOBAL_JSON = REPOSITORY / "global.json"
WORKFLOWS = REPOSITORY / ".github" / "workflows"


def setup_dotnet_steps(workflow: str) -> list[str]:
    """Return the text of every setup-dotnet step, up to the next step."""
    steps = []
    for match in re.finditer(r"uses:\s*actions/setup-dotnet@", workflow):
        start = workflow.rfind("\n", 0, match.start())
        following = re.search(r"\n\s*- (?:name|uses|run):", workflow[match.end():])
        end = match.end() + following.start() if following else len(workflow)
        steps.append(workflow[start:end])
    return steps


class GlobalJsonTests(unittest.TestCase):
    def setUp(self) -> None:
        self.assertTrue(GLOBAL_JSON.is_file(), "global.json is missing from the repository root")
        self.sdk = json.loads(GLOBAL_JSON.read_text(encoding="utf-8"))["sdk"]

    def test_pins_an_exact_three_part_sdk_version(self) -> None:
        self.assertRegex(self.sdk["version"], r"^\d+\.\d+\.\d{3}$")

    def test_does_not_roll_forward(self) -> None:
        self.assertEqual(self.sdk.get("rollForward"), "disable")


class PackagingToolTests(unittest.TestCase):
    def test_every_project_names_one_exact_version_of_the_power_apps_targets(self) -> None:
        # Control, solution and plug-in are built by three packages of one release.
        # The solution's is the packer: how it matches the plug-in assembly with its
        # registration is documented nowhere, so a version nobody tried is no update.
        named = {}
        for path in ("pcf/AyontoMention.pcfproj", "powerplatform/AyontoMentionSolution.cdsproj",
                     "server/Ayonto.Mention.Ingest/Ayonto.Mention.Ingest.csproj"):
            project = (REPOSITORY / path).read_text(encoding="utf-8")
            for package, version in re.findall(r'Include="Microsoft\.PowerApps\.MSBuild\.(\w+)" Version="([^"]*)"', project):
                named[package] = version
        self.assertEqual({"Pcf", "Solution", "Plugin"}, set(named))
        for package, version in named.items():
            self.assertRegex(version, r"^\d+\.\d+\.\d+$", package)
        self.assertEqual(1, len(set(named.values())), named)


class WorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.version = json.loads(GLOBAL_JSON.read_text(encoding="utf-8"))["sdk"]["version"]
        self.workflows = {path.name: path.read_text(encoding="utf-8") for path in WORKFLOWS.glob("*.yml")}

    def test_every_setup_dotnet_step_installs_from_global_json(self) -> None:
        found = 0
        for name, workflow in self.workflows.items():
            for step in setup_dotnet_steps(workflow):
                found += 1
                with self.subTest(workflow=name):
                    self.assertIn("global-json-file: global.json", step)
                    self.assertNotIn("dotnet-version:", step)
        self.assertGreater(found, 0, "no setup-dotnet step found; the test reads the wrong place")

    def test_release_toolchain_check_expects_the_pinned_sdk(self) -> None:
        match = re.search(r'^\s*DOTNET_VERSION:\s*"([^"]+)"', self.workflows["release.yml"], re.MULTILINE)
        self.assertIsNotNone(match, "release.yml no longer declares DOTNET_VERSION")
        self.assertEqual(match.group(1), self.version)

    def test_no_workflow_names_another_sdk_version(self) -> None:
        # Comments may name other versions — the one explaining the December
        # failure does — so only what the workflow would act on is read.
        for name, workflow in self.workflows.items():
            code = "\n".join(line for line in workflow.splitlines() if not line.lstrip().startswith("#"))
            for literal in re.findall(r"\b(\d+\.0\.\d{3})\b", code):
                with self.subTest(workflow=name, literal=literal):
                    self.assertEqual(literal, self.version)


if __name__ == "__main__":
    unittest.main()
