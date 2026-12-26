/**
 * A stand-in for the Web API of one environment, as strict as Dataverse where the page could be wrong
 * without noticing: a path, a column or a query option it does not know is an error and never an empty
 * answer, values are checked against the limits of the data contract, and errors have the shape and
 * the codes of Dataverse.
 *
 * It holds the plug-in too, as far as the page asks it: `settings.read`, `settings.save`, `cleanup.run`
 * and `shares.revoke` (data contract, sections 6 and 8.1).
 */
import { contract, MODE } from "./contract.mjs";

export const SYSTEM = "00000000-0000-4000-8000-000000000001";
export const STEP_PREFIX = "Ayonto Mention: ";

const limit = (name) => contract.limits.find((entry) => entry.name === name).value;
const choice = (column, name) => contract.choices[column].find((entry) => entry.name === name).value;
const KIND = { settings: choice("ayonto_kind", "settings"), fieldstate: choice("ayonto_kind", "fieldstate"), request: choice("ayonto_kind", "request"), mention: choice("ayonto_kind", "mention") };
const CHANNEL = Object.fromEntries(contract.choices.ayonto_channelstatus.map(({ name, value }) => [name, value]));
const SHARE = Object.fromEntries(contract.choices.ayonto_sharestatus.map(({ name, value }) => [name, value]));
const HOUR = 3600000;
const STATUS = { done: choice("ayonto_requeststatus", "done"), rejected: choice("ayonto_requeststatus", "rejected") };
const GUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** What a query may name. Anything else is refused, as Dataverse does. */
const COLUMNS = {
  solutions: ["solutionid", "uniquename", "version", "ismanaged"],
  sdkmessageprocessingsteps: ["sdkmessageprocessingstepid", "name", "stage", "mode", "statecode"],
  roles: ["roleid", "name", "isinherited", "_parentrootroleid_value", "_businessunitid_value"],
  businessunits: ["businessunitid", "name"],
  teams: ["teamid", "name", "teamtype", "isdefault", "_businessunitid_value"],
  systemusers: ["systemuserid", "fullname", "isdisabled", "_businessunitid_value"],
  organizations: ["organizationid", "systemuserid"],
  systemforms: ["formid", "name", "type", "objecttypecode", "formxml", "iscustomizable"],
  msdyn_componentlayers: ["msdyn_componentid", "msdyn_solutioncomponentname", "msdyn_solutionname"],
  queues: ["queueid", "name", "emailaddress", "statecode", "_defaultmailbox_value"],
  mailboxes: ["mailboxid", "statecode", "emailrouteraccessapproval", "outgoingemaildeliverymethod", "outgoingemailstatus", "enabledforoutgoingemail", "testmailboxaccesscompletedon"],
  ayonto_texts: [...contract.columns.map(({ logicalName }) => logicalName), "createdon", "_ownerid_value", "_createdby_value"],
};

const METADATA = {
  table: ["LogicalName", "DisplayName", "IsIntersect", "IsPrivate", "TableType", "DataProviderId", "PrimaryIdAttribute"],
  attribute: ["LogicalName", "DisplayName", "AttributeOf", "IsValidForRead", "IsSecured"],
  text: ["LogicalName", "DisplayName", "AttributeOf", "IsValidForRead", "IsSecured", "Format", "FormatName"],
  key: ["LogicalName", "EntityKeyIndexStatus"],
  relationship: ["SchemaName", "ReferencedEntity", "ReferencingEntity", "CascadeConfiguration"],
};

class Refusal extends Error {
  constructor(status, message, code = "0x80040216") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const badRequest = (message) => new Refusal(400, message, "0x80060888");
const guard = (code, detail = "") => new Refusal(400, `AYONTO_TEXT|${code}|${detail}`, "0x80040265");

export class Dataverse {
  constructor(environment) {
    /** Everything the environment has. Tests change it freely. */
    Object.assign(this, environment);
    /** What the environment calls Microsoft's table for images; null where it has none. */
    this.richTextFiles = "Rich-Text-Anhang";
    this.rows = new Map((environment.rows ?? []).map((row) => [row.ayonto_textid, row]));
    /** Every call as it came in: `POST ayonto_texts`. */
    this.calls = [];
    /** Calls the page should never have made: unknown paths, columns or options. */
    this.mistakes = [];
    /** What a test does to a call: `(call) => "refuse" | "lose" | {status, message, code} | undefined`. */
    this.hooks = [];
    this.pageSize = 5000;
    /** How many rows an expanded list brings along; the rest is behind its own `@odata.nextLink`. */
    this.expandSize = 5000;
    /** The clean-up: whether a run is open, how many calls it still takes, and when the last call worked. */
    this.cleaning = { open: false, calls: 1, left: 0, lastCallOn: null };
    /** Mentions whose e-mail the platform has sent, so the next look at it confirms it. */
    this.sentMails = new Set();
    /** What a test makes of the result of a request: `(kind, result) => result`. */
    this.answer = (_kind, result) => result;
  }

  /**
   * Does something to the next calls that match.
   * `refuse`: the call never arrives. `lose`: it is carried out, and the answer gets lost.
   * An object is an error Dataverse answers with. A function runs before the call is carried out.
   */
  next(pattern, effect, times = 1) {
    this.hooks.push({ pattern, effect, times });
  }

