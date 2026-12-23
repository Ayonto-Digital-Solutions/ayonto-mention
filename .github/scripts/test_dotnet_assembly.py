#!/usr/bin/env python3
"""The reader of .NET assemblies, held against assemblies built here byte by byte.

`dotnet_assembly.py` tells the package checker what the file in a package is. A
reader that is wrong about that either refuses every package or accepts the wrong
file, and the second one nobody would notice. The assemblies below are the
smallest ones the format allows, written from ECMA-335 and not with the reader's
own table of columns. Every built package is the test on a real one.

`assembly_bytes` and `public_key` are used by the tests of the package checker and
of the registration as well.
"""

from __future__ import annotations

import struct
import unittest
from pathlib import Path

from dotnet_assembly import NotAnAssembly, read_assembly

KEY_PAIR = Path(__file__).resolve().parents[2] / "server/Ayonto.Mention.Ingest/Ayonto.Mention.Ingest.snk"
TOKEN = "0e66244ba4f12435"


def public_key(key_pair: bytes) -> bytes:
    """The public half of a strong-name key pair, the way an assembly carries it.

    A `.snk` is a PRIVATEKEYBLOB. An assembly has the algorithms of signature and
    hash, the length, and the PUBLICKEYBLOB.
    """
    if key_pair[0] != 7 or key_pair[8:12] != b"RSA2":
        raise ValueError("no key pair")
    (bits,) = struct.unpack("<I", key_pair[12:16])
    public = b"\x06" + key_pair[1:8] + b"RSA1" + key_pair[12 : 20 + bits // 8]
    return struct.pack("<III", 0x2400, 0x8004, len(public)) + public


def assembly_bytes(
    name: str = "Ayonto.Mention.Ingest",
    version: tuple[int, int, int, int] = (1, 0, 0, 0),
    key: bytes | None = None,
    types: tuple[str, ...] = ("Ayonto.Mention.Ingest.TextRequestPlugin",),
    nested: tuple[str, ...] = (),
    culture: str = "",
    wide: bool = False,
    without_assembly: bool = False,
    signature: bytes | None = None,
    says_signed: bool | None = None,
) -> bytes:
    """A PE file with the metadata of an assembly and nothing else. `key` is what `public_key` answers.

    With a key it is signed, in so far as anything here looks at that: the flag is
    set and there are bytes. `signature` and `says_signed` change the one or the other.
    """
    signature = (b"\x5a" * 128 if key else b"") if signature is None else signature
    says_signed = bool(key) if says_signed is None else says_signed
    strings, blobs = bytearray(b"\0"), bytearray(b"\0")

    def text(value: str) -> int:
        if not value:
            return 0
        strings.extend(value.encode() + b"\0")
        return len(strings) - len(value.encode()) - 1

    def index(value: int) -> bytes:
        return struct.pack("<I" if wide else "<H", value)

    key_at = 0
    if key:
        key_at = len(blobs)
        size = len(key)
        blobs.extend((bytes([size]) if size < 0x80 else struct.pack(">H", 0x8000 | size)) + key)

    module = struct.pack("<H", 0) + index(text("a.dll")) + index(1) + index(0) + index(0)
    rows = b""
    for full, flags in [("<Module>", 0), *((one, 1) for one in types), *((one, 2) for one in nested)]:
        space, _, own = full.rpartition(".")
        # Flags, name, namespace, the type it extends, its first field and method.
        rows += struct.pack("<I", flags) + index(text(own)) + index(text(space)) + struct.pack("<HHH", 0, 1, 1)
    assembly = struct.pack("<I4HI", 0x8004, *version, 1 if key else 0) + index(key_at) + index(text(name)) + index(text(culture))
    count = 1 + len(types) + len(nested)
    present = 1 << 0x00 | 1 << 0x02 | (0 if without_assembly else 1 << 0x20)
    tables = struct.pack("<IBBBBQQ", 0, 2, 0, 7 if wide else 0, 1, present, 0)
    tables += struct.pack("<II", 1, count) + (b"" if without_assembly else struct.pack("<I", 1))
    tables += module + rows + (b"" if without_assembly else assembly)

    streams = {"#~": tables, "#Strings": bytes(strings), "#GUID": bytes(16), "#Blob": bytes(blobs)}
    root = b"BSJB" + struct.pack("<HHII", 1, 1, 0, 12) + b"v4.0.30319\0\0" + struct.pack("<HH", 0, len(streams))
    at = len(root) + sum(8 + (len(one) // 4 + 1) * 4 for one in streams)
    heads, bodies = b"", b""
    for one, body in streams.items():
        body += bytes(-len(body) % 4)
        heads += struct.pack("<II", at + len(bodies), len(body)) + one.encode().ljust((len(one) // 4 + 1) * 4, b"\0")
        bodies += body
    metadata = root + heads + bodies

    base, raw = 0x2000, 0x200
    metadata += bytes(-len(metadata) % 4)
    cli = struct.pack("<IHHII", 72, 2, 5, base + 72, len(metadata))
    cli += struct.pack("<IIQ", 1 | (8 if says_signed else 0), 0, 0)
    cli += struct.pack("<II", base + 72 + len(metadata) if signature else 0, len(signature))
    section = cli.ljust(72, b"\0") + metadata + signature
    optional = struct.pack("<H", 0x10B).ljust(96 + 14 * 8, b"\0") + struct.pack("<II", base, 72) + bytes(8)
    header = b"MZ".ljust(0x3C, b"\0") + struct.pack("<I", 0x40)
    header += b"PE\0\0" + struct.pack("<HHIIIHH", 0x14C, 1, 0, 0, 0, len(optional), 0x2022) + optional
    header += b".text\0\0\0" + struct.pack("<IIII", len(section), base, len(section), raw) + bytes(16)
    return header.ljust(raw, b"\0") + section


class WhatAnAssemblySaysAboutItself(unittest.TestCase):
    def test_the_full_name_of_a_signed_assembly(self) -> None:
        # The key this product signs with, and the token written out.
        read = read_assembly(assembly_bytes(key=public_key(KEY_PAIR.read_bytes())))
        self.assertEqual(f"Ayonto.Mention.Ingest, Version=1.0.0.0, Culture=neutral, PublicKeyToken={TOKEN}", read.full_name)

    def test_an_assembly_nobody_signed(self) -> None:
        self.assertTrue(read_assembly(assembly_bytes()).full_name.endswith("PublicKeyToken=null"))

    def test_whether_it_is_signed(self) -> None:
        # The name is the same in every case: the token comes from the key alone.
        key = public_key(KEY_PAIR.read_bytes())
        for signed, content in (
            (True, assembly_bytes(key=key)),
            (True, assembly_bytes(key=key, signature=bytes(255) + b"\x01")),
            (False, assembly_bytes(key=key, says_signed=False)),
            (False, assembly_bytes(key=key, signature=bytes(256))),
            (False, assembly_bytes(key=key, signature=b"")),
            (False, assembly_bytes(key=key, signature=bytes(256), says_signed=False)),
        ):
            read = read_assembly(content)
            self.assertIs(signed, read.signed)
            self.assertIn(TOKEN, read.full_name)
        self.assertFalse(read_assembly(assembly_bytes()).signed)

    def test_every_part_of_the_name(self) -> None:
        read = read_assembly(assembly_bytes(name="Somebody.Else", version=(2, 13, 4, 65535), culture="de"))
        self.assertEqual("Somebody.Else, Version=2.13.4.65535, Culture=de, PublicKeyToken=null", read.full_name)

    def test_a_short_key_and_wide_indexes(self) -> None:
        # Both change how the rest is laid out: a blob says its length in one byte
        # or in two, and large heaps are addressed with four bytes.
        for wide in (False, True):
            with self.subTest(wide=wide):
                read = read_assembly(assembly_bytes(key=b"x" * 100, wide=wide, types=("A.B", "C")))
                self.assertRegex(read.full_name, r"PublicKeyToken=[0-9a-f]{16}$")
                self.assertEqual({"<Module>", "A.B", "C"}, read.types)

    def test_a_nested_type_is_not_one_a_step_could_name(self) -> None:
        read = read_assembly(assembly_bytes(types=("A.Outer",), nested=("Inner",)))
        self.assertEqual({"<Module>", "A.Outer"}, read.types)


class WhatIsNoAssembly(unittest.TestCase):
    def refused(self, content: bytes, expected: str) -> None:
        with self.assertRaises(NotAnAssembly) as refused:
            read_assembly(content)
        self.assertIn(expected, str(refused.exception))

    def test_something_else(self) -> None:
        self.refused(b"", "it is no PE file")
        self.refused(b"PK\x03\x04".ljust(400, b"\0"), "it is no PE file")
        self.refused(b"MZ", "it ends before")
        self.refused(b"MZ".ljust(400, b"\0"), "it is no PE file")

    def test_a_program_without_managed_code(self) -> None:
        content = bytearray(assembly_bytes())
        content[0x40 + 24 + 96 + 14 * 8 : 0x40 + 24 + 96 + 14 * 8 + 4] = bytes(4)
        self.refused(bytes(content), "it has no CLI header")

    def test_a_module_without_an_assembly(self) -> None:
        self.refused(assembly_bytes(without_assembly=True), "it is a module without an assembly")

    def test_a_signature_that_was_cut_off(self) -> None:
        self.refused(assembly_bytes(key=public_key(KEY_PAIR.read_bytes()))[:-1], "it ends inside its signature")

    def test_a_file_that_was_cut_off_is_never_another_error(self) -> None:
        whole = assembly_bytes(key=public_key(KEY_PAIR.read_bytes()))
        name = read_assembly(whole).full_name
        for length in range(0, len(whole), 7):
            try:
                self.assertNotEqual(name, read_assembly(whole[:length]).full_name, length)
            except NotAnAssembly:
                pass


if __name__ == "__main__":
    unittest.main()
