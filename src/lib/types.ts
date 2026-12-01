import type { Category } from "./categories";

export type Item = {
  id: string;
  label: string;
  category: Category;
  image_path: string;
  created_at: string;
};
