import type { CostEstimate, RunSummary } from "../../shared/types";

// Azure Container Apps, Consumption plan, pay-as-you-go list prices per second (estimates, before free grants).
const ACTIVE_VCPU = 0.000024;
const IDLE_VCPU = 0.000003;
const GIB = 0.000003;

// Allocations are fixed in the Terraform code: smoke 0.25 vCPU / 0.5 GiB, PayRail api 0.5 / 1, web 0.25 / 0.5.
export function hourly(mode: "off" | "demo" | "", minReplicas: number): { active: number; idle: number } {
  const apps = [{ cpu: 0.25, mem: 0.5 }, ...(mode === "demo" ? [{ cpu: 0.5, mem: 1 }, { cpu: 0.25, mem: 0.5 }] : [])];
  const cpu = apps.reduce((s, a) => s + a.cpu, 0);
  const mem = apps.reduce((s, a) => s + a.mem, 0);
  const replicas = minReplicas >= 1 ? 1 : 0;
  return { active: (cpu * ACTIVE_VCPU + mem * GIB) * 3600 * Math.max(replicas, 0.0), idle: (cpu * IDLE_VCPU + mem * GIB) * 3600 * replicas };
}

/** Hours the lab existed: from each successful deploy to the next successful teardown (or now when still up). */
export function runtimeWindows(runs: RunSummary[], now = Date.now()): { hours: number; mode: "off" | "demo" | ""; min: number }[] {
  const done = runs.filter((r) => r.status === "completed" && r.conclusion === "success").sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
  const out: { hours: number; mode: "off" | "demo" | ""; min: number }[] = [];
  let start: number | null = null;
  let mode: "off" | "demo" | "" = "";
  let min = 0;
  for (const r of done) {
    if (r.kind === "teardown") {
      if (start !== null) out.push({ hours: (Date.parse(r.updatedAt) - start) / 3.6e6, mode, min });
      start = null;
    } else if (start === null) {
      start = Date.parse(r.createdAt);
      mode = r.inputs?.mode ?? "";
      min = Number(r.inputs?.minReplicas || 0);
    } else {
      mode = r.inputs?.mode ?? mode;
      min = Number(r.inputs?.minReplicas || min);
    }
  }
  if (start !== null) out.push({ hours: (now - start) / 3.6e6, mode, min });
  return out;
}

export function estimateCost(runs: RunSummary[], current: { mode: "off" | "demo" | ""; min: number }, now = Date.now()): CostEstimate {
  const { active, idle } = hourly(current.mode, current.min);
  const windows = runtimeWindows(runs, now);
  const total = windows.reduce((s, w) => s + w.hours * hourly(w.mode, w.min).active, 0);
  const hours = windows.reduce((s, w) => s + w.hours, 0);
  return {
    perHourActive: round(active),
    perHourIdle: round(idle),
    runtimeHours: Math.round(hours * 10) / 10,
    estimatedTotal: round(total),
    freeGrantNote: "Azure's monthly free grant (180,000 vCPU-s, 360,000 GiB-s) may absorb part or all of this, so the real charge can be lower. Apps that scale to zero should add little or nothing while idle.",
    basis: "Modelled from the app sizes and the time the lab existed, at public Consumption list prices, assuming a replica is always active. It is not read from Azure billing and does not include other services. Actual charges appear in Azure Cost Management, usually after a delay of one to two days.",
  };
}

const round = (n: number) => Math.round(n * 10000) / 10000;
