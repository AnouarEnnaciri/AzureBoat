#!/usr/bin/env python3
"""Idempotence check: fail if a plan (terraform show -json) proposes any real change.

Exactly one change is tolerated: azurerm 5.x reads the HTTP probe transport back as empty, so every
plan re-sends transport = "HTTP" on the container app's liveness and readiness probes. An in-place
update of an azurerm_container_app is accepted only if
  - every difference between before and after is a liveness/readiness probe "transport" going from
    "" (what azurerm 5.16 reads back), null or absent to "HTTP", with at least one such difference,
  - nothing else changes (probe count, other fields, other blocks), and
  - no attribute becomes unknown after apply.
Anything else fails, including TCP -> HTTP or null -> TCP. Never hide the discrepancy with
ignore_changes (see README).
"""
import json
import sys

KNOWN_PROBES = ("liveness_probe", "readiness_probe")


def _has_unknown(value):
    if value is True:
        return True
    if isinstance(value, dict):
        return any(_has_unknown(v) for v in value.values())
    if isinstance(value, list):
        return any(_has_unknown(v) for v in value)
    return False


def _strip_known_transport(before, after):
    """Return deep copies with the tolerated transport fields removed, and how many were removed.

    Returns None if a probe transport differs in any other way.
    """
    before = json.loads(json.dumps(before))
    after = json.loads(json.dumps(after))
    removed = 0
    b_templates = before.get("template") or []
    a_templates = after.get("template") or []
    for b_tpl, a_tpl in zip(b_templates, a_templates):
        for b_ctr, a_ctr in zip(b_tpl.get("container") or [], a_tpl.get("container") or []):
            for kind in KNOWN_PROBES:
                b_probes = b_ctr.get(kind) or []
                a_probes = a_ctr.get(kind) or []
                if len(b_probes) != len(a_probes):
                    return None  # caught by the equality check, but be explicit
                for b_probe, a_probe in zip(b_probes, a_probes):
                    b_t, a_t = b_probe.get("transport"), a_probe.get("transport")
                    if b_t == a_t:
                        continue
                    if b_t in (None, "") and a_t == "HTTP":
                        b_probe.pop("transport", None)
                        a_probe.pop("transport", None)
                        removed += 1
                    else:
                        return None
    return before, after, removed


def is_known_probe_readback(rc):
    change = rc["change"]
    if rc.get("type") != "azurerm_container_app" or change["actions"] != ["update"]:
        return False
    if _has_unknown(change.get("after_unknown")):
        return False
    stripped = _strip_known_transport(change.get("before") or {}, change.get("after") or {})
    if stripped is None:
        return False
    before, after, removed = stripped
    return removed > 0 and before == after


def check(plan):
    """Return (known, unexpected) lists of messages."""
    known, unexpected = [], []
    for rc in plan.get("resource_changes", []):
        actions = rc["change"]["actions"]
        if actions in (["no-op"], ["read"]):
            continue
        if is_known_probe_readback(rc):
            known.append(f"{rc['address']}: probe transport re-sent (azurerm 5.x read-back)")
        else:
            unexpected.append(f"{rc['address']}: {'/'.join(actions)}")
    return known, unexpected


def main(path):
    with open(path, encoding="utf-8") as f:
        known, unexpected = check(json.load(f))
    for line in known:
        print(f"KNOWN  {line}")
    for line in unexpected:
        print(f"DRIFT  {line}")
    print("NO DRIFT" if not unexpected else "DRIFT DETECTED")
    return 1 if unexpected else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: check-plan-drift.py <plan.json>")
    sys.exit(main(sys.argv[1]))
