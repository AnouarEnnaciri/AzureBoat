"""Tests for scripts/request-rollback.sh against a fake `gh`. No GitHub or Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "request-rollback.sh"
OLD = "sha256:" + "a" * 64
NEW = "sha256:" + "b" * 64

FAKE = r"""
gh() { echo "gh $*" >> "$FAKE_LOG"; }
"""


def run(previous, failed):
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "fake.sh"
        stub.write_text(FAKE, encoding="utf-8", newline="\n")
        log = pathlib.Path(tmp) / "calls.log"
        log.touch()
        env = dict(os.environ, BASH_ENV=stub.as_posix(), FAKE_LOG=log.as_posix(), PREVIOUS=previous, FAILED=failed)
        result = subprocess.run([shutil.which("bash"), _SCRIPT.as_posix()], env=env,
                                capture_output=True, text=True, timeout=30)
        return result, log.read_text(encoding="utf-8")


class RequestRollback(unittest.TestCase):
    def test_dispatches_rollback_with_the_previous_digest(self):
        result, calls = run(OLD, NEW)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls.strip(), f"gh workflow run rollback.yml --ref main -f image_digest={OLD}")

    def test_first_deployment_has_nothing_to_roll_back_to(self):
        # Observed for real: run 47665205060, environment creation failed on an empty lab.
        result, calls = run("", NEW)
        self.assertEqual(result.returncode, 1)
        self.assertIn("no different previous digest", result.stdout)
        self.assertEqual(calls, "")

    def test_failed_digest_equal_to_running_one_is_not_a_rollback(self):
        result, calls = run(NEW, NEW)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(calls, "")

    def test_malformed_previous_digest_is_refused(self):
        for bad in ("sha256:xyz", "latest", OLD + "; echo injected", OLD.upper()):
            with self.subTest(previous=bad):
                result, calls = run(bad, NEW)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(calls, "")


if __name__ == "__main__":
    unittest.main()
