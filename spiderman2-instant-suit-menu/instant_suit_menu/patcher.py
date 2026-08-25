"""Patch MSM2's system_progression.config so the suit menu opens fully stocked.

The config is consumed as the JSON that Overstrike's ConfigConverter produces:

    {"TYPE": {...}, "DATA": {...}, "REFS": [...]}

Suit data lives at DATA.SuitList.Suits -- confirmed from Overstrike's
SuitsMenuInstaller_MSM2, which reads root["SuitList"]["Suits"] and toggles each
entry's "Hidden" field to control what the in-game menu shows.

Insomniac has never published the names of the *gate* fields (level minimums,
token costs, unlock flags), and they differ between game versions. So rather
than hardcoding a guess, the gate rules below match on key-name patterns, and
every single change is recorded in a PatchReport for review before the mod is
built. Run `build_mod.py inspect` first to see the real field names in your
copy of the game.
"""

import re

SUIT_LIST_PATH = ("SuitList", "Suits")


class Rule:
    """One key-name pattern and the value it forces."""

    def __init__(self, name, pattern, value, note):
        self.name = name
        self.pattern = re.compile(pattern, re.IGNORECASE)
        self.value = value
        self.note = note

    def matches(self, key):
        return bool(self.pattern.fullmatch(key))

    def apply_to(self, old):
        """Coerce the forced value to the type already in the file."""
        if isinstance(self.value, bool):
            return self.value if isinstance(old, bool) else old
        if isinstance(old, bool):
            return old
        if isinstance(old, float):
            return float(self.value)
        if isinstance(old, int):
            return int(self.value)
        return old


# Ordered most-specific first; the first matching rule wins.
RULES = [
    Rule("unhide", r"(is_?)?hidden", False,
         "show the suit in the menu"),
    Rule("unlock_flag", r"(is_?)?locked|requires?_?unlock|needs?_?unlock", False,
         "clear the locked flag"),
    Rule("unlocked_flag",
         r"(is_?)?unlocked|unlocked_?by_?default|available_?at_?start|starts_?unlocked|default_?unlocked",
         True, "mark as already unlocked"),
    Rule("zero_level",
         r"(required|unlock|min(imum)?)_?(level|rank|tier)|level_?requirement|(level|rank|tier)_?(required|requirement)",
         0, "drop the level requirement to zero"),
    Rule("zero_cost",
         r".*(cost|price)|(required_?)?tokens?|token_?(count|amount|cost)|currency_?(cost|amount)",
         0, "make it free"),
]

# Fields that look like they gate whether the suit menu is *available at all*,
# as opposed to what is in it. If such a flag exists anywhere in this config,
# it is the only realistic way to get the menu open before the game hands it to
# you -- so these are hunted across the whole file, not just the suit list.
MENU_GATE = re.compile(
    r"(suits?_?menu|menu_?suits?)_?(unlocked|available|enabled|locked|active)?|"
    r"(can|allow|enable)_?(change|swap|select|switch)_?suits?|"
    r"suits?_?(change|swap|select|switch)_?(allowed|enabled|unlocked|available)|"
    r"(front_?end|ui|hud)_?suits?_?(unlocked|available|enabled)|"
    r"suits?_?(unlocked|available|enabled)_?(at_?start|from_?start|by_?default)",
    re.IGNORECASE,
)

# Values a menu gate is forced to, by the shape of its name.
# "...Locked" means the flag is inverted -- but "...Unlocked" does not, so the
# lookbehind is load-bearing.
MENU_GATE_LOCKED_SENSE = re.compile(r".*(?<!un)locked$", re.IGNORECASE)

# Fields that look like story gates. Blanking a mission name is far more likely
# to break progression than zeroing a number, so these are reported by default
# and only changed when explicitly requested.
MISSION_GATE = re.compile(
    r"(required|unlock)_?(mission|quest|objective|story|beat|act|chapter)|"
    r"(mission|quest|story|beat|act|chapter)_?(required|requirement|gate)",
    re.IGNORECASE,
)


class Change:
    def __init__(self, path, key, old, new, rule, note):
        self.path = path
        self.key = key
        self.old = old
        self.new = new
        self.rule = rule
        self.note = note

    def __str__(self):
        return "%s: %r -> %r  [%s]" % (self.path, self.old, self.new, self.rule)


