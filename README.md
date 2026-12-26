# Ayonto Mention

[![CI](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/actions/workflows/ci.yml/badge.svg)](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Status](https://img.shields.io/badge/status-in%20development-orange.svg)](#what-is-proven-and-what-is-not)

Ayonto Mention turns an ordinary text column on a model-driven Power Apps form
into a field in which you can

- **format text** with headings, lists and links, by button or as Markdown, and see
  it formatted while you type,
- **mention people** with `@`, who are then told in the app or by e-mail,
- **add images** to the text.

Each can be switched on or off for each column; images are off at first. The column itself always holds
plain, readable text, so views, flows, Excel and "Export to PDF" show what was
written and no markup. Everything else is kept in a table of the tool's own
managed solution. Your tables get no extra column, no plug-in step and no row.

![A field while somebody writes in it: a toolbar with Text style, bold, italic, highlight, the three lists, Mention, link, image, More, undo, redo and the button that shows the formatting marks; below it a heading, a sentence with bold text, a list with a link, two tasks with one ticked, and a person named as a pill with their initials](docs/images/field-edit.png)

![The same field after "@" was typed: a list below it offers three invented people, each with their initials in a circle, name, job title and e-mail address](docs/images/field-mention.png)

## Installation

You need a Dataverse environment with a model-driven app, and the rights of a
system administrator. For now that means a development environment and roles for
test users only, until point 9.3 of the
[checklist](docs/ZIELUMGEBUNG-PRUEFLISTE.md) has passed.

1. **Import the package.** Take `AyontoMention_<version>_managed.zip` from the
   [latest release](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/releases/latest)
   and import it as a solution.
2. **Open the setup page** at
   `https://<environment>/WebResources/ayonto_/mention/setup.html`. It opens on
   **Start**, which leads through five steps and always shows the next one. The first is
   the installation itself: every plug-in step and the key have to be active.
3. **Switch a text field on**: table, column, and whether it formats text, mentions
   people or both.
4. **Give your team access** ("Ayonto Text – Benutzer" to everyone who uses the field,
   "Ayonto Text – Verwaltung" to whoever sets columns up). The same is under **Access**.
5. **Put the control on the form** in the form designer with the two values the page
   shows, publish, and let the page check the form. **Forms** says for every form
   whether the control is set up right.
6. **Try it**: write, mention somebody, save.

![The setup page of an invented development environment, area Start: five steps, the first done, the second open with the choice of table and text field, the switches for formatting and mentions, and a preview of the field](docs/images/setup-overview.png)

The guide has every step in full, with what to do when something looks different, in
German: **[`docs/INSTALLATION-2.0.de.md`](docs/INSTALLATION-2.0.de.md)**. It also
covers updates, going back and removing the solution. **Before you remove it,** go
through the steps under **Help** on the setup page: they take back the read access that
mentions gave, which nobody can tell apart afterwards.

What the control needs on the form:

| Property | Required | Value |
|---|---|---|
| `field` | yes | The text column: single or multiple lines, without rich text |
| `recordId` | yes | Bound to the primary key column of the table, for example `accountid`. Not to the name column |
| `recordTable` | yes | The logical name of the table as a fixed value, for example `account`. Not bound to a column |
| `minRows` | no | Smallest height of the field in rows of text, from 1 to 30. Default 3 |

The other properties, for e-mail, Teams and in-app messages, come from 1.x. They
have no effect any more and are still there because a code component may not lose a
property in an update. Since 2.1 the form designer is told to hide them. What a
message says is a setting of the column.

## What a column can do

Two switches decide what the field is, once the column is switched on at all:

| Formatting | Mentions | The field is |
|---|---|---|
| on | off | formatted text. This is what a column has if nothing else is saved |
| on | on | formatted text with mentions |
| off | on | plain text with mentions |
| off | off | a simple text field |

Switching formatting off deletes nothing at first: a text nobody changes has its
formatting back when it is switched on again. Whoever changes a text meanwhile can
lose its formatting for good: at once where the text mentions somebody, and after
seven days at the earliest everywhere else.

**Formatting** is CommonMark and GitHub Flavored Markdown: headings, bold, italic,
strikethrough, lists, tasks, quotes, code, links, tables. Reading and writing are one
field: click into it to write, and as long as nobody does, it reads like a finished
text. The signs that the buttons write stay out of sight; the button `</>` shows them,
and the text again. Signs that only a hand writes, such as a code fence, show in the
line with the caret, and tables and HTML are always shown as written. Pasting from
Word, Outlook and web pages keeps the formatting and drops everything else.

Above the text is a toolbar: **Text style** (normal text and three headings), bold,
italic and highlight, bulleted, numbered and checklist, **Mention** (where mentions are
on), link, image (where images are on), **More** (strikethrough, quote, horizontal line,
code), undo, redo and `</>`.
In a narrower field the buttons lose their words and undo and redo move under **More**;
in a very narrow one, as on a phone, there are fewer still. A field that is locked or
only read shows no toolbar. Ctrl+B, Ctrl+I and Ctrl+K work as well, and Enter goes on
with a list. Formatting a mention formats the whole name, and the person stays
mentioned. Tables are written as Markdown or pasted; there is no button for them yet.

**Images** can be added where **Add images** is switched on for the column and the text
has formatting: PNG, JPG and GIF up to 10 MB, by button, from the clipboard or by
dragging them into the field. They are kept in `msdyn_richtextfile`, the table the rich
text editor of the platform uses, and the column names each as
`[Bild: file name (identifier)]`, in every language. Switching the images off again
takes none away: what stands in a text still shows.

**Mentions** begin with `@` at the start of the text or after a blank, a line break
or an opening bracket. Up to eight signs of formatting may stand between, and behind
the name as well, as in `**@Name**`. The list shows people with an active account that the author may read. You cannot mention
yourself. The field shows a mentioned person as a pill with their initials; in the text
stands `@` and the name and nothing else, also in the column.

All of it is set on the setup page, under **Fields**:

![The setup page of an invented development environment, area Fields: one field picked from the list on the left, its three switches for formatting, images and mentions, how a mentioned person is told, with the queue that sends the e-mail and the state of its mailbox, and a preview of what arrives](docs/images/setup-column.png)

What each setting does is described in the
[guide](docs/INSTALLATION-2.0.de.md#6-erwähnungen-einschalten) and, for doing it by
hand, in [`powerplatform/README.md`](powerplatform/README.md#sending-a-request-by-hand).

## Who is told, and how

Somebody is told when they are picked from the list: a few seconds later, or as soon
as the form is saved or the field is left. In a new record it happens after the
first save, for whoever is in the text that was saved. Somebody who was picked while
the form was saving is told with the next save, or as soon as the field is left.
Opening a record tells nobody.

| Channel | At first | What it needs |
|---|---|---|
| In the app | on, once mentions are on | in-app notifications switched on for the app |
| E-mail | off | a queue whose mailbox is approved for sending |
| Teams | not available yet | follows with a release of its own after 2.1 |

- The message says who mentioned you, in which record and in which field, with a link
  to the record. Texts can be set for each column. Without them they are in German or
  English, as the person has set their language, and in English for every other one.
- The name of the record is only given to people who may read the record. A message
  never quotes from the text.
- On request, a mentioned person gets read access to the record, if the author may
  share it. This is off at first. **Look at the relationships of the table before you
  switch it on:** Dataverse can pass a share on to child records. The setup page names
  the tables that are reached directly, and asks you to confirm that you have looked.
- An e-mail is sent at most once. In rare cases a message in the app can come twice.
  A delivery that failed is not tried again.

## Limits

| What | Limit |
|---|---|
| Length of a text with formatting or mentions | 10,000 characters. A longer text is edited as plain text |
| People named in one field | 200 |
| Open mentions in one field | 20, can be set from 1 to 200 |
| Mentions by one author | 30 per hour, can be set up to 500 |
| The same person in the same record | once per hour, the time can be set |
| The same person in the same field | once, until the text was saved without the name |

- Two people with the same name cannot be mentioned in the same field.
- If the form is closed without saving, a message may already have been sent.
- The history of mentions is kept in the table, but there is no view of it yet.
- Columns with column security and rich text columns cannot be switched on.
- Model-driven apps only. Canvas apps are not a target.
- `<` and `>` in a text become `‹` and `›`, because "Export to PDF" would swallow
  what stands between them. Where there is formatting, it keeps the original.

## Privacy and security

- **Nothing leaves the environment** except the e-mails you switch on. The control
  calls no third party and loads nothing from outside the environment; an image at any
  other address shows as a placeholder.
- **Whoever may read `msdyn_richtextfile` can open every added image**, without access
  to the record. An image is stored as its file is, so a photo keeps what the file says
  about it, such as the place it was taken. It stays there when it is taken out of the
  text, when the record is deleted and when the solution is removed. Adding and seeing
  images takes the person's own rights on that table; the roles of this solution give
  none.
- **The tool's table trusts nobody.** The control only files requests. A plug-in checks
  each one with the rights of the person who asks and refuses every other write.
  Through the field nobody gets a formatted text of a record they may not read, and
  columns with column security are refused altogether.
- **System administrators** and every role with organization-wide read access on
  `ayonto_text` can read its rows, formatted texts and mentions included. Give no other
  role a privilege on that table.
- **An e-mail is a row in Dataverse until its sending is confirmed**, and is deleted
  after that. Until then everybody who may read all e-mails in the environment sees it,
  with the name of the record in the subject. A subject and text of your own without
  `{{record}}` avoid that.
- The control uses the documented `context.webAPI` only: no `Xrm`, no form context, no
  host DOM, no `innerHTML`, no browser storage. It neither shows nor logs errors of
  Dataverse, because they can carry addresses and schema names.
- The setup page calls the Web API of its own environment as the person who is signed
  in, and changes nothing without asking first. The addresses of the queues are shown on
  the page only, never in a settings file.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Coming from 1.x

- Forms keep working. Until a column is switched on, its field is a simple text field.
- **The `@` picker is back with 2.1.** 2.0 did not have it. It has to be switched on for
  each column, together with how people are told: the settings of 1.x on the form no
  longer count.
- From 2.2.1 a mentioned person is shown as a pill with their initials again, as in 1.x.
- Mentions saved with 1.x stay in the text as the names they are. Nobody is told about
  them again.
- The companion column of 1.x is no longer read or written. It can stay where it is. A
  plug-in step you registered on it for 1.x gets no new mentions.
- Do not import an older package over 2.x.
- `Ayonto.MentionControl` of the solution `AyontoPcfControls` is a different component
  and keeps working on its own. Both solutions carry the table `ayonto_mention`; what
  happens to it when one of them is uninstalled
  [has not been tested](powerplatform/README.md#unvalidated-what-happens-where-the-legacy-solution-is-already-installed).

## What is proven and what is not

Everything is covered by automated tests against a model of the platform. That does
not prove how Dataverse behaves.

| Area | In a Dataverse environment |
|---|---|
| Import, roles, plug-in steps, key; storing formatted text | seen once, with 2.0.0.0 in one development environment |
| Setup page | not seen yet |
| Mentions and their delivery | not seen yet |
| The field and its toolbar (2.2 and 2.2.1) | seen once, with 2.2.1.0 in one development environment |
| Images | not stored with 2.2.1.0; the way 2.2.1.1 stores them was tried there with a test image |

What only an environment can show is in the
[checklist](docs/ZIELUMGEBUNG-PRUEFLISTE.md). Most of its points are still open.

## How it works

```mermaid
flowchart LR
    form["Model-driven form"] --> pcf["Ayonto Mention"]
    pcf -->|"plain text, bound output"| column["Text column"]
    pcf -->|"request rows, context.webAPI"| table["ayonto_text"]
    table --- plugin["Synchronous plug-in steps<br/>check and carry out each request"]
    table --- delivery["Asynchronous step<br/>tells mentioned people"]
```

Every change goes to the text column first. The formatted version follows as a draft
and becomes valid once the record is saved with the same text. If a flow, an import or
another form changes the column, the change is carried over into the formatted version;
where that is not clear, the column wins and the field says so. Without the tool's table,
because a role is missing or the column is not switched on, the field is an ordinary text
field. The text is always saved.

| Read more about | Where |
|---|---|
| Purpose and decisions | [concept](docs/v2-concept.de.md) (German) |
| The table, the requests, the delivery | [data contract](docs/v2-data-contract.de.md) (German) |
| Plain text and Markdown | [plain text rules](testvectors/plain-text.md) |
| The control | [`pcf/src/README.md`](pcf/src/README.md) |
| The plug-in | [`server/README.md`](server/README.md), [`docs/server-architecture.md`](docs/server-architecture.md) |
| The solution, notes for administrators | [`powerplatform/README.md`](powerplatform/README.md) |
| The tests of the setup page | [`setup-page/README.md`](setup-page/README.md) |

Each release has two packages: `AyontoMention_<version>_managed.zip` for every
environment in which the control is not developed, and `AyontoMention_<version>.zip`,
unmanaged, for development or to look inside. They hold the control
`Ayonto.AyontoMentionControl`, the table `ayonto_text`, two roles, a signed plug-in
assembly with six steps on that table, the setup page, and the tables `ayonto_mention`
and `ayonto_mentionevent` of 1.x, which 2.x neither reads nor writes.

## Development

Everything can be built and tested without a Dataverse environment. You need Node.js
≥ 24, and the .NET SDK named in `global.json` for the server side and the package. The
control uses the platform libraries React `16.14.0` and Fluent `9.46.2`, as its manifest
declares them.

```bash
npm ci --prefix pcf     # install exactly what package-lock.json pins
npm run build
npm run lint
npm run typecheck
npm test
```

The tests of the setup page run in the Chrome that is installed on your machine:

```bash
npm ci --prefix setup-page
npm test --prefix setup-page
```

```bash
dotnet test server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj -c Release
```

```
.
├── pcf/                 # the control
├── powerplatform/       # Dataverse solution, data contract, setup page
├── setup-page/          # tests of the setup page and the model they run against
├── server/              # plug-in assembly (net48), its rules and their tests
├── testvectors/         # expected results shared by client and server
├── tools/powerplatform/ # generators for the solution source
└── docs/                # guide, concept, data contract, architecture, checklist
```

Solution source is generated or exported, never written by hand.

## Roadmap

1. **2.0** — formatted text and the tool's table, and the setup page with 2.0.1
2. **2.1** — mentions, told in the app and by e-mail; formatting can be switched off
3. **2.2** — buttons for formatting, and mentions right next to it; 2.2.1 — a setup page
   that leads step by step, one field for reading and writing, and images
4. Teams, with a release of its own
5. Buttons for tables, templates, a view of the history of mentions
6. Replacing the older mention control, and taking over its history

No release date is promised. What a release contains is said in its
[notes](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/releases).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). This repository is public and stays
customer-neutral: no tenant or environment identifiers, no real addresses, no customer
schema. That applies to every contribution, including issues and screenshots.

## License

MIT. The control contains code of the CodeMirror project, see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
