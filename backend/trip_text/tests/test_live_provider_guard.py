"""The test suite never reaches a live AI provider, whatever keys the shell exports.

`config/settings.py` reads the keys at import, so the proof runs pytest in a fresh
process with the keys in its environment, the way a dev shell would start it.
"""

import os
import subprocess
import sys
from pathlib import Path

from trip_text.providers import RuleProvider, trip_text_providers

BACKEND = Path(__file__).resolve().parents[2]
SHELL_KEYS = {
    "GROQ_API_KEY": "gsk_shell_key_must_not_be_used",
    "CLOUDFLARE_ACCOUNT_ID": "shell-account-must-not-be-used",
    "CLOUDFLARE_AI_TOKEN": "shell-token-must-not-be-used",
}


def test_only_the_rule_provider_runs_by_default():
    providers = trip_text_providers()

    assert [type(provider) for provider in providers] == [RuleProvider]
    assert all(not os.environ.get(name) for name in SHELL_KEYS)


def test_keys_exported_by_the_shell_do_not_reach_the_tests():
    target = f"{Path(__file__).relative_to(BACKEND)}::test_only_the_rule_provider_runs_by_default"

    result = subprocess.run(
        [sys.executable, "-m", "pytest", target, "-p", "no:cacheprovider"],
        cwd=BACKEND,
        env={**os.environ, **SHELL_KEYS},
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )

    # Exit 0 means the one test ran and passed (no tests collected exits 5).
    assert result.returncode == 0, result.stdout + result.stderr
