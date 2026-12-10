"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "../../lib/supabase/config";
import { createSupabaseServerClient } from "../../lib/supabase/server";

function readCredentials(formData) {
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  if (password.length < 8) return { error: "Passwords are at least 8 characters." };
  return { email, password };
}

function friendlyError(error) {
  if (error.name === "AuthRetryableFetchError" || /fetch failed|network/i.test(error.message)) {
    return "Couldn't reach the login service. Check your connection and try again.";
  }
  if (error.message === "Invalid login credentials") return "Email or password is incorrect.";
  if (/email not confirmed/i.test(error.message)) return "Confirm your email first. Check your inbox for the link.";
  if (/already (been )?registered|already exists|already in use/i.test(error.message)) return "There is already an account with this email. Sign in instead.";
  return error.message;
}

export async function signIn(_previous, formData) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Login is not available until Supabase is connected." };
  const credentials = readCredentials(formData);
  if (credentials.error) return credentials;

  const { error } = await supabase.auth.signInWithPassword(credentials);
  if (error) return { error: friendlyError(error) };
  redirect(safeNextPath(String(formData.get("next") || "")));
}

export async function signUp(_previous, formData) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Sign-up is not available until Supabase is connected." };
  const credentials = readCredentials(formData);
  if (credentials.error) return credentials;

  const origin = (await headers()).get("origin") || "";
  const { data, error } = await supabase.auth.signUp({
    ...credentials,
    options: { emailRedirectTo: `${origin}/auth/confirm?next=/customers` },
  });
  if (error) return { error: friendlyError(error) };
  if (data.session) redirect("/customers");
  return { message: "Check your email for a confirmation link, then sign in." };
}
