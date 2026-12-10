import Link from "next/link";
import { redirect } from "next/navigation";
import DemoBanner from "@/components/DemoBanner";
import LiveUpdates from "@/components/LiveUpdates";
import NavLink from "@/components/NavLink";
import NavMenu from "@/components/NavMenu";
import { activeUsers, requireUser, signOut } from "@/lib/auth";
import { isDemo } from "@/lib/demo";
import { canSeeBusiness } from "@/lib/business";
import { db } from "@/lib/db";
import { ensureDrafts, heldOrders, lab } from "@/lib/lab";
import { appInfo } from "@/lib/updater";
import { isManager, ROLE_LABEL } from "@/lib/staff";
import { canUseFrontDesk, toVerifyCount } from "@/lib/frontdesk";

export const dynamic = "force-dynamic";


const initials = (n: string) => n.replace(/^(Chief\s+)?Sct\.\s*/i, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const MODEL: Record<string, string> = { local: "Local model", byo: "Own API key", connect: "MitochronAi Connect" };

async function logout() {
  "use server";
  await signOut();
  redirect("/login");
}

export default async function LabLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser();
  if (me.must_change_password) redirect("/account");
  ensureDrafts();
  const L = lab();
  const pending = (db().prepare("SELECT COUNT(*) n FROM orders WHERE status = 'awaiting_approval'").get() as { n: number }).n;
  const held = heldOrders().length;
  const online = activeUsers();
  const toVerify = canUseFrontDesk(me) ? toVerifyCount() : 0;
  return (
    <div className="shell">
      <aside className="rail" aria-label="Main">
        <Link href="/dashboard" className="rail-brand" aria-label="MitochronAi Lab: go to the dashboard">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo.png" alt="" />
          <div><b>MitochronAi Lab</b><small>{L.name}</small></div>
        </Link>
        <NavMenu>
          <div className="nav-group" role="group" aria-labelledby="g-today">
            <div className="rail-label" id="g-today">Today</div>
            <NavLink href="/dashboard">Dashboard</NavLink>
          </div>
          <div className="nav-group" role="group" aria-labelledby="g-samples">
            <div className="rail-label" id="g-samples">Samples and results</div>
            <NavLink href="/requests/new">New request</NavLink>
            <NavLink href="/worklist" badge={pending} attn={me.role === "chief_scientist" && pending > 0}>Worklist</NavLink>
            <NavLink href="/gaya" badge={held} attn={held > 0}>Held by Gaya</NavLink>
          </div>
          <div className="nav-group" role="group" aria-labelledby="g-quality">
            <div className="rail-label" id="g-quality">Quality and stock</div>
            <NavLink href="/qc">Quality control</NavLink>
            <NavLink href="/inventory">Reagents, kits and equipment</NavLink>
          </div>
          <div className="nav-group" role="group" aria-labelledby="g-front">
            <div className="rail-label" id="g-front">Front desk</div>
            <NavLink href="/frontdesk/ask">Ask Gaya</NavLink>
            {!isManager(me) && <NavLink href="/documents">Lab documents</NavLink>}
            {canUseFrontDesk(me) && <NavLink href="/frontdesk" exact>Conversations and calls</NavLink>}
            {canUseFrontDesk(me) && <NavLink href="/frontdesk/verify" badge={toVerify} attn={toVerify > 0}>Requests to verify</NavLink>}
            {isManager(me) && <NavLink href="/frontdesk/payments">Payments</NavLink>}
          </div>
          {canSeeBusiness(me) && (
            <div className="nav-group" role="group" aria-labelledby="g-office">
              <div className="rail-label" id="g-office">Office</div>
              <NavLink href="/pricing">Prices</NavLink>
              <NavLink href="/staff">Staff and roster</NavLink>
              <NavLink href="/audit">Audit log</NavLink>
            </div>
          )}
          {isManager(me) && (
            <div className="nav-group" role="group" aria-labelledby="g-system">
              <div className="rail-label" id="g-system">System</div>
              <NavLink href="/settings">Settings</NavLink>
              <NavLink href="/documents">Documents for Gaya</NavLink>
              {me.role === "admin" && !isDemo() && <NavLink href="/update">Software update</NavLink>}
            </div>
          )}
        </NavMenu>
        <div className="rail-foot">
          <span><strong>{L.assistant_name}</strong> · {MODEL[L.model_source]}</span>
          <span>{isDemo() ? "Public demo workspace" : "This lab’s own workspace"}</span>
          <span>Version {appInfo().version}</span>
        </div>
      </aside>
      <div className="main">
        <DemoBanner />
        <header className="topbar">
          <div className="crumbs"><b>{L.name}</b><span aria-hidden="true">/</span><span>{L.working_days}, {L.opening_time}–{L.closing_time}</span></div>
          <div className="topbar-right">
            <LiveUpdates me={me.display_name} />
            <div className="online" aria-label={`Signed in now: ${online.map((u) => u.display_name).join(", ")}`} title={online.map((u) => u.display_name).join(", ")}>
              {online.slice(0, 5).map((u) => <span key={u.id} className={`avatar${u.role === "chief_scientist" ? " chief" : ""}`} aria-hidden="true">{initials(u.display_name)}</span>)}
            </div>
            <div className="userbox">
              <Link href="/account" className="userlink" title="Change your password"><b>{me.display_name}</b><small>{ROLE_LABEL[me.role]}</small></Link>
              <form action={logout}><button className="btn btn-sm" type="submit">Sign out</button></form>
            </div>
          </div>
        </header>
        <main className="content" id="content">{children}</main>
      </div>
    </div>
  );
}
