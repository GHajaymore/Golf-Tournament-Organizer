"use client";
import "./prizes.css";
import { figureOr, readDecimal } from "@/lib/domain/decimal-text";
import { Fragment, useId, useOptimistic, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useSaveQueue } from "./useSaveQueue";
import { useTypedBoxes, type BoxText } from "./useTypedBoxes";
import { ScopeLockMark } from "./ScopeLockBanner";
import {
  PRIZE_CATEGORY_BLANK,
  PRIZE_CATEGORY_MAX,
  PRIZE_DETAIL_MAX,
  prizeAmountRefusal,
} from "@/lib/domain/prize-amount";
import {
  addPrize,
  updatePrize,
  setPrizeWinner,
  removePrize,
  applyPrizeStructure,
  setOnePrizePerPlayer,
  setPrizeCounts,
} from "@/app/actions/tournament";
import { SaveState, useSaveStatus } from "./SaveState";
import { PRIZE_STRUCTURES } from "@/lib/domain/prize-structures";
import { nameNotHereSaid, NO_NAMES, prizeOrder, prizeWaitsWords, type PrizeNames, type PrizeRound, type PrizeWaits } from "@/lib/domain/prize-line";
import { awardOrder, pickerFor, TIED_PLACE_NOTE, ONE_PRIZE_LABEL, ONE_PRIZE_HELP, COUNTS_LABEL } from "@/lib/domain/one-prize";
import { disqualifiedWinnerWords, scoresDecideThePrize } from "@/lib/domain/confirm-again";
import { bringIntoView } from "@/lib/bring-into-view";
import { saidAfterPress } from "@/lib/after-the-press";
import { useMoney } from "@/components/CurrencyProvider";
import { usePrizeMoney } from "./usePrizeMoney";
import { ConfirmButton } from "./ConfirmButton";
import Link from "@/components/RoomLink";
import { Icon } from "./Icon";
import { SeenLine } from "./SeenLine";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { useCaughtUp } from "./useAction";
import type { PrizeTableHalf } from "@/lib/domain/money-parts";

export interface PrizeRow {
  id: string;
  category: string;
  detail: string;
  amount: number;
  winnerId: string | null;
  /** Whether the line counts toward one prize per player (a placing prize). */
  counts: boolean;
  /** Its winner was taken back by a reopened result: who it was and why (`prizesToConfirmAgain`). Absent on every other line. */
  confirmAgain?: string;
}

/** The amount in a box. Left empty it is no amount; NaN is a box with no figure in it (`badInput`: a number box hands back "" for that). */
export const readAmount = (box: BoxText): number => {
  const read = box.validity?.badInput ? ({ kind: "unreadable", text: "" } as const) : readDecimal(box.value);
  return read.kind === "blank" ? 0 : figureOr(read, Number.NaN);
};
export const amountText = (amount: number) => (amount ? String(amount) : "");

/** The three boxes of a prize that is not added yet, and nothing in them. */
export const NO_PRIZE = { category: "", detail: "", amount: "" };

