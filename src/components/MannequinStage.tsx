import { useEffect, useRef, useState } from "react";
import type {
  Box3,
  Group,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { Category } from "../lib/categories";
import type { Selection } from "../lib/fits";
import { imageUrl } from "../lib/supabase";
import BodyCustomizationPanel from "./BodyCustomizationPanel";

type ThreeModule = typeof import("three");

type StageInstance = {
  THREE: ThreeModule;
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  controls: OrbitControls;
  mannequin: Group;
  mannequinBase: Group;
  modelBounds: Box3;
  bodyMeshes: import("three").Mesh[];
  outfit: Group;
  outfitTextures: Texture[];
  outfitItems: { category: Category; texture: Texture; layer: number }[];
  environment: Texture;
  cameraGoal: Vector3 | null;
  bodyScaleStart: Vector3;
  bodyScaleGoal: Vector3 | null;
  bodyScaleStartedAt: number;
  popStartedAt: number;
  animationFrame: number;
  bodyTypeValue: number;
  bodySizeValue: number;
  baseMannequinScale: number;
};

type MannequinType = "female" | "male";

type BodySource = { meshes: import("three").Mesh[]; mannequin: Group };

type GarmentSpec = {
  minY: number; // fraction of body height where the garment starts
  maxY: number; // fraction where it ends
  armX?: number; // |x| / width beyond which a triangle counts as arm
  armMinY?: number; // lowest point of the sleeve
  maxX?: number; // ignore anything wider than this, keeps hands out of lower garments
  offset: number; // thickness as a fraction of height
};

// What we measured from the product photo.
type GarmentAnalysis = {
  color: import("three").Color; // main color of the item
  accent: import("three").Color | null; // clearly different second color (e.g. a white sole), if any
  height: number; // silhouette height in analysis pixels (0 = could not measure)
  width: number; // widest part of the silhouette
  hemWidth: number; // typical width near the bottom edge
};

const categoryOrder: Category[] = ["hat", "tshirt", "sweater", "hoodie", "jacket", "short", "socks", "shoes"];
const normalizedModelHeight = 1.75;

// Baseline shapes. The photo adjusts these (see resolveSpec), so they are only the starting point.
const garmentSpecs: Record<string, GarmentSpec> = {
  hat: { minY: 0.925, maxY: 1.0, offset: 0.012 },
  tshirt: { minY: 0.5, maxY: 0.83, armX: 0.19, armMinY: 0.69, offset: 0.006 },
  sweater: { minY: 0.46, maxY: 0.83, armX: 0.19, armMinY: 0.5, offset: 0.009 },
  hoodie: { minY: 0.44, maxY: 0.83, armX: 0.19, armMinY: 0.5, offset: 0.012 },
  jacket: { minY: 0.42, maxY: 0.83, armX: 0.19, armMinY: 0.5, offset: 0.015 },
  short: { minY: 0.36, maxY: 0.54, maxX: 0.27, offset: 0.007 },
  pants: { minY: 0.05, maxY: 0.54, maxX: 0.27, offset: 0.007 },
  socks: { minY: 0.03, maxY: 0.14, maxX: 0.27, offset: 0.005 },
  shoes: { minY: 0.0, maxY: 0.055, maxX: 0.27, offset: 0.012 },
};

// Calibration numbers for reading the photo. Tune these if lengths look off.
const BOTTOM_FULL_LENGTH_RATIO = 2.0; // photo height / photo width of a full-length pair of pants
const TOP_REFERENCE_RATIO: Record<string, number> = {
  tshirt: 1.35, // photo height / hem width of a normal-length top
  sweater: 1.4,
  hoodie: 1.45,
  jacket: 1.45,
};
const TOP_LOWEST_HEM = 0.49; // fraction of body height; roughly where the legs split
const SLEEVELESS_SPAN = 1.12; // widest / hem width below this means no sleeves
const SHORT_SLEEVE_SPAN = 1.3; // ...this is a short sleeve
const LONG_SLEEVE_SPAN = 2.4; // ...and this is a full sleeve

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function bodyScale(THREE: ThreeModule, bodyType: MannequinType) {
  return bodyType === "female"
    ? new THREE.Vector3(0.93, 1, 0.97)
    : new THREE.Vector3(1, 1, 1);
}

function computeBodyScale(THREE: ThreeModule, bodyType: MannequinType, bodyTypeValue: number, bodySizeValue: number) {
  const base = bodyScale(THREE, bodyType);
  const typeFactor = THREE.MathUtils.lerp(0.85, 1.15, bodyTypeValue / 100);
  const sizeFactor = bodySizeValue / 100;
  return new THREE.Vector3(base.x * typeFactor * sizeFactor, base.y * sizeFactor, base.z * typeFactor * sizeFactor);
}

function applyMannequinMaterial(THREE: ThreeModule, root: Group) {
  const material = new THREE.MeshPhysicalMaterial({
    color: "#D6D0C6",
    roughness: 0.3,
    metalness: 0.02,
    clearcoat: 0.2,
    clearcoatRoughness: 0.25,
  });
  const oldMaterials = new Set<import("three").Material>();
  root.traverse((child) => {
    const mesh = child as import("three").Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((oldMaterial) => oldMaterials.add(oldMaterial));
    mesh.material = material;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  oldMaterials.forEach((oldMaterial) => {
    Object.values(oldMaterial).forEach((value) => {
      if (value && typeof value === "object" && "isTexture" in value) (value as Texture).dispose();
    });
    oldMaterial.dispose();
  });
}

function addContactShadow(THREE: ThreeModule, parent: Group, bounds: Box3) {
  const size = bounds.getSize(new THREE.Vector3());
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const context = shadowCanvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 62);
    gradient.addColorStop(0, "rgba(44, 37, 28, 0.24)");
    gradient.addColorStop(0.55, "rgba(44, 37, 28, 0.11)");
    gradient.addColorStop(1, "rgba(44, 37, 28, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(size.x * 1.35, 0.8), Math.max(size.z * 2.2, 0.65)),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, bounds.min.y + 0.004, 0);
  parent.add(shadow);
}

function normalizeMannequin(THREE: ThreeModule, source: Group, bodyType: MannequinType) {
  source.updateMatrixWorld(true);
  const sourceBounds = new THREE.Box3().setFromObject(source);
  const sourceSize = sourceBounds.getSize(new THREE.Vector3());
  if (!Number.isFinite(sourceSize.y) || sourceSize.y <= 0) {
    throw new Error("The mannequin model has no measurable height.");
  }

  const center = sourceBounds.getCenter(new THREE.Vector3());
  const centered = new THREE.Group();
  centered.position.set(-center.x, -sourceBounds.min.y, -center.z);
  centered.add(source);

  const normalized = new THREE.Group();
  normalized.scale.setScalar(normalizedModelHeight / sourceSize.y);
  normalized.add(centered);
  normalized.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(normalized);

  const mannequin = new THREE.Group();
  mannequin.scale.copy(bodyScale(THREE, bodyType));
  mannequin.add(normalized);
  addContactShadow(THREE, mannequin, bounds);
  return { mannequin, bounds };
}

// Reads the product photo: separates the item from the background, then measures its
// average color and silhouette (length, width, width near the hem). Cached per texture.
function analyzeGarment(THREE: ThreeModule, texture: Texture, category: Category): GarmentAnalysis {
  if (texture.userData.analysis) return texture.userData.analysis as GarmentAnalysis;
  const result: GarmentAnalysis = { color: new THREE.Color("#cccccc"), accent: null, height: 0, width: 0, hemWidth: 0 };
  // Shoes have white soles that are close to a white photo background, so use a tighter cutoff.
  const bgCutoff = category === "shoes" || category === "socks" ? 16 : 38;
  try {
    const image = texture.image as CanvasImageSource & { width: number; height: number };
    const scale = 96 / Math.max(image.width, image.height);
    const w = Math.max(8, Math.round(image.width * scale));
    const h = Math.max(8, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(image, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;

      // Background = average of the opaque corner pixels.
      const corners = [0, w - 1, (h - 1) * w, (h - 1) * w + w - 1];
      let br = 0, bg = 0, bb = 0, bn = 0;
      corners.forEach((p) => {
        if (data[p * 4 + 3] < 40) return;
        br += data[p * 4]; bg += data[p * 4 + 1]; bb += data[p * 4 + 2]; bn++;
      });
      const hasBg = bn > 0;
      if (hasBg) { br /= bn; bg /= bn; bb /= bn; }

      let r = 0, g = 0, b = 0, count = 0;
      const rowMin = new Array<number>(h).fill(w);
      const rowMax = new Array<number>(h).fill(-1);
      const rowCount = new Array<number>(h).fill(0);
      const pixels: number[] = []; // r,g,b of every item pixel

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (data[i + 3] < 40) continue;
          if (hasBg && Math.hypot(data[i] - br, data[i + 1] - bg, data[i + 2] - bb) < bgCutoff) continue;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
          pixels.push(data[i], data[i + 1], data[i + 2]);
          rowCount[y]++;
          if (x < rowMin[y]) rowMin[y] = x;
          if (x > rowMax[y]) rowMax[y] = x;
        }
      }

      if (count) {
        result.color.setRGB(r / count / 255, g / count / 255, b / count / 255, THREE.SRGBColorSpace);

        // Split the item's pixels into two color groups (2-means). A black shoe with a white sole
        // should come out black, not the gray you get by averaging.
        const lum = (k: number) => 0.299 * pixels[k] + 0.587 * pixels[k + 1] + 0.114 * pixels[k + 2];
        let darkest = 0, lightest = 0;
        for (let k = 0; k < pixels.length; k += 3) {
          if (lum(k) < lum(darkest)) darkest = k;
          if (lum(k) > lum(lightest)) lightest = k;
        }
        const centers = [
          [pixels[darkest], pixels[darkest + 1], pixels[darkest + 2]],
          [pixels[lightest], pixels[lightest + 1], pixels[lightest + 2]],
        ];
        const sums = [[0, 0, 0], [0, 0, 0]];
        const counts = [0, 0];
        for (let pass = 0; pass < 6; pass++) {
          sums[0].fill(0); sums[1].fill(0); counts[0] = 0; counts[1] = 0;
          for (let k = 0; k < pixels.length; k += 3) {
            const d0 = Math.hypot(pixels[k] - centers[0][0], pixels[k + 1] - centers[0][1], pixels[k + 2] - centers[0][2]);
            const d1 = Math.hypot(pixels[k] - centers[1][0], pixels[k + 1] - centers[1][1], pixels[k + 2] - centers[1][2]);
            const c = d0 <= d1 ? 0 : 1;
            sums[c][0] += pixels[k]; sums[c][1] += pixels[k + 1]; sums[c][2] += pixels[k + 2]; counts[c]++;
          }
          for (let c = 0; c < 2; c++) {
            if (counts[c]) centers[c] = [sums[c][0] / counts[c], sums[c][1] / counts[c], sums[c][2] / counts[c]];
          }
        }
        const total = counts[0] + counts[1];
        const bigger = counts[0] >= counts[1] ? 0 : 1;
        const smaller = 1 - bigger;
        const separation = Math.hypot(
          centers[0][0] - centers[1][0],
          centers[0][1] - centers[1][1],
          centers[0][2] - centers[1][2],
        );
        if (total && separation > 60 && counts[bigger] / total >= 0.55) {
          const [mr, mg, mb] = centers[bigger];
          result.color.setRGB(mr / 255, mg / 255, mb / 255, THREE.SRGBColorSpace);
          if (counts[smaller] / total >= 0.06) {
            const [ar, ag, ab] = centers[smaller];
            result.accent = new THREE.Color().setRGB(ar / 255, ag / 255, ab / 255, THREE.SRGBColorSpace);
          }
        }
      }

      // Rows with only a couple of stray pixels do not count as part of the item.
      const rows: number[] = [];
      for (let y = 0; y < h; y++) if (rowCount[y] >= 2) rows.push(y);
      if (rows.length >= 4) {
        const top = rows[0];
        const bottom = rows[rows.length - 1];
        const extent = (y: number) => (rowCount[y] >= 2 ? rowMax[y] - rowMin[y] + 1 : 0);
        let widest = 0;
        for (let y = top; y <= bottom; y++) widest = Math.max(widest, extent(y));
        const hemStart = bottom - Math.max(1, Math.round((bottom - top) * 0.2));
        const hemRows: number[] = [];
        for (let y = hemStart; y <= bottom; y++) if (extent(y) > 0) hemRows.push(extent(y));
        hemRows.sort((a, c) => a - c);
        result.height = bottom - top + 1;
        result.width = widest;
        result.hemWidth = hemRows.length ? hemRows[Math.floor(hemRows.length / 2)] : widest;
      }
    }
  } catch {
    // tainted canvas, keep fallback values
  }
  texture.userData.analysis = result;
  return result;
}

// Turns the baseline spec into one that matches what the photo shows:
// long pants become long, shorts stay short, sleeves follow the photo, hems follow the photo length.
function resolveSpec(category: Category, analysis: GarmentAnalysis, hasBottom: boolean): GarmentSpec | undefined {
  const base = garmentSpecs[category];
  if (!base) return undefined;
  if (!analysis.height || !analysis.width || !analysis.hemWidth) return base;

  if (category === "short" || (category as string) === "pants") {
    const ratio = analysis.height / analysis.width;
    const fraction = clamp(ratio / BOTTOM_FULL_LENGTH_RATIO, 0.2, 1);
    const ankle = 0.05;
    const minY = Math.max(ankle, base.maxY - fraction * (base.maxY - ankle));
    return { ...base, minY };
  }

  const reference = TOP_REFERENCE_RATIO[category];
  if (reference && base.armX !== undefined) {
    const lengthScale = clamp(analysis.height / analysis.hemWidth / reference, 0.75, 1.3);
    // Never go below the crotch line: tops have no width limit, so a longer hem would
    // wrap the upper thighs and show through the pants as thin lines.
    let minY = Math.max(TOP_LOWEST_HEM, base.maxY - (base.maxY - base.minY) * lengthScale);
    // With pants or shorts on, end the top right where the bottoms begin so the two never
    // overlap (overlapping layers leak thin slivers of the top through the bottoms).
    if (hasBottom) minY = Math.max(minY, garmentSpecs.short.maxY - 0.015);

    const span = analysis.width / analysis.hemWidth;
    let armMinY: number;
    if (span < SLEEVELESS_SPAN) {
      armMinY = 0.8;
    } else {
      const t = clamp((span - SHORT_SLEEVE_SPAN) / (LONG_SLEEVE_SPAN - SHORT_SLEEVE_SPAN), 0, 1);
      armMinY = 0.7 + (0.5 - 0.7) * t;
    }
    return { ...base, minY, armMinY };
  }

  return base;
}

type ClipVertex = { p: Vector3; n: Vector3 };

// Cuts a polygon with a horizontal plane so hems are straight instead of jagged.
function clipPolygonY(poly: ClipVertex[], limit: number, keepAbove: boolean): ClipVertex[] {
  const out: ClipVertex[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ad = keepAbove ? a.p.y - limit : limit - a.p.y;
    const bd = keepAbove ? b.p.y - limit : limit - b.p.y;
    if (ad >= 0) out.push(a);
    if ((ad >= 0) !== (bd >= 0)) {
      const t = ad / (ad - bd);
      out.push({
        p: a.p.clone().lerp(b.p, t),
        n: a.n.clone().lerp(b.n, t).normalize(),
      });
    }
  }
  return out;
}

// ---------- Photo cutout: the wardrobe photo becomes the garment's texture ----------

type Cutout = {
  photo: import("three").CanvasTexture; // cropped photo, background transparent (premultiplied)
  bands: import("three").CanvasTexture; // 1 x N strip: colour by height (sole/upper for shoes, flat otherwise)
  pair: boolean; // the photo shows a pair (shoes/socks): both feet read from the same photo
};

const CUTOUT_MAX = 768; // longest side of the cutout canvas
const SHOE_BAND_ROWS = 48; // vertical colour bands for shoes
const SOLE_HEIGHT = 0.2; // bottom share of a shoe that is sole
const SHOE_VIEW_TILT = (35 * Math.PI) / 180; // shoe photos are shot from the front and above

// Most common colour in a pixel rectangle: 16 levels per channel, the fullest bucket wins and
// is averaged. A dark shirt with a white print stays dark; a black shoe with a white sole is
// black on the upper and white on the sole.
const bucketCount = new Uint32Array(4096);
const bucketSum = new Float64Array(4096 * 3);
function dominantOf(
  px: Uint8ClampedArray,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): [number, number, number] | null {
  bucketCount.fill(0);
  bucketSum.fill(0);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (px[i + 3] < 128) continue;
      const k = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
      bucketCount[k]++;
      bucketSum[k * 3] += px[i];
      bucketSum[k * 3 + 1] += px[i + 1];
      bucketSum[k * 3 + 2] += px[i + 2];
    }
  }
  let best = -1;
  let bestN = 0;
  for (let k = 0; k < 4096; k++) {
    if (bucketCount[k] > bestN) {
      bestN = bucketCount[k];
      best = k;
    }
  }
  if (best < 0) return null;
  return [bucketSum[best * 3] / bestN, bucketSum[best * 3 + 1] / bestN, bucketSum[best * 3 + 2] / bestN];
}

