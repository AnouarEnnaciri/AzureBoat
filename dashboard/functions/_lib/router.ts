import type { Catalog, JobInfo, LabSnapshot, Overview, RunDetail, RunSummary } from "../../shared/types";
import { cookie, csrfOk, createToken, devFlag, Env, isReadOnly, MIN_SECRET, parseCookies, SESSION_COOKIE, sessionLogin, STATE_COOKIE } from "./auth";
import { loadCatalog } from "./catalog";
import { decryptOpenSsl } from "./crypto";
import { estimateCost } from "./cost";
import { explainErrors } from "./explain";
import { gh, GhError } from "./github";
import { availability, freshness, type ActionId } from "../../shared/actions";
import { isSim, simDetail, simOverview, simRuns } from "./simulate";
import { computePhases, isDigest, summarizeRun } from "./runs";
import { sanitizeLog } from "./sanitize";

const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });
const err = (status: number, message: string) => json({ error: message }, status);

type Ctx = { req: Request; env: Env; url: URL; waitUntil: (p: Promise<unknown>) => void };

// Small edge cache for public reads (keeps GitHub's rate limit safe when many people look).
async function cached<T>(ctx: Ctx, key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const c = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const k = new Request(`https://cache.azureboat.invalid/${key}`);
  if (c) {
    const hit = await c.match(k);
    if (hit) return (await hit.json()) as T;
  }
  const v = await fn();
  if (c) ctx.waitUntil(c.put(k, new Response(JSON.stringify(v), { headers: { "cache-control": `max-age=${ttl}` } })));
  return v;
}

interface GhJob { id: number; name: string; status: string; conclusion: string | null; steps?: { name: string; status: string; conclusion: string | null }[] }

async function listRuns(env: Env): Promise<RunSummary[]> {
  const data = await gh(env).call<{ workflow_runs: Parameters<typeof summarizeRun>[0][] }>("/actions/runs?branch=main&per_page=60");
  return data.workflow_runs.map(summarizeRun).filter((r): r is RunSummary => r !== null);
}

const isActive = (r: RunSummary) => r.status !== "completed";
const lifecycleSuccess = (r: RunSummary) => r.status === "completed" && r.conclusion === "success";

async function latestSnapshot(env: Env, ctx: Ctx): Promise<{ snapshot: LabSnapshot | null; runId: number | null }> {
  const g = gh(env);
  const list = await g.call<{ workflow_runs: { id: number }[] }>("/actions/workflows/status.yml/runs?status=success&per_page=1");
  const run = list.workflow_runs[0];
  if (!run) return { snapshot: null, runId: null };
  const snapshot = await cached(ctx, `snapshot-${run.id}`, 86400, async () => {
    const jobs = await g.call<{ jobs: GhJob[] }>(`/actions/runs/${run.id}/jobs`);
    const job = jobs.jobs[0];
    if (!job) return null;
    const text = await g.text(`/actions/jobs/${job.id}/logs`);
    const line = text.split("\n").find((l) => l.includes("STATUS_JSON "));
    if (!line) return null;
    try {
      return validSnapshot(JSON.parse(line.slice(line.indexOf("STATUS_JSON ") + 12)));
    } catch {
      return null;
    }
  });
  return { snapshot: validSnapshot(snapshot), runId: run.id };
}

/** A snapshot is trusted only if it has the expected shape and a plausible timestamp (not unparsable, not from the future). */
export function validSnapshot(v: unknown, now = Date.now()): LabSnapshot | null {
  const s = v as Partial<LabSnapshot> | null;
  if (!s || typeof s !== "object" || typeof s.generatedAt !== "string" || !Array.isArray(s.apps) || !Array.isArray(s.resources)) return null;
  const t = Date.parse(s.generatedAt);
  if (!Number.isFinite(t) || t > now + 5 * 60000) return null;
  return s as LabSnapshot;
}

