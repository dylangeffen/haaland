"""Drive Overstrike's ConfigConverter for the .config <-> .json step.

Insomniac's .config container (DAT1 / "STG\\0") is an undocumented binary
format. Overstrike already ships a correct, battle-tested converter, so this
module shells out to it rather than reimplementing the serializer -- a
reimplementation could not be validated without the game files.

ConfigConverter usage:  converter.exe <input> [output]
It sniffs the input's magic and converts to whichever form the input is not.
"""

import os
import shutil
import subprocess

CONVERTER_NAMES = ("ConfigConverter.exe", "ConfigConverter", "converter.exe")
CONFIG_MAGICS = (b"STG\x00", b"1TAD")


def looks_like_config(path):
    """True if the file is a binary .config rather than JSON."""
    with open(path, "rb") as handle:
        magic = handle.read(4)
    return magic in CONFIG_MAGICS


def find_converter(explicit=None):
    """Locate ConfigConverter, or return None."""
    if explicit:
        if os.path.isfile(explicit):
            return explicit
        raise FileNotFoundError("converter not found at %r" % explicit)
    for name in CONVERTER_NAMES:
        found = shutil.which(name)
        if found:
            return found
    for name in CONVERTER_NAMES:
        local = os.path.join(os.getcwd(), name)
        if os.path.isfile(local):
            return local
    return None


def _run(converter, src, dst):
    command = [converter, src, dst]
    # ConfigConverter is a Windows .NET binary; run it through Wine elsewhere.
    if converter.lower().endswith(".exe") and os.name != "nt":
        wine = shutil.which("wine")
        if wine:
            command = [wine] + command
    result = subprocess.run(command, stdin=subprocess.DEVNULL,
                            capture_output=True, text=True)
    if result.returncode != 0 or not os.path.isfile(dst):
        raise RuntimeError(
            "ConfigConverter failed (exit %s)\nstdout: %s\nstderr: %s"
            % (result.returncode, result.stdout.strip(), result.stderr.strip()))
    return dst


def config_to_json(converter, config_path, json_path):
    return _run(converter, config_path, json_path)


def json_to_config(converter, json_path, config_path):
    return _run(converter, json_path, config_path)
