import type { Catalog, Overview, RunDetail, RunSummary } from "../shared/types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

const post = <T,>(path: string, body: unknown = {}) =>
  request<T>(path, { method: "POST", headers: { "content-type": "application/json", "x-azureboat": "1" }, body: JSON.stringify(body) });

const sim = new URLSearchParams(location.search).get("simulate");
const q = sim ? `?simulate=${encodeURIComponent(sim)}` : "";

export const api = {
  overview: () => request<Overview>(`/api/overview${q}`),
  runs: () => request<RunSummary[]>(`/api/runs${q}`),
  run: (id: number) => request<RunDetail>(`/api/runs/${id}`),
  catalog: () => request<Catalog>("/api/catalog"),
  credentials: () => request<{ client: { user: string; password: string }; ops: { user: string; password: string } }>("/api/credentials"),
  deploy: (b: { mode: "demo" | "off"; minReplicas: "0" | "1"; smoke: string; api: string; web: string }) => post("/api/actions/deploy", b),
  redeploy: () => post("/api/actions/redeploy"),
  rollback: (emergency = false) => post<{ target: { api: string; web: string } }>("/api/actions/rollback", { emergency }),
  teardown: () => post("/api/actions/teardown", { confirm: "destroy-lab" }),
  refresh: () => post("/api/actions/refresh"),
  approve: (id: number) => post(`/api/actions/approve/${id}`),
  reject: (id: number) => post(`/api/actions/reject/${id}`),
  logout: () => post("/api/auth/logout"),
};
