# Tests

Unit and component tests for `../src` and for the adapter in
`../MentionControl`. They run in Jest with jsdom and need no Power Apps
component framework host.

```bash
npm test -- --maxWorkers=2
```

No test depends on the clock.

## Layout

| Path                         | What is tested                                                        |
| ---------------------------- | --------------------------------------------------------------------- |
| `*.test.ts(x)`               | The modules under `../src/domain` and `../src/services`.               |
| `MentionControl.test.ts`     | The adapter: loading, reconciling host values against typing, record change, masking, locks, offline, and what it loads. |
| `MentionControlConnected.test.ts` | The adapter with the tool table: what it asks when, what the field shows for every answer, and a table that cannot be had. |
| `MentionControlSaving.test.ts` | Whole sessions with a form that saves: finding out about a save, one that takes its time, new records, two users, two fields. |
| `MentionControlFeatures.test.ts` | Formatting and mentions, each on or off: which editor the field gets, and what is kept when it gets another one. |
| `MentionControlMentions.test.ts` | Picking people through the whole control: one registration for one pick, none for a name that is gone, locked and masked fields, and the text when the picker or the search fails. |
| `MentionControlNotTold.test.ts` | Who will not hear of being mentioned, and why; mentions that drop out. |
| `MentionControlImages.test.ts` | Images through the whole control: whether they can be added, by which record they are kept, and what is said about them. |
| `MentionControlNotices.test.ts` | What the field says about its formatting, and when it stops saying so. |
| `paste*.test.ts`             | What pasted HTML becomes, how the pasted document is read, what is kept from the parser, and the rules the source of the conversion keeps. |
| `controlIdentity.test.ts`    | The name in the manifest, and the properties of 1.1.0.3: all there, unchanged, nothing new required. |
| `installationGuide.test.ts`  | The console script in `docs/INSTALLATION-2.0.de.md` runs as it stands there, sends only what the contract allows, and replaces no settings. |
| `thirdPartyNotices.test.ts`  | `THIRD-PARTY-NOTICES.md` names every package that can be in the bundle, with its copyright. |
| `editor/`                    | The Markdown editor.                                                  |
| `mentions/`                  | Mentions in the editor.                                               |
| `images/`                    | Images in the editor and in the tool that keeps them.                 |
| `text/`                      | The connection to the tool table: requests, reactions, the controller of a field, and the scenarios shared with the plug-in. |
| `support/`                   | Helpers shared by tests. Nothing here is a test.                      |
| `setup/`                     | What jsdom lacks, added before the tests run.                         |

### `editor/`

| File                      | What it proves                                                              |
| ------------------------- | --------------------------------------------------------------------------- |
| `syntaxTree.test.ts`      | The editor's tree equals `markdownParser`'s for every document of `testvectors/plain-text-projection.json`. |
| `field.test.ts`           | Reading a field, the fall back to plain text, the length limit and its warning, the column limit, modes. |
| `dropFormatting.test.ts`  | A change that costs the field its formatting: what stands in the field and in the column, undo and redo, random texts and changes. |
| `preview.test.ts`         | What each mode draws and hides.                                             |
| `links.test.ts`           | Link targets, the URL check at drawing and at opening, no nested anchors, clicks on what is drawn inside a link. |
| `readOnly.test.ts`        | A locked document does not change: typing, paste, drop, undo and redo, task box, key bindings, composition — and each layer of the lock on its own. |
| `paste.test.ts`           | Pasting HTML and text, a notice for every reason HTML is not converted, where the Markdown made from HTML is put, and pastes that come to nothing. |
| `clipboard.test.ts`       | What copying, cutting and dragging take along, and what becomes of it in a field with formatting, at the limit, in plain text, and from a foreign page, what is around it, and drags nobody heard the end of. |
| `listPaste.test.ts`       | Pasting a list behind, in front of, into and over a list of its kind, both kinds, nested, and random lists at random places. |
| `plainMode.test.tsx`, `plainModeMac.test.ts` | A field without formatting: what is typed, pasted and copied stays as it is, and no key formats anything. |
| `additions.test.tsx`      | What somebody else adds to the editor: when it is asked, what it cannot get past, and a field that goes on without it when it fails. |
| `noExecution.test.ts`     | Reads the editor's source for what must not be there, and mounts a hostile document in every mode. Every forbidden spelling carries an example it has to find. |
| `pasteRoundTrip.test.ts`  | Random HTML through `readPaste` and back through the parser, with a fixed seed: runs and blocks, markup nobody would write, and documents such as Word, Excel and Outlook copy them. Both also pasted into a field. |
| `MarkdownEditor.test.tsx` | The React binding: content by revision, changes reported, masking.          |
| `MarkdownField.test.tsx`  | The field: the switch for the signs, notice, theme, leaving the field after waiting content is in place. |
| `FormattingToolbar.test.tsx` | The toolbar in the field: which buttons there are, when it is there, what is pressed, that the text keeps the focus, and the fields for a link. |
| `formatting/`             | The formatting behind the buttons and keys, see below.                      |
| `controlStage.ts`         | A form for the control: the fake of the tool table, the table of the records, a clock that is set, and `Form`, which saves. |
| `support.ts`              | Mounting an editor in jsdom, fake clipboard and drop data.                  |

### `editor/formatting/`

