#!/usr/bin/env python3
"""What the solution-source checker refuses, proved against sources built here.

The `ayonto_mentionevent` table is derived rather than exported, so the checker is
the only thing standing between a mistake in that derivation and a solution that
ships it. Each test here describes a way the derived schema could be wrong and
asserts the checker says so rather than letting it through.

The fixtures are the smallest XML the checker reads, not copies of a real export.
A test that asserted against a transcription of the real file would only prove the
transcription agrees with itself.

The `ayonto_text` table is held against its data contract, so its fixture is built
from a contract too: the real one for the shape that must pass, and a copy with one
thing falsified for each shape that must not. The checker always reads the real
contract, so a fixture built from a falsified one is a table source that drifted.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECKER = Path(__file__).resolve().parent / "check-solution-source.py"
REPOSITORY_SOURCE = Path(__file__).resolve().parents[2] / "powerplatform"

CONTRACT = json.loads(
    (REPOSITORY_SOURCE / "contract" / "ayonto_text.contract.json").read_text(encoding="utf-8")
)

GUID = 36

#: The ledger exactly as the contract asks for it. Every test starts here and
#: breaks one thing.
LEDGER_COLUMNS: list[tuple[str, str, str | None, int | None, str]] = [
    ("ayonto_MentionEventId", "primarykey", None, None, "systemrequired"),
    ("ayonto_Name", "nvarchar", "text", 200, "required"),
    ("ayonto_EventId", "nvarchar", "text", GUID, "required"),
    ("ayonto_RecordTable", "nvarchar", "text", 128, "required"),
    ("ayonto_RecordId", "nvarchar", "text", GUID, "required"),
    ("ayonto_SourceField", "nvarchar", "text", 128, "required"),
    ("ayonto_RecipientUserId", "nvarchar", "text", GUID, "required"),
    ("ayonto_InitiatingUserId", "nvarchar", "text", GUID, "required"),
    ("ayonto_ConfigSchemaVersion", "int", None, None, "required"),
    ("ayonto_EmailEnabled", "bit", None, None, "required"),
    ("ayonto_EmailSubject", "nvarchar", "text", 4000, "none"),
    ("ayonto_EmailBody", "ntext", "text", 100000, "none"),
    ("ayonto_EmailLinkText", "nvarchar", "text", 4000, "none"),
    ("ayonto_TeamsEnabled", "bit", None, None, "required"),
    ("ayonto_TeamsTitle", "nvarchar", "text", 4000, "none"),
    ("ayonto_TeamsBody", "ntext", "text", 100000, "none"),
    ("ayonto_TeamsLinkText", "nvarchar", "text", 4000, "none"),
    ("ayonto_InAppEnabled", "bit", None, None, "required"),
    ("ayonto_InAppTitle", "nvarchar", "text", 4000, "none"),
    ("ayonto_InAppBody", "ntext", "text", 100000, "none"),
    ("ayonto_InAppLinkText", "nvarchar", "text", 4000, "none"),
]

LEGACY_COLUMNS = [
    ("ayonto_MentionId", "primarykey", None, None, "systemrequired"),
    ("ayonto_Name", "nvarchar", "text", 200, "required"),
    ("ayonto_Channel", "nvarchar", "text", 32, "none"),
    ("ayonto_DeliveryDetail", "nvarchar", "text", 500, "none"),
    ("ayonto_DeliveryStatus", "nvarchar", "text", 64, "none"),
    ("ayonto_LinkText", "nvarchar", "text", 100, "none"),
    ("ayonto_MentionedById", "nvarchar", "text", 64, "none"),
    ("ayonto_Message", "ntext", "text", 2000, "none"),
    ("ayonto_RecordId", "nvarchar", "text", 64, "none"),
    ("ayonto_RecordName", "nvarchar", "text", 400, "none"),
    ("ayonto_RecordTable", "nvarchar", "text", 128, "none"),
    ("ayonto_RecordUrl", "nvarchar", "text", 500, "none"),
    ("ayonto_Subject", "nvarchar", "text", 200, "none"),
    ("ayonto_UserEmail", "nvarchar", "text", 200, "none"),
    ("ayonto_UserId", "nvarchar", "text", 64, "none"),
    ("ayonto_UserName", "nvarchar", "text", 200, "none"),
]

LEGACY_RELATIONSHIPS = [
    ("business_unit_ayonto_mention", "ayonto_Mention", "BusinessUnit"),
    ("lk_ayonto_mention_createdby", "ayonto_Mention", "SystemUser"),
    ("lk_ayonto_mention_modifiedby", "ayonto_Mention", "SystemUser"),
    ("owner_ayonto_mention", "ayonto_Mention", "Owner"),
    ("team_ayonto_mention", "ayonto_Mention", "Team"),
    ("user_ayonto_mention", "ayonto_Mention", "SystemUser"),
]


TEXT_RELATIONSHIPS = [
    ("business_unit_ayonto_text", "ayonto_Text", "BusinessUnit"),
    ("lk_ayonto_text_createdby", "ayonto_Text", "SystemUser"),
    ("lk_ayonto_text_modifiedby", "ayonto_Text", "SystemUser"),
    ("owner_ayonto_text", "ayonto_Text", "Owner"),
    ("team_ayonto_text", "ayonto_Text", "Team"),
    ("user_ayonto_text", "ayonto_Text", "SystemUser"),
]

USER_ROLE = "bb22315f-fe5a-4ee5-90f6-d91aeea0f538"
ADMIN_ROLE = "64eda698-44d8-4824-a3c6-385537511d81"


def contract_roles() -> list[dict]:
    """The roles as the contract states them, in the shape the fixtures write."""
    return [
        {
            "id": role["id"],
            "name": role["name"],
            "file": role["file"],
            "privileges": {
                f"prv{grant['privilege']}ayonto_Text": grant["depth"] for grant in role["privileges"]
            },
        }
        for role in CONTRACT["roles"]
    ]


def role_xml(role: dict) -> str:
    privileges = "\n".join(
        f'    <RolePrivilege name="{name}" level="{level}" />'
        for name, level in role["privileges"].items()
    )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f'<Role id="{{{role["id"]}}}" name="{role["name"]}" isinherited="1">\n'
        "  <RolePrivileges>\n"
        f"{privileges}\n"
        "  </RolePrivileges>\n"
        "</Role>\n"
    )


def text_attribute_xml(column: dict, contract: dict, audited: bool) -> str:
    """One column of the tool table, with everything the checker reads of it."""
    kind = column["type"]
    parts = [f'      <attribute PhysicalName="{column["schemaName"]}">', f"        <Type>{kind}</Type>"]
    if kind in ("nvarchar", "ntext"):
        parts.append("        <Format>text</Format>")
        parts.append(f'        <MaxLength>{column["maxLength"]}</MaxLength>')
    if kind == "datetime":
        parts.append("        <Format>datetime</Format>")
    if kind == "int":
        parts.append(f'        <MinValue>{column["minValue"]}</MinValue>')
        parts.append(f'        <MaxValue>{column["maxValue"]}</MaxValue>')
    if kind == "primarykey":
        parts.append("        <RequiredLevel>systemrequired</RequiredLevel>")
        parts.append("        <IsCustomField>0</IsCustomField>")
    else:
        parts.append(f'        <RequiredLevel>{"required" if column["required"] else "none"}</RequiredLevel>')
        parts.append("        <IsCustomField>1</IsCustomField>")
        parts.append(f'        <IsAuditEnabled>{"1" if audited else "0"}</IsAuditEnabled>')
    if kind == "picklist":
        parts.append(f'        <optionset Name="ayonto_text_{column["logicalName"]}">')
        parts.append("          <options>")
        for option in contract["choices"][column["choice"]]:
            parts.append(f'            <option value="{option["value"]}">')
            parts.append(f'              <labels><label description="{option["label"]}" languagecode="1033" /></labels>')
            parts.append("            </option>")
        parts.append("          </options>")
        parts.append("        </optionset>")
    parts.append("      </attribute>")
    return "\n".join(parts)


def text_entity_xml(
    contract: dict,
    *,
    ownership: str = "UserOwned",
    views: list[str] | None = None,
    table_audited: bool = False,
    audited_column: str | None = None,
    extra_attributes: str = "",
) -> str:
    attributes = "\n".join(
        text_attribute_xml(column, contract, audited=column["schemaName"] == audited_column)
        for column in contract["columns"]
    )
    declared = "\n".join(
        entity_key_xml(key["logicalName"], key["columns"]) for key in contract["keys"]
    )
    keys = f"      <EntityKeys>\n{declared}\n      </EntityKeys>\n" if declared else ""
    saved = "\n".join(
        "      <savedquery>\n"
        "        <LocalizedNames>\n"
        f'          <LocalizedName description="{view}" languagecode="1033" />\n'
        "        </LocalizedNames>\n"
        "      </savedquery>"
        for view in (views if views is not None else ["Active Text Rows"])
    )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<Entity>\n"
        "  <EntityInfo>\n"
        '    <entity Name="ayonto_Text">\n'
        "      <EntitySetName>ayonto_texts</EntitySetName>\n"
        f"      <OwnershipTypeMask>{ownership}</OwnershipTypeMask>\n"
        f'      <IsAuditEnabled>{"1" if table_audited else "0"}</IsAuditEnabled>\n'
        f"{attributes}\n"
        f"{extra_attributes}"
        f"{keys}"
        "    </entity>\n"
        "  </EntityInfo>\n"
        "  <SavedQueries>\n"
        f"{saved}\n"
        "  </SavedQueries>\n"
        "</Entity>\n"
    )


def attribute_xml(
    name: str, kind: str, fmt: str | None, max_length: int | None, required: str
) -> str:
    parts = [f'      <attribute PhysicalName="{name}">', f"        <Type>{kind}</Type>"]
    if fmt is not None:
        parts.append(f"        <Format>{fmt}</Format>")
    if max_length is not None:
        parts.append(f"        <MaxLength>{max_length}</MaxLength>")
    parts.append(f"        <RequiredLevel>{required}</RequiredLevel>")
    parts.append(f'        <IsCustomField>{"0" if kind == "primarykey" else "1"}</IsCustomField>')
    parts.append("      </attribute>")
    return "\n".join(parts)


#: The ledger's alternate key, by logical name and the column it covers. The
#: uniqueness the ingest's idempotency needs, which two asynchronous jobs would
#: otherwise be able to write around.
LEDGER_KEYS = [("ayonto_mentionevent_ak_eventid", ["ayonto_eventid"])]


def entity_key_xml(logical: str, covered: list[str]) -> str:
    names = "\n".join(f"          <AttributeName>{column}</AttributeName>" for column in covered)
    return (
        "        <EntityKey>\n"
        f"          <Name>{logical}</Name>\n"
        f"          <LogicalName>{logical}</LogicalName>\n"
        "          <EntityKeyAttributes>\n"
        f"{names}\n"
        "          </EntityKeyAttributes>\n"
        "        </EntityKey>"
    )


def entity_xml(
    logical: str,
    entity_set: str,
    ownership: str,
    columns: list[tuple[str, str, str | None, int | None, str]],
    views: list[str],
    alternate_keys: list[tuple[str, list[str]]] | None = None,
) -> str:
    attributes = "\n".join(attribute_xml(*column) for column in columns)
    keys = ""
    if alternate_keys:
        declared = "\n".join(entity_key_xml(name, covered) for name, covered in alternate_keys)
        keys = f"      <EntityKeys>\n{declared}\n      </EntityKeys>\n"
    saved = "\n".join(
        "      <savedquery>\n"
        "        <LocalizedNames>\n"
        f'          <LocalizedName description="{view}" languagecode="1033" />\n'
        "        </LocalizedNames>\n"
        "      </savedquery>"
        for view in views
    )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<Entity>\n"
        "  <EntityInfo>\n"
        f'    <entity Name="{logical}">\n'
        f"      <EntitySetName>{entity_set}</EntitySetName>\n"
        f"      <OwnershipTypeMask>{ownership}</OwnershipTypeMask>\n"
        f"{attributes}\n"
        f"{keys}"
        "    </entity>\n"
        "  </EntityInfo>\n"
        "  <SavedQueries>\n"
        f"{saved}\n"
        "  </SavedQueries>\n"
        "</Entity>\n"
    )


def build_source(
    root: Path,
    *,
    with_ledger: bool = True,
    ledger_columns: list[tuple[str, str, str | None, int | None, str]] | None = None,
    # The raw solution-XML value, which is not the ownership model's name:
    # Dataverse calls the model OrganizationOwned and serializes it OrgOwned.
    ledger_ownership: str = "OrgOwned",
    ledger_views: list[str] | None = None,
    ledger_entity_set: str = "ayonto_mentionevents",
    ledger_keys: list[tuple[str, list[str]]] | None = None,
    legacy_keys: list[tuple[str, list[str]]] | None = None,
    extra_relationships: list[tuple[str, str, str]] | None = None,
    extra_folders: dict[str, str] | None = None,
    with_text: bool = True,
    # The contract the tool table's fixture is built from. Hand in a falsified
    # copy to get a table source that drifted from the real one.
    text_contract: dict | None = None,
    text_options: dict | None = None,
    text_relationships: list[tuple[str, str, str]] | None = None,
    roles: list[dict] | None = None,
    # The identifiers Solution.xml declares as roles; by default those of `roles`.
    role_components: list[str] | None = None,
    customization_roles: str = "  <Roles />\n",
) -> Path:
    """Writes a minimal solution source and answers with its root."""
    src = root / "src"
    (src / "Other").mkdir(parents=True)
    (src / "Entities").mkdir(parents=True)

    tables = [("ayonto_Mention", "ayonto_mention")]

    legacy = src / "Entities" / "ayonto_Mention"
    legacy.mkdir()
    (legacy / "Entity.xml").write_text(
        entity_xml(
            "ayonto_mention",
            "ayonto_mentions",
            "UserOwned",
            LEGACY_COLUMNS,
            ["Active Mentions"],
            legacy_keys,
        ),
        encoding="utf-8",
    )

    if with_ledger:
        tables.append(("ayonto_MentionEvent", "ayonto_mentionevent"))
        ledger = src / "Entities" / "ayonto_MentionEvent"
        ledger.mkdir()
        (ledger / "Entity.xml").write_text(
            entity_xml(
                "ayonto_mentionevent",
                ledger_entity_set,
                ledger_ownership,
                ledger_columns if ledger_columns is not None else LEDGER_COLUMNS,
                ledger_views if ledger_views is not None else ["Active Mentions"],
                ledger_keys if ledger_keys is not None else LEDGER_KEYS,
            ),
            encoding="utf-8",
        )

    if with_text:
        tables.append(("ayonto_Text", "ayonto_text"))
        text = src / "Entities" / "ayonto_Text"
        text.mkdir()
        (text / "Entity.xml").write_text(
            text_entity_xml(text_contract if text_contract is not None else CONTRACT, **(text_options or {})),
            encoding="utf-8",
        )

    written_roles = roles if roles is not None else contract_roles()
    if written_roles:
        (src / "Roles").mkdir()
        for role in written_roles:
            (src / "Roles" / role["file"]).write_text(role_xml(role), encoding="utf-8")
    declared_roles = (
        role_components if role_components is not None else [role["id"] for role in written_roles]
    )

    for folder, logical in (extra_folders or {}).items():
        other = src / "Entities" / folder
        other.mkdir()
        (other / "Entity.xml").write_text(
            entity_xml(logical, f"{logical}s", "UserOwned", LEGACY_COLUMNS, ["Active"]),
            encoding="utf-8",
        )

    components = "\n".join(
        [
            f'        <RootComponent type="1" schemaName="{logical}" behavior="0" />'
            for _, logical in tables
        ]
        + [
            f'        <RootComponent type="20" id="{{{identifier}}}" behavior="0" />'
            for identifier in declared_roles
        ]
    )
    (src / "Other" / "Solution.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<ImportExportXml>\n"
        "  <SolutionManifest>\n"
        "    <UniqueName>AyontoMention</UniqueName>\n"
        "    <Version>1.1.0.0</Version>\n"
        "    <Publisher>\n"
        "      <UniqueName>Ayonto</UniqueName>\n"
        "      <CustomizationPrefix>ayonto</CustomizationPrefix>\n"
        "      <CustomizationOptionValuePrefix>14144</CustomizationOptionValuePrefix>\n"
        "    </Publisher>\n"
        "    <RootComponents>\n"
        f"{components}\n"
        "    </RootComponents>\n"
        "  </SolutionManifest>\n"
        "</ImportExportXml>\n",
        encoding="utf-8",
    )

    relationships = (
        LEGACY_RELATIONSHIPS
        + (text_relationships if text_relationships is not None else TEXT_RELATIONSHIPS)
        + (extra_relationships or [])
    )
    nodes = "\n".join(
        f'  <EntityRelationship Name="{name}">\n'
        f"    <ReferencingEntityName>{referencing}</ReferencingEntityName>\n"
        f"    <ReferencedEntityName>{referenced}</ReferencedEntityName>\n"
        "  </EntityRelationship>"
        for name, referencing, referenced in relationships
    )
    (src / "Other" / "Relationships.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f"<EntityRelationships>\n{nodes}\n</EntityRelationships>\n",
        encoding="utf-8",
    )

    (src / "Other" / "Customizations.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<ImportExportXml>\n"
        "  <Entities />\n"
        f"{customization_roles}"
        "  <Workflows />\n"
        "  <SolutionPluginAssemblies />\n"
        "</ImportExportXml>\n",
        encoding="utf-8",
    )
    return root


def run(source: Path) -> tuple[int, str]:
    finished = subprocess.run(
        [sys.executable, str(CHECKER)],
        capture_output=True,
        text=True,
        env={"SOLUTION_SOURCE": str(source), "PATH": "/usr/bin:/bin"},
        check=False,
    )
    return finished.returncode, finished.stdout + finished.stderr


class SourceCheckerTests(unittest.TestCase):
    def setUp(self) -> None:
        self._directory = tempfile.TemporaryDirectory()
        self.root = Path(self._directory.name)
        self.addCleanup(self._directory.cleanup)

    # -- the shapes that must pass -----------------------------------------

    def test_accepts_the_repository_source(self) -> None:
        """Whatever else changes, what is actually committed still passes."""
        code, said = run(REPOSITORY_SOURCE)
        self.assertEqual(code, 0, said)
        self.assertIn("contract holds", said)

    def test_accepts_the_ledger_as_specified(self) -> None:
        code, said = run(build_source(self.root))
        self.assertEqual(code, 0, said)
        self.assertIn("ayonto_mentionevent: OrganizationOwned", said)

    def test_rejects_the_ledger_being_absent(self) -> None:
        # The package exists to install it. A solution that builds cleanly and
        # leaves the environment without the ledger is the failure this whole
        # file is here to catch.
        code, said = run(build_source(self.root, with_ledger=False))
        self.assertEqual(code, 1)
        self.assertIn("ayonto_mentionevent", said)

    def test_accepts_system_relationships_on_the_ledger(self) -> None:
        code, said = run(
            build_source(
                self.root,
                extra_relationships=[
                    ("lk_ayonto_mentionevent_createdby", "ayonto_MentionEvent", "SystemUser"),
                    ("business_unit_ayonto_mentionevent", "ayonto_MentionEvent", "BusinessUnit"),
                ],
            )
        )
        self.assertEqual(code, 0, said)

    # -- ownership ----------------------------------------------------------

    def test_rejects_a_user_owned_ledger(self) -> None:
        code, said = run(build_source(self.root, ledger_ownership="UserOwned"))
        self.assertEqual(code, 1)
        self.assertIn("OwnershipTypeMask", said)
        self.assertIn("cannot be changed afterwards", said)

    def test_rejects_the_ownership_model_name_as_the_raw_value(self) -> None:
        """The exact mistake the real v1.1.0.1 import rejected.

        `OrganizationOwned` is what Dataverse calls the ownership model. It is
        not what solution XML serializes, and an import carrying it failed with
        0x80044150, "Requested value 'OrganizationOwned' was not found". The
        table is still organization-owned; only the raw value was wrong, and a
        checker that reads the two as interchangeable would have let it ship.
        """
        code, said = run(build_source(self.root, ledger_ownership="OrganizationOwned"))
        self.assertEqual(code, 1)
        self.assertIn("OwnershipTypeMask", said)
        self.assertIn("OrgOwned", said)

    def test_the_committed_ledger_source_serializes_ownership_as_orgowned(self) -> None:
        """Read off the committed file, not off the checker's own expectation."""
        entity = (
            REPOSITORY_SOURCE / "src" / "Entities" / "ayonto_MentionEvent" / "Entity.xml"
        ).read_text(encoding="utf-8")
        self.assertIn("<OwnershipTypeMask>OrgOwned</OwnershipTypeMask>", entity)
        self.assertNotIn("<OwnershipTypeMask>OrganizationOwned</OwnershipTypeMask>", entity)

    # -- the no-lookup rule -------------------------------------------------

    def test_rejects_a_recipient_lookup(self) -> None:
        columns = LEDGER_COLUMNS + [("ayonto_RecipientUser", "lookup", None, None, "none")]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("ayonto_RecipientUser", said)

    def test_rejects_a_relationship_to_a_host_table(self) -> None:
        code, said = run(
            build_source(
                self.root,
                extra_relationships=[
                    ("ayonto_mentionevent_hosttable", "ayonto_MentionEvent", "some_hosttable")
                ],
            )
        )
        self.assertEqual(code, 1)
        self.assertIn("host-independent", said)

    # -- the columns that must not come back --------------------------------

    def test_rejects_a_shared_delivery_status(self) -> None:
        columns = LEDGER_COLUMNS + [("ayonto_DeliveryStatus", "nvarchar", "text", 64, "none")]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("Delivery state is per", said)

    def test_rejects_a_stored_recipient_address(self) -> None:
        columns = LEDGER_COLUMNS + [("ayonto_UserEmail", "nvarchar", "text", 200, "none")]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("never from a stored name or address", said)

    # -- the shapes themselves ----------------------------------------------

    def test_rejects_the_legacy_guid_length(self) -> None:
        columns = [
            (name, kind, fmt, 64 if name == "ayonto_EventId" else length, required)
            for name, kind, fmt, length, required in LEDGER_COLUMNS
        ]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("max length", said)
        self.assertIn("ayonto_EventId", said)

    def test_rejects_a_single_line_body(self) -> None:
        columns = [
            (name, "nvarchar" if name == "ayonto_EmailBody" else kind, fmt, length, required)
            for name, kind, fmt, length, required in LEDGER_COLUMNS
        ]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("ayonto_EmailBody", said)

    def test_rejects_an_optional_identity_column(self) -> None:
        columns = [
            (name, kind, fmt, length, "none" if name == "ayonto_RecipientUserId" else required)
            for name, kind, fmt, length, required in LEDGER_COLUMNS
        ]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("required level", said)

    def test_rejects_a_missing_snapshot_column(self) -> None:
        columns = [column for column in LEDGER_COLUMNS if column[0] != "ayonto_TeamsBody"]
        code, said = run(build_source(self.root, ledger_columns=columns))
        self.assertEqual(code, 1)
        self.assertIn("ayonto_TeamsBody", said)

    def test_rejects_a_wrong_entity_set(self) -> None:
        code, said = run(build_source(self.root, ledger_entity_set="ayonto_mentionevent"))
        self.assertEqual(code, 1)
        self.assertIn("EntitySetName", said)

    # -- the packaging traps the checker has always been about ---------------

    def test_rejects_a_ledger_with_no_view(self) -> None:
        code, said = run(build_source(self.root, ledger_views=[]))
        self.assertEqual(code, 1)
        self.assertIn("no view at all", said)

    def test_rejects_a_ledger_with_no_alternate_key(self) -> None:
        # The key is what keeps two asynchronous jobs from both finding no event
        # and both writing one. Losing it would notify somebody twice, and nothing
        # else in a build would notice.
        code, said = run(build_source(self.root, ledger_keys=[]))
        self.assertEqual(code, 1)
        self.assertIn("alternate keys drifted", said)

    def test_rejects_an_alternate_key_on_the_wrong_column(self) -> None:
        code, said = run(
            build_source(
                self.root,
                ledger_keys=[("ayonto_mentionevent_ak_eventid", ["ayonto_recipientuserid"])],
            )
        )
        self.assertEqual(code, 1)
        self.assertIn("alternate keys drifted", said)

    def test_rejects_an_alternate_key_nobody_asked_for(self) -> None:
        code, said = run(
            build_source(
                self.root,
                ledger_keys=[
                    ("ayonto_mentionevent_ak_eventid", ["ayonto_eventid"]),
                    ("ayonto_mentionevent_ak_recipient", ["ayonto_recipientuserid"]),
                ],
            )
        )
        self.assertEqual(code, 1)
        self.assertIn("alternate keys drifted", said)

    def test_rejects_an_alternate_key_naming_a_column_the_table_has_not_got(self) -> None:
        code, said = run(
            build_source(
                self.root,
                ledger_keys=[("ayonto_mentionevent_ak_eventid", ["ayonto_nosuchcolumn"])],
            )
        )
        self.assertEqual(code, 1)
        self.assertIn("alternate keys drifted", said)

    def test_rejects_an_alternate_key_on_the_legacy_table(self) -> None:
        # That file is a verbatim export. A key in it means somebody edited it.
        code, said = run(
            build_source(self.root, legacy_keys=[("ayonto_mention_ak_x", ["ayonto_mentionid"])])
        )
        self.assertEqual(code, 1)
        self.assertIn("alternate keys drifted", said)

    def test_accepts_the_committed_source_with_its_alternate_key(self) -> None:
        # The real tree, not a fixture: the derived table has to satisfy the same
        # contract the fixtures are held to.
        code, said = run(REPOSITORY_SOURCE)
        self.assertEqual(code, 0, said)
        self.assertIn("1 alternate key(s)", said)

    def test_rejects_an_unknown_table_folder(self) -> None:
        code, said = run(build_source(self.root, extra_folders={"ayonto_Something": "ayonto_something"}))
        self.assertEqual(code, 1)
        self.assertIn("ayonto_Something", said)


