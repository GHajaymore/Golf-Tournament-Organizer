"use client";
import { useEffect } from "react";

/** How long a spot that has just changed takes no repeat tap. A thumb's repeat lands in 150 to 350 ms; reading a new press and choosing it takes longer. */
export const SECOND_TAP_MS = 600;
const NEAR_PX = 24;
/** How long after a tap its spot is watched. The answer to a press can take seconds on a course. */
const WATCH_MS = 10_000;
const PRESSABLE =
  "button,a[href],input,select,summary,label,[role=button],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option]";

/**
 * A SECOND TAP TAKES NOBODY ELSE (2027-01-01). A press is answered, its row leaves, and the next person's press moves up
 * under the finger: a repeat tap then marked somebody else's money settled. Cured once for every list rather than press
 * by press: a tap on the spot of the last one, within `SECOND_TAP_MS` of something ELSE coming to stand there, is not
 * taken. Timed from the change and not from the first tap, because the answer may be slow.
 *
 * Never held: the same control pressed again, a key on the keyboard, a spot nobody has just tapped, and a strip marked
 * `data-repeat-taps` (the holes of a card), which moves under the finger on purpose and only changes what is shown.
 */
export function SecondTapGuard() {
  useEffect(holdSecondTaps, []);
  return null;
}

/** Listens from now on, and answers how to stop. */
export function holdSecondTaps(): () => void {
  let last: { x: number; y: number; el: Element; now: Element | null; at: number; changedAt: number } | null = null;
  let held = false;
  let frame = 0;
  const soon = () => {
    if (last) frame ||= requestAnimationFrame(look);
  };
  const seen = new MutationObserver(soon);
  function forget() {
    last = null;
    seen.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function look() {
    frame = 0;
    if (!last) return;
    const t = performance.now();
    if (t - last.at > WATCH_MS) return forget();
    const here = document.elementFromPoint(last.x, last.y)?.closest(PRESSABLE) ?? null;
    if (here !== last.now) Object.assign(last, { now: here, changedAt: t });
  }
  const onDown = (e: PointerEvent) => {
    // A change the next frame would have noticed is noticed now.
    if (frame) {
      cancelAnimationFrame(frame);
      look();
    }
    const el = e.target instanceof Element ? e.target.closest(PRESSABLE) : null;
    const t = performance.now();
    held = !!last && !!el && el !== last.el && !el.closest("[data-repeat-taps]") && t - last.changedAt < SECOND_TAP_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= NEAR_PX;
    if (held || !el) return;
    last = { x: e.clientX, y: e.clientY, el, now: el, at: t, changedAt: -Infinity };
    seen.observe(document.body, { childList: true, subtree: true, attributes: true });
  };
  const onClick = (e: MouseEvent) => {
    if (!held || e.detail === 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // On `window`, on the way down: before every listener React keeps on the document. A scroll is not a tap.
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("pointercancel", forget, true);
  window.addEventListener("wheel", forget, { capture: true, passive: true });
  // A list moved by code, or a sheet that slid in, changes what stands there with nothing drawn again.
  for (const moved of ["scroll", "transitionend"]) window.addEventListener(moved, soon, { capture: true, passive: true });
  return () => {
    forget();
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("pointercancel", forget, true);
    window.removeEventListener("wheel", forget, true);
    for (const moved of ["scroll", "transitionend"]) window.removeEventListener(moved, soon, true);
  };
}
