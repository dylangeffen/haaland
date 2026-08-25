"""Exercise the whole build path: .config -> json -> patch -> json -> .stage.

Overstrike's real ConfigConverter is a Windows .NET binary, so these tests
stand in a tiny script that speaks the same CLI contract (in, out; convert to
whichever form the input is not) and uses a trivially reversible encoding.
That keeps every step this tool actually owns under test.
"""

import io
import json
import os
import stat
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import build_mod
from instant_suit_menu import configconv
from tests.fixtures import make_document

FAKE_CONVERTER = '''#!/usr/bin/env python3
import sys
src, dst = sys.argv[1], sys.argv[2]
data = open(src, "rb").read()
if data[:4] == b"STG\\x00":
    open(dst, "wb").write(data[4:])
else:
    open(dst, "wb").write(b"STG\\x00" + data)
'''


class EndToEndCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="ism-test-")
        self.converter = os.path.join(self.dir, "fake_converter")
        with open(self.converter, "w") as handle:
            handle.write(FAKE_CONVERTER)
        os.chmod(self.converter, os.stat(self.converter).st_mode | stat.S_IEXEC)

        self.document = make_document()
        self.config = os.path.join(self.dir, "system_progression.config")
        with open(self.config, "wb") as handle:
            handle.write(b"STG\x00" + json.dumps(self.document).encode("utf-8"))

        self.out = os.path.join(self.dir, "InstantSuitMenu.stage")

    def run_cli(self, argv):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = build_mod.main(argv)
        return code, buffer.getvalue()


class TestConverterDetection(EndToEndCase):
    def test_binary_config_is_recognized(self):
        self.assertTrue(configconv.looks_like_config(self.config))

    def test_json_is_not_mistaken_for_config(self):
        path = os.path.join(self.dir, "x.json")
        with open(path, "w") as handle:
            json.dump(self.document, handle)
        self.assertFalse(configconv.looks_like_config(path))

    def test_dat1_magic_is_recognized(self):
        path = os.path.join(self.dir, "d.config")
        with open(path, "wb") as handle:
            handle.write(b"1TADrest")
        self.assertTrue(configconv.looks_like_config(path))

    def test_explicit_converter_path_must_exist(self):
        with self.assertRaises(FileNotFoundError):
            configconv.find_converter(os.path.join(self.dir, "nope.exe"))

    def test_round_trip_through_converter(self):
        as_json = os.path.join(self.dir, "rt.json")
        configconv.config_to_json(self.converter, self.config, as_json)
        with open(as_json) as handle:
            self.assertEqual(json.load(handle), self.document)
        back = os.path.join(self.dir, "rt.config")
        configconv.json_to_config(self.converter, as_json, back)
        self.assertTrue(configconv.looks_like_config(back))


class TestInspectCommand(EndToEndCase):
    def test_inspect_reads_a_binary_config(self):
        code, output = self.run_cli(
            ["inspect", self.config, "--converter", self.converter])
        self.assertEqual(code, 0)
        self.assertIn("Suits: 3", output)
        self.assertIn("SymbioteSuit", output)
        self.assertIn("would be patched", output)

    def test_inspect_leaves_the_source_untouched(self):
        with open(self.config, "rb") as handle:
            before = handle.read()
        self.run_cli(["inspect", self.config, "--converter", self.converter])
        with open(self.config, "rb") as handle:
            self.assertEqual(handle.read(), before)


