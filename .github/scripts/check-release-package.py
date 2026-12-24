#!/usr/bin/env python3
"""Reads a built solution package and refuses to let a wrong one be published.

A successful SolutionPackager run is not evidence that the package is right.
It reports a component it could not take as a line in its log and then packs
what it has, exits zero, and the build goes green around a package that is
missing something. So the artifact itself is opened and read, and every claim
made about it on the release page is checked here first.

What this release is allowed to contain is deliberately narrow: the Ayonto
Mention code component, the three tables, the two security roles of the tool
table, the plug-in that guards it and the three files of the setup page, and
nothing else. No flows, no connection references, no environment variables.

**One assembly, and one of its two types.** The assembly holds the plug-in of the
tool table and the server-side ingest of mentions. The first is expected with the
steps the data contract packages; without it a package is not released. The second
is not registered yet, and `PLUGIN_ASSEMBLY_REQUIRED` says so: a package that
registers its type is refused. See `server/README.md`.

The **plug-in of the tool table** is a second, separate question, and it has no
switch. Which assembly, which type and which steps guard `ayonto_text` is stated
in the data contract (`powerplatform/contract/ayonto_text.contract.json`, under
`plugin` and `steps`), and whether a package carries them is read from the
package: `read_text_plugin`. A package that has the roles and not all of that is
never published. See `check_text_guard`.

**Both live in one assembly.** The solution has a single plug-in assembly, and the
data contract names the ingest's for the plug-in of the tool table: another type
in the same file. So the assembly reaches a package with the guard, whatever the
gate says. What the closed gate still holds is that nothing of the ingest is
registered: the assembly declares the one type of the tool table and no other,
and no step but the tool table's is in the package. What an open gate expects was
written for an assembly of the ingest's own and has not been rewritten for the
shared one. Until it is, an open gate refuses every package that carries the
guard, and says so. See `check_plugin`.

From v1.1.0 the table is **required**, not merely permitted. Up to v1.0.2 this
file refused an Entities section outright, because the package was the client
only and a table appearing in it would have meant something had gone wrong. A
release that is supposed to install a table and does not is the same class of
silent failure in the other direction, so the check is inverted rather than
dropped: the table's name, ownership, columns and view are stated below and held
against what was actually packed.

Fails closed: anything expected and missing, anything present and unexpected,
and anything it cannot read at all is an error.

Two notes for a reader who greps this file:

* The XML read here is the package this same job has just built, from source in
  this repository. The standard library parser is used because a release checker
  is not the place to add a dependency. It fetches nothing from outside; what it
  would still do is expand entities a document declares for itself, and a
  package has no reason to carry a document type. So `parse_xml` refuses a
  DOCTYPE and an entity declaration before anything is parsed, and every XML
  file of the package is read through it.
* `eval(` appears below as a *string to search for* inside the built bundle. It
  is how a development build is told from a production one; nothing here
  evaluates anything.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import traceback
import zipfile
import zlib
from pathlib import Path
from typing import NamedTuple
from xml.etree import ElementTree

from dotnet_assembly import NotAnAssembly, read_assembly
from text_contract import as_of

SOLUTION_UNIQUE_NAME = "AyontoMention"
PUBLISHER_UNIQUE_NAME = "Ayonto"
PUBLISHER_PREFIX = "ayonto"
#: The prefix the `Ayonto` publisher already carries where this product is
#: installed. Fixed by the release preparation and checked here, so one publisher
#: does not arrive at an environment wearing a different number each release.
PUBLISHER_OPTION_VALUE_PREFIX = "14144"
CONTROL_SCHEMA_NAME = "ayonto_Ayonto.AyontoMentionControl"
CONTROL_NAMESPACE = "Ayonto"
CONTROL_CONSTRUCTOR = "AyontoMentionControl"
#: The productive legacy control, which lives in the same environments under the
#: same publisher. This package must never carry it: the two components are not
#: versions of one another — this one requires configuration the legacy contract
#: has no place for — and a package claiming that identity would land on top of a
#: control that forms are already using.
LEGACY_CONTROL_SCHEMA_NAME = "ayonto_Ayonto.MentionControl"
LEGACY_CONTROL_CONSTRUCTOR = "MentionControl"
#: The second legacy control, which shares the publisher and must never be here.
LEGACY_GROUP_CONTROL_SCHEMA_NAME = "ayonto_Ayonto.GroupDetailListControl"
#: Type 66 is a custom control, type 1 an entity, 90 a plug-in type and 91 a
#: plug-in assembly. See the solution component type table.
CUSTOM_CONTROL_COMPONENT_TYPE = "66"
ENTITY_COMPONENT_TYPE = "1"
#: A security role. Declared by identifier rather than by schema name.
ROLE_COMPONENT_TYPE = "20"
PLUGIN_TYPE_COMPONENT_TYPE = "90"
PLUGIN_ASSEMBLY_COMPONENT_TYPE = "91"
#: An SDK message processing step. Declared by identifier, like a role.
STEP_COMPONENT_TYPE = "92"
#: A web resource. Declared by its name.
WEB_RESOURCE_COMPONENT_TYPE = "61"

#: Whether the package is expected to register the server-side ingest.
#:
#: **Off, and that is a statement about packaging rather than about the code.** The
#: ingest is implemented and tested under `server/`. Its code even is in the
#: package, because it lives in the assembly of the plug-in that guards the tool
#: table. What the package does not carry is its registration: the plug-in type
#: named below and a step for it. A type nobody registered is run by nobody.
#:
#: **The flag alone opens nothing.** The expectation below was written for an
#: assembly that is the ingest's alone. With the shared one it has to say something
#: else: which types the one assembly registers. That is written together with the
#: ingest's registration (`tools/powerplatform/generate-plugin-registration.py`
#: writes the one of the tool table), and until then `check_plugin` refuses an
#: open gate for every package that carries the guard.
PLUGIN_ASSEMBLY_REQUIRED = False

#: The assembly and the plug-in type this product would ship, named so that the
#: check is about *which* assembly rather than about there being one.
PLUGIN_ASSEMBLY_NAME = "Ayonto.Mention.Ingest"
PLUGIN_TYPE_NAME = "Ayonto.Mention.Ingest.MentionIngestPlugin"

#: The tables this package installs.
#:
#: Stated here rather than read out of the source tree: a checker that takes its
#: expectations from the thing it is checking agrees with every drift, including
#: the drift somebody did not mean to make.
#:
#: What this file asks of them is what *packaging* can get wrong — the table is
#: missing, it is the wrong table, it lost its view, it grew a link to something
#: else. The per-column shapes of the event ledger are checked where the source
#: is checked, on the same content that is packed here, rather than written out
#: twice and left to drift apart.
class PackagedTable(NamedTuple):
    schema: str
    logical: str
    entity_set: str
    #: The raw <OwnershipTypeMask> value in the packaged solution XML. Dataverse
    #: names the ownership model OrganizationOwned and serializes it as
    #: OrgOwned; this is the serialized half. See `ownership` below.
    ownership_mask: str
    #: The ownership model's Dataverse name, for anything a person reads.
    ownership: str
    columns: frozenset[str]
    #: Exact view names, or None to require only that the table ships with one.
    views: frozenset[str] | None
    #: Alternate keys, by logical name, each with the columns it covers. Empty means
    #: the packaged table must carry none.
    alternate_keys: dict[str, tuple[str, ...]]
    #: Whether the package has to carry it yet.
    required: bool
    forbidden_substrings: tuple[str, ...]
    #: True where the table may carry no lookup column of its own.
    no_lookups: bool = False
    #: True where neither the table nor any of its columns may be audited.
    never_audited: bool = False
    #: The relationships the packaged table must carry, exactly: each by name,
    #: with the table it points at and the column that points, both lowercase.
    #: Empty means only the generic rules are asked of it.
    relationships: dict[str, tuple[str, str]] = {}
    #: The columns that are not the product's own, exactly, or None where they
    #: are not asserted. Without this a column marked as the platform's would be
    #: counted by nothing: not as a column, not as a lookup, not as audited.
    system_columns: frozenset[str] | None = None
    #: What the table says about itself, switch by switch, exactly. A switch that
    #: is not there counts as wrong. Empty means none is asserted.
    switches: dict[str, str] = {}
    #: The columns that may be found by a search, by physical name, or None where
    #: that is not asserted. Asserted, every column has to say whether it is
    #: searchable and that it is not secured.
    searchable: frozenset[str] | None = None
    #: What the table's views show, cell by cell in their order, or None where it
    #: is not asserted. Asserted, a view also fetches these columns and the
    #: primary key and nothing else.
    view_columns: tuple[str, ...] | None = None


#: What `ayonto_text` says about itself as a table: no activities, no search
#: index, no change tracking. The source checker states the same list and a test
#: holds the two together. The last three are managed properties: in a managed
#: solution they keep an administrator of the target environment from switching
#: the thing on.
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

#: The one column a search may find a row by: the primary name, which holds the
#: row's key and never content.
TEXT_SEARCHABLE = frozenset({"ayonto_Name"})

#: What the one view shows. Never a content column.
TEXT_VIEW_COLUMNS = ("ayonto_name", "ayonto_kind", "ayonto_recordtable", "ayonto_sourcefield", "createdon")


#: The columns Dataverse gives every user-owned table. The primary key is not
#: among them: it is named after the table and stated with the table's columns.
USER_OWNED_SYSTEM_COLUMNS = frozenset(
    {
        "CreatedBy",
        "CreatedOn",
        "CreatedOnBehalfBy",
        "ImportSequenceNumber",
        "ModifiedBy",
        "ModifiedOn",
        "ModifiedOnBehalfBy",
        "OverriddenCreatedOn",
        "OwnerId",
        "OwningBusinessUnit",
        "OwningTeam",
        "OwningUser",
        "statecode",
        "statuscode",
        "TimeZoneRuleVersionNumber",
        "UTCConversionTimeZoneCode",
    }
)


def ownership_relationships(logical: str) -> dict[str, tuple[str, str]]:
    """The six relationships Dataverse gives a user-owned table.

    By name, each with the platform table it points at and the column of ours
    that points. Stated rather than read from the package: a relationship that
    kept its name and points somewhere else is the mistake this is here for.
    """
    return {
        f"business_unit_{logical}": ("businessunit", "owningbusinessunit"),
        f"lk_{logical}_createdby": ("systemuser", "createdby"),
        f"lk_{logical}_modifiedby": ("systemuser", "modifiedby"),
        f"owner_{logical}": ("owner", "ownerid"),
        f"team_{logical}": ("team", "owningteam"),
        f"user_{logical}": ("systemuser", "owninguser"),
    }


#: What an ownership relationship may do when the user, team or business unit it
#: points at is assigned, reparented, shared, deleted or archived: nothing, or —
#: for deleting and archiving — refuse while rows of ours still point there, which
#: is what the export says about a business unit. Every other value would move a
#: row of ours, hand it to whoever somebody is shared with, or delete it along.
ALLOWED_CASCADES = {
    "CascadeAssign": frozenset({"NoCascade"}),
    "CascadeReparent": frozenset({"NoCascade"}),
    "CascadeShare": frozenset({"NoCascade"}),
    "CascadeUnshare": frozenset({"NoCascade"}),
    "CascadeDelete": frozenset({"NoCascade", "Restrict"}),
    "CascadeArchive": frozenset({"NoCascade", "Restrict"}),
}
#: The ones every relationship has to state. Archiving is newer than the rest and
#: is checked where it is stated.
REQUIRED_CASCADES = frozenset(ALLOWED_CASCADES) - {"CascadeArchive"}


LEGACY_TABLE = PackagedTable(
    schema="ayonto_Mention",
    logical="ayonto_mention",
    entity_set="ayonto_mentions",
    # UserOwned, exactly as exported. Ownership decides how row-level security
    # behaves, so a package that changed it would be a different table wearing
    # the same name. Model and serialization are the same word for this one.
    ownership_mask="UserOwned",
    ownership="UserOwned",
    columns=frozenset(
        {
            "ayonto_Channel",
            "ayonto_DeliveryDetail",
            "ayonto_DeliveryStatus",
            "ayonto_LinkText",
            "ayonto_MentionId",
            "ayonto_MentionedById",
            "ayonto_Message",
            "ayonto_Name",
            "ayonto_RecordId",
            "ayonto_RecordName",
            "ayonto_RecordTable",
            "ayonto_RecordUrl",
            "ayonto_Subject",
            "ayonto_UserEmail",
            "ayonto_UserId",
            "ayonto_UserName",
        }
    ),
    views=frozenset({"Active Mentions"}),
    # None, and asserted: this table is a verbatim export, and a key in the package
    # would mean the source was edited.
    alternate_keys={},
    required=True,
    forbidden_substrings=(),
    # The six it was exported with, each still pointing where it pointed.
    relationships=ownership_relationships("ayonto_mention"),
)

LEDGER_TABLE = PackagedTable(
    schema="ayonto_MentionEvent",
    logical="ayonto_mentionevent",
    entity_set="ayonto_mentionevents",
    # Organization-owned: a Mention Event is product and system state written
    # authoritatively by the server, not something owned by whoever edited the
    # business record.
    #
    # The model is OrganizationOwned; solution XML serializes it as OrgOwned.
    # The v1.1.0.1 package carried the model's name as the raw value and the
    # real managed import rejected the table with 0x80044150, "Requested value
    # 'OrganizationOwned' was not found". The serialized value is what is
    # checked, so no package leaves here with that mistake again.
    ownership_mask="OrgOwned",
    ownership="OrganizationOwned",
    columns=frozenset(
        {
            "ayonto_MentionEventId",
            "ayonto_Name",
            "ayonto_EventId",
            "ayonto_RecordTable",
            "ayonto_RecordId",
            "ayonto_SourceField",
            "ayonto_RecipientUserId",
            "ayonto_InitiatingUserId",
            "ayonto_ConfigSchemaVersion",
            "ayonto_EmailEnabled",
            "ayonto_EmailSubject",
            "ayonto_EmailBody",
            "ayonto_EmailLinkText",
            "ayonto_TeamsEnabled",
            "ayonto_TeamsTitle",
            "ayonto_TeamsBody",
            "ayonto_TeamsLinkText",
            "ayonto_InAppEnabled",
            "ayonto_InAppTitle",
            "ayonto_InAppBody",
            "ayonto_InAppLinkText",
        }
    ),
    # Dataverse names the default view; this repository does not choose it. That
    # there is one is the thing worth asserting.
    views=None,
    # The uniqueness constraint the ingest's idempotency rests on. Checked in the
    # built package as well as in the source, because packing is where a component
    # goes missing quietly: SolutionPackager reports what it could not take as a line
    # in a log and exits zero.
    alternate_keys={"ayonto_mentionevent_ak_eventid": ("ayonto_eventid",)},
    required=True,
    forbidden_substrings=(
        "deliverystatus",
        "deliverydetail",
        "deliveryattempt",
        "recipientemail",
        "recipientname",
        "useremail",
        "username",
        "recordurl",
        "recordname",
        "formid",
        "occurrences",
        "channel",
    ),
    no_lookups=True,
)

#: The tool table of version 2.0: formatted text, mentions, settings, images and
#: the short-lived request rows the control talks to the plug-in through.
#:
#: Its columns are written out here as names, as for the other tables, and a test
#: holds this list against `powerplatform/contract/ayonto_text.contract.json`. The
#: shapes — types, lengths, choice values — are checked where the source is
#: checked. For the table this file needs nothing but the package; the plug-in
#: that guards it is the one thing read from the contract (`read_text_plugin`).
TEXT_TABLE = PackagedTable(
    schema="ayonto_Text",
    logical="ayonto_text",
    entity_set="ayonto_texts",
    # User-owned, and that is the security model: both roles reach the holder's
    # own rows only, so ownership is what decides who sees a row. A package that
    # arrived organization-owned would show every row to everybody who may read.
    ownership_mask="UserOwned",
    ownership="UserOwned",
    columns=frozenset(
        {
            "ayonto_TextId",
            "ayonto_Name",
            "ayonto_Kind",
            "ayonto_Key",
            "ayonto_SchemaVersion",
            "ayonto_RecordTable",
            "ayonto_RecordId",
            "ayonto_SourceField",
            "ayonto_DraftId",
            "ayonto_ActorUserId",
            "ayonto_RecipientUserId",
            "ayonto_EventId",
            "ayonto_Episode",
            "ayonto_EpisodeOpen",
            "ayonto_Markdown",
            "ayonto_PlainHash",
            "ayonto_Version",
            "ayonto_Sequence",
            "ayonto_RulesVersion",
            "ayonto_Data",
            "ayonto_Content",
            "ayonto_ContentHash",
            "ayonto_Size",
            "ayonto_ExpiresOn",
            "ayonto_SavedOn",
            "ayonto_StaleSince",
            "ayonto_RequestKind",
            "ayonto_RequestStatus",
            "ayonto_ErrorCode",
            "ayonto_Result",
            "ayonto_InAppStatus",
            "ayonto_EmailStatus",
            "ayonto_TeamsStatus",
            "ayonto_ShareStatus",
            "ayonto_DeliveryRequestedOn",
        }
    ),
    views=frozenset({"Active Text Rows"}),
    # The row key's uniqueness. Without it two requests for the same thing both
    # write, and the plug-in can no longer address a row by its key.
    alternate_keys={"ayonto_text_ak_key": ("ayonto_key",)},
    required=True,
    forbidden_substrings=(),
    no_lookups=True,
    never_audited=True,
    relationships=ownership_relationships("ayonto_text"),
    system_columns=USER_OWNED_SYSTEM_COLUMNS,
    switches=TEXT_SWITCHES,
    searchable=TEXT_SEARCHABLE,
    view_columns=TEXT_VIEW_COLUMNS,
)

EXPECTED_TABLES = (LEGACY_TABLE, LEDGER_TABLE, TEXT_TABLE)


class PackagedRole(NamedTuple):
    #: Lowercase, without braces.
    id: str
    name: str
    #: Privilege name to access level.
    privileges: dict[str, str]


#: The only access level a role of this solution may grant: the holder's own
#: rows. Anything deeper would let the holder read other people's rows, and the
#: rows hold copies of business text and other people's requests.
OWN_ROWS = "Basic"

#: What a packaged role holds, and nothing else. Only what is listed here is
#: read, so anything that is not listed is refused rather than passed over: a
#: privilege in a place this file does not look would be one nobody checked.
ROLE_ATTRIBUTES = frozenset({"id", "name", "isinherited"})
ROLE_CHILDREN = frozenset({"IsCustomizable", "RolePrivileges"})
PRIVILEGE_ATTRIBUTES = frozenset({"name", "level"})
#: "Direct user (Basic) access level and team privileges". With the other value
#: a user who holds the role through a team would not reach their own rows.
ROLE_INHERITED = "1"

#: The two roles the package installs, down to each privilege. Stated here and in
#: the source checker, and held against the data contract by a test: a privilege
#: is the one thing in a package that decides who may read what.
EXPECTED_ROLES = (
    PackagedRole(
        id="bb22315f-fe5a-4ee5-90f6-d91aeea0f538",
        name="Ayonto Text – Benutzer",
        privileges={
            "prvCreateayonto_Text": OWN_ROWS,
            "prvReadayonto_Text": OWN_ROWS,
            "prvDeleteayonto_Text": OWN_ROWS,
        },
    ),
    PackagedRole(
        id="64eda698-44d8-4824-a3c6-385537511d81",
        name="Ayonto Text – Verwaltung",
        privileges={
            "prvCreateayonto_Text": OWN_ROWS,
            "prvReadayonto_Text": OWN_ROWS,
            "prvWriteayonto_Text": OWN_ROWS,
            "prvDeleteayonto_Text": OWN_ROWS,
        },
    ),
)

#: The data contract of `ayonto_text`. It names the plug-in that guards the table:
#: the assembly and the type under `plugin`, the steps under `steps`.
TEXT_CONTRACT = Path(__file__).resolve().parents[2] / "powerplatform" / "contract" / "ayonto_text.contract.json"

#: How a step says when it runs, as the contract calls it.
STEP_MODES = {"0": "synchronous", "1": "asynchronous"}

#: The identifiers Dataverse gives its messages. A packaged step names its
#: message by identifier only, so this table is what turns a step back into
#: "Create" or "Update".
#:
#: Each entry is read off a source, never recalled. Create, Update, Delete and
#: Retrieve come from published solution exports: the same identifier stands for
#: the same message in exports of unrelated environments
#: (`SdkMessageProcessingSteps/*.xml` in microsoft/Power-CAT-Tools and
#: microsoft/Nonprofits for Create and Update; three and four further public
#: exports for Delete and Retrieve). No public export was found that registers a
#: step on Restore. Its identifier was read from the table `sdkmessages` of three
#: environments, 2026-12-23, and is the same in all three.
#:
#: With all five every step of the contract can be named, the held back one on
#: Restore included. A step on any other message is refused, because this file has
#: no name for it.
SDK_MESSAGE_IDS = {
    "Create": "9ebdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Update": "20bebb1b-ea3e-db11-86a7-000a3a5473e8",
    "Delete": "a1bdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Retrieve": "f2bdbb1b-ea3e-db11-86a7-000a3a5473e8",
    "Restore": "47d627c8-a324-400e-a59f-d25877550f06",
}

#: What the registration of the assembly holds besides names and identifiers, as
#: `check-solution-source.py` has it for the source; a test holds the two
#: together. Isolation mode 2 is the sandbox, source type 0 the database.
ASSEMBLY_ATTRIBUTES = frozenset({"FullName", "PluginAssemblyId", "CustomizationLevel"})
ASSEMBLY_VALUES = {"IsolationMode": "2", "SourceType": "0", "IntroducedVersion": "1.0"}
TYPE_ATTRIBUTES = frozenset({"AssemblyQualifiedName", "PluginTypeId", "Name"})
IDENTIFIER = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

#: What a packaged step consists of. A step is read like a role: what is not
#: listed here is refused, because nobody has looked at what it does to the guard.
#:
#: The names are those of 125 steps in the published solution exports of 24
#: repositories, looked at on 2026-12-23. `None` stands for a value that is
#: compared further down or that changes nothing about when, where and as whom
#: the step runs. Everything else has the values a guard may have:
#:
#: * `SupportedDeployment` is 0, the server. A step for the offline client alone
#:   guards nothing.
#: * `ImpersonatingUserIdName` is empty, which is how an export writes "in the
#:   context of the calling user". With a name in it every check of rights would
#:   be made for somebody else.
#: * `EventHandlerTypeCode` is 4602, a plug-in type and no service endpoint.
#: * `SdkMessageProcessingStepImages` is empty: the contract asks for no image.
#:
#: Left out on purpose, and so refused: `Configuration`, which the plug-in does
#: not read; `ImpersonatingUserId`; `PluginTypeExportKey`, which came in place of
#: the handler's name in the four steps that had it; and any element for the
#: state. No export carried a state, so a package cannot say that a step is
#: switched off, and an element that claims to is one nobody has seen. Whether
#: the steps are active after the import is for `docs/ZIELUMGEBUNG-PRUEFLISTE.md`.
STEP_ATTRIBUTES = frozenset({"Name", "SdkMessageProcessingStepId"})
STEP_CHILDREN: dict[str, frozenset[str] | None] = {
    "SdkMessageId": None,
    "PluginTypeName": None,
    "PluginTypeId": None,
    "PrimaryEntity": None,
    "FilteringAttributes": None,
    "Mode": None,
    "Stage": None,
    "SupportedDeployment": frozenset({"0"}),
    "ImpersonatingUserIdName": frozenset({""}),
    "EventHandlerTypeCode": frozenset({"4602"}),
    "SdkMessageProcessingStepImages": frozenset({""}),
    "Description": None,
    "IntroducedVersion": None,
    "Rank": None,
    "AsyncAutoDelete": frozenset({"0", "1"}),
    "InvocationSource": None,
    "IsCustomizable": frozenset({"0", "1"}),
    "IsHidden": frozenset({"0", "1"}),
}
#: Without one of these a step does not say what it guards.
STEP_NEEDS = frozenset(
    {"SdkMessageId", "PluginTypeName", "PrimaryEntity", "Mode", "Stage", "SupportedDeployment", "InvocationSource"}
)
#: By stage and mode, as every export that was looked at has it for these and for a
#: step that answers a retrieve. The generator writes the same and the source
#: checker expects the same; a test holds the three together. The asynchronous
#: step in stage 40 was looked at on 2026-12-24, in five exports of
#: microsoft/Power-CAT-Tools, microsoft/powercat-automation-kit and
#: microsoft/Nonprofits.
INVOCATION_SOURCES = {
    (10, "synchronous"): "0",
    (20, "synchronous"): "1",
    (40, "synchronous"): "0",
    (40, "asynchronous"): "1",
}

#: The one step a package may lack on purpose, by its name in the contract.
#:
#: Whether an environment offers the message `Restore` for the table while the
#: solution that brings the table is imported is not documented, and if it does
#: not, the whole import fails. So the contract holds this step back, with
#: `packaged: false`, and every run says that it is missing. No other step has
#: such a reason: the same mark on one of them would take a guard out of the
#: package, and one word in a file is not enough for that.
MAY_BE_HELD_BACK = frozenset({"restoreBlock"})

#: Why a package with the roles needs the plug-in.
#:
#: Both roles grant Create on the tool table, because a control asks the plug-in
#: for something by creating a request row. What keeps the holder of a role from
#: creating any *other* row — a settings row, a field state for a record they
#: cannot read, a megabyte of anything — is the guard the plug-in registers on
#: Create and Update. Without it the roles are an open write door into the table,
#: and a row planted through it would still be lying there when the plug-in
#: arrives.
#:
#: So `check_text_guard` distinguishes the two things `release.yml` does with a
#: package. A build that is published is refused. A pull request, a candidate
#: started by hand and a local build are let through with a warning, because
#: importing such a package into a development environment is exactly how the
#: table and the roles get proven (`docs/ZIELUMGEBUNG-PRUEFLISTE.md`).
#:
#: There is no switch for this and no second way round it. Whether the guard is
#: in the package is read from the package. And nothing can be released from
#: this tree without it, a 1.x correction included: the roles are stated in this
#: file and in the source checker (`EXPECTED_ROLES`), a test holds both against
#: the contract, the generator writes the role files and removes none, and the
#: tool table is a required component. A release branch does not help either —
#: `release.yml` publishes only a tag whose commit is on main. That is decided:
#: until the plug-in is packed, no release.

#: The privilege that makes the guard necessary.
TEXT_CREATE_PRIVILEGE = "prvCreateayonto_Text"

#: The ownership relationships Dataverse gives a user-owned table: six for the
#: legacy table and six for the tool table. The event ledger adds its own platform
#: relationships, whose names and number are the platform's to decide — so the
#: count is a floor, and every relationship is held to pointing at a platform
#: table rather than at a host application's.
MINIMUM_RELATIONSHIPS = 12
#: The only tables ours may point at. A relationship to anything else would tie
#: this reusable solution to one customer's schema.
SYSTEM_RELATIONSHIP_TARGETS = frozenset({"businessunit", "systemuser", "team", "organization", "owner"})

#: Every file this release's packages may contain, and no others.
#:
#: An allowlist rather than a list of things to refuse, because the interesting
#: failure is the file nobody thought of. It is deliberately brittle: the day a
#: version legitimately adds a stylesheet, an image or a third language, this
#: line fails and somebody looks at what is being shipped before it ships.
EXPECTED_FILES = frozenset(
    {
        "[Content_Types].xml",
        "solution.xml",
        "customizations.xml",
        "Controls/ayonto_Ayonto.AyontoMentionControl/ControlManifest.xml",
        "Controls/ayonto_Ayonto.AyontoMentionControl/bundle.js",
        "Controls/ayonto_Ayonto.AyontoMentionControl/bundle.js.LICENSE.txt",
        "Controls/ayonto_Ayonto.AyontoMentionControl/strings/MentionControl.1033.resx",
        "Controls/ayonto_Ayonto.AyontoMentionControl/strings/MentionControl.1031.resx",
    }
)

#: Anything a server side or another product would bring with it. None of it
#: belongs in this release.
#:
#: The table is not in this list and never was a file: SolutionPackager inlines
#: entities into customizations.xml when it packs, so the database arrives as
#: content rather than as a path. It is checked where it actually lives.
#: `pluginassemblies/` is deliberately not in this list: plug-in content is judged
#: by `check_plugin` below, which knows whether it is expected and which assembly it
#: would have to be. `webresources/` left it with the setup page, for the same
#: reason: `check_web_resources` names the three files there may be.
FORBIDDEN_PATH_PARTS = (
    "workflows/",
    "canvasapps/",
    "appmodules/",
    "connectionreferences",
    "environmentvariable",
    "groupdetaillist",
)
#: Elements in customizations.xml that must be present but empty.
#:
#: `Entities` and `EntityRelationships` left this list in v1.1.0: the first now
#: carries the table, the second the six ownership relationships that come with
#: it. Both are checked by content further down instead.
#: `SolutionPluginAssemblies` left this list when the ingest was written: whether it
#: may carry something is `check_plugin`'s question, not a constant's.
#: `Roles` left it with the tool table: it carries exactly the two roles
#: `check_roles` names.
MUST_BE_EMPTY = (
    "Workflows",
    "Templates",
    "EntityMaps",
    "EntityDataProviders",
)



class WebResource(NamedTuple):
    name: str
    #: 1 is a page, 2 a style sheet, 3 a script.
    type: str
    #: Lowercase, without braces. An environment knows the file by it.
    id: str

    @property
    def path(self) -> str:
        """Where SolutionPackager puts the file: the name without what a path may not have, and the identifier."""
        return f"WebResources/{re.sub(r'[^a-z_]', '', self.name)}{self.id.upper()}"


#: The setup page, and the only web resources of this release.
EXPECTED_WEB_RESOURCES = (
    WebResource("ayonto_/mention/setup.html", "1", "4bf00de6-020c-551e-aa66-4ea1c8641d20"),
    WebResource("ayonto_/mention/setup.css", "2", "e38e933a-748b-5ec5-bc4d-b465e0a73163"),
    WebResource("ayonto_/mention/setup.js", "3", "f3568807-1cae-58f7-a688-68aaa88cbe5a"),
)
#: What each of them says besides its name, type, identifier and file. Nobody
#: changes the page in an environment by accident, and removing the solution
#: still removes it. `powerplatform/README.md` gives the reasons.
WEB_RESOURCE_VALUES = {"IsCustomizable": "0", "CanBeDeleted": "1", "IsHidden": "0"}


class PackageError(Exception):
    """Something about the package is wrong enough to stop the release."""


def parse_xml(data: bytes, where: str) -> ElementTree.Element:
    """Parses one XML file of the package, and refuses the kinds no package has.

    A document type or an entity declaration is refused before anything is
    parsed: the parser would expand what such a file declares for itself. The
    file has to be UTF-8, because in any other encoding the declaration would not
    be found by looking for it.
    """
    try:
        source = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise PackageError(f"{where} is not UTF-8") from error
    lowered = source.lower()
    if "<!doctype" in lowered or "<!entity" in lowered:
        raise PackageError(
            f"{where} declares a DOCTYPE or an entity. Solution XML has neither, and the file is not parsed"
        )
    try:
        return ElementTree.fromstring(source)
    except ElementTree.ParseError as error:
        raise PackageError(f"{where} is not well-formed XML: {error}") from error


def component_key(component: ElementTree.Element) -> str | None:
    """What a root component is declared by: an identifier for a role and a step, else its schema name."""
    if component.get("type") in (ROLE_COMPONENT_TYPE, STEP_COMPONENT_TYPE):
        return component.get("id", "").strip("{}").lower()
    return component.get("schemaName")


def _text(parent: ElementTree.Element, path: str) -> str:
    found = parent.find(path)
    if found is None or found.text is None:
        raise PackageError(f"{path} is missing from the solution manifest")
    return found.text.strip()


def check_solution_manifest(
    solution_xml: bytes,
    version: str,
    managed: bool,
    plugin_components: frozenset[tuple[str, str]] = frozenset(),
) -> None:
    """The identity the package claims, against the identity it should have.

    `plugin_components` is what `check_plugin` decided the package's plug-in content
    amounts to: nothing while the package carries no plug-in, the tool table's
    assembly and steps where it carries them, and the ingest's assembly and type
    once that gate is open. It arrives as an argument rather than being read
    again here so that one function decides the plug-in question.
    """
    root = parse_xml(solution_xml, "solution.xml")
    manifest = root.find("SolutionManifest")
    if manifest is None:
        raise PackageError("no SolutionManifest in solution.xml")

    unique_name = _text(manifest, "UniqueName")
    if unique_name != SOLUTION_UNIQUE_NAME:
        raise PackageError(
            f"solution unique name is {unique_name!r}, expected {SOLUTION_UNIQUE_NAME!r}"
        )

    actual_version = _text(manifest, "Version")
    if actual_version != version:
        raise PackageError(
            f"solution version is {actual_version!r}, expected {version!r}"
        )

    # 1 is managed, 0 is unmanaged. The two packages are told apart here rather
    # than by their file names, which are ours to choose and easy to swap.
    expected_managed = "1" if managed else "0"
    actual_managed = _text(manifest, "Managed")
    if actual_managed != expected_managed:
        raise PackageError(
            f"package reports Managed={actual_managed}, expected {expected_managed}"
        )

    publisher = manifest.find("Publisher")
    if publisher is None:
        raise PackageError("no Publisher in solution.xml")
    publisher_name = _text(publisher, "UniqueName")
    if publisher_name != PUBLISHER_UNIQUE_NAME:
        raise PackageError(
            f"publisher is {publisher_name!r}, expected {PUBLISHER_UNIQUE_NAME!r}"
        )
    prefix = _text(publisher, "CustomizationPrefix")
    if prefix != PUBLISHER_PREFIX:
        raise PackageError(f"prefix is {prefix!r}, expected {PUBLISHER_PREFIX!r}")
    option_prefix = _text(publisher, "CustomizationOptionValuePrefix")
    if option_prefix != PUBLISHER_OPTION_VALUE_PREFIX:
        raise PackageError(
            f"publisher option value prefix is {option_prefix!r}, expected "
            f"{PUBLISHER_OPTION_VALUE_PREFIX!r} — it is fixed, not generated"
        )

    # The tables this release installs, plus the code component. Named rather
    # than counted loosely, because "some number of things" is not the check —
    # which things is.
    # A role and a step are declared by identifier, everything else by its
    # schema name.
    components = manifest.findall("RootComponents/RootComponent")
    declared = {(component.get("type"), component_key(component)) for component in components}
    for schema_name in (LEGACY_CONTROL_SCHEMA_NAME, LEGACY_GROUP_CONTROL_SCHEMA_NAME):
        if (CUSTOM_CONTROL_COMPONENT_TYPE, schema_name) in declared:
            raise PackageError(
                f"the package declares {schema_name!r}, a productive legacy component — "
                "importing this would land on top of something forms already use"
            )

    expected = {(CUSTOM_CONTROL_COMPONENT_TYPE, CONTROL_SCHEMA_NAME)}
    expected |= {
        (ENTITY_COMPONENT_TYPE, table.logical) for table in EXPECTED_TABLES if table.required
    }
    expected |= {(ROLE_COMPONENT_TYPE, role.id) for role in EXPECTED_ROLES}
    expected |= {(WEB_RESOURCE_COMPONENT_TYPE, resource.name) for resource in EXPECTED_WEB_RESOURCES}
    expected |= set(plugin_components)
    # A table that is not required yet may still be declared — the release that
    # first ships it declares it before the flag above is flipped.
    optional = {
        (ENTITY_COMPONENT_TYPE, table.logical) for table in EXPECTED_TABLES if not table.required
    }
    declared_optional = declared & optional
    expected |= declared_optional
    if declared != expected:
        missing = sorted(expected - declared)
        unexpected = sorted(declared - expected)
        raise PackageError(
            f"root components are wrong — missing {missing}, unexpected {unexpected}"
        )


def check_tables(root: ElementTree.Element) -> None:
    """The tables this release exists to install, against the tables they should be.

    Required, not merely tolerated. A package that imports cleanly and leaves the
    environment without the table is the failure this whole file is here to
    catch, and from v1.1.0 that failure has a direction it did not have before.
    """
    entities = root.findall("Entities/Entity")
    # Counted before anything is looked up by name: of two tables with one name
    # only the last would be checked, and the other would be imported unseen.
    names = [entity.findtext("Name") or "" for entity in entities]
    twice = sorted({name for name in names if names.count(name) > 1})
    if twice:
        raise PackageError(f"the package carries the table(s) {twice} more than once")
    packaged = dict(zip(names, entities))

    known = {table.schema for table in EXPECTED_TABLES}
    unexpected = sorted(set(packaged) - known)
    if unexpected:
        raise PackageError(f"the package carries the table(s) {unexpected}, which this release does not install")

    for table in EXPECTED_TABLES:
        entity = packaged.get(table.schema)
        if entity is None:
            if table.required:
                raise PackageError(f"the package carries no {table.schema!r} table")
            continue
        check_table(table, entity)

    relationships = root.findall("EntityRelationships/EntityRelationship")
    if len(relationships) < MINIMUM_RELATIONSHIPS:
        raise PackageError(
            f"the package carries {len(relationships)} relationship(s), expected at least "
            f"{MINIMUM_RELATIONSHIPS} — the ownership relationships of the two user-owned tables"
        )

    def lowered(node: ElementTree.Element, tag: str) -> str:
        return (node.findtext(tag) or "").strip().lower()

    declared = [relationship.get("Name", "") for relationship in relationships]
    repeated = sorted({name for name in declared if declared.count(name) > 1})
    if repeated:
        raise PackageError(f"the package carries the relationship(s) {repeated} more than once")

    for table in EXPECTED_TABLES:
        if not table.relationships or table.schema not in packaged:
            continue
        carried = {
            relationship.get("Name", ""): relationship
            for relationship in relationships
            if lowered(relationship, "ReferencingEntityName") == table.logical
        }
        if set(carried) != set(table.relationships):
            raise PackageError(
                f"{table.logical}: the packaged relationships are wrong — missing "
                f"{sorted(set(table.relationships) - set(carried))}, unexpected "
                f"{sorted(set(carried) - set(table.relationships))}. The table has its ownership "
                "relationships and no others; what it refers to, it names as text"
            )
        for name, (target, column) in sorted(table.relationships.items()):
            node = carried[name]
            pointing = (lowered(node, "ReferencedEntityName"), lowered(node, "ReferencingAttributeName"))
            if pointing != (target, column):
                raise PackageError(
                    f"relationship {name!r} points at {pointing[0]!r} through {pointing[1]!r}, "
                    f"expected {target!r} through {column!r}"
                )
            cascades = {
                child.tag: (child.text or "").strip() for child in node if child.tag.startswith("Cascade")
            }
            lacking = sorted(REQUIRED_CASCADES - set(cascades))
            other = sorted(
                f"{tag}={value}"
                for tag, value in cascades.items()
                if value not in ALLOWED_CASCADES.get(tag, frozenset())
            )
            if lacking or other:
                raise PackageError(
                    f"relationship {name!r} cascades — does not say {lacking}, and says {other}. "
                    "Nothing done to a user, a team or a business unit may reach a row of this "
                    "solution: an ownership relationship cascades nothing, and at most refuses a "
                    "delete while rows still point there"
                )

    ours = {table.logical for table in EXPECTED_TABLES}
    for relationship in relationships:
        name = relationship.get("Name", "")
        referencing = (relationship.findtext("ReferencingEntityName") or "").lower()
        referenced = (relationship.findtext("ReferencedEntityName") or "").lower()
        if referencing not in ours:
            raise PackageError(f"relationship {name!r} is declared on {referencing!r}, which is not a table of this solution")
        if referenced not in SYSTEM_RELATIONSHIP_TARGETS:
            raise PackageError(
                f"relationship {name!r} points at {referenced!r} — this solution is reusable and "
                "host-independent, and a link to a host application's table belongs to the host solution"
            )


def check_table(table: PackagedTable, entity: ElementTree.Element) -> None:
    described = entity.find("./EntityInfo/entity")
    if described is None:
        raise PackageError(f"the packaged table {table.schema!r} has no EntityInfo/entity")

    entity_set = described.findtext("EntitySetName")
    if entity_set != table.entity_set:
        raise PackageError(f"{table.logical}: EntitySetName is {entity_set!r}, expected {table.entity_set!r}")

    ownership = described.findtext("OwnershipTypeMask")
    if ownership != table.ownership_mask:
        raise PackageError(
            f"{table.logical}: the table is {ownership!r}, expected {table.ownership_mask!r} — "
            "ownership decides how row-level security behaves and is not a packaging detail, "
            f"and solution XML serializes the {table.ownership} model as {table.ownership_mask}"
        )

    # Every column the table has, the platform's included. Read below the table
    # itself, so that the <attribute> elements of a view's query are not among them.
    every = list(described.iter("attribute"))

    if table.never_audited:
        if described.findtext("IsAuditEnabled") != "0":
            raise PackageError(
                f"{table.logical}: the packaged table is audited. Its rows hold copies of "
                "business text, and the audit log would keep every version of them"
            )
        for switch in ("IsRetrieveAuditEnabled", "IsRetrieveMultipleAuditEnabled"):
            if described.findtext(switch) != "0":
                raise PackageError(
                    f"{table.logical}: {switch} is {described.findtext(switch)!r}, expected '0'. "
                    "Nothing about this table is logged, also not who read a row"
                )
        # A column that does not say counts as audited. With the table's
        # auditing off none of this logs anything; it is what keeps that true
        # on the day somebody switches the table's auditing on.
        audited = sorted(
            attribute.get("PhysicalName", "")
            for attribute in every
            if attribute.findtext("IsAuditEnabled") != "0"
        )
        if audited:
            raise PackageError(
                f"{table.logical}: the column(s) {audited} are audited. No column of this "
                "table may be, the platform's own included"
            )

    wrong = sorted(
        f"{switch}={described.findtext(switch)!r}"
        for switch, wanted in table.switches.items()
        if described.findtext(switch) != wanted
    )
    if wrong:
        raise PackageError(
            f"{table.logical}: the packaged table's switches are wrong — {wrong}, expected "
            f"{sorted(f'{switch}={wanted}' for switch, wanted in table.switches.items())}. Each of "
            "them is a promise of the data contract: no activities, no search index, no change "
            "tracking, and nobody in the target environment who could switch them on"
        )

    if table.searchable is not None:
        # A column that does not say counts as secured, and as searchable.
        secured = sorted(
            attribute.get("PhysicalName", "") for attribute in every if attribute.findtext("IsSecured") != "0"
        )
        if secured:
            raise PackageError(
                f"{table.logical}: the column(s) {secured} are secured, or do not say. Column "
                "security would keep the plug-in's answer from the caller it is meant for"
            )
        found_searchable = {
            attribute.get("PhysicalName", "") for attribute in every if attribute.findtext("IsSearchable") != "0"
        }
        unsaid = sorted(
            attribute.get("PhysicalName", "")
            for attribute in every
            if attribute.findtext("IsSearchable") not in ("0", "1")
        )
        if unsaid or found_searchable != table.searchable:
            raise PackageError(
                f"{table.logical}: the searchable columns are wrong — found {sorted(found_searchable)}, "
                f"expected {sorted(table.searchable)}, not saying {unsaid}. A search shows what it "
                "finds to everybody who may read the row, with no plug-in in between"
            )
        loose = sorted(
            attribute.get("PhysicalName", "")
            for attribute in every
            if attribute.findtext("Type") == "datetime"
            and attribute.findtext("IsCustomField") == "1"
            and (attribute.findtext("Behavior"), attribute.findtext("CanChangeDateTimeBehavior")) != ("1", "0")
        )
        if loose:
            raise PackageError(
                f"{table.logical}: the date column(s) {loose} do not say Behavior 1 with "
                "CanChangeDateTimeBehavior 0. An expiry is a point in time, stored in UTC, and "
                "stays one"
            )

    if table.system_columns is not None:
        system = {
            attribute.get("PhysicalName", "")
            for attribute in every
            if attribute.findtext("IsCustomField") != "1"
            and attribute.findtext("Type") != "primarykey"
        }
        if system != table.system_columns:
            raise PackageError(
                f"{table.logical}: the columns that are not the product's own are wrong — missing "
                f"{sorted(table.system_columns - system)}, unexpected "
                f"{sorted(system - table.system_columns)}. A column that is neither the "
                "platform's nor stated here is checked by nothing"
            )

    columns = {
        attribute.get("PhysicalName", "")
        for attribute in every
        if attribute.findtext("IsCustomField") == "1"
        or attribute.findtext("Type") == "primarykey"
    }

    for column in sorted(columns):
        lowered = column.lower()
        for forbidden in table.forbidden_substrings:
            if forbidden in lowered:
                raise PackageError(
                    f"{table.logical}: the column {column!r} carries {forbidden!r}. Delivery state is "
                    "per channel and is designed later, and a recipient is resolved server-side from "
                    "an identifier — never from a stored name or address"
                )

    if columns != table.columns:
        missing = sorted(table.columns - columns)
        unexpected = sorted(columns - table.columns)
        raise PackageError(
            f"{table.logical}: the table's columns are wrong — missing {missing}, unexpected {unexpected}"
        )

    lookups = sorted(
        attribute.get("PhysicalName", "")
        for attribute in every
        if attribute.findtext("IsCustomField") == "1"
        and attribute.findtext("Type") in ("lookup", "customer", "owner")
    )
    if lookups and table.no_lookups:
        raise PackageError(
            f"{table.logical}: carries the lookup column(s) {lookups}. The recipient, the actor and "
            "the source row are scalar identifiers precisely so that this solution needs no link to "
            "a host table or to systemuser"
        )

    keys = {}
    for key in entity.iter("EntityKey"):
        covered = tuple(
            (name.text or "").strip().lower()
            for name in key.iter("AttributeName")
            if (name.text or "").strip()
        )
        keys[(key.findtext("LogicalName") or "").strip().lower()] = covered
    if keys != table.alternate_keys:
        raise PackageError(
            f"{table.logical}: the packaged alternate keys are wrong — found "
            f"{sorted(keys.items())}, expected {sorted(table.alternate_keys.items())}. "
            "A key is what makes two writers unable to store the same event or the same "
            "row twice; a package without it looks identical and is not"
        )

    views = set()
    for query in entity.iter("savedquery"):
        localized = query.find("./LocalizedNames/LocalizedName")
        if localized is not None:
            views.add(localized.get("description", ""))
    if table.views is not None:
        if views != table.views:
            raise PackageError(
                f"{table.logical}: the table carries the views {sorted(views)}, expected "
                f"{sorted(table.views)} — a view configured outside Entity.xml is packed silently "
                "into nothing"
            )
    elif not views:
        raise PackageError(
            f"{table.logical}: the table carries no view at all — a view configured outside "
            "Entity.xml is packed silently into nothing"
        )

    if table.view_columns is not None:
        primary_key = next(
            (
                attribute.get("PhysicalName", "").lower()
                for attribute in every
                if attribute.findtext("Type") == "primarykey"
            ),
            "",
        )
        for query in entity.iter("savedquery"):
            shown = tuple(cell.get("name", "") for cell in query.iter("cell"))
            fetch = query.find("fetchxml")
            fetched = sorted(node.get("name", "") for node in fetch.iter("attribute")) if fetch is not None else []
            joined = fetch is not None and any(
                node.tag in ("all-attributes", "link-entity") for node in fetch.iter()
            )
            if shown != table.view_columns or fetched != sorted({primary_key, *table.view_columns}) or joined:
                raise PackageError(
                    f"{table.logical}: a view shows {list(shown)} and fetches {fetched}, expected the "
                    f"cells {list(table.view_columns)} and the same columns with {primary_key!r} "
                    "fetched, without all-attributes and without a link to another table. A view is "
                    "read by whoever opens the table, so it shows no content column"
                )


def check_roles(root: ElementTree.Element) -> None:
    """The roles the package installs, down to each privilege and its depth.

    Exact in both directions. A role that lost a privilege breaks the control for
    everybody who holds it. A role that gained one, or reaches further than the
    holder's own rows, shows people text they were never meant to see — and it
    imports without a word.
    """
    section = root.find("Roles")
    if section is None:
        raise PackageError("customizations.xml has no Roles element")

    found: dict[str, PackagedRole] = {}
    for role in section.findall("Role"):
        identifier = role.get("id", "").strip("{}").lower()
        called = role.get("name") or identifier
        if identifier in found:
            raise PackageError(f"the package carries the role {identifier} twice")

        # Only the places named here are read. Everything else is refused, so
        # that nothing in a packaged role is there without having been looked at.
        if set(role.attrib) != ROLE_ATTRIBUTES:
            raise PackageError(
                f"the role {called!r} carries the attributes {sorted(role.attrib)}, "
                f"expected {sorted(ROLE_ATTRIBUTES)}"
            )
        if role.get("isinherited") != ROLE_INHERITED:
            raise PackageError(
                f"the role {called!r}: isinherited is {role.get('isinherited')!r}, expected "
                f"{ROLE_INHERITED!r} — direct user (Basic) access and team privileges. With "
                "anything else a user who holds the role through a team does not reach their "
                "own rows"
            )
        stray = sorted({child.tag for child in role} - ROLE_CHILDREN)
        if stray:
            raise PackageError(
                f"the role {called!r} carries {stray}, which is no part of a role of this solution"
            )
        sections = role.findall("RolePrivileges")
        if len(sections) != 1:
            raise PackageError(
                f"the role {called!r} carries {len(sections)} <RolePrivileges>, expected one"
            )
        granted = sections[0].findall("RolePrivilege")
        if len(sections[0]) != len(granted) or len(list(role.iter("RolePrivilege"))) != len(granted):
            raise PackageError(
                f"the role {called!r} carries a privilege, or something else, where no "
                "privilege is read"
            )

        privileges: dict[str, str] = {}
        for privilege in granted:
            if set(privilege.attrib) != PRIVILEGE_ATTRIBUTES or len(privilege) > 0:
                raise PackageError(
                    f"the role {called!r}: a privilege carries {sorted(privilege.attrib)} and "
                    f"{len(privilege)} child(ren), expected exactly "
                    f"{sorted(PRIVILEGE_ATTRIBUTES)} and none"
                )
            name = privilege.get("name", "")
            if name in privileges:
                raise PackageError(f"the role {called!r} grants {name!r} twice")
            privileges[name] = privilege.get("level", "")
        found[identifier] = PackagedRole(identifier, role.get("name", ""), privileges)

    if len(section) != len(found):
        raise PackageError("the Roles section of the package carries something that is not a role")

    expected = {role.id: role for role in EXPECTED_ROLES}
    if set(found) != set(expected):
        missing = sorted(expected[key].name for key in set(expected) - set(found))
        unexpected = sorted(found[key].name or key for key in set(found) - set(expected))
        raise PackageError(f"the packaged roles are wrong — missing {missing}, unexpected {unexpected}")

    for key, wanted in expected.items():
        role = found[key]
        if role.name != wanted.name:
            raise PackageError(f"the role {key} is named {role.name!r}, expected {wanted.name!r}")
        for privilege, level in sorted(role.privileges.items()):
            if level != OWN_ROWS:
                raise PackageError(
                    f"the role {role.name!r} grants {privilege!r} at {level!r}. A role of this "
                    f"solution reaches the holder's own rows ({OWN_ROWS}) and no further: the "
                    "rows hold copies of business text and other people's requests"
                )
        if role.privileges != wanted.privileges:
            raise PackageError(
                f"the role {role.name!r} is wrong — missing "
                f"{sorted(set(wanted.privileges) - set(role.privileges))}, unexpected "
                f"{sorted(set(role.privileges) - set(wanted.privileges))}"
            )


def is_published_build(environment=None) -> bool:
    """Whether this run is one `release.yml` publishes from.

    The same condition its publish job carries: a pushed tag. Read from the
    variables GitHub sets for every run, so that the workflow does not have to
    remember to say so.
    """
    environment = os.environ if environment is None else environment
    return (
        environment.get("GITHUB_EVENT_NAME") == "push"
        and environment.get("GITHUB_REF_TYPE") == "tag"
    )


class TextPlugin(NamedTuple):
    """What a package holds of the plug-in that guards `ayonto_text`."""

    #: The package paths the plug-in accounts for.
    paths: frozenset[str]
    #: The root components the manifest then has to declare.
    components: frozenset[tuple[str, str]]
    #: What keeps the guard from being in the package, in words. Empty when the
    #: assembly, its one type and every step the contract packages are there.
    missing: tuple[str, ...]


def read_text_contract() -> dict:
    try:
        return json.loads(TEXT_CONTRACT.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise PackageError(f"the data contract {TEXT_CONTRACT} cannot be read: {error}") from error


def registered_name(contract: dict) -> str:
    """The full name the contract has the assembly registered under."""
    plugin = contract["plugin"]
    return f"{plugin['assembly']}, Version={plugin['version']}, Culture=neutral, PublicKeyToken={plugin['publicKeyToken']}"


def assembly_of(full_name: str) -> str:
    """`Name` out of `Name, Version=..., Culture=..., PublicKeyToken=...`."""
    return full_name.split(",")[0].strip()


def handler_of(qualified: str) -> tuple[str, str]:
    """Type and assembly out of `Type, Assembly, Version=...`, as a step names its handler."""
    parts = [part.strip() for part in qualified.split(",")]
    return parts[0], parts[1] if len(parts) > 1 else ""


def steps_of(contract: dict) -> list[dict]:
    """Every step of the contract, with those a later milestone adds."""
    return as_of(contract)["steps"]


def started_by(step: dict) -> str:
    """The columns that start a step, the way a package writes them. Empty stands for every column.

    Only an asynchronous step may have some. A synchronous one is a guard, and
    one word in the contract is not enough to make a guard look away.
    """
    filtered = step.get("filter", [])
    if not isinstance(filtered, list) or not all(isinstance(column, str) for column in filtered):
        raise ValueError(f"filter is {filtered!r}, expected a list of columns")
    if filtered and step["mode"] != "asynchronous":
        raise ValueError(f"the step {step['name']} is {step['mode']} and has a filter; a guard has none")
    return ",".join(filtered)


def leaves_no_job(step: dict) -> str:
    """`AsyncAutoDelete` of a step, the way a package writes it."""
    deleted = step.get("asyncAutoDelete", False)
    if not isinstance(deleted, bool):
        raise ValueError(f"asyncAutoDelete is {deleted!r}, expected true or false")
    return "1" if deleted else "0"


def is_packaged(step: dict) -> bool:
    """Whether the contract lets the package carry this step. It does unless it says `packaged: false`."""
    packaged = step.get("packaged", True)
    if not isinstance(packaged, bool):
        raise ValueError(f"packaged is {packaged!r}, expected true or false")
    if not packaged and step["name"] not in MAY_BE_HELD_BACK:
        raise ValueError(
            f"the step {step['name']} is held back, and a package may lack only {sorted(MAY_BE_HELD_BACK)}"
        )
    return packaged


def step_words(step: dict) -> str:
    return f"{step['name']} ({step['message']}, stage {step['stage']}, {step['mode']})"


def held_back_on_purpose(contract: dict | None = None) -> str | None:
    """What a package lacks because the contract says so, in words, or None when it lacks nothing.

    Asked after the package was read, so the contract has been found in order.
    """
    contract = read_text_contract() if contract is None else contract
    steps = [step_words(step) for step in steps_of(contract) if not is_packaged(step)]
    if not steps:
        return None
    return (
        f"held back on purpose and not in the package: the step {', '.join(steps)}. Until it ships, whoever may "
        "restore rows in an environment can bring back deleted rows of the tool table (powerplatform/README.md)"
    )


def unread_in_assembly(assembly: ElementTree.Element) -> str | None:
    """What the registration of the assembly carries that is not what this solution registers.

    A list of what may be there, like the one for a step. The isolation mode is
    the reason for it: with another one the code would ask to run outside the
    sandbox, and nothing else in the package would look any different.
    """
    if set(assembly.attrib) != ASSEMBLY_ATTRIBUTES:
        return f"the assembly carries the attributes {sorted(assembly.attrib)}, expected {sorted(ASSEMBLY_ATTRIBUTES)}"
    if assembly.get("CustomizationLevel") != "1":
        return f"the assembly has {assembly.get('CustomizationLevel')!r} as its CustomizationLevel, expected '1'"
    tags, expected = sorted(child.tag for child in assembly), sorted({*ASSEMBLY_VALUES, "FileName", "PluginTypes"})
    if tags != expected:
        return f"the assembly carries the elements {tags}, expected each of {expected} once"
    for child in assembly:
        if child.attrib or (len(child) > 0 and child.tag != "PluginTypes"):
            return f"the assembly carries something inside <{child.tag}>, where only a value is read"
        value = (child.text or "").strip()
        if child.tag in ASSEMBLY_VALUES and value != ASSEMBLY_VALUES[child.tag]:
            return f"the assembly has {value!r} as its {child.tag}, expected {ASSEMBLY_VALUES[child.tag]!r}"
    return None


def unread_in_step(step: ElementTree.Element) -> str | None:
    """What a packaged step carries, or lacks, that the reader below would pass over."""
    if set(step.attrib) != STEP_ATTRIBUTES:
        return f"carries the attributes {sorted(step.attrib)}, expected {sorted(STEP_ATTRIBUTES)}"
    tags = [child.tag for child in step]
    stray = sorted(set(tags) - set(STEP_CHILDREN))
    if stray:
        return f"carries {stray}, which is no part of a step of this solution"
    twice = sorted({tag for tag in tags if tags.count(tag) > 1})
    if twice:
        return f"carries {twice} more than once, and only the first would be read"
    lacking = sorted(STEP_NEEDS - set(tags))
    if lacking:
        return f"does not carry {lacking}"
    for child in step:
        if child.attrib or len(child) > 0:
            return f"carries something inside <{child.tag}>, where only a value is read"
        allowed, value = STEP_CHILDREN[child.tag], (child.text or "").strip()
        if allowed is not None and value not in allowed:
            return f"has {value!r} as its {child.tag}, expected {' or '.join(map(repr, sorted(allowed)))}"
    return None


def read_text_plugin(
    names: list[str],
    solution_xml: bytes,
    customizations_xml: bytes,
    contract: dict | None = None,
) -> TextPlugin:
    """Reads whether the package carries the plug-in the data contract names for `ayonto_text`.

    Three answers. Nothing of it is there: the answer lists what is missing, and
    `check_text_guard` decides what that means for this build. All of it is
    there, as the contract states it: nothing is missing. Some of it is there, or
    something about it differs: that is a wrong package in every kind of build,
    because half a guard is a guard somebody believes in.

    The shape read is the one solution exports have (see `SDK_MESSAGE_IDS` for
    the exports looked at): the assembly as `<PluginAssembly FullName=...>` with
    a `<FileName>` and its types as `<PluginType Name=...>`, each step as an
    `<SdkMessageProcessingStep>` naming its handler in `<PluginTypeName>`, the
    table in `<PrimaryEntity>` and the message in `<SdkMessageId>`, and in the
    manifest a root component of type 91 for the assembly and one of type 92 for
    every step. The packages this repository builds have that shape too: the
    registration is generated in it and the packer merges it as it is.

    What the registration says is all that is read here. Whether the file it
    names is that assembly is for `check_text_assembly`.
    """
    contract = read_text_contract() if contract is None else contract
    try:
        assembly_name = contract["plugin"]["assembly"]
        type_name = contract["plugin"]["type"]
        registered = registered_name(contract)
        table = contract["table"]["logicalName"]
        wanted = {
            (step["message"], int(step["stage"]), step["mode"]): step
            for step in steps_of(contract)
            if step["table"] == table
        }
        held_back = {key for key, step in wanted.items() if not is_packaged(step)}
        needed = [key for key in wanted if key not in held_back]
        # Here and not where a message or a comparison needs them: a step without
        # its name, or a guard with a filter, is a mistake of the contract, and
        # is said as one.
        words = {key: step_words(step) for key, step in wanted.items()}
        filters = {key: started_by(step) for key, step in wanted.items()}
        jobs = {key: leaves_no_job(step) for key, step in wanted.items()}
    except (KeyError, TypeError, ValueError) as error:
        raise PackageError(
            f"the data contract does not say which plug-in guards the tool table: {error!r}"
        ) from error
    if not needed:
        raise PackageError("the data contract packages no step; there would be no guard to look for")

    customizations = parse_xml(customizations_xml, "customizations.xml")
    solution = parse_xml(solution_xml, "solution.xml")

    assemblies = [
        assembly
        for assembly in customizations.iter("PluginAssembly")
        if assembly_of(assembly.get("FullName", "")) == assembly_name
    ]
    steps = [
        step
        for step in customizations.iter("SdkMessageProcessingStep")
        if handler_of(step.findtext("PluginTypeName") or "")[1] == assembly_name
    ]
    declared = {
        (component.get("type"), component_key(component))
        for component in solution.iter("RootComponent")
        if component.get("type") in (PLUGIN_ASSEMBLY_COMPONENT_TYPE, STEP_COMPONENT_TYPE)
    }
    declared_assembly = [
        key for kind, key in declared if kind == PLUGIN_ASSEMBLY_COMPONENT_TYPE and assembly_of(key or "") == assembly_name
    ]

    if not assemblies and not steps and not declared_assembly:
        return TextPlugin(
            frozenset(),
            frozenset(),
            (
                f"the plug-in assembly {assembly_name!r}",
                f"its plug-in type {type_name!r}",
                *(f"the step {words[key]}" for key in needed),
            ),
        )

    def wrong(what: str) -> PackageError:
        return PackageError(
            "the package carries the plug-in of the tool table, but not as the data contract "
            f"states it: {what}"
        )

    if len(assemblies) != 1:
        raise wrong(f"{len(assemblies)} assemblies are named {assembly_name!r}, expected one")
    assembly = assemblies[0]
    full_name = assembly.get("FullName", "")
    if re.search(r"PublicKeyToken=[0-9a-fA-F]{16}\s*$", full_name) is None:
        raise wrong(
            f"the assembly is not signed — its full name is {full_name!r}, without a public key token"
        )
    if full_name != registered:
        raise wrong(
            f"the assembly is registered as {full_name!r}, expected {registered!r} — under another "
            "version or token it is another assembly, and an update leaves the old one beside it"
        )
    unread = unread_in_assembly(assembly)
    if unread:
        raise wrong(unread)
    file_name = (assembly.findtext("FileName") or "").strip().lstrip("/")
    lowered = file_name.lower()
    if not lowered.startswith("pluginassemblies/") or not lowered.endswith(".dll") or file_name not in names:
        raise wrong(f"the assembly names the file {file_name!r}, which is no assembly file in the package")
    types = sorted(plugin_type.get("Name", "") for plugin_type in assembly.iter("PluginType"))
    if types != [type_name]:
        raise wrong(
            f"the assembly declares the plug-in types {types}, expected exactly [{type_name!r}] — "
            "one type handles every step, and a type nobody named is a handler nobody reviewed"
        )

    declared_type = next(assembly.iter("PluginType"))
    if set(declared_type.attrib) != TYPE_ATTRIBUTES or [child.tag for child in declared_type] != ["FriendlyName"]:
        raise wrong(
            f"the plug-in type carries {sorted(declared_type.attrib)} and {[child.tag for child in declared_type]}, "
            f"expected {sorted(TYPE_ATTRIBUTES)} and ['FriendlyName']"
        )
    qualified_type = declared_type.get("AssemblyQualifiedName", "")
    if qualified_type != f"{type_name}, {registered}":
        raise wrong(f"the plug-in type is {qualified_type!r}, expected {f'{type_name}, {registered}'!r}")

    # Whatever has an identifier here has its own: an import tells components
    # apart by nothing else.
    identified: dict[str, str] = {}

    def identifier_of(element: ElementTree.Element, attribute: str, what: str) -> str:
        identifier = element.get(attribute, "").strip("{}").lower()
        if IDENTIFIER.fullmatch(identifier) is None:
            raise wrong(f"{what} has no identifier: {attribute} is {element.get(attribute, '')!r}")
        if identifier in identified:
            raise wrong(f"{what} has the identifier {identifier}, and so has {identified[identifier]}")
        identified[identifier] = what
        return identifier

    identifier_of(assembly, "PluginAssemblyId", "the assembly")
    type_id = identifier_of(declared_type, "PluginTypeId", "the plug-in type")

    by_identifier = {identifier.lower(): message for message, identifier in SDK_MESSAGE_IDS.items()}
    components = {(PLUGIN_ASSEMBLY_COMPONENT_TYPE, full_name)}
    found: set[tuple[str, int, str]] = set()
    for step in steps:
        called = step.get("Name") or "without a name"
        unread = unread_in_step(step)
        if unread:
            raise wrong(f"the step {called!r} {unread}")
        qualified = step.findtext("PluginTypeName") or ""
        handler = handler_of(qualified)[0]
        if handler != type_name:
            raise wrong(f"the step {called!r} is handled by {handler!r}, expected {type_name!r}")
        # Name, version, culture and token: another build of the assembly under
        # the same name is another handler.
        if [part.strip() for part in qualified.split(",")[1:]] != [part.strip() for part in full_name.split(",")]:
            raise wrong(
                f"the step {called!r} names its handler as {qualified!r}, and the package carries {full_name!r}"
            )
        handler_id = step.findtext("PluginTypeId")
        if handler_id is not None and handler_id.strip().strip("{}").lower() != type_id:
            raise wrong(
                f"the step {called!r} names {type_name!r} and points to the type {handler_id!r}, "
                f"which is not the one the assembly declares ({type_id!r})"
            )
        identifier = identifier_of(step, "SdkMessageProcessingStepId", f"the step {called!r}")
        entity = (step.findtext("PrimaryEntity") or "").strip().lower()
        if entity != table:
            raise wrong(f"the step {called!r} is registered on {entity!r}, expected {table!r}")
        message_id = (step.findtext("SdkMessageId") or "").strip().strip("{}").lower()
        message = by_identifier.get(message_id)
        if message is None:
            raise wrong(
                f"the step {called!r} is registered on the message {message_id!r}, which this file "
                f"has no name for. It knows {sorted(SDK_MESSAGE_IDS)}. An identifier is added to "
                "SDK_MESSAGE_IDS from the environment the step was registered in, never guessed"
            )
        try:
            stage = int((step.findtext("Stage") or "").strip())
        except ValueError:
            raise wrong(f"the step {called!r} does not say in which stage it runs") from None
        key = (message, stage, STEP_MODES.get((step.findtext("Mode") or "").strip(), "unknown"))
        if key not in wanted:
            raise wrong(
                f"the step {called!r} ({key[0]}, stage {key[1]}, {key[2]}) is no step of the data contract"
            )
        if key in held_back:
            raise wrong(
                f"the step {words[key]} is in the package, and the contract holds it back (packaged is false). "
                "Where the environment does not offer the message for the table, the whole import fails. "
                "It is packed once the contract says so"
            )
        if key in found:
            raise wrong(f"the step {words[key]} is in the package twice")
        source, expected = (step.findtext("InvocationSource") or "").strip(), INVOCATION_SOURCES.get((stage, key[2]))
        if source != expected:
            raise wrong(
                f"the step {called!r} has {source!r} as its InvocationSource, expected {expected!r} in stage {stage}, {key[2]}"
            )
        filtered = (step.findtext("FilteringAttributes") or "").strip()
        if filtered and not filters[key]:
            raise wrong(
                f"the step {called!r} runs only when {filtered} change. A guard that looks away "
                "for every other column is no guard"
            )
        if filtered != filters[key]:
            raise wrong(
                f"the step {called!r} is started by {filtered or 'every column'}, expected {filters[key]}. Started by "
                "more, it would run again for what it writes itself"
            )
        job = (step.findtext("AsyncAutoDelete") or "0").strip()
        if job != jobs[key]:
            raise wrong(
                f"the step {called!r} has {job!r} as its AsyncAutoDelete, expected {jobs[key]!r}: "
                "the system job of a run that went well is deleted with it, and stays without it"
            )
        found.add(key)
        components.add((STEP_COMPONENT_TYPE, identifier))

    lacking = [words[key] for key in needed if key not in found]
    if lacking:
        raise wrong(f"the step(s) {lacking} are missing")
    undeclared = sorted(components - declared)
    if undeclared:
        raise wrong(f"solution.xml declares no root component for {undeclared}")

    return TextPlugin(frozenset({file_name}), frozenset(components), ())


def check_text_assembly(content: bytes, contract: dict | None = None) -> None:
    """Whether the file in the package is the assembly the registration names.

    The registration is generated from the contract, the assembly comes out of a
    build, and an import takes both as they are. An assembly under another name is
    refused by Dataverse, and so is one that has the key in its name and was never
    signed. One without the type is not a guard but an error on every write.
    """
    contract = read_text_contract() if contract is None else contract
    registered, type_name = registered_name(contract), contract["plugin"]["type"]
    try:
        assembly = read_assembly(content)
    except NotAnAssembly as error:
        raise PackageError(f"the assembly file of the plug-in is no .NET assembly: {error}") from error
    if assembly.full_name != registered:
        raise PackageError(
            f"the assembly file of the plug-in is {assembly.full_name!r}, and the package registers {registered!r}"
        )
    if not assembly.signed:
        raise PackageError(
            f"the assembly file of the plug-in is {assembly.full_name!r} by its key and carries no signature — "
            "it was built with delayed or public signing, and Dataverse takes a signed assembly only"
        )
    if type_name not in assembly.types:
        raise PackageError(
            f"the assembly file of the plug-in has no type {type_name!r}, and every step is registered on it"
        )


def check_text_guard(customizations_xml: bytes, published: bool, missing: tuple[str, ...]) -> str | None:
    """Roles that grant Create on the tool table, without the plug-in that guards it.

    `missing` is what `read_text_plugin` found lacking of that plug-in; empty
    means the guard is in the package. Refuses a published build outright. For
    every other build it answers with the warning to print, or with None when
    there is nothing to say.
    """
    root = parse_xml(customizations_xml, "customizations.xml")
    granting = sorted(
        role.get("name", "")
        for role in root.findall("Roles/Role")
        if any(
            privilege.get("name") == TEXT_CREATE_PRIVILEGE
            for privilege in role.iter("RolePrivilege")
        )
    )
    if not missing or not granting:
        return None

    message = (
        f"the package carries the role(s) {granting}, which grant {TEXT_CREATE_PRIVILEGE!r}, "
        "and not the plug-in that guards the table. Without the guard a holder of the role "
        "can write any row into ayonto_text, not only a request. Such a package is for a "
        f"development environment and is not released. Missing from the package: {'; '.join(missing)}"
    )
    if published:
        raise PackageError(message)
    return message


def check_plugin(
    names: list[str],
    solution_xml: bytes,
    customizations_xml: bytes,
    required: bool = PLUGIN_ASSEMBLY_REQUIRED,
    text: TextPlugin | None = None,
) -> tuple[frozenset[str], frozenset[tuple[str, str]]]:
    """Decides the plug-in question once, for the files, the manifest and the XML.

    Returns the package paths that the plug-in legitimately accounts for, and the
    root components the manifest is then expected to declare — so the allowlist and
    the manifest check can both be told the answer rather than each guessing at it.

    While the gate is closed the answer is "none of it", and the refusal says why
    rather than only that: the ingest has no registration in this solution, so
    whatever of it reaches a package came there without anybody deciding it.

    Once the gate is open the question becomes *which* assembly. A plug-in assembly
    is code that runs with the privileges of whoever registered it, so a package
    that carries one nobody named is a worse surprise than a package that carries
    none.

    The plug-in of the tool table is taken out first: what `read_text_plugin`
    accounts for is not the ingest's and is not judged by its gate. `text` is
    that reading, handed in so that the package is read for it once.

    Both share one assembly, so the assembly itself is among what is taken out.
    The closed gate then holds what is left of its statement: nothing else of a
    plug-in is in the package, and `read_text_plugin` has refused an assembly
    that declares any type but the tool table's. The open gate was written for
    an assembly of the ingest's own; with the guard in the package there is none,
    and it says so instead of looking for one.
    """
    if text is None:
        text = read_text_plugin(names, solution_xml, customizations_xml)
    plugin_paths = frozenset(
        name for name in names if name.lower().startswith("pluginassemblies/")
    ) - text.paths

    customizations = parse_xml(customizations_xml, "customizations.xml")
    text_assemblies = {full_name for kind, full_name in text.components if kind == PLUGIN_ASSEMBLY_COMPONENT_TYPE}
    text_steps = {identifier for kind, identifier in text.components if kind == STEP_COMPONENT_TYPE}
    declared_assemblies = [
        assembly
        for assembly in customizations.findall("SolutionPluginAssemblies/PluginAssembly")
        if assembly.get("FullName") not in text_assemblies
    ]
    # Wherever the packer puts them: inside an assembly or in a section of their own.
    other_steps = [
        step
        for step in customizations.iter("SdkMessageProcessingStep")
        if step.get("SdkMessageProcessingStepId", "").strip("{}").lower() not in text_steps
    ]

    solution = parse_xml(solution_xml, "solution.xml")
    manifest = solution.find("SolutionManifest")
    if manifest is None:
        raise PackageError("no SolutionManifest in solution.xml")
    plugin_roots = {
        (component.get("type"), component_key(component))
        for component in manifest.findall("RootComponents/RootComponent")
        if component.get("type")
        in (PLUGIN_ASSEMBLY_COMPONENT_TYPE, PLUGIN_TYPE_COMPONENT_TYPE, STEP_COMPONENT_TYPE)
    } - text.components

    if not required:
        if plugin_paths or declared_assemblies or plugin_roots or other_steps:
            raise PackageError(
                "the package carries plug-in content that is not the tool table's, and this "
                f"release is not supposed to: the ingest {PLUGIN_TYPE_NAME!r} is not registered by "
                "this solution, and PLUGIN_ASSEMBLY_REQUIRED is still False. Registering it is "
                "a deliberate change that says here which types and steps the package then "
                "carries — not a package that grew them on its own"
            )
        return text.paths, text.components

    if text.paths:
        raise PackageError(
            f"PLUGIN_ASSEMBLY_REQUIRED is on, and the package carries {PLUGIN_ASSEMBLY_NAME!r} as "
            "the plug-in of the tool table. The ingest has no assembly of its own, both live "
            "in this one, and what the open gate expects was written for a second assembly. "
            "Opening it takes rewriting that expectation for the shared assembly, together "
            "with the ingest's registration — not the flag alone"
        )

    if not plugin_paths:
        raise PackageError(
            f"the package carries no plug-in assembly, and {PLUGIN_ASSEMBLY_NAME!r} is "
            "expected in it"
        )

    foreign = sorted(
        path
        for path in plugin_paths
        if PLUGIN_ASSEMBLY_NAME.lower() not in path.lower()
    )
    if foreign:
        raise PackageError(
            f"the package carries the plug-in file {foreign[0]!r}, which is not part of "
            f"{PLUGIN_ASSEMBLY_NAME!r} — a plug-in assembly runs with the privileges of "
            "whoever registered it, and this solution ships exactly one"
        )

    assembly_names = sorted(
        (assembly.findtext("Name") or "") for assembly in declared_assemblies
    )
    if assembly_names != [PLUGIN_ASSEMBLY_NAME]:
        raise PackageError(
            f"customizations.xml declares the plug-in assemblies {assembly_names}, "
            f"expected exactly [{PLUGIN_ASSEMBLY_NAME!r}]"
        )

    types = sorted(
        (plugin_type.findtext("TypeName") or "")
        for assembly in declared_assemblies
        for plugin_type in assembly.iter("PluginType")
    )
    if types != [PLUGIN_TYPE_NAME]:
        raise PackageError(
            f"the packaged assembly declares the plug-in types {types}, expected "
            f"exactly [{PLUGIN_TYPE_NAME!r}] — the ingest is one handler, and a type "
            "nobody named is a handler nobody reviewed"
        )

    # Steps belong to the host solution, not to this one. "Sdk Message Processing
    # Steps are also solution components and must also be added to an unmanaged
    # solution in order to be distributed" — and the step this ingest needs names a
    # customer's own table, which a reusable base solution must never contain.
    if other_steps:
        raise PackageError(
            "the package carries an SDK message processing step. A step names the host "
            "table it is registered against, and that belongs to the host solution — "
            "this one is reusable and must not contain a customer's table name"
        )

    expected_roots = {
        (PLUGIN_ASSEMBLY_COMPONENT_TYPE, PLUGIN_ASSEMBLY_NAME),
        (PLUGIN_TYPE_COMPONENT_TYPE, PLUGIN_TYPE_NAME),
    }
    if plugin_roots != expected_roots:
        raise PackageError(
            f"the plug-in root components are wrong — missing "
            f"{sorted(expected_roots - plugin_roots)}, unexpected "
            f"{sorted(plugin_roots - expected_roots)}"
        )

    return plugin_paths | text.paths, frozenset(expected_roots) | text.components


def check_customizations(customizations_xml: bytes) -> None:
    """One code component, the tables and roles this release installs, and none of the things a server side would add."""
    root = parse_xml(customizations_xml, "customizations.xml")

    check_tables(root)
    check_roles(root)

    for name in MUST_BE_EMPTY:
        element = root.find(name)
        if element is None:
            raise PackageError(f"customizations.xml has no {name} element")
        if len(element) != 0:
            raise PackageError(
                f"customizations.xml carries {len(element)} {name} — this release is "
                "the code component, the tables, their roles, the plug-in and the setup page, and nothing else"
            )

    controls = root.findall("CustomControls/CustomControl")
    if len(controls) != 1:
        raise PackageError(f"expected exactly one control, found {len(controls)}")
    name_element = controls[0].find("Name")
    for legacy in (LEGACY_CONTROL_SCHEMA_NAME, LEGACY_GROUP_CONTROL_SCHEMA_NAME):
        if name_element is not None and name_element.text == legacy:
            raise PackageError(
                f"customizations.xml names {legacy!r}, a productive legacy component"
            )
    if name_element is None or name_element.text != CONTROL_SCHEMA_NAME:
        raise PackageError(
            f"control is {name_element.text if name_element is not None else None!r}, "
            f"expected {CONTROL_SCHEMA_NAME!r}"
        )


def check_web_resources(names: list[str], customizations_xml: bytes) -> frozenset[str]:
    """The three files of the setup page, their three entries, and no fourth of either.

    Answers with the paths it accounted for. Without a `<WebResources />` in the
    source the packer registers no page and still puts the files into the
    package, each beside its description, and says nothing about it. So a file
    without an entry is refused as much as an entry without a file.
    """
    root = parse_xml(customizations_xml, "customizations.xml")
    packaged = sorted(name for name in names if name.lower().startswith("webresources/"))
    entries = root.findall("WebResources/WebResource")
    if packaged and not entries:
        raise PackageError(
            f"package contains {packaged[0]!r} and registers no web resource: the files lie in it "
            "loose, and no environment would show the setup page. Is <WebResources /> in Customizations.xml?"
        )

    declared = sorted(entry.findtext("Name") or "" for entry in entries)
    expected = sorted(resource.name for resource in EXPECTED_WEB_RESOURCES)
    if declared != expected:
        raise PackageError(f"customizations.xml registers the web resources {declared}, expected exactly {expected}")
    by_name = {entry.findtext("Name"): entry for entry in entries}
    for resource in EXPECTED_WEB_RESOURCES:
        stated = {
            "WebResourceId": f"{{{resource.id}}}",
            "WebResourceType": resource.type,
            "FileName": f"/{resource.path}",
            **WEB_RESOURCE_VALUES,
        }
        for element, value in stated.items():
            found = [(node.text or "").strip() for node in by_name[resource.name].findall(element)]
            if found != [value]:
                raise PackageError(f"web resource {resource.name}: {element} is {found}, expected {value!r}")

    paths = sorted(resource.path for resource in EXPECTED_WEB_RESOURCES)
    if packaged != paths:
        raise PackageError(f"package carries the web resource files {packaged}, expected exactly {paths}")
    return frozenset(paths)


def check_control_manifest(manifest_xml: bytes, control_version: str) -> None:
    """The version Dataverse reads to decide whether anything changed."""
    root = parse_xml(manifest_xml, "ControlManifest.xml")
    control = root.find("control")
    if control is None:
        raise PackageError("no control element in the packaged ControlManifest.xml")

    if control.get("namespace") != CONTROL_NAMESPACE:
        raise PackageError(f"control namespace is {control.get('namespace')!r}")
    constructor = control.get("constructor")
    if constructor == LEGACY_CONTROL_CONSTRUCTOR:
        raise PackageError(
            f"the packaged control is {CONTROL_NAMESPACE}.{LEGACY_CONTROL_CONSTRUCTOR}, "
            "which is the productive legacy control — this package would overwrite it"
        )
    if constructor != CONTROL_CONSTRUCTOR:
        raise PackageError(f"control constructor is {constructor!r}")

    packaged = control.get("version")
    if packaged != control_version:
        raise PackageError(
            f"packaged control version is {packaged!r}, expected {control_version!r}"
        )


def check_bundle(bundle: bytes) -> None:
    """A development bundle must never leave the building.

    It is several times the size, carries its sources with it, and the platform
    documents that it should not be deployed. `eval(` is what tells them apart:
    the development bundle is built from it, the production bundle has none.
    """
    if not bundle:
        raise PackageError("bundle.js is empty")
    text = bundle.decode("utf-8", errors="replace")
    if "eval(" in text:
        raise PackageError(
            "bundle.js looks like a development build — it contains eval("
        )
    if "//# sourceMappingURL=" in text:
        raise PackageError("bundle.js still points at a source map")


def check_package(
    path: str,
    version: str,
    control_version: str,
    managed: bool,
    published: bool | None = None,
) -> str | None:
    """Checks one package. Answers with a warning to print, if there is one."""
    if published is None:
        published = is_published_build()
    try:
        with zipfile.ZipFile(path) as package:
            names = package.namelist()
            # Reads every entry once. A checksum that does not fit comes back as
            # a name. An entry that is encrypted or packed in a way this Python
            # cannot undo is a RuntimeError, one whose packed data is not packed
            # data a zlib.error, and all of them mean the same here.
            try:
                damaged = package.testzip()
            except (RuntimeError, zlib.error) as error:
                raise PackageError(f"the archive holds an entry that cannot be read: {error}") from error
            if damaged is not None:
                raise PackageError("the archive is damaged")

            # Asked first, so that a package wearing the legacy identity is
            # refused for that reason rather than for the eight files it is then
            # also missing. This is the mistake worth naming precisely: the two
            # components live in the same environments under the same publisher,
            # and one of them is in productive use.
            legacy = [name for name in names if LEGACY_CONTROL_SCHEMA_NAME in name]
            if legacy:
                raise PackageError(
                    f"package carries {legacy[0]!r} — that is the productive legacy "
                    "control, and this component must not claim its identity"
                )

            # A zip may carry the same path twice, and a reader would see only
            # one of them. Counted rather than set-compared for that reason.
            duplicates = {name for name in names if names.count(name) > 1}
            if duplicates:
                raise PackageError(f"package lists {sorted(duplicates)[0]!r} twice")

            # Before anything is read: a package without one of its files is
            # refused for that file, by name, and not by whatever reading a file
            # that is not there happens to raise.
            present = set(names)
            missing = EXPECTED_FILES - present
            if missing:
                raise PackageError(
                    f"missing from the package: {', '.join(sorted(missing))}"
                )

            solution_xml = package.read("solution.xml")
            customizations_xml = package.read("customizations.xml")
            guard = read_text_plugin(names, solution_xml, customizations_xml)
            plugin_paths, plugin_components = check_plugin(
                names, solution_xml, customizations_xml, text=guard
            )
            for path_of_assembly in guard.paths:
                check_text_assembly(package.read(path_of_assembly))

            # The plug-in's own files cannot be named exactly: SolutionPackager puts
            # them under a folder carrying the assembly's identifier. They are
            # accounted for by `check_plugin`, which has already established that
            # every one of them belongs to this product's assembly.
            # The files of the setup page carry an identifier in their names too.
            page_paths = check_web_resources(names, customizations_xml)
            for path_of_page in sorted(page_paths):
                if not package.read(path_of_page).strip():
                    raise PackageError(f"{path_of_page} is empty")
            unexpected = present - EXPECTED_FILES - plugin_paths - page_paths
            if unexpected:
                raise PackageError(
                    f"package contains {', '.join(sorted(unexpected))}, which this "
                    "release does not ship — if that is intended, the expected file "
                    "list has to be reviewed and updated"
                )

            # Kept after the allowlist rather than replaced by it: these name the
            # specific things a backend would drag in, so a future change to the
            # list above cannot quietly let one through unremarked.
            lowered = [name.lower() for name in names]
            for forbidden in FORBIDDEN_PATH_PARTS:
                found = [name for name in lowered if forbidden in name]
                if found:
                    raise PackageError(
                        f"package contains {found[0]!r}, which this release may not ship"
                    )

            control_root = f"Controls/{CONTROL_SCHEMA_NAME}/"

            check_solution_manifest(solution_xml, version, managed, plugin_components)
            check_customizations(customizations_xml)
            check_control_manifest(
                package.read(control_root + "ControlManifest.xml"), control_version
            )
            check_bundle(package.read(control_root + "bundle.js"))
            # Last, so that a package that is wrong in itself is refused for that
            # reason, and this gate speaks only about a package that is otherwise
            # the one described here.
            return check_text_guard(customizations_xml, published, guard.missing)
    except zipfile.BadZipFile as error:
        raise PackageError(f"not a readable zip archive: {error}") from error


def describe(contract: dict | None = None) -> str:
    """What a released package installs, as the release page says it.

    Written from the statements of this file, which are what a package was held
    against before it could be released, and from the data contract for the
    plug-in of the tool table. A released package carries that plug-in, or it
    would not have been released.
    """
    contract = read_text_contract() if contract is None else contract
    try:
        guarded = contract["table"]["logicalName"]
        assembly = contract["plugin"]["assembly"]
        steps = [step for step in steps_of(contract) if step["table"] == guarded]
        step_lines = [
            f"* {step['message']}, stage {step['stage']}, {step['mode']}"
            + (f", when `{started_by(step)}` is written: it delivers mentions and guards nothing" if started_by(step) else "")
            for step in steps
            if is_packaged(step)
        ]
        held_back = [step["message"] for step in steps if not is_packaged(step)]
    except (KeyError, TypeError, ValueError) as error:
        raise PackageError(
            f"the data contract does not say which plug-in guards the tool table: {error!r}"
        ) from error
    lines = [
        f"This package installs the Power Apps code component `{CONTROL_SCHEMA_NAME}`, "
        f"{len(EXPECTED_TABLES)} Dataverse tables and {len(EXPECTED_ROLES)} security roles.",
        "",
        "Tables:",
        "",
    ]
    for table in EXPECTED_TABLES:
        lines.append(f"* `{table.logical}`, {'user' if table.ownership == 'UserOwned' else 'organization'}-owned")
    lines += ["", "Security roles, each reaching the holder's own rows and no further:", ""]
    for role in EXPECTED_ROLES:
        verbs = ", ".join(
            privilege[len("prv") : -len(TEXT_TABLE.schema)] for privilege in sorted(role.privileges)
        )
        lines.append(f"* **{role.name}**: {verbs} on `{TEXT_TABLE.logical}`")
    lines += [
        "",
        f"The plug-in assembly `{assembly}` guards `{guarded}` with these steps:",
        "",
    ]
    lines += step_lines
    if held_back:
        lines += [
            "",
            f"Not guarded yet: {', '.join(held_back)}. The step is part of the design and of the assembly, and "
            "this package does not register it. `powerplatform/README.md` says what that leaves open.",
        ]
    lines += [
        "",
        f"The setup page is the web resource `{EXPECTED_WEB_RESOURCES[0].name}`, with its own style and "
        "script: `https://<environment>/WebResources/" f"{EXPECTED_WEB_RESOURCES[0].name}`.",
        "",
        "The server-side ingest of mentions is part of this package."
        if PLUGIN_ASSEMBLY_REQUIRED
        else "The same assembly holds the server-side ingest of mentions. This package registers "
        "no plug-in type and no step for it.",
    ]
    return "\n".join(lines)


def tell_the_workflow(package: str, warning: str | None, environment=None, held_back: str | None = None) -> None:
    """Says on the run's summary page, and to later steps, that a package is not for release.

    A warning in a log is read by whoever opens the log. The summary is on the
    run's front page, and the output lets the workflow mark the artifact by name.
    Both are files GitHub names in the environment; outside a workflow nothing
    is written. The output is written for a package with a warning only, so that
    one package of a run cannot take back what another one said.

    `held_back` is what the package lacks on purpose. It goes on the page too and
    is no reason against a release: it has to be known, not to be decided again.

    The summary is Markdown and no command to the runner. What is said is made
    one line all the same: it quotes the package, and a line break in it would
    end the box and start a paragraph, a heading or a table of its own.
    """
    environment = os.environ if environment is None else environment
    output = environment.get("GITHUB_OUTPUT")
    if output and warning:
        with open(output, "a", encoding="utf-8") as handle:
            handle.write("text-guard=missing\n")
    summary = environment.get("GITHUB_STEP_SUMMARY")
    if summary and (warning or held_back):
        with open(summary, "a", encoding="utf-8") as handle:
            if warning:
                handle.write(f"> [!WARNING]\n> **Not for release.** `{one_line(package)}`: {one_line(warning)}\n\n")
            if held_back:
                handle.write(f"> [!NOTE]\n> `{one_line(package)}`: {one_line(held_back)}\n\n")


def one_line(text: object) -> str:
    """What is said, without its line breaks.

    A line of a log that begins with `::` is a command to the runner. A refusal
    quotes names out of the package, and a name with a line break in it would
    otherwise start a line of its own and could say `::warning::` there, or
    anything else. So every line this script says about a package is made one
    line first. What `--describe` prints is a page, and it comes from this file
    and the contract alone.
    """
    return " ".join(str(text).split())


def command_line(text: object) -> str:
    """One line that is a command to the runner, with its percent signs written out.

    The runner turns `%0A` in the text of a command back into a line break, so a
    name that carries those three characters would come out as two lines after
    all. `%25` is how a percent sign is written there.
    """
    return one_line(text).replace("%", "%25")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", nargs="?", help="path to the solution zip")
    parser.add_argument("--version", help="expected solution version, e.g. 1.0.0.0")
    parser.add_argument("--control-version", help="expected control version, e.g. 1.0.0")
    parser.add_argument(
        "--describe",
        action="store_true",
        help="print what a released package installs, for the release page, and check nothing",
    )
    state = parser.add_mutually_exclusive_group()
    state.add_argument("--managed", action="store_true")
    state.add_argument("--unmanaged", action="store_true")
    arguments = parser.parse_args()

    if arguments.describe:
        try:
            print(describe())
        except PackageError as error:
            # To stderr. The workflow sends what this prints into the notes of
            # the release, and an error line in a notes file is read by nobody.
            print(command_line(f"::error::the release page cannot be written: {error}"), file=sys.stderr)
            return 1
        return 0
    if not arguments.package or not arguments.version or not arguments.control_version:
        parser.error("a package, --version and --control-version are required")
    if not (arguments.managed or arguments.unmanaged):
        parser.error("one of --managed and --unmanaged is required")

    try:
        warning = check_package(
            arguments.package,
            arguments.version,
            arguments.control_version,
            managed=arguments.managed,
        )
        held_back = held_back_on_purpose()
    except (PackageError, OSError) as error:
        print(command_line(f"::error::{arguments.package}: {error}"))
        return 1

    if warning:
        print(command_line(f"::warning::{arguments.package}: {warning}"))
    if held_back:
        print(command_line(f"::notice::{arguments.package}: {held_back}"))
    tell_the_workflow(arguments.package, warning, held_back=held_back)

    state_word = "managed" if arguments.managed else "unmanaged"
    print(
        one_line(
            f"{arguments.package}: {SOLUTION_UNIQUE_NAME} {arguments.version} "
            f"({state_word}), control {CONTROL_SCHEMA_NAME} {arguments.control_version}"
        )
    )
    return 0


def unforeseen(error: BaseException) -> str:
    """One line for whatever nothing above expected.

    A stack trace in the log of a release is read as noise, and the line that
    matters is somewhere in it. So the kind of exception, what it said and where
    it was raised go into one line, and the run fails as it would have anyway.
    """
    frames = traceback.extract_tb(error.__traceback__)
    where = f"{Path(frames[-1].filename).name}:{frames[-1].lineno}" if frames else "an unknown place"
    return command_line(
        f"::error::check-release-package: stopped on something it did not foresee, {type(error).__name__}: {error} "
        f"(raised at {where}). Nothing was accepted. That is a defect of this script, not a verdict on the package"
    )


def run() -> int:
    """`main`, with every exception turned into one line and exit 1."""
    try:
        return main()
    except Exception as error:  # noqa: BLE001 - nothing gets past as a stack trace
        print(unforeseen(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(run())
