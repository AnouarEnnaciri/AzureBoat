"""Tests for scripts/verify-deploy.sh against a fake `az` and `curl`. No Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "verify-deploy.sh"
DIGEST = "sha256:" + "a" * 64
IMAGE = "ghcr.io/owner/azureboat-smoke@" + DIGEST

# FAKE_SHOW_FAILS: number of `containerapp show` calls that fail first (ARM 503).
# FAKE_READY_LAG: number of latestReadyRevisionName reads that return the previous revision.
# FAKE_READY: value once the lag is over ("" = not reported).
FAKE = r"""
count() { local f="$FAKE_DIR/$1"; local n=$(( $(cat "$f" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$f"; echo "$n"; }
az() {
  case "$*" in
    "containerapp show "*)
      if [ "$(count show)" -le "${FAKE_SHOW_FAILS:-0}" ]; then echo "Service Unavailable" >&2; return 1; fi
      case "$*" in
        *"containers[0].image"*) echo "$FAKE_IMAGE" ;;
        *"latestReadyRevisionName"*)
          if [ "$(count ready)" -le "${FAKE_READY_LAG:-0}" ]; then echo app--old; else echo "${FAKE_READY-app--new}"; fi ;;
        *"latestRevisionName"*) echo app--new ;;
        *"probes"*) echo "Liveness:/healthz Readiness:/readyz" ;;
        *"fqdn"*) echo app.example.test ;;
        *) echo "unexpected show query: $*" >&2; return 1 ;;
      esac ;;
    "containerapp revision show "*) echo "true Healthy RunningAtMaxScale 100 $FAKE_IMAGE" ;;
    *) echo "unexpected az call: $*" >&2; return 1 ;;
  esac
}
curl() {
  case "$*" in
    *"-w %{http_code}"*) echo 200 ;;
    *"/version"*) echo "{\"image_digest\":\"${FAKE_IMAGE#*@}\"}" ;;
  esac
}
sleep() { :; }
"""


def run(**fake):
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "fake.sh"
        stub.write_text(FAKE, encoding="utf-8", newline="\n")
        env = dict(os.environ, BASH_ENV=stub.as_posix(), FAKE_DIR=tmp, FAKE_IMAGE=IMAGE, RETRIES="5", **fake)
        return subprocess.run([shutil.which("bash"), _SCRIPT.as_posix(), IMAGE], env=env,
                              capture_output=True, text=True, timeout=60)


class VerifyDeploy(unittest.TestCase):
    def test_healthy_deployment_is_verified(self):
        result = run()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("DEPLOYMENT VERIFIED", result.stdout)
        self.assertIn("PASS  revision app--new: active, Healthy, Running", result.stdout)

    def test_transient_arm_errors_are_retried(self):
        result = run(FAKE_SHOW_FAILS="2")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("az read failed (attempt 2), retrying", result.stderr)

    def test_persistent_arm_error_fails(self):
        result = run(FAKE_SHOW_FAILS="99")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("DEPLOYMENT VERIFIED", result.stdout)

    def test_lagging_latest_ready_revision_is_waited_for(self):
        result = run(FAKE_READY_LAG="2")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("PASS  latest revision is the latest ready revision", result.stdout)

    def test_latest_ready_revision_that_never_catches_up_fails(self):
        result = run(FAKE_READY_LAG="99")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("FAIL  latest ready revision app--old != latest revision app--new", result.stdout)

    def test_unreported_latest_ready_revision_is_informational(self):
        result = run(FAKE_READY="")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("INFO  latestReadyRevisionName not reported", result.stdout)


if __name__ == "__main__":
    unittest.main()
