import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";

export default function Login() {
  const { session } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  if (session) return <Navigate to="/" replace />;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    const name = String(f.get("name") ?? "");
    setBusy(true);
    setMsg("");
    const { error } =
      mode === "login"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password, options: { data: { name } } });
    setBusy(false);
    if (error) setMsg(error.message);
    else if (mode === "register") setMsg("Account created. If email confirmation is on, confirm it, then log in.");
  }

  return (
    <main className="mx-auto mt-20 max-w-sm px-4">
      <h1 className="mb-1 text-3xl font-bold">Fit Check</h1>
      <p className="mb-6 text-muted">Your wardrobe, mixed and matched.</p>
      <form onSubmit={submit} className="panel grid gap-3">
        {mode === "register" && <input className="field" name="name" placeholder="Name" required />}
        <input className="field" name="email" type="email" placeholder="Email" required />
        <input className="field" name="password" type="password" placeholder="Password" minLength={8} required />
        <button className="btn" disabled={busy}>{mode === "login" ? "Log in" : "Create account"}</button>
        {msg && <p role="status" className="text-sm text-muted">{msg}</p>}
      </form>
      <button className="mt-4 text-sm text-accent underline" onClick={() => { setMode(mode === "login" ? "register" : "login"); setMsg(""); }}>
        {mode === "login" ? "New here? Create an account" : "Have an account? Log in"}
      </button>
    </main>
  );
}
