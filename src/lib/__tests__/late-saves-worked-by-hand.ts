import { KINDS, type Kind } from "./score-writers";

/**
 * WHAT OUGHT TO STAND AFTER EVERY LATE SAVE, WORKED FROM THE RULES BY A ROUTE OF ITS OWN (QA, 26 Dec 2026).
 *
 * This knows what the app cannot: who really pressed when, and who had seen what. So it never asks the app, and it imports nothing of it.
 * The four rules:
 *   1  the last score ENTERED stands
 *   2  a signed card is final
 *   3  a card the club holds is never replaced by an older one
 *   4  nothing a player saw as saved goes missing without words
 * Where the answer is not theirs outright, a ruling says so, BY NAME (`RULINGS`), and the row carries the name.
 *
 * A row is a few presses, in the order they were made, and the order their saves came to the club in. Every press gives one figure on a hole
 * they all want, and one on a hole of its own. A person's page has taken in the club's card as it stands at each press, unless a save of its
 * own is still on the way: then it has no signal, and has heard nothing since.
 */

export type Person = "ann" | "ben" | "desk" | "club";
export type Figure = number | "A" | "B" | "H" | null;
export type Step = { at: "press" | "in"; i: number };
export interface Row {
  kinds: readonly Kind[];
  steps: readonly Step[];
}
/** What a surface is, as far as the rules go. */
export interface Surface {
  name: string;
  base: readonly Figure[];
  /** By press: its figure on the hole they all want (hole 1), for two presses and for three; and on its own (hole 2 for the first press, 3 for the second, 4 for the third). */
  wants: { pairs: readonly Figure[]; triples: readonly Figure[] };
  owns: readonly Figure[];
  /** Whether one phone at a time keeps the card. */
  oneKeeper: boolean;
  /** Who signs: the player whose card it is, or the committee. */
  signer: "ann" | "club";
  /** A file that leaves the card finished returns it signed. */
  fileSigns: boolean;
  /** The desk's save names the whole card it read, and not a hole. */
  deskReadsItWhole: boolean;
  /** The club's own redraw makes another match: whatever was entered for the old one is not the new one's. */
  redrawIsAnother: boolean;
  /** A Clear takes the card away and what it kept of the presses with it, so a save it had once taken is told of the Clear. Otherwise it is an older press, and changes nothing. */
  clearForgets: boolean;
}

/** `in`: written. `nothing`: taken, and changes nothing: that person's later press is in, or it says what is there. `told`: refused, with words. */
export type Verdict = "in" | "nothing" | "told";
export interface Worked {
  verdicts: Verdict[];
  card: Figure[];
  signed: boolean;
  /** The rulings this row rests on, beside the four rules. */
  because: RulingName[];
  /** What no ruling answers, met on the way (`SILENCES`): the row is played, and nothing is expected of it that nobody has ruled. */
  silent: SilenceName[];
  /** What this row waits for (`WAITING`). The answer here is what the rules say, waiting or not. */
  waits: WaitName[];
}

export const RULINGS = {
  ASKED: {
    rule: 1,
    says: "Two people score one hole and neither had seen the other's: the second to arrive is asked, and what is there stands until they answer.",
    where: "src/lib/domain/card-write.ts and src/lib/domain/save-order.ts, line 6 of the rule",
  },
  THE_SAME_AGAIN: {
    rule: 1,
    says: "A press that says what is on the card already is no new score: nobody is asked about it, and an older score that comes after it is not kept out by it.",
    where: "src/lib/domain/save-order.ts, line 3 of the rule; Golf's ruling of 27 Dec 2026 for a file",
  },
  HANDS: {
    rule: 1,
    says: "One phone keeps a group's card. Once another has taken it over, the one that had it is refused from its next save, by name.",
    where: "src/app/actions/play.ts, keepGroup",
  },
  THE_DESK_READ_ANOTHER_MATCH: {
    rule: 1,
    says: "The desk's page names the whole match it read. Where anybody has changed any hole of it since, it cannot say which hole is meant, so nothing goes in and it is told to read the match again.",
    where: "src/lib/services/tapped-holes-write.ts, tapsInOrder",
  },
  THE_DESK_CHANGES_A_SIGNED_CARD: {
    rule: 2,
    says: "The committee, shown a signed card and asked, may change it, and its signature comes off.",
    where: "src/lib/domain/card-approval.ts, certificateAfter (26 Dec 2026)",
  },
  A_CLEAR_TAKES_WHAT_IT_SHOWED: {
    rule: 2,
    says: "Clear scores takes a returned card too, where the page that pressed it showed that very card. An approved one, or a confirmed match, has to be reopened first.",
    where: "src/app/actions/tournament.ts, clearRoundScores",
  },
  A_FILE_REPLACES: {
    rule: 4,
    says: "A file's figures go over the older ones there, on a returned card too, which is then returned by the file. A blank in it changes nothing.",
    where: "src/lib/guide-steps.ts, the import step; src/app/actions/tournament.ts, importScores (10 and 13 Dec 2026)",
  },
} as const;
export type RulingName = keyof typeof RULINGS;

