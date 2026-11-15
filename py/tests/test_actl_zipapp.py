"""The distributed CLI must build identically in developer and CI timezones."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

from actl import __version__


def test_zipapp_is_executable_and_identical_across_timezones(tmp_path):
    builder = Path(__file__).resolve().parents[1] / "scripts/build_actl_zipapp.py"
    archives = []
    for timezone in ("UTC", "America/Los_Angeles", "Asia/Tokyo"):
        output = tmp_path / timezone.replace("/", "-")
        subprocess.run(
            [sys.executable, str(builder), str(output)],
            env={**os.environ, "TZ": timezone},
            check=True, capture_output=True, text=True,
        )
        artifact = output / f"actl-{__version__}.pyz"
        archives.append(artifact.read_bytes())
        with zipfile.ZipFile(artifact) as archive:
            assert all(info.date_time == (1980, 1, 1, 0, 0, 0) for info in archive.infolist())
        result = subprocess.run(
            [sys.executable, str(artifact), "--version"],
            check=True, capture_output=True, text=True,
        )
        assert result.stdout.strip() == f"actl {__version__}"
    assert archives[0] == archives[1] == archives[2]


def test_zipapp_ignores_checkout_permissions_and_runner_umask(tmp_path):
    repo_py = Path(__file__).resolve().parents[1]
    checkout = tmp_path / "checkout"
    (checkout / "scripts").mkdir(parents=True)
    shutil.copy2(repo_py / "scripts/build_actl_zipapp.py", checkout / "scripts/build_actl_zipapp.py")
    source = checkout / "actl/src/actl"
    shutil.copytree(repo_py / "actl/src/actl", source, ignore=shutil.ignore_patterns("__pycache__"))
    archives = []
    for umask, file_mode, directory_mode in [(0o022, 0o644, 0o755), (0o002, 0o664, 0o775)]:
        for path in [source, *source.rglob("*")]:
            path.chmod(directory_mode if path.is_dir() else file_mode)
        output = tmp_path / str(umask)
        subprocess.run([
            sys.executable, "-c",
            "import os,runpy,sys; os.umask(int(sys.argv[1])); sys.argv=sys.argv[2:]; runpy.run_path(sys.argv[0],run_name='__main__')",
            str(umask), str(checkout / "scripts/build_actl_zipapp.py"), str(output),
        ], check=True, capture_output=True, text=True)
        artifact = output / f"actl-{__version__}.pyz"
        archives.append(artifact.read_bytes())
    assert archives[0] == archives[1]
