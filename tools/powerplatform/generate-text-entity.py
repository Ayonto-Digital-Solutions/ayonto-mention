#!/usr/bin/env python3
"""Derives the ayonto_text table source and its two roles from the data contract.

What the table is, is not decided here. `powerplatform/contract/ayonto_text.contract.json`
says which columns, choice values, keys and roles exist, and
`docs/v2-data-contract.de.md` says why. This script only turns that contract into
the solution XML SolutionPackager reads:

    powerplatform/src/Entities/ayonto_Text/Entity.xml   the table
    powerplatform/src/Other/Relationships.xml           its six ownership relationships
    powerplatform/src/Roles/*.xml                       the two security roles

Like `generate-mentionevent-entity.py`, this is the documented exception to the
rule that table metadata comes from a real Dataverse export: the table has never
existed in an environment to be exported from, so it reaches Dataverse the other
way round. And like that script, nothing here invents XML. Every element is copied
from an export a real Dataverse produced, and only names, labels, lengths, value
ranges, options and requirement levels are substituted:

  * the table skeleton, every system attribute, the ownership attributes, the
    primary key, the string and memo shapes, the view and the six ownership
    relationships come from this repository's own `ayonto_Mention` export. That
    table is user-owned, and so is this one, so the ownership model is copied
    rather than reasoned about;

  * the whole-number, two-option and alternate-key shapes are the ones the event
    ledger's generator already carries, verbatim from Microsoft's published
    solution exports. They are read from that script so that there is one copy;

  * the choice, date-and-time and role shapes are reproduced below, verbatim from
    Microsoft's published solution exports, with their source paths.

A few values are set on purpose rather than taken over, each in an element the
export already has:

  * `IntroducedVersion` is 1.0.0.0 throughout, as everywhere else in this source;
  * `IsAuditEnabled` is 0 on the table and on every column of it, the system
    columns the export audits included. The rows hold copies of business text,
    and the contract promises that nothing of this table reaches the audit log,
    also not on the day somebody switches the table's auditing on;
  * `IsSearchable` is 0 on every column but the primary name;
  * the switches in `TABLE_SWITCHES` are written, not inherited. Most of them
    read the same in the legacy export, and that is exactly why they are set:
    the day that export changes, this table does not follow it. Three of them
    are managed properties and differ from the export: auditing, the external
    search index and change tracking cannot be switched on in an environment
    the managed solution is installed in;
  * `CanChangeDateTimeBehavior` is 0 on the date columns of the contract, so
    that an expiry stays a point in time.

The primary name keeps what the export gives a primary name: its display mask,
and `IsSearchable` and `IsRetrievable` at 1.

What only an import can show is listed in `docs/ZIELUMGEBUNG-PRUEFLISTE.md`.

The output is committed, and CI fails when it differs from what this script
writes. Component identifiers are pinned for that reason.

    python3 tools/powerplatform/generate-text-entity.py
"""

from __future__ import annotations

import copy
import importlib.util
import json
import re
import sys
import traceback
import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / "powerplatform" / "contract" / "ayonto_text.contract.json"
SOURCE = ROOT / "powerplatform" / "src"
LEGACY = SOURCE / "Entities" / "ayonto_Mention" / "Entity.xml"
RELATIONSHIPS = SOURCE / "Other" / "Relationships.xml"
ROLES = SOURCE / "Roles"
LEDGER_GENERATOR = Path(__file__).resolve().parent / "generate-mentionevent-entity.py"

LEGACY_SCHEMA = "ayonto_Mention"
LEGACY_LOGICAL = "ayonto_mention"

#: Pinned once and committed. A component identifier that changed on every run
#: would make every build a different solution.
VIEW_ID = "{ed784772-7507-4f0c-b29e-8cf95929247f}"
VIEW_NAME = "Active Text Rows"
#: What the one view shows. Never a content column: the view is for somebody
#: finding out what kind of rows exist, not for reading them.
VIEW_COLUMNS = (
    ("ayonto_name", 300),
    ("ayonto_kind", 120),
    ("ayonto_recordtable", 160),
    ("ayonto_sourcefield", 160),
    ("createdon", 125),
)

