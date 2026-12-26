"use client";
import { Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/** How long the list's file is waited for before anything is said. On an ordinary signal nobody sees the line, and no card moves under a thumb. */
const SAID_AFTER = 5_000;
type Came = RefObject<(() => void) | null>;

/** The wait, in the list's place. A timer of the page's own, stopped when the list comes and when the page goes. */
function StillChecking({ came }: { came: Came }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SAID_AFTER);
    came.current = () => {
      clearTimeout(timer);
      setLate(false);
    };
    return () => {
      clearTimeout(timer);
      came.current = null;
    };
  }, [came]);
  return late ? (
    <p className="text-muted" style={{ margin: "12px 0", fontSize: 14, lineHeight: 1.5 }}>
      Checking this phone for scores the club does not have. This needs a signal. If you have one and this line stays, open this page again.
    </p>
  ) : null;
}

/** Drawn with the list and not before it: its first effect is the moment the file came. */
function HasCome({ came }: { came: Came }) {
  useEffect(() => came.current?.(), [came]);
  return null;
}

/**
 * THE LIST OF WHAT THIS PHONE HOLDS, WHILE ITS FILE IS STILL COMING (Golf Product Lead, 25 Dec 2026).
 *
 * `KeptCards` is a file of its own (`KeptRoundCards`, `PlayClient`). With no signal, or after an update of the app, it does not come, and
 * the page said nothing: silence there reads as "every score was sent". After five seconds one line says what is happening. It names nobody
 * and gives no figure, because the file is asked for by a phone that MAY hold something, and that can be another player's. It goes when the
 * list comes, whether or not the list then shows anything.
 *
 * THE LINE STANDS BESIDE THE BOUNDARY AND IS NOT ITS `fallback`. A page the server drew comes with the boundary filled in, and React keeps
 * what is there and never shows a fallback in its place; and the server draws no line, so its page and the first one here are the same.
 */
export function KeptListComing({ children }: { children: ReactNode }) {
  const came = useRef<(() => void) | null>(null);
  return (
    <>
      <StillChecking came={came} />
      <Suspense fallback={null}>
        {children}
        <HasCome came={came} />
      </Suspense>
    </>
  );
}
