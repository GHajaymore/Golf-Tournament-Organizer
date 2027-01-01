"use client";
import { useLayoutEffect, useRef } from "react";

/** A row of a held list: as it was first seen, as it is now (or was last known), and whether the club's list has lost it. */
export interface HeldRow<T> {
  first: T;
  row: T;
  gone: boolean;
}

/**
 * A LIST THAT STANDS STILL WHILE SOMEBODY PRESSES IN IT (1 Jan 2027). A press that takes a row off the list moved every row under it,
 * and the second tap landed on another player's press. So the rows stay in the order they were first seen: one the list has lost keeps
 * its place and its last words (`gone`), and a new one comes in at the end. It begins again when `resetKey` changes: another round, or
 * another figure pressed.
 */
export function useHeldRows<T extends { id: string }>(rows: readonly T[], resetKey: string): HeldRow<T>[] {
  const kept = useRef<{ key: string; list: HeldRow<T>[] }>({ key: resetKey, list: [] });
  const before = kept.current.key === resetKey ? kept.current.list : [];
  const now = new Map(rows.map((r) => [r.id, r]));
  const held = new Set(before.map((h) => h.first.id));
  const list = [
    ...before.map((h) => ({ first: h.first, row: now.get(h.first.id) ?? h.row, gone: !now.has(h.first.id) })),
    ...rows.filter((r) => !held.has(r.id)).map((r) => ({ first: r, row: r, gone: false })),
  ];
  useLayoutEffect(() => {
    kept.current = { key: resetKey, list };
  });
  return list;
}
