import { holesListed, sameHole, type AnyHole } from "@/lib/domain/card-write";
import { holeNumber } from "@/lib/domain/hole-number";
import { holeWords, type KeptHole } from "@/lib/domain/phone-card";
import type { SpokenStop } from "@/lib/domain/spoken-figures";

/**
 * A SPOKEN SCORE GOES ON THE HOLE IT WAS SAID FOR, OR NOWHERE (26 Dec 2026).
 *
 * The hole a spoken card starts from was looked for when the speech ENDED. A save answered while somebody was speaking can bring in
 * another phone's scores, and every figure then went on a hole as many holes late as had arrived, over whatever was there, and was
 * saved with no press. So the hole it starts from, and what every hole held, are fixed when the microphone is PRESSED.
 *
 * A hole that says something else by the end keeps what it says (Golf Product Lead, 26 Dec 2026: "keep and say"). What the
 * microphone heard is a guess at a score until it is on the card, and nobody is asked to choose between a score somebody entered and
 * a guess. It is said until that hole is pressed or reads what was said (`useSaidOverCards`): a player who believed the 5 went in
 * would certify the 4, and that is hers to answer for (Rule 3.3b).
 */
export type SpokenFrom<C> = {
  /** The hole the first figure is for, by index. */
  start: number;
  /** What each hole held at the press. */
  held: readonly (C | null)[];
};

/** A figure said for a hole that says something else now, and so was not put in. */
export type LeftOut = { hole: number; figure: number; now: AnyHole | null };

/** At the press: the first hole with nothing on it, or the first hole of a full card, and the card as it is. */
export function micPressed<C extends AnyHole>(card: readonly (C | null)[]): SpokenFrom<C> {
  return { start: Math.max(0, card.findIndex((hole) => hole === null)), held: [...card] };
}

/**
 * At the end. `put`: the hole is as it was at the press, a score she could see and spoke over included. `left`: it says something else
 * now, so it stands, and is said. A hole that came to read the very figure spoken needs neither. Picked up and holed in the same
 * number are two answers (`sameHole`).
 */
export function spokenOver<C extends AnyHole>(
  from: SpokenFrom<C>,
  said: readonly number[],
  now: readonly (C | null)[],
): { put: { hole: number; figure: number }[]; left: LeftOut[] } {
  const put: { hole: number; figure: number }[] = [];
  const left: LeftOut[] = [];
  said.forEach((figure, i) => {
    const hole = from.start + i;
    const is = now[hole] ?? null;
    if (sameHole(is, from.held[hole])) put.push({ hole, figure });
    else if (!sameHole(is, figure)) left.push({ hole, figure, now: is });
  });
  return { put, left };
}

const inWords = (cell: AnyHole | null): string => holeWords((cell ?? undefined) as KeptHole | "P" | undefined);
const nowIs = (cell: AnyHole | null): string => (cell === null ? "now cleared" : `now ${inWords(cell)}`);
const BY_HAND = "If yours are right, put them in by hand.";

/**
 * WHAT WAS SAID AND IS NOT ON ONE CARD, in golf's words; "" where it all is. `who`: "" on a card that is the reader's own. It never says
 * "enter it again": said again, the figure would go on the first EMPTY hole.
 */
export function spokenLeftWords(left: readonly LeftOut[], firstHole: number, who = ""): string {
  if (left.length === 0) return "";
  const at = (h: LeftOut): number => holeNumber(h.hole, firstHole);
  if (left.length > 1) {
    const which = `${who && `${who}: `}Holes ${holesListed(left.map(at))} changed while you spoke, so`;
    if (left.length > 3) return `${which} what you said for them was not put in. Check each one.`;
    return `${which} these were not put in: ${left.map((h) => `${h.figure} on hole ${at(h)} (${nowIs(h.now)})`).join(", ")}. ${BY_HAND}`;
  }
  const [one] = left;
  const stands =
    one.now === null
      ? `${who ? `${who}’s hole` : "Hole"} ${at(one)} was cleared while you spoke`
      : who
        ? `${who} is ${nowIs(one.now)} on hole ${at(one)}`
        : `Hole ${at(one)} is ${nowIs(one.now)}`;
  return `${stands}. The ${one.figure} you said was not put in. If ${one.figure} is right, put it in by hand.`;
}

export type CardLeft = { who: string; left: readonly LeftOut[] };

