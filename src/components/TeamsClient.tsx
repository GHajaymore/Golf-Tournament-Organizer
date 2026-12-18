"use client";
import { indexLabel } from "@/lib/domain/handicap-label";
import { useState } from "react";
import { sideAddBlock } from "@/lib/domain/draw-readiness";
import { TeamMatchesControl } from "./TeamMatchesControl";
import { ScopeLockMark } from "./ScopeLockBanner";
import { ConfirmButton } from "./ConfirmButton";
import { RoundPicker } from "./RoundPicker";
import { Icon } from "./Icon";
import { SaveState, useSaveStatus } from "./SaveState";
import { useAction, useCaughtUp } from "./useAction";
import { RescoreWarning } from "./RescoreWarning";
import { SideAllowanceRework } from "./SideAllowanceRework";
import type { SideReworkLine } from "@/lib/domain/best-ball-side-rework";
import {
  createTeam,
  deleteTeam,
  renameTeam,
  addTeamMember,
  removeTeamMember,
  autoDrawTeams,
} from "@/app/actions/teams";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { bringIntoView } from "@/lib/bring-into-view";
import { SIDE_NAME_MAX } from "@/lib/domain/typed-limits";
import { CUP_PAIRS_DOOR } from "@/lib/domain/cup-lineup";
import { playsOffWords, type BestBallAllowanceSaid } from "@/lib/round-allowance";
import Link from "@/components/RoomLink";

export interface TeamMemberRow {
  playerId: string;
  name: string;
  handicap: number;
  /** ghin | manual | none. 'none' is no claimed figure — see indexLabel. */
  handicapSource?: string | null;
  handicapType?: string | null;
  position: number;
  /** What this player's own ball plays off; null where the side shares one ball. */
  playing?: number | null;
  /** Withdrawn or disqualified after the sides were drawn: plays off nothing. */
  withdrawn?: boolean;
}

export interface TeamRow {
  id: string;
  name: string;
  seed: number;
  stageId: string | null;
  members: TeamMemberRow[];
  playingHandicap: number;
}

export interface RoundRow {
  id: string;
  label: string;
  format: string;
}

export interface FormatInfo {
  name: string;
  desc: string;
  min: number;
  max: number;
  sharesOneCard: boolean;
  allowance: number;
  /** What the format recommends, when a committee has overridden it. */
  recommendedAllowance: number;
  allowanceOverridden: boolean;
  /** The per-player shares in force, best player first, or null for a format
   *  that isn't scored by a split at all. */
  shares: number[] | null;
  /** The split the format itself recommends. */
  recommendedShares: number[] | null;
  sharesOverridden: boolean;
  /** How many partners' scores count on a hole, or null for a format that
   *  doesn't aggregate separate balls. */
  countBest: number | null;
  countBestOverridden: boolean;
  /** A Best Ball round's allowance in words, where no one figure is true of every side (`bestBallAllowanceSaid`); null for any other. */
  bestBall: BestBallAllowanceSaid | null;
  maxCountBest: number;
  allowanceIsConvention: boolean;
}

export interface ProblemRow {
  teamId: string;
  teamName: string;
  problem: string;
}

