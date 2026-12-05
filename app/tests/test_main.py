import socket

import pytest
from fastapi.testclient import TestClient

from main import ConfigError, create_app

BASE_ENV = {"APP_ENV": "test", "GIT_SHA": "abc123", "IMAGE_DIGEST": "sha256:deadbeef"}


def client(**extra):
    return TestClient(create_app({**BASE_ENV, **extra}))


def free_closed_port() -> int:
    """A port number on which nothing is listening."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_healthz_is_ok():
    r = client().get("/healthz")
    assert r.status_code == 201  # deliberate failure: branch-protection drill
    assert r.json() == {"status": "ok"}


def test_version_reports_build_info():
    body = client().get("/version").json()
    assert body["git_sha"] == "abc123"
    assert body["image_digest"] == "sha256:deadbeef"
    assert body["app_env"] == "test"
    assert body["started_at"]


def test_readyz_ok_without_dependency():
    assert client().get("/readyz").status_code == 200


def test_readyz_ok_with_reachable_dependency():
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        server.listen(1)
        port = server.getsockname()[1]
        r = client(DEPENDENCY_HOST="127.0.0.1", DEPENDENCY_PORT=str(port)).get("/readyz")
    assert r.status_code == 200


def test_readyz_503_with_unreachable_dependency_but_healthz_still_ok():
    c = client(DEPENDENCY_HOST="127.0.0.1", DEPENDENCY_PORT=str(free_closed_port()))
    r = c.get("/readyz")
    assert r.status_code == 503
    assert "unreachable" in r.json()["reason"]
    # Liveness must not depend on the dependency, otherwise the platform would restart a healthy process.
    assert c.get("/healthz").status_code == 200


def test_missing_app_env_fails_fast():
    with pytest.raises(ConfigError, match="APP_ENV"):
        create_app({})


def test_invalid_dependency_port_fails_fast():
    with pytest.raises(ConfigError, match="DEPENDENCY_PORT"):
        create_app({"APP_ENV": "test", "DEPENDENCY_HOST": "db", "DEPENDENCY_PORT": "abc"})


def test_unknown_path_is_404():
    assert client().get("/nope").status_code == 404