  /** Whatever was planned with `next` does not happen any more: Dataverse answers again. */
  recover() {
    this.hooks = [];
  }

  /** @returns {{lost: true} | {status: number, body: unknown}} */
  handle(method, address, headers, text) {
    const url = new URL(address);
    const path = decodeURIComponent(url.pathname.slice("/api/data/v9.2/".length));
    const body = text ? JSON.parse(text) : undefined;
    const call = { method, path, query: decodeURIComponent(url.search), name: `${method} ${path}`, headers, body };
    this.calls.push(call);
    const hook = this.hooks.find(({ pattern, times }) => times > 0 && pattern.test(call.name));
    if (hook) {
      hook.times -= 1;
      if (hook.effect === "refuse") {
        return { lost: true };
      }
      if (typeof hook.effect === "object") {
        return failure(new Refusal(hook.effect.status, hook.effect.message ?? "", hook.effect.code));
      }
      if (typeof hook.effect === "function") {
        hook.effect(call);
      }
    }
    let answer;
    try {
      answer = this.route(call, url);
    } catch (error) {
      if (!(error instanceof Refusal)) {
        throw error;
      }
      if (error.code === "0x80060888") {
        this.mistakes.push(`${call.name}${call.query}: ${error.message}`);
      }
      answer = failure(error);
    }
    return hook?.effect === "lose" ? { lost: true } : answer;
  }

  route(call, url) {
    const { method, path, body } = call;
    const options = optionsOf(url);
    let match;
    if (method === "GET") {
      if (path === "WhoAmI") {
        return ok({ BusinessUnitId: this.units[0].businessunitid, UserId: this.me.id, OrganizationId: this.organizationId });
      }
      if (path === "RetrieveCurrentOrganization(AccessType=Microsoft.Dynamics.CRM.EndpointAccessType'Default')") {
        return ok({ Detail: { OrganizationId: this.organizationId, FriendlyName: this.name, OrganizationType: this.type, UrlName: "contoso-dev" } });
      }
      if ((match = new RegExp(`^systemusers\\((${GUID})\\)/Microsoft\\.Dynamics\\.CRM\\.RetrieveUserPrivilegeByPrivilegeName\\(PrivilegeName=@name\\)$`).exec(path))) {
        const name = /^'(\w+)'$/.exec(options["@name"] ?? "")?.[1];
        if (match[1] !== this.me.id || !name) {
          throw badRequest("The privilege name is missing.");
        }
        const depth = this.me.privileges[name];
        return ok({ RolePrivileges: depth ? [{ Depth: depth, PrivilegeId: this.organizationId, BusinessUnitId: this.units[0].businessunitid, PrivilegeName: name }] : [] });
      }
      if (path.startsWith("EntityDefinitions")) {
        return this.metadata(path, options);
      }
      if ((match = new RegExp(`^ayonto_texts\\((${GUID})\\)$`).exec(path))) {
        return this.retrieveText(match[1], options);
      }
      if ((match = new RegExp(`^teams\\((${GUID})\\)/(teammembership_association|teamroles_association)$`).exec(path))) {
        const team = this.found(this.teams, "teamid", match[1]);
        const rows = match[2] === "teamroles_association" ? this.roles.filter((role) => role.teams.includes(team.teamid)) : Array.from({ length: team.members }, (_none, index) => ({ systemuserid: `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000` }));
        return this.page(rows, match[2] === "teamroles_association" ? "roles" : "systemusers", options, url, call.headers);
      }
      if ((match = new RegExp(`^roles\\((${GUID})\\)/(teamroles_association|systemuserroles_association)$`).exec(path))) {
        const role = this.found(this.roles, "roleid", match[1]);
        const { related, key, list, set } = this.expansion(match[2]);
        return this.page(related.filter((other) => role[list].includes(other[key])), set, options, url, call.headers);
      }
      if ((match = new RegExp(`^queues\\((${GUID})\\)$`).exec(path))) {
        return ok(this.project(this.found(this.rowsOf("queues"), "queueid", match[1]), "queues", options, url));
      }
      if (path === "systemforms/Microsoft.Dynamics.CRM.RetrieveUnpublishedMultiple()") {
        return this.page(this.formRows("draft"), "systemforms", options, url, call.headers);
      }
      if (Object.hasOwn(COLUMNS, path)) {
        return this.page(this.rowsOf(path), path, options, url, call.headers);
      }
    }
    if (method === "POST" && path === "ayonto_texts") {
      return this.createText(body);
    }
    if (method === "DELETE" && (match = new RegExp(`^ayonto_texts\\((${GUID})\\)$`).exec(path))) {
      this.need("prvDeleteayonto_Text");
      const row = this.rows.get(match[1]);
      if (!row || row._ownerid_value !== this.me.id) {
        throw notFound("ayonto_text", match[1]);
      }
      this.rows.delete(match[1]);
      return done();
    }
    if (method === "PATCH" && (match = new RegExp(`^systemforms\\((${GUID})\\)$`).exec(path))) {
      this.need("prvWriteSystemForm");
      if (call.headers["if-match"] !== "*") {
        throw badRequest("Without If-Match: * a form that is gone would be created.");
      }
      const form = this.found(this.forms, "formid", match[1]);
      if (Object.keys(body).join() !== "formxml" || typeof body.formxml !== "string") {
        throw badRequest("Only formxml may be changed.");
      }
      if (form.customizable === false) {
        throw new Refusal(400, "The evaluation of the current component failed during managed property evaluation of condition: 'CustomizableCondition'", "0x8004f026");
      }
      if (!wellFormed(body.formxml)) {
        throw badRequest("The form XML is not well-formed.");
      }
      form.draft = body.formxml;
      return done();
    }
    if (method === "POST" && path === "PublishXml") {
      this.need("prvWriteSystemForm");
      const table = /^<importexportxml><entities><entity>([a-z0-9_]+)<\/entity><\/entities><\/importexportxml>$/.exec(body?.ParameterXml ?? "")?.[1];
      if (!table || Object.keys(body).length !== 1) {
        throw badRequest("ParameterXml is not what PublishXml expects.");
      }
      for (const form of this.forms.filter(({ objecttypecode }) => objecttypecode === table)) {
        form.published = form.draft;
      }
      return done();
    }
    if ((match = new RegExp(`^teams\\((${GUID})\\)/teamroles_association(?:\\((${GUID})\\))?/\\$ref$`).exec(path))) {
      return this.associate(method, match[1], match[2], body, url);
    }
    throw badRequest(`Resource not found for the segment '${path}'.`);
  }

