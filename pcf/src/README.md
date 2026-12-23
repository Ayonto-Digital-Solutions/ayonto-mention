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
| `domain/`     | Pure logic (parsing, matching, formatting). No I/O, no React.     |
| `types/`      | Shared type declarations.                                         |

The PCF adapter lives in `../MentionControl/index.ts` and is the only place
allowed to touch the framework API.

## What the control loads

Version 2.0 shows a field as formatted text. The adapter renders
`components/MarkdownField.tsx`, and through it the editor under `editor/`, the
plain text rules, the paste conversion and the URL check under `domain/`.

The mention modules of 1.x — `domain/mention*.ts`, the user search,
`components/MentionEditor.tsx`, `components/SuggestionList.tsx`,
`hooks/useMentionSearch.ts` — stay in the repository and their tests keep
running. The control does not load them in this version; mentions come back on
top of the editor. A test follows the imports of the adapter and fails as soon
as one of these modules is reachable from it.

## The editor

`components/MarkdownField.tsx` is the field: the editor, the switch between its
three modes and a place for a notice of the caller. `components/MarkdownEditor.tsx`
binds CodeMirror 6 to React. Neither knows Dataverse.

| File                    | What it holds                                                                 |
| ----------------------- | ----------------------------------------------------------------------------- |
| `editor/content.ts`     | The values that cross the edge of the editor, and the one place a field's content is read. |
| `editor/language.ts`    | The editor's language: `markdownParser` of `domain/markdownSyntax.ts`, behind a guard. |
| `editor/setup.ts`       | Builds the editor state; what changes without new content sits in compartments. |
| `editor/fieldState.ts`  | Facets and fields: mode, reading, focus, column limit, notices, the link opener. |
| `editor/preview.ts`     | The decorations of all three modes, drawn from the syntax tree.               |
| `editor/widgets.ts`     | What stands in place of markup: bullet, task box, rule, image placeholder.    |
| `editor/treeReading.ts` | What is read off the tree beyond node names: link targets, hint blocks, tasks. |
| `editor/links.ts`       | The address a destination stands for, and the one call of `checkUrl`.         |
| `editor/commands.ts`    | Deliberate acts: ticking a task, opening a link, refusing dropped files.      |
| `editor/lock.ts`        | Read-only as a property of the state, in four layers.                         |
| `editor/paste.ts`       | Pasting: HTML through `pasteToMarkdown`, within two limits, placed so that it stays what it is. |
| `editor/limits.ts`      | The limits the editor itself sets.                                            |
| `editor/strings.ts`     | The words the field shows, with English defaults.                             |
| `editor/theme.ts`       | The look, from Fluent tokens only.                                            |

Rules that hold throughout, each with a test that fails when it is broken:

- **One syntax tree.** The editor parses with `markdownParser` and nothing
  else. No further extension is configured on top of it.
- **One reading.** A field's content is read through `readMarkdown` in
  `readField` and nowhere else. A text that cannot be read as Markdown — too
  long, nested too deep, or failing with an error — is edited as plain text,
  without preview, and goes out as plain text.
- **Nothing loaded, nothing run.** No `innerHTML`, no element but a `span` and
  a checkbox, no image element, no browser storage. A link is an anchor only
  when `checkUrl` allows the address, and then only in its canonical form; it is
  opened in one place, on a deliberate act, with the address checked again at
  that moment.
- **Read-only is in the state.** A locked field is read-only in CodeMirror
  itself, not greyed out on top of it. A masked field has no editor at all.
- **The editor holds `\n`.** Line ends are those of `canonicalMarkdown`.

## The seam for stored Markdown

Today the bound column is all there is: a field opens as the text of its
column, taken over with `applyOutsideChange("", text)`, and the Markdown lives
in the editor for as long as the form is open. What will keep the Markdown
beside the column attaches in three named places of the adapter —
`loadField`, `fieldChanged` and `fieldLeft` — and nothing else in it knows
where the Markdown comes from.
