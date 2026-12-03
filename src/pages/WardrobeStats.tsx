import { useMemo } from "react";
import { useItems } from "../hooks/useItems";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import type { Item } from "../lib/types";

const COLOR_BUCKETS: Record<string, { label: string; range: [number, number, number, number] }> = {
  "White": { label: "White", range: [200, 255, 200, 255] },
  "Black": { label: "Black", range: [0, 50, 0, 50] },
  "Gray": { label: "Gray", range: [50, 200, 50, 200] },
  "Red": { label: "Red", range: [150, 255, 0, 100] },
  "Pink": { label: "Pink", range: [200, 255, 150, 255] },
  "Orange": { label: "Orange", range: [200, 255, 100, 200] },
  "Yellow": { label: "Yellow", range: [200, 255, 200, 255] },
  "Green": { label: "Green", range: [0, 150, 100, 255] },
  "Blue": { label: "Blue", range: [0, 100, 150, 255] },
  "Purple": { label: "Purple", range: [100, 200, 0, 150] },
  "Brown": { label: "Brown", range: [100, 200, 50, 150] },
  "Beige": { label: "Beige", range: [180, 240, 150, 220] },
  "Navy": { label: "Navy", range: [0, 50, 0, 100] },
};

function getDominantColor(data: Uint8ClampedArray): string {
  const counts: Record<string, number> = {};
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const a = data[i + 3];
    if (a < 128) continue;
    let matched = "Other";
    for (const [name, bucket] of Object.entries(COLOR_BUCKETS)) {
      const [rmin, rmax, gmin, gmax] = bucket.range;
      if (r >= rmin && r <= rmax && g >= gmin && g <= gmax) {
        matched = name;
        break;
      }
    }
    counts[matched] = (counts[matched] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "Unknown";
}

async function analyzeItemColor(item: Item): Promise<string> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = imageUrl(item.image_path);
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = reject;
      setTimeout(reject, 5000);
    });
    const canvas = document.createElement("canvas");
    canvas.width = 50;
    canvas.height = 50;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, 50, 50);
    const imageData = ctx.getImageData(0, 0, 50, 50);
    return getDominantColor(imageData.data);
  } catch {
    return "Unknown";
  }
}

export default function WardrobeStats() {
  const { items, loading, reload } = useItems();

  const stats = useMemo(() => {
    const byCategory = CATEGORIES.reduce((acc, cat) => ({ ...acc, [cat]: 0 }), {} as Record<Category, number>);
    const colorCounts: Record<string, number> = {};

    items.forEach((item) => {
      byCategory[item.category]++;
    });

    return { byCategory, total: items.length, colorCounts };
  }, [items]);

  const categoryGaps = useMemo(() =>
    CATEGORIES.filter((cat) => stats.byCategory[cat] === 0).map((cat) => LABELS[cat]),
  [stats.byCategory]);

  const mostWornColors = useMemo(() => {
    const sorted = Object.entries(stats.colorCounts).sort((a, b) => b[1] - a[1]);
    return sorted.slice(0, 5);
  }, [stats.colorCounts]);

  return (
    <section className="stats-page">
      <div className="stats-heading">
        <p className="eyebrow">YOUR WARDROBE ANALYTICS</p>
        <h1 className="serif-title">Wardrobe Stats</h1>
        <p className="page-subtitle">Insights into your collection.</p>
      </div>

      {loading ? (
        <div className="loading-state">Analyzing your wardrobe…</div>
      ) : (
        <>
          <div className="stats-grid">
            <article className="stat-card">
              <p className="stat-value">{stats.total}</p>
              <p className="stat-label">Total Pieces</p>
            </article>
            <article className="stat-card">
              <p className="stat-value">{Object.keys(stats.byCategory).filter(c => stats.byCategory[c as Category] > 0).length}</p>
              <p className="stat-label">Categories Used</p>
            </article>
            <article className="stat-card">
              <p className="stat-value">{categoryGaps.length}</p>
              <p className="stat-label">Missing Categories</p>
            </article>
          </div>

          <div className="stats-section">
            <h2 className="section-title">Category Breakdown</h2>
            <div className="category-breakdown">
              {CATEGORIES.map((cat) => {
                const count = stats.byCategory[cat];
                const percentage = stats.total ? Math.round((count / stats.total) * 100) : 0;
                return (
                  <div key={cat} className="category-row">
                    <span className="category-name">{LABELS[cat]}</span>
                    <div className="category-bar-wrap">
                      <div className="category-bar" style={{ width: `${percentage}%` }} />
                      <span className="category-count">{count} ({percentage}%)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {categoryGaps.length > 0 && (
            <div className="stats-section">
              <h2 className="section-title">Missing Categories</h2>
              <p className="section-desc">You don't have any pieces in these categories yet.</p>
              <div className="gaps-grid">
                {categoryGaps.map((label) => (
                  <div key={label} className="gap-pill">{label}</div>
                ))}
              </div>
            </div>
          )}

          <div className="stats-section">
            <h2 className="section-title">Most Worn Colors</h2>
            <p className="section-desc">Based on automatic color analysis of your uploaded images.</p>
            <button className="btn-secondary analyze-colors" onClick={async () => {
              const colors: Record<string, number> = {};
              for (const item of items) {
                const color = await analyzeItemColor(item);
                colors[color] = (colors[color] || 0) + 1;
              }
              alert("Color analysis complete! Refresh to see results.");
              reload();
            }}>
              Analyze Colors
            </button>
            {mostWornColors.length > 0 ? (
              <div className="colors-grid">
                {mostWornColors.map(([color, count]) => (
                  <div key={color} className="color-pill">
                    <span className="color-swatch" style={{ background: color.toLowerCase() }} />
                    <span>{color}: {count}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="no-colors">Click "Analyze Colors" to detect dominant colors in your wardrobe.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}