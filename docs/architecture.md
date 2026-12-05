# AzureBoat — architecture

> Target design. Nothing below is deployed yet; `docs/status.md` says what is.
> Full rationale: blueprint sections 4, 6, 7 and amendments A1–A6 (section 3.1).

## Target (end of AB6)

```mermaid
flowchart LR
  dev[Developer<br/>Windows + WSL2, Docker, Terraform] -->|git push / PR| gh[GitHub repo]
  gh --> ci[CI<br/>tests · build · Trivy · Gitleaks · terraform validate]
  ci -->|main only| ghcr[(GHCR<br/>image@sha256)]
  gh --> cd[deploy.yml<br/>plan → approval → apply saved plan → verify]
  cd -->|OIDC| entra[Entra ID<br/>user-assigned managed identities]
  entra -->|RBAC, lab RG scope| arm[Azure Resource Manager]
  cd -.->|state + saved plans, Entra auth| st[(Storage account<br/>rg-azureboat-tfstate)]
  subgraph rg[rg-azureboat-lab — created by bootstrap, never by the workload]
    subgraph vnet[VNet — from AB5]
      env[Container Apps environment<br/>Consumption]
      smoke[smoke app — external]
      fe[payrail-frontend — external]
      be[payrail-backend — internal]
      pg[(PostgreSQL Flexible B1ms<br/>private access — AB6)]
    end
    law[Log Analytics<br/>daily cap]
  end
  ghcr --> env
  fe --> be --> pg
  env --> law
```

## Stages

| Stage | Adds | Why this order |
|---|---|---|
| AB3 | Lab RG (bootstrap), Log Analytics (capped), environment without custom VNet, smoke app | Fastest cheap working deployment; app problems separated from network problems |
| AB4 | State RG + storage, plan/deploy identities, federated credentials, role assignments, remote state | CI/CD needs remote state and an identity |
| AB5 | VNet, `/27` delegated subnet + NSG, new environment | An environment's network type can't change after creation, so this is a planned recreate |
| AB6 | PostgreSQL in delegated `/28`, private DNS zone, PayRail apps | Real workload on a validated foundation |

## Key decisions

| Topic | Decision | ADR |
|---|---|---|
| Compute and registry | Container Apps (Consumption) + GHCR, deploy by digest | ADR-001 |
| Cloud identity | User-assigned managed identities with GitHub OIDC federation; no stored secrets | ADR-002 |
| CI vs CD | Separate workflows; PRs never get Azure tokens; approved, serialized deployments | ADR-003 |
| Resource group lifecycle | Bootstrap owns RGs and role assignments; workload teardown empties the RG but keeps it | ADR-004 |

## Security decisions (built into engineering, not a separate track)

| Risk | Control | Milestone |
|---|---|---|
| Leaked cloud credentials | OIDC only; IDs stored as repo variables, not secrets | AB4 |
| PR code reaching Azure | PR jobs: `contents: read`, no `id-token`, no environment | AB2/AB4 |
| Over-privileged pipeline | RG-scoped roles; pipeline cannot assign roles; plan identity read-only | AB4 |
| Reviewed plan ≠ applied plan | Saved plan in private blob, hash-checked, stale plans refused | AB4 |
| Shell injection through inputs | Regex-validated inputs passed via `env:`; actionlint + ShellCheck | AB2/AB4 |
| Concurrent deploy/rollback/teardown | Shared concurrency group `azureboat-lab`, `queue: max` | AB4/AB8 |
| State exposure | Private storage, Entra auth, never uploaded to GitHub | AB4 |
| Wrong image running | Digest pinning; verification from Azure metadata + app | AB3/AB4 |
| Secrets in Git | Gitleaks; `.gitignore`; synthetic examples only | AB0+ |
| Public database | Private access, delegated subnet | AB6 |
| Cost runaway | Scale to zero, log cap, budget alerts, teardown checks | All |
