"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { addContest, setContestEntrants, setContestWinners, removeContest, confirmContestEntry } from "@/app/actions/contests";
import { ContestSponsor } from "./ContestSponsor";
import { shownOnBoard } from "@/lib/domain/contest-board";
import { saveSideGame, setSideGameEntrants, confirmSideGameEntry, removeSideGame } from "@/app/actions/side-games";
import { setPotEntryMode, setPotExcluded } from "@/app/actions/money-setup";
import {
  POT_ENTRY_MODES,
  POT_MODE_LABEL,
  POT_MODE_HELP,
  isPotEntryMode,
} from "@/lib/domain/pot-entry";
import { CONTEST_KINDS, CONTEST_LABEL, contestHasHole, type ContestKind } from "@/lib/domain/contests";
import { DERIVED_KINDS, DERIVED_LABEL, DERIVED_HELP } from "@/lib/domain/derived-games";
import { PersonChip } from "@/components/PersonChip";
import FieldInfo from "@/components/FieldInfo";
import { MoreInfo } from "@/components/MoreInfo";
import { useMoney } from "@/components/CurrencyProvider";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { SaveState, useSaveStatus } from "./SaveState";
import { useAction, useCaughtUp } from "./useAction";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { bringIntoView } from "@/lib/bring-into-view";
import { saidAfterPress } from "@/lib/after-the-press";
import { moneyBoxRefusal } from "@/lib/domain/money-format";
import { MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { contestLine, type ContestState } from "@/lib/domain/money-layout";
import { disqualifiedWinnerWords } from "@/lib/domain/confirm-again";
import { NOTHING_SEEN, stakeSeenAs, type StakeSeen } from "@/lib/domain/game-press";
import { endingWithTheDrawn, hasLeftName, stakeKeptName, takeOutWords, winGoesTooWords, type PotPress, type StakeKept } from "@/lib/domain/who-is-in";
import { askedToJoinLine, GAME_IS_SETTLED } from "@/lib/domain/pot-entry";
import { StandsStill } from "./room/StandsStill";
import { SectionFold } from "./setup/SectionFold";
import { AskedToJoin } from "./TickIn";
import { useSaveQueue } from "./useSaveQueue";
import { useTypedBoxes } from "./useTypedBoxes";
import { SeenLine } from "./SeenLine";
import { useSeenFigures } from "./useStoredFacts";

/**
 * The derived pots, in the order a club would read them. Nassau is last and
 * separate because it is a match bet rather than a pot — it takes a stake and
 * no entrant list, since it applies to every match in the round.
 */
const DERIVED_ROWS: Array<{ kind: string; label: string; help: string }> = [
  ...DERIVED_KINDS.map((kind) => ({
    kind,
    label: DERIVED_LABEL[kind],
    help: DERIVED_HELP[kind],
  })),
  {
    // "We're playing for a tenner" — one bet on the match, which a Nassau is
    // three of. Offering only the Nassau meant a fourball agreeing a single
    // stake had to describe it as three bets and divide by three.
    kind: "match",
    label: "The match",
    help: "One game on the match itself. The winning side takes the stake from each opponent.",
  },
  {
    kind: "nassau",
    label: "Nassau",
    help: "Front, back and overall — three games on every match at this stake.",
  },
];

/** The games that need two sides to be between — see `headToHead`. */
const MATCH_ONLY = new Set(["nassau", "match"]);
/** A bet between the two sides of each match — never a pot somebody is in or out of. */
const betweenSides = (kind: string) => MATCH_ONLY.has(kind);
/** A game with a stake, or something else it is played for. */
const isOn = (game: SideGameView) => game.buyInCents > 0 || game.stakeNote.trim().length > 0;
/** Who asked to join, as `AskedToJoin` reads them, and its box on these cards. */
const askersOf = (pending: ReadonlyArray<{ playerId: string; name: string }>) => pending.map((p) => ({ id: p.playerId, name: p.name }));
const ASKED = { marginTop: 8, padding: "8px 10px", borderRadius: "var(--radius-md)", background: "color-mix(in srgb, var(--color-accent) 8%, transparent)" };

/**
 * Closest to the pin, long drive, and whatever else the first tee invented.
 *
 * Next to the skins pot, and for the same reason it lives here: it is a
 * payout, and this is where a club already comes to settle up. Same three
 * steps, in the order they happen on the day — start the bet, record who paid
 * in, then name who won it.
 *
 * The pot is shown before it is won, because that money is real and on the
 * table. What is NOT shown before it is won is anybody being down their
 * stake: an undecided pot pays and charges nobody, or a player would be told
 * they owe money for a contest nobody has taken yet.
 *
 * TourneyHQ works this out and writes it down. It never moves the money.
 */

export interface ContestView {
  id: string;
  kind: string;
  name: string;
  hole: number;
  buyInCents: number;
  entrantIds: string[];
  /** Whose stake is in and who is not in `field`: they have a chip too, because only a chip takes a stake out. */
  stakesKept?: StakeKept[];
  winnerIds: string[];
  potCents: number;
  /** Where it stands: `contestStatesFor`, the reader the ledger pays by, so this card and the settle-up agree. */
  state: ContestState;
  /** Its winner was taken back by his disqualification: who it was and why (`contestsToConfirmAgain`). */
  confirmAgain?: string;
  /** Who is in it and has been disqualified. The committee's terms may let a measured prize stand, so he can still be named. */
  disqualified?: Array<{ id: string; name: string }>;
  /** Whose stake is in it, or who holds its prize, and who has left the tournament: what was measured stands, so they keep a winner's chip. */
  left?: Array<{ id: string; name: string }>;
  /** Across the whole tournament rather than this round: marked so, and over when the tournament is completed. */
  eventWide: boolean;
  /** Players who put their own name down and have not paid in yet. */
  pending: Array<{ playerId: string; name: string }>;
  /** opt-in | opt-out — who is in the pot by default. */
  entryMode: string;
  /** Taken out of an opt-out pot. */
  excluded: Array<{ playerId: string; name: string }>;
  /** Who sponsors it, and their website — "" for none. */
  sponsorName?: string;
  sponsorUrl?: string;
}

/**
 * The club's way of writing an amount, not this file's.
 *
 * Was a local `money()` hard-coding a dollar sign and dividing by a hundred.
 * There were several of these and a club outside the United States saw dollars
 * on every one, at a hundredth of the value in a currency with no minor unit.
 */


export interface SideGameView {
  id: string;
  kind: string;
  buyInCents: number;
  /**
   * What this game is played for when it is NOT money — "a pint", "lunch".
   *
   * Set means the stake is not a figure, and `buyInCents` is 0 beside it. It
   * has to be carried this far because a zero stake on its own is ambiguous:
   * "nobody has priced this yet" and "we are not playing for money" render
   * identically, and only one of them is something to go and fix.
   */
  stakeNote: string;
  /** Confirmed stakes — the pot. */
  entrantIds: string[];
  /** Whose stake is in and who is not in `field`: they have a chip too. */
  stakesKept?: StakeKept[];
  /** Put their own name down from the app and still owe the cash. */
  pending: { playerId: string; name: string }[];
  /**
   * What the pot paid, once its round is final — each player's net, named
   * (2026-10-09, grid cell T59). Absent while it can still change. See
   * `sidePotStates`: the same pass that pays the players' Money screens.
   */
  result?: Array<{ playerId: string; name: string; netCents: number }>;
  /** No result because a card on its round is in dispute (`sidePotStates`), not because one is missing. */
  inDispute?: boolean;
  entryMode: string;
  excluded: { playerId: string; name: string }[];
  /** A players' own game, one of its people with a score, drawn to a player: greyed, for only the desk changes it now. */ begun?: boolean;
}

/**
 * A NAME IN A POT THAT ASKS BEFORE IT GOES OUT. A chip like the others, for a press that takes more than the tap shows: somebody no
 * screen can put back, or a contest's winner, whose win goes with the stake. The wrapper keeps the question together among the other
 * chips and lets a long name wrap on a narrow phone.
 */
function AskFirstChip({ name, note, disabled, onTakeOut }: { name: string; note: string; disabled: boolean; onTakeOut: () => void }) {
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6, minWidth: 0, overflowWrap: "anywhere" }}>
      <ConfirmButton
        rest={(ask) => <PersonChip name={name} on tone="in" disabled={disabled} onClick={ask} />}
        icon="x"
        confirmLabel="Take out of the pot"
        note={note}
        disabled={disabled}
        onConfirm={onTakeOut}
      />
    </span>
  );
}

