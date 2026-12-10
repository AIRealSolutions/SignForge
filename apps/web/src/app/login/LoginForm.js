"use client";

import { useActionState, useState } from "react";
import { signIn, signUp } from "./actions";

export default function LoginForm({ next }) {
  const [mode, setMode] = useState("signin");
  const [signInState, signInAction, signingIn] = useActionState(signIn, null);
  const [signUpState, signUpAction, signingUp] = useActionState(signUp, null);
  const state = mode === "signin" ? signInState : signUpState;
  const pending = signingIn || signingUp;

  return (
    <>
    <h1 className="pageTitle">{mode === "signin" ? "Sign in" : "Create account"}</h1>
    {mode === "signup" && <p className="formNote">Accounts are for sign shop owners and staff. Clients send their projects without one.</p>}
    <form action={mode === "signin" ? signInAction : signUpAction} className="stackedForm">
      <input name="next" type="hidden" value={next} />
      <label>Email<input autoComplete="email" name="email" required type="email" /></label>
      <label>Password<input autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={8} name="password" required type="password" /></label>
      {state?.error && <p className="formError" role="alert">{state.error}</p>}
      {state?.message && <p className="formSuccess" role="status">{state.message}</p>}
      <button className="button primary" disabled={pending} type="submit">
        {pending ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
      </button>
      <button className="linkButton" onClick={() => setMode(mode === "signin" ? "signup" : "signin")} type="button">
        {mode === "signin" ? "Setting up your sign shop on SignForge? Create an account" : "Already have an account? Sign in"}
      </button>
    </form>
    </>
  );
}
