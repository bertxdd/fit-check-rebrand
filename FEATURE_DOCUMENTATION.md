# Fit Check v3 - Feature Documentation

## Overview
Fit Check v3 is a complete rebuild of the original Fit Check application (v2: PHP/MySQL) using a modern, serverless stack. It's an online closet application where users can upload clothing photos (with automatic background removal in the browser), build outfits, mix and match pieces, and save looks.

## Tech Stack
| Layer | Technology |
|-------|------------|
| Frontend | React 19 + TypeScript + Vite |
| Styling | Tailwind CSS v4 |
| Routing | React Router v7 |
| Auth | Supabase Auth (email/password) |
| Database | Supabase Postgres with Row Level Security (RLS) |
| Storage | Supabase Storage (wardrobe bucket) |
| Background Removal | @imgly/background-removal (runs locally in browser via ONNX Runtime Web) |
| 3D Rendering | Three.js + DRACO compression |
| Hosting | Vercel (static build) |
| Linting | oxlint |

---

## Core Features

### 1. Authentication System
**Files:** `src/context/AuthContext.tsx`, `src/components/ProtectedRoute.tsx`, `src/pages/Login.tsx`

- **Email/Password Auth** via Supabase Auth
- **Register** with name stored in user metadata
- **Login/Logout** with session persistence
- **Protected Routes** - redirects unauthenticated users to `/login`
- **Profile Page** - displays user info (name, email, account creation date)
- **Auth State Management** - React Context with `onAuthStateChange` listener

### 2. Wardrobe Management (Upload + Gallery)
**Files:** `src/pages/Upload.tsx`, `src/pages/Wardrobe.tsx`, `src/lib/items.ts`, `src/lib/removeBg.ts`, `src/lib/image.ts`

#### Upload Flow
1. User selects image file (PNG/JPEG/WebP)
2. **Downscale** to max 1200px on longest side (`downscale()` in `image.ts`)
3. **Background Removal** using `@imgly/background-removal`:
   - Tries WebGPU first, falls back to CPU/WASM
   - Uses `isnet_fp16` model
   - Shows progress (first run downloads ~10MB model)
   - Graceful fallback: keeps original if removal fails
4. **Upload** to Supabase Storage as PNG (`<user_id>/<uuid>.png`)
5. **Database Insert** into `items` table with label, category, image_path
6. **Real-time Update** - dispatches custom event to refresh wardrobe grid

#### Wardrobe Gallery
- **Grid View** of all uploaded items
- **Category Filters** (Main: All, Hats, Tops, Outerwear, Bottoms, Socks, Shoes; Extra: 10 more)
- **Search** by item label
- **Item Actions:**
  - "Style in Studio" link - navigates to Fits page with item pre-selected
  - Delete - removes from DB and Storage
- **Empty State** - prompts to upload first piece

### 3. Styling Studio (Fits Page)
**Files:** `src/pages/Fits.tsx`, `src/lib/fits.ts`, `src/components/MannequinStage.tsx`, `src/components/BodyCustomizationPanel.tsx`

#### Manual Outfit Builder
- **Garment Rack** sidebar - tabbed by category (8 main categories)
- **Click to Add** - tap any piece to add to current selection
- **Slot List** - shows selected items in head-to-toe order with:
  - Previous/Next cycling within category
  - **Lock** - prevents item from being replaced during Mix & Match
  - Remove from selection
- **3D Mannequin Preview** - real-time Three.js rendering

#### Mix & Match (Random Outfit Generator)
- **Algorithm** (`mixAndMatch()` in `fits.ts`):
  - Required: tshirt, short, shoes (must have at least 1 each)
  - Optional: hat, sweater, jacket, hoodie, socks (~60% chance each)
  - Respects locked items
- **Preview First** - shows result before saving (fixes v2 issue of instant save)
- **Shuffle Again** - re-rolls keeping locked items

