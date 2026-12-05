# ADR-005: Pin CI tools; install Trivy and Gitleaks from checksummed releases

- **Status:** accepted (AB2, 2026-12-05)
- **Context:** In March 2026 the tags of `aquasecurity/trivy-action` were rewritten to point at malicious
  code (CVE-2026-33634, GHSA-69fq-xp46-6x23). Any workflow that referenced a tag, such as `@v0.35.0`,
  ran the attacker's code. Tags are movable; commit SHAs are not.
- **Decision:** (1) Every third-party action is pinned to a full commit SHA, with the version in a comment;
  Dependabot proposes updates. (2) Trivy and Gitleaks are not used through marketplace actions. The workflow
  downloads a fixed release tarball and refuses to continue unless its SHA-256 matches the value written in
  the workflow. The values were compared with each project's published checksums file.
- **Consequences:** Fewer third parties in the pipeline and no tag-hijack exposure. Upgrading Trivy or
  Gitleaks means changing a version and a hash in `ci.yml` (done by hand, reviewed in a PR).
  The checksum proves the file is the one we reviewed, not that the release itself is trustworthy.
