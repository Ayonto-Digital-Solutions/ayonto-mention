# Connection of a text field to the tool table

This folder and `../../textfield/` connect one field of a form to the tool
table `ayonto_text`: they read the Markdown that belongs to the plain text of
the column, store what the user formats as a draft, and have the draft made the
valid version once the form has saved the text. There is no user interface in
here. The editor tells the controller what happens to the field, and the
controller answers with a snapshot.

The rules are the contract's: `docs/v2-data-contract.de.md`, sections 6, 6.1,
6.8, 6.13, 6.14, 8.1 and 10.5, and `powerplatform/contract/ayonto_text.contract.json`. The
contract file is not part of the bundle. Every value the control takes from it
stands in `contract.ts`, and `tests/text/contract.test.ts` holds each of them
against the file.

## Files

| File | What it is |
| --- | --- |
| `contract.ts` | The values of the contract the control needs: columns, request kinds with their inputs and result cases, limits, the table of reactions, the table for the reading after a commit that was not done. |
| `webApi.ts` | The three calls of `context.webAPI` the control uses, and the scheduler (timers and a clock) that tests replace. |
| `transport.ts` | One request from the first call to its outcome: create, read, evaluate, delete, with the time limit and the one retry. |
| `reactions.ts` | What follows an outcome, and which row a reading falls under, looked up in the contract's tables. Nothing is decided there. |
| `requests.ts` | What goes into the row of each request kind, and what its result means. |
| `pageMemory.ts` | What the controls of one page share: "page off", one queue per field, which change of the user something was sent for last, who was picked in each field, the start of the last clean-up sequence. |
| `cleanup.ts` | The sequence of `cleanup.run` calls of a page. |
| `../../textfield/people.ts` | Whom a text mentions, and the turn of whoever was picked and is to be registered. |
| `../../textfield/withoutFormatting.ts` | How the text of a column without formatting is read: as what it is. |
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
| `load(input)` | The form was loaded or shows another record. | Drops everything known about the field, asks for the settings, reads the field, brings the Markdown in line with the column. What the user changed and what the form saved is still sent for the field before, see "Leaving a field"; nothing else that was begun for it is carried out. |
| `opened(input)` | The same form read its data again. | Reads the field again. The settings, "field off" and "no draft" stay as they are. A change that is waiting is stored first, and what `saved` began is carried out first. What the user made of the Markdown and is not the valid version yet stays, see "Reading a field again". |
| `change({ markdown })` / `change({ plainText })` | The user changed the text. | Notes the text. With formatting, stores it as a draft 300 ms after the last change. An editor with formatting whose Markdown became too long reports the plain text with that change in it, not the Markdown as it is written: often a text within the limit, while the state is still `formatted`. It is the newest text of the user until the editor reports Markdown again. It does that once the text, brought into the last Markdown it knows, is short enough. |
| `mentioned({ directory, picked })` | Whom the text mentions changed, or the user picked somebody. In the same turn as the change of the text, before it or after it. | Takes in who is known, and has whoever was picked registered, see "Mentions". |
| `leave()` | The user left the field. | Stores a change that is waiting at once, and registers whoever was picked. |
| `saved({ recordId, columnText })` | The form saved the record. | Commits the draft. For a record that was new it binds the draft to the record instead, which makes it the valid version in the same step. After that it registers whoever was picked; for a record that was new, whoever of them stands in the text that was saved. Without an id, or with that of another record, it does nothing. |
| `savedOtherwise(recordId, became)` | There is an id where there was none, and the text of the column does not prove that it is the same record. | Binds nothing, and sends nothing with content before the field is read, see "A new record that has an id now". |
| `wasStored(columnText)` | The column holds another text than the user has now. | Says whether that is one they have typed on from: a draft of it was stored since the version the field is based on. Then the form saved it while they typed, and `saved` is to be called with it. |
| `dispose()` | The control is destroyed. | Stops timers, discards answers that still arrive, calls the listener no more. What the user changed and what the form saved is still sent, see "Leaving a field". |
| `snapshot` | Any time. | What the editor is to show right now. |
| `whenIdle()` | Tests. | Fulfilled when nothing the controller began is waiting or under way. |

No call throws, and no promise is rejected. `load`, `opened` and `saved` return
promises the editor need not wait for.

