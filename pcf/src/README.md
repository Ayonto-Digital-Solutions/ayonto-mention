# Application and domain code

Everything in this folder is plain TypeScript and React. It must not import
`ComponentFramework` types directly, so that it can be unit tested without a
Power Apps component framework host.

| Folder        | Responsibility                                                    |
| ------------- | ----------------------------------------------------------------- |
| `components/` | React components rendered by the control (Fluent UI v9).          |
| `editor/`     | The Markdown editor: CodeMirror state, preview, lock, paste.      |
| `hooks/`      | Reusable React hooks.                                             |
| `services/`   | Dataverse access behind interfaces, so tests can substitute them. |
| `textfield/`  | The controller that keeps a field's Markdown in the tool table.   |
| `domain/`     | Pure logic (parsing, matching, formatting). No I/O, no React.     |
| `types/`      | Shared type declarations.                                         |

The PCF adapter lives in `../MentionControl/index.ts` and is the only place
allowed to touch the framework API. Next to it are `fieldConnection.ts`, which
connects the editor with the controller of `textfield/`, `saveWatch.ts`, which
finds out that the form was saved, and `notTold.ts`, which sorts the people who
will not hear of being mentioned by the reason. None imports the framework.

## What the control loads

A field is formatted text, plain text in which people can be mentioned, or
both, as its column is set up. The adapter renders
`components/ConnectedField.tsx`, and through it `components/MarkdownField.tsx`,
the editor under `editor/`, the plain text rules, the paste conversion and the
URL check under `domain/`. The Markdown comes from the controller under
`textfield/`. People are picked with `editor/mentions/`, and found by
`services/dataverseUserSearchService.ts`. Images come from `editor/images/`, and
`services/images/richTextFiles.ts` keeps them.

The field of 1.x is gone. Of it `domain/mentionMetadata.ts` is left, which says
how the companion payload of 1.x is written: the server still reads that payload
and names this file as its format. The control does not load it, and neither
does it load the fakes of the tool table and of the image table
(`services/text/fake/`, `services/images/fake/`), which are for tests only. A test follows the imports of the adapter and fails as soon as one
of them is reachable from it.

## The editor

`components/MarkdownField.tsx` is the field: the editor, the switch between its
three modes and a place for a notice of the caller. `components/MarkdownEditor.tsx`
binds CodeMirror 6 to React. Neither knows Dataverse.

| File                    | What it holds                                                                 |
| ----------------------- | ----------------------------------------------------------------------------- |
| `editor/content.ts`     | The values that cross the edge of the editor, and the one place a field's content is read. |
| `editor/fieldView.ts`   | What a field shows, as whoever holds its Markdown hands it over, and the notices there are. |
| `editor/takeOver.ts`    | Whether content that arrives is what the editor holds already, and where the caret goes. |
| `editor/language.ts`    | The editor's language: `markdownParser` of `domain/markdownSyntax.ts`, behind a guard. |
| `editor/setup.ts`       | Builds the editor state; what changes without new content sits in compartments. |
| `editor/textField.ts`   | What makes the editor a text field where a column is plain text on purpose: a key does what it says. |
| `editor/fieldState.ts`  | Facets and fields: mode, reading, whether the field is plain text, focus, column limit, notices, the link opener. |
| `editor/dropFormatting.ts` | The change that costs a field its formatting, made into its plain text with that change in it. |
| `editor/plainStretches.ts` | Which plain text belongs to a stretch of the Markdown.                     |
| `editor/preview.ts`     | The decorations of all three modes, drawn from the syntax tree.               |
| `editor/widgets.ts`     | What stands in place of markup: bullet, task box, rule, the placeholder of an image from elsewhere. |
| `editor/treeReading.ts` | What is read off the tree beyond node names: link targets, hint blocks, tasks. |
| `editor/links.ts`       | The address a destination stands for, and the one call of `checkUrl`.         |
| `editor/commands.ts`    | Deliberate acts: ticking a task, opening a link, refusing dropped files and dropped HTML. |
| `editor/lock.ts`        | Read-only as a property of the state, in four layers.                         |
| `editor/clipboard.ts`   | Copying, cutting, dragging: the plain text of a stretch, and its Markdown under a type of its own. |
| `editor/paste.ts`       | Pasting and dropping: HTML through `readPaste`, with a notice for each reason it gives when there is no Markdown, and Markdown from an editor, placed so that it stays what it is. |
| `editor/listPaste.ts`   | Pasting a list where a list of its kind already is.                           |
| `editor/linkPaste.ts`   | Pasting into the text of a link, and over a stretch that ends or begins in one. |
| `editor/surroundings.ts` | Whether everything around a paste still reads as it did.                     |
| `editor/limits.ts`      | The limits the editor itself sets.                                            |
| `editor/strings.ts`     | The words the field shows, with English defaults.                             |
| `editor/theme.ts`       | The look, from Fluent tokens only.                                            |
| `editor/formatting/`    | What the buttons and keys do to the Markdown: `inline.ts`, `blocks.ts`, `link.ts`, `enter.ts` and `typing.ts`. `characters.ts` keeps characters that look like signs, `readable.ts` those that would be read as signs and be gone, `unmeant.ts` finds formatting that would come out of them though nobody means it, `masks.ts` remembers which backslashes the editor wrote for that, and `mending.ts` writes signs again that lost their hold. `tools.ts` puts them together and tells the toolbar what holds at the caret. `written.ts` and `lines.ts` read the document as the commands see it, as a whole and line by line, `wrapped.ts` says what has signs or brackets around it, and `unseen.ts` keeps the caret and the keys off signs that are not seen. |
| `editor/mentions/`      | The picker of people, as one addition to the editor (`mentionPicker.ts`).     |
| `editor/images/`        | The images kept in the environment, as one addition to the editor (`images.ts`). |

