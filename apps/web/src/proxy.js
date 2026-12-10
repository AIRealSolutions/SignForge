import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { authLandingRedirect, getSupabaseConfig } from "./lib/supabase/config";

// Refreshes the Supabase session cookie on each page request so server
// components see a valid login. Pages decide for themselves whether a login is
// required. Does nothing until Supabase is configured.
export async function proxy(request) {
  const config = getSupabaseConfig();
  if (!config) return NextResponse.next();

  const landing = authLandingRedirect(request.nextUrl);
  if (landing) return NextResponse.redirect(new URL(landing, request.url));

  // Tells the layout that this is a shop's own home page (/?shop=<slug>), so
  // the staff menu is left off. Never trusted from the browser.
  const forwarded = () => {
    const headers = new Headers(request.headers);
    headers.delete("x-shop-page");
    if (request.nextUrl.pathname === "/" && request.nextUrl.searchParams.get("shop")) headers.set("x-shop-page", "1");
    return headers;
  };
  let response = NextResponse.next({ request: { headers: forwarded() } });
  const supabase = createServerClient(config.url, config.key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: { headers: forwarded() } });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  await supabase.auth.getClaims();
  return response;
}

export const config = {
  // Skip static files, fonts and images.
  matcher: ["/((?!_next/static|_next/image|fonts/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?)$).*)"],
};
