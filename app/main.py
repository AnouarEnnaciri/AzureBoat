"""AzureBoat smoke-test application.

Deliberately tiny: it exists only to prove that infrastructure and delivery work.
No database, no auth, no business logic. Failures are injected through configuration,
never through public "break me" endpoints.
"""
import json
import os
import socket
import sys
import time
import uuid
from collections.abc import Mapping
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


class ConfigError(RuntimeError):
    """Raised at startup when required configuration is missing or invalid."""


def log(**fields) -> None:
    """One JSON object per line on stdout, so platforms and tools can parse it."""
    fields = {"ts": datetime.now(timezone.utc).isoformat(), **fields}
    print(json.dumps(fields), flush=True)


def load_config(env: Mapping[str, str]) -> dict:
    """Fail fast: a service with missing configuration must not start half-working."""
    app_env = env.get("APP_ENV", "").strip()
    if not app_env:
        raise ConfigError("APP_ENV is required (for example: local, lab)")

    dep_host = env.get("DEPENDENCY_HOST", "").strip()
    dep_port_raw = env.get("DEPENDENCY_PORT", "").strip()
    dep_port = None
    if dep_host:
        try:
            dep_port = int(dep_port_raw)
        except ValueError:
            raise ConfigError("DEPENDENCY_PORT must be an integer when DEPENDENCY_HOST is set") from None

    return {
        "app_env": app_env,
        "git_sha": env.get("GIT_SHA", "unknown"),
        "image_digest": env.get("IMAGE_DIGEST", "unknown"),
        "dep_host": dep_host or None,
        "dep_port": dep_port,
    }


def create_app(env: Mapping[str, str] | None = None) -> FastAPI:
    cfg = load_config(os.environ if env is None else env)
    started_at = datetime.now(timezone.utc).isoformat()
    app = FastAPI(title="azureboat-smoke", docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def access_log(request: Request, call_next):
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        start = time.perf_counter()
        response = await call_next(request)
        response.headers["x-request-id"] = request_id
        log(
            event="request",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            duration_ms=round((time.perf_counter() - start) * 1000, 1),
            request_id=request_id,
        )
        return response

    @app.get("/healthz")
    def healthz():
        """Liveness: the process is up. Deliberately checks no dependency."""
        return {"status": "ok"}

    @app.get("/readyz")
    def readyz():
        """Readiness: can this instance do its job? Checks the optional TCP dependency."""
        if cfg["dep_host"]:
            try:
                with socket.create_connection((cfg["dep_host"], cfg["dep_port"]), timeout=2):
                    pass
            except OSError as exc:
                return JSONResponse(
                    status_code=503,
                    content={
                        "status": "not_ready",
                        "reason": f"dependency {cfg['dep_host']}:{cfg['dep_port']} unreachable: {type(exc).__name__}",
                    },
                )
        return {"status": "ready"}

    @app.get("/version")
    def version():
        """What is running? Used to prove which build and image is deployed."""
        return {
            "git_sha": cfg["git_sha"],
            "image_digest": cfg["image_digest"],
            "app_env": cfg["app_env"],
            "started_at": started_at,
        }

    return app


if __name__ == "__main__":
    import uvicorn

    try:
        application = create_app()
    except ConfigError as exc:
        log(event="startup_failed", error=str(exc))
        sys.exit(1)
    port = int(os.environ.get("PORT", "8000"))
    log(event="starting", port=port)
    uvicorn.run(application, host="0.0.0.0", port=port, access_log=False)