#### Save Fit
- User names the look
- Calls Supabase RPC `save_fit(name, item_ids[])` - atomic transaction
- Validates: at least 1 item, name required
- Refreshes saved fits list

#### Saved Fits View
- Toggle between Studio / Saved Fits
- Grid of saved looks with layered preview
- **Load into Studio** - populates builder with saved fit items
- **Delete** - removes fit (cascades to fit_items via FK)

### 4. 3D Mannequin Try-On
**Files:** `src/components/MannequinStage.tsx`, `src/components/BodyCustomizationPanel.tsx`, `public/models/character_mannequin_male.glb`, `public/draco/*`

#### Features
- **GLTF Model** with DRACO compression (male mannequin, female via scaling)
- **Realistic Materials** - MeshPhysicalMaterial with clearcoat for fabric look
- **Clothing Simulation** - Procedural geometry per category:
  - **Hats**: Cap + brim (partial sphere + torus)
  - **Tops** (tshirt/sweater/hoodie/jacket): Torso shell + sleeves (short/long)
  - **Bottoms** (short/pants/skirt): Front/back shells + leg tubes
  - **Socks**: Cylinders on legs
  - **Shoes**: Ellipsoids at feet
- **Layering System** - negative depth offset per layer prevents z-fighting
- **Body Customization Panel**:
  - Male/Female toggle
  - Body Type slider (0-100: slim to curvy/muscular)
  - Body Size slider (50-150% scale)
  - Reset button
- **Camera Controls**:
  - OrbitControls (drag to rotate, scroll to zoom)
  - Angle presets: Front, 3/4, Side, Back
  - Auto-rotate toggle
  - Reset view
- **Lighting** - HDR environment (RoomEnvironment) + key/fill/rim lights + contact shadow
- **Pop Animation** - subtle scale bounce when new items load

### 5. Database Schema (Supabase)
**Tables:**
```sql
items (id, user_id, label, category, image_path, created_at)
fits (id, user_id, name, created_at)
fit_items (id, fit_id, item_id, category) -- unique(fit_id, category)
```

**Row Level Security (RLS):**
- All tables: `user_id = auth.uid()` for all operations
- `fit_items`: additionally checks parent fit and item ownership
- Storage bucket policies: users can only upload/delete in their own folder

**Atomic Save Function:**
```sql
save_fit(p_name text, p_items jsonb) returns uuid
-- Inserts fit + fit_items in single transaction
-- Validates all items exist and belong to user
```

### 6. Background Removal (Client-Side)
**Files:** `src/lib/removeBg.ts`, `src/lib/image.ts`

- **Library**: `@imgly/background-removal` (AGPL licensed)
- **Model**: `isnet_fp16` (general purpose segmentation)
- **Execution**: WebGPU → CPU/WASM fallback
- **Progress Callback** - updates UI during processing
- **Image Preprocessing** - downscale to 1200px max before removal
- **Output** - always PNG with transparency
- **No API Keys** - runs entirely in browser

### 7. Event System (Cross-Page Sync)
**Files:** `src/lib/events.ts`

```typescript
export const ITEMS_UPDATED_EVENT = "fitcheck:items-updated";
export const OPEN_ADD_ITEM_EVENT = "fitcheck:open-add-item";
```

- Custom DOM events for communication between components
- Wardrobe page listens for `ITEMS_UPDATED_EVENT` to refresh
- NavBar dispatches `OPEN_ADD_ITEM_EVENT` to open upload modal

### 8. Error Handling
**Files:** `src/lib/errors.ts`

- Centralized `errorMessage()` - extracts readable message from unknown errors
- Generic user-facing messages, detailed console logging
- Form validation with inline error display

---

## Project Structure

