"use client";

import { useState, useTransition } from "react";
import { setLeagueSettings } from "@/app/actions/league";
import { ScopeLockMark } from "@/components/ScopeLockBanner";
import { useCaughtUp } from "@/components/useAction";
import { bringIntoView } from "@/lib/bring-into-view";
import {
  isLeaguePointsSystem,
  LEAGUE_POINTS_HELP,
  LEAGUE_POINTS_LABEL,
  LEAGUE_POINTS_SYSTEMS,
  leagueSettingsToSend,
  type LeaguePointsSystem,
} from "@/lib/domain/league-meeting";
import {
  ABSENT_PAIR_ANSWERS,
  ABSENT_PAIR_HELP,
  ABSENT_PAIR_LABEL,
  ABSENT_PAIR_SETTING,
  isAbsentPairAnswer,
  type AbsentPairAnswer,
} from "@/lib/domain/absent-pair";
import {
  isLeaguePlayoffSize,
  LEAGUE_PLAYOFF_LABEL,
  LEAGUE_PLAYOFF_SIZES,
  type LeaguePlayoffSize,
} from "@/lib/domain/league-playoff";
import { LEAGUE_PLAYOFFS_STAY } from "@/lib/domain/held-for-later";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { mayHaveGoneThrough } from "@/lib/press-in-words";
import { SeenLine } from "./SeenLine";
import { useSeenFigures } from "./useStoredFacts";

/** The form's five boxes, as they are drawn. */
type LeagueForm = { system: LeaguePointsSystem | ""; bonus: string; count: string; playoffSize: LeaguePlayoffSize; absent: AbsentPairAnswer };
/** Each box's setting, as the door names it. */
const LEAGUE_FACT: Record<keyof LeagueForm, string> = { system: "points", bonus: "matchBonus", count: "pairs", playoffSize: "playoffs", absent: "absentPair" };
const FORM_KEY: Record<string, keyof LeagueForm | undefined> = Object.fromEntries(
  (Object.keys(LEAGUE_FACT) as (keyof LeagueForm)[]).map((key) => [LEAGUE_FACT[key], key]),
);
/** What a box shows, in the door's own units. */
const seenOf = (key: keyof LeagueForm, form: LeagueForm): unknown => (key === "bonus" ? Number(form.bonus) : key === "count" ? Number(form.count) : form[key]);
/** What the club holds, as its box draws it. */
function fromHeld(key: keyof LeagueForm, held: unknown): LeagueForm[keyof LeagueForm] {
  if (key === "bonus" || key === "count") return String(Number(held) || 0);
  if (key === "playoffSize") return isLeaguePlayoffSize(held) ? held : 0;
  if (key === "system") return isLeaguePointsSystem(held) ? held : "";
  return isAbsentPairAnswer(held) ? held : "loses";
}

/**
 * THE LEAGUE'S RULES, WHERE THE LEAGUE IS.
 *
 * Three answers a club gives once a season: how a four-ball becomes points,
 * what winning the match is worth on top, and how many pairs each club puts
 * up. None of them is a constant — six pairs and a two-point bonus are one
 * club's choices — so every one is asked rather than assumed.
 *
 * The organizer edits; everybody else reads. The server refuses anyone but
 * the organizer regardless, so `canEdit` only decides what is offered.
 */
