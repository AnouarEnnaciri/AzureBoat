# AzureBoat

AzureBoat provisions, deploys, verifies, rolls back and removes a containerized application on Azure
Container Apps. Terraform describes the infrastructure, GitHub Actions runs every operation with
short-lived OIDC credentials, and a small web dashboard shows the state of the lab and its run history.

Dashboard: https://azureboat.pages.dev (public, read-only)

![AzureBoat dashboard showing the lab offline, in read-only mode](assets/dashboard.png)

## Architecture

```mermaid
flowchart LR
  user([Browser]) --> pages["Cloudflare Pages<br/>React app + Functions API"]
  pages -- "sign-in" --> oauth["GitHub OAuth"]
  pages -- "REST API" --> gha["GitHub Actions<br/>deploy, rollback, teardown, status"]
  gha -- "OIDC" --> entra["Managed identities<br/>plan, deploy (RBAC)"]
  entra --> aca["Azure Container Apps<br/>+ Log Analytics"]
  gha -- "Terraform state, saved plans" --> storage["Azure Storage"]
  ghcr["GHCR images, by digest"] --> aca
  aca -- "TLS" --> neon[("Neon PostgreSQL")]
```

The dashboard never talks to Azure. It reads workflow runs and job logs from the GitHub API, and the
`status` workflow publishes a sanitized snapshot of the lab after each operation and every six hours.

## Capabilities

- Deployment from a saved Terraform plan that is hash-checked and applied only after approval.
- Post-deployment verification of image digests, revision health, traffic, endpoints and Terraform drift.
- Rollback to a previous digest, with an optional immediate traffic shift. A failed release requests it automatically.
- Teardown with a check that the lab resource group is empty and role assignments are unchanged.
- Two workloads: a FastAPI smoke service, and optionally PayRail (Spring Boot API and web frontend) backed by Neon.
- Dashboard: lab state with its age, run history, phases, sanitized logs and a modelled cost estimate.

## Stack

| Area | Technology |
|---|---|
| Infrastructure | Terraform 1.17 (azurerm, azapi), Azure Container Apps, Log Analytics, Azure Storage |
| Delivery | GitHub Actions, GHCR, Trivy, Gitleaks, actionlint, ShellCheck |
| Dashboard | React, TypeScript, Tailwind CSS, Vite, Cloudflare Pages Functions, Vitest |
| Applications | FastAPI (Python 3.12), PayRail images (Spring Boot), PostgreSQL on Neon |

## Repository layout

```text
app/                 smoke service, Dockerfile, tests
dashboard/           web app (src/), API (functions/), shared logic, tests
infra/bootstrap/     owner-run: resource groups, state storage, identities, role assignments
infra/envs/lab/      the lab environment
infra/modules/       container_app, network, postgres
.github/workflows/   ci, deploy, rollback, release (shared), teardown, status
scripts/             verification, rollback, teardown and local rehearsal scripts, with tests
ops/                 Log Analytics queries, PayRail configuration
```

## Running locally

None of this needs an Azure account.

```bash
cd app && pip install -r requirements-dev.txt && pytest -q
```

```bash
./scripts/local-smoke.sh                      # build and check the smoke image (Docker)
./scripts/payrail-local.sh                    # PayRail with PostgreSQL in Docker
python -m unittest discover -s scripts/tests  # script tests (needs bash and jq)
```

```bash
cd dashboard && npm ci && npm test && npm run build
npm run preview:api                           # serves the app and API on localhost
```

The preview needs a `dashboard/.dev.vars` file (ignored by Git) with `GH_PAT`. `SIMULATE=1` and
`DEV_BYPASS=1` enable simulated states and skip sign-in; both are honoured on localhost only.

The smoke service requires `APP_ENV` and exposes `/healthz`, `/readyz` and `/version`. `PORT` (default 8000),
`DEPENDENCY_HOST` and `DEPENDENCY_PORT` are optional.

## Setting up the Azure side

These steps create billable-capable resources. Prerequisites: Azure CLI, Terraform 1.17, a GitHub repository.

1. Run the `deploy` workflow once. It prints the job's OIDC subject and stops at the configuration check.
2. Copy `infra/bootstrap/terraform.tfvars.example` to `terraform.tfvars`, set the subject, and apply `infra/bootstrap`.
   Its state stays local.
3. Create the GitHub Environments `lab-plan` and `lab`, both restricted to `main`, with a required reviewer on `lab`.
   Each holds `AZURE_CLIENT_ID` of its identity.
