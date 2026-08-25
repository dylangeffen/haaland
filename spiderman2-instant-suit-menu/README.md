# Instant Suit Menu — Marvel's Spider-Man 2 (PC)

Builds an Overstrike-installable `.stage` mod that makes the suit menu show
**every suit, unlocked and free**, from the first moment the game lets you open
it.

## What this actually does (and what it can't)

Suit data lives in the game's `configs/system/system_progression.config`. That
file is a list of suits with visibility flags, level requirements and token
costs. This mod rewrites those: every suit is un-hidden, every level gate drops
to zero, every cost drops to zero.

### Can it open the menu *instantly*, during the prologue?

Maybe — and the tool will tell you rather than guess.

Whether the suit menu is available at all appears to be driven by story
progression: during the Sandman prologue the menu simply isn't up yet. Every
published mod in this space stops at "after the Act 1 Sandman mission", which
is a strong hint the gate is mission logic, not config.

**But that's an inference, not a fact I could verify without the game.** So the
tool hunts for it directly. `inspect` scans the whole config for a suit-menu
*availability* flag — something like `SuitsMenuUnlocked` or `CanChangeSuit` —
and tells you one of two things:

- **A flag exists** → `--scope menu` flips it, and you likely get the menu
  immediately. That would be the real "instantly".
- **No flag exists** → the menu is opened by mission/story logic, and no config
  mod can move it. Getting it earlier would need a native `.script` DLL hooking
  game code, which is a different kind of mod entirely.

If it's the second case, the honest description of what you get is:

> The moment the game first hands you the suit menu, everything is already in
> it and nothing costs anything.

I'd rather the tool answer that question against your actual files than have me
promise "instant" and ship something that quietly under-delivers.

### Hunting the gate yourself

`search` greps the config tree by regex, which is how you go looking for a gate
the built-in patterns miss:

```
python build_mod.py search system_progression.config "menu|unlock|prologue" --converter …
python build_mod.py search system_progression.config "sandman" --values --converter …
```

Send me what it prints and I can extend the rules to match.

## Why you have to build it rather than just download it

The mod's payload is a *modified copy of a game file*. I can't ship a prebuilt
`.stage` because I'd have to ship Insomniac's config inside it, and it differs
between game versions anyway — a config from the wrong patch is exactly how you
get a crash on boot. So the build runs against your install.

## What you need

- **Marvel's Spider-Man 2** (PC)
- **[Overstrike](https://github.com/Tkachov/Overstrike)** — the mod manager you
  already use
- **Modding Tool** (ships in the same repo/download as Overstrike) — to pull
  the config out of the game archives once
- **ConfigConverter** (also from the Overstrike project) — converts
  `.config` ↔ `.json`
- **Python 3.8+**

## Build it

**1. Extract the config.** In Modding Tool, open your Spider-Man 2 install and
extract:

```
configs/system/system_progression.config
```

(Its asset ID is `9C9C72A303FCFA30` in span `0`, if you'd rather search by ID.)

**2. Look before you leap.** Insomniac has never documented the field names in
this config, and they shift between versions — so start by asking your own copy
what's in it:

```
python build_mod.py inspect system_progression.config --converter path\to\ConfigConverter.exe
```

That prints the suits it found, every field on a suit entry, and which fields
the patcher would change. If something looks wrong, that's the moment to catch
it.

**3. Dry run, then build.**

```
python build_mod.py build system_progression.config --dry-run --converter path\to\ConfigConverter.exe
python build_mod.py build system_progression.config -o InstantSuitMenu.stage --converter path\to\ConfigConverter.exe
```

The dry run lists every individual change (`SuitList.Suits[1].Hidden: True ->
False`, and so on). Nothing is written until you drop `--dry-run`.

**4. Install.** Put `InstantSuitMenu.stage` in Overstrike's `Mods` folder,
refresh, tick it, hit **Install**.

## Options

| Flag | What it does |
| --- | --- |
| `--scope suits` | *(default)* only touches the suit list |
| `--scope menu` | also flips any suit-menu *availability* flag found anywhere — the shot at "instantly" |
| `--scope all` | also unlocks gadgets, skills and anything else gate-shaped |
| `--clear-mission-gates` | blanks story-mission requirements too — riskier, off by default |
| `--dry-run` | report changes, write nothing |
| `--json-out PATH` | keep the patched JSON so you can inspect or hand-edit it |
| `--name` / `--author` / `--mod-version` | metadata written into `info.json` |

Story/mission gates are **reported but not changed** unless you ask. Zeroing a
number is cheap to undo; blanking the mission a suit is tied to is a much better
way to desync your save, so that one is opt-in.

There's also a `pack` subcommand if you patched a `.config` by hand and just
want it wrapped into a `.stage`:

```
python build_mod.py pack system_progression.config -o InstantSuitMenu.stage
```

## If the patcher doesn't match your version

Run `inspect`. If the gate fields in your config have names the rules don't
cover, add them to `RULES` in `instant_suit_menu/patcher.py` — each rule is
just a name pattern plus the value to force. The tool refuses to build a mod
that would change nothing, so you'll get told rather than handed an inert
`.stage`.

## Safety

- Overstrike installs are reversible: untick the mod and reinstall to revert.
- Suits you *craft* while the mod is on stay crafted in your save afterwards.
  That's a property of how the game persists unlocks, not something this mod
  controls — worth knowing before you unlock everything on a save you care about.
- Back up your saves. Standard advice, still true.

## How this was put together

The pieces that could be verified without the game, were:

- **Asset ID** — `configs/system/system_progression.config` →
  `0x9C9C72A303FCFA30`, taken from Overstrike's `SuitsMenuInstaller_MSM2.cs`,
  which is also where `SuitList.Suits` and the `Hidden` field come from.
- **CRC64** — ported from Overstrike's `DAT1/CRC64.cs` and checked against that
  known path/ID pair (`tests/test_crc64.py`).
- **`.stage` layout** — `info.json` plus `<span>/<16-hex-asset-id>`, read off
  `StageInstaller.cs` and `StageModDetector.cs`. `format_version` 2 is used
  because Overstrike's v2 installer stores a non-`STG` asset raw with no header,
  which is exactly how `SuitsMenuInstaller_MSM2` writes a rebuilt config; the v1
  path assumes span-0 assets carry an inline header and would need the asset
  listed under `headerless`.
- **`.config` ↔ `.json`** — delegated to Overstrike's ConfigConverter rather
  than reimplemented, because a binary serializer written blind couldn't be
  validated against a real file.

The unverified part is the **names of the unlock-gate fields**, which aren't
public. That's why the patcher matches on patterns and reports everything it
touches instead of hardcoding a guess — and why `inspect` exists.

## Tests

```
python -m unittest discover -s . -p 'test_*.py'
```

79 tests. They cover the CRC64 against its real vector, the patch rules, the
`.stage` layout, and the full `.config → json → patch → json → .stage` pipeline
driven through a stand-in converter.
