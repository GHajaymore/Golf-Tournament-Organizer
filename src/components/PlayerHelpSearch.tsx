"use client";
import { useId, useMemo, useState } from "react";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { helpSearchSaid, searchPlayerHelp } from "@/lib/player-help-search";
import type { PlayerHelpTopic } from "@/lib/player-help";

/**
 * The box at the top of /me/help. Typing IS the search (no Search button), it answers on the phone with no
 * request, and an empty box draws nothing but itself, so the page below is the page as it was. Words in text
 * tokens only; the box is 44 px tall with 16 px text so a phone does not zoom on focus.
 * `opens` is each topic's "Open …" name, worked out on the server (`screenName`), keyed by topic id.
 */
export function PlayerHelpSearch({ topics, opens }: { topics: readonly PlayerHelpTopic[]; opens: Record<string, string> }) {
  const id = useId();
  const [q, setQ] = useState("");
  const asked = q.trim().length >= 2;
  const hits = useMemo(() => searchPlayerHelp(topics, q), [topics, q]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, margin: "0 0 16px", minWidth: 0 }}>
      <label htmlFor={id} style={{ fontSize: 14, fontWeight: 600 }}>
        Search Help
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <Icon name="magnifying-glass" className="text-muted" />
        <input
          id={id}
          type="search"
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
          style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: 16 }}
        />
      </div>
      <div role="status" aria-live="polite" style={{ fontSize: 14 }}>
        {asked && <span>{helpSearchSaid(hits.length, q)}</span>}
      </div>
      {asked && hits.length > 0 && (
        <ul data-testid="help-hits" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {hits.map((h) => (
            <li key={h.id} className="card elev-sm" style={{ padding: "10px 14px", minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>{h.question}</div>
              <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.5 }}>{h.line}</p>
              <Link href={h.href} className="btn btn-secondary" style={{ marginTop: 10, minHeight: 44 }}>
                Open {opens[h.id]} <Icon name="arrow-right" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
