import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useItems } from "../hooks/useItems";
import { CATEGORIES } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { listFits } from "../lib/fits";
import { supabase } from "../lib/supabase";
import { errorMessage } from "../lib/errors";

export default function Profile() {
  const { session } = useAuth();
  const { items } = useItems();
  const [fitCount, setFitCount] = useState<number | null>(null);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const user = session?.user;
  const metadataName = user?.user_metadata?.name;
  const name = (typeof metadataName === "string" && metadataName.trim())
    || user?.email?.split("@")[0]
    || "Style account";
  const mostUsed = useMemo(() => {
    const counts = CATEGORIES.map((category) => ({
      category,
      count: items.filter((item) => item.category === category).length,
    })).sort((a, b) => b.count - a.count);
    return counts[0]?.count ? LABELS[counts[0].category] : "—";
  }, [items]);

  useEffect(() => {
    listFits()
      .then((fits) => setFitCount(fits.length))
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, []);

  async function signOut() {
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        setError(signOutError.message);
        return;
      }
      navigate("/login");
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  return (
    <section className="profile-page">
      <p className="eyebrow">YOUR ACCOUNT</p>
      <h1 className="serif-title">A little about you.</h1>
      <div className="profile-card">
        <div className="profile-identity">
          <div className="profile-large-avatar">{name.slice(0, 1).toUpperCase()}</div>
          <div><h2>{name}</h2><p>{user?.email}</p></div>
        </div>
        <dl className="profile-details">
          <div><dt>Member since</dt><dd>{user?.created_at ? new Date(user.created_at).toLocaleDateString(undefined, { year: "numeric", month: "long" }) : "—"}</dd></div>
          <div><dt>Wardrobe pieces</dt><dd>{items.length}</dd></div>
          <div><dt>Most collected</dt><dd>{mostUsed}</dd></div>
          <div><dt>Saved fits</dt><dd>{fitCount ?? "…"}</dd></div>
        </dl>
        {error && <p className="form-message error" role="alert">{error}</p>}
        <div className="profile-footer"><p>Your closet, always a work in progress.</p><button className="btn-secondary" onClick={() => void signOut()}>Log out</button></div>
      </div>
    </section>
  );
}