function deriveState(runs: RunSummary[], snapshot: LabSnapshot | null): Overview["state"] {
  const active = runs.find(isActive);
  if (active) return active.kind === "teardown" ? "tearing-down" : "deploying";
  const last = runs.find((r) => r.status === "completed" && r.conclusion !== "cancelled" && r.conclusion !== "skipped");
  const snapAt = snapshot ? Date.parse(snapshot.generatedAt) : 0;
  if (last && Date.parse(last.updatedAt) > snapAt) {
    if (lifecycleSuccess(last)) return last.kind === "teardown" ? "offline" : "live";
    if (last.conclusion === "failure") return snapshot && snapshot.apps.length ? "degraded" : "offline";
  }
  if (!snapshot) return "unknown";
  if (!snapshot.apps.length) return "offline";
  return snapshot.apps.every((a) => a.state?.health === "Healthy") ? "live" : "degraded";
}

function isInferred(runs: RunSummary[], snapshot: LabSnapshot | null): boolean {
  if (runs.some(isActive)) return false;
  const last = runs.find((r) => r.status === "completed" && r.conclusion !== "cancelled" && r.conclusion !== "skipped");
  return !!last && Date.parse(last.updatedAt) > (snapshot ? Date.parse(snapshot.generatedAt) : 0) && (lifecycleSuccess(last) || last.conclusion === "failure");
}

function capabilitiesOf(runs: RunSummary[], snapshot: LabSnapshot | null) {
  const okRuns = runs.filter((r) => r.kind !== "teardown" && lifecycleSuccess(r) && isDigest(r.inputs?.smoke));
  const cur = okRuns[0]?.inputs;
  const prev = cur && okRuns.find((r) => r.inputs && (r.inputs.api !== cur.api || r.inputs.web !== cur.web || r.inputs.smoke !== cur.smoke));
  return { redeploy: okRuns.length > 0, rollback: !!prev, hasResources: (snapshot?.resources.length ?? 0) > 0 };
}

/** fresh = read GitHub directly (no edge cache) and never simulate: used to authorise an operation. */
async function overview(ctx: Ctx, fresh = false): Promise<Overview> {
  const { env } = ctx;
  const noSnap = { snapshot: null, runId: null };
  const [runs, snap, login] = await Promise.all([
    fresh ? listRuns(env) : cached(ctx, "runs", 10, () => listRuns(env)),
    // A failing snapshot lookup must not hide the run history; the lab simply counts as unverified.
    (fresh ? latestSnapshot(env, ctx) : cached(ctx, "snapshot-ref", 20, () => latestSnapshot(env, ctx))).catch(() => noSnap),
    sessionLogin(ctx.req, env),
  ]);
  const sim = !fresh && devFlag(ctx.env, "SIMULATE", ctx.url) ? ctx.url.searchParams.get("simulate") : null;
  if (isSim(sim)) return { ...simOverview(sim, estimateCost([], { mode: "", min: 0 })), session: { authenticated: !!login, login }, readOnly: isReadOnly(env), previewTools: true };
  const lastDeploy = runs.find((r) => r.kind !== "teardown" && lifecycleSuccess(r)) ?? null;
  const mode = lastDeploy?.inputs?.mode ?? "";
  const activeRun = runs.find(isActive) ?? null;
  return {
    snapshot: snap.snapshot,
    snapshotRunId: snap.runId,
    state: deriveState(runs, snap.snapshot),
    activeRun,
    lastDeploy,
    capabilities: capabilitiesOf(runs, snap.snapshot),
    freshness: freshness(snap.snapshot?.generatedAt ?? null, Date.now(), { inferred: isInferred(runs, snap.snapshot), active: !!activeRun }),
    cost: estimateCost(runs, { mode, min: Number(lastDeploy?.inputs?.minReplicas || 0) }),
    session: { authenticated: !!login, login },
    readOnly: isReadOnly(env),
    previewTools: devFlag(env, "SIMULATE", ctx.url),
  };
}

/** Public run pages are cached briefly so many visitors cannot exhaust GitHub's rate limit; approvals read fresh. */
const runDetailCached = (ctx: Ctx, id: number) => cached(ctx, `run-${id}`, 10, () => runDetail(ctx, id));

