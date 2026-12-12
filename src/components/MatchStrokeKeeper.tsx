"use client";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { usePendingCard } from "./usePendingCard";
import { HoleByHoleCard } from "./HoleByHoleCard";
import { matchStandingText, resolveMatch, storedMatchStart } from "@/lib/domain/match";
import { matchSideLabels } from "@/lib/domain/match-sides";
import { fitCard, matchCardSender, type MatchCardSave, type QueuedMatchCard } from "@/lib/domain/match-card-base";
import type { KeptMatch, MatchStrokeCard } from "@/lib/services/match-card";

/**
 * A MATCH KEPT ON STROKE CARDS (2026-10-19) — the other half of Ajay's ruling
 * "provide both options for organizer to decide while setting up". Where the
 * organizer chose stroke cards for a round (`matchKeptBy`), the player enters
 * their own ball's strokes, one hole at a time, on the same grid the medal
 * card uses (`HoleByHoleCard`), and the app works out who won each hole from
 * both cards, shots included. Where the round is tapped, `MatchKeeper` is the
 * card instead; a round is never both.
 *
 * Shared by the round-code page and the player app, like `MatchKeeper`: each
 * hands in its own save, which answers a refusal in words.
 */
export function MatchStrokeKeeper(props: {
  match: KeptMatch;
  card: MatchStrokeCard;
  holes: number;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  firstHole: number;
  voiceEntry?: boolean;
  /** Whole cards only, where the tournament asks for the full round at the end. */
  submitWhole?: boolean;
  stageId: string;
  /** Whose ball this is, for the phone's own copy of the card. */
  holderId: string;
  holderName: string;
  roundLabel?: string;
  eventName?: string;
  /** Answers its refusal in words, and the card as its row holds it after the write (the read-back). */
  save: MatchCardSave;
  otherMatches?: Array<{ href: string; label: string }>;
  next?: ReactNode;
  footer?: ReactNode;
}) {
  const holeCount = props.holes || props.pars.length || 18;
  // The card as the server held it when this was drawn: every hole on it is "Sent".
  const [drawn] = useState(() => Array.from({ length: holeCount }, (_, i) => props.card.strokes[i] ?? null));
  // THE SCREEN AND ITS BASE ARE ONE STATE, so they can never be read at different moments. `base` is the card as the
  // server last said it held it: moved on by each accepted save, and the screen takes that card in with it.
  const [screen, setScreen] = useState<{ cells: (number | null)[]; base: (number | null)[] }>(() => ({
    cells: drawn,
    base: drawn,
  }));
  // One sender for the life of the card: it remembers what the server last answered and which holes are its own.
  const [sender] = useState(() => matchCardSender(drawn, holeCount));
  const card = screen.cells;
  const filled = card.filter((v) => typeof v === "number" && v > 0).length;
  // Onto the phone first, to the server a moment later — the queue every card uses. Each queued card carries the
  // read it was BUILT FROM (`QueuedMatchCard`), never the newest one.
  const queue = usePendingCard<QueuedMatchCard>({
    stageId: props.stageId,
    playerId: `${props.holderId}:${props.match.id}`,
    holding: !!props.submitWhole && filled < holeCount,
    drawnFrom: { strokes: drawn, read: drawn },
    cells: (v) => v.strokes,
    send: async (value) => {
      // Sent with the read it was built on, lifted past this phone's own landed saves (`readAfterOwnSaves`), so a
      // correction pressed while the last save was out is not refused against this phone's own hole.
      const res = await sender({ save: props.save, matchId: props.match.id, value });
      // The server says WHY it refused, and that sentence is shown — at the hole
      // and on the card's line (`usePendingCard().refusal`), not a generic one.
      if (!res.ok) throw new Error(res.error);
      // The screen takes in the card the server returned (another phone's hole appears here too) and the base moves on.
      setScreen((s) => ({ cells: res.adopt(s.cells), base: res.serverHolds ?? s.base }));
      // READ BACK: the card as its row now holds it. Another phone's holes it brought back do not make it unsent.
      return res.serverHolds
        ? { serverHolds: { strokes: res.serverHolds, read: res.serverHolds }, theirsWins: res.theirsWins }
        : "sent";
    },
  });
  const { recovered, clearRecovered, push } = queue;
  useEffect(() => {
    if (!recovered) return;
    // A copy kept by an older build is the strokes alone; its read is the card as drawn.
    const kept = Array.isArray(recovered) ? { strokes: recovered as (number | null)[], read: drawn } : recovered;
    const back = Array.from({ length: holeCount }, (_, i) => kept.strokes?.[i] ?? null);
    setScreen({ cells: back, base: fitCard(kept.read ?? drawn, holeCount) });
    clearRecovered();
    push({ strokes: back, read: fitCard(kept.read ?? drawn, holeCount) });
  }, [recovered, clearRecovered, push, holeCount, drawn]);

  const [sideA, sideB] = matchSideLabels(props.match);
  const padded = Array.from({ length: holeCount }, (_, i) => props.match.holes[i] ?? null);
  const standing = resolveMatch(padded, storedMatchStart(padded, props.match.startHole ?? 1));

  return (
    <>
      <div style={{ marginBottom: 14 }}>
        {(props.roundLabel || props.eventName) && (
          <div className="page-kicker">
            {[props.roundLabel, props.eventName].filter(Boolean).join(" · ")}
          </div>
        )}
        <h1 style={{ fontSize: 22, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
          {props.match.aName} <span className="text-muted" style={{ fontSize: 15 }}>vs</span> {props.match.bName}
        </h1>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
          {props.card.sideBall ? "Your side's card" : "Your own card"}, hole by hole. The app works out who won each
          hole from both cards{props.card.sideBall ? "" : ", shots included"}.
        </p>
      </div>

      <div className="card elev-sm" style={{ gap: 10 }}>
        <div style={{ display: "flex", gap: 14, fontSize: 15, flexWrap: "wrap" }}>
          <span>
            <b>{card.reduce<number>((t, v) => t + (typeof v === "number" ? v : 0), 0) || "—"}</b> gross
          </span>
          <span className="text-muted" style={{ marginLeft: "auto" }}>
            {filled}/{holeCount} holes
          </span>
        </div>

        {/* Where the match stands, worked out from both cards once both are in. */}
        {/* Two lines' room, held: it goes from a sentence to "1 up" when a save answers, above the score keys. */}
        <p role="status" style={{ margin: 0, fontSize: 15, lineHeight: 1.4, minHeight: "2.8em", fontWeight: 600 }}>
          {standing.played === 0
            ? "The match starts once both cards have a hole."
            : standing.complete
              ? `Match over: ${matchStandingText(standing, sideA, sideB)}.`
              : matchStandingText(standing, sideA, sideB)}
        </p>

        <HoleByHoleCard
          players={[{ id: "me", name: props.holderName, shotsOn: (h: number) => props.card.shots[h] ?? 0 }]}
          cards={{ me: card }}
          pars={props.pars}
          yards={props.yards}
          strokeIndex={props.strokeIndex}
          holes={holeCount}
          firstHole={props.firstHole}
          startHole={props.match.startHole ?? 1}
          onSet={(_id, hole, value) => {
            const nextCard = Array.from({ length: holeCount }, (_, i) => card[i] ?? null);
            nextCard[hole] = value;
            // The read goes with the card: the base the screen held when this was pressed.
            // Same snapshot as the queued read below: the cells are built on `screen`, so the base is `screen.base`,
            // never the newest (`s.base`), which a save's answer may have moved on since this render.
            setScreen({ cells: nextCard, base: screen.base });
            queue.push({ strokes: nextCard, read: screen.base });
          }}
          meId="me"
          showVoice={props.voiceEntry ?? true}
          // Where each hole is — on this phone, sent, or not sent — from the queue itself.
          sync={queue.holes}
          refusal={queue.refusal}
        />

        <p role="status" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
          {queue.status.label}
        </p>
        {standing.complete && props.next}
      </div>

      {props.otherMatches && props.otherMatches.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {props.otherMatches.map((o) => (
            <a key={o.href} href={o.href} className="btn btn-secondary">
              {o.label}
            </a>
          ))}
        </div>
      )}
      {!standing.complete && props.next && <div style={{ marginTop: 12 }}>{props.next}</div>}
      {props.footer}
    </>
  );
}
