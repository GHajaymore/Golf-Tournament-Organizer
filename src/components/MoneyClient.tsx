"use client";
import { figureOr, readDecimal } from "@/lib/domain/decimal-text";
import { PERCENT_WHOLE, percentBox, percentOffWords, percentText, wasSplitByPercent } from "@/lib/domain/percent-split";
import {
  EXPENSE_CATEGORIES,
  expenseCategoryLabel,
  guessExpenseCategory,
  totalsByCategory,
} from "@/lib/domain/expense-categories";
import { golfTermsFor, type GolfTerm } from "@/lib/domain/golf-terms";
import { useMemo, useRef, useState, useTransition } from "react";
import { addExpense, updateExpense, removeExpense, recordSettlement, removeSettlement } from "@/app/actions/expenses";
import { requestContestEntry } from "@/app/actions/contests";
import { requestSideGameEntry } from "@/app/actions/side-games";
import { requestSkinsEntry } from "@/app/actions/skins";
import type { MoneyView, ExpenseRow } from "@/lib/services/expenses";
import { shareField, initialsOf } from "@/lib/share-field";
import { unitemisedGames } from "@/lib/domain/money-breakdown";
import { splitLabel } from "@/lib/domain/expense-split-label";
import { PAYEES_WAIT, potsWaitForResults, stillToSettle } from "@/lib/domain/money-layout";
import { LINE_WAITS, moreWaits, paidYouAndWaits, youPaidAndWaits } from "@/lib/domain/settle-waits";
import { PersonChip } from "@/components/PersonChip";
import { useMoney } from "@/components/CurrencyProvider";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { SeenLine } from "./SeenLine";
import { bringIntoView } from "@/lib/bring-into-view";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { MoreInfo } from "./MoreInfo";
import { useSecondTap } from "./useSecondTap";

/**
 * The outing's money, on a phone.
 *
 * It opens on ONE NUMBER — what you owe or are owed, net of everything,
 * including the side games. Most people open this to see that and nothing
 * else, so it is the biggest thing on the screen and it is above the fold.
 *
 * Everything below it exists to answer "why". The parts are shown next to the
 * total rather than hidden behind it: a figure that disagrees with what
 * somebody remembers of the bet is a figure they will not trust, and hiding
 * the skins money is the fastest way to make a correct number look wrong.
 *
 * The app records money and never moves it. No button here says "pay" — they
 * say "mark settled", because what actually happened was two people and some
 * cash.
 */

/**
 * The club's way of writing an amount, not this file's.
 *
 * Was a local `money()` hard-coding a dollar sign and dividing by a hundred.
 * There were several of these and a club outside the United States saw dollars
 * on every one, at a hundredth of the value in a currency with no minor unit.
 */

type Scope = "group" | "everyone" | "pick";
type SplitMode = "evenly" | "shares" | "exact" | "percent";
/** The parts of a line an edit sends, each only when it was touched (D19-UNTOUCHED-BOX, rule 1). */
type LinePart = "amount" | "payer" | "split" | "description" | "category" | "round";
/** A line's split as stored, to draw it in the form: who is on it, their weight, and an exact amount where one was given. */
type SplitSeedShare = { playerId: string; weight: number; exactCents: number | null };
type SplitSeedPayer = { playerId: string; amountCents: number };

/* What somebody typed is parsed by the CLUB'S currency — `useMoney().parse`,
   taken as `centsFrom` below so the call sites read the same. This was a local
   helper multiplying by a hundred, which is a hundredfold overcharge in a
   currency that has no minor unit. */

/** One shared empty list, so "no group" keeps the same identity between
 *  renders and a `useMemo` depending on it can actually memoize. */
const NO_IDS: string[] = [];