def falsified(change) -> dict:
    """A copy of the contract with one thing changed."""
    contract = copy.deepcopy(CONTRACT)
    change(contract)
    return contract


def column(contract: dict, schema_name: str) -> dict:
    return next(entry for entry in contract["columns"] if entry["schemaName"] == schema_name)


class ToolTableTests(unittest.TestCase):
    """`ayonto_text`: a table source that is not what the data contract says."""

    def setUp(self) -> None:
        self._directory = tempfile.TemporaryDirectory()
        self.root = Path(self._directory.name)
        self.addCleanup(self._directory.cleanup)

    def refused(self, *expected: str, **source) -> str:
        code, said = run(build_source(self.root, **source))
        self.assertEqual(code, 1, said)
        for text in expected:
            self.assertIn(text, said)
        return said

    def drifted(self, change, *expected: str) -> str:
        return self.refused(*expected, text_contract=falsified(change))

    # -- the shape that must pass -------------------------------------------

    def test_accepts_the_table_as_the_contract_states_it(self) -> None:
        code, said = run(build_source(self.root))
        self.assertEqual(code, 0, said)
        self.assertIn(f"table ayonto_text: UserOwned, {len(CONTRACT['columns'])} columns", said)
        self.assertIn("roles: 2", said)

    def test_the_committed_source_carries_all_three_tables(self) -> None:
        code, said = run(REPOSITORY_SOURCE)
        self.assertEqual(code, 0, said)
        for table in ("ayonto_mention:", "ayonto_mentionevent:", "ayonto_text:"):
            self.assertIn(table, said)

    def test_rejects_the_table_being_absent(self) -> None:
        self.refused("ayonto_text", with_text=False, text_relationships=[])

    # -- ownership and auditing ---------------------------------------------

    def test_rejects_an_organization_owned_table(self) -> None:
        # Then there are no "own rows", and whoever may read reads every row.
        self.refused("OwnershipTypeMask", "UserOwned", text_options={"ownership": "OrgOwned"})

    def test_rejects_an_audited_table(self) -> None:
        self.refused("the table is audited", text_options={"table_audited": True})

    def test_rejects_an_audited_column(self) -> None:
        self.refused(
            "ayonto_Markdown: is audited", text_options={"audited_column": "ayonto_Markdown"}
        )

    # -- the columns --------------------------------------------------------

    def test_rejects_a_missing_column(self) -> None:
        def change(contract: dict) -> None:
            contract["columns"].remove(column(contract, "ayonto_ContentHash"))

        self.drifted(change, "columns drifted", "ayonto_ContentHash")

    def test_rejects_a_column_nobody_asked_for(self) -> None:
        def change(contract: dict) -> None:
            extra = copy.deepcopy(column(contract, "ayonto_ErrorCode"))
            extra["schemaName"], extra["logicalName"] = "ayonto_Comment", "ayonto_comment"
            contract["columns"].append(extra)

        self.drifted(change, "columns drifted", "ayonto_Comment")

    def test_rejects_a_shorter_key_column(self) -> None:
        # The longest key the contract allows would no longer fit.
        def change(contract: dict) -> None:
            column(contract, "ayonto_Key")["maxLength"] = 200

        self.drifted(change, "ayonto_Key", "max length")

    def test_rejects_markdown_as_a_single_line(self) -> None:
        def change(contract: dict) -> None:
            entry = column(contract, "ayonto_Markdown")
            entry["type"], entry["maxLength"] = "nvarchar", 4000

        self.drifted(change, "ayonto_Markdown", "type 'nvarchar'")

    def test_rejects_an_optional_row_kind(self) -> None:
        def change(contract: dict) -> None:
            column(contract, "ayonto_Kind")["required"] = False

        self.drifted(change, "ayonto_Kind", "required level")

    def test_rejects_another_whole_number_range(self) -> None:
        def change(contract: dict) -> None:
            column(contract, "ayonto_SchemaVersion")["maxValue"] = 2147483647

        self.drifted(change, "ayonto_SchemaVersion", "maximum")

    def test_rejects_an_expiry_that_is_not_a_date(self) -> None:
        def change(contract: dict) -> None:
            entry = column(contract, "ayonto_ExpiresOn")
            entry["type"], entry["maxLength"] = "nvarchar", 40

        self.drifted(change, "ayonto_ExpiresOn", "type 'nvarchar'")

    def test_rejects_a_lookup(self) -> None:
        # What the table refers to, it names as text. A lookup would put a
        # relationship into a host table or onto systemuser.
        lookup = (
            '      <attribute PhysicalName="ayonto_Recipient">\n'
            "        <Type>lookup</Type>\n"
            "        <RequiredLevel>none</RequiredLevel>\n"
            "        <IsCustomField>1</IsCustomField>\n"
            "        <IsAuditEnabled>0</IsAuditEnabled>\n"
            "      </attribute>\n"
        )
        self.refused("ayonto_Recipient", text_options={"extra_attributes": lookup})

    # -- the choices --------------------------------------------------------

    def test_rejects_a_missing_request_kind(self) -> None:
        def change(contract: dict) -> None:
            del contract["choices"]["ayonto_requestkind"][-1]

        last = CONTRACT["choices"]["ayonto_requestkind"][-1]["label"]
        self.drifted(change, "ayonto_RequestKind", "choice values drifted", last)

    def test_rejects_a_choice_value_that_moved(self) -> None:
        # The plug-in and the control compare numbers, not labels.
        def change(contract: dict) -> None:
            contract["choices"]["ayonto_requeststatus"][0]["value"] += 50

        self.drifted(change, "ayonto_RequestStatus", "choice values drifted")

    def test_rejects_a_renamed_choice_label(self) -> None:
        def change(contract: dict) -> None:
            contract["choices"]["ayonto_sharestatus"][0]["label"] = "Unknown"

        self.drifted(change, "ayonto_ShareStatus", "choice values drifted")

    def test_rejects_one_delivery_status_differing_from_the_others(self) -> None:
        # The three channel columns share one list in the contract and carry a
        # copy each in the table source. A copy that drifted is a column that
        # means something else than its neighbours.
        contract = copy.deepcopy(CONTRACT)
        text = text_entity_xml(contract)
        marker = '<optionset Name="ayonto_text_ayonto_teamsstatus">'
        head, tail = text.split(marker)
        first = contract["choices"]["ayonto_channelstatus"][0]["value"]
        tail = tail.replace(f'value="{first}"', f'value="{first + 77}"', 1)
        root = build_source(self.root)
        (root / "src" / "Entities" / "ayonto_Text" / "Entity.xml").write_text(
            head + marker + tail, encoding="utf-8"
        )
        code, said = run(root)
        self.assertEqual(code, 1, said)
        self.assertIn("ayonto_TeamsStatus", said)

    # -- key, view, relationships -------------------------------------------

    def test_rejects_a_table_without_its_alternate_key(self) -> None:
        def change(contract: dict) -> None:
            contract["keys"].clear()

        self.drifted(change, "ayonto_text", "alternate keys drifted")

    def test_rejects_a_key_on_another_column(self) -> None:
        def change(contract: dict) -> None:
            contract["keys"][0]["columns"] = ["ayonto_name"]

        self.drifted(change, "alternate keys drifted")

    def test_rejects_a_table_with_no_view(self) -> None:
        self.refused("ayonto_text", "views", text_options={"views": []})

    def test_rejects_a_missing_ownership_relationship(self) -> None:
        self.refused(
            "relationships drifted",
            "owner_ayonto_text",
            text_relationships=[r for r in TEXT_RELATIONSHIPS if r[0] != "owner_ayonto_text"],
        )

    def test_rejects_a_further_relationship_even_to_a_platform_table(self) -> None:
        self.refused(
            "ayonto_text_recipient",
            "names as text",
            extra_relationships=[("ayonto_text_recipient", "ayonto_Text", "SystemUser")],
        )

    def test_rejects_a_relationship_declared_twice(self) -> None:
        self.refused("declared twice", extra_relationships=[TEXT_RELATIONSHIPS[0]])