The editor reports what happens as it happens. `saved` and `opened` may follow
each other at once: the commit is sent before the field is read again. When
`opened` is called again while it waits, the last call is the one that reads.
What the user changes while it waits is newer than the text `opened` was called
with: then their text is the one the field is read for. That is the usual course
of saving and typing on.
When it is called again while the field is being read, the reading that is
overtaken passes on what it was to take over, and what the user typed meanwhile.
A change that is held back for a later time (reaction `later`) is not sent by
`opened` either: the field is read without it.
After the first save of a record that was new, `saved` has to be called with
the id of the record before `opened` names that record: it is `saved` that
binds the draft. The same goes for `savedOtherwise`, which stands in its place. An `opened` without an id that still waits when `saved` names
the record reads that record.
`saved` may come late. Its `columnText` says which text the form saved, and is
never taken for the text of the field: what the user typed since stays. A text
that something else wrote into the column is reported with `opened`. An empty
column is reported to `saved` as the empty text; `null` says that the text is
not known, and then it is taken to be the one the user had made at that moment.

The promise of `load` and `opened` is fulfilled when the reading is through,
which includes storing a change from outside where that is done unasked (see
"Loading"). The snapshot leaves `loading` before that.

The controller never writes the column. `snapshot.rewriteColumn` tells the
editor to write `snapshot.plainText` into it. It stays `true` until `saved`
reports the column in its canonical form, or the field is loaded again.

The option `userId` is taken and normalized, and has no effect: whether a
version that is read again is the session's own is told by its Markdown alone,
whoever stored it (see "After the field was read again").

### Snapshot

| Field | Meaning |
| --- | --- |
| `state` | How the field is shown and edited, see below. |
| `features` | What the column is set up for: `formatting` and `mentions`. `null` until the settings are known, and when they cannot be read. `mentions` turns to `false` when nobody can be mentioned any more. |
| `markdown` | The Markdown of the field, or `null` without formatting. |
| `plainText` | The plain text the controller holds for the column. |
| `rewriteColumn` | The column holds the text in another form; the editor is to write it. |
| `directory` | Who is mentioned in the text, each once, in the order of the text. With a new `revision` it belongs to the text shown then; after that it follows what the picker reports. |
| `revision` | Counts up when the controller itself replaced the Markdown: after loading, after reading again, when somebody else's newer version took its place, when a plain text that was too long became short enough, and when a name in the text turns out to be somebody. The editor takes `markdown` over when it changes and leaves its own text alone otherwise. |
| `commitPending` | Something is to follow the next save of the form: a draft of this session is stored or under way that is not the valid version yet, formatting could not be stored and may be sent once more, or somebody who was picked is still to be registered. |
| `hints` | What the user should be told, as data. At most one hint of a kind. |
| `notTold` | Whoever was picked and will not hear of it, with the plug-in's code. The name stays in the text. |

PCF does not tell a control that the form was saved. While `commitPending` is
`true` it is worth finding out, by reading the column, and calling `saved` once
it was. While it is `false` a save has nothing to bring about; a change that is
still waiting for its moment makes it `true` as soon as its draft goes out. It
is `true` while the field is read again, too. It stays `true` after a commit
that was refused as long as the draft is there, and after a draft that could
not be stored: a later save can still have it stored and committed. So `saved`
is to be called once for each save of the form, not each time the column is
found to hold the text: every call sends what is outstanding again. Only what
was put off to a later time (reaction `later`) is not repeated: after that only
a new change sends anything, and `commitPending` is `false` until then.
Once a reading says that the draft is gone, it is `false`, and so it is in a
control whose change a second control of the same field on the page has
overtaken. The controller itself never reads the host table.

### States

| State | Meaning | Sends drafts |
| --- | --- | --- |
| `loading` | The field is being read. The first time nothing is known yet, and it shows its plain text. See "Changes while the field is read". | no |
| `formatted` | The field has Markdown and is edited with formatting. | yes |
| `unformatted` | The column is set up without formatting: plain text on purpose, in which `**` is two asterisks. See "A column without formatting". | where it names somebody |
| `plainText` | Plain text until the field is loaded again; a hint says why. | no |
| `tooLong` | The text is longer than the limit. Formatting returns once it is short enough. | no |
| `readOnly` | The user may not change the field. The Markdown is shown when there is one. | no |
| `notEnabled` | The column does not use the tool, or neither formatting nor mentions of it. | no |
| `unavailable` | The tool cannot be used for this field or this page; the hint says which. | no |
| `pluginInactive` | The plug-in is not active. Nothing more is sent on this page. | no |

