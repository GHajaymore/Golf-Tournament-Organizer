/**
 * WHAT THE CLUB MUST HOLD, WORKED OUT FROM WHAT PEOPLE PRESSED AND NOTHING ELSE (QA, 19 Dec 2026).
 *
 * A match somebody entered stands under the scores put over it, and comes back when the last of them is taken off. This is the
 * second route to that rule: it is written from the rule in words, by somebody who did not write the app's, and it imports
 * nothing of the app. It is given a HISTORY (who pressed what, whether it arrived, whether the answer was heard) and looks back
 * over it. It never asks what was "kept": that is the app's way of doing it, and only the app's.
 *
 * Three parts:
 *   1. `account(history)`: what the club must hold after it, and what each press must have been answered.
 *   2. A stand-in club and a stand-in phone, which go forward a step at a time and do keep things. They are there to be judged
 *      by 1 and to be broken on purpose (`FAULTS`), so it is known that each fault is seen, as its own kind of wrong.
 *   3. `walk`: every history up to a length, with counts of what it met. A count under its floor is a failure
 *      (`underTheFloors`): a walk that met nothing also finds nothing wrong.
 *
 * The real actions are judged by the same `account` in `src/lib/__tests__/an-entry-comes-back.audit.test.ts`.
 *
 *   node scripts/qa/put-back-account.mjs            the whole walk, in under a minute
 *   node scripts/qa/put-back-account.mjs faults     and each planted fault, in another twenty seconds
 *
 * @typedef {"A1" | "A2" | "B1"} Cell            hole 1 and 2 on side A's card, hole 1 on side B's
 * @typedef {number | "P" | null} Score          strokes, a pick-up, or blank
 * @typedef {Record<Cell, Score>} Cards
 * @typedef {"answered" | "lost" | "none" | "apart"} Way
 *   answered: done and heard. lost: done, and the answer never came. none: it never arrived.
 *   apart: the card is stored and the match is not worked out yet. A later "lands" finishes it; with none, the app stopped there.
 * @typedef {object} Entry                       something a person entered for the match
 * @property {string} id
 * @property {"result" | "holes" | "absence" | "concession"} kind
 * @property {boolean} finished                  the match is over: a Final result, a concession, an absence, or holes that decide it (`isOver`)
 * @property {Record<number, string>} [holes]    who won each hole tapped
 * @property {string | null} [lays]              tapped over this Final result, by the screen that showed it
 * @typedef {object} Press
 * @property {"mine" | "other" | "desk"} by      this phone, another phone, the desk. The last two have just loaded the match.
 * @property {"score" | "tap" | "result" | "clear" | "save now" | "reload" | "lands" | "concede" | "sign" | "players"} did
 * @property {Way} way
 * @property {Cell} [cell]
 * @property {Score} [value]
 * @property {number} [hole]
 * @property {string | null} [won]
 * @property {Entry} [entry]
 * @typedef {object} Start
 * @property {string} name
 * @property {Entry | null} entry
 * @property {"pending" | "confirmed" | "disputed"} status
 * @property {Partial<Cards>} cards
 * @property {"now" | "old" | "own card"} page   "old": opened before the deploy, so it names nothing. "own card": a player's, which names nothing either.
 * @property {Score} on                          what this start types for a score put on
 * @typedef {{ start: Start, presses: Press[] }} History
 */

/** @type {Cell[]} */
const CELLS = ["A1", "A2", "B1"];
/** @type {Cell[]} */
const MINE = ["A1", "A2"];
/** @returns {Cards} */
const blank = () => ({ A1: null, A2: null, B1: null });
const same = (/** @type {Cards} */ a, /** @type {Cards} */ b) => CELLS.every((c) => a[c] === b[c]);

/**
 * The holes two cards make, by the Rules: the lower score wins the hole, the same score halves it, a pick-up loses to a score
 * and halves with a pick-up (Rule 3.2c). Only hole 1 has both sides here, so it is the only one that can be decided.
 * @param {Cards} cards
 * @returns {Record<number, string>}
 */
export function holesFrom({ A1, B1 }) {
  if (A1 === null || B1 === null) return {};
  const of = (/** @type {Score} */ s) => (s === "P" ? Infinity : Number(s));
  return { 1: of(A1) === of(B1) ? "H" : of(A1) < of(B1) ? "A" : "B" };
}
const none = (/** @type {Record<number, string>} */ holes) => Object.keys(holes).length === 0;
export const holesSaid = (/** @type {Record<number, string>} */ holes) =>
  none(holes) ? "no result" : Object.keys(holes).map(Number).sort((a, b) => a - b).map((h) => `${h}${holes[h]}`).join(" ");

/**
 * Whether the holes won and halved so far end an 18-hole match: one side leads by more holes than are left to play
 * (Rule 3.2a(3)), or none is left.
 * @param {Record<number, string>} holes
 */
export function isOver(holes) {
  const won = Object.values(holes);
  const lead = Math.abs(won.filter((w) => w === "A").length - won.filter((w) => w === "B").length);
  const left = 18 - won.length;
  return left === 0 || lead > left;
}

/* ── 1. The account ───────────────────────────────────────────────────── */

/**
 * What took effect, one after another. `word`: somebody's word on the match, which ends whatever was under it. An entry, or
 * null for "there is none" (a Clear, new players, a signature on what the cards made).
 * @typedef {{ at: number, cards: Cards, word?: Entry | null, status?: string, since?: number, stored?: boolean }} Act
 */

/**
 * The match as these acts leave it. Looks back to the last word somebody gave, then forward over the scores since.
 * An entry stands while every score on the cards is one that was there when it last stood.
 * @param {Act[]} acts
 */
function standing(acts) {
  let w = acts.length - 1;
  while (acts[w].word === undefined) w -= 1;
  const { word } = acts[w];
  const now = acts[acts.length - 1].cards;
  if (!word) return { entry: null, over: false, status: "pending", since: acts[w].since ?? acts[w].at, now };
  let asItStood = acts[w].cards;
  let since = acts[w].since ?? acts[w].at;
  let status = acts[w].status ?? "pending";
  let over = false;
  for (const act of acts.slice(w + 1)) {
    const scoreOver = word.kind !== "concession" && !act.stored && CELLS.some((c) => act.cards[c] !== null && act.cards[c] !== asItStood[c]);
    if (!scoreOver) {
      if (over) {
        // Back, and waiting for approval from now. A result in dispute is still in dispute.
        since = act.at;
        status = status === "disputed" ? "disputed" : "pending";
      }
      asItStood = act.cards;
    }
    over = scoreOver;
  }
  return { entry: word, over, status, since, now };
}

/**
 * @typedef {object} Verdict
 * @property {string} was        what this press was, in a few words: the kind it is counted as
 * @property {boolean} refused
 * @property {Entry | null} over the entry that was standing or kept when it came
 * @typedef {object} Held
 * @property {string | null} entry   the id of the entry that shows, or null
 * @property {Record<number, string>} holes   who won each hole, where no Final result shows
 * @property {string | null} status  its sign-off; null where the match is worked from the cards
 * @property {number | null} scored  the press its scored time is from, 0 for the start's own. Null for an entry whose match is not
 *   over: it must have NO time, or 24 hours later it counts as signed off and the next hole is refused (golf ruling, 20 Dec).
 *   Null too where the match is worked from the cards, and is not asked there.
 * @typedef {object} Account
 * @property {Verdict[]} verdicts
 * @property {Held} held
 * @property {Held | null} orStill   the app stopped between the two steps: what it held before is right too, until the next save
 * @property {Cards} cards
 * @property {string | null} kept    the entry that must come back when the scores over it are off
 */

/**
 * @param {History} history
 * @returns {Account}
 */
