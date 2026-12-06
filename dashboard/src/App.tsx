import { useState } from "react";
import type { Overview } from "../shared/types";
import { api } from "./api";
import { ago, usePoll } from "./hooks";
import { LiveRun, Explanations, LogView, Stepper, Approval } from "./Progress";
import { Apps, Costs, ConfirmDialog, Credentials, DeployDialog, History, Resources } from "./Panels";
import { Badge, Button, Card, Dialog, Tone } from "./ui";

const STATE: Record<Overview["state"], { label: string; tone: Tone; text: string }> = {
  offline: { label: "Offline", tone: "mute", text: "Nothing is running and nothing is billed. Deploy PayRail on demand." },
  deploying: { label: "Deploying", tone: "info", text: "An operation is in progress." },
  live: { label: "Live", tone: "ok", text: "PayRail is deployed and healthy." },
  degraded: { label: "Degraded", tone: "bad", text: "The last operation failed or an application is unhealthy." },
  "tearing-down": { label: "Tearing down", tone: "warn", text: "Resources are being removed." },
  unknown: { label: "Unknown", tone: "mute", text: "Waiting for the first status snapshot." },
};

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

export default function App() {
  const ov = usePoll(api.overview, 8000);
  const runs = usePoll(api.runs, 8000);
  const o = ov.data;
  const active = o?.activeRun ?? null;
  const live = usePoll(() => (active ? api.run(active.id) : Promise.resolve(null)), 4000, [active?.id]);
  const [dialog, setDialog] = useState<null | "deploy" | "teardown" | "rollback">(null);
  const [open, setOpen] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const owner = !!o?.session.authenticated;
  const s = o ? STATE[o.state] : STATE.unknown;
  const busy = !!active;
  const refreshAll = () => { void ov.reload(); void runs.reload(); void live.reload(); };
  const started = (m: string) => { setToast(m); refreshAll(); setTimeout(() => setToast(null), 6000); setTimeout(refreshAll, 4000); };
  const payrail = o?.snapshot?.apps.find((a) => a.name === "ca-azureboat-payrail-web");
  const denied = new URLSearchParams(location.search).has("denied");

  return (
    <div className="mx-auto min-h-screen max-w-5xl px-4 pb-16 sm:px-6">
      <header className="flex items-center justify-between py-6">
        <a href="/" className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
          <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden><path d="M16 4 29 27H3z" fill="currentColor" /></svg>AzureBoat
        </a>
        <div className="flex items-center gap-3 text-sm">
          <a className="hidden text-muted hover:text-fg sm:inline" href="https://github.com/AnouarEnnaciri/AzureBoat" target="_blank" rel="noreferrer">GitHub ↗</a>
          {owner ? (
            <Button variant="ghost" onClick={async () => { await api.logout(); location.reload(); }}>Sign out</Button>
          ) : (
            <a href="/api/auth/login" className="inline-flex h-9 items-center rounded-lg border border-line-strong px-3.5 font-medium hover:bg-white/5">Owner sign in</a>
          )}
        </div>
      </header>

      {denied && <p className="mb-4 rounded-lg border border-bad/30 bg-bad/10 px-4 py-2 text-sm text-bad" role="alert">That GitHub account is not the owner. Public view only.</p>}
      {ov.error && <p className="mb-4 rounded-lg border border-warn/30 bg-warn/10 px-4 py-2 text-sm text-warn" role="alert">{ov.error}</p>}

      <section className="rounded-2xl border border-line bg-panel p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <Badge tone={s.tone} pulse={o?.state === "deploying" || o?.state === "tearing-down"}>{s.label}</Badge>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">PayRail on Azure, on demand</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted">{s.text} Every operation runs in GitHub Actions; this page shows its real state{o?.snapshot ? ` (lab snapshot ${ago(o.snapshot.generatedAt)})` : ""}.</p>
          </div>
          {payrail?.url && o?.state !== "tearing-down" && (
            <a href={payrail.url} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-lg bg-fg px-4 text-sm font-medium text-bg hover:bg-white">Open PayRail ↗</a>
          )}
        </div>
        {owner ? (
          <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-6">
            <Button variant="primary" disabled={busy} onClick={() => setDialog("deploy")}>Deploy</Button>
            <Button disabled={busy || !o?.lastDeploy} onClick={() => api.redeploy().then(() => started("Redeploy started"), (e) => setToast((e as Error).message))}>Redeploy</Button>
            <Button disabled={busy || !o?.lastDeploy} onClick={() => setDialog("rollback")}>Roll back</Button>
            <Button variant="danger" disabled={busy || o?.state === "offline"} onClick={() => setDialog("teardown")}>Tear down</Button>
            <Button variant="ghost" onClick={() => api.refresh().then(() => started("Status refresh requested"), (e) => setToast((e as Error).message))}>Refresh status</Button>
          </div>
        ) : (
          <p className="mt-6 border-t border-line pt-4 text-xs text-muted">Public view: read-only and sanitized. Only the owner can run operations.</p>
        )}
        {toast && <p className="mt-3 text-sm text-info" role="status">{toast}</p>}
      </section>

      {live.data && <div className="mt-4"><LiveRun d={live.data} owner={owner} reload={refreshAll} /></div>}

      <div className="mt-4 grid gap-4 md:grid-cols-5">
        <Card title="Applications" className="md:col-span-3"><Apps snapshot={o?.snapshot ?? null} /></Card>
        <Card title="Estimated cost" className="md:col-span-2">{o ? <Costs cost={o.cost} /> : null}</Card>
      </div>

      {owner && o?.state === "live" && payrail && <Card title="Demo credentials" className="mt-4"><Credentials /></Card>}

      <Card title="Deployment history" className="mt-4"><History runs={runs.data ?? []} onOpen={setOpen} /></Card>

      <div className="mt-4 grid gap-4 md:grid-cols-5">
        <Card title="Resources" className="md:col-span-2"><Resources snapshot={o?.snapshot ?? null} /></Card>
        <Card title="About this lab" className="md:col-span-3">
          <p className="text-sm leading-6 text-muted">Demo mode runs on Azure Container Apps without a custom network, with a Neon Free PostgreSQL database. The private mode (VNet and Azure PostgreSQL) exists as code but is <span className="text-fg">not validated</span>: the tenant blocks the networking it needs. Teardown removes every Azure resource; the database lives on Neon and costs nothing.</p>
        </Card>
      </div>

      <footer className="mt-10 text-center text-xs text-muted">AzureBoat · logs are sanitized · no credentials are ever shown publicly</footer>

      {dialog === "deploy" && <DeployDialog onClose={() => setDialog(null)} onStarted={() => started("Deployment started. Approve the plan when it is ready.")} />}
      {dialog === "teardown" && <ConfirmDialog danger title="Tear down the lab" body="This destroys every Azure resource of the lab (apps, environment, logs). The Neon database is not touched. You approve the destroy plan before it runs." confirmLabel="Start teardown" onClose={() => setDialog(null)} onConfirm={() => api.teardown().then(() => started("Teardown started"))} />}
      {dialog === "rollback" && <ConfirmDialog title="Roll back" body="Redeploys the previous different version (images of the earlier successful deployment). You approve the plan before it runs." confirmLabel="Start rollback" onClose={() => setDialog(null)} onConfirm={() => api.rollback().then(() => started("Rollback started"))} />}
      {open !== null && <RunDrawer id={open} owner={owner} onClose={() => setOpen(null)} />}
    </div>
  );
}
