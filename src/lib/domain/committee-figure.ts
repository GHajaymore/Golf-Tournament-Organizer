/**
 * A PLAYER WITH NO HANDICAP INDEX, IN A ROUND SCORED NET — the one rule, and the words every screen says
 * about it (lane N, PR A; design `design-no-index-net.md`, 14 Nov 2026).
 *
 * The finding: nothing in the app asked. A member whose roster says "no index" (`handicapSource: "none"`)
 * is stored with a handicap of 0, the pricing chain reads that 0, and the player is scored as a scratch
 * golfer in every net, Stableford and match round — with no notice to anybody.
 *
 * What the Rules say. A Course Handicap is worked from a Handicap Index (Rules of Handicapping 6.1); with
 * none there is nothing to work from, and nought is not "none" — it is a scratch golfer's index. In a
 * handicap competition it is the Committee that works out the player's strokes (Rules of Golf 3.3b(4),
 * as worded since 2023). So the strokes are the committee's to give, and the app asks the committee and
 * nobody else. What it gives is a Course Handicap for that round in whole strokes
 * (`RoundHandicap.override`), never an index typed onto the player: the roster keeps saying "no index",
 * which is true.
 *
 * ONE FUNCTION decides who needs strokes (`needsCommitteeFigure`), and every screen that mentions it asks
 * it: the band on Rounds & formats, the launch warning, What's next, the setup rail, the notes on the
 * doors players come in by, and Replace on the tee sheet. `no-index-is-asked-in-one-place.test.ts`
 * refuses a second copy.
 *
 * TWO SETS OF WORDS, ONE SWITCH (`SINK_LIVE`, the panel's amendment 12.1). Until the pricing chain stops
 * scoring a player with no figure (PR B), such a player IS scored from a stored index 0, and the words say
 * exactly that: "scored as a scratch golfer (handicap index 0)" — not "off 0", which is false on rated tees
 * whose Course Rating is not par. PR B flips `SINK_LIVE` in the commit that makes the other set true ("their
 * cards wait, with no net score"). Every builder takes `sinkLive` as a REQUIRED argument, so no screen
 * can print one set while the app does the other.
 *
 * On a screen, the committee is "you" to staff and "the organizer" to everybody else (the panel, 12.1).
 *
 * Pure: no clock, no database.
 */

import { hasIndex, parseStrokesInput } from "./handicap-label";
import { isNetBasis } from "./match-entry";
import { potMembership, type PotDecision, type PotEntryMode } from "./pot-entry";
import { potAudience } from "./pot-audience";
import { parseTeeSheet } from "./tee-sheet";

/**
 * WHETHER THE PRICING CHAIN STOPS AT A PLAYER WITH NO FIGURE. False in PR A: the chain still reads the
 * stored 0. PR B sets it true in the same commit as the sink (`committee-figure.test.ts` pins it).
 */
export const SINK_LIVE: boolean = false;

/** The band's anchor on Rounds & formats; every link to it lands here with the first box focused. */
export const NEEDS_STROKES_ANCHOR = "needs-strokes";

/**
 * WHAT THE RULE ASKS OF THE ROUND, FOR THIS PLAYER: how the round is scored, and whether this player is in a
 * NET SIDE GAME in it (review of #1144, C2). A gross round is not the end of it: a skins pot is net by
 * default (`SkinsPot.net`) and low net is net on any round, and both price the player through the same chain
 * as the board (`skins-pot.ts`, `expenses.ts` via `strokeHandicapFor`). So a player with no index in a net
 * pot on a gross round was scored off the stored 0 for money, with nothing said anywhere.
 *
 * `netGame` is REQUIRED, so the compiler lists every caller; `netSideGamePlayers` below is how a caller
 * fills it. (A Nassau or a match bet rides on the round's own match, which is net only in a round scored
 * net: `isNetBasis` already covers it.)
 */
export interface RoundAsked {
  scoringBasis: string;
  /** This player is in a net side game in this round (a net skins pot, low net). */
  netGame: boolean;
}