```
fit-check-rebrand/
├── public/
│   ├── draco/              # DRACO decoder WASM/JS for 3D model compression
│   ├── models/
│   │   └── character_mannequin_male.glb
│   └── favicon.svg
├── src/
│   ├── components/
│   │   ├── AppShell.tsx         # Layout wrapper with NavBar
│   │   ├── NavBar.tsx           # Navigation + user menu
│   │   ├── ProtectedRoute.tsx   # Auth guard
│   │   ├── MannequinStage.tsx   # 3D try-on renderer
│   │   ├── BodyCustomizationPanel.tsx
│   │   └── AddItemModal.tsx     # (Unused in current routes)
│   ├── context/
│   │   └── AuthContext.tsx      # Supabase auth state
│   ├── hooks/
│   │   └── useItems.ts          # Item fetching + category grouping
│   ├── lib/
│   │   ├── supabase.ts          # Supabase client + imageUrl helper
│   │   ├── categories.ts        # Category constants + types
│   │   ├── types.ts             # TypeScript interfaces
│   │   ├── image.ts             # downscale() utility
│   │   ├── removeBg.ts          # Background removal wrapper
│   │   ├── items.ts             # CRUD for wardrobe items
│   │   ├── fits.ts              # Fit CRUD + mixAndMatch algorithm
│   │   ├── events.ts            # Custom event names
│   │   ├── errors.ts            # Error message extraction
│   │   └── labels.ts            # Category display labels
│   ├── pages/
│   │   ├── Login.tsx            # Auth forms
│   │   ├── Upload.tsx           # Add new item
│   │   ├── Wardrobe.tsx         # Gallery + filters + search
│   │   ├── Fits.tsx             # Studio + saved fits
│   │   ├── Profile.tsx          # User profile
│   │   ├── About.tsx
│   │   ├── PrivacyPolicy.tsx
│   │   └── TermsOfService.tsx
│   ├── App.tsx                  # Routes
│   ├── main.tsx                 # Entry point
│   └── index.css                # Tailwind import + custom styles
├── docs/
│   └── getting-started.md       # Full setup guide
├── vercel.json                  # SPA rewrite rules
├── vite.config.ts
└── package.json
```

---

## Key Improvements Over v2

| v2 Issue | v3 Solution |
|----------|-------------|
| remove.bg API key hardcoded | Local background removal, no key needed |
| DB root user, empty password | Supabase managed, anon key only in browser |
| phpinfo.php exposed | Removed entirely |
| tryon.php no auth check | Try On only accesses logged-in user's items |
| Unescaped innerHTML (XSS) | React escapes by default |
| DB errors sent to browser | Generic UI messages, detailed console logs |
| Mix & Match saved instantly | Preview first, then explicit Save |
| JPG/WEBP fallback broke Try On | All stored as PNG |
| No password minimum | Configurable in Supabase Auth settings |

---

## Deployment

### Vercel Configuration (`vercel.json`)
```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```
Enables client-side routing on refresh.

### Environment Variables (Vercel)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

### Supabase Auth URL Configuration
Add Vercel deployment URL to Supabase Auth → URL Configuration → Site URL and Redirect URLs.

---

## Future Extensibility (Documented in getting-started.md)

### 3D Model Generation (AI)
- Add Vercel Function / Supabase Edge Function to proxy AI 3D API (keep key secret)
- Poll for completion (generation takes tens of seconds)
- Store `.glb` in Storage, reference on item record
- Display with `<model-viewer>` or react-three-fiber
- Cap generations per user for cost control

### Cheaper Fallback
- Front/back photo upload with card-flip animation

---

## Development Commands

```bash
npm run dev      # Start dev server
npm run build    # TypeScript check + production build
npm run lint     # oxlint
npm run preview  # Preview production build
```

---

## Dependencies

### Production
- `react`, `react-dom` v19
- `react-router-dom` v7
- `@supabase/supabase-js` v2
- `@imgly/background-removal` v1 + `onnxruntime-web` peer
- `three` v0.187 + DRACOLoader/GLTFLoader/OrbitControls
- `tailwindcss` v4 + `@tailwindcss/vite`

### Development
- `typescript` v7
- `vite` v8 + `@vitejs/plugin-react`
- `oxlint` (fast Rust-based linter)
- `@types/*` packages