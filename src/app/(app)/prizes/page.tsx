import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { roundLabel } from "@/lib/domain/round-label";
import { loadEventState, playingStages } from "@/lib/services/tournament";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { potsNowOverEighteen } from "@/lib/services/skins-holes";
import { isSkinsScope, type SkinsScope } from "@/lib/domain/skins-pot";
import { SkinsPotClient } from "@/components/SkinsPotClient";
import { scoreReader } from "@/lib/domain/round-without-a-course";
import Link from "@/components/RoomLink";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { PrizesClient } from "@/components/PrizesClient";
import { ContestsClient } from "@/components/ContestsClient";
import { MoreInfo } from "@/components/MoreInfo";
import { isHeadToHead } from "@/lib/stage-types";
import { needsTeams } from "@/lib/formats";
import { perPlayerPotRefusal, sharedBallRound } from "@/lib/domain/shared-ball";
import { potMembership, isPotEntryMode } from "@/lib/domain/pot-entry";
import { stakesKept } from "@/lib/domain/who-is-in";
import { resolveMoneyMode } from "@/lib/domain/money-mode";
import { potCents } from "@/lib/domain/money";
import { MoneySetup } from "@/components/MoneySetup";
import { MoneyModeLine } from "@/components/MoneyModeLine";
import { SettleHalf } from "@/components/money/SettleHalf";
import { settleHalfFor } from "@/lib/services/money-settle";
import { potsHeldFromPlayers, POTS_HELD_FROM_PLAYERS } from "@/lib/services/money-shown";
import { prizeAwardWhenNow, prizeFieldFor } from "@/lib/services/prize-field";
import { contestsToConfirmAgain, prizesToConfirmAgain } from "@/lib/services/confirm-again";
import { contestStatesFor, playedOnceRoundIsOver, sidePotStates } from "@/lib/services/expenses";
import { roundAndWholeEvent } from "@/lib/domain/contest-board";
import { SetupFlowFooter } from "@/components/SetupFlowRail";
import { setupRailFor, screenLocksFor } from "@/lib/services/tournament-status";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { keepingPreview, screensShownFor } from "@/lib/services/screens-shown";
import { SectionFold } from "@/components/setup/SectionFold";
import { fieldGamesHome, prizeTableHalf } from "@/lib/domain/money-parts";
import { MONEY_MODE_LABEL } from "@/lib/domain/money-mode";
import { isMatch } from "@/lib/tournament-shape";
import { CourseChosenNote } from "@/components/CourseChosenNote";
import { sideGamesWorkedAgain } from "@/lib/services/course-chosen-notes";

export const metadata = screenMetadata("/prizes");