/** Somebody whose stake is in and who is not in the list: left, or in another group now. */
function StakeKeptChip({ who, winGoesToo = false, ...press }: { who: StakeKept; winGoesToo?: boolean; disabled: boolean; onTakeOut: () => void }) {
  return <AskFirstChip name={stakeKeptName(who)} note={takeOutWords(who, winGoesToo)} {...press} />;
}

/** What a chip in a pot sends through: the pot's own list for a side game, and who has won it beside it for a contest. */
type SendSeen = (door: (saw: PotPress["saw"]) => Promise<Answer>) => Promise<Answer>;
type Answer = { ok: boolean; error?: string; lock?: unknown; changed?: Record<string, unknown> };
type TogglePot = (
  potType: "contest" | "sideGame",
  potId: string,
  mode: string,
  playerId: string,
  isIn: boolean,
  entrantIds: string[],
  setEntrants: (id: string, ids: string[], press: PotPress) => Promise<Answer>,
  asSeen?: SendSeen,
) => void;

/**
 * ONE CONTEST: who is in it, and who won it.
 *
 * WHO THIS CARD SHOWED AS THE WINNER GOES WITH EVERY PRESS THAT COULD WRITE OVER THEM (the Golf Product Lead, 24 Dec 2026): the winner's
 * chips, "Nobody won it", and a name taken out of the pot. Two desks naming two winners is refused in words, beside the Winner names of
 * this contest and nowhere else, because two names is a tie. Its own hook, so what was lost on one contest is never said of another; and
 * what was seen is dropped when the card is drawn with another winner, because what it shows now is what the next press has seen.
 */
