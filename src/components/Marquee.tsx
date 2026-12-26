import { Asterisk } from "lucide-react";

/**
 * Infinite ticker strip (duplicated track for a seamless loop).
 * Pause-on-hover is handled in CSS.
 */
export default function Marquee({
  items,
  accent = false,
  ariaLabel,
}: {
  items: string[];
  accent?: boolean;
  ariaLabel?: string;
}) {
  const row = (keyPrefix: string) => (
    <span className="marquee-item" aria-hidden={keyPrefix === "b"} key={keyPrefix}>
      {items.map((text, i) => (
        <span
          key={i}
          style={{ display: "inline-flex", alignItems: "center", gap: 22 }}
        >
          <span>{text}</span>
          <span className="marquee-star">
            <Asterisk size={18} strokeWidth={2.75} />
          </span>
        </span>
      ))}
    </span>
  );

  return (
    <div
      className={`marquee ${accent ? "on-accent" : ""}`}
      role="presentation"
      aria-label={ariaLabel}
    >
      <div className="marquee-track">
        {row("a")}
        {row("b")}
      </div>
    </div>
  );
}
