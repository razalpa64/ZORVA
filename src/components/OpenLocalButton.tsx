import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FolderOpen, Loader2 } from "lucide-react";
import { openComic } from "../lib/loader";
import { stashLocalComic } from "../lib/localImport";

/**
 * "Open a comic from your device" — reads a local PDF/CBZ/CBR entirely in
 * the browser (nothing is uploaded) and hands it to the book reader.
 */
export default function OpenLocalButton({
  className = "btn-pill",
  label = "Open a comic file",
}: {
  className?: string;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const name = file.name.toLowerCase();
      const kind = name.endsWith(".pdf")
        ? "pdf"
        : name.endsWith(".cbz")
          ? "cbz"
          : name.endsWith(".cbr")
            ? "cbr"
            : null;
      if (!kind) {
        throw new Error("ZORVA reads PDF, CBZ and CBR files — that one isn't any of those.");
      }
      const doc = await openComic(file, kind);
      stashLocalComic(
        doc,
        file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_]+/g, " ")
          .replace(/\s+/g, " ")
          .trim()
      );
      navigate("/read/local");
    } catch (e) {
      setError((e as Error).message || "Could not open that file.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.cbz,.cbr,application/pdf"
        style={{ display: "none" }}
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? <Loader2 size={17} /> : <FolderOpen size={17} />}
        {busy ? "Opening…" : label}
      </button>
      {error && (
        <div className="import-toast error" role="alert">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </>
  );
}
