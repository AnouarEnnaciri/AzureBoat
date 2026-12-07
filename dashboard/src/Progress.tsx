import { useState } from "react";
import type { RunDetail } from "../shared/types";
import { api } from "./api";
import { clock, useNow } from "./hooks";
import { Badge, Button, Card, Mono } from "./ui";

const DOT = { done: "bg-ok", active: "bg-info pulse", failed: "bg-bad", pending: "bg-line-strong", skipped: "bg-line-strong" } as const;

export function Stepper({ d }: { d: RunDetail }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-6 gap-y-2" aria-label="Deployment phases">
      {d.phases.map((p) => (
        <li key={p.key} className="flex items-center gap-2 text-sm">
          <span className={`size-2.5 rounded-full ${DOT[p.state]}`} aria-hidden />
          <span className={p.state === "pending" || p.state === "skipped" ? "text-muted" : "text-fg"}>{p.label}</span>
          <span className="sr-only">{p.state}</span>
        </li>
      ))}
    </ol>
  );
}

export function LogView({ lines }: { lines: string[] }) {
  if (!lines.length) return <p className="text-sm text-muted">No log lines yet.</p>;
  return (
    <pre className="max-h-80 overflow-auto rounded-lg border border-line bg-black p-3 font-mono text-xs leading-5 text-muted" tabIndex={0} aria-label="Sanitized log">
      {lines.map((l, i) => (
        <div key={i} className={/error|fail/i.test(l) ? "text-bad" : l.startsWith("──") ? "mt-2 text-fg" : ""}>{l}</div>
      ))}
    </pre>
  );
}

export function Explanations({ d }: { d: RunDetail }) {
  if (!d.explanations.length) return null;
  return (
    <div className="space-y-2">
      {d.explanations.map((e) => (
        <div key={e.title} className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm">
          <p className="font-medium text-warn">{e.title}</p>
          <p className="mt-1 text-muted">{e.explanation}</p>
          <p className="mt-1">→ {e.action}</p>
        </div>
      ))}
    </div>
  );
}

const ACTION = {
  created: { label: "create", tone: "ok" },
  "updated in-place": { label: "update", tone: "warn" },
  destroyed: { label: "destroy", tone: "bad" },
  replaced: { label: "replace", tone: "bad" },
} as const;

function friendly(addr: string): { name: string; type: string } {
  const parts = addr.split(".");
  if (parts[0] === "module" && parts.length >= 4) {
    return { name: parts[1].replace(/\[\d+\]/, "").replace(/^payrail_/, "PayRail ").replace(/_/g, " "), type: parts[2].replace(/^azurerm_/, "").replace(/_/g, " ") };
  }
  return { name: (parts[1] ?? addr).replace(/\[\d+\]/, "").replace(/_/g, " "), type: parts[0].replace(/^azurerm_|^azapi_/, "").replace(/_/g, " ") };
}

export function PlanSummary({ lines }: { lines: string[] }) {
  const rows: { action: keyof typeof ACTION; name: string; type: string }[] = [];
  let totals: [string, string, string] | null = null;
  for (const l of lines) {
    const m = /^#?\s*(\S+) (?:will be|must be) (created|destroyed|updated in-place|replaced)/.exec(l);
    if (m) rows.push({ action: m[2] as keyof typeof ACTION, ...friendly(m[1]) });
    const t = /Plan: (\d+) to add, (\d+) to change, (\d+) to destroy/.exec(l);
    if (t) totals = [t[1], t[2], t[3]];
    if (/No changes/.test(l)) totals = ["0", "0", "0"];
  }
  return (
    <div className="mt-3 space-y-3">
      {totals && (
        <p className="flex flex-wrap gap-2 text-xs">
          <Badge tone="ok">{totals[0]} to add</Badge>
          <Badge tone={totals[1] === "0" ? "mute" : "warn"}>{totals[1]} to change</Badge>
          <Badge tone={totals[2] === "0" ? "mute" : "bad"}>{totals[2]} to destroy</Badge>
        </p>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rows.map((r, i) => (
            <li key={i} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2.5"><Badge tone={ACTION[r.action].tone}>{ACTION[r.action].label}</Badge><span className="min-w-0 break-words first-letter:uppercase">{r.name}</span></span>
              <span className="shrink-0 text-right text-xs text-muted">{r.type}</span>
            </li>
          ))}
        </ul>
      )}
      {totals && totals[0] === "0" && totals[1] === "0" && totals[2] === "0" && <p className="text-sm text-muted">The deployment already matches the code: nothing will change.</p>}
    </div>
  );
}

