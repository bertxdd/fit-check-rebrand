import { useEffect, useRef, useState } from "react";
import type {
  Box3,
  DataTexture,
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
import {
  getCachedGarment,
  hashGarmentSource,
  setCachedGarment,
  type CachedGarmentSpec,
  type CachedShoeColors,
  type GarmentCacheEntry,
  type PatternMode,
  type ShoeTemplateName,
} from "../lib/garmentCache";
import { oklabDistance, rgbToOklab, type OklabColor } from "../lib/oklab";
import { imageUrl } from "../lib/supabase";
import BodyCustomizationPanel from "./BodyCustomizationPanel";

type ThreeModule = typeof import("three");

type GarmentClipUniforms = {
  uClipMinY: { value: number };
  uClipMaxY: { value: number };
  uClipMaxX: { value: number };
  uClipCenterX: { value: number };
  [key: string]: { value: unknown };
};

type OutfitItemState = {
  category: Category;
  layer: number;
  analysis: GarmentAnalysis;
  baseSpec: GarmentSpec;
  cutout: Cutout | null;
  shoeTemplateGroup: Group | null;
  sourceTexture: Texture | null;
};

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
  outfitItems: OutfitItemState[];
  weaveTexture: DataTexture;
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

type GarmentSpec = CachedGarmentSpec;

// What we measured from the product photo.
type GarmentAnalysis = {
  color: import("three").Color; // main color of the item
  accent: import("three").Color | null; // clearly different second color (e.g. a white sole), if any
  height: number; // silhouette height in analysis pixels (0 = could not measure)
  width: number; // widest part of the silhouette
  hemWidth: number; // typical width near the bottom edge
  shoulderSpan: number; // opaque width near shoulder/armhole line (~22% from top)
  chestWidth: number; // opaque torso width near mid-chest (~45% from top)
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

// ---------- Segmentation Web Worker (Xenova/modnet) with graceful flood-fill fallback ----------

const SEGMENTATION_TIMEOUT_MS = 4000;

type SegmentationWorkerResponse =
  | { type: "ready" }
  | { type: "init-error"; error: string }
  | { type: "result"; id: number; width: number; height: number; mask: ArrayBuffer }
  | { type: "error"; id: number; error: string };

type PendingSegmentation = {
  resolve: (mask: Uint8ClampedArray | null) => void;
  timer: ReturnType<typeof setTimeout>;
};

let segWorker: Worker | null = null;
let segWorkerStatus: "idle" | "initializing" | "ready" | "failed" = "idle";
let segRequestId = 1;
const pendingSegmentations = new Map<number, PendingSegmentation>();

function initSegmentationWorker() {
  if (segWorker || segWorkerStatus === "failed") return;
  if (typeof Worker === "undefined") {
    segWorkerStatus = "failed";
    return;
  }

  try {
    segWorkerStatus = "initializing";
    segWorker = new Worker(new URL("../workers/segmentation.worker.ts", import.meta.url), {
      type: "module",
    });

    segWorker.onmessage = (event: MessageEvent<SegmentationWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === "ready") {
        segWorkerStatus = "ready";
        return;
      }
      if (msg.type === "init-error") {
        segWorkerStatus = "failed";
        pendingSegmentations.forEach((entry) => {
          clearTimeout(entry.timer);
          entry.resolve(null);
        });
        pendingSegmentations.clear();
        return;
      }
      if (msg.type === "result" || msg.type === "error") {
        const entry = pendingSegmentations.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        pendingSegmentations.delete(msg.id);
        if (msg.type === "result") {
          entry.resolve(new Uint8ClampedArray(msg.mask));
        } else {
          entry.resolve(null);
        }
      }
    };

    segWorker.onerror = () => {
      segWorkerStatus = "failed";
      pendingSegmentations.forEach((entry) => {
        clearTimeout(entry.timer);
        entry.resolve(null);
      });
      pendingSegmentations.clear();
    };

    // Pre-warm immediately on mount with a tiny 16x16 dummy canvas so ONNX downloads
    // and compiles shaders before the user clicks any garment.
    let prewarmed = false;
    if (typeof document !== "undefined") {
      const dummyCanvas = document.createElement("canvas");
      dummyCanvas.width = 16;
      dummyCanvas.height = 16;
      const dummyCtx = dummyCanvas.getContext("2d");
      if (dummyCtx) {
        dummyCtx.fillStyle = "#ffffff";
        dummyCtx.fillRect(0, 0, 16, 16);
        dummyCtx.fillStyle = "#222222";
        dummyCtx.fillRect(4, 4, 8, 8);
        const dummyData = new Uint8ClampedArray(dummyCtx.getImageData(0, 0, 16, 16).data);
        segWorker.postMessage(
          { type: "prewarm", width: 16, height: 16, data: dummyData.buffer },
          [dummyData.buffer],
        );
        prewarmed = true;
      }
    }
    if (!prewarmed) {
      segWorker.postMessage({ type: "init" });
    }
  } catch {
    segWorkerStatus = "failed";
    segWorker = null;
  }
}

async function segmentWithWorker(
  px: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Uint8ClampedArray | null> {
  initSegmentationWorker();
  if (!segWorker || segWorkerStatus !== "ready") {
    return null;
  }

  const id = segRequestId++;
  const copy = new Uint8ClampedArray(px);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pendingSegmentations.has(id)) {
        pendingSegmentations.delete(id);
        resolve(null);
      }
    }, SEGMENTATION_TIMEOUT_MS);

    pendingSegmentations.set(id, { resolve, timer });

    try {
      segWorker!.postMessage(
        {
          type: "segment",
          id,
          width,
          height,
          data: copy.buffer,
        },
        [copy.buffer],
      );
    } catch {
      clearTimeout(timer);
      pendingSegmentations.delete(id);
      resolve(null);
    }
  });
}

// ---------- Shoe Template Library (/public/models/shoes/*.glb) ----------

const shoeTemplateCache = new Map<ShoeTemplateName, Promise<Group | null>>();

