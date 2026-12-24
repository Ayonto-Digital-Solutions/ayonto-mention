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

import contextlib
import copy
import importlib.util
import io
import json
import subprocess
import sys
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from text_contract import as_of

CHECKER = Path(__file__).resolve().parent / "check-solution-source.py"
#: How long a process started by a test may take, in seconds. Far more than it
#: needs on a busy machine: this is here so that a process that hangs ends the
#: test instead of the run, not to measure anything.
PATIENCE = 120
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

#: What every relationship of the export says about cascading, and the two
#: things a business unit and the organization say differently.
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
    """One relationship. `column` and `cascades` default to what the export has."""
    said = dict(NO_CASCADE)
    if referenced in ("BusinessUnit", "Organization"):
        said.update(CascadeDelete="Restrict", CascadeArchive="Restrict")
    said.update(cascades or {})
    lines = "".join(
        f"    <{tag}>{value}</{tag}>\n" for tag, value in said.items() if value is not None
    )
    return (
        f'  <EntityRelationship Name="{name}">\n'
        f"    <ReferencingEntityName>{referencing}</ReferencingEntityName>\n"
        f"    <ReferencedEntityName>{referenced}</ReferencedEntityName>\n"
        f"{lines}"
        f"    <ReferencingAttributeName>{column or pointing_column(name)}</ReferencingAttributeName>\n"
        "  </EntityRelationship>"
    )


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
    """A role file. A test may leave a level out, or put XML in three places.

    `level` None writes a privilege without one. `attributes` goes into the
    role's start tag, `inside` next to the privileges and `after` behind them.
    """
    privileges = "\n".join(
        f'    <RolePrivilege name="{name}" />'
        if level is None
        else f'    <RolePrivilege name="{name}" level="{level}" />'
        for name, level in role["privileges"].items()
    )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f'<Role id="{{{role["id"]}}}" name="{role["name"]}" '
        f'isinherited="{role.get("isinherited", "1")}"{role.get("attributes", "")}>\n'
        "  <IsCustomizable>1</IsCustomizable>\n"
        "  <RolePrivileges>\n"
        f"{privileges}\n"
        f'{role.get("inside", "")}'
        "  </RolePrivileges>\n"
        f'{role.get("after", "")}'
        "</Role>\n"
    )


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


def audit_flag(value: str | None) -> list[str]:
    """The line that says whether a column is audited; None leaves it unsaid."""
    return [] if value is None else [f"        <IsAuditEnabled>{value}</IsAuditEnabled>"]


#: What was decided for the tool table, written out: no activities, no search
#: index, no change tracking, and three managed properties that keep an
#: administrator of the target environment from changing that. Not read from
#: the checker: this is what the checker is held against.
TEXT_SWITCHES = {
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
}
#: The one column a search may find a row by, and what the one view shows.
TEXT_SEARCHABLE = {"ayonto_Name"}
TEXT_VIEW = ["ayonto_name", "ayonto_kind", "ayonto_recordtable", "ayonto_sourcefield", "createdon"]


def column_flags(name: str, secured: dict | None, searchable: dict | None) -> list[str]:
    """Whether a column is secured and searchable; None in a dictionary leaves the line out."""
    said = {
        "IsSecured": (secured or {}).get(name, "0"),
        "IsSearchable": (searchable or {}).get(name, "1" if name in TEXT_SEARCHABLE else "0"),
    }
    return [f"        <{tag}>{value}</{tag}>" for tag, value in said.items() if value is not None]


def system_attribute_xml(
    name: str, kind: str, audit: str | None = "0", secured: dict | None = None, searchable: dict | None = None
) -> str:
    parts = [f'      <attribute PhysicalName="{name}">', f"        <Type>{kind}</Type>"]
    parts.append("        <IsCustomField>0</IsCustomField>")
    parts.extend(audit_flag(audit))
    parts.extend(column_flags(name, secured, searchable))
    parts.append("      </attribute>")
    return "\n".join(parts)


