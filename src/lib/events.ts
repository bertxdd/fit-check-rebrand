export const ITEMS_UPDATED_EVENT = "fit-check:items-updated";
export const OPEN_ADD_ITEM_EVENT = "fit-check:open-add-item";

export function notifyItemsUpdated() {
  window.dispatchEvent(new Event(ITEMS_UPDATED_EVENT));
}
