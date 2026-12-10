/**
 * The public demo switch. MCL_DEMO=1 is set only on the hosted demo; a real lab install never sets it, so its
 * behaviour is unchanged. In the demo: fictional lab, every document marked as a specimen, made-up contact details
 * only, a wipe every few hours, and no account or software changes a visitor could use to lock others out.
 */
export const isDemo = () => process.env.MCL_DEMO === "1";

/** What the demo shows about who runs it. Set on the server; defaults are the project's public facts. */
export const demoInfo = () => ({
  owner: process.env.MCL_DEMO_OWNER ?? "Obialo John Kelechi",
  contact: process.env.MCL_DEMO_CONTACT ?? "",
  contactFallback: "https://github.com/LordDamian7/mitochronai-lab/issues",
  host: process.env.MCL_DEMO_HOST ?? "",
  resetHours: Math.min(24, Math.max(1, Number(process.env.MCL_DEMO_RESET_HOURS) || 6)),
});

export const DEMO_LAB = { name: "Demo Laboratory (fictional)", address: "Fictional address · demo only", phone: "0800 000 0000" };
export const DEMO_WATERMARK = "DEMO · FICTIONAL · NOT A MEDICAL REPORT";
export const DEMO_FOOTER = "Specimen produced by the MitochronAi Lab public demo. Fictional laboratory and patient. Not valid for any medical, legal, travel or employment purpose.";
export const DEMO_DISABLED = "Disabled in the public demo, so one visitor can't spoil it for others.";

/**
 * The visitor's address, for per-visitor locks and limits on the public demo. MCL_IP_HEADER names a header the host
 * sets itself and visitors can't forge (for example one the platform's own proxy adds); otherwise, behind our own
 * proxy (MCL_TRUST_PROXY=1), the last X-Forwarded-For entry, which is the one that proxy saw. Anything else: "local".
 */
export function ipFrom(h: { get(name: string): string | null }): string {
  const named = process.env.MCL_IP_HEADER?.trim().toLowerCase();
  if (named) return (h.get(named) ?? "").split(",")[0].trim().slice(0, 64) || "unknown";
  if (process.env.MCL_TRUST_PROXY !== "1") return "local";
  return (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean).pop()?.slice(0, 64) ?? "unknown";
}

/** The lab's own website on its letterhead (real installs). */
export const LAB_WEBSITE = process.env.MCL_LAB_WEBSITE ?? "mitochronai.tech";

/** In the demo, a patient's contact details must be obviously made up. Returns the reason they're refused, or null. */
export function demoContactProblem(email: string, phone: string): string | null {
  if (!isDemo()) return null;
  const e = email.trim().toLowerCase(), ph = phone.trim();
  if (e && !/@example\.(com|org)$/.test(e)) return "Demo: use a made-up e-mail ending in @example.com.";
  if (ph && !/^0800 000 \d{4}$/.test(ph)) return "Demo: use a made-up phone number in the form 0800 000 1234.";
  return null;
}
