"use client";
import dynamic from "next/dynamic";
import "./phone.css"; // here, not in the parts, as the stepper's is
import { orNeedsSignal } from "../LazyPanel";
import type { PhoneBarProps } from "./PhoneBar";
import type { PhoneFootProps } from "./PhoneFoot";

/**
 * THE PHONE'S FRAME, LOADED ONLY WHERE IT IS DRAWN (RD-16), as the desktop's is (`ConsoleFrameLazy`): with every room still building
 * no page is sent its script. Drawn on the server too, so the first paint is the frame and nothing jumps. Its style sheet comes with
 * every console page, drawn or not (2 KB gzipped), for the same reason as the desktop's.
 * Two parts because they stand in two places: the bar at the top of the page, the foot after the whole of it.
 */
const Bar = dynamic(() => orNeedsSignal(() => import("./PhoneBar").then(({ PhoneBar }) => PhoneBar)));
const Foot = dynamic(() => orNeedsSignal(() => import("./PhoneFoot").then(({ PhoneFoot }) => PhoneFoot)));

export function PhoneBarLazy(props: PhoneBarProps) {
  return <Bar {...props} />;
}

export function PhoneFootLazy(props: PhoneFootProps) {
  return <Foot {...props} />;
}
