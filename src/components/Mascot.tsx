/**
 * Animated comic mascots (original ZORVA characters).
 *
 * The artwork was generated on a green screen, chroma-keyed to
 * transparent WebP cutouts, and is animated purely with CSS transforms
 * (bobbing, tilting, speech-bubble pops). Everything is decorative
 * (aria-hidden) and automatically stills under prefers-reduced-motion.
 */

const SOURCES = {
  hero: "/characters/zorva-hero.webp",
  sidekick: "/characters/zorva-sidekick.webp",
} as const;

export type MascotVariant = keyof typeof SOURCES;

export default function Mascot({
  variant = "hero",
  bubble,
  className = "",
  eager = false,
}: {
  variant?: MascotVariant;
  /** Optional comic speech-bubble text. */
  bubble?: string;
  className?: string;
  eager?: boolean;
}) {
  return (
    <span
      className={`mascot mascot-${variant} ${className}`.trim()}
      aria-hidden="true"
    >
      {bubble && <span className="speech-bubble">{bubble}</span>}
      <img
        className="mascot-img"
        src={SOURCES[variant]}
        alt=""
        width={variant === "hero" ? 596 : 703}
        height={variant === "hero" ? 1150 : 1000}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
      />
    </span>
  );
}