  // -- Rights -------------------------------------------------------------------------------------

  need(privilege) {
    if (!this.me.privileges[privilege]) {
      throw new Refusal(403, `Principal user (Id=${this.me.id}, type=8) is missing ${privilege} privilege.`, "0x80040220");
    }
  }

  found(rows, key, id) {
    const row = rows.find((candidate) => candidate[key] === id);
    if (!row) {
      throw notFound(key.slice(0, -2), id);
    }
    return row;
  }

  // -- Reading ------------------------------------------------------------------------------------

  rowsOf(set) {
    if (this.denied.includes(set)) {
      throw new Refusal(403, `Principal user (Id=${this.me.id}, type=8) is missing a read privilege.`, "0x80040220");
    }
    switch (set) {
      case "solutions":
        return this.solutions;
      case "sdkmessageprocessingsteps":
        return this.steps.map((step) => ({ ...step, name: step.foreign ? step.name : STEP_PREFIX + step.name }));
      case "roles":
        return this.roles;
      case "businessunits":
        return this.units;
      case "teams":
        return this.teams;
      case "organizations":
        return [{ organizationid: this.organizationId, systemuserid: SYSTEM }];
      case "systemforms":
        return this.formRows("published");
      case "queues":
        return this.queues;
      case "mailboxes":
        return this.mailboxes;
      case "msdyn_componentlayers":
        return this.forms.flatMap(({ formid, layers }) =>
          layers.map((name) => ({ msdyn_componentid: formid, msdyn_solutioncomponentname: "SystemForm", msdyn_solutionname: name })),
        );
      case "ayonto_texts": {
        this.need("prvReadayonto_Text");
        const all = this.me.privileges.prvReadayonto_Text === "Global";
        return [...this.rows.values()].filter((row) => all || row._ownerid_value === this.me.id);
      }
      default:
        throw badRequest(`Unknown set ${set}`);
    }
  }

  formRows(state) {
    return this.forms.map(({ formid, name, type, objecttypecode, customizable = true, ...form }) => ({
      formid,
      name,
      type,
      objecttypecode,
      formxml: form[state],
      iscustomizable: { Value: customizable, CanBeChanged: true, ManagedPropertyLogicalName: "iscustomizable" },
    }));
  }

  page(rows, set, options, url, headers = {}) {
    for (const name of Object.keys(options)) {
      if (!["$select", "$filter", "$orderby", "$expand", "$count", "$skiptoken", "$top"].includes(name)) {
        throw badRequest(`The query parameter ${name} is not supported.`);
      }
    }
    const filtered = rows.filter(filterOf(options.$filter, COLUMNS[set]));
    if (options.$orderby) {
      const [, column, direction] = /^(\w+) (asc|desc)$/.exec(options.$orderby) ?? [];
      known(column, COLUMNS[set]);
      filtered.sort((left, right) => (left[column] < right[column] ? -1 : left[column] > right[column] ? 1 : 0) * (direction === "desc" ? -1 : 1));
    }
    const size = Number(/odata\.maxpagesize=(\d+)/.exec(headers.prefer ?? "")?.[1] ?? this.pageSize);
    const from = Number(options.$skiptoken ?? 0);
    if (options.$top) {
      return ok({ value: filtered.slice(0, Number(options.$top)).map((row) => this.project(row, set, options)) });
    }
    const answer = { value: filtered.slice(from, from + size).map((row) => this.project(row, set, options, url)) };
    if (options.$count === "true") {
      answer["@odata.count"] = Math.min(filtered.length, 5000);
    }
    if (from + size < filtered.length) {
      const next = new URL(url);
      next.searchParams.set("$skiptoken", String(from + size));
      next.host = this.nextHost ?? next.host;
      answer["@odata.nextLink"] = next.href;
    }
    return ok(answer);
  }

