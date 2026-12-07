import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { availability, formatAge, freshness } from "../shared/actions";
import { estimateCost } from "../functions/_lib/cost";
import { explainErrors } from "../functions/_lib/explain";
import { SIM_STATES, simDetail, simOverview, simRuns } from "../functions/_lib/simulate";

const cost = estimateCost([], { mode: "", min: 0 });
const ov = (s: (typeof SIM_STATES)[number]) => simOverview(s, cost);

describe("freshness", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const at = (min: number) => new Date(now - min * 60000).toISOString();
  const idle = { inferred: false, active: false };
  it("separates verified, last known, stale, inferred, busy and none", () => {
    expect(freshness(at(5), now, idle).level).toBe("fresh");
    expect(freshness(at(90), now, idle).level).toBe("aging");
    expect(freshness(at(90), now, idle).label).toMatch(/Last known state/);
    expect(freshness(at(60 * 24), now, idle).level).toBe("stale");
    expect(freshness(at(5), now, { inferred: true, active: false }).level).toBe("inferred");
    expect(freshness(at(5), now, { inferred: true, active: true }).level).toBe("busy");
    expect(freshness(null, now, idle).level).toBe("none");
  });
  it("formats ages", () => {
    expect(formatAge(0.2)).toBe("just now");
    expect(formatAge(5)).toBe("5 min ago");
    expect(formatAge(180)).toBe("3 h ago");
    expect(formatAge(3000)).toBe("2 d ago");
  });
});

describe("action availability", () => {
  const a = (s: (typeof SIM_STATES)[number]) => availability(ov(s));
  it("live: everything is available", () => {
    for (const k of ["deploy", "redeploy", "rollback", "teardown"] as const) expect(a("live")[k].enabled).toBe(true);
  });
  it("an operation in progress blocks every action and names it", () => {
    for (const s of ["deploying", "tearing-down"] as const) {
      for (const v of Object.values(a(s))) {
        expect(v.enabled).toBe(false);
        expect(v.reason).toMatch(/already/);
      }
    }
    expect(a("deploying").deploy.reason).toMatch(/waiting for approval/);
    expect(a("tearing-down").teardown.reason).toMatch(/running/);
  });
  it("offline with no resources: roll back and tear down explain themselves", () => {
    expect(a("offline").deploy.enabled).toBe(true);
    expect(a("offline").redeploy.enabled).toBe(true);
    expect(a("offline").rollback.reason).toMatch(/nothing to roll back/);
    expect(a("offline").teardown.reason).toMatch(/nothing to tear down/);
  });
  it("failed deployment: leftovers can be torn down", () => {
    expect(a("degraded").teardown.enabled).toBe(true);
    expect(a("degraded").rollback.enabled).toBe(true);
  });
  it("missing history disables redeploy and rollback with a reason", () => {
    const base = ov("live");
    const r = availability({ ...base, capabilities: { redeploy: false, rollback: false, hasResources: true } });
    expect(r.redeploy.reason).toMatch(/Use Deploy/);
    expect(r.rollback.reason).toMatch(/different version/);
  });
  it("an unverified lab state blocks destructive operations", () => {
    const r = availability({ ...ov("offline"), state: "unknown", capabilities: { redeploy: true, rollback: true, hasResources: false } });
    expect(r.teardown.enabled).toBe(false);
    expect(r.rollback.enabled).toBe(false);
    expect(r.deploy.enabled).toBe(true);
  });
  it("a stale snapshot allows a tear down of an apparently empty lab", () => {
    const r = availability({ ...ov("offline"), freshness: { level: "stale" } });
    expect(r.teardown.enabled).toBe(true);
  });
});