Rules that hold throughout, each with a test that fails when it is broken:

- **One syntax tree.** The editor parses with `markdownParser` and nothing
  else. No further extension is configured on top of it.
- **One reading.** A field's content is read through `readMarkdown` in
  `readField` and nowhere else. A text that cannot be read as Markdown — too
  long, nested too deep, or failing with an error — is edited as plain text,
  without preview, and goes out as plain text.
- **No markup in the column.** When a change makes a formatted field one that
  cannot be read as Markdown, the document becomes its plain text in the same
  step: the last one derived, with the change at its place in it. Neither the
  masking of a character nor a star ever reaches the column. The field then
  stays plain text until its content is loaded again; undoing the one step
  brings the Markdown back, and a notice says so.
- **What is copied is what is read.** The clipboard's text is the plain text of
  the selection. The Markdown travels next to it as
  `application/x-ayonto-markdown` and goes only into a field with formatting.
  Any page can write that type, so it is held to the same limits and checks as
  other text. The source view copies Markdown as text. A drag carries a mark of
  its own, and only the drop that brings it back takes anything away.
- **Nothing a text names is loaded, and nothing runs.** Pasted HTML goes from the
  clipboard into `readPaste` and nowhere else; the editor never holds a node of
  it, so a form in it has nobody to answer. No `innerHTML`, no element but a
  `span`, a checkbox and a button, no browser storage. The one element that loads
  a picture is made in `services/images/pictureElement.ts`, for an image kept in
  the environment and never for an address in a text. A link is an anchor only when
  `checkUrl` allows the address, and then only in its canonical form; it is
  opened in one place, on a deliberate act, with the address checked again at
  that moment. Clicks on what is drawn in place of characters are the editor's
  as well. A drop without text ends in the editor and never in the browser.
- **A paste stays what it is and leaves what is around it alone.** Both are
  checked against the parser before anything is changed. Where it cannot be
  had, the clipboard's text is pasted, and a notice says so. A list goes into a
  list of its kind next to it, without a blank line, and numbers count on. No
  word that was there may be gone after it or stand in something it did not, a
  heading, a list, a quote or code. That holds for HTML and for what was copied
  here alike. An error on the way ends in the clipboard's text.
- **Read-only is in the state.** A locked field is read-only in CodeMirror
  itself, not greyed out on top of it. A masked field has no editor at all.
- **The editor holds `\n`.** Line ends are those of `canonicalMarkdown`.
- **An addition costs no text.** The picker is handed to the editor as an
  addition. When it fails, the editor goes on without it and with what was
  typed, its history included.
- **A button writes what the parser reads.** Every formatting is worked out on the
  syntax tree and read back before it is written. Where the result would not read
  as asked, nothing changes and a notice says so. Signs somebody wrote by hand are
  left as they are.
- **One editor for one kind of field.** An editor is built with formatting or
  without. Only the first answer of the tool says which it is, so a field that
  turns out to be the other one gets another editor (`hooks/useEditorBuild.ts`),
  with the text, the caret and the focus where they were. That one starts with a
  history of its own: what was typed before can no longer be undone.

## Mentions

`mentionPicker(setup)` in `editor/mentions/mentionPicker.ts` is one addition to
the editor and works alike with formatting and without. `MentionSetup` in
`domain/mentionTypes.ts` says what it is built from and who delivers which part.
It knows neither Dataverse nor the controller.

