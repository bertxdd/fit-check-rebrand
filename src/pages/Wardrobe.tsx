import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useItems } from "../hooks/useItems";
import { deleteItem } from "../lib/items";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import { errorMessage } from "../lib/errors";
import { OPEN_ADD_ITEM_EVENT } from "../lib/events";
import { useDragScroll } from "../hooks/useDragScroll";
import type { Category } from "../lib/categories";
import type { Item } from "../lib/types";

const mainFilters = [
  { key: "all", label: "All" },
  { key: "hat", label: "Hats" },
  { key: "tops", label: "Tops" },
  { key: "outerwear", label: "Outerwear" },
  { key: "short", label: "Bottoms" },
  { key: "socks", label: "Socks" },
  { key: "shoes", label: "Shoes" },
] as const;

const extraFilters: { key: FilterKey; label: string }[] = [
  { key: "pants", label: "Pants" },
  { key: "skirt", label: "Skirts" },
  { key: "dress", label: "Dresses" },
  { key: "coat", label: "Coats" },
  { key: "vest", label: "Vests" },
  { key: "scarf", label: "Scarves" },
  { key: "gloves", label: "Gloves" },
  { key: "belt", label: "Belts" },
  { key: "bag", label: "Bags" },
  { key: "accessories", label: "Accessories" },
] as const;

type FilterKey = "all" | "hat" | "tops" | "outerwear" | "short" | "socks" | "shoes" | "pants" | "skirt" | "dress" | "coat" | "vest" | "scarf" | "gloves" | "belt" | "bag" | "accessories";

const categoriesInFilter: Record<FilterKey, Category[]> = {
  all: [],
  hat: ["hat"],
  tops: ["sweater", "hoodie", "tshirt"],
  outerwear: ["jacket", "coat", "vest"],
  short: ["short", "pants", "skirt"],
  socks: ["socks", "gloves"],
  shoes: ["shoes"],
  pants: ["pants"],
  skirt: ["skirt"],
  dress: ["dress"],
  coat: ["coat"],
  vest: ["vest"],
  scarf: ["scarf"],
  gloves: ["gloves"],
  belt: ["belt"],
  bag: ["bag"],
  accessories: ["accessories"],
};

export default function Wardrobe() {
  const { items, loading, error } = useItems();
  const [filter, setFilter] = useState<FilterKey>("all");
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState("");
  const [showExtra, setShowExtra] = useState(false);
  const filterScrollHandlers = useDragScroll<HTMLDivElement>();

  const shown = useMemo(() => items.filter((item) => {
    const matchesCategory = filter === "all" || categoriesInFilter[filter].includes(item.category);
    return matchesCategory && item.label.toLowerCase().includes(search.trim().toLowerCase());
  }), [filter, items, search]);

  async function remove(item: Item) {
    if (!confirm(`Delete "${item.label}"? It is also removed from saved fits.`)) return;
    try {
      await deleteItem(item);
      setMsg("");
    } catch (e) {
      setMsg(errorMessage(e));
    }
  }

  const allFilters = showExtra ? [...mainFilters, ...extraFilters] : mainFilters;

  return (
    <section className="wardrobe-page">
      <div className="wardrobe-heading">
        <div>
          <p className="eyebrow">YOUR EDIT</p>
          <h1 className="serif-title">My Wardrobe</h1>
          <p className="page-subtitle">{items.length} {items.length === 1 ? "piece" : "pieces"} in your collection</p>
        </div>
        <label className="search-field">
          <span aria-hidden="true">⌕</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search your pieces" aria-label="Search wardrobe" />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search">×</button>}
        </label>
      </div>
      <div className="wardrobe-filter-bar">
        <div className="filter-row" role="tablist" aria-label="Filter wardrobe by category" {...filterScrollHandlers}>
          {allFilters.map((item) => (
            <button key={item.key} className={`filter-pill ${filter === item.key ? "selected" : ""}`} onClick={() => setFilter(item.key)} role="tab" aria-selected={filter === item.key}>
              {item.label}{item.key === "all" && <span className="filter-count">{items.length}</span>}
            </button>
          ))}
        </div>
        <button
          className={`filter-pill more-toggle ${showExtra ? "expanded" : ""}`}
          onClick={() => setShowExtra(!showExtra)}
          aria-expanded={showExtra}
          aria-label={showExtra ? "Show fewer categories" : "Show more categories"}
        >
          {showExtra ? "−" : "+"}
        </button>
      </div>
      {(error || msg) && <p role="alert" className="form-message error">{error || msg}</p>}
      {!loading && shown.length === 0 && (
        items.length === 0 ? (
          <div className="empty-rack">
            <div className="rack-illustration" aria-hidden="true"><span /><i /><b /></div>
            <p className="eyebrow">A FRESH START</p>
            <h2 className="serif-title">Your wardrobe is waiting.</h2>
            <p>Add your first piece and start building looks that feel like you.</p>
            <button className="btn" onClick={() => window.dispatchEvent(new Event(OPEN_ADD_ITEM_EVENT))}>＋ Upload Your First Piece</button>
          </div>
        ) : <p className="empty-filter">No pieces match this view. Try another category or search.</p>
      )}
      {loading && <div className="loading-state">Curating your wardrobe…</div>}
      <div className="wardrobe-grid">
        {shown.map((item) => (
          <article key={item.id} className="garment-card">
            <div className="garment-image-wrap">
              <img src={imageUrl(item.image_path)} alt={item.label} className="garment-image" />
              <div className="garment-actions">
                <Link className="card-action" to="/fits" state={{ itemId: item.id }}>Style in Studio <span aria-hidden="true">↗</span></Link>
                <button className="card-delete" onClick={() => void remove(item)} aria-label={`Delete ${item.label}`}>×</button>
              </div>
            </div>
            <div className="garment-meta">
              <h2 title={item.label}>{item.label}</h2>
              <span className="garment-tag">{LABELS[item.category]}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
