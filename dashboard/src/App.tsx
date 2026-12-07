import { useEffect, useState } from "react";
import type { Overview, RunSummary } from "../shared/types";
import { api } from "./api";
import { ago, duration, usePoll } from "./hooks";
import { Logo } from "./Logo";
import { availability, type ActionId } from "../shared/actions";
import { Apps, ConfirmDialog, Costs, Credentials, DeployDialog, FreshnessChip, History, Resources } from "./Panels";
import { Approval, Explanations, LiveRun, LogView, Stepper } from "./Progress";
import { Badge, Button, Card, Dialog, Empty, Tone } from "./ui";

const STATE: Record<Overview["state"], { label: string; tone: Tone; text: string }> = {
  offline: { label: "Offline", tone: "mute", text: "No lab application is running. Deploy PayRail on demand." },
  deploying: { label: "Deploying", tone: "info", text: "An operation is in progress." },
  live: { label: "Live", tone: "ok", text: "PayRail is deployed and healthy." },
  degraded: { label: "Failed", tone: "bad", text: "The last operation failed or an application is unhealthy." },
  "tearing-down": { label: "Tearing down", tone: "warn", text: "Resources are being removed." },
  unknown: { label: "Unknown", tone: "mute", text: "Waiting for the first status snapshot." },
};

const LABELS: Record<ActionId, string> = { deploy: "Deploy", redeploy: "Redeploy", rollback: "Roll back", teardown: "Tear down" };

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "deployments", label: "Deployments" },
  { id: "resources", label: "Resources" },
  { id: "logs", label: "Logs" },
] as const;
type TabId = (typeof TABS)[number]["id"];

