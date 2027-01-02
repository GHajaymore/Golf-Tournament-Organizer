import type { Session } from "@/lib/auth";
import { roundLabel } from "@/lib/domain/round-label";
import { loadEventState, playingStages } from "@/lib/services/tournament";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { potsNowOverEighteen } from "@/lib/services/skins-holes";
import { SkinsPotClient } from "@/components/SkinsPotClient";
import { scoreReader } from "@/lib/domain/round-without-a-course";
import { parseTeeSheet } from "@/lib/domain/tee-sheet";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { SideBetStart } from "@/components/SideBetStart";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { screenLocksFor } from "@/lib/services/tournament-status";
import { RoundPicker } from "@/components/RoundPicker";
import { isMatch } from "@/lib/tournament-shape";
import { casualMoney, moneyWaitsFor } from "@/lib/services/casual-round";
import { playedOnceRoundIsOver } from "@/lib/services/expenses";
import { Icon } from "@/components/Icon";
import { perPlayerPotRefusal } from "@/lib/domain/shared-ball";
import { ContestsClient } from "@/components/ContestsClient";
import { isHeadToHead } from "@/lib/stage-types";
import { potMembership, isPotEntryMode } from "@/lib/domain/pot-entry";
import { agreedUnderTheName, potAudience } from "@/lib/domain/pot-audience";
import { stakesKept } from "@/lib/domain/who-is-in";
import { golfTermsForEvent } from "@/lib/services/organization";
import { gamesShownTo } from "@/lib/services/money-shown";
import { CourseChosenNote } from "@/components/CourseChosenNote";
import { sideGamesWorkedAgain } from "@/lib/services/course-chosen-notes";
import { startedForPlayers, type GameAsked } from "@/lib/services/game-access";
import { myPlayerIds } from "@/lib/services/me";
import { ownSkinsOnly, potsOfGroup, roundPotKey, type SkinsScope } from "@/lib/domain/skins-pot";
import { fieldGamesHome } from "@/lib/domain/money-parts";

/**
 * Each fourball's own money, kept apart from the field's. THE ONE BODY OF `/group-games` (R8b: lifted out of the page unchanged
 * so Winners & money can draw it as its own section; the page and that section both mount THIS).
 *
 * A separate screen rather than more cards on Prizes & payouts, because these
 * are different money with different owners. The field's pot is the club's and
 * the organizer runs it; a group's pot is four players' own $20, and the
 * people it belongs to can run it themselves. Mixing them into one column of
 * identical cards is how somebody pays into the wrong one.
 *
 * The groups come from the round's published TEE SHEET, which is the only
 * place the app knows who is playing with whom. No sheet, no groups — and the
 * screen says so rather than rendering an empty page that looks broken.
 *
 * TourneyHQ works this out and writes it down. It never moves the money.
 */
