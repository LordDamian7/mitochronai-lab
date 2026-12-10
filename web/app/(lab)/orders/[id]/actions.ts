"use server";
import { redirect } from "next/navigation";
import { clientIp, requireUser } from "@/lib/auth";
import { isDemo } from "@/lib/demo";
import { publish } from "@/lib/events";
import { approveAndSend } from "@/lib/lab";
import { overrideApprove, overrideWithdraw } from "@/lib/override";

/** "Approve and send": the server re-checks role, preview and Gaya's checks; the UI state is never trusted. */
export async function approveAction(formData: FormData) {
  const me = await requireUser();
  const id = String(formData.get("orderId"));
  const asked = String(formData.get("back") ?? ""); // this site only: a path, not another address
  const back = asked.startsWith("/") && !asked.startsWith("//") && !asked.includes("\\") ? asked : `/orders/${id}`;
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
  const visitor = isDemo() ? await clientIp() : "";
  const res = what === "withdraw" ? overrideWithdraw(id, me, password, note, visitor) : overrideApprove(id, me, password, note, visitor);
  if (!res.ok) redirect(`/orders/${id}?error=${encodeURIComponent(res.reason)}`);
  publish(what === "withdraw" ? "override.withdrawn" : "override.approved", id, me.display_name);
  redirect(`/orders/${id}?${what === "withdraw" ? "withdrawn" : "approved"}=1`);
}