function loadShoeTemplate(template: ShoeTemplateName): Promise<Group | null> {
  const cached = shoeTemplateCache.get(template);
  if (cached) return cached;

  const promise = (async (): Promise<Group | null> => {
    let dracoLoader: DRACOLoader | null = null;
    try {
      const modelUrl = new URL(
        `${import.meta.env.BASE_URL}models/shoes/${template}.glb`,
        window.location.origin,
      ).toString();
      const response = await fetch(modelUrl);
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || contentType.includes("text/html")) {
        return null;
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength < 12 || new DataView(buffer).getUint32(0, true) !== 0x46546c67) {
        return null;
      }

      const [gltfModule, dracoModule] = await Promise.all([
        import("three/examples/jsm/loaders/GLTFLoader.js"),
        import("three/examples/jsm/loaders/DRACOLoader.js"),
      ]);
      dracoLoader = new dracoModule.DRACOLoader();
      dracoLoader.setDecoderPath(
        new URL(`${import.meta.env.BASE_URL}draco/`, window.location.origin).toString(),
      );
      const loader = new gltfModule.GLTFLoader();
      loader.setDRACOLoader(dracoLoader);
      const gltf = await loader.parseAsync(buffer, "");
      dracoLoader.dispose();
      dracoLoader = null;
      return gltf.scene;
    } catch {
      dracoLoader?.dispose();
      return null;
    }
  })();

  shoeTemplateCache.set(template, promise);
  return promise;
}

// ---------- Procedural 64x64 seamless woven-fabric normal DataTexture ----------

function createWeaveNormalTexture(THREE: ThreeModule): DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const threads = 8; // integer frequency guarantees seamless tiling across 64x64
  const heightAt = (ix: number, iy: number) => {
    const u = ((ix % size) + size) % size / size;
    const v = ((iy % size) + size) % size / size;
    const cellX = Math.floor(u * threads);
    const cellY = Math.floor(v * threads);
    const overUnder = ((cellX + cellY) & 1) === 0 ? 1 : -1;
    const warp = Math.sin(u * Math.PI * 2 * threads);
    const weft = Math.sin(v * Math.PI * 2 * threads);
    const micro = 0.18 * Math.sin((u + v) * Math.PI * 2 * threads * 2);
    return 0.5 * (warp * overUnder - weft * overUnder) + micro;
  };

  const strength = 1.65;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dhdx = (heightAt(x + 1, y) - heightAt(x - 1, y)) * 0.5 * strength;
      const dhdy = (heightAt(x, y + 1) - heightAt(x, y - 1)) * 0.5 * strength;
      const invLen = 1 / Math.hypot(dhdx, dhdy, 1);
      const nx = -dhdx * invLen;
      const ny = -dhdy * invLen;
      const nz = invLen;
      const o = (y * size + x) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// ---------- Mannequin helpers ----------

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
  const result: GarmentAnalysis = {
    color: new THREE.Color("#cccccc"),
    accent: null,
    height: 0,
    width: 0,
    hemWidth: 0,
    shoulderSpan: 0,
    chestWidth: 0,
  };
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

        const bandMedianWidth = (frac: number) => {
          const span = bottom - top;
          const centerY = top + Math.round(span * frac);
          const halfBand = Math.max(1, Math.round(span * 0.03));
          const samples: number[] = [];
          for (let y = Math.max(top, centerY - halfBand); y <= Math.min(bottom, centerY + halfBand); y++) {
            const wRow = extent(y);
            if (wRow > 0) samples.push(wRow);
          }
          if (!samples.length) return 0;
          samples.sort((a, b) => a - b);
          return samples[Math.floor(samples.length / 2)];
        };
        result.shoulderSpan = bandMedianWidth(0.22);
        result.chestWidth = bandMedianWidth(0.45);
      }
    }
  } catch {
    // tainted canvas, keep fallback values
  }
  texture.userData.analysis = result;
  return result;
}

function applyHasBottomToSpec(category: Category, spec: GarmentSpec, hasBottom: boolean): GarmentSpec {
  const isTop = Boolean(TOP_REFERENCE_RATIO[category] && spec.armX !== undefined);
  if (isTop && hasBottom) {
    return { ...spec, minY: Math.max(spec.minY, garmentSpecs.short.maxY - 0.015) };
  }
  return spec;
}

// Turns the baseline spec into one that matches what the photo shows:
// long pants become long, shorts stay short, sleeves follow the photo, hems follow the photo length.
function resolveSpec(category: Category, analysis: GarmentAnalysis, hasBottom: boolean): GarmentSpec | undefined {
  const base = garmentSpecs[category];
  if (!base) return undefined;
  if (!analysis.height || !analysis.width || !analysis.hemWidth) return applyHasBottomToSpec(category, base, hasBottom);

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
    const minY = Math.max(TOP_LOWEST_HEM, base.maxY - (base.maxY - base.minY) * lengthScale);

    const span = analysis.width / analysis.hemWidth;
    const hasShoulderMetrics = analysis.shoulderSpan > 0 && analysis.chestWidth > 0;
    const isSleeveless = hasShoulderMetrics
      ? analysis.shoulderSpan / analysis.chestWidth < 1.18
      : span < SLEEVELESS_SPAN;

    let armMinY: number;
    let maxX: number | undefined = base.maxX;
    if (isSleeveless) {
      armMinY = base.maxY;
      // Tighten clipping to torso width so sleeveless/tank tops never render floating shoulder caps.
      maxX = base.armX;
    } else {
      const t = clamp((span - SHORT_SLEEVE_SPAN) / (LONG_SLEEVE_SPAN - SHORT_SLEEVE_SPAN), 0, 1);
      armMinY = 0.7 + (0.5 - 0.7) * t;
    }
    return applyHasBottomToSpec(category, { ...base, minY, armMinY, ...(maxX !== undefined ? { maxX } : {}) }, hasBottom);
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
  photo: DataTexture; // cropped linear-space photo, background transparent (premultiplied)
  bands: DataTexture; // 1 x N linear strip: colour by height (sole/upper for shoes, flat otherwise)
  pair: boolean; // the photo shows a pair (shoes/socks): both feet read from the same photo
  patternMode: PatternMode;
  shoeTemplate: ShoeTemplateName;
};

const CUTOUT_MAX = 768; // longest side of the cutout canvas
const SHOE_BAND_ROWS = 48; // vertical colour bands for shoes
const SOLE_HEIGHT = 0.2; // bottom share of a shoe that is sole
const SHOE_VIEW_TILT = (35 * Math.PI) / 180; // shoe photos are shot from the front and above
const ALLOVER_DIVERGENT_THRESHOLD = 0.35; // > 35% divergent pixels switches to 'allover' wrap mode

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

