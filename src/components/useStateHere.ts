"use client";
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

/**
 * `useState` FOR WHAT A SAVE'S ANSWER SETS (13 Dec 2026). A card's last tap is sent as its screen is left, so its answer
 * comes back to a screen that is gone. What the answer says is still recorded (the copy on the phone is taken off, the
 * queue is settled); the screen is told nothing, because there is none. Same shape as `useState`.
 */
export function useStateHere<T>(initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(initial);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const set = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    if (here.current) setValue(next);
  }, []);
  return [value, set];
}
