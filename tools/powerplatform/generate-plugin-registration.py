#!/usr/bin/env python3
"""Derives the registration of the ayonto_text plug-in from the data contract.

Which assembly, which type and which steps guard the tool table is not decided
here. `powerplatform/contract/ayonto_text.contract.json` says it under `plugin`
and `steps`, and `docs/v2-data-contract.de.md` says why. This script only turns
that into the solution source SolutionPackager reads:

    powerplatform/src/PluginAssemblies/<folder>/<assembly>.dll.data.xml   the assembly and its type
    powerplatform/src/SdkMessageProcessingSteps/{<id>}.xml                one file per step
    powerplatform/src/Other/Solution.xml                                  their root components

A step the contract marks with `packaged: false` is left out. The step a later
milestone adds stands under `additions` there; it is read through
`.github/scripts/text_contract.py`, like everywhere else.

**The assembly itself is never committed.** The solution project references the
plug-in project, the build compiles it, and the packer puts it beside the
`.data.xml` that carries the same full name. It does so under the assembly's own
file name, dots included. That is why `<FileName>` ends in
`Ayonto.Mention.Ingest.dll` and not in the name without dots an export has: with
that one the packer finds no registration for the assembly and stops.

Like the two generators beside this one, it is an exception to the rule that
solution metadata comes from an export: the plug-in has never been registered in
an environment to be exported from. Nothing here invents XML. The elements, their
order and the values that are not the contract's are the ones published solution
exports carry (`PluginAssemblies/*.data.xml` and `SdkMessageProcessingSteps/*.xml`
in microsoft/Nonprofits and microsoft/Power-CAT-Tools, looked at on 2026-12-23,
and for the asynchronous step those two and microsoft/powercat-automation-kit,
looked at on 2026-12-24):

  * `InvocationSource` is 1 for a step in stage 20 and for an asynchronous one in
    stage 40, and 0 for one in stage 10 and for the one that answers a retrieve,
    as every export looked at has it for these;
  * there is no `ImpersonatingUserIdName`: a step without it runs as the calling
    user, and every check of rights depends on that;
  * `FilteringAttributes` is empty for every synchronous step. A guard that runs
    only when certain columns change is no guard. The asynchronous step guards
    nothing: it is started by one column, and the contract names it;
  * `AsyncAutoDelete` is 1 where the contract says so. Without it every run that
    went well would leave a system job lying in the environment;
  * `IntroducedVersion` is 1.0, as in the exports.

Every identifier is pinned below. Dataverse knows a step by its identifier: a new
one with the next build would leave the old step registered beside the new one.

What only an import can show is listed in `docs/ZIELUMGEBUNG-PRUEFLISTE.md`.

The output is committed, and CI fails when it differs from what this script
writes.

    python3 tools/powerplatform/generate-plugin-registration.py
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
import traceback
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / "powerplatform" / "contract" / "ayonto_text.contract.json"
#: Puts what a later milestone adds to a list of the contract where it belongs.
CONTRACT_READER = ROOT / ".github" / "scripts" / "text_contract.py"
SRC = ROOT / "powerplatform" / "src"
ASSEMBLIES = SRC / "PluginAssemblies"
STEPS = SRC / "SdkMessageProcessingSteps"
SOLUTION = SRC / "Other" / "Solution.xml"

#: Assigned once, for this product. They are committed output, so they are pinned.
ASSEMBLY_ID = "ffb3d092-8b71-45b7-bbbe-08bccad518ab"
TYPE_ID = "0b0e66e4-2c69-42de-a124-400a87753952"
#: The friendly name of a type is an identifier too: that is what the exports have there.
TYPE_FRIENDLY_NAME = "566ba517-63e9-4e5d-a587-97ef8a41119b"
#: By the name of the step in the contract, the one that is not packaged included:
#: the day it is, it comes with the identifier it was given today.
STEP_IDS = {
    "guard": "9e2b7640-ef20-4766-acd7-81db37b2810d",
    "processing": "33747dac-bd2b-4574-98e6-21fdfd1efb2b",
    "writeProtection": "132463dd-d132-4f69-a7b3-c79989487a51",
    "deleteProtection": "2e9d5e22-54a8-4b48-bf4f-5971c4252768",
    "restoreBlock": "ac0a449b-7734-4d21-aec2-500ecb3a03d3",
    "result": "c8da6d70-de22-4a52-84cc-84c95f0c97f3",
    "delivery": "86e6ae88-218d-4936-948e-ff9ac80bd1d0",
}

#: The identifiers of the messages. They are the platform's and the same in every
#: environment; where each comes from stands beside `SDK_MESSAGE_IDS` in
#: `.github/scripts/check-release-package.py`, and a test holds the two together.
MESSAGE_IDS = {
    "Create": "9ebdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Update": "20bebb1b-ea3e-db11-86a7-000a3a5473e8",
    "Delete": "a1bdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Retrieve": "f2bdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Restore": "47d627c8-a324-400e-a59f-d25877550f06",
}
MODES = {"synchronous": "0", "asynchronous": "1"}
#: By stage and mode. A pair that is not here is one nobody has looked up.
INVOCATION_SOURCES = {
    (10, "synchronous"): "0",
    (20, "synchronous"): "1",
    (40, "synchronous"): "0",
    (40, "asynchronous"): "1",
}

#: What becomes part of a path or of a full name. Everything else is refused, not escaped.
SAFE_NAME = re.compile(r"[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*\Z")
SAFE_VERSION = re.compile(r"[0-9]+(\.[0-9]+){3}\Z")
SAFE_TOKEN = re.compile(r"[0-9a-f]{16}\Z")
SAFE_WORD = re.compile(r"[A-Za-z][A-Za-z0-9]*\Z")
SAFE_TABLE = re.compile(r"[a-z][a-z0-9_]*\Z")

XSI = ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'

ASSEMBLY_TEMPLATE = """<?xml version="1.0" encoding="utf-8"?>
<PluginAssembly FullName={full_name} PluginAssemblyId="{assembly_id}" CustomizationLevel="1"{xsi}>
  <IsolationMode>2</IsolationMode>
  <SourceType>0</SourceType>
  <IntroducedVersion>1.0</IntroducedVersion>
  <FileName>/PluginAssemblies/{folder}/{file}</FileName>
  <PluginTypes>
    <PluginType AssemblyQualifiedName={qualified_name} PluginTypeId="{type_id}" Name={type_name}>
      <FriendlyName>{friendly_name}</FriendlyName>
    </PluginType>
  </PluginTypes>
