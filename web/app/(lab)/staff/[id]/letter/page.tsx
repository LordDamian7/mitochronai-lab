import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Letterhead from "@/components/Letterhead";
import PrintButton from "@/components/PrintButton";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { lab } from "@/lib/lab";
import { dayList, isManager, payWord, ROLE_DUTIES, ROLE_LABEL, salaries, type Role } from "@/lib/staff";

export const metadata = { title: "Employment letter" };
const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });
const TITLE: Record<Role, string> = {
  chief_scientist: "OFFER OF EMPLOYMENT", admin: "OFFER OF EMPLOYMENT", scientist: "OFFER OF EMPLOYMENT", technician: "OFFER OF EMPLOYMENT",
  assistant: "OFFER OF EMPLOYMENT", intern: "OFFER OF INTERNSHIP", undergraduate: "OFFER OF INDUSTRIAL TRAINING PLACEMENT",
};
const TRIAL: Record<Role, string> = {
  chief_scientist: "The first three months are a probation period, during which either side may end the engagement with two weeks' written notice. After that, one month's written notice applies.",
  admin: "The first three months are a probation period, during which either side may end the engagement with two weeks' written notice. After that, one month's written notice applies.",
  scientist: "The first three months are a probation period, during which either side may end the engagement with two weeks' written notice. After that, one month's written notice applies.",
  technician: "The first three months are a probation period, during which either side may end the engagement with two weeks' written notice. After that, one month's written notice applies.",
  assistant: "The first three months are a probation period, during which either side may end the engagement with one week's written notice. After that, two weeks' written notice applies.",
  intern: "The internship runs for the length of your approved internship programme. Either side may end it early with two weeks' written notice.",
  undergraduate: "The placement runs for the period set by your institution. Either side may end it early with one week's written notice, and we will inform your institution.",
};

export default async function LetterPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ start?: string }> }) {
  const me = await requireUser();
  if (!isManager(me)) redirect("/dashboard?denied=staff");
  const { id } = await params;
  const { start } = await searchParams;
  const s = db().prepare("SELECT id, display_name, role FROM staff WHERE id = ?").get(id) as { id: string; display_name: string; role: Role } | undefined;
  if (!s) notFound();
  const L = lab(), pay = salaries()[s.role], word = payWord(s.role);
  const days = (db().prepare("SELECT weekday FROM duty_roster WHERE staff_id = ?").all(id) as { weekday: number }[]).map((r) => r.weekday);
  const chief = db().prepare("SELECT display_name FROM staff WHERE role = 'chief_scientist' AND active = 1 ORDER BY id LIMIT 1").get() as { display_name: string } | undefined;
  const startText = start && /^\d{4}-\d{2}-\d{2}$/.test(start) ? longDate(new Date(`${start}T12:00:00+01:00`)) : "[start date]";
  const BRAND = { name: L.name }, where = L.address ? `our laboratory at ${L.address}` : "our laboratory";
  const now = new Date();
  return (
    <>
      <div className="pagehead noprint">
        <div>
          <div className="eyebrow"><Link href="/staff">Staff and roster</Link> / {s.display_name}</div>
          <h1>Employment letter for {s.display_name}</h1>
          <div className="sub">A draft from the role, the duty roster and the pay set for {ROLE_LABEL[s.role].toLowerCase()}s. Click any text on the letter to change it, then print. Changes typed on the letter aren&apos;t saved.</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <form method="get" className="inline-form" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="field" htmlFor="start">Start date<input id="start" name="start" type="date" defaultValue={start ?? ""} /></label>
            <button className="btn" type="submit">Update letter</button>
          </form>
          <PrintButton>Print or save as PDF</PrintButton>
        </div>
      </div>
      {pay === undefined && <div className="notice warn noprint">No monthly {word} is set for {ROLE_LABEL[s.role].toLowerCase()}s yet. Set it under <Link href="/staff#h-pay">Monthly pay by role</Link>, or type the amount on the letter.</div>}
      {!days.length && <div className="notice warn noprint">{s.display_name} has no duty days on the roster yet. Set them on the <Link href="/staff">staff page</Link>, or type them on the letter.</div>}
      <Letterhead label={`Employment letter for ${s.display_name}`} className="letter" draft editable>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <span>Ref: <span className="mono">HR/{s.id}/{now.getFullYear()}</span></span>
          <span>{longDate(now)}</span>
        </div>
        <p style={{ margin: 0 }}><b>{s.display_name}</b></p>
        <p style={{ margin: 0 }}>Dear {s.display_name},</p>
        <h2>{TITLE[s.role]}: {ROLE_LABEL[s.role].toUpperCase()}</h2>
        <p style={{ margin: 0 }}>We are pleased to offer you the position of <b>{ROLE_LABEL[s.role].replace(/(^|\s)\w/g, (c) => c.toUpperCase())}</b> at {BRAND.name}, based at {where}, starting on <b>{startText}</b>.</p>

        <h3>WORK SCHEDULE AND {word === "salary" ? "SALARY" : "ALLOWANCE"}</h3>
        <p style={{ margin: 0 }}>You will work on <b>{days.length ? dayList(days) : "[duty days]"}</b>, from <b>{L.opening_time}</b> to <b>{L.closing_time}</b>, as shown on the laboratory&apos;s duty roster (the laboratory is open {L.working_days}). The roster may change with notice to meet the needs of the laboratory, and you may be asked to cover for a colleague.</p>

        <p style={{ margin: 0 }}>Your {word} is <b>{pay !== undefined ? `₦${pay.toLocaleString("en-NG")}` : "[amount]"}</b> per month{pay !== undefined ? ` (₦${(pay * 12).toLocaleString("en-NG")} a year)` : ""}, paid at the end of each month, less any deductions required by law.</p>

        <h3>DUTIES</h3>
        <ul style={{ margin: 0, paddingLeft: 20 }}>{ROLE_DUTIES[s.role].map((d) => <li key={d}>{d}</li>)}</ul>

        <h3>TERMS</h3>
        <p style={{ margin: 0 }}>{TRIAL[s.role]}</p>
        <p style={{ margin: 0 }}>You will keep all patient information and results confidential, during and after your time with us, and follow the laboratory&apos;s procedures and safety rules. You will sign in to the laboratory system only with your own account and never share your password.</p>
        <p style={{ margin: 0 }}>Please sign and return a copy of this letter to accept the offer.</p>

        <div className="sigs">
          <div className="sig"><span className="k">FOR {BRAND.name.toUpperCase()}</span><div className="pending" style={{ color: "var(--ink-2)", fontWeight: 400 }}>____________________</div>
            <b>{chief?.display_name ?? "[Name]"}</b><span>Chief Scientist</span></div>
          <div className="sig"><span className="k">ACCEPTED BY</span><div className="pending" style={{ color: "var(--ink-2)", fontWeight: 400 }}>____________________</div>
            <b>{s.display_name}</b><span>Date: ______________</span></div>
        </div>
      </Letterhead>
    </>
  );
}
