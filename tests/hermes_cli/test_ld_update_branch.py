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


def test_ld_archive_has_a_single_source_even_when_git_is_unavailable(tmp_path, monkeypatch):
    import json
    from hermes_cli import update_cmd, update_cmd_zip
    from hermes_cli.source_releases import LD_BRANCH, LD_REPOSITORY

    marker = tmp_path / "maintenance" / "ld-channel.json"
    marker.parent.mkdir()
    marker.write_text(json.dumps({"repository": LD_REPOSITORY, "branch": LD_BRANCH}))
    monkeypatch.setattr(main, "PROJECT_ROOT", tmp_path)
    for channel in ("main", "stable"):
        target = resolve_source_target(channel, None, tmp_path)
        assert (target.repository, target.branch) == (LD_REPOSITORY, LD_BRANCH)
    with pytest.raises(ValueError, match="main_ld"):
        resolve_source_target("canary", None, tmp_path)
    downloads = []
    monkeypatch.setattr(update_cmd_zip, "_abort_zip_update_if_dirty_tree", lambda: None)
    monkeypatch.setattr(update_cmd_zip, "_download_and_swap_zip", lambda *args: downloads.append(args))
    monkeypatch.setattr(update_cmd, "_complete_source_update", lambda request: None)
    for branch in (None, LD_BRANCH):
        update_cmd_zip._update_via_zip(SimpleNamespace(branch=branch), completion_request={"branch": LD_BRANCH})
    assert downloads == [(LD_BRANCH, f"https://github.com/{LD_REPOSITORY}/archive/refs/heads/main_ld.zip", None)] * 2
    marker.write_text('{"repository": "arbitrary/repo", "branch": "main"}')
    with pytest.raises(ValueError, match="identity"):
        resolve_source_target("main", None, tmp_path)


def test_embedded_ld_revision_checks_only_its_own_branch(tmp_path, monkeypatch):
    import json
    from hermes_cli.source_releases import LD_BRANCH, LD_REPOSITORY

    marker = tmp_path / "maintenance" / "ld-channel.json"
    marker.parent.mkdir()
    marker.write_text(json.dumps({"repository": LD_REPOSITORY, "branch": LD_BRANCH}))
    home = tmp_path / "home"
    home.mkdir()
    head = "d" * 40
    monkeypatch.setenv("HERMES_REVISION", head)
    monkeypatch.setattr("hermes_cli.config.get_project_root", lambda: tmp_path)
    monkeypatch.setattr("hermes_cli.config.detect_install_method", lambda root: "nix")
    probes = []

    def probe(repo, branch, root, git, remote):
        probes.append((repo, branch, remote))
        return (head, False, None) if len(probes) == 1 else (None, True, None)

    monkeypatch.setattr(source_check, "_branch_tip", probe)
    status = source_check.check_for_updates(home=home, force=True)
    assert status["branch"] == LD_BRANCH and status["behind"] == 0
    missing = source_check.check_for_updates(home=home, channel="stable", force=True)
    assert missing["error"] == "fetch-failed" and missing["branch"] == LD_BRANCH
    assert probes == [(LD_REPOSITORY, LD_BRANCH, f"https://github.com/{LD_REPOSITORY}.git")] * 2


@pytest.mark.parametrize("origin, marker, ld", [
    ("git@github.com:LastDreamTeam/hermes-agent_LDVersion.git", False, True),
    (None, True, True),
    ("https://github.com/NousResearch/hermes-agent.git", True, False),
    (None, False, False),
])
def test_recovery_commands_keep_install_identity(tmp_path, monkeypatch, origin, marker, ld):
    import json
    from hermes_cli import update_cmd_git, update_cmd_maint
    from hermes_cli.source_releases import LD_BRANCH, LD_REPOSITORY, OFFICIAL_REPOSITORY, reinstall_command

    if origin:
        _checkout(tmp_path, origin, LD_BRANCH)
    if marker:
        path = tmp_path / "maintenance" / "ld-channel.json"
        path.parent.mkdir()
        path.write_text(json.dumps({"repository": LD_REPOSITORY, "branch": LD_BRANCH}))
    monkeypatch.setattr(main, "PROJECT_ROOT", tmp_path)
    repo = LD_REPOSITORY if ld else OFFICIAL_REPOSITORY
    base = f"raw.githubusercontent.com/{LD_REPOSITORY}/{LD_BRANCH}/scripts" if ld else "hermes-agent.nousresearch.com"
    assert f"{base}/install.ps1" in reinstall_command(tmp_path, windows=True)
    assert f"{base}/install.sh" in reinstall_command(tmp_path, windows=False)
    assert base in update_cmd_git._damaged_checkout_message(tmp_path)
    assert base in update_cmd_maint._sqlite_partial_completion_lines("old")[1]
    assert f"https://github.com/{repo}.git" in update_cmd_git._classify_fetch_failure(
        "Permission denied (publickey)", root=tmp_path)
