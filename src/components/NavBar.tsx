import { NavLink } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";

const links = [
  ["/", "Add item"], ["/wardrobe", "Wardrobe"], ["/fits", "Fits"], ["/try-on", "Try on"], ["/profile", "Profile"],
] as const;

export default function NavBar() {
  const { session } = useAuth();
  return (
    <header className="border-b border-line bg-white">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-1 px-4 py-3">
        <span className="mr-4 text-lg font-bold">Fit Check</span>
        {links.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === "/"}
            className={({ isActive }) => `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>
            {label}
          </NavLink>
        ))}
        <span className="ml-auto mr-2 text-sm text-muted">{session?.user.user_metadata?.name}</span>
        <button className="btn-ghost" onClick={() => supabase.auth.signOut()}>Log out</button>
      </nav>
    </header>
  );
}