/**
 * THE RULE. True when this player, in this round, has nothing a net score can be worked from and the
 * committee has not given them strokes:
 *
 *   - the round counts their strokes: it is scored net (`isNetBasis`: net, both, Stableford, a match with
 *     strokes), or they are in a net side game in it (`netGame`) — otherwise a gross round asks nothing;
 *   - the player has no handicap index (`hasIndex`);
 *   - and the round holds no figure for them: no committee figure (`override`) and nothing frozen. A
 *     round already played keeps what it was played off, as every frozen round does.
 *
 * Every argument is required, so the compiler lists every caller the day the rule grows.
 */
export function needsCommitteeFigure(
  round: RoundAsked,
  player: { handicapSource: string | null },
  row: { override: number | null; frozen: number | null } | null,
): boolean {
  return (isNetBasis(round.scoringBasis) || round.netGame) && !hasIndex(player) && row?.override == null && row?.frozen == null;
}

/**
 * WHO IS IN A NET SIDE GAME IN ONE ROUND — what fills `RoundAsked.netGame`. Every net game the round holds
 * (`net` true: a net skins pot, a low-net game), each with its entry mode, its audience (the field, or one
 * fourball's: `potAudience`) and the rows recorded against it, read through the one rule of who is in a pot
 * (`potMembership`). A pending ask counts as in (it is priced the moment it is paid), an excluded row never.
 * Asked BEFORE play, so an opt-out pot counts everybody in its audience who has not said otherwise.
 */
export function netSideGamePlayers(
  games: readonly { net: boolean; mode: PotEntryMode; audience: string[]; decisions: PotDecision[] }[],
): Set<string> {
  const inGame = new Set<string>();
  for (const g of games) {
    if (!g.net) continue;
    const m = potMembership(g.mode, g.audience, g.decisions);
    for (const id of [...m.entrants, ...m.pending]) inGame.add(id);
  }
  return inGame;
}

/**
 * ONE ROUND'S NET SIDE GAMES AS THEY ARE STORED, before anybody is asked who is in them (`netGamesFor` in
 * `services/committee-figure.ts` loads it). Each game's entry mode, the group it is offered to ("" for the
 * field; `potAudience` reads it off the sheet) and the rows recorded against it.
 */
export interface RoundNetGames {
  /** The confirmed field's ids: who a game is offered to. */
  field: string[];
  /** The round's saved sheet as stored ("" for none): a fourball's game is offered to its group. */
  teeSheet: string;
  games: { mode: PotEntryMode; groupKey: string; decisions: PotDecision[] }[];
}

/** Who is in a net side game in this round: `netSideGamePlayers`, each game offered to its audience. */
export function roundNetGamePlayers(r: RoundNetGames): Set<string> {
  return netSideGamePlayers(r.games.map((g) => ({ net: true, mode: g.mode, audience: potAudience(g.groupKey, r.teeSheet, r.field), decisions: g.decisions })));
}

/** Stands for a guest not made yet; no stored id is empty-and-bracketed like this. */
const NEWCOMER = "[newcomer]";

/**
 * WOULD SOMEBODY ENTERED NOW, IN `inPlaceOf`'S SLOT ON THE SHEET, BE IN A NET SIDE GAME (B59 N1)? A guest made
 * by Replace joins the confirmed field with no row against any game, so an OPT-OUT game offered to the field,
 * or to the group they step into, holds them the moment they exist, and an opt-in one (every skins pot) does
 * not. Asked through the same rule as everybody already in (`roundNetGamePlayers`), with them seated: the
 * sheet as it will be, and the field with them in it.
 */
export function newcomerPlaysNet(r: RoundNetGames, inPlaceOf: string): boolean {
  if (r.games.length === 0) return false;
  const sheet = parseTeeSheet(r.teeSheet);
  const seated = sheet
    ? JSON.stringify({ ...sheet, groups: sheet.groups.map((g) => ({ ...g, playerIds: g.playerIds.map((id) => (id === inPlaceOf ? NEWCOMER : id)) })) })
    : r.teeSheet;
  return roundNetGamePlayers({ ...r, teeSheet: seated, field: [...r.field, NEWCOMER] }).has(NEWCOMER);
}

