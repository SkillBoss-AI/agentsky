"""Fail when actl's release artifact would change without a new version.

usage: check_actl_release.py <base-commit>

deploy-web publishes ``actl-<__version__>.pyz`` once (no-clobber) and refuses
to release when a fresh build differs from that published object. Two checks
keep a merge from reaching that refusal:

1. When the artifact's sources (py/actl/src/actl and the zipapp builder)
   changed since <base-commit>, ``actl.__version__`` must change too.
2. When ``actl-<__version__>.pyz`` is already published, the package built
   from this checkout must carry the same files. This also catches two
   changes that each raised the version to the same number.

ACTL_ARTIFACT_BASE_URL overrides the published bucket.
"""

from __future__ import annotations

import io
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ("py/actl/src/actl", "py/scripts/build_actl_zipapp.py")
VERSION_FILE = "py/actl/src/actl/__init__.py"
DEFAULT_BASE_URL = "https://storage.googleapis.com/ast-actl-artifacts"


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def version(text: str) -> str:
    match = re.search(r'^__version__ = "([^"]+)"$', text, re.MULTILINE)
    if not match:
        raise SystemExit(f"::error::{VERSION_FILE} declares no __version__")
    return match.group(1)


def members(archive: bytes) -> dict[str, bytes]:
    payload = archive[archive.index(b"PK\x03\x04"):]
    with zipfile.ZipFile(io.BytesIO(payload)) as package:
        return {name: package.read(name) for name in package.namelist()}


def published(url: str) -> bytes | None:
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise
    except urllib.error.URLError as error:
        if isinstance(error.reason, FileNotFoundError):
            return None
        raise


def main(base: str) -> int:
    current = version((ROOT / VERSION_FILE).read_text())
    changed = subprocess.run(["git", "diff", "--quiet", base, "--", *SOURCES], cwd=ROOT).returncode != 0
    if changed and version(git("show", f"{base}:{VERSION_FILE}")) == current:
        print(f"::error file={VERSION_FILE}::actl changed since {base[:10]} but __version__ is still {current}. "
              f"deploy-web publishes actl-<version>.pyz once and refuses a different build under a published "
              f"version, so raise __version__ in this change.")
        return 1

    with tempfile.TemporaryDirectory() as out:
        subprocess.run([sys.executable, "-S", "-B", str(ROOT / "py/scripts/build_actl_zipapp.py"), out], check=True,
                       capture_output=True)
        built = (Path(out) / f"actl-{current}.pyz").read_bytes()
    url = f"{os.environ.get('ACTL_ARTIFACT_BASE_URL', DEFAULT_BASE_URL)}/actl-{current}.pyz"
    remote = published(url)
    if remote is None:
        print(f"actl {current} is not published yet; it ships with the next release.")
        return 0
    if members(remote) != members(built):
        print(f"::error file={VERSION_FILE}::actl {current} is already published with different contents "
              f"({url}). Raise __version__ so the next release publishes a new artifact.")
        return 1
    print(f"actl {current} matches its published artifact.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    raise SystemExit(main(sys.argv[1]))
