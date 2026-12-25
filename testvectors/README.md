# Test vectors

Inputs and the results they must give, as JSON. The files live at the top of
the repository and not inside one of its projects because more than one
implementation can have to agree on them. The first three files in the table
are read by the control alone so far: the server checks no addresses, converts
no clipboard and does not look for names in a text.

| File | What it pins down | Read by |
| --- | --- | --- |
| `url-policy.json` | Which addresses a link or an image may point to, and how an allowed address is written | `pcf/tests/urlPolicy.test.ts`. No second implementation reads it yet; the rules below are written so that one could, without guessing |
| `paste-html.json` | The Markdown that pasted HTML becomes | `pcf/tests/pasteToMarkdown.test.ts` and `pcf/tests/pasteNodes.test.ts` |
| `mention-text.json` | Where an `@` opens the list of people, who is mentioned in a text, and what picking a person writes | The tests of the picker in the control. `.github/scripts/test_mention_text_vectors.py` works every case out from the contract |
| `mention-delivery.json` | The texts, links and HTML of a message about a mention, and what the step that delivers it does and writes, in which order | The tests of the delivery in the plug-in, from milestone 2 on. `.github/scripts/test_mention_delivery_vectors.py` works every case out from the contract |
| `text-protocol.json` | Requests to `ayonto_text`: the state before, the request, and the outcome. It holds `scenarios` instead of `cases`, and says in `leftOut` what it does not cover. The format is in §6.13 of the [data contract](../docs/v2-data-contract.de.md); the file is maintained with that contract, and the rules below are not written for it | the tests of the plug-in under `server/`, and the stand-in of the control under `pcf/src/services/text/fake/` |
| `text-protocol-m2.json` | The same for what came with milestone 2, or ends differently since then. `replaces` names the scenarios of `text-protocol.json` it takes the place of | the same tests, from milestone 2 on. `.github/scripts/test_text_protocol_m2_scenarios.py` works every scenario of both files out from the contract |

The vector files of the plain text core (`plain-text-*.json`,
`outside-changes.json`) follow the same rules; their formats are described in
`plain-text.md` next to this file.

## Rules

- Every file is one object with a `cases` array. Every case has a `name` that
  is unique in its file; a test names the case it fails on by it.
- Every case is read by a test. A case that no test reads proves nothing and
  does not belong here.
- A vector is an expectation somebody read and agreed with, not a snapshot. If
  an implementation and a vector disagree, find out which of them is wrong.
  Never regenerate a file from the implementation.
- The files are pure ASCII. Everything else is written as a `\u` escape, so
  that characters which look alike, or do not show at all, can be told apart
  in a diff.
- Example values only: `example.com` and its relatives, made-up names, no real
  addresses, people or organisations.

## `url-policy.json`

One case is one address, the use it is meant for, and the decision.

| Field | Meaning |
| --- | --- |
| `input` | The address as it was found, with whatever stands around it |
| `context` | `link` or `image` |
| `allowedImageHosts` | The hosts images may come from. Left out where the caller passes no policy at all |
| `expected.allowed` | `true` or `false` |
| `expected.url` | For an allowed address: the form it is to be used in |
| `expected.imageId` | For a reference to an image of the environment (`ayonto-richtextfile:<imageId>`, `ayonto-image:<imageId>`): the identifier |
| `expected.reason` | For a refused address: why |
| `note` | Optional: why the decision is what it is |

What the cases say, in short:

- Links may use `https`, `http`, `mailto` and `tel`. Nothing else, and nothing
  relative: an address without a scheme has no fixed meaning in a field that is
  shown in more than one place.
- Images may use `https`, and only from a host on the list, or a reference to
  an image that is kept in the environment itself:
  `ayonto-richtextfile:<imageId>`. Hosts match exactly, as `host` or
  `host:port`; an absent or empty list allows no external image.
- `ayonto-image:<imageId>` is a second reference of this kind. It was planned
  and is not used: nothing writes it, nothing shows it. The check still knows
  it, so that the scheme never comes to mean something else.