export function TeamsClient({
  rounds,
  activeRoundId,
  format,
  teams,
  problems,
  unassigned,
  matchCount,
  drawsMatches,
  drawnAsNextRound,
  forTheCut = false,
  matchesHere,
  teeTimesHref,
  league = false,
  cup = false,
  locked = false,
  reworks = {},
}: {
  /**
   * EACH SIDE OF THIS ROUND THAT KEEPS A FIGURE OTHER THAN ITS SHAPE'S (Golf Pro check, 10 Dec 2026; F-1515-2), keyed by
   * team: the line, and whether "Re-work this side's allowance" is drawn (`sideReworkLinesFor`). Not behind the sides
   * lock: the press is an allowance change, held only by completion and the rounds rule. The page always passes it; a
   * render test of the rest of the screen may leave it out (no side keeps another figure).
   */
  reworks?: Record<string, SideReworkLine>;
  /**
   * The round draws matches between its sides — a round robin, and nothing
   * else (`generatesPairings`). Required, so a caller says. A stroke-play
   * four-ball was offered "Generate matches" and made matches nobody plays
   * (2026-10-20); a bracket and a single match make their own.
   */
  drawsMatches: boolean;
  /**
   * The round is drawn from the one before it (H7 F1, `drawControlsOf`): by "Draw Round 2's matches", on the same screen as
   * `matchesHere` says, and "Generate matches" is not there as a second press for the same rows. Required, so a caller says.
   */
  drawnAsNextRound: boolean;
  /** A cut comes into the round, so its matches are between the sides that go through. */
  forTheCut?: boolean;
  /**
   * TRUE WHEN "GENERATE MATCHES" IS DRAWN IN THE DRAW SECTION OF TEE TIMES & DRAW INSTEAD (R9b): that screen is shown
   * and builds this round (`matchGeneratorPlace`, the one answer both pages ask). ONE boolean, so the one control is
   * never drawn twice and never by neither. Required, so a caller says; the page sets it from `screensShownFor`.
   */
  matchesHere: boolean;
  /**
   * WHERE TEE TIMES & DRAW IS for this round, already carrying the preview (`keepingPreview`, B114): a viewer in a
   * preview lands on the redesigned screen, not today's. Built by the server page, since a client component cannot read
   * the request. Required, so a caller says.
   */
  teeTimesHref: string;
  /**
   * The sides are locked (the machine's `locks.sides`, drawn above this by
   * `ScopeLockBanner`). Every action here that changes a side refuses it —
   * they THREW until the scoped locks (PR 5a), which took the page down to
   * "Application error" on a live event (swept 2026-09-27); they RETURN the
   * refusal in words now. `busy` below still gates them on it, with a padlock
   * that points at the banner; renaming a side is not behind the lock and
   * stays open.
   */
  locked?: boolean;
  rounds: RoundRow[];
  activeRoundId: string;
  format: FormatInfo;
  teams: TeamRow[];
  problems: ProblemRow[];
  unassigned: { id: string; name: string; handicap: number }[];
  /** Matches already generated for this round. */
  matchCount: number;
  /**
   * The tournament is run as a league, whose sides are nominated and drawn in
   * the League section. The generic draw would pit every pair against every
   * other and the auto-draw would discard the nominations, so neither is
   * offered — `teams.ts` refuses both as well.
   */
  league?: boolean;
  /**
   * The round is a team cup session, whose pairs are its LINEUP: made, changed and removed on Team cup only (H10 F1). The
   * cards are drawn read only, with the sentence above them that the four actions here answer with (`cupPairsRefusal`).
   */
  cup?: boolean;
}) {
  /** A side card with no control on it: its sides have another door. */
  const readOnly = league || cup;
  const { pending, error, setError, run, startTransition } = useAction();
  /**
   * A PRESS REFUSED BY THE LOCK (PR 5a). This screen was drawn before it — the
   * tournament launched in another tab, or setup was locked again — so its
   * controls were live. The refusal is said like any other (the sentence names
   * the reason and the way out), and the screen is drawn again, so the banner
   * arrives and the controls shut rather than inviting a second refused press.
   * The one catch-up (`useCaughtUp`), which also moves focus to the banner (PR 9b).
   */
  const caughtUp = useCaughtUp();
  /** A side's rename refused, said under that side's name. */
  const [nameSaid, setNameSaid] = useState<{ id: string; text: string } | null>(null);
  const saveStatus = useSaveStatus(pending, error || nameSaid);
  /** Anything that changes a side: waiting on a save, or setup locked. */
  const busy = pending || locked;
  const [newName, setNewName] = useState("");
  const [confirmDraw, setConfirmDraw] = useState(false);
  // Said after a draw that also gave the same sides to rounds that had none.
  const [drawNote, setDrawNote] = useState("");
  const [addingTo, setAddingTo] = useState("");
  /**
   * A JOIN TO A SIDE THAT KEEPS ANOTHER FIGURE (Golf Pro check, 10 Dec 2026, owed item 1): the action's one line,
   * said under the side it is about. No press: it says what the side plays and what its shape would.
   */
  const [keptNote, setKeptNote] = useState<{ teamId: string; text: string } | null>(null);
  /** What a side's re-work did, said under that side once its line has gone (the figures agree). */
  const [reworked, setReworked] = useState<{ teamId: string; text: string } | null>(null);

  /**
   * Taking somebody out of a side they have already scored for.
   *
   * Its own body rather than `run`, for the reason `useAction` states: a
   * `needsConfirm` is neither success nor refusal, it is the server asking a
   * question, and `run` would print it as "Couldn't save that." The two draw
   * actions above are here for exactly the same reason.
   *
   * Keyed by player rather than a bare boolean, because a side has several
   * members and the question has to appear against the one it is about.
   */
  const [confirmRemove, setConfirmRemove] = useState<{
    teamId: string;
    playerId: string;
    name: string;
    cards: number;
  } | null>(null);

  const removeMember = (teamId: string, playerId: string, name: string, force: boolean) => {
    setError("");
    // The line spoke of the side's size at the join; a removal changes it.
    setKeptNote(null);
    startTransition(async () => {
      const res = caughtUp(await removeTeamMember(teamId, playerId, force));
      if (res.needsConfirm) {
        setConfirmRemove({ teamId, playerId, name, cards: res.cards ?? 1 });
        return;
      }
      setConfirmRemove(null);
      if (!res.ok) setError(res.error ?? "Couldn't save that.");
    });
  };

  const draw = (replace: boolean) => {
    setError("");
    startTransition(async () => {
      const res = caughtUp(await autoDrawTeams(activeRoundId, replace));
      if (res.needsConfirm) {
        setConfirmDraw(true);
        return;
      }
      setConfirmDraw(false);
      if (!res.ok) setError(res.error ?? "Couldn't save that.");
      setDrawNote(
        res.ok && res.alsoRounds
          ? `The same sides were given to ${res.alsoRounds === 1 ? "the other round" : `the other ${res.alsoRounds} rounds`} in this format, which had none.`
          : "",
      );
    });
  };

  const sizeText =
    format.min === format.max ? `${format.min} players` : `${format.min}–${format.max} players`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* What this format actually is, so nobody has to remember. */}
      <div className="card elev-sm" style={{ gap: 10 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span className="card-title" style={{ fontSize: 15 }}>{format.name}</span>
          <span className="tag tag-outline">{sizeText} a side</span>
          <span className="tag tag-neutral">
            {format.sharesOneCard ? "One ball per side" : "Everyone plays their own ball"}
          </span>
          {/* Correct as a literal today, because this component is only
              rendered on /teams — and wrong the day it is rendered anywhere
              else, which is exactly how the pot card came to send a fourball's
              organizer to the club's money screen. */}
          <RoundPicker
            rounds={rounds.map((r) => ({ stageId: r.id, label: r.label }))}
            activeStageId={activeRoundId}
            style={{ marginLeft: "auto", maxWidth: 280 }}
          />
        </div>
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>{format.desc}</p>

        {/* Handicaps, the split and how many balls count moved onto the round
            card in Rounds & formats. They are settings of the round, and this
            screen had its own round selector — so the same round was being
            configured in two places, neither mentioning the other. */}
        {/* WHAT THE SIDES ACTUALLY PLAY OFF, said once (2026-10-08). This
            read "Handicap allowance 25% · split 25 / 20 / 15 / 10" for a
            scramble — two figures, of which only the split was in force.
            `sidePlayingHandicap`'s order decides which: a committee's own
            split, then a flat figure, then the format's split. */}
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {format.shares && (format.sharesOverridden || !format.allowanceOverridden) ? (
            <>
              Handicap split <b style={{ color: "var(--color-text)" }}>{format.shares.join(" / ")}</b>
            </>
          ) : format.bestBall ? (
            <>
              Handicap allowance <b style={{ color: "var(--color-text)" }}>{format.bestBall.figure}</b>
              {format.bestBall.rest.replace(/\.$/, "")}
            </>
          ) : (
            <>
              Handicap allowance <b style={{ color: "var(--color-text)" }}>{format.allowance}%</b>
              {format.sharesOneCard ? " of the combined handicaps" : ""}
            </>
          )}
          {format.countBest !== null ? ` · best ${format.countBest} of ${format.max}` : ""}
          {" — set on "}
          <Link href="/stages">Rounds &amp; formats</Link>.
        </p>
        {/* A match, where everyone plays their own ball: the strokes are the
            difference from the lowest of the four (Rules of Handicapping, Appendix C). */}
        {drawsMatches && !format.sharesOneCard && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            In a match, strokes come off the lowest of the four.
          </p>
        )}
      </div>

      {problems.length > 0 && (
        <div className="card elev-sm" style={{ gap: 6, borderLeft: "3px solid var(--color-danger)" }}>
          <span className="card-title" style={{ fontSize: 14 }}>
            {problems.length === 1 ? "One side isn't ready" : `${problems.length} sides aren't ready`}
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Better to fix now than on the first tee.
          </p>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13 }}>
            {problems.map((p) => (
              <li key={p.teamId}>{p.teamName} {p.problem}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Brought into view when it appears: a press low on the page (a side's
          Remove, its Add player) is answered up here, so the answer comes to
          where the person is looking. */}
      {error && (
        <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
      {drawNote && !error && (
        <p className="text-muted" role="status" style={{ fontSize: 13, margin: 0 }}>
          {drawNote}
        </p>
      )}

      {league && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          This tournament is run as a league. Each club nominates or withdraws its pairs, and the week is drawn,
          in the League section below.
        </p>
      )}

      {cup && (
        <p data-cup-pairs="" style={{ fontSize: 14, margin: 0 }}>
          {CUP_PAIRS_DOOR}{" "}
          <Link href="/cup" style={{ display: "inline-block", minHeight: 44, lineHeight: "44px" }}>Open Team cup</Link>
        </p>
      )}

      {!readOnly && confirmDraw && (
        <div className="card elev-sm" style={{ gap: 8, borderLeft: "3px solid var(--color-accent)" }}>
          <span className="card-title" style={{ fontSize: 14 }}>Replace the existing sides?</span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            This round already has teams. Drawing again discards them and starts over.
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => draw(true)}>
              Replace and redraw
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmDraw(false)}>
              Keep them
            </button>
          </div>
        </div>
      )}

      {!readOnly && (<>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
        {locked && <ScopeLockMark />}
        <div className="field" style={{ flex: 1, minWidth: 200 }}>
          <label htmlFor="teams-new-name">Add a team</label>
          <input
            id="teams-new-name"
            className="input"
            value={newName}
            maxLength={SIDE_NAME_MAX}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. The Slicers"
            onKeyDown={(e) => {
              if (e.key === "Enter" && newName.trim() && !busy) {
                // The typed name is cleared only once the side exists: a refusal keeps it (panel on 5a).
                run(async () => caughtUp(await createTeam(newName, activeRoundId)), () => setNewName(""));
              }
            }}
          />
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy || !newName.trim()}
          onClick={() => run(async () => caughtUp(await createTeam(newName, activeRoundId)), () => setNewName(""))}
        >
          <Icon name="plus" /> Add team
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => draw(false)}>
          <Icon name="shuffle" /> Draw sides automatically
        </button>
        {/* A side's name saves when its box is left, and a player when picked —
            said here, as self-saving controls do. */}
        <SaveState status={saveStatus} />
      </div>

      {drawsMatches && drawnAsNextRound && (
        <p data-drawn-as-next-round="" className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {forTheCut ? "This round is for the sides that make the cut, once the round before is finished. " : ""}
          Draw its matches on{" "}
          <a href={matchesHere ? teeTimesHref : `/stages?round=${activeRoundId}`} style={{ display: "inline-block", minHeight: 48 }}>
            {matchesHere ? <>Tee times &amp; draw</> : <>Rounds &amp; formats</>}
          </a>
          .
        </p>
      )}
      {drawsMatches && !drawnAsNextRound && matchesHere && (
        <p data-matches-moved="" className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          Generate matches is in the draw section of{" "}
          <a href={teeTimesHref} style={{ display: "inline-block", minHeight: 48 }}>
            Tee times &amp; draw
          </a>
          .
        </p>
      )}
      {drawsMatches && !drawnAsNextRound && !matchesHere && (
        <TeamMatchesControl roundId={activeRoundId} matchCount={matchCount} sideCount={teams.length} locked={locked} otherBusy={pending} />
      )}
      <p className="text-muted" style={{ fontSize: 13, margin: "-8px 0 0" }}>
        An automatic draw balances the sides by handicap, pairing stronger players with weaker ones —
        otherwise a field with a wide spread is decided at registration rather than on the course.
      </p>
      </>)}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
        {teams.map((t) => {
          const short = t.members.length < format.min;
          // Why "Add player" is dead, if it is. Three reasons shared one
          // disabled attribute and none of them was on the screen.
          const addBlock = sideAddBlock({
            sideSize: t.members.length,
            max: format.max,
            unassignedCount: unassigned.length,
            formatName: format.name,
          });
          return (
            <div key={t.id} className="card elev-sm" style={{ gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {/* THE NAME, EDITABLE IN PLACE.

                    `renameTeam` was written with the rest of these and reached
                    from nothing, so a club stuck with the generated "Team 3"
                    had one way to get "The Wanderers": delete the side and
                    build it again, re-adding every member. Found by the
                    reachability guard (#339).

                    An input rather than a button-and-dialog, because a name is
                    a name — and committed on blur, like the stake box on the
                    pots screen, so there is nothing extra to press. A blank is
                    refused by the action and the old name stays on screen,
                    which is the right way round: the side never loses its
                    name to a stray keystroke. */}
                {cup ? (
                  <span className="card-title" style={{ fontSize: 14, flex: 1, minWidth: 0 }}>{t.name}</span>
                ) : (
                <input
                  className="input card-title"
                  aria-label={`Name of ${t.name}`}
                  defaultValue={t.name}
                  maxLength={SIDE_NAME_MAX}
                  disabled={pending}
                  style={{ fontSize: 14, flex: 1, minWidth: 0, minHeight: 44, padding: "4px 8px" }}
                  onKeyDown={leaveOnEnter}
                  onBlur={(e) => {
                    const box = e.target;
                    const next = box.value.trim();
                    setNameSaid(null);
                    setError("");
                    if (!next || next === t.name) {
                      box.value = t.name;
                      return;
                    }
                    // A refusal is said under THIS side's name, not at the head of the
                    // screen, and the box goes back to the name it has.
                    startTransition(async () => {
                      const res = await renameTeam(t.id, next);
                      if (!res.ok) {
                        setNameSaid({ id: t.id, text: res.error ?? "That name didn't save." });
                        box.value = t.name;
                      }
                    });
                  }}
                />
                )}
                {/* Says what the number IS. It rendered as a bare "14" beside
                    the side's name with its meaning in a `title` — a number
                    with no label, on a screen whose whole subject is handicaps,
                    explained only to a mouse. */}
                {/* WHAT A PLAYER TAKES STROKES FROM (J23). A side that shares one
                    ball plays off the side's figure; where everyone plays their
                    own ball there is no side figure to play off, so each
                    partner's own is said, in the order the names are listed. */}
                {format.sharesOneCard ? (
                  <span className="tag tag-neutral">Plays off {t.playingHandicap}</span>
                ) : (
                  playsOffWords(t.members.map((m) => (m.withdrawn ? null : m.playing))) && (
                    <span className="tag tag-neutral">
                      Plays off {playsOffWords(t.members.map((m) => (m.withdrawn ? null : m.playing)))}
                    </span>
                  )
                )}
                {/* The side and its whole membership. Removing one PLAYER from
                    a side, below, is left on one tap — that is re-added in a
                    tap too, and a confirmation on it would be noise. */}
                {/* One padlock per side, not one per control on it: the side's
                    Remove, its members' remove and Add player shut together. */}
                {/* A LEAGUE'S SIDE CARD IS READ-ONLY (B115b): a pair has one door, the League section (nominate,
                    withdraw). `deleteTeam`, `addTeamMember` and `removeTeamMember` refuse a league, so none is offered. */}
                {!readOnly && locked && <ScopeLockMark />}
                {!readOnly && (
                  <ConfirmButton
                    title="Remove team"
                    confirmLabel="Remove the team"
                    disabled={busy}
                    onConfirm={() => run(async () => caughtUp(await deleteTeam(t.id)))}
                  />
                )}
              </div>
              {nameSaid?.id === t.id && (
                <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
                  {nameSaid.text}
                </p>
              )}

              {t.members.length === 0 ? (
                <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>Nobody on this side yet.</p>
              ) : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
                  {t.members.map((m) => (
                    <li key={m.playerId} style={{ fontSize: 13 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ flex: 1 }}>{m.name}</span>
                        <span className="text-muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {indexLabel(m)}
                        </span>
                        {!readOnly && (
                          <button
                            type="button"
                            className="btn btn-icon"
                            title={`Remove ${m.name}`}
                            disabled={busy}
                            onClick={() => removeMember(t.id, m.playerId, m.name, false)}
                          >
                            <Icon name="x" />
                          </button>
                        )}
                      </div>
                      {/* Against the member it is about, not at the foot of the
                          side — a side has several people and the question is
                          about one of them. */}
                      {confirmRemove?.teamId === t.id && confirmRemove.playerId === m.playerId && (
                        <RescoreWarning
                          cards={confirmRemove.cards}
                          headline={`${confirmRemove.name} has already returned a card for this side.`}
                          consequence="Their card stays in the database but stops counting, so this side's score changes. Nothing tells the players."
                          keepLabel="leave the side as it is"
                          confirmLabel="Remove them anyway"
                          pending={pending}
                          onConfirm={() => removeMember(t.id, m.playerId, m.name, true)}
                          onCancel={() => setConfirmRemove(null)}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {reworks[t.id] && (
                <SideAllowanceRework
                  key={reworks[t.id].line}
                  teamId={t.id}
                  stageId={activeRoundId}
                  line={reworks[t.id].line}
                  offered={reworks[t.id].offered}
                  onDone={(text) => {
                    setKeptNote(null);
                    setReworked(text ? { teamId: t.id, text } : null);
                  }}
                />
              )}
              {reworked?.teamId === t.id && !reworks[t.id] && (
                <p className="text-muted" role="status" style={{ fontSize: 13, margin: 0 }}>
                  {reworked.text}
                </p>
              )}

              {/* The join's own line, where the side's row does not already state it (it does while the figures differ). */}
              {keptNote?.teamId === t.id && !reworks[t.id] && (
                <p className="text-muted" role="status" style={{ fontSize: 13, margin: 0 }}>
                  {keptNote.text}
                </p>
              )}

              {short && (
                <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                  Needs {format.min - t.members.length} more.
                </p>
              )}

              {readOnly ? null : addingTo === t.id ? (
                <select
                  className="input"
                  autoFocus
                  // Named for the side it adds to: it had no label at all, so a
                  // screen reader announced a bare list of players.
                  aria-label={`Add a player to ${t.name}`}
                  value=""
                  onChange={(e) => {
                    const playerId = e.target.value;
                    if (playerId)
                      run(async () => {
                        const res = caughtUp(await addTeamMember(t.id, playerId));
                        setKeptNote(res.ok && res.keptFigure ? { teamId: t.id, text: res.keptFigure } : null);
                        return res;
                      });
                    setAddingTo("");
                  }}
                  onBlur={() => setAddingTo("")}
                >
                  <option value="">Choose a player…</option>
                  {unassigned.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({indexLabel(p)})</option>
                  ))}
                </select>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || !!addBlock}
                    onClick={() => setAddingTo(t.id)}
                  >
                    <Icon name="user-plus" /> Add player
                  </button>
                  {/* The reason, on the card. This button carried three
                      conditions in one `disabled` and explained none of them,
                      so an organizer looking at a full four-ball could not tell
                      whether the side was full or the field was exhausted. The
                      same defect the Generate matches button on this very
                      screen was fixed for earlier. */}
                  {addBlock && (
                    <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.45 }}>
                      {addBlock.problem}
                    </p>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {unassigned.length > 0 && (
        <div className="card elev-sm" style={{ gap: 6 }}>
          <span className="card-title" style={{ fontSize: 14 }}>
            Not on a side yet ({unassigned.length})
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {unassigned.map((p) => p.name).join(", ")}
          </p>
        </div>
      )}
    </div>
  );
}