// Removes the photo background with a flood fill that starts at the image border.
// Because it only spreads from the outside, prints and logos INSIDE the garment are kept.
// A pixel joins the background only if it is close to the background colour AND close to the
// neighbour it is spreading from (the "step" limit), so a white sole is not eaten by a white backdrop.
function buildCutout(THREE: ThreeModule, texture: Texture, category: Category): Cutout | null {
  const isFoot = category === "shoes" || category === "socks";
  const isShoe = category === "shoes";
  const maxDist = isFoot ? 18 : 44; // max colour distance from the background colour
  const step = isFoot ? 5 : 14; // max colour jump between neighbouring pixels while spreading

  try {
    const image = texture.image as CanvasImageSource & { width: number; height: number };
    const scale = Math.min(1, CUTOUT_MAX / Math.max(image.width, image.height));
    const w = Math.max(8, Math.round(image.width * scale));
    const h = Math.max(8, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h); // throws if the canvas is tainted
    const px = imageData.data;

    // Background colour = average of the opaque corner pixels.
    const corners = [0, w - 1, (h - 1) * w, (h - 1) * w + w - 1];
    let br = 0, bgc = 0, bb = 0, bn = 0;
    corners.forEach((p) => {
      if (px[p * 4 + 3] < 40) return;
      br += px[p * 4]; bgc += px[p * 4 + 1]; bb += px[p * 4 + 2]; bn++;
    });
    const hasBg = bn > 0;
    if (hasBg) { br /= bn; bgc /= bn; bb /= bn; }
    const bgDist = (i: number) => (hasBg ? Math.hypot(px[i] - br, px[i + 1] - bgc, px[i + 2] - bb) : Infinity);
    const isBg = (i: number) => px[i + 3] < 40 || bgDist(i) < maxDist;
    const pixelDist = (i: number, j: number) => Math.hypot(px[i] - px[j], px[i + 1] - px[j + 1], px[i + 2] - px[j + 2]);

    const mask = new Uint8Array(w * h); // 1 = background
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    const seed = (x: number, y: number) => {
      const p = y * w + x;
      if (!mask[p] && isBg(p * 4)) { mask[p] = 1; queue[tail++] = p; }
    };
    for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
    for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
    const join = (from: number, p: number) => {
      if (mask[p]) return;
      const i = p * 4;
      const j = from * 4;
      if (!isBg(i)) return;
      if (px[i + 3] >= 40 && px[j + 3] >= 40 && pixelDist(i, j) > step) return;
      mask[p] = 1;
      queue[tail++] = p;
    };
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) join(p, p - 1);
      if (x < w - 1) join(p, p + 1);
      if (y > 0) join(p, p - w);
      if (y < h - 1) join(p, p + w);
    }

    // Peel two layers of light halo pixels off the edge so no pale rim is stretched over the
    // garment (not for shoes: it would shave the white sole).
    if (!isFoot && hasBg) {
      for (let pass = 0; pass < 2; pass++) {
        const fringe: number[] = [];
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const p = y * w + x;
            if (mask[p]) continue;
            const touches = (x > 0 && mask[p - 1]) || (x < w - 1 && mask[p + 1]) || (y > 0 && mask[p - w]) || (y < h - 1 && mask[p + w]);
            if (touches && bgDist(p * 4) < maxDist * 2.2) fringe.push(p);
          }
        }
        fringe.forEach((p) => { mask[p] = 1; });
      }
    }

    // Apply the mask and measure the item's bounding box (ignoring stray single pixels).
    const colCount = new Array<number>(w).fill(0);
    const rowCount = new Array<number>(h).fill(0);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (mask[p]) { px[p * 4 + 3] = 0; continue; }
        if (px[p * 4 + 3] < 128) continue;
        colCount[x]++;
        rowCount[y]++;
      }
    }
    let x0 = -1, x1 = -1, y0 = -1, y1 = -1;
    for (let x = 0; x < w; x++) if (colCount[x] >= 2) { if (x0 < 0) x0 = x; x1 = x; }
    for (let y = 0; y < h; y++) if (rowCount[y] >= 2) { if (y0 < 0) y0 = y; y1 = y; }
    if (x0 < 0 || y0 < 0) return null;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bw < 4 || bh < 4) return null;

    const overall = dominantOf(px, w, x0, x1 + 1, y0, y1 + 1);
    if (!overall) return null;

    // Decal canvas: filled in below with only the parts of the photo that are NOT plain fabric.
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = bw;
    cropCanvas.height = bh;
    const cropCtx = cropCanvas.getContext("2d");
    if (!cropCtx) return null;

    // Is this a pair of shoes/socks? Yes if there is a gap or a narrow waist between two items,
    // or if the crop is not long enough to be a single side-on shoe.
    let pair = false;
    if (isFoot) {
      const counts = colCount.slice(x0, x0 + bw);
      let bestLen = 0;
      let runStart = -1;
      for (let c = 0; c <= bw; c++) {
        const empty = c < bw && counts[c] < 2;
        if (empty && runStart < 0) runStart = c;
        if (!empty && runStart >= 0) {
          const len = c - runStart;
          if (runStart > 0 && c < bw && len > bestLen) bestLen = len;
          runStart = -1;
        }
      }
      let valleyDeep = false;
      const lo = Math.floor(bw * 0.3);
      const hi = Math.ceil(bw * 0.7);
      let valley = lo;
      for (let c = lo; c <= hi; c++) if (counts[c] < counts[valley]) valley = c;
      const leftPeak = Math.max(...counts.slice(0, valley + 1));
      const rightPeak = Math.max(...counts.slice(valley));
      if (counts[valley] < 0.7 * Math.min(leftPeak, rightPeak)) valleyDeep = true;
      pair = bestLen >= Math.max(3, bw * 0.02) || valleyDeep || bw / bh < 1.7;
    }

    // Colour by height, used wherever the photo is not projected (sides, back, under the sole).
    // Shoes: the sole colour is read from the lowest rows of the photo, the upper from the rest.
    // Everything else: one flat dominant colour.
    let upper = overall;
    let sole = overall;
    if (isShoe) {
      const soleRows = Math.max(2, Math.round(bh * 0.12));
      const lowSole = dominantOf(px, w, x0, x1 + 1, y1 + 1 - soleRows, y1 + 1);
      const upperDom = dominantOf(px, w, x0, x1 + 1, y0, y0 + Math.max(2, Math.round(bh * 0.75)));
      if (upperDom) upper = upperDom;
      sole = lowSole && Math.hypot(lowSole[0] - upper[0], lowSole[1] - upper[1], lowSole[2] - upper[2]) > 45 ? lowSole : upper;
    }
    const bandRows = isShoe ? SHOE_BAND_ROWS : 2;
    const bandCanvas = document.createElement("canvas");
    bandCanvas.width = 1;
    bandCanvas.height = bandRows;
    const bandCtx = bandCanvas.getContext("2d");
    if (!bandCtx) return null;
    const soften = (c: [number, number, number]): [number, number, number] => {
      const m = Math.max(c[0], c[1], c[2]);
      return m > 222 ? [(c[0] * 222) / m, (c[1] * 222) / m, (c[2] * 222) / m] : c;
    };
    for (let r = 0; r < bandRows; r++) {
      const heightFraction = 1 - (r + 0.5) / bandRows; // canvas row 0 = top of the item
      const color = soften(isShoe ? (heightFraction < SOLE_HEIGHT ? sole : upper) : overall);
      bandCtx.fillStyle = `rgb(${Math.round(color[0])},${Math.round(color[1])},${Math.round(color[2])})`;
      bandCtx.fillRect(0, r, 1, 1);
    }

    // Print / detail extraction. The fabric itself is rendered as a plain material (so sleeves,
    // sides and back look like cloth, not like a stretched photo). Only pixels that clearly differ
    // from the fabric colour (prints, logos, stripes, laces, stitching) go into the decal, with
    // the fabric colour un-mixed out of anti-aliased edges so white print stays white.
    // The silhouette edge, the photo's halo and the inside of the collar are left out.
    const refs: [number, number, number][] = isShoe ? [upper, sole] : [overall];
    const fadeFrom = isFoot ? 38 : 55; // colour distance where a pixel starts to count as print
    const fadeTo = isFoot ? 85 : 115; // ...and where it is fully print
    const edgePx = isFoot ? 1 : 4;
    const isTop = category === "tshirt" || category === "sweater" || category === "hoodie" || category === "jacket";
    const skipRows = isTop ? Math.round(bh * 0.04) : 0;
    let inner = Uint8Array.from(mask); // 1 = background or too close to the edge
    for (let pass = 0; pass < edgePx; pass++) {
      const next = Uint8Array.from(inner);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const p = y * w + x;
          if (!inner[p] && (inner[p - 1] || inner[p + 1] || inner[p - w] || inner[p + w])) next[p] = 1;
        }
      }
      inner = next;
    }
    const decal = cropCtx.createImageData(bw, bh);
    for (let y = skipRows; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const p = (y0 + y) * w + (x0 + x);
        if (inner[p]) continue;
        const i = p * 4;
        let ref = refs[0];
        let dev = Infinity;
        for (const candidate of refs) {
          // Folds and shadows in the photo only make the fabric darker or lighter, they don't change
          // its hue. Let the fabric colour scale (0.6x to 1.05x) before measuring the difference,
          // so a grey crease on a white shirt is not mistaken for print, but black text still is.
          const rr = candidate[0] * candidate[0] + candidate[1] * candidate[1] + candidate[2] * candidate[2];
          const k = rr > 1 ? clamp((px[i] * candidate[0] + px[i + 1] * candidate[1] + px[i + 2] * candidate[2]) / rr, 0.6, 1.05) : 1;
          const scaled: [number, number, number] = [candidate[0] * k, candidate[1] * k, candidate[2] * k];
          const d = Math.hypot(px[i] - scaled[0], px[i + 1] - scaled[1], px[i + 2] - scaled[2]);
          if (d < dev) { dev = d; ref = scaled; }
        }
        const t = clamp((dev - fadeFrom) / (fadeTo - fadeFrom), 0, 1);
        const alpha = t * t * (3 - 2 * t);
        if (alpha < 0.02) continue;
        const o = (y * bw + x) * 4;
        decal.data[o] = clamp((px[i] - ref[0] * (1 - alpha)) / alpha, 0, 255);
        decal.data[o + 1] = clamp((px[i + 1] - ref[1] * (1 - alpha)) / alpha, 0, 255);
        decal.data[o + 2] = clamp((px[i + 2] - ref[2] * (1 - alpha)) / alpha, 0, 255);
        decal.data[o + 3] = Math.round(alpha * 255);
      }
    }
    cropCtx.putImageData(decal, 0, 0);

    const photo = new THREE.CanvasTexture(cropCanvas);
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.premultiplyAlpha = true; // no dark fringe where the cutout edge is filtered
    photo.anisotropy = texture.anisotropy;
    photo.needsUpdate = true;

    const bands = new THREE.CanvasTexture(bandCanvas);
    bands.colorSpace = THREE.SRGBColorSpace;
    bands.generateMipmaps = false;
    bands.minFilter = THREE.LinearFilter;
    bands.magFilter = THREE.LinearFilter;
    bands.needsUpdate = true;

    return { photo, bands, pair };
  } catch {
    return null; // tainted canvas: the caller falls back to a flat colour
  }
}