export function account({ start, presses }) {
  /** @type {Act[]} */
  const acts = [{ at: 0, cards: { ...blank(), ...start.cards }, word: start.entry, status: start.status }];
  /** @type {Verdict[]} */
  const verdicts = [];
  // What this phone has been shown: each entry ever, and when an entry was last on its screen.
  const shown = new Set(start.entry ? [start.entry.id] : []);
  let entryShownAt = 0;
  // What it has typed that nobody has told it is at the club, and every score the club may have on each hole for all it knows.
  /** @type {Map<Cell, { value: Score, at: number, cleared?: boolean }>} */
  let typed = new Map();
  /** @type {Record<Cell, Set<Score>>} */
  let maybe = { A1: new Set(), A2: new Set(), B1: new Set() };
  /** @type {{ entry: Entry, at: number } | null} */
  let resultWaiting = null;
  /** The holes on this phone's card: what it tapped, over what it was shown. @type {Record<number, string>} */
  let tapped = {};
  let workedAt = 0;
  const now = () => standing(acts);
  const heard = (/** @type {number} */ at, saved = true) => {
    const is = now();
    maybe = { A1: new Set([is.now.A1]), A2: new Set([is.now.A2]), B1: new Set([is.now.B1]) };
    if (saved) typed = new Map();
    if (is.entry && !is.over) {
      shown.add(is.entry.id);
      entryShownAt = at;
    }
    tapped = is.entry?.kind === "holes" && !is.over ? { ...is.entry.holes } : !is.entry || is.over ? holesFrom(is.now) : {};
  };
  heard(0);

  /** @param {Held["entry"]} id @param {ReturnType<typeof standing>} is @returns {Held} */
  const asHeld = (id, is) =>
    id === null
      ? { entry: null, holes: holesFrom(is.now), status: null, scored: null }
      : { entry: id, holes: is.entry?.holes ?? {}, status: is.status, scored: is.entry?.finished ? is.since : null };
  const held = (is = now()) => asHeld(is.entry && !is.over ? is.entry.id : null, is);
  let before = held();

  /** One card of this phone's, or another's, reaching the club. @param {Map<Cell, { value: Score, at: number }>} puts */
  const card = (puts, /** @type {number} */ at, /** @type {Press} */ p) => {
    const is = now();
    const changes = [...puts].filter(([c, { value }]) => is.now[c] !== value);
    const stranger = p.by === "mine" && changes.some(([c]) => !maybe[c].has(is.now[c]));
    if (stranger) return { was: "a score on a hole changed elsewhere", refused: true };
    if (changes.length === 0) return { was: "nothing new", refused: false };
    const cards = { ...is.now };
    for (const [c, { value }] of changes) cards[c] = value;
    const on = changes.filter(([, { value }]) => value !== null);
    if (!is.entry) {
      acts.push({ at, cards });
      return { was: "a score on a match with no entry", refused: false };
    }
    if (is.over) {
      acts.push({ at, cards });
      return { was: now().over ? "a score on a match already worked" : "the entry came back", refused: false };
    }
    if (on.length === 0) {
      acts.push({ at, cards });
      return { was: "an old score off", refused: false };
    }
    if (is.entry.kind === "concession") {
      acts.push({ at, cards });
      return { was: "a score under a concession", refused: false };
    }
    if (p.by === "mine" && is.entry.kind !== "absence") {
      const named = start.page === "now" ? shown.has(is.entry.id) : !is.entry.finished;
      if (!named) return { was: is.entry.finished ? "a score over an entry it did not name" : "a score over holes it did not name", refused: true };
    }
    // Typed first, and the match shown since: the match shown stands over them.
    if (p.by === "mine" && start.page === "now" && on.every(([, s]) => s.at <= entryShownAt)) {
      acts.push({ at, cards, stored: true });
      return { was: "scores stored under the match shown", refused: false };
    }
    acts.push({ at, cards });
    const again = on.some(([c, { value }]) => value === start.cards[c]);
    return { was: again ? "an old score typed again" : "a score over an entry", refused: false };
  };

  /** A Final result under the holes a screen tapped over it, and how it was signed. @type {Map<string, Entry>} */
  const laid = new Map();
  /** @type {Map<string, string>} */
  const laidStatus = new Map();

  /** Whether everything on the match is something this phone was shown. */
  const allSeen = (/** @type {ReturnType<typeof standing>} */ is) =>
    is.entry && !is.over ? shown.has(is.entry.id) : CELLS.every((c) => is.now[c] === null || maybe[c].has(is.now[c]));

  /** @param {Press} p @param {number} at @returns {Omit<Verdict, "over">} */
  const entering = (p, at) => {
    const is = now();
    const entry = /** @type {Entry} */ (p.entry);
    if (p.by === "mine") {
      if (is.entry?.id === entry.id && !is.over) return { was: "nothing new", refused: false };
      // Asked of what shows at the club. Between the two steps that is still the match as it was before them.
      const unseen = before.entry !== null ? !shown.has(before.entry) : !none(before.holes) && !allSeen(is);
      if (unseen) return { was: "a result over a match it had not seen", refused: true };
    }
    acts.push({ at, cards: is.now, word: entry });
    return { was: p.by === "mine" ? "a result entered here" : "a result entered elsewhere", refused: false };
  };

  /** @param {Press} p @param {number} at @returns {Omit<Verdict, "over">} */
  const tapping = (p, at) => {
    const is = now();
    const standsNow = is.entry && !is.over ? is.entry : null;
    if (p.by !== "mine") {
      const holes = { ...before.holes };
      if (p.won) holes[Number(p.hole)] = p.won;
      else delete holes[Number(p.hole)];
      acts.push({ at, cards: is.now, word: none(holes) ? null : { .../** @type {Entry} */ (p.entry), holes, finished: isOver(holes) } });
      return { was: "a hole tapped elsewhere", refused: false };
    }
    if (none(tapped) && (standsNow ? standsNow.kind !== "holes" : none(holesFrom(is.now)))) return { was: "nothing new", refused: false };
    if (standsNow ? !shown.has(standsNow.id) : !none(holesFrom(is.now)) && !allSeen(is)) return { was: "a hole over a match it had not seen", refused: true };
    const under = standsNow ? (standsNow.kind === "result" ? standsNow : standsNow.lays ? laid.get(standsNow.id) : null) : null;
    if (none(tapped) && under) {
      acts.push({ at, cards: is.now, word: under, status: laidStatus.get(under.id) === "disputed" ? "disputed" : "pending", since: at });
      return { was: "the entry came back off the holes", refused: false };
    }
    /** @type {Entry} */
    const entry = { id: `T${at}`, kind: "holes", finished: isOver(tapped), holes: { ...tapped }, lays: under ? under.id : null };
    if (under) {
      laid.set(entry.id, under);
      if (standsNow === under) laidStatus.set(under.id, is.status);
    }
    const ends = !standsNow && is.entry !== null;
    acts.push({ at, cards: is.now, word: none(tapped) ? null : entry });
    shown.add(entry.id);
    return { was: standsNow === under && under ? "a hole over an entry" : ends ? "a hole over a match already worked" : "a hole on a match with no entry", refused: false };
  };

  presses.forEach((p, k) => {
    const at = k + 1;
    const is = now();
    const arrives = p.way !== "none";
    /** @type {Omit<Verdict, "over">} */
    let v = { was: "never arrived", refused: false };
    const sends = () => {
      const sent = new Map(typed);
      if (!arrives) return;
      v = card(sent, at, p);
      if (p.way !== "answered") for (const [c, { value }] of sent) maybe[c].add(value);
    };
    if (p.did === "score" && p.by === "mine") {
      typed.set(/** @type {Cell} */ (p.cell), { value: p.value ?? null, at });
      sends();
    } else if (p.did === "score") {
      v = card(new Map([[/** @type {Cell} */ (p.cell), { value: p.value ?? null, at }]]), at, p);
      v = { ...v, was: "a score entered elsewhere" };
    } else if (p.did === "save now") {
      if ([...typed.values()].some((t) => !t.cleared)) sends();
      else if (resultWaiting && arrives) v = entering({ ...p, entry: resultWaiting.entry }, at);
    } else if (p.did === "result") {
      if (p.by === "mine") {
        shown.add(/** @type {Entry} */ (p.entry).id);
        entryShownAt = at;
        resultWaiting = { entry: /** @type {Entry} */ (p.entry), at };
      }
      if (arrives) v = entering(p, at);
    } else if (p.did === "tap") {
      if (p.by === "mine") {
        tapped = { ...tapped };
        if (p.won) tapped[Number(p.hole)] = p.won;
        else delete tapped[Number(p.hole)];
      }
      if (arrives) v = tapping(p, at);
    } else if (p.did === "clear") {
      const signed = before.entry !== null && before.status === "confirmed";
      if (arrives && (signed || (p.by === "mine" && !allSeen(is)))) v = { was: signed ? "a Clear of a confirmed result" : "a Clear of a match it had not seen", refused: true };
      else if (arrives) {
        acts.push({ at, cards: blank(), word: null });
        v = { was: p.by === "mine" ? "a Clear here" : "a Clear elsewhere", refused: false };
      }
      // With no answer the screen is empty, and what it had typed is off it.
      if (p.by === "mine" && p.way !== "answered") {
        for (const c of MINE) {
          typed.set(c, { value: null, at, cleared: true });
          if (arrives && !v.refused) maybe[c].add(null);
        }
        resultWaiting = null;
        tapped = {};
      }
    } else if (p.did === "players") {
      acts.push({ at, cards: blank(), word: null });
      v = { was: "the players changed", refused: false };
    } else if (p.did === "sign") {
      acts.push({ at, cards: is.now, word: null });
      v = { was: "a signature on the worked match", refused: false };
    } else if (p.did === "concede") {
      acts.push({ at, cards: is.now, word: p.entry });
      v = { was: "a concession elsewhere", refused: false };
    } else if (p.did === "reload") v = { was: "a reload", refused: false };
    else if (p.did === "lands") v = { was: "the working-out landed", refused: false };

    const saved = arrives && !v.refused;
    const isCard = p.did === "score" || p.did === "save now";
    // A card is worked out in its second step. Everything else is one.
    const worksNow = saved && (p.did === "lands" || (isCard && p.way !== "apart") || (!isCard && p.did !== "reload"));
    if (worksNow) workedAt = at;
    if (p.by === "mine" && (p.did === "reload" || p.did === "lands" || p.way === "answered")) {
      if (saved && isCard && resultWaiting && now().entry?.id !== resultWaiting.entry.id) {
        // The card was answered. The result typed here still is not, and is still on the screen where nothing is over it.
        const was = entryShownAt;
        heard(at);
        entryShownAt = Math.max(was, entryShownAt);
      } else {
        // Only a card, or a Clear, says what became of the scores typed here. Under a result or a hole they still wait.
        heard(at, saved && (isCard || p.did === "clear"));
        if (saved && (p.did === "result" || p.did === "clear" || p.did === "save now")) resultWaiting = null;
      }
    }
    verdicts.push({ ...v, over: is.entry });
    const left = now();
    if (worksNow || (left.entry !== null && !left.over)) before = held(left);
  });

  const is = now();
  const must = held(is);
  // Stopped between the steps: the match as it was last worked out is still there, over the cards as they are now.
  const lastStore = acts.reduce((last, act) => (act.word === undefined ? act.at : last), 0);
  const unfinished = workedAt < lastStore && (is.entry === null || is.over);
  return { verdicts, held: must, orStill: unfinished && JSON.stringify(before) !== JSON.stringify(must) ? before : null, cards: is.now, kept: is.over && is.entry ? is.entry.id : null };
}

