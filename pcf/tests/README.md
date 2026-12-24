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
| `*.test.ts(x)`               | The modules under `../src/domain`, `../src/services`, `../src/hooks`, and the 1.x components. |
| `MentionControl.test.ts`     | The adapter: loading, reconciling host values against typing, record change, masking, locks, offline, and what it loads. |
| `MentionControlConnected.test.ts` | The adapter with the tool table: what it asks when, what the field shows for every answer, and a table that cannot be had. |
| `MentionControlSaving.test.ts` | Whole sessions with a form that saves: finding out about a save, one that takes its time, new records, two users, two fields. |
| `MentionControlFeatures.test.ts` | Formatting and mentions, each on or off: which editor the field gets, and what is kept when it gets another one. |
| `MentionControlMentions.test.ts` | Picking people through the whole control: one registration for one pick, none for a name that is gone, locked and masked fields, and the text when the picker or the search fails. |
| `MentionControlNotTold.test.ts` | Who will not hear of being mentioned, and why; mentions that drop out. |
| `MentionControlNotices.test.ts` | What the field says about its formatting, and when it stops saying so. |
| `paste*.test.ts`             | What pasted HTML becomes, how the pasted document is read, what is kept from the parser, and the rules the source of the conversion keeps. |
| `controlIdentity.test.ts`    | The name in the manifest, and the properties of 1.1.0.3: all there, unchanged, nothing new required. |
| `installationGuide.test.ts`  | The console script in `docs/INSTALLATION-2.0.de.md` runs as it stands there, sends only what the contract allows, and replaces no settings. |
| `thirdPartyNotices.test.ts`  | `THIRD-PARTY-NOTICES.md` names every package that can be in the bundle, with its copyright. |
| `editor/`                    | The Markdown editor.                                                  |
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
| `noExecution.test.ts`     | Reads the editor's source for what must not be there, and mounts a hostile document in every mode. Every forbidden spelling carries an example it has to find. |
| `pasteRoundTrip.test.ts`  | Random HTML through `readPaste` and back through the parser, with a fixed seed: runs and blocks, markup nobody would write, and documents such as Word, Excel and Outlook copy them. Both also pasted into a field. |
| `MarkdownEditor.test.tsx` | The React binding: content by revision, changes reported, masking.          |
| `MarkdownField.test.tsx`  | The field: mode switch, notice, theme, leaving the field after waiting content is in place. |
| `controlStage.ts`         | A form for the control: the fake of the tool table, the table of the records, a clock that is set, and `Form`, which saves. |
| `support.ts`              | Mounting an editor in jsdom, fake clipboard and drop data.                  |

## The 1.x adapter as a test carrier

`support/mentionField1x.ts` is the adapter of 1.x, kept as it was. The control
no longer renders the mention editor of 1.x, but its modules stay and their
behaviour inside a control is still worth holding on to. Five test files
run against this carrier instead of the shipped control:
`mentionField1x.test.ts`, `editorParity.test.tsx`, `fieldHeight.test.tsx`,
`mentionMetadataIntegration.test.tsx` and `mentionTokens.test.tsx`.

The carrier is reachable from no entry point of the control and is not part of
the bundle. It goes together with the modules of 1.x.

## Notes on jsdom

- CodeMirror measures text through `Range.getClientRects`, which jsdom does not
  implement; `editor/support.ts` supplies empty rectangles.
- A Fluent `Tab` keeps a second, invisible copy of its text to reserve its
  width. Tests read tab names from the visible one.
- The lockfile holds two versions of `keyborg`, one for `tabster` and one for
  `@fluentui/react-tabster`. Unmounting a tab list logs
  "Keyborg instance … is being disposed incorrectly" in the development build.
  `withoutKeyborgNoise()` drops exactly that line and lets every other error
  through. The platform supplies Fluent at run time, so the bundle is not
  affected.
