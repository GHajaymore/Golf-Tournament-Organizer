/**
 * ONLY WHAT A PERSON TYPED TRAVELS, AND A FIGURE TYPED OVER ONE THEY NEVER SAW IS REFUSED IN WORDS (D19-UNTOUCHED-BOX; the Golf
 * Product Lead's ruling of 22 Dec 2026, its "Unruled fields" of 23 Dec, and Fable's second read, section 4).
 *
 * The one rule, for every door that saves a figure somebody else may have changed meanwhile. Pure: no React, no Prisma, read by the
 * servers (`services/seen-press.ts`) and the screens (`domain/typed-box.ts`, `useTypedBoxes`, `useStoredFacts`) alike.
 *
 *   1. A fact the press does not send is never written.
 *   2. A fact that DECIDES a result, a handicap, money, the card or who may play travels with the figure the person SAW when they
 *      began typing (`saw`). If the club holds something else, the WHOLE press is refused, the figure now held is named in words and
 *      handed back as data (`changed`), and the screen takes it as the figure now seen. The next press is judged exactly like a
 *      first one, so there is no "force": a third screen that moves it again is refused again (N6).
 *      AFTER A LOST ANSWER (the Golf Product Lead's ruling of 23 Dec 2026, R1 to R6): what a press saw is the figure the club was
 *      last KNOWN to hold and every figure this person sent since whose answer never came, the newest first (`Saw` a list). The
 *      club holding any ONE of them, whole (R4), is seen; anything else is refused as above. How the list moves with each answer is
 *      `seenAfter`, the one place, used by both hooks.
 *   3. A plain text fact (a name, a note, a phone) is written as typed.
 *   4. A fact sent as the club already holds it is Saved and writes nothing: a resend after a lost answer, a double tap (N1).
 *   5. Facts that are one decision are judged together (`parts`): a course and its own card, the first and last day, an expense's
 *      amount, payer and split, the eighteen stroke indexes, a tee's rating and slope.
 *
 * A press that says nothing of what it saw (`saw` absent for a group) is stored, as every press was before: about seventy older
 * tests and fixtures call these doors that way. The screens always say it, through the two hooks.
 */

/** One thing the club stores that a press can change. */
export interface SeenFact {
  /** Its name in `kept` and in a refusal ("amount", "course", "days"). */
  readonly name: string;
  /** The input keys judged together (rule 5); one key for a single fact. */
  readonly parts: readonly string[];
  /** True: rule 2 (it decides something). False: rule 3, the typed one is written. */
  readonly decides: boolean;
  /** Each part EXACTLY as stored, so that sent, held and seen compare ("3 & 2" is "3&2"). Defaults to `plainFigure`. */
  readonly clean?: (part: string, value: unknown) => unknown;
}

export type Judged =
  /** `write`: the parts to write. `kept`: facts this press did not send whose figure changed since the person saw it. */
  | { readonly ok: true; readonly write: readonly string[]; readonly kept: readonly string[] }
  /** The first decision fact typed over a figure the person never saw, and the held value of every one of its parts. */
  | { readonly ok: false; readonly fact: string; readonly changed: Record<string, unknown> };

/** Text trimmed, a figure written as text read as the figure ("20" is 20), nothing as null. */
export function plainFigure(_part: string, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    return t !== "" && Number.isFinite(Number(t)) && !/^[+]/.test(t) ? Number(t) : t;
  }
  return value;
}

const cleaned = (fact: SeenFact, part: string, value: unknown) => JSON.stringify((fact.clean ?? plainFigure)(part, value) ?? null);
/** The same figure, as the club would store it. */
export const sameFigure = (fact: SeenFact, part: string, a: unknown, b: unknown): boolean => cleaned(fact, part, a) === cleaned(fact, part, b);

const has = (o: Record<string, unknown> | undefined, key: string): boolean =>
  !!o && Object.prototype.hasOwnProperty.call(o, key) && o[key] !== undefined;

/** One record of what a press saw: a figure by part. */
export type SawRecord = Record<string, unknown>;
/** What a press saw: one record, or after a lost answer several, the newest first (R1). A list of one travels as the record. */
export type Saw = SawRecord | readonly SawRecord[];
/** The most records a press carries, or a door reads. */
export const SEEN_MOST = 8;

/** Every record a press says it saw, the newest first; undefined when it says nothing. */
const recordsOf = (saw: Saw | undefined): readonly SawRecord[] | undefined =>
  saw === undefined ? undefined : Array.isArray(saw) ? (saw as readonly SawRecord[]) : [saw as SawRecord];

