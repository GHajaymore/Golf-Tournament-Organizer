"use client";
import { useMemo, useTransition, useState } from "react";
import { approveRound, approveScorecard, reopenScorecard } from "@/app/actions/tournament";
import { reviewCards, approvalSummary, approveRoundNote, approvedCards, needsAttention, shortCardCost, shownCard, EXCEPTION_LABEL, type BlankHoleCost, type CardForReview, type CardVerdict, type ShownCard } from "@/lib/domain/card-review";
import { holeNumber } from "@/lib/domain/hole-number";
import { inWords } from "@/lib/press-in-words";
import { useHeldRows, type HeldRow } from "./room/useHeldRows";
import { useJustChanged } from "./room/useJustChanged";
import { AskedUnder } from "./AskedUnder";
import { RuleCite } from "./RuleCite";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";

/** The place at the end of a row, the same size whatever stands in it. */
const SLOT = { flex: "none", width: 136, minHeight: 44, fontSize: 13 } as const;
const QUIET = { display: "block", fontSize: 13, color: "var(--color-neutral-400)" } as const;

/** The press that fits the card NOW: become another one (Approve anyway, Reopen, Keep, Approve again), it takes nothing for a second. */
function Act({ says, busy, quiet, act }: { says: string; busy: boolean; quiet: boolean; act: () => void }) {
  const off = useJustChanged(says) || quiet;
  return (
    <button type="button" className="btn btn-secondary" disabled={busy} aria-disabled={off || undefined} onClick={() => !off && act()} style={SLOT}>
      {says}
    </button>
  );
}

