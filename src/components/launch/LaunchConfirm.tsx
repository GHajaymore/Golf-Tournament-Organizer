"use client";
import { useState, useTransition } from "react";
import Link from "@/components/RoomLink";
import { launchTournament } from "@/app/actions/tournament";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { LAUNCH_DOES, VISIBILITY_IS_ELSEWHERE } from "@/lib/domain/lifecycle-state";
import { warningText, launchRows, type LaunchCheck } from "@/lib/domain/launch-check";
import { LAUNCH_LIST_HEADINGS, type LaunchLists } from "@/lib/domain/launch-lists";
import { consoleUrl, type ConsoleMode } from "@/lib/console-url";
import { Icon } from "../Icon";

/** What the dialog's summary rows are read from: the tournament as the card or the shell knows it. */
export interface LaunchSummary {
  name: string;
  dates: string;
  course: string;
  /** The overall result in words — `overallResultLabel`, e.g. "Stableford points". */
  overall: string;
  players: number;
  flights: number;
  rounds: number;
}

/**
 * THE LAUNCH DIALOG, lifted out of `LifecycleBar` (R10b) so the dashboard's status card and the shell's Launch press ONE
 * dialog. The first commit moved it with no change of behaviour; `lists` is what the shell adds.
 *
 * Without `lists` it is the dialog as it was: what setup still has open, first, then the summary. With them it says three
 * things under their own headings (Q2, the Tournament Director), each read from the machine (`launchListsOf`): what becomes
 * fixed, what players see the moment it is pressed, and what is not done yet and not stopping you (left out when empty).
 *
 * Owns its own answer: a launch the server refuses is said under the button, where the press was, and the dialog stays.
 * `onClose` is called on Cancel, on a click outside, and after a launch that went through.
 */
