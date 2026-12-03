import { useState, type FormEvent, useCallback } from "react";
import { useAuth } from "../context/AuthContext";
import { uploadItem, getAllHashes } from "../lib/items";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { errorMessage } from "../lib/errors";
import { checkForDuplicates } from "../lib/perceptualHash";

export default function Upload() {
  const { session } = useAuth();
  const [status, setStatus] = useState<{ text: string; error?: boolean; duplicate?: boolean; similarItemId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [duplicateCheck, setDuplicateCheck] = useState<{ show: boolean; similarItemId?: string; distance?: number } | null>(null);
  const [pendingUpload, setPendingUpload] = useState<{ label: string; category: Category; file: File } | null>(null);

  const confirmDuplicateUpload = useCallback(async () => {
    if (!pendingUpload || !session) return;
    const { label, category, file } = pendingUpload;
    setDuplicateCheck(null);
    setBusy(true);
    setStatus({ text: "Preparing image..." });
    try {
      await uploadItem(session.user.id, label, category, file, (p) =>
        setStatus({ text: `Removing background... ${p}% (the first run downloads the model)` })
      );
      setStatus({ text: "Saved to your wardrobe." });
    } catch (err) {
      setStatus({ text: errorMessage(err), error: true });
    } finally {
      setBusy(false);
      setPendingUpload(null);
    }
  }, [pendingUpload, session]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get("image");
    if (!session || !(file instanceof File) || !file.size) return;

    setBusy(true);
    setStatus({ text: "Checking for duplicates..." });

    try {
      const hashes = await getAllHashes();
      const result = await checkForDuplicates(file, hashes);
      
      if (result.isDuplicate && result.similarItemId) {
        setDuplicateCheck({ show: true, similarItemId: result.similarItemId, distance: result.distance });
        setPendingUpload({
          label: String(f.get("label")).trim(),
          category: f.get("category") as Category,
          file,
        });
        setStatus({ text: `Similar item detected (${result.distance}% different).`, duplicate: true });
        setBusy(false);
        return;
      }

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
        {status && <p role="status" className={`text-sm ${status.error ? "text-danger" : status.duplicate ? "text-warning" : "text-muted"}`}>{status.text}</p>}
        {duplicateCheck && (
          <div className="duplicate-warning">
            <p className="dup-text">This looks similar to an existing item (Hamming distance: {duplicateCheck.distance}).</p>
            <div className="dup-actions">
              <button type="button" className="btn-secondary" onClick={() => { setDuplicateCheck(null); setPendingUpload(null); setStatus(null); }}>Cancel</button>
              <button type="button" className="btn" onClick={confirmDuplicateUpload}>Save Anyway</button>
            </div>
          </div>
        )}
      </form>
    </section>
  );
}