</PluginAssembly>
"""

STEP_TEMPLATE = """<?xml version="1.0" encoding="utf-8"?>
<SdkMessageProcessingStep Name={name} SdkMessageProcessingStepId="{{{step_id}}}"{xsi}>
  <SdkMessageId>{message_id}</SdkMessageId>
  <PluginTypeName>{qualified_name}</PluginTypeName>
  <PluginTypeId>{type_id}</PluginTypeId>
  <PrimaryEntity>{table}</PrimaryEntity>
  <AsyncAutoDelete>{async_auto_delete}</AsyncAutoDelete>
  <FilteringAttributes>{filter}</FilteringAttributes>
  <InvocationSource>{invocation_source}</InvocationSource>
  <Mode>{mode}</Mode>
  <Rank>1</Rank>
  <EventHandlerTypeCode>4602</EventHandlerTypeCode>
  <Stage>{stage}</Stage>
  <IsCustomizable>1</IsCustomizable>
  <IsHidden>0</IsHidden>
  <SupportedDeployment>0</SupportedDeployment>
  <IntroducedVersion>1.0</IntroducedVersion>
  <SdkMessageProcessingStepImages />
</SdkMessageProcessingStep>
"""

#: The block this script owns in Solution.xml: from its first comment line to its last component.
COMPONENTS_NOTE = """      <!-- type 91 = plug-in assembly, type 92 = step. The registration of the plug-in that
           guards ayonto_text; its files are under src/PluginAssemblies and
           src/SdkMessageProcessingSteps. They and these lines are written by
           tools/powerplatform/generate-plugin-registration.py from the data contract. -->
