"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { bringIntoView } from "@/lib/bring-into-view";
import { useRef, useState } from "react";
import { saysChangedElsewhere, type PressKind } from "@/lib/domain/seen-figure";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { mayHaveGoneThrough } from "@/lib/press-in-words";
import { SeenLine } from "./SeenLine";
import { useSeenFigures } from "./useStoredFacts";
import { TEAM_ENTRY_MODES, type TeamEntryMode } from "@/lib/domain/team-entry";
import { typedAllowance } from "@/lib/domain/team";
import { allowanceSaid } from "@/lib/domain/allowance-words";
import type { BestBallAllowanceSaid } from "@/lib/round-allowance";
import { allowanceBackWords, countBackWords, splitBackWords } from "@/lib/round-allowance-words";
import { countIsTheAllowance } from "@/lib/domain/best-ball-count-change";
import {
  setStageAllowance,
  setStageAllowanceWeights,
  setStageCountBest,
  type TeamResult,
} from "@/app/actions/teams";
import { RescoreWarning, RESCORE_CONSEQUENCE } from "./RescoreWarning";
import { writeScoreInput } from "@/components/rounds/RoundScoreInput";
import FieldInfo from "@/components/FieldInfo";
import { Icon } from "./Icon";
import { useAction } from "./useAction";

/**
 * How a team round prices its sides: the handicap allowance, the split where
 * a format uses one, and how many balls count.
 *
 * These lived on the Teams screen, which had its own round selector — so a
 * round's format was set in one place and what that format costs in strokes
 * was set in another, with nothing on either screen saying the other existed.
 * They are settings *of the round*, so they belong on the round.
 *
 * Teams keeps what it is actually about: who is on which side.
 */

export interface RoundScoringInfo {
  /** Display name of the round's format. */
  name: string;
  /** Allowance in force — the committee's, or the format's recommendation. */
  allowance: number;
  recommendedAllowance: number;
  allowanceOverridden: boolean;
  /** True where the recommendation is club convention, not a published rule. */
  allowanceIsConvention: boolean;
  /** A Best Ball round's own words, where no one figure is true of every side (`bestBallAllowanceSaid`); null for any other. */
  bestBall: BestBallAllowanceSaid | null;
  /** Per-player shares, best player first, or null for a format without a split. */
  shares: number[] | null;
  recommendedShares: number[] | null;
  sharesOverridden: boolean;
  /** How many partners' scores count, or null where the side plays one ball. */
  countBest: number | null;
  countBestOverridden: boolean;
  /** Most players a side can hold — the ceiling on "best N of". */
  maxSide: number;
  /**
   * Whose card this round is written on, and whether there is a choice at all.
   *
   * One entry means there is none: a shared ball has one line on the paper
   * card and nothing else exists. The screen states that rather than offering
   * it, because a dropdown with one option is a question with one answer.
   */
  entryChoices: TeamEntryMode[];
  entryMode: TeamEntryMode;
  /** What taking the side's card alone gives up, where it is a choice. */
  sideOnlyCost: string | null;
  /** Why this round offers no choice, where it offers none. */
  fixedReason: string;
}

type RescoreKind = "allowance" | "split" | "countBest";

/** A save the server has asked about: which control, how many cards, and how to go ahead. */
interface Rescore {
  kind: RescoreKind;
  cards: number;
  /** The rounds rule's words, where it asked (a term changed after play — J12, PR 7b). */
  says?: string;
  /** A Best Ball count change's own question, button and kept value (Golf Product Lead ruling, point 5). */
  headline?: string;
  confirmLabel?: string;
  keepLabel?: string;
  call: (force: boolean) => Promise<TeamResult>;
  close: () => void;
}