export async function GroupGames({
  session,
  round,
  asSection,
  carry,
}: {
  session: Session;
  /** `?round=`, the round asked for (the board's round when it names none). */
  round: string | undefined;
  /**
   * Drawn as a SECTION of Winners & money (R8b: a heading of its own, anchored `#groups`) rather than as the screen `/group-games`.
   * Required: the two mounts say which they are, so one body is never drawn as both.
   */
  asSection: boolean;
  /** A query to carry across a change of round (the preview's own), so a previewed screen is not lost on the first press. */
  carry?: string;
}) {
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");
  /**
   * THE MONEY LOCK (PR L): once the tournament is completed the games' definitions — a pot, a side game, its stake —
   * are shut, and Reopen is the way out. Who is in, who has paid and who won are the ledger's and never are.
   */
  const moneyLock = await screenLocksFor(session.eventId, ["money"]);
  const moneyLocked = moneyLock.locks.length > 0;

  const weeks = playingStages(state.stages);
  // `boardStage`, the same default as `/prizes` and the player's `/me/money`.
  // A side game belongs to the round it was played in. Only the default; the
  // round picker still wins.
  const week = weeks.find((s) => s.id === round) ?? state.boardStage ?? weeks[0] ?? null;
  const rounds = weeks.map((s) => ({ stageId: s.id, label: roundLabel(weeks, s.id) }));

  /**
   * A casual round IS one group, so it does not wait for a tee sheet.
   *
   * The groups on this screen come from the round's published tee sheet,
   * because that is the only record of who is playing with whom in a field of
   * sixty. A quick round has no tee sheet and never will — it is two to eight
   * people who are all playing together, which is the same fact the sheet
   * exists to record, already known.
   *
   * So the pot is the FIELD's, keyed on `""`. Not a workaround: `potAudience`
   * returns the whole field for the empty key, and on a casual round the whole
   * field is the group — the two definitions coincide rather than one being
   * bent to fit the other.
   */
  const casual = isMatch(state.event.shape);
  /**
   * THE FIELD'S OWN POTS AND CONTESTS ARE DRAWN HERE ONLY FOR A CASUAL ROUND (R8a). A tournament offers them once, on
   * Prizes & side games, and `fieldGamesHome` is the one answer both pages ask, so a field's game is never mounted twice.
   */
  const fieldGamesHere = fieldGamesHome({ casual }) === "group-games";
  const terms = await golfTermsForEvent(session.eventId);

  /**
   * WHY NO POT CAN RUN ON THIS ROUND, OR "" — asked ONCE, because three things
   * on this screen depend on the answer and two of them were not asking.
   *
   * The refusal panel below said "Foursomes is played with one ball per side,
   * so there are no individual scores to decide a pot on", and then the screen
   * carried on offering exactly that: a sentence promising "publish a tee
   * sheet and every group gets its own pot here", and a Start a side bet
   * control whose action refuses the same round with the same words. Read off
   * the seeded club on 2026-09-20, all three in one screenful.
   *
   * The comment on that panel already stated the principle — "a control that
   * takes an answer and then rejects it is worse than one that explains
   * itself" — and the panel was the only part that kept it.
   */
  const noPerPlayerPot = week ? perPlayerPotRefusal(week) : null;

  const sheet = week ? parseTeeSheet(week.teeSheet ?? "") : null;
  // A group of one cannot run a skins game against itself. Filtering here
  // rather than in the loop keeps the empty-state message honest: "no groups"
  // then means no group that could hold a game.
  const drawn = (sheet?.groups ?? []).filter((g) => g.playerIds.length > 1);
  /**
   * A PLAYER IS SHOWN HIS OWN GROUP'S GAMES AND ANY GAME HE IS IN (`gamesShownTo`), and nothing of another group's: not its
   * name, its stakes or that it exists. Staff and a casual round are shown every one.
   */
  const games = await gamesShownTo(session, session.eventId, week?.teeSheet ?? "", state.confirmed.map((p) => p.id));

  /**
   * One net pot per group, loaded in parallel.
   *
   * Net rather than gross, and full-round rather than a nine, because that is
   * the game a fourball actually agrees on the first tee. Anything else is
   * available from the card's own controls once it exists — this is the
   * starting point, not the whole menu.
   */
  /**
   * EVERY POT A GROUP HAS, NOT THE ONE THIS SCREEN EXPECTS (2026-10-09, grid
   * cell T69). A pot is keyed on (round, net, scope, group), and this asked
   * each group for its net full-round pot only. Choosing "Front 9" on the card
   * and saving created a SECOND pot under (net, front) — which the settle-up
   * reads and this screen never showed again, so the choice appeared not to
   * stick and the money sat where nobody could see it. Prizes was taught the
   * same thing for the field's pots; this is the group half.
   *
   * A group with no pot yet still offers the default one to start.
   */
  // Who the games under each name were agreed between, read once: a skins game under a group's name follows those people, and
  // a group's card is his who agreed its game, not whoever a redraw put in the group since (`agreedUnderTheName`).
  const agreedRows = week
    ? await prisma.sideGame.findMany({ where: { stageId: week.id, groupKey: { not: "" } }, select: { stageId: true, groupKey: true, agreedWith: true } })
    : [];
  const confirmedIds = state.confirmed.map((p) => p.id);
  const agreedFor = (groupKey: string) => agreedUnderTheName(agreedRows, { stageId: week?.id ?? "", groupKey }, confirmedIds);
  const groupPotRows = (
    week
      ? await prisma.skinsPot.findMany({
          where: { stageId: week.id, groupKey: { not: "" } },
          select: { groupKey: true, net: true, scope: true, entrants: { select: { playerId: true, confirmed: true } } },
          orderBy: [{ groupKey: "asc" }, { scope: "asc" }, { net: "asc" }],
        })
      : []
  ).filter((r) => games.shows({ groupKey: r.groupKey, entryMode: "opt-in", entrantIds: r.entrants.map((e) => e.playerId), agreedWith: agreedFor(r.groupKey).people }));
  const peopleOf = (g: { name: string; playerIds: string[] }) => {
    const agreed = agreedFor(g.name);
    return agreed.sets > 0 ? agreed.people : g.playerIds;
  };
  const groups = drawn.filter(
    (g) => !games.lens || peopleOf(g).some((id) => games.mine.has(id)) || groupPotRows.some((r) => r.groupKey === g.name),
  );
  /** One pot's card for this reader: while the organizer keeps the standings, his own line of it and no other player's. */
  const cardOf = async (net: boolean, scope: SkinsScope, name: string) => {
    const view = await skinsPotFor(session.eventId, week!.id, net, scope, name);
    return view && games.lens?.held ? ownSkinsOnly(view, games.mine) : view;
  };
  const asPlayer = session.viewRole === "player";
  /** Whether a player's card of a group's game is greyed: its people have begun, so its doors refuse him. Never the desk's. */
  const hasBegun = async (name: string, game: GameAsked) => asPlayer && startedForPlayers(session.eventId, week!.id, name, game);
  const potKey = (name: string, g: { net: boolean; scope: SkinsScope }) =>
    `${name}-${g.net ? "net" : "gross"}-${g.scope}`;

  const pots = week
    ? await Promise.all(
        groups.flatMap((g) =>
          // A pot already there is always shown; a new one is not offered where the action refuses it.
          potsOfGroup(groupPotRows, g.name, !noPerPlayerPot).map(async (game) => ({
            group: g,
            key: potKey(g.name, game),
            view: await cardOf(game.net, game.scope, g.name),
            begun: await hasBegun(g.name, game),
          })),
        ),
      )
    : [];

  /**
   * Bets that are neither the club's nor one fourball's.
   *
   * Six friends across three groups who agreed something on the first tee.
   * They are stored as pots under a name the players chose, so they are found
   * by looking for group keys this round's tee sheet does not account for —
   * including any left orphaned by a redraw, which must keep working rather
   * than disappear with the money in them.
   */
  // Every group on the sheet, his or not: a group's name is reserved whoever is asking.
  const groupNames = new Set(drawn.map((g) => g.name));
  // One name per bet, however many pots it runs.
  const adHocNames = [...new Set(groupPotRows.map((r) => r.groupKey))].filter((k) => !groupNames.has(k));
  const adHoc = week
    ? await Promise.all(
        adHocNames.flatMap((name) =>
          potsOfGroup(groupPotRows, name, false).map(async (game) => ({
            name,
            key: potKey(name, game),
            view: await cardOf(game.net, game.scope, name),
            begun: await hasBegun(name, game),
          })),
        ),
      )
    : [];

  /**
   * The names already spoken for on this round, and by WHICH game.
   *
   * A game is keyed on (round, kind, name), so the same crew running skins and
   * a birdie pot under one name is two rows that settle together rather than a
   * collision. Only a tee-sheet group name is reserved outright — an ad-hoc bet
   * borrowing it would silently narrow its own audience to that fourball.
   */
  const sideGameKeys = week
    ? (
        await prisma.sideGame.findMany({
          where: { stageId: week.id, groupKey: { not: "" } },
          select: { groupKey: true, kind: true, entryMode: true, agreedWith: true, entrants: { select: { playerId: true } } },
        })
      )
        .filter((r) => games.shows({ groupKey: r.groupKey, entryMode: r.entryMode, entrantIds: r.entrants.map((e) => e.playerId), agreedWith: r.agreedWith }))
        .map((r) => ({ name: r.groupKey, kind: r.kind }))
    : [];

  /**
   * The round's own pot, for a casual round only.
   *
   * MATCHED TO THE ROUND, not to a pair of defaults. A `SkinsPot` is keyed on
   * (round, net, scope, group), so asking for the net full-round pot returns a
   * DIFFERENT ROW from a gross one or a front-nine one — an empty one, which
   * renders as "no pot yet" beside a round that has a real pot on it with real
   * money in it.
   *
   * That is exactly what happened: a level round set up with a £5 skins pot
   * created a GROSS pot, this screen asked for the NET one, and the money
   * screen showed an empty net pot while the game the players had agreed was
   * invisible. Found by reading the row back after setting one up rather than
   * by looking at the screen, which looked plausible.
   *
   * So both facts come from the round. A level round's skins are gross —
   * allocating shots the players agreed not to give would be inventing a
   * different game — and a nine-hole round's pot is over that nine.
   *
   * AND IT HAPPENED AGAIN, one format along (2026-10-10): a level Stableford
   * is stored net, setup wrote its pot from what the form asked for, and this
   * found nothing. The key is `roundPotKey` now, which setup writes with too,
   * so the two cannot work it out differently a third time.
   */
  const roundKey = week ? roundPotKey(week) : null;
  const roundPot =
    casual && week && roundKey
      ? await skinsPotFor(session.eventId, week.id, roundKey.net, roundKey.scope, "")
      : null;
  /** A game somebody has put something on: a stake, a "for a pint", or anybody in. */
  const isOn = (v: { buyInCents: number; stakeNote: string; entrantIds: readonly string[] } | null) =>
    !!v && (v.buyInCents > 0 || !!v.stakeNote?.trim() || v.entrantIds.length > 0);
  /**
   * AND EVERY OTHER GAME THE ROUND HAS (25 Dec 2026). Choosing Front 9 on the round's card starts a SECOND pot with everybody in it,
   * and this page asked for the one pair above: the second was in the settle-up, on no card, so nobody could change it or take it off.
   * The groups' pots were cured of the same fault on 9 Oct 2026 (`potsOfGroup`), and Prizes draws every one of the field's.
   *
   * Told apart by the ROW drawn, never by the holes asked for: a nine-hole round's one game keeps whatever holes it was stored under
   * (`potScopeOn`), so a round made eighteen and cut to nine again has a game stored as All 18, and it was drawn twice.
   */
  const otherRoundPots =
    casual && week && roundKey
      ? (
          await Promise.all(
            potsOfGroup(
              await prisma.skinsPot.findMany({
                where: { stageId: week.id, groupKey: "" },
                select: { groupKey: true, net: true, scope: true },
                orderBy: [{ scope: "asc" }, { net: "asc" }],
              }),
              "",
              false,
            )
              .filter((g) => g.net !== roundKey.net || g.scope !== roundKey.scope)
              .map(async (g) => ({ key: potKey("round", g), view: await skinsPotFor(session.eventId, week.id, g.net, g.scope, "") })),
          )
        ).flatMap(({ key, view }, i, all) =>
          view && isOn(view) && view.potId !== roundPot?.potId && all.findIndex((other) => other.view?.potId === view.potId) === i ? [{ key, view }] : [],
        )
      : [];

  /** The pots whose round was made eighteen holes: each card says what it is played over now, a group's and a casual round's own. */
  const overEighteen = groupPotRows.length > 0 || roundPot?.potId || otherRoundPots.length > 0 ? await potsNowOverEighteen(session.eventId) : new Set<string>();
  const isOverEighteen = (view: { potId: string | null }) => view.potId !== null && overEighteen.has(view.potId);

  /**
   * The round's own SIDE games — a birdie pot, a Nassau — for a casual round.
   *
   * These are the field's games (`groupKey: ""`), and the field's games have
   * only ever rendered on Prizes & payouts. A casual round no longer has that
   * screen, so a birdie pot set up with the round existed, held real money,
   * and appeared NOWHERE: the money screen showed an empty skins card beside
   * it and never mentioned it.
   *
   * Found the same way as the skins mismatch just above — by reading the row
   * back after setting one up, rather than by looking at a screen that seemed
   * fine. Both are the same shape of defect: money created against one key and
   * displayed from another.
   */
  const roundSideGames =
    casual && week
      ? await prisma.sideGame.findMany({
          where: { eventId: session.eventId, stageId: week.id, groupKey: "" },
          include: { entrants: true },
        })
      : [];

  // Confirmed entries only: an opt-out pot means "everyone PLAYING", and a
  // waitlisted player is not playing. The same rule Prizes uses, asked the
  // same way, so the two screens cannot disagree about who is in a pot.
  const potFieldIds = state.confirmed.map((p) => p.id);
  const potStakeholderIds = state.players.map((p) => p.id);
  const potNameOf = (id: string) => state.players.find((p) => p.id === id)?.name ?? "Unknown";
  const potModeOf = (v: string) => (isPotEntryMode(v) ? v : "opt-in");

  // The round's money, as its own screen reads it — see the card below.
  const cash = casual ? await casualMoney(session.eventId, session.email) : null;

  // Once the round is over, only those who played it — as the settle-up charges.
  const playedOnceOver = await playedOnceRoundIsOver(session.eventId, roundSideGames);
  const sideGameViews = roundSideGames.map((g) => {
    const m = potMembership(potModeOf(g.entryMode), potFieldIds, g.entrants, potStakeholderIds, playedOnceOver(g.stageId));
    return {
      id: g.id,
      kind: g.kind,
      buyInCents: g.buyInCents,
      stakeNote: g.stakeNote,
      entryMode: potModeOf(g.entryMode),
      entrantIds: m.entrants,
      // Whose stake is in and who is no longer playing (see `keepDefaultStakes`): they have a chip too.
      stakesKept: stakesKept(m.entrants, potFieldIds, state.players),
      pending: m.pending.map((playerId) => ({ playerId, name: potNameOf(playerId) })),
      excluded: m.excluded.map((playerId) => ({ playerId, name: potNameOf(playerId) })),
    };
  });

  /**
   * NAMED BETS THAT ARE NOT SKINS — the ones with no screen (sweep 1, b12,
   * 2026-10-10).
   *
   * "Start a side bet" makes a birdie pot, low net or twos among whoever is
   * picked, under a name they choose. It is stored as side games keyed on
   * that name, settled like any other pot — and was loaded by nothing: this
   * screen and Prizes both read `groupKey: ""`, the field's own, and only
   * named SKINS pots were looked up by name. So such a bet could be started
   * and never re-priced, never taken off, and anybody who asked to join from
   * their phone stayed "pending" for good, with nowhere for the organizer to
   * see them and take their stake.
   *
   * Every named bet on the round, with its games, beside the named skins.
   */
  const namedSideGames = (
    week
      ? await prisma.sideGame.findMany({
          where: { eventId: session.eventId, stageId: week.id, groupKey: { not: "" } },
          include: { entrants: true },
          orderBy: [{ groupKey: "asc" }, { createdAt: "asc" }],
        })
      : []
  ).filter((g) => games.shows({ groupKey: g.groupKey, entryMode: g.entryMode, entrantIds: g.entrants.map((e) => e.playerId), agreedWith: g.agreedWith }));
  const begunIds = (await Promise.all(namedSideGames.map(async (g) => ((await hasBegun(g.groupKey, g)) ? [g.id] : [])))).flat();
  const namedPlayedOnceOver = await playedOnceRoundIsOver(session.eventId, namedSideGames);
  const namedBets = [...new Set(namedSideGames.map((g) => g.groupKey))].map((name) => {
    // A fourball's name narrows the bet to that fourball; any other name is
    // the whole field's to join — `potAudience`, as the settle-up reads it.
    // Who that group's game was agreed between, where a redraw has kept it (`groupOfGame`): one group, one agreement.
    const agreedWith = namedSideGames.find((g) => g.groupKey === name && g.agreedWith.length > 0)?.agreedWith ?? [];
    const audience = potAudience({ groupKey: name, agreedWith }, week?.teeSheet ?? "", potFieldIds);
    // The desk is offered the sheet's group too: somebody drawn in since is the desk's to tick in (`setSideGameEntrants`).
    const onSheet = asPlayer ? [] : (drawn.find((g) => g.name === name)?.playerIds ?? []);
    const field = state.confirmed.filter((p) => audience.includes(p.id) || onSheet.includes(p.id)).map((p) => ({ id: p.id, name: p.name, playing: true }));
    return {
      name,
      field,
      games: namedSideGames
        .filter((g) => g.groupKey === name)
        .map((g) => {
          const m = potMembership(potModeOf(g.entryMode), audience, g.entrants, potStakeholderIds, namedPlayedOnceOver(g.stageId));
          return {
            id: g.id,
            kind: g.kind,
            buyInCents: g.buyInCents,
            stakeNote: g.stakeNote,
            entryMode: potModeOf(g.entryMode),
            entrantIds: m.entrants,
            begun: begunIds.includes(g.id),
            stakesKept: stakesKept(m.entrants, field.map((p) => p.id), state.players),
            pending: m.pending.map((playerId) => ({ playerId, name: potNameOf(playerId) })),
            excluded: m.excluded.map((playerId) => ({ playerId, name: potNameOf(playerId) })),
          };
        }),
    };
  });

  /**
   * ONLY THE GAMES BEING PLAYED, THEN "ADD A GAME" (2026-10-07).
   *
   * A two-man Nassau's money screen carried an empty skins card and six stake
   * boxes, five of them blank — and the owner read the list as "a bunch of
   * rounds". On a casual round the games ON (a stake, a "for a pint", or
   * anybody in) are shown; everything else is one fold below them.
   */
  const potOn = isOn(roundPot);
  const sideOn = roundSideGames.some((g) => g.buyInCents > 0 || g.stakeNote.trim() !== "");

  const fieldForBets = [...state.confirmed]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ id: p.id, name: p.name }));
  /**
   * A PLAYER STARTS A GAME WITH HIMSELF IN (piece D, the design's A1 and A2): his own entry, and the people under each name he is
   * SHOWN, by store, from the reads above (`groupPotRows`, `namedSideGames`, both through `games.shows`), cut to the field and
   * to the people whose stake under the name is paid: what the door counts as their word at a start (`consentRefusal`).
   */
  const reader = scoreReader(session.viewRole);
  const inField = new Set(fieldForBets.map((p) => p.id));
  const myIds = asPlayer ? (games.mine.size > 0 ? games.mine : await myPlayerIds(session.eventId, session.email)) : new Set<string>();
  const myPlayerId = [...myIds].find((id) => inField.has(id));
  const under = [
    ...groupPotRows.map((r) => ({
      name: r.groupKey,
      store: "skins" as const,
      people: r.entrants.filter((e) => e.confirmed).map((e) => e.playerId).filter((id) => inField.has(id)),
    })),
    ...namedSideGames.map((g) => ({
      name: g.groupKey,
      store: "side" as const,
      people: g.entrants.filter((e) => e.confirmed && !e.excluded).map((e) => e.playerId).filter((id) => inField.has(id)),
    })),
  ];

  return (
    <div {...(asSection ? { id: "groups", style: { scrollMarginTop: 16 } } : {})}>
      <ScopeLockBanner locks={moneyLock.locks} correction={moneyLock.correction} isAdmin={session.viewRole === "admin"} />
      <div className="page-head">
        {asSection ? (
          <h2 className="page-title" style={{ fontSize: 22 }}>
            {casual ? "Money game" : "Groups’ side games"}
          </h2>
        ) : (
          <h1 className="page-title">{casual ? "Money game" : "Side games"}</h1>
        )}
        {/* Two screens' worth of wording, because they are two situations.
            A tournament's version is about which of several groups a pot
            belongs to; a casual round has one group and the only question is
            what the stake is. Telling four friends that this "does not touch
            the field's money" answers a question they have never had. */}
        <p className="page-sub">
          {casual ? (
            <>
              Playing for something? Everyone in this round is in, the app works out who won
              what, and it never touches the money — it says who owes whom and you settle it
              yourselves.
            </>
          ) : (
            <>
              Games that are not the club&rsquo;s: a {terms.group}&rsquo;s own skins, or a game between
              whoever wants in wherever they are playing. Anyone in a group can set up that
              group&rsquo;s game and anyone can start a side game — neither touches the
              field&rsquo;s money, and the settle-up folds all of it into one number per player.
            </>
          )}
        </p>
      </div>

      {!casual && week && <CourseChosenNote lines={await sideGamesWorkedAgain(session, session.eventId, week.id)} />}
      {/* THE ANSWER, ABOVE THE GAMES THAT PRODUCED IT (2026-10-07).
          The round's screen links here as "The money in full", and for every
          game but skins this page held the stakes and never the result: a
          finished Nassau read as three stake boxes while the round's screen
          said who pays whom. Each player's position and the handovers, from
          the reader the round's screen uses, so the two cannot disagree. */}
      {cash?.anyGame && (
        <section className="card elev-sm" style={{ marginTop: 16, gap: 8 }} aria-label="Where the money ends up">
          <span className="card-title" style={{ fontSize: 15 }}>Where the money ends up</span>
          {cash.final ? (
            <>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                {cash.positions.map((p) => (
                  <li key={p.name} data-position style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 15 }}>
                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{p.name}</span>
                    <b style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{p.text}</b>
                  </li>
                ))}
              </ul>
              {cash.handovers.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 15, lineHeight: 1.7 }}>
                  {cash.handovers.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              ) : cash.gamesNotWorkedOut ? null : (
                <p style={{ margin: 0, fontSize: 15 }}>Everyone&rsquo;s square.</p>
              )}
              {cash.gamesNotWorkedOut && <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>{cash.gamesNotWorkedOut}</p>}
            </>
          ) : (
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
              {cash.stake ? `${cash.stake} ` : ""}
              {moneyWaitsFor(state, cash)}
            </p>
          )}
        </section>
      )}

      {rounds.length > 1 && week && (
        <div className="card elev-sm" style={{ marginTop: 12 }}>
          <div className="field" style={{ maxWidth: 260 }}>
            <label htmlFor="group-games-round">Round</label>
            {/* Was `disabled`: it listed every round of the event, showed the
                current one, and could not be changed — on a page that reads
                `?round=` and renders whichever round it is given. */}
            <RoundPicker id="group-games-round" rounds={rounds} activeStageId={week.id} carry={carry} />
          </div>
        </div>
      )}

      {!week && (
        <div className="card elev-sm" style={{ marginTop: 16 }}>
          <p className="text-muted" style={{ margin: 0, fontSize: 13.5 }}>
            No rounds yet. Add a round and publish its tee sheet, and each group can run its own
            game here.
          </p>
        </div>
      )}

      {/* ONE BALL PER SIDE, SO NO PER-PLAYER POT (2026-09-20).
          Skins, birdies, low net: every game on this screen is decided by what
          a PLAYER did on a hole, and a foursomes has one card per side. The
          actions refuse it — see `perPlayerPotRefusal` — and this is the
          screen saying so BEFORE somebody types a stake, because a control
          that takes an answer and then rejects it is worse than one that
          explains itself. Measured on a seeded foursomes whose £5 pot could
          never settle. */}
      {noPerPlayerPot && (
        <div className="card elev-sm" style={{ marginTop: 16 }}>
          <span className="card-title" style={{ fontSize: 14 }}>
            No pots on this round
          </span>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.6 }}>
            {noPerPlayerPot}
          </p>
        </div>
      )}

      {/* NOT shown on a casual round, and this is the change that made the
          screen usable there at all. It told four friends to publish a tee
          sheet — apparatus a quick round does not have and is never offered —
          so the money screen's entire content was an instruction they could
          not follow. Their pot renders below instead. */}
      {/* And NOT on a round that can hold no pot whatever the tee sheet says.
          "Publish one and every group gets its own pot here" is an instruction
          with no outcome on a foursomes — the panel directly above has just
          explained that there are no individual scores to divide, and this
          promised the opposite two inches below it. */}
      {week && drawn.length === 0 && !casual && !noPerPlayerPot && (
        <div className="card elev-sm" style={{ marginTop: 16 }}>
          <p className="text-muted" style={{ margin: 0, fontSize: 13.5 }}>
            No tee sheet on this round yet, so the app doesn&rsquo;t know who is playing with whom
            — publish one and every group gets its own pot here. A side game doesn&rsquo;t wait for
            it: name it, pick who&rsquo;s in, and it settles the same way.
          </p>
        </div>
      )}

      {/* The whole round's pot. Everyone playing is in it. Once it is a game
          being played — otherwise it is under "Add a game" below. */}
      {fieldGamesHere && roundPot && roundKey && week && potOn && (
        <SkinsPotClient locked={moneyLocked}
          key={potKey("round", roundKey)}
          rounds={rounds}
          activeStageId={week.id}
          view={roundPot}
          overAllEighteen={isOverEighteen(roundPot)}
          reader={reader}
          groupKey=""
          groupLabel="Everyone in this round"
        />
      )}

      {fieldGamesHere &&
        week &&
        otherRoundPots.map(({ key, view }) => (
          <SkinsPotClient locked={moneyLocked}
            key={key}
            rounds={rounds}
            activeStageId={week.id}
            view={view}
            overAllEighteen={isOverEighteen(view)}
            reader={reader}
            groupKey=""
            groupLabel="Everyone in this round"
          />
        ))}

      {pots.map(({ group, key, view, begun }) =>
        view ? (
          <SkinsPotClient locked={moneyLocked} begun={begun}
            key={key}
            rounds={rounds}
            activeStageId={week!.id}
            view={view}
            overAllEighteen={isOverEighteen(view)}
            reader={reader}
            groupKey={group.name}
            groupLabel={group.name}
          />
        ) : null,
      )}

      {/* The round's own side games, for a casual round. Contests are empty on
          purpose: a closest-to-the-pin is a thing a club puts on for a field,
          and this screen belongs to the people playing. */}
      {fieldGamesHere && week && sideOn && (
        <ContestsClient locked={moneyLocked}
          roundLabel="this round"
          stageId={week.id}
          contests={[]}
          sideGames={sideGameViews}
          field={state.confirmed.map((p) => ({ id: p.id, name: p.name, playing: true }))}
          /* The intent this screen has always had, now honoured by the
             component: a closest-to-the-pin is a thing a club puts on for a
             field, and this screen belongs to the people playing. Passing an
             empty list was not enough — the adder and the whole block
             rendered anyway. */
          contestsApply={false}
          headToHead={isHeadToHead(week.type)}
          rows="on"
        />
      )}

      {/* The bets that cross fourballs, after the fourballs' own. */}
      {adHoc.map(({ name, key, view, begun }) =>
        view ? (
          <SkinsPotClient locked={moneyLocked} begun={begun}
            key={key}
            rounds={rounds}
            activeStageId={week!.id}
            view={view}
            overAllEighteen={isOverEighteen(view)}
            reader={reader}
            groupKey={name}
            groupLabel={name}
          />
        ) : null,
      )}

      {/* And the named bets that are not skins — see `namedBets`. Only the
          games each one is running: a named bet is what was agreed, not a
          menu of everything else that could be. */}
      {week &&
        namedBets.map((bet) => (
          <ContestsClient locked={moneyLocked}
            key={`named-${bet.name}`}
            roundLabel={bet.name}
            title={`${bet.name} — side game`}
            stageId={week.id}
            groupKey={bet.name}
            contests={[]}
            sideGames={bet.games}
            field={bet.field}
            contestsApply={false}
            headToHead={isHeadToHead(week.type)}
            rows="on"
          />
        ))}

      {/* THE DOOR, CLOSED ON THE ROUND THAT REFUSES EVERYTHING BEHIND IT.
          `saveSideGame` turns a shared-ball round down with the same sentence
          the panel above prints, so this opened a form, took a name, a stake
          and a list of players, and then said no. Offered again the moment the
          organizer picks a round that plays its own ball — the picker is right
          there, which is the thing to do about it. */}
      {/* EVERY GAME NOT BEING PLAYED, ONE FOLD (casual — see `potOn`). Open
          when nothing is on yet, because then adding one is the only thing
          this screen is for. */}
      {fieldGamesHere && week && !noPerPlayerPot && (
        <details open={!potOn && !sideOn && otherRoundPots.length === 0} style={{ marginTop: 16 }}>
          <summary
            className="touch-target"
            style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 15, fontWeight: 600, color: "var(--color-accent-200)", listStyle: "none" }}
          >
            <Icon name="plus" aria-hidden /> Add a game
          </summary>
          {roundPot && !potOn && (
            <SkinsPotClient locked={moneyLocked} rounds={rounds} activeStageId={week.id} view={roundPot} overAllEighteen={isOverEighteen(roundPot)} reader={reader} groupKey="" groupLabel="Everyone in this round" />
          )}
          <ContestsClient locked={moneyLocked}
            roundLabel="this round"
            stageId={week.id}
            contests={[]}
            sideGames={sideGameViews}
            field={state.confirmed.map((p) => ({ id: p.id, name: p.name, playing: true }))}
            contestsApply={false}
            headToHead={isHeadToHead(week.type)}
            rows="off"
            title="More games, settled by the scores"
          />
          <SideBetStart locked={moneyLocked}
            stageId={week.id}
            field={fieldForBets}
            groups={sheet?.groups ?? []}
            taken={[
              ...[...groupNames].map((name) => ({ name, kind: "*" })),
              ...adHocNames.map((name) => ({ name, kind: "skins" })),
              ...sideGameKeys,
            ]}
            asPlayer={asPlayer}
            playerId={myPlayerId}
            under={under}
          />
        </details>
      )}

      {!casual && week && !noPerPlayerPot && (
        <SideBetStart locked={moneyLocked}
          stageId={week.id}
          field={fieldForBets}
          groups={sheet?.groups ?? []}
          taken={[
            ...[...groupNames].map((name) => ({ name, kind: "*" })),
            ...adHocNames.map((name) => ({ name, kind: "skins" })),
            ...sideGameKeys,
          ]}
          asPlayer={asPlayer}
          playerId={myPlayerId}
          under={under}
        />
      )}
    </div>
  );
}