In every state the field stays usable as plain text, and the record can be
opened and saved.

### Hints

| Kind | Meaning |
| --- | --- |
| `outsideChange` | The text was changed outside the editor, and the Markdown was brought in line with it. Carries `outcome`, `reason`, `unformatted` and `joined` as the plain text core returned them, and `stored`: `false` means "brought in line, held and shown in this session only", `true` means "brought in line and stored" — that Markdown is the valid version of the field by now. |
| `notStored` | The formatting is not being stored at the moment. Carries the contract's name of the reaction and the plug-in's code; both are `null` when the control held the Markdown back itself. Not given while the user has not changed the field since it was read, see "Storing a change from outside"; it is given with their first change then. |
| `unavailable` | The tool does not answer, for the field or for the page (`scope`). |
| `otherVersion` | Somebody else stored a newer version, and it replaced the formatting of this session. The text is still the user's. It stays until the Markdown of the session has become the valid version, or the field is read anew. |
| `error` | Something failed that should not have. Plain text until the field is loaded again. |

## Flow

### Loading

1. `settings.read` is the first request of a field. Until it is answered no
   content leaves the browser. If its result says that a clean-up is due, the
   clean-up sequence starts beside the field, whether or not the column is
   enabled. A column that is not enabled ends in `notEnabled`, and so does one
   for which formatting and mentions are both switched off. A plug-in of 2.0
   does not name the switch for Markdown: the text is formatted, and nobody can
   be mentioned.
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

5. A change the user makes while the field is loading is the user's change:
   it is not reported as one from outside, and it is stored as a draft a moment
   after the field was read.

#### Changes while the field is read

The editor stays usable in `loading`, and every change it reports counts:

- The first time (`load`) it edits plain text. Nobody knows the formatting of
  the field yet, so Markdown that is reported counts with its text only: the
  text is brought into the Markdown that is read, or is the first one there is.
- When the field is read again (`opened`) the snapshot has no Markdown until
  the reading is through. The editor goes on with the Markdown it shows, and
  what it reports is the user's newest state: it stays after the reading by the
  rules of "Reading a field again", also when only the formatting changed. It
  takes over what the snapshot shows once `revision` counted up.
- Markdown that is too long or cannot be read back counts as it is written the
  first time: nothing is read over the limit. When the field is read again it
  stays the user's Markdown, as any other, as long as the column holds it as it
  is written.
- Where the version that is read has the user's text already, nothing is stored
  for what they typed meanwhile. A version of somebody else stays theirs, and the
  hint `otherVersion` stays with it.
- When the form saves while the field is read again, the change it saved is
  stored and committed after the reading, before anything newer goes out.
- In a field that may only be read nothing of it counts.

#### Storing a change from outside when the field is loaded

What the reconciliation brought in line is stored with the next change the user
makes. Without one it is stored at once, by `draft.save` and `draft.commit`,
only where that can keep formatting and never replace it — when all of this is
true:

- the state of the field is `stale`, and its Markdown was handed over;
- the reconciliation says `carried` or `partly`. `replaced`, for whatever
  reason, and `unchanged` are never stored without a change of the user;
- the column needs no rewriting (`columnNeedsRewrite` is false);
- one hash, three times: the `storedHash` of the result, the hash of the text
  the form holds for the column, and the hash of the plain text of the Markdown
  that was brought in line;
- the field may be written, and `settings.read` was answered with `enabled`;
- the `draftSequence` of this `field.read` is 0: the user has no draft of their
  own for the field, from another window say, that this one would replace.

It is tried once for each loading of the form (`load`); reading again
(`opened`) does not try a second time. One attempt is one draft and one commit,
each with the transport's one repetition of the same request, and nothing
else: no draft with a higher number after `DRAFT_OUTDATED`, no commit that is
sent once more after the field was read again, and none when the form is saved
later. It runs inside the task of the reading,
so two controls of the same field store once: the second one reads after the
first is through and finds the valid version. What is shown does not wait for
it, and the hint `outsideChange` says `stored: false` until the commit went
through.

