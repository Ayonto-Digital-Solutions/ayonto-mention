"""What a .NET assembly says about itself: its full name and the types it defines.

A package registers an assembly under a full name and steps under a type. Whether
the file beside that registration *is* that assembly, only the file can say. Any
.NET runtime reads it in one line; the checks of this repository run without one,
and nothing here executes or loads what it reads.

Read is the metadata as ECMA-335 lays it out (partition II, chapters 22, 24 and
25): the CLI header of the PE file with what it says of the signature, the
streams, and of the tables the two that matter, TypeDef and Assembly. A table can only be found by the size of every one
before it, which is why all of them up to Assembly are described below.
"""

from __future__ import annotations

import hashlib
import struct
from typing import NamedTuple


class NotAnAssembly(ValueError):
    """The bytes are no .NET assembly this file can read."""


#: The bit of the CLI header that says the file is signed with a strong name.
STRONG_NAME_SIGNED = 0x8


class Assembly(NamedTuple):
    #: As Dataverse and the packer write it: name, version, culture, token.
    full_name: str
    #: Namespace and name of every type that is not nested.
    types: frozenset[str]
    #: Whether it carries a strong-name signature. The token in the name does not
    #: say so: it comes from the public key alone, and an assembly whose signing
    #: was put off has the key, the token and room for a signature nobody wrote.
    #: The signature is not verified. That would take the hash over the file and
    #: the key, and what is looked for here is a build that did not sign.
    signed: bool


#: A column of a table is a number of bytes, an index into a heap ("S" strings,
#: "G" identifiers, "B" blobs), the number of a table it points into (as a list
#: of one), or a coded index: how many bits name the table, and which it may be.
TYPE_DEF_OR_REF = (2, (0x02, 0x01, 0x1B))
METHOD_DEF_OR_REF = (1, (0x06, 0x0A))
HAS_CUSTOM_ATTRIBUTE = (5, (0x06, 0x04, 0x01, 0x02, 0x08, 0x09, 0x0A, 0x00, 0x0E, 0x17, 0x14,
                            0x11, 0x1A, 0x1B, 0x20, 0x23, 0x26, 0x27, 0x28, 0x2A, 0x2C, 0x2B))
TABLES = {
    0x00: (2, "S", "G", "G", "G"),
    0x01: ((2, (0x00, 0x1A, 0x23, 0x01)), "S", "S"),
    0x02: (4, "S", "S", TYPE_DEF_OR_REF, [0x04], [0x06]),
    0x03: ([0x04],),
    0x04: (2, "S", "B"),
    0x05: ([0x06],),
    0x06: (4, 2, 2, "S", "B", [0x08]),
    0x07: ([0x08],),
    0x08: (2, 2, "S"),
    0x09: ([0x02], TYPE_DEF_OR_REF),
    0x0A: ((3, (0x02, 0x01, 0x1A, 0x06, 0x1B)), "S", "B"),
    0x0B: (2, (2, (0x04, 0x08, 0x17)), "B"),
    0x0C: (HAS_CUSTOM_ATTRIBUTE, (3, (0x06, 0x0A)), "B"),
    0x0D: ((1, (0x04, 0x08)), "B"),
    0x0E: (2, (2, (0x02, 0x06, 0x20)), "B"),
    0x0F: (2, 4, [0x02]),
    0x10: (4, [0x04]),
    0x11: ("B",),
    0x12: ([0x02], [0x14]),
    0x13: ([0x14],),
    0x14: (2, "S", TYPE_DEF_OR_REF),
    0x15: ([0x02], [0x17]),
    0x16: ([0x17],),
    0x17: (2, "S", "B"),
    0x18: (2, [0x06], (1, (0x14, 0x17))),
    0x19: ([0x02], METHOD_DEF_OR_REF, METHOD_DEF_OR_REF),
    0x1A: ("S",),
    0x1B: ("B",),
    0x1C: (2, (1, (0x04, 0x06)), "S", [0x1A]),
    0x1D: (4, [0x04]),
    0x1E: (4, 4),
    0x1F: (4,),
    0x20: (4, 2, 2, 2, 2, 4, "B", "S", "S"),
}
TYPE_DEF, ASSEMBLY = 0x02, 0x20
#: Of the flags of a type, the bits that say who may see it. From 2 on it is nested.
VISIBILITY, FIRST_NESTED = 0x7, 2


def number(content: bytes, offset: int, size: int) -> int:
    if offset < 0 or offset + size > len(content):
        raise NotAnAssembly(f"it ends before byte {offset + size}")
    return int.from_bytes(content[offset : offset + size], "little")


