import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, FileWarning } from "lucide-react";
import { takePendingComic, type PendingComic } from "../lib/localImport";
import { PageCache } from "../lib/pageCache";
import Reader from "../components/Reader";

/**
 * Renders a comic file the user opened from their own device.
 * The file never leaves the browser.
 */
export default function LocalReader() {
  const navigate = useNavigate();
  const [pending] = useState<PendingComic | null>(() => takePendingComic());
  const [cache, setCache] = useState<PageCache | null>(null);

  useEffect(() => {
    if (!pending) return;
    const c = new PageCache(pending.doc, pending.doc.pageCount);
    setCache(c);
    return () => {
      c.dispose();
      pending.doc.dispose();
    };
  }, [pending]);

  if (!pending || !cache) {
    return (
      <div className="page-loading">
        <FileWarning size={34} />
        <p>No comic is open. Pick a PDF, CBZ or CBR file from the library to start reading.</p>
        <button className="back-link" onClick={() => navigate("/library")}>
          <ArrowLeft size={15} /> Back to library
        </button>
      </div>
    );
  }

  return (
    <Reader
      id={`local-${pending.title}`}
      pageCache={cache}
      pageCount={pending.doc.pageCount}
      title={pending.title}
      initialSpread={0}
      onClose={() => navigate("/library")}
    />
  );
}
