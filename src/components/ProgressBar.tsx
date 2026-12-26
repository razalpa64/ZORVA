interface Props {
  value: number;
  max: number;
}

/** A slim, refined reading-progress indicator. */
export default function ProgressBar({ value, max }: Props) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="progress-track" aria-label="Reading progress">
      <div className="progress-fill" style={{ width: pct + "%" }} />
    </div>
  );
}