- The address is not trusted to be written plainly. Upper case, whitespace and
  control characters before or inside the scheme, character references,
  percent-encoded schemes, backslashes, user names, hosts written as numbers
  and international host names are all in the file, each with its decision.
- An address longer than 4096 characters is refused, whatever it is — and so
  is one whose allowed form would be longer than that. Characters are counted
  the way JavaScript and .NET count the length of a string: a character
  outside the Basic Multilingual Plane counts as two.

The rest of this section states the rules the cases follow, one by one. An
implementation that is not the one in `pcf/src/domain/urlPolicy.ts` should not
have to read that file to pass them, and it must not leave any of them to what
its platform happens to do.

### Whitespace at the ends

Before anything else, whitespace is taken off both ends of the address — and
off both ends of every entry of `allowedImageHosts`, and of every recipient of
a mail link. Whitespace is exactly this list:

U+0009 to U+000D, U+0020, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029,
U+202F, U+205F, U+3000 and U+FEFF.

Nothing else is taken off. U+0085 is a control character and makes the address
`control-characters`; U+200B and U+180E stay where they are and are judged with
the rest. A platform's own trimming is not this list: some take U+0085 off and
leave U+FEFF.

### The order of the reasons

The reasons are `empty`, `too-long`, `control-characters`, `obfuscated`,
`relative`, `protocol-relative`, `scheme-not-allowed`, `malformed`,
`credentials`, `invalid-host`, `external-images-off`, `host-not-allowed` and
`invalid-image-reference`. They are codes for the interface to translate, not
texts to show.

More than one can apply to an address. The one that is given is the first in
this order:

1. Nothing is left after the whitespace is taken off: `empty`.
2. Longer than 4096 characters: `too-long`.
3. A control character anywhere — U+0000 to U+001F, U+007F to U+009F:
   `control-characters`.
4. Half of a surrogate pair without the other half: `malformed`.
5. No scheme. A scheme is an ASCII letter followed by any number of ASCII
   letters, digits, `+`, `.` and `-`, and then a colon, at the very start.
   Without one, the address is `protocol-relative` if it starts with two
   slashes or backslashes, in any mix; otherwise `obfuscated` if a scheme or
   two such slashes show under the decoding described below; otherwise
   `relative`.
6. The scheme, compared in lower case. For a link, anything but `https`,
   `http`, `mailto` and `tel` is `scheme-not-allowed`. For an image, anything
   but `https`, `ayonto-richtextfile` and `ayonto-image` is.
7. What the scheme asks for, in the order given under it below.
8. The form the address would be written in is longer than 4096 characters:
   `too-long`.

For `https` and `http`:

1. An image, and the list of hosts is absent or empty: `external-images-off`.
2. No two slashes right behind the colon: `malformed`.
3. An `@` anywhere before the first `/`, `?` or `#` behind those slashes:
   `credentials`.
4. A `[` or `]` in that part: `invalid-host`.
5. A colon in that part, and what follows the last one is not a number from 1
   to 65535 written in one to five ASCII digits: `malformed`.
6. The host is not one this check accepts (see below): `invalid-host`.
7. An image, and host and port are not on the list: `host-not-allowed`. An
   entry or an address without a port stands for port 443.
8. A backslash in the path: `malformed`.

For `mailto`:

1. A `#`: `malformed`.
2. Neither a recipient nor a field: `malformed`.
3. A percent-encoded control character (`%00` to `%1F`, `%7F`) among the
   recipients: `control-characters`.
4. A recipient that is not `local@host`, the local part made of letters,
   digits and `. _ % + ' -`, the host one this check accepts: `malformed`.
   Letters and digits are those of any script — the Unicode categories L and
   N, code point by code point. A combining mark is neither, and the local
   part is not brought into another form before it is judged: `ö` as one
   letter passes, `o` with U+0308 behind it does not.
5. The fields, one after the other in the order they are written. A name that
   is not `to`, `cc`, `bcc`, `subject` or `body`, in any mix of upper and lower
   case: `malformed`. A percent-encoded control character in the field:
   `control-characters` — except that `body` may hold `%09`, `%0A` and `%0D`.

