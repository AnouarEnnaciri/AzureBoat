"""Tests for scripts/shift-traffic.sh against a fake `az` and `curl`. No Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "shift-traffic.sh"
GOOD = "ghcr.io/owner/azureboat-smoke@sha256:" + "a" * 64
BAD = "ghcr.io/owner/azureboat-smoke@sha256:" + "b" * 64

# Behaviour is set by FAKE_REVISIONS (tsv rows) and FAKE_VERSION; calls are logged to FAKE_LOG.
FAKE = r"""
az() {
  echo "az $*" >> "$FAKE_LOG"
  case "$*" in
    "containerapp revision list "*) printf '%b' "$FAKE_REVISIONS" ;;
    "containerapp ingress traffic set "*) return 0 ;;
    "containerapp show "*) echo "app.example.test" ;;
    *) echo "unexpected az call: $*" >&2; return 1 ;;
  esac
}
curl() { echo "curl $*" >> "$FAKE_LOG"; echo "$FAKE_VERSION"; }
sleep() { :; }
"""


def run(image=GOOD, revisions="", version="", **extra_env):
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "fake.sh"
        stub.write_text(FAKE, encoding="utf-8", newline="\n")
        log = pathlib.Path(tmp) / "calls.log"
        log.touch()
        env = dict(os.environ, BASH_ENV=stub.as_posix(), FAKE_LOG=log.as_posix(), FAKE_REVISIONS=revisions,
                   FAKE_VERSION=version, RETRIES="2", **extra_env)
        result = subprocess.run([shutil.which("bash"), _SCRIPT.as_posix(), image], env=env,
                                capture_output=True, text=True, timeout=60)
        return result, log.read_text(encoding="utf-8")


def row(name, active, created, image):
    return f"{name}\\t{active}\\t{created}\\t{image}\\n"


class ShiftTraffic(unittest.TestCase):
    def test_moves_traffic_to_newest_active_revision_with_the_image(self):
        revisions = (row("app--old", "true", "2026-12-01T10:00:00Z", GOOD)
                     + row("app--newer", "true", "2026-12-02T10:00:00Z", GOOD)
                     + row("app--bad", "true", "2026-12-03T10:00:00Z", BAD)
                     + row("app--inactive", "false", "2026-12-04T10:00:00Z", GOOD))
        result, calls = run(revisions=revisions, version='{"image_digest":"sha256:' + "a" * 64 + '"}')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("--revision-weight app--newer=100", calls)
        self.assertIn("PASS  traffic 100% -> app--newer", result.stdout)
        self.assertIn("PASS  /version reports", result.stdout)

    def test_version_check_can_be_skipped_for_apps_without_one(self):
        # PayRail: the backend is internal and has no /version; only the revision traffic changes.
        result, calls = run(revisions=row("app--good", "true", "2026-12-01T10:00:00Z", GOOD), VERIFY_VERSION="0")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("--revision-weight app--good=100", calls)
        self.assertNotIn("curl", calls)
        self.assertNotIn("/version", result.stdout)

    def test_no_active_revision_with_the_image_changes_nothing(self):
        result, calls = run(revisions=row("app--bad", "true", "2026-12-03T10:00:00Z", BAD)
                            + row("app--gone", "false", "2026-12-01T10:00:00Z", GOOD))
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertNotIn("traffic set", calls)
        self.assertIn("FAIL  no active revision runs", result.stdout)

    def test_wrong_version_after_shift_fails(self):
        result, _ = run(revisions=row("app--good", "true", "2026-12-01T10:00:00Z", GOOD),
                        version='{"image_digest":"sha256:' + "b" * 64 + '"}')
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("FAIL  /version does not report", result.stdout)

    def test_image_not_pinned_by_digest_is_refused_before_any_call(self):
        result, calls = run(image="ghcr.io/owner/azureboat-smoke:latest")
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertEqual(calls, "")


if __name__ == "__main__":
    unittest.main()
