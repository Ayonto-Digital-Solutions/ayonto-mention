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
    declared = ""
    for role in roles:
        privileges = "".join(
            f'<RolePrivilege name="{name}" level="{level}" />'
            for name, level in role["privileges"].items()
        )
        declared += (
            f'<Role id="{{{role["id"]}}}" name="{role["name"]}" isinherited="1">'
            f"<RolePrivileges>{privileges}</RolePrivileges></Role>"
        )
    return f"<Roles>{declared}</Roles>"


def table_xml(
    table,
    *,
    ownership: str | None = None,
    columns: set[str] | None = None,
    audited_table: bool = False,
    audited_column: str | None = None,
    lookup: str | None = None,
    keys: dict | None = None,
    views: list[str] | None = None,
) -> str:
    """The smallest packaged table the checker reads, built from its statement."""
    names = sorted(columns if columns is not None else table.columns)
    attributes = ""
    for name in names:
        primary = name.lower() == f"{table.logical}id"
        attributes += (
            f'<attribute PhysicalName="{name}">'
            f'<Type>{"primarykey" if primary else "nvarchar"}</Type>'
            f'<IsCustomField>{"0" if primary else "1"}</IsCustomField>'
            f'<IsAuditEnabled>{"1" if name == audited_column else "0"}</IsAuditEnabled>'
            "</attribute>"
        )
    if lookup:
        attributes += (
            f'<attribute PhysicalName="{lookup}"><Type>lookup</Type>'
            "<IsCustomField>1</IsCustomField><IsAuditEnabled>0</IsAuditEnabled></attribute>"
        )
    declared_keys = "".join(
        f"<EntityKey><LogicalName>{name}</LogicalName><EntityKeyAttributes>"
        + "".join(f"<AttributeName>{column}</AttributeName>" for column in covered)
        + "</EntityKeyAttributes></EntityKey>"
        for name, covered in (keys if keys is not None else table.alternate_keys).items()
    )
    shown = views if views is not None else sorted(table.views or {"Active"})
    saved = "".join(
        f'<savedquery><LocalizedNames><LocalizedName description="{view}" languagecode="1033" />'
        "</LocalizedNames></savedquery>"
        for view in shown
    )
    return (
        f"<Entity><Name>{table.schema}</Name><EntityInfo><entity Name=\"{table.schema}\">"
        f"<attributes>{attributes}</attributes><EntityKeys>{declared_keys}</EntityKeys>"
        f"<EntitySetName>{table.entity_set}</EntitySetName>"
        f'<IsAuditEnabled>{"1" if audited_table else "0"}</IsAuditEnabled>'
        f"<OwnershipTypeMask>{ownership or table.ownership_mask}</OwnershipTypeMask>"
        f"</entity></EntityInfo><SavedQueries><savedqueries>{saved}</savedqueries></SavedQueries>"
        "</Entity>"
    )


def package_xml(
    *,
    text: str | None = None,
    with_text: bool = True,
    text_relationships: list[tuple[str, str, str]] | None = None,
    roles: list[dict] | None = None,
) -> bytes:
    """A customizations.xml as the packer writes it, reduced to what is read."""
    tables = table_xml(checker.LEGACY_TABLE) + table_xml(checker.LEDGER_TABLE)
    if with_text:
        tables += text if text is not None else table_xml(checker.TEXT_TABLE)
    relationships = OTHER_RELATIONSHIPS + (
        text_relationships if text_relationships is not None else TEXT_RELATIONSHIPS
    )
    declared = "".join(
        f'<EntityRelationship Name="{name}"><ReferencingEntityName>{referencing}'
        f"</ReferencingEntityName><ReferencedEntityName>{referenced}</ReferencedEntityName>"
        "</EntityRelationship>"
        for name, referencing, referenced in relationships
    )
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

    def test_an_audited_table_is_refused(self):
        self.refused("is audited", text=table_xml(checker.TEXT_TABLE, audited_table=True))

    def test_an_audited_column_is_refused(self):
        self.refused(
            "['ayonto_Markdown'] are audited",
            text=table_xml(checker.TEXT_TABLE, audited_column="ayonto_Markdown"),
        )

    def test_a_lookup_is_refused(self):
        # What the table refers to, it names as text.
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
        self.assertIsNone(checker.check_text_guard(package_xml(), published=True, guarded=True))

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
