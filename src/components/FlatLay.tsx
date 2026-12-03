import { useMemo, useState, useCallback, useEffect, useRef } from "react";
import { CATEGORIES, type Category } from "../lib/categories";
import { imageUrl } from "../lib/supabase";
import type { Selection } from "../lib/fits";

const defaultPositions: Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }> = {
  hat: { top: 2, left: 50, width: 40, height: 30, rotate: -5 },
  sweater: { top: 2, left: 50, width: 40, height: 30 },
  hoodie: { top: 2, left: 50, width: 40, height: 30 },
  jacket: { top: 2, left: 50, width: 40, height: 30 },
  tshirt: { top: 2, left: 50, width: 40, height: 30 },
  dress: { top: 2, left: 50, width: 40, height: 30 },
  coat: { top: 2, left: 50, width: 40, height: 30 },
  vest: { top: 2, left: 50, width: 40, height: 30 },
  scarf: { top: 2, left: 50, width: 40, height: 30, rotate: 3 },
  gloves: { top: 2, left: 50, width: 40, height: 30 },
  belt: { top: 2, left: 50, width: 40, height: 30 },
  short: { top: 34.5, left: 50, width: 40, height: 30 },
  pants: { top: 34.5, left: 50, width: 40, height: 30 },
  skirt: { top: 34.5, left: 50, width: 40, height: 30 },
  socks: { top: 67, left: 50, width: 40, height: 30 },
  shoes: { top: 67, left: 50, width: 40, height: 30 },
  bag: { top: 2, left: 82, width: 40, height: 30 },
  accessories: { top: 2, left: 82, width: 40, height: 30 },
};

const STORAGE_KEY = "fitcheck-flatlay-positions-v4";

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

function FlatLayImage({ src, alt }: { src: string; alt: string }) {
  const [normalizedImage, setNormalizedImage] = useState<{ source: string; url: string } | null>(null);
  const objectUrls = useRef(new Map<string, string>());

  useEffect(() => {
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      if (cancelled) return;
      try {
        const scanScale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
        const scanCanvas = document.createElement("canvas");
        scanCanvas.width = Math.max(1, Math.round(image.naturalWidth * scanScale));
        scanCanvas.height = Math.max(1, Math.round(image.naturalHeight * scanScale));
        const scanContext = scanCanvas.getContext("2d");
        if (!scanContext) return;
        scanContext.drawImage(image, 0, 0, scanCanvas.width, scanCanvas.height);

        const { data } = scanContext.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
        let minX = scanCanvas.width;
        let minY = scanCanvas.height;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < scanCanvas.height; y += 1) {
          for (let x = 0; x < scanCanvas.width; x += 1) {
            if (data[(y * scanCanvas.width + x) * 4 + 3] <= 8) continue;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
          }
        }
        if (maxX < minX || maxY < minY) return;

        const scaleX = image.naturalWidth / scanCanvas.width;
        const scaleY = image.naturalHeight / scanCanvas.height;
        const padding = Math.ceil(Math.max(
          (maxX - minX + 1) * scaleX,
          (maxY - minY + 1) * scaleY,
        ) * 0.02);
        const x = Math.max(0, Math.floor(minX * scaleX) - padding);
        const y = Math.max(0, Math.floor(minY * scaleY) - padding);
        const right = Math.min(image.naturalWidth, Math.ceil((maxX + 1) * scaleX) + padding);
        const bottom = Math.min(image.naturalHeight, Math.ceil((maxY + 1) * scaleY) + padding);
        const cropWidth = right - x;
        const cropHeight = bottom - y;
        if (cropWidth === image.naturalWidth && cropHeight === image.naturalHeight) return;

        const cropCanvas = document.createElement("canvas");
        cropCanvas.width = cropWidth;
        cropCanvas.height = cropHeight;
        const cropContext = cropCanvas.getContext("2d");
        if (!cropContext) return;
        cropContext.drawImage(image, x, y, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
        cropCanvas.toBlob((blob) => {
          if (cancelled) return;
          if (!blob) {
            console.warn("Could not create a cropped flat-lay image.");
            return;
          }
          const previousUrl = objectUrls.current.get(src);
          if (previousUrl) URL.revokeObjectURL(previousUrl);
          const url = URL.createObjectURL(blob);
          objectUrls.current.set(src, url);
          setNormalizedImage({ source: src, url });
        }, "image/png");
      } catch (error) {
        console.warn("Could not trim transparent padding from a flat-lay image.", error);
      }
    };
    image.onerror = () => {
      if (!cancelled) console.warn("Could not load a flat-lay image for size normalization.");
    };
    image.src = src;

    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => () => {
    objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.current.clear();
  }, []);

  const displaySrc = normalizedImage?.source === src ? normalizedImage.url : src;
  return <img src={displaySrc} alt={alt} className="flatlay-image" draggable={false} />;
}

