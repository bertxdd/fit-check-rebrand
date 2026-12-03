import { useMemo, useState, useEffect } from "react";
import { useItems } from "../hooks/useItems";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { imageUrl } from "../lib/supabase";
import { getAllPalettes, savePalette } from "../lib/items";
import { findMatchingItems, extractPalette, type ColorPalette, type PaletteColor } from "../lib/perceptualHash";

export default function WardrobeStats() {
  const { items, loading } = useItems();
  const [palettes, setPalettes] = useState<Map<string, ColorPalette>>(new Map());
  const [analyzing, setAnalyzing] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [matches, setMatches] = useState<{ id: string; matchScore: number; matchingColors: PaletteColor[] }[]>([]);

  useEffect(() => {
    getAllPalettes().then(setPalettes);
  }, []);

  const stats = useMemo(() => {
    const byCategory = CATEGORIES.reduce((acc, cat) => ({ ...acc, [cat]: 0 }), {} as Record<Category, number>);
    const colorCounts: Record<string, number> = {};

    items.forEach((item) => {
      byCategory[item.category]++;
      const palette = palettes.get(item.id);
      if (palette) {
        palette.colors.forEach(c => {
          colorCounts[c.name] = (colorCounts[c.name] || 0) + c.percentage;
        });
      }
    });

    return { byCategory, total: items.length, colorCounts };
  }, [items, palettes]);

  const categoryGaps = useMemo(() =>
    CATEGORIES.filter((cat) => stats.byCategory[cat] === 0).map((cat) => LABELS[cat]),
  [stats.byCategory]);

  const mostWornColors = useMemo(() => {
    const sorted = Object.entries(stats.colorCounts).sort((a, b) => b[1] - a[1]);
    return sorted.slice(0, 8);
  }, [stats.colorCounts]);

  const handleAnalyzeColors = async () => {
    setAnalyzing(true);
    try {
      for (const item of items) {
        if (!palettes.has(item.id)) {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.src = imageUrl(item.image_path);
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = reject;
            setTimeout(reject, 5000);
          });
          const canvas = document.createElement("canvas");
          const maxDim = 150;
          const scale = Math.min(maxDim / img.width, maxDim / img.height);
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          
          const file = await fetch(imageUrl(item.image_path)).then(r => r.blob()).then(b => new File([b], "item.png"));
          const palette = await extractPalette(file);
          savePalette(item.id, palette);
          setPalettes(prev => new Map(prev).set(item.id, palette));
        }
      }
      setMatches([]);
      setSelectedItemId(null);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleItemSelect = (itemId: string) => {
    setSelectedItemId(itemId);
    const targetPalette = palettes.get(itemId);
    if (targetPalette) {
      const itemsWithPalettes = items
        .filter(i => palettes.has(i.id))
        .map(i => ({ id: i.id, palette: palettes.get(i.id)! }));
      const found = findMatchingItems(itemsWithPalettes, targetPalette, 4);
      setMatches(found);
    } else {
      setMatches([]);
    }
  };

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
            <div className="section-header">
              <h2 className="section-title">Color Palettes</h2>
              <button className="btn-secondary analyze-colors" onClick={handleAnalyzeColors} disabled={analyzing}>
                {analyzing ? "Analyzing…" : "Extract Palettes"}
              </button>
            </div>
            <p className="section-desc">Click a piece to see matching items based on color harmony.</p>
            
            {items.length > 0 ? (
              <div className="palettes-grid">
                {items.map((item) => {
                  const palette = palettes.get(item.id);
                  return (
                    <article key={item.id} className={`palette-card ${selectedItemId === item.id ? "selected" : ""}`} onClick={() => handleItemSelect(item.id)}>
                      <div className="palette-preview">
                        <img src={imageUrl(item.image_path)} alt={item.label} loading="lazy" />
                      </div>
                      <div className="palette-info">
                        <h3 className="palette-title">{item.label}</h3>
                        <span className="palette-category">{LABELS[item.category]}</span>
                        {palette && (
                          <div className="palette-colors">
                            {palette.colors.map((c) => (
                              <span key={c.hex} className="palette-swatch" style={{ background: c.hex }} title={`${c.name} (${c.percentage}%)`} />
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="no-colors">Add items to your wardrobe to see color palettes.</p>
            )}
          </div>

          {selectedItemId && matches.length > 0 && (
            <div className="stats-section">
              <h2 className="section-title">Suggested Matches</h2>
              <p className="section-desc">Items that harmonize with the selected piece's color palette.</p>
              <div className="matches-grid">
                {matches.map((match) => {
                  const item = items.find(i => i.id === match.id);
                  const matchPalette = palettes.get(match.id);
                  return (
                    <article key={match.id} className="match-card">
                      <div className="match-preview">
                        <img src={imageUrl(item!.image_path)} alt={item!.label} loading="lazy" />
                      </div>
                      <div className="match-info">
                        <h3 className="match-title">{item!.label}</h3>
                        <span className="match-category">{LABELS[item!.category]}</span>
                        <div className="match-score">Match: {Math.round(match.matchScore)}%</div>
                        {matchPalette && (
                          <div className="match-colors">
                            {match.matchingColors.slice(0, 3).map((c) => (
                              <span key={c.hex} className="match-swatch" style={{ background: c.hex }} title={c.name} />
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {selectedItemId && matches.length === 0 && palettes.has(selectedItemId) && (
            <div className="stats-section">
              <h2 className="section-title">Suggested Matches</h2>
              <p className="no-matches">No strong color matches found. Try adding more pieces!</p>
            </div>
          )}

          <div className="stats-section">
            <h2 className="section-title">Wardrobe Color Distribution</h2>
            {mostWornColors.length > 0 ? (
              <div className="colors-grid">
                {mostWornColors.map(([color, count]) => (
                  <div key={color} className="color-pill">
                    <span className="color-swatch" style={{ background: color.toLowerCase() }} />
                    <span>{color}: {Math.round(count)}%</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="no-colors">Click "Extract Palettes" to analyze colors in your wardrobe.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}