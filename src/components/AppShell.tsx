import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import NavBar from "./NavBar";
import AddItemModal from "./AddItemModal";
import { useItems } from "../hooks/useItems";
import { OPEN_ADD_ITEM_EVENT } from "../lib/events";

export default function AppShell() {
  const { items } = useItems();
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    const open = () => setAddOpen(true);
    window.addEventListener(OPEN_ADD_ITEM_EVENT, open);
    return () => window.removeEventListener(OPEN_ADD_ITEM_EVENT, open);
  }, []);

  return (
    <div className="app-shell">
      <NavBar itemCount={items.length} onAdd={() => setAddOpen(true)} />
      <main className="page-wrap">
        <Outlet />
      </main>
      {addOpen && <AddItemModal onClose={() => setAddOpen(false)} />}
    </div>
  );
}