  expansion(name) {
    return {
      teamroles_association: { related: this.teams, key: "teamid", list: "teams", set: "teams" },
      systemuserroles_association: { related: this.users, key: "systemuserid", list: "users", set: "systemusers" },
    }[name];
  }

  project(row, set, { $select, $expand }, url) {
    const answer = { "@odata.etag": 'W/"1"' };
    for (const column of ($select ?? "").split(",")) {
      answer[column] = row[known(column, COLUMNS[set])] ?? null;
    }
    for (const [, name, select] of ($expand ?? "").matchAll(/(\w+)\(\$select=([\w,]+)\)/g)) {
      if (set === "queues" && name === "defaultmailbox") {
        // A whole query is refused for lack of the right to read mailboxes. A single one is just missing.
        const mailbox = this.rowsOf("mailboxes").find(({ mailboxid, hidden }) => mailboxid === row._defaultmailbox_value && !hidden);
        answer[name] = mailbox ? this.project(mailbox, "mailboxes", { $select: select }) : null;
        continue;
      }
      const expansion = set === "roles" && this.expansion(name);
      if (!expansion) {
        throw badRequest(`Could not find a property named '${name}'.`);
      }
      const all = expansion.related.filter((other) => row[expansion.list].includes(other[expansion.key]));
      answer[name] = all.slice(0, this.expandSize).map((other) => this.project(other, expansion.set, { $select: select }));
      if (all.length > this.expandSize) {
        answer[`${name}@odata.nextLink`] = `${url.origin}/api/data/v9.2/roles(${row.roleid})/${name}?$select=${select}&$skiptoken=${this.expandSize}`;
      }
    }
    return answer;
  }

  metadata(path, options) {
    for (const name of Object.keys(options)) {
      if (name !== "$select") {
        throw badRequest(`The query parameter ${name} is not supported for metadata.`);
      }
    }
    const label = (text) => ({ LocalizedLabels: [], UserLocalizedLabel: text === null ? null : { Label: text, LanguageCode: 1031 } });
    const pick = (row, columns) => Object.fromEntries(options.$select.split(",").map((name) => [name, row[known(name, columns)] ?? null]));
    const tableRow = (table) => ({
      IsIntersect: false,
      IsPrivate: false,
      TableType: "Standard",
      DataProviderId: null,
      ...table,
      DisplayName: label(table.label),
      PrimaryIdAttribute: table.primaryId,
    });
    if (path === "EntityDefinitions") {
      return ok({ value: this.tables.map((table) => pick(tableRow(table), METADATA.table)) });
    }
    const [, name, rest] = /^EntityDefinitions\(LogicalName='([a-z0-9_]+)'\)(.*)$/.exec(path) ?? [];
    if (!name) {
      throw badRequest(`Resource not found for the segment '${path}'.`);
    }
    // Microsoft's table for images in rich text. It is asked for by name and stays out of the list of tables here.
    if (name === "msdyn_richtextfile" && !rest && this.richTextFiles !== null) {
      return ok(pick({ LogicalName: name, DisplayName: label(this.richTextFiles) }, METADATA.table));
    }
    const table = this.tables.find(({ LogicalName }) => LogicalName === name);
    if (!table) {
      throw new Refusal(404, `Could not find an entity with name ${name} and id 00000000-0000-0000-0000-000000000000.`, "0x80060888-404");
    }
    const attribute = (column) => ({
      AttributeOf: null,
      IsValidForRead: true,
      IsSecured: false,
      Format: "Text",
      ...column,
      DisplayName: label(column.label ?? null),
      FormatName: { Value: column.Format ?? "Text" },
    });
    switch (rest) {
      case "":
        return ok(pick(tableRow(table), METADATA.table));
      case "/Keys":
        return ok({ value: table.LogicalName === contract.table.logicalName && this.keyStatus ? [pick({ LogicalName: contract.keys[0].logicalName, EntityKeyIndexStatus: this.keyStatus }, METADATA.key)] : [] });
      case "/Attributes":
        return ok({ value: [...table.columns, ...table.others.map((other) => ({ LogicalName: other }))].map((column) => pick(attribute(column), METADATA.attribute)) });
      case "/OneToManyRelationships":
        return ok({ value: (table.relationships ?? []).map((relationship) => pick({ ReferencedEntity: name, ...relationship }, METADATA.relationship)) });
      case "/Attributes/Microsoft.Dynamics.CRM.StringAttributeMetadata":
        return ok({ value: table.columns.filter(({ kind }) => kind === "String").map((column) => pick(attribute(column), METADATA.text)) });
      case "/Attributes/Microsoft.Dynamics.CRM.MemoAttributeMetadata":
        return ok({ value: table.columns.filter(({ kind }) => kind === "Memo").map((column) => pick(attribute(column), METADATA.text)) });
      default:
        throw badRequest(`Resource not found for the segment '${rest}'.`);
    }
  }

  // -- The table of the solution and its plug-in ----------------------------------------------------

  /** Whether a step runs. One that is registered where the plug-in knows none ends the call with an error. */
  active(step) {
    const place = contract.steps.find(({ name }) => name === step);
    const registered = this.steps.filter(({ name, statecode }) => name === step && statecode === 0);
    if (registered.some(({ stage, mode }) => stage !== place.stage || mode !== MODE[place.mode])) {
      throw guard("INTERNAL");
    }
    return registered.length > 0;
  }