For `tel`, the only reason is `malformed`. For `ayonto-richtextfile` and
`ayonto-image`, the only reason is `invalid-image-reference`.

### A scheme that is hidden

An address without a scheme is decoded to find out whether it hides one. This
never allows anything; it decides between `obfuscated` and `relative`.

It is decoded four times at most. After each time it is looked at: if it now
starts with a scheme, or with two slashes or backslashes, the address is
`obfuscated`. If it does not after the fourth time, it is `relative`. One time
is these four steps, in this order, each working on what the one before left:

1. Every `%` followed by two hexadecimal digits that stand for a value below
   0x80 becomes that character. Others stay.
2. Every numeric character reference becomes its character: `&#` and one to
   seven decimal digits, or `&#x` and one to six hexadecimal digits, with or
   without a semicolon, the `x` in either case. Digits beyond the seventh or
   the sixth are not part of the reference; they are text behind it. A value above 0x10FFFF stays
   as it is written. So does a value from 0xD800 to 0xDFFF, half of a
   surrogate pair: it stands for no character, and two such references side
   by side are never put together into the character they would make.
3. The named references `&colon;`, `&sol;`, `&bsol;`, `&amp;`, `&num;` and
   `&percnt;` become their characters; `&tab;` and `&newline;` become nothing.
   The name in any mix of upper and lower case, the semicolon required.
4. Every invisible character is dropped: the control characters, the
   whitespace listed above, and the characters listed below as ignored in
   hosts.

So `javascript%2525253Aalert(1)` is `obfuscated` — the colon shows after the
fourth time — and `javascript%252525253Aalert(1)` is `relative`.

### Hosts

A host is read the way a browser reads it, or refused. Each step can refuse:

1. No character that a browser drops without a trace. These are the code
   points Unicode calls default ignorable, and they are this list of ranges,
   first and last of each: U+00AD, U+034F, U+061C, U+115F to U+1160, U+17B4 to
   U+17B5, U+180B to U+180F, U+200B to U+200F, U+202A to U+202E, U+2060 to
   U+206F, U+3164, U+FE00 to U+FE0F, U+FEFF, U+FFA0, U+FFF0 to U+FFF8,
   U+1BCA0 to U+1BCA3, U+1D173 to U+1D17A, U+E0000 to U+E0FFF.
2. The host is brought into the form NFKC, then into lower case code point by
   code point — never as a word, so a Greek capital sigma at the end becomes
   the ordinary small sigma — and then into NFKC again. A code point whose
   lower case is more than one code point refuses the host; U+0130, the
   capital I with a dot, is the one there is.
3. The labels are what stands between the dots. In the host as written, `.`,
   U+3002, U+FF0E and U+FF61 count as dots, because a browser reads them as
   dots; in the host as step 2 leaves it, only `.` does. If the two counts
   differ, the host is refused. That refuses a host in which a character fell
   apart into something with a dot in it, as the ellipsis does, and a host
   with U+3002 or U+FF61, which step 2 does not turn into a dot. U+FF0E it
   does turn into one, and that host is read as if the dot had been written.
4. A label of ASCII letters, digits, `_` and `-`, one to 63 long, with no
   hyphen at either end, stands as it is.
5. Any other label has to consist of letters, digits and marks of any script
   (the Unicode categories L, N and M), `_` and `-`, with no hyphen at either
   end. It is written as `xn--` and its Punycode form (RFC 3492). Code points
   are what counts here, not UTF-16 units: a letter outside the Basic
   Multilingual Plane is one letter. A label longer than 63 characters in its
   written form is refused.
6. A host longer than 253 characters is refused.
7. If the last label is a number — ASCII digits only, or `0x` and any number
   of hexadecimal digits, none included — the host has to be four decimal
   numbers from 0 to 255 without leading zeros, with dots between them. Every other number a browser would
   turn into an address of its own is refused.

A percent sign, a trailing dot, an empty label and an IPv6 address in brackets
all fail these steps, and that is intended.

