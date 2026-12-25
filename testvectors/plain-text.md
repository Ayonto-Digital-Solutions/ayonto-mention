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
lower-case hexadecimal digits. Normalizing is two steps:

1. every line end (`\r\n`, or a lone `\r`) becomes `\n`
2. a surrogate without its partner becomes U+FFFD

Nothing else changes. In particular the Unicode form of a character is left as
it is: `é` as one code point and as `e` with a combining accent are two texts
with two hashes. Bringing them to one form would need the same Unicode tables in
the browser and on the server, and they do not have them — a character newer
than the older table would be composed on one side only, and the hashes would
differ for a text nobody changed. An implementation must not call a
normalization function, and must not drop or replace any other code point,
U+FFFF and U+FDD0 included.

| Field | Meaning |
| --- | --- |
| `text` | the input, when it is valid Unicode |
| `codeUnits` | the input as UTF-16 code units, when it is not (a lone surrogate) |
| `normalized` | the input after the two steps |
| `utf8Length` | the number of UTF-8 bytes of `normalized` |
| `sha256` | the hash |

A case has either `text` or `codeUnits`, never both.

The file is pure ASCII: every other character is written as a `\u` escape, so no
editor and no tool can change a combining character or a line end without the
change being visible. Keep it that way when adding a case.

The hashes were computed with Node's and with Python's own SHA-256, not with the
implementation they test, and the control's tests check them against Node's on
every run. To check one by hand:

```bash
printf 'abc' | shasum -a 256
```

## `plain-text-projection.json`

| Field | Meaning |
| --- | --- |
| `rule` | the rule of the concept the case belongs to |
| `markdown` | the Markdown, with `\n` line ends unless the case is about others |
| `plainText` | its plain text |
| `segments` | optional: where each part of the plain text comes from |

A segment is `[kind, plainFrom, plainTo, sourceFrom, sourceTo]`. The segments of
a document cover its plain text and its Markdown completely, each character
exactly once. `text` is a character-for-character copy; `mark` is plain text
that stands for a piece of Markdown as a whole, and either side may be empty.

Markdown is read with `\n` line ends. Other line ends are brought to `\n`
before anything is read: the parser knows no other, and a `\r` left in would
keep a table from being one. Every position — in `segments` and wherever else
one is given — refers to the Markdown in that form (`canonicalMarkdown`), and
so does the limit on its length.

One line of Markdown is one line of plain text. The exceptions are the lines
that are markup and nothing else (a code fence, the rule under a table header,
the underline of a heading), which disappear; footnotes, which are listed at
the end; and a line break between the brackets behind a link or an image, where
the address or its title was put on a line of its own — it goes with that
markup.

### How the Markdown is read

As CommonMark with exactly three additions: GFM (tables, task lists,
strikethrough, autolinks), footnotes (`[^1]`, with one-line definitions) and
highlighting (`==text==`). In the control that list is `markdownExtensions` in
`pcf/src/domain/markdownSyntax.ts`.

The editor has to be set up with exactly that list. Whatever it read
differently, a person would see formatted and a view, a flow or the PDF export
would get as typed. So no subscript (`H~2~O`), no superscript (`x^2^`) and no
emoji names (`:smile:`), although the parser offers all three.

### The address of a link

A link is its text and its address: `text (address)`. The address does not
stand there

- when there is none, as in `[text]()` and `[text](<>)`;
- when the text is the address already. That is the same characters, or the
  address without the `mailto:`, `http://` or `https://` it starts with, without
  one `/` at its end, or without both. `[name@example.com](mailto:name@example.com)`
  is `name@example.com`, and `[www.example.com](http://www.example.com/)` is
  `www.example.com`.

Compared is what the plain text shows of the link's text, not what is typed in
the Markdown. `[**www.example.com**](https://www.example.com)` and
`[www\.example.com](https://www.example.com)` are `www.example.com`. But
`[_info_@example.com](mailto:_info_@example.com)` shows `info@example.com`, which
is another address than the one it opens, so that one stands behind it.

Everything else is another text, and the address stands behind it: another case,
a start or a `/` that the text has and the address has not, the number of a
footnote. A text with an `@` in front of its first `/`, or without any `/`,
reads as a mail address, and only `mailto:` may be missing from it:
`[name@example.com](https://name@example.com/)` opens a page, and is
`name@example.com (https://name@example.com/)`.

The address itself is compared, and shown, as the Markdown writes it: with
`&amp;` in the address and `&` in the text the address stands behind the text.
Where an address stands in the text without any markup, the parser decides how
far it reaches: in `https://example.com/a_` it ends before the `_`.

The rule is the same for a link by reference. A text that is its address is not
capitalized in a level 1 heading, like any address.

### What the plain text never holds

The plain text is in one canonical form, and a text from anywhere else — a
column a flow wrote to, a value typed into a view — is brought into it before
it is compared:

| Instead of | The plain text holds | Why |
| --- | --- | --- |
| `\r\n`, a lone `\r` | `\n` | Dataverse returns `\r\n`; it is no other text |
| `<`, `>` | `‹`, `›` | the PDF export drops text that looks like a tag |
| the `&` of `&name;`, `&#12;`, `&#x1F;` | `＆` (U+FF06) | the same export drops text at what looks like a character reference |
| U+0000–U+0008, U+000B, U+000C, U+000E–U+001F, U+FFFE, U+FFFF | U+FFFD | XML 1.0 does not allow them |
| a surrogate without its partner | U+FFFD | it is no character |

Every swap is one UTF-16 unit for one, so no position moves. A `&` that starts
nothing of the kind stays, as do tab, U+00A0 and U+202F. "Looks like a
reference" is `&`, then a name of letters, digits and `_`, or `#` and digits, or
`#x` and hexadecimal digits, then `;`, of any length — wider than what HTML
defines and than what the Markdown parser reads as one, on purpose.

The Markdown is not changed by any of this. `&copy;` in the Markdown stays
`&copy;` there and is `＆copy;` in the plain text.

### Character references in the Markdown

Six names are decoded: `&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&nbsp;`
(`DECODED_ENTITIES`). Every other name stays as typed.

A number (`&#65;`, `&#x41;`) is decoded when it names a character XML 1.0
allows, other than a line feed or a carriage return: U+0009, U+0020–U+D7FF,
U+E000–U+FFFD, U+10000–U+10FFFF. Every other number stays as typed — a
reference never adds a line to the plain text and never a character the plain
text does not hold.

What stays as typed then loses its `&` to the rule above.

A decoded character is text like any other. In a level 1 heading it is written
as a capital with the rest of the heading: `# caf&#233;` is `CAFÉ`, and
`# stra&#223;e` is `STRASSE`.

`decodeCharacterReference` answers for one reference, by name or by number,
and the editor shows as a character exactly what that decodes. It gives the
character the reference stands for — `<` for `&lt;`, `é` for `&#233;` — and not
what the plain text holds for that character, which is `‹` for the one and, in a
level 1 heading, `É` for the other.

### Limits

Markdown and plain text are read up to 10,000 UTF-16 units each
(`MAX_TEXT_LENGTH`). A longer text is not looked at: the parser takes time in
proportion to the square of the length on text that is built for it, and only a
limit on the length holds against that. The server keeps to the same limit; the
data contract of 2.0 says where.

There is one way of counting: UTF-16 units once every line end is `\n`. A
`\r\n` is one unit, whether the text comes from a column, which returns it
that way, or from the editor (`withinLengthLimit`).

A field has formatting only when both texts are within the limit: its Markdown,
and the plain text derived from it. The plain text can be the longer of the two
— code is indented, an image shows the word for it, a reference link its
address. One place decides it, `readMarkdown`: it gives no projection and the
failure `too-long` for Markdown over the limit, which it does not look at, and
for Markdown whose plain text is over it. A field like that is plain text. It
is not compared with what the column holds, even where that is the Markdown's
own text.

Two more limits belong to the rules, so that no Markdown, however it was built,
can keep a record from opening. Beyond either one, Markdown stays as typed:

- the syntax tree is followed 200 levels deep
- the addresses of reference links add no more than 100,000 characters to the
  plain text, or as many as the Markdown is long if that is more

None of the three has a case here, because the documents that reach them are too
large to read. The control's own tests cover them.

### The version of the rules

`PLAIN_TEXT_RULES_VERSION` in `pcf/src/domain/plainText.ts` is 1. It goes up
whenever the same Markdown gets another plain text than before, by a changed
rule or by a new version of the parser, and the cases here change with it.

One rule came without raising it: the identifier behind the name of an image
that is kept in the environment, `[Bild: Besuch.jpg (0f8fad5b-…)]`. No version
wrote a reference like that before the rule was there.

## `plain-text-escape.json`

| Field | Meaning |
| --- | --- |
| `plainText` | text as it arrives from outside the editor |
| `markdown` | the Markdown written for it |

The plain text of `markdown` is `plainText` in canonical form, as described
above.

## `outside-changes.json`

| Field | Meaning |
| --- | --- |
| `markdown` | the Markdown the tool holds |
| `plainText` | the text the column holds now, as Dataverse returns it |
| `result.markdown` | the Markdown afterwards |
| `result.plainText` | `plainText` in canonical form; always the plain text of `result.markdown` |
| `result.outcome` | `unchanged`, `carried` (all formatting kept), `partly` or `replaced` |
| `result.reason` | why the outcome is `replaced`: `rewritten`, `limit`, `unreadable` or `too-long`; `null` for every other outcome |
| `result.unformatted` | `[from, to]` stretches of `result.plainText` that gave up their formatting |
| `result.joined` | `[from, to]` lines of `result.plainText` that a table, a quote, a hint block or a list took in |

