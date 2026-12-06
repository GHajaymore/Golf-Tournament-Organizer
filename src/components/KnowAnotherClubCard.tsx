"use client";
import { useState, useTransition } from "react";
import { dismissKnowAnotherClub } from "@/app/actions/know-another-club";
import { KNOW_ANOTHER_CLUB_WORDS as WORDS } from "@/lib/domain/know-another-club";
import { TourneyHQCodeButton } from "./TourneyHQCodeButton";

/**
 * "Know another club? Show them this code." The one-time card on a completed event's home, for its organizer.
 * The code is `TourneyHQCodeButton` (the glyph that opens the real code). Dismiss goes away for good: the
 * server keeps it on the person, and the card leaves at once without waiting for the page.
 */
export function KnowAnotherClubCard() {
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (gone) return null;
  return (
    <div className="card elev-sm" data-know-another-club="" style={{ marginBottom: 16, display: "flex", flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 200px", minWidth: 0 }}>
        <div style={{ fontWeight: 700 }}>{WORDS.title}</div>
        <div className="text-muted">{WORDS.body}</div>
        {error && (
          <p role="status" style={{ margin: "4px 0 0", fontSize: 14 }}>
            {error}
          </p>
        )}
      </div>
      <TourneyHQCodeButton />
      <button
        type="button"
        className="btn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await dismissKnowAnotherClub();
            if (res.ok) setGone(true);
            else setError(res.error ?? "Could not dismiss that. Try again.");
          })
        }
      >
        {WORDS.dismiss}
      </button>
    </div>
  );
}
