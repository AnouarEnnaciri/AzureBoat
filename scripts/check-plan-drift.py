#!/usr/bin/env python3
"""Idempotence check: fail if a plan (terraform show -json) proposes any real change.

One change is tolerated: azurerm 5.x reads the HTTP probe transport back as null, so every plan
re-sends transport = "HTTP" for the container app probes. An update whose only difference is
that field is accepted; anything else fails. Never hide this with ignore_changes (see README).
"""
import json
import sys

PROBES = ("liveness_probe", "readiness_probe", "startup_probe")


def without_probe_transport(app):
    app = json.loads(json.dumps(app))  # deep copy
    for template in app.get("template") or []:
        for container in template.get("container") or []:
            for probe_kind in PROBES:
                for probe in container.get(probe_kind) or []:
                    probe.pop("transport", None)
    return app


def main(path):
    with open(path, encoding="utf-8") as f:
        plan = json.load(f)

    unexpected = []
    for rc in plan.get("resource_changes", []):
        actions = rc["change"]["actions"]
        if actions in (["no-op"], ["read"]):
            continue
        if (
            actions == ["update"]
            and rc["type"] == "azurerm_container_app"
            and without_probe_transport(rc["change"]["before"])
            == without_probe_transport(rc["change"]["after"])
        ):
            print(f"KNOWN  {rc['address']}: probe transport re-sent (azurerm 5.x read-back)")
            continue
        unexpected.append(f"{rc['address']}: {'/'.join(actions)}")

    for line in unexpected:
        print(f"DRIFT  {line}")
    print("NO DRIFT" if not unexpected else "DRIFT DETECTED")
    return 1 if unexpected else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: check-plan-drift.py <plan.json>")
    sys.exit(main(sys.argv[1]))
