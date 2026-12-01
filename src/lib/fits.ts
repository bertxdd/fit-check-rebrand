import { supabase } from "./supabase";
import { CATEGORIES, REQUIRED, OPTIONAL, type Category } from "./categories";
import type { Item } from "./types";

export type Selection = Partial<Record<Category, Item>>;

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

// Same rules as v2: shirt, shorts, shoes required; others ~40% chance to skip.
export function mixAndMatch(byCategory: Record<Category, Item[]>): Selection {
  const fit: Selection = {};
  for (const c of REQUIRED) {
    if (!byCategory[c].length) throw new Error(`Add at least one ${c} before mixing fits.`);
    fit[c] = pick(byCategory[c]);
  }
  for (const c of OPTIONAL) {
    if (byCategory[c].length && Math.random() >= 0.4) fit[c] = pick(byCategory[c]);
  }
  return fit;
}

export async function saveFit(name: string, selection: Selection) {
  const ids = Object.values(selection).map((item) => item!.id);
  const { error } = await supabase.rpc("save_fit", { p_name: name, p_items: ids });
  if (error) throw error;
}

export async function listFits() {
  const { data, error } = await supabase
    .from("fits")
    .select("id, name, created_at, fit_items(category, items(id, label, image_path))")
    .order("created_at", { ascending: false });
  if (error) throw error;

  // keep the pieces in head-to-toe order
  return (data ?? []).map((fit) => ({
    ...fit,
    fit_items: [...fit.fit_items].sort(
      (a, b) => CATEGORIES.indexOf(a.category as Category) - CATEGORIES.indexOf(b.category as Category)
    ),
  }));
}

export async function deleteFit(id: string) {
  const { error } = await supabase.from("fits").delete().eq("id", id);
  if (error) throw error;
}
