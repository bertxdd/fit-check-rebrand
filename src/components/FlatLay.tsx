import { useMemo } from "react";
import { CATEGORIES, type Category } from "../lib/categories";
import { imageUrl } from "../lib/supabase";
import type { Selection } from "../lib/fits";

const categoryPositions: Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }> = {
  hat: { top: 3, left: 38, width: 24, height: 12, rotate: -5 },
  sweater: { top: 15, left: 28, width: 44, height: 38 },
  hoodie: { top: 15, left: 28, width: 44, height: 38 },
  jacket: { top: 14, left: 26, width: 48, height: 42 },
  tshirt: { top: 16, left: 28, width: 44, height: 33 },
  short: { top: 48, left: 33, width: 34, height: 24 },
  pants: { top: 46, left: 33, width: 32, height: 44 },
  skirt: { top: 48, left: 33, width: 34, height: 27 },
  dress: { top: 14, left: 26, width: 48, height: 62 },
  socks: { top: 70, left: 40, width: 20, height: 16 },
  shoes: { top: 72, left: 28, width: 44, height: 14 },
  coat: { top: 12, left: 23, width: 54, height: 50 },
  vest: { top: 17, left: 30, width: 40, height: 31 },
  scarf: { top: 10, left: 18, width: 64, height: 9, rotate: 3 },
  gloves: { top: 40, left: 8, width: 20, height: 20 },
  belt: { top: 45, left: 33, width: 34, height: 4 },
  bag: { top: 8, left: 65, width: 20, height: 24 },
  accessories: { top: 6, left: 68, width: 17, height: 17 },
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