describe("the five preview states stay consistent", () => {
  it("covers exactly the five states", () => {
    expect([...SIM_STATES].sort()).toEqual(["degraded", "deploying", "live", "offline", "tearing-down"]);
  });
  for (const s of SIM_STATES) {
    it(`${s}: overview, history, applications and URLs agree`, () => {
      const o = ov(s);
      const runs = simRuns(s);
      expect(o.state).toBe(s);
      // exactly one active run, and only in the two in-progress states
      const active = runs.filter((r) => r.status !== "completed");
      expect(active.length).toBe(s === "deploying" || s === "tearing-down" ? 1 : 0);
      expect(o.activeRun?.id ?? null).toBe(active[0]?.id ?? null);
      expect(o.activeRun?.kind).toBe(s === "tearing-down" ? "teardown" : s === "deploying" ? "deploy" : undefined);
      // history ids are unique and the active run is part of it
      const ids = runs.map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      // applications exist only while resources exist
      const snap = o.snapshot!;
      const hasApps = s === "live" || s === "degraded" || s === "tearing-down";
      expect(snap.apps.length > 0).toBe(hasApps);
      expect(snap.resources.length > 0).toBe(hasApps);
      expect(snap.resources.filter((r) => r.type.endsWith("containerApps")).length).toBe(snap.apps.length);
      // public URLs: https, only on externally exposed apps; the API stays internal
      for (const app of snap.apps) {
        if (app.name === "ca-azureboat-payrail-api") expect(app.url).toBeNull();
        else expect(app.url).toMatch(/^https:\/\//);
      }
      // health agrees with the state
      const unhealthy = snap.apps.some((x) => x.state?.health !== "Healthy");
      expect(unhealthy).toBe(s === "degraded");
      // the freshness indicator matches the situation
      const level = { live: "fresh", deploying: "busy", degraded: "inferred", "tearing-down": "busy", offline: "aging" }[s];
      expect(o.freshness.level).toBe(level);
    });
    it(`${s}: every run in the history can be opened`, () => {
      for (const r of simRuns(s)) {
        const d = simDetail(r.id);
        expect(d, `run ${r.id}`).not.toBeNull();
        expect(d!.run.id).toBe(r.id);
        expect(d!.phases.length).toBeGreaterThan(0);
        expect(d!.progress).toBeGreaterThanOrEqual(0);
        expect(d!.progress).toBeLessThanOrEqual(100);
      }
    });
  }
  it("deploying: the plan summary and the approval gate are present", () => {
    const d = simDetail(simRuns("deploying").find((r) => r.status === "waiting")!.id)!;
    expect(d.pending?.environment).toBe("lab");
    expect(d.pending?.planSummary?.some((l) => /^Plan: 8 to add, 0 to change, 0 to destroy/.test(l))).toBe(true);
    expect(d.pending?.planSummary?.filter((l) => /will be created/.test(l)).length).toBe(4);
  });
  it("tearing down: the current operation is a running step", () => {
    const d = simDetail(simRuns("tearing-down").find((r) => r.status === "in_progress")!.id)!;
    expect(d.jobs[0].steps[0].status).toBe("in_progress");
  });
  it("failed: the failure carries a matching explanation and an unhealthy API", () => {
    const failed = simRuns("degraded").find((r) => r.conclusion === "failure")!;
    const d = simDetail(failed.id)!;
    expect(d.explanations[0].title).toMatch(/database/);
    expect(explainErrors(d.log).map((e) => e.title)).toEqual(d.explanations.map((e) => e.title));
    expect(ov("degraded").snapshot!.apps.find((x) => x.name === "ca-azureboat-payrail-api")!.state!.health).toBe("Unhealthy");
  });
});

describe("accurate cost and billing wording", () => {
  const files = ["src", "functions", "shared"].flatMap((d) =>
    (readdirSync(d, { recursive: true }) as string[]).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => `${d}/${f}`),
  );
  it("makes no absolute billing claims", () => {
    const banned = /nothing is billed|costs? nothing|nothing is charged|no charges|free of charge|zero cost|never billed/i;
    for (const f of files) expect(readFileSync(f, "utf-8"), f).not.toMatch(banned);
  });
  it("labels the cost as a model, not a bill", () => {
    expect(cost.basis).toMatch(/not read from Azure billing/);
    expect(cost.freeGrantNote).toMatch(/may absorb/);
  });
});
