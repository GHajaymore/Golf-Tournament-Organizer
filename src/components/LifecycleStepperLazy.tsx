"use client";
import dynamic from "next/dynamic";
import { orNeedsSignal } from "./LazyPanel";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import type { StepperPress } from "./LifecycleStepper";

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
  press,
}: {
  track: LifecycleTrack;
  preview?: boolean;
  /** What the Now press needs from the server: who may press, the archive, the publish dialog's facts (`StepperPress`). */
  press: StepperPress;
}) {
  return <Stepper track={track} preview={preview} press={press} />;
}