/** Questions the table met that no ruling answers. Each is for the panel. */
export const SILENCES = {
  A_FILE_OVER_A_CONFIRMED_MATCH: "A file of who won each hole comes in for a match that is confirmed. A returned stroke card is ruled on, and a confirmed match is not.",
  A_CONFIRMATION_TAKEN_OFF: "A match is confirmed and then changed at the desk, and a hole given before the confirmation comes in after both. A signed stroke card counts as a press on every hole, and nobody has said it of a confirmed match.",
  NOTHING_TO_CONFIRM: "The committee confirms a match with holes still to play, or with none played.",
} as const;
export type SilenceName = keyof typeof SILENCES;

/** Rows that wait for a piece of work of their own. Each is played like the rest, and the run is red the day it needs no wait: its name then comes off. */
export const WAITING = {
  A_FILE_AND_A_LATER_PRESS: "Import is pressed, then somebody gives a score or clears the card, and that comes in first.",
  THE_DESK_AND_A_CONFIRMATION: "The committee confirms a match while a desk's page still shows it to be confirmed, and a hole is given on that page.",
} as const;
export type WaitName = keyof typeof WAITING;

export const personOf = (kind: Kind, surface: Surface): Person =>
  kind === "partner" ? "ben" : kind === "desk" ? "desk" : kind === "clear" || kind === "file" || kind === "redraw" ? "club" : kind === "signing" ? surface.signer : "ann";
export const givesAScore = (kind: Kind): boolean => kind !== "clear" && kind !== "redraw" && kind !== "signing";
/** The holes a press is on, from 0, and what it says there. */
export const figuresOf = (i: number, row: Row, surface: Surface): Map<number, Figure> =>
  new Map([[0, surface.wants[row.kinds.length > 2 ? "triples" : "pairs"][i]], [i + 1, surface.owns[i]]]);

/** Every order the saves can come in, the presses being made in turn. Two presses: three orders. Three: fifteen. */
export function ordersOf(presses: number): Step[][] {
  const grown = (steps: Step[], pressed: number, waiting: readonly number[]): Step[][] => [
    ...(pressed < presses ? grown([...steps, { at: "press", i: pressed }], pressed + 1, [...waiting, pressed]) : []),
    ...waiting.flatMap((i) => grown([...steps, { at: "in", i }], pressed, waiting.filter((w) => w !== i))),
    ...(pressed === presses && waiting.length === 0 ? [steps] : []),
  ];
  return grown([], 0, []);
}

/** Every pair, a kind with itself too, in every order: from the list, and never written out. */
export const PAIRS: Row[] = KINDS.flatMap((a) => KINDS.flatMap((b) => ordersOf(2).map((steps) => ({ kinds: [a, b], steps }))));

/** Those of them where two people, or one person twice, give a score: the ones a figure put back can hide in. */
export const TWO_SCORES: Row[] = PAIRS.filter(({ kinds }) => kinds.every(givesAScore));

