import type { Category } from "./categories";

export type PatternMode = "decal" | "allover";

export type ShoeTemplateName = "sneaker" | "high_top" | "boot" | "loafer" | "sandal";

export type CachedShoeColors = {
  upper: [number, number, number];
  sole: [number, number, number];
  pair: boolean;
  template: ShoeTemplateName;
};

export type CachedGarmentSpec = {
  minY: number;
  maxY: number;
  armX?: number;
  armMinY?: number;
  maxX?: number;
  offset: number;
};

export type GarmentCacheEntry = {
  cutoutImageData: ImageData;
  dominantColor: [number, number, number];
  patternMode: PatternMode;
  shoeColors: CachedShoeColors | null;
  resolvedSpec: CachedGarmentSpec | null;
};

type SerializedGarmentCacheRecord = {
  key: string;
  version: string;
  width: number;
  height: number;
  data: Uint8ClampedArray;
  dominantColor: [number, number, number];
  patternMode: PatternMode;
  shoeColors: CachedShoeColors | null;
  resolvedSpec: CachedGarmentSpec | null;
  updatedAt: number;
};

const CACHE_VERSION = "v2";
const DB_VERSION = 2;
const DB_NAME = "fit-check-garment-cache";
const STORE_NAME = "cutouts";
const MAX_L1_ENTRIES = 64;

const l1Cache = new Map<string, GarmentCacheEntry>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

/**
 * Deterministic fast FNV-1a 64-bit hex hash of an image source string + category.
 */
export function hashGarmentSource(source: string, category: Category): string {
  const input = `${CACHE_VERSION}:${category}:${source}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function setL1(key: string, entry: GarmentCacheEntry): void {
  if (l1Cache.has(key)) l1Cache.delete(key);
  l1Cache.set(key, entry);
  if (l1Cache.size > MAX_L1_ENTRIES) {
    const oldestKey = l1Cache.keys().next().value;
    if (oldestKey !== undefined) l1Cache.delete(oldestKey);
  }
}

export function getCachedGarmentSync(key: string): GarmentCacheEntry | null {
  const hit = l1Cache.get(key);
  if (!hit) return null;
  // Refresh LRU order.
  l1Cache.delete(key);
  l1Cache.set(key, hit);
  return hit;
}

export async function getCachedGarment(key: string): Promise<GarmentCacheEntry | null> {
  const l1Hit = getCachedGarmentSync(key);
  if (l1Hit) return l1Hit;

  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as SerializedGarmentCacheRecord | undefined;
        if (!rec || rec.version !== CACHE_VERSION || !rec.data || !rec.width || !rec.height) {
          resolve(null);
          return;
        }
        try {
          const copy = new Uint8ClampedArray(rec.data);
          const cutoutImageData = new ImageData(copy, rec.width, rec.height);
          const entry: GarmentCacheEntry = {
            cutoutImageData,
            dominantColor: rec.dominantColor,
            patternMode: rec.patternMode,
            shoeColors: rec.shoeColors,
            resolvedSpec: rec.resolvedSpec,
          };
          setL1(key, entry);
          resolve(entry);
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedGarment(key: string, entry: GarmentCacheEntry): Promise<void> {
  setL1(key, entry);

  const db = await openCacheDb();
  if (!db) return;

  const record: SerializedGarmentCacheRecord = {
    key,
    version: CACHE_VERSION,
    width: entry.cutoutImageData.width,
    height: entry.cutoutImageData.height,
    data: new Uint8ClampedArray(entry.cutoutImageData.data),
    dominantColor: entry.dominantColor,
    patternMode: entry.patternMode,
    shoeColors: entry.shoeColors,
    resolvedSpec: entry.resolvedSpec,
    updatedAt: Date.now(),
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