Nobody asked for this, so while the user has not changed the field no hint
says that formatting is not stored or was not taken over (`notStored`,
`otherVersion`), whatever became of the draft, the commit or the reading after
it. `outsideChange` with `stored: false` is what they see. What the reaction
does holds all the same: "no draft", "later", "field off", "page off"; and a
state of the field is shown as ever. A newer version of somebody else that the
reading finds is simply shown, as loading would have shown it. With the first
change of the user the hint that was held back is given.

A change the user makes meanwhile goes first: its draft follows in the same
queue with the next number, and only it is committed.

### Reading a field again

`opened` keeps what the user made of the Markdown and is not the valid version
yet: a change no draft has stored, and a draft the form has not saved the text
of. Nowhere else could it be read. It is brought in line with the column as the
form holds it now, and the hint `notStored` stays where it was given, as does
`outsideChange` while its Markdown is not the valid version. Markdown that is too long
cannot be brought in line: it stays when the column holds it as it is written,
and gives way to the text of the column otherwise. What then holds depends on the version
that is read:

- It is the version the session is based on, or there is none: the Markdown
  stays, a stored draft still waits for the form to save, and a change that is
  not stored waits for its next occasion. A stored draft that is not there any more
  is stored once more. One the user stored in another window since is not
  replaced: that is settled when the form saves.
- The server still has a text that is too long (`oversize`), and the user has
  shortened it: the Markdown stays where it is within the limit and the form holds
  its text, whether it was shortened before the answer or after it. The next draft
  names no base version. Otherwise the field is `tooLong`.
- It is the Markdown of the session: the draft did become the version. Nothing
  is outstanding.
- It is newer, and the Markdown of an earlier draft of this session or of the
  version it is based on: the Markdown stays on top of it. A stored draft is
  stored once more, because it names a version that is not the last one any
  more.
- It is newer and none of these: it takes the place of the Markdown, with the
  hint `otherVersion`. Where the form still holds the text of the change, that
  text stays the user's: it is carried into the version that was read, and
  stored as a change of theirs.

When something else wrote the column meanwhile, the Markdown is another than the
stored draft holds. That is said (`outsideChange`) and not sent by itself. It
goes out with what the user does next: a change, leaving the field, the form
saving, or the field being left for good.

A field that cannot be read again keeps its Markdown and its draft, with the
hint `notStored`; only "field off" and "page off" apply. Nothing is stored
unasked over a change of the user. Another record, another column and a form
that is loaded anew (`load`) begin with what is stored.

### Draft

A change starts a wait of 300 ms; every further change starts it anew, and
leaving the field ends it at once. Then the Markdown is read back with
`readMarkdown`, and only Markdown that was read back is sent, with the hash of
its plain text and the next sequence number. Changes made while a draft is
under way end in one more draft with the newest state.

A draft that was not stored is not sent again by itself. It goes out with the
next change, and without one when there is an occasion: the form saves
(`saved`), the user leaves the field (`leave`), or the field is left for good
(`load`, `dispose`). Each of them sends it once more, and no more than that.
The same holds for formatting whose stored draft is not there any more, and for
a Markdown that was brought in line with a column something else wrote, once
the user has changed the field. Nothing goes out this way after `later`, where
only a new change is sent, and nothing while the field is off, the page is off,
no draft is taken for the field, it may only be read, or its text is too long.

A record that is not saved yet gets a preliminary id. Its drafts name that id
instead of the record, count from 1 and name no base version.

### Commit

`draft.commit` follows a draft at once when the plug-in says that only the
formatting changed (`matchesStored`), and otherwise when the form has saved the
record. It names the version and the sequence number of the draft. After it the
next draft is based on the new version.

Each save of the form is taken in when `saved` is called: the text it saved and
the change that was waiting at that moment. What is committed for it is what
belongs to that text:

- The change that was waiting is stored and committed, unless it was stored
  already; then it is only committed. When the user types on before it is its
  turn, it goes first all the same.
- When that change does not belong to the saved text and the draft that is stored
  does, the draft is committed.
- When neither does — something else changed the text while the form saved — the
  newest state is stored and nothing is committed: the plug-in would refuse it.

The newest state is stored after it, as an ordinary draft. While a save has not
had its turn, no other draft goes out. So the last draft is always the newest
state, and nothing is committed twice.

