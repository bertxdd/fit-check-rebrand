import { useMemo } from "react";
import { CATEGORIES, type Category } from "../lib/categories";
import { imageUrl } from "../lib/supabase";
import type { Selection } from "../lib/fits";

const categoryPositions: Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }> = {
  hat: { top: 5, left: 40, width: 20, height: 10, rotate: -5 },
  sweater: { top: 18, left: 30, width: 40, height: 35 },
  hoodie: { top: 18, left: 30, width: 40, height: 35 },
  jacket: { top: 18, left: 28, width: 44, height: 38 },
  tshirt: { top: 18, left: 30, width: 40, height: 30 },
  short: { top: 55, left: 35, width: 30, height: 22 },
  pants: { top: 55, left: 35, width: 28, height: 40 },
  skirt: { top: 55, left: 35, width: 30, height: 25 },
  dress: { top: 18, left: 28, width: 44, height: 55 },
  socks: { top: 78, left: 42, width: 16, height: 18 },
  shoes: { top: 80, left: 30, width: 40, height: 12 },
  coat: { top: 15, left: 25, width: 50, height: 45 },
  vest: { top: 20, left: 32, width: 36, height: 28 },
  scarf: { top: 12, left: 20, width: 60, height: 8, rotate: 3 },
  gloves: { top: 45, left: 10, width: 18, height: 18 },
  belt: { top: 52, left: 35, width: 30, height: 4 },
  bag: { top: 10, left: 65, width: 18, height: 22 },
  accessories: { top: 8, left: 70, width: 15, height: 15 },
};

export default function FlatLay({ selection }: { selection: Selection }) {
  const entries = useMemo(() =>
    CATEGORIES
      .filter((category): category is Category => !!selection[category])
      .map((category) => ({ category, item: selection[category]!, pos: categoryPositions[category] }))
  , [selection]);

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

  return (
    <div className="flatlay-stage" aria-label="Flat lay preview of your outfit">
      <div className="flatlay-surface">
        <div className="flatlay-grid" aria-hidden="true" />
        {entries.map(({ category, item, pos }) => (
          <div
            key={category}
            className="flatlay-piece"
            style={{
              top: `${pos.top}%`,
              left: `${pos.left}%`,
              width: `${pos.width}%`,
              height: `${pos.height}%`,
              transform: pos.rotate ? `rotate(${pos.rotate}deg)` : undefined,
            }}
          >
            <img
              src={imageUrl(item.image_path)}
              alt={item.label}
              className="flatlay-image"
              loading="lazy"
            />
            <span className="flatlay-label">{category}</span>
          </div>
        ))}
      </div>
      <div className="flatlay-hint">DRAG TO REPOSITION · SCROLL TO ZOOM</div>
    </div>
  );
}