INTRODUCED_VERSION = "1.0.0.0"

#: What the table says about itself, switch by switch. Both checkers state the
#: same list in their own words, and a test holds the three against each other.
TABLE_SWITCHES = {
    "IsActivity": "0",
    "IsConnectionsEnabled": "0",
    "IsDocumentManagementEnabled": "0",
    "AutoCreateAccessTeams": "0",
    "IsEnabledForExternalChannels": "0",
    "IsMSTeamsIntegrationEnabled": "0",
    "SyncToExternalSearchIndex": "0",
    "ChangeTrackingEnabled": "0",
    # Managed properties: nobody in the target environment switches these on.
    "CanModifyAuditSettings": "0",
    "CanEnableSyncToExternalSearchIndex": "0",
    "CanChangeTrackingBeEnabled": "0",
}

#: A name of the contract that becomes a path below the solution source. Letters,
#: digits and the underscore: no separator, no dot, nothing that leaves the folder.
SAFE_NAME = re.compile(r"^[A-Za-z0-9_]+$")
SAFE_FILE = re.compile(r"^[A-Za-z0-9_]+\.xml$")

#: The relationships Dataverse gives a user-owned table, as the legacy export
#: carries them. This table gets the same six under its own name.
OWNERSHIP_RELATIONSHIPS = (
    "business_unit_{table}",
    "lk_{table}_createdby",
    "lk_{table}_modifiedby",
    "owner_{table}",
    "team_{table}",
    "user_{table}",
)

# Reproduced verbatim from a real Microsoft solution export, because this
# repository's own export has no choice column to copy:
#   microsoft/Templates-for-Power-Platform
#   Solutions/mpa_EmployeeExperienceBase/src/Entities/mpa_EmployeeExperienceError/Entity.xml
#   attribute mpa_SourceType
#
# A choice that belongs to one column ("local") is written inside the attribute,
# under an option set named <table>_<column>. That is what this copies; a global
# choice would be a component of its own with a shape this repository has no
# export of. The export's two options are replaced by one emptied option, which
# is repeated once per value of the contract.
PICKLIST_TEMPLATE = """<attribute PhysicalName="PLACEHOLDER">
          <Type>picklist</Type>
          <Name>placeholder</Name>
          <LogicalName>placeholder</LogicalName>
          <RequiredLevel>none</RequiredLevel>
          <DisplayMask>ValidForAdvancedFind|ValidForForm|ValidForGrid</DisplayMask>
          <ImeMode>auto</ImeMode>
          <ValidForUpdateApi>1</ValidForUpdateApi>
          <ValidForReadApi>1</ValidForReadApi>
          <ValidForCreateApi>1</ValidForCreateApi>
          <IsCustomField>1</IsCustomField>
          <IsAuditEnabled>1</IsAuditEnabled>
          <IsSecured>0</IsSecured>
          <IntroducedVersion>1.0.0.18</IntroducedVersion>
          <IsCustomizable>1</IsCustomizable>
          <IsRenameable>1</IsRenameable>
          <CanModifySearchSettings>1</CanModifySearchSettings>
          <CanModifyRequirementLevelSettings>1</CanModifyRequirementLevelSettings>
          <CanModifyAdditionalSettings>1</CanModifyAdditionalSettings>
          <SourceType>0</SourceType>
          <IsGlobalFilterEnabled>0</IsGlobalFilterEnabled>
          <IsSortableEnabled>0</IsSortableEnabled>
          <CanModifyGlobalFilterSettings>1</CanModifyGlobalFilterSettings>
          <CanModifyIsSortableSettings>1</CanModifyIsSortableSettings>
          <IsDataSourceSecret>0</IsDataSourceSecret>
          <AutoNumberFormat></AutoNumberFormat>
          <IsSearchable>1</IsSearchable>
          <IsFilterable>0</IsFilterable>
          <IsRetrievable>1</IsRetrievable>
          <IsLocalizable>0</IsLocalizable>
          <AppDefaultValue>-1</AppDefaultValue>
          <optionset Name="placeholder">
            <OptionSetType>picklist</OptionSetType>
            <IntroducedVersion>1.0.0.18</IntroducedVersion>
            <IsCustomizable>1</IsCustomizable>
            <ExternalTypeName></ExternalTypeName>
            <displaynames>
              <displayname description="" languagecode="1033" />
            </displaynames>
            <Descriptions>
              <Description description="" languagecode="1033" />
            </Descriptions>
            <options>
              <option value="0" ExternalValue="">
                <labels>
                  <label description="" languagecode="1033" />
                </labels>
                <Descriptions>
                  <Description description="" languagecode="1033" />
                </Descriptions>
              </option>
            </options>
          </optionset>
          <displaynames>
            <displayname description="" languagecode="1033" />
          </displaynames>
          <Descriptions>
            <Description description="" languagecode="1033" />
          </Descriptions>
        </attribute>"""

