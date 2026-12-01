import { useState, type FormEvent } from "react";
import { useAuth } from "../context/AuthContext";
import { uploadItem } from "../lib/items";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { errorMessage } from "../lib/errors";

export default function Upload() {
  const { session } = useAuth();
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get("image");
    if (!session || !(file instanceof File) || !file.size) return;

    setBusy(true);
    setStatus({ text: "Preparing image..." });
    try {
      await uploadItem(session.user.id, String(f.get("label")).trim(), f.get("category") as Category, file, (p) =>
        setStatus({ text: `Removing background... ${p}% (the first run downloads the model)` })
      );
      form.reset();
      setStatus({ text: "Saved to your wardrobe." });
    } catch (err) {
      setStatus({ text: errorMessage(err), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="max-w-md">
      <h1 className="mb-1 text-2xl font-bold">Add an item</h1>
      <p className="mb-5 text-muted">Upload a photo of one piece. The background is removed on your device.</p>
      <form onSubmit={submit} className="panel grid gap-3">
        <input className="field" name="label" placeholder="Name, e.g. White oversized tee" maxLength={150} required />
        <select className="field" name="category" defaultValue="tshirt">
          {CATEGORIES.map((c) => <option key={c} value={c}>{LABELS[c]}</option>)}
        </select>
        <input className="field" name="image" type="file" accept="image/png,image/jpeg,image/webp" required />
        <button className="btn" disabled={busy}>Save item</button>
        {status && <p role="status" className={`text-sm ${status.error ? "text-danger" : "text-muted"}`}>{status.text}</p>}
      </form>
    </section>
  );
}