When a newer version of somebody else is found before it was the turn of a
save, the change that belongs to it gets the formatting of that version, as the
newest state does. So their formatting is not replaced by an older one of this
session.

When the form saves again before it was the turn of the save before, the column
holds the later text. Only the later save is followed then, unless both name the
same text and the change that belongs to it was waiting at the first one.

While the form was saving the user can have typed on, and the draft of the
newer text can have taken the place of the one that was saved. When `saved`
names that earlier text, the last draft that was stored for it is stored once
more and made the valid version, and the newest state follows it. A draft that
was refused, or whose answer never came, is not taken for this.

When the text the form saved is not known (`columnText: null`), it is taken to
be the one the user had made when `saved` was called.

When the form saves a record that was new, a change that is still waiting goes
out under the preliminary id, and `draft.bind` moves the draft to the record
and makes it the valid version; no `draft.commit` follows. When the form saves
again before that draft is stored, only the later save is followed by a
`draft.bind`. Two controls of the same field bind one after the other. A record that is read again before its
first save keeps its preliminary id, its sequence number, its formatting and
the draft that is to be bound.

When the user types on while the draft for the saved text is under way, that
draft is committed all the same, and the newer state is stored after it. A
field that has become plain text commits nothing.

### Mentions

Two things are kept apart. **Stored** with the text is everybody whose name
stands in it, whoever mentioned them: the directory of a draft is what
`readMentions` finds in its plain text among the people known, and never
anybody else. Known is whoever a version named, was picked or was reported by
the picker since the form was loaded. A name is one person: where the session
and a version mean somebody else by it, the session goes first.

**Registered** (`mention.register`) is only who the user picked since the form
was loaded, once for each time they were picked. Loading, reading again, a
change from outside and a second control register nobody. The occasions are:

- the time of grace is over (`graceSeconds` of the settings), counted from the
  moment they were picked;
- the form was saved, or the user left the field: that ends the time of grace.
  Whoever was picked after the text that was saved keeps theirs;
- the field is left for good (`load`, `dispose`).

At every one of them the name has to stand in the text at that moment. Where it
does not, nothing is sent, and the next occasion looks again: undoing can bring
it back. A record that is new waits for its first save, and then only those have
their turn who stand in the text it was saved with, where that is known. The
others wait for the next occasion. A registration goes out
after everything that was begun for the field before it, so the text is stored
first, but it does not depend on what became of the draft or the commit. It goes
out as well where no draft is sent any more ("no draft", plain text after a
refusal of the draft).

The form can be saved and the field left at the same moment. That is one
registration. For a record that is new it is the one after the save, because
before it there is nothing to register for.

One that had no answer is sent again at the next occasion. Where the first one
took effect, the plug-in answers `duplicate`, and nobody is told twice. The rare
exception is in section 10.1 of the contract. After `later` no occasion counts
for 60 s, not even that the field is left for good. A refusal about the person ends it: they stand in `notTold` until they are
picked again, their name leaves the text, or the form is loaded again.

### A column without formatting

To the controller the plain text is a document like Markdown, whose source is
its own projection. So drafts, commits, saves and fields that are left go the
ways described here. What differs:

- a draft goes out only where the text names somebody, or the version it takes
  the place of does. Taking the last name out stores one more draft, without
  anybody. A draft of this session that named somebody counts like a version,
  until its commit is confirmed or a reading finds no draft: it can have become
  the version without an answer. A text that names nobody is the column's alone;
- a draft has no Markdown, and no hint speaks of formatting;
- the text is always the column's. A change from outside takes its place whole,
  without a hint and without being stored;
- opening the form writes nothing: `rewriteColumn` waits for the first change,
  and is over once the form saved the column in its canonical form;
- after a commit that sends the field back to be read, the rows of "After the
  field was read again" do not hold. The text stays, whoever the version names
  is known as well, and the next change stores on top of it.

A version with formatting stays where it is until a draft of the user takes its
place: switching formatting off changes nothing by itself. Switched on again
over a version without formatting, the field begins with the plain text as its
first Markdown and keeps whom it names.

### A new record that has an id now

A form that saved a new record and a form that left it for another one look the
same: there was no id, and now there is one. A draft or a registration would go
to a record the user never meant. So the control reads the column, and
`NewRecordTexts` compares it with the texts the field had while the record was
new:

