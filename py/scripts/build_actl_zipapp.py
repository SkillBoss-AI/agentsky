"""Build the self-contained actl zipapp artifact (RFC-0019 §9 OTA).

Usage: uv run python scripts/build_actl_zipapp.py [out_dir]
Prints the artifact path, version, and sha256 — the manifest inputs.
"""

from __future__ import annotations

import hashlib
import pathlib
import shutil
import stat
import sys
import tempfile
import zipfile


def main() -> int:
    repo_py = pathlib.Path(__file__).resolve().parent.parent
    src = repo_py / "actl" / "src" / "actl"
    sys.path.insert(0, str(repo_py / "actl" / "src"))
    from actl import __version__

    out_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else repo_py / "dist"
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"actl-{__version__}.pyz"

    with tempfile.TemporaryDirectory() as tmp:
        staging = pathlib.Path(tmp) / "app"
        shutil.copytree(src, staging / "actl", ignore=shutil.ignore_patterns("__pycache__"))
        (staging / "__main__.py").write_text("from actl.cli import entry\nentry()\n")
        # ZIP stores local calendar dates, not Unix timestamps. The Unix epoch
        # for 1980 UTC is still 1979 in California, below ZIP's supported range.
        # Assign the DOS date directly and preserve the existing UTC byte format.
        with out.open("wb") as target:
            target.write(b"#!/usr/bin/env python3\n")
            with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                for path in sorted(staging.rglob("*")):
                    directory = path.is_dir()
                    name = path.relative_to(staging).as_posix() + ("/" if directory else "")
                    info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    mode = (stat.S_IFDIR | 0o755) if directory else (stat.S_IFREG | 0o644)
                    info.external_attr = (mode << 16) | (0x10 if directory else 0)
                    if path.is_file():
                        info.compress_type = zipfile.ZIP_DEFLATED
                    archive.writestr(info, path.read_bytes() if path.is_file() else b"")
        out.chmod(out.stat().st_mode | stat.S_IEXEC)

    digest = hashlib.sha256(out.read_bytes()).hexdigest()
    print(f"artifact={out}")
    print(f"version={__version__}")
    print(f"sha256={digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
