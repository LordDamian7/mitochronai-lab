import crypto from "node:crypto";

/**
 * Encrypts secrets the lab stores (model API key, other agents' tokens) with AES-256-GCM.
 * The key comes from MCL_SECRET_KEY on the server (32+ characters). Without it, secrets can't be saved.
 * Secrets are never sent back to a browser; pages show only the last 4 characters.
 */
const PREFIX = "v1:";

function key(): Buffer | null {
  const k = process.env.MCL_SECRET_KEY ?? "";
  return k.length >= 32 ? crypto.createHash("sha256").update(k).digest() : null;
}

export const canStoreSecrets = () => key() !== null;
export const NO_SECRET_KEY = "Secrets can't be saved yet: the administrator must set MCL_SECRET_KEY (32 or more random characters) on the server first.";

export function seal(plain: string): string {
  const k = key();
  if (!k) throw new Error(NO_SECRET_KEY);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

/** null when the server key changed or the value was tampered with. */
export function unseal(sealed: string | null | undefined): string | null {
  const k = key();
  if (!k || !sealed?.startsWith(PREFIX)) return null;
  try {
    const [iv, tag, body] = sealed.slice(PREFIX.length).split(".").map((x) => Buffer.from(x, "base64url"));
    const d = crypto.createDecipheriv("aes-256-gcm", k, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export const hint = (secret: string) => `…${secret.slice(-4)}`;
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function sameHash(plain: string, hash: string | null | undefined): boolean {
  if (!hash) return false;
  const a = Buffer.from(sha256(plain)), b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