| `judge` | When | What follows |
| --- | --- | --- |
| `saved` | The column holds one of these texts. | `saved`: it is the record. |
| `common` | The column holds what the form shows, but any record can hold that: nothing, or what the form puts into every new record. | `savedOtherwise`. Nothing is sent before the field is read. |
| `unproven` | The column holds another text than the form shows. Something changed it while it was saved, or the form is on its way to another record. | `savedOtherwise`. Nothing is sent before the field is read and the user goes on with the text. When the form shows another text before that, it is judged once more, by that text. |
| `typedOn` | The same, but the user went on typing since there is an id. | `savedOtherwise`. Nothing is sent before the field is read. |
| `similar` | The form shows another text, and that is mostly the user's: three quarters of what they added are left, and that is at least a third of the text, or 30 characters in one piece. | `savedOtherwise`. Nothing is sent before the field is read. Nobody who was picked is registered; they stand in `notTold`. |
| `another` | The form shows any other text. | `load`: it is another record. |

Where the field turns out to have a version or a draft already, it is another
record after all and is loaded as one. Otherwise text and formatting go on, and
are stored for this record. Whoever was picked before that waits until `saved`
says that the column holds the text of the user, or until the field is left for
good. Whoever is picked from there on has their turn as in any other record.

Where the column cannot be read, the text the form shows counts in its place, if
that is none of the user's. If it is, `saved` is called without the text: an id
most often means a save, and the formatting would be lost.

A record the user did not touch has nothing that could go astray. It is taken
for saved, or loaded where the form shows another text.

When the form goes on before the column was read, `saved` is called without the
text, unless the form shows a text by then that is none of the user's. Then
nothing is sent. Nothing is sent either where the field is left while something
is still waited for.

### Two controls of the same field

A form can show one field twice. Both controls send as the same user, share the
queue of the field, and there is one draft on the server for both. The changes
of the user are counted over the page. Once something was sent for the record
that holds a later change, a control does not send an older state over it: no
draft, no second one after `DRAFT_OUTDATED`, and no `draft.bind`. A draft that
is not bound for this reason stays under its preliminary id, where it runs out.
Two windows know nothing of each other; there the contract's numbers decide.

The editor tells each control what happens to it, and `saved` to both. When the
user changed the text in one of them, the other one gets it with `opened`. It
does not learn of a change of the formatting alone until it is read again.

The page keeps who was picked in a field until the field is left or a new record
is saved. A control takes somebody from there only with a text it did not write
itself and that names them: the form gives it that text with `opened`, or it is
loaded with it. So a name that is typed in another new record means nobody. A
name in such a text means whoever was picked for it last. Where only the person
behind a name changed and the text did not, the form has nothing to tell: the
other control learns of it when the form is loaded again.

A control that goes before the form told it a text the other one wrote knows only
its own. If somebody it picked was taken out there, and nothing was saved yet or
the draft is not bound yet, they are registered all the same. So the form has to
pass every new text to each control of the field at once.

Whoever was picked is registered by the control they were picked in, where the
newest text it knows names them: its own, or the one the form named since. Where
the other control stored something newer, that waits for the save of the form,
which says what the text is now. Without formatting, a name that came from the
other control can be the version's by now: taking it out stores a draft without
anybody, as if this control had read that version.

A control that was overtaken gives no hint that its own state is not stored: the
other one has the newer state, and says what there is to say.

### Leaving a field

`load` and `dispose` leave a field for good. What is outstanding for it goes out
all the same, under its own key, base version and sequence number:

- what the saves of the form that had no turn yet are followed by, as if the field
  had stayed: the `draft.save` of the change the form saved, unless it is stored,
  and the `draft.commit` or `draft.bind`. For a text the form did not save nothing
  is committed;
- after that the newest state, as one `draft.save`, when it is not stored: a
  change that is waiting, and one that could not be stored before. When it is
  refused with `DRAFT_OUTDATED` it goes out once more under the next number. A
  draft under the preliminary id is bound before the next one is stored for the
  record;
- the `draft.commit` of the last draft when only the formatting had changed
  (`matchesStored`), also of one that was under way already. When the text had
  changed no commit is sent: the plug-in catches it up when the field is read
  the next time (contract, section 6.9). It would not do so for the formatting
  alone, because the version there is belongs to the text of the column. A draft
  that is not what the user last made of the field is not committed either;