/* ── 2. A stand-in club and phone, to be judged and to be broken ─────────── */

/**
 * Each fault planted in the stand-in, and the kind of wrong it must be seen as. The letters are QA's conditions of 19 Dec.
 * @type {Record<string, { plants: string, seenAs: string[] }>}
 */
export const FAULTS = {
  "1a": { plants: "the working-out does not ask that the entry it goes over is still kept", seenAs: ["the entry is gone", "a later entry is gone"] },
  "1b": { plants: "the cards are kept again while the first working-out is still to come", seenAs: ["the entry shows with a score still over it"] },
  "1c": { plants: "a save that changes nothing does not finish a working-out that stopped", seenAs: ["the entry shows with a score still over it"] },
  "1d-nothing": { plants: "a hole card with nothing new is written over a Final result", seenAs: ["the entry is gone", "a later entry is gone"] },
  "1d-any": { plants: "any tap ends what was kept", seenAs: ["the entry is gone"] },
  "1d-every": { plants: "another phone's tap carries on what was kept", seenAs: ["an old entry came back over a newer one"] },
  "1e": { plants: "an entry comes back with its old time", seenAs: ["it came back with its old time"] },
  "1e-always": { plants: "an entry whose match is not over comes back with a scored time", seenAs: ["an entry that is not over has a scored time"] },
  "1e-never": { plants: "an entry whose match is over comes back with no scored time", seenAs: ["it came back with no scored time"] },
  "1f": { plants: "a disputed result comes back as not disputed", seenAs: ["the sign-off is wrong"] },
  "1g": { plants: "new players, or a first signature, leave what was kept", seenAs: ["an old entry came back over a newer one", "an entry came back after it was cleared"] },
  "off-is-new": { plants: "a score taken off counts as a new one", seenAs: ["the entry is gone"] },
  "no-name": { plants: "a new score is not asked which entry it goes over", seenAs: ["a later entry is gone"] },
  "kept-after": { plants: "the cards are kept as they are after the write", seenAs: ["the entry shows with a score still over it"] },
  "early-back": { plants: "the entry comes back when any one score is taken off", seenAs: ["the entry shows with a score still over it"] },
  "clear-leaves": { plants: "a Clear leaves what was kept", seenAs: ["an entry came back after it was cleared"] },
  "quiet-answer": { plants: "an answer leaves out the match the club holds", seenAs: ["a save was answered wrongly"] },
  "pick-up": { plants: "a pick-up is not a score", seenAs: ["the entry shows with a score still over it"] },
  "refused-kept": { plants: "a refused card is stored all the same", seenAs: ["the cards are wrong"] },
  "typed-again": { plants: "an old score typed again is taken for one that was there", seenAs: ["row 12: an old score typed again"] },
  "as-at-7299": { plants: "the club keeps nothing and the phone sends its old entry from memory", seenAs: ["the entry is gone", "an old entry came back over a newer one", "a match was sent with nobody pressing"] },
};

/** The stand-in club: one row, its cards, what it keeps, and work it still owes. */
class Club {
  /** @param {Start} start @param {string | null} fault */
  constructor(start, fault) {
    this.fault = fault;
    this.cards = { ...blank(), ...start.cards };
    /** `since`: the press its scored time is from; null for none. @type {{ entry: Entry | null, holes: Record<number, string>, status: string, since: number | null }} */
    this.row = { entry: start.entry, holes: start.entry ? start.entry.holes ?? {} : holesFrom(this.cards), status: start.status, since: start.entry?.finished ? 0 : null };
    /** @type {{ entry: Entry, status: string, cards: Cards, since: number | null, by: "cards" | "holes" } | null} */
    this.kept = null;
    this.old = start.cards;
  }
  copy() {
    /** @type {Club} */
    const c = Object.create(Club.prototype);
    return Object.assign(c, this);
  }
  keep(/** @type {"cards" | "holes"} */ by, cards = this.cards) {
    const { entry, status, since } = this.row;
    if (entry) this.kept = { entry, status, cards, since, by };
  }
  putBack(/** @type {number} */ at) {
    if (!this.kept) return;
    const { entry, status, since } = this.kept;
    const timed = this.fault === "1e-always" || (entry.finished && this.fault !== "1e-never");
    this.row = { entry, holes: entry.holes ?? {}, status: status === "disputed" && this.fault !== "1f" ? "disputed" : "pending", since: this.fault === "1e" ? since : timed ? at : null };
    this.kept = null;
  }
  /** Step one: the card, and what is kept or put back with it. */
  card(/** @type {{ puts: [Cell, Score][], saw: Record<Cell, Set<Score>> | null, names: Set<string> | null | "fresh", stands: boolean }} */ { puts, saw, names, stands }, /** @type {number} */ at) {
    const { fault, row, cards } = this;
    const isScore = (/** @type {Score} */ s) => s !== null && !(fault === "pick-up" && s === "P");
    const changes = puts.filter(([c, v]) => cards[c] !== v);
    if (saw && changes.some(([c]) => !saw[c].has(cards[c]))) return false;
    const finishes = fault !== "1c";
    if (changes.length === 0 && fault !== "as-at-7299") return finishes ? true : "leave";
    const next = { ...cards };
    for (const [c, v] of changes) next[c] = v;
    const on = changes.filter(([c, v]) => isScore(v) && !(fault === "typed-again" && v === this.old[c]));
    const stillKept = this.kept?.by === "cards" ? this.kept : null;
    // The first save's working-out is still to come, so the row still shows the entry that is kept.
    const inTheGap = stillKept !== null && row.entry === stillKept.entry;
    const entry = row.entry && row.entry.kind !== "concession" ? row.entry : null;
    if (fault === "as-at-7299") {
      if (entry && entry.finished && entry.kind !== "absence" && names !== "fresh" && !names?.has(entry.id)) return changes.length === 0 ? "leave" : false;
      this.cards = next;
      this.kept = null;
      return true;
    }
    if (entry && (!inTheGap || fault === "1b")) {
      if (on.length > 0 || fault === "off-is-new") {
        const named = names === "fresh" || entry.kind === "absence" || fault === "no-name" || (names === null ? !entry.finished : names.has(entry.id));
        if (!named) {
          if (fault === "refused-kept") this.cards = next;
          return false;
        }
        if (stands && on.length > 0) {
          this.cards = next;
          return "leave";
        }
        this.keep("cards", fault === "kept-after" || (fault === "1b" && inTheGap) ? next : cards);
        this.cards = next;
        return true;
      }
      this.cards = next;
      return "leave";
    }
    this.cards = next;
    if (stillKept) {
      const off = changes.some(([, v]) => v === null);
      const left = CELLS.some((c) => isScore(next[c]) && next[c] !== stillKept.cards[c]);
      if (!left || (fault === "early-back" && off)) {
        this.putBack(at);
        return "leave";
      }
    }
    return true;
  }
  /** Step two: the match worked from the cards as they are now, over the entry that is kept and over nothing else. */
  work(/** @type {number} */ at) {
    const { entry } = this.row;
    if (entry?.kind === "concession") return;
    const worked = () => void (this.row = { entry: null, holes: holesFrom(this.cards), status: "pending", since: at });
    if (!entry) return worked();
    if (this.fault === "as-at-7299" || this.fault === "1a") return worked();
    if (this.kept && this.kept.by === "cards" && this.kept.entry === entry) worked();
  }
  holes(/** @type {{ holes: Record<number, string>, names: Set<string> | "fresh", seenCards: boolean, id: string, carries: boolean }} */ { holes, names, seenCards, id, carries }, /** @type {number} */ at) {
    const { fault, row } = this;
    const entry = row.entry;
    const nothing = none(holes) && (entry ? entry.kind !== "holes" : none(row.holes));
    if (nothing && fault !== "1d-nothing") return true;
    if (nothing && !entry) return true;
    if (names !== "fresh" && (entry ? !names.has(entry.id) : !none(row.holes) && !seenCards)) return false;
    const carriesOn = fault === "1d-any" ? false : fault === "1d-every" ? this.kept?.by === "holes" : carries && this.kept?.by === "holes";
    if (none(holes) && carriesOn) {
      this.putBack(at);
      return true;
    }
    if (entry?.kind === "result" && carries && !nothing && fault !== "as-at-7299") this.keep("holes");
    else if (!carriesOn) this.kept = null;
    this.row = none(holes)
      ? { entry: null, holes: {}, status: "pending", since: at }
      : { entry: { id, kind: "holes", finished: isOver(holes), holes }, holes, status: "pending", since: isOver(holes) ? at : null };
    return true;
  }
  result(/** @type {Entry} */ entry, /** @type {Set<string> | "fresh"} */ names, /** @type {boolean} */ seenCards, /** @type {number} */ at) {
    const is = this.row.entry;
    if (is?.id === entry.id) return true;
    if (names !== "fresh" && (is ? !names.has(is.id) : !none(this.row.holes) && !seenCards)) return false;
    this.kept = null;
    this.row = { entry, holes: entry.holes ?? {}, status: "pending", since: at };
    return true;
  }
  empty(/** @type {number} */ at, leaves = false) {
    if (!leaves) this.kept = null;
    else if (this.kept) this.kept = { ...this.kept, cards: blank() };
    this.cards = blank();
    this.row = { entry: null, holes: {}, status: "pending", since: at };
  }
  clear(/** @type {Set<string> | "fresh"} */ names, /** @type {boolean} */ seenCards, /** @type {number} */ at) {
    const { entry, status } = this.row;
    if (entry && status === "confirmed") return false;
    if (names !== "fresh" && !(entry && entry !== this.kept?.entry ? names.has(entry.id) : seenCards)) return false;
    this.empty(at, this.fault === "clear-leaves");
    return true;
  }
  /** @returns {Held} */
  look() {
    const { entry, holes, status, since } = this.row;
    return entry ? { entry: entry.id, holes: entry.holes ?? {}, status, scored: since } : { entry: null, holes, status: null, scored: null };
  }
}

