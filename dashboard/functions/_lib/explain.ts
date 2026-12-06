import type { Explanation } from "../../shared/types";

const TABLE: { test: RegExp; title: string; explanation: string; action: string }[] = [
  { test: /ManagedEnvironmentInvalidNetworkConfiguration/, title: "Container Apps environment rejected the network",
    explanation: "Azure refused to create the VNet-based environment. This is the known, unresolved tenant restriction; the VNet (private) mode is unvalidated.",
    action: "Use demo mode (no VNet). Do not retry private mode until the tenant restriction is resolved." },
  { test: /UnknownHostException|connection attempt failed/i, title: "The backend could not reach its database",
    explanation: "The database host could not be resolved or reached (usually a malformed host secret or a sleeping database).",
    action: "Check the NEON_HOST secret (plain host name, no @ or scheme), then redeploy." },
  { test: /secret\.\d+\.name.*must consist of lower case/i, title: "Invalid secret name",
    explanation: "Container Apps secret names may only contain lower-case letters, digits and dashes.",
    action: "Rename the secret in the Terraform code." },
  { test: /is empty or not set in the Environment/i, title: "A required GitHub secret is missing or empty",
    explanation: "The pipeline found an unset secret in the Environment it runs in.",
    action: "Set the secret in GitHub (Settings, Environments), then run again." },
  { test: /not found in GHCR|manifest unknown|digest .* does not exist/i, title: "Image digest not found",
    explanation: "The requested image digest does not exist in the container registry.",
    action: "Pick a digest from the catalogue and deploy again." },
  { test: /no different previous digest|nothing to roll back/i, title: "Nothing to roll back to",
    explanation: "This was the first deployment, so there is no earlier version to return to.",
    action: "Fix the cause and deploy again." },
  { test: /PAYRAIL NOT VERIFIED|DEPLOYMENT NOT VERIFIED/, title: "Post-deployment verification failed",
    explanation: "The application deployed but one or more health, authentication, transfer or digest checks failed.",
    action: "Open the failed step below, fix forward, or roll back." },
  { test: /QuotaExceeded|quota/i, title: "Azure quota reached",
    explanation: "The subscription has no more capacity for this resource.", action: "Tear down unused resources, or request more quota." },
  { test: /timed? ?out|operation was canceled/i, title: "A step timed out",
    explanation: "The job exceeded its time limit (for example a database or app that never became healthy).",
    action: "Check application health and the database, then retry." },
  { test: /AuthorizationFailed|forbidden/i, title: "Permission denied",
    explanation: "The pipeline identity is not allowed to do this action.", action: "Review the role assignments; do not widen them without a decision." },
];

export function explainErrors(lines: string[]): Explanation[] {
  const text = lines.join("\n");
  const found: Explanation[] = [];
  for (const e of TABLE) if (e.test.test(text)) found.push({ title: e.title, explanation: e.explanation, action: e.action });
  return found;
}
