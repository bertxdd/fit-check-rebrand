import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import type { Selection } from "../lib/fits";
import type { Item } from "../lib/types";

type Props = {
  byCategory: Record<Category, Item[]>;
  selection: Selection;
  onChange: (s: Selection) => void;
};

export default function OutfitPicker({ byCategory, selection, onChange }: Props) {
  const set = (c: Category, id: string) => {
    const next = { ...selection };
    const item = byCategory[c].find((i) => i.id === id);
    if (item) next[c] = item;
    else delete next[c];
    onChange(next);
  };

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_16rem]">
      <div className="grid content-start gap-3 sm:grid-cols-2">
        {CATEGORIES.map((c) => (
          <label key={c} className="grid gap-1 text-sm font-medium">
            {LABELS[c]}
            <select className="field" value={selection[c]?.id ?? ""} onChange={(e) => set(c, e.target.value)}>
              <option value="">None</option>
              {byCategory[c].map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
          </label>
        ))}
      </div>
      {/* Stacked preview. Tune -space-y-8 to change how much pieces overlap. */}
      <div className="flex min-h-64 flex-col items-center -space-y-8 rounded-lg border border-line bg-white p-4">
        {CATEGORIES.map((c) => {
          const item = selection[c];
          return item && <img key={c} src={imageUrl(item.image_path)} alt={item.label} className="max-h-40 object-contain" />;
        })}
        {Object.keys(selection).length === 0 && <p className="m-auto text-sm text-muted">Pick pieces to preview the fit.</p>}
      </div>
    </div>
  );
}
