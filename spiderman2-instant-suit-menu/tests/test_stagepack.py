import json
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from instant_suit_menu import stagepack


class TestAssetEntryName(unittest.TestCase):
    def test_hex_asset_id_is_used_verbatim(self):
        self.assertEqual(stagepack.asset_entry_name(0, "9c9c72a303fcfa30"),
                         "0/9C9C72A303FCFA30")

    def test_asset_path_is_hashed(self):
        self.assertEqual(
            stagepack.asset_entry_name(0, stagepack.SYSTEM_PROGRESSION_PATH),
            "0/9C9C72A303FCFA30")

    def test_path_and_id_agree(self):
        self.assertEqual(
            stagepack.asset_entry_name(0, stagepack.SYSTEM_PROGRESSION_PATH),
            stagepack.asset_entry_name(0, "9C9C72A303FCFA30"))

    def test_span_is_part_of_the_name(self):
        self.assertTrue(stagepack.asset_entry_name(7, "a/b.config").startswith("7/"))

    def test_span_bounds_enforced(self):
        for bad in (-1, 256, 1000):
            with self.assertRaises(ValueError):
                stagepack.asset_entry_name(bad, "a/b.config")


class TestBuildStage(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.out = os.path.join(self.dir, "Test.stage")

    def test_builds_a_zip_overstrike_would_detect(self):
        stagepack.build_suit_menu_stage(self.out, b"STG\x00payload")
        self.assertTrue(zipfile.is_zipfile(self.out))
        with zipfile.ZipFile(self.out) as zf:
            names = set(zf.namelist())
            self.assertIn("info.json", names)
            self.assertIn("0/9C9C72A303FCFA30", names)
            info = json.loads(zf.read("info.json"))
            # StageModDetector needs a numeric top-level folder and a game id.
            self.assertEqual(info["game"], "MSM2")
            self.assertEqual(info["format_version"], 2)
            self.assertEqual(zf.read("0/9C9C72A303FCFA30"), b"STG\x00payload")

    def test_payload_round_trips_byte_for_byte(self):
        payload = bytes(range(256)) * 8
        stagepack.build_suit_menu_stage(self.out, payload)
        with zipfile.ZipFile(self.out) as zf:
            self.assertEqual(zf.read("0/9C9C72A303FCFA30"), payload)

    def test_info_carries_name_author_version(self):
        info = stagepack.default_info(name="Instant Suit Menu", author="dylan",
                                      version="2.1.0")
        stagepack.build_suit_menu_stage(self.out, b"x", info)
        summary = stagepack.describe(self.out)
        self.assertEqual(summary["info"]["name"], "Instant Suit Menu")
        self.assertEqual(summary["info"]["author"], "dylan")
        self.assertEqual(summary["info"]["version"], "2.1.0")

    def test_author_omitted_when_blank(self):
        self.assertNotIn("author", stagepack.default_info(author=""))

    def test_describe_reports_assets(self):
        stagepack.build_suit_menu_stage(self.out, b"1234567890")
        summary = stagepack.describe(self.out)
        self.assertEqual(summary["assets"], ["0/9C9C72A303FCFA30"])
        self.assertEqual(summary["sizes"]["0/9C9C72A303FCFA30"], 10)

    def test_multiple_assets(self):
        stagepack.build_stage(self.out, {
            (0, "configs/a.config"): b"aa",
            (1, "configs/b.config"): b"bb",
        })
        summary = stagepack.describe(self.out)
        self.assertEqual(len(summary["assets"]), 2)
        self.assertTrue(any(a.startswith("0/") for a in summary["assets"]))
        self.assertTrue(any(a.startswith("1/") for a in summary["assets"]))

    def test_rejects_empty_mod(self):
        with self.assertRaises(ValueError):
            stagepack.build_stage(self.out, {})

    def test_rejects_wrong_game(self):
        info = stagepack.default_info()
        info["game"] = "MSMR"
        with self.assertRaises(ValueError):
            stagepack.build_suit_menu_stage(self.out, b"x", info)

    def test_rejects_non_bytes_payload(self):
        with self.assertRaises(TypeError):
            stagepack.build_stage(self.out, {(0, "a/b.config"): "not bytes"})

    def test_creates_missing_output_directory(self):
        nested = os.path.join(self.dir, "deep", "deeper", "Test.stage")
        stagepack.build_suit_menu_stage(nested, b"x")
        self.assertTrue(os.path.isfile(nested))


if __name__ == "__main__":
    unittest.main()
