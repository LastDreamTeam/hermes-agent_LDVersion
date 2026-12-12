"""Branch selection for LDVersion source installs, with local Git checkouts only."""
import subprocess
from types import SimpleNamespace

import pytest

from hermes_cli import main, source_check, update_cmd_check
from hermes_cli.source_releases import resolve_source_target


def _checkout(root, origin, branch):
    def git(*args):
        return subprocess.check_output(
            ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
             "-c", "commit.gpgsign=false", *args], cwd=root, text=True).strip()

    git("init", "-b", branch)
    git("commit", "--allow-empty", "-m", "base")
    git("remote", "add", "origin", origin)
    return git("rev-parse", "HEAD")


def test_ld_check_and_apply_follow_the_same_branch(tmp_path, monkeypatch):
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    monkeypatch.setattr(main, "PROJECT_ROOT", tmp_path)
    head = _checkout(tmp_path, "https://github.com/LastDreamTeam/hermes-agent_LDVersion.git", "main_ld")
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    monkeypatch.setattr(source_check, "_branch_tip", lambda *_: (head, False, None))
    status = source_check.check_for_updates(install_root=tmp_path, home=home)
    assert status["branch"] == "main_ld"
    assert update_cmd_check.channel_compare_branch("main", ["git"], tmp_path) == status["branch"]

    def apply_target(explicit=None):
        request = {"home": str(home), "branch": explicit or "main"}
        target, *_ = update_cmd_check.select_apply_target(
            SimpleNamespace(branch=explicit), request["branch"], request, git_cmd=["git"], stop=pytest.fail)
        return target, request["branch"]

    assert apply_target() == ("origin/main_ld", "main_ld")
    assert apply_target("main") == ("origin/main", "main")


@pytest.mark.parametrize("origin, branch, expected", [
    ("git@github.com:LastDreamTeam/hermes-agent_LDVersion.git", "main_ld", "main_ld"),
    ("https://github.com/LastDreamTeam/hermes-agent_LDVersion.git", "main", "main"),
    ("https://github.com/LastDreamTeam/hermes-agent_LDVersion.git", "feature", "main"),
    ("https://github.com/NousResearch/hermes-agent.git", "main_ld", "main"),
    ("https://github.com/fixture/hermes-agent_LDVersion.git", "main_ld", "main"),
])
def test_main_channel_is_scoped_to_the_ld_checkout(tmp_path, origin, branch, expected):
    _checkout(tmp_path, origin, branch)
    assert resolve_source_target("main", ["git"], tmp_path).branch == expected
