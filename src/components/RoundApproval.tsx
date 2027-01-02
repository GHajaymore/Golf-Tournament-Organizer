"use client";
import { useMemo, useTransition, useState } from "react";
import { approveRound, approveScorecard, reopenScorecard } from "@/app/actions/tournament";
import { reviewCards, approvalSummary, approveRoundNote, approvedCards, needsAttention, shortCardCost, shownCard, EXCEPTION_LABEL, type BlankHoleCost, type CardForReview, type CardVerdict, type ShownCard } from "@/lib/domain/card-review";
import { holeNumber } from "@/lib/domain/hole-number";
import { RuleCite } from "./RuleCite";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { useSecondTap } from "./useSecondTap";

/**
 * The committee's step: accepting a round's cards.
 *
 * Built so the fast path stays fast and the exceptions stay visible. One
 * control approves everything that is clean; everything that is not is listed
 * underneath by name and reason, and cannot be included in that action — the
 * server recomputes the split rather than trusting anything sent from here,
 * so this list is a description of what will happen, not the instruction.
 *
 * The count that will be left behind is stated on the button's own line. That
 * is the whole anti-rubber-stamp design: approving is meant to be a decision,
 * and a decision needs both numbers in front of it.
 */
export function RoundApproval({
  stageId,
  cards,
  isAdmin,
  costs,
  over,
  firstHole,
}: {
  stageId: string;
  cards: CardForReview[];
  /** What a hole with no score costs a card in this round (`blankHoleCostOf`, asked by the caller): points on its table, the card's total, or null for nothing to say. REQUIRED. */
  costs: BlankHoleCost;
  /** The round is closed or the tournament completed (`skinsRoundClosed`), so a blank hole's points are already taken and the row says so. REQUIRED. */
  over: boolean;
  /** The course's number for the first hole on the card, 10 on a back nine (`firstHoleOf`). REQUIRED, so a missing hole is named as the card heads it. */
  firstHole: number;
  /** Reopening an approved card is the organizer's, not an assistant's. */
  isAdmin: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState("");
  // A completed tournament refuses an approval or a reopen in the machine's words; said here, where the press was.
  const [refusal, setRefusal] = useState("");
  /**
   * The card each "Approve anyway" has SHOWN (D19): the one this page was drawn with, or, once a press was refused because
   * the card changed, the card the refusal then said in words. The server approves only that card.
   */
  const [saidSince, setSaidSince] = useState<Record<string, ShownCard>>({});
  const shownFor = (id: string): ShownCard => {
    const said = saidSince[id];
    if (said) return said;
    const card = cards.find((c) => c.id === id);
    return shownCard(card?.strokes ?? [], card?.status ?? "entered");
  };

  const review = useMemo(() => reviewCards(cards), [cards]);
  const summary = approvalSummary(review);
  // Done is not attention — see `needsAttention`. The approved are listed
  // apart, folded, where Reopen still lives.
  const attention = needsAttention(review);
  const approved = approvedCards(review);
  // What was done or refused is said over the lists, so it moves them as a card leaving does.
  const moved = useSecondTap([...attention.map((e) => e.id), ...approved.map((e) => e.id), note, refusal]);
  /**
   * What a hole with no score costs this card, under the name: `shortCardCost`'s words, the holes numbered as the card
   * heads them. Only a card that holds a score: one with none is nobody's card yet (every survivor's, the morning after a cut).
   */
  const cost = (e: CardVerdict) => (e.filled > 0 ? shortCardCost(e.missing.map((i) => holeNumber(i, firstHole)), costs, over) : "");

  if (cards.length === 0) return null;

  const approveAll = () =>
    startTransition(async () => {
      setRefusal("");
      const r = await approveRound(stageId);
      if (!r.ok) {
        setNote("");
        setRefusal(r.error ?? "That could not be approved.");
        return;
      }
      setNote(approveRoundNote({ approved: r.approved, attention: r.attention, changed: r.changed }));
    });

  return (
    <div className="card elev-sm" style={{ marginTop: 16 }}>
      <span className="card-title" style={{ fontSize: 15 }}>Approve this round</span>
      {/* One line, the rest and the rule an ⓘ away (2026-10-05). */}
      <MoreInfo short="Only approved cards are results." style={{ margin: "-2px 0 12px" }}>
        Cards are certified by the marker and the player, then accepted here. Only accepted cards are results.{" "}
        <RuleCite rule="scorecardCertification" />
      </MoreInfo>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || review.ready.length === 0}
          onClick={approveAll}
        >
          <Icon name="check-circle" />{" "}
          {pending ? "Approving…" : `Approve ${review.ready.length} clean ${review.ready.length === 1 ? "card" : "cards"}`}
        </button>
        <span style={{ fontSize: 13, color: "var(--color-neutral-400)" }}>{summary}</span>
      </div>

      {refusal && (
        <p role="alert" style={{ fontSize: 13, margin: "10px 0 0", color: "var(--color-danger)" }}>
          {refusal}
        </p>
      )}

      {note && (
        <p style={{ fontSize: 13, margin: "10px 0 0", color: "var(--color-accent-2-200)" }}>
          <Icon name="check" /> {note}
        </p>
      )}

      {attention.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--color-neutral-400)",
              marginBottom: 8,
            }}
          >
            Needs attention
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {attention.map((e) => (
              <div
                key={e.id}
                {...moved}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                  paddingTop: 8,
                  borderTop: "1px solid var(--color-divider)",
                }}
              >
                <span style={{ flex: 1, minWidth: 150, fontSize: 14 }}>
                  {e.playerName}
                  <span style={{ display: "block", fontSize: 13, color: "var(--color-neutral-400)" }}>
                    {EXCEPTION_LABEL[e.reason]}
                    {e.reason === "incomplete" && ` — ${e.filled} of ${e.holes}`}
                  </span>
                  {cost(e) && (
                    <span data-short-card-cost style={{ display: "block", fontSize: 13, color: "var(--color-neutral-400)" }}>
                      {cost(e)}
                    </span>
                  )}
                </span>

                {/* Approving an exception is deliberately one card at a time,
                    named, and never part of the blanket action. */}
                {e.reason !== "already-approved" && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        setRefusal("");
                        const r = await approveScorecard(stageId, e.playerId, shownFor(e.id));
                        if (!r.ok) {
                          setNote("");
                          setRefusal(r.error ?? "That could not be approved.");
                          // The refusal has just said the card as it is now: that is the card the next press approves.
                          const now = r.now;
                          if (now) setSaidSince((prev) => ({ ...prev, [e.id]: now }));
                          return;
                        }
                        setNote(`Approved ${e.playerName}'s card individually.`);
                      })
                    }
                    style={{ fontSize: 13 }}
                  >
                    Approve anyway
                  </button>
                )}
                {e.reason === "already-approved" && isAdmin && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        setRefusal("");
                        const r = await reopenScorecard(stageId, e.playerId);
                        if (!r.ok) {
                          setNote("");
                          setRefusal(r.error ?? "That could not be reopened.");
                          return;
                        }
                        setNote(`Reopened ${e.playerName}'s card.`);
                      })
                    }
                    style={{ fontSize: 13 }}
                  >
                    Reopen
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {approved.length > 0 && (
        <details style={{ marginTop: 14 }}>
          <summary className="touch-target" style={{ cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
            Approved ({approved.length})
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
            {approved.map((e) => (
              <div
                key={e.id}
                {...moved}
                style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", paddingTop: 6, borderTop: "1px solid var(--color-divider)" }}
              >
                <span style={{ flex: 1, minWidth: 150, fontSize: 14 }}>
                  {e.playerName}
                  {cost(e) && (
                    <span data-short-card-cost style={{ display: "block", fontSize: 13, color: "var(--color-neutral-400)" }}>
                      {cost(e)}
                    </span>
                  )}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        setRefusal("");
                        const r = await reopenScorecard(stageId, e.playerId);
                        if (!r.ok) {
                          setNote("");
                          setRefusal(r.error ?? "That could not be reopened.");
                          return;
                        }
                        setNote(`Reopened ${e.playerName}'s card.`);
                      })
                    }
                    style={{ fontSize: 13 }}
                  >
                    Reopen
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
