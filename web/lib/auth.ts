import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { audit, db, nowIso } from "./db";
import { hashPassword, verifyPassword } from "./password";
import { ipFrom, isDemo } from "./demo";
import { count, recent } from "./ratelimit";
import { clearFailures, isSessionIdle, lockedUntil, normaliseUsername, recordFailure } from "./security";

export const SESSION_COOKIE = "mcl_session";
const SESSION_HOURS = 12; // one shift

export type Role = "scientist" | "chief_scientist" | "admin" | "technician" | "intern" | "assistant" | "undergraduate";
export type User = { id: string; display_name: string; role: Role; username: string; must_change_password: number };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** True when the browser reached us over HTTPS (directly or through a proxy): the session cookie is then marked Secure. */
async function overHttps() {
  const h = await headers();
  return h.get("x-forwarded-proto") === "https" || (h.get("origin") ?? "").startsWith("https://");
}

/** The visitor's address (see ipFrom), for per-visitor locks on the public demo. */
export async function clientIp(): Promise<string> {
  return ipFrom(await headers());
}

// Compared against when the username doesn't exist, so a wrong username takes as long as a wrong password.
const DUMMY_HASH = hashPassword("not-a-real-password-used-only-for-timing");

export type SignIn = { ok: true; user: User } | { ok: false; reason: "invalid" | "locked" };
/**
 * Each login gets its own session, so several people can work at once. Only a hash of the token is stored.
 * Failures are counted for any username typed (real or not), and every failure looks the same to the person
 * signing in, so the page can't be used to discover who works at the lab.
 */
export async function signIn(username: string, password: string): Promise<SignIn> {
  const name = normaliseUsername(username).slice(0, 64);
  // On the public demo everyone shares the same logins, so a lock is per visitor: one person can't lock the chief out for all.
  const ip = isDemo() ? await clientIp() : "";
  const lockKey = isDemo() ? `${name}@${ip}` : name;
  // Demo: one address gets 20 wrong sign-ins per 15 minutes, whatever usernames it types. It's refused before the
  // (deliberately slow) password check, so a script can't keep the server busy.
  if (isDemo() && recent("signin-fail", ip, 15 * 60_000) >= 20) return { ok: false, reason: "locked" };
  if (lockedUntil(lockKey)) {
    audit({ type: "system" }, "auth.locked", `Sign-in refused for "${name}": too many failed attempts`);
    return { ok: false, reason: "locked" };
  }
  const row = db().prepare("SELECT id, display_name, role, username, must_change_password, password_hash FROM staff WHERE username = ? AND active = 1")
    .get(name) as (User & { password_hash: string }) | undefined;
  const good = verifyPassword(password, row?.password_hash ?? DUMMY_HASH) && !!row;
  if (!good || !row) {
    recordFailure(lockKey);
    if (isDemo()) count("signin-fail", ip);
    audit({ type: "system" }, "auth.failed", `Failed sign-in for "${name}"${lockedUntil(lockKey) ? "; account locked for 15 minutes" : ""}`);
    return { ok: false, reason: lockedUntil(lockKey) ? "locked" : "invalid" };
  }
  clearFailures(lockKey);
  db().prepare("DELETE FROM sessions WHERE expires_at < ?").run(nowIso()); // expired sessions don't pile up
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  db().prepare("INSERT INTO sessions VALUES (?,?,?,?,?)")
    .run(sha(token), row.id, now.toISOString(), new Date(now.getTime() + SESSION_HOURS * 3.6e6).toISOString(), now.toISOString());
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_HOURS * 3600, secure: await overHttps() });
  audit({ type: "human", id: row.id }, "auth.signed_in", `${row.display_name} signed in`);
  return { ok: true, user: { id: row.id, display_name: row.display_name, role: row.role, username: row.username, must_change_password: row.must_change_password } };
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const user = await currentUser();
    db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(token));
    if (user) audit({ type: "human", id: user.id }, "auth.signed_out", `${user.display_name} signed out`);
  }
  jar.delete(SESSION_COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = db().prepare(`SELECT s.id, s.display_name, s.role, s.username, s.must_change_password, x.expires_at, x.last_seen_at FROM sessions x JOIN staff s ON s.id = x.staff_id
    WHERE x.token_hash = ? AND s.active = 1`).get(sha(token)) as (User & { expires_at: string; last_seen_at: string }) | undefined;
  if (!row || row.expires_at < nowIso()) return null;
  // An idle session (no request for 30 minutes) is ended on the server, not just forgotten by the browser.
  if (isSessionIdle(row.last_seen_at)) {
    db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(token));
    audit({ type: "system" }, "auth.idle_timeout", `${row.display_name} signed out after 30 minutes without activity`);
    return null;
  }
  db().prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").run(nowIso(), sha(token));
  return { id: row.id, display_name: row.display_name, role: row.role, username: row.username, must_change_password: row.must_change_password };
}

/**
 * Every page and server action starts here. Someone still on a temporary password is sent to /account, whatever
 * they call: the layout's redirect alone would not cover server actions or direct POSTs.
 */
export async function requireUser(opts: { allowTemporaryPassword?: boolean } = {}): Promise<User> {
  const u = await currentUser();
  if (!u) redirect("/login");
  if (u.must_change_password && !opts.allowTemporaryPassword) redirect("/account");
  return u;
}

/** Who else is signed in right now (seen in the last 15 minutes). */
export function activeUsers(): { id: string; display_name: string; role: Role }[] {
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  return db().prepare(`SELECT DISTINCT s.id, s.display_name, s.role FROM sessions x JOIN staff s ON s.id = x.staff_id
    WHERE x.last_seen_at > ? AND x.expires_at > ? ORDER BY s.display_name`).all(since, nowIso()) as never;
}
