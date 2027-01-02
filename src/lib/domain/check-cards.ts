import { cardsReturnedLine, holesInWords, notReturnedWords, type CardsReturned } from "./cards-returned";
import { closingWords, matchesState, type ClosingKind } from "./closing-words";
import { ACT_WORDS } from "./event-next";
import { MARKED_OUT_WORDS } from "./missing-cards";

/**
 * CHECK CARDS & CLOSE (S8, C1): how a round's cards stand when somebody goes to close it, what is left and in what order, and which
 * press is offered. `closeAsks` and `agreedToClose` are the server's one question, and whether a yes answers it.
 *
 * No directive: the page, the card and the action read it. The page hands over answers other rules have given (who has returned a card,
 * which matches are done, whether a close is offered, what holds the league), and none of them is worked out again here.
 *
 *   to settle     a disputed card or match. The press opens it, and there is no way to close
 *   waiting       something is still to come. Closing without it is the second press, never the filled one
 *   held          a league waits for the next round's own day
 *   open          nothing is counted: nobody owes a card, or no match is drawn
 *   ready         all of it is back, and only then is Close the filled press
 *   closed, locked (the tournament is completed), window-only (closing has no place in this round)
 */
export type CheckState = "to-settle" | "waiting" | "ready" | "closed" | "open" | "held" | "locked" | "window-only";

export interface CheckPress {
  label: string;
  act: "close" | "open-card" | "open-match" | "reopen";
  /** The player or match a press opens. */
  id?: string;
}

export interface CheckLine {
  id: string;
  what: "card" | "side" | "match";
  name: string;
  says: string;
  state: "disputed" | "none" | "writing" | "unfinished";
  /** "card" and "side": opens that card. "here": opens in place (Enter the card, Withdrew). "match": opens the match. */
  opens: "card" | "side" | "here" | "match";
  warn: boolean;
}

export interface CheckCardsFacts {
  /** "Round 1", "Week 3". */
  round: string;
  kind: ClosingKind;
  /** `closingTickShown`: false for an open knockout and a cup session of match points. */
  closeOffered: boolean;
  closed: boolean;
  /** `lockRefusalWords`, "" while the tournament is live. */
  locked: string;
  /** `cardsReturned` for a round of individual cards, `sidesReturned` for one played in sides; null for matches. */
  cards: CardsReturned | null;
  /** The cards are sides': nothing of one is ever signed or disputed, and nobody is withdrawn from its line. */
  inSides: boolean;
  /** A match round's matches: `done` by `matchIsDone`, `disputed` by the match's own status, over or not. Null for any other round. */
  matches: ReadonlyArray<{ id: string; label: string; done: boolean; disputed: boolean }> | null;
  /** `heldRoundWords`, "" when the league is not held on this round. */
  held: string;
  /** The round that waits behind it, by its name; "" when `held` is. */
  nextRound: string;
  /** Closing this round makes a cut. */
  makesCut: boolean;
  league: boolean;
  /** Reopened, it stays open until Make results final closes it (`tickGoesWhenOpened`). */
  tickGoesWhenOpened: boolean;
}

export interface CheckCards {
  state: CheckState;
  title: string;
  /** The one word over the card; "" for window-only. */
  band: string;
  stateLine: string;
  /** The count Home's line shares; the state line begins with it. "" where nothing is counted. */
  cardsIn: string;
  /** All that is left, in the order to take it. A returned card is never here, and how many are drawn first is the screen's. */
  lines: CheckLine[];
  dock: { says: string; waiting: boolean; filled: CheckPress | null; second: CheckPress | null } | null;
  /** A line of the card; null unless closed and not locked. */
  reopen: CheckPress | null;
  /** The filled press of the open question; "" where nothing can be closed. */
  anyway: string;
  /** `MARKED_OUT_WORDS`, once, in a league whose cards are still being counted. */
  awayNote: string;
  /** Behind "What closing does". */
  whatClosingDoes: string;
}

/** What a round counts, in its own unit. `total` is 0 where nothing is counted. */
interface Count {
  total: number;
  cardsIn: string;
  lines: CheckLine[];
}

/** A ruling first, then nobody's card, then one waiting for a signature. */
const CARD_ORDER = ["disputed", "none", "writing"] as const;

function countCards(cards: CardsReturned, inSides: boolean): Count {
  const total = cards.returned.length + cards.notReturned.length;
  return {
    total,
    cardsIn: total === 0 ? "" : cardsReturnedLine(cards),
    lines: CARD_ORDER.flatMap((state) =>
      cards.notReturned
        .filter((l) => l.state === state)
        .map((l): CheckLine => ({
          id: l.id,
          what: inSides ? "side" : "card",
          name: l.name,
          says: inSides && state === "writing" ? holesInWords(l.holes) : notReturnedWords(l),
          state,
          opens: inSides ? "side" : state === "none" ? "here" : "card",
          warn: state === "disputed",
        })),
    ),
  };
}

const DISPUTED_WORDS = notReturnedWords({ id: "", name: "", state: "disputed", holes: 0 });

function countMatches(matches: NonNullable<CheckCardsFacts["matches"]>, round: string): Count {
  const total = matches.length;
  const line = (m: { id: string; label: string; disputed: boolean }): CheckLine => ({
    id: m.id,
    what: "match",
    name: m.label,
    says: m.disputed ? DISPUTED_WORDS : "Not finished",
    state: m.disputed ? "disputed" : "unfinished",
    opens: "match",
    warn: m.disputed,
  });
  return {
    total,
    cardsIn: total === 0 ? "" : matchesState(false, matches.filter((m) => m.done).length, total, round),
    lines: [...matches.filter((m) => m.disputed), ...matches.filter((m) => !m.disputed && !m.done)].map(line),
  };
}

