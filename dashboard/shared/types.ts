// Types shared by the API (functions/) and the UI (src/).
export type RunKind = "deploy" | "rollback" | "teardown";

export interface RunInputs {
  mode: "off" | "demo" | "";
  minReplicas: "0" | "1" | "";
  smoke: string;
  api: string;
  web: string;
}

export interface RunSummary {
  id: number;
  kind: RunKind;
  status: "queued" | "in_progress" | "waiting" | "completed";
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  inputs: RunInputs | null;
  sha: string;
  url: string;
}

export interface StepInfo { name: string; status: string; conclusion: string | null }
export interface JobInfo { name: string; status: string; conclusion: string | null; steps: StepInfo[] }

export interface Explanation { title: string; explanation: string; action: string }

export interface PendingApproval { environment: string; waitingSince: string | null; planSummary: string[] | null }

export interface RunDetail {
  run: RunSummary;
  phases: { key: string; label: string; state: "pending" | "active" | "done" | "failed" | "skipped" }[];
  progress: number;
  jobs: JobInfo[];
  pending: PendingApproval | null;
  explanations: Explanation[];
  log: string[];
}

export interface AppStatus {
  name: string;
  image: string | null;
  revision: string | null;
  url: string | null;
  minReplicas: number | null;
  maxReplicas: number | null;
  cpu: number | null;
  memory: string | null;
  state: { active?: boolean; health?: string; running?: string; traffic?: number } | null;
}

export interface LabSnapshot {
  generatedAt: string;
  resourceGroup: { name: string; exists: boolean };
  resources: { type: string; name: string }[];
  apps: AppStatus[];
}

export interface CostEstimate {
  perHourActive: number;
  perHourIdle: number;
  runtimeHours: number;
  estimatedTotal: number;
  freeGrantNote: string;
  basis: string;
}

export interface Overview {
  snapshot: LabSnapshot | null;
  snapshotRunId: number | null;
  state: "offline" | "deploying" | "live" | "degraded" | "tearing-down" | "unknown";
  activeRun: RunSummary | null;
  lastDeploy: RunSummary | null;
  cost: CostEstimate;
  session: { authenticated: boolean; login: string | null };
  capabilities: { redeploy: boolean; rollback: boolean; hasResources: boolean };
  freshness: import("./actions").Freshness;
  /** Set only by the local design preview. */
  simulated?: string;
  readOnly?: boolean;
  /** True only on a local development host with simulation enabled: shows the state selector. */
  previewTools?: boolean;
}

export interface Catalog {
  smoke: { digest: string; tag: string }[];
  api: { digest: string; tag: string }[];
  web: { digest: string; tag: string }[];
}