`result.markdown` has `\n` line ends, whatever the stored Markdown had. For
`unchanged` it is the stored Markdown but for that. `result.unformatted` and
`result.joined` are positions in `result.plainText`, which has `\n` line ends
as well — not in the value of the column, where that has `\r\n`.

Formatting that is lost is always named. New text that took the place of markup
is in `result.unformatted`, also when that markup shows nothing of itself, like
the `**` of a bold word that was typed over together with the words around it.
Where text was only removed, there is nothing left to point at. When all of the
text is named and no markup is left in it, the outcome is `replaced`, with the
reason `rewritten`.

`rewritten` is only given for a result that was read back. A text that was
written without being read back, because a limit ended the work on the way, has
the reason `limit`.

`too-long` is given when the stored Markdown or the text of the column is
longer than the limit, when the stored Markdown has a plain text that long, and
when the text cannot be written as Markdown within the limit. Where the
Markdown of such a result is over the limit it is not to be kept: the field is
plain text from then on.

No change makes a link read as another address than the one it opens. Where the
text of a link is its address, a change that makes another address of it is not
made in the link, nor right in front of it or behind it: `vorname@example.com`
does not become a link to `name@example.com` with three letters in front. The
link becomes text instead.

An address goes on with letters, digits, the marks on them, and
`/ _ - = % & # + ~ @`, read by code points. The signs that end a sentence, as
`.`, `,`, `:`, `?` and `)`, belong to it only when one of those follows them. A
blank, a quotation mark, an angle bracket, a `|` or a dash (`–`, `—`) ends it,
and so does a word with a colon in front of it: `E-Mail:name@example.com` still
shows `name@example.com`, and `Web:www.example.com` shows `www.example.com`. A
mail address also ends at a comma, a semicolon or a bracket. What stood that way
before the change stays.

A link that cannot stay one — its address was removed or changed into another,
or half of the signs around it is gone — is the first to give up its
formatting, and alone. The rest of its paragraph, its table or its list keeps
everything. Only where that does not give the right text does the block become
text, and then the whole document. `result.unformatted` names the address the
link left behind, as far as it reads.

Each line that differs is one change, from the first character that differs to
the last. In a line with as many tabs as before, a row of a table, each cell is
one. And the text of a link that still stands in the new line, not as a part of
another address, is not part of the change: brackets put around it stand around
the link.

A line is in `result.joined` when it belongs to a table, a quote, a hint block
or a list now and did not belong to a block of that kind before. A list with
bullets and a list with numbers are two kinds, and so are a quote and a hint
block. That is a line that was added — one that lies as a whole in new text
that holds a line break or replaced nothing — and a line that was in no block
of that kind until what kept the two apart was removed or filled with text, an
empty line as a rule. It stood on its own before, or in a block of another
kind: the line of a quote that goes on a list item now is reported. New text is
always written as text, so no such line was put into the block by markup of
its own.

Where a line stood before is where the first of its characters stood that is
still there, and for a line typed over as a whole, where the text was that it
replaced. So a line of the block that was changed, or typed over with one other
line, is not reported. A line typed over with several lines counts as so many
lines added: nobody can say which of them is the old one.

The cases run with the default limits, and none of them reaches one. The
reasons `limit`, `unreadable` and `too-long` are covered by the control's own
tests, which set the limits.

## How the cases came about

The input of every case was written by hand. The expectations were not all
made the same way, and a reader should know which is which:

- **Hashes** were computed with an implementation other than the one under
  test, and are checked against Node's on every run.
- **The first set of projection, escape and outside-change cases** (rules as of
  the first version of this folder) had their expectations — `plainText`,
  `segments`, `markdown`, `result` — recorded from what the implementation
  gave. Each was then read against the rules of the concept, and where an
  output was wrong the code was changed and the case recorded again. They are
  as good as that reading; they are not independent of the implementation.
- **The cases added since** — tasks further down in an item, character
  references, characters XML does not allow, carriage returns, footnotes in
  lists and quotes, tables and code inside quotes and lists, lines that join a
  block or go from a block of one kind into one of another, line ends inside
  tables and code, an address on the line below its link, links with an address
  in their text or as their text, links that become text on their own, two
  cells of one row, the capital of a character reference in a
  level 1 heading, and the `reason` and `joined` of every older case — were
  written from the rules, positions counted by hand, and then compared with the
  implementation. A few nested cases were looked at in the implementation's
  output first and then worked through by hand.
- **`segments`** are recorded output throughout. Nobody works out thirty
  offsets by hand; they are read for plausibility and pinned so that a change
  shows.

## Changing a vector

A vector is an expectation somebody read and agreed with, not a snapshot. Change
one by hand, in the same commit as the rule it describes, and say why in the
commit message. Do not regenerate the files from the implementation to make a
failing test pass: a case that fails is either a rule that changed, and then
the version of the rules goes up, or a defect.
