import copy
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from instant_suit_menu import patcher
from tests.fixtures import make_document


class TestPatcher(unittest.TestCase):
    def setUp(self):
        self.doc = make_document()

    def suits(self, doc=None):
        return (doc or self.doc)["DATA"]["SuitList"]["Suits"]

    def by_name(self, name, doc=None):
        for suit in self.suits(doc):
            if suit["Name"] == name:
                return suit
        raise AssertionError("no suit named %r" % name)

    def test_every_suit_becomes_visible(self):
        patcher.patch(self.doc)
        for suit in self.suits():
            self.assertFalse(suit["Hidden"], suit["Name"])

    def test_level_and_cost_gates_are_zeroed(self):
        patcher.patch(self.doc)
        symbiote = self.by_name("SymbioteSuit")
        self.assertEqual(symbiote["RequiredLevel"], 0)
        self.assertEqual(symbiote["TokenCost"], 0)
        classic = self.by_name("ClassicSuit")
        self.assertEqual(classic["MinimumRank"], 0)
        self.assertEqual(classic["Price"], 0)

    def test_lock_flags_are_flipped(self):
        patcher.patch(self.doc)
        self.assertFalse(self.by_name("SymbioteSuit")["Locked"])
        self.assertTrue(self.by_name("ClassicSuit")["IsUnlocked"])

    def test_nested_suit_styles_are_unlocked(self):
        patcher.patch(self.doc)
        for style in self.by_name("ClassicSuit")["Styles"]:
            self.assertFalse(style["Hidden"], style["Name"])
            self.assertEqual(style["UnlockLevel"], 0, style["Name"])

    def test_numeric_type_is_preserved(self):
        patcher.patch(self.doc)
        cost = self.by_name("SymbioteSuit")["TechPartsCost"]
        self.assertIsInstance(cost, float)
        self.assertEqual(cost, 0.0)

    def test_suits_scope_leaves_the_rest_of_the_config_alone(self):
        before = copy.deepcopy(self.doc["DATA"]["GadgetList"])
        misc_before = copy.deepcopy(self.doc["DATA"]["MiscTuning"])
        patcher.patch(self.doc, scope="suits")
        self.assertEqual(self.doc["DATA"]["GadgetList"], before)
        self.assertEqual(self.doc["DATA"]["MiscTuning"], misc_before)

    def test_all_scope_also_unlocks_gadgets(self):
        patcher.patch(self.doc, scope="all")
        gadget = self.doc["DATA"]["GadgetList"]["Gadgets"][0]
        self.assertFalse(gadget["Hidden"])
        self.assertEqual(gadget["RequiredLevel"], 0)
        self.assertEqual(gadget["TokenCost"], 0)

    def test_unrelated_tuning_values_are_never_touched(self):
        patcher.patch(self.doc, scope="all")
        self.assertEqual(self.doc["DATA"]["MiscTuning"]["SwingSpeedMultiplier"], 1.0)
        self.assertEqual(self.doc["DATA"]["MiscTuning"]["MaxHealth"], 100)

    def test_suit_identity_fields_survive(self):
        patcher.patch(self.doc)
        symbiote = self.by_name("SymbioteSuit")
        self.assertEqual(symbiote["Item"], "items/suits/symbiote.item")
        self.assertEqual(symbiote["Icon"]["AssetPath"], "ui/suits/symbiote.texture")

    def test_mission_gates_reported_but_not_changed_by_default(self):
        report = patcher.patch(self.doc)
        self.assertEqual(self.by_name("SymbioteSuit")["UnlockMission"],
                         "m_act2_symbiote")
        paths = [path for path, _ in report.mission_gates]
        self.assertTrue(any("UnlockMission" in p for p in paths), paths)

    def test_mission_gates_cleared_on_request(self):
        patcher.patch(self.doc, clear_mission_gates=True)
        self.assertEqual(self.by_name("SymbioteSuit")["UnlockMission"], "")

    def test_report_counts_and_renders(self):
        report = patcher.patch(self.doc)
        self.assertEqual(report.suits_seen, 3)
        self.assertGreater(report.changed, 0)
        self.assertEqual(len(report.changes), report.changed)
        text = report.render()
        self.assertIn("Suits found: 3", text)
        self.assertIn("unhide", text)

    def test_patch_is_idempotent(self):
        patcher.patch(self.doc)
        snapshot = copy.deepcopy(self.doc)
        second = patcher.patch(self.doc)
        self.assertEqual(self.doc, snapshot)
        self.assertEqual(second.changed, 0)

    def test_rejects_non_progression_config(self):
        with self.assertRaises(ValueError):
            patcher.patch({"TYPE": {}, "DATA": {"Something": 1}})

    def test_rejects_document_without_data(self):
        with self.assertRaises(ValueError):
            patcher.patch({"NotData": {}})

    def test_rejects_bad_scope(self):
        with self.assertRaises(ValueError):
            patcher.patch(self.doc, scope="everything")

    def test_inspect_lists_fields_without_mutating(self):
        snapshot = copy.deepcopy(self.doc)
        text = patcher.inspect(self.doc)
        self.assertEqual(self.doc, snapshot)
        self.assertIn("Suits: 3", text)
        self.assertIn("Hidden", text)
        self.assertIn("would be patched", text)
        self.assertIn("SymbioteSuit", text)


class TestRules(unittest.TestCase):
    def match(self, key):
        for rule in patcher.RULES:
            if rule.matches(key):
                return rule.name
        return None

    def test_gate_keys_match_expected_rules(self):
        cases = {
            "Hidden": "unhide", "IsHidden": "unhide",
            "Locked": "unlock_flag", "RequiresUnlock": "unlock_flag",
            "IsUnlocked": "unlocked_flag", "UnlockedByDefault": "unlocked_flag",
            "RequiredLevel": "zero_level", "UnlockLevel": "zero_level",
            "MinimumRank": "zero_level", "LevelRequirement": "zero_level",
            "TokenCost": "zero_cost", "Price": "zero_cost",
            "TechPartsCost": "zero_cost", "Tokens": "zero_cost",
        }
        for key, expected in cases.items():
            self.assertEqual(self.match(key), expected, key)

    def test_ordinary_keys_are_not_matched(self):
        for key in ("Name", "Item", "AssetPath", "Icon", "Suits",
                    "SwingSpeedMultiplier", "MaxHealth", "Styles"):
            self.assertIsNone(self.match(key), key)

    def test_mission_gate_pattern(self):
        for key in ("UnlockMission", "RequiredMission", "RequiredAct",
                    "StoryRequirement"):
            self.assertTrue(patcher.MISSION_GATE.fullmatch(key), key)
        for key in ("Name", "Item", "MissionRewards"):
            self.assertFalse(patcher.MISSION_GATE.fullmatch(key), key)


if __name__ == "__main__":
    unittest.main()


class TestReportRendering(unittest.TestCase):
    def setUp(self):
        self.report = patcher.patch(make_document())

    def test_limit_zero_lists_no_individual_changes(self):
        text = self.report.render(limit=0)
        self.assertIn("Changes:", text)
        self.assertNotIn("more", text.split("Story/mission")[0])
        self.assertNotIn("->", text)

    def test_limit_truncates_and_says_so(self):
        text = self.report.render(limit=2)
        self.assertEqual(text.count("->"), 2)
        self.assertIn("... and %d more" % (self.report.changed - 2), text)

    def test_no_limit_shows_everything(self):
        text = self.report.render()
        self.assertEqual(text.count("->"), self.report.changed)
        self.assertNotIn("... and", text)