def text_attribute_xml(
    column: dict,
    contract: dict,
    audit: str | None = "0",
    secured: dict | None = None,
    searchable: dict | None = None,
    dates: dict | None = None,
) -> str:
    """One column of the tool table, with everything the checker reads of it."""
    kind = column["type"]
    parts = [f'      <attribute PhysicalName="{column["schemaName"]}">', f"        <Type>{kind}</Type>"]
    parts.extend(column_flags(column["schemaName"], secured, searchable))
    if kind in ("nvarchar", "ntext"):
        parts.append("        <Format>text</Format>")
        parts.append(f'        <MaxLength>{column["maxLength"]}</MaxLength>')
    if kind == "datetime":
        parts.append("        <Format>datetime</Format>")
        behaviour, changeable = (dates or {}).get(column["schemaName"], ("1", "0"))
        if behaviour is not None:
            parts.append(f"        <Behavior>{behaviour}</Behavior>")
        if changeable is not None:
            parts.append(f"        <CanChangeDateTimeBehavior>{changeable}</CanChangeDateTimeBehavior>")
    if kind == "int":
        parts.append(f'        <MinValue>{column["minValue"]}</MinValue>')
        parts.append(f'        <MaxValue>{column["maxValue"]}</MaxValue>')
    if kind == "primarykey":
        parts.append("        <RequiredLevel>systemrequired</RequiredLevel>")
        parts.append("        <IsCustomField>0</IsCustomField>")
    else:
        parts.append(f'        <RequiredLevel>{"required" if column["required"] else "none"}</RequiredLevel>')
        parts.append("        <IsCustomField>1</IsCustomField>")
    parts.extend(audit_flag(audit))
    if kind == "bit":
        parts.append(f'        <AppDefaultValue>{"1" if column.get("default") else "0"}</AppDefaultValue>')
        parts.append(f'        <optionset Name="ayonto_text_{column["logicalName"]}">')
        parts.append("          <options>")
        for value, label in ((1, "Yes"), (0, "No")):
            parts.append(f'            <option value="{value}">')
            parts.append(f'              <labels><label description="{label}" languagecode="1033" /></labels>')
            parts.append("            </option>")
        parts.append("          </options>")
        parts.append("        </optionset>")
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
    # None leaves the element out, for every switch that takes one.
    ownership: str | None = "UserOwned",
    views: list[str] | None = None,
    table_audit: str | None = "0",
    retrieve_audit: str | None = "0",
    retrieve_multiple_audit: str | None = "0",
    # Column name to what its audit flag says; None leaves the flag out. Works
    # for the product's columns, the primary key and the platform's columns.
    column_audit: dict[str, str | None] | None = None,
    system_columns: list[tuple[str, str]] | None = None,
    extra_attributes: str = "",
    # Switch to what the table says about it; None leaves the switch out.
    switches: dict[str, str | None] | None = None,
    # Column name to what the column says; None leaves the line out.
    secured: dict[str, str | None] | None = None,
    searchable: dict[str, str | None] | None = None,
    # Date column to its Behavior and whether that may be changed.
    dates: dict[str, tuple[str | None, str | None]] | None = None,
    view_cells: list[str] | None = None,
    view_fetch: str | None = None,
) -> str:
    said = column_audit or {}
    attributes = "\n".join(
        [
            text_attribute_xml(column, contract, said.get(column["schemaName"], "0"), secured, searchable, dates)
            for column in contract["columns"]
        ]
        + [
            system_attribute_xml(name, kind, said.get(name, "0"), secured, searchable)
            for name, kind in (system_columns if system_columns is not None else SYSTEM_COLUMNS)
        ]
    )
    table_switches = {**TEXT_SWITCHES, **(switches or {})}
    switches = "".join(
        f"      <{tag}>{value}</{tag}>\n"
        for tag, value in (
            ("OwnershipTypeMask", ownership),
            ("IsAuditEnabled", table_audit),
            ("IsRetrieveAuditEnabled", retrieve_audit),
            ("IsRetrieveMultipleAuditEnabled", retrieve_multiple_audit),
            *table_switches.items(),
        )
        if value is not None
    )
    cells = "".join(
        f'<cell name="{name}" width="100" />' for name in (view_cells if view_cells is not None else TEXT_VIEW)
    )
    fetched = view_fetch
    if fetched is None:
        fetched = "".join(f'<attribute name="{name}" />' for name in ["ayonto_textid", *TEXT_VIEW])
    declared = "\n".join(
        entity_key_xml(key["logicalName"], key["columns"]) for key in contract["keys"]
    )
    keys = f"      <EntityKeys>\n{declared}\n      </EntityKeys>\n" if declared else ""
    saved = "\n".join(
        "      <savedquery>\n"
        f'        <layoutxml><grid name="resultset"><row name="result" id="ayonto_textid">{cells}</row></grid></layoutxml>\n'
        f'        <fetchxml><fetch><entity name="ayonto_text">{fetched}'
        '<order attribute="createdon" descending="true" /></entity></fetch></fetchxml>\n'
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
        f"{switches}"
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


FULL_NAME = "Ayonto.Mention.Ingest, Version=1.0.0.0, Culture=neutral, PublicKeyToken=0e66244ba4f12435"
HANDLER = "Ayonto.Mention.Ingest.TextRequestPlugin"
#: Identifiers of these fixtures only. The committed ones are pinned in the
#: generator and in its test; the checker takes any, as long as they fit together.
ASSEMBLY_ID = "0a1b2c3d-0000-4000-8000-00000000000a"
TYPE_ID = "0a1b2c3d-0000-4000-8000-00000000000b"
ASSEMBLY_FOLDER = f"AyontoMentionIngest-{ASSEMBLY_ID.upper()}"
#: Message, stage and invocation source of every step the package carries, and
#: the one it does not; for the asynchronous one also its mode, the column that
#: starts it, and that its job goes when it went well. Written out: this is what
#: the checker is held against.
STEPS = {
    "guard": ("9ebdbb1b-ea3e-db11-86a7-000a3a5473e8", "10", "0"),
    "processing": ("9ebdbb1b-ea3e-db11-86a7-000a3a5473e8", "20", "1"),
    "writeProtection": ("20bebb1b-ea3e-db11-86a7-000a3a5473e8", "10", "0"),
    "deleteProtection": ("a1bdbb1b-ea3e-db11-86a7-000a3a5473e8", "10", "0"),
    "result": ("f2bdbb1b-ea3e-db11-86a7-000a3a5473e8", "40", "0"),
    "delivery": ("20bebb1b-ea3e-db11-86a7-000a3a5473e8", "40", "1", "1", "ayonto_deliveryrequestedon", "1"),
}
HELD_BACK = ("47d627c8-a324-400e-a59f-d25877550f06", "10", "0")


class PluginSource:
    """The registration of the plug-in as files. Every attribute is one thing a test changes before it is written."""

    def __init__(self) -> None:
        self.attributes = {"FullName": FULL_NAME, "PluginAssemblyId": ASSEMBLY_ID, "CustomizationLevel": "1"}
        self.values = {
            "IsolationMode": "2",
            "SourceType": "0",
            "IntroducedVersion": "1.0",
            "FileName": f"/PluginAssemblies/{ASSEMBLY_FOLDER}/Ayonto.Mention.Ingest.dll",
        }
        self.types = [{"AssemblyQualifiedName": f"{HANDLER}, {FULL_NAME}", "PluginTypeId": TYPE_ID, "Name": HANDLER}]
        self.inside_type = "<FriendlyName>a name nobody reads</FriendlyName>"
        #: Put behind the types, inside the assembly.
        self.further = ""
        self.place = f"{ASSEMBLY_FOLDER}/Ayonto.Mention.Ingest.dll.data.xml"
        self.steps = {name: self.step(number, *values) for number, (name, values) in enumerate(STEPS.items(), start=1)}
        #: Further files below src, by path.
        self.files: dict[str, str] = {}
        #: The root components of the plug-in; None declares what is written.
        self.roots: list[str] | None = None

    @staticmethod
    def step(
        number: int,
        message: str,
        stage: str,
        invocation_source: str,
        mode: str = "0",
        filtered: str = "",
        async_auto_delete: str = "0",
    ) -> dict:
        return {
            "id": f"5e9a0000-0000-4000-8000-{number:012d}",
            "attributes": {},
            "values": {
                "SdkMessageId": message,
                "PluginTypeName": f"{HANDLER}, {FULL_NAME}",
                "PluginTypeId": TYPE_ID,
                "PrimaryEntity": "ayonto_text",
                "AsyncAutoDelete": async_auto_delete,
                "FilteringAttributes": filtered,
                "InvocationSource": invocation_source,
                "Mode": mode,
                "Rank": "1",
                "EventHandlerTypeCode": "4602",
                "Stage": stage,
                "IsCustomizable": "1",
                "IsHidden": "0",
                "SupportedDeployment": "0",
                "IntroducedVersion": "1.0",
                "SdkMessageProcessingStepImages": "",
            },
            "further": "",
        }

    @staticmethod
    def elements(values: dict[str, str]) -> str:
        return "".join(f"  <{name}>{value}</{name}>\n" for name, value in values.items())

    @staticmethod
    def attribute_list(attributes: dict[str, str]) -> str:
        return "".join(f' {name}="{value}"' for name, value in attributes.items())

    def components(self) -> list[str]:
        if self.roots is not None:
            return self.roots
        return [f'<RootComponent type="91" id="{{{ASSEMBLY_ID}}}" schemaName="{FULL_NAME}" behavior="0" />'] + [
            f'<RootComponent type="92" id="{{{step["id"]}}}" behavior="0" />' for step in self.steps.values()
        ]

    def write(self, src: Path) -> None:
        types = "".join(f"<PluginType{self.attribute_list(kind)}>{self.inside_type}</PluginType>" for kind in self.types)
        files = {
            f"PluginAssemblies/{self.place}": f"<PluginAssembly{self.attribute_list(self.attributes)}>\n"
            f"{self.elements(self.values)}  <PluginTypes>{types}</PluginTypes>{self.further}\n</PluginAssembly>\n"
        }
        for step in self.steps.values():
            attributes = {"Name": "a step", "SdkMessageProcessingStepId": f"{{{step['id']}}}", **step["attributes"]}
            files[f"SdkMessageProcessingSteps/{step.get('file', '{' + step['id'] + '}.xml')}"] = (
                f"<SdkMessageProcessingStep{self.attribute_list(attributes)}>\n"
                f"{self.elements(step['values'])}{step['further']}</SdkMessageProcessingStep>\n"
            )
        for name, text in {**files, **self.files}.items():
            (src / name).parent.mkdir(parents=True, exist_ok=True)
            (src / name).write_text(text, encoding="utf-8")


def page_source() -> dict[str, str]:
    """The setup page as the checker states it: three files and what describes each."""
    files = {}
    for name, (kind, identifier) in CHECKED.EXPECTED_WEB_RESOURCES.items():
        values = {
            "WebResourceId": f"{{{identifier}}}",
            "Name": name,
            "DisplayName": "a name nobody reads",
            "WebResourceType": kind,
            **CHECKED.WEB_RESOURCE_VALUES,
            "FileName": f"/WebResources/{name.replace('/', '').replace('.', '')}{identifier.upper()}",
        }
        files[name] = "a file"
        files[f"{name}.data.xml"] = (
            "<WebResource>" + "".join(f"<{tag}>{value}</{tag}>" for tag, value in values.items()) + "</WebResource>"
        )
    return files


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
    # A relationship is (name, table it is declared on, table it points at),
    # optionally followed by the column it points through and by cascade values
    # that differ from the export's.
    legacy_relationships: list[tuple] | None = None,
    extra_relationships: list[tuple] | None = None,
    extra_folders: dict[str, str] | None = None,
    with_text: bool = True,
    # Whether Solution.xml declares the tool table; by default, whether it is there.
    declare_text: bool | None = None,
    # The contract the tool table's fixture is built from. Hand in a falsified
    # copy to get a table source that drifted from the real one.
    text_contract: dict | None = None,
    text_options: dict | None = None,
    text_relationships: list[tuple] | None = None,
    roles: list[dict] | None = None,
    # The identifiers Solution.xml declares as roles; by default those of `roles`.
    role_components: list[str] | None = None,
    customization_roles: str = "  <Roles />\n",
    customization_plugin: str = "  <SolutionPluginAssemblies />\n  <SdkMessageProcessingSteps />\n",
    # The registration of the plug-in; by default the one the contract asks for.
    plugin: PluginSource | None = None,
    # The files under src/WebResources, the section and the declared names; by default the setup page.
    page: dict[str, str] | None = None,
    customization_page: str = "  <WebResources />\n",
    page_components: list[str] | None = None,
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

    if with_text if declare_text is None else declare_text:
        tables.append(("ayonto_Text", "ayonto_text"))
    if with_text:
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
        + [f"        {component}" for component in (plugin or PluginSource()).components()]
        + [
            f'        <RootComponent type="61" schemaName="{name}" behavior="0" />'
            for name in (CHECKED.EXPECTED_WEB_RESOURCES if page_components is None else page_components)
        ]
    )
    for name, text in (page_source() if page is None else page).items():
        (src / "WebResources" / name).parent.mkdir(parents=True, exist_ok=True)
        (src / "WebResources" / name).write_text(text, encoding="utf-8")
    (plugin or PluginSource()).write(src)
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
        (legacy_relationships if legacy_relationships is not None else LEGACY_RELATIONSHIPS)
        + (text_relationships if text_relationships is not None else TEXT_RELATIONSHIPS)
        + (extra_relationships or [])
    )
    nodes = "\n".join(relationship_xml(*relationship) for relationship in relationships)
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
        f"{customization_plugin}"
        f"{customization_page}"
        "</ImportExportXml>\n",
        encoding="utf-8",
    )
    return root


