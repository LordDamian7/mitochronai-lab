"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { publish } from "@/lib/events";
import { approveAndSend } from "@/lib/lab";
import { overrideApprove, overrideWithdraw } from "@/lib/override";

/** "Approve and send": the server re-checks role, preview and Gaya's checks; the UI state is never trusted. */
export async function approveAction(formData: FormData) {
  const me = await requireUser();
  const id = String(formData.get("orderId"));
  const back = String(formData.get("back") ?? `/orders/${id}`);
  const res = approveAndSend(id, me.id);
  if (!res.ok) redirect(`${back}?error=${encodeURIComponent(res.reason)}`);
  publish("report.approved", id, me.display_name);
  redirect(`${back}?approved=1`);
}

/** Administrator override: approve now, or withdraw a released report. The password is checked on the server every time. */
export async function overrideAction(formData: FormData) {
  const me = await requireUser();
  const id = String(formData.get("orderId"));
  const what = String(formData.get("what"));
  const password = String(formData.get("password") ?? ""), note = String(formData.get("note") ?? "");
  const res = what === "withdraw" ? overrideWithdraw(id, me, password, note) : overrideApprove(id, me, password, note);
  if (!res.ok) redirect(`/orders/${id}?error=${encodeURIComponent(res.reason)}`);
  publish(what === "withdraw" ? "override.withdrawn" : "override.approved", id, me.display_name);
  redirect(`/orders/${id}?${what === "withdraw" ? "withdrawn" : "approved"}=1`);
}