def metadata_of(content: bytes) -> tuple[bytes, bool]:
    """The metadata of a PE file with a CLI header, and whether it carries a signature."""
    header = number(content, 0x3C, 4) if content[:2] == b"MZ" else -1
    if header < 0 or content[header : header + 4] != b"PE\0\0":
        raise NotAnAssembly("it is no PE file")
    sections, optional = number(content, header + 6, 2), header + 24
    directories = {0x10B: 96, 0x20B: 112}.get(number(content, optional, 2))
    if directories is None:
        raise NotAnAssembly("its optional header is of no known kind")
    table = optional + number(content, header + 20, 2)

    def place(address: int) -> int:
        for section in range(table, table + 40 * sections, 40):
            start, size, raw = (number(content, section + at, 4) for at in (12, 16, 20))
            if start <= address < start + size:
                return raw + address - start
        raise NotAnAssembly("a part of it lies in no section")

    cli = number(content, optional + directories + 14 * 8, 4)
    if not cli:
        raise NotAnAssembly("it has no CLI header")
    cli = place(cli)
    start, size = place(number(content, cli + 8, 4)), number(content, cli + 12, 4)
    # The flag alone is not enough: a compiler asked to sign with the public half
    # of a key sets it and leaves the bytes of the signature at zero.
    signed, length = bool(number(content, cli + 16, 4) & STRONG_NAME_SIGNED), number(content, cli + 36, 4)
    if signed and length:
        signature = place(number(content, cli + 32, 4))
        if signature + length > len(content):
            raise NotAnAssembly("it ends inside its signature")
        signed = any(content[signature : signature + length])
    return content[start : start + size], signed and length > 0


def streams_of(metadata: bytes) -> dict[str, bytes]:
    if metadata[:4] != b"BSJB":
        raise NotAnAssembly("its metadata does not begin the way metadata does")
    at = 16 + number(metadata, 12, 4)
    streams = {}
    for _ in range(number(metadata, at + 2, 2)):
        start, size = number(metadata, at + 4, 4), number(metadata, at + 8, 4)
        name = metadata[at + 12 : metadata.index(b"\0", at + 12)].decode("ascii")
        streams[name] = metadata[start : start + size]
        at += 8 + (len(name) // 4 + 1) * 4
    return streams


def rows_of(tables: bytes) -> dict[int, list[list[int]]]:
    """Every row of the tables up to Assembly, as numbers."""
    heaps, present = number(tables, 6, 1), number(tables, 8, 8)
    counts, at = {}, 24
    for table in range(64):
        if present >> table & 1:
            counts[table] = number(tables, at, 4)
            at += 4

    def width(column) -> int:
        if isinstance(column, int):
            return column
        if isinstance(column, str):
            return 4 if heaps & {"S": 1, "G": 2, "B": 4}[column] else 2
        bits, targets = (0, column) if isinstance(column, list) else column
        return 4 if max(counts.get(target, 0) for target in targets) >= 1 << (16 - bits) else 2

    rows: dict[int, list[list[int]]] = {}
    for table, columns in TABLES.items():
        widths = [width(column) for column in columns]
        rows[table] = []
        for _ in range(counts.get(table, 0)):
            row = []
            for size in widths:
                row.append(number(tables, at, size))
                at += size
            rows[table].append(row)
    return rows


def blob(heap: bytes, at: int) -> bytes:
    """A blob, which begins with its own length in one, two or four bytes."""
    first = number(heap, at, 1)
    size = 1 if first < 0x80 else 2 if first < 0xC0 else 4
    length = int.from_bytes(heap[at : at + size], "big") & (1 << (7 * size if size < 4 else 29)) - 1
    return heap[at + size : at + size + length]


def read_assembly(content: bytes) -> Assembly:
    """The full name and the types of an assembly, or `NotAnAssembly`."""
    try:
        metadata, signed = metadata_of(content)
        streams = streams_of(metadata)
        rows, strings = rows_of(streams["#~"]), streams["#Strings"]

        def text(at: int) -> str:
            return strings[at : strings.index(b"\0", at)].decode("utf-8")

        if len(rows[ASSEMBLY]) != 1:
            raise NotAnAssembly("it is a module without an assembly")
        _, *version, _, key, name, culture = rows[ASSEMBLY][0]
        public = blob(streams["#Blob"], key) if key else b""
        # The token is the end of the hash over the public key, back to front.
        token = hashlib.sha1(public).digest()[-8:][::-1].hex() if public else "null"
        types = frozenset(
            f"{text(space)}.{text(own)}" if space else text(own)
            for flags, own, space, *_ in rows[TYPE_DEF]
            if flags & VISIBILITY < FIRST_NESTED
        )
        return Assembly(
            f"{text(name)}, Version={'.'.join(map(str, version))}, "
            f"Culture={text(culture) or 'neutral'}, PublicKeyToken={token}",
            types,
            signed,
        )
    except NotAnAssembly:
        raise
    except (KeyError, ValueError, IndexError, struct.error) as error:
        raise NotAnAssembly(f"its metadata cannot be read: {error!r}") from error
