import { NextResponse } from "next/server";
import { safeNextPath } from "../../../lib/supabase/config";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

// Landing page for Supabase email links (sign-up confirmation, magic links).
export async function GET(request) {
  const url = new URL(request.url);
  const next = safeNextPath(url.searchParams.get("next"));
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const code = url.searchParams.get("code");
    const tokenHash = url.searchParams.get("token_hash");
    const type = url.searchParams.get("type");
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : tokenHash && type
        ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
        : { error: new Error("missing token") };
    if (!error) return NextResponse.redirect(new URL(next, url.origin));
    // Shows in the Vercel function logs.
    console.error("auth/confirm failed:", error.code || error.name, error.message);
  }
  return NextResponse.redirect(new URL("/login?error=link", url.origin));
}