/** The threes most likely to go wrong: a person's two presses with somebody else between or beside them, and a card signed or cleared among scores. */
export const RISKY: ReadonlyArray<readonly [Kind, Kind, Kind]> = [
  ["scorer", "desk", "scorer"],
  ["scorer", "scorer", "desk"],
  ["retry", "desk", "scorer"],
  ["scorer", "scorer", "signing"],
  ["scorer", "signing", "desk"],
  ["partner", "signing", "desk"],
  ["reload", "file", "scorer"],
  ["scorer", "clear", "scorer"],
  ["scorer", "redraw", "partner"],
  ["scorer", "scorer", "clear"],
  ["clear", "file", "scorer"],
];
export const TRIPLES: Row[] = RISKY.flatMap((kinds) => ordersOf(3).map((steps) => ({ kinds, steps })));

/** One thing that changed the card: by whom, by which press, and on which holes. */
interface Change {
  is: "score" | "cleared" | "signed";
  person: Person;
  press: number;
  holes: ReadonlySet<number>;
}
interface Pressed {
  /** How many changes this page had taken in. */
  saw: number;
  /** What it sends: hole, figure, and which press gave it. An earlier press of the same page still on its way goes along. */
  sends: Map<number, { figure: Figure; press: number }>;
  /** The card on that page once it was pressed. */
  shows: Figure[];
  sawSigned: boolean;
  /** Which match it was made for. */
  match: number;
}

