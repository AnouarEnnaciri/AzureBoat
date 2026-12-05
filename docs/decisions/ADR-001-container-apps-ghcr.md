# ADR-001 — Azure Container Apps (Consumption) + GHCR, deployed by digest

- **Status:** Accepted (2026-12-05)
- **Context:** Need a container platform reachable over HTTPS on a student budget (0 MAD personal spend).
  Previous PayRail experiments used Container Apps; PayRail Terraform used the mutable `:demo` tag.
- **Decision:** Container Apps, Consumption plan, workload-profiles environment. Images in GitHub Container
  Registry (public packages). Every deployment references `image@sha256:<digest>`.
- **Why:** Monthly free grant per subscription (180,000 vCPU-s, 360,000 GiB-s, 2 M requests) and scale to
  zero; no registry fee; a digest is immutable, so what CI scanned is what runs and rollback is exact.
- **Rejected:** AKS (cost, scope), App Service (no equivalent free container option), VMs (ops overhead),
  Azure Container Registry (monthly fee).
- **Consequences:** GHCR packages start private, so they must be made public (or registry credentials added);
  scale to zero means cold starts; the free grant is shared by every app in the subscription.
