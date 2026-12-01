export const CATEGORIES = [
  "hat", "sweater", "jacket", "hoodie", "tshirt", "short", "socks", "shoes",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const REQUIRED: Category[] = ["tshirt", "short", "shoes"];
export const OPTIONAL: Category[] = ["hat", "sweater", "jacket", "hoodie", "socks"];