export default async function PrizesPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string }>;
}) {
  const session = await requireScreen("prizes");
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");
  const params = await searchParams;

  // The skins pot lives here rather than on its own screen because it is a
  // payout, and this is where a club already comes to settle up. Per round,
  // because a league runs one a week.
  const weeks = playingStages(state.stages);
  // `boardStage` — the round whose money there is anything to settle for. The
  // player's own `/me/money` resolves it the same way, and two money screens
  // defaulting to different rounds is the worst place for them to disagree.
  // Only the default; the round picker still wins.
  const week = weeks.find((s) => s.id === params.round) ?? state.boardStage ?? weeks[0] ?? null;

  // The field a prize is awarded from, in the orders the winner picker opens on: ONE answer for this screen and Winners & money (R8b).
  const prizeField = prizeFieldFor(state, await prizeAwardWhenNow(session.eventId));
  /**
   * Every game this round runs, not a fixed gross-and-net pair.
   *
   * Gross and net are separate games with separate money, and a league adds a
   * second axis: front nine and back nine. Four games on one night is
   * ordinary. This asked for exactly two whole-round pots, so the other two
   * could be created from the scope dropdown and then never shown again.
   *
   * A round with no pot yet still offers ONE to set up — otherwise there is
   * no way to start the first one from an empty screen.
   */
  const potRows = week
    ? await prisma.skinsPot.findMany({
        // The club's pots. A fourball's own game belongs on Side games —
        // without this the field's pot rendered once per group pot on the
        // round, with a duplicate React key, and no group pot appeared.
        where: { stageId: week.id, groupKey: "" },
        select: { net: true, scope: true },
        orderBy: [{ scope: "asc" }, { net: "asc" }],
      })
    : [];
  const wanted = potRows.length
    ? potRows.map((p) => ({ net: p.net, scope: (isSkinsScope(p.scope) ? p.scope : "full") as SkinsScope }))
    : [{ net: true, scope: "full" as SkinsScope }];
  const skinsGames = week
    ? (
        await Promise.all(
          wanted.map(async (w) => ({
            key: `${w.net ? "net" : "gross"}-${w.scope}`,
            view: await skinsPotFor(session.eventId, week.id, w.net, w.scope, ""),
          })),
        )
      ).filter((g): g is { key: string; view: NonNullable<typeof g.view> } => g.view !== null)
    : [];
  // The pots whose round was made eighteen holes: each card says what it is played over now.
  const overEighteen = potRows.length > 0 ? await potsNowOverEighteen(session.eventId) : new Set<string>();
  const prizes = await prisma.prize.findMany({
    where: { eventId: session.eventId },
    orderBy: { position: "asc" },
  });
  const confirmAgain = await prizesToConfirmAgain(session.eventId, prizes);

  // This round's side bets. Scoped to the round for the same reason the skins
  // pot is: a KP is a hole on a day, not a tournament-wide setting. And the
  // whole tournament's, which belongs to no round and is named here or nowhere.
  const contests = week
    ? await prisma.contest.findMany({
        where: { eventId: session.eventId, stageId: { in: roundAndWholeEvent(week.id) } },
        orderBy: { createdAt: "asc" },
        include: { entrants: true },
      })
    : [];
  const contestStateOf = await contestStatesFor(session.eventId);
  // The note on one whose winner was disqualified, and who is: the committee may still name him (`disqualifiedWinnerWords`).
  const contestsAgain = await contestsToConfirmAgain(session.eventId);
  const ruledOut = new Set(state.players.filter((p) => p.status === "disqualified").map((p) => p.id));
  // And who has left, withdrawn or on the waiting list: what was measured stands, so they can still be named, and taken off.
  const hasLeft = new Set(state.players.filter((p) => p.status !== "confirmed" && p.status !== "disqualified").map((p) => p.id));

  /**
   * The pots the cards settle. No winner is stored for these by design.
   *
   * THE CLUB'S, exactly as the skins query above says of itself — a fourball's
   * own game belongs on Side games. Without the filter this fetched every
   * side game on the round and the screen picks one per kind, so Group 2's
   * private £5 birdie pot rendered under the club's "Birdie pot" heading. Its
   * membership was then resolved against the whole confirmed field, so a
   * 24-player outing read "In the pot (24)" with every chip lit while the same
   * pot settled among Group 2's four.
   *
   * Worse than a wrong number: the controls beneath it acted on a different
   * game. Ticking a chip sent field ids and was refused, and re-pricing the
   * pot wrote the FIELD's row — creating the club pot the screen was only
   * pretending to show.
   */
  const sideGames = week
    ? await prisma.sideGame.findMany({
        where: { eventId: session.eventId, stageId: week.id, groupKey: "" },
        include: { entrants: true },
      })
    : [];
  // Once the round is over, an opt-out pot holds only those who played it —
  // the reading the settle-up charges by. See `playedOnceRoundIsOver`.
  const playedOnceOver = await playedOnceRoundIsOver(session.eventId, [...contests, ...sideGames]);
  // What each card-settled pot paid, once final, and which wait for a dispute — see `sidePotStates`.
  const potStates = week ? await sidePotStates(session.eventId, week.id) : null;
  // Why no pot can be worked out from this round's cards, or null — asked once, for the panel and both kinds of pot.
  const noCardPots = week ? perPlayerPotRefusal(week) : null;
  // A pot already staked stays on the screen whatever the round now says: hidden, its stake could not be
  // seen or taken off (the round may have been set to one card for the side afterwards).
  const skinsShown = skinsGames.filter((g) => !noCardPots || g.view.buyInCents > 0 || g.view.stakeNote !== "");

  /**
   * The field a pot draws its members from, and a name for an id.
   *
   * Confirmed entries only: an opt-out pot means "everyone PLAYING", and a
   * waitlisted player is not playing. Shared by both pot types so they cannot
   * disagree about who the field is.
   */
  const fieldIds = state.confirmed.map((p) => p.id);
  /**
   * And everyone with a row, whatever their status.
   *
   * A stake the organizer has taken stays in the pot when its payer withdraws
   * — see `potMembership`, and `skinsPotFor`, which has said so since it was
   * written. Without this the paid entrant vanished from the pot's own screen.
   */
  const stakeholderIds = state.players.map((p) => p.id);
  // Over the whole roster too, or a withdrawn entrant the pot still holds
  // money for renders as "Unknown" on the screen that lists them.
  const nameOf = (id: string) => state.players.find((p) => p.id === id)?.name ?? "Unknown";
  // A stored mode is free text; anything unrecognised falls back to the
  // original behaviour rather than to whichever branch happens to be the else.
  const modeOf = (v: string) => (isPotEntryMode(v) ? v : "opt-in");

  // How this tournament handles money at all, and the kitty when it keeps one.
  const org = await prisma.organization.findUnique({
    where: { id: state.event.organizationId },
    // `country` and `communityNoun` beside the kind: the kind alone cannot
    // know whether this outfit is a society or a league, and both the money
    // line and the setup card below name it in a sentence.
    select: {
      name: true,
      shortName: true,
      kind: true,
      country: true,
      communityNoun: true,
      moneyMode: true,
      currencySymbol: true,
    },
  });
  const moneyMode = resolveMoneyMode({
    eventMode: state.event.moneyMode,
    orgMode: org?.moneyMode,
    orgKind: org?.kind,
  });
  const isStaff = session.role === "admin" || session.role === "assistant";
  /**
   * WHICH REDESIGNED SCREENS THIS REQUEST SHOWS (`screensShownFor`; "building", so only a `?stepper=1&build=1` preview off
   * production). `money` is Winners & money: while it is shown the settle half (the season's skins, the kitty, the ledger, who
   * won each prize) is drawn THERE and never here, so no control is on both screens (R8b).
   */
  const shown = await screensShownFor(session);
  const moneyShown = shown.has("money");
  /** Winners & money's address, inside the preview this request is in (never a bare `/money`, which sends a plain visit away). */
  const moneyHref = await keepingPreview("/money");
  /**
   * The settle half, read once through the sinks (`settleHalfFor`) for the screen that draws it. Winners & money reads it
   * itself, so this screen reads it only while it still draws it.
   */
  const settle = moneyShown
    ? null
    : await settleHalfFor({ eventId: session.eventId, email: session.email, name: session.name, isStaff, moneyMode });

  /**
   * A step of setting up, which is why this screen carries the set-up footer.
   *
   * Staff only: the guide is an organizer's, and the footer's Back and Next walk
   * screens a player cannot open. Null for everybody else, which is exactly
   * what `SetupFlowFooter` renders nothing for — see its first line.
   */
  const flow = isStaff ? await setupRailFor(session.eventId) : null;
  /**
   * THE MONEY LOCK (PR L): a completed tournament's prize table, one-prize rule, pot and contest definitions and
   * money mode are shut, and Reopen is the way out. The ledger below (who has paid, the kitty, the expenses, the
   * settle-up) and awarding a prize are never behind it. Docs: `docs/claude/lock-scopes.md`.
   */
  const moneyLock = await screenLocksFor(session.eventId, ["money"]);
  const moneyLocked = moneyLock.locks.length > 0;

  /**
   * THE REDESIGNED PRIZES & SIDE GAMES (R8a), drawn only while its key is shown (`screensShownFor`; "building", so only a
   * `?stepper=1&build=1` preview off production). What is OFFERED, in one place: how money works first (folded to one line on a
   * phone), then the prize table, then the field's pots and contests. The settle half (who won each prize, the season's
   * skins, the kitty, the ledger) is drawn below until Winners & money is shown (R8b), and by Winners & money after, so no
   * control is ever in neither place or in both. Every control's part is `moneyPartOf`; the actions are unchanged.
   */
  const newScreen = shown.has("prizes");
  /** The field's pots and contests are mounted ONCE: here for a tournament, on `/group-games` for a casual round. */
  const fieldGamesHere = fieldGamesHome({ casual: isMatch(state.event.shape) }) === "prizes";
  const moneyAnswered = state.event.moneyMode !== "" || !!org?.moneyMode;
  const moneySetup = isStaff ? (
    <MoneySetup
      mode="tournament"
      eventMode={state.event.moneyMode}
      orgMode={org?.moneyMode ?? ""}
      orgKind={org?.kind ?? ""}
      clubName={org?.shortName || org?.name || ""}
      eventEntry={state.event.expenseEntry}
      locked={moneyLocked}
    />
  ) : null;

  return (
    <>
      {isStaff && <ScopeLockBanner locks={moneyLock.locks} correction={moneyLock.correction} isAdmin={session.viewRole === "admin"} />}
      <div style={{ marginBottom: 20 }} {...(newScreen ? { "data-prizes-screen": "" } : {})}>
        {/* "Set up" while the guide is still running, because that is what
            this screen is then: the last question before the tournament can
            be handed over. It goes back to being a results screen the moment
            setup is finished. The redesigned screen is the offer half only,
            so it is always "Set up" (step 3 §4.1). */}
        <div className="page-kicker">
          {newScreen
            ? flow && !flow.complete && !moneyLocked
              ? "Set up"
              : moneyShown
                ? "Prizes"
                : "Prizes & money"
            : flow && !flow.complete
              ? "Set up"
              : "Results"}
        </div>
        <h1 className="page-title">Prizes &amp; side games</h1>
        {newScreen ? (
          <p className="page-sub" style={{ marginTop: 6 }}>
            {moneyShown ? (
              <>
                The prize list, pots and contests you offer. Each pot and contest keeps who is in it and who has paid on its own card.
                Who won each prize, the kitty and the ledger are on <Link href={moneyHref}>Winners &amp; money</Link>.{" "}
              </>
            ) : (
              <>The prize list, pots and contests you offer. Winners and who has paid are below until Winners &amp; money opens.{" "}</>
            )}
            <strong>TourneyHQ works out and records who is owed what. It does not pay anyone.</strong>{" "}
            {fieldGamesHere && <a href="#side-games">Jump to side games</a>}
          </p>
        ) : (
          /* One line, the rest an ⓘ away (2026-10-05). */
          <MoreInfo short="The prize list, the purse, and who won." style={{ marginTop: 6 }}>
            Define the prize list and purse, then award winners. Flight winners, skins, closest-to-pin,
            long drive and any specials.
          </MoreInfo>
        )}
      </div>
      {/* Before any of the money, because it decides what all of it means —
          see the note on the component. The picker itself stays at the foot of
          the screen with the other settings; this is the statement. */}
      <MoneyModeLine
        eventMode={state.event.moneyMode}
        orgMode={org?.moneyMode ?? ""}
        orgKind={org?.kind ?? ""}
        orgCountry={org?.country ?? ""}
        orgNoun={org?.communityNoun ?? ""}
        clubName={org?.shortName || org?.name || ""}
        href={isStaff ? "#money-setup" : undefined}
      />
      {/* The staff are shown every winner here and the players are not yet, so the screen says which. */}
      {(await potsHeldFromPlayers(session.eventId)) && (
        <p className="text-muted" style={{ fontSize: 14, margin: "0 0 16px", lineHeight: 1.5 }}>{POTS_HELD_FROM_PLAYERS}</p>
      )}
      <CourseChosenNote lines={isMatch(state.event.shape) ? [] : await sideGamesWorkedAgain(session, session.eventId)} />
      {/* FIRST, AND ONE LINE ON A PHONE (R8a): the answer decides what everything below means. Open until the first answer is
          given; once it is, the fold says it ("Money: …") and the press is one tap away. A change of mode deletes nothing. */}
      {newScreen && moneySetup && (
        <SectionFold
          id="money-setup"
          title="How money works here"
          state={`Money: ${moneyMode === "none" ? "costs outside the app" : MONEY_MODE_LABEL[moneyMode]}`}
          needsYou={!moneyAnswered}
          openOnPhone={!moneyAnswered}
        >
          {/* Said inside the fold, not on its one line: a long line in the fold's button overflowed a 320px phone. */}
          <p className="text-muted" style={{ margin: "0 0 8px", fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>
            A change keeps your prize list and side games.
          </p>
          {moneySetup}
        </SectionFold>
      )}
      {/* WHERE PRIZES ARE AWARDED (A2): the track's Finish stop, Winners & money, lands here (`WINNERS_DOOR`) until its own room is on. */}
      <div id="winners" style={{ scrollMarginTop: 16, minWidth: 0 }}>
      <PrizesClient
        prizes={prizes.map((p) => ({
          id: p.id,
          category: p.category,
          detail: p.detail,
          amount: p.amount,
          winnerId: p.winnerId,
          counts: p.countsForOnePrize,
          confirmAgain: confirmAgain.get(p.id),
        }))}
        part={prizeTableHalf("prizes", moneyShown)}
        players={prizeField.players}
        disqualified={state.players.filter((p) => p.status === "disqualified").map((p) => ({ id: p.id, name: p.name }))}
        flights={prizeField.flights}
        byScore={prizeField.byScore}
        rounds={prizeField.rounds}
        waits={prizeField.waits}
        names={prizeField.names}
        awardRefusal={prizeField.awardRefusal}
        onePrizePerPlayer={state.event.onePrizePerPlayer}
        locked={moneyLocked}
      />
      </div>
      {/* ONE BALL PER SIDE, SO NO PER-PLAYER POT — THE CLUB'S OWN SCREEN.
          `/group-games` said this from the day the rule landed (#495) and this
          one did not, which is the wrong way round: that screen is a
          fourball's private game and THIS is where a club sets up the pots
          everybody pays into. The actions refuse either way, so nothing could
          be taken — but the controls were offered, a stake could be typed, and
          the refusal arrived only on save. A control that takes an answer and
          then rejects it is worse than one that explains itself, which is the
          reason #495 gave for the other screen.
          Read off the seeded foursomes on 2026-09-20: skins, low gross, low
          net and the birdie pot all offered, with nothing saying why they
          could never settle. */}
      {newScreen && fieldGamesHere && <div id="side-games" style={{ scrollMarginTop: 16 }} />}
      {fieldGamesHere && week && noCardPots && (
        <section className="card elev-sm" style={{ marginTop: 16 }}>
          <span className="card-title" style={{ fontSize: 14 }}>
            No pots on this round
          </span>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.6 }}>
            {noCardPots}
          </p>
          {/* Said here rather than left to be inferred: the club's PRIZE list
              above is unaffected, because a prize is awarded by the committee
              to whoever they name — a side included — and never worked out
              from an individual score. */}
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.6 }}>
            Prizes are unaffected: those are awarded, not worked out from the cards, so a side can
            be named as the winner of one.
          </p>
        </section>
      )}
      {fieldGamesHere &&
        week &&
        skinsShown.map((g) => (
          <SkinsPotClient
            key={g.key}
            rounds={weeks.map((s) => ({ stageId: s.id, label: roundLabel(weeks, s.id) }))}
            activeStageId={week.id}
            view={g.view}
            overAllEighteen={g.view.potId !== null && overEighteen.has(g.view.potId)}
            reader={scoreReader(session.viewRole)}
            locked={moneyLocked}
          />
        ))}
      {/* Side bets sit with the skins pot for the same stated reason: they are
          a payout, and this is where a club comes to settle up. Per round,
          because closest-to-the-pin is a hole on a day rather than a
          tournament-wide setting. A round kept on one card for the side keeps
          its contests and its match bets; only the pots its cards cannot
          settle are left out (`noCardPots`). */}
      {fieldGamesHere && week && !sharedBallRound(week.format) && (
        <ContestsClient
          noCardPots={noCardPots !== null}
          playedBySides={needsTeams(week.format)}
          roundLabel={roundLabel(weeks, week.id)}
          stageId={week.id}
          contests={contests.map((c) => {
            // One rule for both modes — see potMembership. Opt-in counts the
            // rows that exist; opt-out counts the field minus whoever said
            // otherwise, so a weekly contest needs no ticking and a player
            // entered later joins by himself.
            const m = potMembership(modeOf(c.entryMode), fieldIds, c.entrants, stakeholderIds, playedOnceOver(c.stageId));
            const winnerIds = c.entrants.filter((e) => e.won).map((e) => e.playerId);
            // Whoever has a stake in it or holds its prize, and is not in the field the chips are drawn from.
            const inItOrWon = [...new Set([...m.entrants, ...winnerIds])].map((id) => ({ id, name: nameOf(id) }));
            return {
              id: c.id,
              kind: c.kind,
              name: c.name,
              hole: c.hole,
              buyInCents: c.buyInCents,
              sponsorName: c.sponsorName,
              sponsorUrl: c.sponsorUrl,
              entryMode: modeOf(c.entryMode),
              entrantIds: m.entrants,
              stakesKept: stakesKept(m.entrants, fieldIds, state.players),
              winnerIds,
              state: contestStateOf({ id: c.id, stageId: c.stageId, winnerIds }),
              confirmAgain: contestsAgain.get(c.id),
              disqualified: inItOrWon.filter((p) => ruledOut.has(p.id)),
              left: inItOrWon.filter((p) => hasLeft.has(p.id)),
              eventWide: c.stageId === "",
              potCents: potCents(c.buyInCents, m.entrants.length),
              pending: m.pending.map((playerId) => ({
                playerId,
                name: nameOf(playerId),
              })),
              excluded: m.excluded.map((playerId) => ({ playerId, name: nameOf(playerId) })),
            };
          })}
          sideGames={sideGames.map((g) => {
            const m = potMembership(modeOf(g.entryMode), fieldIds, g.entrants, stakeholderIds, playedOnceOver(g.stageId));
            return {
            id: g.id,
            kind: g.kind,
            buyInCents: g.buyInCents,
            stakeNote: g.stakeNote,
            entryMode: modeOf(g.entryMode),
            /**
             * Confirmed stakes only — the same rule the contests follow, and
             * this was the one place not following it.
             *
             * A player putting their own name down from the app writes an
             * unconfirmed row: an intention, not a stake. Counting it here put
             * money in the pot that nobody had handed over, so the payout was
             * split more ways than there was cash.
             */
            entrantIds: m.entrants,
            stakesKept: stakesKept(m.entrants, fieldIds, state.players),
            // And who still owes, so there is somewhere to collect it from.
            pending: m.pending.map((playerId) => ({ playerId, name: nameOf(playerId) })),
            excluded: m.excluded.map((playerId) => ({ playerId, name: nameOf(playerId) })),
            result: potStates?.results.get(g.id)?.map((n) => ({ ...n, name: nameOf(n.playerId) })),
            inDispute: potStates?.inDispute.has(g.id) ?? false,
            };
          })}
          field={state.confirmed.map((p) => ({ id: p.id, name: p.name, playing: true }))}
          /* A Nassau is three bets on one MATCH, so it is only offered where
             this round draws opponents — see the prop. */
          headToHead={isHeadToHead(week.type)}
          locked={moneyLocked}
        />
      )}
      {/* The season's skins, the kitty and the ledger: the settle half, drawn here only while Winners & money (`money`) is not
          shown. The one boolean is `moneyShown`; `settle` is read only when it is false. */}
      {settle && (
        <SettleHalf
          settle={settle}
          moneyMode={moneyMode}
          rounds={weeks.map((s) => ({ id: s.id, label: roundLabel(weeks, s.id) }))}
          isStaff={isStaff}
        />
      )}

      {/* How money is handled at all, last: it is a setting, and a setting
          belongs under the thing it configures rather than above it. What was
          missing is the other half — the screen never SAID which mode was in
          force until you had scrolled past everything it governs. That is
          `MoneyModeLine` at the top, and this is where it jumps to. */}
      {/* Where the redesigned screen draws it is at the TOP, folded (above); the one boolean is `newScreen`. */}
      {!newScreen && moneySetup && (
        <div id="money-setup" style={{ scrollMarginTop: 16 }}>
          {moneySetup}
        </div>
      )}
      <SetupFlowFooter flow={flow} href="/prizes" />
    </>
  );
}