export function worked(row: Row, surface: Surface): Worked {
  const everyHole = surface.base.map((_, h) => h);
  let card: Figure[] = [...surface.base];
  let signed = false;
  let match = 0;
  let keeper: Person = "ann";
  const changes: Change[] = [];
  const pressed: Pressed[] = [];
  const verdicts: Verdict[] = row.kinds.map(() => "told");
  const because = new Set<RulingName>();
  const silent = new Set<SilenceName>();
  const waits = new Set<WaitName>();
  /** Each person's last press the club has taken, by hole. A file is one press of the club's. */
  let taken: { person: Person; hole: number; press: number }[] = [];
  /** The press that last said again what was on the hole already. */
  const saidAgain = new Map<number, number>();
  /** Per person: what was still on its way, and what their page had taken in when it last had a signal. */
  const onTheWay = new Map<Person, number[]>();
  const page = new Map<Person, { saw: number; shows: Figure[]; signed: boolean; match: number }>();

  const change = (is: Change["is"], person: Person, press: number, holes: readonly number[], to: Figure[]) => {
    card = to;
    changes.push({ is, person, press, holes: new Set(holes) });
    for (const hole of holes) saidAgain.delete(hole);
  };
  const lastTaken = (person: Person, hole: number): number => Math.max(-1, ...taken.filter((t) => t.person === person && t.hole === hole).map((t) => t.press));
  /** What somebody else has done to this hole since the page took the card in. */
  const unseen = (from: Pressed, hole: number, person: Person): Change[] => changes.slice(from.saw).filter((c) => c.person !== person && c.holes.has(hole));

  const scoreComesIn = (i: number, person: Person): Verdict => {
    const from = pressed[i];
    if (surface.redrawIsAnother && from.match !== match) return "told";
    if (surface.oneKeeper && person !== "desk" && person !== keeper) {
      because.add("HANDS");
      return "told";
    }
    // A confirmed match is said to be one before anything else is asked of a player's save.
    if (signed && surface.signer === "club" && person !== "desk") return "told";
    const newest = [...from.sends].filter(([hole, { press }]) => lastTaken(person, hole) < press);
    const moves = newest.filter(([hole, { figure }]) => card[hole] !== figure);
    if (moves.length > 0) {
      if (signed && person !== "desk") return "told";
      if (signed && !from.sawSigned) {
        if (surface.signer === "club") waits.add("THE_DESK_AND_A_CONFIRMATION");
        return "told";
      }
      const others = moves.flatMap(([hole]) => unseen(from, hole, person));
      if (others.length > 0) {
        if (surface.signer === "club" && others.every((c) => c.is === "signed")) silent.add("A_CONFIRMATION_TAKEN_OFF");
        // Entered after them, it is the newer score, and waits for an answer all the same.
        if (others.every((c) => c.press < i)) because.add("ASKED");
        return "told";
      }
      if (person === "desk" && surface.deskReadsItWhole && changes.slice(from.saw).some((c) => c.person !== person && c.is !== "signed")) {
        because.add("THE_DESK_READ_ANOTHER_MATCH");
        return "told";
      }
      if (signed) because.add("THE_DESK_CHANGES_A_SIGNED_CARD");
      if (moves.some(([hole, { press }]) => (saidAgain.get(hole) ?? -1) > press)) because.add("THE_SAME_AGAIN");
    }
    for (const [hole, { figure, press }] of newest) {
      taken.push({ person, hole, press });
      if (card[hole] === figure) saidAgain.set(hole, Math.max(press, saidAgain.get(hole) ?? -1));
    }
    if (moves.length === 0) return "nothing";
    const to = new Map(moves.map(([hole, { figure }]) => [hole, figure]));
    change("score", person, i, [...to.keys()], card.map((v, h) => (to.has(h) ? to.get(h)! : v)));
    signed = false;
    return "in";
  };

  const comesIn = (i: number): Verdict => {
    const kind = row.kinds[i];
    const from = pressed[i];
    const blank = card.every((v) => v === null);
    if (kind === "clear" || kind === "redraw") {
      if (signed && surface.signer === "club") return "told";
      if (kind === "redraw" && surface.redrawIsAnother && from.match !== match) return "told";
      if (!blank && changes.length > from.saw) return "told";
      if (signed) because.add("A_CLEAR_TAKES_WHAT_IT_SHOWED");
      // With nothing on the card there is nothing to take, and nothing to be told of.
      if (!blank) change("cleared", "club", i, everyHole, card.map(() => null));
      if (!blank && surface.clearForgets) taken = [];
      signed = false;
      if (kind === "redraw" && surface.redrawIsAnother) match += 1;
      return "in";
    }
    if (kind === "signing") {
      if (signed && from.sawSigned) return "in";
      if (surface.redrawIsAnother && from.match !== match) return "told";
      if (card.some((v, h) => v !== from.shows[h])) return "told";
      if (card.some((v) => v === null)) {
        if (surface.signer === "club") silent.add("NOTHING_TO_CONFIRM");
        return "told";
      }
      if (!signed) change("signed", personOf(kind, surface), i, everyHole, [...card]);
      signed = true;
      return "in";
    }
    if (kind === "file") {
      const says = figuresOf(i, row, surface);
      if (signed && surface.signer === "club") {
        silent.add("A_FILE_OVER_A_CONFIRMED_MATCH");
        return "told";
      }
      const moves = [...says.keys()].filter((hole) => card[hole] !== says.get(hole));
      // Somebody's newer score is there already, or a newer Clear: this file is the older of the two.
      const newer = changes.some((c) => c.press > i && c.is === "cleared");
      if (newer || moves.some((hole) => taken.some((t) => t.hole === hole && t.press > i))) {
        waits.add("A_FILE_AND_A_LATER_PRESS");
        return "told";
      }
      if (changes.some((c) => moves.some((hole) => c.holes.has(hole)))) because.add("A_FILE_REPLACES");
      if (moves.length > 0) change("score", "club", i, moves, card.map((v, h) => says.get(h) ?? v));
      for (const hole of says.keys()) {
        taken.push({ person: "club", hole, press: i });
        if (!moves.includes(hole)) saidAgain.set(hole, i);
      }
      signed = signed || (surface.fileSigns && card.every((v) => v !== null));
      return "in";
    }
    return scoreComesIn(i, personOf(kind, surface));
  };

  for (const { at, i } of row.steps) {
    const kind = row.kinds[i];
    const person = personOf(kind, surface);
    if (at === "in") {
      verdicts[i] = comesIn(i);
      onTheWay.set(person, (onTheWay.get(person) ?? []).filter((w) => w !== i));
      continue;
    }
    const waiting = person === "club" ? [] : (onTheWay.get(person) ?? []);
    if (waiting.length === 0) page.set(person, { saw: changes.length, shows: [...card], signed, match });
    const now = page.get(person)!;
    // Whoever gives a score has the card in hand: they take it over first, where they have a signal to do it with.
    if (surface.oneKeeper && givesAScore(kind) && waiting.length === 0 && (person === "ann" || person === "ben")) keeper = person;
    const sends = new Map(waiting.flatMap((w) => (givesAScore(row.kinds[w]) ? [...pressed[w].sends] : [])));
    if (givesAScore(kind)) for (const [hole, figure] of figuresOf(i, row, surface)) sends.set(hole, { figure, press: i });
    // What an earlier press of this page says is on its screen already, unless a later one has said something else since.
    const mine = givesAScore(kind) ? figuresOf(i, row, surface) : new Map<number, Figure>();
    const shows = now.shows.map((v, h) => (mine.has(h) ? mine.get(h)! : v));
    pressed[i] = { saw: now.saw, sends, shows, sawSigned: now.signed, match: now.match };
    page.set(person, { ...now, shows });
    onTheWay.set(person, [...waiting, i]);
    // Sent again: it was stored as it was pressed, and only its answer was lost. What comes in later is the same save.
    if (kind === "retry") scoreComesIn(i, person);
  }
  return { verdicts, card, signed, because: [...because], silent: [...silent], waits: [...waits] };
}

