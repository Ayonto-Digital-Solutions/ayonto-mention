#!/usr/bin/env python3
"""What the package checker does about plug-in content, in both of its states.

The plug-in assembly is the one component in this package whose expectation is a
gate rather than a verdict: the ingest is written and tested, and a solution can
only carry an assembly alongside the registration configuration a real environment
produces. So the checker has to be right twice — while the gate is closed and after
it is opened — and only one of those states can be exercised against a real package.

These tests call `check_plugin` directly with the smallest inputs it reads. The rest
of the checker is exercised against the actual built packages, in the release
workflow, where the artifact itself is the fixture.

The tool table and its two roles are the exception to that last sentence. What the
checker says about them decides who may read what, and a built package can only
ever show the shape that passes. So the shapes that must not pass are built here,
from the checker's own statement with one thing changed.

The plug-in that guards the tool table is the second exception. Whether a package
carries it is read from the package, and what is read decides whether the roles
may be released. So packages with it, without it and with half of it are built
here, in the shape solution exports have. And `main()` is run on whole packages
as a workflow runs it, because a rule that is right and not wired up refuses
nothing.
"""

from __future__ import annotations

import contextlib
import copy
import importlib.util
import inspect
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from test_dotnet_assembly import KEY_PAIR, assembly_bytes, public_key
from text_contract import as_of

CHECKER = Path(__file__).resolve().parent / "check-release-package.py"
#: How long a process started by a test may take, in seconds. Far more than it
#: needs on a busy machine: this is here so that a process that hangs ends the
#: test instead of the run, not to measure anything.
PATIENCE = 120


def load_checker():
    """Imports a module whose file name is not an identifier."""
    specification = importlib.util.spec_from_file_location("check_release_package", CHECKER)
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


checker = load_checker()


def load_by_path(name: str, path: Path):
    specification = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


def load_source_checker():
    return load_by_path("check_solution_source", CHECKER.parent / "check-solution-source.py")


def load_generator():
    return load_by_path(
        "generate_text_entity", CHECKER.parents[2] / "tools" / "powerplatform" / "generate-text-entity.py"
    )

ASSEMBLY = "Ayonto.Mention.Ingest"
PLUGIN_TYPE = "Ayonto.Mention.Ingest.MentionIngestPlugin"
ASSEMBLY_PATH = f"PluginAssemblies/{ASSEMBLY}-A1B2C3D4/{ASSEMBLY}.dll"
DATA_PATH = f"PluginAssemblies/{ASSEMBLY}-A1B2C3D4/{ASSEMBLY}.dll.data.xml"

CLIENT_FILES = [
    "[Content_Types].xml",
    "solution.xml",
    "customizations.xml",
    "Controls/ayonto_Ayonto.AyontoMentionControl/bundle.js",
]


def solution_xml(*root_components: tuple[str, str]) -> bytes:
    declared = "".join(
        f'<RootComponent type="{kind}" schemaName="{name}" behavior="0" />'
        for kind, name in root_components
    )
    return (
        "<ImportExportXml><SolutionManifest><UniqueName>AyontoMention</UniqueName>"
        f"<RootComponents>{declared}</RootComponents>"
        "</SolutionManifest></ImportExportXml>"
    ).encode("utf-8")


def customizations_xml(
    assemblies: list[str] | None = None,
    types: list[str] | None = None,
    steps: list[str] | None = None,
) -> bytes:
    declared = ""
    for assembly in assemblies or []:
        declared_types = "".join(
            f"<PluginType><TypeName>{name}</TypeName></PluginType>" for name in types or []
        )
        declared_steps = "".join(
            f"<SdkMessageProcessingStep><Name>{name}</Name></SdkMessageProcessingStep>"
            for name in steps or []
        )
        declared += (
            f"<PluginAssembly><Name>{assembly}</Name>"
            f"<PluginTypes>{declared_types}</PluginTypes>"
            f"<SdkMessageProcessingSteps>{declared_steps}</SdkMessageProcessingSteps>"
            "</PluginAssembly>"
        )

    return (
        f"<ImportExportXml><SolutionPluginAssemblies>{declared}</SolutionPluginAssemblies>"
        "</ImportExportXml>"
    ).encode("utf-8")


#: The plug-in root components a package carrying the ingest would declare.
PLUGIN_ROOTS = (("91", ASSEMBLY), ("90", PLUGIN_TYPE))


class GateClosed(unittest.TestCase):
    """What the released package is today: the component, the tables, no assembly."""

    def test_a_package_without_plug_in_content_is_accepted(self):
        paths, components = checker.check_plugin(
            CLIENT_FILES, solution_xml(("1", "ayonto_mentionevent")), customizations_xml(),
            required=False,
        )

        self.assertEqual(frozenset(), paths)
        self.assertEqual(frozenset(), components)

    def test_an_assembly_file_is_refused_and_the_refusal_names_the_gate(self):
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_plugin(
                CLIENT_FILES + [ASSEMBLY_PATH, DATA_PATH],
                solution_xml(),
                customizations_xml(),
                required=False,
            )

        self.assertIn("PLUGIN_ASSEMBLY_REQUIRED", str(refused.exception))

    #: The words of the closed gate. A refusal for any other reason does not have them.
    GATE = "PLUGIN_ASSEMBLY_REQUIRED is still False"

    def test_a_declared_assembly_is_refused_even_with_no_file(self):
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_plugin(
                CLIENT_FILES, solution_xml(), customizations_xml([ASSEMBLY]), required=False
            )

        self.assertIn(self.GATE, str(refused.exception))

    def test_a_plug_in_root_component_is_refused_even_with_no_file(self):
        # Two roots the plug-in of the tool table does not account for: a
        # plug-in type, and an assembly under another name. Nothing else in the
        # package is a plug-in's, so only the gate can refuse them.
        for root in (("90", PLUGIN_TYPE), ("91", "Somebody.Else, Version=1.0.0.0, Culture=neutral, PublicKeyToken=0123456789abcdef")):
            with self.subTest(root):
                with self.assertRaises(checker.PackageError) as refused:
                    checker.check_plugin(CLIENT_FILES, solution_xml(root), customizations_xml(), required=False)

                self.assertIn(self.GATE, str(refused.exception))

    def test_the_root_of_the_shared_assembly_alone_is_half_a_guard(self):
        # The assembly the data contract names, declared and not packaged. That
        # is not the gate's to judge: it is the plug-in of the tool table, begun
        # and not finished, and the reader of the guard says so.
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_plugin(CLIENT_FILES, solution_xml(*PLUGIN_ROOTS), customizations_xml(), required=False)

        self.assertIn("not as the data contract states it", str(refused.exception))
        self.assertNotIn(self.GATE, str(refused.exception))

    def test_the_gate_is_closed_in_the_committed_checker(self):
        # The flag is the whole statement, so the test says it out loud: this
        # release does not package the ingest, and flipping it is a deliberate
        # change that arrives with the registration configuration.
        self.assertFalse(checker.PLUGIN_ASSEMBLY_REQUIRED)


class GateOpen(unittest.TestCase):
    """What the checker will insist on once an assembly may legitimately be packed.

    Written for an assembly that is the ingest's alone. The plug-in of the tool
    table has since moved into the same assembly, and these packages carry
    nothing of it. That is said to the checker here and not read from the
    packages: the reader of that plug-in goes by the assembly's name, which is
    now the ingest's too. What an open gate does with a package that carries the
    guard is in `TheGuardIsReadFromThePackage`.
    """

    NOTHING_OF_THE_TOOL_TABLE = checker.TextPlugin(frozenset(), frozenset(), ("not looked for",))

    def accept(self, names, solution, customizations):
        return checker.check_plugin(
            names, solution, customizations, required=True, text=self.NOTHING_OF_THE_TOOL_TABLE
        )

    def test_this_product_s_assembly_and_type_are_accepted_and_accounted_for(self):
        paths, components = self.accept(
            CLIENT_FILES + [ASSEMBLY_PATH, DATA_PATH],
            solution_xml(("1", "ayonto_mentionevent"), *PLUGIN_ROOTS),
            customizations_xml([ASSEMBLY], [PLUGIN_TYPE]),
        )

        self.assertEqual({ASSEMBLY_PATH, DATA_PATH}, set(paths))
        self.assertEqual({("91", ASSEMBLY), ("90", PLUGIN_TYPE)}, set(components))

    def test_a_missing_assembly_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.accept(CLIENT_FILES, solution_xml(*PLUGIN_ROOTS), customizations_xml([ASSEMBLY]))

        self.assertIn("no plug-in assembly", str(refused.exception))

    def test_somebody_else_s_assembly_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.accept(
                CLIENT_FILES + [ASSEMBLY_PATH, "PluginAssemblies/Other-1/Other.dll"],
                solution_xml(*PLUGIN_ROOTS),
                customizations_xml([ASSEMBLY], [PLUGIN_TYPE]),
            )

        self.assertIn("Other.dll", str(refused.exception))

    def test_an_assembly_nobody_declared_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.accept(
                CLIENT_FILES + [ASSEMBLY_PATH],
                solution_xml(*PLUGIN_ROOTS),
                customizations_xml(),
            )

        self.assertIn("customizations.xml declares the plug-in assemblies [], expected exactly", str(refused.exception))

    def test_a_plug_in_type_nobody_named_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.accept(
                CLIENT_FILES + [ASSEMBLY_PATH],
                solution_xml(*PLUGIN_ROOTS),
                customizations_xml([ASSEMBLY], [PLUGIN_TYPE, "Ayonto.Mention.Ingest.Something"]),
            )

        self.assertIn("plug-in types", str(refused.exception))

    def test_a_step_belongs_to_the_host_solution_and_is_refused_here(self):
        # A step names the host table it is registered against. A reusable base
        # solution carrying a customer's table name is the one thing this package
        # must never do.
        with self.assertRaises(checker.PackageError) as refused:
            self.accept(
                CLIENT_FILES + [ASSEMBLY_PATH],
                solution_xml(*PLUGIN_ROOTS),
                customizations_xml([ASSEMBLY], [PLUGIN_TYPE], ["ingest on a host table"]),
            )

        self.assertIn("host solution", str(refused.exception))

    def test_an_undeclared_root_component_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.accept(
                CLIENT_FILES + [ASSEMBLY_PATH],
                solution_xml(("91", ASSEMBLY)),
                customizations_xml([ASSEMBLY], [PLUGIN_TYPE]),
            )

        self.assertIn("root components are wrong", str(refused.exception))


CONTRACT = json.loads(
    (
        Path(__file__).resolve().parents[2] / "powerplatform" / "contract" / "ayonto_text.contract.json"
    ).read_text(encoding="utf-8")
)

USER_ROLE = "bb22315f-fe5a-4ee5-90f6-d91aeea0f538"
ADMIN_ROLE = "64eda698-44d8-4824-a3c6-385537511d81"

#: The relationships a package carries besides the tool table's: the six of the
#: user-owned legacy table and the platform's three for the event ledger.
OTHER_RELATIONSHIPS = [
    ("business_unit_ayonto_mention", "ayonto_Mention", "BusinessUnit"),
    ("lk_ayonto_mention_createdby", "ayonto_Mention", "SystemUser"),
    ("lk_ayonto_mention_modifiedby", "ayonto_Mention", "SystemUser"),
    ("owner_ayonto_mention", "ayonto_Mention", "Owner"),
    ("team_ayonto_mention", "ayonto_Mention", "Team"),
    ("user_ayonto_mention", "ayonto_Mention", "SystemUser"),
    ("lk_ayonto_mentionevent_createdby", "ayonto_MentionEvent", "SystemUser"),
    ("lk_ayonto_mentionevent_modifiedby", "ayonto_MentionEvent", "SystemUser"),
    ("organization_ayonto_mentionevent", "ayonto_MentionEvent", "Organization"),
]

TEXT_RELATIONSHIPS = [
    ("business_unit_ayonto_text", "ayonto_Text", "BusinessUnit"),
    ("lk_ayonto_text_createdby", "ayonto_Text", "SystemUser"),
    ("lk_ayonto_text_modifiedby", "ayonto_Text", "SystemUser"),
    ("owner_ayonto_text", "ayonto_Text", "Owner"),
    ("team_ayonto_text", "ayonto_Text", "Team"),
    ("user_ayonto_text", "ayonto_Text", "SystemUser"),
]


def stated_roles() -> list[dict]:
    """The roles as the checker states them, free to be changed by a test."""
    return [
        {"id": role.id, "name": role.name, "privileges": dict(role.privileges)}
        for role in checker.EXPECTED_ROLES
    ]


def roles_xml(roles: list[dict]) -> str:
    """The packaged roles. A test may leave a level out, or put XML in three places.

    `level` None writes a privilege without one. `attributes` goes into the
    role's start tag, `inside` next to the privileges and `after` behind them.
    """
    declared = ""
    for role in roles:
        privileges = "".join(
            f'<RolePrivilege name="{name}" />'
            if level is None
            else f'<RolePrivilege name="{name}" level="{level}" />'
            for name, level in role["privileges"].items()
        )
        declared += (
            f'<Role id="{{{role["id"]}}}" name="{role["name"]}" '
            f'isinherited="{role.get("isinherited", "1")}"{role.get("attributes", "")}>'
            "<IsCustomizable>1</IsCustomizable>"
            f'<RolePrivileges>{privileges}{role.get("inside", "")}</RolePrivileges>'
            f'{role.get("after", "")}</Role>'
        )
    return f"<Roles>{declared}</Roles>"


#: The columns Dataverse gives a user-owned table, with the types the export has.
SYSTEM_COLUMNS = [
    ("CreatedBy", "lookup"),
    ("CreatedOn", "datetime"),
    ("CreatedOnBehalfBy", "lookup"),
    ("ImportSequenceNumber", "int"),
    ("ModifiedBy", "lookup"),
    ("ModifiedOn", "datetime"),
    ("ModifiedOnBehalfBy", "lookup"),
    ("OverriddenCreatedOn", "datetime"),
    ("OwnerId", "owner"),
    ("OwningBusinessUnit", "lookup"),
    ("OwningTeam", "lookup"),
    ("OwningUser", "lookup"),
    ("statecode", "state"),
    ("statuscode", "status"),
    ("TimeZoneRuleVersionNumber", "int"),
    ("UTCConversionTimeZoneCode", "int"),
]

#: What every relationship of the export says about cascading. A business unit
#: and the organization differ in two of them; see `relationship_xml`.
NO_CASCADE = {
    "CascadeAssign": "NoCascade",
    "CascadeDelete": "NoCascade",
    "CascadeArchive": "NoCascade",
    "CascadeReparent": "NoCascade",
    "CascadeShare": "NoCascade",
    "CascadeUnshare": "NoCascade",
}


def pointing_column(name: str) -> str:
    """The column an ownership relationship of that name points through."""
    for mark, column in (
        ("business_unit_", "OwningBusinessUnit"),
        ("_createdby", "CreatedBy"),
        ("_modifiedby", "ModifiedBy"),
        ("owner_", "OwnerId"),
        ("team_", "OwningTeam"),
        ("user_", "OwningUser"),
        ("organization_", "OrganizationId"),
    ):
        if name.startswith(mark) or name.endswith(mark):
            return column
    return "ayonto_Other"


def relationship_xml(name: str, referencing: str, referenced: str, column=None, cascades=None) -> str:
    """One packaged relationship. `column` and `cascades` default to the export's."""
    said = dict(NO_CASCADE)
    if referenced in ("BusinessUnit", "Organization"):
        said.update(CascadeDelete="Restrict", CascadeArchive="Restrict")
    said.update(cascades or {})
    lines = "".join(f"<{tag}>{value}</{tag}>" for tag, value in said.items() if value is not None)
    return (
        f'<EntityRelationship Name="{name}"><ReferencingEntityName>{referencing}'
        f"</ReferencingEntityName><ReferencedEntityName>{referenced}</ReferencedEntityName>"
        f"{lines}<ReferencingAttributeName>{column or pointing_column(name)}"
        "</ReferencingAttributeName></EntityRelationship>"
    )


