import { screenMetadata } from "@/lib/screen-metadata";
import { redirect } from "next/navigation";
import { requirePlayerViewer } from "@/lib/page-helpers";
import { usesExpenses } from "@/lib/services/expenses";
import { gamesShownTo, moneyShownTo, potsHeldFromPlayers, roundMoneyShownTo, POTS_HELD_FROM_PLAYERS } from "@/lib/services/money-shown";
import { MoneyClient } from "@/components/MoneyClient";
import { RoundMoney } from "@/components/RoundMoney";
import { CourseChosenNote } from "@/components/CourseChosenNote";
import { sideGamesWorkedAgain } from "@/lib/services/course-chosen-notes";
import { MoreInfo } from "@/components/MoreInfo";
import { prisma } from "@/lib/db";
import { resolveMoneyMode } from "@/lib/domain/money-mode";
import { loadEventState, playingStages } from "@/lib/services/tournament";
import { ownRoundToday } from "@/lib/services/me";
import { roundLabel } from "@/lib/domain/round-label";
import { isMatch } from "@/lib/tournament-shape";
import { SideBetStart } from "@/components/SideBetStart";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { screenLocksFor } from "@/lib/services/tournament-status";
import { parseTeeSheet, teeSheetAsPlayed } from "@/lib/domain/tee-sheet";
import { agreedUnderTheName } from "@/lib/domain/pot-audience";
import { golfTermsForEvent } from "@/lib/services/organization";

export const metadata = screenMetadata("/me/money");

/**
 * The player's money.
 *
 * Two things, in the order a player asks for them: what the pots paid, round
 * by round with the outing underneath — and then, only where the tournament
 * shares costs, what everybody owes.
 *
 * The pots come first for every kind of organization, because that is what a
 * player played for. The ledger is the part that depends on who is running the
 * golf: at a club the shop takes the entry fee and pays the winner, and a
 * settle-up there would invite a member to think the club owes them for the
 * buggy. See money-mode and org-profile.
 */
