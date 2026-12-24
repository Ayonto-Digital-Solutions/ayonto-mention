# Ayonto Mention

[![CI](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/actions/workflows/ci.yml/badge.svg)](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Status](https://img.shields.io/badge/status-in%20development-orange.svg)](#current-status)

Ayonto Mention is a field control for model-driven Power Apps. It turns an
ordinary Dataverse text column into a Markdown editor with a live preview, and
keeps the column itself free of markup: what a view, a flow, an export or
"Export to PDF" reads there is plain, readable text.

Everything the tool keeps beside that text lives in a table of its own managed
solution. It adds no column, no plug-in step and no row to anybody else's table,
so removing the solution leaves nothing behind but the text.

**The 2.0 series is the first milestone of a new major version and contains no
mentions yet.** It brings the Markdown editor, the table behind it and, from 2.0.1,
the setup page. Mentions come with 2.1. On a form that used the `@` picker of 1.x,
the picker is gone after the update; see [Coming from 1.x](#coming-from-1x).

## How it works

A text exists twice:

| | Where | Who reads it |
|---|---|---|
| **Plain text** | the text column on the record, saved by the form like any value | views, Excel, flows, search, "Export to PDF" |
| **Markdown** | the tool's table `ayonto_text` | the control, which shows it in place of the plain text |

```mermaid
flowchart LR
    form["Model-driven form"] --> pcf["Ayonto Mention"]
    pcf -->|"plain text, bound output"| column["Text column"]
    pcf -->|"request rows, context.webAPI"| table["ayonto_text"]
    table --- plugin["Synchronous plug-in<br/>checks and carries out each request"]
```

- **Writing.** Every change goes to the bound column first, as plain text. The
  Markdown follows as a draft, 300 ms after the last change and when the field is
  left.
- **Saving.** A draft becomes the valid version once the record holds exactly the
  plain text that belongs to it. The control finds that out after the form was
  saved, or at the next opening of the record.
- **Changes from elsewhere.** If a flow, an import or another form changed the
  column, the change is carried into the Markdown. Where that is not clear, the
  column wins, and the field says so.
- **Without the tool table** — no role, a column that is not switched on, no
  connection — the field is an ordinary text field. The text is always saved.

The rules in full: [concept](docs/v2-concept.de.md),
[data contract](docs/v2-data-contract.de.md) (both in German) and
[plain text rules](testvectors/plain-text.md).

## The editor

- Headings, bold, italic, strikethrough, lists, tasks, quotes, code, links,
  tables: CommonMark and GitHub Flavored Markdown
- Three views: **Edit** with the live preview, **Source**, and **Read**
- Pasting from Word, Outlook and web pages keeps the formatting and drops
  everything else
- Links are opened only after their address was checked; nothing is loaded from
  elsewhere, and images show as a placeholder
- Light, dark and high contrast from the Fluent theme, English and German
- Read-only, column security and offline are respected; the value of a masked
  column never reaches the page
- Up to 10,000 characters with formatting. Longer texts are edited as plain text

A toolbar, inserting tables and images, and templates come with a later
milestone.

## Current status

| Area | Status |
|---|---|
| Editor, plain text rules, paste conversion, address check | ✅ implemented and tested |
| Tool table `ayonto_text`, two security roles, request plug-in with five steps | ✅ in the package, checked by the build |
| Setup page: state of the installation, columns, forms, access, help | ✅ from 2.0.1, implemented and tested |
| Import of 2.0 into a Dataverse environment | ⏳ 2.0.0.0 into one development environment; 2.0.1.0 not yet |
| Mentions, delivered by e-mail and in the app | ⏳ 2.1 |
| Delivery in Teams | ⏳ after 2.1, with a release of its own |

2.0.0.0 went into that environment as an update of an earlier version, and a field
stored its formatting there. The setup page has not been opened in an environment
yet.

The tests run against a model of the platform. They do not prove how a field
behaves in a browser on a real form. What only an environment can show is listed in
[`docs/ZIELUMGEBUNG-PRUEFLISTE.md`](docs/ZIELUMGEBUNG-PRUEFLISTE.md), and that list
has not been worked through in any environment.
Install in a development environment first.

## Installation

Step by step, in German: **[`docs/INSTALLATION-2.0.de.md`](docs/INSTALLATION-2.0.de.md)**.
In short: import the package and open the setup page of the environment,

```
https://<environment>/WebResources/ayonto_/mention/setup.html
```

It shows whether the plug-in steps and the key are active, assigns the roles to
teams, switches columns on, and says whether the control is set up right on each
form. Adding the control to a form stays a step in the form designer.

![The setup page of an invented development environment, area Overview: a list of the checks of the installation, each with its result](docs/images/setup-overview.png)

Each release publishes two packages of the solution `AyontoMention`:

| File | Use it for |
|---|---|
| `AyontoMention_<version>_managed.zip` | every environment in which this control is not developed |
| `AyontoMention_<version>.zip` | unmanaged: a development environment, or to look inside |

The solution holds:

- the code component `Ayonto.AyontoMentionControl`
- the table `ayonto_text`, and the roles "Ayonto Text – Benutzer" and
  "Ayonto Text – Verwaltung"
- the signed plug-in assembly with five synchronous steps, all on `ayonto_text`
- the setup page: the web resources `setup.html`, `setup.css` and `setup.js` under
  `ayonto_/mention/`
- the tables `ayonto_mention` and `ayonto_mentionevent` of 1.x, unchanged. 2.0
  neither reads nor writes them

**Beside the older mention control.** `Ayonto.MentionControl` of the solution
`AyontoPcfControls` is a different component and keeps working on its own. Both
solutions carry the table `ayonto_mention`; how they behave over it, above all
when one of them is uninstalled, [has not been tested](powerplatform/README.md#unvalidated-what-happens-where-the-legacy-solution-is-already-installed).

## Configuration

| Property | Usage | Required | Purpose |
|---|---|---|---|
| `field` | bound | yes | The text column: single or multiple lines, without rich text |
| `recordId` | input | yes | The record, bound to the primary key column of the table |
| `recordTable` | input | yes | Logical name of the table, for example `account` |
| `minRows` | input | no | Smallest height of the field in rows of text. Default 3, from 1 to 30 |

The record is configured because the framework offers no supported way for a
control to learn which record it sits on, and the height because a model-driven
form does not tell a code component how tall it was drawn.

The manifest still declares `mentionMetadata`, hidden and optional, and the
notification settings of 1.x: a code component may not lose a property in an
update. 2.0 uses none of them.

## Coming from 1.x

- Forms keep working. The companion column bound to `mentionMetadata` is no longer
  read or written; it can stay where it is.
- **There is no `@` picker in 2.0.** Mentions that were saved stay in the text as
  the names they are. An ingest step a host registered for 1.x gets no new ones.
- Characters like `<b>` in a text become `‹b›` with the first change made in the
  field, because "Export to PDF" would swallow them otherwise. The Markdown keeps
  the original.
- Do not import an older package over 2.0.

## Privacy and security

- No third-party calls: the manifest declares `external-service-usage` as disabled.
  All access goes through the documented `context.webAPI`.
- No `Xrm`, no form context, no host DOM, no `innerHTML`, no browser storage.
- The setup page is no control and has no `context.webAPI`. It calls the Web API of
  its own environment with `fetch`, as the person who is signed in, and nothing
  else. It loads nothing from elsewhere, and changes nothing without a question.
- **The table trusts nobody.** The control only creates request rows. The plug-in
  checks each one with the rights of the caller, column security included, and
  refuses every other write to the table. Nobody reads a formatted text whose
  column they may not read.
- The control neither shows nor logs errors of Dataverse: they can carry addresses
  and schema names. The setup page is for administrators and does show them, to the
  person whose call was refused.
- Who holds organization-wide read access on `ayonto_text`, such as a system
  administrator, sees its rows. Give no other role a privilege on the table.

This repository is public and must stay customer-neutral: no tenant or
environment identifiers, no real addresses, no customer schema. See
[CONTRIBUTING.md](CONTRIBUTING.md); to report a vulnerability, see
[SECURITY.md](SECURITY.md).

## Requirements

- Microsoft Dataverse and **model-driven** Power Apps. Canvas apps are not a
  target: `context.webAPI` is not documented for them.
- Platform libraries React `16.14.0` and Fluent `9.46.2`, as the manifest declares
  them. Power Apps may load a higher compatible version.
- For development: Node.js ≥ 24, and the .NET SDK named in `global.json` for the
  server side and the package

## Development

Everything can be built and tested without a Dataverse environment. The client
lives in [`pcf/`](pcf); the root forwards the usual commands there:

```bash
npm ci --prefix pcf     # install exactly what package-lock.json pins
npm run build
npm run lint
npm run typecheck
npm test
```

The setup page has no build step; its tests run it in a browser
([`setup-page/README.md`](setup-page/README.md)):

```bash
npm ci --prefix setup-page
npm test --prefix setup-page
```

The rules of the plug-in are tested on any system:

```bash
dotnet test server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj -c Release
```

## Repository structure

```
.
├── pcf/                 # the control
│   ├── MentionControl/  # manifest, resources, framework adapter
│   ├── src/             # editor, plain text core, field controller, services
│   └── tests/
├── powerplatform/       # Dataverse solution project, source and contract, setup page
├── setup-page/          # tests of the setup page and the model they run against
├── server/              # plug-in assembly (net48), its rules and their tests
├── testvectors/         # expected results shared by client and server
├── tools/powerplatform/ # generators for the solution source
└── docs/                # concept, data contract, architecture, checklist
```

Solution source is generated or exported, never written by hand; see
[`powerplatform/README.md`](powerplatform/README.md). The server side is described
in [`server/README.md`](server/README.md) and
[`docs/server-architecture.md`](docs/server-architecture.md), which also cover the
ingest of 1.x: its code and its format of the companion column remain in the
repository.

## Design principles

- Documented platform APIs, never host internals.
- The text column is the user's. Nothing but readable text ever goes into it.
- Nothing is stored outside the solution's own tables.
- When something is unclear, the text wins, and the field says so.
- The server trusts nothing the client sends.
- Domain logic is pure, deterministic and directly testable.
- The public source stays customer-neutral.

## Roadmap

1. **2.0.0** — Markdown editor and tool table; **2.0.1** — setup page
2. **2.1** — mentions with a directory of who was mentioned where, delivered by
   e-mail and in the app
3. Delivery in Teams, with a release of its own
4. Toolbar, tables, images, templates
5. Replacing the older mention control, and taking over its history

No release date is promised.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The customer-neutrality rules apply to
every contribution, including issues and screenshots.

## License

MIT. The control contains code of the CodeMirror project, see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
