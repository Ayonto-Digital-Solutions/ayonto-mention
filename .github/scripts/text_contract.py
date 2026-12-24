"""The data contract of `ayonto_text` as a milestone has it.

`powerplatform/contract/ayonto_text.contract.json` keeps every list the way the
first milestone delivered it, because that is what an installed control or
plug-in of that milestone was built against. What a later one adds to such a
list stands in `additions`, each with the milestone, the place and the entry:

    {"from": "M2", "path": "settings", "at": 1, "entry": {...}}         into a list
    {"from": "M2", "path": "client/reactions", "name": "x", "entry": …}  into an object

`path` leads from the top of the file to the list or the object, with `/`
between its parts. A part names a key of an object, or an entry of a list: by
its `name`, `path` or `request`, or by its position where entries have none.
They are applied in the order they stand in, and `at` counts in the list as it
is by then.

Everything that has to know what is delivered today reads the contract through
`as_of`. Read without it, the file says what a control of 2.0 knows.
"""

from __future__ import annotations

import copy

#: In the order they are delivered.
MILESTONES = ("M1", "M2", "M3")
#: By which of its fields an entry of a list is found, the first it has.
IDENTITIES = ("name", "path", "request")


def _identity(entry: object) -> object:
    if not isinstance(entry, dict):
        return None
    return next((entry[key] for key in IDENTITIES if key in entry), None)


def place(contract: dict, path: str) -> object:
    """The list or the object an addition goes into. A `KeyError` when the contract has none there."""
    node: object = contract
    for part in path.split("/"):
        if isinstance(node, dict):
            node = node[part]
        elif isinstance(node, list):
            named = [entry for entry in node if _identity(entry) == part]
            if len(named) == 1:
                node = named[0]
            elif not named and part.isdigit() and int(part) < len(node):
                node = node[int(part)]
            else:
                raise KeyError(path)
        else:
            raise KeyError(path)
    return node


def add(contract: dict, addition: dict) -> None:
    """Puts one addition where it belongs. A `KeyError` when it does not fit there."""
    target, entry = place(contract, addition["path"]), copy.deepcopy(addition["entry"])
    if isinstance(target, list):
        at = addition["at"]
        if isinstance(at, bool) or not isinstance(at, int) or not 0 <= at <= len(target):
            raise KeyError(addition["path"])
        target.insert(at, entry)
    elif isinstance(target, dict) and addition["name"] not in target:
        target[addition["name"]] = entry
    else:
        raise KeyError(addition["path"])


def as_of(contract: dict, milestone: str = MILESTONES[-1]) -> dict:
    """The contract with everything that is added up to this milestone. The one handed over stays as it is."""
    if not isinstance(contract, dict):
        raise TypeError("the contract is no JSON object")
    until = MILESTONES.index(milestone)
    whole = copy.deepcopy(contract)
    for addition in contract.get("additions", []):
        if MILESTONES.index(addition["from"]) <= until:
            add(whole, addition)
    return whole
