import { useMemo } from "react";
import { useItems } from "../hooks/useItems";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";

export default function WardrobeStats() {
  const { items, loading } = useItems();

  const stats = useMemo(() => {
    const byCategory = CATEGORIES.reduce((acc, cat) => ({ ...acc, [cat]: 0 }), {} as Record<Category, number>);

    items.forEach((item) => {
      byCategory[item.category]++;
    });

    return { byCategory, total: items.length };
  }, [items]);

  const categoryGaps = useMemo(() =>
    CATEGORIES.filter((cat) => stats.byCategory[cat] === 0).map((cat) => LABELS[cat]),
  [stats.byCategory]);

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
                      <div
                        className="category-bar-track"
                        role="progressbar"
                        aria-label={`${LABELS[cat]} percentage of wardrobe`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percentage}
                      >
                        <div className="category-bar" style={{ width: `${percentage}%` }} />
                      </div>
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
        </>
      )}
    </section>
  );
}