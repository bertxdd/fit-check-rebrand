import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";

function LookbookArt() {
  return (
    <div className="lookbook-art" aria-label="Illustrated edit of wardrobe essentials">
      <div className="lookbook-card art-card-tall">
        <span className="art-index">01 / THE ESSENTIALS</span>
        <svg viewBox="0 0 180 230" role="img" aria-label="Illustration of a tailored shirt">
          <path d="M56 42 79 30h22l23 12 27 31-20 18-14-14v108H63V77L49 91 29 73z" fill="#d5c7b1" />
          <path d="m79 30 11 19 11-19M90 49v135M76 78l-8 9m36-9 8 9" fill="none" stroke="#847763" strokeWidth="2" />
          <path d="m79 30 11 19 11-19-11 12z" fill="#f3eee6" />
        </svg>
        <span className="art-caption">THE EVERYDAY SHIRT</span>
      </div>
      <div className="lookbook-card art-card-square">
        <span className="art-index">02</span>
        <svg viewBox="0 0 150 140" role="img" aria-label="Illustration of a folded knit">
          <path d="M40 32 61 22h28l21 10 24 24-17 18-12-10v50H43V64L31 74 14 56z" fill="#aeb6a7" />
          <path d="M61 22 75 40l14-18M75 40v75m-24-54 8 3m32-3-8 3" fill="none" stroke="#596053" strokeWidth="2" />
        </svg>
        <span className="art-caption">SOFT STRUCTURE</span>
      </div>
      <div className="lookbook-card art-card-small">
        <span className="art-index">03</span>
        <svg viewBox="0 0 150 110" role="img" aria-label="Illustration of a leather shoe">
          <path d="M28 66c19-2 26-9 31-31l18 6c8 17 20 24 41 29 11 3 18 11 18 20H24c-7-7-4-18 4-24Z" fill="#8a6c58" />
          <path d="M29 79h102M65 48l19 13m-11-17 19 13" fill="none" stroke="#e4d7c8" strokeWidth="3" />
        </svg>
        <span className="art-caption">WORN IN, WELL LOVED</span>
      </div>
      <span className="art-sticker">DRESS<br />LIKE<br />YOURSELF</span>
    </div>
  );
}

export default function Login() {
  const { session } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  if (session) return <Navigate to="/wardrobe" replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    const name = String(form.get("name") ?? "");
    setBusy(true);
    setMsg("");
    const { error } = mode === "login"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { data: { name } } });
    setBusy(false);
    if (error) setMsg(error.message);
    else if (mode === "register") setMsg("Account created. Check your email to confirm, then log in.");
  }

  return (
    <main className="login-shell">
      <section className="login-editorial">
        <Link className="brand login-brand" to="/login">Fit Check<span className="brand-period">.</span></Link>
        <LookbookArt />
        <div className="login-editorial-copy">
          <p className="eyebrow">A MORE CONSIDERED CLOSET</p>
          <h1>Your wardrobe,<br />digitized and styled.</h1>
          <p>Make more of what you already own.</p>
        </div>
        <span className="login-edition">THE PERSONAL LOOKBOOK · EST. 2025</span>
      </section>
      <section className="login-form-side">
        <div className="login-form-wrap">
          <p className="eyebrow">{mode === "login" ? "WELCOME BACK" : "YOUR NEXT CHAPTER"}</p>
          <h2 className="serif-title">{mode === "login" ? "Come on in." : "Make it yours."}</h2>
          <p className="login-intro">{mode === "login" ? "Step back into your wardrobe." : "Create your account and start your digital closet."}</p>
          <form onSubmit={submit} className="login-form">
            {mode === "register" && <label className="form-label">Name<input className="field" name="name" autoComplete="name" placeholder="Your name" required /></label>}
            <label className="form-label">Email address<input className="field" name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
            <label className="form-label">Password<input className="field" name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder="At least 8 characters" minLength={8} required /></label>
            <button className="btn login-submit" disabled={busy}>{busy ? "One moment…" : mode === "login" ? "Log in" : "Create an account"}<span aria-hidden="true">→</span></button>
            {msg && <p role="status" className={`form-message ${msg.includes("created") ? "" : "error"}`}>{msg}</p>}
          </form>
          <p className="auth-toggle">
            {mode === "login" ? "New to Fit Check?" : "Already have an account?"}
            <button onClick={() => { setMode(mode === "login" ? "register" : "login"); setMsg(""); }}>
              {mode === "login" ? "Create an account" : "Log in"}
            </button>
          </p>
        </div>
        <p className="auth-footnote">A wardrobe with a little more intention.</p>
      </section>
    </main>
  );
}
