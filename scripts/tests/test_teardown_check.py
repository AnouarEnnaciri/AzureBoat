"""Tests for scripts/teardown-check.sh against a fake `az`. No Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "teardown-check.sh"
PLAN = "11111111-1111-1111-1111-111111111111"
DEPLOY = "22222222-2222-2222-2222-222222222222"

# Defines `az` as a shell function (loaded through BASH_ENV). Behaviour is set by FAKE_* variables.
FAKE_AZ = r"""
az() {
  local args="$*"
  local rg_id=/subscriptions/s/resourceGroups/rg-azureboat-lab-frc
  local st=/subscriptions/s/st
  case "$args" in
    "group exists --name rg-azureboat-lab-infra-frc") echo "${FAKE_INFRA_EXISTS:-false}" ;;
    "group exists "*) echo true ;;
    "resource list --resource-group "*) echo 0 ;;
    "group show "*) echo "$rg_id" ;;
    "role assignment list --scope "*)
      printf '%s\tReader\t%s\n%s\tContributor\t%s\n' "$PLAN_PRINCIPAL_ID" "$rg_id" "$DEPLOY_PRINCIPAL_ID" "$rg_id" ;;
    "storage account show "*) echo "$st" ;;
    "role assignment list --all "*)
      local first=Reader
      case "$args" in *"$DEPLOY_PRINCIPAL_ID"*) first=Contributor ;; esac
      echo "${first}|${rg_id}"
      echo "Storage Blob Data Contributor|${st}/blobServices/default/containers/tfstate"
      echo "Storage Blob Data Contributor|${st}/blobServices/default/containers/plans" ;;
    "resource list --tag "*) echo 0 ;;
    "group list --tag "*) echo "${FAKE_TAGGED_GROUPS:-0}" ;;
    *) echo "unexpected az call: $args" >&2; return 1 ;;
  esac
}
"""


def run(scope="subscription", **fake):
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "az.sh"
        stub.write_text(FAKE_AZ, encoding="utf-8", newline="\n")
        env = dict(os.environ)
        env.update(
            BASH_ENV=stub.as_posix(),
            PLAN_PRINCIPAL_ID=PLAN,
            DEPLOY_PRINCIPAL_ID=DEPLOY,
            PLAN_EXTRA_ROLE="",
            STATE_ACCOUNT="stfake",
            TEARDOWN_SCOPE=scope,
            INFRA_RETRIES="1",
            **fake,
        )
        return subprocess.run(
            [shutil.which("bash"), _SCRIPT.as_posix()], env=env, capture_output=True, text=True, timeout=60
        )


class ManagedNetworkResources(unittest.TestCase):
    def test_clean_teardown_is_verified(self):
        result = run()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("PASS  platform-managed group rg-azureboat-lab-infra-frc is gone", result.stdout)

    def test_leftover_managed_group_fails(self):
        result = run(FAKE_INFRA_EXISTS="true")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("FAIL  platform-managed group rg-azureboat-lab-infra-frc still exists", result.stdout)

    def test_unreadable_managed_group_fails_closed(self):
        result = run(FAKE_INFRA_EXISTS="error")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_unexpected_tagged_group_fails(self):
        result = run(FAKE_TAGGED_GROUPS="1")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)

    def test_pipeline_scope_says_the_managed_group_is_not_checked(self):
        result = run(scope="rg", FAKE_INFRA_EXISTS="true")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("SKIP", result.stdout)
        self.assertIn("rg-azureboat-lab-infra-frc", result.stdout)


if __name__ == "__main__":
    unittest.main()