/** The stand-in phone: what is on its screen, and what it thinks the club may hold. */
class Phone {
  /** @param {Start} start @param {Club} club */
  constructor(start, club) {
    this.page = start.page;
    this.names = new Set(start.entry ? [start.entry.id] : []);
    this.local = { ...club.cards };
    /** @type {Record<Cell, Set<Score>>} */
    this.saw = { A1: new Set(), A2: new Set(), B1: new Set() };
    /** @type {Set<Cell>} */
    this.dirty = new Set();
    /** The scores on this screen that cover the entry on it. @type {Set<Cell>} */
    this.covering = new Set();
    /** @type {Entry | null} */
    this.waits = null;
    /** @type {Record<number, string>} */
    this.holes = {};
    this.laying = false;
    this.resend = false;
    /** @type {Entry | null} */
    this.memory = start.entry;
    this.hears(club);
  }
  copy() {
    /** @type {Phone} */
    const p = Object.create(Phone.prototype);
    Object.assign(p, this);
    p.names = new Set(this.names);
    p.local = { ...this.local };
    p.saw = { A1: new Set(this.saw.A1), A2: new Set(this.saw.A2), B1: new Set(this.saw.B1) };
    p.dirty = new Set(this.dirty);
    p.covering = new Set(this.covering);
    return p;
  }
  /** The match as the club holds it, drawn. `waiting`: what was typed is still not at the club. */
  hears(/** @type {Club} */ club, waiting = false) {
    const { entry, holes } = club.row;
    for (const c of CELLS) this.saw[c] = new Set([club.cards[c]]);
    if (!waiting) {
      this.local = { ...club.cards };
      this.dirty.clear();
      this.covering.clear();
    }
    if (entry) {
      this.names.add(entry.id);
      this.covering.clear();
    }
    this.holes = entry ? (entry.kind === "holes" ? { ...entry.holes } : {}) : { ...holes };
    if (!entry || entry.kind !== "holes" || club.kept?.by !== "holes") this.laying = false;
  }
  seenCards(/** @type {Club} */ club) {
    return CELLS.every((c) => club.cards[c] === null || this.saw[c].has(club.cards[c]));
  }
  types(/** @type {Cell} */ c, /** @type {Score} */ v) {
    this.local[c] = v;
    this.dirty.add(c);
    this.resend = false;
    if (v === null) this.covering.delete(c);
    else this.covering.add(c);
  }
  /** The card as it goes: every hole typed here that the club has not said it has. */
  toSend() {
    return {
      puts: /** @type {[Cell, Score][]} */ ([...this.dirty].map((c) => [c, this.local[c]])),
      saw: this.saw,
      names: this.page === "now" ? this.names : null,
      stands: this.page === "now" && this.covering.size === 0,
    };
  }
}

/**
 * One press, done by the stand-ins. Returns whether this phone was told it was refused, and the matches sent with nobody pressing.
 * @param {{ club: Club, phone: Phone, at: number, fault: string | null }} now
 * @param {Press} p
 */
function step({ club, phone, at, fault }, p) {
  const arrives = p.way !== "none";
  const hear = p.by === "mine" && p.way === "answered";
  let refused = false;
  let unasked = 0;
  const sendCard = () => {
    if (!arrives) return;
    const sent = phone.toSend();
    const did = club.card(sent, at);
    refused = did === false;
    if (did === true && p.way !== "apart") club.work(at);
    if (p.way !== "answered") for (const [c, v] of sent.puts) phone.saw[c] = new Set([...phone.saw[c], v]);
  };
  const sendResult = (/** @type {Entry} */ entry) => {
    if (arrives) refused = !club.result(entry, phone.names, phone.seenCards(club), at);
  };
  if (p.by !== "mine") {
    if (p.did === "result") club.result(/** @type {Entry} */ (p.entry), "fresh", true, at);
    else if (p.did === "clear") club.clear("fresh", true, at);
    else if (p.did === "score") {
      if (club.card({ puts: [[/** @type {Cell} */ (p.cell), p.value ?? null]], saw: null, names: "fresh", stands: false }, at) === true) club.work(at);
    } else if (p.did === "tap") {
      const on = { ...club.row.holes };
      if (p.won) on[Number(p.hole)] = p.won;
      else delete on[Number(p.hole)];
      club.holes({ holes: on, names: "fresh", seenCards: true, id: /** @type {Entry} */ (p.entry).id, carries: false }, at);
    } else if (p.did === "players") club.empty(at, fault === "1g");
    else if (p.did === "sign") {
      if (fault !== "1g") club.kept = null;
    } else if (p.did === "concede") {
      club.kept = null;
      club.row = { entry: /** @type {Entry} */ (p.entry), holes: {}, status: "pending", since: at };
    }
    return { refused, unasked };
  }
  if (p.did === "lands") club.work(at);
  else if (p.did === "score") {
    phone.types(/** @type {Cell} */ (p.cell), p.value ?? null);
    sendCard();
  } else if (p.did === "save now") {
    if (phone.dirty.size > 0 && !phone.resend) sendCard();
    else if (phone.waits) sendResult(phone.waits);
  } else if (p.did === "result") {
    phone.waits = /** @type {Entry} */ (p.entry);
    phone.memory = phone.waits;
    phone.names.add(phone.waits.id);
    phone.covering.clear();
    sendResult(phone.waits);
  } else if (p.did === "tap") {
    const over = club.row.entry?.kind === "result" && phone.names.has(club.row.entry.id);
    if (p.won) phone.holes = { ...phone.holes, [Number(p.hole)]: p.won };
    else {
      phone.holes = { ...phone.holes };
      delete phone.holes[Number(p.hole)];
    }
    if (arrives) {
      refused = !club.holes({ holes: phone.holes, names: phone.names, seenCards: phone.seenCards(club), id: `T${at}`, carries: over || phone.laying }, at);
      if (!refused) {
        phone.names.add(`T${at}`);
        phone.laying = club.kept?.by === "holes";
      }
    }
  } else if (p.did === "clear") {
    if (arrives) refused = !club.clear(phone.names, phone.seenCards(club), at);
    if (!hear) {
      for (const c of MINE) {
        phone.local[c] = null;
        phone.dirty.add(c);
        if (arrives && !refused) phone.saw[c].add(null);
      }
      phone.covering.clear();
      phone.waits = null;
      phone.holes = {};
      phone.resend = true;
    }
  }
  const heard = hear || p.did === "reload" || p.did === "lands";
  if (heard && fault !== "quiet-answer") {
    const keepsTyped = refused || !["score", "save now", "clear"].includes(p.did);
    const { waits } = phone;
    phone.hears(club, keepsTyped);
    if (!refused && (p.did === "result" || p.did === "clear" || (p.did === "save now" && waits === null))) phone.waits = null;
    if (!refused && p.did === "save now" && club.row.entry?.id === waits?.id) phone.waits = null;
  } else if (heard && !refused) phone.dirty.clear();
  // As the app was: the last score over it is off, so the phone sends the match it had, and nobody pressed.
  if (fault === "as-at-7299" && p.did === "score" && p.value === null && hear && !refused && phone.memory && phone.covering.size === 0) {
    unasked += 1;
    if (club.result({ ...phone.memory }, phone.names, phone.seenCards(club), at)) phone.hears(club);
  }
  return { refused, unasked };
}