# Reproduced verbatim from a real Microsoft solution export, because the only
# date columns in this repository's own export are system columns:
#   microsoft/Templates-for-Power-Platform
#   Solutions/mpa_GoalTracking/src/Entities/mpa_itpm_fiscalperiod/Entity.xml
#   attribute mpa_enddate
#
# Format `datetime` with Behavior 1 is "user local": the value is stored in UTC
# and shown in the reader's time zone. That is what an expiry is.
DATETIME_TEMPLATE = """<attribute PhysicalName="PLACEHOLDER">
          <Type>datetime</Type>
          <Name>placeholder</Name>
          <LogicalName>placeholder</LogicalName>
          <RequiredLevel>required</RequiredLevel>
          <DisplayMask>ValidForAdvancedFind|ValidForForm|ValidForGrid</DisplayMask>
          <ImeMode>auto</ImeMode>
          <ValidForUpdateApi>1</ValidForUpdateApi>
          <ValidForReadApi>1</ValidForReadApi>
          <ValidForCreateApi>1</ValidForCreateApi>
          <IsCustomField>1</IsCustomField>
          <IsAuditEnabled>1</IsAuditEnabled>
          <IsSecured>0</IsSecured>
          <IntroducedVersion>1.0</IntroducedVersion>
          <IsCustomizable>1</IsCustomizable>
          <IsRenameable>1</IsRenameable>
          <CanModifySearchSettings>1</CanModifySearchSettings>
          <CanModifyRequirementLevelSettings>1</CanModifyRequirementLevelSettings>
          <CanModifyAdditionalSettings>1</CanModifyAdditionalSettings>
          <SourceType>0</SourceType>
          <IsGlobalFilterEnabled>0</IsGlobalFilterEnabled>
          <IsSortableEnabled>0</IsSortableEnabled>
          <CanModifyGlobalFilterSettings>1</CanModifyGlobalFilterSettings>
          <CanModifyIsSortableSettings>1</CanModifyIsSortableSettings>
          <IsDataSourceSecret>0</IsDataSourceSecret>
          <AutoNumberFormat></AutoNumberFormat>
          <IsSearchable>0</IsSearchable>
          <IsFilterable>0</IsFilterable>
          <IsRetrievable>1</IsRetrievable>
          <IsLocalizable>0</IsLocalizable>
          <Format>datetime</Format>
          <CanChangeDateTimeBehavior>1</CanChangeDateTimeBehavior>
          <Behavior>1</Behavior>
          <displaynames>
            <displayname description="" languagecode="1033" />
          </displaynames>
          <Descriptions>
            <Description description="" languagecode="1033" />
          </Descriptions>
        </attribute>"""

# The shape of a security role, from a real Microsoft solution export:
#   microsoft/Templates-for-Power-Platform
#   Solutions/mpa_Kudos/src/Roles/Kudos - Employee.xml
#
# Three things are taken from it. A role is one file under src/Roles with this
# root element, and Customizations.xml keeps <Roles /> empty: the packer merges
# the files in. A privilege on a custom table is named prv<Verb><SchemaName>, in
# the table's schema-name casing (`prvAppendmpa_Badge` for the table `mpa_Badge`).
# And the access level is spelled Basic, Local, Deep or Global.
#
# `isinherited="1"` is the export's value. It is what the role designer calls
# "direct user (Basic) access level and team privileges".
ROLE_TEMPLATE = """<?xml version="1.0" encoding="utf-8"?>
<Role id={id} name={name} isinherited="1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <IsCustomizable>1</IsCustomizable>
  <RolePrivileges>
{privileges}
  </RolePrivileges>
</Role>
"""
ROLE_PRIVILEGE_TEMPLATE = '    <RolePrivilege name={name} level={level} />'


