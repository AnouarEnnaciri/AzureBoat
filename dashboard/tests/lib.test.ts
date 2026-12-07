import { describe, expect, it } from "vitest";
import { sanitizeLine, sanitizeLog } from "../functions/_lib/sanitize";
import { explainErrors } from "../functions/_lib/explain";
import { computePhases, parseRunName, summarizeRun } from "../functions/_lib/runs";
import { createToken, csrfOk, verifyToken, sessionLogin } from "../functions/_lib/auth";
import { decryptOpenSsl } from "../functions/_lib/crypto";
import { estimateCost, runtimeWindows } from "../functions/_lib/cost";
import type { RunSummary } from "../shared/types";

const D = "sha256:" + "a".repeat(64);

describe("sanitize", () => {
  it("removes ids, hosts, credentials and blobs", () => {
    const sub = "deadbeef-2222-3333-4444-555555555555";
    expect(sanitizeLine(`2026-12-06T17:00:00.1Z id=/subscriptions/${sub}/resourceGroups/x`)).toBe("id=/subscriptions/<id>/resourceGroups/x");
    expect(sanitizeLine("jdbc:postgresql://ep-cool-123.eu-central-1.aws.neon.tech:5432/db")).toBe("jdbc:postgresql://<redacted>");
    expect(sanitizeLine("host ep-cool-123.c-2.eu.neon.tech failed")).toBe("host <neon-host> failed");
    expect(sanitizeLine("token=ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_");
    expect(sanitizeLine("PAYRAIL_DB_PASSWORD: hunter2hunter2")).toContain("<redacted>");
    expect(sanitizeLine("CREDENTIALS_BLOB U2FsdGVk")).toBeNull();
    expect(sanitizeLine("owner a@b.com here")).toContain("<email>");
    expect(sanitizeLine("client.alpha@example.test logs in")).toContain("client.alpha@example.test");
    expect(sanitizeLine("##[group]Run x")).toBeNull();
    expect(sanitizeLine("##[error]Process completed with exit code 1.")).toContain("exit code 1");
  });
  it("keeps the tail", () => {
    const t = Array.from({ length: 1000 }, (_, i) => "line " + i).join("\n");
    expect(sanitizeLog(t, 10)).toHaveLength(10);
  });
});

describe("explain", () => {
  it("maps known failures", () => {
    expect(explainErrors(["java.net.UnknownHostException: x"])[0].title).toMatch(/database/);
    expect(explainErrors(["PAYRAIL NOT VERIFIED"])).toHaveLength(1);
    expect(explainErrors(["all fine"])).toHaveLength(0);
  });
});

describe("runs", () => {
  it("parses run names", () => {
    expect(parseRunName(`deploy | mode=demo | min=0 | smoke=${D} | api=${D} | web=${D}`)).toEqual({ kind: "deploy", inputs: { mode: "demo", minReplicas: "0", smoke: D, api: D, web: D } });
    expect(parseRunName("teardown")).toEqual({ kind: "teardown", inputs: null });
    expect(parseRunName("ci")).toBeNull();
    expect(summarizeRun({ id: 1, name: "ci", status: "completed", conclusion: "success", created_at: "", updated_at: "", head_sha: "abcdefgh", html_url: "", head_branch: "main" })).toBeNull();
    expect(summarizeRun({ id: 1, display_title: "teardown", status: "completed", conclusion: "success", created_at: "", updated_at: "", head_sha: "abcdefgh", html_url: "", head_branch: "other" })).toBeNull();
  });
  it("computes phases", () => {
    const j = (name: string, status: string, conclusion: string | null) => ({ name, status, conclusion, steps: [] });
    const r = computePhases([j("release / validate input", "completed", "success"), j("release / plan", "completed", "success"), j("release / apply (approval required)", "in_progress", null)], false);
    expect(r.phases.map((p) => p.state)).toEqual(["done", "done", "active", "pending"]);
    expect(r.progress).toBe(50);
    expect(computePhases([j("release / plan", "completed", "failure")], true).phases[1].state).toBe("failed");
  });
});

describe("session", () => {
  const env = { SESSION_SECRET: "s3cret-s3cret-s3cret-s3cret-s3cret", OWNER_LOGIN: "owner" } as never;
  it("signs and verifies tokens", async () => {
    const t = await createToken("owner", "s3cret-s3cret-s3cret-s3cret-s3cret", 60);
    expect(await verifyToken(t, "s3cret-s3cret-s3cret-s3cret-s3cret")).toBe("owner");
    expect(await verifyToken(t, "other")).toBeNull();
    expect(await verifyToken(t.slice(0, -2) + "xx", "s3cret-s3cret-s3cret-s3cret-s3cret")).toBeNull();
    expect(await verifyToken(await createToken("owner", "s3cret-s3cret-s3cret-s3cret-s3cret", 60, 0), "s3cret-s3cret-s3cret-s3cret-s3cret")).toBeNull();
  });
  it("accepts only the owner cookie and ignores the dev bypass off localhost", async () => {
    const t = await createToken("owner", "s3cret-s3cret-s3cret-s3cret-s3cret", 60);
    const ok = new Request("https://x.pages.dev/api/overview", { headers: { cookie: `azureboat_session=${t}` } });
    expect(await sessionLogin(ok, env)).toBe("owner");
    const bad = new Request("https://x.pages.dev/api/overview", { headers: { cookie: `azureboat_session=${await createToken("eve", "s3cret-s3cret-s3cret-s3cret-s3cret", 60)}` } });
    expect(await sessionLogin(bad, env)).toBeNull();
    const bypass = { ...(env as object), DEV_BYPASS: "1" } as never;
    expect(await sessionLogin(new Request("https://x.pages.dev/api/overview"), bypass)).toBeNull();
    expect(await sessionLogin(new Request("http://localhost:8788/api/overview"), bypass)).toBe("owner");
  });
  it("requires the csrf header and same origin", () => {
    const mk = (h: Record<string, string>) => new Request("https://a.dev/api/actions/deploy", { method: "POST", headers: h });
    expect(csrfOk(mk({ "x-azureboat": "1", origin: "https://a.dev" }))).toBe(true);
    expect(csrfOk(mk({ origin: "https://a.dev" }))).toBe(false);
    expect(csrfOk(mk({ "x-azureboat": "1", origin: "https://evil.dev" }))).toBe(false);
    expect(csrfOk(mk({ "x-azureboat": "1" }))).toBe(false);
  });
});

describe("crypto", () => {
  it("decrypts the workflow's openssl output", async () => {
    const out = await decryptOpenSsl("U2FsdGVkX1/jKw1YwP4A1UFnioUqove+vYRg/nM5W2XVWpGgFwCorXObo1AKYRL1bi0Yz1YwGM8JgeqdI+DA5Jktlfa8z5wEpnmDn0V1fs2AkRx/GcaA6VWWUTPmAK5m", "test-key-123");
    expect(JSON.parse(out).client.user).toBe("client.alpha@example.test");
    await expect(decryptOpenSsl("U2FsdGVkX1/jKw1YwP4A1UFnioUqove+vYRg/nM5W2XVWpGgFwCorXObo1AKYRL1bi0Yz1YwGM8JgeqdI+DA5Jktlfa8z5wEpnmDn0V1fs2AkRx/GcaA6VWWUTPmAK5m", "wrong")).rejects.toBeDefined();
  });
});

describe("cost", () => {
  const run = (kind: "deploy" | "teardown", at: string): RunSummary => ({ id: 1, kind, status: "completed", conclusion: "success", createdAt: at, updatedAt: at, startedAt: at, sha: "", url: "", inputs: kind === "deploy" ? { mode: "demo", minReplicas: "1", smoke: D, api: D, web: D } : null });
  it("builds windows from deploy to teardown", () => {
    const w = runtimeWindows([run("teardown", "2026-12-06T12:00:00Z"), run("deploy", "2026-12-06T10:00:00Z")]);
    expect(w).toHaveLength(1);
    expect(w[0].hours).toBeCloseTo(2, 1);
  });
  it("estimates a two hour demo below a dollar", () => {
    const c = estimateCost([run("teardown", "2026-12-06T12:00:00Z"), run("deploy", "2026-12-06T10:00:00Z")], { mode: "", min: 0 });
    expect(c.estimatedTotal).toBeGreaterThan(0);
    expect(c.estimatedTotal).toBeLessThan(1);
  });
});