/* ── 3. The walk ──────────────────────────────────────────────────────── */

/** @type {Entry} */
const TWO_AND_ONE = { id: "2&1", kind: "result", finished: true };
/** @type {Entry} */
const TWO_HOLES = { id: "two holes", kind: "holes", finished: false, holes: { 5: "A", 6: "A" } };
/** Three up with two to play: the first three won and the next thirteen halved. @type {Entry} */
const TAPPED_OUT = { id: "tapped 3&2", kind: "holes", finished: true, holes: { 1: "A", 2: "A", 3: "A", ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 4, "H"])) } };
/** @type {(name: string, over: Partial<Start>) => Start} */
const start = (name, over) => ({ name, entry: TWO_AND_ONE, status: "pending", cards: {}, page: "now", on: 5, ...over });
export const STARTS = [
  start("a Final result", {}),
  start("a Final result over an old score", { cards: { A1: 4 } }),
  start("a confirmed result", { status: "confirmed" }),
  start("a disputed result", { status: "disputed" }),
  start("two holes tapped", { entry: TWO_HOLES }),
  start("a finished match tapped", { entry: TAPPED_OUT }),
  start("a Final result, and a pick-up over it", { on: "P" }),
  start("a match halved by absence", { entry: { id: "the halve", kind: "absence", finished: true } }),
  start("a match conceded over strokes", { entry: { id: "the concession", kind: "concession", finished: true }, cards: { A1: 4 } }),
  start("a match worked from its cards", { entry: null, cards: { A1: 4, B1: 4 } }),
  start("nothing", { entry: null }),
  start("a play-off", {}),
  start("a page from before, over a Final result", { page: "old" }),
  start("a page from before, over two holes", { page: "old", entry: TWO_HOLES }),
  start("a player's own card", { page: "own card" }),
];
/**
 * @param {string} name
 */
export const startCalled = (name) => {
  const found = STARTS.find((s) => s.name === name);
  if (!found) throw new Error(`no start called "${name}"`);
  return found;
};

/** @type {(id: string) => Entry} */
const resultCalled = (id) => ({ id, kind: "result", finished: true });

/**
 * What may be pressed next, after these. `what` narrows it: "strokes" and "holes" are walked apart, "both" lets a hole follow a score.
 * @param {History} history @param {"strokes" | "holes" | "both" | "few"} what
 * @returns {Press[][]} each one press, or the two another person makes together (a Clear, then two holes)
 */
export function nextPresses(history, what, is = account(history)) {
  const { start: from, presses } = history;
  const n = presses.length;
  /** @type {Press[][]} */
  const out = [];
  /** @type {Record<string, Score>} */
  const typed = {};
  let waiting = false;
  let resultWaits = false;
  for (const [i, p] of presses.entries()) {
    if (p.by !== "mine") continue;
    const told = p.way === "answered" && !is.verdicts[i].refused;
    if (p.did === "score") {
      typed[String(p.cell)] = p.value ?? null;
      waiting = !told;
    } else if (p.did === "save now" && told) {
      if (waiting) waiting = false;
      else resultWaits = false;
    } else if (p.did === "clear" && !(is.verdicts[i].refused && p.way === "answered")) {
      typed.A1 = typed.A2 = null;
      waiting = resultWaits = false;
    } else if (p.did === "result") resultWaits = !told;
  }
  const on = (/** @type {Cell} */ c) => (c in typed ? typed[c] : from.cards[c] ?? null);
  /** @type {Way[]} */
  const ways = what === "holes" || what === "both" ? ["answered"] : ["answered", "lost", "none", "apart"];
  const mine = (/** @type {Omit<Press, "by" | "way">} */ p, /** @type {Way[]} */ how) => how.forEach((way) => out.push([{ by: "mine", way, ...p }]));
  const elsewhere = (/** @type {"other" | "desk"} */ by, /** @type {Omit<Press, "by" | "way">[]} */ ...ps) => out.push(ps.map((p) => ({ by, way: "answered", ...p })));
  const strokes = what !== "holes";
  if (strokes) {
    const old = from.cards.A1 ?? null;
    /** @type {Score[]} */
    const first = old === null ? [on("A1") === null ? from.on : null] : [null, 4, 5].filter((v) => v !== on("A1"));
    for (const value of first) mine({ did: "score", cell: "A1", value }, ways);
    if (what !== "few") mine({ did: "score", cell: "A2", value: on("A2") === null ? 3 : null }, ways);
    if (waiting || resultWaits) mine({ did: "save now" }, waiting ? ways : ["answered", "lost", "none"]);
    const last = presses.findLastIndex((p) => p.way === "apart");
    if (last >= 0 && !presses.slice(last + 1).some((p) => p.did === "lands") && !is.verdicts[last].refused) out.push([{ by: "mine", did: "lands", way: "answered" }]);
  }
  if (what === "holes" || what === "both") {
    if (from.entry?.kind !== "absence" && from.page === "now") {
      for (const hole of [1, 2]) {
        const was = presses.findLast((p) => p.by === "mine" && p.did === "tap" && p.hole === hole);
        // The last hole off a match its cards decide: what shows then is for the next score to say, and no rule here does.
        if (was?.won && !none(holesFrom(is.cards))) continue;
        mine({ did: "tap", hole, won: was?.won ? null : "B" }, what === "holes" ? ["answered", "lost", "none"] : ways);
      }
    }
  }
  // Nobody's result or Clear is walked over a concession: that is the organizer's, and has its own rule.
  const conceded = from.entry?.kind === "concession" || presses.some((p) => p.did === "concede");
  if (what !== "few" && !conceded && from.page === "now") {
    mine({ did: "result", entry: resultCalled(`4&3 (${n})`) }, ["answered", "lost", "none"]);
    mine({ did: "clear" }, ["answered", "lost", "none"]);
  }
  if (n > 0 && what !== "few") mine({ did: "reload" }, ["answered"]);

  // What another phone sees as it loads the match.
  const shows = is.orStill ?? is.held;
  const entryStands = shows.entry !== null;
  const finished = entryStands && none(shows.holes);
  const signed = shows.status === "confirmed";
  elsewhere("other", { did: "result", entry: resultCalled(`1 UP (${n})`) });
  if (!signed) {
    elsewhere("desk", { did: "clear" });
    elsewhere("other", { did: "clear" }, { did: "tap", hole: 5, won: "B", entry: { id: `two holes elsewhere (${n}a)`, kind: "holes", finished: false } }, { did: "tap", hole: 6, won: "B", entry: { id: `two holes elsewhere (${n}b)`, kind: "holes", finished: false } });
  }
  if (what !== "few") {
    if (strokes && is.cards.B1 === null) elsewhere("other", { did: "score", cell: "B1", value: 3 });
    if (!finished && !conceded) elsewhere("other", { did: "tap", hole: 4, won: "A", entry: { id: `a hole elsewhere (${n})`, kind: "holes", finished: false } });
    // The one hole this phone had put over the result, taken off by somebody else: theirs, so nothing comes back.
    if (shows.entry?.startsWith("T") && holesSaid(shows.holes) === "1B" && none(holesFrom(is.cards))) elsewhere("other", { did: "tap", hole: 1, won: null, entry: { id: `a hole off elsewhere (${n})`, kind: "holes", finished: false } });
    if (!entryStands && !conceded) elsewhere("desk", { did: "concede", entry: { id: `a concession (${n})`, kind: "concession", finished: true } });
    // Not between the two steps: the entry still shows then, so what a signature there signs is not settled (handed to QA).
    if (is.kept && !is.orStill) elsewhere("desk", { did: "sign" });
  }
  if (what !== "few" || is.kept) elsewhere("desk", { did: "players" });
  return out;
}

