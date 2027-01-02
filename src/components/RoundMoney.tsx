"use client";
import { useState } from "react";
import type { RoundMoneyView } from "@/lib/services/expenses";
import { useMoney } from "@/components/CurrencyProvider";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { ninesWaitingMoneyLine } from "@/lib/domain/result-only";
import { BOARD_POTS_WAIT, stillToSettle } from "@/lib/domain/money-layout";
import { netSkinsWords } from "@/lib/domain/board-without-an-index";

/**
 * What the pots paid, round by round, with the outing underneath.
 *
 * Both, because they answer different questions: "did I win the skins on
 * Thursday" is a round, and "what am I owed at the end" is the outing. A
 * league settles every week and a running season total means nothing to it; a
 * member-guest settles once and three separate sheets are a nuisance.
 *
 * Nothing appears for a round still being played. Not hidden after the fact —
 * the service does not compute it, so there is no half-answer here to leak.
 * A player looking at forty pounds on the 14th who finishes with nothing has
 * been told something the app had no business claiming.
 */
export function RoundMoney({
  view,
  casual = false,
}: {
  view: RoundMoneyView;
  /**
   * A casual round (2026-10-07): one round, so "over the whole tournament"
   * was the wrong noun and a "Round 1" line beneath only repeated the total.
   * It says "this round" and lists everybody's position directly.
   */
  casual?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const held = view.heldPots ?? 0;
  const notWorkedOut = view.netSkinsWait ?? [];
  // The club's currency from the provider, not a symbol threaded in as a
  // prop. The prop carried only the SYMBOL, so it could not say how many minor
  // units the currency has — and `/ 100` assumed a hundred, which yen has not.
  const { money: fmt } = useMoney();
  const money = (cents: number) => `${cents > 0 ? "+" : ""}${fmt(cents)}`;
  // A casual round's positions, written exactly as the round's own money page
  // writes them (`CasualMoney.positions`): a true minus, and "square" at
  // nothing. The host reads both screens, and "-$10.00" here against
  // "−$10.00" there was one figure in two spellings.
  const position = (cents: number) =>
    cents === 0 ? "square" : `${cents > 0 ? "+" : "−"}${fmt(Math.abs(cents))}`;
  const tone = (cents: number) =>
    cents > 0 ? "var(--color-accent-2-200)" : cents < 0 ? "var(--color-danger)" : "var(--color-text)";

  const played = view.rounds.filter((r) => r.final);
  /**
   * A SHARED-BALL ROUND IS NOT OUTSTANDING. It is finished and unpayable.
   *
   * Foursomes, greensomes and a scramble have no individual scores, so a
   * per-player pot is refused on them at the door — and their card is filed
   * against the SIDE, which `roundStrokes` correctly declines to key on a
   * player. The money view therefore sees a round with no cards, for ever, and
   * "not final" was being read as "still being played".
   *
   * That is what printed "a round's pots are worked out once every hole is in"
   * over a finished tournament on the seeded club, 2026-09-20: the screen was
   * waiting on two foursomes rounds it can never pay from. Waiting is the
   * wrong word for a round whose amount cannot change, which is the test
   * `money-layout.ts` opens with.
   *
   * Named below rather than silently dropped — a round that disappears from
   * "still being played" without a reason is the same absence-reported-as-fact
   * this screen keeps being fixed for.
   */
  const sharedBall = view.rounds.filter((r) => r.sharedBall);
  /**
   * ONE LIST, READ BY BOTH — the header's scope and the "Still being played"
   * line at the foot of this card.
   *
   * They were two copies of `view.rounds.some((r) => !r.final)`, and a source
   * test pinned the duplication precisely so the two could not drift. The rule
   * has grown a second clause, so the list is built once instead: a copy that
   * has to be updated twice is the thing that test was protecting against.
   */
  const stillPlaying = view.rounds.filter((r) => !r.final && !r.sharedBall);
  const outstanding = stillPlaying.length > 0;
  // Named, because "waiting for holes" is not true of it: every hole can be in.
  const disputed = stillPlaying.filter((r) => r.inDispute);
  /**
   * A ROUND WAITING ONLY ON THE NINES OF A FINAL RESULT is not still being
   * played: every match in it is over. It is not final either, because a nine
   * given later moves the Nassau (Golf Pro ruling, 9 Dec 2026). So it is named
   * for what it waits on, never under "Still being played".
   */
  const waitingOnNines = stillPlaying.filter((r) => (r.ninesWaiting ?? 0) > 0 && r.matchesOver === r.matchesTotal);
  /**
   * NOR IS A ROUND WAITING ONLY ON A PLAY-OFF: every match in it has been played, and one with money on it is level (R4,
   * 25 Dec 2026). The line that says which match is `playOffLines`, worded where the rule is (`playOffMoneyWords`).
   */
  const waitingOnPlayOff = stillPlaying.filter((r) => r.awaitsPlayOff && r.matchesOver === r.matchesTotal && !waitingOnNines.includes(r));
  const onTheCourse = stillPlaying.filter((r) => !waitingOnNines.includes(r) && !waitingOnPlayOff.includes(r));
  const playOffLines = [...new Set(view.rounds.flatMap((r) => r.playOffLines ?? []))];
  /**
   * EVERY HOLE IN, AND FINAL WHEN THE ROUND IS CLOSED: a round of sides' stroke-play cards, which only the close returns
   * (Golf Product Lead, 24 Dec 2026). Named by one line wherever it waits, with money settled elsewhere or none yet: it is
   * not waiting for a hole or for a card, and somebody told that it is would be waiting for something nobody can do.
   */
  const waitingOnTheClose = onTheCourse.filter((r) => r.waitsForTheClose && !r.inDispute);
  const finalAtTheClose = (label: string) => `${label} (every hole in, final when the round is closed)`;
  /**
   * SETTLED SIDE-BETS ON A ROUND STILL IN PLAY — a Nassau whose front nine is
   * in, or a match that is over while its round waits for a card. Neither can
   * change, so it is shown as a decided result while the rest of the round is
   * still riding above. Only the two bets on the match qualify (a pool pot can
   * move on the last hole), and only its player's own figure — this is their
   * screen. Not folded into the outing total; it flows there normally once the
   * round finishes.
   */
  const settledLive = view.playerId ? view.rounds.filter((r) => r.settledSoFarCents !== 0) : [];
  /**
   * What the headline total is actually over.
   *
   * "the whole tournament" is only true once nothing is outstanding. Read off
   * the same list the "Still being played" line uses at the foot of this card,
   * so the two cannot come to disagree about whether a round is still out —
   * and so a tournament that finishes gets the fuller sentence back without
   * anybody remembering to change it.
   */
  // A round called final while a pot of it waits: said first, and the figure under it is "so far".
  const potWaits = notWorkedOut.length === 0 && played.some((r) => r.potWaits);
  const scope = potWaits ? " so far" : casual ? " on this round" : outstanding ? " on the rounds that have finished" : " over the whole tournament";

  return (
    <section className="card elev-sm" style={{ gap: 10 }}>
      <span className="card-title" style={{ fontSize: 15 }}>The pots</span>
      {potWaits && <p data-pot-waits style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>{stillToSettle([], true)}</p>}

      {/*
        What is riding on the round in front of you.

        A player can be in the club's pot, their fourball's skins, a birdie pot
        and a two-man bet at once, and every one of those was its own row with
        no total anywhere. This is the number somebody wants walking to the
        first tee, and it is a STAKE rather than a position — knowable the
        moment the bets are agreed, and unchanged by what the cards do — which
        is the only reason it is safe to show while a round is still live.
      */}
      {view.playerId && view.stake.games > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 10,
            padding: "8px 12px",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--color-divider)",
            minWidth: 0,
          }}
        >
          <span className="text-muted" style={{ fontSize: 13, minWidth: 0, lineHeight: 1.5 }}>
            You&rsquo;re in {view.stake.games} {view.stake.games === 1 ? "game" : "games"} still to
            play
          </span>
          <span style={{ fontFamily: "var(--font-heading)", fontSize: 16, whiteSpace: "nowrap" }}>
            {fmt(view.stake.cents)} in
          </span>
        </div>
      )}

      {/*
        Already decided, on a round still being played. A Nassau front nine
        that is in cannot be undone by a back nine nobody has started, nor a
        match that is over by a partner's card, so it is
        shown as a settled result rather than held with the exposure above.
        It joins the round's payout and the outing total once the round is
        final; until then it lives here so a player can see what they have
        locked in without being shown a half-played pool pot that still can.
      */}
      {settledLive.map((r) => (
        <div
          key={r.stageId}
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 10,
            padding: "8px 12px",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--color-divider)",
            minWidth: 0,
          }}
        >
          <span className="text-muted" style={{ fontSize: 13, minWidth: 0, lineHeight: 1.5 }}>
            {r.label} {r.settledSoFarFrom.map((g) => (g === "nassau" ? "Nassau" : g)).join(" and ")} &mdash; settled so far
          </span>
          <span
            style={{
              fontFamily: "var(--font-heading)",
              fontSize: 16,
              whiteSpace: "nowrap",
              color: tone(r.settledSoFarCents),
            }}
          >
            {money(r.settledSoFarCents)}
          </span>
        </div>
      ))}

      {/* A pot the standings settle is said to be waiting for them, and for nothing else. */}
      {held > 0 && (
        <p className="text-muted" data-pots-held style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
          {BOARD_POTS_WAIT}
        </p>
      )}

      {/* A match level on its card, with money on it: that it waits for its play-off, or that none was recorded. */}
      {playOffLines.map((words) => (
        <p key={words} className="text-muted" data-play-off-money style={{ fontSize: 14, margin: 0, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          {words}
        </p>
      ))}

      {/* Net skins on a card with no stroke index wait for the card, whether or not their round is over. */}
      {notWorkedOut.map((game) => (
        <p key={`${game.why} ${game.course}`} className="text-muted" data-not-worked-out style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>
          {netSkinsWords(game, "player")}
        </p>
      ))}

      {!view.playerId ? (
        /**
         * SCOPED TO THE POTS, because the page carries on underneath it.
         *
         * This said "there is nothing here for you", sitting directly below
         * the page's Money heading — and then the screen showed the contest
         * results, the skins pot, the settle-up handovers, six itemised
         * expenses, and an "Add an expense" button aimed at this very reader.
         * The one sentence a non-entrant reads first was the one thing on the
         * page that was not true.
         *
         * What is actually absent is a STAKE: they are not in the field, so
         * none of the pots can pay them. The shared money is deliberately
         * visible to everyone in the group and stays visible.
         */
        <MoreInfo short="You have no stake in the pots.">
          {casual ? (
            <>You aren&rsquo;t playing in this round, so you have no stake in its pots.</>
          ) : (
            <>
              You aren&rsquo;t in this tournament&rsquo;s field, so you have no stake in its pots. The
              group&rsquo;s shared costs are below.
            </>
          )}
        </MoreInfo>
      ) : !view.anyFinal ? (
        /**
         * "NOT YET" AND "NOT AT ALL" ARE DIFFERENT ANSWERS, and this said the
         * first to both.
         *
         * `anyFinal` is false in three unrelated states: a tournament with no
         * pot in it at all, a round still out, and every round finished with
         * nothing having changed hands. The sentence explained a WAIT, so on
         * the first and third it described a settlement that was never coming
         * — a club on shared costs, or a day of team rounds where a per-player
         * pot is refused outright, was told to keep waiting for holes that
         * were already in.
         *
         * Read off the seeded club on 2026-09-20: three complete team rounds,
         * every hole in, the organizer's own Prizes screen correctly saying
         * "No pots on this round — Foursomes is played with one ball per side",
         * and the player's money screen still saying pots "are worked out once
         * every hole is in".
         *
         * Told apart by the same test the rest of this card uses — a round is
         * outstanding when it is not final — so the two cannot drift.
         */
        // A div, not a <p>: each answer is a short line with its reason an ⓘ
        // away (Ajay, 2026-10-05), and a <details> may not sit inside a <p>.
        <div>
          {/* Said before the general answer: "every hole is in" is true of a
              round waiting on the nines, and the wait is for something else. */}
          {waitingOnNines.length > 0 && (
            <p className="text-muted" style={{ fontSize: 14, margin: "0 0 6px" }}>
              {ninesWaitingMoneyLine(waitingOnNines.map((r) => r.label))}
            </p>
          )}
          {!view.anyGame ? (
            <MoreInfo short={casual ? "No money game on this round." : "No side games in this tournament."}>
              Nothing to divide. Skins, pots and contests are set up per round, and none has been.
            </MoreInfo>
          ) : disputed.length > 0 ? (
            <MoreInfo short={casual ? "Nothing settled yet: a score is in dispute." : `Nothing settled yet: a score in ${disputed.map((r) => r.label).join(" and ")} is in dispute.`}>
              The pots wait until it is settled, because the amounts can still change.
            </MoreInfo>
          ) : waitingOnTheClose.length > 0 ? (
            <MoreInfo short={`Nothing settled yet: ${waitingOnTheClose.map((r) => finalAtTheClose(r.label)).join(", ")}.`}>
              A score can still be corrected until then, so the pots are worked out when the round is closed.
            </MoreInfo>
          ) : outstanding && stillPlaying.length === waitingOnPlayOff.length ? (
            // The line above says what it waits for. "Once every hole is in" would be untrue: every hole is.
            <p className="text-muted" style={{ fontSize: 14, margin: 0 }}>
              Nothing settled yet.
            </p>
          ) : outstanding || view.rounds.length === 0 ? (
            <MoreInfo short="Nothing settled yet.">
              A round&rsquo;s pots are worked out once every hole is in — a skins pot can carry to the last
              green, so a running total would only be a different number that looked like the answer.
            </MoreInfo>
          ) : held > 0 || notWorkedOut.length > 0 || potWaits ? null : sharedBall.length > 0 ? (
            <MoreInfo short="Every round is in, and no pot changed hands.">
              Rounds played with one ball per side have no individual scores, so no pot can run on them.
            </MoreInfo>
          ) : (
            <p className="text-muted" style={{ fontSize: 14, margin: 0 }}>
              Every round is in, and no pot changed hands.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* The outing first: the number people actually came for. */}
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 12px",
              borderRadius: "var(--radius-md)",
              background: "color-mix(in srgb, var(--color-accent) 8%, transparent)",
            }}
          >
            {/* NOT "over the whole tournament" WHILE PART OF IT IS UNSETTLED.

                The figure is right and the phrase was not. `roundMoneyFor`
                counts only rounds whose pots are final — deliberately; see
                `money-layout.ts` — so on a tournament with a round still out
                this total excludes real, decided money. Read off the demo on
                2026-09-12: the header said "You're down over the whole
                tournament −$10.00" while the ledger four inches below said
                "Side bets −$15.00", the difference being a closest-to-the-pin
                already won on a round that has not finished.

                Nothing about the arithmetic changes here. Two figures on one
                screen claiming to answer the same question is the whole
                defect, and the top one was the one making a claim it could not
                keep. The same condition the "Still being played" line below
                already uses, so the header and that sentence cannot disagree
                about whether anything is outstanding. */}
            <span style={{ fontSize: 13 }}>
              {view.yourTotalCents > 0
                ? `You're up${scope}`
                : view.yourTotalCents < 0
                  ? `You're down${scope}`
                  : `You're square${scope}`}
            </span>
            <span
              style={{
                fontFamily: "var(--font-heading)",
                fontSize: 22,
                color: tone(view.yourTotalCents),
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {money(view.yourTotalCents)}
            </span>
          </div>

          {/* One round: everybody's position, directly — a "Round 1" line
              would only repeat the total above. */}
          {casual &&
            played.flatMap((r) => r.standing).map((s) => (
              <div
                key={s.playerId}
                data-position
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                  fontSize: 14,
                  padding: "3px 0",
                  fontWeight: s.playerId === view.playerId ? 600 : 400,
                }}
              >
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{s.name}</span>
                <span style={{ fontVariantNumeric: "tabular-nums", color: tone(s.netCents) }}>{position(s.netCents)}</span>
              </div>
            ))}

          {/* Then the rounds that made it up. */}
          {!casual && played.map((r) => {
            const isOpen = open === r.stageId;
            return (
              <div key={r.stageId} style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 8 }}>
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : r.stageId)}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    background: "none",
                    border: "none",
                    padding: "4px 0",
                    color: "var(--color-text)",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <span style={{ flex: 1, fontSize: 14 }}>
                    {r.label}
                    {/* Every card in, round not yet closed: the amounts stand
                        unless a card is corrected before the committee closes
                        it (2026-10-08). */}
                    {r.provisional && <span className="text-muted"> · provisional until the round is closed</span>}
                  </span>
                  <span
                    style={{
                      fontVariantNumeric: "tabular-nums",
                      fontWeight: 600,
                      color: tone(r.yourCents),
                    }}
                  >
                    {money(r.yourCents)}
                  </span>
                  <Icon name={isOpen ? "ph ph-caret-up" : "ph ph-caret-down"} />
                </button>

                {isOpen && (
                  <div style={{ padding: "4px 0 8px" }}>
                    {r.standing.length === 0 ? (
                      <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                        No pots on this round.
                      </p>
                    ) : (
                      r.standing.map((s) => (
                        <div
                          key={s.playerId}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 10,
                            fontSize: 13,
                            padding: "3px 0",
                            fontWeight: s.playerId === view.playerId ? 600 : 400,
                          }}
                        >
                          <span>{s.name}</span>
                          <span style={{ fontVariantNumeric: "tabular-nums", color: tone(s.netCents) }}>
                            {money(s.netCents)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Rounds still out there, so the total is not mistaken for the end
              of it. Named rather than counted: "Round 3 is still out" is a
              fact somebody can check against the leaderboard. */}
          {waitingOnNines.length > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "2px 0 0", lineHeight: 1.6 }}>
              {ninesWaitingMoneyLine(waitingOnNines.map((r) => r.label))}
            </p>
          )}
          {onTheCourse.length > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "2px 0 0", lineHeight: 1.6 }}>
              Still being played:{" "}
              {onTheCourse
                /**
                 * MEASURED IN WHATEVER THIS ROUND IS ACTUALLY PLAYED IN.
                 *
                 * This always said holes, and a match-play round scored as
                 * win-and-loss returns no cards — so a Round Robin with 47 of
                 * its 48 matches over was described to its field as "0/18
                 * holes in". Zero was the right number for the wrong
                 * instrument, and it reads as "nobody has teed off".
                 */
                .map((r) =>
                  r.inDispute
                    ? `${r.label} (a score is in dispute)`
                    : r.matchesTotal > 0
                    ? `${r.label} (${r.matchesOver}/${r.matchesTotal} matches done)`
                    : waitingOnTheClose.includes(r)
                    ? finalAtTheClose(r.label)
                    : // Every hole in and a card only written down: it waits on the cards being returned (Q2, 22 Dec 2026).
                      r.holeCount > 0 && r.holesReturned >= r.holeCount && (r.cardsToReturn ?? 0) > 0
                    ? `${r.label} (every hole in, cards not returned yet)`
                    : `${r.label} (${r.holesReturned}/${r.holeCount} holes in)`,
                )
                .join(", ")}
              . Their pots are added here once they finish.
            </p>
          )}
        </>
      )}
    </section>
  );
}