export function RoundTeamScoring({
  stageId,
  info,
  locked = false,
  allowanceDoor,
}: {
  stageId: string;
  info: RoundScoringInfo;
  /**
   * Setup is locked. How scores are recorded, and how many count on every format but Best Ball, refuse it in words
   * (`refuseIfLocked`, "rounds"), said under that setting's Save. A Best Ball round's count is its allowance and takes
   * the allowance's door instead (`countIsTheAllowance`, Golf Product Lead ruling of 10 Dec 2026).
   */
  locked?: boolean;
  /**
   * THE ALLOWANCE AND THE SPLIT ASK THE ROUNDS RULE instead (J12, PR 7b;
   * `roundDoors`): open after launch until the round's matches are recorded,
   * and refused once completed. Its sentence, or null where open; left out,
   * the setup lock answers for them too, as before.
   */
  allowanceDoor?: string | null;
}) {
  const { pending: saving, error, setError, run, startTransition } = useAction();
  // Every control below is disabled on this, so the lock rides along with it.
  const pending = saving || locked;
  // The allowance and the split: the rounds rule's door where one came, else the lock.
  const pricing = saving || (allowanceDoor === undefined ? locked : allowanceDoor !== null);
  // How many scores count: on a Best Ball round it IS the allowance, so it is drawn by the allowance's door and stays
  // open under the "is live" banner like the allowance beside it; on every other format, by the lock.
  const counting = countIsTheAllowance(info.name) ? pricing : pending;
  /** "Back to best 1": the format's own count, never the format's name, so it is short enough for a phone. */
  const backToItsCount = countBackWords(info.name);
  const [rescore, setRescore] = useState<Rescore | null>(null);

  /**
   * Save a pricing setting, asking first if it would re-score cards.
   *
   * Its own body rather than `run`, for the reason `useAction` gives about
   * `TeamsClient`: `needsConfirm` is the server asking a question, neither a
   * success nor a refusal. The editor closes only once the value is actually
   * saved — it used to close on the click, so a refused save threw away what
   * was typed.
   */
  /* WHICH setting a refusal belongs to, so it is said under that setting's Save rather than at the
     foot of the panel, below every other setting — out of view on a phone (round G245-1 saw
     "0% is playing off scratch" there, 2026-10-21). */
  const [errorKind, setErrorKind] = useState<RescoreKind | null>(null);
  /* What a confirmed re-score did, said under the setting that did it ("Round 1 now counts best 2. 6 cards
     re-scored at 85%."): its own body rather than `run`, which does not hand the result on. */
  const [done, setDone] = useState<{ kind: RescoreKind; says: string } | null>(null);

  /**
   * WHAT THE PERSON SAW OF THE ALLOWANCE (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's ruling of 22 Dec 2026, 7 and 8): the
   * committee's figure as the club stores it (0 for none) when Change was opened. Only a figure typed is sent; a refusal over a
   * figure another screen saved puts that figure in the box and says so beside it, as information.
   */
  const seen = useSeenFigures();
  const opened = useRef(0);
  const storedAllowance = info.allowanceOverridden ? info.allowance : 0;
  /** A Best Ball round with no committee figure: each side plays its own (`bestBallAllowance`, S7). */
  const perSide = info.bestBall !== null && !info.allowanceOverridden;
  const [allowance, setAllowance] = useState("");
  const [shares, setShares] = useState<string[]>([]);
  const [countBest, setCountBest] = useState("");
  /** A refusal over a figure another screen saved, said under the setting it is about. */
  const [seenWords, setSeenWords] = useState<{ kind: RescoreKind; says: string } | null>(null);
  /** The committee's split and count as the club stores them ([] and 0 for none), and what each editor was opened with. */
  const storedShares: readonly number[] = info.sharesOverridden && info.shares ? info.shares : [];
  const storedCount = info.countBestOverridden ? (info.countBest ?? 0) : 0;
  const openedShares = useRef<readonly number[]>([]);
  const openedCount = useRef(0);
  // The figure the editor was opened with, never the row drawn at the press (the box does not follow the props). With how it was
  // pressed (`PRESS_KINDS`), so a refusal names this panel's own control: the box typed in, or its Back button. Asked about the cards
  // and confirmed, it goes this way again. After a lost answer the box stays open, and the next press has seen what was sent too.
  const sendAllowance = async (figure: number, by: PressKind, force: boolean): Promise<TeamResult> => {
    const res = await seen.press({ sent: { allowance: figure }, shown: { allowance: opened.current } }, (saw) => setStageAllowance(stageId, figure, force, { saw, by }));
    return "failed" in res && mayHaveGoneThrough(res.failed) ? { ok: false, error: FORM_MAY_NOT_HAVE_SAVED } : res;
  };
  /** The split, and how many scores count: the same press (the Golf Product Lead, 24 Dec 2026, third sheet, 2). [] and 0 are the way back. */
  const sendShares = async (weights: number[], by: PressKind, force: boolean): Promise<TeamResult> => {
    const res = await seen.press({ sent: { split: { weights } }, shown: { split: { weights: openedShares.current } } }, (saw) => setStageAllowanceWeights(stageId, weights, force, { saw, by }));
    return "failed" in res && mayHaveGoneThrough(res.failed) ? { ok: false, error: FORM_MAY_NOT_HAVE_SAVED } : res;
  };
  const sendCount = async (count: number, by: PressKind, force: boolean): Promise<TeamResult> => {
    const res = await seen.press({ sent: { countBest: count }, shown: { countBest: openedCount.current } }, (saw) => setStageCountBest(stageId, count, force, { saw, by }));
    return "failed" in res && mayHaveGoneThrough(res.failed) ? { ok: false, error: FORM_MAY_NOT_HAVE_SAVED } : res;
  };
  /** Refused over what another screen saved: the setting's box takes what the club holds, and the sentence is said beside it. */
  const tookRefusal = (kind: RescoreKind, res: TeamResult): boolean => {
    if (res.ok || (!res.changed && !saysChangedElsewhere(res.error))) return false;
    if (kind === "allowance") {
      const held = Number(res.changed?.allowance ?? storedAllowance);
      seen.forget("allowance");
      opened.current = held;
      setAllowance(held > 0 ? String(held) : perSide ? "" : String(info.recommendedAllowance));
    } else if (kind === "split") {
      const named: unknown = res.changed?.weights;
      const held: readonly number[] = Array.isArray(named) ? named.map(Number) : storedShares;
      seen.forget("split");
      openedShares.current = held;
      setShares((held.length > 0 ? held : (info.recommendedShares ?? [])).map(String));
    } else {
      const held = Number(res.changed?.countBest ?? storedCount);
      seen.forget("countBest");
      openedCount.current = held;
      setCountBest(String(held > 0 ? held : 1));
    }
    setSeenWords(res.error ? { kind, says: res.error } : null);
    return true;
  };

  const save = (kind: RescoreKind, call: (force: boolean) => Promise<TeamResult>, close: () => void) =>
    startTransition(async () => {
      setError("");
      setErrorKind(kind);
      setRescore(null);
      setSeenWords(null);
      const res = await call(false);
      if (res.needsConfirm) {
        setRescore({ kind, cards: res.cards ?? 0, says: res.says, headline: res.headline, confirmLabel: res.confirmLabel, keepLabel: res.keepLabel, call, close });
        return;
      }
      if (tookRefusal(kind, res)) return;
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      setDone(res.done ? { kind, says: res.done } : null);
      close();
    });

  const confirmRescore = () => {
    const r = rescore;
    if (!r) return;
    setErrorKind(r.kind);
    startTransition(async () => {
      setError("");
      setDone(null);
      const res = await r.call(true);
      if (tookRefusal(r.kind, res)) {
        setRescore(null);
        return;
      }
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      setRescore(null);
      setDone(res.done ? { kind: r.kind, says: res.done } : null);
      r.close();
    });
  };

  const rescoreWarning = (kind: RescoreKind, keepLabel: string) =>
    rescore?.kind === kind ? (
      <RescoreWarning
        cards={rescore.cards}
        consequence={rescore.says ?? RESCORE_CONSEQUENCE[kind]}
        keepLabel={rescore.keepLabel ?? keepLabel}
        headline={rescore.headline}
        confirmLabel={rescore.confirmLabel}
        pending={kind === "countBest" ? counting : pricing}
        onConfirm={confirmRescore}
        onCancel={() => {
          rescore.close();
          setRescore(null);
        }}
      />
    ) : null;

  /** Under each setting's Save: its own refusal, then the server's question before re-scoring. */
  const warning = (kind: RescoreKind, keepLabel: string) => (
    <>
      {error && errorKind === kind && (
        <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {rescoreWarning(kind, keepLabel)}
      <SeenLine words={seenWords?.kind === kind ? seenWords.says : null} />
      {done?.kind === kind && (
        <p className="text-muted" role="status" style={{ margin: 0, fontSize: 13 }}>
          {done.says}
        </p>
      )}
    </>
  );

  const [editingAllowance, setEditingAllowance] = useState(false);
  /** One ball per side — `countBest` is null exactly there (see the field). */
  const sharedBall = info.countBest === null;
  /**
   * What the round plays with no committee figure, as its Back button says it (`allowanceBackWords`, which the door's refusal reads
   * too): the split, a Best Ball round's own words for its sides', or one figure.
   */
  const backTo = allowanceBackWords({ shares: info.shares, bestBall: info.bestBall, recommended: info.recommendedAllowance });
  const [editingShares, setEditingShares] = useState(false);
  const [editingCount, setEditingCount] = useState(false);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {/* Whose card this round is written on.
          One choice means there is no choice: a shared ball has one line on
          the paper card, so the screen states the fact instead of offering a
          dropdown with one option. That is the difference from the incumbent,
          whose help centre carries an article on how to switch an alternate
          shot event to team entry — their organizers are offered a wrong
          option and go looking for support. */}
      {info.entryChoices.length === 1 ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
          {info.fixedReason}
        </p>
      ) : (
        <>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, flexWrap: "wrap" }}>
            <span className="text-muted">Scores are entered as</span>
            <select
              className="input"
              style={{ width: "auto", fontSize: 13, padding: "3px 8px" }}
              disabled={pending}
              value={info.entryMode}
              onChange={(e) => {
                setErrorKind(null);
                // `writeScoreInput` either writes the value or discards one
                // the format does not offer, and the refresh brings back
                // whichever it settled on; it answers only when the rounds are
                // locked (PR 5b), which `run` says and catches up.
                run(async () => (await writeScoreInput(stageId, e.target.value)) ?? { ok: true });
              }}
            >
              {info.entryChoices.map((key: TeamEntryMode) => (
                <option key={key} value={key}>
                  {TEAM_ENTRY_MODES.find((m) => m.key === key)?.label ?? key}
                </option>
              ))}
            </select>
          </label>
          {/* Beside the control, because that is where the choice is made —
              not in a footnote and not in a title. */}
          {info.entryMode === "side-only" && info.sideOnlyCost && (
            <p style={{ fontSize: 13, margin: 0, lineHeight: 1.6, color: "var(--color-accent-200)" }}>
              <Icon name="warning-circle" /> {info.sideOnlyCost}
            </p>
          )}
        </>
      )}

      {/* Reads as a plain statement of what the format recommends until
          someone chooses to change it — almost every round wants the
          recommendation, and a row of inputs would imply otherwise.

          NOT ON A FORMAT SCORED BY A SPLIT, unless a committee has already
          put a flat figure in its place (2026-10-08). A scramble showed
          "Handicap allowance 25%" above "Handicap split 25 / 20 / 15 / 10" —
          two controls for one thing, and only the split was in force. Saving
          the 25% the line displayed replaced the split with 25% of the
          COMBINED handicaps (24 shots for a four the split plays off 16), and
          100% — "full handicap" — gave one ball 96 shots, five a hole. */}
      {(!info.shares || info.allowanceOverridden) && (
      <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {/* A BEST BALL ROUND IS PRICED PER SIDE (S7, PE review M2): no one figure is stated, because
              no one figure is true for every side (75% for a four at best 1, 85% for a three). */}
          {info.bestBall ? (
            <>
              Handicap allowance <b style={{ color: "var(--color-text)" }}>{info.bestBall.figure}</b>
              {info.bestBall.rest}
            </>
          ) : (
          <>
          Handicap allowance <b style={{ color: "var(--color-text)" }}>{info.allowance}%</b>
          {sharedBall ? " of the side's combined course handicaps" : ""}
          {/* The words after the figure are `allowanceSaid`'s, which an individual
              round's line (`RoundAllowance`) reads too. */}
          {allowanceSaid({
            allowance: info.allowance,
            recommended: info.recommendedAllowance,
            overridden: info.allowanceOverridden,
            isConvention: info.allowanceIsConvention,
            replacesSplit: !!info.shares,
          })}
          </>
          )}
        </p>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: "2px 10px", fontSize: 13 }}
          onClick={() => {
            // Per side, nothing is pre-filled: saving a figure plays it for EVERY side, so it is typed, never inherited.
            setAllowance(perSide ? "" : String(info.allowance));
            opened.current = storedAllowance;
            // Put back, unless a press of it was never answered: the club may hold the figure sent, and that is still seen.
            if (!seen.unsure("allowance")) seen.forget("allowance");
            setSeenWords(null);
            setEditingAllowance((o) => !o);
          }}
        >
          {editingAllowance ? "Cancel" : "Change"}
        </button>
      </div>

      {/* Why the allowance and the split are shut (J12, PR 7b): recorded matches, or completed. */}
      {allowanceDoor && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {allowanceDoor}
        </p>
      )}

      {editingAllowance && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            inputMode="numeric"
            style={{ width: 90 }}
            value={allowance}
            onChange={(e) => {
              seen.typed("allowance", opened.current);
              setAllowance(e.target.value);
            }}
            aria-label="Handicap allowance percent"
          />
          <span className="text-muted" style={{ fontSize: 13 }}>
            {/* One ball: the figure is a share of everybody's handicaps added
                together, which "of course handicap" did not say. */}
            {sharedBall ? "% of the side's combined course handicaps" : "% of course handicap"}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pricing}
            onClick={() => {
              // Nothing typed: nothing to send, and the box closes on the figure the club holds.
              if (!seen.isTyped("allowance")) {
                setEditingAllowance(false);
                return;
              }
              // A typed 0 used to be stored as "nothing said" and so changed
              // nothing; `parseInt` also read "9o" as 9. See `typedAllowance`.
              const typed = typedAllowance(allowance);
              save(
                "allowance",
                (force) => (typed.ok ? sendAllowance(typed.percent, "typed", force) : Promise.resolve({ ok: false, error: typed.error })),
                () => setEditingAllowance(false),
              );
            }}
          >
            Save
          </button>
          {info.allowanceOverridden && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pricing}
              onClick={() =>
                save(
                  "allowance",
                  (force) => sendAllowance(0, "back", force),
                  () => setEditingAllowance(false),
                )
              }
            >
              {`Back to ${backTo}`}
            </button>
          )}
        </div>
      )}
      </>
      )}
      {warning("allowance", perSide ? backTo : `${info.allowance}%`)}

      {/* Only formats scored by a per-player split get this. A flat percentage
          cannot express greensomes' 60/40, and offering the control to a
          format that doesn't use one would be a control with nothing behind it. */}
      {info.shares && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Handicap split <b style={{ color: "var(--color-text)" }}>{info.shares.join(" / ")}</b>
            {info.sharesOverridden
              ? ` — set by your committee, in place of the usual ${info.recommendedShares?.join(" / ")}.`
              : info.allowanceOverridden
                ? // `sidePlayingHandicap`: a flat figure replaces the format's
                  // split, so this one is not what the round plays off.
                  " — not in force while the flat allowance above is set."
                : " — the recommended split for this format."}
            <FieldInfo label="the handicap split">
              <p>
                The shares are applied best player first: the first number is the percentage of the{" "}
                <b>lower</b> handicap, the second the percentage of the <b>higher</b>.
              </p>
              <p>
                Greensomes is 60 / 40 because taking the better of two drives is an advantage, so the
                side plays off fewer strokes than an alternate-shot pair of the same two players.
              </p>
              <p>The shares do not have to add up to 100.</p>
            </FieldInfo>
          </p>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: "2px 10px", fontSize: 13 }}
            onClick={() => {
              setShares(info.shares!.map(String));
              openedShares.current = storedShares;
              // Put back, unless a press of it was never answered, as the allowance above.
              if (!seen.unsure("split")) seen.forget("split");
              setSeenWords(null);
              setEditingShares((o) => !o);
            }}
          >
            {editingShares ? "Cancel" : "Change"}
          </button>
        </div>
      )}

      {editingShares && info.shares && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {shares.map((v, i) => (
            <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <input
                className="input"
                inputMode="numeric"
                style={{ width: 70 }}
                value={v}
                onChange={(e) => {
                  const typed = e.target.value;
                  seen.typed("split", { weights: openedShares.current });
                  setShares((prev) => prev.map((p, j) => (j === i ? typed : p)));
                }}
                aria-label={i === 0 ? "Share of the lower handicap, percent" : `Share ${i + 1}, percent`}
              />
              <span className="text-muted" style={{ fontSize: 13 }}>%</span>
            </span>
          ))}
          <button
            type="button"
            className="btn btn-primary"
            disabled={pricing}
            onClick={() => {
              // Nothing typed: nothing to send. Not under a flat allowance: there Save puts the split shown back in force.
              if (!seen.isTyped("split") && !info.allowanceOverridden) {
                setEditingShares(false);
                return;
              }
              // A box that holds no whole number goes as "not one" (the action
              // refuses −1 by name): `parseInt("2o")` was a share of 2.
              const nums = shares.map((s) => figureOr(readWhole(s), Number.NaN));
              const weights = nums.map((n) => (Number.isFinite(n) ? n : -1));
              save(
                "split",
                (force) => sendShares(weights, "typed", force),
                () => setEditingShares(false),
              );
            }}
          >
            Save
          </button>
          {info.sharesOverridden && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pricing}
              onClick={() => {
                save(
                  "split",
                  (force) => sendShares([], "back", force),
                  () => setEditingShares(false),
                );
              }}
            >
              {splitBackWords(info.recommendedShares, info.recommendedAllowance)}
            </button>
          )}
        </div>
      )}
      {warning("split", info.shares?.join(" / ") ?? "")}

      {/* Only where separate balls are aggregated. A scramble already plays a
          single ball, so the question doesn't arise. */}
      {info.countBest !== null && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Scores that count{" "}
            <b style={{ color: "var(--color-text)" }}>
              best {info.countBest} of {info.maxSide}
            </b>
            {info.countBestOverridden ? " — set by your committee." : " — how this format is normally played."}
            <FieldInfo label="how many scores count">
              <p>
                On each hole the side&rsquo;s best{" "}
                {info.countBest === 1 ? "score counts" : `${info.countBest} scores count`} and the rest
                are set aside.
              </p>
              <p>
                Counting more than one keeps everybody involved: with only the best ball counting,
                three of a four have nothing to play for once a partner makes par. &ldquo;Best 2 of
                4&rdquo; is the usual choice for a day out.
              </p>
            </FieldInfo>
          </p>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: "2px 10px", fontSize: 13 }}
            onClick={() => {
              setCountBest(String(info.countBest ?? 1));
              openedCount.current = storedCount;
              if (!seen.unsure("countBest")) seen.forget("countBest");
              setSeenWords(null);
              setEditingCount((o) => !o);
            }}
          >
            {editingCount ? "Cancel" : "Change"}
          </button>
        </div>
      )}

      {editingCount && info.countBest !== null && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <select
            className="input"
            style={{ width: 150 }}
            value={countBest}
            onChange={(e) => {
              seen.typed("countBest", openedCount.current);
              setCountBest(e.target.value);
            }}
            aria-label="How many scores count on each hole"
          >
            {Array.from({ length: info.maxSide }, (_, i) => i + 1).map((n) => (
              <option key={n} value={String(n)}>
                best {n} of {info.maxSide}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={counting}
            onClick={() => {
              // Nothing chosen: nothing to send.
              if (!seen.isTyped("countBest")) {
                setEditingCount(false);
                return;
              }
              const n = figureOr(readWhole(countBest), Number.NaN);
              save(
                "countBest",
                (force) => sendCount(Number.isFinite(n) ? n : 0, "chose", force),
                () => setEditingCount(false),
              );
            }}
          >
            Save
          </button>
          {info.countBestOverridden && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={counting}
              onClick={() => {
                save(
                  "countBest",
                  (force) => sendCount(0, "back", force),
                  () => setEditingCount(false),
                );
              }}
            >
              {backToItsCount}
            </button>
          )}
        </div>
      )}
      {warning("countBest", `best ${info.countBest ?? 1} of ${info.maxSide}`)}

      {error && errorKind === null && (
        <p className="form-error" role="alert">
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </div>
  );
}
