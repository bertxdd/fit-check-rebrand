# Mannequin Stage: applying a wardrobe photo to the 3D mannequin

Progress notes and how-to for `MannequinStage.tsx`.

---

## 1. Goal

Whatever item the user picks in the wardrobe (a t-shirt, jersey, pants, shoes), the mannequin should wear **that item**: same colour, same print or design, same length and sleeves. Nothing is hard-coded per item. Everything is read from the product photo.

---

## 2. Evolution

| Stage | What it did | Result / Limitation |
|---|---|---|
| v0 | One flat colour per garment (average of the photo) | Ignored the design completely. A black tee with a white print came out grey. |
| v1 | Projected the **whole photo** onto the body | Print appeared, but folds, edge halo and collar were stretched over sleeves and shoulders. |
| v2 | Welded normals, cleaner cutout edge, tilted shoe projection | Closed cracks along shoulder seams. Shoes were still a stretched picture. |
| v3 | Fabric and print separated in RGB | Sleeves, sides and back looked like cloth, but all-over patterns collapsed to one colour and pastel prints on white could fade. |
| **v4 (current)** | **AI segmentation + Oklab separation + all-over wrap + shoe templates + L1/L2 cache + micro-weave + 60fps shader clipping** | Off-thread `briaai/RMBG-1.4` / `Xenova/modnet` cutouts (pre-warmed on mount, flood-fill fallback), perceptual Oklab print detection (with adaptive white-garment thresholds), sleeveless shoulder-vs-chest detection, linear-space `DataTexture` shading, automatic `decal` vs `allover` wrapping, 5-mesh shoe templates, instant cache hits, woven cloth micro-normals, and 60fps slider updates. |

---

## 3. How it works now (pipeline)

```
wardrobe photo
   │
   ├─ garmentCache (L1 Map + L2 IndexedDB, keyed by FNV-1a hash of source + category)
   │    └─ Hit → restore { cutoutImageData, dominantColor, patternMode, shoeColors, resolvedSpec } instantly
   │
   ├─ analyzeGarment()   measure length, width, hem width, sleeve span  → resolveSpec()
   │                     (decides pants vs shorts, sleeve length, hem height)
   │
   └─ buildCutout()      1. remove background via segmentation.worker.ts (Xenova/modnet)
                            └─ fallback if initializing, > 4000ms timeout, or error: border flood-fill + 2px fringe peel
                         2. find dominant fabric colour (and sole/upper colours for shoes)
                         3. separate print via Oklab perceptual distance (dL * 0.35, dC * 1.8) + de-spill
                         4. detect all-over patterns (> 35% divergent pixels → patternMode = 'allover')
                         5. classify single-shoe cutout into 1 of 5 GLB templates
                                │
addClothing()  ◄────────────────┘
   • shoes: load & align GLB template from /public/models/shoes/ (or fall back to foot-shell extrusion)
   • clothes: clip mannequin mesh with clipPolygonY + weld normals
   • compute projection UVs (front for clothes, 35° SHOE_VIEW_TILT for shoes)
   • custom shader:
       - uClipMinY / uClipMaxY / uClipMaxX fragment discard (60fps body-slider updates)
       - patternMode 'decal' (uPatternMode = 0.0) vs 'allover' mirrored wrap (uPatternMode = 1.0)
       - 64x64 procedural woven-fabric normal DataTexture perturbation
```

### 3.1 Background removal (`segmentation.worker.ts` + `buildCutout`)

- `src/workers/segmentation.worker.ts` loads `@huggingface/transformers` off the main thread, preferring `pipeline("background-removal", "briaai/RMBG-1.4")` (WebGPU `fp16` / `q8`, or WASM `q8`) with `Xenova/modnet` (`AutoModel` + `AutoProcessor`) as a secondary model fallback. It logs `[SegmentationWorker] Model loaded (<device>, ...)` on success or warnings on error.
- On `MannequinStage` mount, `initSegmentationWorker()` sends a `16x16` dummy canvas (`prewarm` message) so the ONNX model downloads and compiles shaders before the user picks a garment.
- `buildCutout()` resizes the image to `CUTOUT_MAX = 768` and attempts worker segmentation first.
- If the worker is still initializing, times out (`> 4000ms`), fails on an unsupported device, or yields fewer than 16 foreground pixels, `buildCutout()` seamlessly falls back to the border flood-fill + 2-pixel fringe peel:
  - Shoes/socks: `maxDist = 18`, `step = 5` (no fringe peel, preserving white soles).
  - Clothes: `maxDist = 44`, `step = 14`, plus 2-pass fringe peel (`bgDist < maxDist * 2.2`).