/**
 * R2 and R4, the one place: does the club hold ONE record this press saw, in every part its newest record names of this fact, and never
 * a part from each? A press whose records name no part of it says nothing of it, and is answered yes: a door that takes no such press
 * asks that first (`setPlayerIndex`).
 */
export function heldIsSeen(fact: SeenFact, held: Record<string, unknown>, seen: readonly SawRecord[] | undefined): boolean {
  const sawParts = fact.parts.filter((p) => has(seen?.[0], p));
  return sawParts.length === 0 || seen!.some((rec) => sawParts.every((p) => has(rec, p) && sameFigure(fact, p, rec[p], held[p])));
}

/**
 * The verdict on one press. `held`: what the club holds now, read in the same step as the write that follows. `sent`: what the
 * press asks to store. `saw`: the figures the person saw (a record, or a list of records the newest first), or undefined when the
 * press says nothing of them.
 */
export function judgePress(
  facts: readonly SeenFact[],
  held: Record<string, unknown>,
  sent: Record<string, unknown>,
  saw: Saw | undefined,
): Judged {
  const seen = recordsOf(saw);
  const write: string[] = [];
  const kept: string[] = [];
  for (const fact of facts) {
    const sentParts = fact.parts.filter((p) => has(sent, p));
    const sawIt = heldIsSeen(fact, held, seen);
    if (sentParts.length === 0) {
      if (!sawIt) kept.push(fact.name);
      continue;
    }
    const differ = sentParts.filter((p) => !sameFigure(fact, p, sent[p], held[p]));
    if (differ.length === 0) continue; // rule 4: the club holds it already
    if (fact.decides && !sawIt) {
      return { ok: false, fact: fact.name, changed: Object.fromEntries(fact.parts.map((p) => [p, held[p] ?? null])) };
    }
    write.push(...sentParts);
  }
  return { ok: true, write, kept };
}

/**
 * How a press of a fact was answered, for what the next press of it has seen. `yes`: stored. `changed`: refused by rule 2, naming
 * the figure held. `no`: anything else the club or the phone said (a lock, out of range, a page out of date, never left the phone).
 * `lost`: the answer never came, or could not be read (`mayHaveGoneThrough`).
 */
export type SeenAnswer = "yes" | "changed" | "no" | "lost";

/**
 * WHAT THE NEXT PRESS OF A FACT HAS SEEN, after `answer` to one that sent `sent` having seen `list` (newest first): R1 to R3, the
 * one place, used by both hooks. A yes carries nothing (the next change begins over what the box shows); a refusal that names the
 * figure held leaves that figure alone (N6), one that names none leaves the list; any other answer moves nothing; a lost answer
 * puts the figure sent first, each figure once (as it is written out), at most `SEEN_MOST`, ALWAYS keeping the last: the figure
 * last known, which on one bar with nothing reaching the club is the one it holds.
 */
export function seenAfter<V>(list: readonly V[], sent: V, answer: SeenAnswer, held?: V): readonly V[] | undefined {
  if (answer === "yes") return undefined;
  if (answer === "changed") return held === undefined ? list : [held];
  if (answer === "no") return list;
  const all = [sent, ...list];
  const written = all.map((v) => JSON.stringify(v));
  const once = all.filter((_v, i) => written.indexOf(written[i]) === i);
  return once.length <= SEEN_MOST ? once : [...once.slice(0, SEEN_MOST - 1), once[once.length - 1]];
}

/* THE WORDS, once (ruling Q1-Q4 and rule 6): plain, never "error", drawn in the information style with role="status". */

