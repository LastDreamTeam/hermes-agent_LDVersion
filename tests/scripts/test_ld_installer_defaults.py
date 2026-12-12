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