### 3.2 Separating fabric from print with Oklab (`src/lib/oklab.ts`) & Linear Textures

1. **Fabric colour** = most common colour (`dominantOf`, 16 levels per channel, fullest bucket averaged).
2. **Single-gamma linear texture upload:** `buildBandTexture()` and `buildPhotoTexture()` convert sRGB (`0..255`) via `THREE.Color.convertSRGBToLinear()` **once** into `HalfFloatType` `LinearSRGBColorSpace` `DataTexture`s (`envMapIntensity = 0.14`, no `222` soften washout and no manual `pow(2.2)` shader re-gamma), keeping light/pastel fabrics true to hue.
3. **Perceptual Oklab distance** (`rgbToOklab` + `oklabDistance`):
   - Converts sRGB pixels via a 256-entry linear lookup table into Oklab `[L, a, b]`.
   - Distances are weighted as `hypot(0.35 * dL, 1.8 * hypot(da, db))`:
     - **Lightness weight `0.35`:** Fabric folds, creases, and shadows mostly alter `L` and are ignored.
     - **Chroma weight `1.8`:** Subtle hue/saturation differences are amplified so faint pastel prints on white or grey fabric are preserved.
   - **Thresholds:**
     - Dark / mid-tone clothes: `fadeFrom = 0.105`, `fadeTo = 0.235`, `edgePx = 4` (plus top 4% collar skip on tops).
     - Bright white / off-white clothes (`domL > 0.85`): `fadeFrom = 0.065`, `fadeTo = 0.16` so light grey/silver lettering and borders stay crisp.
     - Shoes / socks: `fadeFrom = 0.075`, `fadeTo = 0.18`, `edgePx = 1`.
   - **De-spill (colour un-mixing):** Soft edge pixels un-mix the matched dominant fabric/sole/upper colour so white or pastel graphics do not pick up a dark halo.

### 3.2b Sleeveless / Tank-Top Detection (`analyzeGarment` & `resolveSpec`)

- `analyzeGarment()` measures median opaque widths around `y = 22%` from top (`shoulderSpan`) and `y = 45%` from top (`chestWidth`).
- If `shoulderSpan / chestWidth < 1.18`, `resolveSpec()` classifies the top as sleeveless (`armMinY = base.maxY`, `maxX = base.armX`), tightening `uClipMaxX` to the torso width (`0.19 * size.x`) so no floating shoulder caps appear on the arms.

### 3.3 `patternMode` switch (`decal` vs `allover`)

Before finalizing the cutout texture, `buildCutout()` counts opaque interior garment pixels whose Oklab distance exceeds `fadeFrom`:

| Divergent Pixel Share | `patternMode` | `uPatternMode` | Shader Behaviour |
|---|---|---|---|
| `<= 35%` | `'decal'` | `0.0` | Solid dominant `bandMap` colour everywhere; extracted print decal blended only on front-facing surfaces via `smoothstep(0.2, 0.6, vFacing) * inside`. |
| `> 35%` | `'allover'` | `1.0` | Retains full masked garment pixels (with horizontal row-fill for non-shoe bounding gaps) and samples mirrored/tiled wrapped UVs (`mirrorTileUv`) across sides, sleeves, and back so stripes, plaid, tie-dye, and colour-blocks wrap continuously. |

### 3.4 5-Mesh Shoe Template Library

Instead of always extruding the mannequin's bare foot mesh, shoe rendering checks `/public/models/shoes/` for 5 base GLB templates and falls back to the bare-foot welded-normal shell extrusion (`0.0155` sole / `0.010` upper offset) if any `.glb` file is missing:

| Template File | Selection Rule (single-shoe cutout `aspectRatio = height / width`, `holeRatio`) |
|---|---|
| `sandal.glb` | `holeRatio > 0.14` (straps / open interior cutouts) |
| `boot.glb` | `aspectRatio > 1.05` (tall shaft) |
| `high_top.glb` | `0.78 <= aspectRatio <= 1.05` |
| `loafer.glb` | `aspectRatio < 0.56`, or `holeRatio > 0.06 && aspectRatio < 0.72` |
| `sneaker.glb` | Default / mid-profile athletic silhouette (`0.56 <= aspectRatio < 0.78`) |

