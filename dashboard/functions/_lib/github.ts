import type { Env } from "./auth";

export class GhError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function gh(env: Env) {
  const base = `https://api.github.com/repos/${env.REPO}`;
  const headers = {
    authorization: `Bearer ${env.GH_PAT}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "azureboat-dashboard",
  };
  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(path.startsWith("http") ? path : `${base}${path}`, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string>) } });
    if (!res.ok) throw new GhError(res.status, `GitHub ${res.status}`);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
  return {
    call,
    async text(path: string): Promise<string> {
      const res = await fetch(`${base}${path}`, { headers, redirect: "follow" });
      if (!res.ok) throw new GhError(res.status, `GitHub ${res.status}`);
      return res.text();
    },
    dispatch: (workflow: string, inputs: Record<string, string>) =>
      call<void>(`/actions/workflows/${workflow}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main", inputs }) }),
  };
}
