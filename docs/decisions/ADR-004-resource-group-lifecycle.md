# ADR-004 — Resource group lifecycle

- **Status:** Accepted (2026-12-05)
- **Context:** If the workload Terraform created and destroyed the lab resource group, teardown would also delete
  the role assignments scoped to it. The deploy identity could then neither recreate the group nor re-grant
  itself access, so a pipeline-driven recreate would fail.
- **Decision:** `infra/bootstrap` (owner-run) creates `rg-azureboat-lab-*` and `rg-azureboat-tfstate-*`, the
  identities and all role assignments. `infra/envs/lab` reads the lab RG with a data source and only manages
  resources inside it. Teardown leaves the lab RG empty, with its role assignments intact.
- **Consequences:** an empty RG costs nothing. Deleting the RGs is a separate, owner-approved action at the end
  of the project. Post-teardown checks verify "RG present, zero resources, role assignments unchanged".