- For pair photos (`pair === true`), the single-shoe bounding box is isolated at the valley/gap before computing `aspectRatio` and `holeRatio`.
- Loaded templates are aligned to the left/right mannequin foot/ankle bounding boxes, mirrored across X for the right foot (with triangle winding reversed to preserve outward normals), and shaded using `SHOE_VIEW_TILT` (`35°`) projection UVs and the vertical `SHOE_BAND_ROWS` (`48`) sole/upper colour strip (`SOLE_HEIGHT = 0.2`).

### 3.5 Caching, Micro-Weave Shader & 60fps Clipping

- **L1 + L2 Cache (`src/lib/garmentCache.ts`):**
  - Keyed by `hashGarmentSource(imageUrl, category)` (deterministic 64-bit FNV-1a hash, `CACHE_VERSION = "v2"`).
  - **L1:** In-memory `Map` (LRU capped at 64 entries) for synchronous/sub-millisecond hits.
  - **L2:** `IndexedDB` (`fit-check-garment-cache`, `DB_VERSION = 2`, store `cutouts`) persisting `{ cutoutImageData, dominantColor, patternMode, shoeColors, resolvedSpec }` across reloads so switching wardrobe items is instant.
- **Micro-Weave Shader:**
  - `createWeaveNormalTexture()` builds a seamless `64x64` procedural woven-fabric normal `DataTexture` (`RepeatWrapping`) once per stage.
  - The fragment shader computes a screen-space cotangent frame (`dFdx`/`dFdy`) and blends subtle normal perturbation (`uWeaveStrength = 0.24` on cloth, `0.12` on shoes, attenuated slightly over heavy decals) so unprinted fabric reads like woven textile.
- **60fps Hem Clipping:**
  - Pre-offset mannequin-space coordinates are stored in the `clipPos` vertex attribute.
  - `uClipMinY`, `uClipMaxY`, `uClipMaxX`, and `uClipCenterX` uniforms perform fragment `discard` in the shader.
  - Body-slider changes (`bodyTypeValue`, `bodySizeValue`) update `mannequinBase.scale` and shader uniforms via `updateOutfitClipUniforms()` at 60fps without re-running `clipPolygonY` (geometry only rebuilds when `bodyType` or `selection` changes).

---

## 4. Tuning cheat sheet

| Symptom | Change | Where |
|---|---|---|
| Faint pastel prints missing | Lower Oklab `fadeFrom` / `fadeTo` (`0.105 / 0.235` clothes, `0.075 / 0.18` shoes) or increase `chromaWeight` (`1.8`) | `buildCutout` / `oklab.ts` |
| Deep creases show up as print | Raise `fadeFrom` / `fadeTo` or lower `lightnessWeight` (`0.35`) | `buildCutout` / `oklab.ts` |
| Striped/plaid shirt treated as single colour | Lower `ALLOVER_DIVERGENT_THRESHOLD` (`0.35`) | `MannequinStage.tsx` |
| Solid shirt with large logo wraps onto back | Raise `ALLOVER_DIVERGENT_THRESHOLD` (`0.35`) | `MannequinStage.tsx` |
| AI worker takes too long on slow network | Lower `SEGMENTATION_TIMEOUT_MS` (`4000`) | `MannequinStage.tsx` |
| Fabric weave looks too strong or too subtle | Adjust `uWeaveStrength` (`0.24` cloth) or `uWeaveScale` (`20.0`) | `attachGarmentShader` |
| Shoe template misclassified | Adjust `aspectRatio` / `holeRatio` thresholds in `classifyShoeTemplate` | `MannequinStage.tsx` |
| Shoe detail too high or low | Adjust `SHOE_VIEW_TILT` (25° to 45°) | `MannequinStage.tsx` |

---

## 5. Files

| File | Purpose |
|---|---|
| `src/components/MannequinStage.tsx` | 3D mannequin stage, projection geometry, shader, shoe template loader, and outfit pipeline |
| `src/workers/segmentation.worker.ts` | Off-thread `@huggingface/transformers` (`Xenova/modnet`) foreground alpha segmentation worker |
| `src/lib/oklab.ts` | Fast LUT-backed `rgbToOklab()` and weighted `oklabDistance()` helpers |
| `src/lib/garmentCache.ts` | L1 `Map` + L2 `IndexedDB` cache for processed cutouts, colors, pattern mode, and resolved specs |
| `public/models/shoes/*.glb` | Optional 5-mesh shoe template library (`sneaker`, `high_top`, `boot`, `loafer`, `sandal`) |
| `mannequin-photo-to-garment.md` | Architecture and tuning documentation |
