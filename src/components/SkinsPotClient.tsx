"use client";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { bringIntoView } from "@/lib/bring-into-view";
import { useEffect, useId, useRef, useState } from "react";
import { ConfirmButton } from "./ConfirmButton";
import { RoundPicker } from "./RoundPicker";
import { saveSkinsPot, setSkinsEntrants, removeSkinsPot, confirmSkinsEntry } from "@/app/actions/skins";
import { renameBet } from "@/app/actions/bet-name";
import FieldInfo from "@/components/FieldInfo";
import { SCOPE_LABEL, SKINS_OVER_ALL_EIGHTEEN, type SkinsScope } from "@/lib/domain/skins-pot";
import { useMoney } from "@/components/CurrencyProvider";
import { moneyBoxRefusal } from "@/lib/domain/money-format";
import { MAX_EXPENSE_CENTS } from "@/lib/domain/expenses";
import { pressFailure } from "@/lib/domain/shown-event";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { NOTHING_SEEN, anotherGameWords } from "@/lib/domain/game-press";
import { stakeKeptName, type StakeKept } from "@/lib/domain/who-is-in";
import { inWords, mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { Icon } from "./Icon";
import { useAction } from "./useAction";
import { useSeenFigures, useStoredFacts } from "./useStoredFacts";
import { askedToJoinLine, GAME_IS_SETTLED, STAKE_IS_SETTLED } from "@/lib/domain/pot-entry";
import { netSkinsWords, type GameNotWorkedOut } from "@/lib/domain/board-without-an-index";
import type { CourselessReader } from "@/lib/domain/round-without-a-course";
import { StandsStill } from "./room/StandsStill";
import { SectionFold } from "./setup/SectionFold";
import { AskedToJoin } from "./TickIn";
import { potWaitsWords } from "@/lib/domain/pot-waits";

/**
 * The skins pot on one week of a league.
 *
 * Two jobs, in the order they happen: staff record who paid in, then the
 * screen shows what that produced. The second half shows its working — pot,
 * carry, every hole, every payout — because a payout figure with no arithmetic
 * behind it is exactly what a club will not trust.
 *
 * TourneyHQ works this out and writes it down. It never moves the money.
 */

export interface SkinsRound {
  stageId: string;
  label: string;
}

export interface SkinsHole {
  hole: number;
  playerId: string | null;
  value: number;
  carried: boolean;
}

export interface SkinsShare {
  playerId: string;
  skins: number;
  wonCents: number;
  stakeCents: number;
  netCents: number;
}

export interface SkinsView {
  buyInCents: number;
  /** What the pot is played for when it is not money. See the schema. */
  stakeNote: string;
  net: boolean;
  scope: SkinsScope;
  /** How many holes the round is; optional so a view built without it still asks. */
  roundHoles?: number;
  entrantIds: readonly string[];
  /** Whose stake is in and who is not in `field`: they have a box too, because only a box takes a stake out. */
  stakesKept?: readonly StakeKept[];
  /** Asked to join and not paid — not in the pot until somebody takes it. */
  pendingIds: readonly string[];
  field: ReadonlyArray<{ id: string; name: string; playing: boolean }>;
  result: {
    potCents: number;
    claimedSkins: number;
    unclaimedSkins: number;
    carryCents: number;
    provisional: boolean;
    /** Empty while provisional: nobody has won an amount until none can change. */
    shares: readonly SkinsShare[];
    /** The skins so far, which is all a provisional pot lists. */
    skinsByPlayer: readonly { playerId: string; skins: number }[];
  } | null;
  /** Provisional because an entrant's card is in dispute, so the card says that and not "no score yet". */
  inDispute: boolean;
  /** Provisional only because a card is not returned yet (`SkinsPotView.cardsNotReturned`). Optional so a view built without it still asks. */
  cardsNotReturned?: boolean;
  /** Provisional only until the round is closed: a side's cards (`SkinsPotView.finalAtTheClose`). Optional so a view built without it still asks. */
  finalAtTheClose?: boolean;
  /** Its card cannot say where a stroke falls (`SkinsPotView.notWorkedOut`): the words stand in place of the skins and the money. Optional so a view built without it still asks. */
  notWorkedOut?: GameNotWorkedOut | null;
  transfers: ReadonlyArray<{ fromPlayerId: string; toPlayerId: string; cents: number }>;
  nameById: Readonly<Record<string, string>>;
  holes: readonly SkinsHole[];
}

/** Cents to a plain amount. No currency symbol: clubs are not all in one country. */
/** Digits only — the column labels the currency — but the right digits: see
 *  useMoney().plain, which asks how many minor units this currency has. */

/**
 * ONE CARD FOR ONE ROUND. The round is changed from inside the card, so nothing typed or ticked for one round is left on the
 * next one's: an open list, a buy-in, a new name.
 *
 * AND THE KEYBOARD STAYS ON THE PICKER THAT CHANGED IT. The picker is inside what is drawn new, so without this the arrow keys worked
 * once and a screen reader began the page again. Several cards share a page, each with a picker: only the one that was used takes the
 * keyboard, and only where she has not gone on to something else that is still on the page.
 */
export function SkinsPotClient(props: Omit<Parameters<typeof RoundSkins>[0], "picker" | "onPickRound">) {
  const { activeStageId, view } = props;
  const { money } = useMoney();
  const picker = useRef<HTMLSelectElement>(null);
  /** The round this card's own picker asked for, until any round has come. */
  const asked = useRef("");
  useEffect(() => {
    const mine = asked.current === activeStageId;
    asked.current = "";
    const at = document.activeElement;
    if (!mine || (at?.isConnected && at !== document.body)) return;
    picker.current?.focus();
  }, [activeStageId]);
  const card = (
    <RoundSkins
      key={props.activeStageId}
      {...props}
      picker={picker}
      onPickRound={(stageId) => {
        asked.current = stageId;
      }}
    />
  );
  if (!props.askedLast) return card;
  const stake = view.buyInCents > 0 ? `${money(view.buyInCents)} each` : view.stakeNote.trim() ? `For ${view.stakeNote.trim()}` : "No buy-in yet";
  return (
    <SectionFold
      key={activeStageId}
      id={`skins-${view.net ? "net" : "gross"}-${view.scope}`}
      title={`Skins, ${view.net ? "net" : "gross"}${view.roundHoles === 9 ? "" : `, ${SCOPE_LABEL[view.scope]}`}`}
      state={view.pendingIds.length > 0 ? askedToJoinLine(view.pendingIds.length) : `${stake}, ${view.entrantIds.length} in`}
      needsYou={false}
      arrives={view.pendingIds.length > 0 ? "open" : "shut"}
      atHash="side-games"
    >
      {card}
    </SectionFold>
  );
}

function RoundSkins({
  rounds,
  activeStageId,
  view,
  groupKey = "",
  groupLabel = "",
  locked = false,
  begun = false,
  overAllEighteen = false,
  askedLast = false,
  reader = null,
  picker,
  onPickRound,
}: {
  /** This card's round picker, and what it says when it is used: see `SkinsPotClient`. */
  picker: React.Ref<HTMLSelectElement>;
  onPickRound: (stageId: string) => void;
  /** Its round was made eighteen holes after the pot was: the card says what it is played over now, until it settles (ruling 10). */
  overAllEighteen?: boolean;
  /** In the room: the card is behind a fold of its own, and those who asked to join stand at its end, where a new one moves nothing under a finger. */
  askedLast?: boolean;
  /** Who is reading it, for what to do about a card with no stroke index. Left out, only that it cannot be worked out is said. */
  reader?: CourselessReader | null;
  /**
   * The pot's definition is shut (the machine's \`money\` lock: a completed tournament, drawn by
   * \`ScopeLockBanner\` on the screen). Saving or removing the pot ask it; who is in it and who has paid
   * never do.
   */
  locked?: boolean;
  /** A group's own game, one of its people with a score, drawn to a player: its stake and who is in it are the desk's to change now. */ begun?: boolean;
  rounds: SkinsRound[];
  activeStageId: string;
  view: SkinsView;
  /**
   * Whose pot this card is. Empty is the FIELD's, which is what every existing
   * caller renders and what this component has always shown.
   *
   * Passed straight through to all three writes rather than defaulted at the
   * action: a card that DISPLAYS one group's pot and SAVES to another's is
   * precisely the overwrite the group key exists to prevent, and it would look
   * correct on screen the whole time.
   */
  groupKey?: string;
  /** What to call it, when it is a group's rather than the field's. */
  groupLabel?: string;
}) {
  // A society is not a club, and this screen says so. See OrgProfileProvider.
  const org = useOrgProfile();
  /**
   * `money` here is the PLAIN figure, for the input and the table's columns;
   * `withSymbol` is for the sentences. The columns carried no currency at all
   * and the labels did not name it either, so a casual round's "5.00" said
   * nothing about which money (Ajay, 2026-10-04). The headings carry the
   * symbol now, and the pot and settle-up lines read in full.
   */
  const { plain: money, money: withSymbol, symbol, parse: parseBuyIn } = useMoney();
  const { pending, error, setError, run } = useAction();
  // One per game on the screen, so each game's captions name its own boxes.
  const fid = useId();
  /**
   * THE BUY-IN BOX FOLLOWS WHAT IS STORED UNTIL SOMEBODY TYPES IN IT (piece D of D19-UNTOUCHED-BOX: rule 1 and rule 2). Nobody typed,
   * and Save sends no buy-in at all (a figure nobody typed is never sent over one another screen saved since). `seen` keeps what it
   * showed, the buy-in and the note beside it (one fact, `stake`), when the typing began; after a refusal the figure the club named
   * (N6), and after an answer that never came what was sent beside it.
   */
  const seen = useSeenFigures();
  const [buyIn, setBuyIn] = useState(money(view.buyInCents));
  const [typed, setTyped] = useState(false);
  const shownBuyIn = typed ? buyIn : money(view.buyInCents);
  /**
   * A CARD IS ONE GAME (Golf, 25 Dec 2026): the one its title names. Choosing other Holes does not change it: Save then starts a
   * SECOND game, and says so, and everything below that writes to this card's own game (who is in, a tick-in, taking it off) waits
   * until Holes is back. Read as "change this game to the front nine", the names ticked next went into the All 18 game unseen.
   *
   * `chosen` is only what was picked and not started yet; null is the card's own, WHATEVER THAT IS NOW. So a card the page draws
   * again as the game just started, a tournament locked meanwhile and a round cut to nine holes all fall back to its own game.
   */
  const [chosen, setChosen] = useState<SkinsScope | null>(null);
  const asksHoles = view.roundHoles !== 9;
  const scope: SkinsScope = asksHoles && !locked && !begun && chosen ? chosen : view.scope;
  const another = scope !== view.scope;
  /** The second game started from here, said until the next press on the card. */
  const [started, setStarted] = useState<SkinsScope | null>(null);
  const words = anotherGameWords(view.scope, scope);
  /** The greyed controls point at the line that says whose list it is. */
  const whyShut = another || begun ? `${fid}-whose-list` : undefined;
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState("");
  /* A refused name is said in the rename box, where Save name was pressed — not at the foot of
     the card, a screen below — and the box stays open with what was typed (2026-10-21). */
  const [renamePressed, setRenamePressed] = useState(false);
  const facts = useStoredFacts({ name: groupKey });
  /**
   * The open list, or null while it is shut. Everything of one opening is here, so Change always starts from who is in now.
   *
   * `shown` is who was in when it was opened, and it rides with the save: the club changes only the names ticked or unticked
   * since (`namesTouched`). It is NOT the ticks. A pot with nobody in opens with everybody who has a card ticked, and read as
   * "already in" that press would add nobody. After a lost answer nobody knows whether the save went in, so what was sent is
   * put in front as a second list and the next press counts both.
   */
  const [list, setList] = useState<{ ticks: string[]; shown: string[][]; sending: boolean } | null>(null);
  const withCard = view.field.filter((f) => f.playing).map((f) => f.id);
  const openList = () =>
    setList({
      ticks: view.entrantIds.length > 0 ? [...view.entrantIds] : withCard,
      shown: [[...view.entrantIds]],
      sending: false,
    });
  const tick = (ids: readonly string[], on: boolean) =>
    setList((now) => {
      if (!now) return now;
      const rest = now.ticks.filter((id) => !ids.includes(id));
      return { ...now, ticks: on ? [...rest, ...ids] : rest };
    });

  /* The buy-in's refusal, said beside its Save — the card's own line is at its foot, below the
     table and the settle-up (the text-box crawl, 2026-10-21: "abc" saved as nothing, unsaid). */
  const [setupPressed, setSetupPressed] = useState(false);
  const [setupError, setSetupError] = useState("");
  /* And who paid in, beside its own Save: the list stays open after a refusal or a lost answer, and the line is why. */
  const [listPressed, setListPressed] = useState(false);
  /** The buy-in box is the club's again, unless a Save of it was never answered. */
  const boxBack = () => {
    const owed = seen.unsure("stake");
    if (!owed) seen.forget("stake");
    setTyped(owed);
  };
  const saveSetup = () => {
    setListPressed(false);
    setStarted(null);
    setSetupPressed(true);
    const cents = parseBuyIn(shownBuyIn);
    const refused = moneyBoxRefusal(shownBuyIn, cents, MAX_EXPENSE_CENTS);
    setSetupError(refused ?? "");
    if (refused) return;
    const settled = () => {
      setSetupPressed(false);
      boxBack();
      if (another) {
        setChosen(null);
        setStarted(scope);
      }
    };
    // ANOTHER NINE IS ANOTHER POT (Golf, 23 Dec, piece D 2): started at the buy-in on screen, having seen nothing there. The door
    // refuses it where that pot already stands, and never starts one at nothing.
    // The same pot, nothing typed: nothing to send (rule 1), so a figure another screen saved since is never written over. The last
    // press's line goes, as `run` takes it away where something is sent: kept, it would be said at the foot of the card, beside no press.
    if (!another && !seen.isTyped("stake")) {
      setError("");
      settled();
      return;
    }
    const fact = another ? `stake ${scope}` : "stake";
    // As the club stores it: money replaces the note, and no money leaves the note as it is (`stakeSent`).
    const sent = { buyInCents: cents, stakeNote: cents > 0 || another ? "" : view.stakeNote };
    const shown = another ? NOTHING_SEEN.saw : { buyInCents: view.buyInCents, stakeNote: view.stakeNote };
    run(async () => {
      const res = await seen.press({ sent: { [fact]: sent }, shown: { [fact]: shown } }, (saw) =>
        saveSkinsPot(activeStageId, { buyInCents: cents, net: view.net, scope, groupKey, saw: saw ?? NOTHING_SEEN.saw }),
      );
      if ("failed" in res) return mayHaveGoneThrough(res.failed) ? { ok: false, error: FORM_MAY_NOT_HAVE_SAVED } : res;
      // Another nine refused because it stands is changed on its own card, never by pressing here again: this card still showed nothing
      // of it. So Holes and the buy-in go back to this card's own, or one more press would price this game with the other one's figure. The buy-in too where it is settled now.
      if (!res.ok && res.changed && (another || res.error === STAKE_IS_SETTLED)) {
        seen.forget(fact);
        boxBack();
        setChosen(null);
      }
      return res;
    }, settled);
  };
  const setupRefusal = setupPressed ? setupError || error : "";

  const saveList = () => {
    if (!list) return;
    const { ticks, shown } = list;
    setSetupPressed(false);
    setStarted(null);
    setListPressed(true);
    setList({ ...list, sending: true });
    run(
      async () => {
        // view.scope, not a default: these entrants belong to THIS game, and a league night has four on the same round.
        const answer: { ok: boolean; error?: string; failed?: PressFailure } = await inWords(() =>
          setSkinsEntrants(activeStageId, view.net, view.scope, ticks, groupKey, {
            saw: shown.map((playerIds) => ({ playerIds })),
          }),
        );
        if (!answer.ok) {
          // The list stays open with its ticks: a refusal, or an answer that never came.
          setList((now) =>
            now && { ...now, sending: false, shown: mayHaveGoneThrough(answer.failed) ? [ticks, ...now.shown] : now.shown },
          );
        }
        return answer;
      },
      () => setList(null),
    );
  };
  const stakesKept = view.stakesKept ?? [];

  const name = (id: string) => view.nameById[id] ?? "—";
  const r = view.result;
  /**
   * Played for something that is not money — a pint, lunch, pride.
   *
   * The skins are still worked out and still shown; there is simply no figure
   * on them. This gates the money COLUMNS rather than the result, which is the
   * distinction that had to be made: the whole block below hung on
   * `r.potCents > 0`, so a pot with no cash in it showed nobody who had won a
   * single hole. The promise made when the round was set up — "scored and
   * settled the same way, the app just won't put a figure on it" — would have
   * been broken on the one screen that matters.
   */
  const forSomethingElse = view.stakeNote.trim().length > 0;
  // A pot still in play lists its skins so far and no amount (`PotResult.shares`).
  type Row = Pick<SkinsShare, "playerId" | "skins"> & Partial<SkinsShare>;
  const rows: readonly Row[] = (r?.provisional ? r.skinsByPlayer : r?.shares) ?? [];
  const showAmounts = !forSomethingElse && !r?.provisional;
  const net = (s: Row) => s.netCents ?? 0;
  const asking = (
    <AskedToJoin
      key={`${view.net}|${view.scope}|${groupKey}`}
      asking={view.pendingIds.map((id) => ({ id, name: name(id) }))}
      inGame={view.entrantIds}
      disabled={pending || another || begun}
      describedBy={whyShut}
      onTick={(id) => {
        setSetupPressed(false);
        setListPressed(false);
        setStarted(null);
        run(() => confirmSkinsEntry(activeStageId, view.net, view.scope, groupKey, id, true));
      }}
      style={askedLast ? undefined : { marginBottom: 12 }}
    />
  );

  return (
    <div className="card elev-sm" style={{ gap: 14, marginTop: 16 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span className="card-title" style={{ fontSize: 15 }}>
          {/* The group's name leads when there is one, because on a page of
              several pots "Skins — net" four times over names nothing. */}
          {/* And the holes, All 18 too (Golf, 25 Dec 2026): with two cards on the page, the one with
              no holes named is the one names go into by mistake. */}
          {`${groupLabel ? `${groupLabel} — ` : ""}Skins — ${view.net ? "net" : "gross"}${
            // Not on a nine-hole round: the stored scope names nothing there.
            asksHoles ? ` · ${SCOPE_LABEL[view.scope]}` : ""
          }`}
        </span>
        {/*
          Renaming, offered only on a NAMED bet.

          The club's own pot has no name to change — its identity is "the
          club's" rather than anything somebody typed — so there is nothing
          here to offer on it. See actions/bet-name.ts: renaming moves every
          game under the name at once, because a crew running skins and a
          birdie pot as one bet settles as one bet.
        */}
        {groupKey && !renaming && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: 13, padding: "2px 8px" }}
            onClick={() => {
              setNewName(groupKey);
              setRenaming(true);
            }}
          >
            Rename
          </button>
        )}
        <FieldInfo label="the skins pot">
          <p>
            Every hole is a prize, won only outright. Tie a hole and nobody takes it — its value
            rolls into the next one, which is why a skins game can be decided on the last hole by
            somebody who has won nothing all day.
          </p>
          <p>
            TourneyHQ works out who is owed what and writes it down. It does not take or move any
            money.
          </p>
        </FieldInfo>
        {/* Returns to the screen it is ON. This card is rendered on Prizes and
            on Side games, and the hard-coded `/prizes?round=` it used to
            carry threw a fourball's organizer onto the club's money screen. */}
        <RoundPicker
          rounds={rounds}
          activeStageId={activeStageId}
          style={{ marginLeft: "auto", maxWidth: 260 }}
          ref={picker}
          onPick={onPickRound}
        />
      </div>

      {overAllEighteen && (!r || r.provisional) && (
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>{SKINS_OVER_ALL_EIGHTEEN}</p>
      )}

      {renaming && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="field" style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor={`${fid}-rename`}>What to call it</label>
            <input
              id={`${fid}-rename`}
              className="input"
              value={newName}
              maxLength={40}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !newName.trim() || !facts.owes("name", newName.trim())}
            onClick={() => {
              setRenamePressed(true);
              setListPressed(false);
              run(
                // A lost answer is said here, where Save name was pressed.
                () => facts.send({ name: newName.trim() }, () => renameBet(activeStageId, groupKey, newName.trim())).catch((e: unknown) => ({ ok: false, error: pressFailure(e, FORM_MAY_NOT_HAVE_SAVED) })),
                () => {
                  setRenaming(false);
                  setRenamePressed(false);
                },
              );
            }}
          >
            Save name
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setRenaming(false);
              setRenamePressed(false);
            }}
          >
            Cancel
          </button>
          {renamePressed && error && (
            <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
              <Icon name="warning-circle" /> {error}
            </p>
          )}
          <p className="text-muted" style={{ fontSize: 13, margin: 0, flexBasis: "100%", lineHeight: 1.5 }}>
            Every game under this name moves with it, and nobody loses their place — the people who
            have paid stay paid.
          </p>
        </div>
      )}

      {/* ── Setup ─────────────────────────────────────────────────────── */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div className="field" style={{ width: 120 }}>
          <label htmlFor={`${fid}-buyin`}>Buy-in ({symbol})</label>
          <input
            id={`${fid}-buyin`}
            className="input"
            inputMode="decimal"
            value={shownBuyIn}
            onInput={() => {
              seen.typed("stake", { buyInCents: view.buyInCents, stakeNote: view.stakeNote });
              setTyped(true);
            }}
            onChange={(e) => setBuyIn(e.target.value)}
          />
        </div>
        {/* What was agreed instead of money, shown where the money would be.
            An empty buy-in box on its own says "nobody has priced this yet",
            which is a different thing and the one somebody would go and fix.

            Saving a buy-in replaces it, and says so: a pot carries money or a
            note, never both, and that is enforced where the stake is written
            rather than argued about here. */}
        {forSomethingElse && (
          <p
            className="text-muted"
            style={{ fontSize: 13, margin: "0 0 8px", flexBasis: "100%", lineHeight: 1.5 }}
          >
            Playing for <b style={{ color: "var(--color-text)" }}>{view.stakeNote}</b> — no money on
            this one. Putting a buy-in in above turns it into a money game.
          </p>
        )}
        {/* NOT ASKED OF A NINE-HOLE ROUND. There is only the nine: "All 18",
            "Front 9" and "Back 9" all played the same holes, and each used
            to save its own pot beside the last. */}
        {asksHoles && (
          <div className="field" style={{ width: 150 }}>
            <label htmlFor={`${fid}-holes`}>Holes</label>
            <select
              id={`${fid}-holes`}
              className="input"
              value={scope}
              disabled={locked || begun}
              onChange={(e) => {
                setStarted(null);
                setChosen(e.target.value as SkinsScope);
              }}
            >
              {(["full", "front", "back"] as const).map((s) => (
                <option key={s} value={s}>{SCOPE_LABEL[s]}</option>
              ))}
            </select>
          </div>
        )}
        <button type="button" className="btn btn-primary" disabled={pending || locked || begun} onClick={saveSetup}>
          {another ? words.start : "Save"}
        </button>
        {setupRefusal && (
          <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
            <Icon name="warning-circle" /> {setupRefusal}
          </p>
        )}
        {(another || begun) && (
          <p id={whyShut} role="status" style={{ margin: 0, flexBasis: "100%", fontSize: 13.5, lineHeight: 1.5 }}>
            {begun ? GAME_IS_SETTLED : words.whoseList}
          </p>
        )}
        {/* Not on a card the page has drawn again as the very game that was started. */}
        {started && !another && started !== view.scope && (
          <p role="status" style={{ margin: 0, flexBasis: "100%", fontSize: 13.5, lineHeight: 1.5 }}>
            {anotherGameWords(view.scope, started).started}
          </p>
        )}
      </div>

      {/* ── Who paid in ───────────────────────────────────────────────── */}
      <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
        {/*
          People who have asked to get in and not paid yet.

          Shown here because an ask nobody is shown is an ask that was never
          made — the player tapped a button on their phone and, without this,
          nothing would ever appear to anybody who could act on it. They are
          NOT in the pot until somebody ticks them in: the figures below count
          confirmed stakes only. First, as on a contest's card, because the names
          of those who are in grow with every tick and would push these down.
        */}
        {!list && !askedLast && asking}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="card-kicker">
            In the pot — {view.entrantIds.length} {view.entrantIds.length === 1 ? "player" : "players"}
          </span>
          <FieldInfo label="who is in the pot">
            <p>
              Entered by whoever collected the money, not taken from who is playing. Plenty of
              players play the round and stay out of the skins, and entering somebody who never paid
              would make the settlement wrong.
            </p>
            <p>The list starts from whoever has a card. Everyone with a card adds them and takes nobody out.</p>
          </FieldInfo>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: "2px 10px", fontSize: 13, marginLeft: "auto" }}
            // Cancel is never shut by Holes: it writes nothing.
            disabled={list ? list.sending : another || begun}
            aria-describedby={list ? undefined : whyShut}
            onClick={() => {
              setStarted(null);
              if (list) setList(null);
              else openList();
            }}
          >
            {list ? "Cancel" : "Change"}
          </button>
        </div>

        {!list && view.entrantIds.length > 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            {view.entrantIds.map(name).join(", ")}
          </p>
        )}
        {!list && view.entrantIds.length === 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            Nobody yet. Add whoever put money in.
          </p>
        )}

        {list && (
          <div style={{ marginTop: 8 }}>
            <div style={{ display: "grid", gap: 4, gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
              {view.field.map((f) => (
                <label key={f.id} className="radio" style={{ fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={list.ticks.includes(f.id)}
                    disabled={list.sending || another}
                    aria-describedby={whyShut}
                    onChange={(e) => tick([f.id], e.target.checked)}
                  />
                  <span className="dot" />
                  {f.name}
                  {!f.playing && <span className="text-muted" style={{ fontSize: 13 }}> (no card)</span>}
                </label>
              ))}
              {stakesKept.map((k) => (
                <label key={k.id} className="radio" style={{ fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={list.ticks.includes(k.id)}
                    disabled={list.sending || another}
                    aria-describedby={whyShut}
                    onChange={(e) => tick([k.id], e.target.checked)}
                  />
                  <span className="dot" />
                  {stakeKeptName(k)}
                </label>
              ))}
            </div>
            {stakesKept.length > 0 && (
              <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
                Untick somebody who has left only if you gave the stake back.
              </p>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending || another}
                aria-describedby={whyShut}
                onClick={saveList}
              >
                Save who paid in
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pending || another}
                aria-describedby={whyShut}
                onClick={() => tick(withCard, true)}
              >
                Everyone with a card
              </button>
            </div>
          </div>
        )}
        {listPressed && error && (
          <p className="form-error" role="alert" style={{ margin: "8px 0 0" }} ref={bringIntoView}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}
      </div>

      {/* ── The money ─────────────────────────────────────────────────── */}
      {r && (r.potCents > 0 || forSomethingElse) && view.notWorkedOut && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <span className="card-kicker">{forSomethingElse ? "The skins" : "The pot"}</span>
          <p data-not-worked-out style={{ fontSize: 14, margin: "6px 0 0", lineHeight: 1.6 }}>
            {netSkinsWords(view.notWorkedOut, reader)}
          </p>
        </div>
      )}
      {r && (r.potCents > 0 || forSomethingElse) && !view.notWorkedOut && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <span className="card-kicker">{forSomethingElse ? "The skins" : "The pot"}</span>
          {/* The arithmetic, in full. A payout with no working shown is the
              thing a club checks against cash in a hand and distrusts. */}
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 10px", lineHeight: 1.6 }}>
            {forSomethingElse ? (
              <>
                <b style={{ color: "var(--color-text)" }}>{r.claimedSkins + r.unclaimedSkins} skins</b>
                {r.unclaimedSkins > 0 ? `, ${r.unclaimedSkins} of them unclaimed` : ""}, played for{" "}
                {view.stakeNote}.
              </>
            ) : (
              <>
                {view.entrantIds.length} × {withSymbol(view.buyInCents)} ={" "}
                <b style={{ color: "var(--color-text)" }}>{withSymbol(r.potCents)}</b> over{" "}
                {r.claimedSkins + r.unclaimedSkins} skins
                {r.unclaimedSkins > 0 ? `, ${r.unclaimedSkins} of them unclaimed` : ""}.
                {/* WHAT THE UNCLAIMED ONES DO, because the reader can do the
                    other sum and get a different answer.

                    `potCents` divides by the skins actually WON — see
                    `skins-pot.ts`, which is deliberate: the week goes out in
                    full and carries nothing forward. The sentence above stops
                    at "70.00 over 18 skins, 2 of them unclaimed", which invites
                    70 ÷ 18 = 3.89 a skin and a 27.22 payout for a seven-skin
                    winner. The table beside it says 30.62.

                    Read off the demo on 2026-09-15. Nothing was wrong with the
                    money; the working shown was missing the one line that makes
                    it add up, on a card whose whole purpose is to show the
                    working. */}
                {!r.provisional && r.unclaimedSkins > 0 && r.claimedSkins > 0 ? (
                  <>
                    {" "}
                    A hole nobody won outright carries into the next one, so the pot divides by the{" "}
                    {r.claimedSkins} skins actually won — the unclaimed ones widen every winner&rsquo;s
                    share rather than being held back.
                  </>
                ) : null}
              </>
            )}
          </p>

          {r.provisional && (
            <p style={{ fontSize: 13, margin: "0 0 10px", color: "var(--color-accent-200)" }}>
              <Icon name="warning-circle" />{" "}
              {potWaitsWords({ inDispute: view.inDispute, cardsNotReturned: view.cardsNotReturned === true, finalAtTheClose: view.finalAtTheClose === true })}
              {!forSomethingElse && " What each player won shows once the pot is final."}
            </p>
          )}

          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left" }}>Player</th>
                  <th style={{ textAlign: "center" }}>Skins</th>
                  {/* Three columns of zeroes is worse than no columns: it
                      reads as a settled game in which nobody won anything. */}
                  {showAmounts && <th style={{ textAlign: "right" }}>Won ({symbol})</th>}
                  {/* NO "IN" COLUMN. Every entrant puts in the same buy-in
                      (`skinsPot`), and the line above already says it —
                      "4 × $10.00". A fifth column repeating it on every row
                      pushed Net, the figure each player reads for, past the
                      edge of a 393px phone (2026-10-07). */}
                  {showAmounts && <th style={{ textAlign: "right" }}>Net ({symbol})</th>}
                </tr>
              </thead>
              <tbody>
                {[...rows]
                  .sort((a, b) =>
                    // Ordered by what the table is actually about. With no
                    // money on it every `netCents` is 0, so sorting by it
                    // leaves the winner wherever the alphabet put them.
                    !showAmounts
                      ? b.skins - a.skins || name(a.playerId).localeCompare(name(b.playerId))
                      : net(b) - net(a) || name(a.playerId).localeCompare(name(b.playerId)),
                  )
                  .map((s) => (
                    <tr key={s.playerId}>
                      <td>{name(s.playerId)}</td>
                      <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>{s.skins}</td>
                      {showAmounts && (
                        <>
                          <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money(s.wonCents ?? 0)}</td>
                          <td
                            data-net
                            style={{
                              textAlign: "right",
                              fontVariantNumeric: "tabular-nums",
                              fontWeight: 500,
                              color: net(s) < 0 ? "var(--color-danger)" : "var(--color-accent-2-200)",
                            }}
                          >
                            {net(s) > 0 ? "+" : ""}{money(net(s))}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {/* THE MONEY NOBODY WON, WHICH IS ONLY EVER ONE CASE.
              This asked `r.carryCents > 0` and told the organizer to "carry it
              into next week by entering it as the carry there". `carryCents`
              has exactly one producer and it is the literal `0` — a week
              settles on its own and carries nothing forward, which is the whole
              point of dividing by the skins won — so the paragraph could never
              render and the instruction in it described a feature that is not
              there.

              What IS reachable is a day where no hole was won outright at all.
              `potCents` then divides by equal weights, so every player gets
              their stake back, and saying so is the difference between a table
              of zeroes that looks broken and one that is obviously right. */}
          {!r.provisional && r.claimedSkins === 0 && r.potCents > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
              No hole was won outright, so there is nothing to divide — everyone takes back exactly
              what they put in.
            </p>
          )}
        </div>
      )}

      {/* ── Settling up ───────────────────────────────────────────────── */}
      {view.transfers.length > 0 && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="card-kicker">Settling up</span>
            <FieldInfo label="settling up">
              <p>
                The shortest set of payments that squares everybody, rather than every player paying
                every other. TourneyHQ does not handle the money — this is the list to settle by
                whatever means the {org.noun} already uses.
              </p>
            </FieldInfo>
          </div>
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.8 }}>
            {view.transfers.map((t, i) => (
              <li key={i}>
                {name(t.fromPlayerId)} pays {name(t.toPlayerId)}{" "}
                <b style={{ fontVariantNumeric: "tabular-nums" }}>{withSymbol(t.cents)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && !(renaming && renamePressed) && !setupPressed && !listPressed && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      {/* Only offered once somebody has paid in — which is exactly why it
          takes two presses. `view.scope`, not the picker's `scope`: this
          removes the pot being SHOWN, and the picker may have been moved
          without saving. */}
      {view.entrantIds.length > 0 && (
        <ConfirmButton
          className="btn btn-ghost"
          style={{ alignSelf: "flex-start", fontSize: 13 }}
          label="Remove this pot"
          title="Remove this pot"
          confirmLabel="Remove the pot"
          note={`${view.entrantIds.length} ${view.entrantIds.length === 1 ? "person has" : "people have"} paid in.`}
          disabled={pending || locked || another || begun}
          describedBy={whyShut}
          onConfirm={() => {
            setSetupPressed(false);
            setListPressed(false);
            setStarted(null);
            run(() => removeSkinsPot(activeStageId, view.net, view.scope, groupKey));
          }}
        />
      )}
      {!list && askedLast && <StandsStill when={view.entrantIds.length}>{asking}</StandsStill>}
    </div>
  );
}
