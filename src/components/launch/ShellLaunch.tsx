"use client";
import { useState } from "react";
import { usePathname } from "next/navigation";
import type { LaunchCheck } from "@/lib/domain/launch-check";
import type { LaunchLists } from "@/lib/domain/launch-lists";
import type { NextAction } from "@/lib/domain/tournament-status";
import { consoleUrl, type ConsoleMode } from "@/lib/console-url";
import { Icon } from "../Icon";
import { RefusedAction } from "../RefusedAction";
import { LaunchConfirm, type LaunchSummary } from "./LaunchConfirm";

/**
 * LAUNCH, IN THE SHELL (R10b; Q2, the Tournament Director): the one Launch control on every set-up screen while Home is shown,
 * drawn by the console's layout under the stepper. The dashboard's status card draws none then (`LifecycleBar`'s
 * `launchHere`), so a page holds exactly one.
 *
 * It presses what the card presses: `launchTournament`, through `LaunchConfirm`, and the machine's own refusal. A launch the
 * machine refuses is drawn refused in place with its way out (`RefusedAction`, the machine's `nextAction.disabledBecause` and
 * `wayOut`); the press the page could not foresee is said under the button inside the dialog. It does not move the organizer:
 * the action revalidates the layout and the screen they pressed it on is still the screen they are on.
 */
export function ShellLaunch({
  action,
  summary,
  launchOpen,
  lists,
  previewMode = null,
}: {
  /** The machine's next action while setting up: always a launch, enabled or refused. */
  action: NextAction;
  summary: LaunchSummary;
  launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  lists: LaunchLists;
  /** The preview the request is in; the way out stays inside it. */
  previewMode?: ConsoleMode | null;
}) {
  // Keyed to the screen: the layout is not remounted as she moves, so a dialog left open would cover the screen its own link opens.
  const path = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const confirming = openOn === path;
  const wayOut = action.wayOut && previewMode ? { ...action.wayOut, href: consoleUrl(action.wayOut.href, previewMode) } : action.wayOut;
  return (
    <div data-shell-launch style={{ margin: "0 0 14px" }}>
      {action.enabled ? (
        <button type="button" className="btn btn-primary" onClick={() => setOpenOn(path)}>
          <Icon name="rocket-launch" /> {action.label}
        </button>
      ) : (
        <RefusedAction label={action.label} icon="rocket-launch" reason={action.disabledBecause ?? ""} wayOut={wayOut} />
      )}
      {confirming && (
        <LaunchConfirm summary={summary} launchOpen={launchOpen} lists={lists} previewMode={previewMode} onClose={() => setOpenOn(null)} />
      )}
    </div>
  );
}
