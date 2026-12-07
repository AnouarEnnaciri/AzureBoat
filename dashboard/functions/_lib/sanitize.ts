// Public log sanitiser. GitHub already masks repository secrets as ***; this removes what it does not know about
// (Azure ids, tokens, database hosts, ciphertext blobs) and drops noise, so a public visitor sees progress and
// errors but nothing operational.
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z\s?/;

const RULES: [RegExp, string][] = [
  [/(subscriptions|tenants)\/[0-9a-f-]{8,}/gi, "$1/<id>"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<guid>"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g, "<private-key>"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, "<jwt>"],
  [/([?&;](?:sig|sv|se|token|access_token|code|client_secret|sas)=)[^&\s"']+/gi, "$1<redacted>"],
  [/(AccountKey|SharedAccessKey|SharedAccessSignature|client_secret|ARM_CLIENT_SECRET)\s*[=:]\s*[^\s;"']+/gi, "$1=<redacted>"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "<token>"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "<token>"],
  [/(authorization|bearer|basic)\s*[:=]?\s*[A-Za-z0-9+/=._-]{16,}/gi, "$1 <redacted>"],
  [/jdbc:postgresql:\/\/\S+/gi, "jdbc:postgresql://<redacted>"],
  [/postgres(ql)?:\/\/\S+/gi, "postgresql://<redacted>"],
  [/\b[\w-]*ep-[a-z0-9-]+\.[a-z0-9.-]*neon\.tech\b/gi, "<neon-host>"],
  [/\b[\w.-]+\.neon\.tech\b/gi, "<neon-host>"],
  [/(password|passwd|secret|token|key)(["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, "$1$2<redacted>"],
  [/\b[A-Za-z0-9+/]{60,}={0,2}/g, "<blob>"],
  [/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>"],
  [/[A-Za-z0-9._%+-]+@(?!example\.test)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
];

const DROP = [/^##\[(group|endgroup|command|debug|add-mask)\]/, /^\[command\]/, /CREDENTIALS_BLOB/, /::add-mask::/];
const KEEP_PREFIX = /^##\[(error|warning|notice)\]/;

export function sanitizeLine(raw: string): string | null {
  let line = raw.replace(ANSI, "").replace(TIMESTAMP, "").trimEnd();
  if (!line.trim()) return null;
  if (!KEEP_PREFIX.test(line) && DROP.some((d) => d.test(line))) return null;
  if (/CREDENTIALS_BLOB/.test(line)) return null;
  for (const [re, rep] of RULES) line = line.replace(re, rep);
  return line.slice(0, 400);
}

export function sanitizeLog(text: string, maxLines = 400): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = sanitizeLine(raw);
    if (l !== null) out.push(l);
  }
  return out.slice(-maxLines);
}