/** Beside a box nobody typed in, whose figure another screen changed (Q1, Q4). */
export const changedElsewhere = (now: string): string => `Changed to ${now} on another screen.`;
/** Beside a box typed over a figure that changed since the person saw it (Q2, Q3). `typed` is how the press is said. */
export const typedOverUnseen = (now: string, typed: string): string => `${changedElsewhere(now)} You typed ${typed}: type it again to replace it.`;
/** The same, of a box that was emptied. */
export const clearedOverUnseen = (now: string): string => `${changedElsewhere(now)} You cleared it: clear it again to replace it.`;
/** The same, of a choice ("Open"). */
export const choseOverUnseen = (now: string, chose: string): string => `${changedElsewhere(now)} You chose ${chose}: choose it again to replace it.`;
/** The same, of a button that puts a figure back ("Back to 95%"; the Golf Product Lead's ruling of 22 Dec 2026, 7a). */
export const pressedOverUnseen = (now: string, pressed: string): string => `${changedElsewhere(now)} You pressed ${pressed}: press it again to replace it.`;
/**
 * HOW A PRESS OF A ROUND'S ALLOWANCE WAS MADE (the Golf Product Lead's ruling "The allowance refusal on Rounds & formats", 23 Dec
 * 2026, 2): the refusal names the control pressed on that screen, so the screen says which as one of these, never in words of its
 * own (the door reads it through `pressKindOf`, and anything else is a press that says nothing of it).
 *   back      a "Back to ..." button, in the words both Back buttons read (`allowanceBackWords`)
 *   standard  a shut line's one-press way back (`USE_THE_STANDARD`)
 *   chose     a choice in an editor, said by its figure ("95%", "100%")
 *   each      the editor's choice of each round's own standard (`EACH_ROUNDS_OWN`)
 *   typed     a figure typed in a box
 */
export const PRESS_KINDS = ["back", "standard", "chose", "each", "typed"] as const;
export type PressKind = (typeof PRESS_KINDS)[number];
/** A shut set-up line's one-press way back: the button (`SetupRow`) and the refusal that quotes it read this, and nothing else says it. */
export const USE_THE_STANDARD = "Use the standard";
/** The allowance editor's standard choice over rounds whose standards differ: the option and the refusal that quotes it read this. */
export const EACH_ROUNDS_OWN = "Each round's own";
/**
 * Another screen stored the standard figure itself over one this person saw (the ruling above, 5): the line is no longer changed, so
 * its way back has gone and nobody is sent to press it again. Said beside the Saved; nothing is written.
 */
export const changedToTheStandard = (now: string): string => `${changedElsewhere(now)} That is the standard.`;
/**
 * The same, of a figure typed over a split back in force ("Your 45%", the Golf Product Lead's ruling of 23 Dec 2026, question 1):
 * once the split is back the screen draws no flat box, so nobody is sent to type it again.
 */
export const typedOverSplit = (now: string, typed: string): string => `${changedElsewhere(now)} Your ${typed} was not saved.`;
/**
 * A CHOICE REFUSED BECAUSE SOMEBODY ELSE HAS CHOSEN SINCE THE PAGE WAS OPENED (the Golf Product Lead, 23 and 24 Dec 2026: who has won a
 * contest, and which set of tees). One tail, so the two are told alike.
 */
const choiceNotSaved = (wrong: string): string => `since this page was opened, so your choice was not saved. Choose again if ${wrong} is wrong.`;
/** "zz A", "zz A and zz B", "zz A, zz B and zz C"; four or more, the first three and how many more: twenty names are a paragraph on a phone. */
const upToThree = (names: readonly string[]): string => {
  if (names.length > 3) return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};
/** The winners the club holds, in the field's order, over a choice made on a page that never showed them; none is a winner taken off. */
export const winnersNamedSince = (held: readonly string[]): string =>
  held.length === 0
    ? `Somebody took the winner off ${choiceNotSaved("that")}`
    : `Somebody named ${upToThree(held)} the ${held.length === 1 ? "winner" : "winners"} ${choiceNotSaved("that")}`;
/** Somebody taken out of a contest's pot by a page that never showed they had won it: they stay in, and the way out is said. */
export const wonSinceStaysIn = (name: string): string =>
  `Somebody named ${name} the winner since this page was opened, so ${name} is still in the pot. Take the winner off first if that is wrong.`;
/**
 * Somebody pressed as the winner who was in the pot when the page was drawn and is out of it now (the Golf Product Lead, 24 Dec 2026, ninth
 * sheet, 1). Still in the field: they can be put back. Not: no screen can put them back, so nobody is sent to.
 */
export const outOfThePotSince = ({ name, inTheField }: { name: string; inTheField: boolean }): string =>
  inTheField
    ? `${name} has come out of the pot since this page was opened, so your choice was not saved. Put ${name} back in the pot first if that is wrong.`
    : `${name} is no longer in the field and has no stake in this pot, so your choice was not saved.`;
