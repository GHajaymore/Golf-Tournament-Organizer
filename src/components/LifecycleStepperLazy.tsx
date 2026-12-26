"use client";
import dynamic from "next/dynamic";
/* planted: the sheet comes late */ // here, not in the part: a part loaded late brings no style sheet of its own (docs/claude/design.md)
import { orNeedsSignal } from "./LazyPanel";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import type { StepperPress } from "./LifecycleStepper";

/**
 * THE LIFECYCLE STEPPER, LOADED ONLY WHEN IT IS DRAWN (B180).
 *
 * The console's layout mounts the stepper on every screen of an event (a casual round and a club with no event have no track).
 * Made with `next/dynamic` it is its own chunk, fetched only by a request whose layout hands it a track, so
 * a casual round's one screen and the eventless club screens never download it (`weight.spec.ts`). Rendered on the server
 * (`ssr` is left on), so the first paint is the same.
 *
 * ITS STYLE SHEET IS NOT LATE: it is imported here, so it comes with every console page (2 KB gzipped). A sheet that comes with a late
 * part can leave a failed screen white (`late-parts-bring-no-style.test.ts`).
 */
const Stepper = dynamic(() => orNeedsSignal(() => Promise.all([
    import("./LifecycleStepper"),
    // @ts-expect-error planted: a style sheet has no type
    import("./lifecycle-stepper.css"),
  ]).then(([{ LifecycleStepper }]) => LifecycleStepper)));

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
