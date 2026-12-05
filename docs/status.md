# AzureBoat — status

Statuses: `NOT STARTED`, `IN PROGRESS`, `DONE`, `BLOCKED`. Evidence levels: `LOCAL`, `CI`, `AZURE`
(only with date + commit + real output).

| Milestone | Status | Last update | Commit / run | Notes |
|---|---|---|---|---|
| AB0 — Audit, architecture, cost model | DONE | 2026-12-05 | `21e2e07`, `8c7125e` | Acceptance checklist complete; PayRail leftovers kept, review before AB3 |
| AB1 — Local foundation | DONE | 2026-12-05 | `afac58d`…`27dfb03` | LOCAL: image built, smoke script ALL CHECKS PASSED (non-root uid 10001), 3 fault drills recorded, self-check 3/3. Caveat: the 8 unit tests have run only in a sandbox, not yet on the owner machine; first CI run happens in AB2 |
| AB2 — CI | DONE | 2026-12-05 | `7a76479`, `e106dda` | CI: first green `main` run [47555181904](https://github.com/AnouarEnnaciri/AzureBoat/actions/runs/47555181904), published `ghcr.io/anouarennaciri/azureboat-smoke@sha256:472c03cc42ec2ecb2aa26c05169077f48c871d273b83d357da2c2c67d518360b` (anonymous pull OK). Branch protection on `main`: 4 required checks, admins included, no reviewer. Red PR [#2 run 47561297444](https://github.com/AnouarEnnaciri/AzureBoat/actions/runs/47561297444) blocked (merge refused by base branch policy); same PR green after fix [run 47561350460](https://github.com/AnouarEnnaciri/AzureBoat/actions/runs/47561350460), merged; `main` green [47561484586](https://github.com/AnouarEnnaciri/AzureBoat/actions/runs/47561484586). No `id-token` anywhere; `packages: write` only on publish (push to `main` only). See AB2 checklist |
| AB3 — Terraform + first Azure deployment | NOT STARTED | | | |
| AB4 — Identity, remote state, CD (OIDC) | NOT STARTED | | | |
| AB5 — Networking | NOT STARTED | | | |
| AB6 — PayRail workload | NOT STARTED | | | |
| AB7 — Observability and troubleshooting | NOT STARTED | | | |
| AB8 — Rollback, recovery, reproducibility | NOT STARTED | | | |
| AB9 — Hardening and release | NOT STARTED | | | |

## AB0 acceptance checklist

- [x] Local Git repository initialized, first commit made (by the owner) — `21e2e07`, 2026-12-05
- [x] Tool versions recorded (table below)
- [x] Azure offer type, state and spending limit recorded (no IDs) — Azure for Students, Enabled, spending limit On, 2026-12-05
- [x] Remaining credit and expiry recorded (values kept private, not published; self-reported, 2026-12-05)
- [x] Region chosen and checked against restrictions — France Central (tentative; policy allows it), 2026-12-05
- [x] Existing resources (PayRail leftovers) inventoried with cost (US$0.35 / 30 days); owner decision 2026-12-05: keep, review cleanup before AB3, secure free PostgreSQL allowance before AB6
- [x] Cost model completed to the extent possible in AB0 (budget, allowances, leftovers, measured 30-day cost); per-meter prices deferred to the AB3 cost gate because they depend on the region and could not be read — owner informed 2026-12-05
- [x] Sensitive-content review clean (detect-secrets + pattern search: no IDs, emails, keys; scratch/ is git-ignored), 2026-12-05. Repeat before the repo is made public
- [x] Self-check questions done: 5 of 5 answered correctly, 2026-12-05
- [x] Confirmed: no Azure resource created, modified or deleted during AB0 (only read commands; one read-only Cost Management query)

## AB2 acceptance checklist

- [x] Repository public on GitHub; Gitleaks v8.30.1 full-history scan clean locally before publishing, 2026-12-05
- [x] `ci.yml`: unit tests, image build + smoke + Trivy, Terraform fmt/validate + Trivy config, Gitleaks, GHCR publish on `main`
- [x] Dependabot active (actions, pip, docker)
- [x] One green PR run and one deliberately red PR blocked by branch protection (PR #2), 2026-12-05
- [x] Image digest recorded; manifest fetched anonymously (HTTP 200)
- [x] No job that runs on `pull_request` gets `id-token` or `packages: write`
- [ ] Self-check questions (why the PR workflow can't reach Azure; why digests matter): not done yet

## Tool versions (owner's machine)

| Tool | Version | Checked |
|---|---|---|
| Windows | 10 (build 19045.6466) | 2026-12-05 |
| WSL | 3.0.5.0, kernel 6.18.58.1-1 | 2026-12-05 |
| WSL distribution | _to check_ (`wsl -l -v`) | |
| Git | 2.45.1.windows.1 | 2026-12-05 |
| Docker | 29.9.2 (client) | 2026-12-05 |
| Terraform | 1.17.1 (1.17.3 available) | 2026-12-05 |
| Azure CLI | 2.93.0 | 2026-12-05 |
| GitHub CLI | not installed (needed in AB2) | 2026-12-05 |
| Python | 3.14.2 (smoke app will pin its own version in the container) | 2026-12-05 |