class PatchReport:
    def __init__(self):
        self.changes = []
        self.mission_gates = []
        self.menu_gates = []
        self.suits_seen = 0
        self.suit_names = []

    @property
    def changed(self):
        return len(self.changes)

    def by_rule(self):
        counts = {}
        for change in self.changes:
            counts[change.rule] = counts.get(change.rule, 0) + 1
        return counts

    def render(self, limit=None):
        lines = []
        if self.suits_seen:
            lines.append("Suits found: %d" % self.suits_seen)
        if not self.changes:
            lines.append("No changes -- no fields matched the unlock rules.")
        else:
            lines.append("Changes: %d" % len(self.changes))
            for rule, count in sorted(self.by_rule().items()):
                lines.append("  %-14s %d" % (rule, count))
            if limit is None or limit > 0:
                lines.append("")
                shown = self.changes if limit is None else self.changes[:limit]
                for change in shown:
                    lines.append("  " + str(change))
                if limit is not None and len(self.changes) > limit:
                    lines.append("  ... and %d more" % (len(self.changes) - limit))
        if self.menu_gates:
            lines.append("")
            applied = [g for g in self.menu_gates if g[2]]
            found = [g for g in self.menu_gates if not g[2]]
            if applied:
                lines.append("Suit-menu availability gates FLIPPED (%d):" % len(applied))
                for path, value, _ in applied:
                    lines.append("  %s (was %r)" % (path, value))
            if found:
                lines.append("Suit-menu availability gates found but not applied "
                             "(%d) -- use --scope menu:" % len(found))
                for path, value, _ in found[:20]:
                    lines.append("  %s = %r" % (path, value))
                if len(found) > 20:
                    lines.append("  ... and %d more" % (len(found) - 20))
        if self.mission_gates:
            lines.append("")
            lines.append("Story/mission gates left untouched (%d) -- pass "
                         "--clear-mission-gates to blank them:" % len(self.mission_gates))
            for path, value in self.mission_gates[:20]:
                lines.append("  %s = %r" % (path, value))
            if len(self.mission_gates) > 20:
                lines.append("  ... and %d more" % (len(self.mission_gates) - 20))
        return "\n".join(lines)


def _walk(node, path, report, clear_mission_gates):
    """Recursively force unlock-shaped fields, recording every edit."""
    if isinstance(node, dict):
        for key in list(node.keys()):
            value = node[key]
            child_path = "%s.%s" % (path, key) if path else key

            if isinstance(value, (dict, list)):
                _walk(value, child_path, report, clear_mission_gates)
                continue

            if MENU_GATE.fullmatch(key):
                continue  # handled by _scan_menu_gates over the whole config

            if MISSION_GATE.fullmatch(key):
                if clear_mission_gates and isinstance(value, str) and value:
                    node[key] = ""
                    report.changes.append(
                        Change(child_path, key, value, "", "clear_mission",
                               "remove the story gate"))
                elif value not in (None, "", 0, False):
                    report.mission_gates.append((child_path, value))
                continue

            for rule in RULES:
                if not rule.matches(key):
                    continue
                new = rule.apply_to(value)
                if new != value or type(new) is not type(value):
                    node[key] = new
                    report.changes.append(
                        Change(child_path, key, value, new, rule.name, rule.note))
                break

    elif isinstance(node, list):
        for index, value in enumerate(node):
            _walk(value, "%s[%d]" % (path, index), report, clear_mission_gates)


def _menu_gate_target(key, old):
    """What a menu gate should become. Names ending in 'locked' invert."""
    wants_true = not MENU_GATE_LOCKED_SENSE.fullmatch(key)
    if isinstance(old, bool):
        return wants_true
    if isinstance(old, int):
        return 1 if wants_true else 0
    return None


def _scan_menu_gates(node, path, report, apply_changes):
    """Find (and optionally flip) suit-menu availability flags anywhere."""
    if isinstance(node, dict):
        for key in list(node.keys()):
            value = node[key]
            child_path = "%s.%s" % (path, key) if path else key
            if isinstance(value, (dict, list)):
                _scan_menu_gates(value, child_path, report, apply_changes)
                continue
            if not MENU_GATE.fullmatch(key):
                continue
            target = _menu_gate_target(key, value)
            if apply_changes and target is not None and target != value:
                node[key] = target
                report.changes.append(
                    Change(child_path, key, value, target, "menu_gate",
                           "open the suit menu"))
                report.menu_gates.append((child_path, value, True))
            else:
                report.menu_gates.append((child_path, value, False))
    elif isinstance(node, list):
        for index, value in enumerate(node):
            _scan_menu_gates(value, "%s[%d]" % (path, index), report, apply_changes)


def search(document, pattern, match_values=False):
    """Find every key (or string value) matching a regex. Returns [(path, value)].

    This is the tool for hunting an undocumented gate: point it at a real
    config and grep the tree for whatever you suspect gates the menu.
    """
    regex = re.compile(pattern, re.IGNORECASE)
    hits = []

    def walk(node, path):
        if isinstance(node, dict):
            for key, value in node.items():
                child = "%s.%s" % (path, key) if path else key
                if regex.search(key):
                    hits.append((child, value if not isinstance(
                        value, (dict, list)) else "<%s>" % type(value).__name__))
                elif match_values and isinstance(value, str) and regex.search(value):
                    hits.append((child, value))
                if isinstance(value, (dict, list)):
                    walk(value, child)
        elif isinstance(node, list):
            for index, value in enumerate(node):
                walk(value, "%s[%d]" % (path, index))

    walk(document.get("DATA", document) if isinstance(document, dict) else document, "")
    return hits


