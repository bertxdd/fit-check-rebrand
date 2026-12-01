# Fit Check v3: Getting Started

Rebuild of Fit Check (v2: HTML, CSS, JS, PHP, MySQL) on a modern stack that can be hosted for free.

The front-end stack follows the BGone background remover (React + Vite + Tailwind + `@imgly/background-removal`). Supabase replaces PHP and MySQL, and Vercel hosts the build.

## 1. Stack

| Layer | v2 | v3 |
|---|---|---|
| UI | HTML + CSS + vanilla JS | React + TypeScript + Tailwind |
| Build tool | none | Vite |
| Routing | separate `.html` pages | React Router |
| Auth | PHP sessions + bcrypt | Supabase Auth |
| Database | MySQL | Supabase Postgres with Row Level Security (RLS) |
| Image storage | `uploads/` folder | Supabase Storage bucket |
| Background removal | remove.bg API (hardcoded key) | `@imgly/background-removal`, runs in the browser |
| Outfit preview | `tryon.php` (GD) | Layered images in the browser |
| Hosting | PHP host | Vercel (static build) |

## 2. Architecture

```
Browser (React app, hosted on Vercel)
   |-- removes the background locally (imgly model, no server)
   |-- talks directly to Supabase with the user's login token
            |-- Auth
            |-- Postgres (RLS limits every query to the logged-in user)
            |-- Storage (wardrobe bucket)
```

There is no custom backend. RLS replaces the `user_id` checks that every PHP file did by hand. A server function is only needed later for the AI 3D feature (section 13), because that API key must stay secret.

## 3. Free tier limits

- **Supabase free:** 500 MB database, 1 GB file storage, 5 GB egress, 2 active projects. Free projects pause after 1 week of inactivity, so open the app before a demo or defense.
- **Vercel Hobby:** free, but for non-commercial personal use only.
- Photos fill 1 GB quickly. The upload code below resizes images before storing them.

## 4. Prerequisites

- A current Node.js LTS version
- A GitHub account
- A Supabase account and a new project
- A Vercel account

## 5. Create the project

```bash
npm create vite@latest fit-check -- --template react-ts
cd fit-check
npm install
npm install @supabase/supabase-js react-router-dom
npm install tailwindcss @tailwindcss/vite
npm install @imgly/background-removal
```

The imgly package needs a matching `onnxruntime-web` peer dependency. Check which version it asks for, then install that version:

```bash
npm info @imgly/background-removal peerDependencies
npm install onnxruntime-web@<version from the command above>
```

`vite.config.ts`:

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
```

`src/index.css` (replace its contents):

```css
@import "tailwindcss";
```

If Vite complains about `onnxruntime-web` or WASM files, compare your `vite.config` with the one in the BGone repo, which already works with this library.

Start the dev server:

```bash
npm run dev
```

## 6. Supabase setup

### 6.1 Environment variables

Create `.env.local` (Vite's default `.gitignore` already excludes it) and an `.env.example` without real values:

```
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-or-publishable-key
```

Use only the anon (publishable) key in the front end. Never put the `service_role` key in this project.

### 6.2 Database schema

Run this in the Supabase SQL Editor. It keeps the v2 design (items, fits, fit_items) with two changes: `shirts` is renamed `items` because it holds every clothing type, and there is no `users` table because Supabase Auth already stores users.

```sql
create type clothing_category as enum
  ('tshirt','short','socks','shoes','hat','sweater','jacket','hoodie');

create table public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 150),
  category clothing_category not null default 'tshirt',
  image_path text not null,
  created_at timestamptz not null default now()
);

create table public.fits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 150),
  created_at timestamptz not null default now()
);

