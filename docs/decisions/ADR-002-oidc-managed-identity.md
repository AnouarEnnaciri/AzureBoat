# ADR-002 — GitHub OIDC with user-assigned managed identities

- **Status:** Accepted (2026-12-05)
- **Context:** GitHub Actions must run `terraform plan/apply` against Azure without storing a client secret.
  Student tenants may not allow registering Entra applications.
- **Decision:** Two user-assigned managed identities, each with a federated credential trusting GitHub's OIDC
  issuer for one GitHub Environment:
  - `id-azureboat-plan` ↔ environment `lab-plan`: Reader (+ minimal read actions) on the lab RG,
    Storage Blob Data Contributor on the `tfstate` and `plans` containers.
  - `id-azureboat-deploy` ↔ environment `lab` (required reviewer): Contributor on the lab RG,
    Storage Blob Data Contributor on `tfstate` and `plans`.
- **Why:** No long-lived secret to leak or rotate. A managed identity needs only Azure RBAC, not Entra
  app-registration rights. Binding the subject to an environment means only approved jobs get tokens.
- **Important:** repositories created after 15 July 2026 use GitHub's immutable subject format, which contains
  numeric owner and repository IDs. The real `sub` value is read from a run before creating the credential.
- **Consequences:** role assignments are created once by the owner in `infra/bootstrap`; the pipeline can never
  grant itself more access.
