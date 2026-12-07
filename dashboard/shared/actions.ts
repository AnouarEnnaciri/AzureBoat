// Which operations make sense right now, and how fresh the infrastructure state shown to the user is.
// Pure functions shared by the API (which enforces them) and the UI (which explains them).
import type { Overview } from "./types";

export type ActionId = "deploy" | "redeploy" | "rollback" | "teardown";
export interface Availability { enabled: boolean; reason: string | null }

type Input = Pick<Overview, "state" | "activeRun" | "capabilities"> & { freshness: Pick<Freshness, "level"> };

export function availability(o: Input): Record<ActionId, Availability> {
  const ok: Availability = { enabled: true, reason: null };
  const no = (reason: string): Availability => ({ enabled: false, reason });
  if (o.activeRun) {
    const why = no(`A ${o.activeRun.kind} is already ${o.activeRun.status === "waiting" ? "waiting for approval" : "running"} (run ${o.activeRun.id}). Wait for it to finish, or approve or reject it.`);
    return { deploy: why, redeploy: why, rollback: why, teardown: why };
  }
  const c = o.capabilities;
  const unknown = o.state === "unknown";
  const nothing = !c.hasResources && (o.state === "offline" || o.state === "unknown");
  return {
    deploy: ok,
    redeploy: c.redeploy ? ok : no("No earlier successful deployment with recorded image versions was found (runs from before the dashboard do not record them). Use Deploy once to create one."),
    rollback: unknown ? no("The lab state is not verified yet. Refresh the status first.")
      : o.freshness.level === "stale" ? no("The last status check is stale. Refresh the status before rolling back.")
      : nothing ? no("Nothing is deployed, so there is nothing to roll back.")
      : c.rollback ? ok : no("No earlier, different version is recorded to return to."),
    teardown: unknown ? no("The lab state is not verified yet. Refresh the status first.")
      : nothing && o.freshness.level !== "stale" ? no("The last verified snapshot shows no lab resources, so there is nothing to tear down.")
      : ok,
  };
}

export type FreshnessLevel = "none" | "fresh" | "aging" | "stale" | "inferred" | "busy";
export interface Freshness { level: FreshnessLevel; ageMinutes: number | null; label: string; detail: string }

export function formatAge(min: number): string {
  if (min < 1) return "just now";
  if (min < 60) return `${Math.round(min)} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

/** fresh: verified within 20 min. aging: verified within the 6 h refresh cycle. stale: older. */
export function freshness(snapshotAt: string | null, now: number, o: { inferred: boolean; active: boolean }): Freshness {
  const age = snapshotAt ? Math.max(0, (now - Date.parse(snapshotAt)) / 60000) : null;
  if (o.active) return { level: "busy", ageMinutes: age, label: "Operation in progress", detail: age === null ? "State is changing and has not been verified yet." : `State is changing. Last verified ${formatAge(age)}.` };
  if (o.inferred) return { level: "inferred", ageMinutes: age, label: "Verification pending", detail: "Shown from the latest operation's result. A fresh check of Azure is on its way." };
  if (age === null) return { level: "none", ageMinutes: null, label: "Not verified yet", detail: "No check of Azure has been recorded yet." };
  if (age <= 20) return { level: "fresh", ageMinutes: age, label: `Verified ${formatAge(age)}`, detail: "Read from Azure by the latest status check." };
  if (age <= 390) return { level: "aging", ageMinutes: age, label: `Last known state, verified ${formatAge(age)}`, detail: "Azure is checked after every operation and every 6 hours. It may have changed since." };
  return { level: "stale", ageMinutes: age, label: `Stale: last verified ${formatAge(age)}`, detail: "The status checks stopped or are failing. Treat this as unconfirmed." };
}
