"use client";
import dynamic from "next/dynamic";
import "./shell.css"; // here, not in the part, as the stepper's is
import { orNeedsSignal } from "../LazyPanel";
import type { ConsoleFrameProps } from "./ConsoleFrame";

/**
 * THE DESKTOP FRAME, LOADED ONLY WHERE IT IS DRAWN (RD-15), as the stepper is (`LifecycleStepperLazy`). The layout mounts it only
 * for a request that shows a new-look room, so with every room still building no page is sent its script.
 * Drawn on the server too, so the first paint is the frame and nothing jumps.
 * Its style sheet comes with every console page, drawn or not (2 KB gzipped): a part loaded late brings none of its own, or a failed
 * screen can stay white (`late-parts-bring-no-style.test.ts`).
 */
const Frame = dynamic(() => orNeedsSignal(() => import("./ConsoleFrame").then(({ ConsoleFrame }) => ConsoleFrame)));

export function ConsoleFrameLazy(props: ConsoleFrameProps) {
  return <Frame {...props} />;
}
