import type { ReactNode } from "react";

/**
 * The card: a paper surface, a 12px radius and a hairline rule (design C, The
 * Scorecard). Drawn only under `[data-look="card"]`; invisible until C1 sets it.
 */
export function RuledCard({
  as: Tag = "section",
  className = "",
  children,
  ...aria
}: {
  as?: "section" | "div" | "article";
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-busy"?: boolean;
}) {
  return (
    <Tag className={`c-card${className ? ` ${className}` : ""}`} {...aria}>
      {children}
    </Tag>
  );
}