  createText(body) {
    this.need("prvCreateayonto_Text");
    const row = {};
    for (const [name, value] of Object.entries(body)) {
      const column = contract.columns.find(({ logicalName }) => logicalName === name);
      if (!column) {
        throw badRequest(`Invalid property '${name}' was found in entity 'Microsoft.Dynamics.CRM.ayonto_text'.`);
      }
      row[name] = checked(column, value);
    }
    for (const { logicalName, required } of contract.columns) {
      if (required && (row[logicalName] === undefined || row[logicalName] === null)) {
        throw badRequest(`The required column ${logicalName} is missing.`);
      }
    }
    if (this.rows.has(row.ayonto_textid) || [...this.rows.values()].some(({ ayonto_key }) => ayonto_key === row.ayonto_key)) {
      throw new Refusal(412, "A record with matching key values already exists.", "0x80040237");
    }
    Object.assign(row, { createdon: this.now, _ownerid_value: this.me.id, _createdby_value: this.me.id });
    if (this.active("guard")) {
      this.guard(row);
    }
    if (this.active("processing")) {
      this.process(row);
    }
    this.rows.set(row.ayonto_textid, row);
    return done();
  }

  guard(row) {
    if (this.keyStatus !== "Active") {
      throw guard("KEY_INDEX_INACTIVE");
    }
    if (row.ayonto_schemaversion !== contract.schemaVersion) {
      throw guard("PROTOCOL_VERSION");
    }
    const kind = contract.requestKinds.find(({ value }) => value === row.ayonto_requestkind);
    if (row.ayonto_kind !== KIND.request || !kind) {
      throw guard("PROTOCOL_KIND");
    }
    const inputs = kind.input.map(({ column }) => column);
    const given = Object.keys(row).filter((name) => name.startsWith("ayonto_"));
    const missing = kind.input.filter(({ column, need }) => need === "required" && !row[column]);
    const named = row.ayonto_key === `r|${row.ayonto_textid}` && row.ayonto_name === row.ayonto_key;
    if (missing.length > 0 || !named || given.some((name) => ![...contract.requestRow.clientColumns, ...inputs].includes(name))) {
      throw guard("PROTOCOL_FIELDS");
    }
    // Rows without an expiry were created without the plug-in, and are not counted.
    if (this.requestRows().filter(({ expires }) => expires).length >= limit("openRequestsPerUser")) {
      throw guard("LIMIT_REQUESTS");
    }
    row.expires = true;
  }

  requestRows() {
    return [...this.rows.values()].filter((row) => row.ayonto_kind === KIND.request && row._ownerid_value === this.me.id);
  }

  process(row) {
    const kind = contract.requestKinds.find(({ value }) => value === row.ayonto_requestkind).name;
    row.ayonto_requeststatus = STATUS.done;
    if (kind === "settings.save") {
      const code = this.saveSettings(row);
      if (code) {
        Object.assign(row, { ayonto_requeststatus: STATUS.rejected, ayonto_errorcode: code });
      } else {
        row.ayonto_result = JSON.stringify(this.answer(kind, JSON.parse(row.ayonto_result)));
      }
    }
    if (kind === "shares.revoke") {
      if (!this.me.privileges.prvWriteayonto_Text) {
        Object.assign(row, { ayonto_requeststatus: STATUS.rejected, ayonto_errorcode: "ADMIN_REQUIRED" });
      } else {
        row.ayonto_result = JSON.stringify(this.answer(kind, this.revokeShares()));
      }
    }
    if (kind === "cleanup.run") {
      row.ayonto_result = JSON.stringify(this.answer(kind, this.cleanUp()));
    }
  }

  /**
   * A formatted text that somebody has saved in a column. Rows of the plug-in belong to SYSTEM; one of
   * somebody else is planted.
   */
  formatted(table = "account", field = "description", { owner = SYSTEM } = {}) {
    const id = `00000021-0000-4000-8000-${String(this.rows.size + 1).padStart(12, "0")}`;
    const key = `f|${table}|${id}|${field}`;
    this.rows.set(id, {
      ayonto_textid: id,
      ayonto_key: key,
      ayonto_name: key,
      ayonto_kind: KIND.fieldstate,
      ayonto_schemaversion: 1,
      ayonto_recordtable: table,
      ayonto_sourcefield: field,
      createdon: this.now,
      _ownerid_value: owner,
      _createdby_value: owner,
    });
    return id;
  }

  /** A mention as the plug-in stores it: a row of SYSTEM. `hours`: how long ago its delivery was asked for. */
  mention(number, { inApp = "delivered", email = "notrequested", teams = "notrequested", share = "none", hours = 0, extended = false, owner = SYSTEM } = {}) {
    const id = `00000020-0000-4000-8000-${String(number).padStart(12, "0")}`;
    const key = `m|account|${id}`;
    this.rows.set(id, {
      ayonto_textid: id,
      ayonto_key: key,
      ayonto_name: key,
      ayonto_kind: KIND.mention,
      ayonto_schemaversion: 1,
      ayonto_recordtable: "account",
      ayonto_sourcefield: "description",
      ayonto_inappstatus: CHANNEL[inApp],
      ayonto_emailstatus: CHANNEL[email],
      ayonto_teamsstatus: CHANNEL[teams],
      ayonto_sharestatus: SHARE[share],
      ayonto_deliveryrequestedon: new Date(Date.parse(this.now) - hours * HOUR).toISOString(),
      createdon: this.now,
      _ownerid_value: owner,
      _createdby_value: owner,
      extended,
    });
    return id;
  }

