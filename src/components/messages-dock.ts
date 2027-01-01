"use client";
import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";
import { inWords, type PressFailure, type PressSays } from "@/lib/press-in-words";
import type { DockLine, DockPress } from "./room/Dock";
import type { RowSave } from "./room/RoomCard";

/**
 * THE MESSAGES ROOM'S DOCK, AS ITS PARTS SEE IT (page 77). The conversations, the composer and the notice form hand their one press up
 * through this, and `MessagesRoom` draws it. Null where no room is round them (today's screen, /announcements, the player's page): they
 * draw their own buttons there. So it takes only types from the kit, and those pages are never sent it.
 */
export interface DockWork {
  press?: DockPress;
  save?: RowSave;
  line?: DockLine;
  /** The outlined press beside it. */
  second?: ReactNode;
  /** The band's word while this is the work ("Not saved"). */
  state?: string;
  /** The press is "Publish to players". */
  publishes?: boolean;
}
/** `round` and `publish`: the Tee times room's, whose groups (`FoursomeMaker`) hand their press up the same way. */
export const MessagesDock = createContext<{ hand: (work: DockWork) => void; archived: boolean; round?: string; publish?: (() => void) | null } | null>(null);

/** Hands the Dock its work again at every drawing, so its press is never an old one's. Null: another part has the Dock. */
export function useMessagesDock(work: DockWork | null) {
  const dock = useContext(MessagesDock);
  useLayoutEffect(() => {
    if (work) dock?.hand(work);
  });
}

/** In the room a press that throws is answered in words, and what was typed stays; today's screen keeps its own way. */
export async function answered<T extends { ok: boolean; error?: string }>(dock: unknown, press: () => Promise<T>, says?: PressSays): Promise<T | { ok: false; error: string; failed: PressFailure }> {
  return dock ? inWords(press, says) : press();
}