"""
COMPONENTS = re.compile(
    r"(?:[ \t]*<!-- type 91 = plug-in assembly.*?-->\n)?(?:[ \t]*<RootComponent type=\"9[12]\"[^>]*/>\n)+", re.S
)
END_OF_COMPONENTS = "    </RootComponents>\n"


def refuse(message: str) -> None:
    raise SystemExit(message)


def named(value: object, shape: re.Pattern, what: str) -> str:
    if not isinstance(value, str) or not shape.match(value):
        refuse(f"{what} is {value!r}, which this script writes into no path and no name")
    return value


def packaged_steps(contract: dict) -> list[dict]:
    """The steps that go into the package, in the order of the contract."""
    steps = []
    for step in contract["steps"]:
        packaged = step.get("packaged", True)
        if not isinstance(packaged, bool):
            refuse(f"the step {step['name']!r} is packaged {packaged!r}, expected true or false")
        if packaged:
            steps.append(step)
    if not steps:
        refuse("the contract packages no step, and an assembly without one guards nothing")
    return steps


def assembly_xml(plugin: dict) -> tuple[Path, str, str]:
    """Where the registration of the assembly goes, what it says, and the full name of the assembly."""
    assembly = named(plugin["assembly"], SAFE_NAME, "the plug-in assembly")
    type_name = named(plugin["type"], SAFE_NAME, "the plug-in type")
    version = named(plugin["version"], SAFE_VERSION, "the version of the assembly")
    token = named(plugin["publicKeyToken"], SAFE_TOKEN, "the public key token of the assembly")
    full_name = f"{assembly}, Version={version}, Culture=neutral, PublicKeyToken={token}"
    folder = f"{assembly.replace('.', '')}-{ASSEMBLY_ID.upper()}"
    file = f"{assembly}.dll"
    body = ASSEMBLY_TEMPLATE.format(
        full_name=quoteattr(full_name),
        assembly_id=ASSEMBLY_ID,
        xsi=XSI,
        folder=folder,
        file=file,
        qualified_name=quoteattr(f"{type_name}, {full_name}"),
        type_id=TYPE_ID,
        type_name=quoteattr(type_name),
        friendly_name=TYPE_FRIENDLY_NAME,
    )
    return ASSEMBLIES / folder / f"{file}.data.xml", body, full_name


def of_the_asynchronous_step(step: dict, columns: set[str]) -> tuple[str, str]:
    """Which columns start the step, and whether its system job goes when it went well.

    Both belong to an asynchronous step alone. A synchronous one guards the
    table, and a guard that looks away for some columns is refused here, however
    the contract came to ask for it.
    """
    filtered, deleted = step.get("filter", []), step.get("asyncAutoDelete", False)
    if not isinstance(filtered, list) or not isinstance(deleted, bool):
        refuse(f"the step {step['name']!r} has the filter {filtered!r} and asyncAutoDelete {deleted!r}, expected a list and true or false")
    if step["mode"] != "asynchronous" and (filtered or deleted):
        refuse(f"the step {step['name']!r} is {step['mode']} and has a filter or asyncAutoDelete. Only an asynchronous step guards nothing")
    unknown = [column for column in filtered if column not in columns]
    if unknown or len(set(filtered)) != len(filtered):
        refuse(f"the step {step['name']!r} is started by {filtered!r}, and the table has each of its columns once: {unknown!r} is none")
    return ",".join(filtered), "1" if deleted else "0"


def step_xml(step: dict, type_name: str, full_name: str, columns: set[str]) -> tuple[Path, str]:
    name = named(step["name"], SAFE_WORD, "the name of a step")
    for value, known, what in (
        (name, STEP_IDS, "identifier"),
        (step["message"], MESSAGE_IDS, "identifier of its message"),
        (step["mode"], MODES, "mode"),
        ((step["stage"], step["mode"]), INVOCATION_SOURCES, "invocation source for its stage and mode"),
    ):
        if value not in known:
            refuse(f"the step {name!r} has no {what} here: {value!r}. It is looked up and pinned, never guessed")
    filtered, async_auto_delete = of_the_asynchronous_step(step, columns)
    body = STEP_TEMPLATE.format(
        name=quoteattr(f"Ayonto Mention: {name}"),
        step_id=STEP_IDS[name],
        xsi=XSI,
        message_id=MESSAGE_IDS[step["message"]],
        qualified_name=escape(f"{type_name}, {full_name}"),
        type_id=TYPE_ID,
        table=named(step["table"], SAFE_TABLE, f"the table of the step {name!r}"),
        async_auto_delete=async_auto_delete,
        filter=filtered,
        invocation_source=INVOCATION_SOURCES[step["stage"], step["mode"]],
        mode=MODES[step["mode"]],
        stage=step["stage"],
    )
    return STEPS / f"{{{STEP_IDS[name]}}}.xml", body


def with_components(solution: str, full_name: str, steps: list[dict]) -> str:
    """Solution.xml with the root components of the plug-in, and every other line as it was."""
    block = COMPONENTS_NOTE + f'      <RootComponent type="91" id="{{{ASSEMBLY_ID}}}" schemaName={quoteattr(full_name)} behavior="0" />\n'
    block += "".join(f'      <RootComponent type="92" id="{{{STEP_IDS[step["name"]]}}}" behavior="0" />\n' for step in steps)
    without = COMPONENTS.sub("", solution)
    if without.count(END_OF_COMPONENTS) != 1 or re.search(r'type="9[12]"', without):
        refuse(f"{SOLUTION.name} does not list its root components the way this script reads them: one per line, and one list")
    return without.replace(END_OF_COMPONENTS, block + END_OF_COMPONENTS)


def leftovers(folder: Path, written: list[Path]) -> list[str]:
    """What lies in a folder of this script and is not written by it. It deletes nothing: it says so."""
    if not folder.is_dir():
        return []
    return sorted(
        str(path.relative_to(ROOT))
        for path in folder.rglob("*")
        if path.is_file() and path.name != ".DS_Store" and path not in written
    )


def with_additions(contract: dict) -> dict:
    """The contract with what the later milestones add to its lists."""
    specification = importlib.util.spec_from_file_location("text_contract", CONTRACT_READER)
    if specification is None or specification.loader is None:
        raise SystemExit(f"the reader of the contract, {CONTRACT_READER.name}, cannot be loaded")
    reader = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(reader)
    return reader.as_of(contract)


def main() -> int:
    try:
        return generate()
    except KeyError as error:
        raise SystemExit(
            f"the data contract {CONTRACT.name} has no entry {error} where this derivation reads one"
        ) from None


def generate() -> int:
    try:
        contract = json.loads(CONTRACT.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise SystemExit(f"the data contract {CONTRACT.name} cannot be read: {error}") from None
    if not isinstance(contract, dict):
        raise SystemExit(f"the data contract {CONTRACT.name} is not a JSON object")
    contract = with_additions(contract)

    # Everything is worked out before anything is written.
    steps = packaged_steps(contract)
    target, body, full_name = assembly_xml(contract["plugin"])
    files = {target: body}
    columns = {column["schemaName"].lower() for column in contract["columns"]}
    for step in steps:
        path, body = step_xml(step, contract["plugin"]["type"], full_name, columns)
        if path in files:
            refuse(f"the contract names the step {step['name']!r} twice")
        files[path] = body
    solution = with_components(SOLUTION.read_text(encoding="utf-8"), full_name, steps)
    stray = leftovers(ASSEMBLIES, list(files)) + leftovers(STEPS, list(files))
    if stray:
        refuse(f"{stray} is not written by this script and would be packed. Delete it, or say in the contract what it is")

    for path, body in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body, encoding="utf-8")
        print(f"wrote {path.relative_to(ROOT)}")
    SOLUTION.write_text(solution, encoding="utf-8")
    print(f"wrote {SOLUTION.relative_to(ROOT)}")
    print(f"  {full_name}")
    held_back = [step["name"] for step in contract["steps"] if step not in steps]
    print(f"  {len(steps)} step(s): {', '.join(step['name'] for step in steps)}; not packaged: {', '.join(held_back) or 'none'}")
    return 0


def command_line(text: object) -> str:
    """One line that is a command to the runner of a workflow, with its percent signs written out."""
    return " ".join(str(text).split()).replace("%", "%25")


def unforeseen(error: BaseException) -> str:
    """One line for whatever nothing above expected."""
    frames = traceback.extract_tb(error.__traceback__)
    where = f"{Path(frames[-1].filename).name}:{frames[-1].lineno}" if frames else "an unknown place"
    return command_line(
        f"::error::generate-plugin-registration: stopped on something it did not foresee, {type(error).__name__}: {error} "
        f"(raised at {where}). Whatever it had written by then is not to be trusted. That is a defect of this script"
    )


def run() -> int:
    """`main`, with everything that stops it said in one line and exit 1."""
    try:
        return main()
    except SystemExit as stop:
        if not isinstance(stop.code, str):
            raise
        print(command_line(f"::error::generate-plugin-registration: {stop.code}"), file=sys.stderr)
    except (OSError, UnicodeDecodeError) as error:
        print(
            command_line(f"::error::generate-plugin-registration: a file it reads or writes cannot be used: {error}"),
            file=sys.stderr,
        )
    except Exception as error:  # noqa: BLE001 - nothing gets past as a stack trace
        print(unforeseen(error), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(run())
