"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * WHAT THE TEE TIMES SCREEN AND THE PUBLISH PRESS TELL EACH OTHER (S4). The press is drawn by the console's layout and the draw by
 * the screen under it, so neither can hand the other a prop. This is the one small thing they share, a module store and no
 * provider:
 *
 *   the draw   Round 1's groups as they stand on the screen, not saved yet, with the screen's OWN save. "Publish to players"
 *              saves them first, then publishes, so what she is looking at is what the players are sent. Two presses fewer than
 *              saving, then publishing the sheet, then publishing the tournament. Where somebody has no group the press saves
 *              nothing, and the box says that what is on the screen is not saved (`leavesUnsaved`).
 *   the line   what the press did, said on the screen it was pressed on once the dialog has closed.
 *
 * It adds no power: the save is the screen's ordinary one, which asks its own gate and its own checks on the server.
 */
export interface DrawOnScreen {
  stageId: string;
  /** A sheet is already saved for this round, so the draw on the screen replaces it. Said in the dialog. */
  replaces: boolean;
  /** The screen's own save, as a draft: nothing is sent by it. */
  save: () => Promise<{ ok: boolean; error?: string }>;
}

/** IS THE DRAW ON THE SCREEN ONE THE PRESS SHOULD SAVE? Every fact is REQUIRED; any one false and it is left alone. */
export function registersDraw(f: {
  /** The first playing round, and a round a tee sheet is asked of. */
  isRound1: boolean;
  /** The tournament has been published, so this press is no longer offered. */
  eventPublished: boolean;
  /** Round 1's own sheet is already out: its changes are told to players by Tee times, never by this press. */
  sheetPublished: boolean;
  /** There is at least one group on the screen. */
  drawOnScreen: boolean;
  /** The groups on the screen are the saved ones. */
  sameAsSaved: boolean;
  /** Everybody in the round's field is in one of the groups. If not, the press publishes no times for the round, so it saves none. */
  everybodyDrawn: boolean;
}): boolean {
  return f.isRound1 && !f.eventPublished && !f.sheetPublished && f.drawOnScreen && !f.sameAsSaved && f.everybodyDrawn;
}

/** Is there a draw on the screen the press would have saved, but for somebody with no group? Then the box says it is not saved. */
export function leavesUnsaved(f: Parameters<typeof registersDraw>[0]): boolean {
  return !f.everybodyDrawn && registersDraw({ ...f, everybodyDrawn: true });
}

let draw: DrawOnScreen | null = null;
/** The round whose groups on the screen the press will not save. */
let unsaved: string | null = null;
let line: { path: string; text: string } | null = null;
const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());
const listen = (f: () => void) => {
  heard.add(f);
  return () => {
    heard.delete(f);
  };
};

export function useDrawOnScreen(): DrawOnScreen | null {
  return useSyncExternalStore(listen, () => draw, () => null);
}

export function useUnsavedDraw(): string | null {
  return useSyncExternalStore(listen, () => unsaved, () => null);
}

/** Say what the press did, on the screen it was pressed on. */
export function sayPublished(path: string, text: string) {
  line = { path, text };
  tell();
}
export function usePublishedLine(): { path: string; text: string } | null {
  return useSyncExternalStore(listen, () => line, () => null);
}
/** Take the line down: it is no longer so, or the screen it was said on is left. */
export function takeDownPublished() {
  line = null;
  tell();
}
/** What the press said goes when the saved sheet changes after it. The press's own redraw is the one that first says the tournament
 * is published, so that one leaves it up. */
export function useTakeDownPublished(eventPublished: boolean, sheet: string) {
  const was = useRef({ eventPublished, sheet });
  useEffect(() => {
    if (was.current.eventPublished && was.current.sheet !== sheet) takeDownPublished();
    was.current = { eventPublished, sheet };
  }, [eventPublished, sheet]);
}

/** The Tee times screen's side: offer the draw while `on`, take it back when it is not or the screen is left. */
export function useOfferDraw(on: boolean, offer: DrawOnScreen) {
  // The save reads the screen as it is when pressed, so the latest one is kept without telling the press about every change.
  const latest = useRef(offer.save);
  useEffect(() => {
    latest.current = offer.save;
  });
  const { stageId, replaces } = offer;
  useEffect(() => {
    if (!on) return;
    const mine: DrawOnScreen = { stageId, replaces, save: () => latest.current() };
    draw = mine;
    tell();
    return () => {
      if (draw === mine) {
        draw = null;
        tell();
      }
    };
  }, [on, stageId, replaces]);
}

/** And while `on`, that this round's groups on the screen stay unsaved when the tournament is published. */
export function useSayUnsaved(on: boolean, stageId: string) {
  useEffect(() => {
    if (!on) return;
    unsaved = stageId;
    tell();
    return () => {
      unsaved = null;
      tell();
    };
  }, [on, stageId]);
}
