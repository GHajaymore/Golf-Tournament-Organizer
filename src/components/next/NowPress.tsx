"use client";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import Link from "@/components/RoomLink";
import type { LaunchCheck } from "@/lib/domain/launch-check";
import type { LaunchLists } from "@/lib/domain/launch-lists";
import type { NextJob } from "@/lib/domain/event-next";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { nowPressAllowed, nowPressDrawn } from "@/lib/domain/now-press";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import { consoleUrl, type ConsoleMode } from "@/lib/console-url";
import { Icon } from "../Icon";
import { PanelLoading, orNeedsSignal } from "../LazyPanel";
import type { PublishLines } from "@/lib/domain/publish-lines";
import type { LaunchConfirm as LaunchConfirmType, LaunchSummary, PublishLook } from "../launch/LaunchConfirm";

/**
 * THE DIALOG IS LOADED WHEN IT IS PRESSED, NOT WITH THE SHELL. The stepper is drawn on every console screen, and Next sends the
 * scripts of every client component a layout imports to every page under it: statically imported, the dialog (the state machine's
 * lock words, the launch rows) put 41 KB of script on the leaderboard (`weight.spec`). It is fetched by a plain `import()` through
 * LazyPanel's `orNeedsSignal` (no signal, or a tab left across a deploy, says it needs a connection instead of throwing to the error
 * boundary) with `PanelLoading` while it comes. Not `next/dynamic`: its runtime is 2 KB more on every screen and this needs none of it.
 */
const loadDialog = () => orNeedsSignal(() => import("../launch/LaunchConfirm").then((m) => m.LaunchConfirm));
/**
 * THE BOX'S NEW LOOK COMES WITH IT, AND ONLY WHERE THE NEW HOME IS SHOWN (K7, H2 step 3). The layout hands the look's lines
 * (`PublishDialog.box`) only then; without them this is never asked, so a screen of today's is sent nothing of the look, pressed
 * or not. Loaded beside the dialog in the same press, as a part of its own.
 */
const loadLook = (): Promise<PublishLook["Box"] | null> =>
  import("../launch/BoxLook").then(
    ({ PublishBoxLook }) => PublishBoxLook,
    // THE LOOK DID NOT COME (no signal, or a tab left across a deploy): the box is today's, which says everything the look says.
    // It was handed back as "needs a connection" AS the box, and the facts were never drawn (L6 of the code read, 28 Dec 2026).
    () => null,
  );

type Loaded = { Dialog: typeof LaunchConfirmType; Box: PublishLook["Box"] | null };

/** The publish box, loaded when it is first pressed: the dialog, and its look where the lines for one were handed in. */
function usePublishBox(looked: boolean): [Loaded | null, () => void] {
  const [got, setGot] = useState<Loaded | null>(null);
  const load = () => {
    if (!got) void Promise.all([loadDialog(), looked ? loadLook() : null]).then(([Dialog, Box]) => setGot({ Dialog, Box }));
  };
  return [got, load];
}

/** The look as the box takes it: the box and the rule's lines, one hand-in (`PublishLook`), or none. */
const lookOf = (got: Loaded, box: PublishLines | null): PublishLook | null => (got.Box && box ? { Box: got.Box, ...box } : null);

/**
 * The publish box is drawn in the club's own colours, so it is mounted where they are set (`layout.tsx`), not on the bare body.
 * Home's own boxes (the ones that make the results final, and Reopen's) are mounted in the same place, for the same reason.
 */
export const themed = () => document.getElementById("club-theme") ?? document.body;

/**
 * THE PUBLISH BOX IS MOUNTED BY ONE PIECE OF CODE (K7, H2): the Now press, the offer beside a job and Home's Dock all call this.
 * `press` opens it on the screen it was pressed on; `box` is the dialog, in the theme's wrapper, or nothing. Keyed to the screen:
 * the layout is not remounted as she moves, so a dialog left open would cover the screen its own link opens. In the theme's
 * wrapper, never inside the stepper: its container query is layout containment, which would pin the dialog to the strip.
 */
export function usePublishPress(publish: PublishDialog | null, previewMode: ConsoleMode | null): { press: () => void; box: ReactNode } {
  const path = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const [got, load] = usePublishBox(!!publish?.box);
  const confirming = openOn === path;
  const press = () => {
    setOpenOn(path);
    load();
  };
  const box =
    confirming && publish
      ? createPortal(
          got ? <got.Dialog summary={publish.summary} launchOpen={publish.launchOpen} lists={publish.lists} drawn={publish.drawn} previewMode={previewMode} look={lookOf(got, publish.box)} onClose={() => setOpenOn(null)} /> : <PanelLoading />,
          themed(),
        )
      : null;
  return { press, box };
}

/**
 * Where it is drawn: the Home box, the old phone's one-line strip, the desktop rail (RD-15), or the Now line at the phone's foot (RD-16).
 * It dresses the press, never decides it.
 */
export type NowVariant = "primary" | "strip" | "rail" | "line";

const PLAIN: Record<Exclude<NowVariant, "primary">, string> = { strip: "ls-link ls-strip-press", rail: "sh-press", line: "sp-press" };

