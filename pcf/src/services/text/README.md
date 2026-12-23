# Connection of a text field to the tool table

This folder and `../../textfield/` connect one field of a form to the tool
table `ayonto_text`: they read the Markdown that belongs to the plain text of
the column, store what the user formats as a draft, and have the draft made the
valid version once the form has saved the text. There is no user interface in
here. The editor tells the controller what happens to the field, and the
controller answers with a snapshot.

The rules are the contract's: `docs/v2-data-contract.de.md`, sections 6, 6.1,
6.8, 6.13 and 8.1, and `powerplatform/contract/ayonto_text.contract.json`. The
contract file is not part of the bundle. Every value the control takes from it
stands in `contract.ts`, and `tests/text/contract.test.ts` holds each of them
against the file.

## Files

| File | What it is |
| --- | --- |
| `contract.ts` | The values of the contract the control needs: columns, request kinds with their inputs and result cases, limits, the table of reactions. |
| `webApi.ts` | The three calls of `context.webAPI` the control uses, and the scheduler (timers and a clock) that tests replace. |
| `transport.ts` | One request from the first call to its outcome: create, read, evaluate, delete, with the time limit and the one retry. |
| `reactions.ts` | What follows an outcome, looked up in the contract's table. Nothing is decided there. |
| `requests.ts` | What goes into the row of each request kind, and what its result means. |
| `pageMemory.ts` | What the controls of one page share: "page off", one queue per field, the start of the last clean-up sequence. |
| `cleanup.ts` | The sequence of `cleanup.run` calls of a page. |
| `fake/` | A fake of the Web API and a clock that is set, for tests. Not imported by anything that ships. |
| `../../textfield/textFieldController.ts` | The controller of one field. |
| `../../textfield/types.ts` | Snapshot, states, hints, and what the editor passes in. |

## Interface for the editor

```ts
import { TextFieldController } from "../textfield";

const controller = new TextFieldController({
    api: context.webAPI,
    userId: context.userSettings.userId,
    onChange: (snapshot) => render(snapshot),
});
```

| Call | When | What it does |
| --- | --- | --- |
| `load(input)` | The form was loaded or shows another record. | Drops everything known about the field, asks for the settings, reads the field, brings the Markdown in line with the column. |
| `opened(input)` | The same form read its data again. | Reads the field again. The settings, "field off" and "no draft" stay as they are. |
| `change({ markdown })` / `change({ plainText })` | The user changed the text. | Notes the text. With formatting, stores it as a draft 300 ms after the last change. |
| `leave()` | The user left the field. | Stores a change that is waiting at once. |
| `saved({ recordId, columnText })` | The form saved the record. | Binds the draft of a record that was new, then commits the draft. |
| `dispose()` | The control is destroyed. | Stops timers, discards answers that still arrive, calls the listener no more. |
| `snapshot` | Any time. | What the editor is to show right now. |
| `whenIdle()` | Tests. | Fulfilled when nothing the controller began is waiting or under way. |

No call throws, and no promise is rejected. `load`, `opened` and `saved` return
promises the editor need not wait for.

The controller never writes the column. `snapshot.rewriteColumn` tells the
editor to write `snapshot.plainText` into it.

### Snapshot

| Field | Meaning |
| --- | --- |
| `state` | How the field is shown and edited, see below. |
| `markdown` | The Markdown of the field, or `null` without formatting. |
| `plainText` | The plain text the controller holds for the column. |
| `rewriteColumn` | The column holds the text in another form; the editor is to write it. |
| `revision` | Counts up when the controller itself replaced the Markdown. The editor takes `markdown` over when it changes and leaves its own text alone otherwise. |
| `hints` | What the user should be told, as data. At most one hint of a kind. |

### States

| State | Meaning | Sends drafts |
| --- | --- | --- |
| `loading` | Nothing is known yet. The field shows its plain text. | no |
| `formatted` | The field has Markdown and is edited with formatting. | yes |
| `plainText` | Plain text until the field is loaded again; a hint says why. | no |
| `tooLong` | The text is longer than the limit. Formatting returns once it is short enough. | no |
| `readOnly` | The user may not change the field. The Markdown is shown when there is one. | no |
| `notEnabled` | The column does not use the tool. | no |
| `unavailable` | The tool cannot be used for this field or this page; the hint says which. | no |
| `pluginInactive` | The plug-in is not active. Nothing more is sent on this page. | no |

In every state the field stays usable as plain text, and the record can be
opened and saved.

### Hints

