"""Regression tests for scripts/check-plan-drift.py. Run: python3 -m unittest discover -s scripts/tests"""
import copy
import importlib.util
import pathlib
import unittest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "check-plan-drift.py"
_spec = importlib.util.spec_from_file_location("check_plan_drift", _PATH)
drift = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(drift)

APP = "module.smoke.azurerm_container_app.this"


def app_state(liveness="HTTP", readiness="HTTP", image="img@sha256:a", startup=None):
    container = {
        "name": "app",
        "image": image,
        "liveness_probe": [{"path": "/healthz", "port": 8000, "transport": liveness}],
        "readiness_probe": [{"path": "/readyz", "port": 8000, "transport": readiness}],
    }
    if startup is not None:
        container["startup_probe"] = [{"path": "/healthz", "port": 8000, "transport": startup}]
    return {"name": "ca-azureboat-smoke", "template": [{"min_replicas": 0, "container": [container]}]}


def change(before, after, actions=("update",), rtype="azurerm_container_app", address=APP, unknown=None):
    return {
        "address": address,
        "type": rtype,
        "change": {
            "actions": list(actions),
            "before": before,
            "after": after,
            "after_unknown": unknown or {},
        },
    }


def plan(*changes):
    return {"resource_changes": list(changes)}


def known_readback():
    return change(app_state(None, None), app_state("HTTP", "HTTP"))


class KnownDiscrepancy(unittest.TestCase):
    def test_both_probes_null_to_http_is_tolerated(self):
        known, unexpected = drift.check(plan(known_readback()))
        self.assertEqual(unexpected, [])
        self.assertEqual(len(known), 1)

    def test_empty_string_to_http_is_tolerated(self):
        # Shape of a real azurerm 5.16 plan (2026-12-06).
        rc = change(app_state("", ""), app_state("HTTP", "HTTP"))
        self.assertEqual(drift.check(plan(rc))[1], [])

    def test_empty_string_to_tcp_is_drift(self):
        self.assertEqual(len(drift.check(plan(change(app_state("", ""), app_state("TCP", "HTTP"))))[1]), 1)

    def test_one_probe_null_to_http_is_tolerated(self):
        rc = change(app_state("HTTP", None), app_state("HTTP", "HTTP"))
        self.assertEqual(drift.check(plan(rc))[1], [])

    def test_absent_transport_key_counts_as_null(self):
        before = app_state("HTTP", "HTTP")
        for kind in ("liveness_probe", "readiness_probe"):
            del before["template"][0]["container"][0][kind][0]["transport"]
        self.assertEqual(drift.check(plan(change(before, app_state()))), ([f"{APP}: probe transport re-sent (azurerm 5.x read-back)"], []))

    def test_noop_and_read_are_ignored(self):
        rcs = [change({}, {}, actions=("no-op",), rtype="azurerm_log_analytics_workspace", address="a"),
               change(None, {}, actions=("read",), rtype="azurerm_resource_group", address="b")]
        self.assertEqual(drift.check(plan(*rcs)), ([], []))


class RealDrift(unittest.TestCase):
    def assert_drift(self, rc):
        self.assertEqual(len(drift.check(plan(rc))[1]), 1)

    def test_tcp_to_http_is_drift(self):
        self.assert_drift(change(app_state("TCP", None), app_state("HTTP", "HTTP")))

    def test_null_to_tcp_is_drift(self):
        self.assert_drift(change(app_state(None, None), app_state("TCP", "HTTP")))

    def test_http_to_null_is_drift(self):
        self.assert_drift(change(app_state("HTTP", "HTTP"), app_state(None, "HTTP")))

    def test_startup_probe_transport_is_drift(self):
        self.assert_drift(change(app_state(None, None, startup=None), app_state("HTTP", "HTTP", startup="HTTP")))
        self.assert_drift(change(app_state("HTTP", "HTTP"), app_state("HTTP", "HTTP", startup="HTTP")))

    def test_other_change_alongside_transport_is_drift(self):
        self.assert_drift(change(app_state(None, None), app_state("HTTP", "HTTP", image="img@sha256:b")))

    def test_probe_path_change_alongside_transport_is_drift(self):
        after = app_state("HTTP", "HTTP")
        after["template"][0]["container"][0]["liveness_probe"][0]["path"] = "/other"
        self.assert_drift(change(app_state(None, None), after))

    def test_extra_probe_is_drift(self):
        after = app_state("HTTP", "HTTP")
        after["template"][0]["container"][0]["liveness_probe"].append({"path": "/x", "transport": "HTTP"})
        self.assert_drift(change(app_state(None, None), after))

    def test_update_with_no_difference_is_drift(self):
        # An update Terraform reports but we cannot explain must not be waved through.
        self.assert_drift(change(app_state(), app_state()))

    def test_unknown_after_apply_is_drift(self):
        self.assert_drift(change(app_state(None, None), app_state("HTTP", "HTTP"),
                                 unknown={"template": [{"container": [{"image": True}]}]}))

    def test_replace_is_drift(self):
        self.assert_drift(change(app_state(None, None), app_state("HTTP", "HTTP"), actions=("delete", "create")))

    def test_other_resource_type_is_drift(self):
        self.assert_drift(change(app_state(None, None), app_state("HTTP", "HTTP"),
                                 rtype="azurerm_container_app_job", address="x"))

    def test_create_and_delete_are_drift(self):
        self.assert_drift(change(None, {}, actions=("create",), rtype="azurerm_storage_account", address="c"))
        self.assert_drift(change({}, None, actions=("delete",), rtype="azurerm_storage_account", address="d"))

    def test_known_readback_plus_other_drift_fails(self):
        other = change({"a": 1}, {"a": 2}, rtype="azurerm_log_analytics_workspace", address="law")
        known, unexpected = drift.check(plan(known_readback(), other))
        self.assertEqual(len(known), 1)
        self.assertEqual(unexpected, ["law: update"])

    def test_input_is_not_mutated(self):
        rc = known_readback()
        snapshot = copy.deepcopy(rc)
        drift.check(plan(rc))
        self.assertEqual(rc, snapshot)


if __name__ == "__main__":
    unittest.main()
