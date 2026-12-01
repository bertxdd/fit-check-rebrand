# Fit Check v3

Online closet: upload clothing photos (background removed in the browser), build outfits, mix and match, and save fits.

Stack: React + TypeScript + Vite + Tailwind, Supabase (Auth, Postgres, Storage), Vercel. Full notes are in `docs/getting-started.md`.

## Start

1. Create a Supabase project, then run `supabase/schema.sql` in the SQL Editor.
2. Copy `.env.example` to `.env.local` and fill in your project URL and anon key.
3. In Supabase Auth settings, turn off email confirmation for development and set a minimum password length.
4. Run:

```bash
npm install
npm run dev
```

## Deploy

Push to GitHub, import the repo in Vercel (Vite preset), add the two `VITE_` variables, then add the Vercel URL in Supabase Auth URL configuration.

## Structure

- `src/lib`: Supabase client, upload and background removal, items, fits, Mix & Match
- `src/pages`: Login, Upload, Wardrobe, Fits, TryOn, Profile
- `src/components`: NavBar, ProtectedRoute, OutfitPicker
- `supabase/schema.sql`: tables, Row Level Security, `save_fit` function, storage bucket
