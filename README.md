# AzureBoat

Provisioning, delivering, operating and recovering a containerized application on **Microsoft Azure**
with **Terraform**, **Azure Container Apps** and **GitHub Actions** (OIDC, no stored cloud secrets).

> **Status: AB0 in progress. Nothing is deployed yet.**
> This README only describes what has actually been built and verified. Plans live in
> [`AzureBoat_Master_Blueprint_V3.0.md`](AzureBoat_Master_Blueprint_V3.0.md); progress lives in
> [`docs/status.md`](docs/status.md).

## The engineering question

How can I reliably deliver and operate a real software application on Azure using Infrastructure as Code,
automated pipelines and sound engineering practices?

## What this project will demonstrate

| Capability | Milestone | Status |
|---|---|---|
| Local container foundation (Linux, Docker, smoke-test app) | AB1 | Not started |
| CI: tests, image build, Trivy + Gitleaks, Terraform validation, GHCR by digest | AB2 | Not started |
| Terraform-provisioned Azure Container Apps deployment | AB3 | Not started |
| GitHub Actions → Azure via OIDC, approved and verified deployments | AB4 | Not started |
| VNet, subnet, NSG | AB5 | Not started |
| Real workload: PayRail (Spring Boot + private PostgreSQL) | AB6 | Not started |
| Observability and troubleshooting runbooks | AB7 | Not started |
| Rollback, recovery, destroy/recreate | AB8 | Not started |

## Repository layout (grows milestone by milestone)

```text
docs/
  architecture.md     target architecture, decisions, security decisions
  cost-model.md       credit budget, estimates vs observed costs
  status.md           milestone tracker (date, commit, evidence)
  decisions/          short architecture decision records (ADRs)
  runbooks/           step-by-step procedures and troubleshooting write-ups
```

## Cost discipline

Runs on Azure for Students credits with a hard rule of 0 MAD personal spending and an AzureBoat credit
budget of at most US$10. Every cloud milestone states expected cost, resource inventory, teardown procedure
and post-teardown verification **before** anything is provisioned. See [`docs/cost-model.md`](docs/cost-model.md).

## Honesty rules

- Nothing is called "deployed", "tested" or "measured" without a dated run, a commit and real output.
- No real credentials, tokens, Terraform state or account identifiers are ever committed.
- This is a learning and portfolio project, not a production system.
