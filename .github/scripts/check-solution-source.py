#!/usr/bin/env python3
"""Checks the Dataverse solution source for the mistakes SolutionPackager does not complain about.

Every rule here is a failure the packer answers with silence. It packs, the
import succeeds, and something is simply not there. The lessons are the legacy
product's, paid for once already:

* an entity folder that no RootComponent mentions packs without the table, and
  nothing anywhere says so;
* a non-empty <Entities /> in Customizations.xml makes the packer drop the
  Entities folder entirely;
* a SavedQueries folder is read by nothing — the packer takes views from
  <SavedQueries> inside Entity.xml, and a table ships with no view at all;
* a hand-written RibbonDiff.xml makes the packer throw a NullReferenceException
  that names only the entity it was processing.

The contracts below are stated rather than derived from the files they check: a
checker that reads its expectations out of the thing it is checking agrees with
every drift.

There are three tables, and they are not the same kind of thing.

`ayonto_mention` is the legacy-derived table this release repackages. Its
contract is what the legacy solution exported, and nothing here is allowed to
redesign it.

`ayonto_mentionevent` is the product's own event ledger. It is the one table in
this tree that was not copied from an export, because it has never existed in an
environment to be exported from — see `powerplatform/README.md` for why, and
`tools/powerplatform/generate-mentionevent-entity.py` for how it was derived from
the export that does exist. That makes this contract worth more than usual: it is
stated independently of the generator, so the two have to agree about what the
table is before anything ships.

`ayonto_text` is the tool table of version 2.0, and it has not existed in an
environment either. What it is, is written down once, outside the solution source:
`powerplatform/contract/ayonto_text.contract.json`, which a test holds against
`docs/v2-data-contract.de.md`. That file is the statement here. It is read by this
checker and by `tools/powerplatform/generate-text-entity.py`, each in its own code,
so a generator that maps a column to the wrong shape and a table source edited by
hand are both caught. What the contract cannot say about itself is stated below
in so many words: the ownership model, the view and what it shows, the
relationships, the switches of the table, that nothing of it is audited or
searched, and the two security roles down to each privilege.

Every XML file is read through `read_xml`, which refuses a document type and an
entity declaration before the parser sees the file. This checker runs on pull
requests, and the files it reads are the pull request's.
"""

from __future__ import annotations

import functools
import json
import os
import sys
import traceback
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import NamedTuple

ROOT = Path(os.environ.get("SOLUTION_SOURCE") or Path(__file__).resolve().parents[2] / "powerplatform")
SRC = ROOT / "src"
ENTITY_COMPONENT_TYPE = "1"

ROLE_COMPONENT_TYPE = "20"

#: The data contract of `ayonto_text`. Not under SOLUTION_SOURCE on purpose: it is
#: the expectation, not the thing being checked, so a source tree handed in for
#: checking is still held against the contract this repository carries.
TEXT_CONTRACT = Path(__file__).resolve().parents[2] / "powerplatform" / "contract" / "ayonto_text.contract.json"

SOLUTION_UNIQUE_NAME = "AyontoMention"
PUBLISHER_UNIQUE_NAME = "Ayonto"
PUBLISHER_PREFIX = "ayonto"
PUBLISHER_OPTION_VALUE_PREFIX = "14144"

#: The legacy-derived table, as the legacy solution exported it. Reused, not
#: redesigned, and its contract is names only: asserting types here would be
#: reading expectations out of the file under test.
LEGACY_COLUMNS = frozenset(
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
)

#: A GUID, written the only way this product writes one: canonical, hyphenated,
#: lowercase, 36 characters. Dataverse has no custom Uniqueidentifier column
#: type — see the "Can Create" column in the documentation of column types — so
#: every identifier is a string, and the length is part of the check. A braced
#: or parenthesised GUID does not fit in 36 characters, which is the point.
GUID_TEXT = 36


class Column(NamedTuple):
    """One column, in the vocabulary SolutionPackager writes into Entity.xml."""

    type: str
    #: <Format>, or None where the type carries none and none is asserted.
    format: str | None
    max_length: int | None
    #: <RequiredLevel>: none | required | systemrequired.
    required: str
    #: <MinValue> and <MaxValue> of a whole number, or None where none is asserted.
    minimum: int | None = None
    maximum: int | None = None
    #: The values of a choice with their labels, in order, or None for any other
    #: column. A value is what the plug-in and the control compare against, so a
    #: value that moved is a different protocol wearing the same label.
    options: tuple[tuple[int, str], ...] | None = None
    #: <AppDefaultValue> of a two-option column, or None where none is asserted.
    default: int | None = None


#: The product's own event ledger. One row is one mention episode for one
#: recipient, and the row carries the notification configuration that applied
#: when it was created.
#:
#: Written down before the table exists. This is what decides whether the thing
#: created in a real environment and exported back is the thing that was asked
#: for, so a mismatch means one of the two is wrong — and the schema, not this
#: file, is the authority about which.
LEDGER_COLUMNS: dict[str, Column] = {
    "ayonto_MentionEventId": Column("primarykey", None, None, "systemrequired"),
    "ayonto_Name": Column("nvarchar", "text", 200, "required"),
    # identity
    "ayonto_EventId": Column("nvarchar", "text", GUID_TEXT, "required"),
    "ayonto_RecordTable": Column("nvarchar", "text", 128, "required"),
    "ayonto_RecordId": Column("nvarchar", "text", GUID_TEXT, "required"),
    "ayonto_SourceField": Column("nvarchar", "text", 128, "required"),
    "ayonto_RecipientUserId": Column("nvarchar", "text", GUID_TEXT, "required"),
    "ayonto_InitiatingUserId": Column("nvarchar", "text", GUID_TEXT, "required"),
    # notification configuration snapshot
    "ayonto_ConfigSchemaVersion": Column("int", None, None, "required"),
    "ayonto_EmailEnabled": Column("bit", None, None, "required"),
    "ayonto_EmailSubject": Column("nvarchar", "text", 4000, "none"),
    "ayonto_EmailBody": Column("ntext", "text", 100000, "none"),
    "ayonto_EmailLinkText": Column("nvarchar", "text", 4000, "none"),
    "ayonto_TeamsEnabled": Column("bit", None, None, "required"),
    "ayonto_TeamsTitle": Column("nvarchar", "text", 4000, "none"),
    "ayonto_TeamsBody": Column("ntext", "text", 100000, "none"),
    "ayonto_TeamsLinkText": Column("nvarchar", "text", 4000, "none"),
    "ayonto_InAppEnabled": Column("bit", None, None, "required"),
    "ayonto_InAppTitle": Column("nvarchar", "text", 4000, "none"),
    "ayonto_InAppBody": Column("ntext", "text", 100000, "none"),
    "ayonto_InAppLinkText": Column("nvarchar", "text", 4000, "none"),
}

