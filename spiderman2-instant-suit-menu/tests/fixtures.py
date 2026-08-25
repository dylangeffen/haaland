"""A synthetic system_progression.config document for tests.

Mirrors the structure confirmed from Overstrike's SuitsMenuInstaller_MSM2
(DATA.SuitList.Suits, with Name / Hidden / Icon.AssetPath / Item), plus
gate-shaped fields of the kinds the patcher's rules target.
"""


def make_document():
    return {
        "TYPE": {"Type": "SystemProgressionConfig"},
        "DATA": {
            "SuitList": {
                "Suits": [
                    {
                        "Name": "AdvancedSuit2",
                        "Hidden": False,
                        "Item": "items/suits/advanced2.item",
                        "Icon": {"AssetPath": "ui/suits/advanced2.texture"},
                        "RequiredLevel": 0,
                        "TokenCost": 0,
                    },
                    {
                        "Name": "SymbioteSuit",
                        "Hidden": True,
                        "Item": "items/suits/symbiote.item",
                        "Icon": {"AssetPath": "ui/suits/symbiote.texture"},
                        "RequiredLevel": 12,
                        "TokenCost": 40,
                        "TechPartsCost": 25.0,
                        "Locked": True,
                        "UnlockMission": "m_act2_symbiote",
                    },
                    {
                        "Name": "ClassicSuit",
                        "Hidden": True,
                        "Item": "items/suits/classic.item",
                        "Icon": {"AssetPath": "ui/suits/classic.texture"},
                        "MinimumRank": 5,
                        "Price": 15,
                        "IsUnlocked": False,
                        "Styles": [
                            {"Name": "Red", "Hidden": True, "UnlockLevel": 3},
                            {"Name": "Blue", "Hidden": True, "UnlockLevel": 7},
                        ],
                    },
                ]
            },
            "GadgetList": {
                "Gadgets": [
                    {"Name": "WebShooter", "Hidden": True, "RequiredLevel": 4,
                     "TokenCost": 10},
                ]
            },
            "FrontEndTuning": {
                "SuitsMenuUnlocked": False,
                "CanChangeSuit": False,
                "SuitMenuLocked": True,
            },
            "MiscTuning": {
                "SwingSpeedMultiplier": 1.0,
                "MaxHealth": 100,
            },
        },
        "REFS": ["configs/system/system_progression.config"],
    }