  mentions() {
    return [...this.rows.values()].filter(({ ayonto_kind, _ownerid_value }) => ayonto_kind === KIND.mention && _ownerid_value === SYSTEM);
  }

  /** Data contract, section 6.8.12: at most 50 in one call, and what somebody has extended stays. */
  revokeShares() {
    const found = this.mentions().filter(({ ayonto_sharestatus }) => ayonto_sharestatus === SHARE.granted).slice(0, limit("sharesPerCall"));
    for (const row of found) {
      row.ayonto_sharestatus = row.extended ? SHARE.existing : SHARE.revoked;
    }
    const kept = found.filter(({ extended }) => extended).length;
    return { state: found.length < limit("sharesPerCall") ? "done" : "running", revoked: found.length - kept, kept };
  }

  /** Data contract, section 8.1. The part a mention goes through, and the times between runs and calls. */
  cleanUp() {
    const now = Date.parse(this.now);
    const near = (time, distance) => time !== null && Math.abs(now - Date.parse(time)) < distance;
    const skipped = (!this.cleaning.open && near(this.cleanup.lastRunOn, limit("cleanupIntervalMinutes") * 60000)) || near(this.cleaning.lastCallOn, limit("cleanupCallGapSeconds") * 1000);
    if (skipped) {
      return { state: "skipped", deleted: 0, emptied: 0 };
    }
    if (!this.cleaning.open) {
      Object.assign(this.cleaning, { open: true, left: this.cleaning.calls });
      this.cleanup.lastRunOn = this.now;
    }
    this.cleaning.lastCallOn = this.now;
    this.cleaning.left -= 1;
    this.cleaning.open = this.cleaning.left > 0;
    this.cleanup.due = this.cleaning.open;
    if (!this.cleaning.open && this.active("delivery")) {
      this.deliver(now);
    }
    return { state: this.cleaning.open ? "running" : "finished", deleted: 0, emptied: 0 };
  }

  /** What the step `delivery` makes of the mentions a clean-up asks for again (data contract, section 10.2). */
  deliver(now) {
    for (const row of this.mentions()) {
      const age = (now - Date.parse(row.ayonto_deliveryrequestedon)) / HOUR;
      if (row.ayonto_emailstatus === CHANNEL.sending && (this.sentMails.has(row.ayonto_textid) || age > limit("emailConfirmationHours"))) {
        row.ayonto_emailstatus = this.sentMails.has(row.ayonto_textid) ? CHANNEL.delivered : CHANNEL.failed;
      }
      if (age > limit("pendingDeliveryHours")) {
        for (const column of ["ayonto_inappstatus", "ayonto_emailstatus", "ayonto_teamsstatus"]) {
          row[column] = row[column] === CHANNEL.pending ? CHANNEL.failed : row[column];
        }
        row.ayonto_sharestatus = row.ayonto_sharestatus === SHARE.pending ? SHARE.failed : row.ayonto_sharestatus;
      }
    }
  }

  settingsRow(table, field) {
    return [...this.rows.values()].find((row) => row.ayonto_key === `s|${table}|${field}` && row._ownerid_value === SYSTEM && row._createdby_value === SYSTEM);
  }

  /**
   * What an administrator who is somebody else does, or an earlier day has done.
   * `known`: the settings the plug-in knew that stored them, when it was an older one.
   */
  store(table, field, settings, version = (this.settingsRow(table, field)?.ayonto_version ?? 0) + 1, known = this.knownSettings) {
    const key = `s|${table}|${field}`;
    const old = this.settingsRow(table, field);
    const id = old?.ayonto_textid ?? crypto.randomUUID();
    this.rows.set(id, {
      ayonto_textid: id,
      ayonto_key: key,
      ayonto_name: key,
      ayonto_kind: KIND.settings,
      ayonto_schemaversion: 1,
      ayonto_recordtable: table,
      ayonto_sourcefield: field,
      ayonto_data: JSON.stringify(this.complete(settings, known)),
      ayonto_version: version,
      createdon: old?.createdon ?? this.now,
      _ownerid_value: SYSTEM,
      _createdby_value: SYSTEM,
    });
    return version;
  }

  stored(table, field) {
    const row = this.settingsRow(table, field);
    return row ? { version: row.ayonto_version, settings: JSON.parse(row.ayonto_data) } : null;
  }

  /** The settings this version knows. A test adds one to play a newer version. */
  get knownSettings() {
    return [...contract.settings, ...this.newerSettings];
  }

  complete(settings, known = this.knownSettings) {
    const all = structuredClone(settings);
    for (const { path, default: value } of known) {
      const names = path.split(".");
      const last = names.pop();
      const parent = names.reduce((object, name) => (object[name] ??= {}), all);
      parent[last] ??= structuredClone(value);
    }
    // The plug-in writes the fields of a template in its own order, whatever order they came in.
    all.templates = all.templates.map(({ id, name, markdown }) => ({ id, name, markdown }));
    return all;
  }

