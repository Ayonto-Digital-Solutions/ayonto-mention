# Tests of the setup page

The page itself is in [`../powerplatform/src/WebResources/ayonto_/mention`](../powerplatform/src/WebResources/ayonto_/mention):
three static files that ship in the solution as they are. Nothing compiles them, so this folder holds what
checks them. Nothing in here is shipped.

```bash
npm ci --prefix setup-page
npm run typecheck --prefix setup-page
npm test --prefix setup-page
```

On a developer's machine the tests use the Chrome that is installed. On the build server (`CI` is set) they
use the Chromium that Playwright installs.

| Path | What it is |
|---|---|
| `mock/contract.mjs` | Reads `powerplatform/contract/ayonto_text.contract.json` with everything later milestones add to it (`additions`), as `.github/scripts/text_contract.py` does. Read the contract through it and never straight from the file, which alone says what 2.0 knew |
| `mock/dataverse.mjs` | A stand-in for the Web API and the plug-in. It refuses what Dataverse refuses: unknown columns, values outside the limits of the data contract, missing rights, templates without a proper id, XML that is not well-formed |
| `mock/example.mjs` | An invented environment, complete and correct. A test breaks what it is about |
| `tests/fixture.mjs` | Serves the page under a strict Content Security Policy and asks after every test whether the page kept to it, called no other host and deleted its request rows |
| `tests/functions.test.mjs` | Tries the functions that need no page: reading and correcting form XML, comparing settings and versions |
| `tests/contract.test.mjs` | Holds the constants and error codes in the page against the data contract, and what the model answers too |
| `tests/start.test.mjs` | „Start“: the five steps from the import to the first field that works, each with one next thing to do. What the page says when something may not be read, taking settings over from a file, and that no area rolls sideways at 320 pixels |
| `tests/settings.test.mjs` | The switches and the settings of a column: every limit, every warning, and that nothing else is touched |
| `tests/sender.test.mjs` | The queue that sends the e-mails: choosing it, what its mailbox says, choosing it anew for a file, and that no address leaves the page |
| `tests/share.test.mjs` | Read access to the record: the tables Dataverse shares along with it, and the tick before it is switched on |
| `tests/uninstall.test.mjs` | Before the solution is uninstalled: the order of the steps, stopping and going on, and that every run ends |

A step, a setting, a kind of request or an error code that is added to the contract makes `contract.test.mjs` fail. That
is on purpose: whoever adds it decides there whether the page has to follow.
