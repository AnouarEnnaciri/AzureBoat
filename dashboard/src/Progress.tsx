import { useState } from "react";
import type { RunDetail } from "../shared/types";
import { api } from "./api";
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
      {d.pending.planSummary && d.pending.planSummary.length > 0 && (
        <ul className="mt-3 space-y-0.5 font-mono text-xs text-muted">
          {d.pending.planSummary.map((l, i) => <li key={i}>{l.replace(/^#\s*/, "")}</li>)}
        </ul>
      )}
      {msg && <p className="mt-2 text-sm text-bad" role="alert">{msg}</p>}
      {!owner && <p className="mt-2 text-xs text-muted">Only the owner can approve.</p>}
    </div>
  );
}

export function LiveRun({ d, owner, reload }: { d: RunDetail; owner: boolean; reload: () => void }) {
  const running = d.run.status !== "completed";
  const tone = running ? "info" : d.run.conclusion === "success" ? "ok" : "bad";
  const label = running ? (d.run.status === "waiting" ? "Waiting for approval" : "In progress") : d.run.conclusion === "success" ? "Succeeded" : "Failed";
  return (
    <Card title={`${d.run.kind[0].toUpperCase()}${d.run.kind.slice(1)} · run ${d.run.id}`} right={<Badge tone={tone} pulse={running}>{label}</Badge>}>
      <div className="space-y-4">
        <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={d.progress} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full transition-all duration-700 ${d.run.conclusion === "failure" ? "bg-bad" : "bg-fg"}`} style={{ width: `${d.progress}%` }} />
        </div>
        <Stepper d={d} />
        <Approval d={d} owner={owner} onDone={reload} />
        <Explanations d={d} />
        <details className="group" open={!running && d.run.conclusion === "failure"}>
          <summary className="cursor-pointer text-sm text-muted hover:text-fg">Sanitized log <Mono className="text-muted">({d.log.length} lines)</Mono></summary>
          <div className="mt-2"><LogView lines={d.log} /></div>
        </details>
        <a className="text-xs text-muted underline-offset-2 hover:text-fg hover:underline" href={d.run.url} target="_blank" rel="noreferrer">Open the run on GitHub ↗</a>
      </div>
    </Card>
  );
}
