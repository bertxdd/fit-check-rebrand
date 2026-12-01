import { useState } from "react";
import { Link } from "react-router-dom";
import { useItems } from "../hooks/useItems";
import { deleteItem } from "../lib/items";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import { errorMessage } from "../lib/errors";
import type { Item } from "../lib/types";

export default function Wardrobe() {
  const { items, loading, error, reload } = useItems();
  const [filter, setFilter] = useState<Category | "all">("all");
  const [msg, setMsg] = useState("");
  const shown = filter === "all" ? items : items.filter((i) => i.category === filter);

  async function remove(item: Item) {
    if (!confirm(`Delete "${item.label}"? It is also removed from saved fits.`)) return;
    try {
      await deleteItem(item);
      await reload();
    } catch (e) {
      setMsg(errorMessage(e));
    }
  }

  return (
    <section>
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Wardrobe</h1>
        <select className="field w-auto" value={filter} onChange={(e) => setFilter(e.target.value as Category | "all")} aria-label="Filter by category">
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{LABELS[c]}</option>)}
        </select>
      </div>
      {(error || msg) && <p role="alert" className="mb-3 text-sm text-danger">{error || msg}</p>}
      {!loading && shown.length === 0 && (
        <p className="text-muted">Nothing here yet. <Link className="text-accent underline" to="/">Add your first piece.</Link></p>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
        {shown.map((item) => (
          <article key={item.id} className="panel grid gap-2 p-3">
            <img src={imageUrl(item.image_path)} alt={item.label} className="h-40 w-full object-contain" />
            <strong className="truncate text-sm">{item.label}</strong>
            <span className="text-xs text-muted">{LABELS[item.category]}</span>
            <button className="btn-ghost" onClick={() => remove(item)}>Delete</button>
          </article>
        ))}
      </div>
    </section>
  );
}
