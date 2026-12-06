"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import Link from "@/components/RoomLink";
import type { LaunchCheck } from "@/lib/domain/launch-check";
import type { LaunchLists } from "@/lib/domain/launch-lists";
import type { NextJob } from "@/lib/domain/event-next";
import { nowPressDrawn } from "@/lib/domain/now-press";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import { consoleUrl, type ConsoleMode } from "@/lib/console-url";
import { Icon } from "../Icon";
import { PanelLoading, orNeedsSignal } from "../LazyPanel";
import type { LaunchConfirm as LaunchConfirmType, LaunchSummary } from "../launch/LaunchConfirm";

/**
 * THE DIALOG IS LOADED WHEN IT IS PRESSED, NOT WITH THE SHELL. The stepper is drawn on every console screen, and Next sends the
 * scripts of every client component a layout imports to every page under it: statically imported, the dialog (the state machine's
 * lock words, the launch rows) put 41 KB of script on the leaderboard (`weight.spec`). It is fetched by a plain `import()` through
 * LazyPanel's `orNeedsSignal` (no signal, or a tab left across a deploy, says it needs a connection instead of throwing to the error
 * boundary) with `PanelLoading` while it comes. Not `next/dynamic`: its runtime is 2 KB more on every screen and this needs none of it.
 */
const loadDialog = () => orNeedsSignal(() => import("../launch/LaunchConfirm").then((m) => m.LaunchConfirm));

/** What the publish dialog is drawn from: the dialog's summary, its warnings and its three lists (`launchShellFor`). */
export interface PublishDialog {
  /** The press's own words: the machine's action (`nextAction.label`), which says "Launch tournament" until S4 renames the act. */
  label: string;
  summary: LaunchSummary;
  launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  lists: LaunchLists;
}

/**
 * THE ONE NOW PRESS (navigation slice S2; it replaces `ShellLaunch`, which pressed Launch and nothing else).
 *
 * It draws `job.door`, the event's one next job, and nothing else:
 *
 *   go      a link to the room the job is done in
 *   press   Publish to players: a button that opens the launch dialog in place (`LaunchConfirm`, loaded when pressed)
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
  preview = false,
}: {
  job: NextJob;
  variant: "primary" | "strip";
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
  /** A preview drawn by the switch: links keep it on. */
  preview?: boolean;
}) {
  // Keyed to the screen: the layout is not remounted as she moves, so a dialog left open would cover the screen its own link opens.
  const path = usePathname();
  const keep = useKeepingPreview(preview);
  const [openOn, setOpenOn] = useState<string | null>(null);
  const [Dialog, setDialog] = useState<typeof LaunchConfirmType | null>(null);
  const confirming = openOn === path;
  const door = job.door;
  if (!job.enabled || !job.action) return null;
  if (!nowPressDrawn({ door, here, homeShown })) return null;
  if (door.kind === "press" && (!publish || !mayPress)) return null;
  if (door.kind === "go" && !mayPress) return null;

  const cls = variant === "primary" ? "btn btn-primary ls-now-press" : "ls-link ls-strip-press";
  const words = (
    <>
      {(publish && door.kind === "press" ? publish.label : null) ?? job.action} <Icon name={variant === "primary" ? "arrow-right" : "caret-right"} />
    </>
  );

  if (archived) {
    return (
      <span data-now-press="" data-act={door.kind === "press" ? door.act : "go"} data-variant={variant}>
        <button type="button" className={cls} disabled aria-describedby="now-press-archived">
          {words}
        </button>
        <span id="now-press-archived" className="sr-only">
          {archived}
        </span>
      </span>
    );
  }

  if (door.kind === "go") {
    const href = previewMode ? consoleUrl(door.href, previewMode) : keep(door.href);
    return (
      <span data-now-press="" data-act={door.kind === "press" ? door.act : "go"} data-variant={variant}>
        <Link href={href} className={cls}>
          {words}
        </Link>
      </span>
    );
  }

  const press = () => {
    setOpenOn(path);
    if (!Dialog) void loadDialog().then((C) => setDialog(() => C));
  };
  return (
    <span data-now-press="" data-act={door.kind === "press" ? door.act : "go"} data-variant={variant}>
      <button type="button" className={cls} onClick={press}>
        {variant === "primary" && <Icon name="paper-plane-tilt" />} {words}
      </button>
      {/* In the body, never inside the stepper: its container query is layout containment, which would pin the dialog to the strip. */}
      {confirming &&
        publish &&
        createPortal(
          Dialog ? <Dialog summary={publish.summary} launchOpen={publish.launchOpen} lists={publish.lists} previewMode={previewMode} onClose={() => setOpenOn(null)} /> : <PanelLoading />,
          document.body,
        )}
    </span>
  );
}