| Kind | Meaning |
| --- | --- |
| `outsideChange` | The text was changed outside the editor. Carries `outcome`, `reason`, `unformatted` and `joined` as the plain text core returned them. |
| `notStored` | The formatting is not being stored at the moment. Carries the contract's name of the reaction and the plug-in's code; both are `null` when the control held the Markdown back itself. |
| `unavailable` | The tool does not answer, for the field or for the page (`scope`). |
| `otherVersion` | Somebody else stored a newer version, and it replaced the Markdown of this session. |
| `error` | Something failed that should not have. Plain text until the field is loaded again. |

## Flow

### Loading

1. `settings.read` is the first request of a field. Until it is answered no
   content leaves the browser. If its result says that a clean-up is due, the
   clean-up sequence starts beside the field, whether or not the column is
   enabled. A column that is not enabled ends in `notEnabled`.
2. A record that is not saved has no version: its text is written down as the
   first Markdown, and no field is read.
3. Otherwise `field.read`. `oversize` ends in `tooLong`, a withheld version in
   `readOnly`. For every other state the Markdown (empty for `none`) is brought
   in line with the text of the column by `applyOutsideChange`.
4. The result is shown. Its `outcome`, `reason`, `unformatted` and `joined`
   become the hint `outsideChange`; nothing is said when nothing changed or
   when the Markdown is the first one of the field. Without a projection the
   Markdown is not the field's formatting: `too-long` ends in `tooLong`,
   `limit` and `unreadable` in `plainText` for this loading.

Loading writes nothing. What the reconciliation changed is stored with the next
change the user makes, never without one.

### Draft

A change starts a wait of 300 ms; every further change starts it anew, and
leaving the field ends it at once. Then the Markdown is read back with
`readMarkdown`, and only Markdown that was read back is sent, with the hash of
its plain text and the next sequence number. Changes made while a draft is
under way end in one more draft with the newest state. A draft that was not
stored is not sent again by itself: the next change sends.

A record that is not saved yet gets a preliminary id. Its drafts name that id
instead of the record, count from 1 and name no base version.

### Commit

`draft.commit` follows a draft at once when the plug-in says that only the
formatting changed (`matchesStored`), and otherwise when the form has saved the
record. It names the version and the sequence number of the draft. After it the
next draft is based on the new version. When the form saves a record that was
new, a change that is still waiting goes out under the preliminary id, and
`draft.bind` moves the draft to the record.

### Requests of one field, and of one page

Requests of one field run one after the other, also when two controls show the
same field. Different fields send at the same time. "Page off" and the start of
the last clean-up sequence live in the memory of this module and are shared by
every control of the page; nothing is kept in `sessionStorage` or
`localStorage`.

### After a request that was not done

The reaction is looked up in the contract's table and carried out by the
controller:

| Reaction | What the control does |
| --- | --- |
| `pageOff` | Plain text in every field, nothing more is sent on this page, no clean-up either. |
| `fieldOff` | Plain text, nothing more is sent for this field until the form is loaded again. |
| `noDraft` | The field stays as it is, no further `draft.save` for it. |
| `later` | Not before 60 s, and then only with a new change. |
| `resendOnce` | The draft is sent once more with the reported sequence number + 1, and the commit after it if the commit was refused. A second rejection ends it. |
| `rereadOnce` | The request is not repeated; the field is read once. |
| `plainText` | Plain text until the field is loaded again. |
| `retryOnce` | The transport creates the request once more under the same id. |
| `keepAndHint`, `keepAndSendWithNextChange` | The state is kept, a hint is shown, the next change sends. |
| `plainTextUntilReload` | Plain text and a hint; read again with the next loading. |
| `nothing` | Nothing. |

A request without a result says nothing about the others: the Markdown of the
session stays, and only what the table names follows.

### Errors

Every throw of the plain text core, every failed request and every throw of the
editor's own listener is caught. The worst that follows is plain text with the
hint `error`.

## The fake of the Web API

`fake/fakeTextWebApi.ts` stands in for the platform, not for the plug-in. What
the plug-in answers a test tells it, from the shared scenarios in
`testvectors/text-protocol.json` or in its own words. On its own it does what
the contract's matrix assigns to the fake of the Web API (section 6.13): a clock
that is set, "plug-in not active", a result worked out at every retrieve and
only for the creator of a living row, a second create of the same id that
fails, the limit of open requests, the form of an error and the field that
carries it, `$select`, and the guards against changing and deleting rows.

`tests/text/scenarios.test.ts` runs every scenario of the shared file that
names the fake of the Web API, through the transport and through the
controller, and fails when one is left out.