/** The ready lists, and the three boxes of a prize of her own, in either look. `children`: what stands after the boxes. */
export function PrizeBoxes({ form, onType, amountBox, busy, shut = false, onList, listRefused, onEnter, children }: {
  form: typeof NO_PRIZE;
  onType: (next: typeof NO_PRIZE) => void;
  /** The box itself: only it knows that what stands in it is no figure. */
  amountBox: RefObject<HTMLInputElement | null>;
  busy: boolean;
  /** They are on their way: what was typed now would be lost with the answer. */
  shut?: boolean;
  onList: (key: string) => void;
  listRefused?: ReactNode;
  onEnter: () => void;
  children?: ReactNode;
}) {
  const { symbol } = useMoney();
  const fid = useId();
  const box = (part: keyof typeof NO_PRIZE, label: string, style: CSSProperties, rest: ComponentProps<"input">) => (
    <div className="field" style={style}>
      <label htmlFor={`${fid}-${part}`}>{label}</label>
      <input id={`${fid}-${part}`} className="input" value={form[part]} readOnly={shut} onChange={(e) => onType({ ...form, [part]: e.target.value })} {...rest} />
    </div>
  );
  return (
    <>
      {/* Start from a common structure and edit the amounts, rather than
          retyping the same categories every medal. Each button adds editable
          lines with the amounts left at zero for the club to set; flight
          winners reads the field's actual flights. See prize-structures.ts. */}
      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        <span className="text-muted" style={{ fontSize: 13 }}>
          Start from a structure, then set the amounts:
        </span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {PRIZE_STRUCTURES.map((s) => (
            <button key={s.key} type="button" className="btn" disabled={busy} title={s.blurb} onClick={() => onList(s.key)}>
              <Icon name="plus" /> {s.label}
            </button>
          ))}
        </div>
        {listRefused}
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        {box("category", "Category", { flex: 2, minWidth: 200 }, { placeholder: "e.g. Flight 1 — Winner", maxLength: PRIZE_CATEGORY_MAX })}
        {box("detail", "Detail (optional)", { flex: 2, minWidth: 160 }, { placeholder: "e.g. Pro shop credit", maxLength: PRIZE_DETAIL_MAX })}
        {box("amount", `Amount (${symbol})`, { width: 130 }, { ref: amountBox, type: "number", min: 0, onKeyDown: (e) => e.key === "Enter" && onEnter() })}
        {children}
      </div>
    </>
  );
}

/**
 * WHICH HALF OF THE PRIZE TABLE THIS MOUNT DRAWS (R8b). Money is split by when (`domain/money-parts.ts`): what is OFFERED (the lines,
 * their amounts, removing one, the one-prize rule and what counts) is on Prizes & side games, and what is SETTLED (who won each
 * prize) is on Winners & money. "both" is today's one screen, drawn whenever the redesigned Winners & money is not shown, so
 * the old screen is byte for byte what it was. Optional, so the old screen's render tests stay untouched (absent is "both"); `money-parts.test.ts` holds every page mount to saying it.
 */