def get_data(document):
    """Return the ContentSection dict from a ConfigConverter JSON document."""
    if not isinstance(document, dict):
        raise ValueError("config JSON root must be an object")
    if "DATA" not in document:
        raise ValueError(
            "no 'DATA' key -- this does not look like ConfigConverter output "
            "(expected {\"TYPE\": ..., \"DATA\": ...})")
    data = document["DATA"]
    if not isinstance(data, dict):
        raise ValueError("'DATA' must be an object")
    return data


def find_suits(data):
    """Return the DATA.SuitList.Suits list, or None if it is absent."""
    node = data
    for key in SUIT_LIST_PATH:
        if not isinstance(node, dict) or key not in node:
            return None
        node = node[key]
    return node if isinstance(node, list) else None


def patch(document, scope="suits", clear_mission_gates=False):
    """Patch the document in place. Returns a PatchReport.

    scope="suits" touches only DATA.SuitList (the suit menu itself).
    scope="menu" additionally flips any suit-menu availability flag found
    anywhere in the config -- the only config-level shot at opening the menu
    before the game normally hands it over.
    scope="all" walks the whole progression config -- unlocks gadgets, skills
    and anything else gate-shaped, at a correspondingly higher risk.
    """
    if scope not in ("suits", "menu", "all"):
        raise ValueError("scope must be 'suits', 'menu' or 'all'")

    data = get_data(document)
    report = PatchReport()

    suits = find_suits(data)
    if suits is None:
        raise ValueError(
            "could not find DATA.SuitList.Suits -- is this really "
            "configs/system/system_progression.config?")
    report.suits_seen = len(suits)
    report.suit_names = [s.get("Name") for s in suits if isinstance(s, dict)]

    if scope == "all":
        _walk(data, "", report, clear_mission_gates)
    else:
        _walk(data["SuitList"], "SuitList", report, clear_mission_gates)

    # Menu-availability flags are hunted across the whole config regardless of
    # scope -- if one exists it is the only lever that opens the menu early, so
    # it is always worth reporting even when we are not allowed to flip it.
    _scan_menu_gates(data, "", report, apply_changes=(scope in ("menu", "all")))

    return report


def inspect(document):
    """Summarize the suit list and every gate-shaped field, without changing it."""
    data = get_data(document)
    suits = find_suits(data)

    lines = []
    if suits is None:
        lines.append("DATA.SuitList.Suits not found. Top-level DATA keys:")
        for key in sorted(data.keys()):
            lines.append("  " + key)
        return "\n".join(lines)

    lines.append("Suits: %d" % len(suits))

    field_types = {}
    for suit in suits:
        if not isinstance(suit, dict):
            continue
        for key, value in suit.items():
            field_types.setdefault(key, set()).add(type(value).__name__)

    lines.append("")
    lines.append("Fields present on suit entries:")
    for key in sorted(field_types):
        marker = ""
        if any(rule.matches(key) for rule in RULES):
            rule = next(r for r in RULES if r.matches(key))
            marker = "   <- would be patched (%s)" % rule.name
        elif MISSION_GATE.fullmatch(key):
            marker = "   <- story gate (reported only)"
        lines.append("  %-28s %-18s%s"
                     % (key, "/".join(sorted(field_types[key])), marker))

    probe = PatchReport()
    _walk(_deepcopy(data["SuitList"]), "SuitList", probe, False)
    lines.append("")
    lines.append("Dry-run over DATA.SuitList: %d field(s) would change" % probe.changed)
    for rule, count in sorted(probe.by_rule().items()):
        lines.append("  %-14s %d" % (rule, count))

    menu_probe = PatchReport()
    _scan_menu_gates(data, "", menu_probe, apply_changes=False)
    lines.append("")
    if menu_probe.menu_gates:
        lines.append("Suit-menu availability flags found in this config (%d):"
                     % len(menu_probe.menu_gates))
        for path, value, _ in menu_probe.menu_gates[:20]:
            lines.append("  %s = %r" % (path, value))
        if len(menu_probe.menu_gates) > 20:
            lines.append("  ... and %d more" % (len(menu_probe.menu_gates) - 20))
        lines.append("`--scope menu` would flip these.")
    else:
        lines.append("No suit-menu availability flag found in this config.")
        lines.append("That means the menu is opened by mission/story logic, not")
        lines.append("by this file -- a config mod cannot make it appear earlier.")

    lines.append("")
    lines.append("First 15 suit names:")
    for name in [s.get("Name") for s in suits[:15] if isinstance(s, dict)]:
        lines.append("  " + str(name))
    return "\n".join(lines)


def _deepcopy(node):
    import copy
    return copy.deepcopy(node)
