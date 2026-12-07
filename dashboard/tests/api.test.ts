// API validation with a MOCKED GitHub. Nothing here talks to GitHub, Azure or Neon: global fetch is replaced
// by an in-memory fake, so these tests prove the dashboard's own rules (auth, CSRF, locking, prerequisites,
// error handling, redaction), not the behaviour of the real services.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToken } from "../functions/_lib/auth";

const SECRET = "test-session-secret-0123456789-abcdefghij";
const PAT = "ghp_TESTONLYTOKEN0123456789abcdefghijkl";
const CLIENT_SECRET = "oauth-client-secret-test-only";
const CRED_KEY = "test-credential-key-0123456789-abcdefgh";
const HOST = "https://dash.example.com";
const dg = (c: string) => "sha256:" + c.repeat(64);
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60000).toISOString();

interface World {
  runs: Record<string, unknown>[];
  jobs: Record<number, Record<string, unknown>[]>;
  logs: Record<number, string>;
  pending: Record<number, unknown[]>;
  snapshot: unknown;
  statusRuns: number;
  fail: (url: string, method: string) => Response | Error | undefined;
  calls: { method: string; url: string; body?: string; auth?: string | null }[];
  oauth: { token?: string; login?: string; down?: boolean };
}

const run = (id: number, title: string, status = "completed", conclusion: string | null = "success", minAgo = 30, branch = "main") => ({
  id, name: title, display_title: title, status, conclusion, created_at: iso(minAgo + 5), updated_at: iso(minAgo), run_started_at: iso(minAgo + 5),
  head_sha: "abcdef0123456", html_url: `https://github.com/o/r/actions/runs/${id}`, head_branch: branch,
});
const deployTitle = (api: string, web: string, smoke = dg("5")) => `deploy | mode=demo | min=0 | smoke=${smoke} | api=${api} | web=${web}`;
const snap = (minAgo = 2, apps = true) => ({
  generatedAt: iso(minAgo), resourceGroup: { name: "rg", exists: apps },
  resources: apps ? [{ type: "Microsoft.App/containerApps", name: "ca" }] : [],
  apps: apps ? [{ name: "ca", url: "https://ca.example.test", state: { health: "Healthy" } }] : [],
});

function newWorld(): World {
  return {
    // Newest first, as GitHub returns them. Two successful deploys with different images, so rollback is possible.
    runs: [run(103, deployTitle(dg("b"), dg("c")), "completed", "success", 60), run(102, deployTitle(dg("1"), dg("2")), "completed", "success", 600)],
    jobs: {}, logs: {}, pending: {}, snapshot: snap(), statusRuns: 1, fail: () => undefined, calls: [], oauth: {},
  };
}

function installFetch(w: World) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers as HeadersInit);
    w.calls.push({ method, url, body: typeof init?.body === "string" ? init.body : undefined, auth: headers.get("authorization") });
    const injected = w.fail(url, method);
    if (injected instanceof Error) throw injected;
    if (injected) return injected;
    const text = (t: string, status = 200) => new Response(t, { status });
    const js = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://github.com/login/oauth/access_token")) return w.oauth.down ? text("x", 500) : js({ access_token: w.oauth.token });
    if (url === "https://api.github.com/user") return js({ login: w.oauth.login });
    const m = /^https:\/\/api\.github\.com\/repos\/o\/r(\/.*)$/.exec(url);
    if (!m) return text("unmocked " + url, 500);
    const p = m[1];
    if (method === "POST" && /\/dispatches$/.test(p)) return new Response(null, { status: 204 });
    if (method === "POST" && /pending_deployments$/.test(p)) return js([]);
    if (/^\/actions\/runs\?/.test(p)) return js({ workflow_runs: w.runs });
    if (/^\/actions\/workflows\/status\.yml\/runs/.test(p)) return js({ workflow_runs: w.snapshot && w.statusRuns ? [{ id: 500 }] : [] });
    if (p === "/actions/runs/500/jobs") return js({ jobs: [{ id: 5000, name: "snapshot", status: "completed", conclusion: "success" }] });
    if (p === "/actions/jobs/5000/logs") return text(`2026-12-07T00:00:00Z STATUS_JSON ${JSON.stringify(w.snapshot)}\n`);
    let r = /^\/actions\/runs\/(\d+)$/.exec(p);
    if (r) { const f = w.runs.find((x) => x.id === Number(r![1])); return f ? js(f) : text("{}", 404); }
    r = /^\/actions\/runs\/(\d+)\/jobs$/.exec(p);
    if (r) return js({ jobs: w.jobs[Number(r[1])] ?? [] });
    r = /^\/actions\/jobs\/(\d+)\/logs$/.exec(p);
    if (r) return w.logs[Number(r[1])] !== undefined ? text(w.logs[Number(r[1])]) : text("gone", 404);
    r = /^\/actions\/runs\/(\d+)\/pending_deployments$/.exec(p);
    if (r) return js(w.pending[Number(r[1])] ?? []);
    return text("unmocked " + p, 404);
  });
}

type Opts = { method?: string; cookie?: string; csrf?: boolean; origin?: string | null; body?: unknown; raw?: string; host?: string };
const writes = (w: World) => w.calls.filter((c) => c.method !== "GET" && c.url.startsWith("https://api.github.com"));
const dispatches = (w: World) => w.calls.filter((c) => c.method === "POST" && /\/dispatches$/.test(c.url));

let w: World;
let handle: (req: Request, env: never, waitUntil: (p: Promise<unknown>) => void) => Promise<Response>;
const baseEnv = {
  GH_PAT: PAT, REPO: "o/r", OWNER_LOGIN: "owner", GH_OAUTH_CLIENT_ID: "client-id", GH_OAUTH_CLIENT_SECRET: CLIENT_SECRET,
  SESSION_SECRET: SECRET, DASHBOARD_CRED_KEY: CRED_KEY, READ_ONLY: "0", // explicit: the only value that allows writes
  WRITES_UNTIL: "2099-01-01T00:00:00Z",
};
const E = (extra: Record<string, string> = {}) => ({ ...baseEnv, ...extra }) as never;