function getCutout(THREE: ThreeModule, texture: Texture, category: Category): Cutout | null {
  if (texture.userData.cutout !== undefined) return texture.userData.cutout as Cutout | null;
  const cutout = buildCutout(THREE, texture, category);
  texture.userData.cutout = cutout;
  return cutout;
}

// Disposes a wardrobe texture together with the cutout textures built from it.
function disposePhotoTexture(texture: Texture) {
  const cutout = texture.userData.cutout as Cutout | null | undefined;
  if (cutout) {
    cutout.photo.dispose();
    cutout.bands.dispose();
  }
  texture.userData.cutout = undefined;
  texture.dispose();
}

// The source mesh has split vertices (UV seams, part borders) that share a position but not a
// normal. Pushing each one out along its own normal opens thin cracks that show the mannequin
// through the garment. Averaging the normals of vertices at the same position closes them.
// Result is in mannequin space and cached per mesh.
function getWeldedNormals(
  THREE: ThreeModule,
  mesh: import("three").Mesh,
  matrix: import("three").Matrix4,
  normalMatrix: import("three").Matrix3,
): Float32Array {
  const cached = mesh.userData.weldedNormals as Float32Array | undefined;
  const pos = mesh.geometry.attributes.position;
  if (cached && cached.length === pos.count * 3) return cached;
  const nor = mesh.geometry.attributes.normal;
  const sums = new Map<string, import("three").Vector3>();
  const keys: string[] = new Array(pos.count);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
    const key = `${Math.round(p.x * 2000)},${Math.round(p.y * 2000)},${Math.round(p.z * 2000)}`;
    keys[i] = key;
    const sum = sums.get(key);
    if (sum) sum.add(n);
    else sums.set(key, n.clone());
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const s = sums.get(keys[i])!.clone().normalize();
    out[i * 3] = s.x;
    out[i * 3 + 1] = s.y;
    out[i * 3 + 2] = s.z;
  }
  mesh.userData.weldedNormals = out;
  return out;
}

