// Local design preview only (env SIMULATE=1). Fabricated states so every screen can be inspected without Azure.
// Never enabled in production: the variable is not set there, and the overview says "simulated" when it is used.
import { freshness } from "../../shared/actions";
import { explainErrors } from "./explain";
import type { LabSnapshot, Overview, RunDetail, RunSummary } from "../../shared/types";

const D = (c: string) => "sha256:" + c.repeat(64);
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60000).toISOString();
const inputs = { mode: "demo" as const, minReplicas: "0" as const, smoke: D("5"), api: D("4"), web: D("d") };

const app = (name: string, image: string, cpu: number, memory: string, url: string | null, health: string, running: string, min = 0) => ({
  name, image: `ghcr.io/anouarennaciri/${image}@${D(image === "azureboat-smoke" ? "5" : image === "payrail-backend" ? "4" : "d")}`,
  revision: `${name}--abc123`, url, minReplicas: min, maxReplicas: 1, cpu, memory, state: { active: true, health, running, traffic: 100 },
});

const snapshot = (health: string, minutesAgo = 2): LabSnapshot => ({
  generatedAt: iso(minutesAgo), resourceGroup: { name: "rg-azureboat-lab-frc", exists: true },
  resources: [
    { type: "Microsoft.App/managedEnvironments", name: "cae-azureboat-lab-frc" },
    { type: "Microsoft.OperationalInsights/workspaces", name: "log-azureboat-lab-frc" },
    { type: "Microsoft.App/containerApps", name: "ca-azureboat-smoke" },
    { type: "Microsoft.App/containerApps", name: "ca-azureboat-payrail-api" },
    { type: "Microsoft.App/containerApps", name: "ca-azureboat-payrail-web" },
  ],
  apps: [
    app("ca-azureboat-smoke", "azureboat-smoke", 0.25, "0.5Gi", "https://ca-azureboat-smoke.example.azurecontainerapps.io", "Healthy", "ScaledToZero"),
    app("ca-azureboat-payrail-api", "payrail-backend", 0.5, "1Gi", null, health, "Running", 1),
    app("ca-azureboat-payrail-web", "payrail-frontend", 0.25, "0.5Gi", "https://ca-azureboat-payrail-web.example.azurecontainerapps.io", "Healthy", "Running", 1),
  ],
});

const run = (id: number, kind: RunSummary["kind"], status: RunSummary["status"], conclusion: string | null, minAgo: number, took: number): RunSummary => ({
  id, kind, status, conclusion, createdAt: iso(minAgo), updatedAt: iso(minAgo - took), startedAt: iso(minAgo), sha: "5280ac4", url: "https://github.com/AnouarEnnaciri/AzureBoat/actions",
  inputs: kind === "teardown" ? null : inputs,
});

export const SIM_STATES = ["live", "deploying", "degraded", "tearing-down", "offline"] as const;
export type SimState = (typeof SIM_STATES)[number];
export const isSim = (v: string | null): v is SimState => !!v && (SIM_STATES as readonly string[]).includes(v);

const history = (): RunSummary[] => [run(9000003, "deploy", "completed", "success", 90, 6), run(9000004, "teardown", "completed", "success", 300, 40), run(9000005, "rollback", "completed", "success", 420, 5), run(9000002, "deploy", "completed", "failure", 500, 1)];

export function simRuns(s: SimState): RunSummary[] {
  const extra = s === "deploying" ? [run(9000001, "deploy", "waiting", null, 4, 0)] : s === "tearing-down" ? [run(9000006, "teardown", "in_progress", null, 8, 0)] : s === "degraded" ? [run(9000007, "deploy", "completed", "failure", 12, 2)] : [];
  return [...extra, ...history()];
}

// Snapshot age per state, so every freshness indicator can be inspected:
// live = verified moments ago, failed = the failed run is newer than the snapshot (verification pending),
// offline = last known state from hours ago, deploying and tearing down = operation in progress.
const SNAPSHOT_AGE: Record<SimState, number> = { live: 2, deploying: 180, degraded: 40, "tearing-down": 45, offline: 300 };

