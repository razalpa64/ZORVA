import { useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { processCoverFile, isUsableImageUrl } from "../../lib/coverUpload";

export interface CoverFieldProps {
  label: string;
  /** Current image URL / data URL / null. */
  value: string | null;
  onChange: (v: string | null) => void;
  /** e.g. "Comic cover (2:3)" */
  hint?: string;
  /** Entity name for alt text/preview label. */
  name?: string;
}

/**
 * Cover/banner editor: preview, paste-URL, or upload a file
 * (downscaled, stored via Supabase Storage `covers` bucket when
 * available, else an inline data URL). Never generates placeholder art.
 */
export default function CoverField({ label, value, onChange, hint, name }: CoverFieldProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [urlText, setUrlText] = useState("");

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const url = await processCoverFile(file);
      onChange(url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const applyUrl = () => {
    const v = urlText.trim();
    if (!v) return;
    if (!isUsableImageUrl(v)) {
      setError("Paste an http(s) image URL, or upload a file.");
      return;
    }
    setError("");
    onChange(v);
    setUrlText("");
  };

  return (
    <div className="field cover-field">
      <span className="field-label">{label}</span>
      <div className="cover-field-row">
        <div className="cover-field-preview" aria-hidden={!value}>
          {value && isUsableImageUrl(value) ? (
            <img src={value} alt={name || label} />
          ) : (
            <span>{name || "No image"}</span>
          )}
        </div>
        <div className="cover-field-actions">
          <button
            type="button"
            className="dash-action"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            <ImagePlus size={14} /> {busy ? "Processing…" : "Upload image"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          {value && (
            <button type="button" className="dash-action" onClick={() => onChange(null)}>
              <X size={14} /> Remove
            </button>
          )}
          <div className="cover-field-url">
            <input
              value={urlText}
              onChange={(e) => setUrlText(e.target.value)}
              placeholder="…or paste an image URL"
              onKeyDown={(e) => e.key === "Enter" && applyUrl()}
              aria-label={`${label} image URL`}
            />
            <button type="button" className="dash-action" onClick={applyUrl} disabled={!urlText.trim()}>
              Use URL
            </button>
          </div>
        </div>
      </div>
      {hint && <span className="field-hint">{hint}</span>}
      {error && <span className="field-hint field-error">{error}</span>}
    </div>
  );
}
