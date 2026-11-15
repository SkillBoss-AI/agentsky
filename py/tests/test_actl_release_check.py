"""The actl release check refuses changes deploy-web could not publish."""

import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

REPO = Path(__file__).parents[2]
CHECK = ".github/scripts/check_actl_release.py"
BUILDER = "py/scripts/build_actl_zipapp.py"
PACKAGE = Path("py/actl/src/actl")


@pytest.fixture
def actl_repo(tmp_path):
    env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_AUTHOR_NAME": "Release test",
           "GIT_AUTHOR_EMAIL": "release@example.test", "GIT_COMMITTER_NAME": "Release test",
           "GIT_COMMITTER_EMAIL": "release@example.test"}
    repo = tmp_path / "repo"
    for path in (CHECK, BUILDER):
        (repo / path).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(REPO / path, repo / path)
    (repo / PACKAGE).mkdir(parents=True)
    (repo / PACKAGE / "__init__.py").write_text('__version__ = "1.0.0"\n')
    (repo / PACKAGE / "cli.py").write_text("def entry():\n    print('actl')\n")
    bucket = tmp_path / "bucket"
    bucket.mkdir()

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=repo, env=env, text=True).strip()

    git("init", "--quiet")
    git("add", ".")
    git("commit", "--quiet", "-m", "base")
    return repo, bucket, git


def check(actl_repo, base="HEAD"):
    repo, bucket, _ = actl_repo
    return subprocess.run([sys.executable, CHECK, base], cwd=repo, capture_output=True, text=True,
                          env={**os.environ, "ACTL_ARTIFACT_BASE_URL": bucket.as_uri()})


def publish(actl_repo):
    repo, bucket, _ = actl_repo
    subprocess.run([sys.executable, "-S", "-B", BUILDER, str(bucket)], cwd=repo, check=True, capture_output=True)


def change(actl_repo, version=None):
    repo, _, git = actl_repo
    (repo / PACKAGE / "cli.py").write_text("def entry():\n    print('actl changed')\n")
    if version:
        (repo / PACKAGE / "__init__.py").write_text(f'__version__ = "{version}"\n')
    git("commit", "--quiet", "-am", "change actl")


def test_unchanged_published_actl_passes(actl_repo):
    publish(actl_repo)
    result = check(actl_repo)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "matches its published artifact" in result.stdout


def test_changed_actl_without_a_version_bump_fails(actl_repo):
    # The 2026-10-25 deploy-web failure: py/actl changed under a published version.
    change(actl_repo)
    result = check(actl_repo, "HEAD~1")
    assert result.returncode == 1
    assert "__version__ is still 1.0.0" in result.stdout


def test_changed_builder_without_a_version_bump_fails(actl_repo):
    repo, _, git = actl_repo
    with (repo / BUILDER).open("a") as builder:
        builder.write("\n")
    git("commit", "--quiet", "-am", "change builder")
    assert check(actl_repo, "HEAD~1").returncode == 1


def test_changed_actl_with_an_unpublished_version_passes(actl_repo):
    publish(actl_repo)
    change(actl_repo, "1.0.1")
    result = check(actl_repo, "HEAD~1")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "not published yet" in result.stdout


def test_a_version_already_published_with_other_contents_fails(actl_repo):
    repo, _, git = actl_repo
    (repo / PACKAGE / "__init__.py").write_text('__version__ = "1.0.1"\n')
    git("commit", "--quiet", "-am", "first change takes 1.0.1")
    publish(actl_repo)
    change(actl_repo)
    result = check(actl_repo)
    assert result.returncode == 1
    assert "already published with different contents" in result.stdout