/**
 * THE SAME PLAYER, AFTER THE ROUND'S FIRST CARD, WITH NOTHING GIVEN. Until PR B the freeze writes every
 * confirmed player's figure at the first card — for a player with no index, the conversion of a stored
 * index 0 — so the rule above stops asking at exactly the moment the scratch figure becomes permanent.
 * This names them, so no list goes quiet over them: a round scored net, no index, no committee figure,
 * and a frozen one. The way on is a staff correction with a reason (`mayCorrectStrokes`).
 */
export function scoredAsScratch(
  round: RoundAsked,
  player: { handicapSource: string | null },
  row: { override: number | null; frozen: number | null } | null,
): boolean {
  return (isNetBasis(round.scoringBasis) || round.netGame) && !hasIndex(player) && row?.override == null && row?.frozen != null;
}

/**
 * WHOSE STROKES A STAFF CORRECTION MAY SET ONCE A CARD IS IN (the panel's §12.2): only a player with no
 * index in a round that counts their strokes (scored net, or a net side game they are in) — the one figure
 * the Rules make the Committee's own arithmetic (Rules of Golf 3.3b(4)). Everybody else's frozen handicap
 * keeps the existing rule.
 */
export function mayCorrectStrokes(round: RoundAsked, player: { handicapSource: string | null }): boolean {
  return (isNetBasis(round.scoringBasis) || round.netGame) && !hasIndex(player);
}

/**
 * THE LIST AS ONE FACT — how many players, and in which rounds — for the launch warning and the setup
 * rail. Built from `playersNeedingFigure`'s rounds (services/committee-figure.ts) by `needsStrokesFact`.
 * Null when nobody needs strokes, and always for a gross-only tournament.
 */
export interface NeedsStrokes {
  /** Distinct players across the rounds. */
  players: number;
  /** The rounds' labels, in play order. */
  rounds: string[];
  /** Of those, the rounds scored GROSS, asked only for a net side game in them (C2): "scored net" is false of them. */
  sideGameRounds: string[];
}

export function needsStrokesFact(
  rounds: readonly { label: string; sideGame: boolean; players: readonly { id: string }[] }[],
): NeedsStrokes | null {
  const asking = rounds.filter((r) => r.players.length > 0);
  if (asking.length === 0) return null;
  const who = new Set(asking.flatMap((r) => r.players.map((p) => p.id)));
  return { players: who.size, rounds: asking.map((r) => r.label), sideGameRounds: asking.filter((r) => r.sideGame).map((r) => r.label) };
}

