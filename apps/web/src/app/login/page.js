import { redirect } from "next/navigation";
import { isSupabaseConfigured, linkErrorMessage, safeNextPath } from "../../lib/supabase/config";
import { createSupabaseServerClient, getCurrentUser } from "../../lib/supabase/server";
import LoginForm from "./LoginForm";

export const metadata = { title: "Sign in · SignForge" };

export default async function LoginPage({ searchParams }) {
  const params = await searchParams;
  const next = safeNextPath(params?.next);
  const configured = isSupabaseConfigured();

  if (configured) {
    const user = await getCurrentUser(await createSupabaseServerClient());
    if (user) redirect(next);
  }

  return (
    <main className="appShell authShell">
      <section className="panel authPanel">
        <p className="eyebrow">SignForge</p>
        {!configured && <h1 className="pageTitle">Sign in</h1>}
        {params?.error && <p className="formError" role="alert">{linkErrorMessage(String(params.error))}</p>}
        {configured ? (
          <LoginForm next={next} />
        ) : (
          <div className="notConfigured">
            <p><strong>Login is not connected yet.</strong></p>
            <p className="formNote">Set <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in Vercel (see <code>apps/web/.env.example</code>), then redeploy. Until then, pages show sample data.</p>
            <a className="button secondary" href="/customers">View sample customers</a>
          </div>
        )}
      </section>
    </main>
  );
}
