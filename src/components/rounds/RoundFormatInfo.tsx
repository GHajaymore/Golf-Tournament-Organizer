"use client";
import type { RoundCtx } from "./use-round-ctx";
import { maximumPerHoleLine } from "@/lib/format-maximum-words";

export function RoundFormatInfo({ ctx }: { ctx: RoundCtx }) {
  const { expanded, formatInfoOpen, activeFormat, description } = ctx;
  const maximum = activeFormat ? maximumPerHoleLine(activeFormat.name, ctx.stage.type) : null;
  return (
    <>
{expanded && formatInfoOpen && (
        <div className="text-muted" style={{ fontSize: 13, margin: "-8px 0 0 60px", display: "flex", flexDirection: "column", gap: 4 }}>
          <p style={{ margin: 0 }}>{description}</p>
          {/* The whole description here; its first sentence also sits under
              the Format select. */}
          {activeFormat && (
            <p style={{ margin: 0 }}>
              <b style={{ color: "var(--color-accent-200)" }}>{activeFormat.name}</b> — {activeFormat.desc}
            </p>
          )}
          {/* Team stroke play with more than one ball counting: the Maximum Score form (Rule 21.2b). */}
          {maximum && <p style={{ margin: 0 }}>{maximum}</p>}
        </div>
      )}
    </>
  );
}
