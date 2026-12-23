# Test vectors

Inputs and the results they must give, as JSON. The files live at the top of
the repository and not inside one of its projects because more than one
implementation has to agree on them: what the control decides in the browser,
the server has to decide the same way.

| File | What it pins down | Read by |
| --- | --- | --- |
| `url-policy.json` | Which addresses a link or an image may point to, and how an allowed address is written | `pcf/tests/urlPolicy.test.ts`; meant for the server's URL check as well |
| `paste-html.json` | The Markdown that pasted HTML becomes | `pcf/tests/pasteToMarkdown.test.ts` |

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
| `input` | The address as it was found, untrimmed |
| `context` | `link` or `image` |
| `allowedImageHosts` | The hosts images may come from. Left out where the caller passes no policy at all |
| `expected.allowed` | `true` or `false` |
| `expected.url` | For an allowed address: the form it is to be used in |
| `expected.imageId` | For an internal image reference (`image:<guid>`): the identifier, in lower case |
| `expected.reason` | For a refused address: why |
| `note` | Optional: why the decision is what it is |

What the cases say, in short:

- Links may use `https`, `http`, `mailto` and `tel`. Nothing else, and nothing
  relative: an address without a scheme has no fixed meaning in a field that is
  shown in more than one place.
- Images may use `https`, and only from a host on the list, or the internal
  reference `image:<guid>`. Hosts match exactly, as `host` or `host:port`; an
  absent or empty list allows no external image.
- The address is not trusted to be written plainly. Upper case, whitespace and
  control characters before or inside the scheme, character references,
  percent-encoded schemes, backslashes, user names, hosts written as numbers
  and international host names are all in the file, each with its decision.
- An allowed address comes back in one form: scheme and host in lower case,
  international hosts as Punycode, the default port dropped, `.` and `..`
  resolved, and every character that could end an attribute or a Markdown link
  percent-encoded — parentheses among them, so that the form can stand as the
  destination of a Markdown link as it is. Checking that form again returns it
  unchanged.
- A host is read the way a browser reads it, or refused. Refused are hosts with
  characters a browser silently drops (variation selectors, joiners, soft
  hyphens) and hosts with characters that turn into a dot or contain one (the
  one dot leader, the ellipsis, a digit with a full stop): what is shown would
  not be where the link leads. Lower case is made letter by letter, so a final
  sigma stays one.
- A mail link carries no percent-encoded control character, a tab or a line
  break in its `body` excepted: a mail program decodes them, and a line break
  in a header starts another header.
- An address longer than 4096 characters is refused, whatever it is — and so
  is one whose allowed form would be longer than that.

The reasons: `empty`, `too-long`, `control-characters`, `obfuscated`,
`relative`, `protocol-relative`, `scheme-not-allowed`, `malformed`,
`credentials`, `invalid-host`, `external-images-off`, `host-not-allowed`,
`invalid-image-reference`. They are codes for the interface to translate, not
texts to show.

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
  the address it stands for, and only when its host is written in letters,
  digits, hyphens and dots — parsers do not agree on where any other host
  ends. Otherwise one character in it is escaped, and it reads the same
  without being a link. A mail address that stands in the text by itself is
  left as it is: the `@` is never touched.
- What the source hides is left out: elements with `display: none`, the
  `hidden` attribute or Word's `mso-hide: all`, also as rows, cells or
  captions of a table and inside preformatted text.
- A table is written as one while it has two to 100 columns. Anything else
  — a layout table, a single column, a table inside a table, a wider one — is
  read cell by cell as ordinary content.
- A numbered list keeps its start value unless the numbers would grow past
  nine digits, the most a list number may have; then it starts at 1.

The cases named `Word: …`, `Outlook: …`, `browser: …` and the like are
synthetic. They are written in the shape those programs put on the clipboard —
their class names, their conditional comments, their style attributes — and
hold no text from a real document.

The last group holds markup that must not get through: scripts, event
attributes, frames, styles, addresses that run something, broken and nested
tags. Their expectation is the text that remains. That nothing runs and
nothing is loaded while they are converted is not something a vector can
state; `pcf/tests/pasteSecurity.test.ts` shows it.