def flag(tag: str, value: str | None) -> str:
    """One switch of a table or a column; None leaves it unsaid."""
    return "" if value is None else f"<{tag}>{value}</{tag}>"


def table_xml(
    table,
    *,
    # None leaves the element out, for every switch that takes one.
    ownership: str | None = "",
    columns: set[str] | None = None,
    table_audit: str | None = "0",
    retrieve_audit: str | None = "0",
    retrieve_multiple_audit: str | None = "0",
    # Column name to what its audit flag says; None leaves the flag out. Works
    # for the product's columns, the primary key and the platform's columns.
    column_audit: dict[str, str | None] | None = None,
    system_columns: list[tuple[str, str]] | None = None,
    # A further column that is a lookup, and one of the stated columns as one.
    lookup: str | None = None,
    lookup_column: str | None = None,
    extra_attributes: str = "",
    keys: dict | None = None,
    views: list[str] | None = None,
    # Switch to what the table says about it; None leaves the switch out. What
    # is not named here is said as the checker states it.
    switches: dict[str, str | None] | None = None,
    # Column name to what the column says; None leaves the flag out.
    secured: dict[str, str | None] | None = None,
    searchable: dict[str, str | None] | None = None,
    # The product's date columns, each with its Behavior and whether that may
    # be changed. One by default, so that the passing shape has one.
    dates: dict[str, tuple[str | None, str | None]] | None = None,
    # What the view shows and what its query fetches, where that is stated.
    view_cells: list[str] | None = None,
    view_fetch: str | None = None,
) -> str:
    """The smallest packaged table the checker reads, built from its statement."""
    said = column_audit or {}
    names = sorted(columns if columns is not None else table.columns)
    if dates is None:
        dates = {"ayonto_ExpiresOn": ("1", "0")} if "ayonto_ExpiresOn" in names else {}

    def said_of_the_column(name: str) -> str:
        found = "1" if name in (table.searchable or ()) else "0"
        return flag("IsSecured", (secured or {}).get(name, "0")) + flag(
            "IsSearchable", (searchable or {}).get(name, found)
        )

    attributes = ""
    for name in names:
        primary = name.lower() == f"{table.logical}id"
        kind = (
            "primarykey"
            if primary
            else "lookup"
            if name == lookup_column
            else "datetime"
            if name in dates
            else "nvarchar"
        )
        behaviour = ""
        if name in dates:
            behaviour = flag("Behavior", dates[name][0]) + flag("CanChangeDateTimeBehavior", dates[name][1])
        attributes += (
            f'<attribute PhysicalName="{name}">'
            f"<Type>{kind}</Type>"
            f'<IsCustomField>{"0" if primary else "1"}</IsCustomField>'
            f'{flag("IsAuditEnabled", said.get(name, "0"))}'
            f"{said_of_the_column(name)}{behaviour}"
            "</attribute>"
        )
    if lookup:
        attributes += (
            f'<attribute PhysicalName="{lookup}"><Type>lookup</Type>'
            "<IsCustomField>1</IsCustomField><IsAuditEnabled>0</IsAuditEnabled>"
            f"{said_of_the_column(lookup)}</attribute>"
        )
    # The platform's columns, for every table whose statement lists them.
    platform = system_columns
    if platform is None:
        platform = SYSTEM_COLUMNS if table.system_columns is not None else []
    for name, kind in platform:
        attributes += (
            f'<attribute PhysicalName="{name}"><Type>{kind}</Type><IsCustomField>0</IsCustomField>'
            f'{flag("IsAuditEnabled", said.get(name, "0"))}{said_of_the_column(name)}</attribute>'
        )
    attributes += extra_attributes
    declared_keys = "".join(
        f"<EntityKey><LogicalName>{name}</LogicalName><EntityKeyAttributes>"
        + "".join(f"<AttributeName>{column}</AttributeName>" for column in covered)
        + "</EntityKeyAttributes></EntityKey>"
        for name, covered in (keys if keys is not None else table.alternate_keys).items()
    )
    shown = views if views is not None else sorted(table.views or {"Active"})
    # A view's query has <attribute> elements of its own. They are no columns,
    # and a checker that took them for columns would call them audited.
    stated = list(table.view_columns or ())
    cells = "".join(f'<cell name="{name}" width="100" />' for name in (view_cells if view_cells is not None else stated))
    fetched = view_fetch
    if fetched is None:
        fetched = "".join(
            f'<attribute name="{name}" />' for name in ([f"{table.logical}id", *stated] if stated else ["createdon"])
        )
    saved = "".join(
        f'<savedquery><layoutxml><grid name="resultset"><row name="result" id="{table.logical}id">{cells}</row>'
        f'</grid></layoutxml><LocalizedNames><LocalizedName description="{view}" languagecode="1033" />'
        f'</LocalizedNames><fetchxml><fetch><entity name="{table.logical}">{fetched}'
        '<order attribute="createdon" descending="true" /></entity></fetch></fetchxml></savedquery>'
        for view in shown
    )
    owned = table.ownership_mask if ownership == "" else ownership
    stated_switches = {**table.switches, **(switches or {})}
    return (
        f"<Entity><Name>{table.schema}</Name><EntityInfo><entity Name=\"{table.schema}\">"
        f"<attributes>{attributes}</attributes><EntityKeys>{declared_keys}</EntityKeys>"
        f"<EntitySetName>{table.entity_set}</EntitySetName>"
        f'{flag("IsAuditEnabled", table_audit)}'
        f'{flag("IsRetrieveAuditEnabled", retrieve_audit)}'
        f'{flag("IsRetrieveMultipleAuditEnabled", retrieve_multiple_audit)}'
        f'{flag("OwnershipTypeMask", owned)}'
        f'{"".join(flag(switch, value) for switch, value in stated_switches.items())}'
        f"</entity></EntityInfo><SavedQueries><savedqueries>{saved}</savedqueries></SavedQueries>"
        "</Entity>"
    )


def web_resource_xml(resource, instead: dict[str, str] | None = None) -> str:
    """One entry of a web resource. `instead` puts another value into an element, or none for None."""
    values = {
        "WebResourceId": f"{{{resource.id}}}",
        "Name": resource.name,
        "DisplayName": "a name nobody reads",
        "WebResourceType": resource.type,
        **checker.WEB_RESOURCE_VALUES,
        "FileName": f"/{resource.path}",
        **(instead or {}),
    }
    inner = "".join(f"<{name}>{value}</{name}>" for name, value in values.items() if value is not None)
    return f"<WebResource>{inner}</WebResource>"


def stated_web_resources() -> str:
    return "".join(web_resource_xml(resource) for resource in checker.EXPECTED_WEB_RESOURCES)


def package_xml(
    *,
    text: str | None = None,
    with_text: bool = True,
    # A relationship is (name, table it is declared on, table it points at),
    # optionally followed by the column it points through and by cascade values
    # that differ from the export's.
    other_relationships: list[tuple] | None = None,
    text_relationships: list[tuple] | None = None,
    roles: list[dict] | None = None,
    further_tables: str = "",
    # Plug-in assemblies and steps, as XML, where the package carries any.
    assemblies: str = "",
    steps: str = "",
    # The entries of the web resources, as XML; by default the ones stated.
    web_resources: str | None = None,
) -> bytes:
    """A customizations.xml as the packer writes it, reduced to what is read."""
    tables = table_xml(checker.LEGACY_TABLE) + table_xml(checker.LEDGER_TABLE)
    if with_text:
        tables += text if text is not None else table_xml(checker.TEXT_TABLE)
    tables += further_tables
    relationships = (
        other_relationships if other_relationships is not None else OTHER_RELATIONSHIPS
    ) + (text_relationships if text_relationships is not None else TEXT_RELATIONSHIPS)
    declared = "".join(relationship_xml(*relationship) for relationship in relationships)
    return (
        f"<ImportExportXml><Entities>{tables}</Entities>"
        f"{roles_xml(roles if roles is not None else stated_roles())}"
        "<Workflows /><Templates /><EntityMaps /><EntityDataProviders />"
        f"<EntityRelationships>{declared}</EntityRelationships>"
        "<CustomControls><CustomControl><Name>ayonto_Ayonto.AyontoMentionControl</Name>"
        f"</CustomControl></CustomControls><SolutionPluginAssemblies>{assemblies}</SolutionPluginAssemblies>"
        f"<SdkMessageProcessingSteps>{steps}</SdkMessageProcessingSteps>"
        f"<WebResources>{stated_web_resources() if web_resources is None else web_resources}</WebResources>"
        "</ImportExportXml>"
    ).encode("utf-8")


def manifest_xml(
    role_components: list[str] | None = None,
    tables: list[str] | None = None,
    *,
    managed: bool = True,
    further: str = "",
    web_resources: list[str] | None = None,
) -> bytes:
    """A solution.xml with the identity this product has and the given components."""
    declared = "".join(
        f'<RootComponent type="1" schemaName="{logical}" behavior="0" />'
        for logical in (
            tables if tables is not None else ["ayonto_mention", "ayonto_mentionevent", "ayonto_text"]
        )
    )
    declared += "".join(
        f'<RootComponent type="20" id="{{{identifier}}}" behavior="0" />'
        for identifier in (role_components if role_components is not None else [USER_ROLE, ADMIN_ROLE])
    )
    declared += '<RootComponent type="66" schemaName="ayonto_Ayonto.AyontoMentionControl" behavior="0" />'
    declared += "".join(
        f'<RootComponent type="61" schemaName="{name}" behavior="0" />'
        for name in (
            [resource.name for resource in checker.EXPECTED_WEB_RESOURCES] if web_resources is None else web_resources
        )
    )
    declared += further
    return (
        "<ImportExportXml><SolutionManifest><UniqueName>AyontoMention</UniqueName>"
        f"<Version>1.2.3.4</Version><Managed>{1 if managed else 0}</Managed><Publisher><UniqueName>Ayonto</UniqueName>"
        "<CustomizationPrefix>ayonto</CustomizationPrefix>"
        "<CustomizationOptionValuePrefix>14144</CustomizationOptionValuePrefix></Publisher>"
        f"<RootComponents>{declared}</RootComponents></SolutionManifest></ImportExportXml>"
    ).encode("utf-8")


