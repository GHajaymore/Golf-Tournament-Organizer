"use client";
import { useId } from "react";
import { Icon } from "@/components/Icon";
import { START_JOBS } from "@/lib/player-start-here";

/**
 * START HERE: four jobs, one press each. A press opens the topic that answers it (the page owns what "open" does). The words
 * are the jobs' names only; the how stays in `player-help.ts`.
 */
export function PlayerStartHere({ onPick }: { onPick: (topic: string) => void }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="card elev-sm" style={{ padding: "12px 14px", gap: 4, marginBottom: 16 }}>
      <h2 id={id} className="card-title" style={{ fontSize: 16, margin: 0 }}>Start here</h2>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" }}>
        {START_JOBS.map((s) => (
          <li key={s.job}>
            <button
              type="button"
              onClick={() => onPick(s.topic)}
              style={{
                background: "none",
                border: 0,
                padding: 0,
                font: "inherit",
                textAlign: "left",
                cursor: "pointer",
                boxSizing: "border-box",
                width: "100%",
                minHeight: 44,
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 15,
                fontWeight: 600,
                color: "var(--color-text)",
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>{s.job}</span>
              <Icon name="caret-down" className="text-muted" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
