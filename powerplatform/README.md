# Power Platform solution source

This tree holds the Dataverse solution project and its source in the **classic
SolutionPackager XML format** — `src/Entities/<Table>/Entity.xml` and
`src/Other/`.

**Why the classic format and not YAML.** The reserved layout here used to be the
YAML source-control format (`solutions/`, `entities/`, `modernflows/`,
`publishers/`). Nothing had been produced into it. What this solution actually
needs is the `ayonto_mention` table, and that table already exists as a real
export — in the legacy product's repository, in the classic XML format. Reusing
that export unchanged is worth more than a format preference, and mixing the two
layouts is not an option: on a case-insensitive filesystem `entities/` and
`Entities/` are one directory, on Linux they are two, and a tree that means
different things on a developer's machine and in CI is a trap rather than a
reservation.

## What is here

```
powerplatform/
├── AyontoMentionSolution.cdsproj   # the solution project; builds both packages
├── contract/
│   └── ayonto_text.contract.json   # the data contract of the tool table (2.0)
└── src/
    ├── Entities/
    │   ├── ayonto_Mention/Entity.xml        # the table, verbatim from the legacy export
    │   ├── ayonto_MentionEvent/Entity.xml   # the event ledger, derived by a generator
    │   └── ayonto_Text/Entity.xml           # the tool table, generated from the contract
    ├── Roles/                      # the two roles of the tool table, generated
    ├── PluginAssemblies/           # the registration of the plug-in, generated; never the .dll
    ├── SdkMessageProcessingSteps/  # its steps, one file each, generated
    ├── WebResources/               # the setup page: three files, each with its .data.xml
    └── Other/
        ├── Solution.xml            # AyontoMention identity, publisher, root components
        ├── Customizations.xml      # its sections stay childless — see below
        └── Relationships.xml       # the ownership relationships of the three tables
```

`ayonto_Mention/Entity.xml` is byte-for-byte the file the legacy solution
exports, and so are the six `ayonto_mention` relationships in `Relationships.xml`.
`Customizations.xml` has two lines more, the empty `<WebResources />` and
`<SdkMessageProcessingSteps />` the packer fills. `Solution.xml` differs in the unique name, the display name, the
version and the root components. No metadata of the legacy table was touched.

## The table is UserOwned, and that is a decision rather than an omission

`ayonto_mention` is **UserOwned**. It is the real legacy component, preserved
deliberately, and its ownership is **not temporary packaging metadata**.