async function runDetail(ctx: Ctx, id: number): Promise<RunDetail | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const g = gh(ctx.env);
  const raw = await g.call<Parameters<typeof summarizeRun>[0]>(`/actions/runs/${id}`);
  const run = summarizeRun(raw);
  if (!run) return null;
  const jobsRaw = (await g.call<{ jobs: GhJob[] }>(`/actions/runs/${id}/jobs`)).jobs;
  const jobs: JobInfo[] = jobsRaw.map((j) => ({ name: j.name, status: j.status, conclusion: j.conclusion, steps: (j.steps ?? []).map((s) => ({ name: s.name, status: s.status, conclusion: s.conclusion })) }));
  const { phases, progress } = computePhases(jobs, run.status === "completed");
  // Logs: failed jobs first, otherwise the job that is running or ran last. Public view is always sanitised.
  const pick = jobsRaw.filter((j) => j.conclusion === "failure");
  const target = pick.length ? pick : jobsRaw.filter((j) => j.status !== "queued" && j.conclusion !== "skipped").slice(-1);
  let log: string[] = [];
  for (const j of target.slice(0, 2)) {
    try { log = log.concat([`── ${j.name} ──`], sanitizeLog(await g.text(`/actions/jobs/${j.id}/logs`), 200)); } catch { /* log not ready */ }
  }
  let pending: RunDetail["pending"] = null;
  if (run.status === "waiting") {
    try {
      const p = await g.call<{ environment: { name: string } }[]>(`/actions/runs/${id}/pending_deployments`);
      const planJob = jobsRaw.find((j) => /plan/i.test(j.name) && j.conclusion === "success");
      let planSummary: string[] | null = null;
      if (planJob) {
        const lines = sanitizeLog(await g.text(`/actions/jobs/${planJob.id}/logs`), 2000);
        planSummary = lines.filter((l) => /# .* will be |must be replaced|^Plan:|No changes/.test(l));
      }
      if (p[0]) pending = { environment: p[0].environment.name, waitingSince: run.updatedAt, planSummary };
    } catch { /* PAT lacks the permission: the approve button simply stays hidden */ }
  }
  return { run, phases, progress, jobs, pending, explanations: explainErrors(log), log: log.slice(-300) };
}

async function currentInputs(env: Env) {
  const runs = await listRuns(env);
  const ok = runs.filter((r) => r.kind !== "teardown" && lifecycleSuccess(r) && isDigest(r.inputs?.smoke));
  return { runs, ok };
}

function deployInputs(i: { mode: string; min: string; smoke: string; api: string; web: string }) {
  return {
    image_digest: i.smoke,
    payrail_mode: i.mode,
    payrail_backend_digest: i.mode === "demo" ? i.api : "",
    payrail_frontend_digest: i.mode === "demo" ? i.web : "",
    payrail_min_replicas: i.min,
  };
}

function validateDeploy(b: Record<string, unknown>): { mode: string; min: string; smoke: string; api: string; web: string } | string {
  const mode = b.mode === "off" ? "off" : "demo";
  const min = b.minReplicas === "1" ? "1" : "0";
  if (!isDigest(b.smoke)) return "smoke digest must be sha256:<64 hex>";
  if (mode === "demo" && (!isDigest(b.api) || !isDigest(b.web))) return "PayRail digests must be sha256:<64 hex>";
  return { mode, min, smoke: b.smoke as string, api: (b.api as string) ?? "", web: (b.web as string) ?? "" };
}

const noActive = async (env: Env) => !(await listRuns(env)).some(isActive);

