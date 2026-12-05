# AzureBoat

Provisioning, delivering, operating and recovering a containerized application on **Microsoft Azure**
with **Terraform**, **Azure Container Apps** and **GitHub Actions** (OIDC, no stored cloud secrets).

> **Status:** local foundation and CI are complete. The Terraform deployment to Azure Container Apps has been
> applied, verified and torn down; nothing is left running between sessions. Continuous deployment with
> OIDC is written but has not run against Azure yet.
> This README only describes what has been built and verified.

## Status

| Capability | Status |
|---|---|
| Smoke-test application in Docker (non-root, fail-fast config) | Done |
| CI: tests, image build + smoke run, Trivy, Gitleaks, Terraform validation, GHCR publish by digest | Done |
| Branch protection on `main` (all CI gates required) | Done |
| Terraform-provisioned Azure Container Apps deployment (applied, verified, destroyed) | Done |
| Remote Terraform state, OIDC identities, deploy/teardown workflows | Written and validated statically; not yet run on Azure |
| VNet, subnet, NSG | Planned |
| Real workload (Spring Boot + private PostgreSQL) | Planned |
| Observability, rollback, destroy/recreate | Planned |

## Repository layout

```text
app/                 smoke-test service (FastAPI), Dockerfile, unit tests
scripts/             local-smoke.sh, verify-deploy.sh, inventory.sh, teardown-check.sh
infra/bootstrap/     owner-run: resource groups, state storage, GitHub identities, role assignments
infra/envs/lab/      lab environment: Log Analytics, Container Apps environment, smoke app
infra/modules/       container_app module (digest-pinned image, ingress, probes, scaling)
.github/workflows/   ci.yml, deploy.yml, teardown.yml
.github/actions/     terraform-azure (OIDC sign-in + terraform init against remote state)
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
| workflow and script lint | `actionlint` (with ShellCheck on every `run:` block), ShellCheck on `scripts/` |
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

## Bootstrap (owner, local, rarely)

`infra/bootstrap` holds everything the pipeline must never be able to change. Its state stays local and
private.

| Resource | Purpose |
|---|---|
| `rg-azureboat-lab-frc` | Workload group. Teardown empties it but keeps it, with its role assignments. |
| `rg-azureboat-tfstate-frc` | State storage and identities. |
| Storage account `stazboattf<suffix>` | Containers `tfstate` and `plans`. Entra ID only (Shared Key off, so no account-key SAS; user delegation SAS remain possible for holders of a blob data role, max 7 days), TLS 1.2, private, blob versioning, plans auto-deleted after a day. |
| `id-azureboat-plan` | Federated with Environment `lab-plan`. `Reader` on the lab group, blob data access to both containers. |
| `id-azureboat-deploy` | Federated with Environment `lab`. `Contributor` on the lab group, blob data access to both containers. |

**The plan identity is read-only on infrastructure, not on state.** `Reader` gives it no write access to
Azure resources, but `Storage Blob Data Contributor` on `tfstate` and `plans` lets it write, overwrite and
delete state and saved plans. It needs this: `terraform plan` takes the state lock (a blob lease, a write),
and the plan job uploads the saved plan. Consequences and limits:

- A compromised plan job could corrupt or delete the state. Blob versioning and 7-day soft delete allow
  recovery, and any resulting change still needs an approved apply.
- It could replace a saved plan blob, but the apply job refuses any file whose SHA-256 differs from the hash
  the plan job reported.
- With that role it could also mint a user delegation SAS (up to 7 days) for state and plans, so a
  compromised job could keep read/write access to them after it ends. Revoke by rotating the user delegation
  keys (`az storage account revoke-delegation-keys`).
- It cannot change Azure resources or grant roles, and only jobs in Environment `lab-plan` on `main` can
  obtain it.

Neither identity can create role assignments. Extra read actions for the plan identity are added only
after a real `AuthorizationFailed` names them (`plan_extra_read_actions`, a custom role, never Contributor).
The storage account allows public network access because GitHub-hosted runners have no fixed addresses;
access still requires an Entra token with a data-plane role.

```bash
cp infra/bootstrap/terraform.tfvars.example infra/bootstrap/terraform.tfvars   # subject prefix from a real token
terraform -chdir=infra/bootstrap init && terraform -chdir=infra/bootstrap apply
```

The federated credential subject is copied from the claim printed by the first `deploy` run ("Show the
OIDC subject of this job"), not guessed: newer repositories use an immutable format that includes owner and
repository IDs.

## Deploy from GitHub Actions

`deploy.yml` (manual, `main` only, input `image_digest` = `sha256:<64 hex>` from the CI publish summary):

1. **validate**: checks the input format and that the digest exists in GHCR. No Azure access.
2. **plan** (Environment `lab-plan`, plan identity): `terraform plan -out`, plan text and SHA-256 in the job
   summary (subscription and tenant IDs redacted), plan file stored in the private `plans` container,
   never as a GitHub artifact.
3. **apply** (Environment `lab`, owner approval, deploy identity): downloads that plan, refuses it if the
   hash differs, applies it without re-planning. A stale plan is refused by Terraform. The blob is deleted.
4. **verify** (plan identity): `verify-deploy.sh`, then an idempotence plan checked by
   `check-plan-drift.py`, which tolerates only the known probe-transport read-back (below).

`teardown.yml` (manual, `main` only, input must be exactly `destroy-lab`): saved destroy plan → approval →
apply → `teardown-check.sh` scoped to the lab group.

The first `deploy` run, before the bootstrap exists, prints the job's OIDC subject and then stops at the
configuration check; that subject is what the bootstrap's federated credentials use.

Nothing sensitive reaches public logs or artifacts: no workflow uploads GitHub artifacts (CI fails if one
does); saved plans live only in the private `plans` container; the plan text shown is `terraform show`, which
masks values marked sensitive (for example the Log Analytics keys); the JSON plan used for the drift check,
which does contain sensitive values, stays in the runner's temporary directory and only resource addresses
are printed; subscription and tenant IDs are GitHub secrets (masked in logs) and redacted from the summary.

Both workflows share the concurrency group `azureboat-lab` with `queue: max`: runs wait in order and none
is dropped. Pull requests never get an Azure token. User input reaches scripts only through `env:`.

GitHub configuration (no client secret anywhere):

| Kind | Name | Value |
|---|---|---|
| Environment | `lab-plan` | Deployment branch `main`; secret `AZURE_CLIENT_ID` = plan identity |
| Environment | `lab` | Deployment branch `main`; required reviewer; secret `AZURE_CLIENT_ID` = deploy identity |
| Repository secret | `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` | Identifiers, stored as secrets so public run logs mask them |
| Repository variable | `AZURE_TFSTATE_ACCOUNT` | Bootstrap output `tfstate_storage_account` |
| Repository variable | `LAB_EXPIRES` | `YYYY-MM-DD` review date for lab tags |
| Repository variable | `AZURE_PLAN_PRINCIPAL_ID`, `AZURE_DEPLOY_PRINCIPAL_ID` | Bootstrap outputs; teardown checks the exact role assignments |
| Repository variable | `LAB_PLAN_EXTRA_ROLE` | Optional: name of the custom plan refresh role, once it exists |

## Run the lab locally (owner)

Prerequisites: Azure CLI signed in, `ARM_SUBSCRIPTION_ID` exported, Terraform 1.17. Never run while a
`deploy` or `teardown` run is active (`gh run list --status in_progress`).

```bash
cp infra/envs/lab/terraform.tfvars.example infra/envs/lab/terraform.tfvars   # set the image digest
terraform -chdir=infra/envs/lab init -backend-config="storage_account_name=<bootstrap output>"
terraform -chdir=infra/envs/lab plan -out=lab.tfplan
terraform -chdir=infra/envs/lab apply lab.tfplan
scripts/verify-deploy.sh ghcr.io/<owner>/azureboat-smoke@sha256:<digest>
terraform -chdir=infra/envs/lab destroy && scripts/teardown-check.sh
```

`verify-deploy.sh` checks Azure metadata first (configured image digest, revision active/healthy/running,
100% traffic, HTTP probes), then the endpoints and the digest reported by `/version`. A successful
`terraform apply` alone proves nothing about the running application. `teardown-check.sh` passes only if the
lab resource group still exists and is empty, and the role assignments made on it are exactly the expected
identity/role pairs (none lost, none added). Run locally (`TEARDOWN_SCOPE=subscription`, the default) it also
checks that each pipeline identity holds exactly its expected role/scope pairs across the subscription and
that no project-tagged resource remains outside the lab and state groups. It needs `PLAN_PRINCIPAL_ID`,
`DEPLOY_PRINCIPAL_ID` and `STATE_ACCOUNT` from the bootstrap outputs.

Known issue: azurerm 5.x reads the HTTP probe transport back as empty, so `plan` always proposes re-sending
`transport = "HTTP"` for both probes. It is harmless; do not add it to `ignore_changes`, because the provider
then sends an empty transport and Azure silently falls back to TCP probes. The pipeline's idempotence check
accepts exactly this difference and nothing else.

## Target architecture

- **Compute and registry:** Azure Container Apps (Consumption, scale to zero) with images from GHCR,
  deployed by digest.
- **Identity:** user-assigned managed identities federated with GitHub OIDC; a plan identity (read-only on infrastructure, read/write on state) and a
  deploy identity scoped to the lab resource group. No client secrets, and the pipeline cannot grant roles.
- **CI/CD separation:** pull requests never receive Azure tokens. Deployments are manual, `main` only:
  saved plan → approval → apply of exactly that plan → verification. Deploy, rollback and teardown share one
  concurrency group.
- **State:** Terraform remote state in a private storage account with Entra authentication (blob lease
  locking, versioning); never uploaded to GitHub.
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