/** A row's name: who, and in which order. */
export const orderWords = (row: Row): string => row.steps.map(({ at, i }) => (at === "press" ? `${"abc"[i]} pressed` : `${"abc"[i]} in`)).join(", ");

/* ── the cards it is played on ────────────────────────────────────────── */

export const HOLES = 18;
const FOURS: readonly Figure[] = new Array<Figure>(HOLES).fill(4);
/** Eighteen holes played, all square and never decided before the last: it can be confirmed whatever is given here. Not all halved, which is how a typed result is written out. */
const ALL_SQUARE: readonly Figure[] = Array.from({ length: HOLES }, (_, h) => (h > 3 && h < 8 ? (h % 2 === 0 ? "A" : "B") : "H"));
/** A stroke card one phone at a time keeps for the group. */
const MEDAL = { owns: [5, 6, 7], oneKeeper: true, signer: "ann", fileSigns: true, deskReadsItWhole: false, redrawIsAnother: false, clearForgets: true } as const;
/** A singles match kept by who won each hole. Either player's phone may keep it. */
const TAPPED = { base: ALL_SQUARE, owns: ["A", "B", "A"], oneKeeper: false, signer: "club", fileSigns: false, deskReadsItWhole: true, redrawIsAnother: true, clearForgets: false } as const;

/**
 * On each kind of card, all the pairs with every figure different. And those of two scores again, with the last one putting back what the hole
 * held first: a 4 that was a 5 in between looks like a hole nobody touched, and a page that compares figures alone lets the older one in.
 */
export const PLAYED_ON: { on: "medal" | "tapped"; surface: Surface; rows: Row[] }[] = [
  { on: "medal", surface: { ...MEDAL, name: "a medal card with its first hole to play", base: FOURS.map((v, h) => (h === 0 ? null : v)), wants: { pairs: [5, 6], triples: [5, 6, 7] } }, rows: PAIRS },
  { on: "medal", surface: { ...MEDAL, name: "a finished medal card", base: FOURS, wants: { pairs: [5, 6], triples: [5, 6, 7] } }, rows: PAIRS },
  { on: "medal", surface: { ...MEDAL, name: "a finished medal card, and its first score put back", base: FOURS, wants: { pairs: [5, 4], triples: [5, 6, 4] } }, rows: [...TWO_SCORES, ...TRIPLES] },
  { on: "tapped", surface: { ...TAPPED, name: "a match kept by who won each hole", wants: { pairs: ["A", "B"], triples: ["A", "B", "H"] } }, rows: PAIRS },
  { on: "tapped", surface: { ...TAPPED, name: "a match kept by who won each hole, and its first result put back", wants: { pairs: ["A", "H"], triples: ["A", "B", "H"] } }, rows: [...TWO_SCORES, ...TRIPLES] },
];
