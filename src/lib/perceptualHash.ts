export function averageHash(imageData: ImageData, size = 8): string {
  const { data, width, height } = imageData;
  const gray: number[] = [];
  const scaleX = width / size;
  const scaleY = height / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcX = Math.floor(x * scaleX);
      const srcY = Math.floor(y * scaleY);
      const idx = (srcY * width + srcX) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a < 128) {
        gray.push(255);
      } else {
        gray.push(Math.round(0.299 * r + 0.587 * g + 0.114 * b));
      }
    }
  }

  const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
  let hash = "";
  for (const v of gray) {
    hash += v >= mean ? "1" : "0";
  }
  return hash;
}

export function differenceHash(imageData: ImageData, size = 8): string {
  const { data, width, height } = imageData;
  const gray: number[] = [];
  const scaleX = width / (size + 1);
  const scaleY = height / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x <= size; x++) {
      const srcX = Math.floor(x * scaleX);
      const srcY = Math.floor(y * scaleY);
      const idx = (srcY * width + srcX) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a < 128) {
        gray.push(255);
      } else {
        gray.push(Math.round(0.299 * r + 0.587 * g + 0.114 * b));
      }
    }
  }

  let hash = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = gray[y * (size + 1) + x];
      const right = gray[y * (size + 1) + x + 1];
      hash += left > right ? "1" : "0";
    }
  }
  return hash;
}

export function hammingDistance(hash1: string, hash2: string): number {
  if (hash1.length !== hash2.length) return Infinity;
  let dist = 0;
  for (let i = 0; i < hash1.length; i++) {
    if (hash1[i] !== hash2[i]) dist++;
  }
  return dist;
}

export function hashToHex(hash: string): string {
  let hex = "";
  for (let i = 0; i < hash.length; i += 4) {
    const chunk = hash.slice(i, i + 4);
    hex += parseInt(chunk, 2).toString(16);
  }
  return hex;
}

export function hexToHash(hex: string): string {
  let hash = "";
  for (const char of hex) {
    const bits = parseInt(char, 16).toString(2).padStart(4, "0");
    hash += bits;
  }
  return hash;
}

export const DUPLICATE_THRESHOLD = 10;

export async function computeImageHash(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, 32, 32);
      const imageData = ctx.getImageData(0, 0, 32, 32);
      const hash = differenceHash(imageData, 8);
      resolve(hashToHex(hash));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

export async function checkForDuplicates(
  newFile: File,
  existingHashes: Map<string, string>
): Promise<{ isDuplicate: boolean; similarItemId?: string; distance?: number }> {
  const newHash = await computeImageHash(newFile);
  let minDistance = Infinity;
  let similarItemId: string | undefined;

  for (const [itemId, hash] of existingHashes) {
    const distance = hammingDistance(newHash, hash);
    if (distance < minDistance) {
      minDistance = distance;
      similarItemId = itemId;
    }
  }

  return {
    isDuplicate: minDistance <= DUPLICATE_THRESHOLD,
    similarItemId,
    distance: minDistance === Infinity ? undefined : minDistance,
  };
}

export interface ColorPalette {
  colors: PaletteColor[];
  dominant: string;
}

export interface PaletteColor {
  hex: string;
  rgb: { r: number; g: number; b: number };
  hsl: { h: number; s: number; l: number };
  percentage: number;
  name: string;
}

const COLOR_NAMES: Record<string, { h: number; s: number; l: number }[]> = {
  "White": [{ h: 0, s: 0, l: 95 }],
  "Black": [{ h: 0, s: 0, l: 5 }],
  "Gray": [{ h: 0, s: 0, l: 50 }],
  "Red": [{ h: 0, s: 80, l: 50 }],
  "Pink": [{ h: 340, s: 60, l: 75 }],
  "Orange": [{ h: 30, s: 80, l: 55 }],
  "Yellow": [{ h: 55, s: 80, l: 60 }],
  "Green": [{ h: 120, s: 60, l: 45 }],
  "Teal": [{ h: 180, s: 60, l: 45 }],
  "Blue": [{ h: 220, s: 70, l: 50 }],
  "Purple": [{ h: 270, s: 60, l: 50 }],
  "Brown": [{ h: 25, s: 50, l: 35 }],
  "Beige": [{ h: 40, s: 30, l: 80 }],
  "Navy": [{ h: 220, s: 50, l: 20 }],
  "Maroon": [{ h: 0, s: 60, l: 30 }],
  "Olive": [{ h: 60, s: 40, l: 35 }],
  "Coral": [{ h: 15, s: 70, l: 60 }],
  "Lavender": [{ h: 260, s: 50, l: 75 }],
  "Mint": [{ h: 150, s: 50, l: 70 }],
  "Mustard": [{ h: 45, s: 70, l: 55 }],
};

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h: number, s: number, l: number): string {
  h /= 360; s /= 100; l /= 100;
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  let r, g, b;
  if (s === 0) { r = g = b = l; }
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1/3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1/3);
  }
  const toHex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function colorDistance(hsl1: { h: number; s: number; l: number }, hsl2: { h: number; s: number; l: number }): number {
  const dh = Math.min(Math.abs(hsl1.h - hsl2.h), 360 - Math.abs(hsl1.h - hsl2.h));
  const ds = Math.abs(hsl1.s - hsl2.s);
  const dl = Math.abs(hsl1.l - hsl2.l);
  return Math.sqrt(dh * dh + ds * ds + dl * dl);
}

