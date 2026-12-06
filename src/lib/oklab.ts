export type OklabColor = readonly [L: number, a: number, b: number];

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function channelToLinear(channel: number): number {
  const clamped = Math.min(255, Math.max(0, channel));
  if (clamped === (clamped | 0)) {
    return SRGB_TO_LINEAR[clamped];
  }
  const v = clamped / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/**
 * Converts sRGB channels (0..255) to perceptual Oklab coordinates [L, a, b].
 * Uses a 256-entry lookup table for integer pixel bytes so per-pixel scans stay fast.
 */
export function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = channelToLinear(r);
  const lg = channelToLinear(g);
  const lb = channelToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);

  return [
    0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot,
    1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot,
    0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot,
  ];
}

/**
 * Perceptual Oklab distance tuned for fabric-vs-print separation:
 * - Lightness delta (dL) is weighted loosely (0.35) so folds and shadows are ignored.
 * - Chroma delta (hypot(da, db)) is weighted tightly (1.8) so faint pastel prints
 *   on white or grey fabric remain visible.
 */
export function oklabDistance(
  labA: OklabColor,
  labB: OklabColor,
  lightnessWeight = 0.35,
  chromaWeight = 1.8,
): number {
  const dL = labA[0] - labB[0];
  const dC = Math.hypot(labA[1] - labB[1], labA[2] - labB[2]);
  return Math.hypot(lightnessWeight * dL, chromaWeight * dC);
}