function ContestCard({
  c,
  field,
  pending,
  offerBusy,
  run,
  togglePot,
  modeToggle,
  refusal,
  onRefused,
  askedLast,
}: {
  c: ContestView;
  field: Array<{ id: string; name: string }>;
  pending: boolean;
  offerBusy: boolean;
  run: (fn: () => Promise<Answer>) => void;
  togglePot: TogglePot;
  modeToggle: (potType: "contest" | "sideGame", potId: string, mode: string) => ReactNode;
  /** What this contest's last press was refused with, because the page was behind. */
  refusal: string | null;
  onRefused: (words: string) => void;
  askedLast: boolean;
}) {
  const { money } = useMoney();
  const seen = useSeenFigures();
  const drawn = [...c.winnerIds].sort().join(" ");
  useLayoutEffect(() => seen.forget("winnerIds"), [seen, drawn]);
  const heard = <A extends Answer>(answer: A): A => {
    if (!answer.ok && answer.changed && answer.error) onRefused(answer.error);
    return answer;
  };
  /** What every press on this contest says it saw: the winners, and beside each list of them who the card drew as in the pot. */
  const asDrawn = (saw: unknown) => endingWithTheDrawn(saw, c.winnerIds).map((shown) => ({ ...shown, playerIds: c.entrantIds }));
  /** Who won it: everybody this press leaves named, over who the card shows. */
  const name = (next: string[]) =>
    run(async () => heard(await seen.press({ sent: { winnerIds: next }, shown: { winnerIds: c.winnerIds } }, (saw) => setContestWinners(c.id, next, { saw: asDrawn(saw) }))));
  const asSeen: SendSeen = async (door) => heard(await seen.press({ sent: {}, shown: { winnerIds: c.winnerIds } }, (saw) => door(asDrawn(saw))));
  const entered = new Set(c.entrantIds);
  const won = new Set(c.winnerIds);
  // Everybody who can be named: the field; one disqualified, whom the committee's terms may let stand; and one who has left.
  const disqualified = (c.disqualified ?? []).filter((p) => !field.some((f) => f.id === p.id));
  const left = (c.left ?? []).filter((p) => ![...field, ...disqualified].some((f) => f.id === p.id));
  const toName = [
    ...field,
    ...disqualified.map((p) => ({ id: p.id, name: `${p.name} · DQ` })),
    ...left.map((p) => ({ id: p.id, name: hasLeftName(p.name) })),
  ];
  const asking = <AskedToJoin asking={askersOf(c.pending)} inGame={c.entrantIds} disabled={pending} onTick={(id) => run(() => confirmContestEntry(c.id, id, true))} style={ASKED} />;
  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--color-divider)" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          {c.name}
          {c.hole > 0 && <span className="text-muted" style={{ fontWeight: 400 }}> · hole {c.hole}</span>}
          {c.eventWide && <span className="text-muted" style={{ fontWeight: 400 }}> · whole tournament</span>}
        </span>
        <span style={{ fontVariantNumeric: "tabular-nums" }}>
          {money(c.potCents)} pot
          <span className="text-muted" style={{ fontSize: 13 }}> · {money(c.buyInCents)} each</span>
        </span>
      </div>

      {modeToggle("contest", c.id, c.entryMode)}

      {/* Anybody who put their own name down in the app and has not yet
          handed the money over. Shown first, because collecting from
          these people is the job — and their stake is NOT in the pot
          above until it is taken. */}
      {!askedLast && asking}

      {/* Who paid in. */}
      <div style={{ marginTop: 8 }}>
        <span className="card-kicker">In the pot ({entered.size})</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
          {field.map((p) => {
            const on = entered.has(p.id);
            const press = () => togglePot("contest", c.id, c.entryMode, p.id, on, c.entrantIds, setContestEntrants, asSeen);
            // The winner, still in the field: the same press takes the win, so the same question comes first.
            if (on && won.has(p.id)) return <AskFirstChip key={p.id} name={p.name} note={winGoesTooWords(p.name)} disabled={pending} onTakeOut={press} />;
            return <PersonChip key={p.id} name={p.name} on={on} tone="in" disabled={pending} onClick={press} />;
          })}
          {/* The win goes with them, in both kinds of pot (`setContestEntrants`, `setPotExcluded`). */}
          {(c.stakesKept ?? []).map((p) => (
            <StakeKeptChip
              key={p.id}
              who={p}
              winGoesToo={won.has(p.id)}
              disabled={pending}
              onTakeOut={() => togglePot("contest", c.id, c.entryMode, p.id, true, c.entrantIds, setContestEntrants, asSeen)}
            />
          ))}
        </div>
      </div>

      {/* Who won it. More than one is a tie, and the pot splits. */}
      <div style={{ marginTop: 10 }}>
        <span className="card-kicker">
          Winner{won.size > 1 ? "s — tie, pot splits" : ""}
        </span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
          {toName
            .filter((p) => entered.has(p.id) || won.has(p.id))
            .map((p) => {
              const on = won.has(p.id);
              return (
                <PersonChip
                  key={p.id}
                  name={p.name}
                  on={on}
                  // The club's SECOND colour for money out, the same
                  // pairing the board uses — both configured, neither
                  // fixed by this screen.
                  tone="won"
                  disabled={pending}
                  onClick={() => name(on ? c.winnerIds.filter((id) => id !== p.id) : [...c.winnerIds, p.id])}
                />
              );
            })}
          {entered.size === 0 && (
            <span className="text-muted" style={{ fontSize: 13 }}>Add who paid in first.</span>
          )}
        </div>
        {refusal && (
          <div style={{ marginTop: 8, overflowWrap: "anywhere" }}>
            <SeenLine words={refusal} />
          </div>
        )}
        {c.state === "confirm-again" && c.confirmAgain && (
          <p data-confirm-again="" style={{ fontSize: 13, margin: "8px 0 0", fontWeight: 600, overflowWrap: "anywhere" }}>
            {c.confirmAgain}
          </p>
        )}
        {(c.disqualified ?? []).filter((p) => won.has(p.id)).map((p) => (
          <p key={p.id} role="status" style={{ fontSize: 13, margin: "8px 0 0", overflowWrap: "anywhere" }}>
            {disqualifiedWinnerWords(p.name)}
          </p>
        ))}
        {c.state === "confirm-again" && (
          <button type="button" className="btn btn-secondary touch-target" style={{ fontSize: 13, marginTop: 8 }} disabled={pending} onClick={() => name([])}>
            Nobody won it
          </button>
        )}
        <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
          {contestLine({ state: c.state, eventWide: c.eventWide, winnerCount: won.size, pot: c.buyInCents > 0 ? money(c.potCents) : "" })}
        </p>
      </div>

      {shownOnBoard(c.kind) && <ContestSponsor contestId={c.id} name={c.sponsorName ?? ""} url={c.sponsorUrl ?? ""} />}

      {/* A bet with a pot against it. */}
      <ConfirmButton
        className="btn btn-secondary touch-target"
        style={{ fontSize: 13, marginTop: 10 }}
        label="Remove this game"
        title="Remove this game"
        confirmLabel="Remove the game"
        disabled={offerBusy}
        onConfirm={() => run(() => removeContest(c.id))}
      />
      {askedLast && <StandsStill when={c.entrantIds.length}>{asking}</StandsStill>}
    </div>
  );
}

/**
 * ONE CARD FOR ONE ROUND. The round is changed from inside the page, so nothing typed or pressed for one round is left on
 * the next one's card: its stake boxes, a half-made game, what a refusal said.
 */