/** Whose tees were chosen: the tournament's, a flight's or a player's by name; or a course's standard set. */
export type WhoseTees = { readonly playedBy: string } | { readonly standardAt: string };
/** The set of tees the club holds, by name, over a choice made on a page that never showed it; null is the tees taken off. */
export const teesChosenSince = (held: string | null, whose: WhoseTees): string => {
  if ("standardAt" in whose) {
    return held === null
      ? `Somebody set ${whose.standardAt}'s standard tees back to Not chosen yet ${choiceNotSaved("that")}`
      : `Somebody chose ${held} as ${whose.standardAt}'s standard tees ${choiceNotSaved(held)}`;
  }
  return held === null ? `Somebody took the tees off ${whose.playedBy} ${choiceNotSaved("that")}` : `Somebody chose ${held} for ${whose.playedBy} ${choiceNotSaved(held)}`;
};

/** A whole form refused for one fact (Q2): "The course was changed to Fellside on another screen. Look again before saving." */
export const lookAgain = (subject: string, now: string, plural = false): string =>
  `${subject} ${plural ? "were" : "was"} changed to ${now} on another screen. Look again before saving.`;
/** The kept sentence alone, for a form that already says "Saved." for something else. */
export const keptSentence = (subject: string, now: string, plural = false): string =>
  `${subject} ${plural ? "were" : "was"} changed to ${now} on another screen and ${plural ? "are" : "is"} kept.`;
/** A whole form refused for a fact whose new figure is not one line (an event's own card): "The card for Thornwick was changed on another screen. Look again before saving." */
export const changedLookAgain = (subject: string, plural = false): string =>
  `${subject} ${plural ? "were" : "was"} changed on another screen. Look again before saving.`;
/**
 * Take the directory's card refused over a card Check source never compared (Golf, "Two more, 23 Dec", 1): "The card of Brackenholm
 * was changed on another screen. Check source again before taking the directory's card." There is no Save and nothing typed to
 * keep, so `saysChangedElsewhere` does not count it: the screen closes the list and the next press is Check source.
 */
export const checkSourceAgain = (subject: string): string =>
  `${subject} was changed on another screen. Check source again before taking the directory's card.`;
/** A whole form saved, keeping a fact it did not send (Q1): "Saved. The course was changed to Fellside on another screen and is kept." */
export const savedAndKept = (subject: string, now: string, plural = false): string =>
  `Saved. ${keptSentence(subject, now, plural)}`;
/** The same, of a fact whose new figure is not one line (an expense's split): "Saved. The split was changed on another screen and is kept." */
export const savedChangedAndKept = (subject: string, plural = false): string =>
  `Saved. ${subject} ${plural ? "were" : "was"} changed on another screen and ${plural ? "are" : "is"} kept.`;
/**
 * AN INDEX WITH ITS KIND, in a sentence (the Golf Product Lead, "Three sentences, 23 Dec", 1, and "Two more, 23 Dec", 2): the app's
 * full words for the kind ("9-hole index"), never a control's abbreviation ("9h"). `named`: the kind is said only where it is part
 * of what changed; both eighteen all through, the figure alone, as before.
 */
export const indexKindWords = (kind: "9" | "18"): string => (kind === "9" ? "9-hole index" : "18-hole index");
export const indexWithKind = (figure: string, kind: "9" | "18", named: boolean): string =>
  named ? `${kind === "9" ? "a" : "an"} ${indexKindWords(kind)} of ${figure}` : figure;
/** An entry's or a member's index, in the words `setPlayerIndex` has always used (kept word for word). */
export const indexChangedMeanwhile = (name: string, now: string): string => `${name}'s index was changed to ${now} meanwhile. Look again before saving.`;
/**
 * Words that say a figure was changed on another screen (a refusal by rule 2), whichever door said them; `setPlayerIndex`'s own
 * "… meanwhile. Look again before saving." among them, and a choice that was not saved (`choiceNotSaved`).
 */
export const saysChangedElsewhere = (words: string | undefined | null): boolean =>
  !!words &&
  (/ (on another screen|meanwhile)\. (Look again before saving\.|You (typed|cleared|chose|pressed) |Your \S+ was not saved\.)/.test(words) ||
    / since this page was opened, so your choice was not saved\. Choose again if .+ is wrong\.$/.test(words));
/** What was kept, for a screen that says in its own words what it saved: the sentences without a second "Saved." before them. */
export const savedAlready = (said: string | undefined): string | undefined => said?.replace(/^Saved\. /, "");
/** "Saved." with each kept sentence after it, or null when nothing was kept. */
export const savedKeeping = (sentences: readonly string[]): string | null => (sentences.length ? `Saved. ${sentences.join(" ")}` : null);
