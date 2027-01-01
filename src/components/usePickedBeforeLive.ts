"use client";
import { useLayoutEffect, useRef } from "react";

/**
 * A DROPDOWN SOMEBODY CHOSE FROM BEFORE THE PAGE'S SCRIPT WAS RUNNING (1 Jan 2027). `TypedBeforeLoad` hands over text boxes; a
 * dropdown was put back to the page's own answer without a word, and a card was then typed for another player. Give the returned `ref`
 * to the <select>: what stands in it as the page comes alive is taken up before anything is drawn, if `valid` knows it.
 */
export function usePickedBeforeLive(value: string, set: (value: string) => void, valid: (value: string) => boolean) {
  const list = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => {
    const picked = list.current?.value;
    if (picked !== undefined && picked !== value && valid(picked)) set(picked);
    // Once, as the page comes alive: from then on the dropdown's own onChange hears every choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return list;
}
