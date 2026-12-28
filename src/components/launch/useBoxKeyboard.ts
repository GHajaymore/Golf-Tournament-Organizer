"use client";
import { useEffect, useRef, type RefObject } from "react";

/**
 * THE KEYBOARD IS IN THE BOX WHILE IT IS OPEN (lifted out of `LaunchConfirm`, 28 Dec 2026, M3 of the code read of Home's first
 * pieces), as `SidePanel` does it: focus arrives with the box, Tab goes round inside it, Escape is its quiet button (not while it
 * is busy), and focus goes back to the press that opened it.
 *
 * ONE RULE, ONE PLACE. The Publish box had this as an effect of its own; the boxes that make the results final had none, in
 * either look. The rule is `boxKey` below, a pure answer worked from the key and where the keyboard is, and the hook is the one
 * place it is listened for. The Publish box calls it with what it had (`pending`, `onClose`), so it behaves as it did; the final
 * boxes in the new look call it too. Today's final boxes are not given it here: they stay exactly as they are until Home is on.
 */

/** What a box lets the keyboard land on. The Publish box holds links and buttons; the play-off question adds boxes to type in. */
export const BOX_STOPS = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])";

/** What a key does in an open box: shut it, wait where it is (nothing to land on), go to a stop, or nothing of the box's (null). */
export type BoxKey<T> = { does: "shut" } | { does: "wait" } | { does: "go"; to: T } | null;

/**
 * THE RULE. `on` is what holds the keyboard; `outside` says it is on the box itself or not in the box at all.
 *   Escape    shuts, unless the box is busy: a press on its way would then be answered to nobody.
 *   Tab       past the last stop goes to the first, Shift+Tab before the first goes to the last, and from outside it comes in.
 *             Between two stops the browser moves it. With no stop at all it waits in the box.
 */
export function boxKey<T>(e: { key: string; shiftKey: boolean }, stops: readonly T[], on: T | null, outside: boolean, busy: boolean): BoxKey<T> {
  if (e.key === "Escape") return busy ? null : { does: "shut" };
  if (e.key !== "Tab") return null;
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (first === undefined || last === undefined) return { does: "wait" };
  if (e.shiftKey) return outside || on === first ? { does: "go", to: last } : null;
  return outside || on === last ? { does: "go", to: first } : null;
}

export function useBoxKeyboard(box: RefObject<HTMLElement | null>, { busy, onShut }: { busy: boolean; onShut: () => void }): void {
  const latest = useRef({ busy, onShut });
  latest.current = { busy, onShut };
  useEffect(() => {
    const opener = document.activeElement;
    const node = box.current;
    node?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key !== "Escape" && !node) return;
      const at = document.activeElement;
      const stops = node ? [...node.querySelectorAll<HTMLElement>(BOX_STOPS)] : [];
      const outside = !node || !at || at === node || !node.contains(at);
      const answer = boxKey<Element>(e, stops, at, outside, latest.current.busy);
      if (!answer) return;
      if (answer.does === "shut") {
        latest.current.onShut();
        return;
      }
      e.preventDefault();
      if (answer.does === "go" && answer.to instanceof HTMLElement) answer.to.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [box]);
}