type Res = Omit<Response, "json"> & { json(): Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(path: string, env: never, o: Opts = {}): Promise<Res> {
  const host = o.host ?? HOST;
  const headers: Record<string, string> = {};
  if (o.cookie) headers.cookie = o.cookie;
  if (o.csrf !== false && (o.method ?? "GET") !== "GET") headers["x-azureboat"] = "1";
  if (o.origin !== null && (o.method ?? "GET") !== "GET") headers.origin = o.origin ?? host;
  const body = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
  const req = new Request(`${host}/api/${path}`, { method: o.method ?? "GET", headers, body });
  return (await handle(req, env, () => {})) as Res;
}
const owner = async (extra?: Record<string, unknown>) => `azureboat_session=${await createToken("owner", SECRET, 3600, Date.now())}`;
const post = async (path: string, env: never, body: unknown = {}, o: Opts = {}) => call(path, env, { method: "POST", cookie: await owner(), body, ...o });

beforeEach(async () => {
  vi.resetModules(); // fresh in-isolate operation lock for every test
  vi.spyOn(console, "error").mockImplementation(() => {});
  w = newWorld();
  installFetch(w);
  handle = (await import("../functions/_lib/router")).handle as never;
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const advance = (sec: number) => vi.setSystemTime(new Date(Date.now() + sec * 1000));

const DEPLOY_BODY = { mode: "demo", minReplicas: "0", smoke: dg("5"), api: dg("b"), web: dg("c") };

// ───────────────────────── 1. authentication and authorisation ─────────────────────────
describe("authentication and authorisation (mocked GitHub)", () => {
  const ACTIONS = ["deploy", "redeploy", "rollback", "teardown", "refresh", "approve/9", "reject/9"];

  it("rejects every infrastructure action without a session and dispatches nothing", async () => {
    for (const a of ACTIONS) {
      const r = await call(`actions/${a}`, E(), { method: "POST", body: { confirm: "destroy-lab", ...DEPLOY_BODY } });
      expect(r.status, a).toBe(401);
    }
    expect(writes(w)).toHaveLength(0);
  });

  it("rejects tampered, expired, foreign-secret and non-owner session cookies", async () => {
    const good = await createToken("owner", SECRET, 3600);
    const [p, exp, sig] = good.split(".");
    const forged = [
      `${Buffer.from("eve").toString("base64url")}.${exp}.${sig}`, // payload swapped, signature kept
      `${p}.${Number(exp) + 86400 * 365}.${sig}`, // expiry extended
      `${p}.${exp}.${sig.slice(0, -2)}AA`, // signature altered
      `${p}.${exp}`, // truncated
      await createToken("owner", SECRET, 3600, Date.now() - 7200_000), // expired two hours ago
      await createToken("owner", "another-secret-0123456789-abcdefghijklmn", 3600), // signed with a different secret
      await createToken("eve", SECRET, 3600), // valid signature, wrong account
      "", "garbage", "a.b.c",
    ];
    for (const t of forged) {
      const r = await call("actions/refresh", E(), { method: "POST", cookie: `azureboat_session=${t}`, body: {} });
      expect(r.status, t.slice(0, 30)).toBe(401);
    }
    expect(writes(w)).toHaveLength(0);
    // sanity: the untampered token works
    expect((await call("actions/refresh", E(), { method: "POST", cookie: `azureboat_session=${good}`, body: {} })).status).toBe(200);
  });

  it("fails closed when the session secret is missing or too short", async () => {
    for (const secret of ["", "short"]) {
      const t = await createToken("owner", secret || "x", 3600);
      const r = await call("actions/refresh", E({ SESSION_SECRET: secret }), { method: "POST", cookie: `azureboat_session=${t}`, body: {} });
      expect(r.status).toBe(401);
    }
    const t = await createToken("owner", SECRET, 3600);
    expect((await call("actions/refresh", E({ OWNER_LOGIN: "" }), { method: "POST", cookie: `azureboat_session=${t}`, body: {} })).status).toBe(401);
  });

  it("enforces CSRF: header, same-origin Origin, POST only", async () => {
    const c = await owner();
    const cases: [string, Opts][] = [
      ["missing custom header", { method: "POST", cookie: c, csrf: false, body: {} }],
      ["missing Origin", { method: "POST", cookie: c, origin: null, body: {} }],
      ["foreign Origin", { method: "POST", cookie: c, origin: "https://evil.example", body: {} }],
      ["Origin: null", { method: "POST", cookie: c, origin: "null", body: {} }],
      ["lookalike Origin", { method: "POST", cookie: c, origin: "https://dash.example.com.evil.example", body: {} }],
      ["GET instead of POST", { method: "GET", cookie: c }],
    ];
    for (const [name, o] of cases) expect((await call("actions/refresh", E(), o)).status, name).toBe(403);
    expect(writes(w)).toHaveLength(0);
  });

  it("OAuth: state is required and bound to the browser; only the owner account gets a session", async () => {
    const env = E();
    // login redirect: no scopes, no secret, state cookie
    const login = await call("auth/login", env);
    expect(login.status).toBe(302);
    const loc = login.headers.get("location")!;
    expect(loc).toContain("client_id=client-id");
    expect(loc).not.toContain("scope=");
    expect(loc).not.toContain(CLIENT_SECRET);
    const state = /state=([\w-]+)/.exec(loc)![1];
    expect(login.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax/);

    // missing / mismatching state
    expect((await call("auth/callback?code=c&state=x", env)).status).toBe(400);
    expect((await call(`auth/callback?code=c&state=${state}`, env, { cookie: "azureboat_oauth=other" })).status).toBe(400);
    expect((await call(`auth/callback?state=${state}`, env, { cookie: `azureboat_oauth=${state}` })).status).toBe(400);

    // wrong GitHub account → denied, no session cookie
    w.oauth = { token: "gho_x", login: "intruder" };
    const denied = await call(`auth/callback?code=c&state=${state}`, env, { cookie: `azureboat_oauth=${state}` });
    expect(denied.headers.get("location")).toBe("/?denied=1");
    expect(denied.headers.get("set-cookie") ?? "").not.toContain("azureboat_session=");

    // GitHub refuses the code
    w.oauth = {};
    expect((await call(`auth/callback?code=c&state=${state}`, env, { cookie: `azureboat_oauth=${state}` })).status).toBe(400);
    // GitHub down
    w.oauth = { down: true };
    expect([400, 502]).toContain((await call(`auth/callback?code=c&state=${state}`, env, { cookie: `azureboat_oauth=${state}` })).status);

    // the owner → hardened session cookie
    w.oauth = { token: "gho_x", login: "owner" };
    const ok = await call(`auth/callback?code=c&state=${state}`, env, { cookie: `azureboat_oauth=${state}` });
    expect(ok.status).toBe(302);
    const cookies = ok.headers.getSetCookie().join("\n");
    expect(cookies).toMatch(/azureboat_session=[^;]+; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax/);
    expect(cookies).not.toContain(SECRET);
    expect(cookies).not.toContain(PAT);
    // the code exchange sent the client secret to GitHub only
    const exch = w.calls.find((c) => c.url.includes("login/oauth/access_token"))!;
    expect(exch.url.startsWith("https://github.com/")).toBe(true);
  });

  it("OAuth refuses to sign anyone in when the secrets are not configured", async () => {
    w.oauth = { token: "gho_x", login: "owner" };
    const r = await call("auth/callback?code=c&state=s", E({ SESSION_SECRET: "short" }), { cookie: "azureboat_oauth=s" });
    expect(r.status).toBe(503);
    expect(r.headers.get("set-cookie") ?? "").not.toContain("azureboat_session");
  });

  it("logout needs CSRF; credentials are owner-only", async () => {
    expect((await call("auth/logout", E(), { method: "POST", csrf: false })).status).toBe(404);
    const out = await call("auth/logout", E(), { method: "POST" });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call("credentials", E())).status).toBe(401);
    expect((await call("credentials", E(), { cookie: "azureboat_session=forged" })).status).toBe(401);
  });

  it("public visitors read sanitised data and never receive secrets", async () => {
    w.jobs[103] = [{ id: 1030, name: "verify", status: "completed", conclusion: "failure", steps: [] }];
    w.logs[1030] = [
      "2026-12-07T00:00:00Z id=/subscriptions/deadbeef-2222-3333-4444-555555555555/resourceGroups/rg",
      "2026-12-07T00:00:01Z DB jdbc:postgresql://ep-cool-1.eu.aws.neon.tech/db?user=u&password=hunter2hunter2",
      `2026-12-07T00:00:02Z Authorization: Bearer ${PAT}`,
      "2026-12-07T00:00:03Z https://storage.example/x?sv=2024&sig=abcdef123456%2Bxyz&se=2026",
      "2026-12-07T00:00:04Z -----BEGIN PRIVATE KEY-----",
      "2026-12-07T00:00:05Z CREDENTIALS_BLOB U2FsdGVkX1+abcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdef",
      "2026-12-07T00:00:06Z token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abcdefghijk and ip 10.1.2.3",
    ].join("\n");
    const bodies: string[] = [];
    for (const path of ["overview", "runs", "runs/103"]) {
      const r = await call(path, E());
      expect(r.status, path).toBe(200);
      bodies.push(await r.text());
    }
    const all = bodies.join("\n");
    for (const secret of [PAT, SECRET, CLIENT_SECRET, CRED_KEY, "deadbeef", "hunter2", "neon.tech", "sig=abcdef", "BEGIN PRIVATE", "U2FsdGVk", "eyJhbGci", "10.1.2.3"])
      expect(all, secret).not.toContain(secret);
    expect(JSON.parse(bodies[0]).session).toEqual({ authenticated: false, login: null });
    expect(writes(w)).toHaveLength(0);
    // the credential was only ever sent to GitHub's API host
    expect(w.calls.filter((c) => c.auth).every((c) => c.url.startsWith("https://api.github.com/"))).toBe(true);
  });
});

// ───────────────────────── 2. infrastructure safety ─────────────────────────
describe("infrastructure safety (mocked GitHub)", () => {
  const localHost = "http://localhost:8788";
  const devEnv = (x: Record<string, string> = {}) => E({ DEV_BYPASS: "1", ...x });

  it("READ_ONLY blocks every infrastructure route server-side, even with the local auth bypass", async () => {
    for (const a of ["deploy", "redeploy", "rollback", "teardown", "refresh", "approve/9", "reject/9"]) {
      const r = await call(`actions/${a}`, devEnv({ READ_ONLY: "1" }), { method: "POST", host: localHost, body: { confirm: "destroy-lab", ...DEPLOY_BODY } });
      expect(r.status, a).toBe(403);
    }
    expect(writes(w)).toHaveLength(0);
  });

  it("only the exact explicit READ_ONLY=\"0\" allows writes; unset, empty and malformed values deny them", async () => {
    const unset = { ...baseEnv, DEV_BYPASS: "1" } as Record<string, string | undefined>;
    delete unset.READ_ONLY;
    const denied: [string, never][] = [["unset", unset as never], ...["", "1", "true", "yes", "on", " 0", "0 ", "00", "false", "FALSE", "no", "off", "null"].map((v) => [JSON.stringify(v), devEnv({ READ_ONLY: v })] as [string, never])];
    for (const [name, env] of denied) {
      for (const a of ["refresh", "deploy", "teardown", "rollback", "redeploy"]) {
        const r = await call(`actions/${a}`, env, { method: "POST", host: localHost, body: { confirm: "destroy-lab", ...DEPLOY_BODY } });
        expect(r.status, `${name} ${a}`).toBe(403);
      }
      expect((await (await call("overview", env, { host: localHost })).json()).readOnly, name).toBe(true);
    }
    expect(writes(w)).toHaveLength(0);
    expect((await call("actions/refresh", devEnv({ READ_ONLY: "0" }), { method: "POST", host: localHost, body: {} })).status).toBe(200);
  });

  it("the GitHub client itself refuses writes in read-only mode, whatever calls it", async () => {
    const { gh } = await import("../functions/_lib/github");
    const g = gh(E({ READ_ONLY: "1" }));
    await expect(g.dispatch("deploy.yml", {})).rejects.toMatchObject({ status: 403 });
    await expect(g.call("/x", { method: "post" })).rejects.toMatchObject({ status: 403 });
    await expect(g.call("/x", { method: "DELETE" })).rejects.toMatchObject({ status: 403 });
    expect(w.calls).toHaveLength(0);
  });

  it("the development auth bypass works on localhost only", async () => {
    for (const host of [HOST, "https://localhost.evil.example", "https://127.0.0.1.evil.example", "https://evil.example"]) {
      const r = await call("actions/refresh", devEnv(), { method: "POST", host, body: {} });
      expect(r.status, host).toBe(401);
    }
    expect(writes(w)).toHaveLength(0);
    expect((await call("actions/refresh", devEnv(), { method: "POST", host: localHost, body: {} })).status).toBe(200);
  });

  it("simulation is honoured on localhost only and never reaches action decisions", async () => {
    const sim = E({ SIMULATE: "1" });
    const pub = await (await call("overview?simulate=deploying", sim)).json();
    expect(pub.simulated).toBeUndefined(); // public host: ignored
    expect((await call("runs/9000001", sim)).status).toBe(404); // not served from fabricated data
    const loc = await (await call("overview?simulate=deploying", sim, { host: localHost })).json();
    expect(loc.simulated).toBe("deploying"); // local: allowed
    expect((await call("credentials", E({ SIMULATE: "1", READ_ONLY: "1" }), { cookie: await owner() })).status).toBe(404); // fake credentials: local only
    // A simulated "everything is fine" view must not authorise an action while a real run is active.
    w.runs.unshift(run(104, "teardown", "in_progress", null, 1));
    const r = await call("actions/deploy?simulate=live", devEnv({ SIMULATE: "1" }), { method: "POST", host: localHost, body: DEPLOY_BODY });
    expect(r.status).toBe(409);
    expect(dispatches(w)).toHaveLength(0);
  });

  it("rejects malformed requests without side effects", async () => {
    const env = E();
    const c = await owner();
    const bad: [string, string][] = [["invalid json", "{nope"], ["array", "[1]"], ["null", "null"], ["scalar", "5"], ["oversized", JSON.stringify({ x: "a".repeat(5000) })]];
    for (const [name, raw] of bad) expect((await call("actions/deploy", env, { method: "POST", cookie: c, raw })).status, name).toBe(400);
    expect((await call("actions/nonsense", env, { method: "POST", cookie: c, body: {} })).status).toBe(404);
    expect((await call("actions/approve/abc", env, { method: "POST", cookie: c, body: {} })).status).toBe(404);
    expect((await call("actions/approve/99999999999999999999999", env, { method: "POST", cookie: c, body: {} })).status).toBe(400);
    expect((await call("actions/deploy", env, { method: "PUT", cookie: c, body: {} })).status).toBe(403);
    expect((await call("overview", env, { method: "DELETE" })).status).toBe(405);
    for (const id of ["abc", "0", "99999999999999999999999", "-1"]) expect([404]).toContain((await call(`runs/${id}`, env)).status);
    expect(writes(w)).toHaveLength(0);
  });

  it("validates deploy inputs server-side (digests, confirmation text)", async () => {
    const env = E();
    for (const body of [{}, { ...DEPLOY_BODY, smoke: "latest" }, { ...DEPLOY_BODY, api: "sha256:abc" }, { ...DEPLOY_BODY, web: dg("g") }, { ...DEPLOY_BODY, api: dg("b") + "; rm -rf /" }]) {
      expect((await post("actions/deploy", env, body)).status).toBe(400);
    }
    expect((await post("actions/teardown", env, {})).status).toBe(400);
    expect((await post("actions/teardown", env, { confirm: "yes" })).status).toBe(400);
    expect(dispatches(w)).toHaveLength(0);
  });

  it("only dispatches the allow-listed workflows on main", async () => {
    const env = E();
    expect((await post("actions/deploy", env, DEPLOY_BODY)).status).toBe(200);
    advance(60); // the operation lock lasts 45 s by design
    expect((await post("actions/teardown", env, { confirm: "destroy-lab" })).status).toBe(200);
    for (const d of dispatches(w)) {
      expect(d.url).toMatch(/\/actions\/workflows\/(deploy|rollback|teardown|status)\.yml\/dispatches$/);
      expect(JSON.parse(d.body!).ref).toBe("main");
    }
  });
});


// ───────────────────────── 3. concurrency and prerequisites ─────────────────────────
describe("concurrency and server-side prerequisites (mocked GitHub)", () => {
  it("two simultaneous deploy requests dispatch exactly once", async () => {
    const c = await owner();
    const rs = await Promise.all([1, 2, 3].map(() => call("actions/deploy", E(), { method: "POST", cookie: c, body: DEPLOY_BODY })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(dispatches(w)).toHaveLength(1);
  });

  it("conflicting simultaneous operations (deploy + teardown) dispatch one only", async () => {
    const c = await owner();
    const [a, b] = await Promise.all([
      call("actions/deploy", E(), { method: "POST", cookie: c, body: DEPLOY_BODY }),
      call("actions/teardown", E(), { method: "POST", cookie: c, body: { confirm: "destroy-lab" } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(dispatches(w)).toHaveLength(1);
  });

  it("the lock covers the gap until the new run shows up, then expires", async () => {
    expect((await post("actions/deploy", E(), DEPLOY_BODY)).status).toBe(200);
    expect((await post("actions/rollback", E())).status).toBe(409); // run not listed yet
    advance(46);
    expect((await post("actions/rollback", E())).status).toBe(200);
  });

  it("a rejected request releases the lock", async () => {
    expect((await post("actions/deploy", E(), { ...DEPLOY_BODY, smoke: "bad" })).status).toBe(400);
    expect((await post("actions/deploy", E(), DEPLOY_BODY)).status).toBe(200);
  });

  it("an active run blocks every operation, whatever the browser believed", async () => {
    for (const status of ["queued", "in_progress", "waiting"]) {
      w.runs = [run(110, deployTitle(dg("b"), dg("c")), status, null, 1), ...w.runs];
      for (const [a, body] of [["deploy", DEPLOY_BODY], ["redeploy", {}], ["rollback", {}], ["teardown", { confirm: "destroy-lab" }]] as const) {
        const r = await post(`actions/${a}`, E(), body);
        expect(r.status, `${status} ${a}`).toBe(409);
      }
      w.runs = w.runs.slice(1);
    }
    expect(dispatches(w)).toHaveLength(0);
  });

  it("reads GitHub fresh to authorise: an edge-cached 'idle' view cannot let a second operation through", async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal("caches", { default: { match: async (k: Request) => store.get(k.url)?.clone(), put: async (k: Request, v: Response) => void store.set(k.url, v) } });
    expect((await call("overview", E())).status).toBe(200); // primes the cache with "no active run"
    w.runs = [run(120, "teardown", "in_progress", null, 1), ...w.runs];
    expect((await post("actions/deploy", E(), DEPLOY_BODY)).status).toBe(409);
  });

  it("rollback and redeploy need recorded history; rollback needs a different earlier version", async () => {
    w.runs = [run(103, deployTitle(dg("b"), dg("c")))]; // a single version only
    expect((await post("actions/rollback", E())).status).toBe(409);
    w.runs = [];
    expect((await post("actions/redeploy", E())).status).toBe(409);
    expect(dispatches(w)).toHaveLength(0);
  });

  it("rollback targets the previous different version, with the emergency flag only when asked", async () => {
    const r = await post("actions/rollback", E(), { emergency: "true" }); // string, not boolean: ignored
    expect(r.status).toBe(200);
    const d = JSON.parse(dispatches(w)[0].body!);
    expect(d.inputs.payrail_backend_digest).toBe(dg("1"));
    expect(d.inputs.payrail_frontend_digest).toBe(dg("2"));
    expect(d.inputs.shift_traffic_first).toBe("false");
  });

  it("teardown of an apparently empty, freshly verified lab is refused; unverified or missing state blocks destructive operations", async () => {
    w.snapshot = snap(2, false);
    expect((await post("actions/teardown", E(), { confirm: "destroy-lab" })).status).toBe(409);
    w.statusRuns = 0; // no snapshot ever recorded
    w.runs = [];
    expect((await post("actions/teardown", E(), { confirm: "destroy-lab" })).status).toBe(409);
    expect((await post("actions/rollback", E())).status).toBe(409);
    expect(dispatches(w)).toHaveLength(0);
  });

  it("a stale snapshot cannot authorise a rollback; it can still clean up leftovers with a teardown", async () => {
    // history older than the snapshot, so nothing newer vouches for the state: the old snapshot is all there is
    w.runs = [run(103, deployTitle(dg("b"), dg("c")), "completed", "success", 3000), run(102, deployTitle(dg("1"), dg("2")), "completed", "success", 4000)];
    w.snapshot = snap(60 * 24);
    expect((await post("actions/rollback", E())).status).toBe(409);
    w.snapshot = snap(60 * 24, false);
    expect((await post("actions/teardown", E(), { confirm: "destroy-lab" })).status).toBe(200);
  });

  it("an unparsable or future-dated snapshot is treated as unverified", async () => {
    for (const bad of [{ ...snap(), generatedAt: "not a date" }, { ...snap(), generatedAt: iso(-600) }, { generatedAt: iso(1) }, "x", null]) {
      w.snapshot = bad;
      const o = await (await call("overview", E())).json();
      expect(o.snapshot, JSON.stringify(bad)).toBeNull();
      expect(["unknown", "live", "offline"]).toContain(o.state);
      expect(o.freshness.level).not.toBe("fresh");
    }
  });

  it("runs from other branches or other workflows never appear", async () => {
    w.runs = [run(200, deployTitle(dg("b"), dg("c")), "in_progress", null, 1, "evil-branch"), run(201, "CI", "in_progress", null, 1), ...w.runs];
    const runs = await (await call("runs", E())).json();
    expect(runs.map((r: { id: number }) => r.id)).toEqual([103, 102]);
    expect((await call("runs/200", E())).status).toBe(404);
    expect((await call("runs/201", E())).status).toBe(404);
  });
});

// ───────────────────────── 4. functional flows ─────────────────────────
describe("deploy, redeploy, rollback, teardown and approval (mocked GitHub)", () => {
  it("deploy dispatches deploy.yml with validated inputs", async () => {
    const r = await post("actions/deploy", E(), { ...DEPLOY_BODY, minReplicas: "1" });
    expect(r.status).toBe(200);
    const d = dispatches(w)[0];
    expect(d.url).toContain("/workflows/deploy.yml/");
    expect(JSON.parse(d.body!)).toEqual({ ref: "main", inputs: { image_digest: dg("5"), payrail_mode: "demo", payrail_backend_digest: dg("b"), payrail_frontend_digest: dg("c"), payrail_min_replicas: "1" } });
  });

  it("deploy in 'off' mode sends no PayRail digests", async () => {
    await post("actions/deploy", E(), { mode: "off", smoke: dg("5") });
    const i = JSON.parse(dispatches(w)[0].body!).inputs;
    expect(i.payrail_mode).toBe("off");
    expect(i.payrail_backend_digest).toBe("");
  });

  it("redeploy repeats the last successful deployment", async () => {
    expect((await post("actions/redeploy", E())).status).toBe(200);
    const i = JSON.parse(dispatches(w)[0].body!).inputs;
    expect([i.payrail_backend_digest, i.payrail_frontend_digest]).toEqual([dg("b"), dg("c")]);
  });

  it("teardown needs the confirmation phrase and dispatches teardown.yml", async () => {
    expect((await post("actions/teardown", E(), { confirm: "DESTROY-LAB" })).status).toBe(400);
    const r = await post("actions/teardown", E(), { confirm: "destroy-lab" });
    expect(r.status).toBe(200);
    expect(dispatches(w)[0].url).toContain("/workflows/teardown.yml/");
  });

  describe("approvals", () => {
    const waiting = (title: string, plan: string, env = "lab") => {
      w.runs = [run(130, title, "waiting", null, 1), ...w.runs.filter((r) => r.id !== 130)];
      w.jobs[130] = [{ id: 1300, name: "plan", status: "completed", conclusion: "success", steps: [] }, { id: 1301, name: "apply", status: "waiting", conclusion: null, steps: [] }];
      w.logs[1300] = plan;
      w.pending[130] = [{ environment: { id: 77, name: env }, current_user_can_approve: true }];
    };
    const addOnly = "  # azurerm_resource_group.rg will be created\nPlan: 1 to add, 0 to change, 0 to destroy.";
    const approved = () => writes(w).filter((c) => /pending_deployments$/.test(c.url));

    it("approves a lab plan that only adds resources, with an empty comment", async () => {
      waiting(deployTitle(dg("b"), dg("c")), addOnly);
      w.runs = w.runs.filter((r) => r.id === 130); // nothing else active
      const r = await post("actions/approve/130", E());
      expect(r.status).toBe(200);
      expect(JSON.parse(approved()[0].body!)).toEqual({ environment_ids: [77], state: "approved", comment: "" });
    });

    it("refuses to approve a plan that destroys or replaces resources (non-teardown)", async () => {
      for (const plan of ["  # x.y will be destroyed\nPlan: 0 to add, 0 to change, 1 to destroy.", "  # x.y must be replaced\nPlan: 1 to add, 0 to change, 1 to destroy."]) {
        waiting(deployTitle(dg("b"), dg("c")), plan);
        expect((await post("actions/approve/130", E())).status).toBe(409);
      }
      expect(approved()).toHaveLength(0);
    });

    it("approves a teardown plan that destroys (that is its purpose)", async () => {
      waiting("teardown", "  # x.y will be destroyed\nPlan: 0 to add, 0 to change, 3 to destroy.");
      expect((await post("actions/approve/130", E())).status).toBe(200);
    });

    it("refuses when there is no readable plan, a different environment, or no approval right", async () => {
      waiting(deployTitle(dg("b"), dg("c")), "nothing useful here");
      expect((await post("actions/approve/130", E())).status).toBe(409);
      waiting(deployTitle(dg("b"), dg("c")), addOnly, "production");
      expect((await post("actions/approve/130", E())).status).toBe(409);
      waiting(deployTitle(dg("b"), dg("c")), addOnly);
      w.pending[130] = [{ environment: { id: 77, name: "lab" }, current_user_can_approve: false }];
      expect((await post("actions/approve/130", E())).status).toBe(409);
      expect(approved()).toHaveLength(0);
    });

    it("refuses runs that are not waiting or not ours", async () => {
      expect((await post("actions/approve/103", E())).status).toBe(409); // completed
      expect((await post("actions/approve/424242", E())).status).toBe(404); // unknown run
      expect(approved()).toHaveLength(0);
    });

    it("reject sends a rejection", async () => {
      waiting(deployTitle(dg("b"), dg("c")), addOnly);
      expect((await post("actions/reject/130", E())).status).toBe(200);
      expect(JSON.parse(approved()[0].body!).state).toBe("rejected");
    });
  });

  it("credentials: decrypts the newest live demo deployment's blob, stops at a teardown, and needs a strong key", async () => {
    const { createCipheriv, pbkdf2Sync, randomBytes } = await import("node:crypto");
    const plain = JSON.stringify({ client: { user: "c@example.test", password: "p1" }, ops: { user: "o@example.test", password: "p2" } });
    const salt = randomBytes(8);
    const dk = pbkdf2Sync(CRED_KEY, salt, 100000, 48, "sha256");
    const ct = Buffer.concat([createCipheriv("aes-256-cbc", dk.subarray(0, 32), dk.subarray(32)).update(plain), createCipheriv("aes-256-cbc", dk.subarray(0, 32), dk.subarray(32)).final()]);
    // (final() of a fresh cipher is wrong for padding; build properly below)
    const c = createCipheriv("aes-256-cbc", dk.subarray(0, 32), dk.subarray(32));
    const blob = Buffer.concat([Buffer.from("Salted__"), salt, c.update(plain), c.final()]).toString("base64");
    void ct;
    w.jobs[103] = [{ id: 1030, name: "verify", status: "completed", conclusion: "success", steps: [] }];
    w.logs[1030] = `CREDENTIALS_BLOB ${blob}\n`;
    const ok = await call("credentials", E(), { cookie: await owner() });
    expect(ok.status).toBe(200);
    expect((await ok.json()).client.user).toBe("c@example.test");
    expect((await call("credentials", E({ DASHBOARD_CRED_KEY: "short" }), { cookie: await owner() })).status).toBe(404);
    expect((await call("credentials", E({ DASHBOARD_CRED_KEY: "x".repeat(40) }), { cookie: await owner() })).status).toBe(500);
    w.runs = [run(140, "teardown", "completed", "success", 5), ...w.runs];
    expect((await call("credentials", E(), { cookie: await owner() })).status).toBe(404);
  });
});

// ───────────────────────── 5. GitHub failure modes ─────────────────────────
describe("GitHub failures, rate limits, timeouts and missing data (mocked GitHub)", () => {
  const json = (s: number, h: Record<string, string> = {}) => new Response("{}", { status: s, headers: h });

  it("rate limit (429, or 403 with an exhausted counter) → 503 with a clear message, no stack, no token", async () => {
    for (const res of [json(429), json(403, { "x-ratelimit-remaining": "0" })]) {
      w.fail = (u) => (/actions\/runs\?/.test(u) ? res.clone() : undefined);
      const r = await call("runs", E());
      expect(r.status).toBe(503);
      const t = await r.text();
      expect(t).toMatch(/rate limit/i);
      expect(t).not.toContain(PAT);
    }
  });

  it("GitHub 5xx → 502; network error → 502; timeout → 504; bodies never leak internals", async () => {
    const cases: [Response | Error, number][] = [[json(500), 502], [new TypeError("fetch failed ENOTFOUND api.github.com"), 502], [Object.assign(new Error("timed out"), { name: "TimeoutError" }), 504]];
    for (const [inj, status] of cases) {
      w.fail = (u) => (/actions\/runs\?/.test(u) ? (inj instanceof Response ? inj.clone() : inj) : undefined);
      const r = await call("runs", E());
      expect(r.status).toBe(status);
      expect(await r.text()).not.toMatch(/ENOTFOUND|stack|api\.github/);
    }
  });

  it("a failed snapshot lookup does not hide the run history; the state is shown as inferred, and with no history it is unknown and destructive actions stay blocked", async () => {
    w.fail = (u) => (/status\.yml/.test(u) ? json(500) : undefined);
    const o = await (await call("overview", E())).json();
    expect(o.snapshot).toBeNull();
    expect(o.lastDeploy.id).toBe(103);
    expect(o.freshness.level).toBe("inferred");
    w.runs = [];
    expect((await (await call("overview?x=1", E())).json()).state).toBe("unknown");
    expect((await post("actions/teardown", E(), { confirm: "destroy-lab" })).status).toBe(409);
    expect((await post("actions/rollback", E())).status).toBe(409);
    expect(dispatches(w)).toHaveLength(0);
  });

  it("missing or expired job logs degrade gracefully (empty log, no crash)", async () => {
    w.jobs[103] = [{ id: 1030, name: "verify", status: "completed", conclusion: "failure", steps: [] }]; // no log registered → 404
    const r = await call("runs/103", E());
    expect(r.status).toBe(200);
    expect((await r.json()).log).toEqual([]);
  });

  it("log download redirects are followed without the GitHub credential and only over https", async () => {
    w.jobs[103] = [{ id: 1030, name: "verify", status: "completed", conclusion: "failure", steps: [] }];
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/jobs/1030/logs")) return new Response(null, { status: 302, headers: { location: "https://blob.example/log?sig=abc" } });
      if (url.startsWith("https://blob.example/")) { w.calls.push({ method: "GET", url, auth: new Headers(init?.headers as HeadersInit).get("authorization") }); return new Response("##[error]boom\n"); }
      return inner(input, init);
    });
    const d = await (await call("runs/103", E())).json();
    expect(d.log.join("\n")).toContain("boom");
    expect(w.calls.find((c) => c.url.startsWith("https://blob.example/"))!.auth).toBeNull();
    // plain-http redirect target is refused
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/jobs/1030/logs")) return new Response(null, { status: 302, headers: { location: "http://insecure.example/log" } });
      return inner(input, init);
    });
    expect((await (await call("runs/103", E())).json()).log).toEqual([]);
  });

  it("the plan summary is missing when GitHub cannot return it: approval stays unavailable (fail closed)", async () => {
    w.runs = [run(150, deployTitle(dg("b"), dg("c")), "waiting", null, 1)];
    w.jobs[150] = [{ id: 1500, name: "plan", status: "completed", conclusion: "success", steps: [] }];
    w.pending[150] = [{ environment: { id: 7, name: "lab" }, current_user_can_approve: true }];
    // no log registered for job 1500 → 404
    const d = await (await call("runs/150", E())).json();
    expect(d.pending).toBeNull();
    expect((await post("actions/approve/150", E())).status).toBe(409);
    expect(writes(w).filter((c) => /pending_deployments/.test(c.url))).toHaveLength(0);
  });

  it("a dispatch that GitHub refuses reports an error and does not claim success", async () => {
    w.fail = (u, m) => (m === "POST" ? json(422) : undefined);
    const r = await post("actions/deploy", E(), DEPLOY_BODY);
    expect(r.status).toBe(502);
    expect((await r.json()).ok).toBeUndefined();
  });

  it("a PAT without the needed permission (403/404 on dispatch or approval) is reported, not hidden", async () => {
    w.fail = (u, m) => (m === "POST" ? json(403) : undefined);
    expect((await post("actions/refresh", E())).status).toBe(502);
  });

  it("the catalog degrades to an error response, never a crash", async () => {
    const r = await call("catalog", E());
    expect([200, 500, 502]).toContain(r.status);
    expect(r.headers.get("content-type")).toContain("application/json");
  });
});

// ───────────────────────── 6. response hardening ─────────────────────────
describe("response hardening", () => {
  it("API responses are uncacheable JSON with nosniff", async () => {
    for (const p of ["overview", "runs", "nope"]) {
      const r = await call(p, E());
      expect(r.headers.get("content-type")).toContain("application/json");
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });
  it("overview exposes no configuration or credentials", async () => {
    const t = JSON.stringify(await (await call("overview", E({ DEV_BYPASS: "1", SIMULATE: "1" }))).json());
    for (const s of [PAT, SECRET, CLIENT_SECRET, CRED_KEY, "GH_PAT", "SESSION_SECRET"]) expect(t).not.toContain(s);
  });
  it("unexpected exceptions return a generic message", async () => {
    w.fail = () => new Error("boom with " + PAT);
    const r = await call("overview", E());
    expect([500, 502]).toContain(r.status);
    expect(await r.text()).not.toContain(PAT);
  });
});

// ───────────────────────── 7. ambiguous dispatch and production presentation ─────────────────────────
describe("ambiguous dispatch and production presentation", () => {
  const ambiguousCases: [string, Response | Error][] = [
    ["timeout", Object.assign(new Error("t"), { name: "TimeoutError" })],
    ["network error", new TypeError("fetch failed")],
    ["GitHub 502", new Response("{}", { status: 502 })],
    ["GitHub 503", new Response("{}", { status: 503 })],
  ];
  for (const [name, inj] of ambiguousCases) {
    it(`${name} on the dispatch keeps the lock: no second operation can start blindly`, async () => {
      w.fail = (u, m) => (m === "POST" && /dispatches$/.test(u) ? (inj instanceof Response ? inj.clone() : inj) : undefined);
      const first = await post("actions/deploy", E(), DEPLOY_BODY);
      expect(first.status).toBe(502);
      expect((await first.json()).error).toMatch(/may or may not have reached GitHub/);
      w.fail = () => undefined; // GitHub is back, but the run is not listed yet
      const second = await post("actions/deploy", E(), DEPLOY_BODY);
      expect(second.status).toBe(409);
      expect(dispatches(w).filter((d) => d.method === "POST")).toHaveLength(1); // only the attempt that failed ambiguously
      advance(61);
      expect((await post("actions/deploy", E(), DEPLOY_BODY)).status).toBe(200);
    });
  }

  it("a definite refusal (4xx) releases the lock so the owner can fix and retry", async () => {
    w.fail = (u, m) => (m === "POST" && /dispatches$/.test(u) ? new Response("{}", { status: 422 }) : undefined);
    expect((await post("actions/deploy", E(), DEPLOY_BODY)).status).toBe(502);
    w.fail = () => undefined;
    expect((await post("actions/deploy", E(), DEPLOY_BODY)).status).toBe(200);
  });

  it("the preview selector is offered on a local development host only", async () => {
    const pub = await (await call("overview", E({ SIMULATE: "1", READ_ONLY: "1" }))).json();
    expect(pub.previewTools).toBe(false);
    expect(pub.readOnly).toBe(true);
    expect((await (await call("overview", E({ READ_ONLY: "1" }))).json()).previewTools).toBe(false);
    expect((await (await call("overview", E({ SIMULATE: "1", READ_ONLY: "1" }), { host: "http://localhost:8788" })).json()).previewTools).toBe(true);
  });
});

describe("durable protection that does not depend on one instance's memory", () => {
  it("a separate instance (fresh module, empty memory) still refuses while GitHub shows a just-requested run", async () => {
    w.runs = [{ ...run(160, deployTitle(dg("b"), dg("c")), "completed", "cancelled", 0.1), created_at: iso(0.3) }, ...w.runs]; // requested 18 s ago, already over
    vi.resetModules();
    const other = (await import("../functions/_lib/router")).handle;
    const r = await other(new Request(`${HOST}/api/actions/deploy`, { method: "POST", headers: { cookie: await owner(), "x-azureboat": "1", origin: HOST }, body: JSON.stringify(DEPLOY_BODY) }), E(), () => {});
    expect(r.status).toBe(409);
    expect(dispatches(w)).toHaveLength(0);
  });
  it("a run that appears in the list blocks a new operation from any instance while it is active", async () => {
    w.runs = [run(161, deployTitle(dg("b"), dg("c")), "queued", null, 0.1), ...w.runs];
    vi.resetModules();
    const other = (await import("../functions/_lib/router")).handle;
    const r = await other(new Request(`${HOST}/api/actions/teardown`, { method: "POST", headers: { cookie: await owner(), "x-azureboat": "1", origin: HOST }, body: JSON.stringify({ confirm: "destroy-lab" }) }), E(), () => {});
    expect(r.status).toBe(409);
  });
});

describe("time-limited write window", () => {
  const dev = (x: Record<string, string>) => E({ DEV_BYPASS: "1", ...x });
  const refresh = (env: never) => call("actions/refresh", env, { method: "POST", host: "http://localhost:8788", body: {} });
  it("writes need an open window; an expired, missing or malformed WRITES_UNTIL means read-only", async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    for (const v of [past, "", "tomorrow", "0", "NaN"]) expect((await refresh(dev({ WRITES_UNTIL: v }))).status, v).toBe(403);
    const none = { ...baseEnv, DEV_BYPASS: "1" } as Record<string, string | undefined>;
    delete none.WRITES_UNTIL;
    expect((await refresh(none as never)).status).toBe(403);
    expect((await refresh(dev({ WRITES_UNTIL: new Date(Date.now() + 3600_000).toISOString() }))).status).toBe(200);
    expect(writes(w)).toHaveLength(1);
  });
  it("the window closing mid-session turns the dashboard read-only with no action from anyone", async () => {
    const env = dev({ WRITES_UNTIL: new Date(Date.now() + 60_000).toISOString() });
    expect((await refresh(env)).status).toBe(200);
    advance(120);
    expect((await refresh(env)).status).toBe(403);
    expect((await (await call("overview", env)).json()).readOnly).toBe(true);
  });
});