function useTab(): [TabId, (t: TabId) => void] {
  const read = (): TabId => {
    const h = location.hash.replace(/^#\/?/, "");
    return (TABS.find((t) => t.id === h)?.id ?? "overview") as TabId;
  };
  const [tab, setTab] = useState<TabId>(read);
  useEffect(() => {
    const f = () => setTab(read());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return [tab, (t) => { location.hash = `/${t}`; }];
}

function RunDrawer({ id, owner, onClose }: { id: number; owner: boolean; onClose: () => void }) {
  const { data, reload } = usePoll(() => api.run(id), 5000, [id]);
  return (
    <Dialog title={`Run ${id}`} onClose={onClose} wide>
      {!data ? <p className="text-sm text-muted">Loading…</p> : (
        <div className="space-y-4">
          <Stepper d={data} />
          <Approval d={data} owner={owner} onDone={reload} />
          <Explanations d={data} />
          <LogView lines={data.log} />
        </div>
      )}
    </Dialog>
  );
}

const label = (r: RunSummary) => `${r.kind} · ${r.status === "completed" ? r.conclusion : r.status.replace("_", " ")} · ${ago(r.createdAt)} · #${r.id}`;

function LogsTab({ runs, owner }: { runs: RunSummary[]; owner: boolean }) {
  const [picked, setPicked] = useState<number | null>(null);
  const id = picked ?? runs.find((r) => r.status !== "completed")?.id ?? runs.find((r) => r.conclusion !== "cancelled")?.id ?? runs[0]?.id ?? null;
  const { data, reload } = usePoll(() => (id ? api.run(id) : Promise.resolve(null)), 5000, [id]);
  if (!runs.length) return <Card><Empty title="No logs yet">Logs appear here after the first deployment, rollback or teardown.</Empty></Card>;
  return (
    <Card title="Operation log" right={data && <Badge tone={data.run.status !== "completed" ? "info" : data.run.conclusion === "success" ? "ok" : "bad"} pulse={data.run.status !== "completed"}>{data.run.status !== "completed" ? data.run.status.replace("_", " ") : data.run.conclusion}</Badge>}>
      <div className="space-y-4">
        <label className="block text-sm">
          <span className="text-muted">Operation</span>
          <select value={id ?? ""} onChange={(e) => setPicked(Number(e.target.value))} className="mt-1 block h-9 w-full rounded-lg border border-line-strong bg-black px-2 text-sm sm:max-w-xl">
            {runs.map((r) => <option key={r.id} value={r.id}>{label(r)}</option>)}
          </select>
        </label>
        {!data ? <p className="text-sm text-muted">Loading…</p> : (
          <>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <Stepper d={data} />
              {data.run.status === "completed" && <span className="text-xs text-muted">took {duration(data.run.startedAt ?? data.run.createdAt, data.run.updatedAt)}</span>}
            </div>
            <Approval d={data} owner={owner} onDone={reload} />
            <Explanations d={data} />
            <LogView lines={data.log} />
            <p className="text-xs text-muted">Logs are sanitized: Azure identifiers, hosts, tokens and credentials are removed. GitHub only provides a log once a job has finished.</p>
            <a className="text-xs text-azure underline-offset-2 hover:underline" href={data.run.url} target="_blank" rel="noreferrer">Open the run on GitHub ↗</a>
          </>
        )}
      </div>
    </Card>
  );
}

export default function App() {
  const ov = usePoll(api.overview, 8000);
  const runs = usePoll(api.runs, 8000);
  const o = ov.data;
  const active = o?.activeRun ?? null;
  const live = usePoll(() => (active ? api.run(active.id) : Promise.resolve(null)), 4000, [active?.id]);
  const [tab, setTab] = useTab();
  const [dialog, setDialog] = useState<null | "deploy" | "teardown" | "rollback">(null);
  const [open, setOpen] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const owner = !!o?.session.authenticated;
  const s = o ? STATE[o.state] : { label: "Loading", tone: "mute" as Tone, text: "Reading the deployment engine..." };
  const avail = o ? availability(o) : null;
  const refreshAll = () => { void ov.reload(); void runs.reload(); void live.reload(); };
  const started = (m: string) => { setToast(m); refreshAll(); setTimeout(() => setToast(null), 6000); setTimeout(refreshAll, 4000); };
  const payrail = o?.snapshot?.apps.find((a) => a.name === "ca-azureboat-payrail-web");
  const denied = new URLSearchParams(location.search).has("denied");
  const keep = location.search; // keeps ?simulate=... while switching tabs

  return (
    <div className="mx-auto min-h-screen max-w-5xl px-4 pb-16 sm:px-6">
      <header className="flex items-center justify-between pt-6">
        <a href={`/${keep}#/overview`} className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
          <Logo size={26} />AzureBoat
        </a>
        <div className="flex items-center gap-3 text-sm">
          <a className="hidden text-muted hover:text-fg sm:inline" href="https://github.com/AnouarEnnaciri/AzureBoat" target="_blank" rel="noreferrer">GitHub ↗</a>
          {owner ? (
            <Button variant="ghost" onClick={async () => { await api.logout(); location.reload(); }}>Sign out</Button>
          ) : o ? (
            <a href="/api/auth/login" className="inline-flex h-9 items-center rounded-lg border border-line-strong px-3.5 font-medium hover:bg-white/5">Owner sign in</a>
          ) : null}
        </div>
      </header>

      <nav className="no-scrollbar -mx-4 mb-6 mt-4 overflow-x-auto overflow-y-hidden border-b border-line px-4 sm:mx-0 sm:px-0" aria-label="Sections">
        <ul className="flex gap-1">
          {TABS.map((t) => (
            <li key={t.id}>
              <button onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}
                className={`relative px-3 py-2.5 text-sm transition-colors ${tab === t.id ? "text-fg" : "text-muted hover:text-fg"}`}>
                {t.label}
                {tab === t.id && <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-azure" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {o?.readOnly && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-azure/30 bg-azure-soft px-4 py-2.5 text-sm" role="note">
          <span className="font-medium text-azure">{o.previewTools ? "Local preview" : "Read-only mode"}</span>
          <span className="text-muted">{o.previewTools ? `Infrastructure actions are disabled. ${o.simulated ? "Showing a simulated state." : "Showing real GitHub data."}` : "Infrastructure actions are disabled for now. This page shows real data from GitHub."}</span>
          {o.previewTools && <span className="flex flex-wrap gap-1.5 text-xs">
            {[["", "Real data"], ["live", "Live"], ["deploying", "Deploying"], ["degraded", "Failed"], ["tearing-down", "Tearing down"], ["offline", "Offline"]].map(([v, l]) => (
              <a key={v} href={`${v ? `/?simulate=${v}` : "/"}#/${tab}`} className={`rounded-md border px-2 py-1 ${(o.simulated ?? "") === v ? "border-azure text-fg" : "border-line-strong text-muted hover:text-fg"}`}>{l}</a>
            ))}
          </span>}
        </div>
      )}
      {denied && <p className="mb-4 rounded-lg border border-bad/30 bg-bad/10 px-4 py-2 text-sm text-bad" role="alert">That GitHub account is not the owner. Public view only.</p>}
      {ov.error && <p className="mb-4 rounded-lg border border-warn/30 bg-warn/10 px-4 py-2 text-sm text-warn" role="alert">{ov.error}</p>}

      {tab === "overview" && (
        <div className="space-y-4">
          <section className="relative overflow-hidden rounded-2xl border border-line bg-panel p-6 sm:p-8">
            <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-azure/10 blur-3xl" aria-hidden />
            <div className="relative flex flex-wrap items-start justify-between gap-6">
              <div>
                <Badge tone={s.tone} pulse={o?.state === "deploying" || o?.state === "tearing-down"}>{s.label}</Badge>
                <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">PayRail on Azure, <span className="text-azure">on demand</span></h1>
                <p className="mt-2 max-w-xl text-sm leading-6 text-muted">{s.text} Every operation runs in GitHub Actions; this page shows the last state reported by Azure, not a live reading.</p>
                {o && <p className="mt-3"><FreshnessChip f={o.freshness} /></p>}
              </div>
              {payrail?.url && o?.state !== "tearing-down" && (
                <a href={payrail.url} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-lg bg-fg px-4 text-sm font-medium text-bg hover:bg-white">Open PayRail ↗</a>
              )}
            </div>
            {owner ? (
              <div className="relative mt-6 border-t border-line pt-6">
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" disabled={!avail?.deploy.enabled} title={avail?.deploy.reason ?? undefined} aria-describedby="why-deploy" onClick={() => setDialog("deploy")}>Deploy</Button>
                  <Button disabled={!avail?.redeploy.enabled} title={avail?.redeploy.reason ?? undefined} aria-describedby="why-redeploy" onClick={() => api.redeploy().then(() => started("Redeploy started"), (e) => setToast((e as Error).message))}>Redeploy</Button>
                  <Button disabled={!avail?.rollback.enabled} title={avail?.rollback.reason ?? undefined} aria-describedby="why-rollback" onClick={() => setDialog("rollback")}>Roll back</Button>
                  <Button variant="danger" disabled={!avail?.teardown.enabled} title={avail?.teardown.reason ?? undefined} aria-describedby="why-teardown" onClick={() => setDialog("teardown")}>Tear down</Button>
                  <Button variant="ghost" onClick={() => api.refresh().then(() => started("Status refresh requested"), (e) => setToast((e as Error).message))}>Refresh status</Button>
                </div>
                {avail && (
                  <ul className="mt-3 space-y-1 text-xs text-muted" aria-label="Unavailable actions">
                    {(Object.keys(LABELS) as ActionId[]).filter((k) => !avail[k].enabled).map((k) => (
                      <li key={k} id={`why-${k}`}><span className="text-fg">{LABELS[k]}</span> is unavailable: {avail[k].reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : o ? (
              <p className="relative mt-6 border-t border-line pt-4 text-xs text-muted">Public view: read-only and sanitized. Only the owner can run operations.</p>
            ) : null}
            {toast && <p className="relative mt-3 text-sm text-azure" role="status">{toast}</p>}
          </section>

          {live.data && <LiveRun d={live.data} owner={owner} reload={refreshAll} />}

          <div className="grid gap-4 md:grid-cols-5">
            <Card title="Applications" className="md:col-span-3" right={<span className="flex items-center gap-3">{o && <FreshnessChip f={o.freshness} />}<button className="text-xs text-azure hover:underline" onClick={() => setTab("resources")}>All resources →</button></span>}>{o ? <Apps snapshot={o.snapshot} /> : <p className="py-6 text-center text-sm text-muted">Loading...</p>}</Card>
            <Card title="Cost estimate" className="md:col-span-2">{o ? <Costs cost={o.cost} /> : <p className="py-6 text-center text-sm text-muted">Loading...</p>}</Card>
          </div>

          {owner && o?.state === "live" && payrail && <Card title="Demo credentials"><Credentials /></Card>}

          <Card title="Latest operations" right={<button className="text-xs text-azure hover:underline" onClick={() => setTab("deployments")}>All deployments →</button>}>
            {runs.data ? <LatestOps runs={runs.data} onOpen={setOpen} /> : <p className="py-6 text-center text-sm text-muted">Loading...</p>}
          </Card>
        </div>
      )}

      {tab === "deployments" && (
        <Card title="Deployment history">{runs.data ? <History runs={runs.data} onOpen={setOpen} /> : <p className="py-6 text-center text-sm text-muted">Loading...</p>}</Card>
      )}

      {tab === "resources" && (
        <div className="space-y-4">
          <Card title="Applications" right={o && <FreshnessChip f={o.freshness} />}>{o ? <Apps snapshot={o.snapshot} /> : <p className="py-6 text-center text-sm text-muted">Loading...</p>}</Card>
          <div className="grid gap-4 md:grid-cols-5">
            <Card title="Azure resources" className="md:col-span-2" right={o && <FreshnessChip f={o.freshness} />}>{o ? <Resources snapshot={o.snapshot} /> : <p className="py-6 text-center text-sm text-muted">Loading...</p>}</Card>
            <Card title="About this lab" className="md:col-span-3">
              <p className="text-sm leading-6 text-muted">Demo mode runs on Azure Container Apps without a custom network, with a Neon Free PostgreSQL database. The private mode (VNet and Azure PostgreSQL) exists as code but is <span className="text-fg">not validated</span>: the tenant blocks the networking it needs. Teardown removes the lab's Azure resources. The database lives on Neon Free, outside Azure. Charges elsewhere in the subscription are not tracked here; check Azure Cost Management for the real bill.</p>
            </Card>
          </div>
        </div>
      )}

      {tab === "logs" && <LogsTab runs={runs.data ?? []} owner={owner} />}

      <footer className="mt-10 text-center text-xs text-muted">AzureBoat · logs are sanitized · no credentials are ever shown publicly</footer>

      {dialog === "deploy" && <DeployDialog onClose={() => setDialog(null)} onStarted={() => started("Deployment started. Approve the plan when it is ready.")} />}
      {dialog === "teardown" && <ConfirmDialog danger title="Tear down the lab" body="This destroys the lab's Azure resources (apps, environment, log workspace). The Neon database is not touched. You approve the destroy plan before it runs." confirmLabel="Start teardown" onClose={() => setDialog(null)} onConfirm={() => api.teardown().then(() => started("Teardown started"))} />}
      {dialog === "rollback" && <ConfirmDialog title="Roll back" body="Redeploys the previous different version (images of the earlier successful deployment). You approve the plan before it runs." confirmLabel="Start rollback" onClose={() => setDialog(null)} onConfirm={() => api.rollback().then(() => started("Rollback started"))} />}
      {open !== null && <RunDrawer id={open} owner={owner} onClose={() => setOpen(null)} />}
    </div>
  );
}

function LatestOps({ runs, onOpen }: { runs: RunSummary[]; onOpen: (id: number) => void }) {
  if (!runs.length) return <Empty>No operations yet.</Empty>;
  return (
    <ul className="divide-y divide-line">
      {runs.slice(0, 4).map((r) => {
        const ok = r.status === "completed" ? r.conclusion === "success" : null;
        return (
          <li key={r.id}>
            <button onClick={() => onOpen(r.id)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-fg">
              <span className="flex items-center gap-3"><Badge tone={r.kind === "deploy" ? "info" : r.kind === "rollback" ? "warn" : "mute"}>{r.kind}</Badge><span className="text-muted">{ago(r.createdAt)}</span></span>
              <Badge tone={ok === null ? "info" : ok ? "ok" : "bad"} pulse={ok === null}>{ok === null ? r.status.replace("_", " ") : r.conclusion}</Badge>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
