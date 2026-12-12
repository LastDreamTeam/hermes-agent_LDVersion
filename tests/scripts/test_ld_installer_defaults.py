"""Read the installers' resolved settings without invoking an installation."""
import os
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.parametrize("custom", [False, True])
@pytest.mark.parametrize("shell", ["bash", "pwsh"])
def test_install_source_defaults(shell, custom):
    executable = shutil.which(shell)
    if not executable:
        pytest.skip(f"{shell} is not installed")
    env = {k: v for k, v in os.environ.items() if k not in ("HERMES_REPO_URL", "HERMES_INSTALL_CHANNEL")}
    if custom:
        env["HERMES_REPO_URL"] = "https://github.com/fixture/custom.git"
    if shell == "bash":
        script = 'source scripts/install.sh --manifest >/dev/null; echo "$REPO_URL@$BRANCH"'
        args = [executable, "-c", script]
    else:
        args = [executable, "-NoProfile", "-Command", '. ./scripts/install.ps1; Write-Output "$RepoUrl@$Branch"']
    result = subprocess.run(args, cwd=Path(__file__).resolve().parents[2], env=env,
                            text=True, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr
    expected = "fixture/custom.git@main" if custom else "LastDreamTeam/hermes-agent_LDVersion.git@main_ld"
    assert result.stdout.strip().endswith("https://github.com/" + expected)


@pytest.mark.parametrize("shell", ["bash", "pwsh"])
def test_ld_installer_refuses_foreign_checkout(shell, tmp_path):
    executable = shutil.which(shell)
    if not executable or (os.name == "nt" and shell == "bash"):
        pytest.skip("requires a native installer shell")
    home = tmp_path / "home"
    home.mkdir()
    checkout = home / "hermes-agent"
    url = "https://github.com/fixture/foreign.git"
    subprocess.run(["git", "init", "-q", str(checkout)], check=True)
    subprocess.run(["git", "-C", str(checkout), "-c", "user.name=Fixture",
                    "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
                    "commit", "--allow-empty", "-qm", "fixture"], check=True)
    subprocess.run(["git", "-C", str(checkout), "remote", "add", "origin", url], check=True)
    env = {k: v for k, v in os.environ.items() if k not in ("HERMES_REPO_URL", "HERMES_INSTALL_CHANNEL")}
    if shell == "bash":
        args = [executable, "scripts/install.sh", "--stage", "repository", "--dir", str(checkout),
                "--hermes-home", str(home), "--non-interactive"]
    else:
        env.update(LD_TEST_HOME=str(home), LD_TEST_PATH=str(checkout))
        args = [executable, "-NoProfile", "-NonInteractive", "-Command",
                ". ./scripts/install.ps1 -InstallDir $env:LD_TEST_PATH -HermesHome $env:LD_TEST_HOME; "
                "function Ensure-Git { return $true }; Stage-Repository"]
    result = subprocess.run(args, cwd=Path(__file__).resolve().parents[2], env=env,
                            text=True, capture_output=True, timeout=30)
    output = result.stdout + result.stderr
    assert result.returncode and "Existing checkout is not Hermes LD" in output, output
    assert subprocess.check_output(["git", "-C", str(checkout), "config", "remote.origin.url"],
                                   text=True).strip() == url