export function ContestsClient(props: Parameters<typeof RoundGames>[0]) {
  const games = <RoundGames key={props.stageId} {...props} />;
  if (!props.askedLast) return games;
  const on = props.sideGames.filter(isOn);
  const asked = [...props.contests, ...on.filter((g) => !betweenSides(g.kind))].reduce((n, g) => n + g.pending.length, 0);
  return (
    <SectionFold
      key={props.stageId}
      id="side-games-on"
      title="Side games"
      state={asked > 0 ? askedToJoinLine(asked) : `${props.contests.length + on.length || "None"} on`}
      needsYou={false}
      arrives={asked > 0 ? "open" : "shut"}
      atHash="side-games"
    >
      {games}
    </SectionFold>
  );
}

function RoundGames({
  roundLabel,
  stageId,
  contests,
  sideGames,
  field,
  headToHead = true,
  noCardPots = false,
  playedBySides = false,
  askedLast = false,
  contestsApply = true,
  rows = "all",
  title,
  groupKey = "",
  locked = false,
}: {
  /**
   * The games' definitions are shut (the machine's `money` lock: a completed tournament, drawn by
   * `ScopeLockBanner` on the screen). Adding or removing a game, its stake and how a pot is entered ask it;
   * who is in, who has paid and who won never do.
   */
  locked?: boolean;
  /**
   * WHOSE GAMES THESE ARE: "" for the field's, or the name of a side bet.
   *
   * A price typed here is saved under this key. Without it the card could
   * only ever write the FIELD's row, so a named bet — birdies among six
   * friends across three groups — could be started and settled and never
   * re-priced, joined late or taken off: no screen showed it at all.
   */
  groupKey?: string;
  /**
   * WHICH OF THE CARD-SETTLED GAMES TO LIST (2026-10-07). "all" everywhere it
   * always was. A casual round's money screen lists the games being PLAYED
   * ("on") and puts the rest behind "Add a game" ("off"): six stake boxes for
   * a two-man Nassau read, to the owner, as "a bunch of rounds".
   */
  rows?: "all" | "on" | "off";
  /** The card's heading, when "Side bets — <round>" is not what it holds. */
  title?: string;
  roundLabel: string;
  stageId: string;
  contests: ContestView[];
  /** The derived pots — settled by the cards, so no winner is ever picked. */
  sideGames: SideGameView[];
  field: Array<{ id: string; name: string; playing: boolean }>;
  /**
   * Whether anybody in this round is playing SOMEBODY.
   *
   * A Nassau is three bets on ONE MATCH — the front nine, the back nine and
   * the whole thing — so it needs two sides to be between. `nassauLedger`
   * reads the round's matches, and a stroke-play medal has none: a stake put
   * on it there is money in with nothing that can ever come out.
   *
   * The row was offered on every round regardless. The casual-round screen has
   * had `matchOnly` on exactly this game since it was written, for exactly
   * this reason; the tournament screen had no equivalent.
   *
   * Optional and defaulting to TRUE, which is the safe direction for a caller
   * that has not been taught to answer: it keeps offering everything rather
   * than silently removing a bet somebody may have money on.
   */
  headToHead?: boolean;
  /**
   * This round's cards hold no individual scores (`perPlayerPotRefusal`), so no pot of theirs is offered: the
   * screen says why above. A pot already staked stays, like a match bet on a round with no matches, because
   * hidden it could not be taken off. The contests and the match bets do not read a player's score, and stay.
   */
  noCardPots?: boolean;
  /**
   * The round's format is played by sides (`needsTeams`). In stroke play nobody can return a side's card before the
   * round is closed, so a held pot says only that, and never "sooner" (Golf Product Lead, 24 Dec 2026).
   */
  playedBySides?: boolean;
  askedLast?: boolean;
  /**
   * Whether NAME-A-WINNER contests belong on this screen at all.
   *
   * Two different things are called a side bet, and only one of them belongs
   * to four friends on a Sunday:
   *
   *   settled by the SCORES — skins, birdies, eagles, low gross, low net, a
   *   Nassau. Four people agree these on the first tee and the cards decide
   *   them. Nobody administers anything.
   *
   *   NAMED BY A WINNER — closest to the pin, longest drive. These are things
   *   a CLUB puts on for a field: somebody measures, somebody adjudicates,
   *   somebody ticks a name afterwards. A group of friends playing a weekday
   *   round does not run one, and a screen offering it makes a quick game look
   *   like an event to be administered.
   *
   * `group-games` has passed `contests={[]}` for a casual round since it was
   * written, with the reason in its own comment — "a closest-to-the-pin is a
   * thing a club puts on for a field, and this screen belongs to the people
   * playing". The intent was right and the component did not honour it: an
   * empty list still rendered the ADDER, the heading, and the whole "You name
   * the winner" block, so a casual round with one birdie pot on it was handed
   * the club's contest apparatus anyway.
   *
   * Defaults to true, which keeps every club screen exactly as it is.
   */
  contestsApply?: boolean;
}) {
  const { money, plain, parse } = useMoney();
  const { pending, error, setError, run, startTransition } = useAction();
  /** A press refused because its page was behind: said in the contest it was pressed in, and not at the foot. Gone with the next press. */
  const [behind, setBehind] = useState<{ contestId: string; words: string } | null>(null);
  const caughtUp = useCaughtUp();
  /** What asks the money lock: busy, or the definitions are shut. Entrants, payments and winners ask only `pending`. */
  const offerBusy = pending || locked;
  /** A stake box's refusal of what was typed (junk, too much), said beside that row's box. */
  const [stakeSaid, setStakeSaid] = useState<{ kind: string; error: string } | null>(null);
  /** "Start this game" refused, said beside it. */
  const [createSaid, setCreateSaid] = useState("");
  /**
   * THE STAKE BOXES SAVE WHEN THEY ARE LEFT, ONLY WHAT WAS TYPED, AND SAY WHAT WAS SEEN (piece D of D19-UNTOUCHED-BOX: rule 1 and
   * rule 2; `useTypedBoxes` is the one place that applies it). A box nobody typed in sends nothing, so the figure it was drawn with is
   * never posted over one another screen saved since; a typed box says the stake it showed when the typing began and the note beside
   * it then (one fact, Golf's "Piece D, Fable" 1), and a refusal names what the club holds in the line beside it.
   */
  const queue = useSaveQueue();
  /**
   * What each game was played for when typing began in its box, the note beside the stake: kept by the form, never read off the row at
   * the press. It stays until the club says yes, so a press after a lost answer still says it; a refusal puts what the club named in its
   * place. The hook keeps the stakes seen, and `stakeSeenAs` gives each its note. A stake seen that is not the game's now (the browser had
   * put an old one back in the box) has not the game's note either: money has none, and an empty box told of no game.
   */
  const noteWhenTyped = useRef(new Map<string, StakeSeen>());
  const typingBegins = (kind: string, saw?: number) => {
    const game = sideGames.find((g) => g.kind === kind);
    const holds = game?.buyInCents ?? 0;
    const buyInCents = saw ?? holds;
    const stakeNote = buyInCents === holds ? (game?.stakeNote ?? null) : buyInCents > 0 ? "" : null;
    if (!noteWhenTyped.current.has(kind)) noteWhenTyped.current.set(kind, { buyInCents, stakeNote });
  };
  const stakes = useTypedBoxes(new Map(DERIVED_ROWS.map((row) => [row.kind, sideGames.find((g) => g.kind === row.kind)?.buyInCents ?? 0] as const)), {
    read: (el) => (el.value.trim() ? parse(el.value) : 0),
    write: (c) => (c ? plain(c) : ""),
    queue,
    say: money,
    heldAs: (changed) => (typeof changed.buyInCents === "number" ? changed.buyInCents : undefined),
    typedEarly: typingBegins,
  });
  const saveStatus = useSaveStatus(pending, error || createSaid || stakeSaid || stakes.anyNotSaved);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<ContestKind>("closest-pin");
  const [name, setName] = useState("");
  const [hole, setHole] = useState("");
  const [stake, setStake] = useState("5");


  /**
   * Opt-in or opt-out, on one pot.
   *
   * Shown on every pot rather than set once for the tournament, because a
   * club routinely runs both on the same day: the closest-to-the-pin is on
   * for everybody, and the £10 sweep is for whoever fancies it.
   */
  /**
   * TICKING SOMEBODY IN OR OUT OF A POT — WHICH IS TWO DIFFERENT WRITES.
   *
   * In an OPT-IN pot the entrant list IS the membership, so setting it is the
   * whole job. In an OPT-OUT pot the membership is "everyone playing" and the
   * only thing stored is who has been taken OUT — so removing somebody means
   * writing an exclusion, and `setContestEntrants` cannot do it. Its own
   * comment says why: an exclusion row "is the only record of that decision,
   * and in an opt-out pot a player with no row is in and settled". Passing
   * everyone-but-one leaves that one with no row, so they stay in.
   *
   * Which is exactly what happened. The chip called the entrant setter in both
   * modes, so on an opt-out pot it appeared to work, changed nothing, and
   * sprang back on the next render — and `setPotExcluded`, written for this,
   * authorized, id-scoped and audited, was called from nowhere in the repo.
   * Found on 2026-09-13 by sweeping every `"use server"` export for one no
   * other file references; measured in
   * `opt-out-pot-can-be-opted-out-of.audit.test.ts`, which asserts both that
   * exclusion works and that the entrant setter does not do it.
   *
   * The DISPLAY was always right — `potMembership` already leaves an excluded
   * player out of `entrantIds`, so the chip renders off. Only the write was
   * going to the wrong place.
   */
  const togglePot = (
    potType: "contest" | "sideGame",
    potId: string,
    mode: string,
    playerId: string,
    isIn: boolean,
    entrantIds: string[],
    setEntrants: (id: string, ids: string[], press: PotPress) => Promise<Answer>,
    // Who this chip was drawn beside, so the save changes this one name and nobody else's.
    asSeen: SendSeen = (door) => door({ playerIds: entrantIds }),
  ) => {
    // An unrecognised stored mode reads as opt-in, the same fallback every
    // other reader of this column uses.
    if (isPotEntryMode(mode) && mode === "opt-out") {
      run(() => (potType === "contest" ? asSeen((saw) => setPotExcluded(potType, potId, playerId, isIn, { saw })) : setPotExcluded(potType, potId, playerId, isIn)));
      return;
    }
    const next = isIn ? entrantIds.filter((id) => id !== playerId) : [...entrantIds, playerId];
    run(() => asSeen((saw) => setEntrants(potId, next, { saw })));
  };

  const modeToggle = (potType: "contest" | "sideGame", potId: string, mode: string) => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center", marginTop: 6 }}>
      {POT_ENTRY_MODES.map((m) => (
        <button
          key={m}
          type="button"
          className={`tag ${mode === m ? "tag-accent" : "tag-neutral"}`}
          disabled={offerBusy}
          onClick={() => run(() => setPotEntryMode(potType, potId, m))}
          style={{ cursor: "pointer", border: "none" }}
        >
          {POT_MODE_LABEL[m]}
        </button>
      ))}
      {/* Both modes explained on TAP, not on hover.
          The line below shows the mode in force, which is right; the OTHER
          mode's help was in a `title` on its button, so on a phone the only
          way to read it was to switch — and switching is not free. Opt-out
          marks everyone in the field as in AND as paid, so "try it and see" is
          a change to who owes money. */}
      <FieldInfo label="how a pot fills">
        {POT_ENTRY_MODES.map((m) => (
          <p key={m}>
            <b>{POT_MODE_LABEL[m]}</b> — {POT_MODE_HELP[m]}
          </p>
        ))}
      </FieldInfo>
      <span className="text-muted" style={{ fontSize: 13, flexBasis: "100%", lineHeight: 1.55 }}>
        {POT_MODE_HELP[isPotEntryMode(mode) ? mode : "opt-in"]}
      </span>
    </div>
  );

  const create = () => {
    const cents = parse(stake);
    // No figure in it at all is not "zero": the parser hands back 0 for
    // anything it cannot read (a NaN in a ledger is every number in it gone),
    // so a stake of "ten", or a box left empty, started a bet for nothing a
    // head and never reached the sentence below. Found by the first browser
    // test to start a bet (2026-10-13).
    // Said beside "Start this game", where it was pressed — not at the foot of the card.
    setCreateSaid("");
    setError("");
    if (!/\d/.test(stake) || !Number.isFinite(cents) || cents < 0) {
      setCreateSaid("Enter a stake per player, or zero for a free contest.");
      return;
    }
    const tooBig = moneyBoxRefusal(stake, cents, MAX_EXPENSE_CENTS);
    if (tooBig) {
      setCreateSaid(tooBig);
      return;
    }
    startTransition(async () => {
      const res = caughtUp(await addContest({
        kind,
        name: name.trim() || CONTEST_LABEL[kind],
        buyInCents: cents,
        stageId,
        // Never carried for a kind that has no hole: a stale "7" left in the
        // box from a previous long-drive entry would file the poker night on
        // the 7th.
        hole: contestHasHole(kind) ? figureOr(readWhole(hole), 0) : 0,
      }));
      if (res.ok) {
        setAdding(false);
        setName("");
        setHole("");
      } else {
        setCreateSaid(res.error ?? "That game wasn't started.");
      }
    });
  };

  return (
    <section className="card elev-sm" style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <span className="card-title">{title ?? `Side games — ${roundLabel}`}</span>
        {contestsApply && !adding && (
          <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)} disabled={offerBusy}>
            <Icon name="plus" /> Add a game
          </button>
        )}
      </div>
      {/* Short, the rest an ⓘ away (2026-10-05). */}
      <MoreInfo short="Player-funded: the winner takes the pot." style={{ marginTop: 4 }}>
        {/* "under Prizes", not "in the prize list above". The list it meant had
            no heading at all until this pass named it, so the sentence pointed
            at something nothing on the screen called that — and pointed by
            POSITION, which is a claim nothing checks. */}
        Player-funded: everyone in the pot puts in, the winner takes it, and it lands in the same
        settle-up as the expenses.
        {contestsApply ? (
          <>
            {" "}A club-funded prize belongs under <b>Prizes</b> on this screen instead — nobody owes
            anybody for those.
          </>
        ) : (
          /* A casual round has no Prizes screen — `prizes` is in
             TOURNAMENT_ONLY_SCREENS — so pointing at one sends somebody
             looking for a door that is not there. */
          ""
        )}
      </MoreInfo>

      {contestsApply && adding && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="pair-grid">
            <div className="field">
              <label htmlFor="c-kind">Game</label>
              <select id="c-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as ContestKind)}>
                {CONTEST_KINDS.map((k) => (
                  <option key={k} value={k}>{CONTEST_LABEL[k]}</option>
                ))}
              </select>
            </div>
            {/* A poker school has no hole, and a field asking for one is the
                form telling somebody they have picked the wrong thing. Which
                kinds happen on a hole is declared on the kind — see
                `contestHasHole` — rather than tested here, so one added later
                does not have to remember this line exists. */}
            {contestHasHole(kind) && (
              <div className="field">
                <label htmlFor="c-hole">Hole (optional)</label>
                <input id="c-hole" className="input" inputMode="numeric" value={hole} placeholder="7" onChange={(e) => setHole(e.target.value)} />
              </div>
            )}
          </div>
          <div className="pair-grid">
            <div className="field">
              <label htmlFor="c-name">Name</label>
              <input
                id="c-name"
                className="input"
                value={name}
                /* What it actually was — "Saturday poker", "the quiz" — rather
                   than the category. For an off-course game the name is the
                   only thing distinguishing two pots on one trip. */
                placeholder={contestHasHole(kind) ? CONTEST_LABEL[kind] : "Saturday poker"}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="c-stake">Stake per player</label>
              <input id="c-stake" className="input" inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" style={{ flex: 2 }} disabled={offerBusy} onClick={create}>
              Start this game
            </button>
          </div>
          {createSaid && (
            <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
              <Icon name="warning-circle" /> {createSaid}
            </p>
          )}
        </div>
      )}

      {/* Nothing to head on a round whose cards settle no pot and that has no match to bet on. */}
      {(!noCardPots || headToHead || sideGames.some(isOn)) && (
      <>
      {/* The pots the CARDS settle. No winner is ever picked here, and that is
          the point: the scores name one. All an organizer sets is the stake
          and who is in. */}
      <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--color-divider)" }}>
        <span className="card-kicker" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          Settled by the scores
          {/* A stake saves when its box is left — said here, as self-saving
              controls do. */}
          <SaveState status={saveStatus} />
        </span>
        {/* One line, the rest an ⓘ away (2026-10-05). Not over a round whose cards pick nobody. */}
        {!noCardPots && <MoreInfo short="The cards pick the winner — set the stake and who's in." style={{ margin: "4px 0 10px" }}>
          {/* Names only what is actually offered below. A round with no
              matches does not show the Nassau row, and a sentence advertising
              a bet the screen does not carry sends somebody looking for it. */}
          Low gross, low net, birdies, eagles, twos{headToHead ? " and the Nassau are" : " are"} worked out
          from the cards — set the stake and who is in, and the money follows the scoring. Nobody
          types a winner.
        </MoreInfo>}

        {DERIVED_ROWS.map((row) => {
          const game = sideGames.find((g) => g.kind === row.kind);
          const entered = new Set(game?.entrantIds ?? []);
          const forSomethingElse = !!game?.stakeNote.trim();
          const on = !!game && isOn(game);
          /**
           * A NASSAU IS NOT OFFERED ON A ROUND WITH NO MATCHES.
           *
           * See `headToHead`. Hidden rather than disabled, because a row with
           * a stake box that cannot be used is a question the organizer still
           * has to answer.
           *
           * BUT NEVER HIDDEN WHEN THERE IS MONEY ON IT. A round whose format
           * was changed after a Nassau was staked would otherwise lose the
           * row, and with it the only way to see or remove the stake — which
           * is the worse failure by far: it would not stop the bet existing,
           * only stop anyone finding it. It stays visible, with the stake, and
           * says why it cannot settle.
           */
          const cannotSettle = MATCH_ONLY.has(row.kind) && !headToHead;
          if (cannotSettle && !on) return null;
          if (noCardPots && !betweenSides(row.kind) && !on) return null;
          if (rows === "on" && !on) return null;
          if (rows === "off" && on) return null;
          const asking = on && game && !betweenSides(row.kind) && (
            <AskedToJoin key={game.id} asking={askersOf(game.pending)} inGame={game.entrantIds} disabled={pending || game.begun} onTick={(id) => run(() => confirmSideGameEntry(game.id, id, true))} style={ASKED} />
          );
          return (
            <div key={row.kind} style={{ paddingTop: 10, borderTop: "1px solid var(--color-divider)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ flex: 1, minWidth: 120 }}>
                  {/* The name, its rule an ⓘ away (2026-10-05). */}
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 2, fontSize: 14, fontWeight: 550 }}>
                    {row.label}
                    <FieldInfo label={row.label}>{row.help}</FieldInfo>
                  </span>
                </span>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                  <span className="text-muted">Stake</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    // NAMED FOR ITS GAME. Every row's box was "Stake", so a screen reader heard six
                    // boxes of one name, and the text-box crawl (2026-10-21) could not tell the Low
                    // gross stake from the Birdie pot's once a save moved the row.
                    aria-label={`Stake for ${row.label}`}
                    defaultValue={game && game.buyInCents ? plain(game.buyInCents) : ""}
                    ref={stakes.box(row.kind)}
                    onInput={(e) => {
                      typingBegins(row.kind);
                      stakes.typing(row.kind)(e);
                    }}
                    placeholder="0.00"
                    disabled={offerBusy || game?.begun}
                    style={{ width: 82, minHeight: 44, textAlign: "right" }}
                    onKeyDown={leaveOnEnter}
                    onBlur={(e) => {
                      const box = e.target;
                      const text = box.value;
                      // An empty box is no stake: nothing to start on a row with no
                      // game, and the game switched off on one that has one. Junk is
                      // REFUSED beside this box and the box goes back to what is
                      // stored — "abc" was saved as a stake of nothing, unsaid (the
                      // text-box crawl, 2026-10-21).
                      let cents = 0;
                      if (text.trim()) {
                        cents = parse(text);
                        const refused = moneyBoxRefusal(text, cents, MAX_EXPENSE_CENTS);
                        if (refused) {
                          saidAfterPress(() => setStakeSaid({ kind: row.kind, error: refused }));
                          stakes.putBack(row.kind, box);
                          noteWhenTyped.current.delete(row.kind);
                          return;
                        }
                      }
                      setStakeSaid(null);
                      setError("");
                      const seenAs = stakeSeenAs(noteWhenTyped.current.get(row.kind));
                      const sent = stakes.leave(row.kind, cents, async (saw) => {
                        const res = await saveSideGame(stageId, row.kind, cents, groupKey, undefined, { saw: saw(seenAs) ?? NOTHING_SEEN.saw });
                        if (res.ok) noteWhenTyped.current.delete(row.kind);
                        else if (res.changed) noteWhenTyped.current.set(row.kind, res.changed);
                        return res;
                      });
                      if (!sent) noteWhenTyped.current.delete(row.kind);
                    }}
                  />
                </label>
                {/* TAKING THE GAME OFF ALTOGETHER.
                    `removeSideGame` has existed since the pots were written
                    and was reachable from nothing, so a fourball that started
                    a birdie pot they did not want was stuck with the row — the
                    nearest thing to removing it was pricing it at zero, which
                    leaves a game on the screen saying it is free rather than
                    one that is gone.

                    Only once the game EXISTS. A row with no game behind it is
                    an offer, not a thing to delete.

                    The action refuses a pot that has been paid into, and says
                    how to empty it first — see `removeSideGame`. This button
                    does not pre-judge that; the refusal is the honest place
                    for it, and hiding the control would leave somebody unable
                    to find out why. */}
                {game && (
                  <ConfirmButton
                    className="btn btn-ghost"
                    style={{ fontSize: 13 }}
                    icon="trash"
                    title={`Take ${row.label} off this round`}
                    confirmLabel="Take it off"
                    note="The game goes. Anybody who has paid in has to be taken out of the pot first."
                    disabled={offerBusy || game.begun}
                    onConfirm={() => run(() => removeSideGame(game.id))}
                  />
                )}
                {game?.begun && <p style={{ margin: 0, flexBasis: "100%", fontSize: 13.5, lineHeight: 1.5 }}>{GAME_IS_SETTLED}</p>}
                {stakeSaid?.kind === row.kind && (
                  <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
                    <Icon name="warning-circle" /> {stakeSaid.error}
                  </p>
                )}
                <SeenLine words={stakes.said(row.kind)} />
                {stakes.notSaved(row.kind) && (
                  <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
                    <Icon name="warning-circle" /> {stakes.notSaved(row.kind)}
                  </p>
                )}
              </div>

              {/* PLAYED FOR SOMETHING THAT IS NOT MONEY, said where the money
                  would be. An empty stake box on its own reads as a game
                  nobody has priced yet — which is a different state, and the
                  one somebody would go and fix. */}
              {forSomethingElse && game && (
                <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.5 }}>
                  Playing for <b style={{ color: "var(--color-text)" }}>{game.stakeNote}</b> — the
                  result is worked out the same way, with no money on it. A stake above turns it
                  into a money game.
                </p>
              )}

              {/* Only reachable with a stake already on it — see above. Says
                  what is wrong and what to do, because the money is real and
                  the round it was staked on cannot decide it. */}
              {cannotSettle && (
                <p style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.5, color: "var(--color-danger)" }}>
                  <Icon name="warning-circle" /> Nobody plays anybody in this round, so there is no
                  match for {row.label.toLowerCase()} to be between and this stake cannot settle. Set
                  it to 0 to take it off, or move the game to a match-play round.
                </p>
              )}

              {/* Same block, and the same reasoning, as the contests below:
                  these people asked to join from their phone and have not paid
                  yet, so their stake is NOT in the pot above. Collecting from
                  them is the job, so they come first. This was the one pot type
                  a player could join from the app and the only one with nowhere
                  for the organizer to see it. */}
              {/* NOT FOR A BET ON THE MATCH. "The match" and a Nassau are
                  settled between the sides of every match in the round —
                  nothing reads who is "in" — so an entry mode and a chip per
                  player were controls over money they did not move: tick
                  nobody, and every loser was charged all the same. */}
              {on && game && !betweenSides(row.kind) && modeToggle("sideGame", game.id, game.entryMode)}

              {!askedLast && asking}

              {on && (
                <div style={{ marginTop: 8 }}>
                  <span className="text-muted" style={{ fontSize: 13 }}>
                    {row.kind === "nassau"
                      ? "Applies to every match in this round at that stake per segment."
                      : row.kind === "match"
                        ? "Applies to every match in this round at that stake a player."
                        : `In the pot (${entered.size})`}
                  </span>
                  {!betweenSides(row.kind) && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                      {field.map((p) => {
                        const isIn = entered.has(p.id);
                        return (
                          <PersonChip
                            key={p.id}
                            name={p.name}
                            on={isIn}
                            tone="in"
                            disabled={pending || !game || game.begun}
                            onClick={() => {
                              if (!game) return;
                              togglePot("sideGame", game.id, game.entryMode, p.id, isIn, game.entrantIds, setSideGameEntrants);
                            }}
                          />
                        );
                      })}
                      {/* WHO LEFT WITH THEIR STAKE IN (2026-10-07). "In the pot
                          (4)" over three names: a player who withdrew after
                          paying is still in the count — see `keepDefaultStakes`.
                          A chip and not a plain tag, because the stake given
                          back is recorded by taking them out. */}
                      {(game?.stakesKept ?? []).map((p) => (
                        <StakeKeptChip
                          key={p.id}
                          who={p}
                          disabled={pending || !!game?.begun}
                          onTakeOut={() => {
                            if (!game) return;
                            togglePot("sideGame", game.id, game.entryMode, p.id, true, game.entrantIds, setSideGameEntrants);
                          }}
                        />
                      ))}
                    </div>
                  )}
                  {/* WHAT IT PAID, once the round is final (grid cell T59): the
                      organizer pays this out, and had no screen saying it. */}
                  {game?.result && (
                    <p style={{ margin: "8px 0 0", fontSize: 13.5, lineHeight: 1.5 }}>
                      {game.result.every((r) => r.netCents === 0)
                        ? "Nobody won it — every stake goes back."
                        : game.result
                            .filter((r) => r.netCents !== 0)
                            .sort((a, b) => b.netCents - a.netCents)
                            .map((r) => `${r.name} ${r.netCents > 0 ? "+" : "−"}${money(Math.abs(r.netCents))}`)
                            .join(" · ")}
                    </p>
                  )}
                  {/* WHY A POT IS STILL SILENT (PE review of #1749). Only where it is true. `contestsApply` is
                      the club's own screen, the only one that passes `result`: on Side games an absent result
                      says nothing about whether the pot has paid, and a private game waits for its own players
                      only. Not on a round of matches, which may be kept without a card; not for no stake, or
                      for nobody in. */}
                  {contestsApply && !headToHead && !noCardPots && game && !game.result && !game.inDispute && game.buyInCents > 0 && entered.size > 0 && !betweenSides(row.kind) && (
                    <p className="text-muted" style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.5 }}>
                      {playedBySides
                        ? "Worked out when you close the round."
                        : "Worked out when you close the round, or sooner once every card is in and returned."}
                    </p>
                  )}
                  {/* Every card can be in and the pot still wait: for a dispute, on a round of matches too. */}
                  {contestsApply && game && !game.result && game.inDispute && game.buyInCents > 0 && entered.size > 0 && (
                    <p className="text-muted" style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.5 }}>
                      Not worked out yet: a card in this round is in dispute.
                    </p>
                  )}
                </div>
              )}
              {askedLast && asking && <StandsStill when={game?.entrantIds.length ?? 0}>{asking}</StandsStill>}
            </div>
          );
        })}
      </div>

      </>
      )}

      {/* The other half of the distinction, which had no name at all.
          "Settled by the scores" above is only meaningful against something,
          and that something — closest to the pin, long drive, whatever the
          first tee invented — was a bare list of contests under no heading. So
          the screen named one kind of pot and left the reader to work out what
          the rest were.

          The empty state moved in here too. It read "No side bets on this
          round yet" while sitting ABOVE five side bets with stake fields on
          them, because it counts `contests` and the derived pots are not
          contests. It was answering a different question than the one its
          position implied. */}
      {/* The club's half — see `contestsApply`. Not rendered at all for a
          group of friends, rather than rendered empty: a heading with "None on
          this round yet" under it is still the app suggesting somebody ought
          to start one. */}
      {contestsApply && (
      <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--color-divider)" }}>
        <span className="card-kicker">You name the winner</span>
        <MoreInfo short="Closest to the pin, long drive — you tick who won." style={{ margin: "4px 0 10px" }}>
          Closest to the pin, long drive, and whatever else the first tee invented. Nothing in the
          cards decides these, so you tick who took it. It is final when you close the round, or
          when you complete the tournament for one that runs across all of it. If nobody wins it by
          then, every stake goes back.
        </MoreInfo>

        {contests.length === 0 && !adding && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            None on this round yet — start one with &ldquo;Add a game&rdquo;.
          </p>
        )}

      {contests.map((c) => (
        <ContestCard
          key={c.id}
          c={c}
          field={field}
          pending={pending}
          offerBusy={offerBusy}
          run={run}
          togglePot={togglePot}
          modeToggle={modeToggle}
          refusal={behind?.contestId === c.id && behind.words === error ? error : null}
          onRefused={(words) => setBehind({ contestId: c.id, words })}
          askedLast={askedLast}
        />
      ))}
      </div>
      )}

      {error && behind?.words !== error && (
        <p role="alert" ref={bringIntoView} style={{ fontSize: 13, marginTop: 10, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </section>
  );
}
