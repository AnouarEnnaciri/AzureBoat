import type { Catalog } from "../../shared/types";

const REPOS = { smoke: "anouarennaciri/azureboat-smoke", api: "anouarennaciri/payrail-backend", web: "anouarennaciri/payrail-frontend" } as const;
const ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(",");

async function listRepo(repo: string): Promise<{ digest: string; tag: string }[]> {
  const t = await fetch(`https://ghcr.io/token?scope=repository:${repo}:pull`, { signal: AbortSignal.timeout(8000) });
  if (!t.ok) return [];
  const { token } = (await t.json()) as { token: string };
  const h = { authorization: `Bearer ${token}` };
  const l = await fetch(`https://ghcr.io/v2/${repo}/tags/list`, { headers: h, signal: AbortSignal.timeout(8000) });
  if (!l.ok) return [];
  const { tags } = (await l.json()) as { tags: string[] | null };
  const out: { digest: string; tag: string }[] = [];
  for (const tag of (tags ?? []).slice(0, 12)) {
    const m = await fetch(`https://ghcr.io/v2/${repo}/manifests/${tag}`, { method: "HEAD", headers: { ...h, accept: ACCEPT }, signal: AbortSignal.timeout(8000) });
    const digest = m.headers.get("docker-content-digest");
    if (digest && /^sha256:[a-f0-9]{64}$/.test(digest)) out.push({ digest, tag });
  }
  return out;
}

/** Published image versions (public registry, no credentials). */
export async function loadCatalog(): Promise<Catalog> {
  const [smoke, api, web] = await Promise.all([listRepo(REPOS.smoke), listRepo(REPOS.api), listRepo(REPOS.web)]);
  return { smoke, api, web };
}