- where that last commit is refused with `VERSION_CONFLICT`, also when it was
  under way already or the reading after it was: one `field.read`.
  When the version it finds is this session's own, because the server made an
  earlier draft the version as the last one took its place, the newest state is
  stored and committed once more on top of it. The version of somebody else
  stays as it is.

Nobody waits for the answers. They change neither the snapshot nor anything of
the field that is loaded now, not even when they would turn the page off:
nothing else is read, nothing else that is sent here is sent a second time, and
no hint is given. Whatever keeps a draft from being sent for the field keeps all
of this from being sent too — page off, field off, "no draft", a later time, a field that may only be
read — and so does an answer that says so meanwhile. A record that is not saved
sends its last draft under the preliminary id.

A text the user typed before the field was read for the first time is not sent:
its formatting is not known, and the text is in the column. While the field is
read again its Markdown is known. What the user made of it is sent as it would
have been without the reading, with the plain text brought in that they typed
since.

When the field that is loaded next is the same one, or the record that was new
a moment ago, it is read after all this. Any other field waits for nothing.

### Requests of one field, and of one page

An input without a value is left out of the row that is created: the base
version when none is known, the Markdown of an empty text, whichever of the
two ids is not meant. It is never sent as `null` or as an empty text, because a
`null` can arrive as an empty text over the Web API, and that counts as a value.
Of each entry of the directory exactly the name and the user id are sent. The
plug-in refuses a row with anything else in it, or with a value that has not the
type, length, range or form of its column, and that turns the page off.
`tests/text/support/rowRules.ts` holds every row the tests make against the same
rules.

A row that was read is deleted at once. When the control ends while a create is
under way, nobody knows yet whether there is a row: it is deleted when the
create answers that there is one. Otherwise turning pages quickly would use up
the requests a user may have open.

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
| `pageOff` | Plain text in every field, nothing more is sent on this page, no clean-up either. Requests of other fields that are under way end where they stand. |
| `fieldOff` | Plain text, nothing more is sent for this field until the form is loaded again. |
| `noDraft` | The field stays as it is, no further `draft.save` for it. The hint goes when the draft from before became the version, and comes back with the next change. |
| `later` | Not before 60 s, and then only with a new change. Reading the field again does not shorten that. |
| `resendOnce` | The draft is sent once more with the reported sequence number + 1, and the commit after it if the commit was refused. No hint before that. A second rejection ends it, with `notStored`. Not for the draft that loading stored unasked: that one is never sent again. |
| `rereadOnce` | The field is read once, and what it shows decides, see below. No hint before that. |
| `plainText` | Plain text until the field is loaded again. Whoever was picked before is still registered. |
| `retryOnce` | The transport creates the request once more under the same id. |
| `registerAgain` | `mention.register`: without a hint, again at the next occasion; after `later` not before 60 s. |
| `notNotified` | `mention.register`: the person stands in `notTold`. The others are registered. |
| `mentionsOff` | `mention.register`: nobody is registered for this field until the form is loaded again, `features.mentions` is `false`, and whoever waited stands in `notTold`. The text is stored as before. |
| `keepAndHint`, `keepAndSendWithNextChange` | The state is kept, a hint is shown, the next change or the next occasion sends (see "Draft"). |
| `plainTextUntilReload` | Plain text and a hint; read again with the next loading. |
| `nothing` | Nothing. |

A request without a result says nothing about the others: the Markdown of the
session stays, and only what the table names follows. A `settings.read` that is
not answered, or refused, turns off its own field and no other.

### After the field was read again

A commit or a bind that was not done can have taken effect all the same. The
control reads the field once and looks up what holds (`rereadRowFor`). B is
the version the draft is based on, n its sequence number; "the Markdown" is the
one stored with the draft n, compared character by character. The first row that
fits decides:

| Row | The reading shows | What the control does |
| --- | --- | --- |
| `ownAdopted` | A current version above B with the Markdown, whoever stored it. | It is the valid version. No hint. |
| `ownEarlierAdopted` | A current version above B with a Markdown the control remembers, see below. | The Markdown stays. It is stored once more on top of the version that was read, and committed by the usual rule; the draft before it is not committed any more. No hint. |
| `foreignVersion` | Any other current version above B. | It takes the place of the formatting, with the hint `otherVersion`. The text stays the user's: when it differs, `applyOutsideChange` carries it into the version that was read, and the result goes on as a change of the user. So is the change a save of the form still waits for. |
| `notAdopted` (commit) | The version B, current, and the draft n. | The same request once more, as a new one, for the draft n — only when the first one had no answer. After a code: `notStored`. |
| `noOwnDraft` (commit) | The version B, current, and no draft n. | The Markdown stays, `notStored`; the next change or occasion stores. |
| `bound` (bind) | The draft n at the record, not committed. | The same. |
| `notBound` (bind) | Another sequence number. | The bind once more, as for `notAdopted`. |
| `oversize` | The column is too long. | As when the field is loaded so: `tooLong`, nothing is stored. |
| `otherState` | Anything else, a withheld version too. | The Markdown stays, `notStored`; the next change or occasion stores. |

Whatever the row, a version the reading names is what the next draft is based
on, and the sequence number counts on. The control remembers everything that
comes from the session, or that it goes on from, since the version it is based
on: the Markdown of that version, and every draft that was sent, whatever became
of it. A newer version that is one of them is nobody else's work. Two windows can
store the same when they are loaded, and the reading of somebody else can make a
draft the version early. It is held until a version above its base was seen or
the form is loaded anew. The Markdown of the session is stored on top of such a
version once; when it happens again right away, the next change tries again.

Nothing is read after the second request. For the reading and for that request
only "field off" and "page off" go on applying, and a row that comes back
without a status is "page off" there too. Every other rejection, and no answer
at all, leaves the Markdown with the hint `notStored`; never plain text.

When the Markdown of the session cannot be read back at that moment, its text
is not known and nothing can be carried over: it stays, with `notStored`, on
top of the version that was read.

### Errors

The code of the plug-in is looked for in the text of an error, wherever the host
puts that text: `message`, `raw`, `innerror.message` or `error.message`.

Every throw of the plain text core, every failed request and every throw of the
editor's own listener is caught, and so is a platform that cannot give an id.
The worst that follows is plain text with the hint `error`.

## The fake of the Web API

`fake/fakeTextWebApi.ts` stands in for the platform, not for the plug-in. What
the plug-in answers a test tells it, from the shared scenarios in
`testvectors/text-protocol.json` and `text-protocol-m2.json` or in its own words. On its own it does what
the contract's matrix assigns to the fake of the Web API (section 6.13): a clock
that is set, "plug-in not active", a result worked out at every retrieve and
only for the creator of a living row, a second create of the same id that
fails, the limit of open requests, the form of an error and the field that
carries it, `$select`, and the guards against changing and deleting rows.

`tests/text/scenarios.test.ts` runs every scenario of the two shared files that
names the fake of the Web API through the controller, and every one that is a
single request through the transport as well. It fails when one is left out,
and knows none of them by name. Those the second file replaces run in both
forms: the old one is what a plug-in of 2.0 answers.

`fake/fakeTextFields.ts` answers `field.read`, `draft.save`, `draft.commit`,
`draft.bind` and `mention.register` on top of it as the plug-in would: it holds
the host records, every version, the drafts of each user and who was mentioned
from when to when, and refuses what the contract refuses (`DRAFT_OUTDATED`,
`VERSION_CONFLICT`, `HASH_MISMATCH` and others). It does not know the limits of
`mention.register` and who may be mentioned: a test says so itself.
`tests/text/fakeTextFields.test.ts` holds it against the shared scenarios of
these five requests.

`tests/text/textFieldCourses.test.ts` plays whole courses against it, drawn by
chance from fixed numbers: typing, formatting, saving, late reports, reading
again, leaving, a second control, answers that come late or not at all, and in
some of them a text, or only its Markdown, that becomes too long and is
shortened again. The same courses are played with people who are picked and taken
out, with formatting and without: then whoever was picked and stands in the text
has to have been registered, no more often than they were picked, and nobody
else. In the end the text of the user has to be there, their newest
state has to be a draft or the version, or a hint has to say that it is not, no
older state of theirs may have taken the place of a newer one, and nothing may
hang. A course that fails is printed shortened, as data that can be played
again.