function buildBandTexture(
  THREE: ThreeModule,
  isShoe: boolean,
  dominantColor: [number, number, number],
  shoeColors: CachedShoeColors | null,
): DataTexture {
  const bandRows = isShoe ? SHOE_BAND_ROWS : 2;
  const data = new Uint16Array(bandRows * 4);
  const linearColor = new THREE.Color();
  const upper = shoeColors?.upper ?? dominantColor;
  const sole = shoeColors?.sole ?? dominantColor;

  for (let r = 0; r < bandRows; r++) {
    // DataTexture row 0 maps to v = 0 (bottom of the item) and row bandRows - 1 to v = 1 (top).
    const heightFraction = (r + 0.5) / bandRows;
    const rgb = isShoe ? (heightFraction < SOLE_HEIGHT ? sole : upper) : dominantColor;
    // Convert sRGB (0..255) to linear space once without double-gamma or soften washout.
    linearColor
      .setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.LinearSRGBColorSpace)
      .convertSRGBToLinear();
    const o = r * 4;
    data[o] = THREE.DataUtils.toHalfFloat(linearColor.r);
    data[o + 1] = THREE.DataUtils.toHalfFloat(linearColor.g);
    data[o + 2] = THREE.DataUtils.toHalfFloat(linearColor.b);
    data[o + 3] = THREE.DataUtils.toHalfFloat(1.0);
  }

  const bands = new THREE.DataTexture(data, 1, bandRows, THREE.RGBAFormat, THREE.HalfFloatType);
  bands.colorSpace = THREE.LinearSRGBColorSpace;
  bands.generateMipmaps = false;
  bands.minFilter = THREE.LinearFilter;
  bands.magFilter = THREE.LinearFilter;
  bands.needsUpdate = true;
  return bands;
}

function buildPhotoTexture(
  THREE: ThreeModule,
  imageData: ImageData,
  anisotropy: number,
): DataTexture {
  const { width, height, data: src } = imageData;
  const dst = new Uint16Array(width * height * 4);
  const linearColor = new THREE.Color();

  for (let y = 0; y < height; y++) {
    // Flip vertically so DataTexture v = 0 matches image bottom and v = 1 matches image top.
    const srcRow = y * width * 4;
    const dstRow = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++) {
      const si = srcRow + x * 4;
      const di = dstRow + x * 4;
      const alpha = src[si + 3] / 255;
      linearColor
        .setRGB(src[si] / 255, src[si + 1] / 255, src[si + 2] / 255, THREE.LinearSRGBColorSpace)
        .convertSRGBToLinear();
      dst[di] = THREE.DataUtils.toHalfFloat(linearColor.r * alpha);
      dst[di + 1] = THREE.DataUtils.toHalfFloat(linearColor.g * alpha);
      dst[di + 2] = THREE.DataUtils.toHalfFloat(linearColor.b * alpha);
      dst[di + 3] = THREE.DataUtils.toHalfFloat(alpha);
    }
  }

  const photo = new THREE.DataTexture(dst, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  photo.colorSpace = THREE.LinearSRGBColorSpace;
  photo.minFilter = THREE.LinearFilter;
  photo.magFilter = THREE.LinearFilter;
  photo.generateMipmaps = false;
  photo.anisotropy = anisotropy;
  photo.needsUpdate = true;
  return photo;
}

function createCutoutFromCache(
  THREE: ThreeModule,
  entry: GarmentCacheEntry,
  category: Category,
  anisotropy: number,
): Cutout {
  const isShoe = category === "shoes";
  const photo = buildPhotoTexture(THREE, entry.cutoutImageData, anisotropy);
  const bands = buildBandTexture(THREE, isShoe, entry.dominantColor, entry.shoeColors);
  return {
    photo,
    bands,
    pair: entry.shoeColors?.pair ?? false,
    patternMode: entry.patternMode,
    shoeTemplate: entry.shoeColors?.template ?? "sneaker",
  };
}