def read_xml(source: str, where: str) -> ET.Element:
    """Parses XML that declares no document type and no entity.

    The standard library parser fetches nothing from outside, but it expands
    entities a document declares for itself. Solution XML has no reason to carry
    a document type, so XML that declares one, or an entity, is not parsed.
    """
    lowered = source.lower()
    if "<!doctype" in lowered or "<!entity" in lowered:
        raise SystemExit(f"{where} declares a DOCTYPE or an entity; refusing to parse it")
    try:
        return ET.fromstring(source)
    except ET.ParseError as error:
        raise SystemExit(f"{where} is not well-formed XML: {error}") from None


def ledger_templates():
    """The shapes the event ledger's generator already carries, read from it."""
    spec = importlib.util.spec_from_file_location("generate_mentionevent_entity", LEDGER_GENERATOR)
    if spec is None or spec.loader is None:
        raise SystemExit(f"{LEDGER_GENERATOR.name} is missing; this script takes three export shapes from it")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.BIT_TEMPLATE, module.INT_TEMPLATE, module.ENTITY_KEY_TEMPLATE


def text(parent: ET.Element, tag: str, value: str) -> None:
    node = parent.find(tag)
    if node is None:
        raise SystemExit(f"the export this is derived from has no <{tag}> to set")
    node.text = value


def rename(attribute: ET.Element, physical: str) -> None:
    attribute.set("PhysicalName", physical)
    text(attribute, "Name", physical.lower())
    text(attribute, "LogicalName", physical.lower())


def set_own_labels(node: ET.Element, display: str, description: str) -> None:
    """Sets the labels that are direct children of `node`, and no others.

    An attribute with a choice carries three sets of labels: its own, the option
    set's and one per option. Each is set where it belongs rather than by a
    search that would hand every option the column's description.
    """
    for label in node.findall("./displaynames/displayname"):
        label.set("description", display)
    for label in node.findall("./Descriptions/Description"):
        label.set("description", description)


def required_level(column: dict) -> str:
    return "required" if column["required"] else "none"


def finish(attribute: ET.Element, column: dict) -> ET.Element:
    """What every custom column of this table has in common."""
    rename(attribute, column["schemaName"])
    text(attribute, "RequiredLevel", required_level(column))
    text(attribute, "IsAuditEnabled", "0")
    for node in attribute.iter("IntroducedVersion"):
        node.text = INTRODUCED_VERSION
    set_own_labels(attribute, column["displayName"], column["description"])
    return attribute


def build_string(template: ET.Element, column: dict, primary_name: str) -> ET.Element:
    new = copy.deepcopy(template)
    text(new, "MaxLength", str(column["maxLength"]))
    # The legacy export carries Length as twice MaxLength for every string
    # column it has; memo columns carry no Length element at all.
    if new.find("Length") is not None:
        text(new, "Length", str(column["maxLength"] * 2))
    is_primary_name = column["logicalName"] == primary_name
    mask = "ValidForAdvancedFind|ValidForForm|ValidForGrid"
    if is_primary_name:
        # How the export marks the primary name column. There is no separate
        # element for it.
        mask = "PrimaryName|" + mask + "|RequiredForForm"
    text(new, "DisplayMask", mask)
    # The other two things the export's primary name differs in from every other
    # string column it has. The template is one of the others, so both are set.
    text(new, "IsSearchable", "1" if is_primary_name else "0")
    text(new, "IsRetrievable", "1" if is_primary_name else "0")
    return finish(new, column)


def build_whole_number(template: str, column: dict) -> ET.Element:
    new = read_xml(template, "the whole-number template")
    text(new, "MinValue", str(column["minValue"]))
    text(new, "MaxValue", str(column["maxValue"]))
    return finish(new, column)


