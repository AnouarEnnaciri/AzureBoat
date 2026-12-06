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
BE_OLD = "sha256:" + "c" * 64
FE_OLD = "sha256:" + "d" * 64
BE_NEW = "sha256:" + "e" * 64
FE_NEW = "sha256:" + "f" * 64

FAKE = r"""
gh() { echo "gh $*" >> "$FAKE_LOG"; }
"""

QUIET = dict(PREVIOUS_BACKEND="", PREVIOUS_FRONTEND="", FAILED_BACKEND="", FAILED_FRONTEND="", FAILED_MODE="off",
             MIN_REPLICAS="0")


def run(previous, failed, **extra):
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "fake.sh"
        stub.write_text(FAKE, encoding="utf-8", newline="\n")
        log = pathlib.Path(tmp) / "calls.log"
        log.touch()
        env = dict(os.environ, BASH_ENV=stub.as_posix(), FAKE_LOG=log.as_posix(), PREVIOUS=previous, FAILED=failed)
        env.update(QUIET)
        env.update(extra)
        result = subprocess.run([shutil.which("bash"), _SCRIPT.as_posix()], env=env,
                                capture_output=True, text=True, timeout=30)
        return result, log.read_text(encoding="utf-8")


def dispatched(calls, smoke, mode, backend="", frontend="", min_replicas="0"):
    return calls.strip() == (
        f"gh workflow run rollback.yml --ref main -f image_digest={smoke} -f payrail_mode={mode} "
        f"-f payrail_backend_digest={backend} -f payrail_frontend_digest={frontend} "
        f"-f payrail_min_replicas={min_replicas}")


class RequestRollback(unittest.TestCase):
    def test_smoke_only_dispatches_with_the_previous_digest(self):
        result, calls = run(OLD, NEW)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(dispatched(calls, OLD, "off"), calls)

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

    def test_failed_first_payrail_deployment_rolls_back_to_payrail_off(self):
        # Same smoke digest, PayRail was not deployed before: removing PayRail is the rollback.
        result, calls = run(NEW, NEW, FAILED_MODE="demo", FAILED_BACKEND=BE_NEW, FAILED_FRONTEND=FE_NEW)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(dispatched(calls, NEW, "off"), calls)

    def test_failed_payrail_update_returns_to_the_previous_payrail_digests(self):
        result, calls = run(NEW, NEW, FAILED_MODE="demo", FAILED_BACKEND=BE_NEW, FAILED_FRONTEND=FE_NEW,
                            PREVIOUS_BACKEND=BE_OLD, PREVIOUS_FRONTEND=FE_OLD, MIN_REPLICAS="1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(dispatched(calls, NEW, "demo", BE_OLD, FE_OLD, "1"), calls)

    def test_nothing_changed_for_payrail_is_not_a_rollback(self):
        result, calls = run(NEW, NEW, FAILED_MODE="demo", FAILED_BACKEND=BE_OLD, FAILED_FRONTEND=FE_OLD,
                            PREVIOUS_BACKEND=BE_OLD, PREVIOUS_FRONTEND=FE_OLD)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(calls, "")

    def test_one_missing_previous_payrail_digest_means_payrail_off(self):
        result, calls = run(OLD, NEW, PREVIOUS_BACKEND=BE_OLD, PREVIOUS_FRONTEND="")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(dispatched(calls, OLD, "off"), calls)

    def test_malformed_payrail_digests_are_never_forwarded(self):
        result, calls = run(OLD, NEW, PREVIOUS_BACKEND="sha256:zz; rm -rf /", PREVIOUS_FRONTEND=FE_OLD)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(dispatched(calls, OLD, "off"), calls)
        self.assertNotIn("rm -rf", calls)


if __name__ == "__main__":
    unittest.main()
