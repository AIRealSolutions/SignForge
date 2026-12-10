import { isSupabaseConfigured } from "../lib/supabase/config";
import { createSupabaseServerClient, getCurrentUser } from "../lib/supabase/server";

// Header account control. Reads the session only when Supabase is configured,
// so pages stay static until then.
export default async function AccountMenu() {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser(supabase);
  if (!user) return <a className="accountLink" href="/login">Sign in</a>;
  // SignForge's own admins (who bill the shops) get a link to the admin page.
  const { data: isAdmin } = await supabase.rpc("is_platform_admin");
  return (
    <form action="/auth/signout" className="accountMenu" method="post">
      <span title={user.email || ""}>{user.email}</span>
      <a className="linkButton" href="/settings">Settings</a>
      {isAdmin === true && <a className="linkButton" href="/admin">Admin</a>}
      <button className="linkButton" type="submit">Sign out</button>
    </form>
  );
}