NFKC, lower case and the categories L, N and M are those of the Unicode
version the platform has; the lists of whitespace and of ignored characters
above are not, they are the rule as written. A character newer than the
platform's Unicode is no letter to it, so that platform refuses a host or a
mail address another one would allow. The cases use no character for which
that matters.

### The form an allowed address is written in

- Scheme and host in lower case, the host as the steps above leave it, the
  port left out when it is the scheme's own (443, 80) or was not written.
- An address without a path gets the path `/`: `https://example.com?x=1`
  becomes `https://example.com/?x=1`. In the path, `.` and `..` are resolved,
  their percent-encoded spellings included.
- Behind the host, these characters are written as they are: ASCII letters and
  digits and `- . _ ~ ! $ & * + , ; = : @ / ? # [ ] %`. Every other character
  is written as the percent-encoded bytes of its UTF-8 form, in upper case
  hexadecimal digits. That includes the space, quotes, `<`, `>`, the backtick,
  the pipe and both parentheses, so that the form can stand as the destination
  of a Markdown link as it is. A `%` is never encoded again, whatever follows
  it. A library function that encodes "everything unsafe" encodes more than
  this list or less; the list is the rule.
- A mail link is written as `mailto:`, the recipients with commas between
  them — the part in front of the `@` encoded by the same list, the host in
  the form above — and the fields as they were written, in their order,
  encoded by the same list. The names of the fields keep the
  upper and lower case they came in: `Subject=Hi` stays `Subject=Hi`.
- A phone link is written as `tel:`, an optional `+` and one to 20 digits —
  the ASCII digits `0` to `9`; digits of another script make the address
  `malformed`. The separators people write are dropped: the space, `%20`, `(`,
  `)`, `.`, `-` and `/`. In a number that starts with `+` — behind nothing but
  separators — every `0` that stands in parentheses by itself is dropped with
  them: `+49 (0)30 …` names the digit that is dialled inside the country and
  left out from abroad. By itself means that nothing but spaces or `%20`
  stands next to it inside the parentheses; `(-0)` and `(00)` are separators
  and digits like any others. Without the `+` the zero stays.
- A reference to an image of the environment is written as it came in. It is
  allowed in one spelling only: `ayonto-richtextfile:` in lower case and the
  GUID of the row the image is kept in behind it — hexadecimal digits in lower
  case, ASCII digits and `a` to `f`, in groups of 8, 4, 4, 4 and 12 with a
  hyphen between them, without braces — and nothing behind that. Upper case is
  refused, not brought into form: the reference is looked for in the stored
  text letter by letter.
- The unused `ayonto-image:` is held to the same: lower case, and behind the
  colon exactly 64 hexadecimal digits in lower case and nothing else.
- Checking an allowed form again returns it unchanged.

## `paste-html.json`

One case is a piece of clipboard HTML and the Markdown it has to become,
character for character.

| Field | Meaning |
| --- | --- |
| `html` | The markup as the clipboard holds it |
| `allowedImageHosts` | As above. Left out where the caller passes no policy |
| `markdown` | The result |
| `note` | Optional: where the markup comes from, or why the result is what it is |

What the cases say beyond the Markdown of each element, in short:

- An address reaches the result only through the URL check. That holds for
  text as well: text that a Markdown parser would turn into a link by itself
  (`https://…`, `www.…`, `mailto:…`) stays as it is only when the check allows
  the address it stands for, and only when its host is written in ASCII
  letters, digits, hyphens and dots, with or without a port in digits behind
  it — parsers do not agree on where any other host ends. Behind `mailto:` it
  is the one mail address that has to be written plainly: ASCII letters,
  digits and `. _ + -` in front of the `@`, and behind it a host as above with
  at least one dot and no port. Otherwise one character in it is escaped, and
  it reads the same without being a link. A mail address that stands in the
  text by itself is left as it is: the `@` is never touched.
- What the source hides is left out, where it hides it in one of three ways:
  `display: none`, the `hidden` attribute or Word's `mso-hide: all` — also as
  rows, cells or captions of a table and inside preformatted text. Text that
  is hidden in any other way appears in the result: by `visibility`, by a font
  size of nothing, by a class. The result can hold more text than was shown,
  never less.
