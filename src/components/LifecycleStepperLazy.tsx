"use client";
import dynamic from "next/dynamic";
import "./lifecycle-stepper.css";
import { orNeedsSignal } from "./LazyPanel";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import type { StepperPress } from "./LifecycleStepper";

/**
 * THE LIFECYCLE STEPPER, LOADED ONLY WHEN IT IS DRAWN (B180).
 *
 * The console's layout mounts the stepper on every screen of an event (a casual round and a club with no event have no track).
 * Made with `next/dynamic` it is its own chunk, fetched, with its style sheet, only by a request whose layout hands it a track, so
 * a casual round's one screen and the eventless club screens never download it (`weight.spec.ts`). Rendered on the server
 * (`ssr` is left on), so the first paint is the same.
 */
const Stepper = dynamic(() => orNeedsSignal(() => import("./LifecycleStepper").then(({ LifecycleStepper }) => LifecycleStepper)));

export function LifecycleStepperLazy({
  track,
  press,
}: {
  track: LifecycleTrack;
  /** What the Now press needs from the server: who may press, the archive, the publish dialog's facts (`StepperPress`). */
  press: StepperPress;
}) {
  return <Stepper track={track} press={press} />;
}
