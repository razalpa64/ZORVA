import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

export interface Crumb {
  label: string;
  to?: string;
}

/** Hierarchy trail (Library › Publisher › Title › Run › Volume). */
export default function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <span key={`${item.label}-${i}`} className="crumb-item">
            {i > 0 && <ChevronRight size={13} className="crumb-sep" aria-hidden />}
            {item.to && !last ? (
              <Link to={item.to} className="crumb-link">
                {item.label}
              </Link>
            ) : (
              <span className={`crumb-current${last ? " is-last" : ""}`} aria-current={last ? "page" : undefined}>
                {item.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
