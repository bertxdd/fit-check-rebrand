import { useMemo } from "react";
import { CATEGORIES, type Category } from "../lib/categories";
import { imageUrl } from "../lib/supabase";
import type { Selection } from "../lib/fits";

const categoryPositions: Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }> = {
  hat: { top: 2, left: 35, width: 30, height: 15, rotate: -5 },
  sweater: { top: 12, left: 25, width: 50, height: 45 },
  hoodie: { top: 12, left: 25, width: 50, height: 45 },
  jacket: { top: 10, left: 22, width: 56, height: 50 },
  tshirt: { top: 14, left: 25, width: 50, height: 40 },
  dress: { top: 10, left: 22, width: 56, height: 70 },
  coat: { top: 8, left: 20, width: 60, height: 58 },
  vest: { top: 14, left: 27, width: 46, height: 38 },
  scarf: { top: 6, left: 15, width: 70, height: 10, rotate: 3 },
  gloves: { top: 35, left: 5, width: 24, height: 24 },
  belt: { top: 52, left: 30, width: 40, height: 5 },
  short: { top: 55, left: 28, width: 44, height: 28 },
  pants: { top: 52, left: 28, width: 44, height: 52 },
  skirt: { top: 54, left: 28, width: 44, height: 32 },
  socks: { top: 80, left: 35, width: 30, height: 18 },
  shoes: { top: 82, left: 22, width: 56, height: 16 },
  bag: { top: 5, left: 62, width: 24, height: 28 },
  accessories: { top: 4, left: 65, width: 20, height: 20 },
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