class TestBuildCommand(EndToEndCase):
    def test_build_produces_an_installable_stage(self):
        code, output = self.run_cli(
            ["build", self.config, "-o", self.out, "--converter", self.converter])
        self.assertEqual(code, 0)
        self.assertIn("Built", output)
        self.assertTrue(zipfile.is_zipfile(self.out))

        with zipfile.ZipFile(self.out) as zf:
            names = set(zf.namelist())
            self.assertEqual(names, {"info.json", "0/9C9C72A303FCFA30"})
            info = json.loads(zf.read("info.json"))
            self.assertEqual(info["game"], "MSM2")
            self.assertEqual(info["format_version"], 2)
            payload = zf.read("0/9C9C72A303FCFA30")

        # The payload is a real config again, and its suits are unlocked.
        self.assertEqual(payload[:4], b"STG\x00")
        rebuilt = json.loads(payload[4:].decode("utf-8"))
        suits = rebuilt["DATA"]["SuitList"]["Suits"]
        self.assertEqual(len(suits), 3)
        for suit in suits:
            self.assertFalse(suit["Hidden"], suit["Name"])
        symbiote = next(s for s in suits if s["Name"] == "SymbioteSuit")
        self.assertEqual(symbiote["RequiredLevel"], 0)
        self.assertEqual(symbiote["TokenCost"], 0)

    def test_build_preserves_type_and_refs_sections(self):
        self.run_cli(["build", self.config, "-o", self.out,
                      "--converter", self.converter])
        with zipfile.ZipFile(self.out) as zf:
            rebuilt = json.loads(zf.read("0/9C9C72A303FCFA30")[4:].decode("utf-8"))
        self.assertEqual(rebuilt["TYPE"], self.document["TYPE"])
        self.assertEqual(rebuilt["REFS"], self.document["REFS"])

    def test_default_scope_leaves_gadgets_locked(self):
        self.run_cli(["build", self.config, "-o", self.out,
                      "--converter", self.converter])
        with zipfile.ZipFile(self.out) as zf:
            rebuilt = json.loads(zf.read("0/9C9C72A303FCFA30")[4:].decode("utf-8"))
        self.assertTrue(rebuilt["DATA"]["GadgetList"]["Gadgets"][0]["Hidden"])

    def test_scope_all_unlocks_gadgets(self):
        self.run_cli(["build", self.config, "-o", self.out, "--scope", "all",
                      "--converter", self.converter])
        with zipfile.ZipFile(self.out) as zf:
            rebuilt = json.loads(zf.read("0/9C9C72A303FCFA30")[4:].decode("utf-8"))
        self.assertFalse(rebuilt["DATA"]["GadgetList"]["Gadgets"][0]["Hidden"])

    def test_dry_run_writes_nothing(self):
        code, output = self.run_cli(
            ["build", self.config, "-o", self.out, "--dry-run",
             "--converter", self.converter])
        self.assertEqual(code, 0)
        self.assertIn("Dry run", output)
        self.assertFalse(os.path.exists(self.out))

    def test_dry_run_reports_the_changes_it_would_make(self):
        _, output = self.run_cli(
            ["build", self.config, "-o", self.out, "--dry-run",
             "--converter", self.converter])
        self.assertIn("unhide", output)
        self.assertIn("zero_level", output)
        self.assertIn("SuitList.Suits[1].Hidden", output)

    def test_json_out_is_saved(self):
        json_out = os.path.join(self.dir, "patched.json")
        self.run_cli(["build", self.config, "-o", self.out,
                      "--json-out", json_out, "--converter", self.converter])
        with open(json_out) as handle:
            patched = json.load(handle)
        self.assertFalse(patched["DATA"]["SuitList"]["Suits"][1]["Hidden"])

    def test_mod_metadata_flows_into_info_json(self):
        self.run_cli(["build", self.config, "-o", self.out,
                      "--name", "My Suit Mod", "--author", "dylan",
                      "--mod-version", "3.0.0", "--converter", self.converter])
        with zipfile.ZipFile(self.out) as zf:
            info = json.loads(zf.read("info.json"))
        self.assertEqual(info["name"], "My Suit Mod")
        self.assertEqual(info["author"], "dylan")
        self.assertEqual(info["version"], "3.0.0")

    def test_refuses_to_build_when_nothing_changes(self):
        already = {"TYPE": {}, "DATA": {"SuitList": {"Suits": [
            {"Name": "A", "Hidden": False, "RequiredLevel": 0}]}}}
        path = os.path.join(self.dir, "clean.config")
        with open(path, "wb") as handle:
            handle.write(b"STG\x00" + json.dumps(already).encode("utf-8"))
        code, output = self.run_cli(
            ["build", path, "-o", self.out, "--converter", self.converter])
        self.assertEqual(code, 1)
        self.assertIn("Nothing to change", output)
        self.assertFalse(os.path.exists(self.out))

    def test_missing_input_is_reported(self):
        with self.assertRaises(SystemExit):
            self.run_cli(["build", os.path.join(self.dir, "ghost.config"),
                          "--converter", self.converter])

    def test_wrong_config_is_rejected(self):
        path = os.path.join(self.dir, "other.config")
        with open(path, "wb") as handle:
            handle.write(b"STG\x00" + json.dumps(
                {"TYPE": {}, "DATA": {"Unrelated": 1}}).encode("utf-8"))
        with self.assertRaises(SystemExit):
            self.run_cli(["build", path, "--converter", self.converter])


class TestPackCommand(EndToEndCase):
    def test_pack_wraps_a_prepatched_config(self):
        code, output = self.run_cli(["pack", self.config, "-o", self.out])
        self.assertEqual(code, 0)
        self.assertIn("Built", output)
        with open(self.config, "rb") as handle:
            original = handle.read()
        with zipfile.ZipFile(self.out) as zf:
            self.assertEqual(zf.read("0/9C9C72A303FCFA30"), original)


if __name__ == "__main__":
    unittest.main()
