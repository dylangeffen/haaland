import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from instant_suit_menu.crc64 import asset_filename, hash_path, normalize


class TestCRC64(unittest.TestCase):
    def test_known_asset_id_from_overstrike_source(self):
        # The one hard test vector available without the game: Overstrike's
        # SuitsMenuInstaller_MSM2 hardcodes this path/ID pair.
        self.assertEqual(
            hash_path("configs/system/system_progression.config"),
            0x9C9C72A303FCFA30)

    def test_asset_filename_is_16_upper_hex(self):
        name = asset_filename("configs/system/system_progression.config")
        self.assertEqual(name, "9C9C72A303FCFA30")
        self.assertEqual(len(name), 16)

    def test_top_bit_always_set(self):
        for path in ("a", "configs/x.config", "ui/suits/classic.texture"):
            self.assertTrue(hash_path(path) & 0x8000000000000000)

    def test_normalization_rules(self):
        self.assertEqual(normalize("Configs\\System\\X.config"),
                         "configs/system/x.config")
        self.assertEqual(normalize("//configs//system//"), "configs/system")
        self.assertEqual(normalize("/a/b/"), "a/b")

    def test_normalized_variants_hash_identically(self):
        canonical = hash_path("configs/system/system_progression.config")
        for variant in ("Configs\\System\\System_Progression.config",
                        "/configs//system/system_progression.config/",
                        "CONFIGS/SYSTEM/SYSTEM_PROGRESSION.CONFIG"):
            self.assertEqual(hash_path(variant), canonical, variant)

    def test_distinct_paths_differ(self):
        self.assertNotEqual(hash_path("a/b.config"), hash_path("a/c.config"))


if __name__ == "__main__":
    unittest.main()