export function Approval({ d, owner, onDone }: { d: RunDetail; owner: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (!d.pending) return null;
  const act = async (kind: "approve" | "reject") => {
    setBusy(kind); setMsg(null);
    try { await (kind === "approve" ? api.approve(d.run.id) : api.reject(d.run.id)); onDone(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <div className="rounded-lg border border-info/30 bg-info/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-info">Waiting for approval</p>
          <p className="text-sm text-muted">Review what will change, then approve the apply step.</p>
        </div>
        {owner && (
          <div className="flex gap-2">
            <Button variant="primary" busy={busy === "approve"} onClick={() => act("approve")}>Approve and apply</Button>
            <Button variant="danger" busy={busy === "reject"} onClick={() => act("reject")}>Reject</Button>
          </div>
        )}
      </div>
      {d.pending.planSummary && d.pending.planSummary.length > 0 && <PlanSummary lines={d.pending.planSummary} />}
      {msg && <p className="mt-2 text-sm text-bad" role="alert">{msg}</p>}
      {!owner && <p className="mt-2 text-xs text-muted">Only the owner can approve.</p>}
    </div>
  );
}

export function currentOperation(d: RunDetail): string {
  const clean = (n: string) => n.replace(/^release \/ /, "").replace(/ \(approval required\)/, "");
  const job = d.jobs.find((j) => j.status === "in_progress" || j.status === "waiting" || j.status === "queued");
  if (!job) return d.run.status === "completed" ? "Finished" : "Queued";
  if (job.status === "waiting") return `${clean(job.name)} · waiting for your approval`;
  const step = job.steps.find((x) => x.status === "in_progress");
  return step ? `${clean(job.name)} · ${step.name}` : clean(job.name);
}

export function LiveRun({ d, owner, reload }: { d: RunDetail; owner: boolean; reload: () => void }) {
  const running = d.run.status !== "completed";
  const now = useNow();
  const tone = running ? "info" : d.run.conclusion === "success" ? "ok" : "bad";
  const label = running ? (d.run.status === "waiting" ? "Waiting for approval" : "In progress") : d.run.conclusion === "success" ? "Succeeded" : "Failed";
  return (
    <Card title={`${d.run.kind[0].toUpperCase()}${d.run.kind.slice(1)} · run ${d.run.id}`} right={<Badge tone={tone} pulse={running}>{label}</Badge>}>
      <div className="space-y-4">
        <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={d.progress} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full transition-all duration-700 ${d.run.conclusion === "failure" ? "bg-bad" : "bg-azure"}`} style={{ width: `${d.progress}%` }} />
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <div><dt className="text-xs text-muted">Current operation</dt><dd className="mt-0.5 font-medium">{currentOperation(d)}</dd></div>
          <div><dt className="text-xs text-muted">{running ? "Elapsed" : "Took"}</dt><dd className="mt-0.5 font-mono tabular-nums">{running ? clock(d.run.startedAt ?? d.run.createdAt, now) : clock(d.run.startedAt ?? d.run.createdAt, Date.parse(d.run.updatedAt))}</dd></div>
        </dl>
        <Stepper d={d} />
        <Approval d={d} owner={owner} onDone={reload} />
        <Explanations d={d} />
        <details className="group" open={!running && d.run.conclusion === "failure"}>
          <summary className="cursor-pointer text-sm text-muted hover:text-fg">Sanitized log <Mono className="text-muted">({d.log.length} lines)</Mono></summary>
          <div className="mt-2"><LogView lines={d.log} /></div>
        </details>
        <a className="text-xs text-azure underline-offset-2 hover:underline" href={d.run.url} target="_blank" rel="noreferrer">Open the run on GitHub ↗</a>
      </div>
    </Card>
  );
}