/** The rows of the design's table, by name, and the history each is. Read back from the last press. */
const isOn = (/** @type {Press} */ p) => p.by === "mine" && p.did === "score" && p.value !== null && p.value !== undefined;
const isOff = (/** @type {Press} */ p) => p.by === "mine" && p.did === "score" && p.value === null;
/** @typedef {{ start: Start, presses: Press[], v: Verdict[], last: Press, was: string, i: number, is: Account }} Seen */
/** @type {[string, (s: Seen) => boolean][]} */
const ROWS = [
  ["1 a score on mine", ({ last, was }) => isOn(last) && last.way === "answered" && was === "a score over an entry"],
  ["2 on then off, both answered", ({ presses, last, was, i }) => i > 0 && isOff(last) && last.way === "answered" && was === "the entry came back" && isOn(presses[i - 1]) && presses[i - 1].way === "answered"],
  ["3 on never arrived, then off", ({ presses, last, was, i, is, start: s }) => i > 0 && isOff(last) && was === "nothing new" && isOn(presses[i - 1]) && presses[i - 1].way === "none" && is.held.entry !== null && is.held.entry === s.entry?.id],
  ["4 on stored with its answer lost, then off", ({ presses, last, was, i }) => i > 0 && isOff(last) && was === "the entry came back" && isOn(presses[i - 1]) && presses[i - 1].way === "lost"],
  ["5 a score off with no answer", ({ last, v, i }) => isOff(last) && (last.way === "lost" || last.way === "none") && v[i].over !== null],
  ["6 a score on another's entry", ({ last, was }) => isOn(last) && last.way === "answered" && was === "a score over an entry it did not name"],
  ["7 on never stored, then off another's entry", ({ presses, last, was, is }) => isOff(last) && was === "nothing new" && presses.some((p) => isOn(p) && p.way === "none") && Boolean(is.held.entry?.includes("1 UP") || is.held.entry?.includes("elsewhere"))],
  ["8 on stored, then off under another's entry made since", ({ last, was, is }) => isOff(last) && was === "an old score off" && Boolean(is.held.entry?.includes("1 UP"))],
  ["9 on, then off a match cleared elsewhere", ({ presses, last, was, is, i }) => i > 1 && isOff(last) && was === "nothing new" && isOn(presses[i - 2]) && presses[i - 1].did === "clear" && presses[i - 1].by !== "mine" && is.held.entry === null],
  ["10 off with another phone's score still on", ({ last, was, is }) => isOff(last) && was === "a score on a match already worked" && is.cards.B1 !== null && is.kept !== null],
  ["11 an old score off", ({ last, was, start: s }) => isOff(last) && was === "an old score off" && s.cards.A1 === 4],
  ["12 that old score typed again", ({ last, was }) => isOn(last) && was === "an old score typed again"],
  ["13 a score on a worked match", ({ last, was, start: s }) => last.by === "mine" && s.entry === null && s.cards.A1 === 4 && was === "a score on a match with no entry"],
  ["14 a score on another's unfinished holes", ({ last, was, start: s }) => isOn(last) && was === "a score over holes it did not name" && (s.entry === null || s.entry.kind === "holes")],
  ["15 a hole on a Final result, then off", ({ last, was }) => last.did === "tap" && was === "the entry came back off the holes"],
  ["16 a hole on another's entry", ({ last, was }) => last.by === "mine" && last.did === "tap" && was === "a hole over a match it had not seen"],
  ["17 a score on, then a hole", ({ last, was, v, i }) => last.by === "mine" && last.did === "tap" && was === "a hole over a match already worked" && v[i].over?.kind === "result"],
  ["18 scores not saved, a result over them, saved now", ({ last, was, presses }) => last.did === "save now" && was === "scores stored under the match shown" && presses.some((p) => p.by === "mine" && p.did === "result")],
  ["19 a result not saved, then a score on and off", ({ presses, last, i }) => i > 1 && isOff(last) && isOn(presses[i - 1]) && presses[i - 2].by === "mine" && presses[i - 2].did === "result" && presses[i - 2].way === "none"],
  ["20 a Clear with no answer, then a score on and off", ({ presses, last, i }) => i > 1 && isOff(last) && isOn(presses[i - 1]) && presses[i - 2].by === "mine" && presses[i - 2].did === "clear" && presses[i - 2].way !== "answered"],
  ["21 a Clear refused", ({ last, v, i }) => last.by === "mine" && last.did === "clear" && v[i].refused],
  ["22 a reload", ({ last }) => last.did === "reload"],
  ["23 a page from before, a score on a finished entry", ({ last, v, i, start: s }) => isOn(last) && s.page === "old" && s.entry?.finished === true && v[i].refused],
  ["24 a page from before, on and off over two holes", ({ was, start: s }) => s.page === "old" && s.entry?.kind === "holes" && was === "the entry came back"],
  ["25 a pick-up on, then off", ({ was, start: s }) => s.on === "P" && was === "the entry came back"],
  ["26 a halve by absence back", ({ was, start: s }) => s.entry?.kind === "absence" && was === "the entry came back"],
  ["27 a score under a concession", ({ last, was, start: s }) => isOn(last) && s.entry?.kind === "concession" && was === "a score under a concession"],
  ["28 a play-off, put back and cleared from its list", ({ was, start: s, presses, i }) => s.name === "a play-off" && was === "a Clear elsewhere" && isOn(presses[Math.max(0, i - 1)])],
  ["29 a player's own card on a finished entry", ({ last, v, i, start: s }) => isOn(last) && s.page === "own card" && v[i].refused],
];
export const ROW_NAMES = ROWS.map(([name]) => name);
/**
 * Which rows of the table this history ends on.
 * @param {History} history
 */
export function rowsOf(history, is = account(history)) {
  const i = history.presses.length - 1;
  if (i < 0) return [];
  const seen = { start: history.start, presses: history.presses, v: is.verdicts, last: history.presses[i], was: is.verdicts[i].was, i, is };
  return ROWS.filter(([, hit]) => hit(seen)).map(([name]) => name);
}

/**
 * HOW WHAT THE CLUB HOLDS IS WRONG, in a few words, or null. One place, for the stand-in and for the real rows.
 * `typedAgain`: an old score under the entry was taken off and typed again (row 12). It is its own kind and is never left out.
 * @param {History} history @param {Account} must @param {Held} holds @param {Cards} cards
 * @returns {string | null}
 */
export function wrongIn(history, must, holds, cards) {
  const cardsWrong = same(must.cards, cards) ? null : "the cards are wrong";
  const right = (/** @type {Held} */ h) => h.entry === holds.entry && holesSaid(h.holes) === holesSaid(holds.holes);
  if (right(must.held)) {
    if (cardsWrong) return cardsWrong;
    if (must.held.status !== holds.status) return "the sign-off is wrong";
    if (must.held.scored === holds.scored) return null;
    if (must.held.scored === null) return "an entry that is not over has a scored time";
    return holds.scored === null ? "it came back with no scored time" : "it came back with its old time";
  }
  if (must.orStill && right(must.orStill)) return cardsWrong;
  const typedAgain = must.kept !== null && must.kept === holds.entry && must.verdicts.some((v) => v.was === "an old score typed again");
  if (typedAgain) return "row 12: an old score typed again";
  if (must.kept !== null && must.kept === holds.entry) return "the entry shows with a score still over it";
  if (must.held.entry !== null && holds.entry !== null) return "an old entry came back over a newer one";
  if (must.held.entry !== null) return must.held.entry === history.start.entry?.id ? "the entry is gone" : "a later entry is gone";
  if (holds.entry !== null) return history.presses.some((p) => p.did === "clear" || p.did === "players") ? "an entry came back after it was cleared" : "an old entry came back over a newer one";
  return "the match is not the one its cards make";
}

/**
 * @typedef {object} Walked
 * @property {number} cells
 * @property {Record<string, number>} starts @property {Record<string, number>} kinds @property {Record<string, number>} answers
 * @property {Record<string, number>} rows
 * @property {{ kept: number, putBack: number, putBackNotOver: number, refused: number, metByAnother: number, stoppedBetween: number, twice: number, typedAgain: number }} entries
 * @property {Record<string, number>} wrong @property {Record<string, string>} first   the first history of each kind of wrong
 * @property {Record<string, number>} wrongRows   the rows of the table the wrong ones end on
 */
/** @returns {Walked} */
const nothingWalked = () => ({
  cells: 0, starts: {}, kinds: {}, answers: {}, rows: Object.fromEntries(ROW_NAMES.map((r) => [r, 0])),
  entries: { kept: 0, putBack: 0, putBackNotOver: 0, refused: 0, metByAnother: 0, stoppedBetween: 0, twice: 0, typedAgain: 0 }, wrong: {}, first: {}, wrongRows: {},
});
const add = (/** @type {Record<string, number>} */ to, /** @type {string} */ key, n = 1) => void (to[key] = (to[key] ?? 0) + n);

/**
 * A history in words.
 * @param {History} history
 */
