import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../lib/errors";

type Props = { itemCount: number; onAdd: () => void };

export default function NavBar({ itemCount, onAdd }: Props) {
  const { session } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("darkMode");
      if (stored !== null) return stored === "true";
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
    return false;
  });
  const menuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const metadataName = session?.user.user_metadata?.name;
  const name = (typeof metadataName === "string" && metadataName.trim())
    || session?.user.email?.split("@")[0]
    || "Your account";
  const initials = name.slice(0, 1).toUpperCase();
  const activeStudio = location.pathname === "/fits" && !location.search.includes("saved");
  const activeSaved = location.pathname === "/fits" && location.search.includes("saved");
  const activeStats = location.pathname === "/stats";

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", closeOnOutsideClick);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsideClick);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", darkMode ? "dark" : "light");
    localStorage.setItem("darkMode", darkMode ? "true" : "false");
  }, [darkMode]);

  // Initialize theme on mount
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", darkMode ? "dark" : "light");
  }, []);

  async function signOut() {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        setSignOutError(error.message);
        return;
      }
      navigate("/login");
    } catch (error) {
      setSignOutError(errorMessage(error));
    }
  }

  function toggleDarkMode() {
    setDarkMode((prev) => !prev);
  }

  return (
    <header className="topbar">
      <nav className="nav-inner" aria-label="Main navigation">
        <Link className="brand" to="/wardrobe">Fit Check<span className="brand-period">.</span></Link>
        <div className="nav-links">
          <Link className={`nav-link ${location.pathname === "/wardrobe" ? "active" : ""}`} to="/wardrobe">
            Wardrobe <span className="count-badge">{itemCount}</span>
          </Link>
          <Link className={`nav-link ${activeStats ? "active" : ""}`} to="/stats">Stats</Link>
          <Link className={`nav-link ${activeStudio ? "active" : ""}`} to="/fits">Styling Studio</Link>
          <Link className={`nav-link ${activeSaved ? "active" : ""}`} to="/fits?saved=1">Saved Fits</Link>
        </div>
        <div className="nav-actions">
          <button className="btn btn-add" onClick={onAdd}><span aria-hidden="true">＋</span> Add Item</button>
          <div className="profile-menu-wrap" ref={menuRef}>
            <button
              className="profile-pill"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-label={`Account menu for ${name}`}
            >
              <span className="avatar">{initials}</span>
              <span className="profile-name">{name}</span>
              <span className="chevron" aria-hidden="true">⌄</span>
            </button>
{menuOpen && (
                <div className="profile-dropdown" role="menu">
                  <Link role="menuitem" to="/profile" onClick={() => setMenuOpen(false)}>Your profile</Link>
                  <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '6px 0' }} />
                  <button role="menuitem" onClick={toggleDarkMode} style={{ display: 'flex', alignItems: 'center', gap: '10px', width: '100%', padding: '10px', border: 0, borderRadius: '4px', background: 'transparent', textAlign: 'left', fontSize: '12px', cursor: 'pointer' }}>
                    {darkMode ? "Light mode" : "Dark mode"}
                  </button>
                  <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '6px 0' }} />
                  <Link role="menuitem" to="/about" onClick={() => setMenuOpen(false)}>About</Link>
                  <Link role="menuitem" to="/privacy" onClick={() => setMenuOpen(false)}>Privacy Policy</Link>
                  <Link role="menuitem" to="/terms" onClick={() => setMenuOpen(false)}>Terms of Service</Link>
                  {signOutError && <p className="form-message error" role="alert">{signOutError}</p>}
                  <button role="menuitem" onClick={() => void signOut()}>Log out</button>
                </div>
              )}
          </div>
        </div>
      </nav>
    </header>
  );
}