function getColorName(hsl: { h: number; s: number; l: number }): string {
  let bestName = "Unknown";
  let bestDist = Infinity;
  for (const [name, variants] of Object.entries(COLOR_NAMES)) {
    for (const variant of variants) {
      const dist = colorDistance(hsl, variant);
      if (dist < bestDist) {
        bestDist = dist;
        bestName = name;
      }
    }
  }
  return bestName;
}

function quantizeColors(data: Uint8ClampedArray): Map<string, number> {
  const colorMap = new Map<string, number>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 128) continue;
    const hsl = rgbToHsl(r, g, b);
    const key = `${Math.round(hsl.h / 10) * 10},${Math.round(hsl.s / 10) * 10},${Math.round(hsl.l / 10) * 10}`;
    colorMap.set(key, (colorMap.get(key) || 0) + 1);
  }
  return colorMap;
}

export async function extractPalette(file: File, maxColors = 6): Promise<ColorPalette> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const maxDim = 150;
      const scale = Math.min(maxDim / img.width, maxDim / img.height);
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      
      const colorMap = quantizeColors(imageData.data);
      const total = Array.from(colorMap.values()).reduce((a, b) => a + b, 0);
      
      const sorted = Array.from(colorMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, maxColors)
        .map(([key, count]) => {
          const [h, s, l] = key.split(",").map(Number);
          const hex = hslToHex(h, s, l);
          return {
            hex,
            rgb: { r: Math.round(h / 360 * 255), g: Math.round(s / 100 * 255), b: Math.round(l / 100 * 255) },
            hsl: { h, s, l },
            percentage: Math.round((count / total) * 10000) / 100,
            name: getColorName({ h, s, l }),
          };
        });
      
      const dominant = sorted[0]?.hex || "#000000";
      
      resolve({ colors: sorted, dominant });
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

export function getHarmoniousColors(baseHsl: { h: number; s: number; l: number }): { h: number; s: number; l: number }[] {
  const harmonies = [
    { h: (baseHsl.h + 180) % 360, s: baseHsl.s, l: baseHsl.l }, // Complementary
    { h: (baseHsl.h + 30) % 360, s: baseHsl.s, l: baseHsl.l }, // Analogous
    { h: (baseHsl.h - 30 + 360) % 360, s: baseHsl.s, l: baseHsl.l }, // Analogous
    { h: (baseHsl.h + 60) % 360, s: baseHsl.s, l: baseHsl.l }, // Triadic
    { h: (baseHsl.h - 60 + 360) % 360, s: baseHsl.s, l: baseHsl.l }, // Triadic
    { h: baseHsl.h, s: Math.max(10, baseHsl.s - 30), l: Math.min(90, baseHsl.l + 20) }, // Lighter
    { h: baseHsl.h, s: Math.min(90, baseHsl.s + 20), l: Math.max(10, baseHsl.l - 20) }, // Darker
  ];
  return harmonies;
}

export function findMatchingItems(
  allItems: { id: string; palette: ColorPalette }[],
  targetPalette: ColorPalette,
  limit = 4
): { id: string; matchScore: number; matchingColors: PaletteColor[] }[] {
  const targetColors = targetPalette.colors;
  const harmonious = targetColors.flatMap(c => getHarmoniousColors(c.hsl));
  
  return allItems
    .map(item => {
      let bestScore = 0;
      const matchingColors: PaletteColor[] = [];
      
      for (const itemColor of item.palette.colors) {
        for (const targetColor of targetColors) {
          const dist = colorDistance(itemColor.hsl, targetColor.hsl);
          const score = Math.max(0, 100 - dist);
          if (score > 30) {
            bestScore += score;
            matchingColors.push(itemColor);
          }
        }
        for (const harm of harmonious) {
          const dist = colorDistance(itemColor.hsl, harm);
          const score = Math.max(0, 80 - dist);
          if (score > 25) {
            bestScore += score * 0.7;
            matchingColors.push(itemColor);
          }
        }
      }
      
      return { id: item.id, matchScore: bestScore, matchingColors: [...new Set(matchingColors)] };
    })
    .filter(m => m.matchScore > 10)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, limit);
}