// Selects one of 5 base shoe GLB templates from the single-shoe cutout aspect ratio
// (height / width) and internal cutout hole ratio.
function classifyShoeTemplate(
  px: Uint8ClampedArray,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  pair: boolean,
  splitOffsetX: number,
): ShoeTemplateName {
  const sxStart = x0;
  const sxEnd = pair ? clamp(x0 + splitOffsetX, x0 + 2, x1) : x1;

  let minX = sxEnd;
  let maxX = sxStart;
  let minY = y1;
  let maxY = y0;
  let opaqueCount = 0;

  for (let y = y0; y <= y1; y++) {
    for (let x = sxStart; x <= sxEnd; x++) {
      if (px[(y * w + x) * 4 + 3] < 128) continue;
      opaqueCount++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (opaqueCount < 8 || maxX <= minX || maxY <= minY) return "sneaker";

  const singleW = maxX - minX + 1;
  const singleH = maxY - minY + 1;
  const aspectRatio = singleH / singleW;

  // Measure transparent pixels enclosed strictly within both the row and column spans of the shoe.
  const rowLeft = new Int32Array(singleH).fill(singleW);
  const rowRight = new Int32Array(singleH).fill(-1);
  const colTop = new Int32Array(singleW).fill(singleH);
  const colBottom = new Int32Array(singleW).fill(-1);

  for (let ry = 0; ry < singleH; ry++) {
    const y = minY + ry;
    for (let rx = 0; rx < singleW; rx++) {
      const x = minX + rx;
      if (px[(y * w + x) * 4 + 3] < 128) continue;
      if (rx < rowLeft[ry]) rowLeft[ry] = rx;
      if (rx > rowRight[ry]) rowRight[ry] = rx;
      if (ry < colTop[rx]) colTop[rx] = ry;
      if (ry > colBottom[rx]) colBottom[rx] = ry;
    }
  }

  let internalHoles = 0;
  for (let ry = 0; ry < singleH; ry++) {
    const y = minY + ry;
    for (let rx = 0; rx < singleW; rx++) {
      const x = minX + rx;
      if (px[(y * w + x) * 4 + 3] >= 128) continue;
      if (rx > rowLeft[ry] && rx < rowRight[ry] && ry > colTop[rx] && ry < colBottom[rx]) {
        internalHoles++;
      }
    }
  }

  const holeRatio = internalHoles / Math.max(opaqueCount + internalHoles, 1);

  if (holeRatio > 0.14) return "sandal";
  if (aspectRatio > 1.05) return "boot";
  if (aspectRatio >= 0.78) return "high_top";
  if (aspectRatio < 0.56 || (holeRatio > 0.06 && aspectRatio < 0.72)) return "loafer";
  return "sneaker";
}

// Flood-fill fallback + 2-pixel fringe peel when the AI worker is initializing,
// times out (> 4000ms), or fails on an unsupported device.
function computeFloodFillMask(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  isFoot: boolean,
): Uint8Array {
  const maxDist = isFoot ? 18 : 44; // max colour distance from the background colour
  const step = isFoot ? 5 : 14; // max colour jump between neighbouring pixels while spreading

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

  return mask;
}

// Removes the photo background (AI worker first, flood-fill + fringe-peel fallback),
// separates fabric from print using perceptual Oklab distance, detects all-over patterns,
// and selects the shoe template from single-shoe geometry.
async function buildCutout(
  THREE: ThreeModule,
  texture: Texture,
  category: Category,
): Promise<{
  cutout: Cutout;
  cachePayload: Omit<GarmentCacheEntry, "resolvedSpec">;
} | null> {
  const isFoot = category === "shoes" || category === "socks";
  const isShoe = category === "shoes";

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

    // 1. Attempt off-thread Xenova/modnet segmentation first; fall back seamlessly on timeout/init/error.
    let mask: Uint8Array | null = null;
    const aiAlpha = await segmentWithWorker(px, w, h);
    if (aiAlpha && aiAlpha.length === w * h) {
      let fgCount = 0;
      const candidateMask = new Uint8Array(w * h);
      for (let p = 0; p < w * h; p++) {
        const combinedAlpha = Math.min(px[p * 4 + 3], aiAlpha[p]);
        if (combinedAlpha < 128) {
          candidateMask[p] = 1;
        } else {
          fgCount++;
        }
      }
      if (fgCount >= 16) {
        mask = candidateMask;
        for (let p = 0; p < w * h; p++) {
          px[p * 4 + 3] = mask[p] ? 0 : Math.min(px[p * 4 + 3], aiAlpha[p]);
        }
      }
    }

    if (!mask) {
      mask = computeFloodFillMask(px, w, h, isFoot);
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

    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = bw;
    cropCanvas.height = bh;
    const cropCtx = cropCanvas.getContext("2d");
    if (!cropCtx) return null;

    // Is this a pair of shoes/socks? Yes if there is a gap or a narrow waist between two items,
    // or if the crop is not long enough to be a single side-on shoe.
    let pair = false;
    let splitOffsetX = Math.floor(bw * 0.5);
    if (isFoot) {
      const counts = colCount.slice(x0, x0 + bw);
      let bestLen = 0;
      let bestMid = Math.floor(bw * 0.5);
      let runStart = -1;
      for (let c = 0; c <= bw; c++) {
        const empty = c < bw && counts[c] < 2;
        if (empty && runStart < 0) runStart = c;
        if (!empty && runStart >= 0) {
          const len = c - runStart;
          if (runStart > 0 && c < bw && len > bestLen) {
            bestLen = len;
            bestMid = Math.floor((runStart + c) * 0.5);
          }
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
      if (bestLen >= Math.max(3, bw * 0.02)) splitOffsetX = bestMid;
      else if (valleyDeep) splitOffsetX = valley;
    }

    // Colour by height, used wherever the photo is not projected (sides, back, under the sole).
    // Shoes: the sole colour is read from the lowest rows of the photo, the upper from the rest.
    // Everything else: one flat dominant colour.
    let upper = overall;
    let sole = overall;
    let shoeColors: CachedShoeColors | null = null;
    let shoeTemplate: ShoeTemplateName = "sneaker";
    if (isShoe) {
      const soleRows = Math.max(2, Math.round(bh * 0.12));
      const lowSole = dominantOf(px, w, x0, x1 + 1, y1 + 1 - soleRows, y1 + 1);
      const upperDom = dominantOf(px, w, x0, x1 + 1, y0, y0 + Math.max(2, Math.round(bh * 0.75)));
      if (upperDom) upper = upperDom;
      sole = lowSole && Math.hypot(lowSole[0] - upper[0], lowSole[1] - upper[1], lowSole[2] - upper[2]) > 45 ? lowSole : upper;
      shoeTemplate = classifyShoeTemplate(px, w, x0, x1, y0, y1, pair, splitOffsetX);
      shoeColors = { upper, sole, pair, template: shoeTemplate };
    }

    // 2. Oklab color separation: weight lightness loosely (0.35) to ignore folds/shadows,
    // and weight chroma tightly (1.8) so faint pastel prints on white/grey fabric stay crisp.
    const refs: [number, number, number][] = isShoe ? [upper, sole] : [overall];
    const refLabs: OklabColor[] = refs.map(([r, g, b]) => rgbToOklab(r, g, b));
    // Lower print thresholds on bright white/off-white garments so light grey/silver lettering stays visible.
    const isLightGarment = !isFoot && refLabs[0][0] > 0.85;
    const fadeFrom = isFoot ? 0.075 : isLightGarment ? 0.065 : 0.105; // Oklab weighted distance where print begins
    const fadeTo = isFoot ? 0.18 : isLightGarment ? 0.16 : 0.235; // ...and where it becomes fully opaque print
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
    let opaqueGarmentPixels = 0;
    let divergentPixels = 0;

    for (let y = skipRows; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const p = (y0 + y) * w + (x0 + x);
        if (inner[p]) continue;
        const i = p * 4;
        if (px[i + 3] < 128) continue;

        opaqueGarmentPixels++;
        const pxLab = rgbToOklab(px[i], px[i + 1], px[i + 2]);
        let ref = refs[0];
        let dev = Infinity;
        for (let rIdx = 0; rIdx < refs.length; rIdx++) {
          const d = oklabDistance(pxLab, refLabs[rIdx], 0.35, 1.8);
          if (d < dev) {
            dev = d;
            ref = refs[rIdx];
          }
        }
        if (dev > fadeFrom) divergentPixels++;

        const t = clamp((dev - fadeFrom) / (fadeTo - fadeFrom), 0, 1);
        const alpha = t * t * (3 - 2 * t);
        if (alpha < 0.02) continue;

        // Preserve color un-mixing (de-spill) on soft decal alpha edges.
        const o = (y * bw + x) * 4;
        decal.data[o] = clamp((px[i] - ref[0] * (1 - alpha)) / alpha, 0, 255);
        decal.data[o + 1] = clamp((px[i + 1] - ref[1] * (1 - alpha)) / alpha, 0, 255);
        decal.data[o + 2] = clamp((px[i + 2] - ref[2] * (1 - alpha)) / alpha, 0, 255);
        decal.data[o + 3] = Math.round(alpha * 255);
      }
    }

    // 3. All-Over Pattern / Multi-Color Detector (> 35% divergent garment pixels).
    const divergentRatio = opaqueGarmentPixels > 0 ? divergentPixels / opaqueGarmentPixels : 0;
    const patternMode: PatternMode = divergentRatio > ALLOVER_DIVERGENT_THRESHOLD ? "allover" : "decal";

    let cutoutImageData = decal;
    if (patternMode === "allover") {
      // Retain full garment pixels for continuous mirrored/tiled wrapping on sides, sleeves, and back.
      const fullCutout = cropCtx.createImageData(bw, bh);
      const rowHasPixel = new Uint8Array(bh);
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const p = (y0 + y) * w + (x0 + x);
          if (mask[p] || px[p * 4 + 3] < 128) continue;
          const i = p * 4;
          const o = (y * bw + x) * 4;
          fullCutout.data[o] = px[i];
          fullCutout.data[o + 1] = px[i + 1];
          fullCutout.data[o + 2] = px[i + 2];
          fullCutout.data[o + 3] = 255;
          rowHasPixel[y] = 1;
        }
      }

      if (!isShoe) {
        // Fill horizontal background margins inside the bounding box so wrapped UVs never hit blank corners.
        for (let y = 0; y < bh; y++) {
          if (!rowHasPixel[y]) continue;
          let firstX = -1;
          let lastX = -1;
          for (let x = 0; x < bw; x++) {
            if (fullCutout.data[(y * bw + x) * 4 + 3] > 0) {
              if (firstX < 0) firstX = x;
              lastX = x;
            }
          }
          for (let x = 0; x < bw; x++) {
            const o = (y * bw + x) * 4;
            if (fullCutout.data[o + 3] > 0) continue;
            const srcX = x < firstX ? firstX : x > lastX ? lastX : firstX;
            const so = (y * bw + srcX) * 4;
            fullCutout.data[o] = fullCutout.data[so];
            fullCutout.data[o + 1] = fullCutout.data[so + 1];
            fullCutout.data[o + 2] = fullCutout.data[so + 2];
            fullCutout.data[o + 3] = 255;
          }
        }
        // Fill any empty top/bottom rows from nearest populated row.
        for (let y = 0; y < bh; y++) {
          if (rowHasPixel[y]) continue;
          let nearest = -1;
          for (let d = 1; d < bh; d++) {
            if (y - d >= 0 && rowHasPixel[y - d]) { nearest = y - d; break; }
            if (y + d < bh && rowHasPixel[y + d]) { nearest = y + d; break; }
          }
          if (nearest >= 0) {
            const srcStart = nearest * bw * 4;
            fullCutout.data.set(fullCutout.data.subarray(srcStart, srcStart + bw * 4), y * bw * 4);
          }
        }
      }
      cutoutImageData = fullCutout;
    }

    const photo = buildPhotoTexture(THREE, cutoutImageData, texture.anisotropy);
    const bands = buildBandTexture(THREE, isShoe, overall, shoeColors);

    return {
      cutout: { photo, bands, pair, patternMode, shoeTemplate },
      cachePayload: {
        cutoutImageData,
        dominantColor: overall,
        patternMode,
        shoeColors,
      },
    };
  } catch {
    return null; // tainted canvas: the caller falls back to a flat colour
  }
}

// Disposes the cutout textures built for an outfit item.
function disposeOutfitItem(item: OutfitItemState) {
  if (item.cutout) {
    item.cutout.photo.dispose();
    item.cutout.bands.dispose();
  }
  item.sourceTexture?.dispose();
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

function buildShoeGeometryFromTemplate(
  THREE: ThreeModule,
  templateRoot: Group,
  spec: GarmentSpec,
  bounds: Box3,
  source: BodySource,
): {
  positions: number[];
  normals: number[];
  clipPositions: number[];
  sides: number[];
} | null {
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const maxY = bounds.min.y + size.y * spec.maxY;
  const maxX = spec.maxX ?? 0.27;

  source.mannequin.updateWorldMatrix(true, false);
  const inverse = source.mannequin.matrixWorld.clone().invert();

  const leftBox = new THREE.Box3();
  const rightBox = new THREE.Box3();
  const v = new THREE.Vector3();

  source.meshes.forEach((mesh) => {
    mesh.updateWorldMatrix(true, false);
    const matrix = inverse.clone().multiply(mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      if (v.y > maxY + 0.01) continue;
      if (Math.abs(v.x - center.x) / size.x > maxX) continue;
      if (v.x < center.x) leftBox.expandByPoint(v);
      else rightBox.expandByPoint(v);
    }
  });

  if (leftBox.isEmpty() || rightBox.isEmpty()) return null;

  templateRoot.updateMatrixWorld(true);
  const tplBox = new THREE.Box3().setFromObject(templateRoot);
  const tplSize = tplBox.getSize(new THREE.Vector3());
  const tplCenter = tplBox.getCenter(new THREE.Vector3());
  if (tplSize.x <= 0 || tplSize.y <= 0 || tplSize.z <= 0) return null;

  const templateMeshes: import("three").Mesh[] = [];
  templateRoot.traverse((child) => {
    const mesh = child as import("three").Mesh;
    if (mesh.isMesh) templateMeshes.push(mesh);
  });
  if (!templateMeshes.length) return null;

  const tplInverse = templateRoot.matrixWorld.clone().invert();
  const positions: number[] = [];
  const normals: number[] = [];
  const clipPositions: number[] = [];
  const sides: number[] = [];

  for (let side = 0; side < 2; side++) {
    const footBox = side === 0 ? leftBox : rightBox;
    const footSize = footBox.getSize(new THREE.Vector3());
    const footCenter = footBox.getCenter(new THREE.Vector3());
    const mirrorX = side === 1 ? -1 : 1;
    const sx = (footSize.x * 1.06) / tplSize.x;
    const sy = (footSize.y * 1.04) / tplSize.y;
    const sz = (footSize.z * 1.06) / tplSize.z;

    templateMeshes.forEach((mesh) => {
      mesh.updateMatrixWorld(true);
      const localMat = tplInverse.clone().multiply(mesh.matrixWorld);
      const normalMat = new THREE.Matrix3().getNormalMatrix(localMat);
      const geom = mesh.geometry;
      const posAttr = geom.attributes.position;
      if (!geom.attributes.normal) geom.computeVertexNormals();
      const norAttr = geom.attributes.normal;
      const index = geom.index;
      const triCount = (index ? index.count : posAttr.count) / 3;

      for (let t = 0; t < triCount; t++) {
        const order = mirrorX < 0 ? [0, 2, 1] : [0, 1, 2];
        for (const k of order) {
          const i = index ? index.getX(t * 3 + k) : t * 3 + k;
          const p = new THREE.Vector3().fromBufferAttribute(posAttr, i).applyMatrix4(localMat);
          const n = new THREE.Vector3().fromBufferAttribute(norAttr, i).applyMatrix3(normalMat);

          const wx = (p.x - tplCenter.x) * sx * mirrorX + footCenter.x;
          const wy = (p.y - tplBox.min.y) * sy + footBox.min.y;
          const wz = (p.z - tplCenter.z) * sz + footCenter.z;

          n.set((n.x * mirrorX) / sx, n.y / sy, n.z / sz).normalize();

          positions.push(wx, wy, wz);
          clipPositions.push(wx, wy, wz);
          normals.push(n.x, n.y, n.z);
          sides.push(side);
        }
      }
    });
  }

  return positions.length ? { positions, normals, clipPositions, sides } : null;
}

function attachGarmentShader(
  THREE: ThreeModule,
  material: import("three").MeshStandardMaterial,
  options: {
    cutout: Cutout | null;
    weaveTexture: DataTexture;
    isShoe: boolean;
    clipMinY: number;
    clipMaxY: number;
    clipMaxX: number;
    clipCenterX: number;
    tiltSin: number;
    tiltCos: number;
  },
) {
  const {
    cutout,
    weaveTexture,
    isShoe,
    clipMinY,
    clipMaxY,
    clipMaxX,
    clipCenterX,
    tiltSin,
    tiltCos,
  } = options;

  material.onBeforeCompile = (shader) => {
    const uniforms: GarmentClipUniforms = shader.uniforms as GarmentClipUniforms;
    uniforms.uClipMinY = { value: clipMinY };
    uniforms.uClipMaxY = { value: clipMaxY };
    uniforms.uClipMaxX = { value: clipMaxX };
    uniforms.uClipCenterX = { value: clipCenterX };
    uniforms.weaveMap = { value: weaveTexture };
    uniforms.uWeaveScale = { value: isShoe ? 14.0 : 20.0 };
    uniforms.uWeaveStrength = { value: isShoe ? 0.12 : 0.24 };

    if (cutout) {
      uniforms.photoMap = { value: cutout.photo };
      uniforms.bandMap = { value: cutout.bands };
      uniforms.projDir = { value: new THREE.Vector3(0, tiltSin, tiltCos) };
      uniforms.uPatternMode = { value: cutout.patternMode === "allover" ? 1.0 : 0.0 };
    }

    material.userData.shaderUniforms = uniforms;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        cutout
          ? "#include <common>\nuniform vec3 projDir;\nattribute vec2 projUv;\nattribute vec2 bandUv;\nattribute vec3 clipPos;\nvarying vec2 vProjUv;\nvarying vec2 vBandUv;\nvarying float vFacing;\nvarying vec3 vClipPos;"
          : "#include <common>\nattribute vec3 clipPos;\nvarying vec3 vClipPos;",
      )
      .replace(
        "#include <begin_vertex>",
        cutout
          ? "#include <begin_vertex>\nvProjUv = projUv;\nvBandUv = bandUv;\nvFacing = dot(normal, projDir);\nvClipPos = clipPos;"
          : "#include <begin_vertex>\nvClipPos = clipPos;",
      );

    let frag = shader.fragmentShader
      .replace(
        "#include <common>",
        cutout
          ? `#include <common>
uniform sampler2D photoMap;
uniform sampler2D bandMap;
uniform sampler2D weaveMap;
uniform float uPatternMode;
uniform float uWeaveScale;
uniform float uWeaveStrength;
uniform float uClipMinY;
uniform float uClipMaxY;
uniform float uClipMaxX;
uniform float uClipCenterX;
varying vec2 vProjUv;
varying vec2 vBandUv;
varying float vFacing;
varying vec3 vClipPos;
vec2 mirrorTileUv(vec2 uv) {
  vec2 t = mod(uv, 2.0);
  return mix(t, 2.0 - t, step(1.0, t));
}`
          : `#include <common>
uniform sampler2D weaveMap;
uniform float uWeaveScale;
uniform float uWeaveStrength;
uniform float uClipMinY;
uniform float uClipMaxY;
uniform float uClipMaxX;
uniform float uClipCenterX;
varying vec3 vClipPos;`,
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
        if (vClipPos.y < uClipMinY || vClipPos.y > uClipMaxY || abs(vClipPos.x - uClipCenterX) > uClipMaxX) {
          discard;
        }`,
      );

    if (cutout) {
      frag = frag.replace(
        "#include <map_fragment>",
        `
        // Fabric: plain colour read from the photo (flat for clothes, sole/upper by height for shoes).
        vec3 baseColor = texture2D(bandMap, vBandUv).rgb;
        float decalAlphaMask = 0.0;
        if (uPatternMode > 0.5) {
          // All-over pattern: wrap continuously around sides, sleeves, and back using mirrored cutout UVs.
          float wrapU = vProjUv.x + (1.0 - clamp(vFacing, 0.0, 1.0)) * (vClipPos.z * 2.2);
          vec2 wrappedUv = mirrorTileUv(vec2(wrapU, vProjUv.y));
          vec4 patternSample = texture2D(photoMap, wrappedUv);
          vec3 patternColor = min(patternSample.rgb / max(patternSample.a, 0.0001), vec3(1.0));
          diffuseColor.rgb = mix(baseColor, patternColor, patternSample.a);
          decalAlphaMask = patternSample.a * 0.4;
        } else {
          // Decal mode: plain fabric everywhere + front-facing print blended via smoothstep(0.2, 0.6, facing).
          vec4 decal = texture2D(photoMap, vProjUv);
          // Photo texture is stored premultiplied in linear space: un-premultiply without double gamma.
          vec3 decalColor = min(decal.rgb / max(decal.a, 0.0001), vec3(1.0));
          float inside = step(0.0, vProjUv.x) * step(vProjUv.x, 1.0) * step(0.0, vProjUv.y) * step(vProjUv.y, 1.0);
          float facing = smoothstep(0.2, 0.6, vFacing) * inside;
          float blend = decal.a * facing;
          diffuseColor.rgb = mix(baseColor, decalColor, blend);
          decalAlphaMask = blend;
        }
        `,
      );
    }

    // Subtle procedural woven-fabric micro-normal perturbation so unprinted cloth reads like textile.
    frag = frag.replace(
      "#include <normal_fragment_maps>",
      `#include <normal_fragment_maps>
      {
        vec2 weaveUv = vec2((vClipPos.x - uClipCenterX) * 0.9 + vClipPos.z * 0.65, vClipPos.y) * uWeaveScale;
        vec3 weaveN = texture2D(weaveMap, weaveUv).xyz * 2.0 - 1.0;
        vec3 q0 = dFdx(vViewPosition);
        vec3 q1 = dFdy(vViewPosition);
        vec2 st0 = dFdx(weaveUv);
        vec2 st1 = dFdy(weaveUv);
        vec3 baseN = normalize(normal);
        vec3 dp1perp = cross(q1, baseN);
        vec3 dp2perp = cross(baseN, q0);
        vec3 T_ortho = dp1perp * st0.x + dp2perp * st1.x;
        vec3 B_ortho = dp1perp * st0.y + dp2perp * st1.y;
        float invMax = inversesqrt(max(dot(T_ortho, T_ortho), dot(B_ortho, B_ortho)) + 1e-8);
        mat3 weaveTbn = mat3(T_ortho * invMax, B_ortho * invMax, baseN);
        ${cutout ? "float wStr = uWeaveStrength * (1.0 - decalAlphaMask * 0.55);" : "float wStr = uWeaveStrength;"}
        normal = normalize(weaveTbn * vec3(weaveN.xy * wStr, 1.0));
      }`,
    );

    shader.fragmentShader = frag;
  };

  material.customProgramCacheKey = () =>
    cutout ? `garment-photo-projection-${cutout.patternMode}` : "garment-solid-weave";
}

function addClothing(
  THREE: ThreeModule,
  group: Group,
  item: OutfitItemState,
  bounds: Box3,
  source: BodySource,
  weaveTexture: DataTexture,
  hasBottom = false,
) {
  const { category, layer, analysis, baseSpec, cutout, shoeTemplateGroup } = item;
  const spec = applyHasBottomToSpec(category, baseSpec, hasBottom);
  if (import.meta.env.DEV) console.debug("[garment]", category, analysis, spec);

  const isFoot = category === "shoes" || category === "socks";
  const isShoe = category === "shoes";

  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const offset = size.y * (spec.offset + layer * 0.002);
  const yAt = (fraction: number) => bounds.min.y + size.y * fraction;

  let positions: number[] = [];
  let normals: number[] = [];
  let clipPositions: number[] = [];
  let sides: number[] = [];

  const templateData =
    isShoe && shoeTemplateGroup
      ? buildShoeGeometryFromTemplate(THREE, shoeTemplateGroup, spec, bounds, source)
      : null;

  if (templateData) {
    positions = templateData.positions;
    normals = templateData.normals;
    clipPositions = templateData.clipPositions;
    sides = templateData.sides;
  } else {
    source.mannequin.updateWorldMatrix(true, false);
    const inverse = source.mannequin.matrixWorld.clone().invert();

    // Every source mesh is merged into one geometry so the photo is projected over the whole garment.
    let side = 0;
    // Shoes: a thicker sole that sticks out a little past a slimmer upper, instead of one fat shell.
    const soleTop = yAt(spec.minY) + (yAt(spec.maxY) - yAt(spec.minY)) * SOLE_HEIGHT;
    const offsetAt = (y: number) => {
      if (!isShoe) return offset;
      const t = clamp((y - (soleTop - 0.004)) / 0.008, 0, 1);
      const upperPart = t * t * (3 - 2 * t); // 0 on the sole, 1 on the upper
      return size.y * (0.0155 - 0.0055 * upperPart);
    };
    const emit = (poly: ClipVertex[]) => {
      for (let k = 1; k < poly.length - 1; k++) {
        [poly[0], poly[k], poly[k + 1]].forEach((v) => {
          const p = v.p.clone().addScaledVector(v.n, offsetAt(v.p.y));
          positions.push(p.x, p.y, p.z);
          clipPositions.push(v.p.x, v.p.y, v.p.z);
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
  }

  if (!positions.length) return;
  const vertexCount = positions.length / 3;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("clipPos", new THREE.Float32BufferAttribute(clipPositions, 3));

  const tilt = isShoe ? SHOE_VIEW_TILT : 0;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);

  if (cutout) {
    // Projection mapping: each vertex looks up the photo by where it stands on the mannequin,
    // seen from the same angle the photo was taken from.
    //  - clothes: straight from the front (x across, y up)
    //  - shoes: from the front and above (like a product shot), so laces and toe box line up
    // A pair photo is stretched across both feet together, so the left foot reads the left shoe.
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
  }

  const material = new THREE.MeshStandardMaterial({
    color: cutout ? "#ffffff" : analysis.color,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.14,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  // When rendering a shoe GLB template, allow full template bounds in shader clipping.
  const clipMinY = templateData ? -10.0 : yAt(spec.minY) - 1e-4;
  const clipMaxY = templateData ? 10.0 : yAt(spec.maxY) + 1e-4;
  const clipMaxX = templateData
    ? 10.0
    : spec.maxX !== undefined
      ? (spec.armX !== undefined ? spec.maxX : spec.maxX + 0.04) * size.x
      : 10.0;

  attachGarmentShader(THREE, material, {
    cutout,
    weaveTexture,
    isShoe,
    clipMinY,
    clipMaxY,
    clipMaxX,
    clipCenterX: center.x,
    tiltSin: sinT,
    tiltCos: cosT,
  });

  const piece = new THREE.Mesh(geometry, material);
  piece.castShadow = true;
  piece.renderOrder = layer + 1;
  piece.userData.clipMeta = {
    category,
    spec,
    isTemplate: Boolean(templateData),
  };
  group.add(piece);
}

function updateOutfitClipUniforms(instance: StageInstance) {
  const size = instance.modelBounds.getSize(new instance.THREE.Vector3());
  const center = instance.modelBounds.getCenter(new instance.THREE.Vector3());
  const yAt = (fraction: number) => instance.modelBounds.min.y + size.y * fraction;

  instance.outfit.traverse((obj) => {
    const mesh = obj as import("three").Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as import("three").Material;
    const uniforms = mat.userData.shaderUniforms as GarmentClipUniforms | undefined;
    const meta = mesh.userData.clipMeta as { spec: GarmentSpec; isTemplate: boolean } | undefined;
    if (!uniforms || !meta || meta.isTemplate) return;

    uniforms.uClipMinY.value = yAt(meta.spec.minY) - 1e-4;
    uniforms.uClipMaxY.value = yAt(meta.spec.maxY) + 1e-4;
    uniforms.uClipMaxX.value =
      meta.spec.maxX !== undefined
        ? (meta.spec.armX !== undefined ? meta.spec.maxX : meta.spec.maxX + 0.04) * size.x
        : 10.0;
    uniforms.uClipCenterX.value = center.x;
  });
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

function rebuildOutfit(instance: StageInstance) {
  instance.mannequin.remove(instance.outfit);
  disposeObject(instance.outfit, false);
  instance.outfit = new instance.THREE.Group();
  instance.mannequin.add(instance.outfit);
  const hasBottom = instance.outfitItems.some(({ category }) => category === "short" || (category as string) === "pants");
  instance.outfitItems.forEach((item) => {
    addClothing(
      instance.THREE,
      instance.outfit,
      item,
      instance.modelBounds,
      {
        meshes: instance.bodyMeshes,
        mannequin: instance.mannequin,
      },
      instance.weaveTexture,
      hasBottom,
    );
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
  const prevBodyTypeRef = useRef(bodyType);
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

    // Warm up the background segmentation worker lazily in the background.
    initSegmentationWorker();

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
        const weaveTexture = createWeaveNormalTexture(THREE);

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
          outfitItems: [],
          weaveTexture,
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
      instance.outfitItems.forEach(disposeOutfitItem);
      instance.weaveTexture.dispose();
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

    if (prevBodyTypeRef.current !== bodyType) {
      prevBodyTypeRef.current = bodyType;
      instance.mannequin.scale.copy(bodyScale(instance.THREE, bodyType));
      rebuildOutfit(instance);
    } else {
      // Update shader clipping uniforms at 60fps without re-running clipPolygonY on slider drags.
      updateOutfitClipUniforms(instance);
    }
  }, [bodyType, bodyTypeValue, bodySizeValue, ready]);

  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance) return;
    const activeInstance = instance;

    let cancelled = false;
    const previousOutfit = instance.outfit;
    instance.mannequin.remove(previousOutfit);
    disposeObject(previousOutfit, false);
    instance.outfitItems.forEach(disposeOutfitItem);
    instance.outfitItems = [];

    const outfit = new instance.THREE.Group();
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
    const maxAnisotropy = activeInstance.renderer.capabilities.getMaxAnisotropy();
    const hasBottom = entries.some((entry) => entry.category === "short" || (entry.category as string) === "pants");

    async function fitPieces() {
      const results = await Promise.all(
        entries.map(async (entry) => {
          const sourceUrl = imageUrl(entry.item.image_path);
          const sourceKey = hashGarmentSource(sourceUrl, entry.category);

          try {
            // Check L1 Map + L2 IndexedDB cache first for instant wardrobe switching.
            const cached = await getCachedGarment(sourceKey);
            if (cached) {
              const cutout = createCutoutFromCache(
                activeInstance.THREE,
                cached,
                entry.category,
                maxAnisotropy,
              );
              const color = new activeInstance.THREE.Color().setRGB(
                cached.dominantColor[0] / 255,
                cached.dominantColor[1] / 255,
                cached.dominantColor[2] / 255,
                activeInstance.THREE.SRGBColorSpace,
              );
              const analysis: GarmentAnalysis = {
                color,
                accent: cached.shoeColors
                  ? new activeInstance.THREE.Color().setRGB(
                      cached.shoeColors.sole[0] / 255,
                      cached.shoeColors.sole[1] / 255,
                      cached.shoeColors.sole[2] / 255,
                      activeInstance.THREE.SRGBColorSpace,
                    )
                  : null,
                height: cached.cutoutImageData.height,
                width: cached.cutoutImageData.width,
                hemWidth: cached.cutoutImageData.width,
                shoulderSpan: 0,
                chestWidth: 0,
              };
              const baseSpec = cached.resolvedSpec ?? garmentSpecs[entry.category];
              if (!baseSpec) return { ...entry, skip: true as const };

              const shoeTemplateGroup =
                entry.category === "shoes"
                  ? await loadShoeTemplate(cutout.shoeTemplate)
                  : null;

              const state: OutfitItemState = {
                category: entry.category,
                layer: entry.layer,
                analysis,
                baseSpec,
                cutout,
                shoeTemplateGroup,
                sourceTexture: null,
              };
              return { ...entry, state };
            }

            const texture = await loader.loadAsync(sourceUrl);
            texture.colorSpace = activeInstance.THREE.SRGBColorSpace;
            texture.anisotropy = maxAnisotropy;

            const analysis = analyzeGarment(activeInstance.THREE, texture, entry.category);
            const baseSpec = resolveSpec(entry.category, analysis, false);
            if (!baseSpec) {
              texture.dispose();
              return { ...entry, skip: true as const };
            }

            const built = await buildCutout(activeInstance.THREE, texture, entry.category);
            if (built) {
              void setCachedGarment(sourceKey, {
                ...built.cachePayload,
                resolvedSpec: baseSpec,
              });
            }

            const shoeTemplateGroup =
              entry.category === "shoes"
                ? await loadShoeTemplate(built?.cutout.shoeTemplate ?? "sneaker")
                : null;

            const state: OutfitItemState = {
              category: entry.category,
              layer: entry.layer,
              analysis,
              baseSpec,
              cutout: built?.cutout ?? null,
              shoeTemplateGroup,
              sourceTexture: texture,
            };
            return { ...entry, state };
          } catch {
            return { ...entry, error: true as const };
          }
        }),
      );

      if (cancelled || instanceRef.current !== activeInstance) {
        results.forEach((result) => {
          if ("state" in result && result.state) disposeOutfitItem(result.state);
        });
        return;
      }

      const failures = results.filter((result) => "error" in result);
      const prepared = results.flatMap((result) => ("state" in result && result.state ? [result.state] : []));
      activeInstance.outfitItems = prepared;

      prepared.forEach((state) => {
        addClothing(
          activeInstance.THREE,
          outfit,
          state,
          activeInstance.modelBounds,
          { meshes: activeInstance.bodyMeshes, mannequin: activeInstance.mannequin },
          activeInstance.weaveTexture,
          hasBottom,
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
