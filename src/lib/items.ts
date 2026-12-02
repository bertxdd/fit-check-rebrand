import { supabase } from "./supabase";
import { downscale } from "./image";
import { removeBg } from "./removeBg";
import { notifyItemsUpdated } from "./events";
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
  return saveProcessedItem(userId, label, category, blob);
}

export async function saveProcessedItem(
  userId: string,
  label: string,
  category: Category,
  blob: Blob
): Promise<Item> {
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
  notifyItemsUpdated();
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
  notifyItemsUpdated();
}
