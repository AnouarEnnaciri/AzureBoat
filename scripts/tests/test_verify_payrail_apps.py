"""Tests for scripts/verify-payrail-apps.sh against a fake `az`. No Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "verify-payrail-apps.sh"
BE = "ghcr.io/owner/payrail-backend@sha256:" + "a" * 64
FE = "ghcr.io/owner/payrail-frontend@sha256:" + "b" * 64
OTHER = "ghcr.io/owner/payrail-backend@sha256:" + "c" * 64

# Per-app answers come from environment variables named <KIND>_<FIELD> (KIND = API or WEB).
FAKE = r"""
az() {
  case "$*" in
    *ca-azureboat-payrail-api*) k=API ;;
    *ca-azureboat-payrail-web*) k=WEB ;;
    *) echo "unexpected az call: $*" >&2; return 1 ;;
  esac
  v() { local n="${k}_$1"; printf '%s\n' "${!n}"; }
  case "$*" in
    *"properties.latestRevisionName"*) echo "rev--1" ;;
    *"containerapp revision show"*) v REVISION ;;
    *"properties.template.containers[0].image"*"-o tsv") v IMAGE ;;
    *"ingress.external"*) v EXTERNAL ;;
    *"ingress.allowInsecure"*) v INSECURE ;;
    *) echo "unexpected az call: $*" >&2; return 1 ;;
  esac
}
sleep() { :; }
"""


def run(**overrides):
    env_vars = dict(
        API_IMAGE=BE, API_REVISION=f"true Healthy Running 100 {BE}", API_EXTERNAL="false", API_INSECURE="false",
        WEB_IMAGE=FE, WEB_REVISION=f"true Healthy RunningAtMaxScale 100 {FE}", WEB_EXTERNAL="true", WEB_INSECURE="false",
    )
    env_vars.update(overrides)
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "fake.sh"
        stub.write_text(FAKE, encoding="utf-8", newline="\n")
        env = dict(os.environ, BASH_ENV=stub.as_posix(), RETRIES="2", **env_vars)
        return subprocess.run([shutil.which("bash"), _SCRIPT.as_posix(), BE, FE], env=env, capture_output=True,
                              text=True, timeout=60)


class VerifyPayrailApps(unittest.TestCase):
    def test_healthy_deployment_is_verified(self):
        result = run()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("PAYRAIL APPS VERIFIED", result.stdout)

    def test_wrong_image_digest_fails(self):
        result = run(API_IMAGE=OTHER)
        self.assertEqual(result.returncode, 1)
        self.assertIn("FAIL  ca-azureboat-payrail-api: configured image", result.stdout)

    def test_unhealthy_revision_fails(self):
        result = run(WEB_REVISION=f"true Unhealthy Running 100 {FE}")
        self.assertEqual(result.returncode, 1)
        self.assertIn("FAIL  ca-azureboat-payrail-web: revision", result.stdout)

    def test_backend_must_not_be_externally_exposed(self):
        result = run(API_EXTERNAL="true")
        self.assertEqual(result.returncode, 1)
        self.assertIn("ingress external=true (expected false)", result.stdout)

    def test_plain_http_must_not_be_allowed(self):
        result = run(WEB_INSECURE="true")
        self.assertEqual(result.returncode, 1)
        self.assertIn("FAIL  ca-azureboat-payrail-web: plain HTTP", result.stdout)

    def test_traffic_must_be_100_percent_on_the_latest_revision(self):
        result = run(API_REVISION=f"true Healthy Running 50 {BE}")
        self.assertEqual(result.returncode, 1)
        self.assertIn("receives 100% of traffic", result.stdout)


if __name__ == "__main__":
    unittest.main()