export default async function MoneyPage() {
  const session = await requirePlayerViewer();
  // A guest's side-game exposure comes with the design's later PRs: Today until then.
  if (session.guest) redirect("/me");

  const event = await prisma.event.findUnique({
    where: { id: session.eventId },
    select: {
      moneyMode: true,
      organization: { select: { moneyMode: true, kind: true } },
    },
  });
  if (!event) redirect("/me");

  const mode = resolveMoneyMode({
    eventMode: event.moneyMode,
    orgMode: event.organization?.moneyMode,
    orgKind: event.organization?.kind,
  });

  /**
   * Whether this screen exists, asked of `usesExpenses` — the SAME reader the
   * tab in (player)/layout.tsx uses.
   *
   * This used to be `if (mode === "none") redirect("/me")`, which is a second
   * implementation of the same rule and disagreed with the first the moment
   * the first learned about pots. A page that redirects while the tab says it
   * is there — or the reverse — is this codebase's oldest bug shape.
   */
  if (!(await usesExpenses(session.eventId))) redirect("/me");

  // The currency is no longer read here: it comes from the provider in the
  // player layout, the same one the organizer half has always used. Reading a
  // SYMBOL per page was how the two halves of one club drifted apart.

  // What THIS viewer is shown, decided where the money is read (`money-shown.ts`) and not here: a player's games, his own
  // who-owes-whom, and no pot the standings settle while the organizer keeps them.
  const rounds = await roundMoneyShownTo(session, session.eventId);

  /**
   * The split ledger, whenever the tournament is on split. The MODE decides,
   * and nothing else.
   *
   * This also asked `layout.ledger`, which is the default for the kind of
   * outfit — and the kind has already had its say, as the fallback inside
   * resolveMoneyMode. Asking twice meant a club that deliberately set one
   * tournament to split got the tab (usesExpenses reads the mode) and then no
   * ledger on it: the override honoured in one place and overruled in the
   * other, which is worse than not offering it. A club running one society
   * day a year is exactly who needs this.
   */
  // Who runs it is asked as the actions ask it (`requireEventSession`), so the screen offers what they would accept: with
  // "Only the organizers add costs" nobody could add one, the treasurer who chose it included (H6 9).
  const ledger = mode === "split" ? await moneyShownTo(session, session.eventId) : null;
  // THE PEOPLE PLAYING, AND WHOEVER RUNS IT: the question `addExpense` asks (`canAddExpense`, `inField`). A member of the club
  // who is not in this event has no tab for it, and the address says the same. An organizer who is not playing puts the first
  // bill in from here.
  if (!rounds.playerId && !ledger?.playerId && !ledger?.runsIt) redirect("/me");

  /**
   * Starting a bet, from where a player already is.
   *
   * It lived only on the organizer's Side games screen, which is the one
   * place somebody standing on the first tee is not. A side bet is agreed in
   * the thirty seconds before a round and it has to be startable in that
   * thirty seconds, on a phone, from the screen a player already has open.
   *
   * Deliberately OUTSIDE the `mode === "split"` branch above. That mode
   * governs whether the club shares COSTS; a bet between four players is
   * their own money either way, and gating it on the club's expense setting
   * would hide it from exactly the clubs whose members bet most.
   */
  const state = await loadEventState(session.eventId);
  const playing = playingStages(state?.stages ?? []);
  // One round, said as one — see `RoundMoney`'s `casual`.
  const casual = isMatch(state?.event.shape);

  /**
   * The round being played, and only that one.
   *
   * A side bet is agreed on the first tee about the round in front of you, so
   * the round is not a question worth asking — offering a picker would put a
   * choice in the way of the one answer that is nearly always right. A bet on
   * a different round is set up from that round's own screen.
   */
  // `boardStage` — "the round in front of you" is the round the field is
  // playing, not the match-points chain's position. A league that has moved on
  // to a medal night offered a bet on the group phase.
  //
  // And on a day with several rounds, HIS round (`ownRoundToday`): at one o'clock the board waits for the field on Round 1,
  // and skins agreed on Round 2's first tee would have been settled on the morning's cards.
  const own = state ? ownRoundToday(state, rounds.playerId) : null;
  const round = own ?? state?.boardStage ?? playing[playing.length - 1] ?? null;
  const bettable = round && playing.some((s) => s.id === round.id) ? round : null;

  /**
   * THE DRAW, only once the committee has published it.
   *
   * This is a PLAYER's screen, and it read `bettable.teeSheet` straight from
   * the round — so a draft draw, group names and who is in each group, was on
   * every player's phone the moment it was saved. A committee shuffling a
   * fourball had the shuffle read before they had decided it, and the whole
   * point of `teeSheetPublished` is that a saved sheet is not an announced one.
   *
   * `meFor` refuses this on Today, and the dashboard and the score-entry
   * screens both check the flag — this one page did not. Resolved once here
   * rather than at the two places below that used to parse it separately,
   * because two readers of one rule is how the second one comes to forget it.
   */
  const storedSheet =
    bettable?.teeSheetPublished ? parseTeeSheet(bettable.teeSheet ?? "") : null;
  // Less anybody who missed the cut into the round: they are not in its groups, nor in a game made from one.
  const madeTheCut = bettable ? state?.cutField(bettable.id, "recorded") : null;
  const publishedSheet = storedSheet && madeTheCut ? teeSheetAsPlayed(storedSheet, madeTheCut) : storedSheet;

  /**
   * Names already spoken for on this round, and by WHICH game.
   *
   * Per kind, because that is how a game is keyed: the same four players can
   * run skins AND a birdie pot under one name, and those two rows settle
   * together. Refusing the second was the check being too strict.
   *
   * ONLY THE GAMES HE IS SHOWN (`gamesShownTo`): another group's game is not named to him here either. A name that is taken by
   * one he is not shown is still refused, by the server, as a name.
   */
  const confirmedIds = (state?.confirmed ?? []).map((p) => p.id);
  const games = await gamesShownTo(session, session.eventId, bettable?.teeSheet ?? "", confirmedIds);
  // The named games on this round HE IS SHOWN, read once: the names they hold (`taken`) and the people under each (`under`).
  // Every named side game of the round first, shown or not: who a skins game under the same name follows (`agreedUnderTheName`).
  const namedSide = bettable
    ? await prisma.sideGame.findMany({
        where: { stageId: bettable.id, groupKey: { not: "" } },
        select: { stageId: true, groupKey: true, kind: true, entryMode: true, agreedWith: true, entrants: { select: { playerId: true, confirmed: true, excluded: true } } },
      })
    : [];
  const shownSkins = bettable
    ? (
        await prisma.skinsPot.findMany({
          where: { stageId: bettable.id, groupKey: { not: "" } },
          select: { groupKey: true, entrants: { select: { playerId: true, confirmed: true } } },
        })
      ).filter((r) =>
        games.shows({
          groupKey: r.groupKey,
          entryMode: "opt-in",
          entrantIds: r.entrants.map((e) => e.playerId),
          agreedWith: agreedUnderTheName(namedSide, { stageId: bettable.id, groupKey: r.groupKey }, confirmedIds).people,
        }),
      )
    : [];
  const shownSide = namedSide.filter((r) =>
    games.shows({ groupKey: r.groupKey, entryMode: r.entryMode, entrantIds: r.entrants.map((e) => e.playerId), agreedWith: r.agreedWith }),
  );
  const taken = bettable
    ? [
        ...shownSkins.map((r) => ({ name: r.groupKey, kind: "skins" })),
        ...shownSide.map((r) => ({ name: r.groupKey, kind: r.kind })),
        /**
         * AND EVERY TEE-SHEET GROUP NAME, reserved across all games.
         *
         * The organizer's screen did this and the player's did not, so a
         * player could name their bet after a fourball they are not in. The
         * server refuses it — `requirePotAccess` answers a tee-sheet name by
         * membership alone — but only after they have picked the game, named
         * it, ticked the people and pressed the button. A refusal you could
         * have shown while they were typing is a refusal in the wrong place.
         *
         * Reserved with `"*"` rather than per kind: an ad-hoc bet borrowing a
         * group's name would resolve its audience to that group, whatever
         * game it is.
         */
        ...(publishedSheet?.groups ?? []).map((g) => ({
          name: g.name,
          kind: "*",
        })),
      ]
    : [];

  const field = (state?.confirmed ?? [])
    .filter((p) => !madeTheCut || madeTheCut.has(p.id))
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  /**
   * THE PEOPLE UNDER EACH NAME HE IS SHOWN, by store (piece D, the design's A2): who he may tick into a game he starts under that
   * name, because a stake of theirs paid under it is their word (`consentRefusal`: a name only put down is a word for the game
   * it was put down on, and "I am out" for none). Only games he is shown (the reads above), and only people in `field`.
   */
  const inField = new Set(field.map((p) => p.id));
  const under = [
    ...shownSkins.map((r) => ({
      name: r.groupKey,
      store: "skins" as const,
      people: r.entrants.filter((e) => e.confirmed).map((e) => e.playerId).filter((id) => inField.has(id)),
    })),
    ...shownSide.map((r) => ({
      name: r.groupKey,
      store: "side" as const,
      people: r.entrants.filter((e) => e.confirmed && !e.excluded).map((e) => e.playerId).filter((id) => inField.has(id)),
    })),
  ];

  /** A round with this player's stake in it, still being played. */
  const liveStake = rounds.stake.cents > 0 && rounds.rounds.some((r) => !r.final);
  // A completed tournament's games are shut (PR L): said where a game would be started, never anywhere else on this screen.
  const moneyLock = await screenLocksFor(session.eventId, ["money"]);
  // Said before it is started, where there is more than one it could be for.
  const betRound = bettable && playing.length > 1 ? roundLabel(state?.stages ?? [], bettable.id) : "";
  const sideBet =
    // A player with no entry of his own could not be in a game he starts: no form for him.
    bettable && field.length > 1 && rounds.playerId ? (
      <>
        <ScopeLockBanner locks={moneyLock.locks} isAdmin={false} />
        {betRound && <p className="text-muted" style={{ fontSize: 13, margin: "12px 0 -8px" }}>For {betRound}</p>}
        <SideBetStart
          locked={moneyLock.locks.length > 0}
          stageId={bettable.id}
          field={field}
          taken={taken}
          // The draw, so a player picks the people they are walking with rather
          // than scanning forty names for the three they know — once it has
          // been published. Before that they get the field, which is what this
          // screen showed anyway for a round with no sheet at all.
          groups={publishedSheet?.groups ?? []}
          asPlayer
          playerId={rounds.playerId}
          under={under}
        />
      </>
    ) : null;
  /* Said ONCE, for the whole screen (2026-09-19). The pots and the settle-up
     each ended with their own version of it, so a player with both read it
     twice. */
  const recordsNote = (
    <MoreInfo short="TourneyHQ records money. It never moves it." style={{ marginTop: 14 }}>
      TourneyHQ works the money out and writes it down. Paying and collecting happen between you, off
      the app; marking something settled records that it happened.
    </MoreInfo>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* The heading this screen never had.
          Every other player screen opens with one — Board, My card, Rules,
          Messages — and this opened straight into "The pots" with no heading
          at ANY level, so a screen reader landing here had nothing to jump to
          and no way to tell which screen it was on. #143 gave every CONSOLE
          screen an h1 and swept `(app)` to keep it that way; the player group
          was never in that sweep, which is why this one survived it.

          "Money", the same word as the tab that reaches it. */}
      <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 24, margin: "0 0 4px" }}>Money</h1>
      {/* An organizer is shown every winner here and his players are not, and the screen says which. */}
      {session.viewRole !== "player" && (await potsHeldFromPlayers(session.eventId)) && (
        <p className="text-muted" style={{ fontSize: 14, margin: 0, lineHeight: 1.5 }}>{POTS_HELD_FROM_PLAYERS}</p>
      )}
      {/* ONE NUMBER FIRST, THEN MORE (Ajay, 2026-10-06). Where the tournament
          splits costs, the ledger leads with the balance — which already holds
          what the pots paid — and the itemised money sits under one labelled
          More. The pots stay on the screen only while a round with this
          player's stake in it is still being played: that is their exposure,
          which CLAUDE.md says a player walking to the first tee wants and must
          keep. Without a ledger the pots ARE the screen, as before. */}
      {!casual && <CourseChosenNote lines={await sideGamesWorkedAgain(session, session.eventId)} />}
      {(!ledger || liveStake) && <RoundMoney view={rounds} casual={casual} />}
      {ledger ? (
        <MoneyClient
          view={ledger}
          roundWaits={rounds.rounds.some((r) => r.potWaits)}
          terms={await golfTermsForEvent(session.eventId)}
          moreParts={[!liveStake && rounds.anyGame ? "Pots" : "", sideBet ? "Side game" : ""].filter(Boolean)}
          more={
            <>
              {!liveStake && <RoundMoney view={rounds} casual={casual} />}
              {sideBet}
              {recordsNote}
            </>
          }
        />
      ) : (
        <>
          {sideBet}
          {recordsNote}
        </>
      )}
    </div>
  );
}
