import { useCallback, useEffect, useState } from "react";
import { CATEGORIES, type Category } from "../lib/categories";
import { ITEMS_UPDATED_EVENT } from "../lib/events";
import { listItems } from "../lib/items";
import { errorMessage } from "../lib/errors";
import type { Item } from "../lib/types";

export function groupByCategory(items: Item[]) {
  const g = Object.fromEntries(CATEGORIES.map((c) => [c, [] as Item[]])) as Record<Category, Item[]>;
  items.forEach((i) => g[i.category].push(i));
  return g;
}

export function useItems() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      setItems(await listItems());
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    window.addEventListener(ITEMS_UPDATED_EVENT, reload);
    return () => window.removeEventListener(ITEMS_UPDATED_EVENT, reload);
  }, [reload]);

  return { items, loading, error, reload };
}
