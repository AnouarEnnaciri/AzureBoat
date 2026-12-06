"""Tests for scripts/kql.sh argument handling and output, against a fake `az`. No Azure access.

Run: python3 -m unittest discover -s scripts/tests
"""
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

_ROOT = pathlib.Path(__file__).resolve().parents[2]
_SCRIPT = _ROOT / "scripts" / "kql.sh"

FAKE = r"""
az() {
  case "$*" in
    "monitor log-analytics workspace show "*) echo ws-id ;;
    "rest --method post --url https://api.loganalytics.io/v1/workspaces/ws-id/query "*)
      echo '{"tables":[{"columns":[{"name":"path"},{"name":"status"}],"rows":[["/healthz",200],["/x",null]]}]}' ;;
    *) echo "unexpected az call: $*" >&2; return 1 ;;
  esac
}
"""


def run(*args):
    with tempfile.TemporaryDirectory() as tmp:
        stub = pathlib.Path(tmp) / "fake.sh"
        stub.write_text(FAKE, encoding="utf-8", newline="\n")
        env = dict(os.environ, BASH_ENV=stub.as_posix(), PYTHON=pathlib.Path(sys.executable).as_posix())
        return subprocess.run([shutil.which("bash"), _SCRIPT.as_posix(), *args], env=env, cwd=_ROOT,
                              capture_output=True, text=True, timeout=60)


class Kql(unittest.TestCase):
    def test_prints_a_tab_separated_table(self):
        result = run("ops/kql/requests.kql", "PT1H")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(result.stdout, "path\tstatus\n/healthz\t200\n/x\t\n")

    def test_missing_file_is_refused(self):
        self.assertEqual(run("ops/kql/nope.kql").returncode, 2)

    def test_invalid_timespan_is_refused(self):
        self.assertEqual(run("ops/kql/requests.kql", "1 hour; rm").returncode, 2)

    def test_every_saved_query_names_a_container_apps_table(self):
        for path in sorted((_ROOT / "ops" / "kql").glob("*.kql")):
            text = path.read_text(encoding="utf-8")
            self.assertTrue(text.startswith("// "), f"{path.name}: first line must say what it is for")
            self.assertIn("ContainerApp", text, path.name)


if __name__ == "__main__":
    unittest.main()
