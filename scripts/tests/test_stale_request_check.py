"""Tests for scripts/stale-request-check.py. No GitHub access.

Run: python3 -m unittest discover -s scripts/tests
"""
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

_SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "stale-request-check.py"
_spec = importlib.util.spec_from_file_location("stale_check", _SCRIPT)
chk = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(chk)

DEPLOY, TEARDOWN, CI = ".github/workflows/deploy.yml", ".github/workflows/teardown.yml", ".github/workflows/ci.yml"


def run(i, path, created, updated, status="completed", actor="owner"):
    return {"id": i, "path": path, "created_at": created, "updated_at": updated, "status": status, "triggering_actor": {"login": actor}}


def execute(runs, me_id):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump({"workflow_runs": runs}, f)
    env = {**os.environ, "GITHUB_RUN_ID": str(me_id), "RUNS_JSON_FILE": f.name}
    p = subprocess.run([sys.executable, str(_SCRIPT)], env=env, capture_output=True, text=True)
    os.unlink(f.name)
    return p.returncode, p.stdout


class StaleRequestCheck(unittest.TestCase):
    def test_sequential_operations_pass(self):
        runs = [run(2, TEARDOWN, "2026-12-06T10:10:00Z", "2026-12-06T10:12:00Z"), run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:05:00Z")]
        self.assertEqual(execute(runs, 2)[0], 0)

    def test_request_made_while_another_ran_is_refused(self):
        runs = [run(2, TEARDOWN, "2026-12-06T10:02:00Z", "2026-12-06T10:09:00Z", "in_progress"), run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:08:00Z")]
        code, out = execute(runs, 2)
        self.assertEqual(code, 1)
        self.assertIn("overlapped", out)

    def test_earlier_run_still_active_is_refused(self):
        runs = [run(2, DEPLOY, "2026-12-06T10:02:00Z", "2026-12-06T10:03:00Z", "in_progress"), run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:03:00Z", "in_progress")]
        self.assertEqual(execute(runs, 2)[0], 1)

    def test_duplicate_dispatch_seconds_apart_is_refused(self):
        runs = [run(2, DEPLOY, "2026-12-06T10:00:05Z", "2026-12-06T10:06:00Z"), run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:05:50Z")]
        self.assertEqual(execute(runs, 2)[0], 1)

    def test_the_first_of_two_duplicates_runs(self):
        runs = [run(2, DEPLOY, "2026-12-06T10:00:05Z", "2026-12-06T10:00:05Z", "queued"), run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:00:30Z", "in_progress")]
        self.assertEqual(execute(runs, 1)[0], 0)

    def test_other_workflows_are_ignored(self):
        runs = [run(2, DEPLOY, "2026-12-06T10:02:00Z", "2026-12-06T10:03:00Z", "in_progress"), run(1, CI, "2026-12-06T10:00:00Z", "2026-12-06T10:08:00Z")]
        self.assertEqual(execute(runs, 2)[0], 0)

    def test_pipeline_follow_up_is_exempt(self):
        runs = [run(2, ".github/workflows/rollback.yml", "2026-12-06T10:02:00Z", "2026-12-06T10:03:00Z", "in_progress", "github-actions[bot]"), run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:08:00Z")]
        self.assertEqual(execute(runs, 2)[0], 0)

    def test_same_second_dispatches_let_exactly_one_proceed(self):
        same = "2026-12-06T10:00:00Z"
        runs = [run(2, TEARDOWN, same, same, "queued"), run(1, DEPLOY, same, "2026-12-06T10:00:40Z", "in_progress")]
        self.assertEqual(execute(runs, 1)[0], 0)  # lower id goes first
        self.assertEqual(execute(runs, 2)[0], 1)  # higher id stands down
        finished = [run(2, TEARDOWN, same, "2026-12-06T10:08:00Z"), run(1, DEPLOY, same, "2026-12-06T10:07:00Z")]
        self.assertEqual(execute(finished, 2)[0], 1)  # still refused once the first has finished

    def test_same_second_with_three_requests(self):
        same = "2026-12-06T10:00:00Z"
        runs = [run(3, DEPLOY, same, same, "queued"), run(2, DEPLOY, same, same, "queued"), run(1, DEPLOY, same, same, "in_progress")]
        self.assertEqual([execute(runs, i)[0] for i in (1, 2, 3)], [0, 1, 1])

    def test_unknown_run_fails_closed(self):
        self.assertEqual(execute([run(1, DEPLOY, "2026-12-06T10:00:00Z", "2026-12-06T10:01:00Z")], 99)[0], 1)


if __name__ == "__main__":
    unittest.main()
