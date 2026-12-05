# AzureBoat

Provisioning, delivering, operating and recovering a containerized application on **Microsoft Azure**
with **Terraform**, **Azure Container Apps** and **GitHub Actions** (OIDC, no stored cloud secrets).

> **Status:** local foundation and CI are complete. Nothing is deployed to Azure yet.
> This README only describes what has been built and verified.

## Status

| Capability | Status |
|---|---|
| Smoke-test application in Docker (non-root, fail-fast config) | Done |
| CI: tests, image build + smoke run, Trivy, Gitleaks, Terraform validation, GHCR publish by digest | Done |
| Branch protection on `main` (all CI gates required) | Done |
| Terraform-provisioned Azure Container Apps deployment | Planned |
| GitHub Actions → Azure via OIDC, approved and verified deployments | Planned |
| VNet, subnet, NSG | Planned |
| Real workload (Spring Boot + private PostgreSQL) | Planned |
| Observability, rollback, destroy/recreate | Planned |

## Repository layout

```text
app/                 smoke-test service (FastAPI), Dockerfile, unit tests
scripts/             local-smoke.sh: build, run and assert the container
infra/envs/lab/      Terraform root for the lab environment
.github/workflows/   ci.yml
.github/             dependabot.yml (actions, pip, docker)
```

## Smoke-test application

| Endpoint | Purpose |
|---|---|
| `GET /healthz` | Liveness: the process is up. Never checks dependencies. |
| `GET /readyz` | Readiness: 503 if the optional TCP dependency is unreachable. |
| `GET /version` | `app_env`, `git_sha`, `image_digest`. |

Configuration (environment variables):

| Variable | Required | Notes |
|---|---|---|
| `APP_ENV` | yes | The app refuses to start without it. |
| `PORT` | no | Default `8000`. Must match the container/ingress target port. |
| `DEPENDENCY_HOST`, `DEPENDENCY_PORT` | no | TCP dependency checked by `/readyz`. |
| `GIT_SHA`, `IMAGE_DIGEST` | no | Reported by `/version`. |

Logs are one JSON object per line on stdout. The image runs as UID 10001.

### Run locally

```bash
cd app && pip install -r requirements-dev.txt && pytest -q   # unit tests
./scripts/local-smoke.sh                                      # build, run, assert (needs Docker)
```

## CI (`.github/workflows/ci.yml`)

Runs on every pull request and on pushes to `main`. It has no Azure access.

| Job | What it checks |
|---|---|
| app tests | `pytest` |
| image build, scan, smoke | builds the image, runs `local-smoke.sh`, Trivy image scan (fixable HIGH/CRITICAL fail the build) |
| terraform validate and config scan | `terraform fmt -check`, `init -backend=false`, `validate`, `trivy config` |
| secret scan | Gitleaks over the full history |
| publish image to GHCR | `main` only, after all gates: pushes `sha-<commit>` and records the digest |

Design choices:

- Default `GITHUB_TOKEN` permission is `contents: read`. Only the publish job gets `packages: write`, and it
  never runs on pull requests. No job requests `id-token`.
- Third-party actions are pinned to full commit SHAs and updated by Dependabot. Trivy and Gitleaks are
  installed from pinned release tarballs verified by SHA-256 instead of marketplace actions, which removes
  exposure to tag hijacking.
- Images are deployed by digest (`image@sha256:…`), so what CI scanned is exactly what runs and rollback is exact.

Published image: `ghcr.io/anouarennaciri/azureboat-smoke` (public).

## Target architecture

- **Compute and registry:** Azure Container Apps (Consumption, scale to zero) with images from GHCR,
  deployed by digest.
- **Identity:** user-assigned managed identities federated with GitHub OIDC; a read-only plan identity and a
  deploy identity scoped to the lab resource group. No client secrets, and the pipeline cannot grant roles.
- **CI/CD separation:** pull requests never receive Azure tokens. Deployments are manual, `main` only:
  saved plan → approval → apply of exactly that plan → verification. Deploy, rollback and teardown share one
  concurrency group.
- **State:** Terraform remote state in a private storage account with Entra authentication; never uploaded
  to GitHub.
- **Resource groups:** created once by a bootstrap configuration together with role assignments. Workload
  teardown empties the lab group but keeps it, so the pipeline can always recreate the environment.
- **Networking (later):** VNet with a delegated subnet and NSG; PostgreSQL Flexible Server with private access.

## Cost discipline

Runs on a student credit with a hard limit of zero personal spending and a project budget of at most
US$10. Every cloud change states expected cost, resources, teardown procedure and post-teardown checks
before anything is provisioned. Container Apps scale to zero and Log Analytics has a daily cap.

## Principles

- Nothing is called deployed, tested or measured without a dated run and real output.
- No credentials, tokens, Terraform state or account identifiers are committed.
- This is a learning and portfolio project, not a production system.