Microsoft is explicit that this cannot be revisited later: *"Once a table is
created, the ownership type can't be changed"*, and *"After you create a custom
table, you can't change the ownership… If you later determine that your custom
table must be of a different type, you need to delete it and create a new one"*
([Types of tables](https://learn.microsoft.com/en-us/power-apps/maker/data-platform/types-of-entities)).

**The consequence is worth stating plainly.** Importing v1.1.0 into an
environment that does not yet have this table *creates a UserOwned table there*.
From that moment the ownership is fixed for that environment. It is therefore an
architectural decision this release makes on behalf of every environment that
imports it — not something a later release can casually flip, and not something
to be discovered after the fact.

Ownership is a separate question from authorization. It scopes row-level access
once a privilege exists; it does not grant one.

**The security boundary in
[`../docs/server-architecture.md`](../docs/server-architecture.md) is a target,
and this release does not reach it.** That target is: ordinary application users
must not require direct `Create`, `Update` or `Delete` on this table, because the
trusted server ingest authors the events.

What v1.1.0 does about it is **nothing, deliberately**:

- it carries **no security role**;
- it does not rewrite the privileges an environment already has;
- so the effective privileges on this table are environment-specific and have to
  be observed rather than assumed.

There is a reason not to touch them yet. The older mention control writes
`ayonto_mention` rows from the browser, so an environment still running it may
grant exactly the direct access the target design removes. Removing it here would
break that control before anything replaces it. The privilege change belongs to
the server cutover.

## The tool table `ayonto_text` (version 2.0)

`ayonto_text` holds what version 2.0 keeps beside the host field: the Markdown
version of a field, mentions, settings, images, a count of what each user stores
in a day, and the short-lived request rows the control talks to the plug-in
through. What it is, is decided in one place:

- [`../docs/v2-data-contract.de.md`](../docs/v2-data-contract.de.md) — the contract,
  with the reasons;
- [`contract/ayonto_text.contract.json`](contract/ayonto_text.contract.json) — the
  same contract for machines. A test holds the two against each other.

Nothing under `src/` that belongs to this table is written by hand.
`tools/powerplatform/generate-text-entity.py` writes `Entities/ayonto_Text/Entity.xml`,
the table's six ownership relationships and both files under `Roles/` from the
contract. `tools/powerplatform/generate-plugin-registration.py` writes the
registration of the plug-in that guards the table, from the same contract:
`PluginAssemblies/`, `SdkMessageProcessingSteps/` and the matching root components
in `Other/Solution.xml`. To change one of them, change the document and the
contract, run the generator and commit all of it; CI fails when the committed
source is not what the generators produce.

Four properties are deliberate and checked, in the source and in the built package:

- **UserOwned.** Both roles reach the holder's own rows only (`Basic`). A request
  row is visible to whoever wrote it and holds parameters, never content; the
  rows the plug-in writes for everybody belong to SYSTEM and are visible through
  neither role.
- **Not audited**: the table, every column of it, the platform's own included, and
  reads. The rows hold copies of business text.
- **No relationships but ownership.** What a row refers to — table, record, column,
  user — is text, so nothing in a host table changes and the uninstall hangs on
  nothing.
- **Nothing that copies the rows elsewhere, and nobody who could switch it on.**
  No activities, no external search index, no change tracking; no column is
  secured, only the primary name is searchable, and the one view shows no content
  column. Three managed properties (`CanModifyAuditSettings`,
  `CanEnableSyncToExternalSearchIndex`, `CanChangeTrackingBeEnabled`) are off, so
  that an administrator of an environment the managed solution is installed in
  cannot turn auditing, the search index or change tracking on. The generator
  writes these switches; it does not inherit them from the export it starts from.

The two roles grant privileges on `ayonto_text` and on nothing else. They do not
touch `ayonto_mention` or `ayonto_mentionevent`.

**The roles are not released without the plug-in that guards the table.** Both
grant Create, because the control asks the plug-in for something by creating a
request row. That a holder can create nothing *but* a request is the guard's doing.
The plug-in is in every package this tree builds. Should it ever be missing,
`check-release-package.py` refuses a published build that carries the roles
without it; a pull request, a candidate and a local build pass with a warning, so
that such a package can still be tried in a development environment. In a workflow
run the warning is also on the summary page, and the artifact is named
`…-NOT-FOR-RELEASE`. Do not assign the roles to ordinary users before an
environment has shown that the steps are there and active after the import
(checklist 9.3).

There is no switch for this. Whether the guard is in a package is read from the
package: the assembly `Ayonto.Mention.Ingest`, in it the plug-in type
`Ayonto.Mention.Ingest.TextRequestPlugin` and the six steps the data contract lists for
the package under `plugin` and `steps`. A step the contract marks with
`packaged: false` is held back: it is not asked for, and a package that carries it
is refused. Today that is the step on Restore. All of the rest, or the package is not
released; some of it, or something that differs, and the package is refused in
every kind of build. Five of the steps are synchronous. The sixth, `delivery`, is on
Update after the operation, asynchronous, filtered on `ayonto_deliveryrequestedon`, and
its finished jobs are deleted; the checker holds it to all four. A packed step names its
message by identifier; the checker holds the identifiers it knows in `SDK_MESSAGE_IDS` and
refuses a step on any other. It reads a step as strictly as a role: an element it does not know,
another identity than the calling user's or another build of the assembly is
refused. And it reads the assembly file itself: the file has to carry the full name
it is registered under and to contain the type every step names.

**One import so far:** `2.0.0.0` went into a development environment as an update of an
earlier version. The steps and the key were active afterwards, and a field stored its
formatting. A local build proves only that the table, the roles, the key and the
plug-in pack. The step `delivery` came with 2.1 and has not been in an environment.
What only an environment can show is listed in
[`../docs/ZIELUMGEBUNG-PRUEFLISTE.md`](../docs/ZIELUMGEBUNG-PRUEFLISTE.md).

### The setup page

`src/WebResources/ayonto_/mention/` holds `setup.html`, `setup.css` and `setup.js`.
They ship as they are written: no build step, no library, nothing loaded from
elsewhere, no inline script or style. They are written by hand, and their tests are
in [`../setup-page`](../setup-page). The address in an environment is
`https://<environment>/WebResources/ayonto_/mention/setup.html`; the solution has no
configuration page that points there.

The page has no way around the plug-in. It reads and saves settings, cleans up and takes
back shares through request rows like everybody else, and what Dataverse or the plug-in
refuses stays refused. Limits, defaults, placeholders and standard texts are written into
`setup.js`, and a test compares each of them with the contract.

Beyond the table of the tool it reads, only when somebody opens or saves the settings of a
column or takes over a file: `queues` with their `mailboxes`, and the relationships of the host table. What it may
not read it calls not checkable, never wrong.

Three managed properties are set on purpose, and both checkers insist on them:

| Property | Value | Why |
|---|---|---|
| `IsCustomizable` | 0 | Nobody changes the page in an environment by accident and then keeps the old one over every update |
| `CanBeDeleted` | 1 | Removing the solution has to take the page with it |
| `IsHidden` | 0 | Whoever looks into the solution sees that it brings a page |

The identifiers in the `.data.xml` files are assigned once and never change, for the
same reason as those of the plug-in steps.

### Notes for administrators

The contract calls this section "die Anleitung". It is what an administrator has
to know before the table is used.

- **Who reads everything.** System administrators, and every role of the
  environment that has organisation-wide Read on `ayonto_text`, read all rows,
  Markdown included. Dataverse offers no way around that. Give no other role
  access to the table.
- **Hierarchy security.** Where it is switched on, exclude `ayonto_text` from it.
  Without the exclusion a manager sees the request rows of their reports: who
  asked about which record and when, never content. A direct manager also gets
  write access to those rows; the plug-in refuses every change that is not its
  own.
- **Deleted rows.** Where the environment keeps deleted rows, rows deleted from
  this table lie in its recycle bin for as long as the environment is set to
  keep them, up to 30 days. They count against storage, and system
  administrators can look at them. This cannot be switched off for one table.
- **Restoring deleted rows is not blocked yet.** The plug-in refuses every
  restore, but the step that would call it is not in the package: whether an
  environment offers the message `Restore` for this table while the solution that
  brings the table is being imported is not documented, and if it does not, the
  whole import fails (contract §6.2). Until the step ships, whoever may restore
  rows in the environment can bring back deleted rows of `ayonto_text`. Do not
  restore any: a restored row brings back text its author has deleted. Nothing
  wrong is shown because of it, since a version is shown only where it fits the
  text in the host column. Checklist 11.1 says how to find out whether the step
  can ship.
- **Removing text from outside.** A flow, an import or a bulk edit that removes
  text from a host column does not remove the Markdown copy in `ayonto_text`. The
  copy goes when somebody next reads the field through the control: an empty
  column empties it at once, any other change marks it stale, and seven days
  later it is no longer shown and the next clean-up empties it. If nobody reads
  the field, the copy stays. A deletion run that has to be sure sends `field.read` for every
  record it changed and `cleanup.run` at the end (contract §8.1).
- **Protecting a column later.** A column that gets column security after it
  was taken in no longer qualifies. Every request for it is refused from then
  on, and nobody sees Markdown. The Markdown copies of its text still lie in
  `ayonto_text` until a clean-up run empties them. That window is accepted: the
  roles of the solution read only their own rows and no service row, so the
  copies are read only by somebody who may read the whole table. Keep it short
  by going in this order:
  1. Switch the column off: read the settings, set `enabled` to false and
     send everything back ("Switch a column off" in the recipe below). No new
     versions and drafts arrive after that. From then on every request about
     a record of the column is answered with `COLUMN_NOT_ENABLED`;
     `settings.read` still answers, with `enabled` as false.
  2. Protect the column.
  3. Send `cleanup.run` by hand until the answer is `finished` (recipe below).

  Switching off alone empties nothing. A run sent before the column is
  protected does not help either: it finds nothing to empty, and the next run
  starts 60 minutes after it at the earliest. Left alone, the control asks for
  a run only when the last one began at least 24 hours ago, and only when
  somebody opens a form with it. These times are distances, measured in either
  direction: a start that lies in the future, because a clock was wrong, counts
  like one in the past (contract §8.1). That a run has gone through shows in
  `settings.read`: a `lastRunOn` later than the change, and `due` as false
  (contract §8.1).

  **Drafts stay for up to 24 hours.** The run by hand empties the versions and
  deletes no draft that has not expired. A draft of the column keeps its
  Markdown until 24 hours after it was saved, and goes with the first run
  after that: one more run, by hand or by the control. That is accepted. A
  draft holds what its owner wrote themselves, and it is theirs: no role of
  the solution reads another person's draft (contract §8.1, checklist 7.7).
- **Clean-up that does not get through.** If the last finished run ended
  at least seven days ago, `settings.read` tells the administration so
  (`overdue`). The same holds when no run has ever finished and the settings row
  of the column asked about was created at least seven days ago, both again
  measured in either direction: a clean-up whose every call fails never
  starts a run. The setup page shows it in its overview; by hand it is in
  `settings.read` (recipe below). Then nothing clears away what has run out: expired requests
  and expired drafts stay as dead rows, and versions that went stale keep
  their Markdown. From 2.1 on, e-mails stay unconfirmed as well, their activities stay in the
  environment, and a delivery that broke off stays `pending`. A call that fails is an exception. With the plug-in trace log
  of the environment set to "Exception" or "All", its entry names the code
  and, for `INTERNAL`, the type name of the exception, never content. Until the
  cause is fixed, a bulk-delete job of your own on "`ayonto_expireson` is in
  the past" removes the dead rows (checklist 5.1). It does not empty stale
  copies or the copies of a protected column; only `cleanup.run` does.
- **Reassigning the records of somebody who leaves.** The plug-in refuses every
  change to a row that is not its own, assigning included. Request rows the
  person left behind can stop "reassign records". They are dead ten minutes
  after they were created: delete the dead rows of that user first, then
  reassign (contract §6.4).
- **Who gets past the plug-in.** Whoever holds `prvBypassCustomBusinessLogic` or
  the older `prvBypassCustomPlugins` can write rows without any step of the
  plug-in running. Which roles of the environment hold them is a point of the
  checklist (7.14). Give neither privilege to another role.
- **Formatting leaves the host record alone.** Bold or italic does not change
  the plain text, so the form saves nothing: no `modifiedon`, no audit entry on
  the host record, no flow. Who formatted last is in the field state only.
- **Plug-in trace log.** The plug-in writes no content into it. Whether the
  environment keeps entries at all is its own setting.
- **Switching formatting off deletes nothing.** The formatted version of a field stays in
  the table. It goes the way described under "Removing text from outside": once the text
  has changed and the field was read after that. With mentions off as well the control
  reads no version any more, so the copy stays; a deletion run has to send `field.read`
  itself. A version without formatting is another matter: it holds no text, only the names
  and ids of the people mentioned, and does not go stale (contract §8.1, F84).
- **Who sees a notification.** An e-mail is an activity in the environment until its
  sending is confirmed: owned by SYSTEM, without a regarding record, with the name of the
  record in the subject. Who may read all e-mails there sees it. It never holds text of
  the field. Whoever finds that too much sets a subject and a body of their own without
  `{{record}}` (contract §7). The step `delivery` asks for the confirmation when a clean-up
  triggers it, and deletes the activity afterwards. If the environment refuses to delete it,
  it stays, and an administrator has to remove it by hand (contract §8.3).
- **Who sees the history of mentions.** Every mention stays as a row, with the texts that
  went out. Only somebody who may read the whole table reads it.
- **Before switching sharing on** (`mentions.share.enabled`). Dataverse can pass a share on
  to child records. The setting `Share` of each relationship of the host table decides
  that, and `Unshare` decides whether taking it back reaches them too. Then a mentioned
  person reads more than the one record, also records whose author could not have shared
  them. The plug-in checks neither. The setup page names the tables of the first level that
  `Share` or `Reparent` reaches; it says nothing about `Unshare` or about what lies further
  down. Look at the relationships first (contract §10.2, §14 no. 15).
- **Before uninstalling, and before going back to 2.0,** in this order:
  1. Switch the mentions of every column off, or the columns. Otherwise new shares are
     granted while the old ones are taken back.
  2. Wait until no delivery is under way.
  3. Send `shares.revoke` until the answer is `done`. Afterwards nobody knows which shares
     came from the tool.
  4. Send `cleanup.run` until no mention has the e-mail status `sending`. A new run starts
     60 minutes after the last one at the earliest. All in all it takes a good 73 hours at
     most.
  5. Only before uninstalling: take the control off the forms and remove what was built on
     the table.

  The setup page leads through this under "Help". For the case that it does not open, the
  guide has a script for steps 2 to 4
  ([`../docs/INSTALLATION-2.0.de.md`](../docs/INSTALLATION-2.0.de.md#deinstallieren)). What
  stays behind after an uninstall, and what removes it, is listed in the contract (§8.3).
  A plug-in of 2.0 cannot read settings that were saved with 2.1: those columns are
  switched off until they are saved again.

### Sending a request by hand

The setup page changes settings, cleans up and takes back shares. This is the way without
it. Every request is a row of `ayonto_text`, so the browser console of the
model-driven app is enough and no other tool is needed. The contract calls this
"das Rezept".

Open the app as a user with the role **Ayonto Text – Verwaltung** (for
`settings.read` and `cleanup.run` the role **Ayonto Text – Benutzer** is
enough). Open the developer tools of the browser, pick the top frame of the page
in the console, and paste this helper once:

```js
async function ayontoRequest(requestKind, columns) {
  const id = crypto.randomUUID();
  const row = Object.assign({
    ayonto_textid: id,
    ayonto_key: "r|" + id,
    ayonto_name: "r|" + id,
    ayonto_kind: 141440006, // request
    ayonto_schemaversion: 1,
    ayonto_requestkind: requestKind,
  }, columns);
  await Xrm.WebApi.createRecord("ayonto_text", row);
  const answer = await Xrm.WebApi.retrieveRecord(
    "ayonto_text", id, "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result");
  Xrm.WebApi.deleteRecord("ayonto_text", id);
  return {
    status: answer.ayonto_requeststatus, // 141440002 done, 141440003 rejected
    code: answer.ayonto_errorcode,
    result: answer.ayonto_result ? JSON.parse(answer.ayonto_result) : null,
  };
}
```

The six columns in the helper are the same for every request (contract §6.3).
Send nothing but them and the columns of the request kind: any other attribute
is refused. Table and column are logical names in lower case.

**Take a column in** (`settings.save`, 141440010):

```js
await ayontoRequest(141440010, {
  ayonto_recordtable: "account",
  ayonto_sourcefield: "description",
  ayonto_data: JSON.stringify({ enabled: true }),
});
// { status: 141440002, code: null, result: { version: 1 } }
```

`ayonto_data` always carries the complete settings (contract §9.2). What is
missing gets its default, so `{ enabled: true }` takes the column in with the
defaults. To change one value later, read first and send everything back,
`templates` included, with `ayonto_version` set to the `version` that was read (leave it
out for a column without settings: Dataverse refuses `0`);
`VERSION_CONFLICT` then says that somebody else saved in between. Without the
administration role the answer is `ADMIN_REQUIRED`; for a column with column
security it is `COLUMN_NOT_SUPPORTED`.

**Switch a column off** (read, change `enabled`, send everything back):

```js
const target = { ayonto_recordtable: "account", ayonto_sourcefield: "description" };
const read = await ayontoRequest(141440001, target);
const settings = read.result.settings;       // complete, but for the templates
settings.templates = read.result.templates;
settings.enabled = false;
await ayontoRequest(141440010, Object.assign({
  ayonto_version: read.result.version,
  ayonto_data: JSON.stringify(settings),
}, target));
// { status: 141440002, code: null, result: { version: 2 } }
```

`ayonto_data` is never a partial update. `{ enabled: false }` alone would
switch the column off as well, and put every other setting back to its
default: templates, hosts for images and the texts of the notifications would
be gone. Switching off deletes no row, and it works for a column that is no
longer supported, too: the column security is asked about only when `enabled`
is true.

**Switch mentions on, with e-mail** (the same way: read, change, send everything back):

```js
const target = { ayonto_recordtable: "account", ayonto_sourcefield: "description" };
const read = await ayontoRequest(141440001, target);
const settings = read.result.settings;
settings.templates = read.result.templates;
settings.markdown.enabled = true;            // false: plain text with mentions
settings.mentions.enabled = true;
settings.mentions.email.enabled = true;
settings.mentions.email.senderQueueId = "00000000-0000-4000-8000-000000000001";
await ayontoRequest(141440010, Object.assign({
  ayonto_version: read.result.version,
  ayonto_data: JSON.stringify(settings),
}, target));
```

In-app notifications are on as soon as mentions are; e-mail is not. The queue is named by
its id, in lower case and without braces. If the column, its mentions and their e-mail are
all on, the id has to be there, otherwise the answer is `SETTINGS_INVALID`. The plug-in does
not ask whether the queue exists or its mailbox is approved for sending. The setup page
shows what Dataverse says about both; whether an e-mail arrives, only a mention shows. All settings, their defaults and ranges are in the contract (§9.2), the
placeholders of the texts in §10.3. `mentions.teams` does nothing without the solution for
Teams, which follows after 2.1.

**Read the settings** (`settings.read`, 141440001):

```js
await ayontoRequest(141440001, {
  ayonto_recordtable: "account",
  ayonto_sourcefield: "description",
});
// { status: 141440002, code: null, result: { enabled: true, version: 1,
//   markdown: {...}, mentions: {...}, images: {...}, templates: [], limits: {...},
//   cleanup: { lastRunOn: null, due: true, overdue: false },
//   admin: true, settings: {...} } }
```

For a column that was never taken in, the answer has the same fields: `enabled`
is false, `version` is 0 and the settings are the defaults. `settings` and
`overdue` come only with the administration role.

**Clean up** (`cleanup.run`, 141440011):

```js
await ayontoRequest(141440011, {});
// { status: 141440002, code: null, result: { state: "finished", deleted: 12, emptied: 1 } }
```

`running` means the run is not through: wait ten seconds and send again.
`skipped` means no run was due because the last one began less than 60 minutes
away, in either direction, or another call has just worked. `finished` means
this call ended the run. A call that fails changed nothing.

**Take back the shares of mentions** (`shares.revoke`, 141440013), with the role
**Ayonto Text – Verwaltung**:

```js
await ayontoRequest(141440013, {});
// { status: 141440002, code: null, result: { state: "done", revoked: 12, kept: 1 } }
```

It works on all tables and columns, up to 50 shares with each call. `running` means there
may be more: send again. `kept` counts shares somebody has extended since; they stay as they
are. Switch mentions off first, or new shares follow.

If every call ends with `INTERNAL`, the environment refuses to take one of the shares back,
and the whole call is rolled back with it. No row changes, and the next call fails at the
same place. The cause is usually a plug-in of somebody else on the message `RevokeAccess`;
the plug-in trace log names it, if it is switched on. The rows concerned have
`ayonto_sharestatus` on `granted` (141440004). Switch the step of that plug-in off, send
again until the answer is `done`, and switch it on again. A table, record or person that was
deleted is no such case.

What else can come back:

- A request the plug-in rejects comes back like any other: `status`
  141440003 and the reason in `code`. The helper returns it, and no promise
  is rejected.
- Only an exception is a rejected promise: the guard of the table refused the
  row, or the plug-in failed. Nothing was stored then, and the message
  contains `AYONTO_TEXT|<CODE>|<detail>` (contract §6.12).
- `status` without a value means the plug-in is not active: the row was stored
  as it was sent, and nothing was done.
- The helper deletes its request row. A row that is left behind is dead after
  ten minutes and holds no content.

## Three things the packer will not tell you

Each of these packs cleanly, imports cleanly, and leaves something out. They are
guarded by `.github/scripts/check-solution-source.py`, which runs before every
release build.

1. **An entity folder that no `RootComponent` mentions** packs without the table.
   There is no warning anywhere.
2. **A non-empty `<Entities />` in `Customizations.xml`** makes SolutionPackager
   drop the Entities folder entirely. The element has to be present and childless.
3. **A `SavedQueries/` folder** is read by nothing. Views belong inside
   `<SavedQueries>` in `Entity.xml`, and a table whose views live in a folder
   ships with no view at all.

A hand-written `RibbonDiff.xml` is a fourth: the packer answers it with a
`NullReferenceException` that names only the entity it was processing.

**The name of the plug-in's file is a fifth, and it looks like a defect of the
tool.** For the assembly the solution project references, the packer looks under
`src/PluginAssemblies` for a `*.dll.data.xml` with the same full name, and copies
the assembly beside it *under the assembly's own file name*. `<FileName>` therefore
ends in `Ayonto.Mention.Ingest.dll`. An export writes the name without the dots;
with that one the packer reports that it cannot find the file. The source checker
expects the name with dots.

**A missing `<WebResources />` in `Customizations.xml` is a sixth.** The packer then
puts the files under `src/WebResources` into the package, registers none of them and
reports nothing. The element has to be there and childless, like `<Entities />`.

## Conventions

| Setting                      | Value           |
| ---------------------------- | --------------- |
| Solution unique name         | `AyontoMention` |
| Publisher                    | `Ayonto`        |
| Publisher prefix             | `ayonto`        |
| Publisher choice value prefix | `14144`         |
| Code component                | `Ayonto.AyontoMentionControl` |
| Table (current)               | `ayonto_mention`, **UserOwned**, from v1.1.0 |
| Table (product)               | `ayonto_mentionevent`, **Organization-owned**, derived from the legacy export — **imported and accepted** by the real environment as part of `v1.1.0.2` managed |
| Alternate key                 | `ayonto_mentionevent_ak_eventid` on `ayonto_EventId` — the uniqueness the ingest's idempotency rests on, **newer than that import**; `2.0.0.0` with this key went into one development environment, where its state was not checked |
| Table (tool, 2.0)             | `ayonto_text`, **UserOwned**, generated from its data contract — imported into one development environment with `2.0.0.0` |
| Alternate key                 | `ayonto_text_ak_key` on `ayonto_Key` — the row key |
| Security roles                | `Ayonto Text – Benutzer` and `Ayonto Text – Verwaltung`, privileges on `ayonto_text` only, `Basic` depth only |
| Plug-in assembly (2.0)        | `Ayonto.Mention.Ingest`, version `1.0.0.0` in every release, signed, with one registered type and six steps on `ayonto_text`, five of them synchronous — imported into one development environment with `2.0.0.0`, which had the five |
| Ownership, as solution XML spells it | `<OwnershipTypeMask>OrgOwned</OwnershipTypeMask>` — the serialization of the `OrganizationOwned` model; v1.1.0.1 wrote the model's name instead and the real import rejected the table with `0x80044150` ([why](../docs/server-architecture.md#the-product-event-table)) |

**The choice value prefix is taken from the publisher that already exists.**
Dataverse derives the values of choices created under a publisher from it, and
`pac solution init` picks a new one every time it runs — so without fixing it,
the same publisher would arrive at an environment wearing a different number in
each release. It therefore has to be fixed, and it is not this repository's to
invent: an `Ayonto` publisher is already in productive use with `14144`, and a
solution naming a different number for the same publisher would be asking to
change it.

v1.0.0 shipped `45013`, chosen here before that was known. From v1.0.1 the
existing publisher is what this follows; **v1.0.0 stays as published** and is not
rewritten. The release packaging sets `14144` and the package checker enforces it.

It has to stay the same from here on. When the real solution and publisher are
exported from a Dataverse environment into this tree, the exported publisher must
carry `14144` too. If an environment ever turns out to hold an `Ayonto` publisher
with a different prefix, **stop and reconcile deliberately** — do not quietly
change either side, because the value is part of how existing choices keep their
meaning.

The choices of `ayonto_text` have been in the package since 2.0, and their values are
derived from the prefix above.

**The component name is also a coexistence decision.** The productive legacy
mention control occupies `Ayonto.MentionControl` under this same publisher, and
the two are not versions of one another: this one requires `recordId`,
`recordTable` and `mentionMetadata`, which the legacy contract has no place for,
and a code component may gain optional properties in a later version but not
required ones. So this product is `Ayonto.AyontoMentionControl` — same vendor
namespace, its own name, no version number baked into it — and both controls can
be installed in one environment and put on one form.

## What this solution owns, and what a host solution owns

Ayonto Mention ships as a **reusable base solution**. An application that wants
mentions installs it and then depends on it. That split is not packaging
convenience — it follows from how solutions are built, and it decides what may
ever appear in this tree.

| `AyontoMention` (this solution) | The host application's own solution |
|---|---|
| the code component | its business tables and text columns |
| the central event ledger and its keys | **one companion metadata column per mention-enabled text column** |
| the plug-in package, assembly and types | the form bindings to the code component |
| later: the security components the ledger needs — **none ship in v1.1.0** | the concrete SDK message processing steps on its source tables |
| later: dispatcher and per-channel delivery state | the mapping from each text column to its companion column |

**This solution cannot predeclare host-specific companion columns.** A column is
a component that lives inside a table — *"Except for choice columns, all other
columns can't exist outside of a table"*
([Solution concepts](https://learn.microsoft.com/en-us/power-platform/alm/solution-concepts-alm)).
Carrying columns for tables a solution names while it is built is ordinary, and
it is what the host solution does for its own. What a reusable base solution
cannot do is name a host table that has not been chosen yet: this one is built
before it knows which application will use it. The host knows its own tables
exactly, so the columns belong there, in the solution that already owns the table
they sit on.

The plug-in *types* belong here; the *steps* that register them against a host's
table belong to the host. A step is the registration — there is no half of one —
and Microsoft describes this arrangement directly: a solution may contain a step
while *"another solution containing the assembly is already installed"*
([Register a plug-in](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/register-plug-in)).

The reasoning in full, including why the ingest is an asynchronous plug-in step
rather than a flow per table, is in
[`../docs/server-architecture.md`](../docs/server-architecture.md).

## Rules

- **Do not hand-author table metadata in this tree.** `Entity.xml` and
  `Relationships.xml` come from a real Dataverse export and are copied, not
  written. Hand-written metadata drifts from the schema and breaks import.

  **`ayonto_MentionEvent` is the one documented exception, and it is worth
  knowing why before trusting it.** That table has never existed in a Dataverse
  environment, so there was no export to copy: the development environment
  cannot run the tooling that would have created it there, so the table reaches
  Dataverse the other way round — described here and created by the managed
  import.

  It is still not typed by hand. `tools/powerplatform/generate-mentionevent-entity.py`
  derives it from `ayonto_Mention/Entity.xml` — this repository's own real
  export — substituting names, labels, lengths and requirement levels and
  nothing else. The two column shapes the legacy table does not have, whole
  number and two options, are reproduced verbatim from Microsoft's own published
  solution exports, named in that script.

  What no export could supply is marked `UNVERIFIED` there: no public Dataverse
  export of an *organization-owned* custom table exists, so the ownership column
  and the organization relationship are reasoned from Microsoft's table
  reference rather than copied. **The managed import into a real environment is
  what decides whether that reasoning was right.** A local SolutionPackager
  build proves the file packs, not that Dataverse accepts it. If the import
  fails, correct the derivation from the real import error — do not patch the
  generated XML by hand, or the next regeneration silently undoes the fix.
  Solution-level packaging metadata — unique name, display name, version, root
  components — is a different thing and may be edited deliberately.

  **`ayonto_Text` and the two roles are the second exception, for the same
  reason and by the same means.** No environment had them when they were written, and
  `tools/powerplatform/generate-text-entity.py` derives them from this
  repository's own export and from Microsoft's published solution exports, named
  in that script: the choice, date-and-time and role shapes are copied from
  there. The table is user-owned like the export it is derived from, so nothing
  about ownership had to be reasoned. What decides whether the derivation is
  right is, again, the import; one development environment has accepted `2.0.0.0`.

  **The registration of the plug-in is the third.** When it was written, the assembly had
  never been registered in an environment, so there was no export of it either.
  `tools/powerplatform/generate-plugin-registration.py` writes it in the shape of
  the published solution exports named there, with identifiers assigned once and
  pinned in the script. They never change: Dataverse knows a step by its
  identifier, and a new one would leave the old step registered beside it.
- The control is contributed by the PCF project in [`../pcf`](../pcf) and is
  referenced from the solution project rather than copied here.
- Keep this tree customer-neutral: no tenant or environment IDs, no connection
  IDs, no real user or customer data. See [`../CONTRIBUTING.md`](../CONTRIBUTING.md).

## Unvalidated: what happens where the legacy solution is already installed

The table this package installs carries the same logical name as the one the
legacy `AyontoPcfControls` solution installs, under the same publisher. In an
environment that already has that solution, two managed solutions would then
relate to one table.

**Whether that is safe has not been tested, and this file does not claim it is.**
Managed solution layering has rules for this, and rules are not the same as
evidence. Before this package is imported anywhere that matters, the following
need answers from a real environment:

| | To validate |
|---|---|
| A | Import into a clean environment with no legacy solution present |
| B | Import into an environment where `AyontoPcfControls` and its `ayonto_mention` already exist |
| C | Whether import order changes the outcome |
| D | How the two managed solutions layer over the shared table |
| E | What uninstalling either one does to the table and to the data in it |
| F | Whether a solution that declares a dependency on the legacy table still has it satisfied afterwards |
| **G1** | **Coexistence** — what privileges users on this table *actually* have while the legacy solution is still present, and that importing v1.1.0 does not break the legacy deployment merely by arriving |
| **G2** | **Post-cutover** — once the trusted ingest exists: ordinary users can save host records *without* direct ledger `Create`/`Update`/`Delete`, the trusted writer creates validated events, and direct user mutation of the ledger is denied |

G is split because the two halves happen at different times and must not be run
together. **G1 observes and changes nothing.** It goes first, because what a
migrating environment currently permits is not knowable from here — and the
legacy control's own writes may depend on it. **G2 is the cutover**, and it is
the point at which privileges actually change.

Neither security change is implemented now. The eventual owner value for a
server-written row is **not decided here** either; it belongs to the server
implementation and to G2.

Until those are answered, treat B through G2 as open. The safe sequence is a clean
environment first.

### How to read the overlap with the legacy solution

Not "guaranteed safe", and not "unsupported" either. Dataverse layers managed
solutions at component level, and for a table the behaviour is *top wins*;
Microsoft's own advice is to *"construct a solution that follows best practices
so that your solution won't interfere with other solutions"* and points at
segmented solutions
([Solution layers](https://learn.microsoft.com/en-us/power-platform/alm/solution-layers-alm)).

What that leaves is a **migration and coexistence proof**, to be run in a real
environment, which decides the migration sequence. The package is not being
changed to avoid taking that test.

## What this solution does not carry

No flows, no connection references, no environment variables. The import asks for
no connection, because nothing in it needs one.

It carries two security roles, and they are about `ayonto_text` only. No role for
`ayonto_mention` or `ayonto_mentionevent` ships, and what is said above about the
privileges on those tables is unchanged.

It carries one plug-in assembly, `Ayonto.Mention.Ingest`, and registers one type of
it, the plug-in that guards and serves `ayonto_text`, with six steps on that
table. The sixth delivers the mentions of 2.1. The step on Restore is held back
(contract §6.2). No step on any other table
ships.

No bulk-delete job comes with the solution. Such a job can be put into a
solution, but what an uninstall does with it is not documented, and an imported
job runs at once (contract §13, F10; checklist 6.3). Rows past their expiry are
dead, not deleted; the plug-in removes them
when a control sends `cleanup.run`, and an administrator may run a job of their
own on "`ayonto_expireson` is in the past" in addition (contract §8).

**The server-side ingest is in the assembly and not registered.** It is implemented
and unit-tested in [`../server`](../server/README.md), and its type shares the
assembly with the plug-in of the tool table, so its code is in the package. No type
and no step of it is registered, and an unregistered type is run by nobody. The
package checker refuses a package that registers it
(`PLUGIN_ASSEMBLY_REQUIRED`).

So: this package installs the table the ingest writes to, and runs nothing that
writes to it. The dispatcher and the delivery channels that
[`../docs/server-architecture.md`](../docs/server-architecture.md) describes for the event
ledger remain designed and unbuilt. The mentions of 2.1 do not use them: they are delivered
from `ayonto_text`. Nothing is delivered in Teams yet; that needs a solution of its own
(contract §10.4).