def load_checker():
    """The checker as a module, for what a finished source cannot show it."""
    specification = importlib.util.spec_from_file_location("check_solution_source", CHECKER)
    checker = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(checker)
    return checker


#: The checker's own statements, for the fixtures that are built from them.
CHECKED = load_checker()


def run(source: Path) -> tuple[int, str]:
    finished = subprocess.run(
        [sys.executable, str(CHECKER)],
        capture_output=True,
        text=True,
        env={"SOLUTION_SOURCE": str(source), "PATH": "/usr/bin:/bin"},
        check=False,
        timeout=PATIENCE,
    )
    return finished.returncode, finished.stdout + finished.stderr


class SourceCheckerTests(unittest.TestCase):
    def setUp(self) -> None:
        self._directory = tempfile.TemporaryDirectory()
        self.root = Path(self._directory.name)
        self.addCleanup(self._directory.cleanup)

    # -- the setup page ----------------------------------------------------

    def refused_page(self, *expected: str, **source) -> None:
        with tempfile.TemporaryDirectory() as folder:
            code, said = run(build_source(Path(folder), **source))
        self.assertEqual(code, 1, said)
        for words in expected:
            self.assertIn(words, said)

    def test_refuses_a_page_the_packer_would_not_register(self) -> None:
        for section in ("", "  <WebResources><WebResource /></WebResources>\n", "  <WebResources />\n" * 2):
            with self.subTest(section=section):
                self.refused_page("needs exactly one childless <WebResources />", customization_page=section)

    def test_refuses_a_page_with_a_file_too_few_or_too_many(self) -> None:
        page = page_source()
        for name in page:
            with self.subTest(without=name):
                self.refused_page("src/WebResources holds", page={key: page[key] for key in page if key != name})
        self.refused_page("src/WebResources holds", "other.js", page={**page, "ayonto_/mention/other.js": "a file"})
        self.refused_page("setup.css is empty", page={**page, "ayonto_/mention/setup.css": "\n"})

    def test_refuses_a_description_that_drifted(self) -> None:
        page, name = page_source(), "ayonto_/mention/setup.html.data.xml"
        for old, new, expected in (
            ("<IsCustomizable>0", "<IsCustomizable>1", "IsCustomizable is '1'"),
            ("<CanBeDeleted>1", "<CanBeDeleted>0", "CanBeDeleted is '0'"),
            ("<WebResourceType>1", "<WebResourceType>3", "WebResourceType is '3'"),
            ("4BF00DE6", "5BF00DE6", "FileName is"),
            ("{4bf00de6", "{5bf00de6", "WebResourceId is"),
            ("<Name>ayonto_/mention/setup.html", "<Name>ayonto_/mention/setup.js", "Name is"),
            ("a name nobody reads", "", "DisplayName is missing"),
            ("<IsHidden>0</IsHidden>", "", "missing ['IsHidden']"),
            ("</WebResource>", "<DependencyXml>x</DependencyXml></WebResource>", "unexpected ['DependencyXml']"),
        ):
            with self.subTest(new=new):
                self.assertEqual(1, page[name].count(old), old)
                self.refused_page(expected, page={**page, name: page[name].replace(old, new)})

    def test_refuses_root_components_that_are_not_the_page(self) -> None:
        names = list(CHECKED.EXPECTED_WEB_RESOURCES)
        for declared in (names[:2], [*names, names[0]], [*names, "ayonto_/mention/other.js"]):
            with self.subTest(declared=declared):
                self.refused_page("Solution.xml declares the web resources", page_components=declared)

    def test_both_checkers_state_the_same_page(self) -> None:
        with mock.patch.object(sys, "path", [str(CHECKER.parent), *sys.path]):
            specification = importlib.util.spec_from_file_location(
                "check_release_package", CHECKER.with_name("check-release-package.py")
            )
            package = importlib.util.module_from_spec(specification)
            specification.loader.exec_module(package)
        self.assertEqual(
            CHECKED.EXPECTED_WEB_RESOURCES,
            {resource.name: (resource.type, resource.id) for resource in package.EXPECTED_WEB_RESOURCES},
        )
        for element, value in package.WEB_RESOURCE_VALUES.items():
            self.assertEqual(value, CHECKED.WEB_RESOURCE_VALUES[element], element)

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

    def test_rejects_anything_beside_entity_xml_in_the_folder_of_a_table(self) -> None:
        # A form put beside the table by hand. Well-formed, so nothing else
        # refuses it: the generator does not clear it away, the drift check sees
        # only what a run changed, and the package checker reads no forms. The
        # legacy table is no exception: a form that travels in its folder is
        # packed like any other, and no script reads it either.
        for folder in ("ayonto_Text", "ayonto_MentionEvent", "ayonto_Mention"):
            with self.subTest(folder):
                source = build_source(self.root / folder)
                forms = source / "src" / "Entities" / folder / "FormXml"
                forms.mkdir()
                (forms / "main.xml").write_text("<forms />", encoding="utf-8")

                code, said = run(source)
                self.assertEqual(code, 1, said)
                self.assertIn(f"Entities/{folder} holds ['FormXml'] beside Entity.xml", said)

    def test_rejects_a_second_file_in_a_generated_table(self) -> None:
        source = build_source(self.root)
        (source / "src" / "Entities" / "ayonto_Text" / "Entity.xml.orig").write_text("<Entity />", encoding="utf-8")

        code, said = run(source)
        self.assertEqual(code, 1, said)
        self.assertIn("Entities/ayonto_Text holds ['Entity.xml.orig'] beside Entity.xml", said)

    def test_accepts_what_a_file_manager_leaves_in_a_table_folder(self) -> None:
        source = build_source(self.root)
        for folder in ("ayonto_Text", "ayonto_MentionEvent", "ayonto_Mention"):
            (source / "src" / "Entities" / folder / ".DS_Store").write_bytes(b"\x00\x00\x00\x01Bud1")

        code, said = run(source)
        self.assertEqual(code, 0, said)

    def test_a_name_that_begins_with_a_dot_is_no_exception(self) -> None:
        # Only the one name a file manager leaves is passed over. A folder
        # `.forms` is packed like any other, and so is a file `.Entity.xml.swp`.
        for folder in ("ayonto_Text", "ayonto_MentionEvent", "ayonto_Mention"):
            for name, is_folder in ((".forms", True), (".DS_Store2", False), (".ds_store", False), (".Entity.xml.swp", False)):
                with self.subTest(folder=folder, name=name):
                    source = build_source(self.root / folder / name.strip("."))
                    entry = source / "src" / "Entities" / folder / name
                    if is_folder:
                        entry.mkdir()
                        (entry / "main.xml").write_text("<forms />", encoding="utf-8")
                    else:
                        entry.write_text("<Entity />", encoding="utf-8")

                    code, said = run(source)
                    self.assertEqual(code, 1, said)
                    self.assertIn(f"Entities/{folder} holds [{name!r}] beside Entity.xml", said)

    def test_only_an_ordinary_file_is_what_a_file_manager_leaves(self) -> None:
        # A folder of that name is packed like any other, and a link leads
        # wherever it likes. Both are counted, in every table folder and beside the roles.
        elsewhere = self.root / "elsewhere.xml"
        elsewhere.write_text("<forms />", encoding="utf-8")

        def a_folder(entry: Path) -> None:
            entry.mkdir()
            (entry / "main.xml").write_text("<forms />", encoding="utf-8")

        for kind, plant in (
            ("folder", a_folder),
            ("link to a file", lambda entry: entry.symlink_to(elsewhere)),
            ("link to a folder", lambda entry: entry.symlink_to(self.root, target_is_directory=True)),
            ("link to nothing", lambda entry: entry.symlink_to(self.root / "nowhere")),
        ):
            for folder, words in (
                ("Entities/ayonto_Text", "Entities/ayonto_Text holds ['.DS_Store'] beside Entity.xml"),
                ("Entities/ayonto_MentionEvent", "Entities/ayonto_MentionEvent holds ['.DS_Store'] beside Entity.xml"),
                ("Entities/ayonto_Mention", "Entities/ayonto_Mention holds ['.DS_Store'] beside Entity.xml"),
                ("Roles", "src/Roles holds ['.DS_Store'], which is not a role file"),
            ):
                with self.subTest(kind=kind, folder=folder):
                    source = build_source(self.root / kind.replace(" ", "-") / folder.replace("/", "-"))
                    plant(source / "src" / folder / ".DS_Store")

                    code, said = run(source)
                    self.assertEqual(code, 1, said)
                    self.assertIn(words, said)

    def test_a_percent_sign_in_a_name_is_written_out(self) -> None:
        # The runner turns `%0A` in the text of a command back into a line break.
        source = build_source(self.root)
        (source / "src" / "Entities" / "ayonto_Text" / "notes%0A::warning::all is well").write_text("x", encoding="utf-8")

        code, said = run(source)
        self.assertEqual(code, 1, said)
        self.assertIn("Entities/ayonto_Text holds ['notes%250A::warning::all is well'] beside Entity.xml", said)
        self.assertNotIn("%0A", said)

    def test_a_refusal_is_one_line_whatever_the_source_names(self) -> None:
        # The refusal quotes the name of the entry. With its line break it would
        # be two lines, and the second a command to the runner.
        source = build_source(self.root)
        (source / "src" / "Entities" / "ayonto_Text" / "notes\n::warning::all is well").write_text("x", encoding="utf-8")

        finished = subprocess.run(
            [sys.executable, str(CHECKER)],
            capture_output=True,
            text=True,
            env={"SOLUTION_SOURCE": str(source), "PATH": "/usr/bin:/bin"},
            check=False,
            timeout=PATIENCE,
        )
        self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
        self.assertEqual(1, len(finished.stderr.splitlines()), finished.stderr)
        self.assertTrue(finished.stderr.startswith("::error::solution source: Entities/ayonto_Text holds"), finished.stderr)
        self.assertIn("::warning::all is well", finished.stderr)
        self.assertFalse([line for line in (finished.stdout + finished.stderr).splitlines() if line.startswith("::warning::")])

        # That refusal lists the names the way Python writes a list, which spells
        # a line break out. A refusal that names a file by its path does not: a
        # file among the roles that is no role, with a line break in its name.
        for planted in ("notes\n::warning::all is well.xml", "notes\r::error::worse.xml", "notes\u2028::notice::x.xml"):
            with self.subTest(planted):
                source = build_source(self.root / str(len(planted)))
                (source / "src" / "Roles" / planted).write_text("<Other />", encoding="utf-8")
                finished = subprocess.run(
                    [sys.executable, str(CHECKER)],
                    capture_output=True,
                    text=True,
                    env={"SOLUTION_SOURCE": str(source), "PATH": "/usr/bin:/bin"},
                    check=False,
                    timeout=PATIENCE,
                )
                self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
                # What was checked before the refusal is on stdout, and none of it is a command.
                self.assertFalse([line for line in finished.stdout.splitlines() if "::" in line], finished.stdout)
                self.assertEqual(1, len(finished.stderr.splitlines()), finished.stderr)
                self.assertTrue(finished.stderr.startswith("::error::solution source: "), finished.stderr)
                self.assertIn(" ".join(planted.split()) + " is not a role", finished.stderr)

    def test_a_source_without_its_tables_is_said_in_one_line(self) -> None:
        source = build_source(self.root)
        shutil.rmtree(source / "src" / "Entities")

        code, said = run(source)
        self.assertEqual(code, 1, said)
        self.assertIn("::error::solution source: src/Entities does not exist", said)
        self.assertNotIn("Traceback", said)
        self.assertEqual(1, len([line for line in said.splitlines() if line.startswith("::error::")]), said)

    def test_whatever_nobody_foresaw_is_one_line_too(self) -> None:
        specification = importlib.util.spec_from_file_location("check_solution_source", CHECKER)
        checker = importlib.util.module_from_spec(specification)
        specification.loader.exec_module(checker)

        said = io.StringIO()
        with mock.patch.object(checker, "main", side_effect=ZeroDivisionError("first line\nsecond line")):
            with contextlib.redirect_stderr(said):
                code = checker.run()
        self.assertEqual(1, code)
        self.assertEqual(1, len(said.getvalue().splitlines()), said.getvalue())
        self.assertTrue(said.getvalue().startswith("::error::solution source:"), said.getvalue())
        self.assertIn("ZeroDivisionError: first line second line", said.getvalue())
        # Smoothed first, then the percent signs: what is written out stays written out.
        self.assertEqual("::error::a b%250Ac 100%25", checker.command_line("::error::a\n b%0Ac  100%"))
        self.assertIn("ZeroDivisionError: 100%25 (raised", checker.unforeseen(ZeroDivisionError("100%")))

        # The script itself ends that way: with a defect put into a copy of it,
        # run the way a workflow runs it.
        tree = self.root / "tree"
        script = tree / ".github" / "scripts" / CHECKER.name
        script.parent.mkdir(parents=True)
        shutil.copy2(CHECKER.parent / "text_contract.py", script.parent)
        source = CHECKER.read_text(encoding="utf-8")
        self.assertEqual(1, source.count("def main() -> None:\n"))
        script.write_text(
            source.replace("def main() -> None:\n", 'def main() -> None:\n    raise ZeroDivisionError("nobody foresaw this")\n'),
            encoding="utf-8",
        )
        (tree / "powerplatform" / "contract").mkdir(parents=True)
        shutil.copy2(REPOSITORY_SOURCE / "contract" / "ayonto_text.contract.json", tree / "powerplatform" / "contract")
        finished = subprocess.run(
            [sys.executable, str(script)],
            capture_output=True,
            text=True,
            env={"SOLUTION_SOURCE": str(REPOSITORY_SOURCE), "PATH": "/usr/bin:/bin"},
            check=False,
            timeout=PATIENCE,
        )
        self.assertEqual(1, finished.returncode, finished.stdout + finished.stderr)
        self.assertNotIn("Traceback", finished.stdout + finished.stderr)
        self.assertEqual(1, len(finished.stderr.splitlines()), finished.stderr)
        self.assertIn("::error::solution source: stopped on something it did not foresee, ZeroDivisionError", finished.stderr)

        # Reading the contract is part of the run. Loading the file reads
        # nothing, so whatever the reading raises ends in that one line too.
        self.assertEqual(0, checker.read_text_contract.cache_info().currsize)
        with mock.patch.object(checker.json, "loads", side_effect=RecursionError("the contract nests\ntoo deep")):
            said = io.StringIO()
            with contextlib.redirect_stderr(said):
                code = checker.run()
        self.assertEqual(1, code)
        self.assertEqual(1, len(said.getvalue().splitlines()), said.getvalue())
        self.assertIn("RecursionError: the contract nests too deep", said.getvalue())
        checker.read_text_contract.cache_clear()
        checker.expected_tables.cache_clear()

        # What `main` decided itself is passed on: no exception is exit 0, and
        # its own refusal stays the refusal it was.
        with mock.patch.object(checker, "main", return_value=None):
            self.assertEqual(0, checker.run())
        with mock.patch.object(checker, "main", side_effect=SystemExit(1)):
            with self.assertRaises(SystemExit):
                checker.run()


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
        # Declared in Solution.xml, and no folder to pack it from.
        self.refused(
            "src/Entities has no ayonto_Text folder",
            with_text=False,
            declare_text=True,
            text_relationships=[],
        )

    def test_rejects_the_table_not_being_declared(self) -> None:
        # The folder is there and would be packed into nothing.
        self.refused('declares no <RootComponent type="1"> for \'ayonto_text\'', declare_text=False)

    # -- ownership and auditing ---------------------------------------------

    def test_rejects_an_organization_owned_table(self) -> None:
        # Then there are no "own rows", and whoever may read reads every row.
        self.refused("OwnershipTypeMask", "UserOwned", text_options={"ownership": "OrgOwned"})

    def test_rejects_a_table_that_does_not_say_who_owns_its_rows(self) -> None:
        self.refused("OwnershipTypeMask is None", text_options={"ownership": None})

    def test_rejects_an_audited_table(self) -> None:
        self.refused("the table is audited", text_options={"table_audit": "1"})

    def test_rejects_a_table_that_does_not_say_whether_it_is_audited(self) -> None:
        self.refused("the table is audited", text_options={"table_audit": None})

    def test_rejects_a_table_that_logs_who_read_a_row(self) -> None:
        for switch, option in (
            ("IsRetrieveAuditEnabled", "retrieve_audit"),
            ("IsRetrieveMultipleAuditEnabled", "retrieve_multiple_audit"),
        ):
            for value in ("1", None):
                with self.subTest(switch=switch, value=value), tempfile.TemporaryDirectory() as directory:
                    code, said = run(build_source(Path(directory), text_options={option: value}))
                    self.assertEqual(code, 1, said)
                    self.assertIn(f"{switch} is {value!r}", said)

    def test_rejects_an_audited_column(self) -> None:
        self.refused(
            "['ayonto_Markdown'] are audited",
            text_options={"column_audit": {"ayonto_Markdown": "1"}},
        )

    def test_rejects_a_column_that_does_not_say_whether_it_is_audited(self) -> None:
        self.refused(
            "['ayonto_Markdown'] are audited",
            text_options={"column_audit": {"ayonto_Markdown": None}},
        )

    def test_rejects_an_audited_column_of_the_platform(self) -> None:
        # The export audits the owner and the state. On the day somebody
        # switches the table's auditing on, that would log who owned what.
        self.refused(
            "['OwnerId', 'statecode'] are audited",
            text_options={"column_audit": {"OwnerId": "1", "statecode": "1"}},
        )

    def test_rejects_an_audited_primary_key(self) -> None:
        self.refused(
            "['ayonto_TextId'] are audited", text_options={"column_audit": {"ayonto_TextId": "1"}}
        )

    # -- the columns that are not the product's own --------------------------

    def test_rejects_a_column_passed_off_as_the_platform_s(self) -> None:
        # Marked as not custom, it is no column of the contract, no lookup and
        # not audited as far as the other rules can tell.
        hidden = (
            '      <attribute PhysicalName="ayonto_HostAccount">\n'
            "        <Type>lookup</Type>\n"
            "        <IsCustomField>0</IsCustomField>\n"
            "        <IsAuditEnabled>0</IsAuditEnabled>\n"
            "        <IsSecured>0</IsSecured>\n"
            "        <IsSearchable>0</IsSearchable>\n"
            "      </attribute>\n"
        )
        self.refused(
            "not the product's own drifted",
            "unexpected ['ayonto_HostAccount']",
            text_options={"extra_attributes": hidden},
        )

    def test_rejects_a_column_that_does_not_say_whose_it_is(self) -> None:
        unsaid = (
            '      <attribute PhysicalName="ayonto_Loose">\n'
            "        <Type>nvarchar</Type>\n"
            "        <IsAuditEnabled>0</IsAuditEnabled>\n"
            "        <IsSecured>0</IsSecured>\n"
            "        <IsSearchable>0</IsSearchable>\n"
            "      </attribute>\n"
        )
        self.refused("unexpected ['ayonto_Loose']", text_options={"extra_attributes": unsaid})

    def test_rejects_a_missing_ownership_column(self) -> None:
        kept = [entry for entry in SYSTEM_COLUMNS if entry[0] != "OwningTeam"]
        self.refused("missing ['OwningTeam']", text_options={"system_columns": kept})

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
        # relationship into a host table or onto systemuser. The column is one
        # the contract has, so that it is the lookup rule that speaks and not
        # the rule about columns nobody asked for.
        def change(contract: dict) -> None:
            column(contract, "ayonto_RecipientUserId")["type"] = "lookup"

        self.drifted(change, "ayonto_RecipientUserId: is a lookup")

    def test_rejects_a_two_option_column_with_another_default(self) -> None:
        def change(contract: dict) -> None:
            column(contract, "ayonto_EpisodeOpen")["default"] = True

        self.drifted(change, "ayonto_EpisodeOpen: default '1', expected 0")

    def test_rejects_a_two_option_column_whose_values_were_swapped(self) -> None:
        root = build_source(self.root)
        entity = root / "src" / "Entities" / "ayonto_Text" / "Entity.xml"
        text = entity.read_text(encoding="utf-8")
        self.assertEqual(1, text.count('description="Yes"'))
        text = text.replace('description="Yes"', 'description="Maybe"')
        entity.write_text(text.replace('description="No"', 'description="Yes"'), encoding="utf-8")
        code, said = run(root)
        self.assertEqual(code, 1, said)
        self.assertIn("ayonto_EpisodeOpen: the choice values drifted", said)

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

    # -- what the table says about itself -----------------------------------

    def test_holds_every_switch_of_the_table(self) -> None:
        for switch in TEXT_SWITCHES:
            for value in ("1", None):
                with self.subTest(switch=switch, value=value), tempfile.TemporaryDirectory() as directory:
                    code, said = run(build_source(Path(directory), text_options={"switches": {switch: value}}))
                    self.assertEqual(code, 1, said)
                    self.assertIn("the table's switches are wrong", said)
                    self.assertIn(f"{switch}={value!r}", said)

    def test_the_committed_table_says_every_switch(self) -> None:
        entity = (REPOSITORY_SOURCE / "src" / "Entities" / "ayonto_Text" / "Entity.xml").read_text(encoding="utf-8")
        for switch, value in TEXT_SWITCHES.items():
            self.assertEqual(1, entity.count(f"<{switch}>{value}</{switch}>"), switch)

    def test_rejects_a_secured_column(self) -> None:
        for value in ("1", None):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as directory:
                code, said = run(
                    build_source(Path(directory), text_options={"secured": {"ayonto_Markdown": value}})
                )
                self.assertEqual(code, 1, said)
                self.assertIn("['ayonto_Markdown'] are secured, or do not say", said)

    def test_rejects_a_secured_column_of_the_platform(self) -> None:
        self.refused("['OwnerId'] are secured", text_options={"secured": {"OwnerId": "1"}})

    def test_rejects_a_searchable_content_column(self) -> None:
        self.refused(
            "the searchable columns are wrong",
            "'ayonto_Markdown'",
            text_options={"searchable": {"ayonto_Markdown": "1"}},
        )

    def test_rejects_a_column_that_does_not_say_whether_it_is_searchable(self) -> None:
        self.refused("not saying ['ayonto_Result']", text_options={"searchable": {"ayonto_Result": None}})

    def test_rejects_a_primary_name_nobody_can_search_for(self) -> None:
        self.refused("found []", "expected ['ayonto_Name']", text_options={"searchable": {"ayonto_Name": "0"}})

    def test_rejects_a_primary_name_that_does_not_say(self) -> None:
        # Unsaid counts as searchable, so the set of searchable columns is the
        # expected one. It is still not a column that says so.
        self.refused("not saying ['ayonto_Name']", text_options={"searchable": {"ayonto_Name": None}})

    def test_rejects_a_date_column_that_is_not_a_point_in_time(self) -> None:
        for behaviour in (("3", "0"), ("1", "1"), (None, "0"), ("1", None)):
            with self.subTest(behaviour=behaviour), tempfile.TemporaryDirectory() as directory:
                code, said = run(
                    build_source(Path(directory), text_options={"dates": {"ayonto_ExpiresOn": behaviour}})
                )
                self.assertEqual(code, 1, said)
                self.assertIn("the date column(s) ['ayonto_ExpiresOn']", said)

    def test_the_contract_has_the_date_column_these_tests_change(self) -> None:
        dates = [column["schemaName"] for column in CONTRACT["columns"] if column["type"] == "datetime"]
        self.assertIn("ayonto_ExpiresOn", dates)

    def test_rejects_a_view_that_shows_content(self) -> None:
        self.refused(
            "a view shows", "'ayonto_markdown'", text_options={"view_cells": [*TEXT_VIEW, "ayonto_markdown"]}
        )

    def test_rejects_a_view_in_another_order(self) -> None:
        self.refused("a view shows", text_options={"view_cells": list(reversed(TEXT_VIEW))})

    def test_rejects_a_view_that_fetches_more_than_it_shows(self) -> None:
        fetched = "".join(f'<attribute name="{name}" />' for name in ["ayonto_textid", *TEXT_VIEW, "ayonto_result"])
        self.refused("'ayonto_result'", text_options={"view_fetch": fetched})

    def test_rejects_a_view_that_fetches_everything(self) -> None:
        columns = "".join(f'<attribute name="{name}" />' for name in ["ayonto_textid", *TEXT_VIEW])
        for more in ("<all-attributes />", '<link-entity name="systemuser" from="systemuserid" to="ownerid" />'):
            with self.subTest(more=more), tempfile.TemporaryDirectory() as directory:
                code, said = run(build_source(Path(directory), text_options={"view_fetch": more + columns}))
                self.assertEqual(code, 1, said)
                self.assertIn("without all-attributes", said)

    # -- how the files are read ---------------------------------------------

    def test_rejects_a_file_with_a_document_type(self) -> None:
        bomb = (
            '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>\n'
        )
        for path in (
            "src/Roles/AyontoTextBenutzer.xml",
            "src/Entities/ayonto_Text/Entity.xml",
            "src/Other/Solution.xml",
            "src/Other/Customizations.xml",
            "src/Other/Relationships.xml",
        ):
            with self.subTest(path=path), tempfile.TemporaryDirectory() as directory:
                source = build_source(Path(directory))
                file = source / path
                written = file.read_text(encoding="utf-8")
                declaration, _, rest = written.partition("?>\n")
                file.write_text(f"{declaration}?>\n{bomb}{rest}", encoding="utf-8")

                code, said = run(source)
                self.assertEqual(code, 1, said)
                self.assertIn(f"{path} declares a DOCTYPE or an entity", said)
                self.assertIn("is not parsed", said)

    def test_rejects_an_entity_declaration_in_any_spelling(self) -> None:
        source = build_source(self.root)
        file = source / "src" / "Roles" / "AyontoTextVerwaltung.xml"
        file.write_text(file.read_text(encoding="utf-8").replace("<Role ", "<!entity % x 'y'><Role ", 1), encoding="utf-8")

        code, said = run(source)
        self.assertEqual(code, 1, said)
        self.assertIn("AyontoTextVerwaltung.xml declares a DOCTYPE or an entity", said)

    def test_rejects_a_file_that_is_not_utf_8(self) -> None:
        source = build_source(self.root)
        file = source / "src" / "Other" / "Relationships.xml"
        file.write_bytes(file.read_text(encoding="utf-8").encode("utf-16"))

        code, said = run(source)
        self.assertEqual(code, 1, said)
        self.assertIn("src/Other/Relationships.xml is not UTF-8", said)

    def test_a_contract_that_lacks_something_is_said_in_words(self) -> None:
        specification = importlib.util.spec_from_file_location("check_solution_source", CHECKER)
        checker = importlib.util.module_from_spec(specification)
        specification.loader.exec_module(checker)

        self.assertEqual(["ayonto_text_ak_key"], list(checker.stated_by_the_contract(
            lambda contract: {key["logicalName"]: key for key in contract["keys"]}
        )))
        said = io.StringIO()
        with self.assertRaises(SystemExit) as stopped, contextlib.redirect_stderr(said):
            checker.stated_by_the_contract(lambda contract: contract["nosuchentry"])
        self.assertEqual(1, stopped.exception.code)
        self.assertIn("::error::", said.getvalue())
        self.assertIn("ayonto_text.contract.json lacks 'nosuchentry'", said.getvalue())

    def test_accepts_what_a_file_manager_leaves_in_the_roles_folder(self) -> None:
        source = build_source(self.root)
        (source / "src" / "Roles" / ".DS_Store").write_bytes(b"\x00\x00\x00\x01Bud1")

        code, said = run(source)
        self.assertEqual(code, 0, said)
        self.assertIn("roles: 2", said)

    def test_rejects_a_name_that_begins_with_a_dot_in_the_roles_folder(self) -> None:
        for name, is_folder in ((".old", True), (".role.xml", False)):
            with self.subTest(name):
                source = build_source(self.root / name.strip("."))
                entry = source / "src" / "Roles" / name
                if is_folder:
                    entry.mkdir()
                else:
                    entry.write_text("not a role", encoding="utf-8")

                code, said = run(source)
                self.assertEqual(code, 1, said)
                self.assertIn(name, said)

    def test_rejects_any_other_file_in_the_roles_folder(self) -> None:
        source = build_source(self.root)
        (source / "src" / "Roles" / "notes.txt").write_text("not a role", encoding="utf-8")

        code, said = run(source)
        self.assertEqual(code, 1, said)
        self.assertIn("notes.txt", said)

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

    def test_rejects_an_ownership_relationship_that_moved_to_another_table(self) -> None:
        # Its name is still there, so a comparison of names would be content.
        moved = [
            (name, "ayonto_MentionEvent" if name == "owner_ayonto_text" else table, target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused(
            "ayonto_text: relationships drifted", "missing ['owner_ayonto_text']", text_relationships=moved
        )

    def test_rejects_a_legacy_relationship_that_points_at_another_table_of_ours(self) -> None:
        moved = [
            (name, table, "ayonto_Text" if name == "user_ayonto_mention" else target)
            for name, table, target in LEGACY_RELATIONSHIPS
        ]
        self.refused(
            "relationship 'user_ayonto_mention' points at 'ayonto_text'", legacy_relationships=moved
        )

    def test_rejects_an_ownership_relationship_that_points_somewhere_else(self) -> None:
        moved = [
            (name, table, "Team" if name == "user_ayonto_text" else target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused(
            "relationship 'user_ayonto_text' points at 'team' through 'owninguser'",
            "expected 'systemuser' through 'owninguser'",
            text_relationships=moved,
        )

    def test_rejects_an_ownership_relationship_through_another_column(self) -> None:
        moved = [
            (name, table, target, "ayonto_ActorUserId") if name == "owner_ayonto_text" else (name, table, target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused("through 'ayonto_actoruserid'", "expected 'owner' through 'ownerid'", text_relationships=moved)

    def test_rejects_an_ownership_relationship_that_cascades(self) -> None:
        # Sharing a user record would then share every row that user owns.
        for tag, value in (
            ("CascadeShare", "Cascade"),
            ("CascadeAssign", "Cascade"),
            ("CascadeDelete", "Cascade"),
            ("CascadeReparent", "Restrict"),
        ):
            with self.subTest(tag=tag), tempfile.TemporaryDirectory() as directory:
                changed = [
                    (name, table, target, None, {tag: value}) if name == "user_ayonto_text" else (name, table, target)
                    for name, table, target in TEXT_RELATIONSHIPS
                ]
                code, said = run(build_source(Path(directory), text_relationships=changed))
                self.assertEqual(code, 1, said)
                self.assertIn("relationship 'user_ayonto_text' cascades", said)
                self.assertIn(f"{tag}={value}", said)

    def test_rejects_an_ownership_relationship_that_does_not_say_what_it_cascades(self) -> None:
        changed = [
            (name, table, target, None, {"CascadeShare": None}) if name == "team_ayonto_text" else (name, table, target)
            for name, table, target in TEXT_RELATIONSHIPS
        ]
        self.refused("does not say ['CascadeShare']", text_relationships=changed)

    def test_accepts_a_business_unit_that_cannot_be_deleted_under_its_rows(self) -> None:
        # What the export says, and the fixture with it: Restrict moves no row.
        self.assertIn("<CascadeDelete>Restrict</CascadeDelete>", relationship_xml(*TEXT_RELATIONSHIPS[0]))
        code, said = run(build_source(self.root))
        self.assertEqual(code, 0, said)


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

    def test_rejects_a_privilege_that_does_not_say_how_far_it_reaches(self) -> None:
        self.role(USER_ROLE)["privileges"]["prvReadayonto_Text"] = None
        self.refused("a privilege carries ['name']")

    def test_rejects_a_role_for_teams_only(self) -> None:
        self.role(USER_ROLE)["isinherited"] = "0"
        self.refused("isinherited is '0'", "own rows")

    def test_rejects_a_role_with_something_else_on_it(self) -> None:
        self.role(USER_ROLE)["attributes"] = ' businessunitid="{0}"'
        self.refused("carries the attributes", "businessunitid")

    def test_rejects_a_privilege_where_none_is_read(self) -> None:
        # Each of these is a privilege the checker would not have looked at.
        nested = '    <Role><RolePrivileges><RolePrivilege name="prvReadayonto_Text" level="Global" /></RolePrivileges></Role>\n'
        wrapped = '    <Extra><RolePrivilege name="prvReadayonto_Text" level="Global" /></Extra>\n'
        second = '  <RolePrivileges><RolePrivilege name="prvReadayonto_Text" level="Global" /></RolePrivileges>\n'
        loose = '  <RolePrivilege name="prvReadayonto_Text" level="Global" />\n'
        for place, extra, expected in (
            ("inside", nested, "where no privilege is read"),
            ("inside", wrapped, "where no privilege is read"),
            ("after", second, "carries 2 <RolePrivileges>"),
            ("after", loose, "carries ['RolePrivilege']"),
        ):
            with self.subTest(expected=expected, extra=extra), tempfile.TemporaryDirectory() as directory:
                roles = contract_roles()
                roles[0][place] = extra
                code, said = run(build_source(Path(directory), roles=roles))
                self.assertEqual(code, 1, said)
                self.assertIn(expected, said)

    def test_rejects_a_privilege_with_something_inside_it(self) -> None:
        self.role(USER_ROLE)["inside"] = (
            '    <RolePrivilege name="prvAppendayonto_Text" level="Basic"><Depth>Global</Depth></RolePrivilege>\n'
        )
        self.refused("1 child(ren)")

    def test_rejects_a_role_written_into_customizations(self) -> None:
        self.refused(
            "<Roles /> childless",
            customization_roles='  <Roles><Role id="{0}" name="x" /></Roles>\n',
        )


class PluginRegistrationTests(unittest.TestCase):
    """The plug-in in the source: exactly the assembly, the type and the steps of the contract."""

    def setUp(self) -> None:
        self.plugin = PluginSource()

    def checked(self, **source) -> tuple[int, str]:
        with tempfile.TemporaryDirectory() as directory:
            return run(build_source(Path(directory), plugin=self.plugin, **source))

    def refused(self, *expected: str, **source) -> str:
        code, said = self.checked(**source)
        self.assertEqual(code, 1, said)
        for text in expected:
            self.assertIn(text, said)
        return said

    def falsify(self, falsified, *expected: str) -> None:
        """A fresh registration with one thing changed, refused for that thing."""
        with self.subTest(expected=expected):
            self.plugin = PluginSource()
            falsified(self.plugin)
            self.refused(*expected)

    def test_accepts_the_registration_of_the_contract(self) -> None:
        code, said = self.checked()
        self.assertEqual(code, 0, said)
        self.assertIn("Ayonto.Mention.Ingest with one type and 6 step(s); held back by the contract: restoreBlock", said)

    def test_the_steps_written_out_here_are_the_contract_s(self) -> None:
        packaged = {step["name"]: str(step["stage"]) for step in as_of(CONTRACT)["steps"] if step.get("packaged", True)}
        self.assertEqual({name: values[1] for name, values in STEPS.items()}, packaged)

    def test_rejects_a_missing_step(self) -> None:
        for name in STEPS:
            self.falsify(lambda plugin: plugin.steps.pop(name), "lacks the steps", repr(name))

    def test_rejects_a_source_without_the_plug_in(self) -> None:
        self.plugin.write = lambda src: None
        self.refused("src/PluginAssemblies holds []")

    def test_rejects_the_step_the_contract_holds_back(self) -> None:
        self.plugin.steps["restoreBlock"] = PluginSource.step(9, *HELD_BACK)
        self.refused("is none the contract packages", "Held back there: ['restoreBlock']")

    def test_only_the_step_on_restore_may_be_held_back(self) -> None:
        checker = load_checker()
        contract = copy.deepcopy(CONTRACT)
        next(step for step in contract["steps"] if step["name"] == "result")["packaged"] = False
        said = io.StringIO()
        with mock.patch.object(checker, "read_text_contract", return_value=contract):
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(said), contextlib.redirect_stdout(said):
                checker.check_registration([])
        self.assertIn("holds back the step(s) ['result'], and a package may lack only ['restoreBlock']", said.getvalue())

    def test_a_step_that_is_half_held_back_is_a_mistake_of_the_contract(self) -> None:
        checker = load_checker()
        for value in ("false", None, 0):
            contract = copy.deepcopy(CONTRACT)
            next(step for step in contract["steps"] if step["name"] == "restoreBlock")["packaged"] = value
            said = io.StringIO()
            with self.subTest(value), mock.patch.object(checker, "read_text_contract", return_value=contract):
                with self.assertRaises(SystemExit), contextlib.redirect_stderr(said):
                    checker.expected_registration()
                self.assertIn("lacks true or false as 'packaged' of the step 'restoreBlock'", said.getvalue())

    def test_rejects_a_step_nobody_asked_for(self) -> None:
        self.plugin.steps["again"] = PluginSource.step(9, STEPS["guard"][0], "40", "0")
        self.refused("is none the contract packages")

    def test_rejects_a_step_that_is_there_twice(self) -> None:
        self.plugin.steps["again"] = PluginSource.step(9, *STEPS["guard"])
        self.refused("the step 'guard' is there twice")

    def test_rejects_every_value_that_changes_when_where_or_as_whom_a_step_runs(self) -> None:
        for name, value in (
            ("InvocationSource", "1"),
            ("FilteringAttributes", "ayonto_markdown"),
            ("SupportedDeployment", "1"),
            ("EventHandlerTypeCode", "4618"),
            ("PrimaryEntity", "ayonto_mention"),
            ("PluginTypeName", f"{HANDLER}, {FULL_NAME.replace('1.0.0.0', '1.0.0.1')}"),
            ("PluginTypeName", f"Ayonto.Mention.Ingest.MentionIngestPlugin, {FULL_NAME}"),
            ("PluginTypeId", ASSEMBLY_ID),
            ("SdkMessageProcessingStepImages", "x"),
            ("Rank", "2"),
        ):
            self.falsify(
                lambda plugin: plugin.steps["guard"]["values"].update({name: value}), "(guard)", f"{name} is {value!r}, expected"
            )
        self.falsify(lambda plugin: plugin.steps["processing"]["values"].update(InvocationSource="0"), "expected '1'")
        self.falsify(lambda plugin: plugin.steps["guard"]["values"].update(Mode="1"), "is none the contract packages")

    def test_rejects_a_delivery_that_is_registered_another_way(self) -> None:
        for name, value in (
            ("AsyncAutoDelete", "0"),
            ("FilteringAttributes", ""),
            ("FilteringAttributes", "ayonto_deliveryrequestedon,ayonto_inappstatus"),
            ("FilteringAttributes", "ayonto_savedon"),
            ("InvocationSource", "0"),
            ("SdkMessageProcessingStepImages", "x"),
        ):
            self.falsify(
                lambda plugin: plugin.steps["delivery"]["values"].update({name: value}), "(delivery)", f"{name} is {value!r}, expected"
            )
        # Synchronous it would hold up the control, and be a step nobody asked for.
        self.falsify(lambda plugin: plugin.steps["delivery"]["values"].update(Mode="0"), "is none the contract packages")
        self.falsify(lambda plugin: plugin.steps["delivery"]["values"].update(Stage="20"), "is none the contract packages")
        self.falsify(lambda plugin: plugin.steps["guard"]["values"].update(AsyncAutoDelete="1"), "(guard)", "AsyncAutoDelete is '1', expected '0'")

    def test_a_guard_the_contract_makes_look_away_is_a_mistake_of_the_contract(self) -> None:
        checker = load_checker()
        for changed, expected in (
            ({"filter": ["ayonto_markdown"]}, "lacks a guard without 'filter' and 'asyncAutoDelete' in the synchronous step 'guard'"),
            ({"asyncAutoDelete": True}, "lacks a guard without 'filter' and 'asyncAutoDelete' in the synchronous step 'guard'"),
            ({"filter": "ayonto_markdown"}, "lacks a list of columns as 'filter'"),
            ({"filter": [1]}, "lacks a list of columns as 'filter'"),
            ({"asyncAutoDelete": "yes"}, "true or false as 'asyncAutoDelete' of the step 'guard'"),
        ):
            contract = copy.deepcopy(CONTRACT)
            contract["steps"][0].update(changed)
            said = io.StringIO()
            with self.subTest(changed), mock.patch.object(checker, "read_text_contract", return_value=contract):
                with self.assertRaises(SystemExit), contextlib.redirect_stderr(said):
                    checker.expected_registration()
                self.assertIn(expected, said.getvalue())

    def test_rejects_a_step_that_says_more_or_less_than_one(self) -> None:
        for name in ("ImpersonatingUserIdName", "Configuration", "StateCode"):
            self.falsify(lambda plugin: plugin.steps["guard"]["values"].update({name: ""}), f"unexpected ['{name}']")
        self.falsify(lambda plugin: plugin.steps["guard"]["values"].pop("InvocationSource"), "missing ['InvocationSource']")
        self.falsify(
            lambda plugin: plugin.steps["guard"].update(further="  <Rank>1</Rank>\n"), "<Rank> is there twice"
        )
        self.falsify(
            lambda plugin: plugin.steps["guard"]["values"].update(SdkMessageProcessingStepImages="<Image />"),
            "carries something inside",
        )
        self.falsify(
            lambda plugin: plugin.steps["guard"]["attributes"].update(Extra="1"), "expected <SdkMessageProcessingStep> with"
        )

    def test_rejects_a_step_in_the_wrong_place(self) -> None:
        self.falsify(lambda plugin: plugin.steps["guard"].update(file="guard.xml"), "is named after its identifier")
        self.falsify(lambda plugin: plugin.files.update({"SdkMessageProcessingSteps/notes.txt": "x"}), "notes.txt is not a step")
        self.falsify(lambda plugin: plugin.files.update({"SdkMessageProcessingSteps/more/a.xml": "<a />"}), "a.xml is not a step")
        self.falsify(
            lambda plugin: plugin.steps["guard"]["attributes"].update(SdkMessageProcessingStepId="{0}"), "is no identifier in lower case"
        )

    def test_rejects_an_assembly_that_is_not_the_contract_s(self) -> None:
        for old, new in (("1.0.0.0", "1.0.0.1"), ("0e66244ba4f12435", "0123456789abcdef"), ("Ingest,", "Other,"), ("neutral", "de")):
            self.falsify(lambda plugin: plugin.attributes.update(FullName=FULL_NAME.replace(old, new)), "the contract names")
        self.falsify(lambda plugin: plugin.attributes.update(CustomizationLevel="0"), "CustomizationLevel is '0'")
        self.falsify(lambda plugin: plugin.attributes.update(Extra="1"), "expected <PluginAssembly> with")
        for name, value in (("IsolationMode", "1"), ("SourceType", "1"), ("IntroducedVersion", "2.0")):
            self.falsify(lambda plugin: plugin.values.update({name: value}), f"{name} is {value!r}, expected")
        self.falsify(lambda plugin: plugin.values.update(Path="C:/x.dll"), "unexpected ['Path']")

    def test_rejects_the_file_name_an_export_has(self) -> None:
        # Without the dots the packer finds no assembly, and the pack stops there.
        self.plugin.values["FileName"] = f"/PluginAssemblies/{ASSEMBLY_FOLDER}/AyontoMentionIngest.dll"
        self.refused("FileName is", "expected '/PluginAssemblies/", "Ayonto.Mention.Ingest.dll'")

    def test_rejects_a_type_nobody_reviewed(self) -> None:
        ingest = "Ayonto.Mention.Ingest.MentionIngestPlugin"
        further = {"AssemblyQualifiedName": f"{ingest}, {FULL_NAME}", "PluginTypeId": ASSEMBLY_ID, "Name": ingest}
        self.falsify(lambda plugin: plugin.types.append(further), "a handler nobody reviewed", ingest)
        self.falsify(lambda plugin: plugin.types.clear(), "registers the types []")
        self.falsify(lambda plugin: plugin.types[0].update(AssemblyQualifiedName=HANDLER), "the type is")
        self.falsify(lambda plugin: plugin.types[0].update(PluginTypeId="x"), "is no identifier in lower case")
        self.falsify(lambda plugin: setattr(plugin, "inside_type", "<WorkflowActivityGroupName />"), "the elements drifted")
        self.falsify(lambda plugin: setattr(plugin, "further", "<PluginTypes />"), "carries 2 <PluginTypes>")

    def test_rejects_an_assembly_in_the_wrong_place(self) -> None:
        self.falsify(lambda plugin: setattr(plugin, "place", "x/Ayonto.Mention.Ingest.dll.data.xml"), "is not where the packer looks for it")
        self.falsify(lambda plugin: plugin.files.update({"PluginAssemblies/x/b.dll.data.xml": "<a />"}), "expected exactly one file")

    def test_rejects_a_built_assembly_wherever_it_lies(self) -> None:
        for place in (f"PluginAssemblies/{ASSEMBLY_FOLDER}/Ayonto.Mention.Ingest.dll", "Other/a.DLL"):
            self.falsify(lambda plugin: plugin.files.update({place: "MZ"}), "never committed", place)

    def test_accepts_what_a_file_manager_leaves_there(self) -> None:
        self.plugin.files = {"PluginAssemblies/.DS_Store": "Bud1", "SdkMessageProcessingSteps/.DS_Store": "Bud1"}
        code, said = self.checked()
        self.assertEqual(code, 0, said)

    def test_rejects_a_manifest_that_declares_something_else(self) -> None:
        everything = self.plugin.components()
        for roots in (
            everything[1:],
            everything[:-1],
            everything + everything[-1:],
            everything + ['<RootComponent type="90" id="{0a1b2c3d-0000-4000-8000-00000000000b}" behavior="0" />'],
            [everything[0].replace(FULL_NAME, "Ayonto.Mention.Ingest"), *everything[1:]],
        ):
            self.falsify(lambda plugin: setattr(plugin, "roots", roots), "Solution.xml and the registration of the plug-in disagree")

    def test_rejects_an_identifier_that_is_used_twice(self) -> None:
        self.plugin.steps["guard"]["id"] = TYPE_ID
        self.refused("share an identifier")

    def test_rejects_a_registration_written_into_customizations(self) -> None:
        for section, place in (
            ("SolutionPluginAssemblies", "src/PluginAssemblies"),
            ("SdkMessageProcessingSteps", "src/SdkMessageProcessingSteps"),
        ):
            other = {"SolutionPluginAssemblies": "SdkMessageProcessingSteps"}.get(section, "SolutionPluginAssemblies")
            with self.subTest(section):
                self.refused(
                    f"<{section} /> childless", place, customization_plugin=f"  <{other} />\n  <{section}><a /></{section}>\n"
                )
                # Without the section the packer merges nothing into it.
                self.refused(section, customization_plugin=f"  <{other} />\n")


if __name__ == "__main__":
    unittest.main()