def build_two_options(template: str, column: dict, table_logical: str) -> ET.Element:
    new = read_xml(template, "the two-option template")
    text(new, "AppDefaultValue", "1" if column.get("default") else "0")
    option_set = new.find("optionset")
    if option_set is None:
        raise SystemExit("the two-option export shape has no optionset")
    option_set.set("Name", f"{table_logical}_{column['logicalName']}")
    set_own_labels(option_set, column["displayName"], column["description"])
    return finish(new, column)


def build_choice(column: dict, options: list[dict], table_logical: str) -> ET.Element:
    new = read_xml(PICKLIST_TEMPLATE, "the choice template")
    text(new, "IsSearchable", "0")
    option_set = new.find("optionset")
    container = option_set.find("options")
    pattern = container.find("option")
    container.remove(pattern)
    for option in options:
        node = copy.deepcopy(pattern)
        node.set("value", str(option["value"]))
        for label in node.findall("./labels/label"):
            label.set("description", option["label"])
        for label in node.findall("./Descriptions/Description"):
            label.set("description", option["description"])
        container.append(node)
    option_set.set("Name", f"{table_logical}_{column['logicalName']}")
    set_own_labels(option_set, column["displayName"], column["description"])
    return finish(new, column)


def build_date_time(column: dict) -> ET.Element:
    new = read_xml(DATETIME_TEMPLATE, "the date-and-time template")
    # The export lets an administrator change how the column behaves. The
    # contract counts time in UTC, and an expiry has to stay a point in time.
    text(new, "CanChangeDateTimeBehavior", "0")
    return finish(new, column)


def build_entity_key(template: str, key: dict) -> ET.Element:
    if len(key["columns"]) != 1:
        raise SystemExit("the alternate-key export shape this copies covers one column")

    # The template is text, and one of its placeholders sits in an attribute. A
    # display name with an ampersand or a quote in it is a display name, not
    # markup, so every value is escaped for both places before it goes in.
    def literal(value: str) -> str:
        return escape(value, {'"': "&quot;"})

    filled = (
        template.replace("KEYSCHEMA", literal(key["schemaName"]))
        .replace("keylogical", literal(key["logicalName"]))
        .replace("KEYCOLUMN", literal(key["columns"][0]))
        .replace("KEYDISPLAY", literal(key["displayName"]))
    )
    return read_xml(filled, "the alternate-key template")


