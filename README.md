# AzureBoat

Provisioning, delivering, operating and recovering a containerized application on **Microsoft Azure**
with **Terraform**, **Azure Container Apps** and **GitHub Actions** (OIDC, no stored cloud secrets).

> **Status:** local foundation, CI, the Terraform deployment and the OIDC deploy/teardown pipeline have run
> against Azure; the lab is torn down between sessions. The VNet integration is written but off by
> default: creating a VNet-integrated environment fails in the current subscription.
> This README describes what has been built and says what has not run.

## Status

| Capability | Status |
|---|---|
| Smoke-test application in Docker (non-root, fail-fast config) | Done |
| CI: tests, image build + smoke run, Trivy, Gitleaks, Terraform validation, GHCR publish by digest | Done |
| Branch protection on `main` (all CI gates required) | Done |
| Terraform-provisioned Azure Container Apps deployment (applied, verified, destroyed) | Done |
| Remote Terraform state, OIDC identities, approved deploy/teardown workflows | Done |
| VNet, delegated subnet, NSG, VNet-integrated environment | Written; off by default (`enable_vnet`), environment creation fails on Azure, cause not established |
| Real workload (Spring Boot + private PostgreSQL) | Planned |
| Rollback (automatic request on failed verify, emergency traffic shift), multiple revision mode | Done: rollback drills and timed destroy/recreate run on Azure |
| Observability | Planned |

## Repository layout