- Some elements are dropped with everything in them, text included: `script`,
  `style`, frames and embedded objects, and also `math`, `svg`, `textarea` and
  `select`. A formula or a drawing has no text form that would be right, and
  the fields of a form hold what somebody typed, not what the page says.
- A table is written as one while it has two to 100 columns. Anything else
  — a layout table, a single column, a table inside a table, a wider one — is
  read cell by cell as ordinary content. The caption of a table is a paragraph
  in front of it, and it stays when the table itself is left out because all
  its cells are empty.
- A numbered list keeps its start value unless the numbers would grow past
  nine digits, the most a list number may have; then it starts at 1.
- Quotes and lists are written 16 levels deep at most, counted together. What
  is nested deeper is not lost: it stands in the innermost level that is
  written, as paragraphs.
- Markup nested more than 256 elements deep is read for its text only from
  there on: the words in their order, hidden and dropped elements still left
  out, no formatting and no blocks.
- Raised and lowered text (`sup`, `sub`, or `vertical-align: super` and `sub`
  on an element that stands in a line — on a block, a table or a cell the
  style places the content and says nothing about the text) keeps its
  position in the only way plain text can.
  Where it holds nothing but ASCII digits, `+`, `-`, `=`, `(`, `)` and
  whitespace, those are written as the raised or lowered characters Unicode
  has for them: `10⁶`, `H₂O`. Anything else gets a `^` in front when it is
  raised and a `_` when it is lowered: `x^n`, `a_i`. Left out, the position
  would change what the text says — ten to the sixth would read 106. Raised
  and lowered elements are followed eight levels into one another; what is
  nested deeper is text of the eighth.
- Bold, italic and struck text is only written where a parser will read it as
  that. Where it would not — a delimiter between two letters, for one — the
  format is taken off and the text stays. Taking one off can make the next one
  unreadable; this is followed for sixteen rounds at most. Fifteen of them
  take off the formats that cannot be read, and if one is still left then, the
  sixteenth takes off all bold, italic and struck formatting that is left on
  the line. Links and code stay. No markup that a program or a person writes
  comes near that.

- Control characters are dropped, in code and in the text of an image as well:
  U+0001 to U+0008, U+000B, U+000E to U+001F and U+007F.
- A document can answer for itself. In a browser a `form` hands out its
  controls under their names — `name` or `id` — in place of its own
  properties: with `<input name="previousSibling">` in it, the form's previous
  sibling is that input, and a control that names the form in its `form`
  attribute belongs to it wherever it stands. A reader that asks the form for
  its children, its siblings, its name or its attributes gets controls for an
  answer, in a circle if the markup was written for it. The cases named
  `form names: …` are such markup, and each has to give what the same markup
  gives without the names. A reader passes them by asking the prototypes
  (`Node.prototype` and the others) and never the node. Whether it does shows
  only where forms answer like that: in a browser, or in a test that puts the
  names in place, as `pcf/tests/pasteNodes.test.ts` does. A DOM that does not
  hand out controls by name passes these cases whatever the reader does.

The cases named `Word: …`, `Outlook: …`, `browser: …` and the like are
synthetic. They are written in the shape those programs put on the clipboard —
their class names, their conditional comments, their style attributes — and
hold no text from a real document.

The last groups hold markup that must not get through — scripts, event
attributes, frames, styles, addresses that run something, broken and nested
tags — and markup that is built to cost more than it should: nested deeper
than anything real, or formatted so that every decision undoes the one before.
Their expectation is the text that remains. That nothing runs and nothing is
loaded while they are converted is not something a vector can state;
`pcf/tests/pasteSecurity.test.ts` shows it. That the work stays in proportion
to the input is not either; `pcf/tests/pasteToMarkdown.test.ts` counts it.

Four limits have no case, because what they give is no Markdown. HTML longer
than 256,000 characters — counted the way JavaScript counts the length of a
string — is not converted, and is not parsed either.