// ---------- The garment ----------

function addClothing(
  THREE: ThreeModule,
  group: Group,
  category: Category,
  texture: Texture,
  layer: number,
  bounds: Box3,
  _bodyType: MannequinType,
  source: BodySource,
  hasBottom = false,
) {
  const analysis = analyzeGarment(THREE, texture, category);
  const spec = resolveSpec(category, analysis, hasBottom);
  if (!spec) return;
  if (import.meta.env.DEV) console.debug("[garment]", category, analysis, spec);

  const isFoot = category === "shoes" || category === "socks";
  const cutout = getCutout(THREE, texture, category);

  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const offset = size.y * (spec.offset + layer * 0.002);
  const yAt = (fraction: number) => bounds.min.y + size.y * fraction;

  source.mannequin.updateWorldMatrix(true, false);
  const inverse = source.mannequin.matrixWorld.clone().invert();

  // Every source mesh is merged into one geometry so the photo is projected over the whole garment.
  const positions: number[] = [];
  const normals: number[] = [];
  const sides: number[] = []; // per vertex: 0 = left foot / whole garment, 1 = right foot
  let side = 0;
  // Shoes: a thicker sole that sticks out a little past a slimmer upper, instead of one fat shell.
  const soleTop = yAt(spec.minY) + (yAt(spec.maxY) - yAt(spec.minY)) * SOLE_HEIGHT;
  const offsetAt = (y: number) => {
    if (category !== "shoes") return offset;
    const t = clamp((y - (soleTop - 0.004)) / 0.008, 0, 1);
    const upperPart = t * t * (3 - 2 * t); // 0 on the sole, 1 on the upper
    return size.y * (0.0155 - 0.0055 * upperPart);
  };
  const emit = (poly: ClipVertex[]) => {
    for (let k = 1; k < poly.length - 1; k++) {
      [poly[0], poly[k], poly[k + 1]].forEach((v) => {
        const p = v.p.clone().addScaledVector(v.n, offsetAt(v.p.y));
        positions.push(p.x, p.y, p.z);
        normals.push(v.n.x, v.n.y, v.n.z);
        sides.push(side);
      });
    }
  };

  source.meshes.forEach((mesh) => {
    mesh.updateWorldMatrix(true, false);
    const matrix = inverse.clone().multiply(mesh.matrixWorld);
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const geometry = mesh.geometry;
    const pos = geometry.attributes.position;
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    const welded = getWeldedNormals(THREE, mesh, matrix, normalMatrix);
    const index = geometry.index;
    const triangles = (index ? index.count : pos.count) / 3;

    for (let t = 0; t < triangles; t++) {
      const poly: ClipVertex[] = [];
      for (let k = 0; k < 3; k++) {
        const i = index ? index.getX(t * 3 + k) : t * 3 + k;
        poly.push({
          p: new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix),
          n: new THREE.Vector3(welded[i * 3], welded[i * 3 + 1], welded[i * 3 + 2]),
        });
      }

      const cx = (poly[0].p.x + poly[1].p.x + poly[2].p.x) / 3;
      const fx = Math.abs(cx - center.x) / size.x;
      if (spec.maxX !== undefined && fx > spec.maxX) continue;

      const isArm = spec.armX !== undefined && fx > spec.armX;
      const lo = yAt(isArm ? (spec.armMinY ?? spec.minY) : spec.minY);
      const hi = yAt(spec.maxY);

      let clipped = clipPolygonY(poly, lo, true);
      if (clipped.length < 3) continue;
      clipped = clipPolygonY(clipped, hi, false);
      if (clipped.length < 3) continue;

      side = isFoot && cx >= center.x ? 1 : 0;
      emit(clipped);
    }
  });

  if (!positions.length) return;
  const vertexCount = positions.length / 3;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));

  let material: import("three").MeshStandardMaterial;
  if (cutout) {
    // Projection mapping: each vertex looks up the photo by where it stands on the mannequin,
    // seen from the same angle the photo was taken from.
    //  - clothes: straight from the front (x across, y up)
    //  - shoes: from the front and above (like a product shot), so laces and toe box line up
    // A pair photo is stretched across both feet together, so the left foot reads the left shoe.
    const tilt = category === "shoes" ? SHOE_VIEW_TILT : 0;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const groupOf = (i: number) => (cutout.pair ? 0 : sides[i]);
    const ext = [0, 1].map(() => ({
      minX: Infinity, maxX: -Infinity, minV: Infinity, maxV: -Infinity, minY: Infinity, maxY: -Infinity,
    }));
    const screenV = (i: number) => positions[i * 3 + 1] * cosT - positions[i * 3 + 2] * sinT;
    for (let i = 0; i < vertexCount; i++) {
      const e = ext[groupOf(i)];
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const v = screenV(i);
      if (x < e.minX) e.minX = x;
      if (x > e.maxX) e.maxX = x;
      if (v < e.minV) e.minV = v;
      if (v > e.maxV) e.maxV = v;
      if (y < e.minY) e.minY = y;
      if (y > e.maxY) e.maxY = y;
    }
    const projUv = new Float32Array(vertexCount * 2);
    const bandUv = new Float32Array(vertexCount * 2);
    for (let i = 0; i < vertexCount; i++) {
      const e = ext[groupOf(i)];
      projUv[i * 2] = (positions[i * 3] - e.minX) / Math.max(e.maxX - e.minX, 1e-6);
      projUv[i * 2 + 1] = (screenV(i) - e.minV) / Math.max(e.maxV - e.minV, 1e-6);
      bandUv[i * 2] = 0.5;
      bandUv[i * 2 + 1] = (positions[i * 3 + 1] - e.minY) / Math.max(e.maxY - e.minY, 1e-6);
    }
    geometry.setAttribute("projUv", new THREE.BufferAttribute(projUv, 2));
    geometry.setAttribute("bandUv", new THREE.BufferAttribute(bandUv, 2));

    material = new THREE.MeshStandardMaterial({
      color: "#ffffff",
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.photoMap = { value: cutout.photo };
      shader.uniforms.bandMap = { value: cutout.bands };
      shader.uniforms.projDir = { value: new THREE.Vector3(0, sinT, cosT) };
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform vec3 projDir;\nattribute vec2 projUv;\nattribute vec2 bandUv;\nvarying vec2 vProjUv;\nvarying vec2 vBandUv;\nvarying float vFacing;",
        )
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvProjUv = projUv;\nvBandUv = bandUv;\nvFacing = dot(normal, projDir);",
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform sampler2D photoMap;\nuniform sampler2D bandMap;\nvarying vec2 vProjUv;\nvarying vec2 vBandUv;\nvarying float vFacing;",
        )
        .replace(
          "#include <map_fragment>",
          `
          // Fabric: plain colour read from the photo (flat for clothes, sole/upper by height for shoes).
          vec3 baseColor = texture2D(bandMap, vBandUv).rgb;
          // Print / detail decal, only on surfaces facing the photo's viewpoint.
          vec4 decal = texture2D(photoMap, vProjUv);
          // The decal is stored premultiplied and sRGB encoded: undo that to get its true colour.
          vec3 decalColor = min(pow(pow(decal.rgb, vec3(1.0 / 2.2)) / max(decal.a, 0.0001), vec3(2.2)), vec3(1.0));
          float inside = step(0.0, vProjUv.x) * step(vProjUv.x, 1.0) * step(0.0, vProjUv.y) * step(vProjUv.y, 1.0);
          float facing = smoothstep(0.2, 0.6, vFacing) * inside;
          diffuseColor.rgb = mix(baseColor, decalColor, decal.a * facing);
          `,
        );
    };
    material.customProgramCacheKey = () => "garment-photo-projection";
  } else {
    // Photo could not be read (e.g. cross-origin): fall back to the measured flat colour.
    material = new THREE.MeshStandardMaterial({
      color: analysis.color,
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
  }

  const piece = new THREE.Mesh(geometry, material);
  piece.castShadow = true;
  piece.renderOrder = layer + 1;
  group.add(piece);
}

function disposeObject(root: Group, disposeTextures = true) {
  const materials = new Set<import("three").Material>();
  const textures = new Set<Texture>();
  root.traverse((object) => {
    const mesh = object as import("three").Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    meshMaterials.forEach((material) => {
      materials.add(material);
      if (disposeTextures) {
        Object.values(material).forEach((value) => {
          if (value && typeof value === "object" && "isTexture" in value) textures.add(value as Texture);
        });
      }
    });
  });
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
}

function rebuildOutfit(instance: StageInstance, bodyType: MannequinType) {
  instance.mannequin.remove(instance.outfit);
  disposeObject(instance.outfit, false);
  instance.outfit = new instance.THREE.Group();
  instance.mannequin.add(instance.outfit);
  const hasBottom = instance.outfitItems.some(({ category }) => category === "short" || (category as string) === "pants");
  instance.outfitItems.forEach(({ category, texture, layer }) => {
    addClothing(instance.THREE, instance.outfit, category, texture, layer, instance.modelBounds, bodyType, {
      meshes: instance.bodyMeshes,
      mannequin: instance.mannequin,
    }, hasBottom);
  });
  instance.outfit.scale.setScalar(instance.outfitItems.length ? 0.94 : 1);
  instance.popStartedAt = instance.outfitItems.length ? performance.now() : 0;
}

export default function MannequinStage({
  selection,
  bodyType,
  bodyTypeValue = 50,
  bodySizeValue = 100,
  bodyPanelOpen = false,
  onBodyPanelToggle,
  onBodyTypeChange,
  onBodySizeChange,
  onBodyReset,
}: {
  selection: Selection;
  bodyType: MannequinType;
  bodyTypeValue?: number;
  bodySizeValue?: number;
  bodyPanelOpen?: boolean;
  onBodyPanelToggle?: () => void;
  onBodyTypeChange?: (value: number) => void;
  onBodySizeChange?: (value: number) => void;
  onBodyReset?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const instanceRef = useRef<StageInstance | null>(null);
  const bodyTypeRef = useRef(bodyType);
  const bodyTypeValueRef = useRef(bodyTypeValue);
  const bodySizeValueRef = useRef(bodySizeValue);
  const [ready, setReady] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [angle, setAngle] = useState(0);
  const [message, setMessage] = useState("");

  useEffect(() => {
    bodyTypeRef.current = bodyType;
  }, [bodyType]);

  useEffect(() => {
    bodyTypeValueRef.current = bodyTypeValue;
  }, [bodyTypeValue]);

  useEffect(() => {
    bodySizeValueRef.current = bodySizeValue;
  }, [bodySizeValue]);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let instance: StageInstance | null = null;
    let dracoLoader: DRACOLoader | null = null;

    async function initialize() {
      try {
        const [THREE, controlsModule, gltfModule, dracoModule, roomModule] = await Promise.all([
          import("three"),
          import("three/examples/jsm/controls/OrbitControls.js"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/loaders/DRACOLoader.js"),
          import("three/examples/jsm/environments/RoomEnvironment.js"),
        ]);
        if (cancelled || !hostRef.current || !canvasRef.current) return;

        dracoLoader = new dracoModule.DRACOLoader();
        dracoLoader.setDecoderPath(new URL(`${import.meta.env.BASE_URL}draco/`, window.location.origin).toString());
        const gltfLoader = new gltfModule.GLTFLoader();
        gltfLoader.setDRACOLoader(dracoLoader);
        const modelUrl = new URL(
          `${import.meta.env.BASE_URL}models/character_mannequin_male.glb`,
          window.location.origin,
        ).toString();
        const gltf = await gltfLoader.loadAsync(modelUrl);
        dracoLoader.dispose();
        dracoLoader = null;
        if (cancelled || !hostRef.current || !canvasRef.current) {
          disposeObject(gltf.scene);
          return;
        }

        const host = hostRef.current;
        const canvas = canvasRef.current;
        const width = Math.max(host.clientWidth, 1);
        const height = Math.max(host.clientHeight, 1);
        const scene = new THREE.Scene();
        scene.background = new THREE.Color("#E9E1D5");
        const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
        camera.position.set(0, 0.95, 3.6);
        const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(width, height, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.12;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;

        const controls = new controlsModule.OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.075;
        controls.enablePan = false;
        controls.minDistance = 2.2;
        controls.maxDistance = 7;
        controls.minPolarAngle = Math.PI * 0.22;
        controls.maxPolarAngle = Math.PI * 0.78;
        controls.target.set(0, normalizedModelHeight / 2, 0);
        controls.autoRotate = false;

        scene.add(new THREE.HemisphereLight("#fffaf2", "#867d70", 2.25));
        const keyLight = new THREE.DirectionalLight("#fff8ed", 3.1);
        keyLight.position.set(-3.2, 4.5, 3.5);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 0.1;
        keyLight.shadow.camera.far = 8;
        keyLight.shadow.radius = 5;
        scene.add(keyLight);
        const fillLight = new THREE.DirectionalLight("#fffaf2", 1.5);
        fillLight.position.set(3, 2.5, 4);
        scene.add(fillLight);
        const rimLight = new THREE.DirectionalLight("#dce8f8", 2.2);
        rimLight.position.set(2.5, 3.5, -3);
        scene.add(rimLight);

        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new roomModule.RoomEnvironment();
        const environment = pmrem.fromScene(room).texture;
        scene.environment = environment;
        room.dispose();
        pmrem.dispose();

        applyMannequinMaterial(THREE, gltf.scene);
        const bodyMeshes: import("three").Mesh[] = [];
        gltf.scene.traverse((child) => {
          const mesh = child as import("three").Mesh;
          if (mesh.isMesh) bodyMeshes.push(mesh);
        });
        const { mannequin, bounds } = normalizeMannequin(THREE, gltf.scene, bodyTypeRef.current);
        const mannequinBase = new THREE.Group();
        mannequinBase.add(mannequin);
        const outfit = new THREE.Group();
        mannequin.add(outfit);
        scene.add(mannequinBase);
        const initialScale = computeBodyScale(THREE, bodyTypeRef.current, bodyTypeValueRef.current, bodySizeValueRef.current);
        mannequinBase.scale.copy(initialScale);
        instance = {
          THREE,
          scene,
          camera,
          renderer,
          controls,
          mannequin,
          mannequinBase,
          modelBounds: bounds,
          bodyMeshes,
          outfit,
          outfitTextures: [],
          outfitItems: [],
          environment,
          cameraGoal: null,
          bodyScaleStart: mannequinBase.scale.clone(),
          bodyScaleGoal: null,
          bodyScaleStartedAt: 0,
          popStartedAt: 0,
          animationFrame: 0,
          bodyTypeValue: bodyTypeValueRef.current,
          bodySizeValue: bodySizeValueRef.current,
          baseMannequinScale: normalizedModelHeight / bounds.getSize(new THREE.Vector3()).y,
        };
        instanceRef.current = instance;

        let lastFrameTime = 0;
        const render = (time: number) => {
          if (!instance) return;
          const delta = lastFrameTime ? Math.min((time - lastFrameTime) / 1000, 0.05) : 0;
          lastFrameTime = time;
          if (instance.cameraGoal) {
            instance.camera.position.lerp(instance.cameraGoal, 0.12);
            if (instance.camera.position.distanceTo(instance.cameraGoal) < 0.015) {
              instance.camera.position.copy(instance.cameraGoal);
              instance.cameraGoal = null;
            }
          }
          if (instance.bodyScaleGoal) {
            const progress = Math.min((time - instance.bodyScaleStartedAt) / 260, 1);
            const eased = 1 - (1 - progress) ** 3;
            instance.mannequinBase.scale.lerpVectors(instance.bodyScaleStart, instance.bodyScaleGoal, eased);
            if (progress === 1) instance.bodyScaleGoal = null;
          }
          instance.controls.update(delta);
          if (instance.popStartedAt) {
            const progress = Math.min((time - instance.popStartedAt) / 260, 1);
            const pop = 1 + Math.sin(progress * Math.PI) * 0.035;
            instance.outfit.scale.setScalar(progress === 1 ? 1 : pop);
            if (progress === 1) instance.popStartedAt = 0;
          }
          instance.renderer.render(instance.scene, instance.camera);
          instance.animationFrame = requestAnimationFrame(render);
        };
        instance.animationFrame = requestAnimationFrame(render);

        resizeObserver = new ResizeObserver(() => {
          if (!instance || !hostRef.current) return;
          const nextWidth = Math.max(hostRef.current.clientWidth, 1);
          const nextHeight = Math.max(hostRef.current.clientHeight, 1);
          instance.camera.aspect = nextWidth / nextHeight;
          instance.camera.updateProjectionMatrix();
          instance.renderer.setSize(nextWidth, nextHeight, false);
        });
        resizeObserver.observe(host);
        setReady(true);
        setMessage("");
      } catch (error) {
        dracoLoader?.dispose();
        if (!cancelled) {
          const detail = error instanceof Error ? ` ${error.message}` : "";
          setMessage(`The mannequin model could not load.${detail}`);
        }
      }
    }

    void initialize();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (!instance) return;
      cancelAnimationFrame(instance.animationFrame);
      instance.controls.dispose();
      disposeObject(instance.mannequin);
      instance.outfitTextures.forEach(disposePhotoTexture);
      instance.scene.environment = null;
      instance.environment.dispose();
      instance.renderer.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance) return;
    instance.bodyScaleStart.copy(instance.mannequinBase.scale);
    instance.bodyScaleGoal = computeBodyScale(instance.THREE, bodyType, bodyTypeValue, bodySizeValue);
    instance.bodyScaleStartedAt = performance.now();
    instance.bodyTypeValue = bodyTypeValue;
    instance.bodySizeValue = bodySizeValue;
    rebuildOutfit(instance, bodyType);
  }, [bodyType, bodyTypeValue, bodySizeValue, ready]);

  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance) return;
    const activeInstance = instance;

    let cancelled = false;
    const outfit = new instance.THREE.Group();
    const previousOutfit = instance.outfit;
    instance.mannequin.remove(previousOutfit);
    disposeObject(previousOutfit);
    instance.outfitTextures.forEach(disposePhotoTexture);
    instance.outfitTextures = [];
    instance.outfitItems = [];
    instance.outfit = outfit;
    instance.mannequin.add(outfit);
    instance.popStartedAt = 0;

    const entries = categoryOrder
      .filter((category) => selection[category])
      .map((category, index) => ({
        category,
        item: selection[category]!,
        layer: index,
      }));

    if (!entries.length) {
      setMessage("");
      return () => { cancelled = true; };
    }

    setMessage("Fitting your pieces…");
    const loader = new activeInstance.THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");

    async function fitPieces() {
      const results = await Promise.all(entries.map(async (entry) => {
        try {
          const texture = await loader.loadAsync(imageUrl(entry.item.image_path));
          texture.colorSpace = activeInstance.THREE.SRGBColorSpace;
          texture.anisotropy = activeInstance.renderer.capabilities.getMaxAnisotropy();
          return { ...entry, texture };
        } catch {
          return { ...entry, error: true as const };
        }
      }));

      if (cancelled || instanceRef.current !== activeInstance) {
        results.forEach((result) => {
          if ("texture" in result) result.texture.dispose();
        });
        return;
      }

      const failures = results.filter((result) => "error" in result);
      activeInstance.outfitItems = results.flatMap((result) =>
        "texture" in result
          ? [{ category: result.category, texture: result.texture, layer: result.layer }]
          : [],
      );
      results.forEach((result) => {
        if (!("texture" in result)) return;
        activeInstance.outfitTextures.push(result.texture);
        addClothing(
          activeInstance.THREE,
          outfit,
          result.category,
          result.texture,
          result.layer,
          activeInstance.modelBounds,
          bodyTypeRef.current,
          { meshes: activeInstance.bodyMeshes, mannequin: activeInstance.mannequin },
          results.some((entry) => "texture" in entry && (entry.category === "short" || (entry.category as string) === "pants")),
        );
      });

      if (failures.length) {
        setMessage(`Could not load ${failures.map((entry) => entry.item.label).join(", ")} into the 3D view.`);
      } else {
        setMessage("");
      }
      outfit.scale.setScalar(0.94);
      activeInstance.popStartedAt = performance.now();
    }

    void fitPieces();
    return () => {
      cancelled = true;
    };
  }, [ready, selection]);

  function setCameraAngle(radians: number) {
    const instance = instanceRef.current;
    if (!instance) return;
    const target = instance.controls.target;
    const offset = instance.camera.position.clone().sub(target);
    const radius = Math.max(Math.hypot(offset.x, offset.z), 3.6);
    instance.cameraGoal = new instance.THREE.Vector3(
      target.x + Math.sin(radians) * radius,
      target.y + 0.12,
      target.z + Math.cos(radians) * radius,
    );
    instance.controls.autoRotate = false;
    setAutoRotate(false);
    setAngle(radians);
  }

  function toggleAutoRotate() {
    const next = !autoRotate;
    setAutoRotate(next);
    if (instanceRef.current) instanceRef.current.controls.autoRotate = next;
  }

  function resetView() {
    const instance = instanceRef.current;
    if (!instance) return;
    instance.controls.autoRotate = false;
    instance.controls.target.set(0, normalizedModelHeight / 2, 0);
    instance.cameraGoal = new instance.THREE.Vector3(0, 0.95, 3.6);
    setAutoRotate(false);
    setAngle(0);
  }

  return (
    <div className="mannequin-stage" ref={hostRef}>
      <canvas ref={canvasRef} className="mannequin-canvas" aria-label="Rotatable 3D mannequin wearing your selected outfit" />
      <span className="mannequin-hint">DRAG TO ROTATE · SCROLL TO ZOOM</span>
      {message && <div className="mannequin-message" role="status">{message}</div>}
      <BodyCustomizationPanel
        bodyTypeValue={bodyTypeValue}
        bodySizeValue={bodySizeValue}
        onBodyTypeChange={onBodyTypeChange!}
        onBodySizeChange={onBodySizeChange!}
        onReset={onBodyReset!}
        isOpen={bodyPanelOpen}
        onToggle={onBodyPanelToggle!}
      />
      <div className="mannequin-toolbar" aria-label="3D camera controls">
        <div className="angle-presets" aria-label="Camera angle">
          {[
            ["Front", 0],
            ["3/4 Angle", Math.PI / 4],
            ["Side", Math.PI / 2],
            ["Back", Math.PI],
          ].map(([label, radians]) => (
            <button
              key={label}
              className={angle === radians ? "active" : ""}
              onClick={() => setCameraAngle(Number(radians))}
              aria-pressed={angle === radians}
            >
              {label}
            </button>
          ))}
        </div>
        <button className={`auto-rotate ${autoRotate ? "active" : ""}`} onClick={toggleAutoRotate} aria-pressed={autoRotate}>
          Auto-Rotate
        </button>
        <button className="reset-view" onClick={resetView} aria-label="Reset camera view" title="Reset view">↺</button>
      </div>
    </div>
  );
}