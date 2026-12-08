import type { CSSProperties, ReactNode } from "react";

export interface CardFact {
  label: string;
  value: ReactNode;
}

/**
 * The facts row: small-caps label over a tabular figure, ruled between cells.
 * The cells are handed in; nothing is looked up here. An unknown is drawn as
 * "—" by the caller, in the same cell.
 */
export function CardFacts({ facts, last = false }: { facts: readonly CardFact[]; last?: boolean }) {
  return (
    <dl className={`c-facts${last ? " last" : ""}`} style={{ "--c-cols": facts.length } as CSSProperties}>
      {facts.map((f) => (
        <div key={f.label}>
          <dt className="c-lab">{f.label}</dt>
          <dd className="c-fig">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
