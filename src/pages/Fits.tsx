import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { groupByCategory, useItems } from "../hooks/useItems";
import { deleteFit, listFits, mixAndMatch, saveFit, type Selection } from "../lib/fits";
import { EXTRA_CATEGORIES, MAIN_CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import { errorMessage } from "../lib/errors";
import type { Item } from "../lib/types";
import { useDragScroll } from "../hooks/useDragScroll";
import MannequinStage from "../components/MannequinStage";
import FlatLay from "../components/FlatLay";

type FitRow = {
  id: string;
  name: string;
  fit_items: { category: Category; items: Pick<Item, "id" | "label" | "image_path"> }[];
};

const stackOrder: Category[] = ["hat", "jacket", "sweater", "hoodie", "tshirt", "short", "socks", "shoes"];

export default function Fits() {
  const { items, error: itemError } = useItems();
  const byCategory = useMemo(() => groupByCategory(items), [items]);
  const [selection, setSelection] = useState<Selection>({});
  const [locked, setLocked] = useState<Set<Category>>(new Set());
  const [rackCategory, setRackCategory] = useState<Category>("tshirt");
  const [rackShowExtra, setRackShowExtra] = useState(false);
  const rackScrollHandlers = useDragScroll<HTMLDivElement>();
  const [bodyTypeValue, setBodyTypeValue] = useState(50);
  const [bodySizeValue, setBodySizeValue] = useState(100);
  const [bodyPanelOpen, setBodyPanelOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"mannequin" | "flatlay">("mannequin");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [fits, setFits] = useState<FitRow[]>([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const savedView = searchParams.get("saved") === "1";
  const rackCategories = rackShowExtra
    ? [...MAIN_CATEGORIES, ...EXTRA_CATEGORIES]
    : [...MAIN_CATEGORIES, ...(EXTRA_CATEGORIES.includes(rackCategory) ? [rackCategory] : [])];

  const loadFits = useCallback(async () => {
    try {
      setFits((await listFits()) as unknown as FitRow[]);
    } catch (error) {
      setMsg({ text: errorMessage(error), error: true });
    }
  }, []);

  useEffect(() => {
    void loadFits();
  }, [loadFits]);

  useEffect(() => {
    const itemId = (location.state as { itemId?: string } | null)?.itemId;
    if (!itemId || !items.length) return;
    const item = items.find((entry) => entry.id === itemId);
    if (item) setSelection((current) => ({ ...current, [item.category]: item }));
    navigate(location.pathname, { replace: true, state: null });
  }, [items, location.pathname, location.state, navigate]);

  function setView(saved: boolean) {
    setSearchParams(saved ? { saved: "1" } : {});
  }

  function cycle(category: Category, direction: -1 | 1) {
    const options = byCategory[category];
    if (!options.length) return;
    const currentIndex = options.findIndex((item) => item.id === selection[category]?.id);
    const nextIndex = currentIndex < 0
      ? (direction === 1 ? 0 : options.length - 1)
      : (currentIndex + direction + options.length) % options.length;
    setSelection((current) => ({ ...current, [category]: options[nextIndex] }));
  }

  function chooseItem(item: Item) {
    setSelection((current) => ({ ...current, [item.category]: item }));
  }

  function removeFromSelection(category: Category) {
    setSelection((current) => {
      const next = { ...current };
      delete next[category];
      return next;
    });
    setLocked((current) => {
      const next = new Set(current);
      next.delete(category);
      return next;
    });
  }

  function shuffle() {
    try {
      const mixed = mixAndMatch(byCategory);
      setSelection((current) => {
        const next: Selection = { ...mixed };
        locked.forEach((category) => {
          if (current[category]) next[category] = current[category];
        });
        return next;
      });
      if (!name) setName("A new look");
      setMsg(null);
    } catch (error) {
      setMsg({ text: errorMessage(error), error: true });
    }
  }

  function clear() {
    setSelection({});
    setLocked(new Set());
    setName("");
    setMsg(null);
  }

  function resetBodyProportions() {
    setBodyTypeValue(50);
    setBodySizeValue(100);
  }

  async function save() {
    if (!name.trim() || Object.keys(selection).length === 0) {
      setMsg({ text: "Name your look and add at least one piece.", error: true });
      return;
    }
    try {
      await saveFit(name.trim(), selection);
      setMsg({ text: "Look saved to your collection." });
      await loadFits();
    } catch (error) {
      setMsg({ text: errorMessage(error), error: true });
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this saved look?")) return;
    try {
      await deleteFit(id);
      await loadFits();
    } catch (error) {
      setMsg({ text: errorMessage(error), error: true });
    }
  }

  function loadIntoStudio(fit: FitRow) {
    const next: Selection = {};
    fit.fit_items.forEach(({ category, items: item }) => {
      next[category] = { ...item, category, created_at: "" };
    });
    setSelection(next);
    setLocked(new Set());
    setName(fit.name);
    setMsg({ text: "Look loaded into the studio." });
    setView(false);
  }

  return (
    <section className="studio-page">
      <div className="studio-heading">
        <div>
          <p className="eyebrow">A LITTLE CREATIVE DIRECTION</p>
          <h1 className="serif-title">{savedView ? "Saved Fits" : "Styling Studio"}</h1>
          <p className="page-subtitle">{savedView ? "Looks you've put together, all in one place." : "Make a look from the pieces you already own."}</p>
        </div>
      </div>

      {!savedView ? (
        <div className="studio-layout">
          <section className="canvas-card">
            <div className="canvas-topline">
              <div><p className="eyebrow">THE MANNEQUIN STUDIO</p><h2>Your look</h2></div>
              <div className="canvas-stage-actions">
                <span className="piece-count">{Object.keys(selection).length} pieces</span>
                <div className="view-mode-toggle" role="group" aria-label="View mode">
                  <button className={viewMode === "mannequin" ? "active" : ""} onClick={() => setViewMode("mannequin")} aria-pressed={viewMode === "mannequin"}>Mannequin</button>
                  <button className={viewMode === "flatlay" ? "active" : ""} onClick={() => setViewMode("flatlay")} aria-pressed={viewMode === "flatlay"}>Flat Lay</button>
                </div>
              </div>
            </div>
            {viewMode === "mannequin" ? (
              <MannequinStage
                selection={selection}
                bodyType="female"
                bodyTypeValue={bodyTypeValue}
                bodySizeValue={bodySizeValue}
                bodyPanelOpen={bodyPanelOpen}
                onBodyPanelToggle={() => setBodyPanelOpen((open) => !open)}
                onBodyTypeChange={setBodyTypeValue}
                onBodySizeChange={setBodySizeValue}
                onBodyReset={resetBodyProportions}
              />
            ) : (
              <FlatLay selection={selection} />
            )}
            <div className="slot-list">
              {stackOrder.map((category) => {
                const item = selection[category];
                if (!item) return null;
                const options = byCategory[category];
                return (
                  <div key={category} className="slot-row">
                    <img src={imageUrl(item.image_path)} alt="" />
                    <div className="slot-name"><strong>{LABELS[category]}</strong><span>{item.label}</span></div>
                    <div className="slot-controls">
                      <button aria-label={`Previous ${LABELS[category]}`} onClick={() => cycle(category, -1)} disabled={options.length < 2}>‹</button>
                      <button aria-label={`Next ${LABELS[category]}`} onClick={() => cycle(category, 1)} disabled={options.length < 2}>›</button>
                      <button className={locked.has(category) ? "locked" : ""} aria-label={`${locked.has(category) ? "Unlock" : "Lock"} ${LABELS[category]}`} onClick={() => setLocked((current) => {
                        const next = new Set(current);
                        if (next.has(category)) next.delete(category);
                        else next.add(category);
                        return next;
                      })}>
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <rect x="3" y="7" width="10" height="8" rx="1" />
                          <path d={locked.has(category) ? "M5 7V5a3 3 0 0 1 5.8-1" : "M5 7V5a3 3 0 0 1 6 0v2"} />
                        </svg>
                      </button>
                      <button aria-label={`Remove ${LABELS[category]}`} onClick={() => removeFromSelection(category)}>×</button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="studio-controls">
              <div className="studio-control-buttons">
                <button className="btn" onClick={shuffle}>↻ Mix &amp; Match</button>
                <button className="btn-secondary" onClick={clear}>Clear</button>
              </div>
              <div className="save-fit-row">
                <input className="field" placeholder="Name this look" value={name} onChange={(event) => setName(event.target.value)} maxLength={150} aria-label="Outfit name" />
                <button className="btn" onClick={() => void save()}>Save Fit</button>
              </div>
            </div>
            {(itemError || msg) && <p role="status" className={`form-message ${(itemError || msg?.error) ? "error" : ""}`}>{itemError || msg?.text}</p>}
          </section>

          <aside className="rack-panel">
            <div className="rack-heading">
              <p className="eyebrow">YOUR COLLECTION</p>
              <h2>The garment rack</h2>
              <p>Tap a piece to add it to your look.</p>
            </div>
            <div className="rack-tab-bar">
              <div className="rack-tabs" role="tablist" aria-label="Garment categories" {...rackScrollHandlers}>
                {rackCategories.map((category) => (
                  <button key={category} role="tab" aria-selected={rackCategory === category} className={rackCategory === category ? "selected" : ""} onClick={() => setRackCategory(category)}>{LABELS[category]}</button>
                ))}
              </div>
              <button
                className={`filter-pill more-toggle ${rackShowExtra ? "expanded" : ""}`}
                onClick={() => setRackShowExtra(!rackShowExtra)}
                aria-expanded={rackShowExtra}
                aria-label={rackShowExtra ? "Show fewer garment categories" : "Show more garment categories"}
              >
                {rackShowExtra ? "−" : "+"}
              </button>
            </div>
            {byCategory[rackCategory].length ? (
              <div className="rack-grid">
                {byCategory[rackCategory].map((item) => (
                  <button key={item.id} className={`rack-item ${selection[rackCategory]?.id === item.id ? "selected" : ""}`} onClick={() => chooseItem(item)}>
                    <span className="rack-item-image"><img src={imageUrl(item.image_path)} alt="" /></span>
                    <span className="rack-item-name">{item.label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="rack-empty"><span>Nothing in this section yet.</span><small>Add a piece to see it here.</small></div>
            )}
          </aside>
        </div>
      ) : (
        <div className="saved-fits-grid">
          {fits.map((fit) => (
            <article key={fit.id} className="saved-fit-card">
              <div className="saved-fit-preview">
                <div className="saved-fit-stack">
                  {[...fit.fit_items]
                    .sort((a, b) => stackOrder.indexOf(a.category) - stackOrder.indexOf(b.category))
                    .map(({ category, items: item }) => (
                      <figure key={category} className="saved-fit-piece">
                        <img src={imageUrl(item.image_path)} alt={item.label} />
                        <figcaption>{LABELS[category]}</figcaption>
                      </figure>
                  ))}
                </div>
              </div>
              <div className="saved-fit-info">
                <div><h2>{fit.name}</h2><p>{fit.fit_items.length} {fit.fit_items.length === 1 ? "piece" : "pieces"}</p></div>
                <button className="icon-button" aria-label={`Delete ${fit.name}`} onClick={() => void remove(fit.id)}>×</button>
              </div>
              <button className="btn-secondary load-fit" onClick={() => loadIntoStudio(fit)}>Load into Studio <span>↗</span></button>
            </article>
          ))}
          {fits.length === 0 && <div className="empty-rack saved-empty"><div className="rack-illustration" aria-hidden="true"><span /><i /><b /></div><h2 className="serif-title">Your saved fits start here.</h2><p>Save a finished look from the Styling Studio to find it again.</p><button className="btn" onClick={() => setView(false)}>Go to Styling Studio</button></div>}
        </div>
      )}
    </section>
  );
}