  saveSettings(row) {
    const { ayonto_recordtable: table, ayonto_sourcefield: field } = row;
    let settings;
    try {
      settings = JSON.parse(row.ayonto_data);
    } catch {
      settings = null;
    }
    if (!this.me.privileges.prvWriteayonto_Text) {
      return "ADMIN_REQUIRED";
    }
    if (settings?.enabled === true && !this.supported(table, field)) {
      return "COLUMN_NOT_SUPPORTED";
    }
    if (!settings || row.ayonto_data.length > limit("settingsMaxLength") || !this.valid(settings) || lacksSender(this.complete(settings))) {
      return "SETTINGS_INVALID";
    }
    const old = this.settingsRow(table, field)?.ayonto_version ?? 0;
    if (row.ayonto_version !== undefined && row.ayonto_version !== old) {
      return "VERSION_CONFLICT";
    }
    row.ayonto_result = JSON.stringify({ version: this.store(table, field, settings) });
    return null;
  }

  valid(settings) {
    const walk = (object, prefix) =>
      Object.entries(object).every(([name, value]) => {
        const path = prefix + name;
        const known = this.knownSettings.find((setting) => setting.path === path);
        if (known) {
          const typed = known.type === "array" ? Array.isArray(value) : known.type === "integer" ? Number.isInteger(value) : typeof value === known.type;
          const size = typeof value === "number" ? value : (value?.length ?? 0);
          const entries = { templates: isTemplate, "images.allowedHosts": isHost }[path] ?? (() => true);
          if (path === "mentions.email.senderQueueId" && value !== "" && !new RegExp(`^${GUID}$`).test(value)) {
            return false;
          }
          return typed && (known.min === null || size >= known.min) && (known.max === null || size <= known.max) && (known.type !== "array" || value.every(entries));
        }
        const above = this.knownSettings.some((setting) => setting.path.startsWith(`${path}.`));
        return above && typeof value === "object" && value !== null && !Array.isArray(value) && walk(value, `${path}.`);
      });
    return walk(settings, "");
  }

  supported(table, field) {
    const definition = this.tables.find(({ LogicalName }) => LogicalName === table);
    const column = definition?.columns.find(({ LogicalName }) => LogicalName === field);
    return Boolean(
      column &&
        !column.AttributeOf &&
        column.IsValidForRead !== false &&
        !column.IsSecured &&
        column.Format !== "RichText" &&
        !definition.DataProviderId &&
        ["Standard", "Activity"].includes(definition.TableType ?? "Standard") &&
        ["createdby", "createdon", "modifiedby", "modifiedon"].every((name) => definition.others.includes(name)),
    );
  }

  retrieveText(id, options) {
    this.need("prvReadayonto_Text");
    const row = this.rows.get(id);
    if (!row || (row._ownerid_value !== this.me.id && this.me.privileges.prvReadayonto_Text !== "Global")) {
      throw notFound("ayonto_text", id);
    }
    const answer = { ...row };
    const read = contract.requestKinds.find(({ name }) => name === "settings.read").value;
    if (row.ayonto_requestkind === read && row.ayonto_requeststatus === STATUS.done && this.active("result")) {
      answer.ayonto_result = JSON.stringify(this.answer("settings.read", this.readSettings(row.ayonto_recordtable, row.ayonto_sourcefield)));
    }
    return ok(this.project(answer, "ayonto_texts", options));
  }

  readSettings(table, field) {
    const stored = this.stored(table, field);
    // A row an older plug-in wrote lacks what came later. It counts with its default.
    const { templates, ...settings } = this.complete(stored?.settings ?? {});
    const admin = Boolean(this.me.privileges.prvWriteayonto_Text);
    const since = this.cleanup.lastRunOn ?? this.settingsRow(table, field)?.createdon;
    const { enabled, graceSeconds, maxRecipientsPerField } = settings.mentions;
    return {
      enabled: settings.enabled && this.supported(table, field),
      version: stored?.version ?? 0,
      markdown: { enabled: settings.markdown.enabled },
      mentions: { enabled, graceSeconds, maxRecipientsPerField },
      images: settings.images,
      templates,
      limits: Object.fromEntries(["markdownMaxLength", "draftDataMaxLength", "directoryMaxEntries", "imageMaxBytes"].map((name) => [name, limit(name)])),
      cleanup: {
        ...this.cleanup,
        ...(admin ? { overdue: Boolean(since) && Date.parse(this.now) - Date.parse(since) >= limit("cleanupOverdueDays") * 86400000 } : {}),
      },
      admin,
      ...(admin ? { settings } : {}),
    };
  }

  // -- Roles of a team ------------------------------------------------------------------------------

