#!/usr/bin/env python3
"""Tests for the wiring of the server tests that run without the Dataverse SDK.

`server/Ayonto.Mention.Core` and `server/Ayonto.Mention.Core.Tests` own no source.
They link the SDK-free files of the two net48 projects and run their tests on a
current runtime, so that the server can be tested on a machine that is not
Windows. Most of what could go wrong with that is caught by the compiler: a file
that starts to use the SDK without being declared SDK-bound stops the library
from building.

What the compiler does not catch is checked here:

* an `SdkBound` entry that names a file which no longer exists. It excludes
  nothing, breaks nothing, and stays behind as a claim about a file that is gone;
* the two test projects drifting apart in the test framework they run, which
  would make "the same tests on another runtime" untrue without anyone seeing it;
* a workflow that stops running the portable tests. Both the pull request and the
  release are meant to be held to them.

Standard library only: this runs in CI beside the other checks, and a check that
needs installing is a check that gets skipped.
"""

from __future__ import annotations

import re
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

REPOSITORY = Path(__file__).resolve().parents[2]
SERVER = REPOSITORY / "server"
CORE = SERVER / "Ayonto.Mention.Core" / "Ayonto.Mention.Core.csproj"
CORE_TESTS = SERVER / "Ayonto.Mention.Core.Tests" / "Ayonto.Mention.Core.Tests.csproj"
NET48_TESTS = SERVER / "Ayonto.Mention.Ingest.Tests" / "Ayonto.Mention.Ingest.Tests.csproj"
WORKFLOWS = REPOSITORY / ".github" / "workflows"

SHARED_TEST_PACKAGES = ("Microsoft.NET.Test.Sdk", "xunit", "xunit.runner.visualstudio")
PORTABLE_TEST_COMMAND = "dotnet test server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj"


def parse(project: Path) -> ET.Element:
    """Parse a project file of this repository.

    The standard library parser is used because these checks install nothing. It
    does not fetch external entities, and the one thing it would still expand —
    entities declared inside the document — is refused here: a project file has
    no reason to carry a DOCTYPE, so one that does is not parsed at all.
    """
    text = project.read_text(encoding="utf-8")
    if "<!DOCTYPE" in text or "<!ENTITY" in text:
        raise ValueError(f"{project} declares a DOCTYPE or an entity; refusing to parse it")
    return ET.fromstring(text)


def items(project: Path, name: str) -> list[ET.Element]:
    return list(parse(project).iter(name))


def package_versions(project: Path) -> dict[str, str]:
    return {
        element.get("Include"): element.get("Version")
        for element in items(project, "PackageReference")
    }


class SdkBoundTests(unittest.TestCase):
    def test_every_named_file_exists(self) -> None:
        checked = 0
        for project in (CORE, CORE_TESTS):
            for element in items(project, "SdkBound"):
                include = element.get("Include").replace("\\", "/")
                with self.subTest(project=project.name, include=include):
                    if "*" in include:
                        directory = (project.parent / include.split("*")[0]).resolve()
                        self.assertTrue(directory.is_dir(), f"{directory} is not a directory")
                        self.assertTrue(any(directory.rglob("*.cs")), f"{directory} holds no source")
                    else:
                        self.assertTrue((project.parent / include).resolve().is_file())
                    checked += 1
        self.assertGreater(checked, 0, "no SdkBound entry found; the test reads the wrong place")

    def test_sources_are_included_by_exclusion(self) -> None:
        for project, folder in ((CORE, "Ayonto.Mention.Ingest"), (CORE_TESTS, "Ayonto.Mention.Ingest.Tests")):
            with self.subTest(project=project.name):
                compiles = items(project, "Compile")
                self.assertEqual(len(compiles), 1, "exactly one Compile item is expected: the glob")
                self.assertEqual(compiles[0].get("Include"), f"..\\{folder}\\**\\*.cs")
                self.assertIn("@(SdkBound)", compiles[0].get("Exclude"))


class TestFrameworkTests(unittest.TestCase):
    def test_both_test_projects_run_the_same_test_packages(self) -> None:
        portable = package_versions(CORE_TESTS)
        net48 = package_versions(NET48_TESTS)
        for package in SHARED_TEST_PACKAGES:
            with self.subTest(package=package):
                self.assertIn(package, portable)
                self.assertEqual(portable[package], net48[package])

    def test_the_portable_projects_take_no_dataverse_sdk(self) -> None:
        for project in (CORE, CORE_TESTS):
            for package in package_versions(project):
                with self.subTest(project=project.name, package=package):
                    self.assertNotRegex(package, re.compile(r"CrmSdk|Xrm|Dataverse|PowerPlatform", re.IGNORECASE))


class WorkflowTests(unittest.TestCase):
    def test_pull_requests_and_releases_run_the_portable_tests(self) -> None:
        for name in ("ci.yml", "release.yml"):
            with self.subTest(workflow=name):
                workflow = (WORKFLOWS / name).read_text(encoding="utf-8")
                code = "\n".join(line for line in workflow.splitlines() if not line.lstrip().startswith("#"))
                self.assertIn(PORTABLE_TEST_COMMAND, code)


if __name__ == "__main__":
    unittest.main()
