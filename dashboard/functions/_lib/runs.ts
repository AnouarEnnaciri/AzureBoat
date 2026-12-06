import type { JobInfo, RunInputs, RunKind, RunSummary } from "../../shared/types";

const DIGEST = /^sha256:[a-f0-9]{64}$/;
export const isDigest = (v: unknown): v is string => typeof v === "string" && DIGEST.test(v);

/** Run names are set by the workflows: "deploy | mode=demo | min=0 | smoke=sha256:.. | api=.. | web=..". */
export function parseRunName(name: string): { kind: RunKind; inputs: RunInputs | null } | null {
  const parts = name.split("|").map((p) => p.trim());
  const kind = parts[0] as RunKind;
  if (kind === "teardown") return { kind, inputs: null };
  if (kind !== "deploy" && kind !== "rollback") return null;
  const kv: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const i = p.indexOf("=");
    if (i > 0) kv[p.slice(0, i)] = p.slice(i + 1).trim();
  }
  const mode = kv.mode === "demo" ? "demo" : kv.mode === "off" ? "off" : "";
  const min = kv.min === "1" ? "1" : kv.min === "0" ? "0" : "";
  return { kind, inputs: { mode, minReplicas: min, smoke: kv.smoke ?? "", api: kv.api ?? "", web: kv.web ?? "" } };
}

interface GhRun {
  id: number; name?: string; display_title?: string; status: string; conclusion: string | null;
  created_at: string; updated_at: string; run_started_at?: string; head_sha: string; html_url: string; head_branch: string;
}

export function summarizeRun(r: GhRun): RunSummary | null {
  const parsed = parseRunName(r.display_title ?? r.name ?? "");
  if (!parsed || r.head_branch !== "main") return null;
  return {
    id: r.id, kind: parsed.kind, inputs: parsed.inputs,
    status: (r.status as RunSummary["status"]) ?? "queued", conclusion: r.conclusion,
    createdAt: r.created_at, updatedAt: r.updated_at, startedAt: r.run_started_at ?? null,
    sha: r.head_sha.slice(0, 7), url: r.html_url,
  };
}

const PHASES = [
  { key: "validate", label: "Validate", match: /validate/i },
  { key: "plan", label: "Plan", match: /plan(?! destroy)|plan destroy/i },
  { key: "approve", label: "Approval", match: /approval/i },
  { key: "apply", label: "Apply", match: /apply|destroy \(|emergency/i },
  { key: "verify", label: "Verify", match: /verify/i },
] as const;

export function computePhases(jobs: JobInfo[], runCompleted: boolean) {
  const state = (js: JobInfo[]): "pending" | "active" | "done" | "failed" | "skipped" => {
    if (!js.length) return "pending";
    if (js.some((j) => j.conclusion === "failure" || j.conclusion === "cancelled")) return "failed";
    if (js.every((j) => j.conclusion === "skipped")) return "skipped";
    if (js.some((j) => j.status === "in_progress" || j.status === "waiting" || j.status === "queued")) return "active";
    if (js.every((j) => j.status === "completed")) return "done";
    return "pending";
  };
  const phases = PHASES.filter((p) => p.key !== "approve").map((p) => {
    const js = jobs.filter((j) => (p.key === "apply" ? /apply|destroy \(|emergency/i.test(j.name) : p.match.test(j.name)));
    return { key: p.key, label: p.label, state: state(js) };
  });
  const done = phases.filter((p) => p.state === "done" || p.state === "skipped").length;
  const progress = runCompleted && !phases.some((p) => p.state === "failed") ? 100 : Math.round((done / phases.length) * 100);
  return { phases, progress };
}