def write_entity(contract: dict) -> tuple[Path, int, int]:
    table = contract["table"]
    schema, logical = table["schemaName"], table["logicalName"]
    if table["ownership"] != "UserOwned":
        raise SystemExit("this derivation copies a user-owned export and can produce nothing else")
    bit_template, int_template, key_template = ledger_templates()

    root = read_xml(LEGACY.read_text(encoding="utf-8-sig"), LEGACY.name)
    tree = ET.ElementTree(root)
    text(root, "Name", schema)
    # The export repeats the table's display name on this element.
    name = root.find("Name")
    for label in ("LocalizedName", "OriginalName"):
        if name.get(label) is None:
            raise SystemExit(f"the legacy export's <Name> has no {label} to set")
        name.set(label, table["displayName"])

    entity = root.find("./EntityInfo/entity")
    if entity is None:
        raise SystemExit("the legacy export has no EntityInfo/entity")
    entity.set("Name", schema)

    legacy_display = entity.find("LocalizedNames").find("LocalizedName").get("description", "")
    for node in entity.find("LocalizedNames").iter("LocalizedName"):
        node.set("description", table["displayName"])
    for node in entity.find("LocalizedCollectionNames").iter("LocalizedCollectionName"):
        node.set("description", table["displayCollectionName"])
    for node in entity.find("Descriptions").iter("Description"):
        node.set("description", table["description"])

    text(entity, "EntitySetName", table["entitySetName"])
    # Copied, not chosen: the export is user-owned and so is this table. That is
    # what lets a user-level privilege mean "my own rows".
    if entity.findtext("OwnershipTypeMask") != table["ownership"]:
        raise SystemExit("the legacy export is no longer user-owned; this derivation relies on it")
    if table["auditEnabled"]:
        raise SystemExit("the contract asks for an audited table; this derivation switches auditing off throughout")
    # The table, and the two switches that would log every read of a row.
    for switch in ("IsAuditEnabled", "IsRetrieveAuditEnabled", "IsRetrieveMultipleAuditEnabled"):
        text(entity, switch, "0")
    # Written, not inherited: what the legacy export says about itself is not
    # what decides this table.
    for switch, value in TABLE_SWITCHES.items():
        text(entity, switch, value)

    attributes = entity.find("attributes")
    templates: dict[str, ET.Element] = {}
    primary_key: ET.Element | None = None
    system: list[ET.Element] = []

    for attribute in list(attributes):
        kind = attribute.findtext("Type") or ""
        attributes.remove(attribute)
        if kind == "primarykey":
            primary_key = attribute
        elif attribute.findtext("IsCustomField") == "1":
            templates.setdefault(kind, attribute)
        else:
            # Ownership included: OwnerId, OwningBusinessUnit, OwningTeam and
            # OwningUser stay exactly as the export has them.
            system.append(attribute)

    if primary_key is None:
        raise SystemExit("the legacy export has no primary key to derive this one from")
    for needed in ("nvarchar", "ntext"):
        if needed not in templates:
            raise SystemExit(f"the legacy export has no {needed} column to use as a template")

    choices = contract["choices"]
    for column in contract["columns"]:
        kind = column["type"]
        if kind == "primarykey":
            rename(primary_key, column["schemaName"])
            set_own_labels(primary_key, column["displayName"], column["description"])
            continue
        if kind in ("nvarchar", "ntext"):
            new = build_string(templates[kind], column, table["primaryNameAttribute"])
        elif kind == "int":
            new = build_whole_number(int_template, column)
        elif kind == "bit":
            new = build_two_options(bit_template, column, logical)
        elif kind == "picklist":
            new = build_choice(column, choices[column["choice"]], logical)
        elif kind == "datetime":
            new = build_date_time(column)
        else:
            raise SystemExit(f"unknown column type {kind!r}")
        attributes.append(new)

    attributes.append(primary_key)
    for attribute in system:
        # Dataverse words the descriptions of the state and status columns after
        # the table's display name ("Status of the Mention"). They are reworded
        # here the same way, so that nothing in this table speaks of another one.
        if legacy_display:
            for node in attribute.iter("Description"):
                worded = node.get("description", "")
                if worded.endswith(f" of the {legacy_display}"):
                    node.set("description", worded[: -len(legacy_display)] + table["displayName"])
        attributes.append(attribute)

    # Every column, not only the contract's. The export audits the owner, the
    # state and four more system columns; with the table's auditing off that
    # logs nothing, and it is not left to stay that way by luck.
    for attribute in attributes:
        text(attribute, "IsAuditEnabled", "0")

    # Between </attributes> and <EntitySetName>, which is where the export the key
    # shape is copied from puts it.
    known = {attribute.findtext("LogicalName") for attribute in attributes}
    position = list(entity).index(attributes) + 1
    keys = ET.Element("EntityKeys")
    for key in contract["keys"]:
        for name in key["columns"]:
            if name not in known:
                raise SystemExit(f"the alternate key {key['logicalName']} names {name}, which the table has no column for")
        built = build_entity_key(key_template, key)
        for node in built.iter("IntroducedVersion"):
            node.text = INTRODUCED_VERSION
        keys.extend(list(built))
    entity.insert(position, keys)

    # The option sets the legacy state and status columns carry are named after
    # the table they belong to. The trailing underscore keeps this from touching
    # the option sets just built, whose names already begin with the new name.
    for node in entity.iter("optionset"):
        name = node.get("Name", "")
        if name.startswith(LEGACY_LOGICAL + "_"):
            node.set("Name", name.replace(LEGACY_LOGICAL, logical, 1))

    view = root.find("./SavedQueries/savedqueries/savedquery")
    if view is None:
        raise SystemExit("the legacy export has no saved query to use as a template")
    text(view, "savedqueryid", VIEW_ID)
    for node in view.find("LocalizedNames").iter("LocalizedName"):
        node.set("description", VIEW_NAME)

    grid = view.find("./layoutxml/grid")
    grid.set("jump", table["primaryNameAttribute"])
    row = grid.find("row")
    row.set("id", table["primaryIdAttribute"])
    for cell in list(row):
        row.remove(cell)
    fetch_entity = view.find("./fetchxml/fetch/entity")
    fetch_entity.set("name", logical)
    for node in list(fetch_entity):
        if node.tag == "attribute":
            fetch_entity.remove(node)
    shown = [(table["primaryIdAttribute"], None)] + list(VIEW_COLUMNS)
    for index, (name, width) in enumerate(shown):
        if name not in known and name != "createdon":
            raise SystemExit(f"the view shows {name}, which the table has no column for")
        fetch_entity.insert(index, ET.Element("attribute", {"name": name}))
        if width is not None:
            ET.SubElement(row, "cell", {"name": name, "width": str(width)})

    target = SOURCE / "Entities" / schema / "Entity.xml"
    target.parent.mkdir(parents=True, exist_ok=True)
    ET.indent(tree, space="  ")
    tree.write(target, encoding="utf-8", xml_declaration=True)

    # ElementTree writes its own declaration and drops the namespace declaration
    # on the root because nothing uses it. A real export has both, so they are
    # taken verbatim from the export this file is derived from.
    legacy_header = LEGACY.read_text(encoding="utf-8").split("\n", 2)[:2]
    written = target.read_text(encoding="utf-8").split("\n", 2)
    if not written[1].startswith("<Entity"):
        raise SystemExit("the generated file does not open with <Entity>")
    body = written[2].rstrip("\n")
    target.write_text("\n".join(legacy_header + [body]) + "\n", encoding="utf-8")

    custom = sum(1 for attribute in attributes if attribute.findtext("IsCustomField") == "1")
    return target, custom, len(attributes)


