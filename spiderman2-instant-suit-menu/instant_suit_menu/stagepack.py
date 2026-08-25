"""Build a .stage mod archive that Overstrike can install.

A .stage mod is a zip containing an info.json plus asset files laid out as
    <span>/<asset>
where <span> is 0-255 and <asset> is either a 16-hex-digit asset ID or an asset
path that gets CRC64-hashed into one. (See Overstrike's StageInstaller.cs /
StageModDetector.cs.)

format_version 2 is what we emit. Overstrike's v2 installer sniffs the asset's
magic: an "STG\\0" container gets unpacked into its header / texture-meta /
data parts, and anything else is stored raw with no header -- which is exactly
how SuitsMenuInstaller_MSM2 writes a rebuilt .config. The v1 path instead
assumes span-0 assets carry an inline header, which a ConfigConverter-produced
file does not, so v1 would need the asset listed in "headerless" to work.
"""

import json
import os
import zipfile

from .crc64 import asset_filename

GAME_MSM2 = "MSM2"
STAGE_FORMAT_VERSION = 2

# configs/system/system_progression.config -- holds SuitList.Suits.
SYSTEM_PROGRESSION_PATH = "configs/system/system_progression.config"
SYSTEM_PROGRESSION_SPAN = 0


def default_info(name="Instant Suit Menu", author="", version="1.0.0",
                 description=""):
    info = {
        "name": name,
        "game": GAME_MSM2,
        "format_version": STAGE_FORMAT_VERSION,
        "version": version,
    }
    if author:
        info["author"] = author
    if description:
        info["description"] = description
    return info


def asset_entry_name(span, path_or_id):
    """Return the in-zip path for an asset, hashing a path if needed."""
    if not (0 <= span <= 255):
        raise ValueError("span must be 0-255, got %r" % (span,))
    text = str(path_or_id)
    is_hex_id = len(text) == 16 and all(c in "0123456789abcdefABCDEF" for c in text)
    name = text.upper() if is_hex_id else asset_filename(text)
    return "%d/%s" % (span, name)


def build_stage(out_path, assets, info=None):
    """Write a .stage archive.

    assets: mapping of (span, path_or_id) -> bytes.
    """
    if not assets:
        raise ValueError("a .stage mod needs at least one asset file")
    info = dict(info or default_info())
    if info.get("game") != GAME_MSM2:
        raise ValueError("info['game'] must be %r for Spider-Man 2" % GAME_MSM2)

    parent = os.path.dirname(os.path.abspath(out_path))
    if parent:
        os.makedirs(parent, exist_ok=True)

    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("info.json", json.dumps(info, indent=2) + "\n")
        for (span, path_or_id), payload in sorted(assets.items()):
            if not isinstance(payload, (bytes, bytearray)):
                raise TypeError("asset payload must be bytes")
            zf.writestr(asset_entry_name(span, path_or_id), bytes(payload))
    return out_path


def build_suit_menu_stage(out_path, config_bytes, info=None):
    """Package a patched system_progression.config as an installable mod."""
    assets = {(SYSTEM_PROGRESSION_SPAN, SYSTEM_PROGRESSION_PATH): config_bytes}
    return build_stage(out_path, assets, info)


def describe(stage_path):
    """Read back a .stage and summarize it (used to verify our own output)."""
    with zipfile.ZipFile(stage_path) as zf:
        names = zf.namelist()
        info = json.loads(zf.read("info.json").decode("utf-8"))
        assets = [n for n in names if n != "info.json"]
        sizes = {n: zf.getinfo(n).file_size for n in assets}
    return {"info": info, "assets": sorted(assets), "sizes": sizes}