HTML the parser could make far more of than is written in it is not parsed
either. Formatting that is left open is opened again by the parser in every
paragraph that follows, with all its attributes: eight thousand characters can
stand for half a million elements. And an end tag that takes a block out of a
format moves everything in the block, as often as there are such end tags. So
the HTML is looked at as text first, and is refused where

- more than 32 formats and links may be open at one time, equal ones counted
  up to three times;
- a format or a link has more than 32 attributes;
- the parser may build more than 1,024,000 elements: for each tag three and the
  formats that may be open, and 32 more for each tag that may move a block,
  which is an end tag, or a link or a `nobr` that begins in another one;
- it may move more than 16,384,000: that number of elements, for each of these
  tags once;
- more than 5,000 elements are open inside one another, going by the number of
  start tags and end tags of each name. Elements that hold nothing do not count,
  nor do those the next one closes (`p`, `li`, `td`, `option` and the like); in a
  drawing or a formula most of these do, and so does a `dt` or `dd` behind an `li`
  and the other way round, which do not close one another;
- more than 1,000 tags of `video`, `audio` and `base` stand in it.

An element that shows the chosen option of a list (`selectedcontent`) counts as
one more document: the browser copies the option into each of them, and a `video`
in it as well.

A format counts as closed when its end tag comes with everything inside closed
in order, and nothing inside but elements that are known to leave nothing open.
A table or a form is not among them. What is counted where something cannot be
told is written down in `pcf/src/domain/paste/precheck.ts`. No vector has half
as many formats or attributes as allowed, or a hundredth of the elements.

This keeps the shapes that are known to be costly from the parser. It is no limit
on the time the parser takes: nothing can interrupt it, and the worst that is let
through still takes a browser some seconds.

A conversion reads 1,024,000 nodes at most, four for every character of the
longest HTML it accepts; every node taken from the document counts, every node
handed on to a step of the conversion counts again, and so does every cell a
table lacks and is filled up with. No vector takes more than one for each of its
characters, beside the eight that a document with nothing in it takes, and but
for three short tables that are filled up. And a conversion uses 1,024,000
characters of attribute values at most: the length of a value counts every
time the value is asked for, and the address of a link counts once more every
time it is written into the Markdown. No vector takes more than two for each
of its characters. Markup that is made to be read many times over, or to have
one attribute stand for many, runs into one of these two limits, and the
conversion ends there: a link that is left open encloses every paragraph that
follows and has its address written into each.

None of them is a limit on the Markdown: it can be many times as long as the
HTML where a table is filled up to its width or lines are indented. In all
four cases the caller is told that there is no Markdown and why — the last two
under one name — and inserts the plain text of the clipboard instead.
`pcf/tests/pastePrecheck.test.ts` and `pcf/tests/pasteNodes.test.ts` show all
of them.

## `mention-text.json`

A case follows one of three rules. They are laid down in §10.5 of the
[data contract](../docs/v2-data-contract.de.md) and in `client.mentions` of its
`contract.json`; the characters that count are listed there. All positions are
UTF-16 code units. White space is the list given for `url-policy.json` above.

`rule` is `opens`: whether an `@` opens the list of people where it stands.

| Field | Meaning |
| --- | --- |
| `text` | What the editor holds: Markdown, or plain text when `formatting` is `false` |
| `at` | The position of the `@` |
| `formatting` | Whether the column works with formatting |
| `where` | What a Markdown parser finds there: `text`, `code`, `codeBlock` or `linkTarget`. Without formatting it is always `text` |
| `before` | The character that stands before the `@` in the plain text, which decides. It can have two UTF-16 units. Empty at the start of the text. Marks of formatting are not in the plain text, and those that format nothing are looked past, up to `lookedPastAtMost` of them |
| `expected.opens` | `true` or `false` |

`rule` is `reads`: who is mentioned in a plain text.