export default function FlatLay({ selection }: { selection: Selection }) {
  const [positions, setPositions] = useState<Record<Category, { top: number; left: number; width: number; height: number; rotate?: number }>>(() => 
    loadPositions() ?? defaultPositions
  );
  const [draggingCategory, setDraggingCategory] = useState<Category | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });

  useEffect(() => {
    savePositions(positions);
  }, [positions]);

  const entries = useMemo(() =>
    CATEGORIES
      .filter((category): category is Category => !!selection[category])
      .map((category) => ({ category, item: selection[category]!, pos: positions[category] ?? defaultPositions[category] }))
  , [selection, positions]);

  const handleDragStart = useCallback((e: React.DragEvent, category: Category) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDragOffset({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
    setDraggingCategory(category);
    e.dataTransfer.effectAllowed = "move";
    (e.currentTarget as HTMLElement).classList.add("dragging");
  }, []);

  const handleDragEnd = useCallback((e: React.DragEvent) => {
    (e.currentTarget as HTMLElement).classList.remove("dragging");
    setDraggingCategory(null);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const handleDrop = useCallback((e: React.DragEvent, category: Category) => {
    e.preventDefault();
    if (!draggingCategory || draggingCategory === category) return;

    const surfaceRect = (e.currentTarget as HTMLElement).closest(".flatlay-surface")?.getBoundingClientRect();
    if (!surfaceRect) return;

    const itemSize = Math.min(surfaceRect.width * 0.4, surfaceRect.height * 0.3);
    const itemWidthPercent = (itemSize / surfaceRect.width) * 100;
    const newLeft = ((e.clientX - surfaceRect.left - dragOffset.x + itemSize / 2) / surfaceRect.width) * 100;
    const newTop = ((e.clientY - surfaceRect.top - dragOffset.y) / surfaceRect.height) * 100;

    setPositions((prev) => ({
      ...prev,
      [draggingCategory]: {
        ...prev[draggingCategory]!,
        left: Math.max(itemWidthPercent / 2, Math.min(100 - itemWidthPercent / 2, newLeft)),
        top: Math.max(0, Math.min(100 - prev[draggingCategory]!.height, newTop)),
      },
    }));
  }, [draggingCategory, dragOffset]);

  const resetPositions = useCallback(() => {
    setPositions(defaultPositions);
  }, []);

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
            draggable
            onDragStart={(e) => handleDragStart(e, category)}
            onDragEnd={handleDragEnd}
            onDragOver={handleDragOver}
            onDrop={(e) => handleDrop(e, category)}
            style={{
              top: `${pos.top}%`,
              left: `${pos.left}%`,
              width: "min(40%, 30cqh)",
              aspectRatio: "1",
              transform: pos.rotate ? `translateX(-50%) rotate(${pos.rotate}deg)` : "translateX(-50%)",
              cursor: "grab",
            }}
          >
            <FlatLayImage src={imageUrl(item.image_path)} alt={item.label} />
            <span className="flatlay-label">{category}</span>
          </div>
        ))}
      </div>
      <div className="flatlay-hint">DRAG TO REPOSITION</div>
      <button className="flatlay-reset" onClick={resetPositions} type="button" aria-label="Reset positions">
        Reset Layout
      </button>
    </div>
  );
}