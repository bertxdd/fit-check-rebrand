import { useMemo, useState, useCallback, useEffect } from "react";
import { CATEGORIES, type Category } from "../lib/categories";
import { imageUrl } from "../lib/supabase";
import type { Selection } from "../lib/fits";

const defaultPositions: Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }> = {
  hat: { top: 2, left: 35, width: 30, height: 15, rotate: -5 },
  sweater: { top: 11, left: 25, width: 50, height: 45 },
  hoodie: { top: 11, left: 25, width: 50, height: 45 },
  jacket: { top: 9, left: 22, width: 56, height: 50 },
  tshirt: { top: 5, left: 25, width: 50, height: 50 },
  dress: { top: 9, left: 22, width: 56, height: 70 },
  coat: { top: 7, left: 20, width: 60, height: 58 },
  vest: { top: 13, left: 27, width: 46, height: 38 },
  scarf: { top: 5, left: 15, width: 70, height: 10, rotate: 3 },
  gloves: { top: 33, left: 5, width: 24, height: 24 },
  belt: { top: 50, left: 30, width: 40, height: 5 },
  short: { top: 53, left: 28, width: 44, height: 28 },
  pants: { top: 50, left: 28, width: 44, height: 52 },
  skirt: { top: 52, left: 28, width: 44, height: 32 },
  socks: { top: 78, left: 35, width: 30, height: 18 },
  shoes: { top: 70, left: 22, width: 56, height: 26 },
  bag: { top: 5, left: 62, width: 24, height: 28 },
  accessories: { top: 4, left: 65, width: 20, height: 20 },
};

const STORAGE_KEY = "fitcheck-flatlay-positions";

function loadPositions(): Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }> | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return JSON.parse(stored);
  } catch {}
  return null;
}

function savePositions(positions: Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
  } catch {}
}

export default function FlatLay({ selection }: { selection: Selection }) {
  console.log("[FlatLay] Rendering with selection:", Object.keys(selection));
  
  const [positions, setPositions] = useState<Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }>>(() => 
    loadPositions() ?? defaultPositions
  );
  const [draggingCategory, setDraggingCategory] = useState<Category | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    savePositions(positions);
  }, [positions]);

  const entries = useMemo(() => {
    try {
      return CATEGORIES
        .filter((category): category is Category => !!selection[category])
        .map((category) => ({ category, item: selection[category]!, pos: positions[category] ?? defaultPositions[category] }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to render flat lay");
      return [];
    }
  }, [selection, positions]);

  if (error) {
    return (
      <div className="flatlay-empty" role="alert">
        <p className="eyebrow" style={{ marginTop: 16 }}>Error</p>
        <p style={{ color: 'var(--muted)', fontSize: 13 }}>{error}</p>
      </div>
    );
  }

  if (!entries.length) {
    return (
      <div className="flatlay-empty" role="status" aria-label="No pieces selected">
        <svg viewBox="0 0 100 100" aria-hidden="true" style={{ width: 80, height: 80, opacity: 0.3 }}>
          <rect x="10" y="25" width="80" height="55" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M25 25 L75 25 L75 80 L25 80 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="8 4" />
          <circle cx="50" cy="52" r="12" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M42 52 L48 58 L58 46" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className="eyebrow" style={{ marginTop: 16 }}>EMPTY CANVAS</p>
        <p style={{ color: 'var(--muted)', fontSize: 13 }}>Add pieces from the rack to see them laid out flat.</p>
      </div>
    );
  }

  const handleDragStart = useCallback((e: React.DragEvent, category: Category) => {
    try {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setDragOffset({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
      setDraggingCategory(category);
      e.dataTransfer.effectAllowed = "move";
      (e.currentTarget as HTMLElement).classList.add("dragging");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drag start failed");
    }
  }, []);

  const handleDragEnd = useCallback((e: React.DragEvent) => {
    try {
      (e.currentTarget as HTMLElement).classList.remove("dragging");
      setDraggingCategory(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drag end failed");
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    try {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drag over failed");
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent, category: Category) => {
    try {
      e.preventDefault();
      if (!draggingCategory || draggingCategory === category) return;

      const surfaceRect = (e.currentTarget as HTMLElement).closest(".flatlay-surface")?.getBoundingClientRect();
      if (!surfaceRect) return;

      const newLeft = ((e.clientX - surfaceRect.left - dragOffset.x) / surfaceRect.width) * 100;
      const newTop = ((e.clientY - surfaceRect.top - dragOffset.y) / surfaceRect.height) * 100;

      setPositions((prev) => ({
        ...prev,
        [draggingCategory]: {
          ...prev[draggingCategory]!,
          left: Math.max(0, Math.min(100 - (prev[draggingCategory]?.width ?? 30), newLeft)),
          top: Math.max(0, Math.min(100 - (prev[draggingCategory]?.height ?? 30), newTop)),
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drop failed");
    }
  }, [draggingCategory, dragOffset]);

  const resetPositions = useCallback(() => {
    setPositions(defaultPositions);
  }, []);

  return (
    <div className="flatlay-stage" aria-label="Flat lay preview of your outfit">
      <div className="flatlay-surface">
        <div className="flatlay-grid" aria-hidden="true" />
        {entries.map(({ category, item, pos }) => (
          <div
            key={category}
            className="flatlay-piece"
            draggable
            onDragStart={(e) => handleDragStart(e, category)}
            onDragEnd={handleDragEnd}
            onDragOver={handleDragOver}
            onDrop={(e) => handleDrop(e, category)}
            style={{
              top: `${pos.top}%`,
              left: `${pos.left}%`,
              width: `${pos.width}%`,
              height: `${pos.height}%`,
              transform: pos.rotate ? `rotate(${pos.rotate}deg)` : undefined,
              cursor: "grab",
            }}
          >
            <img
              src={imageUrl(item.image_path)}
              alt={item.label}
              className="flatlay-image"
              loading="lazy"
              draggable={false}
              onError={(e) => {
                console.error("Failed to load image:", item.image_path);
                (e.target as HTMLImageElement).style.display = "none";
              }}
            />
            <span className="flatlay-label">{category}</span>
          </div>
        ))}
      </div>
      <div className="flatlay-hint">DRAG TO REPOSITION · SCROLL TO ZOOM</div>
      <button className="flatlay-reset" onClick={resetPositions} type="button" aria-label="Reset positions">
        Reset Layout
      </button>
    </div>
  );
}