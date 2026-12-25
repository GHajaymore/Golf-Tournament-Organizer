/**
 * WHO MAY TAKE A CONCESSION OFF WITH A TYPED RESULT (Golf Product Lead, 24 Dec 2026). THE ONE RULE.
 *
 * A concession ends the match when it is made and cannot be withdrawn (Rule 3.2b), so what the organizer recorded stands against
 * a result typed on a page that did not show it: a phone with no signal, a second desk, a file. So a person's press of a result
 * says whose concession its page drew (`concession`). Only that does: what is sent again without one says it drew none. And:
 *
 *   staff, the page drew this one     may take it off: that is how one recorded against the wrong name is put right
 *   staff, any other page             it stands, and they are told; at a desk they are asked, by name
 *   a player, whatever the page drew  it stands: it is the organizer's record, and only the organizer changes it
 *   a file                            it stands: a file names no page
 *   nobody (a course put right)       it stands: nobody pressed anything
 *   in a cup                          it is the organizer's to undo there, and the result is stored beside it, as before this
 *
 * Asked of the row as the door READ it. The write asks the row for the same column again, so one recorded in between is not
 * written over, and is asked about here a second time (`landedMeanwhile`). The table is worked by hand in `concession-stands.test.ts`.
 *
 * A HOLE OR A STROKE ASKS IT TOO (Golf's ruling, 24 Dec 2026): `scoreOverConcession` owns what is written of a concession under a won
 * card, and asks this first whether that press may set it aside at all.
 */
import { cleanShowed } from "./drawn-as-seen";

/** Whose press it is. The Committee at a desk or on a phone; a player; a file of results. */
export type Pressing = "staff" | "player" | "file";
/** Whose press it is and what its page drew: what every door that may meet a concession says of itself. `drew` is as it was posted. */
export interface WhosePress {
  by: Pressing;
  drew: unknown;
}
/** Whose press a signed-in session's is: the Committee's, at a desk or on a phone, or a player's. */
export const pressedBy = (session: { role: string }): Pressing => (session.role === "player" ? "player" : "staff");
/** Nobody entered it: a course moved, chosen or corrected works the same cards again. It takes no concession off, as a file does not. */
export const NOBODYS_PRESS: WhosePress = { by: "file", drew: "" };
/** `none`: nothing to ask. `beneath`: one is kept beneath the scores the organizer entered, and only staff may end it. `gone`: the page drew one and there is none now. `kept-in-cup`: stored beside it. `stands`: nothing is written. `may-go`: this result takes it off. */
export type Standing = "none" | "beneath" | "gone" | "kept-in-cup" | "stands" | "may-go";

/** What `Match` holds of it: the side that lost without playing it out, and whether that is because it was not there. */
type OnTheRow = { forfeitedBy?: string | null; absentSide?: string | null };

/** A league's pair that did not turn up, and lost. It is in the same column as a concession, and nobody conceded. */
export function lostByAbsence(m: OnTheRow): boolean {
  return !!m.forfeitedBy && m.forfeitedBy === m.absentSide;
}

/** WHAT A PAGE SAYS IT DREW: "" for nobody, the side's id for a concession, and never that same id for a pair that did not turn up. */
export function concessionMark(m: OnTheRow): string {
  return lostByAbsence(m) ? `absent:${m.forfeitedBy}` : (m.forfeitedBy ?? "");
}

export function concessionStands(input: {
  /** As the door read it. */
  row: { forfeitedBy: string; absentSide: string };
  by: Pressing;
  /** As it was posted (`concessionMark`). What no page of ours sends says nothing, and a page that says nothing drew none. */
  drew: unknown;
  /** A cup session, where no score takes a concession off (`clearsConcession`). */
  cup: boolean;
  /** One is kept beneath this match's won card and has not ended (`concessionBeneath`). Read only where none is on the row. */
  beneath: boolean;
}): Standing {
  const { row, by, cup, beneath } = input;
  const drew = cleanShowed(input.drew) ?? "";
  // A player's result and a file's end no concession, on the row or beneath it.
  if (row.forfeitedBy === "" && beneath && !cup && by !== "staff") return "beneath";
  if (row.forfeitedBy === "") return drew === "" || cup ? "none" : "gone";
  if (cup) return "kept-in-cup";
  return by === "staff" && drew === concessionMark(row) ? "may-go" : "stands";
}