create table public.fit_items (
  id uuid primary key default gen_random_uuid(),
  fit_id uuid not null references public.fits(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  category clothing_category not null,
  unique (fit_id, category)
);

create index idx_items_user on public.items(user_id);
create index idx_fits_user on public.fits(user_id);
create index idx_fit_items_item on public.fit_items(item_id);
```

### 6.3 Row Level Security

```sql
alter table public.items enable row level security;
alter table public.fits enable row level security;
alter table public.fit_items enable row level security;

create policy "items: owner only" on public.items
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "fits: owner only" on public.fits
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "fit_items: owner only" on public.fit_items
  for all to authenticated
  using (
    exists (select 1 from public.fits f
            where f.id = fit_items.fit_id and f.user_id = (select auth.uid()))
  )
  with check (
    exists (select 1 from public.fits f
            where f.id = fit_items.fit_id and f.user_id = (select auth.uid()))
    and exists (select 1 from public.items i
            where i.id = fit_items.item_id and i.user_id = (select auth.uid()))
  );
```

### 6.4 Atomic "save fit" function

v2 saved a fit and its items inside one database transaction. Two separate inserts from the browser would not be atomic, so wrap them in a function. It runs with the caller's permissions, so RLS still applies.

```sql
create or replace function public.save_fit(p_name text, p_items jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_fit_id uuid;
  v_count int;
begin
  if jsonb_array_length(p_items) = 0 then
    raise exception 'At least one item is required';
  end if;

  insert into fits (user_id, name)
  values ((select auth.uid()), p_name)
  returning id into v_fit_id;

  insert into fit_items (fit_id, item_id, category)
  select v_fit_id, i.id, i.category
  from items i
  where i.id in (select value::uuid from jsonb_array_elements_text(p_items));

  get diagnostics v_count = row_count;
  if v_count <> jsonb_array_length(p_items) then
    raise exception 'One or more selected items no longer exist';
  end if;

  return v_fit_id;
end;
$$;
```

The category comes from the item itself, so it cannot be spoofed. The `unique (fit_id, category)` rule still blocks two items of the same category in one fit.

### 6.5 Storage bucket

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wardrobe', 'wardrobe', true, 5242880,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy "wardrobe: upload to own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'wardrobe'
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "wardrobe: delete own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'wardrobe'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
```

Files are stored as `<user_id>/<random>.png`. The bucket is public so images load with a plain URL, which means anyone with an exact URL can view that image. If you want stricter privacy, make the bucket private and use signed URLs instead.

### 6.6 Auth settings

- Email confirmation is on by default. Turn it off while developing, or confirm via email.
- Raise the minimum password length (v2 had no minimum).
- After deploying, add your Vercel URL under Auth URL configuration.

## 7. Project structure

```
fit-check/
├── index.html
├── vite.config.ts
├── vercel.json
├── .env.example
└── src/
    ├── main.tsx
    ├── App.tsx                 routes
    ├── index.css
    ├── lib/
    │   ├── supabase.ts         client
    │   ├── categories.ts       category lists
    │   ├── image.ts            downscale before processing
    │   ├── removeBg.ts         background removal
    │   ├── items.ts            upload, list, delete
    │   ├── fits.ts             list, save, delete, mix and match
    │   └── types.ts
    ├── context/AuthContext.tsx
    ├── components/
    │   ├── NavBar.tsx
    │   ├── ProtectedRoute.tsx
    │   ├── ItemCard.tsx
    │   └── FitCard.tsx
    └── pages/
        ├── Login.tsx           login and register
        ├── Upload.tsx          was home.html
        ├── Wardrobe.tsx        was shirts.html
        ├── Fits.tsx            build, mix and match, saved fits
        ├── TryOn.tsx
        └── Profile.tsx
```

## 8. Core code

### 8.1 Supabase client: `src/lib/supabase.ts`

```ts
import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

export const imageUrl = (path: string) =>
  supabase.storage.from("wardrobe").getPublicUrl(path).data.publicUrl;
```

### 8.2 Types and categories

`src/lib/categories.ts` (this order matches the display order from v2's `list_fits.php`):

```ts
export const CATEGORIES = [
  "hat", "sweater", "jacket", "hoodie", "tshirt", "short", "socks", "shoes",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const REQUIRED: Category[] = ["tshirt", "short", "shoes"];
export const OPTIONAL: Category[] = ["hat", "sweater", "jacket", "hoodie", "socks"];
```

`src/lib/types.ts`:

```ts
import type { Category } from "./categories";

export type Item = {
  id: string;
  label: string;
  category: Category;
  image_path: string;
  created_at: string;
};
```

### 8.3 Auth

`src/context/AuthContext.tsx`:

```tsx
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";

const AuthContext = createContext<{ session: Session | null; loading: boolean }>({
  session: null,
  loading: true,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  return <AuthContext.Provider value={{ session, loading }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
```

`src/components/ProtectedRoute.tsx`:

```tsx
import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectedRoute() {
  const { session, loading } = useAuth();
  if (loading) return <p className="p-6">Loading...</p>;
  return session ? <Outlet /> : <Navigate to="/login" replace />;
}
```

Calls used by the login page, nav bar, and profile page:

```ts
// register: the name is stored in the user's metadata
await supabase.auth.signUp({ email, password, options: { data: { name } } });

// login and logout
await supabase.auth.signInWithPassword({ email, password });
await supabase.auth.signOut();

// profile page: session.user.user_metadata.name, session.user.email, session.user.created_at
```

### 8.4 Resize and background removal

`src/lib/image.ts`:

```ts
export async function downscale(file: Blob, maxSide = 1200): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Resize failed"))), "image/png")
  );
}
```

`src/lib/removeBg.ts` (tries WebGPU, then CPU/WASM, then keeps the original photo):

```ts
import { removeBackground } from "@imgly/background-removal";

export async function removeBg(
  blob: Blob,
  onProgress?: (percent: number) => void
): Promise<{ blob: Blob; removed: boolean }> {
  for (const device of ["gpu", "cpu"] as const) {
    try {
      const out = await removeBackground(blob, {
        device,
        model: "isnet_fp16",
        progress: (_key, current, total) =>
          onProgress?.(Math.round((current / total) * 100)),
      });
      return { blob: out, removed: true };
    } catch (err) {
      console.warn(`Background removal failed on ${device}`, err);
    }
  }
  return { blob, removed: false };
}
```

The first run downloads the model, so show a progress message. Later runs use the browser cache. IMG.LY hosts the model files by default and recommends self-hosting for production (see their README, "Custom Asset Serving").

### 8.5 Items: `src/lib/items.ts`

```ts
import { supabase } from "./supabase";
import { downscale } from "./image";
import { removeBg } from "./removeBg";
import type { Category } from "./categories";
import type { Item } from "./types";

export async function uploadItem(
  userId: string,
  label: string,
  category: Category,
  file: File,
  onProgress?: (percent: number) => void
): Promise<Item> {
  const small = await downscale(file);
  const { blob } = await removeBg(small, onProgress);

  const path = `${userId}/${crypto.randomUUID()}.png`;
  const { error: uploadError } = await supabase.storage
    .from("wardrobe")
    .upload(path, blob, { contentType: "image/png" });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from("items")
    .insert({ user_id: userId, label, category, image_path: path })
    .select()
    .single();
  if (error) {
    await supabase.storage.from("wardrobe").remove([path]); // clean up orphan file
    throw error;
  }
  return data as Item;
}

export async function listItems(): Promise<Item[]> {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as Item[];
}

export async function deleteItem(item: Item) {
  const { error } = await supabase.from("items").delete().eq("id", item.id);
  if (error) throw error;
  await supabase.storage.from("wardrobe").remove([item.image_path]);
}
```

RLS means `listItems()` only ever returns the logged-in user's rows. The category filter on the wardrobe page stays client-side, as in v2.

### 8.6 Fits and Mix & Match: `src/lib/fits.ts`

```ts
import { supabase } from "./supabase";
import { CATEGORIES, REQUIRED, OPTIONAL, type Category } from "./categories";
import type { Item } from "./types";

export type Selection = Partial<Record<Category, Item>>;

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

// Same rules as v2: shirt, shorts, shoes required; others ~40% chance to skip.
export function mixAndMatch(byCategory: Record<Category, Item[]>): Selection {
  const fit: Selection = {};
  for (const c of REQUIRED) {
    if (!byCategory[c].length) throw new Error(`Add at least one ${c} before mixing fits.`);
    fit[c] = pick(byCategory[c]);
  }
  for (const c of OPTIONAL) {
    if (byCategory[c].length && Math.random() >= 0.4) fit[c] = pick(byCategory[c]);
  }
  return fit;
}

export async function saveFit(name: string, selection: Selection) {
  const ids = Object.values(selection).map((item) => item!.id);
  const { error } = await supabase.rpc("save_fit", { p_name: name, p_items: ids });
  if (error) throw error;
}

export async function listFits() {
  const { data, error } = await supabase
    .from("fits")
    .select("id, name, created_at, fit_items(category, items(id, label, image_path))")
    .order("created_at", { ascending: false });
  if (error) throw error;

  // keep the pieces in head-to-toe order
  return (data ?? []).map((fit) => ({
    ...fit,
    fit_items: [...fit.fit_items].sort(
      (a, b) => CATEGORIES.indexOf(a.category as Category) - CATEGORIES.indexOf(b.category as Category)
    ),
  }));
}

export async function deleteFit(id: string) {
  const { error } = await supabase.from("fits").delete().eq("id", id);
  if (error) throw error;
}
```

Mix & Match flow on the Fits page: **Shuffle** shows a preview, **Shuffle again** re-rolls, and **Save this fit** calls `saveFit`. A default name like `Mix & Match <date> <time>` can be pre-filled, as in v2. This fixes v2, which saved the random fit immediately.

### 8.7 Try On

No server needed. Stack the chosen images in a column with negative spacing, like v2's overlap:

```tsx
<div className="mx-auto flex w-64 flex-col items-center -space-y-16">
  {selection.tshirt && <img src={imageUrl(selection.tshirt.image_path)} alt={selection.tshirt.label} />}
  {selection.short && <img src={imageUrl(selection.short.image_path)} alt={selection.short.label} />}
  {selection.shoes && <img src={imageUrl(selection.shoes.image_path)} alt={selection.shoes.label} />}
</div>
```

Adjust the `-space-y-*` value to taste. The same approach can extend to hats, jackets, and the other categories.

### 8.8 Routes: `src/App.tsx`

```tsx
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";
import Login from "./pages/Login";
import Upload from "./pages/Upload";
import Wardrobe from "./pages/Wardrobe";
import Fits from "./pages/Fits";
import TryOn from "./pages/TryOn";
import Profile from "./pages/Profile";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<Upload />} />
            <Route path="/wardrobe" element={<Wardrobe />} />
            <Route path="/fits" element={<Fits />} />
            <Route path="/try-on" element={<TryOn />} />
            <Route path="/profile" element={<Profile />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
```

React escapes text by default, so item labels and fit names render safely. This removes the v2 `innerHTML` XSS problem as long as you never use `dangerouslySetInnerHTML`.

## 9. Deploy to Vercel

1. Add `vercel.json` so page refreshes work with React Router:

   ```json
   { "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
   ```

2. Push the project to GitHub.
3. In the Vercel dashboard, import the repo. The Vite preset is detected automatically.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under Environment Variables.
5. Deploy, then add the Vercel URL to Supabase Auth URL configuration.

## 10. Migration map from v2

| v2 file | v3 replacement |
|---|---|
| `controller/register.php`, `login.php`, `logout.php`, `session.php`, `current_user.php` | Supabase Auth + `AuthContext` |
| `controller/upload_shirt.php` | `uploadItem()` in `lib/items.ts` |
| `controller/list_shirts.php`, `delete_shirt.php` | `listItems()`, `deleteItem()` |
| `controller/save_fit.php` | `save_fit` SQL function via `saveFit()` |
| `controller/list_fits.php`, `delete_fit.php` | `listFits()`, `deleteFit()` |
| `controller/tryon.php` | Layered images in `TryOn.tsx` |
| `controller/db.php`, `phpinfo.php` | Removed |
| `model/*.js` | React pages and `lib/` functions |
| `u793073111_fitcheck.sql` | SQL in section 6 |

Existing v2 data (users and images) does not carry over automatically. For a project at this stage, starting fresh is the simplest option.

## 11. Issues from the v2 review and how v3 handles them

| v2 issue | v3 |
|---|---|
| remove.bg key hardcoded | No key exists. Background removal is local. |
| DB root user, empty password | Supabase-managed credentials, anon key only in the browser |
| `phpinfo.php` exposed | Removed |
| `tryon.php` had no auth check | Try On only uses the logged-in user's own items |
| Unescaped `innerHTML` | React escapes by default |
| DB errors sent to the browser | Show a generic message in the UI, log details to the console |
| Mix & Match saved instantly | Preview first, then Save |
| JPG/WEBP fallback broke Try On | All stored images are PNG |
| No password minimum | Set in Supabase Auth settings |

## 12. Build order

1. Vite + Tailwind project, Supabase client, `.env.local`.
2. Run the SQL (schema, RLS, function, bucket).
3. Auth pages: register, login, logout, protected routes, profile.
4. Upload page: resize, background removal, upload, progress message.
5. Wardrobe page: grid, category filter, delete.
6. Fits page: manual builder, Mix & Match preview, save, saved list, delete.
7. Try On page.
8. Deploy to Vercel and test on a phone.
9. Optional polish: dark mode, PWA, and the refine brush from BGone (ask your friend first).

## 13. Later: 3D viewer (optional)

Test before building. Image-to-3D APIs work best on clear, well-lit photos from a straightforward angle. A single flat photo of a shirt gives no information about the back, so results can look thin or warped. Try 5 to 10 real wardrobe photos on a free tier first.

If the results are good enough:

1. Add a Vercel function in an `api/` folder (or a Supabase Edge Function) that holds the provider's API key. Never call the provider from the browser.
2. The function checks the user's login token, submits the image to the provider, and returns a job id. Generation takes tens of seconds, so the app polls for the result instead of waiting on one request.
3. Save the finished `.glb` file in a Supabase Storage bucket and record its path on the item, so each model is generated once.
4. Show it with Google's `<model-viewer>` component or react-three-fiber.
5. Generate on demand with a "View in 3D" button and cap generations per user to control cost.

A cheaper fallback with no AI: let users upload a front and back photo and flip between them with a card-turn animation.

## 14. Credits and licensing

- The background removal approach comes from the BGone project. Ask its author before copying any of their code, and credit them in your README.
- `@imgly/background-removal` is free under the AGPL license, and IMG.LY offers other licensing on request. That is fine for a class project. Review the terms again if Fit Check ever becomes a commercial product (Vercel Hobby would also need to change to Pro at that point).
