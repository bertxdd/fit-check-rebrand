import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

export const imageUrl = (path: string) =>
  supabase.storage.from("wardrobe").getPublicUrl(path).data.publicUrl;
