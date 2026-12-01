import { useCallback, useEffect, useMemo, useState } from "react";
import OutfitPicker from "../components/OutfitPicker";
import { groupByCategory, useItems } from "../hooks/useItems";
import { deleteFit, listFits, mixAndMatch, saveFit, type Selection } from "../lib/fits";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import { errorMessage } from "../lib/errors";
import type { Category } from "../lib/categories";
import type { Item } from "../lib/types";

type FitRow = {
  id: string;
  name: string;
  fit_items: { category: Category; items: Pick<Item, "id" | "label" | "image_path"> }[];
};

export default function Fits() {
  const { items, error } = useItems();
  const byCategory = useMemo(() => groupByCategory(items), [items]);
  const [selection, setSelection] = useState<Selection>({});
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [fits, setFits] = useState<FitRow[]>([]);

  const fail = (e: unknown) => setMsg({ text: errorMessage(e), error: true });

  const loadFits = useCallback(async () => {
    try {
      setFits((await listFits()) as unknown as FitRow[]);
    } catch (e) {
      setMsg({ text: errorMessage(e), error: true });
    }
  }, []);

  useEffect(() => {
    void loadFits();
  }, [loadFits]);

  function shuffle() {
    try {
      setSelection(mixAndMatch(byCategory));
      if (!name) setName(`Mix & Match ${new Date().toLocaleString()}`);
      setMsg(null);
    } catch (e) {
      fail(e);
    }
  }

  async function save() {
    if (!name.trim() || Object.keys(selection).length === 0) {
      setMsg({ text: "Add a fit name and at least one piece.", error: true });
      return;
    }
    try {
      await saveFit(name.trim(), selection);
      setSelection({});
      setName("");
      setMsg({ text: "Fit saved." });
      await loadFits();
    } catch (e) {
      fail(e);
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this fit?")) return;
    try {
      await deleteFit(id);
      await loadFits();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <section className="grid gap-8">
      <div>
        <h1 className="mb-4 text-2xl font-bold">Build a fit</h1>
        <div className="panel grid gap-4">
          <OutfitPicker byCategory={byCategory} selection={selection} onChange={setSelection} />
          <div className="flex flex-wrap items-center gap-3">
            <input className="field max-w-xs" placeholder="Fit name" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} />
            <button className="btn" onClick={save}>Save fit</button>
            <button className="btn-ghost" onClick={shuffle}>Mix & match</button>
          </div>
          {(error || msg) && <p role="status" className={`text-sm ${error || msg?.error ? "text-danger" : "text-muted"}`}>{error || msg?.text}</p>}
        </div>
      </div>

      <div>
        <h2 className="mb-4 text-xl font-bold">Saved fits</h2>
        {fits.length === 0 && <p className="text-muted">No saved fits yet. Build one above or try Mix & match.</p>}
        <div className="grid gap-4">
          {fits.map((fit) => (
            <article key={fit.id} className="panel">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="font-semibold">{fit.name}</h3>
                <button className="btn-ghost" onClick={() => remove(fit.id)}>Delete</button>
              </div>
              <div className="flex flex-wrap gap-4">
                {fit.fit_items.map((fi) => (
                  <figure key={fi.category} className="w-28 text-center">
                    <img src={imageUrl(fi.items.image_path)} alt={fi.items.label} className="h-24 w-full object-contain" />
                    <figcaption className="mt-1 truncate text-xs text-muted">{LABELS[fi.category]}: {fi.items.label}</figcaption>
                  </figure>
                ))}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
