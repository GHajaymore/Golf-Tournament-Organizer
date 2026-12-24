"use client";
import { useEffect, useRef } from "react";
import { useStateHere } from "./useStateHere";
import { keepingRole } from "@/lib/domain/keeping-words";
import { clubHeldKey, pendingKey, pressOrderKey, unansweredKey } from "@/lib/domain/pending-card";
import type { GroupKeepingView } from "./PlayGroupKeeping";

/**
 * WHO KEEPS THE GROUP'S CARD ON THIS PHONE (2026-11-05, phase 2).
 *
 * `epoch` is the one this phone holds as the group's scorer, sent with every
 * save (`keeperGate`); a take-over on another phone moves it on, and this
 * phone's next save is refused in words. `refusedBy` is that refusal's
 * keeper: from then on the phone FOLLOWS — the pad and its "n/18 holes" go,
 * because nothing it holds was saved — until the page is drawn again with
 * the new keeper. Reset whenever the server says who keeps it.
 */
export function usePlayKeeper(group: GroupKeepingView | undefined) {
  const [epoch, setEpoch] = useStateHere<number | null>(group?.epoch ?? null);
  const epochNow = useRef(epoch);
  epochNow.current = epoch;
  const [refusedBy, setRefusedBy] = useStateHere<string | null>(null);
  const keeperNow = group?.keeperId ?? null;
  const epochDrawn = group?.epoch ?? null;
  useEffect(() => {
    setEpoch(epochDrawn);
    setRefusedBy(null);
  }, [keeperNow, epochDrawn, setEpoch, setRefusedBy]);
  const role = group ? keepingRole({ me: group.me, keeperId: keeperNow, refusedBy }) : null;
  const following = role === "follower";
  // A following phone is drawn again as the scores go in: <FollowRefresh /> in its view.
  /** What a save carries: the epoch, when this phone keeps the group. */
  const keeperOpts = () => (epochNow.current !== null ? { epoch: epochNow.current } : undefined);
  /** A save's answer, read for the keeper's half: a new epoch, or the card kept elsewhere. */
  const heardKeeper = (res: { ok: boolean; epoch?: number; keptBy?: string }) => {
    if (res.ok && res.epoch !== undefined) setEpoch(res.epoch);
    if (!res.ok && res.keptBy !== undefined) setRefusedBy(res.keptBy);
  };
  /** This phone keeps the card now, at this epoch (`KeepingBar`'s press). */
  const onKept = (e: number) => {
    setEpoch(e);
    setRefusedBy(null);
  };
  return { role, following, refusedBy, keeperOpts, heardKeeper, onKept };
}

/**
 * The holes this phone had not sent, forgotten — once the card is kept on
 * another phone they can never be sent, and a copy left behind would be sent
 * the day this phone took the card back, over the scores entered since.
 */
export function forgetUnsent(stageId: string, keys: readonly string[]): void {
  for (const k of keys) {
    try {
      window.localStorage.removeItem(pendingKey(stageId, k));
      window.localStorage.removeItem(clubHeldKey(stageId, k));
      // What was sent and not answered for as well: left behind, it was named on the card as a score not sent.
      window.localStorage.removeItem(unansweredKey(stageId, k));
      window.localStorage.removeItem(pressOrderKey(stageId, k));
    } catch {
      /* blocked storage holds nothing to forget */
    }
  }
}
