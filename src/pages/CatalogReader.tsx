import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, FileWarning } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  getCatalog,
  getIssueById,
  addHistory,
  trackActivity,
} from "../lib/data";
import { fetchDriveFile } from "../lib/drive";
import { detectComicKind, openComic } from "../lib/loader";
import { PageCache } from "../lib/pageCache";
import { ComicDocument } from "../lib/comicSource";
import Reader from "../components/Reader";

/**
 * Opens a single catalog issue in the reader. The file is fetched from
 * Google Drive via the backend proxy and decoded with the same pipeline as
 * user-imported local files (PDF / CBR / CBZ). Progress is saved to the
 * user's reading_progress and history.
 */
export default function CatalogReader() {
  const { issueId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [doc, setDoc] = useState<ComicDocument | null>(null);
  const [cache, setCache] = useState<PageCache | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState("Retrieving from Google Drive");
  const [progress, setProgress] = useState<{ loaded: number; total?: number } | null>(null);

  useEffect(() => {
    (async () => {
      const c = await getCatalog();
      setCatalog(c);
      const issue = getIssueById(c, issueId || "");
      if (!issue) {
        setError("Issue not found.");
        setLoading(false);
        return;
      }
      if (!issue.fileAsset?.externalFileId) {
        setError(
          "No file is connected to this issue yet. When an admin links a Google Drive file, it will open right here."
        );
        setLoading(false);
        return;
      }
      try {
        let lastShown = 0;
        const blob = await fetchDriveFile(
          issue.fileAsset?.externalFileId || "",
          issue.fileAsset?.originalFilename || "comic",
          (loaded, total) => {
            // Throttle re-renders: only repaint roughly once per MB.
            if (loaded - lastShown >= 1024 * 1024 || loaded === total) {
              lastShown = loaded;
              setProgress({ loaded, total });
            }
          }
        );
        setPhase("Opening the comic…");
        const kind = await detectComicKind(blob);
        const opened = await openComic(blob, kind);
        setDoc(opened);
        setCache(new PageCache(opened, opened.pageCount));
        if (user) {
          addHistory(user.id, {
            issue_id: issue.id,
            title_snapshot: issue.issueTitle,
            page: 0,
          });
          trackActivity(user.id, { eventType: "opened", titleId: issueSeriesTitleId(c, issue.seriesId) });
        }
      } catch (e) {
        setError((e as Error).message);
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issueId]);

  // cleanup
  useEffect(() => {
    return () => {
      doc?.dispose();
      cache?.dispose();
    };
  }, [doc, cache]);

  if (loading) {
    const mb = (n: number) =>
      `${(n / 1048576).toFixed(n >= 100 * 1048576 ? 0 : 1)} MB`;
    const suffix = progress
      ? progress.total
        ? ` — ${mb(progress.loaded)} / ${mb(progress.total)} (${Math.min(100, Math.round((progress.loaded / progress.total) * 100))}%)`
        : progress.loaded > 0
          ? ` — ${mb(progress.loaded)} downloaded…`
          : ""
      : "";
    return (
      <div className="page-loading">
        {phase}
        {suffix}
      </div>
    );
  }
  if (error || !doc || !cache) {
    return (
      <div className="page-loading">
        <FileWarning size={34} />
        <p>{error || "Could not open this issue."}</p>
        <button className="back-link" onClick={() => navigate(-1)}>
          <ArrowLeft size={15} /> Back
        </button>
      </div>
    );
  }

  const issue = getIssueById(catalog!, issueId!);
  return (
    <Reader
      id={`issue-${issueId}`}
      pageCache={cache}
      pageCount={doc.pageCount}
      title={issue?.issueTitle || "Issue"}
      initialSpread={0}
      onClose={() => navigate(-1)}
    />
  );
}

function issueSeriesTitleId(c: Catalog, seriesId: string): string | undefined {
  const s = c.series.find((x) => x.id === seriesId);
  return s?.titleId;
}
