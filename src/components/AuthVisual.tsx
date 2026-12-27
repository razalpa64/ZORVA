import { Asterisk, ArrowUpRight } from "lucide-react";
import Marquee from "./Marquee";
import Mascot from "./Mascot";

/**
 * Editorial left panel for auth pages: ink-dark slab, massive type,
 * a slowly spinning asterisk and a ticker along the bottom edge.
 */
export default function AuthVisual({
  title,
  quote,
  sticker,
}: {
  title: React.ReactNode;
  quote: React.ReactNode;
  sticker: string;
}) {
  return (
    <div className="auth-visual on-dark">
      <div className="auth-brand">
        <span className="auth-brand-mark">
          Zorva<span style={{ color: "var(--accent)" }}>✳</span>
        </span>
        <span className="sticker st-sky" style={{ transform: "rotate(3deg)" }}>
          Est. reading time: yours
        </span>
      </div>

      <div>
        <span className="auth-star-spin" aria-hidden="true">
          <Asterisk size={300} strokeWidth={1.2} />
        </span>
        <h2 className="auth-visual-title">{title}</h2>
        <div style={{ marginTop: 26 }}>
          <span className="sticker st-orange auth-visual-sticker">
            {sticker} <ArrowUpRight size={13} strokeWidth={3} />
          </span>
        </div>
        <blockquote className="auth-quote">{quote}</blockquote>
      </div>

      <Mascot
        variant="sidekick"
        className="auth-mascot"
        bubble="Your shelf is on!"
        eager
      />

      <div className="auth-visual-foot">
        <Marquee
          accent
          items={["Read it like a book", "Good looks included", "No funny business"]}
        />
      </div>
    </div>
  );
}