  associate(method, teamId, roleInPath, body, url) {
    this.need("prvAssignRole");
    const team = this.found(this.teams, "teamid", teamId);
    let roleId = roleInPath;
    if (method === "POST" && !roleInPath) {
      roleId = new RegExp(`^${url.origin.replaceAll(".", "\\.")}/api/data/v9\\.2/roles\\((${GUID})\\)$`).exec(body?.["@odata.id"] ?? "")?.[1];
    }
    if (!roleId || !["POST", "DELETE"].includes(method)) {
      throw badRequest("Invalid reference.");
    }
    const role = this.found(this.roles, "roleid", roleId);
    if (method === "POST" && role._businessunitid_value !== team._businessunitid_value) {
      throw new Refusal(400, "The team belongs to a different business unit than the role.", "0x80041d1b");
    }
    role.teams = role.teams.filter((id) => id !== teamId).concat(method === "POST" ? [teamId] : []);
    return done();
  }
}

// -- Helpers ----------------------------------------------------------------------------------------

const ok = (body) => ({ status: 200, body: { "@odata.context": "https://contoso-dev.example.com/api/data/v9.2/$metadata", ...body } });
const done = () => ({ status: 204, body: undefined });
const failure = ({ status, code, message }) => ({ status, body: { error: { code: String(code).slice(0, 10), message } } });
const notFound = (entity, id) => new Refusal(404, `${entity} With Id = ${id} Does Not Exist`, "0x80040217");

/** The rules of `ColumnSettings` for the entries of the two lists. */
const isTemplate = (entry) =>
  Object.keys(entry ?? {}).sort().join() === "id,markdown,name" &&
  new RegExp(`^${GUID}$`).test(entry.id) &&
  typeof entry.name === "string" &&
  entry.name.length >= 1 &&
  entry.name.length <= 100 &&
  typeof entry.markdown === "string" &&
  entry.markdown.length <= limit("markdownMaxLength");
/** E-mails would go out, and no queue is named that sends them. */
const lacksSender = ({ enabled, mentions }) => enabled && mentions.enabled && mentions.email.enabled && mentions.email.senderQueueId === "";
const isHost = (host) => typeof host === "string" && /^[a-z0-9.-]{1,253}$/.test(host);

/** Whether every element is closed in the right order. Written apart from the reader of the page on purpose. */
function wellFormed(xml) {
  const open = [];
  let fine = true;
  const rest = xml
    .replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g, "")
    .replace(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g, (_tag, closing, name, _attributes, empty) => {
      if (closing) {
        fine = open.pop() === name && fine;
      } else if (!empty) {
        open.push(name);
      }
      return "";
    });
  return fine && open.length === 0 && !/[<>]/.test(rest);
}

function known(column, columns) {
  if (!columns.includes(column)) {
    throw badRequest(`Could not find a property named '${column}'.`);
  }
  return column;
}

function optionsOf(url) {
  return Object.fromEntries(url.searchParams);
}

/** The few filters the page uses. Any other is an error, so a typo cannot pass for „nothing found“. */
function filterOf(filter, columns) {
  if (!filter) {
    return () => true;
  }
  const tests = filter.split(" and ").map((part) => {
    if (part.startsWith("(") && part.endsWith(")")) {
      const choices = part.slice(1, -1).split(" or ").map((choice) => filterOf(choice, columns));
      return (row) => choices.some((test) => test(row));
    }
    const call = /^(startswith|contains)\((\w+),'((?:[^']|'')*)'\)$/.exec(part);
    if (call) {
      const [, name, column, raw] = call;
      const value = raw.replaceAll("''", "'");
      known(column, columns);
      return (row) => (name === "contains" ? String(row[column]).includes(value) : String(row[column]).startsWith(value));
    }
    const comparison = new RegExp(`^(\\w+) (eq|ne) (?:'((?:[^']|'')*)'|(-?\\d+|null|${GUID}))$`).exec(part);
    if (!comparison) {
      throw badRequest(`Syntax error in '${part}'.`);
    }
    const [, column, operator, text, bare] = comparison;
    known(column, columns);
    const value = text === undefined ? (/^-?\d+$/.test(bare) ? Number(bare) : bare === "null" ? null : bare) : text.replaceAll("''", "'");
    return (row) => ((row[column] ?? null) === value) === (operator === "eq");
  });
  return (row) => tests.every((test) => test(row));
}

/** What Dataverse itself checks before the plug-in is asked. */
function checked(column, value) {
  const { logicalName, type, minValue, maxValue, maxLength } = column;
  const outside = () => new Refusal(400, `A validation error occurred. The value ${value} of '${logicalName}' on record of type 'ayonto_text' is outside the valid range. Accepted Values: ${minValue} to ${maxValue}`, "0x8004432f");
  switch (type) {
    case "int":
      if (!Number.isInteger(value)) {
        throw badRequest(`Cannot convert the value of '${logicalName}' to Edm.Int32.`);
      }
      if (value < minValue || value > maxValue) {
        throw outside();
      }
      return value;
    case "picklist":
      if (!contract.choices[column.choice].some((entry) => entry.value === value)) {
        throw outside();
      }
      return value;
    case "primarykey":
      if (!new RegExp(`^${GUID}$`).test(value)) {
        throw badRequest(`Cannot convert the value of '${logicalName}' to Edm.Guid.`);
      }
      return value;
    default:
      if (typeof value !== "string") {
        throw badRequest(`Cannot convert the value of '${logicalName}' to Edm.String.`);
      }
      if (value.length > maxLength) {
        throw new Refusal(400, `The length of the '${logicalName}' attribute of the 'ayonto_text' entity exceeded the maximum allowed length of '${maxLength}'.`, "0x80044331");
      }
      return value;
  }
}
