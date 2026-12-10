import { audit, db, nowIso } from "./db";
import { checksFor, currentReport, lab, order, patient, reevaluate, resultsFor } from "./lab";
import { verifyPassword } from "./password";
import { lockedUntil, recordFailure } from "./security";

/**
 * The administrator's override. The lab's administrator may approve, correct or withdraw any result at any time,
 * whatever Gaya's checks say and without the report preview. Each override needs the administrator's own password,
 * typed again at that moment, and is written to the audit log with what it skipped.
 */
type Actor = { id: string; role: string };
type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

export const canOverride = (a: Pick<Actor, "role">) => a.role === "admin";

/** Checks the administrator's password. Wrong guesses count towards the same lock-out as the sign-in page. */
export function confirmAdmin(by: Actor, password: string, visitor = ""): Fail | null {
  if (!canOverride(by)) return fail("Only the lab administrator can override results.");
  const s = db().prepare("SELECT display_name, username, password_hash FROM staff WHERE id = ? AND active = 1 AND role = 'admin'").get(by.id) as { display_name: string; username: string; password_hash: string } | undefined;
  if (!s) return fail("Only the lab administrator can override results.");
  // On the public demo everyone shares the administrator login, so the lock is per visitor, as at sign-in.
  const key = visitor ? `${s.username}@${visitor}` : s.username;
  if (lockedUntil(key)) return fail("Too many wrong passwords. Wait 15 minutes, then try again.");
  if (!password || !verifyPassword(password, s.password_hash)) {
    recordFailure(key);
    audit({ type: "system" }, "override.refused", `Override refused for ${s.display_name}: wrong password`, "staff", by.id);
    return fail("That password isn't right. The override wasn't applied.");
  }
  return null;
}

const noteText = (note: string) => (note.trim() ? ` Reason: ${note.trim().slice(0, 300)}` : "");

/** Approve and release a request now: held, awaiting approval or not yet previewed. */
export function overrideApprove(orderId: string, by: Actor, password: string, note = "", visitor = ""): { ok: true } | Fail {
  const o = order(orderId);
  if (!o) return fail("Request not found.");
  if (o.status === "released") return fail("This request is already released.");
  if (o.status === "rejected") return fail("The sample was rejected, so there are no results to approve.");
  const rs = resultsFor(orderId);
  if (!rs.length || rs.some((r) => r.status === "pending")) return fail("Enter the results first. There's nothing to approve yet.");
  const denied = confirmAdmin(by, password, visitor);
  if (denied) return denied;
  const d = db(), at = nowIso(), sent = new Date(Date.now() + 60000).toISOString(), p = patient(o.patient_id), L = lab();
  const skipped = checksFor(o).filter((c) => !c.ok).map((c) => c.text);
  const draft = currentReport(orderId);
  d.exec("BEGIN");
  try {
    let version: number;
    if (draft?.status === "draft") {
      version = draft.version;
      d.prepare("UPDATE reports SET status = 'final', approved_by = ?, approved_at = ?, email_status = 'sent', email_sent_at = ? WHERE id = ?").run(by.id, at, sent, draft.id);
    } else {
      version = ((d.prepare("SELECT MAX(version) v FROM reports WHERE order_id = ?").get(orderId) as { v: number | null }).v ?? 0) + 1;
      d.prepare("INSERT INTO reports (order_id,version,status,drafted_by,drafted_at,approved_by,approved_at,email_status,email_sent_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(orderId, version, "final", by.id, at, by.id, at, "sent", sent);
    }
    d.prepare("UPDATE results SET status = 'released', approved_by = ?, approved_at = ?, released_at = ? WHERE order_id = ?").run(by.id, at, at, orderId);
    d.prepare("UPDATE orders SET status = 'released' WHERE id = ?").run(orderId);
    audit({ type: "human", id: by.id }, "override.approved",
      `${p.lab_patient_id}: report v${version} approved and released by administrator override${skipped.length ? `, over Gaya's hold (${skipped.join(" · ")})` : ""}.${noteText(note)}`, "order", orderId);
    audit({ type: "gaya", model: L.model_source }, "email.sent", `Result e-mail with the PDF sent to the patient's address on file (demo: delivery not connected yet)`, "order", orderId);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    return fail(e instanceof Error ? e.message : "The override failed.");
  }
  return { ok: true };
}

/**
 * Withdraw a released report: it is marked superseded (never deleted), the results go back to the worklist, and Gaya
 * checks them again. Revenue for the request stops counting until it is released again.
 */
export function overrideWithdraw(orderId: string, by: Actor, password: string, note = "", visitor = ""): { ok: true } | Fail {
  const o = order(orderId);
  if (!o) return fail("Request not found.");
  if (o.status !== "released") return fail("Only a released report can be withdrawn.");
  const denied = confirmAdmin(by, password, visitor);
  if (denied) return denied;
  const d = db();
  d.exec("BEGIN");
  try {
    withdrawInTx(orderId, by, note);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    return fail(e instanceof Error ? e.message : "The withdrawal failed.");
  }
  reevaluate(orderId);
  return { ok: true };
}

/** The withdrawal itself, for use inside a caller's transaction (correcting a released result uses it too). */
export function withdrawInTx(orderId: string, by: Actor, note = "") {
  const d = db(), o = order(orderId)!, p = patient(o.patient_id), rep = currentReport(orderId);
  if (rep) d.prepare("UPDATE reports SET status = 'superseded' WHERE id = ?").run(rep.id);
  d.prepare("UPDATE results SET status = 'entered', approved_by = NULL, approved_at = NULL, released_at = NULL WHERE order_id = ?").run(orderId);
  d.prepare("UPDATE orders SET status = 'in_progress' WHERE id = ?").run(orderId);
  audit({ type: "human", id: by.id }, "override.withdrawn",
    `${p.lab_patient_id} ${p.full_name}: released report${rep ? ` v${rep.version}` : ""} withdrawn by administrator override. Tell the patient and the requesting clinician that the earlier report is no longer valid.${noteText(note)}`, "order", orderId);
}
