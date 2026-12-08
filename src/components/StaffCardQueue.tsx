"use client";
import { useEffect, useRef, useState } from "react";
import { usePendingCard, type PendingCard } from "./usePendingCard";
import type { KeptLine, SendOutcome, SyncStatus } from "@/lib/domain/pending-card";

/**
 * ONE CARD ON ITS WAY TO THE CLUB, kept on this phone first — the staff screens' use of
 * `usePendingCard`, the same queue the player's own card and a marker's partners use
 * (`PartnerQueue` in GroupScoring), so "kept on the phone until the server has it" is one rule.
 * The stroke card (`StrokePlayEntry`) keeps one per player; the match card (`ScoreEntryClient`)
 * one per match's holes and one per side's gross card.
 *
 * Renders nothing. A hook cannot run in a loop, so each card the phone holds gets one of these,
 * and ONLY those: a field of 144 mounts none until somebody saves a card or the phone is found
 * holding a copy from before.
 *
 * `outgoing` is the card to send; a new `seq` is a new hand-over. The queue is written to the
 * device in the same step it is handed the card (`push`), and `reached` tells the screen when
 * that has happened, so the line under the card is never "Saved." for a card the queue has not
 * yet been given.
 *
 * `send` is the screen's own save, handed to the queue as its send: it answers what the server
 * holds, `"held"` for a chooser, or throws — and a throw with no signal is kept and retried.
 */
export function StaffCardQueue<T>({
  stageId,
  cardKey,
  drawnFrom,
  outgoing,
  cells,
  debounceMs = 0,
  send,
  report,
  registry,
}: {
  stageId: string;
  /** Whose card, as the phone files it (`pendingKey`): a player's id, or the match card's own key. */
  cardKey: string;
  /** The card as the server held it when this screen was drawn. */
  drawnFrom: T | null;
  outgoing: { seq: number; value: T } | undefined;
  cells: (value: T) => readonly unknown[];
  /** 0 for a deliberate Save; the queue's own pause for a card that saves on every tap. */
  debounceMs?: number;
  send: (value: T, queue: PendingCard<T>) => Promise<SendOutcome<T>>;
  report: (cardKey: string, status: SyncStatus, recovered: T | null, seq: number) => void;
  registry: { current: Record<string, PendingCard<T>> };
}) {
  const me = useRef<PendingCard<T> | null>(null);
  const queue = usePendingCard<T>({
    stageId,
    playerId: cardKey,
    voice: "staff",
    drawnFrom,
    cells,
    debounceMs,
    send: (value) => send(value, me.current as PendingCard<T>),
  });
  me.current = queue;

  const [reached, setReached] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    registry.current[cardKey] = queue;
  });
  useEffect(() => {
    if (!outgoing || outgoing.seq === last.current) return;
    last.current = outgoing.seq;
    queue.push(outgoing.value);
    setReached(outgoing.seq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgoing]);
  useEffect(() => {
    report(cardKey, queue.status, queue.recovered, reached);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue.status.label, queue.status.tone, queue.recovered, reached, cardKey]);
  return null;
}

/**
 * WHERE THE SCORES HAVE GOT TO, under a staff card (`keptCardsLine`). Not derived from the typing: it stays
 * until the club has them, in the warning colour while they are only on this phone or refused, and says
 * "Saved." only then. `notes` are the server's own refusals, said beside it.
 */
export function StaffCardStatus({ line, notes, style }: { line: KeptLine; notes: string; style?: React.CSSProperties }) {
  if (!line.text && !notes) return null;
  const warn = line.onlyOnPhone || !!notes;
  return (
    <p
      role="status"
      aria-live="polite"
      data-staff-card-status={line.unsent ? "unsent" : "saved"}
      style={{
        margin: 0,
        fontSize: 14,
        lineHeight: 1.45,
        color: warn ? "var(--color-warning)" : "var(--color-neutral-400)",
        fontWeight: warn ? 600 : undefined,
        ...style,
      }}
    >
      {[line.text, notes].filter(Boolean).join(" ")}
    </p>
  );
}