4. Add the repository secrets `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID`, and the variables
   `AZURE_TFSTATE_ACCOUNT`, `AZURE_PLAN_PRINCIPAL_ID`, `AZURE_DEPLOY_PRINCIPAL_ID` and `LAB_EXPIRES`.
   Optional: `LAB_PLAN_EXTRA_ROLE`, `LAB_ENABLE_VNET`, secret `LAB_ALERT_EMAIL`.
5. The PayRail demo also needs the Neon connection secrets named in `.github/workflows/release.yml`.

## Operating

All operations are manual workflows on `main`:

| Workflow | Input | Effect |
|---|---|---|
| `deploy` | image digest, optional PayRail digests | plan, approve, apply, verify |
| `rollback` | digest to return to | same release path; `shift_traffic_first` moves traffic first |
| `teardown` | `destroy-lab` | destroy plan, approve, apply, check |
| `status` | none | read-only snapshot of the lab |

A rollback restores images only. Database migrations move forward, so it is safe only while the previous
backend works with the migrated schema. After a teardown, run `scripts/teardown-check.sh` locally for the
subscription-wide check; it needs `PLAN_PRINCIPAL_ID`, `DEPLOY_PRINCIPAL_ID` and `STATE_ACCOUNT`.

Logs go to Log Analytics; run the saved queries with `scripts/kql.sh ops/kql/<query>.kql`.

### Dashboard hosting

Deploy `dashboard/` to Cloudflare Pages with `npm run build` followed by `npx wrangler pages deploy`.
Plain variables are in `wrangler.toml`. Set these as Pages secrets:

| Secret | Purpose |
|---|---|
| `GH_PAT` | fine-grained token for this repository only: Actions, plus Deployments for approvals |
| `GH_OAUTH_CLIENT_SECRET` | GitHub OAuth app; callback `/api/auth/callback` |
| `SESSION_SECRET` | at least 32 random characters |
| `DASHBOARD_CRED_KEY` | optional; same value as the `lab-plan` secret, to show demo credentials |

The dashboard is read-only unless `READ_ONLY` is exactly `0` and `WRITES_UNTIL` is a future time, so a
forgotten write window closes by itself. A read-only installation only needs read access on the token.

## Security model

- No client secrets for Azure. Two user-assigned identities are federated with GitHub Environments: the plan
  identity has `Reader` on the lab group; the deploy identity has `Contributor` on it. Neither can assign roles.
- Both can read and write the state and plan containers, which locking requires. A compromised plan job could
  damage state; blob versioning and soft delete allow recovery, and the apply job rejects a plan whose hash
  differs from the one recorded.
- Pull requests receive no Azure token. Saved plans and state are never uploaded to GitHub, and Terraform
  output is redacted before it reaches public logs.
- Third-party actions are pinned to commit SHAs. Images are deployed by digest.
- Dashboard: only the configured GitHub account can sign in. Sessions are signed, `HttpOnly` cookies; writes
  also require a same-origin custom header, fresh prerequisite checks and an operation lock. Responses carry a
  content security policy. The GitHub token stays server-side.

## Cost

- The lab is created on demand and destroyed afterwards. Container Apps use the Consumption plan and scale to
  zero; Log Analytics ingestion is capped at 0.1 GB per day.
- The state storage account stays between sessions and costs a fraction of a cent per month at this size.
- Cloudflare Pages and Neon are used on their free plans.
- The optional VNet environment adds a load balancer and public IPs that are billed while it exists.
- The cost shown by the dashboard is modelled from list prices, not read from Azure billing.

## Validation

Run against Azure:

- Smoke service: deploy, verify, drift detection, stale-plan refusal, state locking, rollback with traffic shift
  and teardown.
- PayRail with Neon: deploy from scratch, end-to-end API checks, version change, rollback of both applications
  and teardown. A malformed or unknown digest is rejected before planning.

Run in production:

- Dashboard hosting on Cloudflare Pages and GitHub OAuth sign-in.

Tested locally and in CI only:

- Dashboard operations and security controls, against a mocked GitHub API.

## Known limitations

- The full lifecycle started from the browser (deploy, rollback, teardown) has not been validated in production.
- Approval from the dashboard, the token permissions it needs, and the encrypted demo credentials have not been
  verified end to end.
- The automatic rollback request has not been exercised by a real application failure. It fired once during a
  smoke service drill after a transient Azure error, and has not run with PayRail.
- VNet integration (`enable_vnet`, off by default) does not work in the subscription used: environment creation
  fails with `ManagedEnvironmentInvalidNetworkConfiguration`. The private PostgreSQL mode depends on it and has
  not been applied.
- The restart alert is written but has not been applied.
- `plan` always proposes re-sending the HTTP probe transport because of how azurerm reads it back. The drift
  check accepts exactly that difference.
- This is not a production system.