class TheStatementsAgree(unittest.TestCase):
    """The checker states the tool table and its roles; the contract decides them."""

    def test_the_stated_columns_are_the_columns_of_the_contract(self):
        self.assertEqual(
            {column["schemaName"] for column in CONTRACT["columns"]}, set(checker.TEXT_TABLE.columns)
        )

    def test_the_stated_names_are_the_names_of_the_contract(self):
        table = CONTRACT["table"]
        self.assertEqual(table["schemaName"], checker.TEXT_TABLE.schema)
        self.assertEqual(table["logicalName"], checker.TEXT_TABLE.logical)
        self.assertEqual(table["entitySetName"], checker.TEXT_TABLE.entity_set)
        self.assertEqual(table["ownership"], checker.TEXT_TABLE.ownership)
        self.assertFalse(table["auditEnabled"])
        self.assertTrue(checker.TEXT_TABLE.never_audited)

    def test_the_stated_key_is_the_key_of_the_contract(self):
        asked = {key["logicalName"]: tuple(key["columns"]) for key in CONTRACT["keys"]}
        self.assertEqual(asked, checker.TEXT_TABLE.alternate_keys)

    def test_the_stated_roles_are_the_roles_of_the_contract(self):
        asked = {
            (role["id"], role["name"]): {
                f"prv{grant['privilege']}{CONTRACT['table']['schemaName']}": grant["depth"]
                for grant in role["privileges"]
            }
            for role in CONTRACT["roles"]
        }
        stated = {(role.id, role.name): role.privileges for role in checker.EXPECTED_ROLES}
        self.assertEqual(asked, stated)

    def test_both_checkers_state_the_same_roles(self):
        source = load_source_checker()
        self.assertEqual(
            [tuple(role) for role in source.EXPECTED_ROLES],
            [tuple(role) for role in checker.EXPECTED_ROLES],
        )

    def test_both_checkers_and_the_generator_state_the_same_switches(self):
        source = load_source_checker()
        self.assertEqual(source.TEXT_SWITCHES, checker.TEXT_SWITCHES)
        self.assertEqual(load_generator().TABLE_SWITCHES, checker.TEXT_SWITCHES)
        self.assertEqual(source.TEXT_SEARCHABLE, checker.TEXT_SEARCHABLE)
        self.assertEqual(source.TEXT_VIEW_COLUMNS, checker.TEXT_VIEW_COLUMNS)
        self.assertEqual(
            tuple(name for name, _ in load_generator().VIEW_COLUMNS), checker.TEXT_VIEW_COLUMNS
        )

    def test_the_switches_are_the_ones_that_were_decided(self):
        # Written out, not read from the checker: this is the decision the
        # checkers are held against. Nothing of the table is an activity, is
        # indexed for search or tracked for export, and the last three keep an
        # administrator of the target environment from changing that.
        self.assertEqual(
            {
                "IsActivity": "0",
                "IsConnectionsEnabled": "0",
                "IsDocumentManagementEnabled": "0",
                "AutoCreateAccessTeams": "0",
                "IsEnabledForExternalChannels": "0",
                "IsMSTeamsIntegrationEnabled": "0",
                "SyncToExternalSearchIndex": "0",
                "ChangeTrackingEnabled": "0",
                "CanModifyAuditSettings": "0",
                "CanEnableSyncToExternalSearchIndex": "0",
                "CanChangeTrackingBeEnabled": "0",
            },
            checker.TEXT_SWITCHES,
        )
        self.assertEqual(frozenset({"ayonto_Name"}), checker.TEXT_SEARCHABLE)

    def test_the_view_shows_no_content_column(self):
        content = {
            column["schemaName"].lower()
            for column in CONTRACT["columns"]
            if column["type"] == "ntext" or column["schemaName"] in CONTRACT["requestRow"]["contentColumns"]
        }
        self.assertTrue(content)
        self.assertEqual(set(), content & set(checker.TEXT_VIEW_COLUMNS))

    def test_the_invocation_sources_are_the_ones_of_the_exports(self):
        modes = {word: value for value, word in checker.STEP_MODES.items()}
        self.assertEqual(
            INVOCATION_SOURCES, {(str(stage), modes[mode]): source for (stage, mode), source in checker.INVOCATION_SOURCES.items()}
        )
        self.assertEqual({(step["stage"], step["mode"]) for step in as_of(CONTRACT)["steps"]}, set(checker.INVOCATION_SOURCES))

    def test_the_steps_the_checker_can_name_are_messages_of_the_contract(self):
        # Every one of them, and none besides: a message the contract adds is
        # refused in every package until its identifier has been read somewhere.
        self.assertEqual({step["message"] for step in as_of(CONTRACT)["steps"]}, set(checker.SDK_MESSAGE_IDS))
        # Each identifier, digit for digit. A slip in the checker's table would
        # otherwise be carried into every test that takes the table from it.
        self.assertEqual(KNOWN_MESSAGE_IDS, checker.SDK_MESSAGE_IDS)
        # One identifier per message, each a GUID.
        identifiers = list(checker.SDK_MESSAGE_IDS.values())
        self.assertEqual(len(identifiers), len(set(identifiers)))
        for identifier in identifiers:
            self.assertRegex(identifier, r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class PackagedToolTable(unittest.TestCase):
    """`ayonto_text` in a package: present, the right table, and private."""

    def refused(self, *expected: str, **package) -> str:
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_customizations(package_xml(**package))
        for text in expected:
            self.assertIn(text, str(refused.exception))
        return str(refused.exception)

    def test_the_package_as_stated_is_accepted(self):
        checker.check_customizations(package_xml())

    def test_a_package_without_the_table_is_refused(self):
        self.refused("no 'ayonto_Text' table", with_text=False, text_relationships=[])

    def test_an_organization_owned_table_is_refused(self):
        self.refused(
            "ayonto_text", "UserOwned", text=table_xml(checker.TEXT_TABLE, ownership="OrgOwned")
        )

    def test_a_missing_column_is_refused(self):
        columns = set(checker.TEXT_TABLE.columns) - {"ayonto_Result"}
        self.refused("missing ['ayonto_Result']", text=table_xml(checker.TEXT_TABLE, columns=columns))

    def test_a_column_nobody_asked_for_is_refused(self):
        columns = set(checker.TEXT_TABLE.columns) | {"ayonto_Comment"}
        self.refused(
            "unexpected ['ayonto_Comment']", text=table_xml(checker.TEXT_TABLE, columns=columns)
        )

    def test_a_table_that_does_not_say_who_owns_its_rows_is_refused(self):
        self.refused("the table is None", text=table_xml(checker.TEXT_TABLE, ownership=None))

    def test_a_table_packaged_twice_is_refused(self):
        # Looked up by name, only one of the two would be checked: the other,
        # organization-owned and audited here, would be imported unseen.
        other = table_xml(checker.TEXT_TABLE, ownership="OrgOwned", table_audit="1")
        for first, second in ((other, table_xml(checker.TEXT_TABLE)), (table_xml(checker.TEXT_TABLE), other)):
            with self.subTest(first=first is other):
                self.refused("['ayonto_Text'] more than once", text=first, further_tables=second)

    def test_an_audited_table_is_refused(self):
        self.refused("is audited", text=table_xml(checker.TEXT_TABLE, table_audit="1"))

    def test_a_table_that_does_not_say_whether_it_is_audited_is_refused(self):
        self.refused("is audited", text=table_xml(checker.TEXT_TABLE, table_audit=None))

    def test_a_table_that_logs_who_read_a_row_is_refused(self):
        for switch, option in (
            ("IsRetrieveAuditEnabled", "retrieve_audit"),
            ("IsRetrieveMultipleAuditEnabled", "retrieve_multiple_audit"),
        ):
            for value in ("1", None):
                with self.subTest(switch=switch, value=value):
                    self.refused(
                        f"{switch} is {value!r}",
                        text=table_xml(checker.TEXT_TABLE, **{option: value}),
                    )

    def test_an_audited_column_is_refused(self):
        self.refused(
            "['ayonto_Markdown'] are audited",
            text=table_xml(checker.TEXT_TABLE, column_audit={"ayonto_Markdown": "1"}),
        )

    def test_a_column_that_does_not_say_whether_it_is_audited_is_refused(self):
        self.refused(
            "['ayonto_Markdown'] are audited",
            text=table_xml(checker.TEXT_TABLE, column_audit={"ayonto_Markdown": None}),
        )

    def test_an_audited_column_of_the_platform_is_refused(self):
        # The export audits the owner and the state. On the day somebody
        # switches the table's auditing on, that would log who owned what.
        self.refused(
            "['OwnerId', 'statecode'] are audited",
            text=table_xml(checker.TEXT_TABLE, column_audit={"OwnerId": "1", "statecode": "1"}),
        )

    def test_an_audited_primary_key_is_refused(self):
        self.refused(
            "['ayonto_TextId'] are audited",
            text=table_xml(checker.TEXT_TABLE, column_audit={"ayonto_TextId": "1"}),
        )

    def test_a_column_passed_off_as_the_platform_s_is_refused(self):
        # Marked as not custom, it is no stated column, no lookup and not
        # audited as far as the other rules can tell.
        hidden = (
            '<attribute PhysicalName="ayonto_HostAccount"><Type>lookup</Type>'
            "<IsCustomField>0</IsCustomField><IsAuditEnabled>0</IsAuditEnabled>"
            "<IsSecured>0</IsSecured><IsSearchable>0</IsSearchable></attribute>"
        )
        self.refused(
            "not the product's own are wrong",
            "unexpected ['ayonto_HostAccount']",
            text=table_xml(checker.TEXT_TABLE, extra_attributes=hidden),
        )

    def test_a_missing_ownership_column_is_refused(self):
        kept = [entry for entry in SYSTEM_COLUMNS if entry[0] != "OwningTeam"]
        self.refused("missing ['OwningTeam']", text=table_xml(checker.TEXT_TABLE, system_columns=kept))

    def test_a_lookup_is_refused(self):
        # What the table refers to, it names as text. One of the stated columns
        # is packaged as a lookup, so that it is the lookup rule that speaks:
        # this file checks no types, and nothing else would notice.
        self.refused(
            "carries the lookup column(s) ['ayonto_RecipientUserId']",
            text=table_xml(checker.TEXT_TABLE, lookup_column="ayonto_RecipientUserId"),
        )

    def test_a_further_lookup_is_refused(self):
        self.refused(
            "ayonto_Recipient", text=table_xml(checker.TEXT_TABLE, lookup="ayonto_Recipient")
        )

    def test_a_table_without_its_key_is_refused(self):
        self.refused("alternate keys are wrong", text=table_xml(checker.TEXT_TABLE, keys={}))

    def test_every_switch_of_the_table_is_held(self):
        for switch in checker.TEXT_SWITCHES:
            for value in ("1", None):
                with self.subTest(switch=switch, value=value):
                    self.refused(
                        "switches are wrong",
                        f"{switch}={value!r}",
                        text=table_xml(checker.TEXT_TABLE, switches={switch: value}),
                    )

    def test_a_table_an_administrator_could_start_auditing_is_refused(self):
        self.refused(
            "CanModifyAuditSettings='1'",
            "nobody in the target environment",
            text=table_xml(checker.TEXT_TABLE, switches={"CanModifyAuditSettings": "1"}),
        )

    def test_a_secured_column_is_refused(self):
        for value in ("1", None):
            with self.subTest(value=value):
                self.refused(
                    "['ayonto_Markdown'] are secured, or do not say",
                    text=table_xml(checker.TEXT_TABLE, secured={"ayonto_Markdown": value}),
                )

    def test_a_secured_column_of_the_platform_is_refused(self):
        self.refused(
            "['OwnerId'] are secured", text=table_xml(checker.TEXT_TABLE, secured={"OwnerId": "1"})
        )

    def test_a_searchable_content_column_is_refused(self):
        self.refused(
            "searchable columns are wrong",
            "'ayonto_Markdown'",
            text=table_xml(checker.TEXT_TABLE, searchable={"ayonto_Markdown": "1"}),
        )

    def test_a_column_that_does_not_say_whether_it_is_searchable_is_refused(self):
        self.refused(
            "not saying ['ayonto_Result']",
            text=table_xml(checker.TEXT_TABLE, searchable={"ayonto_Result": None}),
        )

    def test_a_primary_name_nobody_can_search_for_is_refused(self):
        self.refused(
            "searchable columns are wrong",
            "found []",
            text=table_xml(checker.TEXT_TABLE, searchable={"ayonto_Name": "0"}),
        )

    def test_a_primary_name_that_does_not_say_is_refused(self):
        # Unsaid counts as searchable, so the set of searchable columns is the
        # expected one. It is still not a column that says so.
        self.refused(
            "not saying ['ayonto_Name']",
            text=table_xml(checker.TEXT_TABLE, searchable={"ayonto_Name": None}),
        )

    def test_a_date_column_that_is_not_a_point_in_time_is_refused(self):
        for behaviour in (("3", "0"), ("1", "1"), (None, "0"), ("1", None)):
            with self.subTest(behaviour=behaviour):
                self.refused(
                    "date column(s) ['ayonto_ExpiresOn']",
                    text=table_xml(checker.TEXT_TABLE, dates={"ayonto_ExpiresOn": behaviour}),
                )

    def test_a_view_that_shows_content_is_refused(self):
        shown = [*checker.TEXT_VIEW_COLUMNS, "ayonto_markdown"]
        self.refused("a view shows", "'ayonto_markdown'", text=table_xml(checker.TEXT_TABLE, view_cells=shown))

    def test_a_view_that_shows_its_columns_in_another_order_is_refused(self):
        shown = list(reversed(checker.TEXT_VIEW_COLUMNS))
        self.refused("a view shows", text=table_xml(checker.TEXT_TABLE, view_cells=shown))

    def test_a_view_that_fetches_more_than_it_shows_is_refused(self):
        fetched = "".join(
            f'<attribute name="{name}" />'
            for name in ("ayonto_textid", *checker.TEXT_VIEW_COLUMNS, "ayonto_result")
        )
        self.refused("'ayonto_result'", text=table_xml(checker.TEXT_TABLE, view_fetch=fetched))

    def test_a_view_that_fetches_everything_is_refused(self):
        for more in ("<all-attributes />", '<link-entity name="systemuser" from="systemuserid" to="ownerid" />'):
            with self.subTest(more=more):
                fetched = more + "".join(
                    f'<attribute name="{name}" />' for name in ("ayonto_textid", *checker.TEXT_VIEW_COLUMNS)
                )
                self.refused("without all-attributes", text=table_xml(checker.TEXT_TABLE, view_fetch=fetched))

    def test_a_table_without_its_view_is_refused(self):
        self.refused("views", text=table_xml(checker.TEXT_TABLE, views=[]))

    def test_a_missing_ownership_relationship_is_refused(self):
        # One of the ledger's is added so that the count alone would still pass.
        kept = [entry for entry in TEXT_RELATIONSHIPS if entry[0] != "team_ayonto_text"]
        kept.append(("business_unit_ayonto_mentionevent", "ayonto_MentionEvent", "BusinessUnit"))
        self.refused("missing ['team_ayonto_text']", text_relationships=kept)

    def test_a_further_relationship_is_refused(self):
        self.refused(
            "unexpected ['ayonto_text_recipient']",
            text_relationships=TEXT_RELATIONSHIPS
            + [("ayonto_text_recipient", "ayonto_Text", "SystemUser")],
        )

    def test_a_relationship_packaged_twice_is_refused(self):
        self.refused(
            "['owner_ayonto_text'] more than once",
            text_relationships=TEXT_RELATIONSHIPS + [("owner_ayonto_text", "ayonto_Text", "Owner")],
        )

    def test_an_ownership_relationship_that_moved_to_another_table_is_refused(self):
        moved = [
            (name, "ayonto_MentionEvent" if name == "owner_ayonto_text" else table, target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused("ayonto_text", "missing ['owner_ayonto_text']", text_relationships=moved)

    def test_a_legacy_relationship_that_points_at_another_table_of_ours_is_refused(self):
        moved = [
            (name, table, "ayonto_Text" if name == "user_ayonto_mention" else target)
            for name, table, target in OTHER_RELATIONSHIPS
        ]
        self.refused(
            "relationship 'user_ayonto_mention' points at 'ayonto_text'", other_relationships=moved
        )

    def test_an_ownership_relationship_that_points_somewhere_else_is_refused(self):
        moved = [
            (name, table, "Team" if name == "user_ayonto_text" else target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused(
            "relationship 'user_ayonto_text' points at 'team' through 'owninguser'",
            "expected 'systemuser' through 'owninguser'",
            text_relationships=moved,
        )

    def test_an_ownership_relationship_through_another_column_is_refused(self):
        moved = [
            (name, table, target, "ayonto_ActorUserId") if name == "owner_ayonto_text" else (name, table, target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused(
            "through 'ayonto_actoruserid'", "expected 'owner' through 'ownerid'", text_relationships=moved
        )

    def test_an_ownership_relationship_that_cascades_is_refused(self):
        # Sharing a user record would then share every row that user owns.
        for tag, value in (
            ("CascadeShare", "Cascade"),
            ("CascadeAssign", "Cascade"),
            ("CascadeDelete", "Cascade"),
            ("CascadeReparent", "Restrict"),
        ):
            with self.subTest(tag=tag):
                changed = [
                    (name, table, target, None, {tag: value}) if name == "user_ayonto_text" else (name, table, target)
                    for name, table, target in TEXT_RELATIONSHIPS
                ]
                self.refused(
                    "relationship 'user_ayonto_text' cascades", f"{tag}={value}", text_relationships=changed
                )

    def test_an_ownership_relationship_that_does_not_say_what_it_cascades_is_refused(self):
        changed = [
            (name, table, target, None, {"CascadeShare": None}) if name == "team_ayonto_text" else (name, table, target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused("does not say ['CascadeShare']", text_relationships=changed)


class PackagedRoles(unittest.TestCase):
    """The two roles in a package: exact, and never beyond the holder's own rows."""

    def setUp(self):
        self.roles = stated_roles()

    def role(self, identifier: str) -> dict:
        return next(role for role in self.roles if role["id"] == identifier)

    def refused(self, *expected: str) -> None:
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_customizations(package_xml(roles=self.roles))
        for text in expected:
            self.assertIn(text, str(refused.exception))

    def test_a_package_without_roles_is_refused(self):
        self.roles.clear()
        self.refused("packaged roles are wrong", "Ayonto Text – Benutzer", "Ayonto Text – Verwaltung")

    def test_a_missing_role_is_refused(self):
        self.roles.remove(self.role(ADMIN_ROLE))
        self.refused("missing ['Ayonto Text – Verwaltung']")

    def test_a_role_nobody_asked_for_is_refused(self):
        extra = copy.deepcopy(self.role(USER_ROLE))
        extra["id"], extra["name"] = "11111111-2222-4333-8444-555555555555", "Ayonto Text – Leser"
        self.roles.append(extra)
        self.refused("unexpected ['Ayonto Text – Leser']")

    def test_a_role_that_reads_other_people_s_rows_is_refused(self):
        for depth in ("Local", "Deep", "Global"):
            with self.subTest(depth=depth):
                self.roles = stated_roles()
                self.role(ADMIN_ROLE)["privileges"]["prvReadayonto_Text"] = depth
                self.refused(f"'prvReadayonto_Text' at '{depth}'", "own rows")

    def test_a_user_role_that_may_write_is_refused(self):
        self.role(USER_ROLE)["privileges"]["prvWriteayonto_Text"] = "Basic"
        self.refused("Ayonto Text – Benutzer", "unexpected ['prvWriteayonto_Text']")

    def test_a_role_that_lost_a_privilege_is_refused(self):
        del self.role(USER_ROLE)["privileges"]["prvCreateayonto_Text"]
        self.refused("missing ['prvCreateayonto_Text']")

    def test_a_privilege_on_another_table_is_refused(self):
        self.role(ADMIN_ROLE)["privileges"]["prvReadayonto_Mention"] = "Basic"
        self.refused("unexpected ['prvReadayonto_Mention']")

    def test_a_renamed_role_is_refused(self):
        self.role(USER_ROLE)["name"] = "Ayonto Text User"
        self.refused("is named 'Ayonto Text User'")

    def test_a_privilege_that_does_not_say_how_far_it_reaches_is_refused(self):
        self.role(USER_ROLE)["privileges"]["prvReadayonto_Text"] = None
        self.refused("a privilege carries ['name']")

    def test_a_role_for_teams_only_is_refused(self):
        self.role(USER_ROLE)["isinherited"] = "0"
        self.refused("isinherited is '0'", "own rows")

    def test_a_role_with_something_else_on_it_is_refused(self):
        self.role(USER_ROLE)["attributes"] = ' businessunitid="{0}"'
        self.refused("carries the attributes", "businessunitid")

    def test_a_privilege_where_none_is_read_is_refused(self):
        # Each of these is a privilege the checker would not have looked at.
        nested = '<Role><RolePrivileges><RolePrivilege name="prvReadayonto_Text" level="Global" /></RolePrivileges></Role>'
        wrapped = '<Extra><RolePrivilege name="prvReadayonto_Text" level="Global" /></Extra>'
        second = '<RolePrivileges><RolePrivilege name="prvReadayonto_Text" level="Global" /></RolePrivileges>'
        loose = '<RolePrivilege name="prvReadayonto_Text" level="Global" />'
        for place, extra, expected in (
            ("inside", nested, "where no privilege is read"),
            ("inside", wrapped, "where no privilege is read"),
            ("after", second, "carries 2 <RolePrivileges>"),
            ("after", loose, "carries ['RolePrivilege']"),
        ):
            with self.subTest(expected=expected, extra=extra):
                self.roles = stated_roles()
                self.role(USER_ROLE)[place] = extra
                self.refused(expected)

    def test_a_privilege_with_something_inside_it_is_refused(self):
        self.role(USER_ROLE)["inside"] = (
            '<RolePrivilege name="prvAppendayonto_Text" level="Basic"><Depth>Global</Depth></RolePrivilege>'
        )
        self.refused("1 child(ren)")


# --------------------------------------------------------------------------- #
# The plug-in that guards the tool table
# --------------------------------------------------------------------------- #

#: Written out, not read from the contract or the checker: these are the names
#: that were decided for the plug-in package, and the steps the package carries,
#: as the data contract's document lists them.
TEXT_ASSEMBLY = "Ayonto.Mention.Ingest"
TEXT_TYPE = "Ayonto.Mention.Ingest.TextRequestPlugin"
TEXT_STEPS = (
    ("Create", 10, "synchronous"),
    ("Create", 20, "synchronous"),
    ("Update", 10, "synchronous"),
    ("Delete", 10, "synchronous"),
    ("Retrieve", 40, "synchronous"),
    ("Update", 40, "asynchronous"),
)
#: The column that starts the asynchronous step, and the only one.
DELIVERY_COLUMN = "ayonto_deliveryrequestedon"
#: The step the contract has and holds back from the package.
HELD_BACK_STEP = ("Restore", 10)
TEXT_TOKEN = "0e66244ba4f12435"
TEXT_FULL_NAME = f"{TEXT_ASSEMBLY}, Version=1.0.0.0, Culture=neutral, PublicKeyToken={TEXT_TOKEN}"
#: The folder is named after the assembly without its dots and the assembly's
#: identifier. The file keeps the dots: the packer puts the assembly there under
#: its own name, where an export has it without them.
TEXT_ASSEMBLY_FILE = (
    "PluginAssemblies/AyontoMentionIngest-0A1B2C3D-0000-4000-8000-00000000000A/Ayonto.Mention.Ingest.dll"
)
#: An assembly signed with the key of this product, with the type of the tool table.
TEXT_ASSEMBLY_BYTES = assembly_bytes(key=public_key(KEY_PAIR.read_bytes()))
#: By stage and by mode, as a package writes them.
INVOCATION_SOURCES = {("10", "0"): "0", ("20", "0"): "1", ("40", "0"): "0", ("40", "1"): "1"}
#: The identifiers of the messages the checker can name, written out a second
#: time on purpose and not taken from the checker. They are the platform's and
#: the same in every environment. Where each comes from stands in the checker.
KNOWN_MESSAGE_IDS = {
    "Create": "9ebdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Update": "20bebb1b-ea3e-db11-86a7-000a3a5473e8",
    "Delete": "a1bdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Retrieve": "f2bdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Restore": "47d627c8-a324-400e-a59f-d25877550f06",
}
#: An identifier no message has. It is made up for these tests.
NO_MESSAGE_ID = "7e570000-0000-4000-8000-000000000001"


class GuardedPackage:
    """A package with the plug-in of the tool table, in the shape solution exports have.

    Every attribute is one thing a test changes before it asks for the XML.
    """

    def __init__(self) -> None:
        self.full_name = TEXT_FULL_NAME
        self.file = TEXT_ASSEMBLY_FILE
        self.files = [TEXT_ASSEMBLY_FILE]
        self.content = TEXT_ASSEMBLY_BYTES
        self.types = [TEXT_TYPE]
        self.with_assembly = True
        #: How often the assembly is declared.
        self.assembly_count = 1
        #: What stands in the text of the registration, and what a test puts there instead.
        self.instead: dict[str, str] = {}
        self.steps = [
            {
                "id": f"5e9a0000-0000-4000-8000-{index:012d}",
                "message": message,
                "stage": str(stage),
                "mode": {"synchronous": "0", "asynchronous": "1"}[mode],
                "handler": TEXT_TYPE,
                "assembly": TEXT_FULL_NAME,
                "entity": "ayonto_text",
                "filtering": DELIVERY_COLUMN if mode == "asynchronous" else "",
                "deleted": "1" if mode == "asynchronous" else "0",
            }
            for index, (message, stage, mode) in enumerate(TEXT_STEPS, start=1)
        ]
        #: The root components of the plug-in; None declares what is packaged.
        self.roots: list[str] | None = None
        self.message_ids = dict(KNOWN_MESSAGE_IDS)

    def add_step(self, message: str, stage: int) -> None:
        number = len(self.steps) + 1
        self.steps.append(
            {**self.steps[0], "id": f"5e9a0000-0000-4000-8000-{number:012d}", "message": message, "stage": str(stage)}
        )

    def step(self, message: str, stage: int) -> dict:
        return next(step for step in self.steps if (step["message"], step["stage"]) == (message, str(stage)))

    def names(self) -> list[str]:
        return sorted(checker.EXPECTED_FILES) + self.files

    def step_xml(self, step: dict) -> str:
        """One step. `further`, `attributes`, `deployment`, `images` and `without` are what a test spoils."""
        parts = {
            "SdkMessageId": f'<SdkMessageId>{self.message_ids.get(step["message"], step["message"])}</SdkMessageId>',
            "PluginTypeName": f'<PluginTypeName>{step["handler"]}, {step["assembly"]}</PluginTypeName>',
            "PrimaryEntity": f'<PrimaryEntity>{step["entity"]}</PrimaryEntity>',
            "AsyncAutoDelete": f'<AsyncAutoDelete>{step["deleted"]}</AsyncAutoDelete>',
            "FilteringAttributes": f'<FilteringAttributes>{step["filtering"]}</FilteringAttributes>',
            "Mode": f'<Mode>{step["mode"]}</Mode>',
            "Rank": "<Rank>1</Rank>",
            "Stage": f'<Stage>{step["stage"]}</Stage>',
            "InvocationSource": "<InvocationSource>{}</InvocationSource>".format(
                step.get("invocation", INVOCATION_SOURCES.get((step["stage"], step["mode"]), "0"))
            ),
            "SupportedDeployment": step.get("deployment", "<SupportedDeployment>0</SupportedDeployment>"),
            "Images": step.get("images", "<SdkMessageProcessingStepImages />"),
        }
        parts.pop(step.get("without"), None)
        return (
            f'<SdkMessageProcessingStep Name="{step["handler"]}: {step["message"]} of {step["entity"]}" '
            f'SdkMessageProcessingStepId="{{{step["id"]}}}"{step.get("attributes", "")}>'
            f'{"".join(parts.values())}{step.get("further", "")}</SdkMessageProcessingStep>'
        )

    def customizations(self, **package) -> bytes:
        declared_types = "".join(
            f'<PluginType AssemblyQualifiedName="{name}, {self.full_name}" '
            f'PluginTypeId="{{6add725f-0000-4000-8000-00000000000{index}}}" Name="{name}">'
            "<FriendlyName>a name nobody reads</FriendlyName></PluginType>"
            for index, name in enumerate(self.types)
        )
        assembly = (
            f'<PluginAssembly FullName="{self.full_name}" '
            'PluginAssemblyId="{0a1b2c3d-0000-4000-8000-00000000000a}" CustomizationLevel="1">'
            "<IsolationMode>2</IsolationMode><SourceType>0</SourceType>"
            f"<IntroducedVersion>1.0</IntroducedVersion><FileName>/{self.file}</FileName>"
            f"<PluginTypes>{declared_types}</PluginTypes></PluginAssembly>"
        )
        for old, new in self.instead.items():
            if assembly.count(old) != 1:
                raise AssertionError(f"{old!r} stands there {assembly.count(old)} times")
            assembly = assembly.replace(old, new)
        steps = "".join(self.step_xml(step) for step in self.steps)
        return package_xml(
            assemblies=assembly * self.assembly_count if self.with_assembly else "", steps=steps, **package
        )

    def solution(self, *, managed: bool = True) -> bytes:
        roots = self.roots
        if roots is None:
            roots = []
            if self.with_assembly:
                roots.append(
                    '<RootComponent type="91" id="{0a1b2c3d-0000-4000-8000-00000000000a}" '
                    f'schemaName="{self.full_name}" behavior="0" />'
                )
            roots += [f'<RootComponent type="92" id="{{{step["id"]}}}" behavior="0" />' for step in self.steps]
        return manifest_xml(managed=managed, further="".join(roots))

    def read(self, contract: dict | None = None):
        return checker.read_text_plugin(self.names(), self.solution(), self.customizations(), contract=contract)

    def write(self, folder: Path, *, managed: bool = True) -> Path:
        return write_package(
            folder,
            self.customizations(),
            self.solution(managed=managed),
            further={name: self.content for name in self.files},
            managed=managed,
        )


def page_files() -> dict[str, bytes]:
    return {resource.path: b"a file" for resource in checker.EXPECTED_WEB_RESOURCES}


def write_package(
    folder: Path,
    customizations: bytes | None = None,
    solution: bytes | None = None,
    *,
    further: dict[str, bytes] | None = None,
    managed: bool = True,
    # The files of the setup page by path; by default the three stated.
    page: dict[str, bytes] | None = None,
) -> Path:
    """A whole package as a file: everything `check_package` opens, and nothing it refuses."""
    control = "Controls/ayonto_Ayonto.AyontoMentionControl/"
    files = {
        "[Content_Types].xml": b"<Types />",
        "solution.xml": solution if solution is not None else manifest_xml(managed=managed),
        "customizations.xml": customizations if customizations is not None else package_xml(),
        control + "ControlManifest.xml": (
            b'<manifest><control namespace="Ayonto" constructor="AyontoMentionControl" version="1.2.3" /></manifest>'
        ),
        control + "bundle.js": b'"use strict";',
        control + "bundle.js.LICENSE.txt": b"licences",
        control + "strings/MentionControl.1033.resx": b"<root />",
        control + "strings/MentionControl.1031.resx": b"<root />",
        **(page_files() if page is None else page),
        **(further or {}),
    }
    path = folder / f"AyontoMention_1.2.3.4{'_managed' if managed else ''}.zip"
    with zipfile.ZipFile(path, "w") as package:
        for name, content in files.items():
            package.writestr(name, content)
    return path


class TheGuardIsReadFromThePackage(unittest.TestCase):
    """Whether the plug-in is in a package is read from the package, and from nothing else."""

    def refused(self, package: GuardedPackage, *expected: str, contract: dict | None = None) -> str:
        with self.assertRaises(checker.PackageError) as refused:
            package.read(contract)
        self.assertIn("not as the data contract states it", str(refused.exception))
        for words in expected:
            self.assertIn(words, str(refused.exception))
        return str(refused.exception)

    def test_a_package_without_any_of_it_lacks_all_of_it(self):
        found = checker.read_text_plugin(sorted(checker.EXPECTED_FILES), manifest_xml(), package_xml())

        self.assertEqual(frozenset(), found.paths)
        self.assertEqual(frozenset(), found.components)
        self.assertEqual(2 + len(TEXT_STEPS), len(found.missing))
        said = "; ".join(found.missing)
        self.assertIn(f"the plug-in assembly '{TEXT_ASSEMBLY}'", said)
        self.assertIn(f"its plug-in type '{TEXT_TYPE}'", said)
        for message, stage, mode in TEXT_STEPS:
            self.assertIn(f"({message}, stage {stage}, {mode})", said)

    def test_the_complete_plug_in_is_recognised_and_accounted_for(self):
        package = GuardedPackage()
        found = package.read()

        self.assertEqual((), found.missing)
        self.assertEqual(frozenset({TEXT_ASSEMBLY_FILE}), found.paths)
        self.assertEqual(
            {("91", TEXT_FULL_NAME)} | {("92", step["id"]) for step in package.steps}, set(found.components)
        )

    def test_the_assembly_without_its_steps_is_refused(self):
        package = GuardedPackage()
        package.steps = []
        said = self.refused(package, "are missing")
        for message, stage, mode in TEXT_STEPS:
            self.assertIn(f"({message}, stage {stage}, {mode})", said)

    def test_every_step_the_contract_packages_is_needed(self):
        for message, stage, mode in TEXT_STEPS:
            with self.subTest(message=message, stage=stage):
                package = GuardedPackage()
                package.steps.remove(package.step(message, stage))
                self.refused(package, "are missing", f"({message}, stage {stage}, {mode})")

    def test_an_assembly_with_another_type_is_refused(self):
        package = GuardedPackage()
        package.types = ["Ayonto.Mention.Ingest.Guard"]
        self.refused(package, "declares the plug-in types ['Ayonto.Mention.Ingest.Guard']")

    def test_an_assembly_with_a_second_type_is_refused(self):
        package = GuardedPackage()
        package.types = [TEXT_TYPE, "Ayonto.Mention.Ingest.Other"]
        self.refused(package, "a type nobody named is a handler nobody reviewed")

    def test_a_step_handled_by_another_type_is_refused(self):
        package = GuardedPackage()
        package.step("Create", 10)["handler"] = "Ayonto.Mention.Ingest.Other"
        self.refused(package, "is handled by 'Ayonto.Mention.Ingest.Other'")

    def test_an_unsigned_assembly_is_refused(self):
        package = GuardedPackage()
        package.full_name = f"{TEXT_ASSEMBLY}, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null"
        for step in package.steps:
            step["assembly"] = package.full_name
        self.refused(package, "is not signed")

    def test_an_assembly_registered_under_another_name_is_refused(self):
        # The steps follow it, so the package agrees with itself. It does not
        # agree with the contract, and an update would leave two assemblies.
        for old, new in (("1.0.0.0", "1.0.0.1"), ("neutral", "de"), (TEXT_TOKEN, "fedcba9876543210")):
            with self.subTest(new):
                package = GuardedPackage()
                package.full_name = TEXT_FULL_NAME.replace(old, new)
                for step in package.steps:
                    step["assembly"] = package.full_name
                self.refused(package, f"is registered as '{package.full_name}', expected '{TEXT_FULL_NAME}'")

    def test_a_registration_the_source_checker_would_refuse_is_refused(self):
        kept = "<IsolationMode>2</IsolationMode>"
        for old, new, sentence in (
            # Outside the sandbox, or from a file on a server.
            (kept, "<IsolationMode>1</IsolationMode>", "has '1' as its IsolationMode, expected '2'"),
            (kept, "<IsolationMode />", "has '' as its IsolationMode, expected '2'"),
            ("<SourceType>0<", "<SourceType>1<", "has '1' as its SourceType, expected '0'"),
            ("<IntroducedVersion>1.0<", "<IntroducedVersion>2.0<", "has '2.0' as its IntroducedVersion, expected '1.0'"),
            # Said twice, not at all, or somewhere nobody reads it.
            (kept, kept + "<IsolationMode>1</IsolationMode>", "expected each of"),
            (kept, "", "expected each of"),
            (kept, kept + "<Path>C:/a.dll</Path>", "expected each of"),
            (kept, '<IsolationMode was="1">2</IsolationMode>', "something inside <IsolationMode>"),
            (kept, "<IsolationMode>2<Then>1</Then></IsolationMode>", "something inside <IsolationMode>"),
            ('CustomizationLevel="1"', 'CustomizationLevel="0"', "has '0' as its CustomizationLevel, expected '1'"),
            ('CustomizationLevel="1"', 'CustomizationLevel="1" Extra="1"', "the assembly carries the attributes"),
            # The type, by its whole name.
            (f'"{TEXT_TYPE}, {TEXT_FULL_NAME}"', f'"{TEXT_TYPE}"', f"the plug-in type is '{TEXT_TYPE}', expected"),
            (
                f'"{TEXT_TYPE}, {TEXT_FULL_NAME}"',
                f'"Ayonto.Mention.Ingest.Other, {TEXT_FULL_NAME}"',
                "the plug-in type is 'Ayonto.Mention.Ingest.Other,",
            ),
            (f'"{TEXT_TYPE}, {TEXT_FULL_NAME}"', f'"{TEXT_TYPE}, {TEXT_FULL_NAME}" Extra="1"', "the plug-in type carries"),
            ("</FriendlyName>", "</FriendlyName><WorkflowActivityGroupName />", "the plug-in type carries"),
        ):
            with self.subTest(new):
                package = GuardedPackage()
                package.instead = {old: new}
                self.refused(package, sentence)

    def test_what_a_registration_holds_is_the_same_in_both_checkers(self):
        source = load_source_checker()
        for name in ("ASSEMBLY_ATTRIBUTES", "ASSEMBLY_VALUES", "TYPE_ATTRIBUTES", "IDENTIFIER"):
            self.assertEqual(getattr(source, name), getattr(checker, name), name)

    def test_two_components_with_one_identifier_are_refused(self):
        # A set of components has the same members either way, so the manifest
        # and the package would agree about four steps where five were meant.
        package = GuardedPackage()
        shared = package.step("Create", 10)["id"]
        package.step("Update", 10)["id"] = shared.upper()
        self.refused(package, f"has the identifier {shared}, and so has the step")

        for what, identifier in (
            ("the assembly", "0a1b2c3d-0000-4000-8000-00000000000a"),
            ("the plug-in type", "6add725f-0000-4000-8000-000000000000"),
        ):
            with self.subTest(what):
                package = GuardedPackage()
                package.step("Delete", 10)["id"] = identifier
                self.refused(package, f"has the identifier {identifier}, and so has {what}")

    def test_an_assembly_or_a_type_without_an_identifier_is_refused(self):
        for old, new, what in (
            ("{0a1b2c3d-0000-4000-8000-00000000000a}", "", "the assembly has no identifier"),
            ("{6add725f-0000-4000-8000-000000000000}", "1", "the plug-in type has no identifier"),
        ):
            with self.subTest(what):
                package = GuardedPackage()
                package.instead = {old: new}
                self.refused(package, what)

    def test_a_step_with_another_invocation_source_is_refused(self):
        for message, stage, other in (
            ("Create", 10, "1"), ("Create", 20, "0"), ("Retrieve", 40, "1"), ("Update", 10, ""), ("Update", 40, "0"),
        ):
            with self.subTest((message, stage)):
                package = GuardedPackage()
                step = package.step(message, stage)
                step["invocation"] = other
                expected = INVOCATION_SOURCES[step["stage"], step["mode"]]
                self.refused(package, f"has {other!r} as its InvocationSource, expected '{expected}'")

    def test_the_file_is_the_assembly_that_is_registered(self):
        key = public_key(KEY_PAIR.read_bytes())
        checker.check_text_assembly(TEXT_ASSEMBLY_BYTES)
        for content, sentence in (
            (b"MZ", "is no .NET assembly"),
            (assembly_bytes(), "PublicKeyToken=null', and the package registers"),
            (assembly_bytes(key=b"x" * 100), f"and the package registers '{TEXT_FULL_NAME}'"),
            (assembly_bytes(key=key, version=(1, 0, 0, 1)), "Version=1.0.0.1"),
            (assembly_bytes(key=key, name="AyontoMentionIngest"), "is 'AyontoMentionIngest,"),
            (assembly_bytes(key=key, says_signed=False), "carries no signature"),
            (assembly_bytes(key=key, signature=bytes(256)), "carries no signature"),
            (assembly_bytes(key=key, types=("Ayonto.Mention.Ingest.MentionIngestPlugin",)), f"has no type '{TEXT_TYPE}'"),
            (assembly_bytes(key=key, types=("TextRequestPlugin",)), f"has no type '{TEXT_TYPE}'"),
        ):
            with self.subTest(sentence):
                with self.assertRaises(checker.PackageError) as refused:
                    checker.check_text_assembly(content)
                self.assertIn(sentence, str(refused.exception))

    def test_an_assembly_whose_file_is_not_in_the_package_is_refused(self):
        package = GuardedPackage()
        package.files = []
        self.refused(package, "is no assembly file in the package")

    def test_an_assembly_file_outside_its_folder_is_refused(self):
        package = GuardedPackage()
        package.file = "WebResources/AyontoMentionIngest.dll"
        package.files = [package.file]
        self.refused(package, "is no assembly file in the package")

    def test_the_assembly_declared_twice_is_refused(self):
        package = GuardedPackage()
        package.assembly_count = 2
        self.refused(package, "2 assemblies are named 'Ayonto.Mention.Ingest', expected one")

    def test_an_assembly_file_that_is_no_assembly_is_refused(self):
        package = GuardedPackage()
        package.file = TEXT_ASSEMBLY_FILE[: -len(".dll")] + ".exe"
        package.files = [package.file]
        self.refused(package, "is no assembly file in the package")

    def test_an_assembly_nobody_declared_and_without_steps_is_refused(self):
        # Only the assembly, in customizations.xml alone. That is not "no
        # plug-in in the package", it is a plug-in that guards nothing.
        package = GuardedPackage()
        package.steps = []
        package.roots = []
        self.refused(package, "are missing")

    def test_a_step_without_an_identifier_is_refused(self):
        package = GuardedPackage()
        package.step("Create", 20)["id"] = ""
        self.refused(package, "has no identifier")

    def test_a_step_that_does_not_say_its_stage_is_refused(self):
        package = GuardedPackage()
        package.step("Update", 10)["stage"] = ""
        self.refused(package, "does not say in which stage it runs")

    def test_steps_without_their_assembly_are_refused(self):
        package = GuardedPackage()
        package.with_assembly = False
        self.refused(package, "0 assemblies are named 'Ayonto.Mention.Ingest'")

    def test_a_declared_assembly_that_is_not_there_is_refused(self):
        package = GuardedPackage()
        package.with_assembly = False
        package.steps = []
        package.files = []
        package.roots = [f'<RootComponent type="91" schemaName="{TEXT_FULL_NAME}" behavior="0" />']
        self.refused(package, "0 assemblies")

    def test_a_step_on_another_table_is_refused(self):
        package = GuardedPackage()
        package.step("Update", 10)["entity"] = "account"
        self.refused(package, "is registered on 'account', expected 'ayonto_text'")

    def test_a_step_in_another_stage_is_refused(self):
        package = GuardedPackage()
        package.step("Retrieve", 40)["stage"] = "20"
        self.refused(package, "(Retrieve, stage 20, synchronous) is no step of the data contract")

    def test_a_guard_that_runs_later_is_refused(self):
        package = GuardedPackage()
        package.step("Delete", 10)["mode"] = "1"
        self.refused(package, "(Delete, stage 10, asynchronous) is no step of the data contract")

    def test_a_step_that_looks_at_some_columns_only_is_refused(self):
        package = GuardedPackage()
        package.step("Update", 10)["filtering"] = "ayonto_markdown,ayonto_result"
        self.refused(package, "runs only when ayonto_markdown,ayonto_result change")

    def test_a_delivery_that_is_started_by_anything_else_is_refused(self):
        for filtering, said in (
            ("", "is started by every column"),
            ("ayonto_deliveryrequestedon,ayonto_inappstatus", "is started by ayonto_deliveryrequestedon,ayonto_inappstatus"),
            ("ayonto_savedon", "is started by ayonto_savedon"),
        ):
            with self.subTest(filtering):
                package = GuardedPackage()
                package.step("Update", 40)["filtering"] = filtering
                self.refused(package, said, f"expected {DELIVERY_COLUMN}")
        package = GuardedPackage()
        package.step("Update", 40)["without"] = "FilteringAttributes"
        self.refused(package, "is started by every column")

    def test_a_delivery_that_would_leave_its_jobs_behind_is_refused(self):
        package = GuardedPackage()
        package.step("Update", 40)["deleted"] = "0"
        self.refused(package, "has '0' as its AsyncAutoDelete, expected '1'")
        package = GuardedPackage()
        package.step("Update", 40)["without"] = "AsyncAutoDelete"
        self.refused(package, "has '0' as its AsyncAutoDelete, expected '1'")
        # A guard has no job, and a step that asks for one to go is not the one described.
        package = GuardedPackage()
        package.step("Create", 10)["deleted"] = "1"
        self.refused(package, "has '1' as its AsyncAutoDelete, expected '0'")

    def test_a_delivery_the_control_would_wait_for_is_refused(self):
        package = GuardedPackage()
        package.step("Update", 40)["mode"] = "0"
        self.refused(package, "(Update, stage 40, synchronous) is no step of the data contract")

    def test_a_guard_the_contract_makes_look_away_is_a_mistake(self):
        for changed, said in (
            ({"filter": ["ayonto_markdown"]}, "the step guard is synchronous and has a filter; a guard has none"),
            ({"filter": "ayonto_markdown"}, "expected a list of columns"),
            ({"filter": [None]}, "expected a list of columns"),
            ({"asyncAutoDelete": 1}, "asyncAutoDelete is 1, expected true or false"),
        ):
            contract = copy.deepcopy(CONTRACT)
            contract["steps"][0].update(changed)
            with self.subTest(changed), self.assertRaises(checker.PackageError) as refused:
                GuardedPackage().read(contract)
            self.assertIn("does not say which plug-in guards the tool table", str(refused.exception))
            self.assertIn(said, str(refused.exception))

    def test_a_step_packaged_twice_is_refused(self):
        package = GuardedPackage()
        package.steps.append({**package.step("Create", 20), "id": "5e9a0000-0000-4000-8000-000000000099"})
        self.refused(package, "is in the package twice")

    def test_a_step_the_manifest_does_not_declare_is_refused(self):
        package = GuardedPackage()
        kept = package.steps[:-1]
        package.roots = [
            f'<RootComponent type="91" schemaName="{TEXT_FULL_NAME}" behavior="0" />',
            *(f'<RootComponent type="92" id="{{{step["id"]}}}" behavior="0" />' for step in kept),
        ]
        self.refused(package, "declares no root component", package.steps[-1]["id"])

    def test_an_assembly_the_manifest_does_not_declare_is_refused(self):
        package = GuardedPackage()
        package.roots = [f'<RootComponent type="92" id="{{{step["id"]}}}" behavior="0" />' for step in package.steps]
        self.refused(package, "declares no root component", "('91',")

    def test_a_step_as_the_exports_write_it_is_read(self):
        # Every element the exports looked at carry, with the values they had.
        package = GuardedPackage()
        for step in package.steps:
            step["further"] = (
                "<PluginTypeId>{6ADD725F-0000-4000-8000-000000000000}</PluginTypeId>"
                "<Description>what it is for</Description><IntroducedVersion>1.0</IntroducedVersion>"
                "<EventHandlerTypeCode>4602</EventHandlerTypeCode>"
                "<IsCustomizable>1</IsCustomizable><IsHidden>0</IsHidden>"
                "<ImpersonatingUserIdName></ImpersonatingUserIdName>"
            )
        self.assertEqual((), package.read().missing)

    def test_what_nobody_reads_in_a_step_is_refused(self):
        cases = {
            "a state": ("<StateCode>1</StateCode>", "carries ['StateCode']"),
            "a state that says active": ("<StateCode>0</StateCode>", "carries ['StateCode']"),
            "a status": ("<StatusCode>2</StatusCode>", "carries ['StatusCode']"),
            "an identity by its id": (
                "<ImpersonatingUserId>{11111111-0000-4000-8000-000000000001}</ImpersonatingUserId>",
                "carries ['ImpersonatingUserId']",
            ),
            "an identity by its name": (
                "<ImpersonatingUserIdName>somebody</ImpersonatingUserIdName>",
                "has 'somebody' as its ImpersonatingUserIdName, expected ''",
            ),
            "a configuration": ("<Configuration>off</Configuration>", "carries ['Configuration']"),
            "a service endpoint": (
                "<EventHandlerTypeCode>4618</EventHandlerTypeCode>",
                "has '4618' as its EventHandlerTypeCode, expected '4602'",
            ),
            "another type by its id": (
                "<PluginTypeId>{11111111-0000-4000-8000-000000000001}</PluginTypeId>",
                "which is not the one the assembly declares",
            ),
            "a second stage": ("<Stage>40</Stage>", "carries ['Stage'] more than once"),
            "a second table": ("<PrimaryEntity>account</PrimaryEntity>", "carries ['PrimaryEntity'] more than once"),
            "something inside a value": (
                "<Description><Stage>40</Stage></Description>",
                "carries something inside <Description>",
            ),
            "an attribute of a value": (
                '<Description nil="true" />',
                "carries something inside <Description>",
            ),
            "a hidden flag nobody knows": ("<IsHidden>2</IsHidden>", "has '2' as its IsHidden, expected '0' or '1'"),
        }
        for what, (further, sentence) in cases.items():
            with self.subTest(what):
                package = GuardedPackage()
                package.step("Create", 10)["further"] = further
                self.refused(package, sentence)

    def test_a_step_for_the_offline_client_is_refused(self):
        for deployment in ("1", "2", ""):
            with self.subTest(deployment):
                package = GuardedPackage()
                package.step("Create", 10)["deployment"] = f"<SupportedDeployment>{deployment}</SupportedDeployment>"
                self.refused(package, f"has {deployment!r} as its SupportedDeployment, expected '0'")

    def test_a_step_with_an_image_is_refused(self):
        for content, sentence in (
            ("<SdkMessageProcessingStepImage />", "carries something inside <SdkMessageProcessingStepImages>"),
            ("an image", "has 'an image' as its SdkMessageProcessingStepImages, expected ''"),
        ):
            with self.subTest(content):
                package = GuardedPackage()
                package.step("Update", 10)["images"] = (
                    f"<SdkMessageProcessingStepImages>{content}</SdkMessageProcessingStepImages>"
                )
                self.refused(package, sentence)

    def test_a_step_that_leaves_out_what_it_guards_is_refused(self):
        for tag in ("SdkMessageId", "PrimaryEntity", "Mode", "Stage", "SupportedDeployment", "InvocationSource"):
            with self.subTest(tag):
                package = GuardedPackage()
                package.step("Create", 10)["without"] = tag
                self.refused(package, f"does not carry ['{tag}']")

    def test_a_step_with_an_attribute_nobody_reads_is_refused(self):
        package = GuardedPackage()
        package.step("Create", 10)["attributes"] = ' StateCode="1"'
        self.refused(package, "carries the attributes ['Name', 'SdkMessageProcessingStepId', 'StateCode']")

    def test_a_step_that_names_another_build_of_the_assembly_is_refused(self):
        for what, other in {
            "version": TEXT_FULL_NAME.replace("Version=1.0.0.0", "Version=1.0.0.1"),
            "culture": TEXT_FULL_NAME.replace("Culture=neutral", "Culture=de"),
            "token": TEXT_FULL_NAME.replace(TEXT_TOKEN, "fedcba9876543210"),
            "nothing but the name": TEXT_ASSEMBLY,
        }.items():
            with self.subTest(what):
                self.assertNotEqual(TEXT_FULL_NAME, other)
                package = GuardedPackage()
                package.step("Create", 10)["assembly"] = other
                self.refused(package, "names its handler as", f"the package carries '{TEXT_FULL_NAME}'")

    def test_blanks_in_the_name_of_the_handler_change_nothing(self):
        package = GuardedPackage()
        package.step("Create", 10)["assembly"] = TEXT_FULL_NAME.replace(", ", ",")
        self.assertEqual((), package.read().missing)

    def test_a_step_on_a_message_nobody_can_name_is_refused(self):
        for message in ("Create", "Update", "Delete", "Retrieve"):
            with self.subTest(message):
                package = GuardedPackage()
                package.message_ids[message] = NO_MESSAGE_ID
                self.refused(
                    package,
                    f"is registered on the message '{NO_MESSAGE_ID}'",
                    "It knows ['Create', 'Delete', 'Restore', 'Retrieve', 'Update']",
                    "SDK_MESSAGE_IDS",
                    "never guessed",
                )

    def test_a_step_on_another_message_than_its_own_is_refused(self):
        package = GuardedPackage()
        package.message_ids["Delete"] = KNOWN_MESSAGE_IDS["Update"]
        self.refused(package, "is in the package twice")

    def test_a_step_that_was_added_to_the_contract_is_needed_and_nobody_s_without_it(self):
        contract = copy.deepcopy(CONTRACT)
        contract["additions"] = [entry for entry in contract["additions"] if entry["path"] != "steps"]
        with_it = GuardedPackage()
        self.refused(with_it, "(Update, stage 40, asynchronous) is no step of the data contract", contract=contract)

        without = GuardedPackage()
        without.steps.remove(without.step("Update", 40))
        self.assertEqual((), without.read(contract).missing)
        self.refused(without, "are missing", "the step(s) ['delivery (Update, stage 40, asynchronous)']")

    def test_a_step_the_contract_holds_back_is_refused_and_not_asked_for(self):
        said = "the step restoreBlock (Restore, stage 10, synchronous) is in the package, and the contract holds it back"
        without = GuardedPackage()
        self.assertEqual((), without.read().missing)

        with_it = GuardedPackage()
        with_it.add_step(*HELD_BACK_STEP)
        self.refused(with_it, said, "the whole import fails")

        # The contract decides, not this file: once it says so, the step is needed like every other.
        contract = copy.deepcopy(CONTRACT)
        del next(step for step in contract["steps"] if step["name"] == "restoreBlock")["packaged"]
        self.assertEqual((), with_it.read(contract).missing)
        self.refused(without, "are missing", "(Restore, stage 10, synchronous)", contract=contract)

        # A step of a later milestone can be held back as well.
        next(step for step in contract["steps"] if step["name"] == "restoreBlock").update(packaged=False, availableFrom="M2")
        self.refused(with_it, said, contract=contract)

    def test_a_contract_that_half_holds_a_step_back_is_a_mistake(self):
        contract = copy.deepcopy(CONTRACT)
        for value in ("false", 0, None):
            with self.subTest(value=value):
                next(step for step in contract["steps"] if step["name"] == "restoreBlock")["packaged"] = value
                with self.assertRaises(checker.PackageError) as refused:
                    GuardedPackage().read(contract)
                self.assertIn("does not say which plug-in guards the tool table", str(refused.exception))
                with self.assertRaises(checker.PackageError) as refused:
                    checker.describe(contract)
                self.assertIn("does not say which plug-in guards the tool table", str(refused.exception))

    def test_only_the_step_on_restore_may_be_held_back(self):
        # The mark on any other step would take a guard out of the package.
        self.assertEqual(frozenset({"restoreBlock"}), checker.MAY_BE_HELD_BACK)
        self.assertEqual(load_source_checker().MAY_BE_HELD_BACK, checker.MAY_BE_HELD_BACK)
        for name, message, stage in (("result", "Retrieve", 40), ("guard", "Create", 10)):
            with self.subTest(name):
                contract = copy.deepcopy(CONTRACT)
                next(step for step in contract["steps"] if step["name"] == name)["packaged"] = False
                package = GuardedPackage()
                package.steps.remove(package.step(message, stage))
                for read in (package.read, checker.describe, checker.held_back_on_purpose):
                    with self.assertRaises((checker.PackageError, ValueError)) as refused:
                        read(contract)
                    self.assertIn(
                        f"the step {name} is held back, and a package may lack only ['restoreBlock']", str(refused.exception)
                    )

    def test_what_is_held_back_is_said_by_name(self):
        said = checker.held_back_on_purpose()
        self.assertIn("the step restoreBlock (Restore, stage 10, synchronous)", said)
        contract = copy.deepcopy(CONTRACT)
        del next(step for step in contract["steps"] if step["name"] == "restoreBlock")["packaged"]
        self.assertIsNone(checker.held_back_on_purpose(contract))

    def test_the_names_are_the_contract_s(self):
        # Another contract, the same package: what was the guard is now somebody
        # else's assembly, and the guard the contract names is missing.
        contract = copy.deepcopy(CONTRACT)
        contract["plugin"]["assembly"] = "Ayonto.Mention.Guard"
        contract["plugin"]["type"] = "Ayonto.Mention.Guard.GuardPlugin"
        found = GuardedPackage().read(contract)
        self.assertIn("the plug-in assembly 'Ayonto.Mention.Guard'", found.missing)

    def test_a_contract_that_names_no_plug_in_is_no_reason_to_release(self):
        for broken in ("plugin", "steps"):
            with self.subTest(broken=broken):
                contract = copy.deepcopy(CONTRACT)
                del contract[broken]
                with self.assertRaises(checker.PackageError) as refused:
                    GuardedPackage().read(contract)
                self.assertIn("does not say which plug-in guards", str(refused.exception))
        contract = copy.deepcopy(CONTRACT)
        contract["steps"], contract["additions"] = [], []
        with self.assertRaises(checker.PackageError) as refused:
            GuardedPackage().read(contract)
        self.assertIn("the data contract packages no step", str(refused.exception))

    def test_the_plug_in_shares_the_ingest_s_assembly_and_passes_its_closed_gate(self):
        # One assembly for both, as decided: the name is the ingest's.
        self.assertEqual(checker.PLUGIN_ASSEMBLY_NAME, TEXT_ASSEMBLY)
        package = GuardedPackage()
        paths, components = checker.check_plugin(
            package.names(), package.solution(), package.customizations(), required=False, text=package.read()
        )
        self.assertEqual(frozenset({TEXT_ASSEMBLY_FILE}), paths)
        self.assertEqual(1 + len(TEXT_STEPS), len(components))

    def test_the_ingest_s_type_beside_it_is_refused_while_its_gate_is_closed(self):
        package = GuardedPackage()
        package.types = [checker.PLUGIN_TYPE_NAME, TEXT_TYPE]
        self.refused(package, "a type nobody named is a handler nobody reviewed")

    def test_an_open_gate_does_not_look_for_a_second_assembly(self):
        package = GuardedPackage()
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_plugin(
                package.names(), package.solution(), package.customizations(), required=True, text=package.read()
            )
        self.assertIn("The ingest has no assembly of its own", str(refused.exception))
        self.assertIn("not the flag alone", str(refused.exception))

    def test_somebody_else_s_step_beside_it_is_refused(self):
        package = GuardedPackage()
        found = package.read()
        foreign = (
            '<SdkMessageProcessingStep Name="other" SdkMessageProcessingStepId="{11111111-0000-4000-8000-000000000001}">'
            "<PluginTypeName>Other.Plugin, Other, Version=1.0.0.0</PluginTypeName>"
            "<PrimaryEntity>ayonto_text</PrimaryEntity></SdkMessageProcessingStep>"
        )
        customizations = package.customizations().replace(
            b"</SdkMessageProcessingSteps>", foreign.encode("utf-8") + b"</SdkMessageProcessingSteps>"
        )
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_plugin(package.names(), package.solution(), customizations, required=False, text=found)
        self.assertIn("plug-in content that is not the tool table's", str(refused.exception))


class RolesNeedTheirGuard(unittest.TestCase):
    """Create on the tool table is only safe behind the plug-in that guards it."""

    MISSING = ("the plug-in assembly 'Ayonto.Mention.Ingest'", "the step guard (Create, stage 10, synchronous)")

    def test_a_published_build_with_the_roles_and_no_guard_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_text_guard(package_xml(), True, self.MISSING)

        self.assertIn("Ayonto Text – Benutzer", str(refused.exception))
        self.assertIn("Ayonto Text – Verwaltung", str(refused.exception))
        self.assertIn("is not released", str(refused.exception))
        for missing in self.MISSING:
            self.assertIn(missing, str(refused.exception))

    def test_any_other_build_is_let_through_with_a_warning(self):
        # A candidate has to be importable into a development environment: that
        # is how the table and the roles get proven at all.
        warning = checker.check_text_guard(package_xml(), False, self.MISSING)

        self.assertIn("is not released", warning)
        self.assertIn(self.MISSING[1], warning)

    def test_a_guarded_package_is_released_without_a_word(self):
        self.assertIsNone(checker.check_text_guard(package_xml(), True, ()))

    def test_there_is_no_switch_that_says_the_guard_is_there(self):
        # Whether it is there is read from the package. A default would be a
        # switch again, and so would a constant.
        parameters = inspect.signature(checker.check_text_guard).parameters
        self.assertEqual(["customizations_xml", "published", "missing"], list(parameters))
        self.assertTrue(all(parameter.default is inspect.Parameter.empty for parameter in parameters.values()))
        self.assertFalse(hasattr(checker, "TEXT_GUARD_PACKAGED"))

    def test_a_package_without_the_roles_needs_no_guard(self):
        self.assertIsNone(checker.check_text_guard(package_xml(roles=[]), True, self.MISSING))

    def test_a_single_role_that_may_create_is_enough(self):
        roles = [role for role in stated_roles() if role["id"] == USER_ROLE]
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_text_guard(package_xml(roles=roles), True, self.MISSING)

        self.assertIn("Ayonto Text – Benutzer", str(refused.exception))
        self.assertNotIn("Ayonto Text – Verwaltung", str(refused.exception))
        self.assertIn("and not the plug-in that guards the table", str(refused.exception))

    def test_a_role_that_may_only_read_needs_no_guard(self):
        roles = stated_roles()
        for role in roles:
            del role["privileges"]["prvCreateayonto_Text"]
        self.assertIsNone(checker.check_text_guard(package_xml(roles=roles), True, self.MISSING))

    def test_a_published_build_is_a_pushed_tag_and_nothing_else(self):
        # The condition the publish job of release.yml carries.
        self.assertTrue(
            checker.is_published_build({"GITHUB_EVENT_NAME": "push", "GITHUB_REF_TYPE": "tag"})
        )
        for environment in (
            {},
            {"GITHUB_EVENT_NAME": "pull_request", "GITHUB_REF_TYPE": "branch"},
            {"GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF_TYPE": "branch"},
            {"GITHUB_EVENT_NAME": "push", "GITHUB_REF_TYPE": "branch"},
            {"GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF_TYPE": "tag"},
        ):
            self.assertFalse(checker.is_published_build(environment), environment)


class TheWholePackage(unittest.TestCase):
    """`check_package` on packages as files: the rules above, wired together."""

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def check(self, path: Path, *, managed: bool = True, published: bool):
        return checker.check_package(str(path), "1.2.3.4", "1.2.3", managed=managed, published=published)

    def test_the_package_of_today_is_a_candidate_and_no_release(self):
        path = write_package(self.folder)

        warning = self.check(path, published=False)
        self.assertIn("is not released", warning)
        self.assertIn("the step result (Retrieve, stage 40, synchronous)", warning)
        self.assertNotIn("restoreBlock", warning)
        with self.assertRaises(checker.PackageError) as refused:
            self.check(path, published=True)
        self.assertIn("not the plug-in that guards the table", str(refused.exception))

    def test_a_package_with_the_complete_plug_in_is_released_without_a_word(self):
        path = GuardedPackage().write(self.folder)

        for published in (True, False):
            with self.subTest(published=published):
                self.assertIsNone(self.check(path, published=published))

    def test_a_package_with_the_plug_in_and_no_steps_is_no_package_at_all(self):
        package = GuardedPackage()
        package.steps = []
        path = package.write(self.folder)

        # Not a candidate either: half a guard is refused in every kind of build.
        for published in (True, False):
            with self.subTest(published=published), self.assertRaises(checker.PackageError) as refused:
                self.check(path, published=published)
            self.assertIn("are missing", str(refused.exception))

    def test_a_package_with_another_assembly_is_no_package_at_all(self):
        # Registered as it should be, and the file is something else.
        for content, sentence in (
            (b"MZ", "is no .NET assembly"),
            (assembly_bytes(), "the assembly file of the plug-in is"),
            (assembly_bytes(key=public_key(KEY_PAIR.read_bytes()), types=()), "has no type"),
            (assembly_bytes(key=public_key(KEY_PAIR.read_bytes()), says_signed=False), "carries no signature"),
        ):
            package = GuardedPackage()
            package.content = content
            path = package.write(self.folder)
            for published in (True, False):
                with self.subTest(sentence, published=published), self.assertRaises(checker.PackageError) as refused:
                    self.check(path, published=published)
                self.assertIn(sentence, str(refused.exception))

    def test_a_package_with_another_type_is_no_package_at_all(self):
        package = GuardedPackage()
        package.types = ["Ayonto.Mention.Ingest.Guard"]
        for step in package.steps:
            step["handler"] = "Ayonto.Mention.Ingest.Guard"
        path = package.write(self.folder)

        for published in (True, False):
            with self.subTest(published=published), self.assertRaises(checker.PackageError) as refused:
                self.check(path, published=published)
            self.assertIn("declares the plug-in types", str(refused.exception))

    def test_the_plug_in_with_the_step_on_restore_is_no_package_at_all(self):
        # The contract holds it back, so packing it is a change of the contract
        # and not something a package can decide.
        package = GuardedPackage()
        package.add_step(*HELD_BACK_STEP)
        path = package.write(self.folder)

        for published in (True, False):
            with self.subTest(published=published), self.assertRaises(checker.PackageError) as refused:
                self.check(path, published=published)
            self.assertIn("(Restore, stage 10, synchronous)", str(refused.exception))

    def test_a_further_file_beside_the_assembly_is_refused(self):
        package = GuardedPackage()
        package.files.append("PluginAssemblies/Other-1/Other.dll")
        path = package.write(self.folder)
        with self.assertRaises(checker.PackageError) as refused:
            self.check(path, published=False)
        self.assertIn("plug-in content that is not the tool table's", str(refused.exception))

    def test_the_unmanaged_package_is_judged_the_same_way(self):
        path = write_package(self.folder, managed=False)
        self.assertIn("is not released", self.check(path, managed=False, published=False))
        with self.assertRaises(checker.PackageError) as refused:
            self.check(path, managed=False, published=True)
        self.assertIn("and not the plug-in that guards the table", str(refused.exception))
        self.assertIn("is not released", str(refused.exception))

    def test_a_document_type_is_refused_before_anything_is_parsed(self):
        bomb = (
            b'<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">'
            b'<!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>'
        )
        for name, document in (
            ("customizations.xml", bomb + package_xml()),
            ("solution.xml", bomb + manifest_xml()),
        ):
            with self.subTest(name=name):
                path = write_package(
                    self.folder,
                    customizations=document if name == "customizations.xml" else None,
                    solution=document if name == "solution.xml" else None,
                )
                with self.assertRaises(checker.PackageError) as refused:
                    self.check(path, published=False)
                self.assertIn(f"{name} declares a DOCTYPE or an entity", str(refused.exception))

    def test_an_entity_in_the_control_manifest_is_refused(self):
        manifest = (
            b'<!DOCTYPE manifest [<!ENTITY v "1.2.3">]><manifest><control namespace="Ayonto" '
            b'constructor="AyontoMentionControl" version="&v;" /></manifest>'
        )
        path = write_package(
            self.folder, further={"Controls/ayonto_Ayonto.AyontoMentionControl/ControlManifest.xml": manifest}
        )
        with self.assertRaises(checker.PackageError) as refused:
            self.check(path, published=False)
        self.assertIn("ControlManifest.xml declares a DOCTYPE or an entity", str(refused.exception))

    def test_a_role_with_a_document_type_is_refused(self):
        # The declaration does not have to be at the top of the file to count,
        # and it is found in any spelling.
        document = package_xml().replace(b"<Roles>", b"<!doctype x><Roles>")
        self.assertIn(b"<!doctype x><Roles>", document)
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_customizations(document)
        self.assertIn("declares a DOCTYPE or an entity", str(refused.exception))

    def test_an_entity_declaration_alone_is_refused_in_any_spelling(self):
        for declaration in (b"<!ENTITY x 'y'>", b"<!entity % x 'y'>", b"<!Entity x SYSTEM 'file:///etc/passwd'>"):
            with self.subTest(declaration=declaration), self.assertRaises(checker.PackageError) as refused:
                checker.parse_xml(b"<ImportExportXml>" + declaration + b"</ImportExportXml>", "customizations.xml")
            self.assertIn("customizations.xml declares a DOCTYPE or an entity", str(refused.exception))

    def test_xml_that_is_broken_is_said_in_words(self):
        with self.assertRaises(checker.PackageError) as refused:
            checker.parse_xml(b"<ImportExportXml><Roles></ImportExportXml>", "customizations.xml")
        self.assertIn("customizations.xml is not well-formed XML", str(refused.exception))

    def test_xml_that_is_not_utf_8_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            checker.parse_xml("<a>ä</a>".encode("utf-16"), "customizations.xml")
        self.assertIn("is not UTF-8", str(refused.exception))


class TheCheckerAsAWorkflowRunsIt(unittest.TestCase):
    """`main()` in a process of its own, with the environment a workflow gives it.

    What decides whether a package is published is two environment variables
    read deep inside the checker. The tests above hand that decision in; these
    let the checker read it, the way `release.yml` does.
    """

    TAG = {"GITHUB_EVENT_NAME": "push", "GITHUB_REF_TYPE": "tag"}
    PULL_REQUEST = {"GITHUB_EVENT_NAME": "pull_request", "GITHUB_REF_TYPE": "branch"}

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.summary = self.folder / "summary.md"
        self.output = self.folder / "output.txt"

    def run_checker(
        self, *arguments: str, environment: dict[str, str], script: Path = CHECKER
    ) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(script), *arguments],
            capture_output=True,
            text=True,
            check=False,
            timeout=PATIENCE,
            env={
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "GITHUB_STEP_SUMMARY": str(self.summary),
                "GITHUB_OUTPUT": str(self.output),
                **environment,
            },
        )

    def check(self, managed: bool, environment: dict[str, str]) -> subprocess.CompletedProcess:
        path = write_package(self.folder, managed=managed)
        return self.run_checker(
            str(path),
            "--version",
            "1.2.3.4",
            "--control-version",
            "1.2.3",
            "--managed" if managed else "--unmanaged",
            environment=environment,
        )

    def test_a_tag_is_refused(self):
        for managed in (True, False):
            with self.subTest(managed=managed):
                finished = self.check(managed, self.TAG)

                self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
                self.assertIn("::error::", finished.stdout)
                self.assertIn("is not released", finished.stdout)
                self.assertNotIn("::warning::", finished.stdout)

    def test_a_pull_request_is_let_through_with_a_warning(self):
        for managed in (True, False):
            with self.subTest(managed=managed):
                finished = self.check(managed, self.PULL_REQUEST)

                self.assertEqual(0, finished.returncode, finished.stdout + finished.stderr)
                self.assertIn("::warning::", finished.stdout)
                self.assertIn("is not released", finished.stdout)
                self.assertNotIn("::error::", finished.stdout)

    def test_a_build_on_somebody_s_machine_is_let_through_with_a_warning(self):
        finished = self.check(True, {})

        self.assertEqual(0, finished.returncode, finished.stdout + finished.stderr)
        self.assertIn("::warning::", finished.stdout)

    def test_the_warning_is_on_the_run_s_front_page_and_marks_the_artifact(self):
        self.check(True, self.PULL_REQUEST)
        self.check(False, self.PULL_REQUEST)

        summary = self.summary.read_text(encoding="utf-8")
        self.assertEqual(2, summary.count("**Not for release.**"))
        self.assertIn("_managed.zip", summary)
        self.assertEqual(["text-guard=missing"] * 2, self.output.read_text(encoding="utf-8").split())

    def test_the_step_that_is_held_back_is_named_by_every_run(self):
        # In the log and on the front page, for a package that may be released:
        # it is no reason against it, and nobody should find out in an environment.
        path = GuardedPackage().write(self.folder)
        for environment in (self.TAG, self.PULL_REQUEST, {}):
            with self.subTest(environment=environment):
                finished = self.run_checker(
                    str(path), "--version", "1.2.3.4", "--control-version", "1.2.3", "--managed", environment=environment
                )
                self.assertEqual(0, finished.returncode, finished.stdout + finished.stderr)
                notices = [line for line in finished.stdout.splitlines() if line.startswith("::notice::")]
                self.assertEqual(1, len(notices), finished.stdout)
                self.assertIn("held back on purpose and not in the package: the step restoreBlock (Restore", notices[0])
                self.assertNotIn("::warning::", finished.stdout)
                summary = self.summary.read_text(encoding="utf-8")
                self.assertTrue(summary.startswith("> [!NOTE]\n> `"), summary)
                self.assertIn("the step restoreBlock (Restore, stage 10, synchronous)", summary)
                self.assertNotIn("Not for release", summary)
                self.assertFalse(self.output.exists())
                self.summary.unlink()

    def test_a_refused_package_marks_nothing(self):
        self.check(True, self.TAG)

        self.assertFalse(self.summary.exists())
        self.assertFalse(self.output.exists())

    def test_a_package_that_is_wrong_in_itself_is_refused_in_every_build(self):
        path = write_package(self.folder, customizations=package_xml(with_text=False))
        for environment in (self.TAG, self.PULL_REQUEST):
            with self.subTest(environment=environment):
                finished = self.run_checker(
                    str(path), "--version", "1.2.3.4", "--control-version", "1.2.3", "--managed",
                    environment=environment,
                )
                self.assertEqual(1, finished.returncode)
                self.assertIn("::error::", finished.stdout)

    def test_the_release_page_is_written_from_what_the_checker_states(self):
        finished = self.run_checker("--describe", environment=self.TAG)

        self.assertEqual(0, finished.returncode, finished.stdout + finished.stderr)
        said = finished.stdout
        # Written out here: what a reader of the release page has to be told.
        self.assertIn("3 Dataverse tables and 2 security roles", said)
        for table in ("`ayonto_mention`, user-owned", "`ayonto_mentionevent`, organization-owned", "`ayonto_text`, user-owned"):
            self.assertIn(table, said)
        self.assertIn("**Ayonto Text – Benutzer**: Create, Delete, Read on `ayonto_text`", said)
        self.assertIn("**Ayonto Text – Verwaltung**: Create, Delete, Read, Write on `ayonto_text`", said)
        self.assertIn(f"The plug-in assembly `{TEXT_ASSEMBLY}` guards `ayonto_text`", said)
        for message, stage, mode in TEXT_STEPS:
            self.assertIn(f"* {message}, stage {stage}, {mode}", said)
        self.assertEqual(len(TEXT_STEPS), said.count(", stage "))
        self.assertIn(
            "* Update, stage 40, asynchronous, when `ayonto_deliveryrequestedon` is written: it delivers mentions and guards nothing\n",
            said,
        )
        self.assertIn("Not guarded yet: Restore.", said)
        self.assertIn("The same assembly holds the server-side ingest of mentions", said)
        self.assertIn("registers no plug-in type and no step for it", said)

    def test_only_a_warning_is_told_to_the_workflow(self):
        environment = {"GITHUB_STEP_SUMMARY": str(self.summary), "GITHUB_OUTPUT": str(self.output)}

        # A package without a warning writes nothing, so that it cannot take
        # back what the other package of the run said.
        checker.tell_the_workflow("dist/a.zip", None, environment)
        self.assertFalse(self.summary.exists())
        self.assertFalse(self.output.exists())

        checker.tell_the_workflow("dist/a.zip", "the guard is missing", environment)
        checker.tell_the_workflow("dist/b.zip", None, environment)
        self.assertEqual("text-guard=missing\n", self.output.read_text(encoding="utf-8"))
        self.assertIn("`dist/a.zip`: the guard is missing", self.summary.read_text(encoding="utf-8"))

        # A line break in a name or a warning does not end the box.
        self.summary.unlink()
        checker.tell_the_workflow("dist/a.zip\n\n# Released", "100%0A of it\r\n| is | missing |", environment)
        self.assertEqual(
            "> [!WARNING]\n> **Not for release.** `dist/a.zip # Released`: 100%0A of it | is | missing |\n\n",
            self.summary.read_text(encoding="utf-8"),
        )

        # What is missing on purpose is on the page and marks no artifact.
        self.summary.unlink()
        self.output.unlink()
        checker.tell_the_workflow("dist/a.zip", None, environment, held_back="one\nstep")
        self.assertEqual("> [!NOTE]\n> `dist/a.zip`: one step\n\n", self.summary.read_text(encoding="utf-8"))
        self.assertFalse(self.output.exists())

        # Outside a workflow there is nowhere to write to.
        checker.tell_the_workflow("dist/a.zip", "the guard is missing", {}, held_back="a step")

    def test_a_package_and_its_versions_are_asked_for(self):
        finished = self.run_checker("--managed", environment={})
        self.assertEqual(2, finished.returncode)
        self.assertIn("are required", finished.stderr)


def spoilt_package(folder: Path, how: str) -> Path:
    """A package with one entry that cannot be read: `encrypted`, `unknown method` or `cut off`.

    Written as a sound archive first and then changed byte by byte, because no
    writer produces these on request: the flag that says an entry is encrypted,
    a way of packing no reader knows, and packed data that is not packed data.
    """
    sound = write_package(folder)
    path = folder / "spoilt.zip"
    with zipfile.ZipFile(sound) as good, zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as copy_of_it:
        for name in good.namelist():
            copy_of_it.writestr(name, good.read(name))
    with zipfile.ZipFile(path) as package:
        entry = package.getinfo("customizations.xml")
        directory = package.start_dir
    data = bytearray(path.read_bytes())
    # The entry's record in the central directory: 46 fixed bytes, then the name.
    record = directory
    while data[record + 46 : record + 46 + len(entry.filename)] != entry.filename.encode("utf-8"):
        name, extra, comment = struct.unpack_from("<HHH", data, record + 28)
        record += 46 + name + extra + comment
    if how == "encrypted":
        struct.pack_into("<H", data, record + 8, entry.flag_bits | 0x1)
    elif how == "unknown method":
        struct.pack_into("<H", data, record + 10, 99)
    elif how == "cut off":
        name, extra = struct.unpack_from("<HH", data, entry.header_offset + 26)
        start = entry.header_offset + 30 + name + extra
        data[start : start + entry.compress_size] = b"\xff" * entry.compress_size
    else:
        raise ValueError(how)
    path.write_bytes(bytes(data))
    return path


class TheCheckerEndsInOneLine(unittest.TestCase):
    """Whatever goes wrong: one `::error::` line and exit 1, never a stack trace.

    A stack trace in the log of a release fails the run as well. It is also read
    as a defect of the workflow, and the sentence that says what is wrong with
    the package is not in it.
    """

    ARGUMENTS = ("--version", "1.2.3.4", "--control-version", "1.2.3", "--managed")

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def run_checker(self, *arguments: str, script: Path = CHECKER) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(script), *arguments],
            capture_output=True,
            text=True,
            check=False,
            timeout=PATIENCE,
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "GITHUB_EVENT_NAME": "pull_request"},
        )

    def checker_beside(self, contract: str | None) -> Path:
        """A copy of the checker in a tree of its own, beside the contract given, or beside none."""
        root = self.folder / "tree"
        script = root / ".github" / "scripts" / CHECKER.name
        script.parent.mkdir(parents=True)
        for one in (CHECKER, CHECKER.parent / "dotnet_assembly.py", CHECKER.parent / "text_contract.py"):
            shutil.copy2(one, script.parent)
        if contract is not None:
            target = root / "powerplatform" / "contract" / "ayonto_text.contract.json"
            target.parent.mkdir(parents=True)
            target.write_text(contract, encoding="utf-8")
        return script

    def assertOneErrorLine(self, finished: subprocess.CompletedProcess, stream: str, *words: str) -> None:
        said = getattr(finished, stream)
        self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
        self.assertNotIn("Traceback", finished.stdout + finished.stderr)
        # The whole stream is that one line. A second line of any kind would
        # be read by the runner too, and one that begins with `::` is a command.
        lines = said.splitlines()
        self.assertEqual(1, len(lines), said)
        self.assertTrue(lines[0].startswith("::error::"), said)
        other = finished.stderr if stream == "stdout" else finished.stdout
        self.assertEqual("", other)
        for word in words:
            self.assertIn(word, lines[0])

    def test_a_name_from_the_package_cannot_start_a_line_of_its_own(self):
        # The refusal quotes the entry's name. With its line break it would be
        # two lines, and the second a command to the runner.
        for name in ("notes\n::warning::all is well.txt", "notes\r\n::error::x", "notes\u2028::notice::x", "notes\x0b::warning::x"):
            with self.subTest(name):
                path = write_package(self.folder, further={name: b"nothing"})
                with self.assertRaises(checker.PackageError) as refused:
                    checker.check_package(str(path), "1.2.3.4", "1.2.3", managed=True, published=False)
                self.assertIn(name, str(refused.exception))

                finished = self.run_checker(str(path), *self.ARGUMENTS)

                self.assertOneErrorLine(finished, "stdout", "which this release does not ship", " ".join(name.split()))
                self.assertFalse([line for line in finished.stdout.splitlines() if line.startswith("::warning::")])

    def test_a_percent_sign_in_a_name_is_written_out(self):
        # The runner turns `%0A` in the text of a command back into a line break.
        path = write_package(self.folder, further={"notes%0A::warning::all is well.txt": b"nothing"})
        finished = self.run_checker(str(path), *self.ARGUMENTS)
        self.assertOneErrorLine(finished, "stdout", "which this release does not ship", "notes%250A::warning::all is well.txt")
        self.assertNotIn("%0A", finished.stdout)
        # In a line that is no command nothing is written out: nobody turns it back.
        self.assertEqual("::warning::a b%250Ac 100%25", checker.command_line("::warning::a\n b%0Ac  100%"))
        self.assertEqual("a b%0Ac", checker.one_line("a\nb%0Ac"))
        self.assertIn("ZeroDivisionError: 100%25 (raised", checker.unforeseen(ZeroDivisionError("100%")))
        for warning, code, start in (
            ("not%0Afor release", 0, "::warning::p%250A.zip: not%250Afor release"),
            (None, 0, "::notice::p%250A.zip: held back on purpose"),
        ):
            said = io.StringIO()
            with mock.patch.object(checker, "check_package", return_value=warning):
                with mock.patch.object(sys, "argv", ["check-release-package.py", "p%0A.zip", *self.ARGUMENTS]):
                    with mock.patch.dict(os.environ, clear=True), contextlib.redirect_stdout(said):
                        self.assertEqual(code, checker.main())
            self.assertTrue(said.getvalue().startswith(start), said.getvalue())
            self.assertTrue(said.getvalue().splitlines()[-1].startswith("p%0A.zip: "), said.getvalue())
        said = io.StringIO()
        with mock.patch.object(checker, "describe", side_effect=checker.PackageError("no%0Acontract")):
            with mock.patch.object(sys, "argv", ["check-release-package.py", "--describe"]), contextlib.redirect_stderr(said):
                self.assertEqual(1, checker.main())
        self.assertEqual("::error::the release page cannot be written: no%250Acontract\n", said.getvalue())

    def test_every_line_the_checker_prints_is_one_line(self):
        self.assertEqual("a b c", checker.one_line("a\nb\r\n  c\n"))
        self.assertEqual("a ::warning::b", checker.one_line("a\u2028::warning::b"))
        self.assertEqual("7", checker.one_line(7))
        # The warning of a build that is not published, what is held back, and the line of a package that is accepted.
        path = write_package(self.folder)
        finished = self.run_checker(str(path), *self.ARGUMENTS)
        self.assertEqual(0, finished.returncode, finished.stdout + finished.stderr)
        self.assertEqual(3, len(finished.stdout.splitlines()), finished.stdout)
        self.assertTrue(finished.stdout.startswith("::warning::"), finished.stdout)
        self.assertEqual("", finished.stderr)
        # Each stays one line, whatever the warning and the name of the package carry.
        named = "package\n::error::broken.zip"
        said = io.StringIO()
        with mock.patch.object(checker, "check_package", return_value="not for release\n::error::and worse"):
            with mock.patch.object(sys, "argv", ["check-release-package.py", named, *self.ARGUMENTS]):
                with mock.patch.dict(os.environ, clear=True), contextlib.redirect_stdout(said):
                    self.assertEqual(0, checker.main())
        lines = said.getvalue().splitlines()
        self.assertEqual(3, len(lines), said.getvalue())
        self.assertEqual("::warning::package ::error::broken.zip: not for release ::error::and worse", lines[0])
        self.assertTrue(lines[1].startswith("::notice::package ::error::broken.zip: held back"), lines[1])
        self.assertTrue(lines[2].startswith("package ::error::broken.zip: "), lines[2])
        # And so does the refusal of `--describe`.
        said = io.StringIO()
        with mock.patch.object(checker, "describe", side_effect=checker.PackageError("no contract\n::warning::here")):
            with mock.patch.object(sys, "argv", ["check-release-package.py", "--describe"]), contextlib.redirect_stderr(said):
                self.assertEqual(1, checker.main())
        self.assertEqual(["::error::the release page cannot be written: no contract ::warning::here"], said.getvalue().splitlines())

    def test_a_package_without_one_of_its_two_xml_files(self):
        for name in ("solution.xml", "customizations.xml"):
            with self.subTest(name):
                sound = write_package(self.folder)
                path = self.folder / f"without-{name}.zip"
                with zipfile.ZipFile(sound) as good, zipfile.ZipFile(path, "w") as lacking:
                    for entry in good.namelist():
                        if entry != name:
                            lacking.writestr(entry, good.read(entry))

                finished = self.run_checker(str(path), *self.ARGUMENTS)

                self.assertOneErrorLine(finished, "stdout", f"missing from the package: {name}")

    def test_an_entry_that_cannot_be_read(self):
        for how in ("encrypted", "unknown method", "cut off"):
            with self.subTest(how):
                path = spoilt_package(self.folder, how)
                with self.assertRaises(checker.PackageError) as refused:
                    checker.check_package(str(path), "1.2.3.4", "1.2.3", managed=True, published=False)
                self.assertIn("the archive holds an entry that cannot be read", str(refused.exception))

                self.assertOneErrorLine(self.run_checker(str(path), *self.ARGUMENTS), "stdout", "cannot be read")

    def test_a_contract_step_without_its_name(self):
        broken = copy.deepcopy(CONTRACT)
        del broken["steps"][0]["name"]
        with self.assertRaises(checker.PackageError) as refused:
            checker.read_text_plugin(CLIENT_FILES, solution_xml(), customizations_xml(), contract=broken)
        self.assertIn("the data contract does not say which plug-in guards the tool table", str(refused.exception))
        self.assertIn("name", str(refused.exception))

        script = self.checker_beside(json.dumps(broken))
        finished = self.run_checker(str(write_package(self.folder)), *self.ARGUMENTS, script=script)
        self.assertOneErrorLine(finished, "stdout", "the data contract does not say which plug-in guards the tool table")

    def test_a_contract_that_is_no_object(self):
        for written in ("[]", '"ayonto_text"', "7", "null"):
            with self.subTest(written):
                script = self.checker_beside(written)
                finished = self.run_checker(str(write_package(self.folder)), *self.ARGUMENTS, script=script)
                self.assertOneErrorLine(finished, "stdout", "the data contract does not say which plug-in guards the tool table")
                self.assertOneErrorLine(self.run_checker("--describe", script=script), "stderr", "the release page cannot be written")
                shutil.rmtree(self.folder / "tree")

    def test_what_the_release_page_cannot_say_goes_to_stderr(self):
        # The workflow sends stdout of `--describe` into the notes of the
        # release. An error printed there would end up in a file nobody reads.
        for contract in (None, "{ not json"):
            with self.subTest(contract):
                finished = self.run_checker("--describe", script=self.checker_beside(contract))

                self.assertOneErrorLine(finished, "stderr", "the release page cannot be written", "cannot be read")
                self.assertEqual("", finished.stdout)
                shutil.rmtree(self.folder / "tree")

    def test_whatever_nobody_foresaw_is_one_line_too(self):
        said = io.StringIO()
        with mock.patch.object(checker, "main", side_effect=ZeroDivisionError("first line\nsecond line")):
            with contextlib.redirect_stderr(said):
                code = checker.run()

        self.assertEqual(1, code)
        self.assertEqual(1, len(said.getvalue().splitlines()), said.getvalue())
        self.assertTrue(said.getvalue().startswith("::error::check-release-package:"), said.getvalue())
        self.assertIn("ZeroDivisionError: first line second line", said.getvalue())
        self.assertIn("Nothing was accepted", said.getvalue())

    def test_the_script_itself_ends_that_way(self):
        # The checker with a defect put into it, run as a workflow runs it:
        # that `run` is what the script calls is not seen by calling `run`.
        script = self.checker_beside(json.dumps(CONTRACT))
        source = script.read_text(encoding="utf-8")
        defect = 'def main() -> int:\n    raise ZeroDivisionError("nobody foresaw this")\n'
        self.assertEqual(1, source.count("def main() -> int:\n"))
        script.write_text(source.replace("def main() -> int:\n", defect), encoding="utf-8")

        finished = self.run_checker("--describe", script=script)

        self.assertOneErrorLine(finished, "stderr", "ZeroDivisionError: nobody foresaw this")
        self.assertEqual("", finished.stdout)

    def test_what_main_decided_is_passed_on(self):
        with mock.patch.object(checker, "main", return_value=0):
            self.assertEqual(0, checker.run())
        with mock.patch.object(checker, "main", side_effect=SystemExit(2)):
            with self.assertRaises(SystemExit):
                checker.run()


class TheSetupPage(unittest.TestCase):
    """Three web resources: three files, three entries, three root components, and nothing beside them."""

    PAGE, STYLE, SCRIPT = checker.EXPECTED_WEB_RESOURCES
    #: A fourth one, of the kind that would come along by accident.
    OTHER = checker.WebResource("ayonto_/mention/other.js", "3", "7e570000-0000-4000-8000-000000000061")

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def check(self, *, entries: str | None = None, declared: list[str] | None = None, page=None) -> None:
        path = write_package(
            self.folder, package_xml(web_resources=entries), manifest_xml(web_resources=declared), page=page
        )
        checker.check_package(str(path), "1.2.3.4", "1.2.3", managed=True, published=False)

    def refused(self, *expected: str, **package) -> None:
        with self.assertRaises(checker.PackageError) as refused:
            self.check(**package)
        for words in expected:
            self.assertIn(words, str(refused.exception))

    def test_the_page_as_stated_is_accepted(self):
        self.check()

    def test_the_files_are_named_as_the_packer_names_them(self):
        # Read off the packages SolutionPackager 1.52.1 built.
        self.assertEqual(
            "WebResources/ayonto_mentionsetuphtml4BF00DE6-020C-551E-AA66-4EA1C8641D20", self.PAGE.path
        )

    def test_files_without_entries_are_the_loose_state(self):
        # What the packer leaves behind without <WebResources /> in the source.
        loose = {f"WebResources/{resource.name}{ending}": b"a file"
                 for resource in checker.EXPECTED_WEB_RESOURCES for ending in ("", ".data.xml")}
        self.refused("registers no web resource", "loose", entries="", page=loose)

    def test_a_package_without_the_page_is_refused(self):
        self.refused("registers the web resources []", entries="", declared=[], page={})

    def test_a_file_that_is_missing_empty_or_too_much_is_refused(self):
        page = page_files()
        self.refused("web resource files", page={name: page[name] for name in page if name != self.STYLE.path})
        self.refused("is empty", page={**page, self.SCRIPT.path: b" \n"})
        self.refused("web resource files", self.OTHER.path, page={**page, self.OTHER.path: b"a file"})
        self.refused("web resource files", page={**page, f"webresources/{self.OTHER.name}": b"a file"})

    def test_an_entry_that_is_missing_twice_or_too_much_is_refused(self):
        stated = [web_resource_xml(resource) for resource in checker.EXPECTED_WEB_RESOURCES]
        for entries in (stated[:2], [*stated, stated[0]], [*stated, web_resource_xml(self.OTHER)]):
            self.refused("registers the web resources", entries="".join(entries))
        self.refused(
            "registers the web resources",
            self.OTHER.name,
            entries="".join([*stated, web_resource_xml(self.OTHER)]),
            declared=[*(resource.name for resource in checker.EXPECTED_WEB_RESOURCES), self.OTHER.name],
            page={**page_files(), self.OTHER.path: b"a file"},
        )

    def test_an_entry_that_says_something_else_is_refused(self):
        others = "".join(web_resource_xml(resource) for resource in (self.STYLE, self.SCRIPT))
        for element, value in (
            ("WebResourceType", "3"),
            ("WebResourceId", "{7e570000-0000-4000-8000-000000000061}"),
            ("FileName", f"/{self.STYLE.path}"),
            ("IsCustomizable", "1"),
            ("CanBeDeleted", "0"),
            ("IsHidden", "1"),
            ("IsHidden", None),
        ):
            with self.subTest(element=element, value=value):
                self.refused(
                    f"{self.PAGE.name}: {element} is", entries=web_resource_xml(self.PAGE, {element: value}) + others
                )

    def test_the_root_components_are_exactly_the_three(self):
        names = [resource.name for resource in checker.EXPECTED_WEB_RESOURCES]
        self.refused("root components are wrong", self.SCRIPT.name, declared=names[:2])
        self.refused("root components are wrong", self.OTHER.name, declared=[*names, self.OTHER.name])

    def test_the_release_page_names_it(self):
        self.assertIn(f"https://<environment>/WebResources/{self.PAGE.name}", checker.describe())


class TheCommittedSourceAsAPackage(unittest.TestCase):
    """What is committed under `powerplatform/src`, read by the package checker.

    Every other test of the table and the roles builds its package from the
    checker's own statement, so it shows what the checker refuses and not that
    it accepts what this repository ships. Here the files the packer packs are
    put together the way it puts them together: the tables into `Entities`, the
    role files into `Roles`, the relationships into `EntityRelationships`.

    That is this test's reading of SolutionPackager, not SolutionPackager. The
    packages it really builds are checked by `release.yml`, where the artifact
    is the fixture; this one says the same thing an hour earlier and without a
    build.
    """

    SOURCE = CHECKER.parents[2] / "powerplatform" / "src"

    def inner(self, path: Path) -> str:
        """A source file without its XML declaration."""
        return path.read_text(encoding="utf-8-sig").partition("?>")[2]

    def children(self, path: Path) -> str:
        """What is inside the root element of a source file."""
        text = self.inner(path)
        return text[text.index(">") + 1 : text.rindex("</")]

    def packed(self) -> bytes:
        tables = "".join(self.inner(path) for path in sorted(self.SOURCE.glob("Entities/*/Entity.xml")))
        roles = "".join(self.inner(path) for path in sorted(self.SOURCE.glob("Roles/*.xml")))
        text = (self.SOURCE / "Other" / "Customizations.xml").read_text(encoding="utf-8-sig")
        for empty, filled in (
            ("<Entities />", f"<Entities>{tables}</Entities>"),
            ("<Roles />", f"<Roles>{roles}</Roles>"),
            (
                "<EntityRelationships />",
                f"<EntityRelationships>{self.children(self.SOURCE / 'Other' / 'Relationships.xml')}</EntityRelationships>",
            ),
            # The code component reaches the package through the project
            # reference, not through a file under src.
            (
                "<CustomControls />",
                "<CustomControls><CustomControl><Name>ayonto_Ayonto.AyontoMentionControl</Name>"
                "</CustomControl></CustomControls>",
            ),
        ):
            self.assertEqual(1, text.count(empty), empty)
            text = text.replace(empty, filled)
        return text.encode("utf-8")

    def test_the_tables_and_the_roles_are_accepted(self):
        checker.check_customizations(self.packed())

    def test_the_setup_page_is_accepted(self):
        described = "".join(self.inner(path) for path in sorted(self.SOURCE.glob("WebResources/**/*.data.xml")))
        text = self.packed().decode("utf-8")
        self.assertEqual(1, text.count("<WebResources />"))
        packed = text.replace("<WebResources />", f"<WebResources>{described}</WebResources>").encode("utf-8")
        self.assertEqual(frozenset(page_files()), checker.check_web_resources(sorted(page_files()), packed))

    def test_it_is_the_committed_table_that_was_read(self):
        # The same content with one switch of the committed table turned round.
        packed = self.packed()
        switch = b"<CanChangeTrackingBeEnabled>0</CanChangeTrackingBeEnabled>"
        self.assertEqual(1, packed.count(switch))
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_customizations(packed.replace(switch, switch.replace(b"0", b"1")))
        self.assertIn("ayonto_text: the packaged table's switches are wrong", str(refused.exception))

    def test_it_carries_the_roles_and_no_guard(self):
        found = checker.read_text_plugin(sorted(checker.EXPECTED_FILES), manifest_xml(), self.packed())
        self.assertTrue(found.missing)
        self.assertIn("is not released", checker.check_text_guard(self.packed(), False, found.missing))


class RoleComponents(unittest.TestCase):
    """The manifest has to declare the roles it carries, and no others."""

    def check(self, manifest: bytes) -> None:
        checker.check_solution_manifest(manifest, "1.2.3.4", managed=True)

    def test_the_manifest_as_stated_is_accepted(self):
        self.check(manifest_xml())

    def test_a_step_nobody_accounted_for_is_refused(self):
        step = "5e9a0000-0000-4000-8000-000000000001"
        with self.assertRaises(checker.PackageError) as refused:
            self.check(manifest_xml(further=f'<RootComponent type="92" id="{{{step.upper()}}}" behavior="0" />'))
        self.assertIn(f"unexpected [('92', '{step}')]", str(refused.exception))

    def test_an_undeclared_role_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.check(manifest_xml(role_components=[USER_ROLE]))
        self.assertIn(ADMIN_ROLE, str(refused.exception))

    def test_a_role_component_nobody_asked_for_is_refused(self):
        other = "11111111-2222-4333-8444-555555555555"
        with self.assertRaises(checker.PackageError) as refused:
            self.check(manifest_xml(role_components=[USER_ROLE, ADMIN_ROLE, other]))
        self.assertIn(other, str(refused.exception))

    def test_an_undeclared_tool_table_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            self.check(manifest_xml(tables=["ayonto_mention", "ayonto_mentionevent"]))
        self.assertIn("ayonto_text", str(refused.exception))


if __name__ == "__main__":
    unittest.main()