/** "3 players", "1 player". */
const players = (n: number) => `${n} ${n === 1 ? "player" : "players"}`;
/** "Round 1", "Round 1 and Round 2", "Round 1, Round 2 and Round 3". */
export function roundsSaid(labels: readonly string[]): string {
  const names = labels.map((l) => l || "A round");
  if (names.length <= 1) return names[0] ?? "this round";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * WHAT THE CHAIN DOES WITH A STORED INDEX 0 (review of #1144): it converts it through the tees like any
 * index, so on rated tees whose Course Rating differs from par the player plays off Course Rating minus
 * par (73.4 on a par 71 is 2), not off 0. "A scratch golfer (handicap index 0)" is true on every tee.
 */
const AS_SCRATCH = "scratch golfer (handicap index 0)";

/**
 * WHAT HAPPENS TO THEM UNTIL STROKES ARE GIVEN — the one clause both sets differ in. `who` is "you"
 * (staff) or "the organizer".
 */
function untilSaid(sinkLive: boolean, who: "you" | "the organizer"): string {
  const give = who === "you" ? "you give them strokes" : "the organizer gives them strokes";
  return sinkLive
    ? `Their cards wait, with no net score, until ${give}.`
    : `Until ${give} they are scored as a ${AS_SCRATCH}.`;
}

/**
 * THE NOTE A DOOR SHOWS after its own write (Entries, a late entry, a CSV import, the roster pick), and
 * the launch row's sentence. Never a refusal: a handicap often arrives on the morning.
 *
 * `canGive` is whether this viewer may give strokes (staff of the tournament, which is what
 * `setRoundHandicapOverride` asks). With it, the sentence talks to "you" and the screen draws the link
 * (`link`); without it the sentence names who gives strokes and carries no link (the panel, 12.5).
 */
export function needsFigureSaid(args: {
  count: number;
  rounds: readonly string[];
  /** Of `rounds`, those scored gross and asked only for a net side game (`NeedsStrokes.sideGameRounds`). */
  sideGameRounds: readonly string[];
  canGive: boolean;
  sinkLive: boolean;
}): { text: string; link: boolean } {
  const { count, rounds, sideGameRounds, canGive, sinkLive } = args;
  const have = count === 1 ? "has" : "have";
  const is = rounds.length === 1 ? "is" : "are";
  // "Round 1 is scored net" is false of a gross round with a net pot in it, so that round is named for
  // what is true of it: the side game is net.
  const sideOnly = sideGameRounds.length > 0 && sideGameRounds.length === rounds.length;
  const play = count === 1 ? "plays" : "play";
  const why =
    sideGameRounds.length === 0
      ? `${roundsSaid(rounds)} ${is} scored net`
      : sideOnly
        ? `${play} a net side game in ${roundsSaid(rounds)}`
        : `${play} net in ${roundsSaid(rounds)}`;
  const text = `${players(count)} ${have} no handicap index and ${why}. ` + untilSaid(sinkLive, canGive ? "you" : "the organizer");
  return { text, link: canGive };
}

/** The link's words, wherever `needsFigureSaid` draws one. */
export const GIVE_STROKES = "Give strokes";

/** What stands where a number would be, for a player who needs strokes and has none (PR B prints it). */
export const NO_FIGURE_YET = "no handicap yet";

/**
 * THE SECRETARY'S HOME (What's next): "3 players need strokes from you for Round 1 (Sat 21 Nov)". `day`
 * is the round's day already written in the club's words, or "" when it has none.
 */
export function strokesJobSaid(count: number, round: string, day: string): string {
  const need = count === 1 ? "1 player needs" : `${count} players need`;
  return `${need} strokes from you for ${round || "a round"}${day ? ` (${day})` : ""}`;
}

/**
 * THE SETUP RAIL'S TO-DO for the same fact (as `unratedTeesTodo` is for tees): one line, never a hold.
 */
export function needsFigureTodo(count: number, rounds: readonly string[], sinkLive: boolean): string {
  const lead = `Give strokes to the ${count === 1 ? "player" : `${count} players`} with no handicap index in ${roundsSaid(rounds)}.`;
  return sinkLive ? `${lead} Their cards wait until you do.` : `${lead} Until you do they are scored as a ${AS_SCRATCH}.`;
}

/** The band's heading: "3 players need strokes for Round 1." */
export function bandHeadingSaid(count: number, round: string): string {
  return `${count === 1 ? "1 player needs" : `${count} players need`} strokes for ${round}.`;
}

/**
 * The band's lead sentence. `basis` is the round's own words for how it is scored (the tile's words, so
 * the band and the round card cannot name it differently — the panel's S4).
 */
export function bandLeadSaid(basis: string, sinkLive: boolean): string {
  return `They have no handicap index, and this round is scored ${basis}. You decide how many strokes. ${untilSaid(sinkLive, "you")}`;
}

/** The band's lead for a round scored gross, asked only because they play a net side game in it (C2). */
export function bandSideGameLeadSaid(sinkLive: boolean): string {
  return `They have no handicap index, and they play a net side game in this round (a net skins pot or low net). You decide how many strokes. ${untilSaid(sinkLive, "you")}`;
}

/** When the band has nobody left: said, then the band goes. */
export const bandEmptySaid = (round: string) => `Everyone in ${round} has a handicap.`;

/** The band's box: what it holds, in the words the panel chose (12.3). */
export const bandBoxLabel = (round: string) => `Strokes for ${round} (whole number, 0 to 54)`;

/** The band's limit. Wider figures (a plus figure) are given in the full list under Handicaps for this round. */
export const BAND_MIN = 0;
export const BAND_MAX = 54;
export const BAND_REFUSAL = "Whole strokes from 0 to 54. 12, not 12.4.";

/**
 * WHAT THE BAND'S BOX HOLDS, read before the press: whole strokes from 0 to 54, through the one reader
 * of a round's strokes (`parseStrokesInput`) and then the band's own narrower range. Null for an empty
 * box (nothing to say yet).
 */
export function bandStrokes(raw: string): { ok: true; value: number } | { ok: false; error: string } | null {
  if (raw.trim() === "") return null;
  if (raw.trim().startsWith("+")) return { ok: false, error: BAND_REFUSAL };
  const read = parseStrokesInput(raw);
  if (!read.ok) return { ok: false, error: BAND_REFUSAL };
  if (read.value < BAND_MIN || read.value > BAND_MAX) return { ok: false, error: BAND_REFUSAL };
  return read;
}

/**
 * AFTER GIVE: "18 strokes, given by you. At 95% plays off 17 in Round 1." `playing` comes from the
 * board's own calculation (`playingHandicapPartsInRound`), never from arithmetic on the screen.
 */
export function figureGivenSaid(args: { name: string; strokes: number; playing: number; allowance: number; round: string }): string {
  const { name, strokes, playing, allowance, round } = args;
  const given = `${name}: ${strokes} ${strokes === 1 ? "stroke" : "strokes"}, given by you.`;
  const off = playing === 0 ? "scratch" : playing < 0 ? `+${Math.abs(playing)}` : String(playing);
  return allowance === 100 ? `${given} Plays off ${off} in ${round}.` : `${given} At ${allowance}% plays off ${off} in ${round}.`;
}

/** Before the press, under a typed figure: the same consequence, so "18" can be checked either way. */
export function figurePreviewSaid(args: { strokes: number; playing: number; allowance: number; round: string }): string {
  const { strokes, playing, allowance, round } = args;
  const off = playing === 0 ? "scratch" : playing < 0 ? `+${Math.abs(playing)}` : String(playing);
  const s = `${strokes} ${strokes === 1 ? "stroke" : "strokes"}`;
  return allowance === 100 ? `${s}: plays off ${off} in ${round}.` : `${s}. At this round's ${allowance}% plays off ${off} in ${round}.`;
}

/** A figure typed and not given yet, and a Give that failed (the panel, 12.2). */
export const NOT_SAVED_YET = "Not saved yet";
export const NOT_SAVED_TRY_AGAIN = "Not saved. Try again.";

/**
 * A ROW WHOSE ROUND ALREADY HAS A CARD IN (`scoredAsScratch`, or a late entrant the next card will freeze).
 * Give cannot reach it — `setRoundHandicapOverride` refuses once a card is in — so the band says what
 * happened and offers the staff correction (`correctRoundStrokes`), with a reason that is kept.
 */
export const scratchPlayedSaid = (name: string, round: string) =>
  `${name} has no handicap index and is scored as a ${AS_SCRATCH} in ${round}: a card is in, and no strokes were given. Correct the strokes, with a reason. It is kept in the history.`;

/**
 * THE CONFIRM BEFORE A CORRECTION RE-SCORES A CARD ALREADY PLAYED (re-review of #1144, R4): who, from what,
 * to what, and what is worked out again.
 */
export function correctionConfirmSaid(name: string, strokes: number, round: string): string {
  return `${name}: from a scratch golfer (handicap index 0) to ${strokes} ${strokes === 1 ? "stroke" : "strokes"} in ${round}. Their net, points and place in ${round} are worked out again.`;
}

/**
 * HAS THIS MATCH A RESULT STORED? A hole recorded, or a concession. A stored match result keeps the strokes
 * it was derived with; re-deriving it is PR B's (the sink), so until then a correction is refused for a
 * player with one (re-review of #1144, R1).
 */
export function matchResultStored(m: { holes: string; forfeitedBy: string | null }): boolean {
  if (m.forfeitedBy) return true;
  try {
    const holes = JSON.parse(m.holes) as unknown[];
    return Array.isArray(holes) && holes.some((h) => h !== null && h !== undefined && h !== "");
  } catch {
    return false;
  }
}

/** Why a correction cannot be made yet, for the two states PR A does not re-score. */
export const correctionClosedSaid = (round: string) =>
  `${round} is closed, so its results stand. Untick “This round is finished” on ${round} first, then correct the strokes.`;
export const correctionMatchSaid = (name: string, round: string, opponent: string) =>
  `${name} has a match result in ${round}${opponent ? ` against ${opponent}` : ""}, worked out with the old strokes. Clear that match on Score entry, correct the strokes, then enter its result again.`;

/** The correction's button, and its line on What's next. */
export const CORRECT_STROKES = "Correct the strokes";
export function scratchJobSaid(count: number, round: string): string {
  return `${count === 1 ? "1 player with no handicap index is" : `${count} players with no handicap index are`} scored as a ${AS_SCRATCH} in ${round || "a round"}`;
}

/** The reason box: what it is for, and its refusal. */
export const CORRECTION_REASON_LABEL = "Why (kept in the history)";
export const CORRECTION_REASON_MAX = 200;
export const CORRECTION_NEEDS_REASON = "Say why the strokes are corrected. It is kept in the history.";

/** After a correction: on the band, and the audit line (where "the committee" may stand, §12.1). */
export function correctedSaid(name: string, strokes: number, round: string): string {
  return `${name}: ${strokes} ${strokes === 1 ? "stroke" : "strokes"} in ${round}, corrected by you.`;
}
export function correctionAuditLine(args: { name: string; round: string; from: number | null; to: number; reason: string }): string {
  const from = args.from === null ? "nothing frozen" : `${args.from}`;
  return `Strokes corrected for ${args.name} (no handicap index) in ${args.round}: ${from} to ${args.to}, the committee's figure. Reason: ${args.reason}`;
}

/**
 * A GUEST WITH NO FIGURE IS NOT PLAYED OFF NOUGHT. The handicap resolver reads the stored number and not
 * "no index", so a blank guest in a round that uses handicaps would play as a scratch golfer. Until that is
 * fixed at its root, a round scored net (net, both or Stableford — anything but gross, `isNetBasis`) takes a
 * guest only with a figure the committee has given them (the Rules of Handicapping allow one for a
 * non-member). A member with no index is held to the same in `candidateWhy` (`NO_FIGURE`).
 * Gross: a blank is allowed — unless the guest would join a NET SIDE GAME in the round (`netGame`, B59 N1: an
 * opt-out low-net game holds a guest the moment they exist, and prices them through the same chain), where it is
 * refused as a member with no index is (`needsCommitteeFigure`, the one rule, is what is asked), in words that
 * name the game and never call the round "scored net". Takes the scoring bases of every round the guest would play
 * (Replace: the one round; approval of a self-entered guest: every playing round of the event), so ONE gate answers
 * "nobody without a figure enters a net round". `netGame` is Replace's (`newcomerPlaysNet`); the approval does not
 * pass it yet. Returns the refusal, or null.
 */
export function figureRefusal(scoringBases: readonly string[], guestName: string, hasFigure: boolean, netGame = false): string | null {
  const guest = { handicapSource: hasFigure ? "manual" : "none" };
  if (!scoringBases.some((scoringBasis) => needsCommitteeFigure({ scoringBasis, netGame }, guest, null))) return null;
  return scoringBases.some((b) => isNetBasis(b))
    ? `Type the handicap the committee gives ${guestName} — this round is scored net.`
    : `Type the handicap the committee gives ${guestName} — they would join a net side game in this round.`;
}