export function PrizesClient({
  part = "both",
  offerHref,
  prizes: stored,
  players,
  flights = [],
  disqualified = [],
  byScore,
  rounds = [],
  waits,
  names = null,
  onePrizePerPlayer = false,
  locked = false,
  awardRefusal = null,
}: {
  /** Which half of the table this mount draws; the whole table when absent (the old screen's). Every page mount says it. */
  part?: PrizeTableHalf;
  /**
   * Why no prize can be awarded yet (`prizeAwardRefusal`: play is not over), or null. The winner picker is drawn disabled with
   * these words beside it; taking an award back stays open. The server asks the same predicate (`setPrizeWinner`).
   */
  awardRefusal?: string | null;
  /** Where the prize list is offered (Prizes & side games), for the settle half's empty text to link to. */
  offerHref?: string;
  prizes: PrizeRow[];
  /**
   * The prize table is shut (the machine's `money` lock: a completed tournament, drawn above this by
   * `ScopeLockBanner`). The lines, the one-prize rule and the structures are what was OFFERED and ask it;
   * AWARDING a prize (the winner) is the ledger's and is never behind it.
   */
  locked?: boolean;
  /**
   * The tournament's "One prize per player" (2026-10-21). While it is on, the
   * lines are shown in the order they are AWARDED — gross first — each line
   * says whether it counts, and a winner picker puts anybody who already holds
   * a counting prize out of the way, saying what they hold. The server keeps
   * the same rule (`setPrizeWinner`); this only makes it visible.
   */
  onePrizePerPlayer?: boolean;
  /** In FINISHING ORDER, with the board's place where the player holds one —
   *  so the winner picker opens on who actually won, not the alphabet. */
  players: Array<{ id: string; name: string; place?: number | null }>;
  /** Who has been disqualified: offered on a prize measured on the course alone, where the committee's terms decide (G3). */
  disqualified?: ReadonlyArray<{ id: string; name: string }>;
  /**
   * Each flight's own finishing order, labelled as every board labels it —
   * empty for a field with fewer than two flights (2026-10-08).
   *
   * A flight's prize offered the OVERALL order: "Flight A — Winner" opened on
   * "1. Dot Tee", the flight B player who won overall, so the top choice gave
   * Flight A's prize to somebody not in Flight A. A prize named for a flight
   * now lists that flight first, numbered by its place IN the flight, and
   * every option says which flight its player is in.
   */
  flights?: Array<{ label: string; players: Array<{ id: string; name: string; place?: number | null }> }>;
  /**
   * The field by GROSS and by NET, each numbered by its own places, or null
   * where the board has no strokes to order by (2026-10-08). A prize named
   * for one — "Best gross", "Best net" — opens on that order: both opened on
   * the board's net order, so "Best gross" offered the net winner first.
   */
  byScore?: {
    gross: Array<{ id: string; name: string; place?: number | null }> | null;
    net: Array<{ id: string; name: string; place?: number | null }> | null;
  };
  /** Each round's own result, for a prize named for a round ("Round 1 — Best gross"). Empty for an event of one round. */
  rounds?: readonly PrizeRound[];
  /** Why nobody has a place although play is over (`PrizeField.waits`): said under the picker, which stays open for a winner worked out by hand. */
  waits?: PrizeWaits;
  /**
   * Every name the tournament has (`prizeNamesOf`). A line named for a flight there is not, for some of the players, a part of the play
   * or a game such as skins puts nobody first; a sponsor's keeps the field's order. The note beside its picker says which
   * (`nameNotHereSaid`). Optional for the old screen's render tests; `money-parts.test.ts` holds both
   * pages to passing it.
   */
  names?: PrizeNames | null;
}) {
  const offerHere = part !== "settle";
  const settleHere = part !== "offer";
  const flightOf = new Map(flights.flatMap((f) => f.players.map((pl) => [pl.id, f.label] as const)));
  /** The options for one prize: in the order its own name asks for (`prizeOrder`, the one reader of a line's name). */
  const optionsFor = (category: string) => prizeOrder(category, { players, flights, byScore, rounds, names });
  const money = usePrizeMoney();
  const [form, setForm] = useState(NO_PRIZE);
  const [structureRefused, setStructureRefused] = useState("");
  /**
   * What the server said no to on ONE line — an award, or its "counts" switch —
   * said under that line, where the press was. It used to sit at the head of
   * the list, which on a long list is a screen above the picker. A stale screen
   * (the field or the list moved) adds "reload"; the one-prize rule does not,
   * because its remedy is another name.
   */
  const [rowRefused, setRowRefused] = useState<{ prizeId: string; text: string } | null>(null);
  const [ruleRefused, setRuleRefused] = useState("");
  /** A refused Add, said beside it; and a refused amount, said beside that prize's box. */
  const [addRefused, setAddRefused] = useState("");
  const [amountRefused, setAmountRefused] = useState<{ id: string; error: string } | null>(null);
  const amountBoxRef = useRef<HTMLInputElement>(null);
  /** Saves wait their turn (`useSaveQueue`): a box is shut only by the lock, never by another box's save (WA-4). */
  const queue = useSaveQueue();
  const pending = queue.pending;
  const startTransition = queue.run;
  // Each amount box shows what is stored, or its line says it is not saved (WA-4; 19 Dec 2026): one rule, for every line and both layouts.
  // A box nobody typed in sends nothing, and an amount typed over one another screen changed is refused in words (D19-UNTOUCHED-BOX).
  const amounts = useTypedBoxes(new Map(stored.map((p) => [p.id, p.amount] as const)), { read: readAmount, write: amountText, queue, say: money });
  const caughtUp = useCaughtUp();
  /** What asks the money lock: busy, or the table is shut. The winner picker asks only `pending`. */
  const offerBusy = pending || locked; // BUTTONS only; a typed-in box asks `locked` alone
  // One press, one verdict (B137-b): a press clears every refusal this screen holds before it runs, so a stale
  // one from another control can never hide a true "Saved"; the badge is told whether THIS press ended refused. An amount that is
  // not saved is the exception: no other press stores it, so its words stay and nothing says Saved until its own line is answered.
  const refusalHeld = Boolean(structureRefused || ruleRefused || addRefused || rowRefused || amounts.anyNotSaved);
  /** `work` left out: an amount that was left has already put its own save in the queue. */
  const press = (work?: () => Promise<void>) => {
    setStructureRefused("");
    setRuleRefused("");
    setAddRefused("");
    setRowRefused(null);
    if (work) startTransition(work); // `amountRefused` is left alone: it was raised on the client by the press that blurred its box
  };
  const saveStatus = useSaveStatus(pending, refusalHeld);
  /**
   * The rule and each line's switch, shown as pressed while the press is on its
   * way — and back to what is stored the moment it is refused, which is what
   * `useOptimistic` does when the transition ends. Without it a tick drew
   * unticked until the server's answer arrived, then ticked.
   */
  const [on, showRule] = useOptimistic(onePrizePerPlayer, (_: boolean, next: boolean) => next);
  const [shown, showCounts] = useOptimistic(stored, (rows: PrizeRow[], next: { id: string; counts: boolean }) =>
    rows.map((r) => (r.id === next.id ? { ...r, counts: next.counts } : r)),
  );
  // Gross first while the rule is on; the committee's own order otherwise.
  const prizes = awardOrder(shown, on, names ?? NO_NAMES);
  const holdings = shown.map((p) => ({ id: p.id, category: p.category, winnerId: p.winnerId, counts: p.counts }));
  const optionText = (pl: { id: string; name: string; place?: number | null; placeText?: string | null }) =>
    `${pl.place ? `${pl.placeText ?? pl.place}. ${pl.name}` : pl.name}${flightOf.has(pl.id) ? ` · ${flightOf.get(pl.id)}` : ""}`;

  /**
   * A line's "counts toward one prize per player" switch — null with the rule
   * off, when it means nothing. In the table its column is headed, so it reads
   * "Counts"; on a phone's row it says the whole thing.
   */
  const countsSwitch = (p: PrizeRow, short: boolean) =>
    on && offerHere ? (
      <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, whiteSpace: short ? "nowrap" : undefined }}>
        <input
          type="checkbox"
          checked={p.counts}
          disabled={locked}
          aria-label={`${p.category}: ${COUNTS_LABEL.toLowerCase()}`}
          onChange={(e) => {
            const want = e.target.checked;
            setRowRefused(null);
            press(queue.tag(p.id, async () => {
              showCounts({ id: p.id, counts: want });
              const result = caughtUp(await setPrizeCounts(p.id, want));
              if (!result.ok) setRowRefused({ prizeId: p.id, text: result.error ?? "That could not be saved." });
            }));
          }}
        />
        <span aria-hidden="true">{short ? "Counts" : COUNTS_LABEL}</span>
      </label>
    ) : null;

  /**
   * A prize's amount, winner and remove — the same three controls in the table
   * and in the phone's stacked rows, so the two layouts cannot drift. Named for
   * the prize, because in the stacked rows there is no column heading to say
   * which box is the amount and which list is the winner.
   */
  const controls = (p: PrizeRow, asCells = false) => {
    const picker = pickerFor(optionsFor(p.category), holdings, p.id, on);
    // What a prize is worth is offered; on Winners & money it is only read beside the winner.
    const amountBox = !offerHere ? (
      <span style={{ fontVariantNumeric: "tabular-nums" }}>{money(p.amount)}</span>
    ) : (
      <input
        className="input"
        type="number"
        min={0}
        ref={amounts.box(p.id)}
        onInput={amounts.typing(p.id)}
        defaultValue={amountText(p.amount)}
        disabled={locked}
        aria-label={`Amount for ${p.category}`}
        style={{ width: asCells ? 100 : 84, textAlign: "right" }}
        onKeyDown={leaveOnEnter}
        onBlur={(e) => {
          // A box left empty is no amount. A figure nobody can pay — "-1", "1e9" — is REFUSED, said
          // beside this box, and the box goes back to what the line holds: the screen and the purse above
          // it never disagree. These were made into no prize without a word (the text-box crawl,
          // 2026-10-21); the server holds the same rule (`updatePrize`, `prize-amount.ts`).
          const typed = readAmount(e.target);
          const refused = prizeAmountRefusal(typed);
          if (refused) {
            saidAfterPress(() => setAmountRefused({ id: p.id, error: refused }));
            amounts.putBack(p.id, e.target);
            return;
          }
          setAmountRefused(null);
          if (amounts.leave(p.id, typed, (saw) => updatePrize(p.id, { amount: typed, saw: saw((amount) => ({ amount })) }))) press();
        }}
      />
    );
    const notSaved = amounts.notSaved(p.id);
    const amountSaid = (
      <>
        <SeenLine words={amounts.said(p.id)} />
        {notSaved && (
          <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
            <Icon name="warning-circle" /> {notSaved}
          </p>
        )}
        {amountRefused?.id === p.id && (
          <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
            <Icon name="warning-circle" /> {amountRefused.error}
          </p>
        )}
      </>
    );
    const savingNote = queue.saving.has(p.id) ? (
      <span className="text-muted" aria-live="polite" style={{ fontSize: 13 }}>
        Saving…
      </span>
    ) : null;
    const ruledOut = scoresDecideThePrize(p.category) ? [] : disqualified;
    // Said once the picker is open: until then `awardRefusal` says what it waits for.
    const nobodyPlaced = awardRefusal || p.winnerId ? null : prizeWaitsWords(p.category, { players, flights, byScore, rounds, waits, names });
    // Not once it is won: the committee has answered it. What to do about the name is left out where that cannot or must not be done.
    const notHere = names && !p.winnerId ? nameNotHereSaid(p.category, names, !locked && !p.confirmAgain) : null;
    const winnerPick = !settleHere ? null : (
      <>
      <select
        className="input"
        value={p.winnerId ?? ""}
        disabled={Boolean(awardRefusal) && !p.winnerId}
        aria-label={`Winner of ${p.category}`}
        onChange={(e) => {
          const chosen = e.target.value;
          setRowRefused(null);
          press(queue.tag(p.id, async () => {
            const result = await setPrizeWinner(p.id, chosen);
            if (result.ok) return;
            const said = result.error ?? "That award could not be recorded.";
            setRowRefused({ prizeId: p.id, text: result.choose ? said : `${said} Reload the screen and award it again.` });
          }));
        }}
      >
        <option value="">— Not awarded —</option>
        {/* The finishing place where the player holds one, so the winner reads
            first. Unranked players (no card, a manual round) show as just their
            name. On a flighted field, the player's flight too. Under one prize
            per player, the first who holds nothing is marked as next in line,
            and those who already hold a counting prize are listed last, saying
            which — not hidden, so the organizer can see why. */}
        {picker.free.map((pl) => (
          <option key={pl.id} value={pl.id}>
            {optionText(pl)}
            {pl.suggested ? " · next in line" : pl.undecided ? ` · ${TIED_PLACE_NOTE}` : ""}
          </option>
        ))}
        {picker.holding.length > 0 && (
          <optgroup label="Already hold a prize">
            {picker.holding.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {optionText(pl)} · has {pl.holds}
              </option>
            ))}
          </optgroup>
        )}
        {ruledOut.length > 0 && (
          <optgroup label="Disqualified">
            {ruledOut.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {ruledOut
        .filter((pl) => pl.id === p.winnerId)
        .map((pl) => (
          <span key={pl.id} role="status" style={{ fontSize: 13, flexBasis: "100%", minWidth: 0, overflowWrap: "anywhere" }}>
            {disqualifiedWinnerWords(pl.name)}
          </span>
        ))}
      {awardRefusal && !p.winnerId && (
        <span className="text-muted" data-award-waits="" style={{ fontSize: 13, flexBasis: "100%", minWidth: 0, overflowWrap: "anywhere" }}>
          {awardRefusal}
        </span>
      )}
      {nobodyPlaced && (
        <span className="text-muted" data-nobody-placed="" style={{ fontSize: 13, flexBasis: "100%", minWidth: 0, overflowWrap: "anywhere" }}>
          {nobodyPlaced}
        </span>
      )}
      {notHere && (
        <span data-name-not-here="" style={{ fontSize: 13, flexBasis: "100%", minWidth: 0, overflowWrap: "anywhere" }}>
          {notHere}
        </span>
      )}
      {p.confirmAgain && !p.winnerId && (
        <span data-confirm-again="" style={{ fontSize: 13, flexBasis: "100%", minWidth: 0, overflowWrap: "anywhere" }}>
          {p.confirmAgain}
        </span>
      )}
      </>
    );
    const remove = !offerHere ? null : (
      <ConfirmButton
        title="Remove prize"
        confirmLabel="Remove it"
        disabled={offerBusy}
        onConfirm={() =>
          press(async () => {
            setRowRefused(null);
            // `removePrize` answers nothing when it removed; an answer is a refusal, said on the line.
            const refused = await removePrize(p.id);
            if (refused) {
              caughtUp(refused);
              setRowRefused({ prizeId: p.id, text: refused.error });
            }
          })
        }
      />
    );
    return asCells ? (
      <>
        <td style={{ textAlign: "right" }}>
          {amountBox}
          {savingNote}
          {amountSaid}
        </td>
        {settleHere && <td>{winnerPick}</td>}
        {on && offerHere && <td>{countsSwitch(p, true)}</td>}
        {offerHere && <td>{remove}</td>}
      </>
    ) : (
      <>
        {amountBox}
        {winnerPick}
        {remove}
        {savingNote}
        {amountSaid}
      </>
    );
  };
  /** A refusal of something pressed on this line, said on this line. */
  const refusedHere = (p: PrizeRow) =>
    rowRefused?.prizeId === p.id ? (
      <p role="alert" ref={bringIntoView} style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
        <Icon name="warning-circle" /> {rowRefused.text}
      </p>
    ) : null;

  /** Category, detail and amount, then each of the controls this half draws. */
  const columns = 3 + (settleHere ? 1 : 0) + (on && offerHere ? 1 : 0) + (offerHere ? 1 : 0);
  const purse = prizes.reduce((s, p) => s + p.amount, 0);
  const awarded = prizes.filter((p) => p.winnerId).length;

  /**
   * "Add" with an empty Category did nothing and said nothing, and an amount nobody
   * can pay was added as no prize (the text-box crawl, 2026-10-21). Each is said
   * beside Add now, and what was typed stays in the boxes to be corrected.
   */
  const submit = () => {
    setAddRefused("");
    if (!form.category.trim()) {
      setAddRefused(PRIZE_CATEGORY_BLANK);
      return;
    }
    const amt = readAmount(amountBoxRef.current ?? { value: form.amount });
    const refused = prizeAmountRefusal(amt);
    if (refused) {
      setAddRefused(refused);
      return;
    }
    press(async () => {
      const result = caughtUp(await addPrize(form.category, amt, form.detail));
      if (!result.ok) {
        setAddRefused(result.error ?? "That prize wasn't added.");
        return;
      }
      setForm(NO_PRIZE);
    });
  };

  return (
    <>
      <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <div className="card elev-sm" style={{ flex: 1, minWidth: 150, gap: 2 }}>
          <span className="card-kicker">Total purse</span>
          <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{money(purse)}</div>
        </div>
        {offerHere && (
          <div className="card elev-sm" style={{ flex: 1, minWidth: 150, gap: 2 }}>
            <span className="card-kicker">Prize lines</span>
            <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{prizes.length}</div>
          </div>
        )}
        {settleHere && (
          <div className="card elev-sm" style={{ flex: 1, minWidth: 150, gap: 2 }}>
            <span className="card-kicker">Awarded</span>
            <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{awarded} / {prizes.length}</div>
          </div>
        )}
      </div>

      {offerHere && (
      <div className="card elev-sm" style={{ marginBottom: 16, gap: 12 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Add a prize</span>

        <PrizeBoxes
          form={form}
          onType={setForm}
          amountBox={amountBoxRef}
          busy={offerBusy}
          onEnter={submit}
          onList={(key) =>
            press(async () => {
              const res = caughtUp(await applyPrizeStructure(key));
              // "Flight winners" on a field with no flights adds
              // nothing; it used to say nothing too.
              if (res && !res.ok) setStructureRefused(res.error ?? "That added nothing.");
            })
          }
          listRefused={
            structureRefused && (
              <p role="alert" ref={bringIntoView} style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
                <Icon name="warning-circle" /> {structureRefused}
              </p>
            )
          }
        >
          <button type="button" className="btn btn-primary" disabled={offerBusy} onClick={submit}>
            <Icon name="plus" /> Add
          </button>
          {locked && <ScopeLockMark />}
          {addRefused && (
            <p className="form-error" role="alert" style={{ margin: 0, flexBasis: "100%" }} ref={bringIntoView}>
              <Icon name="warning-circle" /> {addRefused}
            </p>
          )}
        </PrizeBoxes>
      </div>
      )}

      {/* Named. This was the only untitled card on the screen, and it is the
          prize list itself — which the side-bets card further down refers to
          by name ("a club-funded prize belongs in the prize list…"), pointing
          at something no heading called that. */}
      <div className="card elev-sm">
        {/* An amount saves when its box is left and a winner when picked —
            said here, once for the list, as self-saving controls do. */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span className="card-title" style={{ fontSize: 15 }}>Prizes</span>
          <SaveState status={saveStatus} />
        </div>
        {/* ONE PRIZE PER PLAYER, beside the list it governs (2026-10-21). Off
            by default; ticking it while somebody already holds two counting
            prizes is refused, naming them, and said right under the box. */}
        {!offerHere ? (
          on && (
            <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
              {ONE_PRIZE_LABEL} is on: {ONE_PRIZE_HELP}
            </p>
          )
        ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 500 }}>
            <input
              type="checkbox"
              checked={on}
              disabled={locked}
              onChange={(e) => {
                const want = e.target.checked;
                setRuleRefused("");
                setRowRefused(null);
                press(async () => {
                  showRule(want);
                  const result = caughtUp(await setOnePrizePerPlayer(want));
                  if (!result.ok) setRuleRefused(result.error ?? "That could not be saved.");
                });
              }}
            />
            {ONE_PRIZE_LABEL}
          </label>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {ONE_PRIZE_HELP}
          </span>
          {ruleRefused && (
            <p role="alert" ref={bringIntoView} style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> {ruleRefused}
            </p>
          )}
        </div>
        )}
        {/* ON A PHONE, ONE PRIZE A ROW (2026-09-29). The table put the WINNER
            in its last column, and at 390px that column was off the right edge
            — the one screen whose point is who won never showed it without a
            sideways scroll, and the amount box took most of what was left. So
            below 640px each prize is its name, then amount · winner · remove on
            one line. The same controls, from one place, in both layouts. */}
        {prizes.length > 0 && (
          <ul className="prize-narrow" aria-label="Prizes">
            {prizes.map((p) => (
              <li key={p.id} className="prize-row">
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{p.category}</span>
                  {p.detail && <span className="text-muted"> — {p.detail}</span>}
                </div>
                <div className="prize-controls">{controls(p)}</div>
                {countsSwitch(p, false)}
                {refusedHere(p)}
              </li>
            ))}
          </ul>
        )}
        <div className={`table-scroll prize-wide${prizes.length === 0 ? " is-empty" : ""}`}>
          <table className="table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Detail</th>
                <th style={{ textAlign: "right", width: 120 }}>Amount</th>
                {settleHere && <th style={{ width: 200 }}>Winner</th>}
                {on && offerHere && <th style={{ width: 90 }} title={COUNTS_LABEL}>Counts</th>}
                {offerHere && <th style={{ width: 44 }} />}
              </tr>
            </thead>
            <tbody>
              {prizes.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    <td style={{ fontWeight: 500 }}>{p.category}</td>
                    <td className="text-muted">{p.detail || "—"}</td>
                    {controls(p, true)}
                  </tr>
                  {rowRefused?.prizeId === p.id && (
                    <tr>
                      <td colSpan={columns}>{refusedHere(p)}</td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {prizes.length === 0 && (
                <tr>
                  <td colSpan={columns} className="text-muted" style={{ fontSize: 13, padding: 16 }}>
                    {/* Names the control rather than pointing at a position.
                        "above" is a claim about layout that nothing checks and
                        a re-arrangement makes false — the defect this pass
                        found three times in one file on StagesClient. */}
                    {offerHere
                      ? <>No prizes yet — use &ldquo;Add a prize&rdquo; for flight winners, skins, closest-to-pin, long drive and any specials.</>
                      : <>No prizes have been offered yet. Add them on {offerHref ? <Link href={offerHref}>Prizes &amp; side games</Link> : "Prizes & side games"}.</>}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
