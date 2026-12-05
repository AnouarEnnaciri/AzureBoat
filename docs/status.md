# AzureBoat — status

Statuses: `NOT STARTED`, `IN PROGRESS`, `DONE`, `BLOCKED`. Evidence levels: `LOCAL`, `CI`, `AZURE`
(only with date + commit + real output).

| Milestone | Status | Last update | Commit / run | Notes |
|---|---|---|---|---|
| AB0 — Audit, architecture, cost model | IN PROGRESS | 2026-12-05 | — | Foundation files written; account check pending |
| AB1 — Local foundation | NOT STARTED | | | |
| AB2 — CI | NOT STARTED | | | |
| AB3 — Terraform + first Azure deployment | NOT STARTED | | | |
| AB4 — Identity, remote state, CD (OIDC) | NOT STARTED | | | |
| AB5 — Networking | NOT STARTED | | | |
| AB6 — PayRail workload | NOT STARTED | | | |
| AB7 — Observability and troubleshooting | NOT STARTED | | | |
| AB8 — Rollback, recovery, reproducibility | NOT STARTED | | | |
| AB9 — Hardening and release | NOT STARTED | | | |

## AB0 acceptance checklist

- [ ] Local Git repository initialized, first commit made (by the owner)
- [ ] Tool versions recorded (table below)
- [ ] Azure offer type, state and spending limit recorded (no IDs)
- [ ] Remaining credit and expiry recorded
- [ ] Region chosen and checked against restrictions
- [ ] Existing resources (PayRail leftovers) inventoried, with cost and an owner decision
- [ ] Cost model completed from the Azure Pricing Calculator
- [ ] Sensitive-content review clean before any publishing
- [ ] Self-check questions done (see `docs/runbooks/AB0-account-check.md`, section "Explain back")
- [ ] Confirmed: no Azure resource created, modified or deleted during AB0

## Tool versions (owner's machine)

| Tool | Version | Checked |
|---|---|---|
| Windows / WSL | | |
| WSL distribution | | |
| Git | | |
| Docker (client / server) | | |
| Terraform | | |
| Azure CLI | | |
| GitHub CLI | | |
| Python | | |