function countRound(f: CheckCardsFacts): Count {
  if (f.matches) return countMatches(f.matches, f.round);
  return f.cards ? countCards(f.cards, f.inSides) : { total: 0, cardsIn: "", lines: [] };
}

/** A value for every state. A casual round, one scored by hand and one not under way are not drawn: the caller does not ask. */
export function checkCards(f: CheckCardsFacts): CheckCards {
  const close = ACT_WORDS.closeRound(f.round);
  const press = (label: string): CheckPress => ({ label, act: "close" });
  const isClosed = `${matchesState(true, 0, 0, f.round)}.`;
  const nothing = {
    title: f.kind === "match" ? "Check matches & close" : "Check cards & close",
    cardsIn: "",
    lines: [],
    dock: null,
    reopen: null,
    anyway: "",
    awayNote: "",
    // The Rounds screen's own paragraph, which speaks of a tick: here it is a press.
    whatClosingDoes: closingWords(f.kind, f.tickGoesWhenOpened).whole.replace("Leave it unticked", "Leave it open"),
  };

  if (f.locked) {
    return { ...nothing, state: "locked", band: "Final", stateLine: isClosed, dock: { says: f.locked, waiting: false, filled: null, second: null } };
  }
  if (f.closed) {
    const staysOpen = f.tickGoesWhenOpened ? " Reopened, it stays open until Make results final closes it." : "";
    const reopen: CheckPress = { label: `Reopen ${f.round}`, act: "reopen" };
    return { ...nothing, state: "closed", band: "Closed", stateLine: `${isClosed} The public board reads Final.${staysOpen}`, reopen };
  }
  if (!f.closeOffered) return { ...nothing, state: "window-only", title: "Scoring window", band: "", stateLine: "", whatClosingDoes: "" };

  const { total, cardsIn, lines } = countRound(f);
  const open = { ...nothing, cardsIn, lines, anyway: `${close} anyway`, awayNote: f.league && f.cards && !f.inSides ? MARKED_OUT_WORDS : "" };

  const disputed = lines.filter((l) => l.state === "disputed");
  if (disputed.length > 0) {
    const [first] = disputed;
    const its = first.what === "card" ? `${first.name}’s card` : first.name;
    return {
      ...open,
      state: "to-settle",
      band: "To settle",
      stateLine: `${cardsIn}. ${disputed.length} ${disputed.length === 1 ? "result is" : "results are"} disputed.`,
      dock: {
        says: `Next: settle ${its}.`,
        waiting: false,
        filled: {
          label: disputed.length === 1 ? `Open ${its}` : `Open the first of ${disputed.length}`,
          act: first.what === "card" ? "open-card" : "open-match",
          id: first.id,
        },
        second: null,
      },
    };
  }
  if (lines.length > 0) {
    const [one, many] = f.kind === "match" ? ["match", "matches"] : ["card", "cards"];
    const counted = f.kind === "match" ? `${cardsIn}.` : `${cardsIn}. ${lines.length} to come.`;
    return {
      ...open,
      state: "waiting",
      band: "Waiting",
      stateLine: f.held || counted,
      dock: { says: `Waiting for ${lines.length} ${lines.length === 1 ? one : many}.`, waiting: true, filled: null, second: press(`${close} without them`) },
    };
  }
  if (f.held) {
    return {
      ...open,
      state: "held",
      band: "Waiting",
      stateLine: f.held,
      dock: { says: `Waiting for ${f.nextRound}’s day.`, waiting: true, filled: null, second: press(`${close} now`) },
    };
  }
  // Nothing left to come is not everything back: with nothing counted, a round is never Ready.
  if (total === 0) {
    const says = f.matches ? `No match is drawn in ${f.round} yet.` : `Nobody has a card to return for ${f.round}.`;
    return { ...open, state: "open", band: "Open", stateLine: `${f.round} is open.`, dock: { says, waiting: false, filled: null, second: press(close) } };
  }
  const then = f.kind === "points" ? closingWords(f.kind, f.tickGoesWhenOpened).short : "The public board will then read Final.";
  return {
    ...open,
    state: "ready",
    band: "Ready",
    stateLine: `${cardsIn}.`,
    awayNote: "",
    dock: { says: `Next: close ${f.round}. ${then}`, waiting: false, filled: press(f.makesCut ? `${close} and make the cut` : close), second: null },
  };
}

/** THE SERVER'S ONE SENTENCE: the cut's part, then the round's own. "" when there is nothing to ask, and for a refusal, which nobody can agree to. */
export function closeAsks(cutAsk: string, check: { refuse: string } | { ask: string } | null): string {
  if (check && "refuse" in check) return "";
  return [cutAsk, check ? check.ask : cutAsk && "Finish the round and make the cut anyway?"].filter(Boolean).join(" ");
}

/** Does this yes answer this question: the same sentence, and nothing else. A bare `true` only while the screens of today send it. */
export function agreedToClose(agreed: unknown, asks: string): boolean {
  return agreed === true || agreed === asks;
}

export const CHANGED_WHILE_READING = "This changed while you were reading. Look again.";