| Field | Meaning |
| --- | --- |
| `markdown` | Optional: a Markdown text that has this plain text |
| `plainText` | The plain text that is read |
| `directory` | Everyone who is known, as `name` and `userId`. More people than the text names, or none of them |
| `expected.mentions` | Every place where somebody is mentioned, in the order of the text: `start` at the `@`, `end` behind the name, and the `userId` |
| `expected.directory` | The ids of everyone who is mentioned, each once, in the order they first stand in the text. This is who goes into the directory of the next draft |

`rule` is `picks`: what the field holds after somebody was picked from the list,
in a column without formatting. With formatting the name is written with
backslashes where it needs them; `plain-text-escape.json` has the cases for that.

| Field | Meaning |
| --- | --- |
| `text`, `caret` | The text and the caret behind what was typed after the `@` |
| `directory` | Everyone who is known before |
| `person` | Who is picked |
| `expected.text`, `expected.caret`, `expected.directory` | The field afterwards. One space stands behind the name, and the caret behind it |
| `expected.refused` | In place of these when nobody is written: `same-name`, `unusable-name` or `read-otherwise` |

Everything from the `@` to the caret is replaced. A name that was typed there in
full does not count as a name in the text any more. The pick is refused with
`read-otherwise` when the reading rule would not find the person who was picked
at this place afterwards. The same goes for a pick that would make a name that
stands in the text already mean somebody else (contract §10.5); there is no case
for that here.

A pick can also be refused because of a limit: the text would become too long, or
the directory too full. The limits are in the contract, and there is no case for
them here. How far what is typed behind the `@` counts as a search is left to the
control as well.

## `mention-delivery.json`

A case follows one of four rules. They are laid down in §10.2 and §10.3 of the
[data contract](../docs/v2-data-contract.de.md) and in `mentionDelivery` of its
`contract.json`.

`rule` is `texts`: the texts of one channel.

| Field | Meaning |
| --- | --- |
| `channel` | `inApp`, `email` or `teams` |
| `settings` | The texts of that channel in the settings of the column. Empty: not set |
| `languageId`, `baseLanguageId` | The LCID of the recipient, `null` when nobody knows it, and the one of the environment |
| `actor`, `record` | The name of whoever mentioned somebody, and of the record. `record` can be `null` |
| `mayRead` | Whether the recipient may read the record |
| `table`, `field` | The logical name, and the display names by their LCID |
| `expected` | The texts as they go out. This is also what the mention keeps |

`rule` is `links`: the two links to a record. `appId` is the one of the
settings, empty when none is set. `expected.inApp` is the link of a
notification, `expected.absolute` the one of an e-mail and of Teams.

`rule` is `html`: `expected.html` is what an e-mail with this `body`, `linkText`
and `link` holds.

`rule` is `runs`: one run of the step.

| Field | Meaning |
| --- | --- |
| `now` | The time of the plug-in during the run |
| `settings` | `ayonto_data` of the settings row, or `null` when there is none. What is missing has its default |
| `mention` | The row, or `null` when there is none. `mentionId` is its id, `requestedOn` the value of `ayonto_deliveryrequestedon`, `data` what `ayonto_data` holds. `statuses` has the names of the options, by channel. `genuine` is `false` for a row the plug-in did not write |
| `table`, `field` | The logical name of the table and of the column, and the display names by their LCID |
| `record` | The host record with its name, or `null` when it is gone |
| `actor` | `name` is the name of whoever mentioned somebody, `mayShare` whether they may share the record, which takes reading it too (contract §6.5) |
| `recipient` | `null` when the person is gone. `active` is whether the account is enabled, `languageId` their LCID or `null`, `hasAddress` whether they have an e-mail address. `ownShare` is the share the person has at the record before the step runs: `none`, `read` (reading alone) or `write` (something else, without reading). `reads` is `already`, `whenShared` (as soon as a share allows reading, also the one in `ownShare`) or `never`: a share has no effect without a role that lets somebody read the table. With `sharedMeanwhile` somebody else gives them write access between the question for their share and the share of the step |
| `environment` | `webApplication` is its address, `baseLanguageId` its language, `queues` the ids of the queues there are, `teamsInstalled` whether there is the solution for Teams |
| `activity` | The status (`statuscode`) of the e-mail activity that has the id of the row, before the run. `null` when there is none |
| `creates` | The id the notification gets, if it comes to be |
| `fails` | What goes wrong in this run |
| `changed` | The row as somebody else has written it since the step read it, `statuses` and `data`. The first entry is there before the write at the end, the second before the next try. A write with `ifUnchanged` meets a conflict for each entry |
| `expected.does` | Everything the step does, in this order. What fails is there too, because it was tried |