export const inWords = ({ start: s, presses }) =>
  [`start: ${s.name}`, ...presses.map((p) => `${p.by === "mine" ? "this phone" : p.by === "other" ? "another phone" : "the desk"}: ${p.did}${p.cell ? ` ${p.cell}=${p.value ?? "off"}` : ""}${p.hole ? ` hole ${p.hole} ${p.won ?? "off"}` : ""}${p.entry ? ` ${p.entry.id}` : ""}${p.by === "mine" ? ` (${p.way})` : ""}`)].join("; ");

/**
 * Every history up to `depth` presses, the stand-in judged by the account after each one.
 * @param {{ what: "strokes" | "holes" | "both" | "few", depth: number, starts?: readonly Start[], fault?: string | null, into?: Walked }} input
 */
export function walk({ what, depth, starts = STARTS, fault = null, into = nothingWalked() }) {
  for (const from of starts) {
    /** @type {History} */
    const history = { start: from, presses: [] };
    const go = (/** @type {Club} */ club, /** @type {Phone} */ phone, /** @type {number} */ left, /** @type {Account} */ is) => {
      if (left === 0) return;
      for (const presses of nextPresses(history, what, is)) {
        const c = club.copy();
        const p = phone.copy();
        let told = { refused: false, unasked: 0 };
        for (const press of presses) {
          history.presses.push(press);
          told = step({ club: c, phone: p, at: history.presses.length, fault }, press);
        }
        const must = account(history);
        const sure = judge(into, history, must, c, told);
        if (sure || fault === null) go(c, p, left - 1, must);
        history.presses.length -= presses.length;
      }
    };
    const club = new Club(from, fault);
    go(club, new Phone(from, club), depth, account(history));
  }
  return into;
}

/** One cell: counted, and judged. False where it is wrong, so that a fault is counted where it first shows. */
function judge(/** @type {Walked} */ into, /** @type {History} */ history, /** @type {Account} */ must, /** @type {Club} */ club, /** @type {{ refused: boolean, unasked: number }} */ told) {
  const i = history.presses.length - 1;
  const last = history.presses[i];
  const v = must.verdicts[i];
  into.cells += 1;
  add(into.starts, history.start.name);
  add(into.kinds, v.was);
  add(into.answers, last.by === "mine" ? last.way : `from ${last.by === "other" ? "another phone" : "the desk"}`);
  const rows = rowsOf(history, must);
  for (const row of rows) add(into.rows, row);
  const { entries } = into;
  if (must.kept) entries.kept += 1;
  if (v.was.startsWith("the entry came back")) entries.putBack += 1;
  if (v.was.startsWith("the entry came back") && must.held.scored === null) entries.putBackNotOver += 1;
  if (v.refused) entries.refused += 1;
  if (last.by !== "mine" && history.presses.some((p) => p.by === "mine" && p.did !== "reload")) entries.metByAnother += 1;
  if (must.orStill) entries.stoppedBetween += 1;
  if (last.did === "save now" && history.presses.filter((p) => p.did === "save now").length > 1) entries.twice += 1;
  if (must.verdicts.some((x) => x.was === "an old score typed again")) entries.typedAgain += 1;
  let wrong = wrongIn(history, must, club.look(), club.cards);
  if (wrong === null && last.by === "mine" && last.way === "answered" && told.refused !== v.refused) wrong = "a save was answered wrongly";
  if (told.unasked > 0) note(into, "a match was sent with nobody pressing", history, rows);
  if (wrong === null) return true;
  note(into, wrong, history, rows);
  return false;
}
function note(/** @type {Walked} */ into, /** @type {string} */ wrong, /** @type {History} */ history, /** @type {string[]} */ rows) {
  add(into.wrong, wrong);
  into.first[wrong] ??= inWords(history);
  for (const row of rows) add(into.wrongRows, row);
}

/** Every kind of press the walk has to have met. */
export const KINDS = [
  "never arrived", "nothing new", "a score over an entry", "an old score off", "an old score typed again", "the entry came back", "a score on a match already worked",
  "a score on a match with no entry", "a score over an entry it did not name", "a score over holes it did not name", "a score on a hole changed elsewhere",
  "scores stored under the match shown", "a score under a concession", "a score entered elsewhere", "a result entered here", "a result entered elsewhere",
  "a result over a match it had not seen", "a hole over an entry", "the entry came back off the holes", "a hole over a match it had not seen",
  "a hole over a match already worked", "a hole on a match with no entry", "a hole tapped elsewhere", "a Clear here", "a Clear elsewhere", "a Clear of a match it had not seen",
  "a Clear of a confirmed result", "the players changed", "a signature on the worked match", "a concession elsewhere", "a reload", "the working-out landed",
];

/**
 * What was met too seldom for the walk to mean anything, by name.
 * @param {Walked} walked
 * @param {number} floor
 */
export function underTheFloors(walked, floor) {
  const low = (/** @type {string} */ of, /** @type {Record<string, number>} */ counts, /** @type {readonly string[]} */ wanted, at = floor) =>
    wanted.filter((name) => (counts[name] ?? 0) < at).map((name) => `${of}: ${name} (${counts[name] ?? 0}, at least ${at})`);
  return [
    ...low("start", walked.starts, STARTS.map((s) => s.name)),
    ...low("answer", walked.answers, ["answered", "lost", "none", "apart", "from another phone", "from the desk"]),
    ...low("kind", walked.kinds, KINDS),
    ...low("entries", walked.entries, Object.keys(nothingWalked().entries)),
    // Any at all: some rows are one exact history, and a deeper walk meets them more often.
    ...low("row of the table", walked.rows, ROW_NAMES, 3),
  ];
}

/**
 * The walks together. `deep`: the script's. Without it, the unit test's, in a few seconds.
 * @param {{ deep: boolean }} input
 */
export function walkAll({ deep }) {
  const into = walk({ what: "strokes", depth: 3 });
  walk({ what: "holes", depth: deep ? 4 : 3, starts: STARTS.filter((s) => s.page === "now" && s.entry?.kind !== "absence" && s.entry?.kind !== "concession"), into });
  walk({ what: "both", depth: 3, starts: STARTS.filter((s) => s.page === "now" && s.entry?.kind === "result"), into });
  // One score on and off, and nothing but the presses that could cross it, as far as a third save.
  walk({ what: "few", depth: deep ? 5 : 4, starts: STARTS.filter((s) => s.entry !== null), into });
  // Two scores on and off with another phone over every save: the longest that matters, from the plainest start.
  if (deep) walk({ what: "few", depth: 6, starts: [startCalled("a Final result")], into });
  return into;
}

/**
 * A short walk that meets every planted fault, in about a second.
 * @param {string | null} fault   null: none, for a short walk of the true rule
 */
export function walkFor(fault) {
  const starts = ["a Final result", "a Final result over an old score", "a disputed result", "two holes tapped", "a Final result, and a pick-up over it"].map(startCalled);
  const into = walk({ what: "holes", depth: 3, starts: starts.slice(0, 1), fault });
  walk({ what: "strokes", depth: 3, starts: starts.slice(0, 1), fault, into });
  walk({ what: "strokes", depth: 2, starts: starts.slice(1), fault, into });
  return walk({ what: "few", depth: 4, starts, fault, into });
}

/* ── 4. The sample played on real rows ─────────────────────────────────── */

/** @type {(way?: Way, cell?: Cell, value?: Score) => Press} */
const on = (way = "answered", cell = "A1", value = 5) => ({ by: "mine", did: "score", way, cell, value });
/** @type {(way?: Way, cell?: Cell) => Press} */
const off = (way = "answered", cell = "A1") => on(way, cell, null);
/** @type {(hole: number, won: string | null, way?: Way) => Press} */
const tap = (hole, won, way = "answered") => ({ by: "mine", did: "tap", way, hole, won });
/** @type {(id: string, way?: Way) => Press} */
const result = (id, way = "answered") => ({ by: "mine", did: "result", way, entry: resultCalled(id) });
/** @type {(did: "save now" | "reload" | "lands" | "clear", way?: Way) => Press} */
const press = (did, way = "answered") => ({ by: "mine", did, way });
/** @type {(id: string) => Press} */
const theirResult = (id) => ({ by: "other", did: "result", way: "answered", entry: resultCalled(id) });
/** @type {(value: Score) => Press} */
const theirScore = (value) => ({ by: "other", did: "score", way: "answered", cell: "B1", value });
/** @type {(hole: number, won: string | null, id: string) => Press} */
const theirTap = (hole, won, id) => ({ by: "other", did: "tap", way: "answered", hole, won, entry: { id, kind: "holes", finished: false } });
/** @type {Press} */
const deskClears = { by: "desk", did: "clear", way: "answered" };
const theirTwoHoles = [deskClears, theirTap(5, "B", "theirs, one hole"), theirTap(6, "B", "theirs, two holes")];