RELATIONSHIP = re.compile(r'  <EntityRelationship Name="([^"]*)">.*?</EntityRelationship>\n', re.S)


def write_relationships(contract: dict) -> list[str]:
    """Adds this table's ownership relationships, derived from the legacy table's.

    The file is rewritten as text rather than through a parser, so that every
    relationship that is not this table's stays byte for byte what it was.
    """
    schema, logical = contract["table"]["schemaName"], contract["table"]["logicalName"]
    source = RELATIONSHIPS.read_text(encoding="utf-8")
    blocks = [(match.group(1), match.group(0)) for match in RELATIONSHIP.finditer(source)]
    if not blocks:
        raise SystemExit("Relationships.xml holds no relationship in the layout this script reads")
    first = RELATIONSHIP.search(source).start()
    last = [match.end() for match in RELATIONSHIP.finditer(source)][-1]
    head, tail = source[:first], source[last:]
    if "".join(block for _, block in blocks) != source[first:last]:
        raise SystemExit("Relationships.xml holds something between its relationships; refusing to rewrite it")

    by_name = dict(blocks)
    ours = [pattern.format(table=logical) for pattern in OWNERSHIP_RELATIONSHIPS]
    derived = []
    for pattern in OWNERSHIP_RELATIONSHIPS:
        legacy_name = pattern.format(table=LEGACY_LOGICAL)
        if legacy_name not in by_name:
            raise SystemExit(f"the legacy relationship {legacy_name} is missing; there is nothing to derive from")
        block = by_name[legacy_name].replace(LEGACY_LOGICAL, logical).replace(LEGACY_SCHEMA, schema)
        derived.append(block)

    kept = [block for name, block in blocks if name not in ours]
    RELATIONSHIPS.write_text(head + "".join(kept + derived) + tail, encoding="utf-8")
    return ours


def write_roles(contract: dict) -> list[Path]:
    schema = contract["table"]["schemaName"]
    written = []
    ROLES.mkdir(parents=True, exist_ok=True)
    for role in contract["roles"]:
        privileges = sorted(
            (f"prv{grant['privilege']}{schema}", grant["depth"]) for grant in role["privileges"]
        )
        body = ROLE_TEMPLATE.format(
            id=quoteattr("{" + role["id"] + "}"),
            name=quoteattr(role["name"]),
            privileges="\n".join(
                ROLE_PRIVILEGE_TEMPLATE.format(name=quoteattr(name), level=quoteattr(level))
                for name, level in privileges
            ),
        )
        target = ROLES / role["file"]
        target.write_text(body, encoding="utf-8")
        written.append(target)
    return written


