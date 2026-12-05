# AB1 — local fault drills

Purpose: practice reading symptoms and finding the cause with real commands, before any cloud is involved.
Each drill is run by **you**. Write what you actually saw, not what you expect.

Common setup (PowerShell; Docker Desktop must be running):

```powershell
docker build -t azureboat-smoke:local app
```

For each drill: **Inject → Symptom → Investigate → Cause → Fix → Validate**. Clean up with
`docker rm -f drill` between drills.

## Drill 1 — missing required configuration

- **Inject:** `docker run --name drill -p 127.0.0.1:18000:8000 azureboat-smoke:local` (no `APP_ENV`)
- **Symptom (observed 2026-12-05):** the container exited immediately; the terminal printed one JSON line `{"event": "startup_failed", "error": "APP_ENV is required (for example: local, lab)"}`.
- **Investigate:** `docker ps -a`, `docker logs drill`, `docker inspect drill --format "{{.State.ExitCode}}"` (exit code not captured in this run; the app exits with 1 by design)
- **Cause (observed):** the required setting `APP_ENV` was not passed; the app refuses to start without it.
- **Fix:** add `-e APP_ENV=local`
- **Validate (observed):** `HTTP/1.1 200 OK`, `{"status":"ok"}`, and a `request` log line with status 200.
- **Side lesson (observed):** calling `curl` immediately after `docker run -d` returned `curl: (52) Empty reply from server` because the app had not finished starting. Retrying a few seconds later worked. Scripts must wait and retry, not call once.

## Drill 2 — wrong port

- **Inject:** run with `-e APP_ENV=local -e PORT=9000 -p 127.0.0.1:18000:8000`
- **Symptom (observed):** `docker ps` showed the container `Up` with `127.0.0.1:18000->8000/tcp`, yet `curl` returned `Empty reply from server`, 39 seconds after start (so not a startup race).
- **Investigate:** `docker logs drill` (which port does the app say it listens on?), `docker port drill`
- **Cause (observed):** the log line `Uvicorn running on http://0.0.0.0:9000` showed the app listening on 9000 while Docker forwarded to 8000, where nothing listened.
- **Fix:** make the published container port match the app port (`-p 127.0.0.1:18000:9000`, or drop `PORT`)
- **Validate (observed):** with `-p 127.0.0.1:18000:9000`, `curl` returned `HTTP/1.1 200 OK`.
- **Azure mapping:** the same mistake in Container Apps is an ingress `target_port` that differs from the port the app listens on.

## Drill 3 — unreachable dependency

- **Inject:** `-e APP_ENV=local -e DEPENDENCY_HOST=host.docker.internal -e DEPENDENCY_PORT=5999 -p 127.0.0.1:18000:8000`
- **Symptom (observed):** `/healthz` -> 200 `{"status":"ok"}`; `/readyz` -> 503 `{"status":"not_ready","reason":"dependency host.docker.internal:5999 unreachable: ConnectionRefusedError"}`
- **Investigate:** `curl -i http://127.0.0.1:18000/readyz`, `docker logs drill`
- **Cause (observed):** nothing was listening on port 5999 of the host (`ConnectionRefusedError`, i.e. refused rather than timed out). `/healthz` stays 200 because liveness must only say "the process is alive"; if it checked the dependency, a platform restarting on liveness failure would restart a healthy container during a dependency outage.
- **Fix:** start something listening on 5999 (for example `python -m http.server 5999` on the host) or remove the variables
- **Validate:** `/readyz` -> 200

## Debrief

- What is the difference between "container is running" and "service is reachable"?
- Which command told you the most in each drill?