export function simOverview(s: SimState, cost: Overview["cost"]): Omit<Overview, "session"> {
  const runs = simRuns(s);
  const minutes = SNAPSHOT_AGE[s];
  const snap = s === "offline" || s === "deploying" ? { ...snapshot("Healthy", minutes), resources: [], apps: [] } : snapshot(s === "degraded" ? "Unhealthy" : "Healthy", minutes);
  const activeRun = runs.find((r) => r.status !== "completed") ?? null;
  return {
    snapshot: snap,
    snapshotRunId: 1, state: s,
    activeRun,
    lastDeploy: history()[0],
    capabilities: { redeploy: true, rollback: true, hasResources: snap.resources.length > 0 },
    freshness: freshness(snap.generatedAt, Date.now(), { inferred: s === "degraded", active: !!activeRun }),
    cost: { ...cost, runtimeHours: 1.5, estimatedTotal: 0.0412, perHourActive: 0.0549, perHourIdle: 0.0093 },
    simulated: s,
  };
}

const lines = {
  plan: ["# azapi_resource.environment will be created", "# module.payrail_backend[0].azurerm_container_app.this will be created", "# module.payrail_frontend[0].azurerm_container_app.this will be created", "# module.smoke.azurerm_container_app.this will be created", "Plan: 8 to add, 0 to change, 0 to destroy."],
  log: ["── release / plan ──", "Terraform will perform the following actions:", "azapi_resource.environment: Refreshing state...", "Plan: 8 to add, 0 to change, 0 to destroy.", "Saved the plan; waiting for approval"],
  fail: ["── release / verify deployment ──", "PASS  configured image is the expected digest", "FAIL  GET /actuator/health -> 200 through the frontend", "java.net.UnknownHostException: <neon-host>", "PAYRAIL NOT VERIFIED", "##[error]Process completed with exit code 1."],
};

export function simDetail(id: number): RunDetail | null {
  const all = [...simRuns("deploying"), ...simRuns("tearing-down"), ...simRuns("degraded")];
  const r = all.find((x) => x.id === id);
  if (!r) return null;
  const j = (name: string, status: string, conclusion: string | null) => ({ name, status, conclusion, steps: [] });
  if (id === 9000001)
    return { run: r, phases: [{ key: "validate", label: "Validate", state: "done" }, { key: "plan", label: "Plan", state: "done" }, { key: "apply", label: "Apply", state: "active" }, { key: "verify", label: "Verify", state: "pending" }], progress: 50,
      jobs: [j("release / validate input", "completed", "success"), j("release / plan", "completed", "success"), j("release / apply (approval required)", "waiting", null)],
      pending: { environment: "lab", waitingSince: r.updatedAt, planSummary: lines.plan }, explanations: [], log: lines.log };
  if (r.conclusion === "failure")
    return { run: r, phases: [{ key: "validate", label: "Validate", state: "done" }, { key: "plan", label: "Plan", state: "done" }, { key: "apply", label: "Apply", state: "done" }, { key: "verify", label: "Verify", state: "failed" }], progress: 75,
      jobs: [j("release / verify deployment", "completed", "failure")], pending: null,
      explanations: explainErrors(lines.fail), log: lines.fail };
  return { run: r, phases: [{ key: "validate", label: "Validate", state: "done" }, { key: "plan", label: "Plan", state: "done" }, { key: "apply", label: "Apply", state: r.kind === "teardown" && r.status !== "completed" ? "active" : "done" }, { key: "verify", label: "Verify", state: r.status === "completed" ? "done" : "pending" }],
    progress: r.status === "completed" ? 100 : 70, jobs: r.status === "completed" ? [] : [{ name: "destroy (approval required)", status: "in_progress", conclusion: null, steps: [{ name: "terraform apply of the destroy plan", status: "in_progress", conclusion: null }] }], pending: null, explanations: [], log: ["── release / apply ──", "azapi_resource.environment: Destroying... (environment deletion can take about 40 minutes)"] };
}
