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
- **Symptom (observed):** _
- **Investigate:** `docker ps -a`, `docker logs drill`, `docker inspect drill --format "{{.State.ExitCode}}"`
- **Cause (observed):** _
- **Fix:** add `-e APP_ENV=local`
- **Validate:** `curl http://127.0.0.1:18000/healthz` returns 200

## Drill 2 — wrong port

- **Inject:** run with `-e APP_ENV=local -e PORT=9000 -p 127.0.0.1:18000:8000`
- **Symptom (observed):** _ (the container is "Up", yet `curl` fails)
- **Investigate:** `docker logs drill` (which port does the app say it listens on?), `docker port drill`
- **Cause (observed):** _
- **Fix:** make the published container port match the app port (`-p 127.0.0.1:18000:9000`, or drop `PORT`)
- **Validate:** `curl` returns 200

## Drill 3 — unreachable dependency

- **Inject:** `-e APP_ENV=local -e DEPENDENCY_HOST=host.docker.internal -e DEPENDENCY_PORT=5999 -p 127.0.0.1:18000:8000`
- **Symptom (observed):** `/healthz` -> _ ; `/readyz` -> _
- **Investigate:** `curl -i http://127.0.0.1:18000/readyz`, `docker logs drill`
- **Cause (observed):** _ ; why is `/healthz` still 200, and why is that the right design?
- **Fix:** start something listening on 5999 (for example `python -m http.server 5999` on the host) or remove the variables
- **Validate:** `/readyz` -> 200

## Debrief

- What is the difference between "container is running" and "service is reachable"?
- Which command told you the most in each drill?
