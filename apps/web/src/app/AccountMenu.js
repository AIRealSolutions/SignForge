import { isSupabaseConfigured } from "../lib/supabase/config";
import { createSupabaseServerClient, getCurrentUser } from "../lib/supabase/server";

// Header account control. Reads the session only when Supabase is configured,
// so pages stay static until then.
export default async function AccountMenu() {
  if (!isSupabaseConfigured()) return null;
  const user = await getCurrentUser(await createSupabaseServerClient());
  if (!user) return <a className="accountLink" href="/login">Sign in</a>;
  return (
    <form action="/auth/signout" className="accountMenu" method="post">
      <span title={user.email || ""}>{user.email}</span>
      <button className="linkButton" type="submit">Sign out</button>
    </form>
  );
}