#: Things this ledger must never grow, named so the failure says why rather than
#: only that a column set differs. Delivery state is per channel and comes later;
#: a recipient is resolved from an identifier server-side and is never a stored
#: name or address to fall back on.
FORBIDDEN_LEDGER_SUBSTRINGS = (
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
)


class Table(NamedTuple):
    folder: str
    logical: str
    entity_set: str
    #: The raw <OwnershipTypeMask> value in solution XML. Not the same string as
    #: the ownership model's name: Dataverse calls the model OrganizationOwned
    #: and serializes it as OrgOwned. See `ownership` below.
    ownership_mask: str
    #: The ownership model's Dataverse name, for anything a person reads. Never
    #: compared against XML.
    ownership: str
    #: Names only, or names with their shapes. Exactly one of the two.
    columns: frozenset[str] | None
    typed_columns: dict[str, Column] | None
    #: Exact view names, or None to require only that the table ships with one.
    views: frozenset[str] | None
    #: Alternate keys, by logical name, each with the columns it covers. An empty
    #: mapping means the table must carry none.
    alternate_keys: dict[str, tuple[str, ...]]
    #: Whether the table has to be in the source yet.
    required: bool
    forbidden_substrings: tuple[str, ...]
    #: True where neither the table nor any of its columns may be audited.
    never_audited: bool = False
    #: The relationships the table must carry, exactly: each by name, with the
    #: table it points at and the column that points, both lowercase. Empty means
    #: the generic rules in `check_relationships` are all that is asked of it.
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
    that points. Stated rather than read from the file: a relationship that kept
    its name and points somewhere else is the mistake this is here for.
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

#: The two values of a two-option column, in the order the export writes them.
TWO_OPTIONS = ((1, "Yes"), (0, "No"))


#: The one entry of a folder that is not the solution's and is passed over: what
#: the file manager of macOS leaves behind. By its exact name, not by a pattern:
#: a folder `.forms` beside a table is packed like any other.
LEFT_BY_A_FILE_MANAGER = ".DS_Store"

#: How a column type of the contract reads in <Format>. Types that are not here
#: carry no format that is asserted.
TEXT_FORMATS = {"nvarchar": "text", "ntext": "text", "datetime": "datetime"}


def one_line(text: object) -> str:
    """What is said, without its line breaks.

    A line of a log that begins with `::` is a command to the runner. A name
    out of the source that carries a line break would otherwise start a line of
    its own, and could say `::warning::` or anything else there.
    """
    return " ".join(str(text).split())


def command_line(text: object) -> str:
    """One line that is a command to the runner, with its percent signs written out.

    The runner turns `%0A` in the text of a command back into a line break, so a
    name that carries those three characters would come out as two lines after
    all. `%25` is how a percent sign is written there.
    """
    return one_line(text).replace("%", "%25")


def left_by_a_file_manager(entry: Path) -> bool:
    """Whether an entry is the one file a file manager leaves behind.

    An ordinary file of that name, and nothing else: a folder called `.DS_Store`
    can hold a form or a view like any other, and a link can lead to one.
    """
    return entry.name == LEFT_BY_A_FILE_MANAGER and entry.is_file() and not entry.is_symlink()