| File                     | What it proves                                                               |
| ------------------------ | ---------------------------------------------------------------------------- |
| `inline.test.ts`         | Bold, italic, strikethrough, highlight and code: on, off, over several lines, next to signs and blanks, and what cannot be formatted. |
| `typing.test.ts`         | What is chosen before typing, words that end or begin at a sign, blanks, deleting, and random typing in which no letter is lost. |
| `blocks.test.ts`         | Headings, lists, tasks, quotes and lines: on, off, from one to another, nested, and around code. |
| `enter.test.ts`          | Enter and Backspace in lists and quotes.                                     |
| `tools.test.ts`          | What the toolbar is told about the place of the caret, links, and the keys.   |
| `unseen.test.ts`         | Signs that are not seen: where the caret goes at them, and what is typed and deleted there. |
| `besideMentions.test.ts` | Mentions and signs of formatting right next to each other, by hand, by button and by key. |
| `charactersTyped.test.ts` | Signs typed into formatted text that look like its own: what a reader sees is what was typed. |
| `linesKept.test.ts`      | What a line is, and what it stays, when a key does something to it or to the line next to it. |
| `linksTyped.test.ts`     | Writing in a link and next to it: neither a part of it stays behind nor its address gets lost. |
| `typedStays.test.ts`     | What is typed is there: no character is gone, wherever it is typed, save for what formats something. |
| `typedTurned.test.ts`    | Typed text that turns into something else on the way, as code or a link: no backslash is lost or added by that. |
| `untouched.test.ts`      | Only what a key touches is written anew: every other line stays character for character. |
| `readings.test.ts`       | How often the text is read for one change: no more for a long text than for a short one. |
| `selecting.test.ts`      | Selecting and deleting with the keyboard: never a sign alone.                |
| `pasted.test.ts`         | Text pasted or dropped into formatted text, or over a part of it.            |
| `overLinks.test.ts`      | Pasting over a stretch that ends or begins in formatted text or a link.      |
| `moved.test.ts`          | Formatted text and links that are dragged, copied or cut to another place: no sign comes to light, and a link keeps its address. |
| `nothingShown.test.ts`   | Random keys in texts the buttons made: what was written around them is never seen. |
| `macKeys.test.ts`        | The keys only a Mac has.                                                     |
| `keys.ts`                | Fields driven one key after the other, written down with a bar where the caret is. |

### `mentions/`

Unless a file says otherwise, everything is tested in a field with formatting
and in one without.

| File                       | What it proves                                                             |
| -------------------------- | -------------------------------------------------------------------------- |
| `readMentions.test.ts`     | Where a mention begins and ends, who is meant, and names in the capitals of a heading. |
| `mentionVectors.test.ts`   | Every case of `testvectors/mention-text.json`.                             |
| `mentionDirectory.test.ts` | Names that can be written, who can stand beside whom, and when two directories are the same. |
| `opening.test.ts`          | Where an "@" asks for people, and what for.                                |
| `picker.test.ts`           | Looking up, the list, the keys, the mouse and the screen reader, picking, and every reason not to write somebody. |
| `tracking.test.ts`         | Who stands in the text after a change, an undo or a new directory, and what the control is told. |
| `open.test.ts`             | Opening somebody: when, by what, what a link has to say in it, and what a name says about it. |
| `deletion.test.ts`         | What goes with a name, and what stays.                                     |
| `apart.test.ts`            | A name pasted or dropped next to a word stays a mention, and nobody else is mentioned instead. |
| `randomPicks.test.ts`, `randomEdits.test.ts` | Random texts and changes with a fixed seed: a pick is found again, the directory belongs to the text. |
| `avatar.test.tsx`          | The round sign of a person: its letters, the colour Fluent gives the name, its contrast, and what is read out, copied and deleted with it. |
| `caret.test.ts`            | Where the caret stands at a name: in front of the sign or in the name, never between the two. |
| `start.test.ts`            | The button that begins to mention somebody, and when there is somebody to mention. |
| `component.test.tsx`       | The picker in the React component: a new text, a new directory, locks and masking. |
| `support.ts`               | A field with mentions, and a search that answers when the test says so.    |

### `images/`

| File                     | What it proves                                                               |
| ------------------------ | ---------------------------------------------------------------------------- |
| `editor.test.ts`         | Files on their way, images in the text, and how both behave next to what somebody writes. |
| `besideText.test.ts`     | An image next to links, bold text and people, in lists, tasks, quotes and headings: it is whole or gone. |
| `component.test.tsx`     | The window for choosing files, and what the field hands on.                  |
| `richTextFiles.test.ts`  | Storing an image, giving up an upload, and an image added before its record is saved. |
| `replaced.test.ts`       | Another image in the same row: the text does not notice.                     |
| `knownImages.test.ts`    | An image the field knows that comes back from the column as words is an image again, and other words stay words. |
| `heldText.test.ts`       | What a file on its way knows of the record and the text it was taken for.    |
| `pictureElement.test.ts` | The address of an image and the element that shows it.                       |
| `support.ts`             | Files, words, and a service that is told what to answer.                     |

## Notes on jsdom

- CodeMirror measures text through `Range.getClientRects`, which jsdom does not
  implement; `setup/jsdomShims.ts` supplies empty rectangles.
- The lockfile holds two versions of `keyborg`, one for `tabster` and one for
  `@fluentui/react-tabster`. Unmounting a field with buttons logs
  "Keyborg instance … is being disposed incorrectly" in the development build.
  `withoutKeyborgNoise()` drops exactly that line and lets every other error
  through. The platform supplies Fluent at run time, so the bundle is not
  affected.
