import { redirect } from "next/navigation";
import Link from "next/link";
import DemoBanner from "@/components/DemoBanner";
import { currentUser, signIn } from "@/lib/auth";
import { demoInfo, isDemo } from "@/lib/demo";
import { lab } from "@/lib/lab";

export const metadata = { title: "Sign in" };

async function login(formData: FormData) {
  "use server";
  const r = await signIn(String(formData.get("username") ?? ""), String(formData.get("password") ?? ""));
  redirect(r.ok ? (r.user.must_change_password ? "/account" : "/dashboard") : `/login?error=${r.reason === "locked" ? "locked" : "1"}`);
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser()) redirect("/dashboard");
  const { error } = await searchParams;
  const L = lab(), demo = isDemo(), info = demoInfo();
  return (
    <>
    <DemoBanner />
    <div className="login">
      <section className="login-brand" aria-label="About this laboratory system">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.png" alt="MitoChron AI: Intelligence. Health. Impact." />
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h1>Laboratory workflow with Gaya</h1>
          <p>Scientists enter and check results. Gaya checks each one against the lab&apos;s rules and drafts the report. A named chief scientist previews and approves every report before release.</p>
        </div>
        <p><Link href="/chat" style={{ color: "inherit", fontWeight: 600 }}>Customers: chat with Gaya or book a test →</Link></p>
        <p style={{ fontSize: 12.5 }}>{L.name} · {L.address}</p>
      </section>
      <main className="login-form">
        <form action={login}>
          <div>
            <div className="eyebrow">{L.name}</div>
            <h2 style={{ margin: 0, fontSize: 22 }}>Sign in</h2>
          </div>
          {error === "locked" ? <div className="notice err" role="alert">Too many attempts. Wait 15 minutes and try again, or ask the lab administrator to unlock the account.</div>
            : error && <div className="notice err" role="alert">That username and password didn&apos;t match. Check them and try again.</div>}
          <label className="field" htmlFor="username">Username
            <input id="username" name="username" autoComplete="username" required autoFocus />
          </label>
          <label className="field" htmlFor="password">Password
            <input id="password" name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="btn btn-primary" type="submit" style={{ minHeight: 42 }}>Sign in</button>
          {demo ? (
            <p className="sub" style={{ margin: 0 }}>This is a public demo of MitochronAi Lab, a portfolio project by {info.owner}. The laboratory, its staff and its patients are invented. Sign in with one of the demo accounts listed in the <a href="https://github.com/LordDamian7/mitochronai-lab/blob/main/web/seed/demo-users.json">project&apos;s demo users file</a>. The data resets every {info.resetHours} hours, and anything you type can be seen by other visitors until then. By signing in you agree to the <Link href="/terms">demo terms</Link>.</p>
          ) : (
            <p className="sub" style={{ margin: 0 }}>Demo laboratory with synthetic data. Test logins are in <span className="mono">web/seed/demo-users.json</span>.</p>
          )}
        </form>
      </main>
    </div>
    </>
  );
}