def check_paths(contract: dict) -> None:
    """Refuses a contract whose names would write outside the folders named above.

    The table's schema name becomes a folder and a role's `file` a file name.
    Both come from a JSON file, and `../Entities/ayonto_Mention/Entity.xml` is a
    string like any other.
    """
    schema = contract["table"]["schemaName"]
    if not isinstance(schema, str) or not SAFE_NAME.match(schema):
        raise SystemExit(f"the table's schemaName {schema!r} is no name this script writes a folder for")
    for role in contract["roles"]:
        file = role["file"]
        if not isinstance(file, str) or not SAFE_FILE.match(file):
            raise SystemExit(
                f"the role file {file!r} is no file name this script writes: letters, digits and "
                "the underscore, ending in .xml"
            )


def main() -> int:
    try:
        return generate()
    except KeyError as error:
        # A contract that lacks something this derivation reads: say which entry,
        # not where in this script it was missed.
        raise SystemExit(
            f"the data contract {CONTRACT.name} has no entry {error} where this derivation reads "
            "one — a missing key, or a choice that no entry of `choices` defines"
        ) from None


def generate() -> int:
    try:
        contract = json.loads(CONTRACT.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise SystemExit(f"the data contract {CONTRACT.name} cannot be read: {error}") from None
    if not isinstance(contract, dict):
        raise SystemExit(f"the data contract {CONTRACT.name} is not a JSON object")
    check_paths(contract)
    logical = contract["table"]["logicalName"]

    target, custom, total = write_entity(contract)
    print(f"wrote {target.relative_to(ROOT)}")
    print(f"  {logical}: {contract['table']['ownership']}, {custom} custom column(s), {total} total")
    for key in contract["keys"]:
        print(f"  alternate key {key['logicalName']} on {', '.join(key['columns'])}")

    relationships = write_relationships(contract)
    print(f"wrote {RELATIONSHIPS.relative_to(ROOT)}")
    print(f"  {len(relationships)} ownership relationship(s) for {logical}")

    for role in write_roles(contract):
        print(f"wrote {role.relative_to(ROOT)}")
    return 0


def command_line(text: object) -> str:
    """One line that is a command to the runner of a workflow.

    A line break would start a line of its own. The runner also turns `%0A` in
    the text of a command back into one, so a percent sign is written `%25`.
    """
    return " ".join(str(text).split()).replace("%", "%25")


def unforeseen(error: BaseException) -> str:
    """One line for whatever nothing above expected.

    A stack trace in the log of a build is read as noise, and the line that
    matters is somewhere in it. So the kind of exception, what it said and where
    it was raised go into one line, and the run fails as it would have anyway.
    """
    frames = traceback.extract_tb(error.__traceback__)
    where = f"{Path(frames[-1].filename).name}:{frames[-1].lineno}" if frames else "an unknown place"
    return command_line(
        f"::error::generate-text-entity: stopped on something it did not foresee, {type(error).__name__}: {error} "
        f"(raised at {where}). Whatever it had written by then is not to be trusted. That is a defect of this script"
    )


def run() -> int:
    """`main`, with everything that stops it said in one line and exit 1.

    What this script refuses on purpose it raises as `SystemExit` with a
    sentence; a file it cannot read and anything nobody foresaw arrive as other
    exceptions. A workflow shows all of them the same way: one `::error::` line.
    """
    try:
        return main()
    except SystemExit as stop:
        if not isinstance(stop.code, str):
            raise
        print(command_line(f"::error::generate-text-entity: {stop.code}"), file=sys.stderr)
    except (OSError, UnicodeDecodeError) as error:
        print(command_line(f"::error::generate-text-entity: a file it reads or writes cannot be used: {error}"), file=sys.stderr)
    except Exception as error:  # noqa: BLE001 - nothing gets past as a stack trace
        print(unforeseen(error), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(run())