export function LeagueSettings({
  points,
  matchBonus,
  pairs,
  playoffs,
  playoffsHeld,
  absentPair,
  canEdit,
  locked,
}: {
  /**
   * The tournament is COMPLETED (the sides' lock read completion-only, B115b): the settings are shut and marked, and the
   * way out is Reopen on the dashboard. Never set by launch: a live league's rules stay open all season.
   */
  locked: boolean;
  /** Empty when the tournament is not a league. */
  points: LeaguePointsSystem | "";
  matchBonus: number;
  pairs: number;
  playoffs: number;
  /** Play-offs are held for later (`leaguePlayoffsHeld`, asked by the section): a league with none is not asked, one that has them may take them off. */
  playoffsHeld: boolean;
  /** What happens to a pair that does not turn up, as it stands (ruling 7). */
  absentPair: AbsentPairAnswer;
  canEdit: boolean;
}) {
  /**
   * FIVE FACTS, AND ONLY WHAT IS CHANGED HERE TRAVELS (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's ruling of 22 Dec 2026, 6):
   * a setting nobody changed here shows what the club holds and is not sent, so typing the pairs never puts back a bonus or play-offs
   * another organizer saved; a changed one goes with what its box showed when the change began, and after a lost answer with what was
   * sent too (`saw`).
   */
  const seen = useSeenFigures();
  const [edit, setEdit] = useState<Partial<LeagueForm>>({});
  const stored: LeagueForm = {
    system: points,
    bonus: String(matchBonus),
    count: String(pairs),
    playoffSize: isLeaguePlayoffSize(playoffs) ? playoffs : 0,
    absent: absentPair,
  };
  const { system, bonus, count, playoffSize, absent } = { ...stored, ...edit };
  /** A press refused over a setting another screen changed: information, beside Save (rule 6). */
  const [seenWords, setSeenWords] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  /** Whether the panel is open. Starts open while the league is off; see the note at `<details>`. */
  const [open, setOpen] = useState(points === "");
  const [pending, startTransition] = useTransition();
  // A save refused because the tournament was completed after this screen was drawn: said here, and the screen catches up.
  const caughtUp = useCaughtUp();

  /** A setting changed here: what its box showed when the change began is what was seen. */
  const change = <K extends keyof LeagueForm>(key: K, value: LeagueForm[K]) => {
    seen.typed(LEAGUE_FACT[key], seenOf(key, { system, bonus, count, playoffSize, absent }));
    setEdit((was) => ({ ...was, [key]: value }));
    setSaved(false);
    setError("");
    setSeenWords(null);
  };

  const save = () => {
    // A box that is on screen goes as typed — emptied, as NaN, so the server names it rather than reading zero. A box that is NOT on
    // screen goes as stored: it used to refuse the save from hiding. And only a setting changed here is sent at all.
    const typed = { points: system, ...leagueSettingsToSend({ system, bonus, pairs: count }, { matchBonus, pairs }), playoffs: playoffSize, absentPair: absent };
    const onScreen = (fact: string) => (fact === "matchBonus" ? system === "holes-and-match" : fact === "points" || system !== "");
    const facts = (Object.keys(typed) as (keyof typeof typed)[]).filter((f) => seen.isTyped(f) && onScreen(f));
    const drawn = { points: system, matchBonus: Number(bonus), pairs: Number(count), playoffs: playoffSize, absentPair: absent };
    const sent = Object.fromEntries(facts.map((f) => [f, typed[f]]));
    const shown = Object.fromEntries(facts.map((f) => [f, drawn[f]]));
    setSeenWords(null);
    startTransition(async () => {
      const result = caughtUp(await seen.press({ sent, shown }, (saw) => setLeagueSettings({ ...sent, saw })));
      if ("failed" in result) {
        // The answer never came: every box keeps what was typed, and Save sends it again.
        setError(mayHaveGoneThrough(result.failed) ? FORM_MAY_NOT_HAVE_SAVED : result.error);
        return;
      }
      if (result.ok) {
        // The club's now: the form shows what it holds, which the same answer brought back.
        setEdit({});
        setSaved(true);
        return;
      }
      if (!result.changed && !saysChangedElsewhere(result.error)) {
        setError(result.error);
        return;
      }
      // Typed over a setting another screen changed: that box goes back to what the club holds, the line beside Save, and the other
      // settings keep what was typed. Changing it again is changing what the person can now see.
      const back: Record<string, unknown> = {};
      for (const [fact, held] of Object.entries(result.changed ?? {})) {
        const key = FORM_KEY[fact];
        if (!key) continue;
        seen.forget(fact);
        back[key] = fromHeld(key, held);
      }
      setEdit((was) => ({ ...was, ...(back as Partial<LeagueForm>) }));
      setSeenWords(result.error);
    });
  };

  return (
    // Open while the league is off: the switch is the only thing on offer.
    //
    // AND IT STAYS AS IT IS WHEN A SAVE LANDS. The save that switches a league
    // ON used to shut the panel in the same instant: the secretary pressed Save
    // and the form they were in vanished, with "Saved." inside it. Two things
    // did that, and both had to go. This read `open={points === ""}` straight
    // off the stored value, which the save had just changed; and the panel is
    // drawn at two places in `LeagueSection`, before and after the league is
    // on, so React made a NEW one for the second place and its state — open,
    // saved — began again (it carries a key there now). Whether the word was
    // seen at all was a race between two renders: Chrome usually showed it for
    // a moment and Firefox did not, which is how a full run found it
    // (2026-10-13). Open or shut is the reader's from the first draw on.
    <details
      className="card elev-sm"
      style={{ marginTop: 12 }}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>
        League settings
      </summary>

      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="league-points">Scoring</label>
        <select
          id="league-points"
          className="input"
          value={system}
          disabled={!canEdit || pending || locked}
          onChange={(e) => {
            change("system", e.target.value as LeaguePointsSystem | "");
          }}
        >
          <option value="">Not a league</option>
          {LEAGUE_POINTS_SYSTEMS.map((s) => (
            <option key={s} value={s}>
              {LEAGUE_POINTS_LABEL[s]}
            </option>
          ))}
        </select>
        <p
          className="text-muted"
          style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}
        >
          {system
            ? LEAGUE_POINTS_HELP[system]
            : "The Teams screen shows no league. Pairs already nominated are kept."}
        </p>
      </div>

      {/* Only one system has a bonus, and a box that changes nothing is a
          question the organizer should not have to wonder about. */}
      {system === "holes-and-match" && (
        <div className="field">
          <label htmlFor="league-bonus">Points for winning the match</label>
          <input
            id="league-bonus"
            className="input"
            type="number"
            inputMode="numeric"
            min={0}
            max={18}
            step={1}
            value={bonus}
            disabled={!canEdit || pending || locked}
            onChange={(e) => {
              change("bonus", e.target.value);
            }}
            style={{ maxWidth: 120 }}
          />
        </div>
      )}

      {system !== "" && (
        <div className="field">
          <label htmlFor="league-pairs">
            Pairs per club each week{" "}
            <span className="text-muted">· 0 if it varies</span>
          </label>
          <input
            id="league-pairs"
            className="input"
            type="number"
            inputMode="numeric"
            min={0}
            max={24}
            step={1}
            value={count}
            disabled={!canEdit || pending || locked}
            onChange={(e) => {
              change("count", e.target.value);
            }}
            style={{ maxWidth: 120 }}
          />
          <p
            className="text-muted"
            style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}
          >
            A club that puts up fewer loses the matches it has no pair for. At 0 no
            club is short. Changing the scoring or this number re-scores every week already played.
          </p>
        </div>
      )}

      {system !== "" && !(playoffsHeld && stored.playoffSize === 0) && (
        <div className="field">
          <label htmlFor="league-playoffs">Play-offs</label>
          <select
            id="league-playoffs"
            className="input"
            value={playoffSize}
            disabled={!canEdit || pending || locked}
            onChange={(e) => {
              change("playoffSize", Number(e.target.value) as LeaguePlayoffSize);
            }}
          >
            {LEAGUE_PLAYOFF_SIZES.filter((n) => !playoffsHeld || n === 0 || n === stored.playoffSize).map((n) => (
              <option key={n} value={n}>
                {LEAGUE_PLAYOFF_LABEL[n]}
              </option>
            ))}
          </select>
          <p
            className="text-muted"
            style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}
          >
            {playoffsHeld && playoffSize !== 0 && `${LEAGUE_PLAYOFFS_STAY} `}
            {playoffSize === 0
              ? "The season table is the final word."
              : `The last ${Math.log2(playoffSize) === 1 ? "team round is the final" : `${Math.log2(playoffSize)} team rounds are the play-offs`}, and the table counts only the weeks before. Seeds follow the season table, in the order it is printed; a level play-off meeting is settled on a play-off hole.`}
          </p>
        </div>
      )}

      {system !== "" && (
        <div className="field">
          <label htmlFor="league-absent">{ABSENT_PAIR_SETTING}</label>
          <select
            id="league-absent"
            className="input"
            value={absent}
            disabled={!canEdit || pending || locked}
            onChange={(e) => {
              change("absent", e.target.value as AbsentPairAnswer);
            }}
          >
            {ABSENT_PAIR_ANSWERS.map((a) => (
              <option key={a} value={a}>
                {ABSENT_PAIR_LABEL[a]}
              </option>
            ))}
          </select>
          <p
            className="text-muted"
            style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}
          >
            {ABSENT_PAIR_HELP[absent]}
            {absent !== absentPair && " Weeks already over keep the answer they were played under."}
          </p>
        </div>
      )}

      {error && (
        <p
          role="alert"
          ref={bringIntoView}
          style={{
            margin: "4px 0 0",
            fontSize: 13,
            color: "var(--color-danger)",
          }}
        >
          {error}
        </p>
      )}
      <SeenLine words={seenWords} />
      {saved && (
        <p style={{ margin: "4px 0 0", fontSize: 13 }} className="text-muted">
          Saved.
        </p>
      )}

      {canEdit && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
          {locked && <ScopeLockMark />}
          <button className="btn btn-primary" type="button" disabled={pending || locked} onClick={save}>
            Save league settings
          </button>
        </div>
      )}
    </details>
  );
}