export function LaunchConfirm({
  summary,
  launchOpen,
  lists = null,
  previewMode = null,
  onClose,
}: {
  summary: LaunchSummary;
  /**
   * What setup still has open that does not stop a launch — no tee sheet, no
   * money answer, no flights (`launchCheck`, the setup flow's own steps). Said
   * in the launch dialog, plain text, before the organizer presses (gap G3,
   * 2026-10-31). Refusals disable the button instead; these never do.
   */
  launchOpen?: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  /** The three lists (`launchListsOf`); absent, the dialog is the card's own. */
  lists?: LaunchLists | null;
  /** The preview the request is in, so a link out of the dialog stays inside it. */
  previewMode?: ConsoleMode | null;
  onClose: () => void;
}) {
  /** What the server said when it refused a launch — shown in the dialog. */
  const [launchRefused, setLaunchRefused] = useState("");
  const [pending, startTransition] = useTransition();
  const keep = (href: string) => (previewMode ? consoleUrl(href, previewMode) : href);
  const rows = launchOpen ? launchRows(launchOpen.warnings) : { rows: [], alsoOpen: [] };
  const openLead = launchOpen
    ? launchOpen.stepsOpen > 0
      ? `${launchOpen.stepsOpen} of ${launchOpen.steps} setup steps still open — you can launch without ${launchOpen.stepsOpen === 1 ? "it" : "them"}.`
      : "Setup is done — one thing you may still want."
    : "";
  /** The rows of "still open", as both modes draw them: one list, a link each, the rest named inline. */
  const openList = (r: { rows: ReturnType<typeof launchRows>["rows"]; alsoOpen: ReturnType<typeof launchRows>["alsoOpen"] }) => (
    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
      {r.rows.map((w) => (
        <li key={w.says} title={warningText(w)}>
          {w.says} <Link href={keep(w.href)} onClick={onClose}>{w.fix}</Link>
          {w.afterLaunch === "unlock" ? " — after launch, this needs a committee correction first." : " — you can still do this after launch."}
        </li>
      ))}
      {r.alsoOpen.length > 0 && (
        <li className="launch-also-open">
          Also open:{" "}
          {r.alsoOpen.map((w, i) => (
            <span key={w.href}>
              {i > 0 && " · "}
              <Link href={keep(w.href)} title={warningText(w)} onClick={onClose}>{w.screen}</Link>
            </span>
          ))}
        </li>
      )}
    </ul>
  );
  const blockStyle = { margin: "0 0 12px", padding: "10px 12px", fontSize: 13, lineHeight: 1.55, color: "var(--color-text)", background: "var(--color-surface-2)", border: "1px solid var(--color-divider)", borderRadius: 8 } as const;

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      {/* ANNOUNCED AS A DIALOG, WHICH IT WAS NOT — see PlayerSignOut for
          the sweep that found it. A backdrop and a centred box with no
          `role` and no `aria-modal` is a modal to everybody except the
          people who most need to be told one has opened, and this is the
          dialog that launches a tournament. Labelled by its own title so
          the announcement carries the tournament's name. */}
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="launch-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-title" id="launch-dialog-title">Launch “{summary.name}”?</div>
        {lists ? (
          <div data-launch-lists>
            {/* 1. WHAT BECOMES FIXED, from the machine's own locks (`launchListsOf`). */}
            {lists.fixed.length > 0 && (
              <section aria-label={LAUNCH_LIST_HEADINGS.fixed} data-launch-list="fixed" style={blockStyle}>
                <b>{LAUNCH_LIST_HEADINGS.fixed}</b>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                  {lists.fixed.map((f) => (
                    <li key={f.scope}>
                      <span style={{ fontWeight: 600 }}>{f.label}</span>
                      {f.says && <> — {f.says}</>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {/* 2. WHAT PLAYERS SEE THE MOMENT IT IS PRESSED. */}
            <section aria-label={LAUNCH_LIST_HEADINGS.players} data-launch-list="players" style={blockStyle}>
              <b>{LAUNCH_LIST_HEADINGS.players}</b>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {lists.players.map((p) => (
                  <li key={p.key}>{p.text}</li>
                ))}
              </ul>
            </section>
            {/* 3. NOT DONE YET, AND NOT STOPPING YOU — left out when there is nothing open. */}
            {lists.open && (
              <section aria-label={LAUNCH_LIST_HEADINGS.open} data-launch-list="open" className="launch-warnings" style={blockStyle}>
                <b>{LAUNCH_LIST_HEADINGS.open}</b>
                {launchOpen && <div className="text-muted">{openLead}</div>}
                {openList(lists.open)}
              </section>
            )}
          </div>
        ) : (
          /* WHAT SETUP STILL HAS OPEN (gap G3, 2026-10-31), first, and in a block
             of its own rather than inside `.dialog-body`: that one is dimmed, and
             these have to read in sunlight. At most three rows; a fourth and on
             is counted on the third. */
          launchOpen &&
          launchOpen.warnings.length > 0 && (
            <section className="launch-warnings" aria-label="Still open" style={blockStyle}>
              <b>{openLead}</b>
              {openList(rows)}
            </section>
          )
        )}
        <div className="dialog-body">
          {/**
           * THE THIRD COPY OF A CLAIM THAT WAS MEASURED FALSE, and the one
           * nobody swept for.
           *
           * This read: "Once launched, registered participants receive
           * Player access and can view their schedule, matches,
           * scorecards, leaderboard and tournament information."
           *
           * `lifecycle-state.ts` records the measurement that killed that
           * sentence on two other screens — 2026-09-11, signed in as a
           * player on a tournament whose status was `draft`: `/me`
           * rendered, `/me/board` rendered the standings, `/me/card`
           * rendered a full scorecard offering "Certify my card". What a
           * player may see is decided by `canSeeLeaderboard`, which reads
           * `leaderboardVisibility` and nothing else.
           *
           * The sweep that fixed the other two listed the two files it
           * knew about, so this survived in the one place the claim
           * actually costs something — the dialog an organizer reads while
           * deciding to press the button. Sweep the class, not the
           * instance; the test now sweeps this file too.
           *
           * The role grant IS real and is kept: `launchTournament` runs an
           * `account.updateMany` setting every non-staff account to
           * `player`. What was false is the implication that viewing waits
           * on it.
           */}
          Every non-staff account gets the Player role. {LAUNCH_DOES}{" "}
          {VISIBILITY_IS_ELSEWHERE}
          <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
            {[
              ["Dates", summary.dates || "—"],
              ["Course", summary.course || "—"],
              /**
               * "Overall result", not "Format", and this is the row where
               * the old word did the most damage: it sat two lines above
               * "Rounds", so a tournament with eleven of them read
               * "Format: Stroke play / Rounds: 11" — one coarse word
               * contradicting the count directly beneath it.
               *
               * Same name as the control on Tournament details that sets
               * it, so there is one name for one thing.
               */
              ["Overall result", summary.overall],
              ["Registered players", String(summary.players)],
              ["Flights", String(summary.flights)],
              ["Rounds", String(summary.rounds)],
            ].map(([k, v]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, borderBottom: "1px solid var(--color-divider)", paddingBottom: 4 }}>
                <span className="text-muted">{k}</span>
                <span style={{ fontWeight: 500 }}>{v}</span>
              </div>
            ))}
          </div>
        </div>
        {/* THE REFUSAL, WHERE THE PRESS WAS (2026-10-16). The dialog awaited
            `launchTournament` and closed whatever it answered, so a launch
            the server refused — a date missing, a round that cannot be
            scored — closed the dialog and changed nothing, in silence. */}
        {launchRefused && (
          <p role="alert" style={{ fontSize: 13, margin: "0 0 10px", lineHeight: 1.55, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> Not launched. {launchRefused}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={() => { setLaunchRefused(""); onClose(); }}>Cancel</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                setLaunchRefused("");
                const res = await launchTournament();
                if (res && !res.ok) {
                  setLaunchRefused(res.error ?? "The tournament could not be launched.");
                  return;
                }
                onClose();
              })
            }
          >
            <Icon name="rocket-launch" /> {LAUNCH_WORDS.act}
          </button>
        </div>
      </div>
    </div>
  );
}
