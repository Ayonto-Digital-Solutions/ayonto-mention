# Server-side ingest

The plug-in that turns a saved record into `ayonto_mentionevent` rows.

```
server/
├── Ayonto.Mention.Ingest/        # the plug-in assembly, net48
├── Ayonto.Mention.Ingest.Tests/  # its unit tests, net48, no Dataverse
├── Ayonto.Mention.Core/          # the SDK-free sources of the ingest, compiled again without the SDK
└── Ayonto.Mention.Core.Tests/    # the tests of those sources, on a current runtime, anywhere
```

The reasoning behind the design — why the ingest is an asynchronous plug-in step
rather than a flow, why the host registers it, what the server may and may not
believe — is in [`../docs/server-architecture.md`](../docs/server-architecture.md).
This file is about the code and about what still has to happen in an environment.

**Since 2.0 the assembly carries a second plug-in type**,
`Ayonto.Mention.Ingest.TextRequestPlugin`: the request plug-in of the tool table
`ayonto_text`. It shares the assembly and the JSON reader with the ingest and nothing
else — no table, no registration. It has [its own section](#20-the-request-plug-in-of-ayonto_text)
at the end of this file; everything before that section is about the ingest and is
not changed by it.

## What is built, and what is not

| | |
|---|---|
| The ingest pipeline, to the point of creating an event row | **implemented, unit-tested** |
| `ayonto_EventId` uniqueness, so two concurrent jobs cannot write one event twice | **in the solution source** as an alternate key; part of `2.0.0.0`, which one development environment has imported, **its state there was not checked** |
| Strong-named assembly, which registering a standalone assembly requires | **done**, and the identity is pinned by a test |
| Packaging the assembly into the `AyontoMention` solution | **done** — the assembly is built into every package, see [Packaging](#packaging); imported into one development environment with `2.0.0.0` |
| Registering the two steps on a host table | **host-owned**, and nothing here can do it |
| A dispatcher for the event rows | **not started.** The mentions of 2.1 do not need one: the [request plug-in](#20-the-request-plug-in-of-ayonto_text) delivers them |

The ingest sends no notification, and nothing of it has run in a Dataverse environment. The tests prove the rules; they cannot prove the platform.

## The shape of the code

Nothing decides anything inside `Execute(IServiceProvider)`. The plug-in takes the
platform apart; everything that has a rule in it is a class that can be handed
fakes.

| | |
|---|---|
| `MentionIngestPlugin` | `IPlugin`. Checks the registration, reads the step's mapping, lifts the trusted values and the images out of the context, opens the SYSTEM service |
| `MentionIngest` | The order of the work: unchanged check, payload, configuration, recipient, idempotency, row |
| `Configuration/StepConfiguration` | The step's unsecure configuration, `sourceField=metadataField` per line |
| `Payload/CompanionPayloadParser` | The companion payload, treated as a claim throughout |
| `Json/JsonReader` | A strict RFC 8259 reader, written here rather than taken from a package |
| `Text/MentionSpans` | Whether a stored position still reads as a whole mention — the server's copy of the control's own rule |
| `Notifications/NotificationConfigurationResolver` | The authoritative configuration, from published `FormXml`, failing closed on disagreement |
| `Recipients/SystemUserDirectory` | The claimed recipient, resolved against `systemuser` |
| `Ledger/MentionEventLedger` | The one table this writes, the idempotency lookup, and the duplicate-key answer |

### Idempotency is a constraint, not only a check

Looking for an existing event and then creating one are two operations. Two
asynchronous jobs for the same episode — a double save, a retried system job — can
both look, both find nothing, and both write. That notifies somebody twice, which is
the one thing `eventId` exists to prevent, and no amount of querying closes the
window.

So `ayonto_EventId` carries a **Dataverse alternate key**, which is how the platform
spells a uniqueness constraint on a column, and the second write is refused by the
database rather than by hope. One column is enough because it is already the
contract: an event identifier names one episode for one recipient, so it names one
row. The same constraint is what makes the documented conflict rule real — a second
row under a taken identifier cannot be written at all.

The handler then has to hear the refusal rather than fail the job over it:

| Create refused with | Meaning | What the ingest does |
|---|---|---|
| `DuplicateRecordEntityKey` `0x80060892` | "Entity Key {0} violated. A record with the same value for {1} already exists." | re-read, then the ordinary rule |
| `CrmSQLUniqueIndexOrConstraintViolation` `0x80073002` | *some* unique index or constraint was violated | **propagates** |
| anything else | a privilege error, a timeout, an unexpected fault | **propagates** |

One code, and it is the specific one. `0x80073002` is deliberately not treated as
idempotency: it says only that some unique constraint was violated, which is a
broader statement than "this event identifier is taken", and reading it as the
narrower one would let a genuine storage problem end a system job successfully having
recorded nothing. Whether a real race on this key can surface that way instead is a
question only a real environment can answer, and it is listed as one below.

Re-reading and applying the same rule is what keeps the outcome identical whoever
won the race: the same identity is a replay, a different one is `event_id_conflict`.
The narrowness is the point — an ingest that read every fault as idempotency would
report success for a notification it never recorded.

The key is in the solution source and both checkers require it, so a build cannot
lose it quietly. It is newer than the `v1.1.0.2` managed import that proved the table
itself. `2.0.0.0`, which has it, went into one development environment, and
**nobody checked there whether the key is active**.

### The assembly is strong-named

Microsoft: *"If you don't use the dependent assemblies capability, you must sign
assemblies before you register them with Dataverse"*, and the route this assembly is
on is the standalone one — the solution project's tooling knows `PluginAssemblies`
and their registration configuration, and nothing about plug-in packages. Without a
strong name the assembly could not be registered at all, and the package checker
refuses a package whose assembly carries no signature.

`Ayonto.Mention.Ingest.snk` is therefore committed, and it is **not a secret**. A
strong name is an identity, not an authentication: anybody can generate a key and
sign their own assembly, and Microsoft is explicit that a strong name carries no
trust guarantee. What it does carry is the stable
`name, version, publicKeyToken` that Dataverse registers an assembly under — which
is exactly why it has to be the same key in every build, and therefore why it lives
in the repository rather than in a build secret. `AssemblyIdentityTests` pins the
resulting token, so regenerating the key is allowed and doing it unnoticed is not:

```
Ayonto.Mention.Ingest, Version=1.0.0.0, Culture=neutral, PublicKeyToken=0e66244ba4f12435
```

### Two services, and which is which is the security design

The plug-in opens exactly two, and the difference between them is what separates
resolving a recipient from authorizing one.

| | Service | Why |
|---|---|---|
| `SystemFormSource` | `CreateOrganizationService(null)` — SYSTEM | The published configuration is **product** state. Read through the saving user's roles, the same field would resolve a configuration for one colleague and none for another, and the difference would be frozen into a durable row somebody else is notified from |
| `MentionEventLedger` | SYSTEM | An ordinary user must be able to save a host record without holding `Create` on the event table. This is the privilege the whole design exists to take away from them |
| `SystemUserDirectory` | `CreateOrganizationService(context.InitiatingUserId)` | **The recipient lookup is an authorization**, not a lookup |

That last row is the point. Anybody who may write the source text may write any
identifier into the companion column, so "is this a real, enabled user" is only half
the question — "may the person who saved this record name that user at all" is the
rest of it, and SYSTEM would answer yes to both for anybody in the environment. Asked
in the initiating user's context, a recipient they cannot see simply does not resolve,
and no event is created.

`InitiatingUserId` rather than `UserId`: the documented difference is that `null`
"indicates the SYSTEM user" and `Guid.Empty` "the same user as
`IPluginExecutionContext.UserId`". The actor is whoever caused the operation, and a
step registered to run as somebody else must not widen what that actor can reach.

### What makes somebody a recipient

The server is the authority, and it enforces the same eligibility the control's own
lookup does rather than trusting that the lookup was used at all:

| | |
|---|---|
| resolvable in the initiating user's context | else **Unknown** |
| `isdisabled` is `false` | missing or unreadable → **Unknown**; `true` → **Disabled** |
| no `applicationid` | an application user is an identity for code → **Ineligible** |
| `accessmode` is neither 3 nor 4 | Support User and Non-interactive are not people → **Ineligible** |

Every value the decision needs has to be readable; silence refuses rather than
defaults. No e-mail address is read and none is required: whether a mailbox exists is
a delivery question for the dispatcher, and Teams and in-app notification need none.

The two access-mode numbers mirror
`pcf/src/services/dataverseUserSearchService.ts`, deliberately rather than
independently: a person the editor could never have picked must not become a recipient
because a payload named them. Confirming the numeric mapping against a real
environment's `systemuser_accessmode` choice is one of the proofs below.

### Why the tests run on Windows

The assembly targets **net48**, because a Dataverse plug-in must target .NET
Framework and [4.8 is what Microsoft recommends for new
work](https://learn.microsoft.com/power-apps/developer/data-platform/supported-customizations).
`Microsoft.NETFramework.ReferenceAssemblies` is what lets it *compile* anywhere,
including the Ubuntu runner; running a net48 test assembly needs the .NET Framework
runtime, which exists only on Windows. So CI builds and tests this project on a
Windows runner while the rest of the workflow stays on Ubuntu.

Testing the same sources on a modern runtime was the alternative. It would mean
taking the Dataverse SDK from `Microsoft.PowerPlatform.Dataverse.Client` — the only
package that ships a `Microsoft.Xrm.Sdk` for .NET 8 and later — whose dependency
tree currently carries a known high-severity advisory. Testing the assembly that
ships, on the framework it runs on, is worth one runner.

```
dotnet build server/Ayonto.Mention.Ingest/Ayonto.Mention.Ingest.csproj -c Release   # anywhere
dotnet test  server/Ayonto.Mention.Ingest.Tests/Ayonto.Mention.Ingest.Tests.csproj  # Windows
dotnet test  server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj      # anywhere
```

### What can be tested anywhere

That rejection stands for the code that talks to Dataverse. It does not cover the
rest, and the rest is most of the logic: the text rules, the payload parser, the
JSON reader, the step and notification configuration. None of it references the
SDK, so none of it needs the package the paragraph above turns down.

`Ayonto.Mention.Core` compiles exactly those files a second time, as a
`netstandard2.0` library with no SDK reference, and `Ayonto.Mention.Core.Tests`
runs their tests on a current runtime. Neither project owns a source file: both
link the files of the two net48 projects, so there is one copy of every rule and
every test. The plug-in assembly is not touched — it still compiles all of its own
sources into the one assembly Dataverse registers.

What this buys is a server test run before a push on a machine that is not Windows,
and a server test run in the release workflow, which is on Ubuntu and until now
tested nothing of the server on a tag. The Windows run of the full suite remains
the proof for what ships.

Both projects include by exclusion. Every source file and every test file is part
of them unless it is named under `SdkBound` in the project file, so a new file is
tested everywhere from the start, and giving it an SDK dependency is a line
somebody has to write. A file that takes that dependency without the line breaks
the `Ayonto.Mention.Core` build.

**The SDK is pinned in [`global.json`](../global.json)**, to the version the packages
were proved with, and it does not roll forward. Inside the repository `dotnet` uses
exactly that SDK or refuses to run, so install it side by side with any newer one.
That is deliberate: a newer SDK on the machine is exactly what broke the release
runs from December on, when the runner image's SDK 11 won over the 10.0.401 the
workflow had installed. Both workflows install from `global.json`, and
`.github/scripts/test_dotnet_sdk_pin.py` fails if any of them names another version.

## Packaging

**The assembly is in the solution package, and the ingest is not registered.** The
solution project references `Ayonto.Mention.Ingest.csproj`, so every package carries
the assembly, built from the source beside it. What the package registers is one of
its two plug-in types: `TextRequestPlugin`, with six steps on `ayonto_text`
([its own section](#20-the-request-plug-in-of-ayonto_text)). `MentionIngestPlugin` is
code in the same file and nothing more: Dataverse is not told about the type, so no
step can name it.

### How the assembly gets in

Three things have to agree, and the build stops when one of them does not:

1. **The framework.** `AyontoMentionSolution.cdsproj` targets `net48`, like the
   assembly. `pac solution init` writes `net462`, and NuGet refuses the reference
   from there (`NU1201`).
2. **The registration.** For the assembly it is given, SolutionPackager looks under
   `powerplatform/src/PluginAssemblies` for a `*.dll.data.xml` with the same full
   name: name, version, culture and public key token. Without one it says
   `Unable to find assembly registration configuration`.
3. **The file name.** It copies the assembly beside that file under the assembly's
   own name, `Ayonto.Mention.Ingest.dll`, and then reads the file `<FileName>` names.
   An export writes that name without the dots. With the name an export writes the
   build ends in `Cannot find required file`.

This section used to call the second message a confirmed defect of the tooling. It is
none. The registration was missing, and nothing said that it may come from anywhere
but an export.

`tools/powerplatform/generate-plugin-registration.py` writes the registration and the
steps from the data contract, with identifiers assigned once and pinned in the script.
The assembly itself is never committed. Three checks hold them together:
`check-solution-source.py` compares the source with the contract,
`test_plugin_registration.py` compares the contract with this project's version and
key, and `check-release-package.py` opens the assembly in the package and compares the
name it carries with the one it is registered under, and asks for its signature.

**The assembly version stays `1.0.0.0`.** It is part of the full name, and so of the
registration and of every step. The number that says which release this is, is the
solution version. That an update replaces the assembly while its own version stays
the same is an assumption until an environment has shown it (checkpoint 9.5 of
[`docs/ZIELUMGEBUNG-PRUEFLISTE.md`](../docs/ZIELUMGEBUNG-PRUEFLISTE.md)).

### What the ingest still needs

1. Its type in the registration, beside the one that is there. The generator writes
   one type today, and both checkers accept exactly that one.
2. The expectation of the package checker: `PLUGIN_ASSEMBLY_REQUIRED` in
   `check-release-package.py`. The flag alone opens nothing. What stands behind it was
   written for an assembly that is the ingest's alone.
3. An import that shows it.

Until then no host can register the steps below. They would name a type that no
environment knows. Steps of the ingest never come with this solution: a step names a
host table, and this solution is reusable.

## The registration a host has to make

Two steps per mention-enabled source table, registered against the plug-in type
this solution supplies. The steps belong to the **host** solution: a step names the
host's own table, and this base solution is reusable and must never contain a
customer's table name.

Plug-in type: `Ayonto.Mention.Ingest.MentionIngestPlugin`

### `Update`

| Setting | Value |
|---|---|
| Message | `Update` |
| Primary entity | the host source table |
| Stage | **PostOperation** |
| Execution mode | **Asynchronous** |
| Filtering attributes | **only** the companion metadata columns |
| Pre image | alias `PreImage`, the companion metadata columns |
| Post image | alias `PostImage`, the source text columns **and** the companion metadata columns |
| Unsecure configuration | the mapping, below |

### `Create`

| Setting | Value |
|---|---|
| Message | `Create` |
| Primary entity | the host source table |
| Stage | **PostOperation** |
| Execution mode | **Asynchronous** |
| Post image | alias `PostImage`, the source text columns **and** the companion metadata columns |
| Unsecure configuration | the same mapping |

`Create` has no pre image, because there is nothing before a record exists.

**The image aliases are exactly `PreImage` and `PostImage`.** The handler refuses a
registration that names them anything else, and says so rather than finding no
columns and doing nothing.

### The unsecure configuration

One mapping per line, `sourceField=metadataField`, lower-case logical names. Blank
lines and `#` comments are skipped. Several mention-enabled columns on one table are
ordinary:

```
description=ayonto_descriptionmentions
ayonto_notes=ayonto_notesmentions
```

Refused, each with a message naming what was declared: an empty configuration, a
line that is not a mapping, a name that is not a logical name, a source column
mapped twice, one companion column claimed by two source columns, and a column
mapped to itself.

**Nothing else belongs in it.** No notification text, no e-mail address, no
recipient. Notification configuration is resolved server-side from published form
metadata per record table and source field; a recipient is resolved against
`systemuser`. Putting either here would make a step registration into delivery
authority.

### Why the mode is not negotiable

A synchronous PostOperation step runs inside the database transaction, and an
exception there rolls the whole transaction back — which would let a notification
defect refuse somebody's business record. Registered asynchronously the record is
already saved and durable before any of this code runs.

The handler holds the line from its side: registered asynchronously it **throws** on
a registration mistake, so the system job fails visibly; registered synchronously it
**traces and returns**, because throwing would take somebody's save with it.

## What must still be proven in an environment

Code and tests cannot answer any of these:

- the assembly registering, and the two steps registering against a plug-in type
  supplied by a different installed solution;
- the images arriving with the expected columns, under the expected aliases, on
  both messages;
- whether a text-only edit through this control puts the unchanged companion column
  into the `Update` request at all, and what filtering attributes then do with it;
- an asynchronous failure leaving the source-record save untouched;
- the same-display-name replacement waking the `Update` step;
- the unsecure configuration surviving export and import;
- an ordinary user saving a host record **without** holding `Create` on the ledger,
  and the ingest writing the row as SYSTEM anyway;
- `objecttypecode`, `componentstate` and `formactivationstate` narrowing the form
  query the way the documentation says they do;
- a real `FormXml` from a real published form carrying the control's parameters in
  the shape the resolver reads;
- the alternate key surviving a managed import, and the supporting index being
  created — the key is newer than the `v1.1.0.2` import that proved the table;
- a genuine concurrent double save producing `DuplicateRecordEntityKey` and the
  handler converging on one row, which is the only way to confirm that error code
  against a real platform rather than against a fake — and whether such a race can
  instead surface as `CrmSQLUniqueIndexOrConstraintViolation`, which is currently
  treated as an unexpected fault;
- that the initiating user's own context can read `systemuser` for an ordinary
  recipient, and that a recipient outside their reach resolves to nothing rather than
  to a fault;
- that `systemuser_accessmode` really numbers Support User 3 and Non-interactive 4 in
  a live environment, which is taken from the control's contract rather than from a
  published choice table.

Until those have run, this is an implementation of a decision — not a working
notification pipeline.

## 2.0: the request plug-in of `ayonto_text`

`Ayonto.Mention.Ingest.TextRequestPlugin` is the server side of the tool table
`ayonto_text`. A control never writes content into that table and never reads
content from it directly. It creates a **request row**; the plug-in checks and
carries out the request inside the transaction of that create; the control reads
the answer from the row it created. Every other write to the table is refused.

The contract it implements is
[`../docs/v2-data-contract.de.md`](../docs/v2-data-contract.de.md), with its
machine-readable form in `powerplatform/contract/ayonto_text.contract.json`. Why it
is built the way it is, is in
[`../docs/server-architecture.md`](../docs/server-architecture.md#20-the-request-plug-in).

### What is built, and what is not

| | |
|---|---|
| The seven steps of the contract: guard, processing, write protection, delete protection, restore block, result, delivery | **implemented, unit-tested** |
| The request kinds of the first milestone: `settings.read`, `settings.save`, `field.read`, `draft.save`, `draft.bind`, `draft.commit`, `cleanup.run` | **implemented, unit-tested** |
| Those of the second: `mention.register`, `shares.revoke` | **implemented, unit-tested** |
| Delivery: share, in-app, e-mail from a queue | **implemented, unit-tested**, in no environment yet |
| Delivery in Teams | **half.** The step hands the message over to the table of a solution that does not exist yet, and skips the channel without it |
| `mention.list`, `image.upload`, `image.read` | **not built.** The guard checks their form like any other request, the processing step answers `NOT_AVAILABLE` |
| Assembly and steps in the solution source | **entered**, generated from the contract; `restoreBlock` is held back. What the registration says is [below](#the-registration) |
| A run in a Dataverse environment | **one**, with `2.0.0.0` in a development environment: its five steps and the key were active, and a field stored its formatting. Nothing of 2.1 has run in one |

That run was no proof of the rules. The tests prove them against a model of the
organization service; [what only an environment can
answer](#what-must-still-be-proven-in-an-environment-for-the-request-plug-in) is
listed at the end.

### The steps

One type serves all of them. Which step a call is, the plug-in reads from message,
stage, mode and table, and **a registration the contract does not list fails** with
`INTERNAL`, whatever table it sits on: a step somebody registered by hand can do
nothing, least of all something the checks of the right step would have refused.

| Step | Message | Stage | What it does |
|---|---|---|---|
| `guard` | `Create` | 10 | Before the platform checks rights, and for a direct call outside the transaction; it relies on neither. Lets a create through only if it is a well-formed request of the caller, in the order of §6.4: key index active, caller is the initiating user, schema version, request kind, columns and their form, owner, at most 50 open requests. Then marks the writes to come as the plug-in's own |
| `processing` | `Create` | 20 | Inside the transaction. Checks caller, form and the request limit again, carries the request out, writes status, code and result into the row that is about to be stored, empties its content columns, sets its expiry |
| `writeProtection` | `Update` | 10 | Refuses every update that is not the plug-in's own (`PROTOCOL_WRITE`) |
| `deleteProtection` | `Delete` | 10 | Lets through the plug-in's own deletes, the caller's own request row, and rows whose expiry is reached (`PROTOCOL_DELETE` otherwise) |
| `restoreBlock` | `Restore` | 10 | Refuses always (`PROTOCOL_RESTORE`) |
| `result` | `Retrieve` | 40 | Works out the answer of a reading request (`settings.read`, `field.read`) at every retrieve, for the user who created the row and nobody else, and never for a row whose expiry is reached. It honours the column selection of the retrieve and stores nothing |
| `delivery` | `Update` of `ayonto_deliveryrequestedon` | 40, asynchronous | Shares, notifies and sends for the mention of the row, or confirms an e-mail an earlier run has sent. Writes the outcome of each channel into the row. Always ends well, because the platform would repeat a failed job, and with it what went out |

**An own write is recognised by two things together and never by depth:** the call
runs as SYSTEM, and a context above it — any ancestor, not only the nearest — is a
step on `ayonto_text` that set the shared variable `ayonto_text.own_write`. A user
cannot produce either from outside.

For a request the variable is set twice, by the guard once it has passed and by the
processing step before it writes. The step `delivery` sets it before each of its own
writes. Microsoft documents that a variable from
PreValidation is there for the later stages of a `Create`, in the shared variables of
the parent context; whether a variable shows below the step that is still running, it
does not say. With both, a request works either way. The guard sets it for no row
SYSTEM sends: the processing step would find the marker above itself, together with
SYSTEM as the user, and take the request for one of the plug-in's own writes. So if a
variable of the running step does not show below it, a request that writes and is sent
as SYSTEM ends with `INTERNAL`. The control never sends as SYSTEM.

### The shape of the code

Only the first two rows reference the SDK. They are named under `SdkBound` in
`Ayonto.Mention.Core.csproj`; everything else compiles a second time without the
SDK and is what the tests run against.

| | |
|---|---|
| `TextRequestPlugin` | `IPlugin`. Takes the execution context apart, hands the steps a call without any SDK type, carries back what they changed, turns their one kind of exception into the platform's. Reads the clock, once per step, in UTC — nothing else does |
| `TextRequests/Platform/` | The SDK adapters behind the ports: rows of the tool table as SYSTEM, host records as the caller or as SYSTEM, rights, metadata, what the delivery does outside the table, and the conversion of values. They hand the platform's words on — an error code, a table type, a format name, a privilege name — and what those words mean is decided in the ports, where the tests reach it |
| `TextRequests/Steps/` | `TextRequestSteps` decides which step a call is and what an exception becomes. `Guard` holds the checks of §6.3 and §6.4. `StepCall` is the call, the own-write rule, the error text and the trace line |
| `TextRequests/Requests/` | The request kinds, the adoption rule (§6.6 and §6.9), the episodes of mentions (§8.2), the service rows and the rights building blocks (§6.5), the clean-up run (§8.1) |
| `TextRequests/Delivery/` | The step `delivery` (§10.2): `MentionDelivery` is the order of a run, `MentionShare` and `MentionEmail` the two channels that leave something behind, `MentionContext` what a run knows of person and record, `DeliveryTexts` the texts and links (§10.3). `SharesRevoke` answers `shares.revoke` (§6.8.12) |
| `TextRequests/Ports/` | The five small interfaces through which the logic reaches the platform — rows, host records, rights, metadata, delivery — and the cache that keeps metadata for five minutes at most. Also what the platform's answers mean: which fault of which write is the expected conflict (`RowConflicts`), and what makes a table and a column supported (`HostColumn.From`) |
| `TextRequests/Text/` | Length and hash of plain text, the keys, the id of a mention's episode, a strict reader and writer for the JSON in `ayonto_data` and `ayonto_result`, and the check whether a text is a JSON object by the grammar alone |
| `TextRequests/Contract/` | The constants of the contract as code |

A few rules decide more than their size suggests:

- **Constants are code; the contract is the test.** The plug-in reads no file at run
  time. `TextContractTests` reads `ayonto_text.contract.json` and fails on every
  single value that differs — columns, choice values, limits, codes, request kinds
  with their inputs, settings, steps, searches, clean-up phases, key formats. It
  compares values, not their spelling.
- **There is no parser on the server.** Plain text is never derived from Markdown.
  What ties a version to a field is the hash of the field's plain text (§11), and
  the hash changes no Unicode form: no source of the plug-in calls a normalisation,
  and a test reads the sources to keep it that way.
- **Length** is counted after `\r\n` and a lone `\r` became `\n`, as
  `string.Length`, the same for Markdown and for the host's plain text.
- **A service row is genuine only if SYSTEM owns it and SYSTEM created it.** Any
  other row under a service key is treated as absent when read, and is deleted and
  created anew as SYSTEM in the same operation when written. The lock row of the
  clean-up and the usage row of a user are written first and read afterwards, so
  that two requests queue at the row instead of overwriting each other; every
  request keeps the write order of `serviceRows.writeOrder`.
- **Every other write to a service row names the row version it read.** Every query
  reads `versionnumber` along, and it stands in where the row version property of a
  delivered row is empty. A row that came with neither is not written at all: the
  request ends as `INTERNAL`, rather than overwrite unseen what another request did in
  between. Since 2.1 there are writes without a version on purpose: asking for a
  delivery, which writes the column that asks and nothing else, and every write of the
  run that delivers, because only that run knows what it has sent (contract §10.2).
- **The clean-up empties only what it decided on.** Right before it empties a version
  it reads the row again. If the row has another row version than the one the search
  delivered, or is gone, it is left alone: not counted, not an error, and nothing of
  the share of changes. What lies there by then may be the version somebody has just
  adopted, and emptying cannot be taken back. The next run looks at it anew.
- **The clean-up deletes planted rows in any case of their key.** The database finds a
  key without regard to case, and the plug-in writes none with a capital letter. A row
  that is not SYSTEM's own is deleted although its key begins with `F|` instead of
  `f|`; one of SYSTEM's counts only under the exact beginning.
- **The times of the clean-up are distances, before now or after it.** Too soon is what
  lies less than the limit away in either direction, due is a run that began at least 24
  hours away, overdue one that finished at least 7 days away. A call reads the clock
  before it waits at the lock, so the one it waited for lies moments ahead of it: that
  was just now, and the answer is `skipped`. And if the clock was set back by more, the
  clean-up does not stand still until it has caught up.
- **Who saved the record last has a right to the text, not to its formatting.**
  Possibility (b) of the adoption rule holds only while no version belongs to the plain
  text (building block `K`). Where one does, the draft changes the formatting alone,
  perhaps somebody else's, and only write access at that moment counts. Without it the
  creator of a record, who is also the last to have saved it, could replace the version
  of somebody who may write. A draft for a text that was changed is adopted by (b) as
  before, also if the save itself took the write access away.
- **A `draft.save` adopts the draft it replaces, if that one belongs to the saved text
  and the new one does not** (§6.8.3). The form was saved and the user types on before
  `draft.commit` was sent: overwritten, the draft could no longer be caught up on by
  anybody, and the saved text would lose its formatting. The rule is the one of every
  other adoption. It is decided before the first write and written after the last
  rejection, and neither the request nor the answer tells of it. While somebody types
  and nothing is saved, it costs no call. Before the version is written the metadata
  are asked past the cache; if they say no, the draft is saved and nothing adopted.
- **The guard tolerates one default.** `ayonto_episodeopen` with the value `false`
  counts as not sent. A yes/no column cannot be without a default, and whether the
  platform enters it before stage 10 or later, Microsoft does not say. `true` there is a
  violation like any other column off the list, and so is `false` in any other column.
- **The retrieve of a `field.read` asks the metadata past the cache**, like its create.
  A column that was secured a moment ago comes back empty for a user without the right
  to it; with the remembered answer the version would look like one of an older text and
  be delivered to anybody with write access. The retrieve of a `settings.read` holds
  nothing of the field and uses the cache.
- **A hit of the late adoption is a draft that was adopted** (§6.9 no. 4). A draft at
  the record that fits the text and that the rule does not let through is none: with no
  field state there, the draft of the record's creator is looked for all the same.
  Possibility (c) stays the only way in for that one.
- **A write of the plug-in is recognised by SYSTEM and the marker, never by depth.**
  The contexts above a write are read from the nearest upwards and only as long as
  they belong to the tool table; a context of another table ends the search.
- **Settings that are a JSON object are judged as settings.** The guard refuses what
  is no JSON object by the grammar with `PROTOCOL_FIELDS`; an object the reader does
  not follow — nested too deep, a name used twice — is `SETTINGS_INVALID`, like any
  other object that does not conform to §9.2. A member name with a dot in it is
  never a path.
- **A rejection writes nothing but the request row.** There are two exceptions, both
  named by the contract (`requestRow.rejectionWrites`). The lock write on the usage row
  precedes the check of the daily amount, so after `LIMIT_DAILY_BYTES` that row
  carries the time of the request in `ayonto_savedon`. Amount and expiry are as they
  were, and no row is created. `LIMIT_INITIATOR_HOUR` of `mention.register` is checked
  behind the same lock and leaves the same trace. The one rejection that stores a result is
  `DRAFT_OUTDATED`, which names the stored sequence number. An exception has written
  nothing at all.
- **The Markdown is stored and delivered character for character.** No line end is
  made alike, no blank trimmed and no Unicode form changed: not when a draft is
  saved, not when it becomes a version by `draft.commit`, `draft.bind` or the late
  adoption, and not when `field.read` delivers it. The length is counted without
  changing the text. The one text that does not stay a text is the empty one: a
  column holds a text or nothing, so an empty Markdown is stored and delivered as
  no value. A Markdown of blanks alone stays what it is. The control compares what
  it reads with what it sent.
- **`field.read` says whose version it delivers.** Every answer that carries the
  Markdown names the version, the editor whose draft became that version
  (`actorUserId`: not the reader whose request happened to trigger a late adoption,
  and SYSTEM for the version of an emptied field) and the number of the reader's
  own draft that is not expired (`draftSequence`, `0` for none, also for a draft
  that is expired or that SYSTEM did not create). A read that adopts nothing leaves
  every draft as it is. By these three and the Markdown the control tells its own
  adoption from somebody else's and from one that did not take effect (contract
  §6.1).
- **A code of an exception leaves only at the messages the contract lists for it**
  (`errors.guard[].raisedOn`): the codes of the guard and of the request limit at
  `Create`, `PROTOCOL_WRITE`, `PROTOCOL_DELETE` and `PROTOCOL_RESTORE` at their own
  message, `CONCURRENT_UPDATE` at `Create`, and `INTERNAL` at every one of the five.
- **Errors have one form:** `AYONTO_TEXT|<CODE>|<sentence of the contract>`, for
  `PROTOCOL_FIELDS` followed by the logical column name in parentheses. The expected
  conflict at a service row is `CONCURRENT_UPDATE`; everything else unexpected is
  `INTERNAL`.
- **The trace carries no content.** A line names the step, the request kind, the id
  of the request row, the code and the duration, and for `INTERNAL` the type name of
  the exception — never its text, never Markdown, plain text or a name, and no id of
  a row that is not a request.

### The model of the organization service, and the tests

The tests are in `Ayonto.Mention.Ingest.Tests/TextRequests/`. But for those in the two
`Platform` folders they use no SDK type, so they run in both test projects: on Windows
against the assembly that ships, and anywhere against the SDK-free build.

```
dotnet test server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj -c Release --filter "FullyQualifiedName~Tests.Text."
```

`Fake/FakePlatform` is a model of the organization service as far as the matrix in
§6.13 of the contract assigns points to it: service calls that fail and doom the
transaction, a clock the test sets, the plug-in switched off, results computed at
every retrieve, a second create under one key failing, the request limit, the error
form, host records with rights, rows with owner, creator and shares, the searches
with their index and upper limit, the clean-up run, and the write and delete guard.
Every one of those points has a test, and `FakePlatformTests` holds the list and
fails if a point loses its test. The model runs the real steps for every write,
including the plug-in's own, so the own-write rule runs in every test that writes.

What the model cannot know it has a switch for. Where the platform promises nothing,
the plug-in has to work with either answer, and every kind of request runs in every
combination of them:

- `SharedVariablesAreCopied`: the contexts below a running step see its shared
  variables as they were when it began, or as they are;
- `DeliversRowVersions`: a query leaves the row version property empty, or fills it;
- `EntersDefaultsBeforeTheGuard`: the guard finds the default of `ayonto_episodeopen` in
  every row, or in none.

A host column that is secured is empty in the model for every user who is not among its
`Readers`, and full for SYSTEM.

For the other switches a test shows what depends on the answer. With
`ProcessesAllRowsBeforeStoring` (a call with several rows stores none before all are
processed) the request limit gives way by the size of one call. Without
`DeliversVersionNumbers` as well as without `DeliversRowVersions` the checked writes
end as `INTERNAL`.

What the matrix assigns to the model of the Web API — a lost or late answer as a
transport, the error object of a response, the column selection as the Web API
honours it — is not modelled here. The server-side half of a lost answer is: the
second create under the same key fails, and one read finds the row.

**The shared scenarios.** `TextProtocolScenarioTests` runs every scenario of
`testvectors/text-protocol.json` that names the organization service, and knows
none of them by name. A scenario with `transport`, `follows` or `session` belongs
to the model of the Web API alone; a test fails if any other passes this runner by,
if it ends in a way this model cannot show, or if the file, a scenario or a part of
one (`caller`, `request`, `before`, `hostRecord`, a row, `expect`, `session`, an
entry of `leftOut`) carries a field the contract does not list for it or lacks one it
lists. The latter holds for every scenario of the file, not only for the ones that
run here.

- The runner sets the six fixed columns and chooses the request id. A column under
  `requestMayOverride` that the scenario names itself replaces the runner's value;
  that is how the violations of the protocol come about. The word `SYSTEM` stands
  for the id the model gives that user.
- A `fault` is something on the server that the state before does not show. For
  `serviceCallFails` the runner lets **each** service call of the request fail in
  turn. For `rowChangedSinceRead` it lets another request get in before **each**
  write, in each way a row can have changed since it was read: written or deleted
  before a write that names a row version, created before a create under the key
  the request found free. The code has to be the same every time, and nothing of
  the request may be left behind. The one scenario with this fault that runs here
  changes and deletes rows but creates none; the race for a free key is shown in
  `TextConcurrencyTests`.
- `after` is complete for rows. Of a row it names, the named columns are compared;
  every row it does not name must be untouched, not removed, and no row may have
  come. For a rejection the runner additionally holds what was written against
  `requestRow.rejectionWrites`, column by column: at most one row, of the kind the
  contract names, the caller's own (for the usage row: of the day of the request),
  and a time written there is the time of the request.
- What the format has no word for, the runner cannot arrange: a request row of
  somebody else (every request row of `before` belongs to the caller), a user who
  is not active, and a second row of the same kind that a rejection must leave
  alone. These have tests of their own in `TextGuardTests`, `TextAdoptionTests` and
  `TextLimitTests`. A row that `after` names is compared in the named columns only,
  as the contract says; that a read that adopts nothing leaves the reader's draft
  untouched in every column is shown in `TextOwnAdoptionTests`.

One violation the file cannot express, because the runner chooses the request id:
id, `ayonto_key` and `ayonto_name` that do not name the same request. It has a test
of its own in `TextGuardTests`.

| | |
|---|---|
| `TextProtocolScenarioTests` | Every scenario of `testvectors/text-protocol.json` and `testvectors/text-protocol-m2.json` that names the organization service, with its faults and its state after, and a test that none is left out. The four of `shares.revoke` run in `SharesRevokeTests` |
| `TextMentionTests` | Mentions as the request plug-in keeps them: who can be registered, each limit, two requests at once, which adoption closes an episode, and when a registration finds that an open one is over |
| `DeliveryRunTests`, `DeliveryTextsTests` | Every case of `testvectors/mention-delivery.json`: whole runs, texts, HTML and links |
| `DeliveryStepTests`, `DeliveryAbortTests` | What the step holds beyond those cases, and what stays behind if any single call of a run fails or gets no answer: no share without `granted` in its row, no e-mail without `sending`, and none sent twice |
| `SharesRevokeTests` | Taking shares back, with the calls in between |
| `PlatformQueryTests`, `PlatformDeliveryTests` | What the adapters hand to the SDK. They need it, so they run in `Ayonto.Mention.Ingest.Tests` on Windows only |
| `TextContractTests` | The constants against `ayonto_text.contract.json` |
| `PlainTextTests` | Every vector of `testvectors/plain-text-hash.json` including the lone surrogates, the length rule, and the source checks: no normalisation, no file access, no depth |
| `TextGuardTests`, `TextRejectionTests` | The guard in its order, the protection steps, own writes, id, key and name that must name one request, the codes of an exception per message, and every rejection of every request kind with the order of the checks |
| `TextAdoptionTests`, `TextResultStepTests`, `TextSettingsTests`, `TextLimitTests` | The adoption rule with its time limits, the result step, settings, the limits against misuse |
| `TextOwnAdoptionTests` | What `field.read` tells of an adoption: version, editor and the own draft's number in every case that delivers Markdown; that an expired or planted draft is none and that a read that adopts nothing changes no draft; and the Markdown character for character through save, overwrite, commit, both kinds of bind and both late adoptions, with blanks alone, half a character, and the empty text as the one exception |
| `TextPlantedRowTests` | Rows somebody else put under a service key |
| `TextConcurrencyTests` | Two requests at one row: who waits, who loses, and with which code; and that the clean-up empties no version that became valid while it worked |
| `TextCleanupTests` | The clean-up run: lock, quotas, cursors, stale versions, failures in the middle |
| `TextAccessPathTests` | The exact list of calls each request kind makes, which kinds ask the metadata past the cache, that every search uses an index and an upper limit, and the `_` in a key that must not act as a wildcard |
| `TextTraceTests` | The form of the trace line and of the error text, and that neither carries content |
| `TextClockTests` | The one clock: whole seconds, read by the shell alone, that nothing but the shell, the steps, the delivery and two adapters catches an exception, and that the adapters decide nothing the contract decides |
| `TextHostColumnTests` | Building block `U` as it is read from the metadata: table type, data provider, the four system columns, column type, rich text, column security, ownership, and a privilege the metadata do not name |
| `TextJsonObjectSyntaxTests` | The grammar check the guard uses for settings, also for texts nested far deeper than any stack |
| `TextPlatformAssumptionTests` | Which fault is the expected conflict for which write, that every kind of request works in every combination of what the platform leaves open, that one default of one column is tolerated and nothing else, and what the plug-in does behind each other switch |
| `FakePlatformTests` | The model itself, point by point |

No test reads the clock. Time is a parameter of the steps, and the model's clock
moves only when a test moves it.

### The registration

The steps belong to the **product's** solution, unlike the ingest's: they name the
product's own table and no host table. `tools/powerplatform/generate-plugin-registration.py`
enters them into the solution source, all but `restoreBlock`, which the contract
holds back. These are the values they have.

| | |
|---|---|
| Assembly | `Ayonto.Mention.Ingest`, version `1.0.0.0`, culture neutral, public key token `0e66244ba4f12435` — the same assembly and identity as the ingest, pinned by `AssemblyIdentityTests` |
| Plug-in type | `Ayonto.Mention.Ingest.TextRequestPlugin` |
| Primary entity of every step | `ayonto_text` |
| Execution mode | **synchronous**, every step but `delivery`, which is asynchronous and has its finished jobs deleted |
| Filtering attributes | **none**, but `ayonto_deliveryrequestedon` on `delivery` |
| Images, configuration | **none** |
| Run in user's context | **Calling User**, no impersonation. With a fixed user here, the user of the call is never the one who started it, and every request ends with `PROTOCOL_CALLER` |
| Deployment | server only (`SupportedDeployment` 0), step active |

| Step | Message | Stage |
|---|---|---|
| `guard` | `Create` | 10, PreValidation |
| `processing` | `Create` | 20, PreOperation |
| `writeProtection` | `Update` | 10, PreValidation |
| `deleteProtection` | `Delete` | 10, PreValidation |
| `restoreBlock` | `Restore` | 10, PreValidation |
| `result` | `Retrieve` | 40, PostOperation |
| `delivery` | `Update` | 40, PostOperation |

Exactly these seven. The plug-in refuses any other combination, and `TextContractTests`
keeps the seven equal to the `steps` of the contract. The steps carry no
configuration: the type accepts the two configuration strings the platform passes
and ignores them.

**Register `restoreBlock` last.** Whether there is a message filter for `Restore` on a
new table, Microsoft does not say. The other steps do not depend on it.

**Two findings of the Solution Checker are intended.** It reports a step on `Retrieve`
and an `Update` step without filtering attributes, both as "Medium". The answer of a
reading request is worked out at every retrieve and stored nowhere, and the write
protection has to see every update, whatever column it names.

**The first check in an environment**, in this order, because each step tells which
assumption fails if it does:

1. The index of the alternate key `ayonto_text_ak_key` is active. Until then every
   request ends with `KEY_INDEX_INACTIVE`.
2. `settings.read`. It shows what `Target` contains at stage 10, and that values worked
   out at stage 40 reach the caller.
3. `draft.save`. It shows that the plug-in recognises its own writes.
4. A second `draft.save` to the same draft, with a higher sequence number. It shows
   that the rows come with a row version.
5. `mention.register`, with only in-app switched on. It shows that the asynchronous step
   starts once, recognises its own write, and may notify as SYSTEM.

### What is deliberately missing

- **The request kinds of the later milestones**, `mention.list`, `image.upload` and
  `image.read`. Their constants are in the code
  because the contract test covers the whole contract; their logic is not.
- **Any reading of the contract file at run time**, any configuration of a step, any
  setting outside the tool table.
- **A parser.** The server does not know Markdown.
- **A second try of a delivery.** A channel that failed stays failed; the row says why.
- **A change to the ingest.** `MentionIngestPlugin` and what belongs to it is not
  touched, not rebuilt, and not registered by this.
- **A second assembly, a dependent assembly, a merged DLL.** One signed net48
  assembly, as before.
- **The step on `Restore` in the package.** The plug-in answers it; the contract
  holds its registration back (`packaged: false`).

### What must still be proven in an environment for the request plug-in

`TextRequestPlugin` and most classes under `TextRequests/Platform/` are covered by
compilation only; for the queries and the delivery a test holds what they hand to the
SDK. No local test can tell whether one of them reads the
platform correctly, and each line below is an assumption about Dataverse that the
tests model and cannot confirm. What 2.1 adds — whether the step `delivery` runs, never
twice at a time, and may notify, send and delete as SYSTEM — is in section 12 of the
[checklist](../docs/ZIELUMGEBUNG-PRUEFLISTE.md) and in contract §14, no. 13 and 15.

- **What `Target` contains at stage 10 of a `Create`.** The guard treats every
  attribute it finds as sent by the caller, but for an owner that is the caller and the
  one tolerated default. If the platform adds other attributes of its own before
  PreValidation — a state, a currency — the positive list refuses every request, or has
  to name them. This is the first thing to look at in an environment, because everything
  else waits behind it.
- **Creating a row under the key of a deleted one while the recycle bin is on.**
  Service rows and drafts are deleted and created again under the same alternate
  key. If a deleted row still holds its key, the second create fails. This is the
  second.
- **That the marker the guard sets at stage 10 shows in the contexts of the writes the
  processing step makes.** The documentation says so for `Create`: the context of
  PreValidation is a parent of the later stages, with its shared variables. If neither
  this one nor the marker the processing step sets itself is visible there, the guard
  refuses every write of the plug-in and every request that writes ends as `INTERNAL`
  — nothing wrong is stored, and nothing works. This is the third.
- That the chain of `ParentContext` reaches from a step of the plug-in's own write
  up to the step that made it, with nothing but contexts of the tool table between
  the two.
- **Whether a call with several rows stores each row before it processes the next.**
  The second count of the request limit, in the processing step, sees the rows of
  its own call only then. If all rows are processed first, one call passes the limit
  by its own size less one.
- That `context.UserId` of a call the plug-in makes as SYSTEM equals the id
  `WhoAmI` returns on the SYSTEM service, and that `CreateOrganizationService(null)`
  is that service.
- That an update and a delete with `ConcurrencyBehavior.IfRowVersionMatches` are
  honoured inside a plug-in, and that the faults mapped to the expected conflict are
  the ones the platform raises: `0x80060882` for a version mismatch, `0x80040217`
  for a row that is gone, `0x80060892` and `0x80040237` for a key that is taken.
- That every row a query on the tool table delivers carries its `RowVersion`, or at
  least the value of `versionnumber` it was asked for, and that a write accepts the one
  in place of the other. A row with neither is not written, and the request ends as
  `INTERNAL`.
- That a query may ask for 5000 rows in one page (`TopCount`), which the scan of the
  clean-up does.
- That a plain update of a row makes a second transaction wait at that row, which is
  what "written lockingly" relies on.
- That `RetrieveUserPrivilegeByPrivilegeName` answers "no" with an empty list and
  not with a fault, and `RetrievePrincipalAccess` answers for a record the principal
  cannot see without failing.
- That `RetrieveMetadataChanges` answers a table or column that does not exist with
  an empty result, and which `TableType` values a standard, an activity, a virtual
  and an elastic table report. Only `Standard` and `Activity` without a data provider
  count as supported.
- That the same query never answers with an empty result for a table or column that
  exists — under load, during a solution import. The clean-up takes "not there" for
  "no longer supported" and empties the versions of that column.
- That `IsSecured` and `IsValidForRead` are filled in for a text column. A column
  for which either is unknown counts as not supported.
- Which `OwnershipType` values occur beside user-or-team and organization, and that
  `RetrievePrincipalAccess` answers for them. Only `OrganizationOwned` goes the way
  of the privilege.
- That a text with a lone surrogate — in Markdown, in a name of the directory — is
  handed to the plug-in and stored as it was sent.
- That the platform itself hands back a text of `ayonto_markdown` as it was written:
  no line end made alike, no blank at either end removed, no Unicode form changed,
  on the way in through the Web API and on the way out. The plug-in changes none of
  them, and the control compares character for character.
- That `Like` and `GreaterThan` on `ayonto_key`, and the order by it, behave under
  the database's collation as the ordinal comparison of the model does, and that
  `[_]` in a pattern is a literal underscore.
- That a `Retrieve` at stage 40 carries the row in `BusinessEntity` and the selection
  in `ColumnSet`, and that an attribute set there reaches the caller although the
  column has no stored value.
- That a query as the calling user on a host table returns nothing, rather than a
  fault, for a record that user may not read, and delivers a secured column without a
  value to a user without the right to it.
