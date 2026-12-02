export const CATEGORIES = [
  "hat", "sweater", "jacket", "hoodie", "tshirt", "short", "socks", "shoes",
  "pants", "skirt", "dress", "coat", "vest", "scarf", "gloves", "belt", "bag", "accessories",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const REQUIRED: Category[] = ["tshirt", "short", "shoes"];
export const OPTIONAL: Category[] = ["hat", "sweater", "jacket", "hoodie", "socks"];

export const MAIN_CATEGORIES: Category[] = ["hat", "sweater", "jacket", "hoodie", "tshirt", "short", "socks", "shoes"];
export const EXTRA_CATEGORIES: Category[] = ["pants", "skirt", "dress", "coat", "vest", "scarf", "gloves", "belt", "bag", "accessories"];