/**
 * The committee's step: accepting a round's cards.
 *
 * NOTHING HERE MOVES UNDER A PRESS (1 Jan 2027). A card approved or reopened left its list, every row under it moved up, and the next
 * tap reopened another player's card. So a row stays where it was first drawn (`useHeldRows`), and its press becomes the next one for
 * that card (`Act`): approved by mistake it is reopened from there, reopened by mistake it is approved again. Reopen asks first, with
 * Keep in its own place, and every answer is said in the row that was pressed. What still has to come in between (a question, a
 * refusal) holds every press here for a second (`useJustChanged`).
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
  /** What the last press was told, said in the row it was for; "" is the round's own line, beside Approve. */
  const [said, setSaid] = useState<{ at: string; words: string; refused: boolean } | null>(null);
  /** The card whose Reopen has been pressed and not yet answered. */
  const [asked, setAsked] = useState("");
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
  // Done is not attention — see `needsAttention`. The approved are listed apart, folded, where Reopen lives. Which of the two a row
  // is in is settled when it is first drawn.
  const rows = useHeldRows([...needsAttention(review), ...approvedCards(review)], stageId);
  const wasApproved = (h: HeldRow<CardVerdict>) => h.first.reason === "already-approved";
  const attention = rows.filter((h) => !wasApproved(h));
  /**
   * What a hole with no score costs this card, under the name: `shortCardCost`'s words, the holes numbered as the card
   * heads them. Only a card that holds a score: one with none is nobody's card yet (every survivor's, the morning after a cut).
   */
  const cost = (h: HeldRow<CardVerdict>) => (!h.gone && h.row.filled > 0 ? shortCardCost(h.row.missing.map((i) => holeNumber(i, firstHole)), costs, over) : "");
  // What makes the list taller or shorter: a row, a line in one, a question, an answer. Approving or reopening a card is none of them.
  const quiet = useJustChanged(`${rows.map((h) => (cost(h) ? 2 : 1)).join("")} ${asked} ${said?.at} ${said?.words}`);

  if (cards.length === 0) return null;

  /** Every press of this panel. `not`: what did not happen. A refusal is said where the press was. */
  const press = <T extends { ok: boolean; error?: string }>(at: string, not: string, act: () => Promise<T>, answer?: (r: T) => string) => {
    // Gone with the press itself: inside the transition they would go with its answer, and move what stands below then.
    setSaid(null);
    setAsked("");
    startTransition(async () => {
      const r = await inWords(act, { not, nothingTyped: true });
      if (!r.ok) setSaid({ at, words: r.error ?? `${not}.`, refused: true });
      else if (answer) setSaid({ at, words: answer(r as T), refused: false });
    });
  };
  const approve = async (e: CardVerdict) => {
    const r = await approveScorecard(stageId, e.playerId, shownFor(e.id));
    // The refusal has just said the card as it is now: that is the card the next press approves.
    const now = r.now;
    if (now) setSaidSince((prev) => ({ ...prev, [e.id]: now }));
    return r;
  };
  const refusedAt = (at: string) =>
    said?.at === at && said.refused && (
      <p role="alert" style={{ flexBasis: "100%", fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
        {said.words}
      </p>
    );

  const line = (h: HeldRow<CardVerdict>) => {
    const e = h.row;
    const fold = wasApproved(h);
    const approved = !h.gone && e.reason === "already-approved";
    // Certified since, and whole: no exception any more, and still to be approved.
    const certified = h.gone && review.ready.some((c) => c.id === e.id);
    const none = h.gone && !certified;
    const question = approved && asked === e.id;
    const says = question ? "Keep" : approved ? "Reopen" : fold ? "Approve again" : "Approve anyway";
    return (
      <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", paddingTop: 8, borderTop: "1px solid var(--color-divider)" }}>
        <span style={{ flex: 1, minWidth: 150, fontSize: 14 }}>
          {e.playerName}
          {!fold && (
            <span style={QUIET}>
              {none ? <>&nbsp;</> : approved ? "Approved" : certified ? "Certified" : EXCEPTION_LABEL[e.reason]}
              {!h.gone && e.reason === "incomplete" && ` — ${e.filled} of ${e.holes}`}
            </span>
          )}
          {cost(h) && (
            <span data-short-card-cost style={QUIET}>
              {cost(h)}
            </span>
          )}
        </span>
        {/* Approving an exception is deliberately one card at a time, named, and never part of the blanket action. */}
        {none || (approved && !isAdmin) ? (
          <span role="status" style={{ ...SLOT, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600 }}>
            {none && "No card now"}
          </span>
        ) : (
          <Act says={says} busy={pending} quiet={quiet} act={() => (approved ? setAsked(question ? "" : e.id) : press(e.id, "Not approved", () => approve(e)))} />
        )}
        {question && (
          <AskedUnder
            says={`Reopen ${e.playerName}'s card? Prizes already given on these scores are taken back, and so is the champion. Award them again after.`}
            yes="Reopen the card"
            off={pending || quiet}
            onYes={() => press(e.id, "Not reopened", () => reopenScorecard(stageId, e.playerId))}
          />
        )}
        {refusedAt(e.id)}
      </div>
    );
  };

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
          aria-disabled={quiet || undefined}
          onClick={() =>
            !quiet &&
            press("", "Not approved", () => approveRound(stageId), (r) => approveRoundNote({ approved: r.approved, attention: r.attention, changed: r.changed }))
          }
        >
          <Icon name="check-circle" />{" "}
          {pending ? "Approving…" : `Approve ${review.ready.length} clean ${review.ready.length === 1 ? "card" : "cards"}`}
        </button>
        {/* The answer takes the summary's place, and two lines are kept for either. */}
        <div style={{ flex: "1 1 240px", minHeight: 40, display: "flex", alignItems: "center", fontSize: 13, lineHeight: 1.5 }}>
          {refusedAt("") || (
            <span role="status" style={{ color: said?.at === "" ? "var(--color-accent-2-200)" : "var(--color-neutral-400)" }}>
              {said?.at === "" ? said.words : summary}
            </span>
          )}
        </div>
      </div>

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
            {attention.map(line)}
          </div>
        </div>
      )}

      {/* Always here, also with nobody in it yet: it comes in over nobody's press. */}
      <details style={{ marginTop: 14 }}>
        <summary className="touch-target" style={{ cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
          Approved ({approvedCards(review).length})
        </summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>{rows.filter(wasApproved).map(line)}</div>
      </details>
    </div>
  );
}