class RoleTests(unittest.TestCase):
    """The two roles: who may do what, and how far it reaches."""

    def setUp(self) -> None:
        self._directory = tempfile.TemporaryDirectory()
        self.root = Path(self._directory.name)
        self.addCleanup(self._directory.cleanup)
        self.roles = contract_roles()

    def role(self, identifier: str) -> dict:
        return next(role for role in self.roles if role["id"] == identifier)

    def refused(self, *expected: str, **source) -> str:
        source.setdefault("roles", self.roles)
        code, said = run(build_source(self.root, **source))
        self.assertEqual(code, 1, said)
        for text in expected:
            self.assertIn(text, said)
        return said

    def test_the_stated_roles_are_the_roles_of_the_contract(self) -> None:
        specification = importlib.util.spec_from_file_location("check_solution_source", CHECKER)
        checker = importlib.util.module_from_spec(specification)
        specification.loader.exec_module(checker)
        stated = {(role.id, role.name): role.privileges for role in checker.EXPECTED_ROLES}
        asked = {(role["id"], role["name"]): role["privileges"] for role in contract_roles()}
        self.assertEqual(asked, stated)

    def test_rejects_a_missing_role(self) -> None:
        self.roles.remove(self.role(ADMIN_ROLE))
        self.refused("roles drifted", "Ayonto Text – Verwaltung")

    def test_rejects_a_role_nobody_asked_for(self) -> None:
        self.roles.append(
            {
                "id": "11111111-2222-4333-8444-555555555555",
                "name": "Ayonto Text – Leser",
                "file": "AyontoTextLeser.xml",
                "privileges": {"prvReadayonto_Text": "Basic"},
            }
        )
        self.refused("roles drifted", "Ayonto Text – Leser")

    def test_rejects_a_role_that_reads_other_people_s_rows(self) -> None:
        # The mistake that matters most here: the rows hold copies of business
        # text, and Global read would hand all of them to every holder.
        self.role(ADMIN_ROLE)["privileges"]["prvReadayonto_Text"] = "Global"
        self.refused("'prvReadayonto_Text' at 'Global'", "own rows")

    def test_rejects_every_depth_beyond_the_own_rows(self) -> None:
        for depth in ("Local", "Deep", "Global"):
            with self.subTest(depth=depth), tempfile.TemporaryDirectory() as directory:
                roles = contract_roles()
                roles[0]["privileges"]["prvDeleteayonto_Text"] = depth
                code, said = run(build_source(Path(directory), roles=roles))
                self.assertEqual(code, 1, said)
                self.assertIn(depth, said)

    def test_rejects_a_user_role_that_may_write(self) -> None:
        # Write is what marks an administrator to the plug-in.
        self.role(USER_ROLE)["privileges"]["prvWriteayonto_Text"] = "Basic"
        self.refused("Ayonto Text – Benutzer", "unexpected ['prvWriteayonto_Text']")

    def test_rejects_a_role_that_lost_a_privilege(self) -> None:
        del self.role(USER_ROLE)["privileges"]["prvDeleteayonto_Text"]
        self.refused("missing ['prvDeleteayonto_Text']")

    def test_rejects_a_privilege_on_another_table(self) -> None:
        self.role(USER_ROLE)["privileges"]["prvReadayonto_Mention"] = "Basic"
        self.refused("unexpected ['prvReadayonto_Mention']")

    def test_rejects_a_renamed_role(self) -> None:
        self.role(USER_ROLE)["name"] = "Ayonto Text User"
        self.refused("is named 'Ayonto Text User'")

    def test_rejects_a_role_the_manifest_does_not_declare(self) -> None:
        self.refused("disagree", ADMIN_ROLE, role_components=[USER_ROLE])

    def test_rejects_a_declared_role_without_a_file(self) -> None:
        self.refused(
            "disagree",
            "99999999-2222-4333-8444-555555555555",
            role_components=[USER_ROLE, ADMIN_ROLE, "99999999-2222-4333-8444-555555555555"],
        )

    def test_rejects_a_role_written_into_customizations(self) -> None:
        self.refused(
            "<Roles /> childless",
            customization_roles='  <Roles><Role id="{0}" name="x" /></Roles>\n',
        )


if __name__ == "__main__":
    unittest.main()
