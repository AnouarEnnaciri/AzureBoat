"""Tests for scripts/redact-arm-ids.sh. No Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "redact-arm-ids.sh"
SUB = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d"
ESC = "\x1b"


def redact(text, subscription=SUB):
    env = dict(os.environ, ARM_SUBSCRIPTION_ID=subscription)
    result = subprocess.run(
        [shutil.which("bash"), _SCRIPT.as_posix()],
        input=text, env=env, capture_output=True, text=True, encoding="utf-8", timeout=30, check=True,
    )
    return result.stdout


class RedactArmIds(unittest.TestCase):
    def assert_no_id(self, out):
        self.assertNotIn(SUB[:8], out)

    def test_full_resource_id(self):
        out = redact(f"Refreshing state... [id=/subscriptions/{SUB}/resourceGroups/rg-lab]\n")
        self.assertEqual(out, "Refreshing state... [id=/subscriptions/***/resourceGroups/rg-lab]\n")

    def test_truncated_progress_line(self):
        line = f"azurerm_x.lab: Still destroying... [id=/subscriptions/{SUB[:23]}...ces/log-lab, 10s elapsed]\n"
        out = redact(line)
        self.assertEqual(out, "azurerm_x.lab: Still destroying... [id=/subscriptions/***...ces/log-lab, 10s elapsed]\n")

    def test_short_truncation(self):
        out = redact(f"[id=/subscriptions/{SUB[:3]}...]\n")
        self.assertEqual(out, "[id=/subscriptions/***...]\n")

    def test_ansi_colored_terraform_output(self):
        line = (f"{ESC}[0m{ESC}[1mmodule.network.azapi_resource.aca_subnet: Still creating... "
                f"[id=/subscriptions/{SUB[:23]}...ets/snet-aca, 10s elapsed]{ESC}[0m{ESC}[0m\n")
        out = redact(line)
        self.assert_no_id(out)
        self.assertIn(f"{ESC}[1mmodule.network.azapi_resource.aca_subnet", out)
        self.assertIn(f"/subscriptions/***...ets/snet-aca, 10s elapsed]{ESC}[0m", out)

    def test_error_output_forms(self):
        text = (f"│ Error: creating Managed Environment (Subscription: \"{SUB}\"\n"
                f"│ GET https://management.azure.com/SUBSCRIPTIONS/{SUB.upper()}/providers?x=1\n"
                f"│ url: %2Fsubscriptions%2F{SUB}%2FresourceGroups\n")
        out = redact(text)
        self.assertNotIn(SUB[:8], out.lower())
        self.assertIn("(Subscription: \"***\"", out)
        self.assertIn("/SUBSCRIPTIONS/***/providers", out)
        self.assertIn("%2Fsubscriptions%2F***%2FresourceGroups", out)

    def test_unrelated_lines_unchanged(self):
        text = "Plan: 3 to add, 0 to change, 0 to destroy.\nimage sha256:3a1fb9b0be4e\n/subscriptions/***\n"
        self.assertEqual(redact(text), text)

    def test_without_known_subscription_paths_are_still_redacted(self):
        out = redact(f"[id=/subscriptions/{SUB[:23]}...]\n", subscription="")
        self.assertEqual(out, "[id=/subscriptions/***...]\n")


class ExitCodes(unittest.TestCase):
    """The workflows run `set -euo pipefail; terraform ... 2>&1 | redact-arm-ids.sh`."""

    def run_pipeline(self, command):
        script = f'set -euo pipefail\n{command} 2>&1 | "{_SCRIPT.as_posix()}"\n'
        return subprocess.run(
            [shutil.which("bash"), "-c", script], env=dict(os.environ, ARM_SUBSCRIPTION_ID=SUB),
            capture_output=True, text=True, encoding="utf-8", timeout=30,
        )

    def test_failure_exit_code_and_stderr_pass_through_redacted(self):
        result = self.run_pipeline(f'{{ echo "Error: /subscriptions/{SUB[:20]}..." >&2; exit 3; }}')
        self.assertEqual(result.returncode, 3)
        self.assertIn("Error: /subscriptions/***...", result.stdout)
        self.assertNotIn(SUB[:8], result.stdout + result.stderr)

    def test_success_exit_code(self):
        result = self.run_pipeline("echo Apply complete!")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "Apply complete!\n")


if __name__ == "__main__":
    unittest.main()
