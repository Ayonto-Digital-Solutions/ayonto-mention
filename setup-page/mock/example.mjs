/** An invented environment, complete and correct. Tests break what they are about. */
import { contract, MODE } from "./contract.mjs";
import { SYSTEM } from "./dataverse.mjs";

/** The day every test plays on. */
export const TODAY = "2026-12-24T09:00:00Z";

/** An id that says what it stands for: kind and number. @param {number} kind @param {number} number */
export const id = (kind, number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const CONTROL = "ayonto_Ayonto.AyontoMentionControl";
export const FORM = { main: id(5, 1), compact: id(5, 2), sales: id(5, 3) };
export const TEAM = { a: id(3, 1), b: id(3, 2), everybody: id(3, 3), access: id(3, 4) };
export const TEMPLATE = { minutes: id(4, 1), note: id(4, 2) };
export const UNIT = { root: id(2, 1), north: id(2, 2) };
export const QUEUE = { support: id(10, 1), sales: id(10, 2), nowhere: id(10, 99) };

/** A queue. Its mailbox has the same number. */
export const queue = (queueid, name, emailaddress, more = {}) => ({ queueid, name, emailaddress, statecode: 0, _defaultmailbox_value: queueid.replace(/^00000010/, "00000012"), ...more });

/** A mailbox that can send. */
export const mailbox = (number, more = {}) => ({
  mailboxid: id(12, number),
  statecode: 0,
  emailrouteraccessapproval: 1,
  outgoingemaildeliverymethod: 2,
  outgoingemailstatus: 1,
  enabledforoutgoingemail: true,
  testmailboxaccesscompletedon: "2026-12-21T09:00:00Z",
  ...more,
});
/** A relationship to a child table. `Reparent` does the same as `Share`, unless the test says something else. */
export const relationship = (ReferencingEntity, Share, Reparent = Share) => ({
  SchemaName: `account_${ReferencingEntity}`,
  ReferencingEntity,
  CascadeConfiguration: { Archive: "NoCascade", Assign: "Cascade", Delete: "Restrict", Merge: "Cascade", Reparent, RollupView: "NoCascade", Share, Unshare: Share },
});
const AUDIT = ["createdby", "createdon", "modifiedby", "modifiedon"];

export const right = (primaryId, table) => [
  `<recordId type="SingleLine.Text">${primaryId}</recordId>`,
  `<recordTable static="true" type="SingleLine.Text">${table}</recordTable>`,
];

/** What people do most often: both settings bound to the first text column at hand. */
export const wrong = (column = "name") => [
  `<recordId type="SingleLine.Text">${column}</recordId>`,
  `<recordTable type="SingleLine.Text">${column}</recordTable>`,
];

/**
 * The XML of a form, with what makes it hard to change without harm: comments, both kinds of quotes,
 * entities, line breaks and another control beside this one.
 * @param {{column?: string, factors?: Record<number, string[]>, bound?: boolean}} [options] the two settings by form factor
 */
export function formXml({ column = "description", factors = { 0: right("accountid", "account") }, bound = true } = {}) {
  const uniqueId = "{7A3C1E52-0B6D-4F7E-9C11-2D5A8E4B9F01}";
  const controls = Object.entries(factors)
    .map(
      ([factor, settings]) => `
      <customControl formFactor="${factor}" name="${CONTROL}">
        <parameters>
          ${bound ? `<field>${column}</field>` : ""}
          ${settings.join("\n          ")}
          <minRows static="true" type="Whole.None">5</minRows>
        </parameters>
      </customControl>`,
    )
    .join("");
  return `<form shownavigationbar="true" showImage='true'><!-- <customControl name="${CONTROL}"> in a comment -->
  <tabs><tab name="general" id="{1f0c2f0a-0000-4000-8000-000000000001}"><labels><label description="A &amp; B &gt; C" languagecode="1031" /></labels>
    <columns><column width="100%"><sections><section name="s1" columns="1"><rows>
      <row><cell id="{1f0c2f0a-0000-4000-8000-000000000002}"><control id="name" classid="{4273EDBD-AC1D-40d3-9FB2-095C621B552D}" datafieldname="name" /></cell></row>
      <row><cell id="{1f0c2f0a-0000-4000-8000-000000000003}"><control id="${column}" classid="{E0DECE4B-6FC8-4a8f-A065-082708572369}" datafieldname="${column}" uniqueid="${uniqueId}" /></cell></row>
    </rows></section></sections></column></columns>
  </tab></tabs>
  <controlDescriptions>
    <controlDescription forControl="${uniqueId.toLowerCase()}">
      <customControl id="{E0DECE4B-6FC8-4a8f-A065-082708572369}"><parameters><datafieldname>${column}</datafieldname></parameters></customControl>${controls}
    </controlDescription>
    <controlDescription forControl="{0b0c2f0a-0000-4000-8000-000000000009}">
      <customControl formFactor="2" name="other_Other.Control"><parameters><recordId type="SingleLine.Text">name</recordId></parameters></customControl>
    </controlDescription>
  </controlDescriptions>
</form>`;
}

export const form = (formid, name, xml, more = {}) => ({ formid, name, type: 2, objecttypecode: "account", published: xml, draft: xml, layers: ["Active"], ...more });

/** Every right that counts here, in the whole environment. */
export const ADMIN = Object.fromEntries(
  ["prvCreateayonto_Text", "prvReadayonto_Text", "prvWriteayonto_Text", "prvDeleteayonto_Text", "prvWriteSystemForm", "prvAssignRole"].map((name) => [name, "Global"]),
);

/** Only the role „Ayonto Text – Verwaltung“. */
export const MANAGER = Object.fromEntries(["prvCreateayonto_Text", "prvReadayonto_Text", "prvWriteayonto_Text", "prvDeleteayonto_Text"].map((name) => [name, "Basic"]));

/** Only the role „Ayonto Text – Benutzer“. */
export const USER = Object.fromEntries(["prvCreateayonto_Text", "prvReadayonto_Text", "prvDeleteayonto_Text"].map((name) => [name, "Basic"]));

export function environment(more = {}) {
  const [user, admin] = contract.roles;
  const copy = (role, unit, parent) => ({
    roleid: parent ? id(role === user ? 41 : 42, 1) : role.id,
    name: role.name,
    isinherited: 1,
    _parentrootroleid_value: role.id,
    _businessunitid_value: unit,
    teams: [],
    users: [],
  });
  const roles = [copy(user, UNIT.root), copy(admin, UNIT.root), copy(user, UNIT.north, true), copy(admin, UNIT.north, true)];
  roles[0].teams = [TEAM.a];
  roles[0].users = [id(1, 7)];
  roles[2].teams = [TEAM.b];
  roles[3].teams = [TEAM.b];
  return {
    name: "Contoso DEV",
    type: "CustomerTest",
    organizationId: id(9, 1),
    now: TODAY,
    me: { id: id(1, 1), privileges: { ...ADMIN } },
    denied: [],
    newerSettings: [],
    cleanup: { lastRunOn: "2026-12-24T03:00:00Z", due: false },
    solutions: [
      { solutionid: id(8, 1), uniquename: "AyontoMention", version: "2.1.0.0", ismanaged: true },
      { solutionid: id(8, 2), uniquename: "Default", version: "1.0", ismanaged: false },
    ],
    steps: contract.steps.filter(({ packaged }) => packaged !== false).map(({ name, stage, mode }) => ({ name, stage, mode: MODE[mode], statecode: 0 })),
    keyStatus: "Active",
    units: [
      { businessunitid: UNIT.root, name: "Contoso" },
      { businessunitid: UNIT.north, name: "Contoso Nord" },
    ],
    roles,
    teams: [
      { teamid: TEAM.a, name: "Team A", teamtype: 0, isdefault: false, _businessunitid_value: UNIT.root, members: 24 },
      { teamid: TEAM.b, name: "Team B", teamtype: 2, isdefault: false, _businessunitid_value: UNIT.north, members: 3 },
      { teamid: TEAM.everybody, name: "Contoso", teamtype: 0, isdefault: true, _businessunitid_value: UNIT.root, members: 310 },
      { teamid: TEAM.access, name: "Zugriffsteam", teamtype: 1, isdefault: false, _businessunitid_value: UNIT.root, members: 2 },
    ],
    users: [{ systemuserid: id(1, 7), fullname: "Person C", isdisabled: false, _businessunitid_value: UNIT.root }],
    tables: [
      {
        LogicalName: "account",
        label: "Firma",
        primaryId: "accountid",
        relationships: [relationship("contact", "Cascade"), relationship("example_visit", "NoCascade", "Cascade"), relationship("example_order", "NoCascade")],
        others: ["accountid", ...AUDIT],
        columns: [
          { LogicalName: "description", label: "Beschreibung", kind: "Memo", Format: "TextArea" },
          { LogicalName: "name", label: "Firmenname", kind: "String" },
          { LogicalName: "example_rich", label: "Rich-Text-Spalte (Beispiel)", kind: "Memo", Format: "RichText" },
          { LogicalName: "example_secured", label: "Geschützte Spalte (Beispiel)", kind: "Memo", IsSecured: true },
          { LogicalName: "primarycontactidname", label: null, kind: "String", AttributeOf: "primarycontactid" },
          { LogicalName: "example_hidden", label: "Nicht lesbar", kind: "String", IsValidForRead: false },
        ],
      },
      {
        LogicalName: "contact",
        label: "Kontakt",
        primaryId: "contactid",
        relationships: [relationship("example_order", "NoCascade")],
        others: ["contactid", ...AUDIT],
        columns: [{ LogicalName: "description", label: "Beschreibung", kind: "Memo", Format: "TextArea" }],
      },
      { LogicalName: "example_virtual", label: "Virtuelle Tabelle", primaryId: "example_virtualid", TableType: "Virtual", DataProviderId: id(7, 1), others: AUDIT, columns: [{ LogicalName: "example_name", label: "Name", kind: "String" }] },
      { LogicalName: "accountleads", label: null, primaryId: "accountleadid", IsIntersect: true, others: [], columns: [] },
      { LogicalName: "ayonto_text", label: "Ayonto Text Row", primaryId: "ayonto_textid", others: AUDIT, columns: [] },
    ],
    queues: [
      queue(QUEUE.support, "Support", "support@example.com"),
      queue(QUEUE.sales, "Vertrieb", "sales@example.com"),
      queue(id(10, 3), "Ohne Adresse", null),
      queue(id(10, 4), "Alt", "old@example.com", { statecode: 1 }),
    ],
    mailboxes: [1, 2, 3, 4].map((number) => mailbox(number)),
    forms: [form(FORM.main, "Firma", formXml())],
    rows: [],
    ...more,
  };
}

export { SYSTEM };
