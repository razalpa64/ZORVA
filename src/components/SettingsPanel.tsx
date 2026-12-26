import { X } from "lucide-react";
import { ReadingMode, Quality, Dir } from "./Reader";

interface Props {
  mode: ReadingMode;
  setMode: (m: ReadingMode) => void;
  quality: Quality;
  setQuality: (q: Quality) => void;
  dir: Dir;
  setDir: (d: Dir) => void;
  bg: "ivory" | "charcoal" | "black" | "neutral";
  setBg: (b: "ivory" | "charcoal" | "black" | "neutral") => void;
  onClose: () => void;
}

const MODES: { id: ReadingMode; label: string }[] = [
  { id: "book", label: "Physical Book" },
  { id: "single", label: "Single Page" },
  { id: "scroll", label: "Continuous Scroll" },
  { id: "minimal", label: "Minimal" },
];

const QUALITIES: { id: Quality; label: string }[] = [
  { id: "realistic", label: "Realistic" },
  { id: "balanced", label: "Balanced" },
  { id: "instant", label: "Instant" },
];

const BGS: { id: "ivory" | "charcoal" | "black" | "neutral"; label: string; swatch: string }[] = [
  { id: "charcoal", label: "Charcoal", swatch: "#15130f" },
  { id: "black", label: "Pure Black", swatch: "#000000" },
  { id: "ivory", label: "Warm Ivory", swatch: "#efe7d8" },
  { id: "neutral", label: "Light Neutral", swatch: "#e7e2d8" },
];

export default function SettingsPanel(props: Props) {
  return (
    <div className="settings-overlay" onClick={props.onClose}>
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
        <header className="settings-head">
          <span className="settings-title">Reading</span>
          <button className="rb-icon" onClick={props.onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <Section label="Mode">
          <Segmented
            options={MODES.map((m) => ({ id: m.id, label: m.label }))}
            value={props.mode}
            onPick={(id) => props.setMode(id as ReadingMode)}
          />
        </Section>

        <Section label="Page animation">
          <Segmented
            options={QUALITIES}
            value={props.quality}
            onPick={(id) => props.setQuality(id as Quality)}
          />
        </Section>

        <Section label="Reading direction">
          <Segmented
            options={[
              { id: "ltr", label: "Left to right" },
              { id: "rtl", label: "Right to left" },
            ]}
            value={props.dir}
            onPick={(id) => props.setDir(id as Dir)}
          />
        </Section>

        <Section label="Background">
          <div className="swatch-row">
            {BGS.map((b) => (
              <button
                key={b.id}
                className={`swatch ${props.bg === b.id ? "is-on" : ""}`}
                onClick={() => props.setBg(b.id)}
                aria-label={b.label}
              >
                <span className="swatch-dot" style={{ background: b.swatch }} />
                <span className="swatch-label">{b.label}</span>
              </button>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="settings-section">
      <div className="settings-section-label">{label}</div>
      {children}
    </div>
  );
}

function Segmented({
  options,
  value,
  onPick,
}: {
  options: { id: string; label: string }[];
  value: string;
  onPick: (id: string) => void;
}) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.id}
          className={`seg ${value === o.id ? "is-on" : ""}`}
          onClick={() => onPick(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