// A dispatched run takes a few seconds to appear in the run list. Until then a second request would still see
// "no active run", so every dispatch leaves a short-lived marker (in-isolate and in the edge cache).
const LOCK_SECONDS = 45;
let localLock = 0;
const lockKey = new Request("https://cache.azureboat.invalid/operation-lock");
const edge = () => (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;

async function edgeLocked(): Promise<boolean> {
  const c = edge();
  return !!c && !!(await c.match(lockKey));
}

function markEdgeLock(ctx: Ctx): void {
  const c = edge();
  if (c) ctx.waitUntil(c.put(lockKey, new Response("1", { headers: { "cache-control": `max-age=${LOCK_SECONDS}` } })));
}

const BUSY = "Another operation was just requested. Wait for it to appear before starting a new one.";
const MAX_BODY = 4096;
const RECENT_MS = 60000;

/** Parses a small JSON object body. Anything else (array, null, scalar, oversize, invalid) is rejected. */
async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

async function ownerAction(ctx: Ctx, path: string): Promise<Response> {
  const { req, env } = ctx;
  if (!(await sessionLogin(req, env))) return err(401, "Sign in as the owner to run operations.");
  if (isReadOnly(env)) return err(403, "Read-only preview: infrastructure actions are disabled.");
  if (req.method !== "POST" || !csrfOk(req)) return err(403, "Request rejected (CSRF protection).");
  const body = await readBody(req);
  if (!body) return err(400, "The request body must be a small JSON object.");
  const mutating = path === "deploy" || path === "redeploy" || path === "rollback" || path === "teardown";
  if (!mutating) return perform(ctx, path, body);
  // One operation at a time: claim the lock before any await, so two simultaneous requests cannot both pass.
  if (Date.now() < localLock) return err(409, BUSY);
  localLock = Date.now() + LOCK_SECONDS * 1000;
  let res: Response | undefined;
  let ambiguous = false;
  try {
    if (await edgeLocked()) return (res = err(409, BUSY));
    // Prerequisites are enforced here, from fresh GitHub data, whatever the browser showed.
    const state = availability(await overview(ctx, true))[path as ActionId];
    if (!state.enabled) return (res = err(409, state.reason ?? "This action is not available now."));
    // Durable check that does not depend on this instance's memory: GitHub itself says whether an operation was just requested.
    if ((await listRuns(env)).some((r) => Date.now() - Date.parse(r.createdAt) < RECENT_MS)) return (res = err(409, BUSY));
    try {
      return (res = await perform(ctx, path, body));
    } catch (e) {
      // A timeout, network error or 5xx on the dispatch leaves it unknown whether GitHub started the run.
      // Keep the lock and say so, instead of inviting a retry that could start a second operation.
      if (e instanceof GhError && e.status >= 500) {
        ambiguous = true;
        return err(502, "The request may or may not have reached GitHub. Check the deployment history before trying again; new operations stay blocked for a minute.");
      }
      throw e;
    }
  } finally {
    if (res?.ok || ambiguous) markEdgeLock(ctx);
    else localLock = 0; // nothing was dispatched: release
  }
}

async function perform(ctx: Ctx, path: string, body: Record<string, unknown>): Promise<Response> {
  const { env } = ctx;
  const g = gh(env);
  if (path === "deploy" || path === "redeploy") {
    if (!(await noActive(env))) return err(409, "Another operation is still running.");
    let v: ReturnType<typeof validateDeploy>;
    if (path === "deploy") v = validateDeploy(body);
    else {
      const last = (await currentInputs(env)).ok[0]?.inputs;
      if (!last) return err(409, "No previous successful deployment to repeat.");
      v = { mode: last.mode || "demo", min: last.minReplicas || "0", smoke: last.smoke, api: last.api, web: last.web };
    }
    if (typeof v === "string") return err(400, v);
    await g.dispatch("deploy.yml", deployInputs(v));
    return json({ ok: true });
  }
  if (path === "rollback") {
    if (!(await noActive(env))) return err(409, "Another operation is still running.");
    const { ok } = await currentInputs(env);
    const cur = ok[0]?.inputs;
    const prev = ok.find((r) => r.inputs && cur && (r.inputs.api !== cur.api || r.inputs.web !== cur.web || r.inputs.smoke !== cur.smoke))?.inputs;
    if (!cur || !prev) return err(409, "There is no earlier different version to roll back to.");
    await g.dispatch("rollback.yml", { ...deployInputs({ mode: prev.mode || "demo", min: prev.minReplicas || "0", smoke: prev.smoke, api: prev.api, web: prev.web }), shift_traffic_first: body.emergency === true ? "true" : "false" });
    return json({ ok: true, target: { api: prev.api, web: prev.web, smoke: prev.smoke } });
  }
  if (path === "teardown") {
    if (body.confirm !== "destroy-lab") return err(400, 'Type "destroy-lab" to confirm.');
    if (!(await noActive(env))) return err(409, "Another operation is still running.");
    await g.dispatch("teardown.yml", { confirm: "destroy-lab" });
    return json({ ok: true });
  }
  if (path === "refresh") {
    await g.dispatch("status.yml", {});
    return json({ ok: true });
  }
  const m = /^(approve|reject)\/(\d+)$/.exec(path);
  if (m) {
    const id = Number(m[2]);
    if (!Number.isSafeInteger(id)) return err(400, "Invalid run id.");
    const detail = await runDetail(ctx, id);
    if (!detail || detail.run.status !== "waiting" || !detail.pending) return err(409, "This run is not waiting for approval.");
    if (detail.pending.environment !== "lab") return err(409, "Only the lab environment can be approved here.");
    if (m[1] === "approve") {
      const plan = detail.pending.planSummary ?? [];
      if (!plan.length) return err(409, "The plan summary is not available; approve it in GitHub instead.");
      if (detail.run.kind !== "teardown" && plan.some((l) => /will be destroyed|must be replaced/.test(l)))
        return err(409, "The plan destroys or replaces resources; review it in GitHub.");
    }
    const pend = await g.call<{ environment: { id: number; name: string }; current_user_can_approve: boolean }[]>(`/actions/runs/${id}/pending_deployments`);
    const lab = pend.find((p) => p.environment.name === "lab" && p.current_user_can_approve);
    if (!lab) return err(409, "The token cannot approve this deployment.");
    await g.call(`/actions/runs/${id}/pending_deployments`, { method: "POST", body: JSON.stringify({ environment_ids: [lab.environment.id], state: m[1] === "approve" ? "approved" : "rejected", comment: "" }) });
    return json({ ok: true });
  }
  return err(404, "Unknown action.");
}

async function credentials(ctx: Ctx): Promise<Response> {
  const { env } = ctx;
  if (!(await sessionLogin(ctx.req, env))) return err(401, "Owner only.");
  if (devFlag(env, "SIMULATE", ctx.url) && isReadOnly(env)) return json({ client: { user: "client.alpha@example.test", password: "simulated-not-a-real-password" }, ops: { user: "ops@example.test", password: "simulated-not-a-real-password" } });
  if (!env.DASHBOARD_CRED_KEY || env.DASHBOARD_CRED_KEY.length < MIN_SECRET) return err(404, "Credential sharing is not configured.");
  const g = gh(env);
  const runs = await listRuns(env);
  for (const r of runs) {
    if (r.status !== "completed") continue;
    if (r.kind === "teardown" && r.conclusion === "success") break;
    if (r.kind === "teardown" || r.conclusion !== "success" || r.inputs?.mode !== "demo") continue;
    const jobs = (await g.call<{ jobs: GhJob[] }>(`/actions/runs/${r.id}/jobs`)).jobs;
    const verify = jobs.find((j) => /verify/i.test(j.name) && j.conclusion === "success");
    if (!verify) continue;
    const text = await g.text(`/actions/jobs/${verify.id}/logs`);
    const m = /CREDENTIALS_BLOB ([A-Za-z0-9+/=]+)/.exec(text);
    if (!m) continue;
    try {
      return json(JSON.parse(await decryptOpenSsl(m[1], env.DASHBOARD_CRED_KEY)));
    } catch {
      return err(500, "The credentials could not be decrypted (key mismatch).");
    }
  }
  return err(404, "No active demo deployment with published credentials.");
}

async function auth(ctx: Ctx, path: string): Promise<Response> {
  const { env, url, req } = ctx;
  if (path === "login") {
    const state = crypto.randomUUID();
    const redirect = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(env.GH_OAUTH_CLIENT_ID)}&state=${state}&allow_signup=false`;
    return new Response(null, { status: 302, headers: { location: redirect, "set-cookie": cookie(STATE_COOKIE, state, 600) } });
  }
  if (path === "callback") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state || parseCookies(req.headers.get("cookie"))[STATE_COOKIE] !== state) return err(400, "Invalid sign-in state.");
    if (!env.OWNER_LOGIN || !env.SESSION_SECRET || env.SESSION_SECRET.length < MIN_SECRET) return err(503, "Sign-in is not configured.");
    let login: string | undefined;
    try {
      const t = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST", headers: { accept: "application/json", "content-type": "application/json", "user-agent": "azureboat-dashboard" },
        body: JSON.stringify({ client_id: env.GH_OAUTH_CLIENT_ID, client_secret: env.GH_OAUTH_CLIENT_SECRET, code }), signal: AbortSignal.timeout(10000),
      });
      const { access_token } = (await t.json()) as { access_token?: string };
      if (!access_token) return err(400, "Sign-in failed.");
      const u = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${access_token}`, "user-agent": "azureboat-dashboard" }, signal: AbortSignal.timeout(10000) });
      login = ((await u.json()) as { login?: string }).login;
    } catch {
      return err(502, "GitHub did not answer the sign-in request.");
    }
    if (!login || login !== env.OWNER_LOGIN) return new Response(null, { status: 302, headers: { location: "/?denied=1", "set-cookie": cookie(STATE_COOKIE, "", 0) } });
    const token = await createToken(login, env.SESSION_SECRET, 12 * 3600);
    const h = new Headers({ location: "/" });
    h.append("set-cookie", cookie(SESSION_COOKIE, token, 12 * 3600));
    h.append("set-cookie", cookie(STATE_COOKIE, "", 0));
    return new Response(null, { status: 302, headers: h });
  }
  if (path === "logout" && req.method === "POST" && csrfOk(req)) return json({ ok: true }, 200, { "set-cookie": cookie(SESSION_COOKIE, "", 0) });
  return err(404, "Unknown route.");
}