/** Where two or more of a group are waiting on one hole they are one line, for that hole is one thing to do. `alone`: what is left of each. */
export function spokenLeftTogether(cards: readonly CardLeft[], firstHole: number): { together: string[]; alone: CardLeft[] } {
  const shared = [...new Set(cards.flatMap((c) => c.left.map((h) => h.hole)))]
    .sort((a, b) => a - b)
    .filter((hole) => cards.filter((c) => c.left.some((h) => h.hole === hole)).length > 1);
  return {
    together: shared.map((hole) => {
      const each = cards.flatMap((c) => c.left.filter((h) => h.hole === hole).map((h) => `${c.who} ${h.figure} (${nowIs(h.now)})`));
      return `On hole ${holeNumber(hole, firstHole)}, these were not put in: ${each.join(", ")}. ${BY_HAND}`;
    }),
    alone: cards.map((c) => ({ ...c, left: c.left.filter((h) => !shared.includes(h.hole)) })),
  };
}

/**
 * WHERE THE READING STOPPED, on a whole card, in golf's words. It never tells anybody to go on speaking where the next press of the
 * microphone would start on another hole: that is asked of the card as it is with the scores in. `stopped`: the hole the unread word
 * was said for, by index. `who`: whose card it is, at a desk.
 */
export function cardStoppedWords(stop: SpokenStop | null, on: { stopped: number; now: readonly (AnyHole | null)[]; put: readonly { hole: number }[]; firstHole: number; who?: string }): string {
  if (!stop) return "";
  const whose = on.who ? `${on.who}: ` : "";
  const at = holeNumber(on.stopped, on.firstHole);
  if (stop.why === "hole-named") {
    return `${whose}You named a hole, so nothing you said was put in. The microphone starts at hole ${holeNumber(micPressed(on.now).start, on.firstHole)}: say only the scores, in order.`;
  }
  const empty = on.now.flatMap((hole, i) => (hole === null && !on.put.some((p) => p.hole === i) ? [i] : []));
  const line = `${whose}Stopped at “${stop.at}”. `;
  if (stop.why === "picked-up" && empty.find((i) => i !== on.stopped) === on.stopped + 1) return `${line}Put hole ${at} in by hand, then say the rest.`;
  if (stop.why !== "picked-up" && empty[0] === on.stopped) return `${line}Say it again from hole ${at}, or put hole ${at} in by hand.`;
  return `${line}Put hole ${at}${on.stopped + 1 < on.now.length ? " and the holes after it" : ""} in by hand.`;
}

/** The same for one hole: a player's own (`alone`), or a group's, who are never told to say it again, for that begins with the first of them. */
export function holeStoppedWords(stop: SpokenStop | null, hole: number, alone: boolean): string {
  if (!stop) return "";
  if (stop.why === "hole-named") return `You named a hole, so nothing you said was put in. This microphone is for hole ${hole} only: say only the scores.`;
  if (stop.why === "two-of-that-name") return `Stopped at “${stop.at}”: two players here have that name. Put those scores in by hand.`;
  const next = alone
    ? `Put hole ${hole} in by hand.`
    : stop.why === "picked-up-last"
      ? "If somebody picked up, put that in by hand."
      : "Nothing from there on was put in. Put those scores in by hand.";
  return `Stopped at “${stop.at}”. ${next}`;
}

/** Said whole of every sentence that was lost whole. A line that says it is kept over a change of view: she may still be speaking. */
export const NOTHING_PUT_IN = "Nothing you said was put in.";

/** How a card is shut to a spoken score, asked when the speech ends. "": it takes one. */
export type ShutToSpeech = "" | "certified" | "approved" | "flagged";

/**
 * A CARD CERTIFIED OR APPROVED TAKES NOTHING SPOKEN. Certifying is the later press and the weightier one, and only Change my card opens
 * it. `who` and `figure`: one of a group, or a card at the desk. `already`: it was so before the microphone was pressed.
 */
export function spokenShutWords(as: ShutToSpeech, on: { who?: string; figure?: number; already?: boolean } = {}): string {
  const card = `${on.who ? `${on.who}’s` : "This"} card ${on.already ? `is ${as}` : `was ${as} while you spoke`}.`;
  const lost = on.figure === undefined ? NOTHING_PUT_IN : `The ${on.figure} you said was not put in.`;
  return `${card} ${lost}${on.who || as === "approved" ? "" : " To change a score, press Change my card."}`;
}

/** Drawn again, or being changed at the desk: a figure said for one pair is never put on another's card. */
export const MATCH_CHANGED_WHILE_SPEAKING = `This match was changed while you spoke. ${NOTHING_PUT_IN}`;

const STOPPED_BY = {
  hand: "You put a score in by hand",
  clear: "You pressed Clear",
  certify: "You pressed Certify",
  card: "The screen changed",
};
export type StoppedBy = keyof typeof STOPPED_BY;

/**
 * A PRESS THAT ENDS THE LISTENING, and nothing heard goes in. Typing hole 2 and then saying "five six" may mean holes 2 and 3 or 3
 * and 4, and nobody can know which. Saying it again is safe, because nothing went in.
 */
export function micStoppedWords(by: StoppedBy): string {
  return `${STOPPED_BY[by]}, so the microphone stopped. ${NOTHING_PUT_IN}`;
}
