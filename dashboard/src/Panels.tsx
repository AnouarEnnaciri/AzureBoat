import { useState } from "react";
import type { AppStatus, Catalog, LabSnapshot, Overview, RunSummary } from "../shared/types";
import { api } from "./api";
import type { Freshness } from "../shared/actions";
import { ago, duration, shortDigest, usePoll } from "./hooks";
import { Badge, Button, Card, Dialog, Empty, Mono, Tone } from "./ui";

const ROLE: Record<string, string> = { "ca-azureboat-smoke": "Smoke app", "ca-azureboat-payrail-api": "PayRail API", "ca-azureboat-payrail-web": "PayRail web" };

export function Apps({ snapshot }: { snapshot: LabSnapshot | null }) {
  const apps = snapshot?.apps ?? [];
  if (!apps.length) return <Empty title="Nothing is deployed">The last verified state shows no running lab applications. Deploy PayRail when you need it.</Empty>;
  return (
    <ul className="divide-y divide-line">
      {apps.map((a: AppStatus) => {
        const healthy = a.state?.health === "Healthy";
        const idle = a.state?.running === "ScaledToZero";
        const tone: Tone = healthy ? "ok" : a.state?.health ? "bad" : "mute";
        return (
          <li key={a.name} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <p className="text-sm font-medium">{ROLE[a.name] ?? a.name}</p>
              <p className="mt-0.5 text-xs text-muted">
                <Mono>{shortDigest(a.image?.split("@")[1])}</Mono> · {a.cpu} vCPU / {a.memory} · {a.minReplicas === 0 ? "scales to zero" : `min ${a.minReplicas} replica`} · {a.url ? "public" : "internal"}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Badge tone={tone}>{idle ? "Idle (scaled to zero)" : a.state?.health ?? "Unknown"}</Badge>
              {a.url && <a href={a.url} target="_blank" rel="noreferrer" className="text-sm text-azure hover:underline">Open ↗</a>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const KIND_TONE: Record<string, Tone> = { deploy: "info", rollback: "warn", teardown: "mute" };

const PAGE = 8;

export function History({ runs, onOpen }: { runs: RunSummary[]; onOpen: (id: number) => void }) {
  const [page, setPage] = useState(0);
  const [kind, setKind] = useState<"all" | RunSummary["kind"]>("all");
  const list = kind === "all" ? runs : runs.filter((r) => r.kind === kind);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = list.slice(cur * PAGE, cur * PAGE + PAGE);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1.5 text-xs" role="group" aria-label="Filter operations">
          {(["all", "deploy", "rollback", "teardown"] as const).map((k) => (
            <button key={k} onClick={() => { setKind(k); setPage(0); }} aria-pressed={kind === k}
              className={`rounded-md border px-2.5 py-1 capitalize ${kind === k ? "border-azure bg-azure-soft text-azure" : "border-line-strong text-muted hover:text-fg"}`}>{k}</button>
          ))}
        </div>
        <span className="text-xs text-muted">{list.length} operation{list.length === 1 ? "" : "s"} (GitHub keeps the most recent ones)</span>
      </div>
      {!shown.length ? <Empty title="No operations yet">Deployments, rollbacks and teardowns will appear here.</Empty> : (
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr><th className="px-5 pb-2 font-normal">Operation</th><th className="pb-2 font-normal">Versions (api · web · smoke)</th><th className="pb-2 font-normal">Result</th><th className="pb-2 font-normal">Duration</th><th className="px-5 pb-2 text-right font-normal">When</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const ok = r.status === "completed" ? r.conclusion === "success" : null;
                return (
                  <tr key={r.id} onClick={() => onOpen(r.id)} className="cursor-pointer border-t border-line hover:bg-white/[0.03]" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen(r.id)}>
                    <td className="px-5 py-3"><Badge tone={KIND_TONE[r.kind]}>{r.kind}</Badge></td>
                    <td className="py-3 text-muted"><Mono>{r.inputs && r.inputs.mode === "demo" && r.inputs.api ? `${shortDigest(r.inputs.api)} · ${shortDigest(r.inputs.web)} · ${shortDigest(r.inputs.smoke)}` : r.inputs?.smoke ? `– · – · ${shortDigest(r.inputs.smoke)}` : "–"}</Mono></td>
                    <td className="py-3"><Badge tone={ok === null ? "info" : ok ? "ok" : "bad"} pulse={ok === null}>{ok === null ? r.status.replace("_", " ") : r.conclusion}</Badge></td>
                    <td className="py-3 text-muted">{r.status === "completed" ? duration(r.startedAt ?? r.createdAt, r.updatedAt) : ""}</td>
                    <td className="px-5 py-3 text-right text-muted">{ago(r.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm" aria-label="Pagination">
          <Button variant="secondary" disabled={cur === 0} onClick={() => setPage(cur - 1)}>← Newer</Button>
          <span className="text-muted">Page {cur + 1} of {pages}</span>
          <Button variant="secondary" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Older →</Button>
        </nav>
      )}
    </div>
  );
}

export function Resources({ snapshot }: { snapshot: LabSnapshot | null }) {
  const list = snapshot?.resources ?? [];
  if (!list.length) return <Empty title="No Azure resources">The last verified snapshot shows no resources in the lab resource group. A deployment recreates them.</Empty>;
  return (
    <ul className="space-y-1.5">
      {list.map((r) => (
        <li key={r.name} className="flex items-baseline justify-between gap-3 text-sm">
          <span className="truncate">{r.name}</span>
          <Mono className="shrink-0 text-muted">{r.type.split("/").slice(-1)[0]}</Mono>
        </li>
      ))}
    </ul>
  );
}

const usd = (n: number) => `~US$${n.toFixed(n < 0.1 ? 3 : 2)}`;

export function Costs({ cost }: { cost: Overview["cost"] }) {
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <p className="text-xs text-muted">Modelled total so far</p>
          <p className="mt-0.5 text-2xl font-medium tabular-nums">{usd(cost.estimatedTotal)}</p>
        </div>
        <span className="rounded-md border border-warn/30 bg-warn/10 px-2 py-0.5 text-xs text-warn">Estimate, not a bill</span>
      </div>
      <p className="text-xs text-muted">Over {cost.runtimeHours} h of lab uptime. Actual charges are shown in Azure Cost Management.</p>
      <details className="group rounded-lg border border-line">
        <summary className="cursor-pointer select-none px-3 py-2 text-xs text-azure hover:bg-white/[0.03]">How this is calculated</summary>
        <div className="space-y-2 border-t border-line px-3 py-3 text-xs leading-5 text-muted">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
            <dt>Replicas active</dt><dd className="text-right tabular-nums text-fg">{usd(cost.perHourActive)} / h</dd>
            <dt>Replicas idle</dt><dd className="text-right tabular-nums text-fg">{usd(cost.perHourIdle)} / h</dd>
            <dt>Lab uptime</dt><dd className="text-right tabular-nums text-fg">{cost.runtimeHours} h</dd>
          </dl>
          <p>{cost.basis}</p>
          <p>{cost.freeGrantNote}</p>
        </div>
      </details>
    </div>
  );
}

export function Credentials() {
  const [shown, setShown] = useState<Awaited<ReturnType<typeof api.credentials>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reveal = async () => {
    setBusy(true); setErr(null);
    try { setShown(await api.credentials()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (!shown)
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Demo accounts for the running PayRail (synthetic data). Random per deployment.</p>
        <Button onClick={reveal} busy={busy}>Reveal credentials</Button>
        {err && <p className="w-full text-sm text-warn" role="alert">{err}</p>}
      </div>
    );
  const row = (label: string, c: { user: string; password: string }) => (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="flex items-center gap-2"><Mono>{c.user}</Mono><Mono className="rounded bg-white/5 px-1.5 py-0.5">{c.password}</Mono>
        <button className="text-xs text-muted hover:text-fg" onClick={() => navigator.clipboard.writeText(c.password)}>Copy</button></span>
    </div>
  );
  return (
    <div className="divide-y divide-line">
      {row("Client", shown.client)}{row("Operations", shown.ops)}
      <div className="pt-2"><Button variant="ghost" onClick={() => setShown(null)}>Hide</Button></div>
    </div>
  );
}

export function DeployDialog({ onClose, onStarted }: { onClose: () => void; onStarted: () => void }) {
  const { data: cat, error } = usePoll<Catalog>(api.catalog, 60000);
  const [mode, setMode] = useState<"demo" | "off">("demo");
  const [min, setMin] = useState<"0" | "1">("0");
  const [sel, setSel] = useState<{ smoke?: string; api?: string; web?: string }>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = (k: "smoke" | "api" | "web") => sel[k] ?? cat?.[k][0]?.digest ?? "";
  const opt = (k: "smoke" | "api" | "web") => (
    <label className="block text-sm">
      <span className="text-muted">{{ smoke: "Smoke app image", api: "PayRail API image", web: "PayRail web image" }[k]}</span>
      <select value={pick(k)} onChange={(e) => setSel({ ...sel, [k]: e.target.value })} className="mt-1 block h-9 w-full rounded-lg border border-line-strong bg-black px-2 font-mono text-xs">
        {(cat?.[k] ?? []).map((v) => <option key={v.digest} value={v.digest}>{v.tag.length > 12 ? v.tag.slice(0, 7) : v.tag} · {shortDigest(v.digest)}</option>)}
      </select>
    </label>
  );
  const go = async () => {
    setBusy(true); setErr(null);
    try { await api.deploy({ mode, minReplicas: min, smoke: pick("smoke"), api: pick("api"), web: pick("web") }); onStarted(); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Dialog title="Deploy" onClose={onClose}>
      <div className="space-y-4">
        <fieldset className="grid grid-cols-2 gap-2 text-sm">
          {([["demo", "PayRail demo", "Container Apps + Neon Free"], ["off", "Smoke app only", "Baseline"]] as const).map(([v, t, s]) => (
            <label key={v} className={`cursor-pointer rounded-lg border p-3 ${mode === v ? "border-azure bg-azure-soft" : "border-line-strong text-muted"}`}>
              <input type="radio" name="mode" className="sr-only" checked={mode === v} onChange={() => setMode(v)} />
              <span className="block font-medium text-fg">{t}</span><span className="text-xs">{s}</span>
            </label>
          ))}
        </fieldset>
        {opt("smoke")}
        {mode === "demo" && <>{opt("api")}{opt("web")}</>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={min === "1"} onChange={(e) => setMin(e.target.checked ? "1" : "0")} />Keep one replica warm (faster first request, uses more of the free grant)</label>
        {error && <p className="text-sm text-warn">Could not load image versions: {error}</p>}
        {err && <p className="text-sm text-bad" role="alert">{err}</p>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!cat} onClick={go}>Start deployment</Button></div>
      </div>
    </Dialog>
  );
}

export function ConfirmDialog({ title, body, confirmLabel, onConfirm, onClose, danger }: { title: string; body: string; confirmLabel: string; onConfirm: () => Promise<unknown>; onClose: () => void; danger?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="text-sm text-muted">{body}</p>
      {err && <p className="mt-3 text-sm text-bad" role="alert">{err}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} busy={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>{confirmLabel}</Button>
      </div>
    </Dialog>
  );
}

const FRESH_TONE: Record<Freshness["level"], Tone> = { fresh: "ok", aging: "info", stale: "warn", inferred: "info", busy: "info", none: "mute" };

/** Distinguishes freshly verified data from the last known state. Hover or focus shows the explanation. */
export function FreshnessChip({ f, className = "" }: { f: Freshness; className?: string }) {
  return (
    <span className={className} title={f.detail}>
      <Badge tone={FRESH_TONE[f.level]} pulse={f.level === "busy" || f.level === "inferred"}>{f.label}</Badge>
      <span className="sr-only"> {f.detail}</span>
    </span>
  );
}