/**
 * The histories played through the real screen and the real actions. `ends` is worked by hand from the rule in words, so the
 * account is held to a person's reading before the app is held to the account.
 * @type {{ name: string, start: string, presses: Press[], ends: string }[]}
 */
export const SAMPLE = [
  { name: "row 2: a score on and off", start: "a Final result", presses: [on(), off()], ends: "2&1" },
  { name: "row 2: two scores, the first off first", start: "a Final result", presses: [on(), on("answered", "A2"), off(), off("answered", "A2")], ends: "2&1" },
  { name: "row 2: two scores, the last off first", start: "a Final result", presses: [on(), on("answered", "A2"), off("answered", "A2"), off()], ends: "2&1" },
  { name: "row 2: on and off over two holes", start: "two holes tapped", presses: [on(), off()], ends: "5A 6A" },
  { name: "row 2: on and off over a match tapped until it was won", start: "a finished match tapped", presses: [on(), off()], ends: "1A 2A 3A 4H 5H 6H 7H 8H 9H 10H 11H 12H 13H 14H 15H 16H" },
  { name: "row 2: a confirmed result comes back waiting for approval", start: "a confirmed result", presses: [on(), off()], ends: "2&1" },
  { name: "row 2: a disputed result comes back disputed", start: "a disputed result", presses: [on(), off()], ends: "2&1, disputed" },
  { name: "row 3: on never arrived, then off", start: "a Final result", presses: [on("none"), off()], ends: "2&1" },
  { name: "row 3: the same over a confirmed result, which nobody touched", start: "a confirmed result", presses: [on("none"), off()], ends: "2&1, confirmed" },
  { name: "row 4: on with its answer lost, then off", start: "a Final result", presses: [on("lost"), off()], ends: "2&1" },
  { name: "row 5: off with its answer lost", start: "a Final result", presses: [on(), off("lost")], ends: "2&1" },
  { name: "row 6: a score over another phone's result", start: "a Final result", presses: [theirResult("1 UP"), on()], ends: "1 UP" },
  { name: "row 7: on never arrived, another phone's two holes, then off", start: "a Final result", presses: [on("none"), ...theirTwoHoles, off()], ends: "5B 6B" },
  { name: "row 7: on never arrived, another phone's 1 UP, then off", start: "a Final result", presses: [on("none"), theirResult("1 UP"), off()], ends: "1 UP" },
  { name: "row 7: a hole that never arrived, another phone's 1 UP, then the hole off", start: "a Final result", presses: [tap(1, "B", "none"), theirResult("1 UP"), tap(1, null)], ends: "1 UP" },
  { name: "row 8: on, another phone's 1 UP, then off", start: "a Final result", presses: [on(), theirResult("1 UP"), off()], ends: "1 UP" },
  { name: "row 8: on, another phone's hole, then off", start: "a Final result", presses: [on(), theirTap(4, "A", "theirs, the 4th"), off()], ends: "4A" },
  { name: "row 9: on, a Clear at the desk, then off", start: "a Final result", presses: [on(), deskClears, off()], ends: "no result" },
  { name: "row 9: on, a Clear here, then on and off again", start: "a Final result", presses: [on(), press("clear"), on(), off()], ends: "no result" },
  { name: "row 10: off with another phone's score still on, then that one off", start: "a Final result", presses: [on(), theirScore(3), off(), theirScore(null)], ends: "2&1" },
  { name: "row 11: an old score off under a result", start: "a Final result over an old score", presses: [off()], ends: "2&1" },
  { name: "row 12: an old score off and typed again", start: "a Final result over an old score", presses: [off(), on("answered", "A1", 4)], ends: "no result" },
  { name: "row 12: and off once more", start: "a Final result over an old score", presses: [off(), on("answered", "A1", 4), off()], ends: "2&1" },
  { name: "row 13: a score on a match worked from its cards", start: "a match worked from its cards", presses: [on()], ends: "1B" },
  { name: "row 15: a hole on and off over a result", start: "a Final result", presses: [tap(1, "B"), tap(1, null)], ends: "2&1" },
  { name: "row 15: a hole that never arrived, then off", start: "a Final result", presses: [tap(1, "B", "none"), tap(1, null)], ends: "2&1" },
  { name: "row 15: a hole over a result, taken off by another phone", start: "a Final result", presses: [tap(1, "B"), theirTap(1, null, "theirs, the 1st off")], ends: "no result" },
  { name: "row 17: a score on, then a hole, then the score off", start: "a Final result", presses: [on(), tap(2, "B"), off()], ends: "2B" },
  { name: "row 18: a score not saved, a result over it, saved now", start: "a Final result", presses: [on("none"), result("4&3"), press("save now")], ends: "4&3" },
  { name: "row 19: a result not saved, then a score on and off", start: "a Final result", presses: [result("4&3", "none"), on(), off()], ends: "2&1" },
  { name: "row 20: a Clear that never arrived, then a score on and off", start: "a Final result", presses: [press("clear", "none"), on(), off()], ends: "2&1" },
  { name: "row 20: a Clear with its answer lost, then a score on and off", start: "a Final result", presses: [press("clear", "lost"), on(), off()], ends: "no result" },
  { name: "row 22: on, a reload, then off", start: "a Final result", presses: [on(), press("reload"), off()], ends: "2&1" },
  { name: "1a: another phone's 1 UP lands before the score is worked out", start: "a Final result", presses: [on("apart"), theirResult("1 UP"), press("lands")], ends: "1 UP" },
  { name: "1b: another phone's score lands before the first is worked out, then both off", start: "a Final result", presses: [on("apart"), theirScore(3), press("lands"), off(), theirScore(null)], ends: "2&1" },
  { name: "1c: stopped before the score is worked out, then saved again", start: "a Final result", presses: [on("apart"), press("save now")], ends: "no result" },
  { name: "1c: and taken off after that", start: "a Final result", presses: [on("apart"), press("save now"), off()], ends: "2&1" },
  { name: "1c: stopped before the entry is put back, then saved again", start: "a Final result", presses: [on(), off("apart"), press("save now")], ends: "2&1" },
];

/**
 * What shows, in words: "2&1", "5A 6A", "no result"; its sign-off where it is not the usual one.
 * @param {Held} held
 */
export const showsAs = ({ entry, holes, status }) =>
  `${entry !== null && none(holes) ? entry.replace(/ \(\d+\)$/, "") : holesSaid(holes)}${status === null || status === "pending" ? "" : `, ${status}`}`;

/**
 * One history through the stand-in: what went wrong first, after which press; null where nothing did.
 * @param {History} history
 * @param {string | null} [fault]
 */
export function play({ start: from, presses }, fault = null) {
  const club = new Club(from, fault);
  const phone = new Phone(from, club);
  for (const [i, p] of presses.entries()) {
    const told = step({ club, phone, at: i + 1, fault }, p);
    const into = nothingWalked();
    const so = { start: from, presses: presses.slice(0, i + 1) };
    if (!judge(into, so, account(so), club, told) || told.unasked > 0) return { after: i + 1, wrong: Object.keys(into.wrong) };
  }
  return null;
}

/* ── Run by hand ──────────────────────────────────────────────────────── */

const asked = process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/qa/put-back-account.mjs");
if (asked) {
  const began = Date.now();
  const table = (/** @type {string} */ name, /** @type {Record<string, number>} */ counts) => {
    console.log(`\n${name}`);
    for (const [k, n] of Object.entries(counts)) console.log(`  ${String(n).padStart(9)}  ${k}`);
  };
  const all = walkAll({ deep: true });
  table("Cells by start", all.starts);
  table("By what the last press was", all.kinds);
  table("By answer", all.answers);
  table("Entries", all.entries);
  table("Rows of the table", all.rows);
  const low = underTheFloors(all, 20);
  for (const [kind, n] of Object.entries(all.wrong)) console.log(`\nWRONG ${n}: ${kind}\n  ${all.first[kind]}`);
  for (const l of low) console.log(`\nTOO FEW: ${l}`);
  const wrong = Object.values(all.wrong).reduce((a, b) => a + b, 0);
  let unseen = 0;
  if (process.argv[2] === "faults") {
    for (const [fault, { plants, seenAs }] of Object.entries(FAULTS)) {
      const { wrong: seen, first } = walkFor(fault);
      const missing = seenAs.filter((k) => !seen[k]);
      unseen += missing.length;
      console.log(`\n${missing.length ? "NOT SEEN" : "seen"}  ${fault}: ${plants}`);
      for (const [k, n] of Object.entries(seen)) console.log(`  ${String(n).padStart(7)}  ${k}\n           ${first[k]}`);
      for (const k of missing) console.log(`  MISSING  ${k}`);
    }
  }
  console.log(`\n${all.cells} cells, ${wrong} wrong, ${all.entries.typedAgain} with an old score typed again (row 12, counted apart), ${low.length} counts too low. ${Math.round((Date.now() - began) / 1000)} s.`);
  process.exitCode = wrong + low.length + unseen > 0 ? 1 : 0;
}