| File                          | What it holds                                                           |
| ----------------------------- | ----------------------------------------------------------------------- |
| `domain/mentionText.ts`       | Where a mention may begin and end, and what an "@" in front of the caret asks for. |
| `domain/mentionDirectory.ts`  | `readMentions`: who is mentioned in a plain text. Who can stand beside whom, and who is known after a pick. |
| `editor/mentions/mentionPicker.ts` | Puts the parts together, and the keys of the list.                 |
| `editor/mentions/config.ts`   | What one picker is built from, and whether somebody can be mentioned now. |
| `editor/mentions/trigger.ts`  | Whether the caret is behind an "@" that asks for somebody.              |
| `editor/mentions/pickerState.ts` | What is asked for, what came back, and who is the active one.        |
| `editor/mentions/lookup.ts`   | Looks people up: the delay, one question at a time, what is read out.    |
| `editor/mentions/list.ts`     | The list under the "@", and what the text field says about it.          |
| `editor/mentions/pick.ts`     | Writes the person into the text, or says why not.                       |
| `editor/mentions/apart.ts`    | A blank between a name and a word it is pasted or dropped next to.      |
| `editor/mentions/tracking.ts` | Who stands in the text, after every change, and telling the control.    |
| `editor/mentions/open.ts`     | Shows the names, and opens a person on the act that opens a link.       |
| `editor/mentions/closing.ts`  | Signs typed right behind a pick go in front of its space.               |
| `editor/mentions/deletion.ts` | Deletes a name as a whole.                                              |
| `editor/mentions/avatar.ts`   | The round sign of a person, with the first letters of the name.         |
| `editor/mentions/caret.ts`    | Keeps the caret from between that sign and the name.                    |
| `editor/mentions/start.ts`    | Begins a mention from the button of the toolbar.                        |
| `editor/mentions/emphasis.ts` | The bold, italic, struck and marked text and code around a name.        |
| `editor/mentions/theme.ts`    | The look, from Fluent tokens only.                                      |

The rules, each with a test that fails when it is broken:

- **One rule for who is mentioned.** A mention has no sign of its own in the
  text. It is the "@name" of somebody the field knows, at a place where a
  mention may begin and end. `readMentions` finds it in the plain text: for what
  is shown, for what a key deletes, and for what is stored. Positions are never
  moved along with a change, they are read anew. So a name stops being a mention
  when a letter comes to stand in front of its "@", and is one again when that
  is gone. `testvectors/mention-text.json` holds the cases.
- **An "@" opens where a name would be found.** The start of the text, white
  space or an opening bracket has to be in front of it in the plain text, not in
  the Markdown. Signs of formatting in between are looked past, there and behind
  the name: whoever writes `**@Dana**` by hand gets to the "@" before anything is
  bold. In a field with formatting it asks for nobody in code and in the
  address of a link.
- **Only typing asks for people.** A caret that comes by, a paste and a step back
  in the history do not. Nothing is looked up before the first character, one
  question is on its way at a time — one without an answer is given up after 15
  seconds — and an answer counts for its own question alone. The error of a
  search that failed is dropped: it can carry the address of the environment.
- **A pick is written so that it is found again, or not at all.** The change is
  built and looked at first. It is refused, with the reason in the list, when it
  would not fit or would cost the field its formatting, when the field names as
  many people as it can hold, and when the name could not be found again or would
  mean somebody else. `MentionRefusal` has the reasons. The text then stays as it
  was typed.
- **A name is one thing.** A deletion with the caret that takes a part of it
  takes all of it, with the space and the signs of formatting that would be left
  over. A selection deletes just what was selected.
- **A pick is told once.** `onChange` names the person who was picked, and
  otherwise says only that the people in the text are others. Undoing and doing
  again is no new pick.
- **A name opens the person the way a link opens.** For reading it is a click,
  while editing a click with Ctrl or Cmd, and Ctrl+Enter or Cmd+Enter with the
  caret in the name. That key is said in the description of the field, with
  formatting and without. In the source mode nothing opens. Where a link has a part of
  the name, the click is the link's. The editor calls `open` of its setup; the
  control checks the id and asks the framework for the record. A host that cannot
  open a form has no `open`, and the name then does not offer it.
- **Names are text.** The list is built from `span` and `textContent`, and the
  title of a name is an attribute.
- **Nobody is offered in a field that must not change,** without a connection, or
  once mentions are turned off. What stands in the text stays a mention.

## Images

An image is one row of `msdyn_richtextfile`, the table the rich text editor of
the platform keeps its images in. The text refers to it as
`![name](ayonto-image:<id>)` and holds nothing else, and the column names it by
its file and its identifier. `domain/imageTypes.ts` says what the parts are built
from.

