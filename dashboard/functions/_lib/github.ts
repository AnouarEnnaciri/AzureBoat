import { isReadOnly, type Env } from "./auth";

const TIMEOUT_MS = 10000;

export class GhError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** GitHub answers rate limits with 403 or 429 and an exhausted counter: report them as 429 so callers can say so. */
function failure(res: Response): GhError {
  const limited = res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");
  return new GhError(limited ? 429 : res.status, `GitHub ${res.status}`);
}

export function gh(env: Env) {
  const base = `https://api.github.com/repos/${env.REPO}`;
  const headers = {
    authorization: `Bearer ${env.GH_PAT}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "azureboat-dashboard",
  };
  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new GhError((e as Error)?.name === "TimeoutError" ? 504 : 502, "GitHub unreachable");
    }
  }
  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    // Read-only preview: no write request can leave this process, whatever the route does.
    if (isReadOnly(env) && init?.method && init.method.toUpperCase() !== "GET") throw new GhError(403, "read-only");
    const res = await send(path.startsWith("http") ? path : `${base}${path}`, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string>) } });
    if (!res.ok) throw failure(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
  return {
    call,
    async text(path: string): Promise<string> {
      // Job logs answer with a redirect to a signed storage URL: follow it without the GitHub credential.
      const res = await send(`${base}${path}`, { headers, redirect: "manual" });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new GhError(502, "redirect without location");
        if (!/^https:\/\//.test(loc)) throw new GhError(502, "unexpected log redirect");
        const r2 = await send(loc, {});
        if (!r2.ok) throw new GhError(r2.status, `log ${r2.status}`);
        return r2.text();
      }
      if (!res.ok) throw failure(res);
      return res.text();
    },
    dispatch: (workflow: string, inputs: Record<string, string>) =>
      call<void>(`/actions/workflows/${workflow}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main", inputs }) }),
  };
}
