import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { useAuth } from "../context/AuthContext";
import { CATEGORIES, type Category } from "../lib/categories";
import { LABELS } from "../lib/labels";
import { downscale } from "../lib/image";
import { removeBg } from "../lib/removeBg";
import { saveProcessedItem } from "../lib/items";
import { errorMessage } from "../lib/errors";

type Props = { onClose: () => void };

export default function AddItemModal({ onClose }: Props) {
  const { session } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef(0);
  const originalUrlRef = useRef("");
  const cutoutUrlRef = useRef("");
  const [file, setFile] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState("");
  const [cutoutUrl, setCutoutUrl] = useState("");
  const [cutout, setCutout] = useState<Blob | null>(null);
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState<Category>("tshirt");
  const [processing, setProcessing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => () => {
    tokenRef.current += 1;
    if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
    if (cutoutUrlRef.current) URL.revokeObjectURL(cutoutUrlRef.current);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  async function prepare(selected: File | undefined) {
    const token = ++tokenRef.current;
    setProcessing(false);
    if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
    if (cutoutUrlRef.current) URL.revokeObjectURL(cutoutUrlRef.current);
    originalUrlRef.current = "";
    cutoutUrlRef.current = "";
    setOriginalUrl("");
    setCutoutUrl("");
    setFile(null);
    setCutout(null);
    setProgress(0);
    setStatus(null);
    if (!selected) return;
    setFile(selected);
    originalUrlRef.current = URL.createObjectURL(selected);
    setOriginalUrl(originalUrlRef.current);
    setProcessing(true);
    setStatus({ text: "Preparing your cutout in this browser…" });
    try {
      const small = await downscale(selected);
      const result = await removeBg(small, (percent) => {
        if (token === tokenRef.current) setProgress(percent);
      });
      if (token !== tokenRef.current) return;
      setCutout(result.blob);
      cutoutUrlRef.current = URL.createObjectURL(result.blob);
      setCutoutUrl(cutoutUrlRef.current);
      setStatus({
        text: result.removed ? "Cutout ready to review." : "Background removal wasn’t available; the original image is ready to save.",
        error: !result.removed,
      });
    } catch (error) {
      if (token === tokenRef.current) setStatus({ text: errorMessage(error), error: true });
    } finally {
      if (token === tokenRef.current) setProcessing(false);
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    void prepare(event.target.files?.[0]);
    event.currentTarget.value = "";
  }

  function onDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    void prepare(event.dataTransfer.files[0]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !cutout || !label.trim()) return;
    setBusy(true);
    setStatus({ text: "Saving to your wardrobe…" });
    try {
      await saveProcessedItem(session.user.id, label.trim(), category, cutout);
      onClose();
    } catch (error) {
      setStatus({ text: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onClose();
    }}>
      <section className="add-modal" role="dialog" aria-modal="true" aria-labelledby="add-item-title">
        <div className="modal-header">
          <div>
            <p className="eyebrow">THE DIGITAL WARDROBE</p>
            <h2 className="serif-title" id="add-item-title">Add a piece</h2>
          </div>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}>×</button>
        </div>
        <form className="add-form" onSubmit={submit}>
          <div className="upload-preview-row">
            <input ref={inputRef} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={onFileChange} aria-label="Choose a garment photo" tabIndex={-1} />
            <button
              className={`drop-zone ${file ? "has-file" : ""}`}
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(event) => event.preventDefault()}
              onDrop={onDrop}
            >
              {originalUrl ? (
                <img className="preview-image" src={originalUrl} alt="Original garment photo" />
              ) : (
                <span className="drop-copy"><span className="upload-symbol">↑</span><strong>Drop a piece here</strong><small>or browse your photos · PNG, JPG, WEBP</small></span>
              )}
            </button>
            <div className="cutout-preview">
              <span className="preview-label">BACKGROUND REMOVAL</span>
              <div className="checkerboard">
                {cutoutUrl ? <img className="preview-image" src={cutoutUrl} alt="Background-removed garment preview" /> : <span className="preview-empty">{processing ? `${progress}%` : "Cutout preview"}</span>}
              </div>
            </div>
          </div>
          <div className="add-fields">
            <label className="form-label" htmlFor="item-name">Piece name</label>
            <input id="item-name" className="field" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. Tailored wool blazer" maxLength={150} required />
            <span className="form-label" id="item-category-label">Category</span>
            <div className="category-pills" role="group" aria-labelledby="item-category-label">
              {CATEGORIES.map((itemCategory) => (
                <button key={itemCategory} type="button" className={`category-pill ${category === itemCategory ? "selected" : ""}`} onClick={() => setCategory(itemCategory)}>
                  {LABELS[itemCategory]}
                </button>
              ))}
            </div>
          </div>
          {status && <p className={`form-message ${status.error ? "error" : ""}`} role="status">{status.text}</p>}
          <div className="modal-footer">
            <span className="privacy-note">Photos are processed on your device.</span>
            <button className="btn" type="submit" disabled={!cutout || processing || busy || !label.trim()}>
              {busy ? "Saving…" : "Save to Wardrobe"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
