# Plain text test vectors

Four files that pin down how a field's plain text relates to its Markdown. They
are the contract between every implementation of these rules: the control reads
them in its Jest suites (`pcf/tests/support/testVectors.ts`), and the server
reads the same files in its own tests, so the two cannot drift apart unnoticed.

Each file is `{ "cases": [...] }`, and every case has a unique `name`.

All positions are UTF-16 code units, which is what both JavaScript and .NET
count in.

| File | Says | Read by |
| --- | --- | --- |
| `plain-text-hash.json` | which hash a plain text has | control and server |
| `plain-text-projection.json` | which plain text a Markdown document has | control |
| `plain-text-escape.json` | how plain text is written as Markdown that means exactly that text | control |
| `outside-changes.json` | how a change made to the plain text is carried over into the Markdown | control |

The server does not render Markdown. It normalizes and hashes plain text and
compares hashes; the projection, escape and outside-change vectors are here so
that a second implementation, should one ever be needed, has something to be
checked against.

## `plain-text-hash.json`

The hash of a text is SHA-256 over the UTF-8 bytes of the normalized text, as 64
lower-case hexadecimal digits. Normalizing is three steps, in this order:

1. every line end (`\r\n`, or a lone `\r`) becomes `\n`
2. a surrogate without its partner becomes U+FFFD
3. the result is brought to Unicode normalization form C

Step 2 comes before step 3 because .NET refuses to normalize a string that is
not valid Unicode.

| Field | Meaning |
| --- | --- |
| `text` | the input, when it is valid Unicode |
| `codeUnits` | the input as UTF-16 code units, when it is not (a lone surrogate) |
| `normalized` | the input after the three steps |
| `utf8Length` | the number of UTF-8 bytes of `normalized` |
| `sha256` | the hash |

A case has either `text` or `codeUnits`, never both.

The file is pure ASCII: every other character is written as a `\u` escape, so no
editor and no tool can change a combining character or a line end without the
change being visible. Keep it that way when adding a case.

The hashes were computed with Node's own SHA-256, not with the implementation
they test, and the control's tests check them against it on every run. To check
one by hand:

```bash
printf 'abc' | shasum -a 256
```

## `plain-text-projection.json`

| Field | Meaning |
| --- | --- |
| `rule` | the rule of the concept the case belongs to |
| `markdown` | the Markdown, with `\n` line ends |
| `plainText` | its plain text |
| `segments` | optional: where each part of the plain text comes from |

A segment is `[kind, plainFrom, plainTo, sourceFrom, sourceTo]`. The segments of
a document cover its plain text and its Markdown completely, each character
exactly once. `text` is a character-for-character copy; `mark` is plain text
that stands for a piece of Markdown as a whole, and either side may be empty.

Two limits belong to the rules, so that no Markdown, however it was built, can
keep a record from opening. Beyond either one, Markdown stays as typed:

- the syntax tree is followed 200 levels deep
- the addresses of reference links add no more than 100,000 characters to the
  plain text, or as many as the Markdown is long if that is more

Neither has a case here, because the documents that reach them are too large to
read. The control's own tests cover them.

## `plain-text-escape.json`

| Field | Meaning |
| --- | --- |
| `plainText` | text as it arrives from outside the editor |
| `markdown` | the Markdown written for it |

The plain text of `markdown` is `plainText` in canonical form: `\n` line ends,
and `‹` `›` for `<` `>`.

## `outside-changes.json`

| Field | Meaning |
| --- | --- |
| `markdown` | the Markdown the tool holds |
| `plainText` | the text the column holds now, as Dataverse returns it |
| `result.markdown` | the Markdown afterwards |
| `result.plainText` | `plainText` in canonical form; always the plain text of `result.markdown` |
| `result.outcome` | `unchanged`, `carried` (all formatting kept), `partly` or `replaced` |
| `result.unformatted` | `[from, to]` stretches of `result.plainText` that gave up their formatting |

## Changing a vector

A vector is an expectation somebody read and agreed with, not a snapshot. Change
one by hand, in the same commit as the rule it describes, and say why in the
commit message. Never regenerate the files from the implementation.
