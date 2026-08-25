"""Asset-ID hashing for Insomniac Games' archives.

Ported from Overstrike's DAT1/CRC64.cs and DAT1/Utils.cs (GPL). Asset paths are
normalized, hashed with CRC-64/XZ seeded by the polynomial itself, then shifted
right by 2 with the top bit forced on -- the game stores IDs in that form.

Verified against a real pair taken from Overstrike's MSM2 suits-menu installer:
    configs/system/system_progression.config -> 0x9C9C72A303FCFA30
"""

MASK = 0xFFFFFFFFFFFFFFFF
POLY = 0xC96C5795D7870F42  # CRC-64/XZ, reflected; also used as the seed


def _make_table():
    table = []
    for i in range(256):
        crc = i
        for _ in range(8):
            crc = (crc >> 1) ^ POLY if crc & 1 else crc >> 1
        table.append(crc & MASK)
    return tuple(table)


_TABLE = _make_table()


def normalize(path):
    """Lowercase, backslashes to forward, collapse runs of slashes, strip edges."""
    text = path.lower().replace("\\", "/")
    out = []
    slash = False
    for char in text:
        if char == "/":
            if slash:
                continue
            slash = True
        else:
            slash = False
        out.append(char)
    return "".join(out).strip("/")


def hash_path(path, normalize_path=True):
    """Return the 64-bit asset ID for an asset path."""
    data = normalize(path) if normalize_path else path
    crc = POLY
    for byte in data.encode("utf-8"):
        crc = MASK & ((crc >> 8) ^ _TABLE[0xFF & (crc ^ byte)])
    return (crc >> 2) | 0x8000000000000000


def asset_filename(path):
    """Return the 16-hex-digit name a .stage archive uses for an asset path."""
    return "%016X" % hash_path(path)
