"use client";
import { useRef, useState, useTransition, type ComponentType, type RefObject } from "react";
import { usePathname } from "next/navigation";
import Link from "@/components/RoomLink";
import { publishToPlayers } from "@/app/actions/tournament";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { warningText, launchRows, type LaunchCheck } from "@/lib/domain/launch-check";
import { LAUNCH_LIST_HEADINGS, type LaunchLists, type PlayersSee } from "@/lib/domain/launch-lists";
import { ALREADY_LAUNCHED } from "@/lib/domain/tournament-status";
import type { PublishLine, PublishLines, PublishStopped } from "@/lib/domain/publish-lines";
import { consoleUrl, type ConsoleMode } from "@/lib/console-url";
import { inWords } from "@/lib/press-in-words";
import { Icon } from "../Icon";
import { RefusalLine } from "../RefusalLine";
import { sayPublished, useDrawOnScreen, useUnsavedDraw } from "../next/publish-draw";
import { useBoxKeyboard } from "./useBoxKeyboard";

const NOTHING_FIXED: LaunchLists["fixed"] = [];

/** What the dialog's summary rows are read from: the tournament as the card or the shell knows it. */
export interface LaunchSummary {
  /** The tournament on screen: the press sends it, and the server refuses it unless it is still the session's. */
  eventId: string;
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
 * WHAT A LOOK IS HANDED (K7 piece H3): the box's words and its presses, with nothing left to work out. The press, the refusal, the
 * draw saved first and the keyboard are this file's, whichever look draws them.
 */
export interface PublishBoxParts {
  /** The dialog's own element: the keyboard is kept inside it, and it takes the focus as it opens. */
  boxRef: RefObject<HTMLDivElement | null>;
  /** The id the dialog is named by. */
  titleId: string;
  summary: LaunchSummary;
  /** The ruled lines (`publishLines`): a label, its answer, where it is changed, and whether it is the line a refusal is about. */
  lines: readonly PublishLine[];
  /** Publish is refused (`publishLines(...).stopped`): the machine's sentence and its way out. The look then draws no Publish. */
  stopped: PublishStopped | null;
  /** Round 1's draw on the screen is saved first; `replaces` when it takes the place of a saved sheet. */
  drawFirst: { replaces: boolean } | null;
  /** Changes on the screen the press does not save (`leavesUnsaved`): how the sentence begins, or null for none. REQUIRED: a look says so. */
  staysUnsaved: string | null;
  /** What becomes fixed (the machine's locks). */
  fixed: LaunchLists["fixed"];
  /** What players see the moment it is pressed. */
  players: readonly PlayersSee[];
  /** Still open, and not stopping you; null when nothing is. */
  open: ({ lead: string } & ReturnType<typeof launchRows>) | null;
  /** What the server said when it refused, or "". */
  refused: string;
  pending: boolean;
  /** An address kept inside the preview the request is in. */
  keep: (href: string) => string;
  /** Not yet, and the backdrop: nothing while a publish is on its way. */
  onShut: () => void;
  /** A link out of the box. */
  onLeave: (e: { preventDefault: () => void }) => void;
  onPublish: () => void;
}

/**
 * THE NEW LOOK, HANDED IN WHOLE (M4 of the code read, 28 Dec 2026): the box and its ruled lines are ONE thing. The look puts
 * today's summary rows away (the overall result, the players, the flights, the rounds) because its lines say them; handed in apart,
 * a look could arrive without lines and those rows would be gone with nothing in their place. There is no way to write that now.
 *
 * The lines, and whether Publish is refused, are the ONE rule's answer (`publishLines`, `domain/publish-lines.ts`), taken whole:
 * a screen writes `{ Box, ...publishLines(facts) }`. This file takes the type only, so the rule is never sent to a browser.
 */
export interface PublishLook extends PublishLines {
  /** The box in the new look (`BoxLook.tsx`), loaded by a screen that is in it. */
  Box: ComponentType<PublishBoxParts>;
}

/**
 * THE PUBLISH DIALOG, lifted out of `LifecycleBar` (R10b) so the dashboard's status card and the shell's press open ONE
 * dialog. S4 (12 Dec 2026): the press takes the tournament live AND publishes every saved tee sheet, and the dialog says which.
 *
 * Without `lists` (the card) it says what setup still has open, then `players`, what players see, then the summary. With them
 * (the shell) it says three things under their own headings (Q2, the Tournament Director), each read from the machine
 * (`launchListsOf`): what becomes fixed, what players see the moment it is pressed, and what is not done yet and not stopping
 * you (left out when empty).
 *
 * THE DRAW ON THE TEE TIMES SCREEN (`publish-draw.ts`): where Round 1's groups are on the screen and not saved, the dialog says
 * so, reads its words from `drawn` (the facts as they will stand), and the press saves them first. A save the server refuses
 * publishes nothing. Where somebody has no group, or the changes are to a later round, the press saves nothing, and the dialog says that instead.
 *
 * Owns its own answer: a press the server refuses is said in the foot with the buttons, which stays put, and the dialog stays.
 * `onClose` is called on Cancel, on a click outside, and after a press that went through; what it did is then said on the screen
 * (`sayPublished`), in the server's words. WHILE A PUBLISH IS ON ITS WAY NOTHING SHUTS IT (Cancel, the backdrop, Escape, a link out):
 * shut, a press that then failed would be said to nobody.
 *
 * THE NEW LOOK IS HANDED IN (`look`, K7 piece H3, 27 Dec 2026): a screen in the card's look loads `PublishBoxLook` with the box and
 * passes it with its lines (`PublishLook`). Absent, which is every screen while `home` is building, the box is today's to the
 * letter. What it is sent that it was not: the look's branch below and the keyboard's rule in a file of its own
 * (`useBoxKeyboard`), the same rule this file held; the look itself and its sheet are not.
 */
export function LaunchConfirm({
  summary,
  launchOpen: asIs,
  lists: listsAsIs = null,
  players: playersAsIs = [],
  drawn = null,
  previewMode = null,
  look = null,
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
  /** What players see, for the card's dialog, which draws no lists (`publishSayingsFor`). */
  players?: readonly PlayersSee[];
  /** The same words as they will stand once Round 1's draw on the screen is saved. */
  drawn?: { stageId: string; launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">; lists: LaunchLists } | null;
  /** The preview the request is in, so a link out of the dialog stays inside it. */
  previewMode?: ConsoleMode | null;
  /** The box in the new look and its ruled lines, handed in together by a screen that is in it. */
  look?: PublishLook | null;
  onClose: () => void;
}) {
  /** What the server said when it refused a launch — shown in the dialog. */
  const [launchRefused, setLaunchRefused] = useState("");
  const [pending, startTransition] = useTransition();
  /**
   * THE KEYBOARD IS IN THE DIALOG WHILE IT IS OPEN, as `SidePanel` does it: focus arrives with it, Tab goes round inside it,
   * Escape is Cancel (not while a publish is on its way), and focus goes back to the press that opened it. The rule is
   * `useBoxKeyboard`'s, shared with the boxes that make the results final in the new look.
   */
  const box = useRef<HTMLDivElement>(null);
  useBoxKeyboard(box, { busy: pending, onShut: onClose });
  /** Cancel, the backdrop, and a link out of the box: none while a publish is on its way. */
  const shut = () => {
    if (!pending) onClose();
  };
  const leave = (e: { preventDefault: () => void }) => {
    if (pending) e.preventDefault();
    else onClose();
  };
  const path = usePathname() ?? "";
  const offered = useDrawOnScreen();
  const draw = offered && drawn && offered.stageId === drawn.stageId ? offered : null;
  const unsaved = useUnsavedDraw();
  /** How the sentence on the changes the press does not save begins, in both looks: Round 1's for somebody with no group, or a later round's. */
  const staysUnsaved = unsaved === null ? null : unsaved === drawn?.stageId ? "Somebody has no group, so publishing" : "Publishing";
  const launchOpen = draw && drawn ? drawn.launchOpen : asIs;
  const lists = listsAsIs && draw && drawn ? drawn.lists : listsAsIs;
  const players = draw && drawn ? drawn.lists.players : playersAsIs;
  const keep = (href: string) => (previewMode ? consoleUrl(href, previewMode) : href);
  const rows = launchOpen ? launchRows(launchOpen.warnings) : { rows: [], alsoOpen: [] };
  const openLead = launchOpen
    ? launchOpen.stepsOpen > 0
      ? `${launchOpen.stepsOpen} of ${launchOpen.steps} setup steps still open — you can publish without ${launchOpen.stepsOpen === 1 ? "it" : "them"}.`
      : "Setup is done — one thing you may still want."
    : "";
  /** The rows of "still open", as both modes draw them: one list, a link each, the rest named inline. */
  const openList = (r: { rows: ReturnType<typeof launchRows>["rows"]; alsoOpen: ReturnType<typeof launchRows>["alsoOpen"] }) => (
    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
      {r.rows.map((w) => (
        <li key={w.says} title={warningText(w)}>
          {w.says} <Link href={keep(w.href)} onClick={leave}>{w.fix}</Link>
          {w.afterLaunch === "unlock" ? " — after publishing, this needs a committee correction first." : " — you can still do this after publishing."}
        </li>
      ))}
      {r.alsoOpen.length > 0 && (
        <li className="launch-also-open">
          Also open:{" "}
          {r.alsoOpen.map((w, i) => (
            <span key={w.href}>
              {i > 0 && " · "}
              <Link href={keep(w.href)} title={warningText(w)} onClick={leave}>{w.screen}</Link>
            </span>
          ))}
        </li>
      )}
    </ul>
  );
  /** The press: the draw on the screen first, then the one publish; what the server answers is said in the foot. Both looks press this. */
  const publish = () =>
    startTransition(async () => {
      setLaunchRefused("");
      const res = await inWords<{ ok: boolean; error?: string; said?: string }>(
        async () => {
          // The draw first, by the screen's own save: refused, nothing is published.
          const saved = draw ? await draw.save() : null;
          if (saved && !saved.ok) return { ok: false, error: saved.error ?? "The tee sheet could not be saved." };
          return publishToPlayers(summary.eventId);
        },
        { not: "Not published", nothingTyped: true, event: summary.eventId },
      );
      if (!res.ok) {
        // A press that never got its answer says the whole of it: after a lost connection "Not published" may be untrue. So
        // does the refusal of one that did go through, pressed again: "Not published. This tournament has already been published".
        const why = res.error ?? "The tournament could not be published.";
        const saysItAll = "failed" in res || why === ALREADY_LAUNCHED;
        setLaunchRefused(saysItAll ? why : `Not published. ${why}`);
        return;
      }
      if (res.said) sayPublished(path, res.said);
      onClose();
    });

  if (look) {
    const { Box, lines, stopped } = look;
    const stillOpen = lists ? lists.open : launchOpen && launchOpen.warnings.length > 0 ? rows : null;
    return (
      <Box
        boxRef={box}
        titleId="launch-dialog-title"
        summary={summary}
        lines={lines}
        stopped={stopped}
        drawFirst={draw ? { replaces: draw.replaces } : null}
        staysUnsaved={staysUnsaved}
        fixed={lists ? lists.fixed : NOTHING_FIXED}
        players={lists ? lists.players : players}
        open={stillOpen ? { lead: openLead, ...stillOpen } : null}
        refused={launchRefused}
        pending={pending}
        keep={keep}
        onShut={() => {
          setLaunchRefused("");
          shut();
        }}
        onLeave={leave}
        onPublish={publish}
      />
    );
  }

  const blockStyle = { margin: "0 0 12px", padding: "10px 12px", fontSize: 13, lineHeight: 1.55, color: "var(--color-text)", background: "var(--color-surface-2)", border: "1px solid var(--color-divider)", borderRadius: 8 } as const;

  return (
    <div className="dialog-backdrop" onClick={shut}>
      {/* ANNOUNCED AS A DIALOG, WHICH IT WAS NOT — see PlayerSignOut for
          the sweep that found it. A backdrop and a centred box with no
          `role` and no `aria-modal` is a modal to everybody except the
          people who most need to be told one has opened, and this is the
          dialog that publishes a tournament. Labelled by its own title so
          the announcement carries the tournament's name. */}
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="launch-dialog-title"
        ref={box}
        tabIndex={-1}
        style={{ outline: "none" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-title" id="launch-dialog-title">Publish “{summary.name}” to players?</div>
        {draw && (
          <p data-draw-saved-first="" style={{ ...blockStyle, fontWeight: 600 }}>
            {draw.replaces
              ? "The draw on your screen is saved first, in place of the tee sheet you saved before, and these are the times players are sent."
              : "The draw on your screen is saved first, and these are the times players are sent."}
          </p>
        )}
        {staysUnsaved && (
          <p data-draw-not-saved="" style={{ ...blockStyle, fontWeight: 600 }}>
            {staysUnsaved} does not save the changes on your screen. To keep them, press Cancel and save them first.
          </p>
        )}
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
        {!lists && players.length > 0 && (
          <section aria-label={LAUNCH_LIST_HEADINGS.players} data-launch-list="players" style={blockStyle}>
            <b>{LAUNCH_LIST_HEADINGS.players}</b>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {players.map((p) => (
                <li key={p.key}>{p.text}</li>
              ))}
            </ul>
          </section>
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
           * The role grant IS real and is kept: `publishToPlayersNow` runs an
           * `account.updateMany` setting every non-staff account to
           * `player`. What was false is the implication that viewing waits
           * on it.
           */}
          Publishing opens scoring and fixes the set-up. After that, one part at a time changes with a committee correction.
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
        <div className="dialog-actions">
          {/* THE REFUSAL, WHERE THE PRESS WAS (2026-10-16). The dialog awaited
              the action and closed whatever it answered, so a launch
              the server refused — a date missing, a round that cannot be
              scored — closed the dialog and changed nothing, in silence.
              IN THE FOOT, WITH THE BUTTONS (19 Dec 2026): the foot stays put while
              the list scrolls, so words above it were below a phone's fold. */}
          <RefusalLine words={launchRefused} style={{ flexBasis: "100%" }} />
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => { setLaunchRefused(""); shut(); }}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={publish}>
            <Icon name="paper-plane-tilt" /> {LAUNCH_WORDS.act}
          </button>
        </div>
      </div>
    </div>
  );
}