| File                              | What it holds                                                        |
| --------------------------------- | -------------------------------------------------------------------- |
| `domain/imageReference.ts`, `domain/imageTarget.ts` | The one spelling of a reference, and which image a piece of Markdown points to. |
| `domain/imageFile.ts`             | Which files are taken, by their first bytes, and under which name.   |
| `components/ImagePicker.tsx`      | The window for choosing files.                                       |
| `editor/images/pictures.ts`       | Shows the images of a text in place of their Markdown.               |
| `editor/images/taking.ts`         | Images that are pasted or dropped.                                   |
| `editor/images/uploads.ts`        | Files on their way into the text.                                    |
| `editor/images/heldText.ts`       | Which text a file was taken for: a file goes no further once the field holds another. |
| `editor/images/writing.ts`        | Writes an image into the text, or says why that cannot be done there. |
| `editor/images/textWithImages.ts` | Keeps the images of a copy that goes in as text.                     |
| `editor/images/knownImages.ts`    | Makes an image the field knows an image again where the column brings it back as words. |
| `editor/images/ownImage.ts`       | Which images of a text are kept in the environment.                  |
| `services/images/richTextFiles.ts` | The rows: asking for the table, creating, putting the image in, entering the record. |
| `services/images/pictureElement.ts` | The element that shows an image.                                   |
| `services/images/table.ts`, `readFile.ts`, `errors.ts` | The table the images are in, reading a file for it, and what an error of it means. |

The rules, each with a test that fails when it is broken:

- **A file on its way is no part of the document.** It stands beside the text, at
  the place its image will come to, so nothing half done is ever saved.
- **The file goes in as it is.** PNG, JPG and GIF, up to 10 MB, ten at once.
- **Stored is what is there.** The row is made first and the image put into it after
  that: sent along with a new row, the platform leaves it out without an error. The
  row is looked at before the text refers to it, and a second time before it counts
  as empty.
- **A record only when it is proven.** The row names the record once the field was
  read with it, or the column was read after a save and names the image.
- **A file belongs to the text it was added to.** Once the field holds another
  one, or the record is left, everything on its way ends.
- **Nothing is deleted** but the row just created, where no text comes to refer to
  it: the upload is given up, its image did not arrive, or the text has no room.
- **Where images are off**, the field is locked or the text has no formatting,
  there is no button and no file is taken. Images that stand in the text show
  either way.

## The connection to the stored Markdown

The bound column holds the plain text, and the adapter alone writes it, before
anything else is asked. The Markdown is kept in the tool table by the
controller of `textfield/`; `services/text/README.md` says how. When the tool
cannot be had, or anything in the connection fails, the field goes on as plain
text and is saved as usual. The text of the user never depends on the tool
table.

| What happens                       | What the adapter does                                       |
| ---------------------------------- | ----------------------------------------------------------- |
| The first drawing, another record  | `load`                                                      |
| Another text for the same record, or another lock | `opened`                                     |
| The user types                     | writes the column, then `change`                            |
| The user picks somebody, or the people in the text are others | `mentioned`                      |
| The focus leaves the field         | takes over content that waited for that, then `leave`       |
| The form was saved                 | `saved`, once for each save                                 |
| A new record has an id             | `saved` with it, then `opened`. Another text of the form in between is told at once |
| The control is taken off the form  | `dispose`                                                   |

`FieldConnection` turns a snapshot of the controller into a `FieldView`, and the
field listens to it through `hooks/useFieldView.ts`: an answer of the table
comes when the framework has no reason to draw anything. Content is replaced
only when the controller counts up its `revision`, and never by an older
Markdown than what the user typed. While a field is read for the first time it
is its plain text, with the switch of the modes and the buttons in place but out
of use.

**Finding out about a save.** The framework does not say. A second after the
form drew the field the last time, and only while a save would bring something
about, `SaveWatch` reads the bound column: one question at a time, one in two
seconds, no loop. The form was saved when the column holds the text of the user
and `@odata.etag` is another one than at the last save that was reported. The
text can be one the user has typed on from while the form was saving
(`wasStored` of the controller). A save that goes unnoticed is caught up when
the field is read the next time.

**Mentions.** Whether people can be mentioned is up to the controller
(`features` of its snapshot) and is asked anew each time, so the picker falls
silent when mentions are turned off or the tool drops out. It is not built where
the host cannot look anybody up, and it does nothing in a field that is locked.
A masked field has no editor, and so no picker. The control hands on whom the
picker names and registers nobody itself: the controller does, once for each
pick.

**Notices.** At most one of each kind, in the order of `FIELD_NOTICES`. Only
what came anew is read out. Formatting that was carried over whole is no news,
a field without formatting says why and nothing else about it, and no notice
names a code of the plug-in. A field that cannot be changed has words of its own
where the others speak of editing or of what will be stored (`noticesFor`).
Below them stands who will not hear of being mentioned: everybody the same is
true of in one sentence, with the reason in words.

## Properties of the manifest

A property that was in an imported version is never removed, renamed or given
another type or usage, and no new one is required: the platform allows neither.
`mentionMetadata`, the companion column of 1.x, is therefore still declared,
optional and hidden. The control neither reads it nor reports a value for it. A
test compares the manifest with the properties of 1.1.0.3.