/** What the publish dialog is drawn from: the dialog's summary, its warnings and its three lists (`launchShellFor`). */
export interface PublishDialog {
  /** The press's own words: the machine's action (`nextAction.label`), which is `LAUNCH_WORDS.act`. */
  label: string;
  summary: LaunchSummary;
  launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  lists: LaunchLists;
  /** The same two, as they will stand once Round 1's draw on the Tee times screen is saved (`publishSayingsFor`). */
  drawn: { stageId: string; launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">; lists: LaunchLists } | null;
  /** The machine's own answer: may it be pressed now, and if not, why and where it is put right (`nextAction`). */
  enabled: boolean;
  refusal: string | null;
  wayOut: { says: string; href: string } | null;
  /**
   * The new look's ruled lines and whether Publish is refused (`publishLinesFor`, worked on the server once): handed in only
   * where the new Home is shown, null on every screen of today's. The rule itself is never sent: this is its answer.
   */
  box: PublishLines | null;
}

/**
 * THE ONE NOW PRESS (navigation slice S2; it replaces `ShellLaunch`, which pressed Launch and nothing else).
 *
 * It draws `job.door`, the event's one next job, and nothing else:
 *
 *   go      a link to the room the job is done in
 *   press   Publish to players: a button that opens the publish dialog in place (`LaunchConfirm`, loaded when pressed)
 *   none    nothing at all
 *
 * WHETHER it is drawn is `nowPressDrawn`'s answer (never the room it points at, never a card that holds the press). It does
 * not move the organizer: the publish action revalidates the layout and the screen they pressed it on is the screen they are on.
 *
 * `primary` is the filled button on the event home; `strip` is the trailing action of the one-line strip in every other room.
 * An archived event's press is disabled and the sentence says why (the stepper is drawn outside `ArchiveReadOnly`).
 */
export function NowPress({
  job,
  variant,
  here,
  homeShown,
  mayPress,
  archived,
  publish,
  previewMode = null,
}: {
  job: NextJob;
  variant: NowVariant;
  /** The screen it is drawn on, read from the router by the stepper. */
  here: string;
  /** The new Home is shown, so the status card hands publishing to this press. */
  homeShown: boolean;
  /** An organizer may publish; staff may follow a link. Told by the layout. */
  mayPress: boolean;
  /** The archive's sentence, or null. */
  archived: string | null;
  /** The dialog's facts, only while the job is publishing. */
  publish: PublishDialog | null;
  /** The preview the request is in; the way out stays inside it. */
  previewMode?: ConsoleMode | null;
}) {
  const keep = useKeepingPreview();
  const { press, box } = usePublishPress(publish, previewMode);
  const door = job.door;
  if (!job.enabled || !job.action) return null;
  if (!nowPressDrawn({ door, here, homeShown })) return null;
  if (!nowPressAllowed({ door, mayPress, publish })) return null;

  const cls = variant === "primary" ? "btn btn-primary ls-now-press" : PLAIN[variant];
  const words = (
    <>
      {(publish && door.kind === "press" ? publish.label : null) ?? job.action} <Icon name={variant === "primary" ? "arrow-right" : "caret-right"} />
    </>
  );

  if (archived) {
    return (
      <span data-now-press="" data-act={door.kind === "press" ? door.act : "go"} data-variant={variant}>
        <button type="button" className={cls} disabled aria-describedby={`now-press-archived-${variant}`}>
          {words}
        </button>
        <span id={`now-press-archived-${variant}`} className="sr-only">
          {archived}
        </span>
      </span>
    );
  }

  if (door.kind === "go") {
    const href = previewMode ? consoleUrl(door.href, previewMode) : keep(door.href);
    return (
      <span data-now-press="" data-act="go" data-variant={variant}>
        <Link href={href} className={cls}>
          {words}
        </Link>
      </span>
    );
  }

  return (
    <span data-now-press="" data-act={door.kind === "press" ? door.act : "go"} data-variant={variant}>
      <button type="button" className={cls} onClick={press}>
        {variant === "primary" && <Icon name="paper-plane-tilt" />} {words}
      </button>
      {box}
    </span>
  );
}

/**
 * PUBLISH TO PLAYERS, OFFERED WHILE IT IS NOT THE NEXT JOB. Publishing is the last stop of Set up, so the job is usually something earlier
 * (the tees, the tee sheet); the machine lets an organizer publish before them (the launch dialog's third list names what is
 * not done and is not stopping her), and the shell has always offered it on every set-up screen. This is that offer, the same
 * button and the same dialog as the Now press, drawn beside the job and never instead of it: refused, a button that does
 * nothing with the machine's refusal beside it and its way out (`RefusedAction`'s shape, one line in the strip).
 */
export function LaunchOffer({
  publish,
  variant,
  previewMode = null,
}: {
  publish: PublishDialog;
  variant: NowVariant;
  previewMode?: ConsoleMode | null;
}) {
  const keep = useKeepingPreview();
  const { press, box } = usePublishPress(publish, previewMode);
  const cls = variant === "primary" ? "btn btn-secondary ls-now-press" : PLAIN[variant];
  const words = (
    <>
      {publish.label} <Icon name={variant === "primary" ? "arrow-right" : "caret-right"} />
    </>
  );
  if (!publish.enabled) {
    const id = `launch-offer-why-${variant}`;
    const out = publish.wayOut ? { says: publish.wayOut.says, href: previewMode ? consoleUrl(publish.wayOut.href, previewMode) : keep(publish.wayOut.href) } : null;
    return (
      <span data-now-press="" data-act="publish" data-variant={variant} data-refused="" className="ls-offer-refused">
        <button type="button" className={cls} aria-disabled="true" aria-describedby={id}>
          {words}
        </button>
        <span id={id} className="ls-reason">
          <span className="ls-reason-text">{publish.refusal ?? LAUNCH_WORDS.refused}</span>{" "}
          {out && (
            <Link href={out.href} className="ls-reason-link">
              {out.says}
            </Link>
          )}
        </span>
      </span>
    );
  }
  return (
    <span data-now-press="" data-act="publish" data-variant={variant}>
      <button type="button" className={cls} onClick={press}>
        {words}
      </button>
      {box}
    </span>
  );
}