```text
app/                 smoke-test service (FastAPI), Dockerfile, unit tests
scripts/             local-smoke.sh, payrail-local.sh, verify-deploy.sh, shift-traffic.sh, request-rollback.sh, kql.sh, inventory.sh, teardown-check.sh
ops/kql/             saved Log Analytics queries
ops/payrail/         PayRail frontend nginx template, one-off database bootstrap SQL
infra/bootstrap/     owner-run: resource groups, state storage, GitHub identities, role assignments
infra/envs/lab/      lab environment: Log Analytics, network, Container Apps environment, smoke app
infra/modules/       container_app (digest-pinned image, ingress, probes, scaling, secrets), network (VNet, subnets, NSG), postgres (private flexible server)
.github/workflows/   ci.yml, deploy.yml, rollback.yml, release.yml (shared by both), teardown.yml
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
| Storage account `stazboattf<suffix>` | Containers `tfstate` and `plans`. Entra ID only (Shared Key off, so no account-key SAS), TLS 1.2, private, blob versioning, plans auto-deleted after a day. |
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
- It cannot mint SAS tokens: Shared Key is off (no account-key SAS), and requesting a user delegation key
  (`generateUserDelegationKey`) is an account-level action that container-scoped role assignments do not
  grant. Its access ends when its Entra access token expires.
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

`deploy.yml` (manual, `main` only, input `image_digest` = `sha256:<64 hex>` from the CI publish summary)
runs the release path in `release.yml`:

1. **validate**: checks the input format and that the digest exists in GHCR. No Azure access.
2. **plan** (Environment `lab-plan`, plan identity): `terraform plan -out`, plan text and SHA-256 in the job
   summary (subscription and tenant IDs redacted), plan file stored in the private `plans` container,
   never as a GitHub artifact.
3. **apply** (Environment `lab`, owner approval, deploy identity): downloads that plan, refuses it if the
   hash differs, applies it without re-planning. A stale plan is refused by Terraform. The blob is deleted.
4. **verify** (plan identity): `verify-deploy.sh`, then an idempotence plan checked by
   `check-plan-drift.py`, which tolerates only the known probe-transport read-back (below).
5. **request rollback** (deploy only): if the apply started and then it or the verification failed, it
   dispatches `rollback.yml` with the digest that was running before (recorded by the plan job).

`rollback.yml` (manual or dispatched by a failed deploy, input `image_digest`) runs the same release path
with that digest and never triggers another rollback. With `shift_traffic_first`, an approved job first
moves all traffic to the newest active revision that already runs the digest (`scripts/shift-traffic.sh`,
the only manual traffic change allowed) and checks `/version`; the release then makes Terraform and Azure
agree again. The app uses multiple revision mode, so earlier revisions stay active at 0 % traffic and scale
to zero. Multiple revision mode needs a standard environment: the environment is created with `azapi` and
`environmentMode = "WorkloadProfiles"`, because without that field Azure created Express environments here,
which reject it (`ExpressMultiRevisionModeNotSupported`). A rollback restores the image only: database or other state changes made by the failed release
are not undone.

`teardown.yml` (manual, `main` only, input must be exactly `destroy-lab`): saved destroy plan → approval →
apply → `teardown-check.sh` scoped to the lab group.

The first `deploy` run, before the bootstrap exists, prints the job's OIDC subject and then stops at the
configuration check; that subject is what the bootstrap's federated credentials use.

Nothing sensitive reaches public logs or artifacts: no workflow uploads GitHub artifacts (CI fails if one
does); saved plans live only in the private `plans` container; the plan text shown is `terraform show`, which
masks values marked sensitive (for example the Log Analytics keys); the JSON plan used for the drift check,
which does contain sensitive values, stays in the runner's temporary directory and only resource addresses
are printed; subscription and tenant IDs are GitHub secrets (masked in logs) and redacted from the summary;
Terraform output passes through `scripts/redact-arm-ids.sh`, which also removes the truncated subscription IDs
of progress lines that masking misses.

Deploy, rollback and teardown share the concurrency group `azureboat-lab` with `queue: max`: runs wait in
order and none is dropped (a dispatched rollback waits for the failed deploy run to finish). `release.yml`
declares no group: a called workflow in its caller's group would deadlock. Pull requests never get an Azure token. User input reaches scripts only through `env:`.

GitHub configuration (no client secret anywhere):

| Kind | Name | Value |
|---|---|---|
| Environment | `lab-plan` | Deployment branch `main`; secret `AZURE_CLIENT_ID` = plan identity |
| Environment | `lab` | Deployment branch `main`; required reviewer; secret `AZURE_CLIENT_ID` = deploy identity |
| Repository secret | `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` | Identifiers, stored as secrets so public run logs mask them |
| Repository secret | `LAB_ALERT_EMAIL` | Optional: restart alert recipient (a Terraform variable marked sensitive) |
| Repository variable | `AZURE_TFSTATE_ACCOUNT` | Bootstrap output `tfstate_storage_account` |
| Repository variable | `LAB_EXPIRES` | `YYYY-MM-DD` review date for lab tags |
| Repository variable | `AZURE_PLAN_PRINCIPAL_ID`, `AZURE_DEPLOY_PRINCIPAL_ID` | Bootstrap outputs; teardown checks the exact role assignments |
| Repository variable | `LAB_PLAN_EXTRA_ROLE` | Optional: name of the custom plan refresh role, once it exists |

## Networking (optional, not yet working on Azure; not needed for the PayRail demo)

`enable_vnet` (default `false`) places the environment in a VNet. Without it the lab deploys the validated
non-VNet configuration. With it, environment creation in the current subscription fails with
`ManagedEnvironmentInvalidNetworkConfiguration` ("the virtual network could not be found") although the VNet
and delegated subnet exist; the cause is not established. Subnet prefix format is ruled out.

| Resource | Setting |
|---|---|
| `vnet-azureboat-lab-frc` | `10.70.0.0/16` |
| `snet-aca` | `10.70.0.0/27`, delegated to `Microsoft.App/environments` |
| `nsg-azureboat-lab-aca-frc` | Inbound: load balancer probes. Outbound: subnet internal, Microsoft Container Registry, Azure Front Door, Azure DNS. Default rules are kept, so GHCR pulls work. |
| `cae-azureboat-lab-frc` | VNet-integrated (external ingress, Consumption profile only) |

- The subnet is written with the `azapi` provider, which keeps the singular `addressPrefix` (azurerm 5.x
  only sends `addressPrefixes`).
- An environment's network type cannot change, so moving into the VNet replaces the environment and the app
  (planned downtime). Creating the new one next to the old one is not possible here: the subscription allows
  one Container Apps environment in the region.
- The NSG does not restrict public ingress: an external environment receives it through a platform-managed
  load balancer, not through the subnet.
- The platform creates `rg-azureboat-lab-infra-frc` with a Standard load balancer and two public IPs. They
  are **billed while the environment exists, even with the app scaled to zero** (about US$0.035/h at list
  price). The pipeline identities cannot see that group, so after a teardown run the full local
  `teardown-check.sh`, which fails if it still exists.
- Fault drill variables: `dependency_host`/`dependency_port` (checked by `/readyz`) and
  `block_outbound_https` (NSG denies outbound TCP 443 to the internet; needs `enable_vnet`).

## PayRail (on demand, off by default)

`payrail_mode` selects the deployment: `off` (default, smoke app only), `demo` or `private`.

| | `demo` | `private` |
|---|---|---|
| Environment | the validated non-VNet environment | VNet environment (not working in the current subscription) |
| Database | Neon Free PostgreSQL branch, TLS with certificate and host name verification | Azure PostgreSQL flexible server, private access, private DNS (cloud validation pending) |
| Run it | `deploy.yml` with `payrail_mode: demo` and the two image digests | local Terraform apply only |

Both modes run the backend (internal ingress) and the frontend (external ingress) from images pinned by digest.
Database credentials are secrets of the GitHub Environments and Container Apps secrets, never plain environment
values, plan output or logs; demo-user passwords are random per deployment. Apps scale to zero unless
`payrail_min_replicas` is 1 for an active demo. Data is synthetic. `teardown.yml` removes everything Azure-side; the
Neon branch is external and is reset by its owner.

- `scripts/verify-payrail.sh` (run by the pipeline after a deployment, repeatable): health through the frontend,
  TLS verification, authentication, role-protected `/api/ops` and `/actuator` endpoints, a CSRF-protected transfer,
  idempotent replay, balance deltas. `scripts/verify-payrail-apps.sh` checks digests, revisions and ingress exposure.
- `scripts/payrail-local.sh` runs the same verification against the published images with Docker only (PostgreSQL 17,
  same environment variables and nginx template, Flyway, restart). `scripts/payrail-tls-local.sh` proves the
  certificate and host name verification with a private CA (accepted, wrong host refused, untrusted CA refused).
- Rollback: `rollback.yml` shifts traffic per app and releases the previous digests; a failed release requests it
  automatically, and a failed first PayRail deployment is rolled back by removing PayRail. Database migrations only move
  forward: a rollback is safe only while the previous backend still works with the migrated schema.
- Saved queries `ops/kql/payrail-*.kql`: request statuses, errors with correlation ids, startup and probe failures.

What the Docker rehearsal cannot show (checked only by a real deployment): the Container Apps secret volume holding
the nginx configuration, internal ingress between the two apps, the Neon wake-up time, and the real Azure and Neon
certificates. The private mode additionally needs the VNet, private DNS and the database bootstrap job.

## Observability

The environment sends container output and platform events to Log Analytics (tables
`ContainerAppConsoleLogs_CL` and `ContainerAppSystemLogs_CL`; ingestion capped at 0.1 GB/day). The app logs
one JSON line per request with a `request_id`. Saved queries in `ops/kql/`, run with
`scripts/kql.sh ops/kql/<query>.kql [PT1H]` (read-only):

| Query | Use |
|---|---|
| `requests.kql` | latest requests: path, status, duration, revision, request ID |
| `find-request.kql` | one request by its ID |
| `errors-by-revision.kql` | 4xx/5xx per revision in 5-minute buckets |
| `startup-and-probes.kql` | why a revision is not healthy: probe failures, image pulls, restarts, fail-fast output |
| `revision-timeline.kql` | platform events per revision |
| `ingestion-delay.kql` | time until logs are queryable (observed p95 of 1.5 to 3 minutes) |

Optional alert: if the repository secret `LAB_ALERT_EMAIL` is set, the lab gets an action group and a metric
alert on replica restarts (`RestartCount` > 0 over 5 minutes; written, not yet applied); unset, no alert
resource exists.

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
that the platform-managed network group is gone and no project-tagged resource or group remains besides the lab
and state groups. It needs `PLAN_PRINCIPAL_ID`,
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
- **Networking:** optional VNet with a delegated subnet and NSG; later, PostgreSQL Flexible Server with private access.

## Cost discipline

Runs on a student credit with a hard limit of zero personal spending and a project budget of at most
US$10. Every cloud change states expected cost, resources, teardown procedure and post-teardown checks
before anything is provisioned. Container Apps scale to zero and Log Analytics has a daily cap.

## Principles

- Nothing is called deployed, tested or measured without a dated run and real output.
- No credentials, tokens, Terraform state or account identifiers are committed.
- This is a learning and portfolio project, not a production system.