export function MoneyClient({
  view,
  terms = golfTermsFor("us"),
  more,
  moreParts = [],
  roundWaits,
}: {
  view: MoneyView;
  /** A round called final while a pot of it waits (`RoundMoneyRow.potWaits`): said here even with no payment to print. REQUIRED. */
  roundWaits: boolean;
  /** The club's golf words — cart or buggy (`golf-terms.ts`). */
  terms?: Record<GolfTerm, string>;
  /** The page's own itemised parts — the pots, starting a side bet — for More. */
  more?: React.ReactNode;
  /** What `more` holds, by name, for the extender's label. */
  moreParts?: string[];
}) {
  const { money, plain, parse: centsFrom, locale } = useMoney();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [refused, setRefused] = useState<{ id: string; words: string } | null>(null);
  /** "Saved." and a split another screen changed that this press did not send, kept (D19-UNTOUCHED-BOX, Q1). */
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  /** The expense being changed, or null when this is a new one. */
  const [editing, setEditing] = useState<string | null>(null);
  const [showAllTransfers, setShowAllTransfers] = useState(false);

  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("other");
  /** Whether somebody has set the category by hand, which stops the guessing. */
  const [categoryTouched, setCategoryTouched] = useState(false);
  // Defaults to you, which is the common case and what it always did.
  const [paidBy, setPaidBy] = useState<string>(view.playerId);
  const [amount, setAmount] = useState("");
  const [stageId, setStageId] = useState("");
  const [scope, setScope] = useState<Scope>("everyone");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(view.field.map((p) => p.id)));
  /** Shares per player, where anything unset is one. */
  const [weights, setWeights] = useState<Record<string, number>>({});
  /**
   * HOW the bill divides, which is a separate question from WHO is on it.
   *
   * Four ways, because a golf weekend generates all four and forcing one of
   * them into another is where the faked expenses came from:
   *  - evenly   the common case
   *  - shares   the room somebody had for one night (2:2:2:1)
   *  - exact    two rooms at rates that do not reduce to a ratio
   *  - percent  the corporate day where somebody covers 60%
   *
   * Percent is weights out of a hundred and is sent as weights; exact is the
   * only one the model needed a new column for.
   */
  const [splitMode, setSplitMode] = useState<SplitMode>("evenly");
  /** Typed amounts per player, as entered, for the exact and percent modes. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  /** Whether more than one person put money down for this one bill. */
  const [manyPayers, setManyPayers] = useState(false);
  const [paidAmounts, setPaidAmounts] = useState<Record<string, string>>({});

  const round = view.rounds.find((r) => r.stageId === stageId) ?? null;
  // `NO_IDS`, not a fresh `[]`. The fallback used to allocate a new array on
  // every render, so the memo below saw a different dependency each time and
  // never memoized anything — which is exactly what the standing lint warning
  // was reporting. A shared frozen empty array has a stable identity.
  const groupIds = round?.groupPlayerIds ?? NO_IDS;

  /** Who this line is split between, from the scope the payer chose. */
  const shareIds = useMemo(() => {
    if (scope === "group" && groupIds.length) return groupIds;
    if (scope === "pick") return [...picked];
    return view.field.map((p) => p.id);
  }, [scope, groupIds, picked, view.field]);

  /**
   * Who may appear as a PAYER, which is not the same list as who shares.
   *
   * Somebody can pay for a bill they are not on — one player fronting a
   * guest's green fee — so the payer list is the whole field, with the people
   * on this line first because that is who it usually is.
   */
  const shareIdsAndField = useMemo(() => {
    const onLine = new Set(shareIds);
    return [...shareIds, ...view.field.map((p) => p.id).filter((id) => !onLine.has(id))];
  }, [shareIds, view.field]);

  const cents = centsFrom(amount);
  const each = shareIds.length ? Math.floor(Math.abs(cents) / shareIds.length) : 0;

  /**
   * What each mode sends.
   *
   * `exact` sends amounts; `percent` converts to weights, because a percentage
   * IS a weight out of a hundred and the ledger should not carry two ways of
   * saying the same thing. Everything else sends weights.
   */
  /**
   * NOT memoized, deliberately.
   *
   * This was a `useMemo` that called `centsFrom` and did not depend on it, and
   * the bug that produced is the reason for the comment. `centsFrom` is
   * `useMoney().parse`, bound to the club's CURRENCY, so it takes a new
   * identity whenever that currency changes — and it changes under a MOUNTED
   * screen, because every money action here ends in `revalidatePath("/",
   * "layout")`, the layout re-reads the club's currency, and React delivers the
   * new context value without unmounting. The memo went on returning amounts
   * parsed in the currency the club had LEFT, while `cents` above — computed
   * inline — had already moved to the new one. A hundred-fold disagreement
   * between two numbers on the same form, and a split whose figures visibly add
   * up refusing to submit.
   *
   * Adding the parser to the dependency array fixes it, but leaves the trap
   * armed for the next person to edit this list. Nothing here needs a stable
   * identity — `shares` is summed a few lines down and sent on submit, never
   * passed to a memoized child — so the memo bought nothing and risked exactly
   * this. A map over the field is cheap; recomputing it every render makes the
   * stale parse UNREPRESENTABLE rather than merely currently-correct.
   */
  const shares = shareIds.map((playerId) => {
    if (splitMode === "exact") {
      return { playerId, weight: 1, amountCents: centsFrom(typed[playerId] ?? "") };
    }
    if (splitMode === "percent") {
      // In hundredths of a percent, as typed: "50.4" is 5040 and "12,5" is 1250, never rounded (`percentBox`). A box refused
      // in words weighs nothing, and Save stays off while it shows.
      const box = percentBox(typed[playerId] ?? "");
      return { playerId, weight: box.kind === "hundredths" ? box.value : 0 };
    }
    if (splitMode === "shares") return { playerId, weight: weights[playerId] ?? 1 };
    return { playerId, weight: 1 };
  });

  /** Not memoized, for the same reason as `shares` above. */
  const payers = manyPayers
    ? shareIdsAndField
        .map((playerId) => ({ playerId, amountCents: centsFrom(paidAmounts[playerId] ?? "") }))
        .filter((p) => p.amountCents !== 0)
    : [];
  /**
   * WHAT OF THE LINE WAS TOUCHED, PART BY PART (the review of 23 Dec, item 2, and its second read, A, B and C3; ruling rule 1, Q3:
   * typing is told by the input event, never by comparing). Save changes on a line sends each part only when its own control was
   * touched: a press of who paid sends no amount, and a press of the description alone sends none of the money, on the first press
   * or after a refusal, so a figure nobody typed never travels and is never put back over a newer one. The amount, who paid, the
   * description, the category and the round are each their own control; every other control of the form is the split, a person's
   * chip included (a button, so it is marked by its own press: it fires no change event). A round chosen re-scopes the split on the
   * screen, so it touches the split too.
   */
  const touched = useRef(new Set<LinePart>());
  const OWN_PART_CONTROLS = new Set(["exp-what", "exp-category", "exp-round", "exp-amount", "exp-payer"]);

  /**
   * The two sums a person can get wrong, checked here so the answer arrives
   * while they are still typing rather than after a round trip. The server
   * checks them again — it is a public endpoint and this is money — but a
   * split that does not add up should never be submittable in the first place.
   */
  const splitTotal = splitMode === "exact" ? shares.reduce((s, r) => s + (r.amountCents ?? 0), 0) : cents;
  const percentTotal = splitMode === "percent" ? shares.reduce((s, r) => s + r.weight, 0) : PERCENT_WHOLE;
  /** What a box says is wrong with it (a third decimal place, below 0), each said once. */
  const percentRefusals =
    splitMode === "percent"
      ? [...new Set(shareIds.flatMap((id): string[] => { const box = percentBox(typed[id] ?? ""); return box.kind === "refused" ? [box.says] : []; }))]
      : [];
  const paidTotal = payers.reduce((s, p) => s + p.amountCents, 0);

  const splitOff = splitMode === "exact" && cents !== 0 ? cents - splitTotal : 0;
  const percentOff = splitMode === "percent" ? PERCENT_WHOLE - percentTotal : 0;
  const paidOff = manyPayers && cents !== 0 ? cents - paidTotal : 0;

  const valid =
    description.trim().length > 0 &&
    Number.isFinite(cents) &&
    cents !== 0 &&
    shareIds.length > 0 &&
    splitOff === 0 &&
    percentOff === 0 &&
    percentRefusals.length === 0 &&
    paidOff === 0;

  /**
   * How it divides is asked of two people or more. By amounts or by percent it is still drawn when one is left: their box has to
   * come to the whole bill before Save, and with the boxes gone nothing on the screen said why Save was off.
   */
  const asksHowItDivides = shareIds.length > 1 || (shareIds.length === 1 && (splitMode === "exact" || splitMode === "percent"));

  /**
   * Put the form back to empty.
   *
   * Every field, not just the two that were being cleared. Leaving the split
   * mode, the picked players and the typed amounts behind meant the NEXT
   * expense silently inherited the last one's arrangement — the bar split two
   * ways becoming the default for the green fees.
   */
  const reset = () => {
    setEditing(null);
    setDescription("");
    setAmount("");
    setCategory("other");
    setCategoryTouched(false);
    setPaidBy(view.playerId);
    setStageId("");
    setScope("everyone");
    setPicked(new Set(view.field.map((p) => p.id)));
    setWeights({});
    setSplitMode("evenly");
    setTyped({});
    setManyPayers(false);
    setPaidAmounts({});
    setAdding(false);
  };

  /**
   * Reopen an existing line in the form that created it.
   *
   * One form for both, rather than a second one for editing: two forms over
   * the same six-part arrangement — payers, participants, weights, exact
   * amounts, category, round — is two places for the rules to drift, and the
   * one that drifts is always the one used less.
   *
   * The saved shape decides the mode, so a line entered as exact amounts
   * reopens as exact amounts rather than being silently re-split evenly.
   */
  /**
   * WHAT THE LINE SHOWED WHEN IT WAS OPENED (D19-UNTOUCHED-BOX): the amount, who paid and the split are one fact, sent with what was
   * seen of it, so a figure another phone saved meanwhile is never put back unseen: the press is refused naming it, and the figure
   * named is what has been seen when it is pressed again.
   */
  const drawnSplit = useRef<Record<string, unknown> | null>(null);
  /**
   * The split into the form, from a line as stored: who is on it, how it divides, and who paid what. One place, for a line opened
   * and for the split the club hands back after a refusal (`theClubsFiguresInUntouchedParts`), so the two cannot draw it differently.
   */
  const seedSplit = (lines: readonly SplitSeedShare[], paid: readonly SplitSeedPayer[]) => {
    setScope("pick");
    setPicked(new Set(lines.map((s) => s.playerId)));

    const exact = lines.some((s) => s.exactCents !== null);
    if (exact) {
      setSplitMode("exact");
      setTyped(
        Object.fromEntries(lines.map((s) => [s.playerId, plain(s.exactCents ?? 0)])),
      );
      setWeights({});
    } else if (wasSplitByPercent(lines.map((s) => s.weight))) {
      // Saved by percent, so it opens by percent. Opened as shares, somebody added was 1 share beside 5,000 and all but free.
      setSplitMode("percent");
      setTyped(Object.fromEntries(lines.map((s) => [s.playerId, percentText(s.weight, locale)])));
      setWeights({});
    } else {
      // Weights of all 1 are an even split; anything else was deliberate.
      const uneven = lines.some((s) => s.weight !== 1);
      setSplitMode(uneven ? "shares" : "evenly");
      setWeights(Object.fromEntries(lines.map((s) => [s.playerId, s.weight])));
      setTyped({});
    }

    setManyPayers(paid.length > 0);
    setPaidAmounts(
      Object.fromEntries(paid.map((p) => [p.playerId, plain(p.amountCents)])),
    );
  };
  const startEdit = (e: MoneyView["expenses"][number]) => {
    setNotice("");
    touched.current.clear();
    drawnSplit.current = {
      amountCents: e.amountCents,
      paidBy: e.paidBy,
      shares: e.shares.map((s) => ({ playerId: s.playerId, weight: s.weight, amountCents: s.exactCents })),
      payers: e.payers.map((p) => ({ playerId: p.playerId, amountCents: p.amountCents })),
    };
    setError("");
    setEditing(e.id);
    setDescription(e.description);
    setAmount(plain(e.amountCents));
    setCategory(e.category || "other");
    setPaidBy(e.paidBy);
    setStageId(view.rounds.some((r) => r.stageId === e.stageId) ? e.stageId : "");
    seedSplit(e.shares, e.payers);
    setAdding(true);
  };
  /**
   * AFTER A LOOK-AGAIN REFUSAL, A PART NOBODY TOUCHED SHOWS WHAT THE CLUB HOLDS (the second read of 23 Dec, B; Golf, "Two more", 1:
   * the screen redraws with the typing kept): the amount, who paid and the split each take the club's figure from the answer
   * (`changed`) unless the person touched that part, so the next press neither sends the old figure nor shows it.
   */
  const theClubsFiguresInUntouchedParts = (changed: Record<string, unknown>) => {
    if (!touched.current.has("amount") && typeof changed.amountCents === "number") setAmount(plain(changed.amountCents));
    if (!touched.current.has("payer") && typeof changed.paidBy === "string") setPaidBy(changed.paidBy);
    if (!touched.current.has("split") && Array.isArray(changed.shares)) {
      const held = changed.shares as { playerId: string; weight: number; amountCents: number | null }[];
      const paid = Array.isArray(changed.payers) ? (changed.payers as SplitSeedPayer[]) : [];
      seedSplit(held.map((s) => ({ playerId: s.playerId, weight: s.weight, exactCents: s.amountCents ?? null })), paid);
    }
  };

  const submit = () => {
    setError("");
    setNotice("");
    // A new line sends every part; an edit, each part only when its own control was touched (rule 1).
    const sends = (part: LinePart) => !editing || touched.current.has(part);
    const moneySent = sends("amount") || sends("payer") || sends("split");
    startTransition(async () => {
      const input = {
        description,
        amountCents: cents,
        paidBy,
        stageId,
        category,
        shares,
        // Omitted, not empty: the action reads an absent list as "the named
        // payer covered it" and an empty one as "nobody paid", which is an
        // error. Sending [] for the ordinary one-payer case would refuse
        // every expense on the screen.
        ...(payers.length > 0 ? { payers } : {}),
      };
      // An edit: each part only when it was touched; what was seen of the money always, so a newer figure is kept and said. Who paid
      // what goes with any of the money: the club reads an amount or a payer sent without it as "the named payer covered it".
      const edited = {
        ...(sends("description") ? { description } : {}),
        ...(sends("round") ? { stageId } : {}),
        ...(sends("category") ? { category } : {}),
        ...(sends("amount") ? { amountCents: cents } : {}),
        ...(sends("payer") ? { paidBy } : {}),
        ...(sends("split") ? { shares } : {}),
        ...(moneySent && payers.length > 0 ? { payers } : {}),
      };
      const res = editing ? await updateExpense(editing, { ...edited, ...(drawnSplit.current ? { saw: drawnSplit.current } : {}) }) : await addExpense(input);
      if (!res.ok) {
        if (res.changed) drawnSplit.current = res.changed;
        if (res.changed) theClubsFiguresInUntouchedParts(res.changed);
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      reset();
      if (res.said) setNotice(res.said);
    });
  };

  // A game still open can move any figure in a list of payments, so the list never reads as the last word.
  const aList = view.transfers.length + view.settlements.length > 0;
  // Net skins with no stroke index are named, with their round: no card returned ends that wait, so "not final yet" says too little.
  const netSkinsWait = aList || roundWaits ? view.netSkinsWait : [];
  const stillOpen = [...netSkinsWait, stillToSettle(view.waitingContests, view.gamesWait && (aList || roundWaits) && netSkinsWait.length === 0)].filter(Boolean).join(" ");
  const potsHeld = potsWaitForResults(view.heldPots ?? 0);
  const owed = view.netCents > 0;

  /**
   * How many people are not square.
   *
   * The floor on handovers WITHOUT simplification: everybody who owes
   * something makes at least one payment. Comparing it to the simplified
   * count is what turns “trust us” into a number somebody can check.
   */
  const owing = view.standing.filter((s) => s.netCents < 0).length;

  // The part of the pot money no line on this screen accounts for.
  //
  // Only CONTESTS carry a per-player figure (`yourCents`). The score pots are
  // listed but say nothing about what they did for you, and the skins pot is
  // not in the player app at all — yet all three are inside `gamesCents`.
  // Subtracted from the total rather than fetched again, so it cannot disagree
  // with the figure it explains.
  const unaccounted = unitemisedGames(
    view.gamesCents,
    view.contests.map((c) => c.yourCents),
  );

  /**
   * Yours first, and the rest behind a button.
   *
   * A big opt-out pot settles into one transfer per entrant — thirty-odd of
   * them, most for the same few pounds to the same person. All of it is
   * correct and none of it is yours, so the handful a player has to actually
   * do was buried under a screenful of other people squaring up with each
   * other. Ordering by relevance rather than truncating: the whole list is
   * still reachable, because somebody has to be able to check it.
   */
  const mine = view.transfers.filter(
    (t) => t.fromPlayerId === view.playerId || t.toPlayerId === view.playerId,
  );
  const theirs = view.transfers.filter(
    (t) => t.fromPlayerId !== view.playerId && t.toPlayerId !== view.playerId,
  );
  const shownTransfers = showAllTransfers ? [...mine, ...theirs] : mine;
  const moved = useSecondTap(shownTransfers.map((t) => `${t.fromPlayerId}-${t.toPlayerId}`));

  /**
   * WHAT OF HIS FIGURE IS ASKED NOW (M12; `domain/settle-waits.ts`). A payment he and another have already recorded would
   * turn round while a game they are both in is not final: that part is not asked for, and is said in its place.
   */
  const myWaits = mine.filter((t) => (t.waitsCents ?? 0) > 0);
  const waitingCents = myWaits.reduce((sum, t) => sum + (t.waitsCents ?? 0), 0);
  const askedCents = Math.max(0, Math.abs(view.netCents) - waitingCents);
  const allWaits = waitingCents > 0 && askedCents === 0;

  /**
   * The extender names what is in it, in the order it holds them — so a
   * player can tell from the line whether it is worth opening. The note on how
   * money works is always inside, which is what the bare label points at.
   */
  const named = [
    view.contests.length > 0 || view.sideGames.length > 0 || unaccounted !== 0 ? "Side games" : "",
    view.expenses.length > 0 ? `Expenses (${view.expenses.length})` : "",
    view.settlements.length > 0 ? "Already settled" : "",
    ...moreParts,
  ].filter(Boolean);
  const moreLabel = named.length ? `More: ${named.join(" · ")}` : "More: About money";

  return (
    <div>
      {/* The one number. */}
      <section className="card elev-sm" style={{ alignItems: "center", textAlign: "center", padding: "14px 16px" }}>
        {allWaits ? (
          myWaits.map((t) => (
            <p key={`${t.fromPlayerId}-${t.toPlayerId}`} data-money-waits style={{ fontSize: 15, lineHeight: 1.5, margin: 0, overflowWrap: "anywhere" }}>
              {t.fromPlayerId === view.playerId ? paidYouAndWaits(t.toName, money(t.waitsCents ?? 0)) : youPaidAndWaits(t.fromName, money(t.waitsCents ?? 0))}
            </p>
          ))
        ) : (
          <>
            <div style={{ fontSize: 13, color: "var(--color-neutral-400)", fontWeight: 600 }}>
              {view.netCents === 0 ? (stillOpen && roundWaits ? "You're square so far" : "You're square") : owed ? "You're owed" : "You owe"}
            </div>
            <div
              style={{
                fontFamily: "var(--font-heading)",
                fontSize: 44,
                lineHeight: 1.1,
                fontVariantNumeric: "tabular-nums",
                color: view.netCents === 0 ? "var(--color-text)" : owed ? "var(--color-accent-2-200)" : "var(--color-text)",
              }}
            >
              {money(askedCents)}
            </div>
            {waitingCents > 0 && (
              <p data-money-waits style={{ fontSize: 14, lineHeight: 1.5, margin: "4px 0 0", overflowWrap: "anywhere" }}>
                {moreWaits(money(waitingCents))}
              </p>
            )}
          </>
        )}
        {/* The parts, always — never make the total take it on faith. */}
        {/* ONE NAME FOR ONE PILE OF MONEY. Three names once lived here — this
            figure, the section below it and "Pots on the scores" — so a player
            looking for what made up the figure found no section by that name.
            It is "Side games" everywhere since 2026-10-21 (it was "Side bets":
            ad platforms read the words on a screen as gambling, and a side
            game can be played for a pint). The organizer's card says the same. */}
        <div style={{ display: "flex", gap: 14, marginTop: 6, fontSize: 13, color: "var(--color-neutral-400)" }}>
          <span>Expenses {money(view.expensesCents)}</span>
          {view.gamesCents !== 0 && <span>Side games {money(view.gamesCents)}</span>}
          {view.paidInCents !== 0 && <span>Stakes paid in {money(view.paidInCents)}</span>}
          {view.settledCents !== 0 && <span>Settled {money(view.settledCents)}</span>}
        </div>
      </section>

      {/* A contest still to be decided can move any figure here, the number above included. */}
      {stillOpen && (
        <p className="text-muted" data-still-to-settle style={{ fontSize: 14, margin: "12px 0 0", lineHeight: 1.5 }}>
          {stillOpen}
        </p>
      )}

      {/* The pots the standings settle wait for them, and the settle-up says so rather than reading as the last word. */}
      {(potsHeld || view.payeesHeld) && (
        <p className="text-muted" data-pots-wait style={{ fontSize: 14, margin: "12px 0 0", lineHeight: 1.5 }}>
          {[potsHeld, view.payeesHeld ? PAYEES_WAIT : ""].filter(Boolean).join(" ")}
        </p>
      )}

      {/* Who hands what to whom. A plain list, and the copy never implies the
          app moved anything. */}
      {view.transfers.length > 0 && (
        <section className="card elev-sm" style={{ marginTop: 12 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Settle up</span>
          {/* SHOW THE SAVING, do not just claim it.
              Every splitting app simplifies debts and every one of them asks
              you to take it on faith, which is why people re-add it by hand to
              check. The count everybody WOULD have made is knowable — it is how
              many people are not square — so it is stated beside the count
              they now have. A reduction you can see is a reduction nobody
              re-does on paper.

              And ONLY when there is one (2026-10-06): with no saving to show,
              "The fewest handovers that make everyone square" was two lines of
              claim on the one screen Money now has to fit. */}
          {owing > view.transfers.length && (
            <p className="text-muted" style={{ fontSize: 14, margin: "4px 0 10px", lineHeight: 1.5 }}>
              <b>
                {view.transfers.length} handover{view.transfers.length === 1 ? "" : "s"}
              </b>{" "}
              instead of {owing}.
            </p>
          )}
          {/* No "Your position" line here. It restated the Expenses / Side
              bets / Settled parts printed under the one number above, in the
              same figures, one card apart. */}
          {shownTransfers.map((t) => (
            <div
              key={`${t.fromPlayerId}-${t.toPlayerId}-${t.cents}`}
              {...moved}
              style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, paddingTop: 8, borderTop: "1px solid var(--color-divider)" }}
            >
              <span style={{ flex: 1, fontSize: 13.5, minWidth: 0 }}>
                {/* "You", by id: a player reading their own handover read
                    their own name as if it were somebody else's (2026-10-06). */}
                {t.fromPlayerId === view.playerId ? "You" : t.fromName} <Icon name="arrow-right" aria-label="pays" />{" "}
                {t.toPlayerId === view.playerId ? "You" : t.toName}
              </span>
              <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{money(t.cents - (t.waitsCents ?? 0) || t.cents)}</span>
              {/* A line that waits has no press: the door refuses it too (`recordSettlement`). What is asked today keeps its own. */}
              {t.cents - (t.waitsCents ?? 0) > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary touch-target"
                  style={{ fontSize: 13 }}
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const res = await recordSettlement(t.fromPlayerId, t.toPlayerId, t.cents - (t.waitsCents ?? 0));
                      if (!res.ok) setError(res.error ?? "Couldn't record that.");
                    })
                  }
                >
                  Mark settled
                </button>
              )}
              {(t.waitsCents ?? 0) > 0 && (
                <span data-line-waits style={{ flexBasis: "100%", fontSize: 13, lineHeight: 1.5, overflowWrap: "anywhere" }}>
                  {t.cents - (t.waitsCents ?? 0) > 0 ? moreWaits(money(t.waitsCents ?? 0)) : LINE_WAITS}
                </span>
              )}
            </div>
          ))}
          {theirs.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowAllTransfers((v) => !v)}
              style={{ marginTop: 10, width: "100%", justifyContent: "center", fontSize: 13 }}
            >
              {showAllTransfers
                ? "Just mine"
                : `Show everyone else’s ${theirs.length} handover${theirs.length === 1 ? "" : "s"}`}
            </button>
          )}
          {mine.length === 0 && !showAllTransfers && (
            <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
              Nothing for you to hand over or collect.
            </p>
          )}
        </section>
      )}


      {/* Add — the common case is an amount and a label. */}
      {!view.canAddExpense ? (
        /**
         * THE ORGANIZERS KEEP THIS BOOK, so say so rather than showing nothing.
         *
         * A button that has silently vanished reads as a bug, and the person
         * reading this is holding a receipt for the minibus. Naming who to
         * hand it to is the whole difference between a closed door and a
         * locked one — the same idiom as the draw button, which explains and
         * links rather than greying out.
         *
         * `addExpense` refuses the same case with the same sentence. This only
         * decides whether a control is offered.
         */
        // A short line, the whole sentence behind the ⓘ (2026-10-06): it was
        // twenty words at 13px, on the screen kept to the one number.
        <MoreInfo short={`The ${terms.organizers} add the shared costs.`} style={{ marginTop: 12 }}>
          The {terms.organizers} add the shared costs for this one — send them what you paid for and it
          will appear here.
        </MoreInfo>
      ) : !adding ? (
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: "100%", minHeight: 52, marginTop: 12 }}
          onClick={() => { reset(); setAdding(true); }}
          disabled={!view.playerId && !view.runsIt}
        >
          <Icon name="plus" /> Add an expense
        </button>
      ) : (
        <section
          className="card elev-sm"
          style={{ marginTop: 12, gap: 10 }}
          onChangeCapture={(ev) => {
            // Every control but those that mark their own part is the split.
            if (!OWN_PART_CONTROLS.has((ev.target as HTMLElement).id)) touched.current.add("split");
          }}
        >
          <div className="field">
            <label htmlFor="exp-what">What was it for?</label>
            <input
              id="exp-what"
              className="input"
              value={description}
              /* Names the whole weekend, not just the round. The old
                 placeholder suggested only on-course costs, so the ledger
                 read as a green-fee splitter — while the lodging, the fuel
                 and the meals, which are the LARGER half of a golf trip, went
                 into somebody else's app and a second settle-up. */
              placeholder={`Lodging, travel, fuel, ${terms.carts}, food, green fees…`}
              onChange={(e) => {
                touched.current.add("description");
                setDescription(e.target.value);
                // The category follows what they typed until they set it
                // themselves. Editing an existing line never re-guesses: that
                // row was filed by somebody, and a form that overrules them
                // while they fix a typo is worse than one that asks twice.
                if (!categoryTouched && !editing) {
                  const guess = guessExpenseCategory(e.target.value);
                  if (guess) setCategory(guess);
                }
              }}
              style={{ minHeight: 46 }}
            />
          </div>
          {/* The column existed with no picker, so every line was filed under
              nothing and the ledger could not answer "what did the lodging
              come to" — the first question a group asks when deciding whether
              to go again. */}
          {/* WHO PAID, which this could not say.
              It was hard-coded to whoever was signed in, so the ledger could
              only hold what YOU paid. One person doing the admin — which is
              how a society trip actually runs — could not enter the dinner
              somebody else put on their card, and a player who does not use
              the app could not be owed anything at all. The action already
              accepted any payer in the field and checked it; only the screen
              insisted. */}
          <div className="field">
            <label htmlFor="exp-payer">Who paid</label>
            <select
              id="exp-payer"
              className="input"
              value={paidBy}
              onChange={(e) => {
                touched.current.add("payer");
                setPaidBy(e.target.value);
              }}
              style={{ minHeight: 46 }}
            >
              {paidBy === "" && <option value="">Choose who paid</option>}
              {view.field.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === view.playerId ? `${p.name} (you)` : p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            {/* FILLED IN FROM WHAT THEY TYPED (2026-09-19). This asked the
                same question as "What was it for?" one field above — a line
                read "Buggies · Cart fees" — and nothing on the screen used the
                answer. `guessExpenseCategory` reads the description; the label
                says so, and it stays editable because a guess that cannot be
                corrected is worse than no guess. */}
            <label htmlFor="exp-category">
              Category{" "}
              <span className="text-muted" style={{ fontWeight: 400 }}>
                · filled in from what you typed
              </span>
            </label>
            <select
              id="exp-category"
              className="input"
              value={category}
              onChange={(e) => {
                // Typed over, so stop guessing for this line.
                touched.current.add("category");
                setCategoryTouched(true);
                setCategory(e.target.value);
              }}
              style={{ minHeight: 46 }}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {expenseCategoryLabel(c.key, terms)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="exp-amount">Amount</label>
            <input
              id="exp-amount"
              className="input"
              inputMode="decimal"
              value={amount}
              placeholder="0.00"
              onChange={(e) => {
                touched.current.add("amount");
                setAmount(e.target.value);
              }}
              style={{ minHeight: 46, fontSize: 18, fontVariantNumeric: "tabular-nums" }}
            />
            <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
              A refund goes in as a negative — “-30” for a {terms.cart} fee that came back.
            </p>
          </div>

          {view.rounds.length > 0 && (
            <div className="field">
              <label htmlFor="exp-round">Round</label>
              <select
                id="exp-round"
                className="input"
                value={stageId}
                onChange={(e) => {
                  // The round, and the split it re-scopes on the screen.
                  touched.current.add("round").add("split");
                  setStageId(e.target.value);
                  // Tagging a line to a round makes "my group" the sensible
                  // default: a cart fee belongs to the four who rode in it.
                  const r = view.rounds.find((x) => x.stageId === e.target.value);
                  setScope(r && r.groupPlayerIds.length > 1 ? "group" : "everyone");
                }}
                style={{ minHeight: 46 }}
              >
                {/* Every round, in words every country uses: "outing" is a US
                    group's word and a British society reads it as somebody
                    else's golf (2026-10-24). */}
                <option value="">Every round</option>
                {view.rounds.map((r) => (
                  <option key={r.stageId} value={r.stageId}>{r.label}</option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <span className="field-caption" id="exp-scope-caption">Split between</span>
            <div className="seg" role="group" aria-labelledby="exp-scope-caption">
              {groupIds.length > 1 && (
                <label className="seg-opt">
                  <input type="radio" name="scope" checked={scope === "group"} onChange={() => setScope("group")} />
                  My group ({groupIds.length})
                </label>
              )}
              <label className="seg-opt">
                <input type="radio" name="scope" checked={scope === "everyone"} onChange={() => setScope("everyone")} />
                Everyone ({view.field.length})
              </label>
              <label className="seg-opt">
                <input type="radio" name="scope" checked={scope === "pick"} onChange={() => setScope("pick")} />
                Pick
              </label>
            </div>
          </div>

          {scope === "pick" && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {view.field.map((p) => {
                const on = picked.has(p.id);
                return (
                  <PersonChip
                    key={p.id}
                    name={p.name}
                    on={on}
                    onClick={() => {
                      // A chip is a button: its press fires no change event, so it marks the split itself (the second read, A).
                      touched.current.add("split");
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      });
                    }}
                  />
                );
              })}
            </div>
          )}

          {/* HOW IT DIVIDES — a separate question from who is on it.
              The model always held unequal shares and the screen only ever
              sent 1s, so a single room against three twins, or two rooms at
              different rates, had to be faked as separate expenses. All four
              ways are now offered, because a weekend generates all four. */}
          {asksHowItDivides && (
            <div className="field">
              <span className="field-caption" id="exp-split-caption">Split</span>
              <div className="seg" role="group" aria-labelledby="exp-split-caption">
                {([
                  ["evenly", "Evenly"],
                  ["shares", "By shares"],
                  ["exact", "Exact amounts"],
                  ["percent", "By percent"],
                ] as Array<[SplitMode, string]>).map(([key, label]) => (
                  <label className="seg-opt" key={key}>
                    <input
                      type="radio"
                      name="splitMode"
                      checked={splitMode === key}
                      onChange={() => setSplitMode(key)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          )}

          {asksHowItDivides && splitMode !== "evenly" && (
            <div style={{ display: "grid", gap: 6 }}>
              {shareIds.map((id) => {
                const p = view.field.find((f) => f.id === id);
                if (!p) return null;
                return (
                  <label key={id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{p.name}</span>
                    {splitMode === "shares" ? (
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={99}
                        aria-label={`Shares for ${p.name}`}
                        value={weights[id] ?? 1}
                        onChange={(e) =>
                          setWeights((prev) => ({ ...prev, [id]: Math.max(0, figureOr(readDecimal(e.target.value), 0)) }))
                        }
                        style={{ width: 68, textAlign: "right", fontVariantNumeric: "tabular-nums" }}
                      />
                    ) : (
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={
                          splitMode === "exact" ? `Amount for ${p.name}` : `Percent for ${p.name}`
                        }
                        placeholder={splitMode === "exact" ? "0.00" : "0"}
                        value={typed[id] ?? ""}
                        onChange={(e) => setTyped((prev) => ({ ...prev, [id]: e.target.value }))}
                        style={{ width: 92, textAlign: "right", fontVariantNumeric: "tabular-nums" }}
                      />
                    )}
                  </label>
                );
              })}

              {/* What is still missing, said as a number rather than as
                  "invalid". Somebody typing four amounts wants to know how
                  much is left, not that they are wrong. */}
              {splitMode === "exact" && splitOff !== 0 && cents !== 0 && (
                <span style={{ fontSize: 13, color: "var(--color-danger)" }}>
                  {splitOff > 0 ? `${money(splitOff)} still to allocate` : `${money(-splitOff)} over the total`}
                </span>
              )}
              {/* A box refused in words is said in place of the total, which it would only make look wrong. */}
              {splitMode === "percent" && percentRefusals.map((says) => (
                <span key={says} style={{ fontSize: 13, color: "var(--color-danger)" }}>
                  {says}
                </span>
              ))}
              {splitMode === "percent" && percentRefusals.length === 0 && percentOff !== 0 && (
                <span style={{ fontSize: 13, color: "var(--color-danger)" }}>
                  {percentOffWords(percentOff, locale)}
                </span>
              )}
              {splitMode === "shares" && (
                <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
                  Shares, not amounts — two means twice as much as one. A zero leaves somebody on the
                  line without charging them, which is how a guest gets included in the round and not
                  in the bill.
                </span>
              )}
            </div>
          )}

          {/* MORE THAN ONE CARD. A bill is not always one person's, and
              splitting it into two expenses to record that would say the group
              ate two dinners. */}
          <div className="field">
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={manyPayers}
                onChange={(e) => setManyPayers(e.target.checked)}
              />
              More than one person paid
            </label>
          </div>

          {manyPayers && (
            <div style={{ display: "grid", gap: 6 }}>
              {shareIdsAndField.map((id) => {
                const p = view.field.find((f) => f.id === id);
                if (!p) return null;
                return (
                  <label key={id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{p.name}</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      aria-label={`Amount paid by ${p.name}`}
                      placeholder="0.00"
                      value={paidAmounts[id] ?? ""}
                      onChange={(e) => setPaidAmounts((prev) => ({ ...prev, [id]: e.target.value }))}
                      style={{ width: 92, textAlign: "right", fontVariantNumeric: "tabular-nums" }}
                    />
                  </label>
                );
              })}
              {paidOff !== 0 && cents !== 0 && (
                <span style={{ fontSize: 13, color: "var(--color-danger)" }}>
                  {paidOff > 0
                    ? `${money(paidOff)} of this bill is unaccounted for`
                    : `${money(-paidOff)} more than the bill`}
                </span>
              )}
              <span className="text-muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
                Leave somebody blank if they put nothing in. Anyone can pay for a bill they are not
                sharing — fronting a guest&rsquo;s green fee is exactly that.
              </span>
            </div>
          )}

          {/* Never render a split that does not add up. */}
          {valid && shareIds.length > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              {money(Math.abs(cents))} between {shareIds.length} — about {money(each)} each
              {Math.abs(cents) % shareIds.length !== 0 && ", odd cents to the first names"}.
            </p>
          )}

          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-secondary" style={{ flex: 1, minHeight: 46 }} onClick={reset}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 2, minHeight: 46 }}
              disabled={pending || !valid || shareIds.length === 0 || paidBy === ""}
              onClick={submit}
            >
              {editing ? "Save changes" : "Save expense"}
            </button>
          </div>
          {/* A figure changed on another screen is information, never red (D19-UNTOUCHED-BOX, rule 6). */}
          {error && saysChangedElsewhere(error) ? (
            <SeenLine words={error} />
          ) : error ? (
            <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> {error}
            </p>
          ) : null}
        </section>
      )}
      {!adding && <SeenLine words={notice || null} />}



      {/* MORE — the itemised money, behind one extender that names what is
          in it (Ajay, 2026-10-06: Money "can be same way" as Today). The
          screen leads with the one number and the handovers that are yours;
          what made them up is a tap away, never gone. */}
      <details style={{ marginTop: 4 }}>
        <summary
          className="touch-target"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 15, fontWeight: 600, color: "var(--color-accent-200)", listStyle: "none" }}
        >
          <Icon name="caret-down" aria-hidden />
          {moreLabel}
        </summary>
      {/* Part of what makes up the "Side games" figure in the summary. A total a
          player cannot expand is a number they have to take on trust, and this
          is the screen that can least afford one.

          "Decided on the day", not "Side games" — that is now the name of the
          WHOLE, so it cannot also be the name of one of its two halves. This is
          the half a person judges: closest to the pin, long drive, whatever the
          first tee invented. The other half is worked out from the cards. Same
          distinction the organizer's screen draws with "You name the winner"
          and "Settled by the scores", in words that fit somebody who is not
          naming anybody. */}
      {view.contests.length > 0 && (
        <section className="card elev-sm" style={{ marginTop: 12 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Decided on the day</span>
          {view.contests.map((c) => (
            <div
              key={c.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                paddingTop: 8,
                borderTop: "1px solid var(--color-divider)",
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 14, fontWeight: 550 }}>
                  {c.name}
                  {c.hole > 0 && <span className="text-muted" style={{ fontWeight: 400 }}> · hole {c.hole}</span>}
                </span>
                <span className="text-muted" style={{ fontSize: 13 }}>
                  {money(c.potCents)} pot · {c.entrants} in ·{" "}
                  {/* An open pot pays and charges nobody, and saying so is better
                      than showing everyone down their stake for a contest that
                      has not been won. A name before it is over is only who is
                      leading (`contestState`), so no amount shows beside it. */}
                  {/* Where the organizer keeps the standings, only his own win is his to read here. */}
                  {c.winnersHeld && (c.state === "won" || c.state === "leading")
                    ? c.state === "won" && c.winners.length > 0
                      ? "you won it"
                      : "announced with the results"
                    : c.state === "won"
                    ? `won by ${c.winners.join(" & ")}`
                    : c.state === "leading"
                      ? `Leading: ${c.winners.join(" & ")}`
                      : c.state === "nobody-won"
                        ? "nobody won it, so every stake goes back"
                        : c.state === "confirm-again"
                          ? "waiting for its winner to be confirmed again"
                          : "still open"}
                </span>
                {refused?.id === c.id && <span role="alert" ref={bringIntoView} style={{ display: "block", fontSize: 13 }}>{refused.words}</span>}
              </span>
              {c.yourCents !== 0 && (
                <span
                  style={{
                    fontVariantNumeric: "tabular-nums",
                    fontWeight: 600,
                    color: c.yourCents > 0 ? "var(--color-accent-2-200)" : "var(--color-text)",
                  }}
                >
                  {money(c.yourCents)}
                </span>
              )}

              {/* Put your own name down, before the round.
                  It says "asked to join" rather than "in" until the organizer
                  has the cash, because until then it costs nothing and counts
                  for nothing — and telling a player otherwise would be the app
                  inventing a debt. */}
              {view.playerId && c.state === "open" && (
                <button
                  type="button"
                  className="touch-target"
                  disabled={pending || c.youConfirmed}
                  onClick={() =>
                    startTransition(async () => {
                      const res = await requestContestEntry(c.id, !c.youIn);
                      setRefused(res.ok ? null : { id: c.id, words: res.error ?? "Couldn't do that." });
                    })
                  }
                  style={{
                    // No inline min-height — it silently beats the 44px
                    // `.touch-target` coarse-pointer rule; a member enters the
                    // pot from the tee, so the tap target must clear the floor.
                    padding: "0 12px",
                    borderRadius: 999,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: c.youConfirmed ? "default" : "pointer",
                    color: "var(--color-text)",
                    background: c.youIn
                      ? "color-mix(in srgb, var(--color-accent) 16%, transparent)"
                      : "var(--color-surface)",
                    border: `1px solid ${c.youIn ? "var(--color-accent)" : "var(--color-divider)"}`,
                  }}
                >
                  {c.youConfirmed ? "You're in" : c.youIn ? "Asked to join" : "I'm in"}
                </button>
              )}
            </div>
          ))}
        </section>
      )}

      {/* The pots the cards settle. Listed so a player can put their own name
          down for the birdie pot without finding the organizer first — and so
          the "side games" figure above can be broken open. */}
      {view.sideGames.length > 0 && (
        <section className="card elev-sm" style={{ marginTop: 12 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Pots on the scores</span>
          <MoreInfo short="Put your name down, then pay the organizer." style={{ margin: "4px 0 8px" }}>
            Worked out from the cards — no result to enter. Put your name down here and pay the
            organizer; nothing counts until they have it.
          </MoreInfo>
          {view.sideGames.map((g) => (
            <div
              key={g.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                paddingTop: 8,
                borderTop: "1px solid var(--color-divider)",
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 14, fontWeight: 550 }}>{g.label}</span>
                <span className="text-muted" style={{ fontSize: 13 }}>
                  {money(g.buyInCents)} each · {money(g.potCents)} pot · {g.entrants} in
                </span>
                {g.note && <span style={{ display: "block", fontSize: 13 }}>{g.note}</span>}
                {refused?.id === g.id && <span role="alert" ref={bringIntoView} style={{ display: "block", fontSize: 13 }}>{refused.words}</span>}
              </span>
              {view.playerId && (
                <button
                  type="button"
                  className="touch-target"
                  disabled={pending || g.youConfirmed}
                  onClick={() =>
                    startTransition(async () => {
                      /**
                       * Two stores, one button.
                       *
                       * A skins pot is named by (round, gross-or-net, which
                       * holes, whose) rather than by an id, so it takes a
                       * different call — but to the player it is the same
                       * question, so it is the same control.
                       */
                      const res = g.skins
                        ? await requestSkinsEntry(
                            g.skins.stageId,
                            g.skins.net,
                            g.skins.scope,
                            g.skins.groupKey,
                            !g.youIn,
                          )
                        : await requestSideGameEntry(g.id, !g.youIn);
                      setRefused(res.ok ? null : { id: g.id, words: res.error ?? "Couldn't do that." });
                    })
                  }
                  style={{
                    // No inline min-height — it silently beats the 44px
                    // `.touch-target` coarse-pointer rule; a member enters the
                    // pot from the tee, so the tap target must clear the floor.
                    padding: "0 12px",
                    borderRadius: 999,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: g.youConfirmed ? "default" : "pointer",
                    color: "var(--color-text)",
                    background: g.youIn
                      ? "color-mix(in srgb, var(--color-accent) 16%, transparent)"
                      : "var(--color-surface)",
                    border: `1px solid ${g.youIn ? "var(--color-accent)" : "var(--color-divider)"}`,
                  }}
                >
                  {g.youConfirmed ? "You're in" : g.youIn ? "Asked to join" : "I'm in"}
                </button>
              )}
            </div>
          ))}
        </section>
      )}

      {/* The rest of the "Side games" figure, which had nowhere to appear.
          `gameNets` settles from three tables — the skins pot, side games and
          contests — and only CONTESTS carry a per-player figure. The score pots
          are listed but say nothing about what they did for you, and the skins
          pot is not in the player app at all. So part of a real number had no
          line explaining it, on the screen whose own comment says a total a
          player cannot expand is one it can least afford.

          Subtraction, not a second query: services/expenses.ts says a second
          implementation of the skins arithmetic inside a money screen "is
          exactly the drift this app has been burned by, and this one would
          drift about what somebody owes". A remainder cannot disagree with its
          own total. */}
      {unaccounted !== 0 && (
        <section className="card elev-sm" style={{ marginTop: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 14, fontWeight: 550 }}>
                The rest of your side games
              </span>
              <span className="text-muted" style={{ fontSize: 13 }}>
                Your share of the skins and score pots.
              </span>
              {/* ITEMISED, where it used to be a lump.
                  This was money in a player's own total that the screen could
                  not account for — captioned honestly, and still the fastest
                  way to make a correct number look wrong. The pot service
                  always knew which holes somebody won; it was thrown away one
                  line later.

                  It is also the half a general expense splitter can never
                  show, because it never scored the round. */}
              {view.gameLines.length > 0 && (
                <span style={{ display: "block", marginTop: 6 }}>
                  {view.gameLines.map((l) => (
                    <span
                      key={`${l.label}-${l.detail}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 10,
                        fontSize: 13,
                        padding: "2px 0",
                      }}
                    >
                      <span className="text-muted" style={{ minWidth: 0 }}>
                        {l.label} — {l.detail}
                      </span>
                      <span
                        style={{
                          fontVariantNumeric: "tabular-nums",
                          whiteSpace: "nowrap",
                          color: l.cents > 0 ? "var(--color-accent-2-200)" : undefined,
                        }}
                      >
                        {money(l.cents)}
                      </span>
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span
              style={{
                fontVariantNumeric: "tabular-nums",
                fontWeight: 600,
                color: unaccounted > 0 ? "var(--color-accent-2-200)" : "var(--color-text)",
              }}
            >
              {money(unaccounted)}
            </span>
          </div>
        </section>
      )}


      {/* The lines themselves. */}
      <section className="card elev-sm" style={{ marginTop: 12 }}>
        <span className="card-title" style={{ fontSize: 15 }}>
          Expenses ({view.expenses.length})
        </span>
        {/* WHAT IT WENT ON — the reason the category column exists, and until
            2026-09-19 the reason nobody could see. `totalsByCategory` was
            written for "what did the lodging come to", tested, and rendered
            NOWHERE: the picker asked a question the app then threw away. A
            society deciding whether to go again asks this first.

            Only from two categories up: one line under a list of three says
            nothing the list does not. */}
        {(() => {
          const totals = totalsByCategory(
            view.expenses.map((e) => ({ category: e.category ?? "", amountCents: e.amountCents })),
            terms,
          );
          if (totals.length < 2) return null;
          return (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "4px 14px",
                margin: "8px 0 2px",
                fontSize: 13,
                color: "var(--color-text-muted)",
              }}
            >
              {totals.map((t) => (
                <span key={t.category}>
                  {t.label} <b style={{ color: "var(--color-text)", fontWeight: 600 }}>{money(t.cents)}</b>
                </span>
              ))}
            </div>
          );
        })()}
        {view.expenses.length === 0 && (
          <MoreInfo short="No shared costs yet." style={{ marginTop: 6 }}>
            Add what you paid for and it splits between whoever was there — {terms.carts} with your
            group, dinner with everyone.
          </MoreInfo>
        )}
        {/* OPEN, not collapsed.
            Who owes what on a bill is the thing this screen exists to answer,
            and it was behind a tap on a row that gave no sign it could be
            tapped: a `display: flex` summary generates no disclosure marker at
            all, so the six expense rows read as plain text. Measured — a
            default <summary> indents its content 15px to make room for that
            triangle; these indented 0.

            So the shares are on the page from the start, and the row still
            collapses for anyone who wants it shorter, with a caret that says
            so — which is what was actually missing. */}
        {view.expenses.map((e) => (
          <details key={e.id} open style={{ paddingTop: 8, borderTop: "1px solid var(--color-divider)" }}>
            <summary className="touch-target expense-row" style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 14, fontWeight: 550 }}>{e.description}</span>
                <span className="text-muted" style={{ fontSize: 13 }}>
                  {/* Everyone who paid, not just the first of them. This said
                      "Paid by {one name}" from the moment a bill could have
                      several payers: the arithmetic credited both and the
                      sentence named one, which is the kind of wrong nobody
                      reports and everybody stops trusting. */}
                  {e.payers.length > 1
                    ? `Paid by ${e.payers.map((p) => `${p.name} ${money(p.amountCents)}`).join(", ")}`
                    : e.unknownPayer
                      ? "Paid by somebody no longer in the field"
                      : `Paid by ${e.paidByName}`}
                  {/* One separator. `splitLabel` used to return its own as
                      well, so every row on this screen read "Paid by Priya
                      Nair · · $30.00 ÷ 2". The rule it encodes — ÷ only when
                      the split really is even — now lives in
                      domain/expense-split-label.ts, where it can be asserted
                      without seeding a ledger. */}
                  {` · ${splitLabel(e.amountCents, e.shares, money)}`}
                  {/* NOT WHEN IT ONLY REPEATS THE DESCRIPTION. "Buggies ·
                      Cart fees" is the same fact twice on the tightest line
                      of this screen, and the category is now usually guessed
                      FROM that description, so the repeat became the common
                      case rather than a rare one. The totals above still
                      carry it. */}
                  {e.category &&
                    e.category !== "other" &&
                    guessExpenseCategory(e.description) !== e.category &&
                    ` · ${expenseCategoryLabel(e.category, terms)}`}
                  {e.spentOn && ` · ${e.spentOn}`}
                </span>
                {/* WHO IS ON THIS LINE, WITHOUT OPENING IT.
                    Weighted splitting is the hardest thing on this screen to
                    build and the easiest to take on trust — and a collapsed
                    row is exactly what asks for trust. The field in initials
                    shows at a glance that no two lines are shared by the same
                    people, which is the whole argument for weights. */}
                <ShareField expense={e} field={view.field} />
              </span>
              <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{money(e.amountCents)}</span>
              {/* The affordance the flex summary took away. Rotates with the
                  row's state, so a collapsed line still says it opens. */}
              <Icon name="caret-down" className="expense-caret" aria-hidden />
            </summary>
            <div style={{ padding: "8px 0 4px" }}>
              {e.shares.map((s) => (
                <div key={s.playerId} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "2px 0" }}>
                  <span className="text-muted">{s.name}{s.weight === 0 && " (not on this bill)"}</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>{money(s.cents)}</span>
                </div>
              ))}
              {/* Offered only to whoever entered it, or staff. The server
                  enforces the same rule from the same function, so a button
                  shown here is a button that works — and a line somebody else
                  entered simply has no controls rather than controls that
                  refuse. */}
              {/* WHO ENTERED IT, which varies. The advice about what to do
                  about that is the same on every one of these lines and is
                  said ONCE, under the list — see below.

                  It used to be here in full, and every `<details>` on this
                  screen is `open`, so a player reading their money on a trip
                  with six lines somebody else had entered read "— ask them or
                  an organizer to change it" six times on one screen. Measured
                  on the demo tournament, 2026-09-13. */}
              {!e.canEdit && (
                <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
                  Entered by {e.createdBy || "somebody else"}
                </p>
              )}
              {e.canEdit && (
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary touch-target"
                  style={{ fontSize: 13 }}
                  disabled={pending}
                  onClick={() => startEdit(e)}
                >
                  <Icon name="pencil-simple" /> Edit
                </button>

                {/* Two taps, not one.
                    A wrong participant used to mean deleting the line and
                    typing it again, so Remove was the only way to fix
                    anything and sat one tap from a finger. Now that Edit
                    exists, Remove only ever means "this never happened" — and
                    a money record that disappears without a confirmation is
                    one nobody can reconstruct. */}
                {/* This screen had the pattern first, hand-rolled. It is the
                    shared control now, so the nine screens that grew the same
                    fault cannot answer it slightly differently. */}
                <ConfirmButton
                  className="btn btn-secondary touch-target"
                  style={{ fontSize: 13 }}
                  label="Remove"
                  title="Remove this line"
                  confirmLabel="Yes, remove it"
                  keepLabel="Keep it"
                  disabled={pending}
                  onConfirm={() =>
                    startTransition(async () => {
                      const res = await removeExpense(e.id);
                      if (!res.ok) setError(res.error ?? "Couldn't remove that.");
                    })
                  }
                />
              </div>
              )}
            </div>
          </details>
        ))}
        {/* THE ADVICE, ONCE, AND ONLY WHEN IT APPLIES.
            One sentence about a rule that governs every line on the list, so
            it belongs to the list rather than to each row — and the rows are
            all expanded, so per-row it was six identical sentences down one
            screen. Rendered only when there is at least one line this viewer
            cannot change; somebody who entered all their own sees nothing. */}
        {view.expenses.some((e) => !e.canEdit) && (
          <MoreInfo short="You can edit the lines you entered." style={{ marginTop: 10 }}>
            For anyone else&rsquo;s, ask whoever entered it or an organizer.
          </MoreInfo>
        )}
      </section>

      {view.settlements.length > 0 && (
        <section className="card elev-sm" style={{ marginTop: 12 }}>
          <span className="card-title" style={{ fontSize: 15 }}>Already settled</span>
          {/* UNDO, which nothing offered.
              `removeSettlement` shipped fully authorized and audit-tested and
              was wired to no screen at all, so a handover marked settled by
              mistake could not be taken back by anybody — including the two
              people who know whether the money actually changed hands. */}
          {view.settlements.map((s) => (
            <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, paddingTop: 6 }}>
              <span className="text-muted" style={{ flex: 1, minWidth: 0 }}>
                {s.fromName} → {s.toName} · {s.settledAt}
                {s.recordedBy ? ` · recorded by ${s.recordedBy}` : ""}
              </span>
              <span style={{ fontVariantNumeric: "tabular-nums" }}>{money(s.cents)}</span>
              {s.canRemove && (
                <ConfirmButton
                  className="btn btn-ghost"
                  style={{ fontSize: 13 }}
                  icon="arrow-counter-clockwise"
                  label="Undo"
                  title={`Undo ${s.fromName} → ${s.toName}`}
                  confirmLabel="Undo it"
                  note="Says the money did not change hands after all."
                  disabled={pending}
                  onConfirm={() =>
                    startTransition(async () => {
                      const res = await removeSettlement(s.id);
                      if (!res.ok) setError(res.error ?? "Couldn't undo that.");
                    })
                  }
                />
              )}
            </div>
          ))}
        </section>
      )}
      {more}
      </details>
    </div>
  );
}

/**
 * How a line divided, in words a reader can check.
 *
 * The row used to say "6 shares". A count says how many people were involved
 * and nothing about whether the arithmetic is right; a division says both.
 * The distinction below is the point: `÷` is a promise that every share is
 * the same size, so it is only printed when that is true. A weighted line —
 * six players over fourteen room-nights — or a line split by exact amounts
 * says "across", because a ÷ over an uneven split is a tidy lie and this
 * screen's whole job is being trusted.
 */
/**
 * The people a bill touches, on one line, as initials.
 *
 * WHO is shown and in what state is decided by `shareField` in
 * lib/share-field.ts, not here — deliberately. That rule branches on the size
 * of the field, and a branch living only in JSX is a branch no test can
 * reach, which is exactly how the first version of this shipped rendering
 * nothing at all on a 33-player event with everything green. The selection is
 * asserted over there; this file only paints it.
 *
 * Four states:
 *
 *   in    — in the split
 *   nil   — dashed: on the line at a weight of zero, present and owing
 *           nothing, which is a different fact from never having been on it
 *   off   — faded: never on this line
 *   payer — accent border, and true in ANY of the three, because somebody can
 *           pay for a bill they are not on
 */
function ShareField({
  expense,
  field,
}: {
  expense: ExpenseRow;
  field: Array<{ id: string; name: string }>;
}) {
  const chips = shareField(
    field,
    expense.shares,
    expense.payers.length > 0 ? expense.payers.map((p) => p.playerId) : [expense.paidBy],
  );
  if (chips.length === 0) return null;

  return (
    <span style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }} aria-hidden="true">
      {chips.map((c) => (
        <span
          key={c.playerId}
          title={`${c.name}${c.state === "off" ? " — not on this line" : c.state === "nil" ? " — on it, at nothing" : ""}${c.payer ? " — paid the bill" : ""}`}
          style={{
            display: "inline-grid",
            placeItems: "center",
            minWidth: 25,
            height: 19,
            padding: "0 3px",
            borderRadius: 3,
            // 10px is the floor this app sets itself, and the adherence test
            // in brand-consistency.test.ts enforces it. This was 9.5 and the
            // suite caught it, which is the test doing exactly its job.
            fontSize: 13,
            letterSpacing: "0.02em",
            fontVariantNumeric: "tabular-nums",
            border: `1px ${c.state === "nil" ? "dashed" : "solid"} ${
              c.payer
                ? "var(--color-accent)"
                : c.state === "off"
                  ? "var(--color-divider)"
                  : "var(--color-divider)"
            }`,
            // The text step for the letters, step 500 for the ring above: 10px
            // initials in step 500 read 4.02:1 for the heather palette.
            color: c.payer
              ? "var(--color-accent-200)"
              : c.state === "off"
                ? "var(--color-text-muted)"
                : "var(--color-text)",
            opacity: c.state === "off" ? 0.45 : 1,
          }}
        >
          {initialsOf(c.name)}
        </span>
      ))}
    </span>
  );
}