export async function handle(req: Request, env: Env, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\//, "").replace(/\/$/, "");
  const ctx: Ctx = { req, env, url, waitUntil };
  try {
    if (path.startsWith("auth/")) return await auth(ctx, path.slice(5));
    if (path.startsWith("actions/")) return await ownerAction(ctx, path.slice(8));
    if (path === "credentials") return await credentials(ctx);
    if (req.method !== "GET") return err(405, "Method not allowed.");
    if (path === "overview") return json(await overview(ctx));
    const sim = devFlag(env, "SIMULATE", url) ? url.searchParams.get("simulate") : null;
    if (path === "runs" && isSim(sim)) return json(simRuns(sim));
    if (path === "runs") return json(await cached(ctx, "runs", 10, () => listRuns(env)));
    if (path === "catalog") return json(await cached<Catalog>(ctx, "catalog", 300, loadCatalog));
    const m = /^runs\/(\d+)$/.exec(path);
    if (m && devFlag(env, "SIMULATE", url) && Number(m[1]) >= 9000000 && Number(m[1]) < 9100000) {
      const d = simDetail(Number(m[1]));
      return d ? json(d) : err(404, "Unknown run.");
    }
    if (m) {
      const d = await runDetailCached(ctx, Number(m[1]));
      return d ? json(d) : err(404, "Unknown run.");
    }
    return err(404, "Unknown route.");
  } catch (e) {
    console.error(e instanceof GhError ? `github ${e.status}` : String(e));
    if (e instanceof GhError) {
      if (e.status === 429) return err(503, "GitHub rate limit reached. Try again in a few minutes.");
      return err(e.status === 404 ? 404 : e.status === 504 ? 504 : 502, "The deployment engine did not answer (GitHub).");
    }
    return err(500, "Unexpected error.");
  }
}