@functools.lru_cache(maxsize=None)
def read_text_contract() -> dict:
    """The data contract, read once, and not before a run asks for it."""
    try:
        return json.loads(TEXT_CONTRACT.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        print(command_line(f"::error::solution source: the data contract {TEXT_CONTRACT} cannot be read: {error}"), file=sys.stderr)
        sys.exit(1)


def text_columns(contract: dict) -> dict[str, Column]:
    """The columns of `ayonto_text`, in this file's vocabulary."""
    columns: dict[str, Column] = {}
    for column in contract["columns"]:
        kind = column["type"]
        if kind == "primarykey":
            required = "systemrequired"
        else:
            required = "required" if column["required"] else "none"
        options = None
        default = None
        if kind == "picklist":
            options = tuple((option["value"], option["label"]) for option in contract["choices"][column["choice"]])
        if kind == "bit":
            options = TWO_OPTIONS
            default = 1 if column.get("default") else 0
        columns[column["schemaName"]] = Column(
            kind,
            TEXT_FORMATS.get(kind),
            column.get("maxLength"),
            required,
            column.get("minValue"),
            column.get("maxValue"),
            options,
            default,
        )
    return columns


#: What `ayonto_text` says about itself as a table. Each line is a promise of the
#: data contract (section 3), and each is a switch the legacy export this table
#: is derived from happens to carry the right way round. Stated here so that it
#: is no longer luck: a switch that is missing or says anything else is refused.
#:
#: The last three are managed properties. In a managed solution they keep an
#: administrator of the target environment from switching the thing on.
TEXT_SWITCHES = {
    # No activities: e-mails and appointments attached to a row would be copies
    # of its content outside the table, and a table cannot be turned back.
    "IsActivity": "0",
    "IsConnectionsEnabled": "0",
    "IsDocumentManagementEnabled": "0",
    "AutoCreateAccessTeams": "0",
    "IsEnabledForExternalChannels": "0",
    "IsMSTeamsIntegrationEnabled": "0",
    # Dataverse search would index the text columns for everybody who may search.
    "SyncToExternalSearchIndex": "0",
    # Change tracking is what exports rows to a data lake.
    "ChangeTrackingEnabled": "0",
    "CanModifyAuditSettings": "0",
    "CanEnableSyncToExternalSearchIndex": "0",
    "CanChangeTrackingBeEnabled": "0",
}

#: The one column a search may find a row by: the primary name, which holds the
#: row's key and never content.
TEXT_SEARCHABLE = frozenset({"ayonto_Name"})

#: What the one view shows. Never a content column: a view is read by whoever
#: opens the table, with no plug-in in between.
TEXT_VIEW_COLUMNS = ("ayonto_name", "ayonto_kind", "ayonto_recordtable", "ayonto_sourcefield", "createdon")

def stated_by_the_contract(read):
    """Reads something out of the contract, and says so when it is not there."""
    contract = read_text_contract()
    try:
        return read(contract)
    except (KeyError, TypeError) as error:
        print(
            command_line(
                f"::error::solution source: the data contract {TEXT_CONTRACT.name} lacks {error} "
                "(or holds something else where it is expected)"
            ),
            file=sys.stderr,
        )
        sys.exit(1)


#: The ownership relationships of the user-owned tool table. The same six the
#: legacy table has, and no others: every reference this table makes to a host
#: record, a column or a user is text, so that nothing in a host table changes
#: and the uninstall hangs on no relationship.
TEXT_RELATIONSHIPS = ownership_relationships("ayonto_text")

#: The relationships the legacy table exported with. Exact, and not this
#: release's to change.
LEGACY_RELATIONSHIPS = ownership_relationships("ayonto_mention")


@functools.lru_cache(maxsize=None)
def expected_tables() -> tuple[Table, ...]:
    """The tables of this release.

    A function, and not a value of the module, because the third table is read
    out of the data contract: reading that file is part of a run, so that
    whatever goes wrong with it ends in one line like everything else.
    """
    return (
        Table(
            folder="ayonto_Mention",
            logical="ayonto_mention",
            entity_set="ayonto_mentions",
            # UserOwned, and deliberately not changed. Ownership decides how
            # row-level security behaves, and changing it here would be redesigning
            # a table this release is only repackaging. Model and serialization are
            # the same word for this one; the real export spells it UserOwned.
            ownership_mask="UserOwned",
            ownership="UserOwned",
            columns=LEGACY_COLUMNS,
            typed_columns=None,
            views=frozenset({"Active Mentions"}),
            # None, and asserted rather than left unsaid: this file is a verbatim
            # export, and a key appearing in it would mean somebody edited it.
            alternate_keys={},
            required=True,
            forbidden_substrings=(),
            relationships=LEGACY_RELATIONSHIPS,
        ),
        Table(
            folder="ayonto_MentionEvent",
            logical="ayonto_mentionevent",
            entity_set="ayonto_mentionevents",
            # Organization-owned, because a Mention Event is product and system
            # state written authoritatively by the server. It is not owned by
            # whoever happened to edit the business record, and record ownership
            # must never become notification identity or authorization.
            #
            # The model is OrganizationOwned; solution XML serializes it as
            # OrgOwned. v1.1.0.1 shipped the model's name as the raw value and the
            # real managed import rejected the table with 0x80044150, "Requested
            # value 'OrganizationOwned' was not found". The raw value is what is
            # compared here, so that mistake cannot reach a package again.
            ownership_mask="OrgOwned",
            ownership="OrganizationOwned",
            columns=None,
            typed_columns=LEDGER_COLUMNS,
            # The default view Dataverse creates with a table is not something this
            # repository chooses, so the name is not asserted. That there is one is:
            # a table whose views live outside Entity.xml ships with none.
            views=None,
            # The uniqueness the ingest's idempotency rests on, in the database rather
            # than in the handler. The ingest looks for an existing event and then
            # creates one, and those are two operations: two asynchronous jobs for the
            # same episode can both find nothing and both write. A query cannot prevent
            # that and a constraint can, so `eventId` carries an alternate key.
            #
            # One column, because that is already the contract — an event identifier
            # names one episode for one recipient, so it names one row — and because it
            # is what turns the documented conflict rule into something the platform
            # enforces rather than something the handler hopes for.
            alternate_keys={"ayonto_mentionevent_ak_eventid": ("ayonto_eventid",)},
            required=True,
            forbidden_substrings=FORBIDDEN_LEDGER_SUBSTRINGS,
        ),
        Table(
            folder="ayonto_Text",
            logical="ayonto_text",
            entity_set="ayonto_texts",
            # User-owned, and that is the security model rather than a default. Both
            # roles reach only as far as the user's own rows, so a request row is
            # visible to the one who wrote it and to nobody else, and the rows the
            # plug-in writes for everybody belong to SYSTEM and are visible to no
            # role at all. An organization-owned table has no "own rows": whoever may
            # read it reads every row, and these rows hold copies of business text.
            ownership_mask="UserOwned",
            ownership="UserOwned",
            columns=None,
            typed_columns=stated_by_the_contract(text_columns),
            views=frozenset({"Active Text Rows"}),
            # One key on the row key. It is what lets the plug-in address a row
            # without a query, and what makes two requests for the same thing meet
            # in the database instead of both writing.
            alternate_keys=stated_by_the_contract(
                lambda contract: {key["logicalName"]: tuple(key["columns"]) for key in contract["keys"]}
            ),
            required=True,
            forbidden_substrings=(),
            never_audited=True,
            relationships=TEXT_RELATIONSHIPS,
            system_columns=USER_OWNED_SYSTEM_COLUMNS,
            switches=TEXT_SWITCHES,
            searchable=TEXT_SEARCHABLE,
            view_columns=TEXT_VIEW_COLUMNS,
        ),
    )


#: The only tables our own may point at. Every one of these is a platform table
#: that Dataverse wires up itself for ownership and auditing. A relationship to
#: anything else would be a link to a host application's table, and would tie
#: this reusable solution to one customer's schema.
SYSTEM_RELATIONSHIP_TARGETS = frozenset({"businessunit", "systemuser", "team", "organization", "owner"})

#: Sections of Customizations.xml that stay childless in the source. Listed so
#: that the day one of them gains a child, somebody reads this line before it
#: ships. `Roles` is here although the solution has roles: like the tables, they
#: are files of their own, under src/Roles, and the packer merges them in.
MUST_BE_EMPTY = ("Entities", "Roles", "Workflows", "SolutionPluginAssemblies")


class Role(NamedTuple):
    #: Lowercase, without braces.
    id: str
    name: str
    #: Privilege name to access level.
    privileges: dict[str, str]


#: The only access level a role of this solution may grant: the user's own rows.
#: `Local`, `Deep` and `Global` would each let the holder read rows of other
#: people, and the rows hold copies of business text and other people's requests.
OWN_ROWS = "Basic"

#: What a role file holds, and nothing else. Only what is listed here is read,
#: so anything that is not listed is refused rather than passed over: a privilege
#: in a place this file does not look would be a privilege nobody checked.
ROLE_ATTRIBUTES = frozenset({"id", "name", "isinherited"})
ROLE_CHILDREN = frozenset({"IsCustomizable", "RolePrivileges"})
PRIVILEGE_ATTRIBUTES = frozenset({"name", "level"})
#: "Direct user (Basic) access level and team privileges". With the other value
#: a user who holds the role through a team would not reach their own rows.
ROLE_INHERITED = "1"

#: The two roles, stated here rather than read from the contract, because a
#: privilege is the one thing in this tree that decides who may read what. A
#: test holds this statement against the contract; the source is held against it
#: below. Changing a role therefore means saying so in three places, on purpose.
#:
#: Neither role reads anything but the holder's own rows. `Write` is on the
#: administrative role only and is a marker: the plug-in asks for it before it
#: saves settings. A guard on Update keeps it from being used to change a row.
EXPECTED_ROLES = (
    Role(
        id="bb22315f-fe5a-4ee5-90f6-d91aeea0f538",
        name="Ayonto Text – Benutzer",
        privileges={
            "prvCreateayonto_Text": OWN_ROWS,
            "prvReadayonto_Text": OWN_ROWS,
            "prvDeleteayonto_Text": OWN_ROWS,
        },
    ),
    Role(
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


def fail(message: str) -> None:
    """One line, whatever the message quotes out of the source, and exit 1."""
    print(command_line(f"::error::solution source: {message}"), file=sys.stderr)
    sys.exit(1)


def read_xml(path: Path) -> ET.Element:
    """Reads one XML file of the solution source, and no other kind of XML.

    The standard library parser fetches nothing from outside, but it expands
    entities a document declares for itself, and a few nested ones are enough to
    keep a runner busy for as long as it is allowed to run. Solution XML has no
    reason to carry a document type, so a file that declares one, or an entity,
    is not parsed at all. The file has to be UTF-8 for the same reason: in any
    other encoding the declaration would not be found by looking for it.
    """
    where = path.relative_to(ROOT)
    try:
        source = path.read_bytes().decode("utf-8-sig")
    except UnicodeDecodeError:
        fail(f"{where} is not UTF-8; solution XML is, and nothing else is read here")
    lowered = source.lower()
    if "<!doctype" in lowered or "<!entity" in lowered:
        fail(f"{where} declares a DOCTYPE or an entity; solution XML has neither, and the file is not parsed")
    try:
        return ET.fromstring(source)
    except ET.ParseError as error:
        fail(f"{where} is not well-formed XML: {error}")


def check_xml_well_formed() -> int:
    files = sorted(SRC.rglob("*.xml"))
    if not files:
        fail(f"{SRC} holds no XML at all — is the solution source there?")
    for path in files:
        read_xml(path)
    return len(files)


def check_manifest() -> tuple[set[str], set[str]]:
    manifest = SRC / "Other" / "Solution.xml"
    if not manifest.is_file():
        fail("src/Other/Solution.xml is missing")

    root = read_xml(manifest)
    section = root.find("SolutionManifest")
    if section is None:
        fail("src/Other/Solution.xml has no SolutionManifest")

    unique = section.findtext("UniqueName")
    if unique != SOLUTION_UNIQUE_NAME:
        fail(f"solution unique name is {unique!r}, expected {SOLUTION_UNIQUE_NAME!r}")

    publisher = section.find("Publisher")
    if publisher is None:
        fail("src/Other/Solution.xml has no Publisher")
    for label, found, expected in (
        ("publisher", publisher.findtext("UniqueName"), PUBLISHER_UNIQUE_NAME),
        ("prefix", publisher.findtext("CustomizationPrefix"), PUBLISHER_PREFIX),
        (
            "option value prefix",
            publisher.findtext("CustomizationOptionValuePrefix"),
            PUBLISHER_OPTION_VALUE_PREFIX,
        ),
    ):
        if found != expected:
            fail(f"{label} is {found!r}, expected {expected!r}")

    declared = {
        component.get("schemaName", "").lower()
        for component in section.iter("RootComponent")
        if component.get("type") == ENTITY_COMPONENT_TYPE
    }
    for table in expected_tables():
        if table.required and table.logical not in declared:
            fail(
                f"Solution.xml declares no <RootComponent type=\"1\"> for {table.logical!r} — "
                "the table would pack without ever being part of the solution, and nothing would say so"
            )

    roles = {
        component.get("id", "").strip("{}").lower()
        for component in section.iter("RootComponent")
        if component.get("type") == ROLE_COMPONENT_TYPE
    }
    return declared, roles


def check_tables(declared: set[str]) -> None:
    entities = SRC / "Entities"
    if not entities.is_dir():
        fail("src/Entities does not exist — the tables of this release are supposed to be there")
    folders = sorted(path.name for path in entities.iterdir() if path.is_dir())
    known = {table.folder: table for table in expected_tables()}

    unexpected = [folder for folder in folders if folder not in known]
    if unexpected:
        fail(f"src/Entities holds {unexpected}, which no contract in this file describes")

    for table in expected_tables():
        if table.folder in folders:
            check_table(table, declared)
        elif table.required:
            fail(f"src/Entities has no {table.folder} folder — this release is supposed to carry that table")
        else:
            print(f"  table {table.logical}: not in the solution source yet")


def read_alternate_keys(root: ET.Element) -> dict[str, tuple[str, ...]]:
    """The alternate keys a table's source declares, by logical name."""
    keys: dict[str, tuple[str, ...]] = {}
    for key in root.iter("EntityKey"):
        logical = (key.findtext("LogicalName") or "").strip().lower()
        covered = tuple(
            (name.text or "").strip().lower()
            for name in key.iter("AttributeName")
            if (name.text or "").strip()
        )
        keys[logical] = covered

    return keys


def check_alternate_keys(logical: str, table: Table, columns: set[str]) -> None:
    """The keys a table carries, against the keys it is supposed to carry.

    Both directions matter. A key that went missing takes the ingest's only real
    defence against two asynchronous jobs writing the same event with it, and does
    so silently — nothing else in a build would notice. A key nobody asked for is a
    uniqueness constraint on a table this product writes, which is exactly the kind
    of thing that fails at runtime on somebody else's data.
    """
    found = read_alternate_keys(read_xml(SRC / "Entities" / table.folder / "Entity.xml"))
    if found != table.alternate_keys:
        fail(
            f"{logical}: the alternate keys drifted — found {sorted(found.items())}, "
            f"expected {sorted(table.alternate_keys.items())}"
        )

    # A key naming a column the table does not have imports as nothing useful, and
    # the packer says nothing about it.
    lowered = {column.lower() for column in columns}
    for key, covered in table.alternate_keys.items():
        for column in covered:
            if column not in lowered:
                fail(f"{logical}: the alternate key {key!r} names {column!r}, which the table has no column for")


def check_table(table: Table, declared: set[str]) -> None:
    folder = SRC / "Entities" / table.folder
    entity_file = folder / "Entity.xml"
    if not entity_file.is_file():
        fail(f"Entities/{table.folder} has no Entity.xml")

    # The packer cannot read a hand-written one, and its exception names nothing
    # but the entity it was processing.
    if (folder / "RibbonDiff.xml").is_file():
        fail(f"Entities/{table.folder}/RibbonDiff.xml — leave it out; the packer cannot read one written by hand")

    # Read by nothing. The views belong inside Entity.xml, and a table whose
    # views live here ships with no view at all.
    if (folder / "SavedQueries").is_dir():
        fail(
            f"Entities/{table.folder}/SavedQueries — the packer never reads this folder; "
            "the views belong in <SavedQueries> inside Entity.xml"
        )

    # A table of this solution is its Entity.xml and nothing else, the legacy
    # table included. The packer reads folders nobody listed for it, and no
    # script of this repository reads a form or a view that travels in one: it
    # would ship without anything having looked at it. For the two generated
    # tables there is a second reason: the generator writes that one file and
    # clears nothing away, and the drift check sees only what a run changed.
    # The one entry passed over is the file a file manager leaves behind;
    # anything else whose name begins with a dot is counted like any other.
    beside = sorted(path.name for path in folder.iterdir() if path.name != "Entity.xml" and not left_by_a_file_manager(path))
    if beside:
        fail(
            f"Entities/{table.folder} holds {beside} beside Entity.xml — the folder of a table holds that one "
            "file. A form or a view that travels beside it is read by no script here, and what a generated "
            "table needs beyond its file goes through the generator"
        )

    root = read_xml(entity_file)
    described = root.find("./EntityInfo/entity")
    if described is None:
        fail(f"Entities/{table.folder}/Entity.xml has no EntityInfo/entity")

    logical = (described.get("Name") or "").lower()
    if logical != table.logical:
        fail(f"Entities/{table.folder} describes {logical!r}, expected {table.logical!r}")
    if logical not in declared:
        fail(f"the table {logical!r} has no RootComponent in Solution.xml")

    entity_set = described.findtext("EntitySetName")
    if entity_set != table.entity_set:
        fail(f"{logical}: EntitySetName is {entity_set!r}, expected {table.entity_set!r}")

    ownership = described.findtext("OwnershipTypeMask")
    if ownership != table.ownership_mask:
        fail(
            f"{logical}: OwnershipTypeMask is {ownership!r}, expected {table.ownership_mask!r} — "
            "ownership is chosen when a table is created and cannot be changed afterwards, "
            f"and solution XML serializes the {table.ownership} model as {table.ownership_mask}"
        )

    # Every column the table has, the platform's included. Read below the table
    # itself, so that the <attribute> elements of a view's query are not among them.
    every = list(described.iter("attribute"))

    if table.never_audited:
        if described.findtext("IsAuditEnabled") != "0":
            fail(
                f"{logical}: the table is audited (IsAuditEnabled is "
                f"{described.findtext('IsAuditEnabled')!r}). Its rows hold copies of business text, "
                "and the audit log would keep every version of them"
            )
        for switch in ("IsRetrieveAuditEnabled", "IsRetrieveMultipleAuditEnabled"):
            if described.findtext(switch) != "0":
                fail(
                    f"{logical}: {switch} is {described.findtext(switch)!r}, expected '0'. "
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
            fail(
                f"{logical}: the column(s) {audited} are audited. No column of this table may "
                "be, the platform's own included"
            )

    wrong = sorted(
        f"{switch}={described.findtext(switch)!r}"
        for switch, wanted in table.switches.items()
        if described.findtext(switch) != wanted
    )
    if wrong:
        fail(
            f"{logical}: the table's switches are wrong — {wrong}, expected "
            f"{sorted(f'{switch}={wanted}' for switch, wanted in table.switches.items())}. Each of them "
            "is a promise of the data contract: no activities, no search index, no change tracking, "
            "and nobody in the target environment who could switch them on"
        )

    if table.searchable is not None:
        # A column that does not say counts as secured, and as searchable.
        secured = sorted(
            attribute.get("PhysicalName", "") for attribute in every if attribute.findtext("IsSecured") != "0"
        )
        if secured:
            fail(
                f"{logical}: the column(s) {secured} are secured, or do not say. Column security "
                "would keep the plug-in's answer from the caller it is meant for"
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
            fail(
                f"{logical}: the searchable columns are wrong — found {sorted(found_searchable)}, "
                f"expected {sorted(table.searchable)}, not saying {unsaid}. A search shows what it "
                "finds to everybody who may read the row, with no plug-in in between"
            )
        # The contract counts time in UTC. A date column an administrator may
        # switch to another behaviour is one whose expiry nobody can rely on.
        loose = sorted(
            attribute.get("PhysicalName", "")
            for attribute in every
            if attribute.findtext("Type") == "datetime"
            and attribute.findtext("IsCustomField") == "1"
            and (attribute.findtext("Behavior"), attribute.findtext("CanChangeDateTimeBehavior")) != ("1", "0")
        )
        if loose:
            fail(
                f"{logical}: the date column(s) {loose} do not say Behavior 1 with "
                "CanChangeDateTimeBehavior 0. An expiry is a point in time, stored in UTC, and "
                "stays one"
            )

    if table.system_columns is not None:
        system = {
            attribute.get("PhysicalName", "")
            for attribute in every
            if attribute.findtext("IsCustomField") != "1" and attribute.findtext("Type") != "primarykey"
        }
        if system != table.system_columns:
            fail(
                f"{logical}: the columns that are not the product's own drifted — missing "
                f"{sorted(table.system_columns - system)}, unexpected "
                f"{sorted(system - table.system_columns)}. A column that is neither the "
                "platform's nor in the data contract is checked by nothing"
            )

    attributes = [
        attribute
        for attribute in every
        if attribute.findtext("IsCustomField") == "1" or attribute.findtext("Type") == "primarykey"
    ]
    columns = {attribute.get("PhysicalName", "") for attribute in attributes}

    for column in sorted(columns):
        lowered = column.lower()
        for forbidden in table.forbidden_substrings:
            if forbidden in lowered:
                fail(
                    f"{logical}: the column {column!r} carries {forbidden!r}. Delivery state is per "
                    "channel and is designed later, and a recipient is resolved server-side from an "
                    "identifier — never from a stored name or address"
                )

    expected = table.columns if table.columns is not None else frozenset(table.typed_columns or {})
    if columns != expected:
        missing = sorted(expected - columns)
        extra = sorted(columns - expected)
        fail(f"{logical}: the columns drifted — missing {missing}, unexpected {extra}")

    if table.typed_columns is not None:
        check_column_shapes(logical, table, attributes)

    check_alternate_keys(logical, table, columns)

    views = set()
    for query in root.iter("savedquery"):
        name = query.find("./LocalizedNames/LocalizedName")
        if name is not None:
            views.add(name.get("description", ""))
    if table.views is not None:
        if views != table.views:
            fail(f"{logical}: the table carries the views {sorted(views)}, expected {sorted(table.views)}")
    elif not views:
        fail(f"{logical}: the table carries no view at all — a table exported without one ships without one")

    if table.view_columns is not None:
        primary_key = next(
            (attribute.get("PhysicalName", "").lower() for attribute in every if attribute.findtext("Type") == "primarykey"),
            "",
        )
        for query in root.iter("savedquery"):
            shown = tuple(cell.get("name", "") for cell in query.iter("cell"))
            fetch = query.find("fetchxml")
            fetched = sorted(node.get("name", "") for node in fetch.iter("attribute")) if fetch is not None else []
            joined = fetch is not None and any(
                node.tag in ("all-attributes", "link-entity") for node in fetch.iter()
            )
            if shown != table.view_columns or fetched != sorted({primary_key, *table.view_columns}) or joined:
                fail(
                    f"{logical}: a view shows {list(shown)} and fetches {fetched}, expected the cells "
                    f"{list(table.view_columns)} and the same columns with {primary_key!r} fetched, "
                    "without all-attributes and without a link to another table. A view is read by "
                    "whoever opens the table, so it shows no content column"
                )

    print(
        f"  table {logical}: {table.ownership}, {len(columns)} columns, "
        f"{len(views)} view(s), {len(table.alternate_keys)} alternate key(s), set {entity_set}"
    )


def check_column_shapes(logical: str, table: Table, attributes: list[ET.Element]) -> None:
    """A table's columns, down to the shapes the server was written against."""
    expected = table.typed_columns or {}
    problems: list[str] = []

    for attribute in attributes:
        name = attribute.get("PhysicalName", "")
        wanted = expected.get(name)
        if wanted is None:
            continue

        found_type = attribute.findtext("Type")
        if found_type != wanted.type:
            problems.append(f"{name}: type {found_type!r}, expected {wanted.type!r}")
            # Everything below is read in terms of the type, so stop on this one.
            continue

        # A lookup would tie this reusable solution to a host table or to
        # systemuser. The recipient, the actor and the source row are scalar
        # identifiers precisely so that they are not relationships.
        if found_type in ("lookup", "customer", "owner"):
            problems.append(f"{name}: is a {found_type}; this table carries no lookups")
            continue

        if wanted.format is not None:
            found_format = attribute.findtext("Format")
            if found_format != wanted.format:
                problems.append(f"{name}: format {found_format!r}, expected {wanted.format!r}")

        if wanted.max_length is not None:
            found_length = attribute.findtext("MaxLength")
            if found_length != str(wanted.max_length):
                problems.append(f"{name}: max length {found_length!r}, expected {wanted.max_length}")

        found_required = attribute.findtext("RequiredLevel")
        if found_required != wanted.required:
            problems.append(f"{name}: required level {found_required!r}, expected {wanted.required!r}")

        for label, tag, limit in (("minimum", "MinValue", wanted.minimum), ("maximum", "MaxValue", wanted.maximum)):
            if limit is not None and attribute.findtext(tag) != str(limit):
                problems.append(f"{name}: {label} {attribute.findtext(tag)!r}, expected {limit}")

        if wanted.options is not None:
            problems.extend(option_problems(logical, name, attribute, wanted.options))

        if wanted.default is not None and attribute.findtext("AppDefaultValue") != str(wanted.default):
            problems.append(
                f"{name}: default {attribute.findtext('AppDefaultValue')!r}, expected {wanted.default}"
            )

    lookups = [
        attribute.get("PhysicalName", "")
        for attribute in attributes
        if attribute.findtext("Type") in ("lookup", "customer", "owner")
    ]
    for lookup in lookups:
        problems.append(f"{lookup}: is a lookup; this table carries no lookups")

    if problems:
        detail = "; ".join(sorted(set(problems)))
        fail(f"{logical}: the exported schema is not the schema this product asked for — {detail}")


def option_problems(
    logical: str, name: str, attribute: ET.Element, wanted: tuple[tuple[int, str], ...]
) -> list[str]:
    """A choice column's values and labels, against the ones asked for."""
    option_set = attribute.find("optionset")
    if option_set is None:
        # A choice without its own option set points at a global one, which
        # would be a component of its own that this solution does not carry.
        return [f"{name}: carries no option set of its own"]

    problems: list[str] = []
    expected_name = f"{logical}_{name.lower()}"
    if option_set.get("Name") != expected_name:
        problems.append(f"{name}: option set is named {option_set.get('Name')!r}, expected {expected_name!r}")

    found = []
    for option in option_set.findall("./options/option"):
        label = option.find("./labels/label")
        found.append((option.get("value", ""), label.get("description", "") if label is not None else ""))
    asked = [(str(value), label) for value, label in wanted]
    if found != asked:
        missing = [pair for pair in asked if pair not in found]
        extra = [pair for pair in found if pair not in asked]
        detail = f"missing {missing}, unexpected {extra}" if missing or extra else "the order differs"
        problems.append(f"{name}: the choice values drifted — {detail}")
    return problems


def check_relationships() -> None:
    path = SRC / "Other" / "Relationships.xml"
    if not path.is_file():
        fail("src/Other/Relationships.xml is missing")

    nodes = list(read_xml(path).iter("EntityRelationship"))
    names = [node.get("Name", "") for node in nodes]
    found = set(names)

    # A generator that is not repeatable shows up here first.
    twice = sorted({name for name in names if names.count(name) > 1})
    if twice:
        fail(f"relationships are declared twice: {twice}")

    def lowered(node: ET.Element, tag: str) -> str:
        return (node.findtext(tag) or "").strip().lower()

    for table in expected_tables():
        if not table.relationships:
            continue
        # By the table a relationship is declared on, not by its name: a
        # relationship that kept its name and moved to another table is missing
        # here and one too many there.
        carried = {
            node.get("Name", ""): node
            for node in nodes
            if lowered(node, "ReferencingEntityName") == table.logical
        }
        missing = sorted(set(table.relationships) - set(carried))
        if missing:
            fail(f"{table.logical}: relationships drifted — missing {missing}")
        unexpected = sorted(set(carried) - set(table.relationships))
        if unexpected:
            fail(
                f"{table.logical}: carries the relationship(s) {unexpected}. The table has its "
                "ownership relationships and no others — what it refers to, it names as text"
            )

        for name, (target, column) in sorted(table.relationships.items()):
            node = carried[name]
            pointing = (lowered(node, "ReferencedEntityName"), lowered(node, "ReferencingAttributeName"))
            if pointing != (target, column):
                fail(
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
                fail(
                    f"relationship {name!r} cascades — does not say {lacking}, and says {other}. "
                    "Nothing done to a user, a team or a business unit may reach a row of this "
                    "solution: an ownership relationship cascades nothing, and at most refuses a "
                    "delete while rows still point there"
                )

    ours = {table.logical for table in expected_tables()}
    for node in nodes:
        name = node.get("Name", "")
        referencing = lowered(node, "ReferencingEntityName")
        referenced = lowered(node, "ReferencedEntityName")
        if referencing not in ours:
            fail(
                f"relationship {name!r} is declared on {referencing!r}, which is not a table of this "
                "solution"
            )
        if referenced not in SYSTEM_RELATIONSHIP_TARGETS:
            fail(
                f"relationship {name!r} points at {referenced!r}. This solution is reusable and "
                "host-independent: a relationship to a host application's table belongs to the host "
                "solution, not to this one"
            )

    print(f"  relationships: {len(found)}")


def read_role(path: Path) -> Role:
    root = read_xml(path)
    where = path.relative_to(ROOT)
    if root.tag != "Role":
        fail(f"{where} is not a role: its root element is <{root.tag}>")

    # Only the places named here are read. Everything else is refused, so that
    # nothing in a role file is there without having been looked at.
    if set(root.attrib) != ROLE_ATTRIBUTES:
        fail(f"{where}: the role carries the attributes {sorted(root.attrib)}, expected {sorted(ROLE_ATTRIBUTES)}")
    if root.get("isinherited") != ROLE_INHERITED:
        fail(
            f"{where}: isinherited is {root.get('isinherited')!r}, expected {ROLE_INHERITED!r} — "
            "direct user (Basic) access and team privileges. With anything else a user who "
            "holds the role through a team does not reach their own rows"
        )
    stray = sorted({child.tag for child in root} - ROLE_CHILDREN)
    if stray:
        fail(f"{where}: the role carries {stray}, which is no part of a role of this solution")
    sections = root.findall("RolePrivileges")
    if len(sections) != 1:
        fail(f"{where}: the role carries {len(sections)} <RolePrivileges>, expected one")

    granted = sections[0].findall("RolePrivilege")
    if len(sections[0]) != len(granted) or len(list(root.iter("RolePrivilege"))) != len(granted):
        fail(f"{where}: the role carries a privilege, or something else, where no privilege is read")

    privileges: dict[str, str] = {}
    for privilege in granted:
        if set(privilege.attrib) != PRIVILEGE_ATTRIBUTES or len(privilege) > 0:
            fail(
                f"{where}: a privilege carries {sorted(privilege.attrib)} and {len(privilege)} "
                f"child(ren), expected exactly {sorted(PRIVILEGE_ATTRIBUTES)} and none"
            )
        name = privilege.get("name", "")
        if name in privileges:
            fail(f"{where} grants {name!r} twice")
        privileges[name] = privilege.get("level", "")
    return Role(root.get("id", "").strip("{}").lower(), root.get("name", ""), privileges)


def check_roles(declared: set[str]) -> None:
    """The roles this solution installs, down to each privilege and its depth.

    Exact in both directions. A privilege that went missing breaks the control
    for everybody who holds the role; a privilege nobody asked for, or one that
    reaches further than the holder's own rows, shows people text they were
    never meant to see — and both pack and import without a word.
    """
    folder = SRC / "Roles"
    # The file a file manager leaves behind (`.DS_Store`) is no role and is not
    # packed as one; everything else in the folder has to be a role file, a
    # name that begins with a dot too.
    files = sorted(path for path in folder.iterdir() if not left_by_a_file_manager(path)) if folder.is_dir() else []
    stray = [path.name for path in files if path.suffix != ".xml" or not path.is_file()]
    if stray:
        fail(f"src/Roles holds {stray}, which is not a role file")

    found = {}
    for path in files:
        role = read_role(path)
        if role.id in found:
            fail(f"src/Roles declares the role {role.id} twice")
        found[role.id] = role

    expected = {role.id: role for role in EXPECTED_ROLES}
    missing = sorted(expected[key].name for key in set(expected) - set(found))
    unexpected = sorted(found[key].name or key for key in set(found) - set(expected))
    if missing or unexpected:
        fail(f"the roles drifted — missing {missing}, unexpected {unexpected}")

    for key, wanted in expected.items():
        role = found[key]
        if role.name != wanted.name:
            fail(f"the role {key} is named {role.name!r}, expected {wanted.name!r}")

        for privilege, level in sorted(role.privileges.items()):
            if level != OWN_ROWS:
                fail(
                    f"the role {role.name!r} grants {privilege!r} at {level!r}. A role of this "
                    f"solution reaches the holder's own rows ({OWN_ROWS}) and no further: the "
                    "rows hold copies of business text and other people's requests"
                )
        if role.privileges != wanted.privileges:
            lacking = sorted(set(wanted.privileges) - set(role.privileges))
            added = sorted(set(role.privileges) - set(wanted.privileges))
            fail(f"the role {role.name!r} drifted — missing {lacking}, unexpected {added}")

    # A role nobody declared may pack or may not; a declared role with no file
    # does not. Either way the package would not be the one described here.
    if declared != set(expected):
        fail(
            "Solution.xml and src/Roles disagree — no <RootComponent type=\"20\"> for "
            f"{sorted(set(expected) - declared)}, and a component without a role for "
            f"{sorted(declared - set(expected))}"
        )

    print(f"  roles: {len(found)}, each at {OWN_ROWS} depth only")


def check_customizations() -> None:
    path = SRC / "Other" / "Customizations.xml"
    if not path.is_file():
        fail("src/Other/Customizations.xml is missing")
    root = read_xml(path)

    for name in MUST_BE_EMPTY:
        node = root.find(name)
        if node is None:
            fail(f"src/Other/Customizations.xml has no <{name} /> element")
        if len(node) > 0:
            if name == "Entities":
                fail(
                    "src/Other/Customizations.xml must keep <Entities /> childless — "
                    "the packer drops the Entities folder otherwise and ships no table"
                )
            if name == "Roles":
                fail(
                    "src/Other/Customizations.xml must keep <Roles /> childless — the roles are "
                    "files under src/Roles, and a role written here is checked by nothing"
                )
            fail(f"src/Other/Customizations.xml declares {len(node)} <{name}> child(ren); this release carries none")

    for unexpected in ("connectionreferences", "environmentvariabledefinitions"):
        node = root.find(unexpected)
        if node is not None and len(node) > 0:
            fail(f"src/Other/Customizations.xml declares <{unexpected}>; this release carries none")
    print("  customizations: Entities and Roles childless, no workflows, plug-in assemblies, connections or variables")


def main() -> None:
    # First, and inside the run: the data contract is read here, not when the
    # file is loaded, so that whatever reading it raises ends like the rest.
    expected_tables()
    if not SRC.is_dir():
        fail(f"{SRC} does not exist")
    files = check_xml_well_formed()
    declared, declared_roles = check_manifest()
    check_tables(declared)
    check_relationships()
    check_roles(declared_roles)
    check_customizations()
    print(f"solution source: {files} XML file(s) checked, {SOLUTION_UNIQUE_NAME} contract holds")


def unforeseen(error: BaseException) -> str:
    """One line for whatever nothing above expected.

    A stack trace in the log of a build is read as noise, and the line that
    matters is somewhere in it. So the kind of exception, what it said and where
    it was raised go into one line, and the run fails as it would have anyway.
    """
    frames = traceback.extract_tb(error.__traceback__)
    where = f"{Path(frames[-1].filename).name}:{frames[-1].lineno}" if frames else "an unknown place"
    return command_line(
        f"::error::solution source: stopped on something it did not foresee, {type(error).__name__}: {error} "
        f"(raised at {where}). Nothing was accepted. That is a defect of this script, not a verdict on the source"
    )


def run() -> int:
    """`main`, with every exception turned into one line and exit 1."""
    try:
        main()
    except Exception as error:  # noqa: BLE001 - nothing gets past as a stack trace
        print(unforeseen(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(run())
