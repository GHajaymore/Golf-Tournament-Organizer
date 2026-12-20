"use client";
import { useEffect, useRef, useState } from "react";
import { useStateHere } from "./useStateHere";
import type { ReactNode } from "react";
import { usePendingCard } from "./usePendingCard";
import { CardConflict } from "./CardConflict";
import { HoleByHoleCard } from "./HoleByHoleCard";
import { matchStandingText, resolveMatch, storedMatchStart } from "@/lib/domain/match";
import { matchSideLabels } from "@/lib/domain/match-sides";
import { adoptStored, type CardCell } from "@/lib/domain/card-write";
import { fitCard, matchCardOver, matchCardQuestion, matchCardSender, type MatchCardSave, type QueuedMatchCard } from "@/lib/domain/match-card-base";
import { cardGrossTotal } from "@/lib/domain/card-gross";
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
 * PICKED UP (C3, 12 Dec 2026). In a side's match a partner out of the hole has no score on it, and where whole cards are
 * entered after the round his could never be sent: every hole wanted a score. His card now says Picked up, as the desk's
 * does, and a hole picked up is a hole finished. A singles card has no such press: there the hole is conceded.
 *
 * Shared by the round-code page and the player app, like `MatchKeeper`: each
 * hands in its own save, which answers a refusal in words.
 */
export function MatchStrokeKeeper(props: MatchStrokeKeeperProps) {
  // One ball's card in one match and no other's: see `TapCard` in MatchKeeper.
  return <StrokeCard key={`${props.match.id}:${props.holderId}`} {...props} />;
}

type MatchStrokeKeeperProps = {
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
  save: MatchCardSave<CardCell>;
  otherMatches?: Array<{ href: string; label: string }>;
  next?: ReactNode;
  footer?: ReactNode;
};

function StrokeCard(props: MatchStrokeKeeperProps) {
  const holeCount = props.holes || props.pars.length || 18;
  // The card as the server held it when this was drawn: every hole on it is "Sent".
  const [drawn] = useState<CardCell[]>(() => Array.from({ length: holeCount }, (_, i) => props.card.strokes[i] ?? null));
  // THE SCREEN AND ITS BASE ARE ONE STATE, so they can never be read at different moments. `base` is the card as the
  // server last said it held it: moved on by each accepted save, and the screen takes that card in with it.
  const [screen, setScreen] = useStateHere<{ cells: CardCell[]; base: CardCell[] }>(() => ({
    cells: drawn,
    base: drawn,
  }));
  /** The screen as of this instant, for a refusal that comes back between a press and its render. */
  const now = useRef(screen);
  now.current = screen;
  /** The card the club holds, where somebody else scored a hole this phone also scored: the person is asked. */
  const [theirs, setTheirs] = useStateHere<CardCell[] | null>(null);
  // One sender for the life of the card: it remembers what the server last answered and which holes are its own.
  const [sender] = useState(() => matchCardSender<CardCell>(drawn, holeCount));
  const card = screen.cells;
  const pickedUp = card.map((v) => v === "P");
  const strokes = card.map((v) => (typeof v === "number" ? v : null));
  // A hole picked up is a hole finished, not one still to enter: the server's own rule for a whole card.
  const filled = card.filter((v) => v === "P" || (typeof v === "number" && v > 0)).length;
  // Onto the phone first, to the server a moment later — the queue every card uses. Each queued card carries the
  // read it was BUILT FROM (`QueuedMatchCard`), never the newest one.
  const queue = usePendingCard<QueuedMatchCard<CardCell>>({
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
      if (!res.ok && res.theirs) {
        const { cells } = now.current;
        // A hole put back over this phone's own unheard score is nobody's question: it counts as read, and goes with either answer.
        const read = res.putBack?.(cells, now.current.base) ?? now.current.base;
        now.current = { cells, base: read };
        setScreen(now.current);
        const base = sender.reading(cells, read);
        if (matchCardQuestion({ shown: cells, base, theirs: res.theirs })) {
          setTheirs(res.theirs);
          return "held";
        }
        // Typed to agree while it was out: there is nothing to ask, and the rest goes on from the card as it stands.
        goOn(matchCardOver(adoptStored<CardCell>(cells, base, res.theirs), res.theirs));
        return "gone on";
      }
      if (!res.ok) throw new Error(res.error);
      setTheirs(null);
      // The screen takes in the card the server returned (another phone's hole appears here too) and the base moves on.
      setScreen((s) => ({ cells: res.adopt(s.cells, s.base), base: res.serverHolds ?? s.base }));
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
    const kept = Array.isArray(recovered) ? { strokes: recovered as CardCell[], read: drawn } : recovered;
    const back = Array.from({ length: holeCount }, (_, i) => kept.strokes?.[i] ?? null);
    // Where the club already holds what was entered here, that is what has been read of it.
    const read = fitCard(kept.read ?? drawn, holeCount).map((was, i) => (back[i] === drawn[i] ? drawn[i] : was));
    setScreen({ cells: back, base: read });
    sender.remembers({ ...kept, strokes: back, read: fitCard(kept.read ?? drawn, holeCount) });
    clearRecovered();
    push(sender.copyOf({ strokes: back, read }));
  }, [recovered, clearRecovered, push, setScreen, sender, holeCount, drawn]);

  /** The card to go on with, having read the club's own: on the screen and in the queue in one breath. */
  function goOn(next: QueuedMatchCard<CardCell>) {
    sender.holds(next.read, now.current.base);
    setTheirs(null);
    setScreen({ cells: next.strokes, base: next.read });
    push(sender.copyOf(next));
  }
  /** One hole of this card: a score, picked up, or nothing. */
  function put(hole: number, value: CardCell) {
    const nextCard = Array.from({ length: holeCount }, (_, i) => card[i] ?? null);
    nextCard[hole] = value;
    // The read goes with the card: the base the screen held when this was pressed.
    // Same snapshot as the queued read below: the cells are built on `screen`, so the base is `screen.base`,
    // never the newest (`s.base`), which a save's answer may have moved on since this render.
    setScreen({ cells: nextCard, base: screen.base });
    now.current = { cells: nextCard, base: screen.base };
    // A save still out, or one whose answer was lost, may have changed the hole just put back: the read says so (`reading`).
    queue.push(sender.copyOf({ strokes: nextCard, read: sender.reading(nextCard, screen.base) }));
  }
  const question = theirs && matchCardQuestion({ shown: card, base: sender.reading(card, screen.base), theirs });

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

      {question && (
        <div style={{ marginBottom: 14 }}>
          <CardConflict
            mine={question.mine}
            theirs={question.theirs}
            pars={props.pars}
            firstHole={props.firstHole}
            onKeepMine={() => goOn(question.keep)}
            onTakeTheirs={() => goOn(question.take)}
          />
        </div>
      )}

      <div className="card elev-sm" style={{ gap: 10 }}>
        <div style={{ display: "flex", gap: 14, fontSize: 15, flexWrap: "wrap" }}>
          <span>
            <b>{cardGrossTotal({ strokes, pickedUp, holes: holeCount })?.total ?? "—"}</b> gross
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
          cards={{ me: strokes }}
          pars={props.pars}
          yards={props.yards}
          strokeIndex={props.strokeIndex}
          holes={holeCount}
          firstHole={props.firstHole}
          startHole={props.match.startHole ?? 1}
          onSet={(_id, hole, value) => put(hole, value)}
          {...(props.card.pickUps
            ? { pickedUp: { me: pickedUp }, onPickUp: (_id: string, hole: number, on: boolean) => put(hole, on ? "P" : null) }
            : {})}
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