A step in `expected.does` is named by `do`: `write`, `grantRead`, `revokeRead`,
`notify`, `createEmail`, `sendEmail`, `deleteEmail` or `createTeamsMessage`. A
`write` is one update of the mention. It names the statuses it writes, and the
last one `data`, the whole of `ayonto_data`. With `ifUnchanged` it checks the
version of the row, and it is listed even when it meets a conflict: a run that
delivers nothing gives way to whoever was faster. Only when it has deleted the
activity itself does it write what became of the e-mail once more, on the row
as it is then. Questions are not listed, and neither is reading the row again. A run that finds out nothing writes nothing.

`fails` names calls the platform refuses: such a call has been rolled back, and
nothing has happened. The three writes are `writeGranted`, `writeSending` and
`writeEnd`; the other steps have the names above. The questions are

- `askSettings`, `askRecord` and `askRecipient`: is the column taken in, are the
  record and the person still there,
- `askRead`: can the recipient read the record,
- `askMayShare` and `askOwnShare`: may whoever mentioned them share it, and does
  the recipient have a share already,
- `askEffect`: can the recipient read the record after sharing,
- `askShare`: what the share allows, before it is taken back,
- `askQueue`, `askAddress` (of the environment), `askTeamsTable`,
- `askActivity`: what has become of the e-mail.

Six more words are calls that get no answer, a time limit for one. Such a call
may have worked. After `grantReadUnanswered` there is no share when the step
looks, after `grantReadUnansweredButShared` there is one. The others are
`createEmailUnanswered`, `sendEmailUnanswered`, `notifyUnanswered` and
`createTeamsMessageUnanswered`. `writeEnd` is any error but a conflict: for
that there is `changed`. A fake throws a
`FaultException<OrganizationServiceFault>` for a refusal and any other exception
for a call without an answer. The step ends well in every case, whatever fails.

## `text-protocol-m2.json`

`text-protocol.json` stays as 2.0 shipped it: it says what a plug-in of 2.0
answers. What came with milestone 2 stands in this file, in the same format
with the additions `addedInM2` (§6.13 of the
[data contract](../docs/v2-data-contract.de.md)).

- A plug-in and a control of milestone 2 pass every scenario of this file and
  every one of `text-protocol.json` whose `id` is not listed under `replaces`.
- A control of milestone 2 also passes the replaced ones as they stand in
  `text-protocol.json`. That is what a plug-in of 2.0 answers it.
- A replacement has the caller, the request, the time and the state before of
  what it replaces. Only the answer is another one, and `reason` says why.
- `follows` may name a scenario of the other file.
- `after` names every row the request changes, with every column that changes,
  and no other row.

`before` may say what lies outside the table, and `outside` what the request
did there:

| Field | Meaning |
| --- | --- |
| `before.people` | Users who are not simply there and active, and what they are instead |
| `before.gone` | Host records that do not exist any more. `recordId` is `null` when the whole table is gone |
| `before.shares` | What a host record shares with a person. What is not listed is not shared |
| `caller.hostShare` | Whether the caller may share the host record. Left out: no |
| `outside.sharesRevoked` | The shares the request took back, in the order it worked on them |
| `outside.deliveriesRequested` | The keys of the mentions `cleanup.run` asked the step `delivery` for once more, in the order of the keys. It writes `ayonto_deliveryrequestedon` with the value it has, so `after` does not show it |

The expectations are written by hand. The model the check compares them with
(`.github/scripts/text_protocol_model.py`) reads the contract and no line of
the plug-in, and with the contract of milestone 1 it comes to every expectation
of `text-protocol.json`.
