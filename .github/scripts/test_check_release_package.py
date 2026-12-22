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
"""

from __future__ import annotations

import copy
import importlib.util
import json
import unittest
from pathlib import Path

CHECKER = Path(__file__).resolve().parent / "check-release-package.py"


def load_checker():
    """Imports a module whose file name is not an identifier."""
    specification = importlib.util.spec_from_file_location("check_release_package", CHECKER)
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


checker = load_checker()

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

    def test_a_declared_assembly_is_refused_even_with_no_file(self):
        with self.assertRaises(checker.PackageError):
            checker.check_plugin(
                CLIENT_FILES, solution_xml(), customizations_xml([ASSEMBLY]), required=False
            )

    def test_a_plug_in_root_component_is_refused_even_with_no_file(self):
        with self.assertRaises(checker.PackageError):
            checker.check_plugin(
                CLIENT_FILES, solution_xml(*PLUGIN_ROOTS), customizations_xml(), required=False
            )

    def test_the_gate_is_closed_in_the_committed_checker(self):
        # The flag is the whole statement, so the test says it out loud: this
        # release does not package the ingest, and flipping it is a deliberate
        # change that arrives with the registration configuration.
        self.assertFalse(checker.PLUGIN_ASSEMBLY_REQUIRED)


class GateOpen(unittest.TestCase):
    """What the checker will insist on once an assembly may legitimately be packed."""

    def accept(self, names, solution, customizations):
        return checker.check_plugin(names, solution, customizations, required=True)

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
        with self.assertRaises(checker.PackageError):
            self.accept(
                CLIENT_FILES + [ASSEMBLY_PATH],
                solution_xml(*PLUGIN_ROOTS),
                customizations_xml(),
            )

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
) -> str:
    """The smallest packaged table the checker reads, built from its statement."""
    said = column_audit or {}
    names = sorted(columns if columns is not None else table.columns)
    attributes = ""
    for name in names:
        primary = name.lower() == f"{table.logical}id"
        kind = "primarykey" if primary else "lookup" if name == lookup_column else "nvarchar"
        attributes += (
            f'<attribute PhysicalName="{name}">'
            f"<Type>{kind}</Type>"
            f'<IsCustomField>{"0" if primary else "1"}</IsCustomField>'
            f'{flag("IsAuditEnabled", said.get(name, "0"))}'
            "</attribute>"
        )
    if lookup:
        attributes += (
            f'<attribute PhysicalName="{lookup}"><Type>lookup</Type>'
            "<IsCustomField>1</IsCustomField><IsAuditEnabled>0</IsAuditEnabled></attribute>"
        )
    # The platform's columns, for every table whose statement lists them.
    platform = system_columns
    if platform is None:
        platform = SYSTEM_COLUMNS if table.system_columns is not None else []
    for name, kind in platform:
        attributes += (
            f'<attribute PhysicalName="{name}"><Type>{kind}</Type><IsCustomField>0</IsCustomField>'
            f'{flag("IsAuditEnabled", said.get(name, "0"))}</attribute>'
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
    saved = "".join(
        f'<savedquery><LocalizedNames><LocalizedName description="{view}" languagecode="1033" />'
        '</LocalizedNames><fetchxml><fetch><entity name="x"><attribute name="createdon" />'
        "</entity></fetch></fetchxml></savedquery>"
        for view in shown
    )
    owned = table.ownership_mask if ownership == "" else ownership
    return (
        f"<Entity><Name>{table.schema}</Name><EntityInfo><entity Name=\"{table.schema}\">"
        f"<attributes>{attributes}</attributes><EntityKeys>{declared_keys}</EntityKeys>"
        f"<EntitySetName>{table.entity_set}</EntitySetName>"
        f'{flag("IsAuditEnabled", table_audit)}'
        f'{flag("IsRetrieveAuditEnabled", retrieve_audit)}'
        f'{flag("IsRetrieveMultipleAuditEnabled", retrieve_multiple_audit)}'
        f'{flag("OwnershipTypeMask", owned)}'
        f"</entity></EntityInfo><SavedQueries><savedqueries>{saved}</savedqueries></SavedQueries>"
        "</Entity>"
    )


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
        "</CustomControl></CustomControls><SolutionPluginAssemblies />"
        "</ImportExportXml>"
    ).encode("utf-8")


def manifest_xml(role_components: list[str] | None = None, tables: list[str] | None = None) -> bytes:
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
    return (
        "<ImportExportXml><SolutionManifest><UniqueName>AyontoMention</UniqueName>"
        "<Version>1.2.3.4</Version><Managed>1</Managed><Publisher><UniqueName>Ayonto</UniqueName>"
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
        path = CHECKER.parent / "check-solution-source.py"
        specification = importlib.util.spec_from_file_location("check_solution_source", path)
        source = importlib.util.module_from_spec(specification)
        specification.loader.exec_module(source)
        self.assertEqual(
            [tuple(role) for role in source.EXPECTED_ROLES],
            [tuple(role) for role in checker.EXPECTED_ROLES],
        )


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
            "<IsCustomField>0</IsCustomField><IsAuditEnabled>0</IsAuditEnabled></attribute>"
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


class RolesNeedTheirGuard(unittest.TestCase):
    """Create on the tool table is only safe behind the plug-in that guards it."""

    def test_a_published_build_with_the_roles_and_no_guard_is_refused(self):
        with self.assertRaises(checker.PackageError) as refused:
            checker.check_text_guard(package_xml(), published=True, guarded=False)

        self.assertIn("TEXT_GUARD_PACKAGED", str(refused.exception))
        self.assertIn("Ayonto Text – Benutzer", str(refused.exception))
        self.assertIn("Ayonto Text – Verwaltung", str(refused.exception))

    def test_any_other_build_is_let_through_with_a_warning(self):
        # A candidate has to be importable into a development environment: that
        # is how the table and the roles get proven at all.
        warning = checker.check_text_guard(package_xml(), published=False, guarded=False)

        self.assertIn("is not released", warning)

    def test_a_guarded_package_is_released_without_a_word(self):
        self.assertIsNone(
            checker.check_text_guard(package_xml(), published=True, guarded=True, plugin_packaged=True)
        )

    def test_the_guard_cannot_be_declared_packaged_while_no_plug_in_may_be(self):
        # With the plug-in gate closed, every package that carries a plug-in has
        # already been refused. A switch that says the guard is in there anyway
        # would release the roles on its word alone.
        for published in (True, False):
            with self.subTest(published=published), self.assertRaises(checker.PackageError) as refused:
                checker.check_text_guard(
                    package_xml(), published=published, guarded=True, plugin_packaged=False
                )
            self.assertIn("PLUGIN_ASSEMBLY_REQUIRED is False", str(refused.exception))

    def test_the_two_gates_are_closed_together_in_the_committed_checker(self):
        self.assertFalse(checker.TEXT_GUARD_PACKAGED)
        self.assertFalse(checker.PLUGIN_ASSEMBLY_REQUIRED)

    def test_a_package_without_the_roles_needs_no_guard(self):
        self.assertIsNone(
            checker.check_text_guard(package_xml(roles=[]), published=True, guarded=False)
        )

    def test_a_single_role_that_may_create_is_enough(self):
        roles = [role for role in stated_roles() if role["id"] == USER_ROLE]
        with self.assertRaises(checker.PackageError):
            checker.check_text_guard(package_xml(roles=roles), published=True, guarded=False)

    def test_a_role_that_may_only_read_needs_no_guard(self):
        roles = stated_roles()
        for role in roles:
            del role["privileges"]["prvCreateayonto_Text"]
        self.assertIsNone(
            checker.check_text_guard(package_xml(roles=roles), published=True, guarded=False)
        )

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

    def test_the_gate_is_closed_in_the_committed_checker(self):
        # The guard plug-in does not exist yet. Opening this is a deliberate
        # change that arrives with it.
        self.assertFalse(checker.TEXT_GUARD_PACKAGED)


class RoleComponents(unittest.TestCase):
    """The manifest has to declare the roles it carries, and no others."""

    def check(self, manifest: bytes) -> None:
        checker.check_solution_manifest(manifest, "1.2.3.4", managed=True)

    def test_the_manifest_as_stated_is_accepted(self):
        self.check(manifest_xml())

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
