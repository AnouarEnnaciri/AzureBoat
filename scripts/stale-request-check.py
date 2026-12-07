#!/usr/bin/env python3
"""Refuse a lifecycle run (deploy, rollback, teardown) that was requested against state that has since changed.

The three workflows share one concurrency group with a queue, so a request made while another operation was
running starts only after it finished, possibly against a lab that no longer looks like the one the requester saw.
This check runs first, after the queue has handed this run the lock. It fails the run if another lifecycle run was
active when this one was created, or finished after it was created. The requester then looks at the new state and
asks again. Follow-ups started by the pipeline itself (automatic rollback) are exempt.

Environment: GITHUB_RUN_ID, GITHUB_REPOSITORY, GH_TOKEN. RUNS_JSON_FILE replaces the API call (tests).
"""
import json
import os
import subprocess
import sys

LIFECYCLE = {".github/workflows/deploy.yml", ".github/workflows/rollback.yml", ".github/workflows/teardown.yml"}


def conflicts(runs, me):
    """Return the other lifecycle runs that overlapped this run's request time."""
    created = me["created_at"]
    out = []
    for r in runs:
        if r["id"] == me["id"] or r.get("path") not in LIFECYCLE:
            continue
        # Timestamps have one-second resolution. A run created in the same second cannot be ordered by time, so the
        # run id decides: the lower id counts as earlier and the higher one stands down. Exactly one of two
        # simultaneous requests can proceed, never both.
        if r["created_at"] > created or (r["created_at"] == created and r["id"] > me["id"]):
            continue  # requested after this one: not a state this requester could have seen
        if r["status"] != "completed" or r["updated_at"] > created:
            out.append(r)
    return out


def main() -> int:
    run_id = int(os.environ["GITHUB_RUN_ID"])
    if os.environ.get("RUNS_JSON_FILE"):
        runs = json.load(open(os.environ["RUNS_JSON_FILE"]))["workflow_runs"]
    else:
        repo = os.environ["GITHUB_REPOSITORY"]
        runs = json.loads(subprocess.check_output(["gh", "api", f"repos/{repo}/actions/runs?branch=main&per_page=50"]))["workflow_runs"]
    me = next((r for r in runs if r["id"] == run_id), None)
    if me is None:
        print("::error::this run is not in the recent run list; refusing to continue without the check")
        return 1
    if (me.get("triggering_actor") or {}).get("login") == "github-actions[bot]":
        print("pipeline follow-up (for example automatic rollback): check not applicable")
        return 0
    bad = conflicts(runs, me)
    if bad:
        for r in bad:
            print(f"::error::run {r['id']} ({r['path'].split('/')[-1]}, {r['status']}) overlapped this request; the lab state may have changed since it was made")
        print("Refusing to run against possibly outdated state. Check the lab, then request the operation again.")
        return 1
    print("no lifecycle run overlapped this request: continuing")
    return 0


if __name__ == "__main__":
    sys.exit(main())
