import { useMemo, useState } from "react";
import OutfitPicker from "../components/OutfitPicker";
import { groupByCategory, useItems } from "../hooks/useItems";
import type { Selection } from "../lib/fits";

export default function TryOn() {
  const { items, error } = useItems();
  const byCategory = useMemo(() => groupByCategory(items), [items]);
  const [selection, setSelection] = useState<Selection>({});

  return (
    <section>
      <h1 className="mb-4 text-2xl font-bold">Try on</h1>
      {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
      <div className="panel">
        <OutfitPicker byCategory={byCategory} selection={selection} onChange={setSelection} />
      </div>
    </section>
  );
}
