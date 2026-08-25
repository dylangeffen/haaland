#!/usr/bin/env python3
"""Build an Overstrike .stage mod that opens up Marvel's Spider-Man 2's suit menu.

The mod's payload is a patched copy of the game's own
configs/system/system_progression.config, so it has to be built against your
install -- that file is game data and cannot ship with this tool.

    python build_mod.py inspect system_progression.config
    python build_mod.py build   system_progression.config -o InstantSuitMenu.stage

Run `inspect` first: it prints the real field names in your version of the
game and shows exactly what `build` would change.
"""

import argparse
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from instant_suit_menu import configconv, patcher, stagepack

DEFAULT_OUTPUT = "InstantSuitMenu.stage"


def _load_json_document(path, converter_hint, keep_json=None):
    """Return (document, was_binary_config). Converts a .config if needed."""
    if not os.path.isfile(path):
        raise SystemExit("input not found: %s" % path)

    if not configconv.looks_like_config(path):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle), False

    converter = configconv.find_converter(converter_hint)
    if not converter:
        raise SystemExit(
            "%s is a binary .config and no ConfigConverter was found.\n"
            "Pass --converter /path/to/ConfigConverter.exe, or convert it\n"
            "yourself and pass the .json instead." % path)

    target = keep_json or os.path.join(tempfile.mkdtemp(), "progression.json")
    configconv.config_to_json(converter, path, target)
    with open(target, "r", encoding="utf-8") as handle:
        return json.load(handle), True


def cmd_inspect(args):
    document, _ = _load_json_document(args.input, args.converter, args.json_out)
    print(patcher.inspect(document))
    return 0


def cmd_build(args):
    document, _ = _load_json_document(args.input, args.converter)

    report = patcher.patch(document, scope=args.scope,
                           clear_mission_gates=args.clear_mission_gates)
    print(report.render(limit=args.show))
    print()

    if not report.changed:
        print("Nothing to change -- refusing to build an empty mod.")
        print("Run `inspect` to see the field names this config actually uses,")
        print("then extend RULES in instant_suit_menu/patcher.py to match.")
        return 1

    if args.dry_run:
        print("Dry run -- no files written. Re-run without --dry-run to build.")
        return 0

    workdir = tempfile.mkdtemp(prefix="instant-suit-menu-")
    patched_json = args.json_out or os.path.join(workdir, "progression.patched.json")
    with open(patched_json, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent="\t")
    if args.json_out:
        print("Patched JSON: %s" % patched_json)

    converter = configconv.find_converter(args.converter)
    if not converter:
        raise SystemExit(
            "Patched the config, but no ConfigConverter was found to turn it\n"
            "back into binary. Pass --converter /path/to/ConfigConverter.exe.\n"
            "(The patched JSON is at %s)" % patched_json)

    patched_config = os.path.join(workdir, "system_progression.config")
    configconv.json_to_config(converter, patched_json, patched_config)
    with open(patched_config, "rb") as handle:
        config_bytes = handle.read()

    info = stagepack.default_info(
        name=args.name, author=args.author, version=args.mod_version,
        description="Every suit visible and free in the suit menu the moment "
                    "the game lets you open it.")
    stagepack.build_suit_menu_stage(args.output, config_bytes, info)

    summary = stagepack.describe(args.output)
    print("Built %s" % args.output)
    print("  game           %s (format_version %s)"
          % (summary["info"]["game"], summary["info"]["format_version"]))
    for asset in summary["assets"]:
        print("  asset          %s (%d bytes)" % (asset, summary["sizes"][asset]))
    print()
    print("Drop it in Overstrike's Mods folder, tick it, and hit Install.")
    return 0


def cmd_pack(args):
    """Package an already-patched .config, skipping the JSON round trip."""
    if not os.path.isfile(args.input):
        raise SystemExit("input not found: %s" % args.input)
    with open(args.input, "rb") as handle:
        config_bytes = handle.read()
    info = stagepack.default_info(name=args.name, author=args.author,
                                  version=args.mod_version)
    stagepack.build_suit_menu_stage(args.output, config_bytes, info)
    summary = stagepack.describe(args.output)
    print("Built %s" % args.output)
    for asset in summary["assets"]:
        print("  asset  %s (%d bytes)" % (asset, summary["sizes"][asset]))
    return 0


def cmd_search(args):
    document, _ = _load_json_document(args.input, args.converter)
    hits = patcher.search(document, args.pattern, match_values=args.values)
    if not hits:
        print("No key%s matching %r."
              % (" or value" if args.values else "", args.pattern))
        return 1
    print("%d match%s for %r:"
          % (len(hits), "" if len(hits) == 1 else "es", args.pattern))
    for path, value in hits[:args.limit]:
        print("  %s = %r" % (path, value))
    if len(hits) > args.limit:
        print("  ... and %d more" % (len(hits) - args.limit))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    def add_common(p):
        p.add_argument("input", help="system_progression.config, or its .json")
        p.add_argument("--converter", metavar="PATH",
                       help="path to Overstrike's ConfigConverter.exe")

    p_inspect = sub.add_parser("inspect", help="show the config's real fields")
    add_common(p_inspect)
    p_inspect.add_argument("--json-out", metavar="PATH",
                           help="also save the converted JSON here")
    p_inspect.set_defaults(func=cmd_inspect)

    p_build = sub.add_parser("build", help="patch and package the mod")
    add_common(p_build)
    p_build.add_argument("-o", "--output", default=DEFAULT_OUTPUT,
                         help="output .stage path (default: %s)" % DEFAULT_OUTPUT)
    p_build.add_argument("--scope", choices=("suits", "menu", "all"),
                         default="suits",
                         help="'suits' patches only the suit menu (default); "
                              "'menu' also flips any suit-menu availability "
                              "flag found anywhere; 'all' unlocks "
                              "gadgets/skills too")
    p_build.add_argument("--clear-mission-gates", action="store_true",
                         help="also blank story-mission requirements (risky)")
    p_build.add_argument("--dry-run", action="store_true",
                         help="report changes without writing anything")
    p_build.add_argument("--show", type=int, default=40,
                         help="how many individual changes to print")
    p_build.add_argument("--json-out", metavar="PATH",
                         help="save the patched JSON here")
    p_build.add_argument("--name", default="Instant Suit Menu")
    p_build.add_argument("--author", default="")
    p_build.add_argument("--mod-version", default="1.0.0")
    p_build.set_defaults(func=cmd_build)

    p_pack = sub.add_parser("pack", help="package an already-patched .config")
    p_pack.add_argument("input", help="patched system_progression.config")
    p_pack.add_argument("-o", "--output", default=DEFAULT_OUTPUT)
    p_pack.add_argument("--name", default="Instant Suit Menu")
    p_pack.add_argument("--author", default="")
    p_pack.add_argument("--mod-version", default="1.0.0")
    p_pack.set_defaults(func=cmd_pack)

    p_search = sub.add_parser(
        "search", help="grep the config tree for keys (or values) by regex")
    add_common(p_search)
    p_search.add_argument("pattern", help="regex matched against key names")
    p_search.add_argument("--values", action="store_true",
                          help="also match against string values")
    p_search.add_argument("--limit", type=int, default=200)
    p_search.set_defaults(func=cmd_search)

    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except (ValueError, RuntimeError, FileNotFoundError) as exc:
        raise SystemExit("error: %s" % exc)


if __name__ == "__main__":
    sys.exit(main())
