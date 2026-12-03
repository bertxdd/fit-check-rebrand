import { supabase } from "./supabase";
import { downscale } from "./image";
import { removeBg } from "./removeBg";
import { notifyItemsUpdated } from "./events";
import { computeImageHash, extractPalette, type ColorPalette } from "./perceptualHash";
import type { Category } from "./categories";
import type { Item } from "./types";

const HASH_STORAGE_KEY = "fitcheck-item-hashes";
const PALETTE_STORAGE_KEY = "fitcheck-item-palettes";

function getStoredHashes(): Map<string, string> {
  try {
    const stored = localStorage.getItem(HASH_STORAGE_KEY);
    if (stored) {
      const obj = JSON.parse(stored);
      return new Map(Object.entries(obj));
    }
  } catch {}
  return new Map();
}

function saveHash(itemId: string, hash: string) {
  const hashes = getStoredHashes();
  hashes.set(itemId, hash);
  try {
    localStorage.setItem(HASH_STORAGE_KEY, JSON.stringify(Object.fromEntries(hashes)));
  } catch {}
}

function removeHash(itemId: string) {
  const hashes = getStoredHashes();
  hashes.delete(itemId);
  try {
    localStorage.setItem(HASH_STORAGE_KEY, JSON.stringify(Object.fromEntries(hashes)));
  } catch {}
}

function getStoredPalettes(): Map<string, ColorPalette> {
  try {
    const stored = localStorage.getItem(PALETTE_STORAGE_KEY);
    if (stored) {
      const obj = JSON.parse(stored);
      return new Map(Object.entries(obj));
    }
  } catch {}
  return new Map();
}

export function savePalette(itemId: string, palette: ColorPalette) {
  const palettes = getStoredPalettes();
  palettes.set(itemId, palette);
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(Object.fromEntries(palettes)));
  } catch {}
}

function removePalette(itemId: string) {
  const palettes = getStoredPalettes();
  palettes.delete(itemId);
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(Object.fromEntries(palettes)));
  } catch {}
}

export async function getAllHashes(): Promise<Map<string, string>> {
  return getStoredHashes();
}

export async function getAllPalettes(): Promise<Map<string, ColorPalette>> {
  return getStoredPalettes();
}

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
    await supabase.storage.from("wardrobe").remove([path]);
    throw error;
  }
  const item = data as Item;
  
  try {
    const file = new File([blob], "item.png", { type: "image/png" });
    const [hash, palette] = await Promise.all([
      computeImageHash(file),
      extractPalette(file),
    ]);
    saveHash(item.id, hash);
    savePalette(item.id, palette);
  } catch {}

  notifyItemsUpdated();
  return item;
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
  removeHash(item.id);
  removePalette(item.id);
  notifyItemsUpdated();
}
