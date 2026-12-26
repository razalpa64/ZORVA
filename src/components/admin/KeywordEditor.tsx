import { useId, useMemo, useState } from "react";
import { Plus, Sparkles, X } from "lucide-react";
import { dedupeKeywords, normalizeKeywordName } from "../../lib/keywords";

export interface KeywordEditorProps {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  /** Smart auto-generated suggestions for this entity. */
  suggestions?: string[];
  /** Existing registry names for autocomplete. */
  registry?: string[];
}

/**
 * Keyword chips editor with autocomplete and one-click smart
 * suggestions. Dedupe is by slug everywhere ("Doctor Doom" ≢
 * "doctor  doom" as separate keywords).
 */
export default function KeywordEditor({
  label,
  value,
  onChange,
  suggestions = [],
  registry = [],
}: KeywordEditorProps) {
  const [text, setText] = useState("");
  const listId = useId();

  const currentSlugs = useMemo(
    () => new Set(value.map((v) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-"))),
    [value]
  );
  const freshSuggestions = useMemo(
    () =>
      dedupeKeywords(suggestions).filter(
        (s) => !currentSlugs.has(s.toLowerCase().replace(/[^a-z0-9]+/g, "-"))
      ),
    [suggestions, currentSlugs]
  );

  const add = (raw: string) => {
    const name = normalizeKeywordName(raw);
    if (!name) return;
    onChange(dedupeKeywords([...value, name]));
    setText("");
  };
  const remove = (name: string) =>
    onChange(value.filter((v) => v.toLowerCase() !== name.toLowerCase()));

  return (
    <div className="field kw-editor">
      <span className="field-label">{label}</span>
      {value.length > 0 ? (
        <div className="kw-chips">
          {value.map((k) => (
            <span key={k} className="kw-chip">
              {k}
              <button type="button" onClick={() => remove(k)} aria-label={`Remove keyword ${k}`}>
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <span className="field-hint">No keywords yet — search works best with a few.</span>
      )}

      <div className="kw-add-row">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add keyword (e.g. Battleworld)"
          list={listId}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            }
          }}
          aria-label="New keyword"
        />
        <datalist id={listId}>
          {[...freshSuggestions, ...registry].map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button type="button" className="dash-action" onClick={() => add(text)} disabled={!text.trim()}>
          <Plus size={14} /> Add
        </button>
      </div>

      {freshSuggestions.length > 0 && (
        <div className="kw-suggest">
          <span className="field-hint">
            <Sparkles size={12} style={{ verticalAlign: "-2px" }} /> Smart suggestions:
          </span>
          <div className="kw-chips">
            {freshSuggestions.map((s) => (
              <button key={s} type="button" className="kw-chip kw-chip-suggest" onClick={() => add(s)}>
                + {s}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="dash-action"
            onClick={() => onChange(dedupeKeywords([...value, ...freshSuggestions]))}
          >
            Add all smart keywords
          </button>
        </div>
      )}
    </div>
  );
}
