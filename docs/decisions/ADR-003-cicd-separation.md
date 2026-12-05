# ADR-003 — Separate CI from CD; approved, verified, serialized deployments

- **Status:** Accepted (2026-12-05)
- **Decision:**
  - `ci.yml` (PRs and `main`): tests, image build, Trivy, Gitleaks, `terraform fmt/validate`, `trivy config`,
    actionlint/ShellCheck; publishes to GHCR on `main` only. No Azure access.
  - `deploy.yml` (manual, `main` only): validated `image_digest` input → plan (saved, hashed, stored privately)
    → owner approval → apply of exactly that plan → verification from Azure metadata and the app.
  - `teardown.yml` (manual, typed confirmation, approval) and `rollback.yml` (AB8).
  - All three share the concurrency group `azureboat-lab` with `cancel-in-progress: false` and `queue: max`.
- **Why:** untrusted code never meets credentials; the human reviews the real change; operations can't race.
- **Rejected:** `terraform plan` on PRs (needs credentials); uploading plan files as GitHub artifacts (they can
  contain sensitive values and artifacts of public repos are downloadable); default concurrency queue (a newer
  pending run cancels the older pending one).
