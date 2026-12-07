export interface Env {
  GH_PAT: string;
  REPO: string;
  OWNER_LOGIN: string;
  GH_OAUTH_CLIENT_ID: string;
  GH_OAUTH_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  DASHBOARD_CRED_KEY?: string;
  DEV_BYPASS?: string;
  READ_ONLY?: string;
  /** ISO time until which writes stay possible. After it, the dashboard is read-only again without any action. */
  WRITES_UNTIL?: string;
  SIMULATE?: string;
}

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function createToken(payload: string, secret: string, ttlSeconds: number, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const body = `${b64u(enc.encode(payload))}.${exp}`;
  return `${body}.${await hmac(secret, body)}`;
}

export async function verifyToken(token: string | undefined, secret: string, now = Date.now()): Promise<string | null> {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [p, exp, sig] = parts;
  if (!safeEqual(sig, await hmac(secret, `${p}.${exp}`))) return null;
  if (!/^\d+$/.test(exp) || Number(exp) < Math.floor(now / 1000)) return null;
  try {
    const bin = atob(p.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export const SESSION_COOKIE = "azureboat_session";
export const STATE_COOKIE = "azureboat_oauth";

export function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function isLocal(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

/** Fails closed: writes need the exact configuration READ_ONLY="0" and an open WRITES_UNTIL window. Anything else means read-only. */
export function isReadOnly(env: Env, now = Date.now()): boolean {
  if (env.READ_ONLY !== "0") return true;
  // A write window must be declared and must still be open: a forgotten setting expires on its own.
  const until = Date.parse(env.WRITES_UNTIL ?? "");
  return !(Number.isFinite(until) && until > now);
}

/** Development-only switches (simulation, auth bypass) are honoured on localhost only, never on a public host. */
export function devFlag(env: Env, flag: "SIMULATE" | "DEV_BYPASS", url: URL): boolean {
  return env[flag] === "1" && isLocal(url);
}

export const MIN_SECRET = 32;

/** The signed-in owner's GitHub login, or null. The development bypass only works on localhost. */
export async function sessionLogin(req: Request, env: Env): Promise<string | null> {
  const url = new URL(req.url);
  if (!env.OWNER_LOGIN) return null;
  if (devFlag(env, "DEV_BYPASS", url)) return env.OWNER_LOGIN;
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < MIN_SECRET) return null; // weak or missing secret: nobody signs in
  const login = await verifyToken(parseCookies(req.headers.get("cookie"))[SESSION_COOKIE], env.SESSION_SECRET);
  return login && login === env.OWNER_LOGIN ? login : null;
}

/** State-changing requests: custom header (cannot be set cross-site without CORS) and same-origin Origin. */
export function csrfOk(req: Request): boolean {
  if (req.headers.get("x-azureboat") !== "1") return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).host === new URL(req.url).host; } catch { return false; } // e.g. Origin: null
}
