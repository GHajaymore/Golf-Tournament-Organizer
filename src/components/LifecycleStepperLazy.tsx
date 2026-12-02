"use client";
import dynamic from "next/dynamic";
import { orNeedsSignal } from "./LazyPanel";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";

/**
 * THE LIFECYCLE STEPPER, LOADED ONLY WHEN IT IS DRAWN (B180).
 *
 * The console's layout mounts the stepper on every screen, but while its switch is off (`LIFECYCLE_STEPPER_ON`) it draws nothing
 * except under `?stepper=1`. A static import still sent the stepper's script, the state machine behind it and its 9 KB style sheet
 * to every phone on every console screen, the leaderboard among them (`weight.spec.ts`). Made with `next/dynamic` it is its own
 * chunk, fetched, with its style sheet, only by a request whose layout hands it a track. Rendered on the server as before
 * (`ssr` is left on), so the preview's first paint is the same.
 */
const Stepper = dynamic(() => orNeedsSignal(() => import("./LifecycleStepper").then(({ LifecycleStepper }) => LifecycleStepper)));

export function LifecycleStepperLazy({
  track,
  preview = false,
  launchInShell = false,
}: {
  track: LifecycleTrack;
  preview?: boolean;
  /** R10b: Launch is the shell's on this page, so the stepper offers no second way to it (`LifecycleStepper`'s own prop). */
  launchInShell?: boolean;
}) {
  return <Stepper track={track} preview={preview} launchInShell={launchInShell} />;
}
