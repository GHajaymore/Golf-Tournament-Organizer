import type { TermItem } from "../rules";
import { allowanceSource, isSinglesMatchRound, type RoundAllowanceInfo } from "../round-allowance";
import { findFormat, isManualFormat, needsTeams } from "../formats";
import { isHeadToHead, isKnockoutRound, isPlayingRound, roundIsStroke, seededFromQualifiers, stageTypeInfo } from "../stage-types";
import { ATTEST_BY_LABEL, type AttestBy, type ScoreApproval } from "../tournament-settings";
import { NEEDS_STROKES_ANCHOR } from "./committee-figure";
import { isCupSession } from "./cup-lineup";
import { cutEnteredSurvivors } from "./cut";
import { cutCannotBeMade, cutFeederOf, cutRuleOf, cutRuleWords, cutTieRuleOf, type CutTieRule } from "./cut-ready";
import type { RowFace } from "./create-rows";
import { dockFor, type EventDock } from "./event-rows";
import type { EventNext, NextJob } from "./event-next";
import { newEventDefaults } from "./event-defaults";
import { golfTermsFor, type GolfRegister } from "./golf-terms";
import { levelMatchLine } from "./tie-words";
import type { MatchTiebreakKey } from "./match-tiebreak";
import { newRoundBasis } from "./round-choices";
import type { RoundDoors } from "./round-change";
import { shortDate } from "./round-dates";
import { STANDINGS_OVER_WORDS } from "./standings-over";
import { countbackSegments } from "./stroke-countback";
import { wayOutIsOrganizers, type ScopeLock, type TournamentStatus } from "./tournament-status";
import { isStablefordFormat, weekBasis } from "./week-basis";

/**
 * ROUNDS & FORMATS, AS ROWS (RD-08; the UI/UX Lead's spec of 14 Dec 2026, as changed by the Golf Product Lead's ruling 4): the rounds,
 * and under them the conditions of play, each with its answer, where that comes from, and one Change.
 *
 *   Round 1     Stroke play, 18 holes        · Sat 19 Dec
 *   Scoring     Net                          · Standard. Gross is shown beside it.
 *   Allowance   95% of course handicap       · the recommended allowance for individual stroke play
 *   Ties        Countback                    · Standard. Last 9, 6 and 3 holes, then the final hole.
 *   Cards       Signed by marker and player  · then approved by the committee
 *
 * Pure, and it decides no golf figure. A condition is READ from the round's own terms (`tournamentTerms`, the sheet the players read on
 * the rules pages), so this card and that sheet cannot say two things; what is fixed is the rounds rule's (`roundDoors`) and the
 * machine's (the "rounds" scope). This only says which row wears which words.
 */

const NBSP = " ";
/** Words that stay on one line: "Round 2", "18 holes", "Sat 19 Dec", "Win 2". */
export const held = (words: string): string => words.replace(/ /g, NBSP);
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const lowered = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
const sentences = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(". ");

/* ------------------------------------------------------------------ a round, as the card reads it */

/** One round, with what the server read for it. */
export interface CardRound {
  id: string;
  /** "Round 2", "Week 3" or "Session 1", on one line. */
  label: string;
  type: string;
  format: string;
  holes: number;
  nine: string;
  scoringBasis: string;
  playedOn: string;
  deadline: string;
  closed: boolean;
  hasResult: boolean;
  /** Cards entered in it: the number a correction names. */
  cards: number;
  /** The round's terms, from the one reader (`termsFor`). */
  terms: readonly TermItem[];
  /** The allowance in the terms' own words when the committee has set nothing. "" where the round has none. */
  standardAllowance: string;
  /** An individual round's figure. Null for a round of singles matches, whose line is the terms' own. */
  allowance: RoundAllowanceInfo | null;
  team: { name: string; allowanceOverridden: boolean; sharesOverridden: boolean; countBest: number | null; countBestOverridden: boolean } | null;
  doors: RoundDoors | null;
  /** Where it is played, once the event has more than one course. */
  course: string;
  /** What does not fit about it, in words. */
  warnings: readonly string[];
  /** Publishing waits for its day. */
  dayOwed: boolean;
}

/** A row's words, and the short answer for a line that names several rounds. */
export interface Face extends RowFace {
  short: string;
  standardShort: string;
}

export const STANDARD = "standard";
const face = (f: Partial<Face> & { value: string; answer: string }): Face => ({ detail: "", dflt: null, standardSays: "", short: f.answer, standardShort: "", ...f });

const term = (r: Pick<CardRound, "terms">, label: string): string => r.terms.find((t) => t.label === label)?.value ?? "";

/** Names that keep their capital inside a sentence. */
const PROPER = new Set(["stableford", "texas", "chapman", "pinehurst", "nassau", "florida", "irish", "shinnecock"]);
/** "Stroke play", "Modified Stableford", "Four-ball": a format as it is said, not as it is stored. */
export function formatSaid(format: string, starts = true): string {
  return format
    .split(" ")
    .map((w, i) => (PROPER.has(w.replace(/[^A-Za-z]/g, "").toLowerCase()) ? w : i === 0 && starts ? capital(w.toLowerCase()) : w.toLowerCase()))
    .join(" ");
}

/** What is played: "Stroke play", "Knockout, match play", "Round robin, match play". A league's week and a cup's session say the game alone. */
export function playSaid(r: Pick<CardRound, "type" | "format">, weekly: boolean): string {
  const kind = isKnockoutRound(r.type) ? "Knockout" : isHeadToHead(r.type) && !isCupSession(r) && !weekly ? capital(stageTypeInfo(r.type).label.toLowerCase()) : "";
  return kind ? `${kind}, ${formatSaid(r.format, false)}` : formatSaid(r.format);
}

const holesSaid = (n: number) => held(`${n} holes`);

/**
 * DOES THIS ROUND ASK FOR ITS DAY? The machine's own need for that round, whether or not publishing waits for it: one round of several
 * with no day is asked on its line, and so is a league's next week. A knockout is played by a deadline, so it is never asked for a day.
 */
export function roundOwesDay(st: Pick<TournamentStatus, "rounds">, r: { id: string; type: string }): boolean {
  return !isKnockoutRound(r.type) && st.rounds.some((x) => x.id === r.id && x.needs.some((n) => n.key === "date"));
}

/** What a round is, as its own line answers: "Stroke play, 18 holes". Asked by the round's line, "Every week", and the Publish box's Round line. */
export function roundAnswer(r: Pick<CardRound, "type" | "format" | "holes">, weekly: boolean): string {
  return `${playSaid(r, weekly)}, ${holesSaid(r.holes)}`;
}

/** A round's own line. */
export function roundFace(r: CardRound, x: { locale: string; weekly: boolean }): Face {
  const day = r.playedOn ? held(shortDate(r.playedOn, x.locale)) : "";
  const by = r.deadline && /^\d{4}-\d{2}-\d{2}$/.test(r.deadline) ? held(shortDate(r.deadline, x.locale)) : "";
  const when = isKnockoutRound(r.type) ? (by ? `Play each match by ${by}` : "") : day || (by ? `Play by ${by}` : "No day yet");
  const answer = roundAnswer(r, x.weekly);
  return face({
    value: r.dayOwed ? "" : `${r.type}|${r.format}|${r.holes}|${r.nine}|${r.playedOn}|${r.course}`,
    answer,
    detail: sentences(when, r.holes === 9 && r.nine === "back" && "Back nine", r.course, r.closed ? "Finished" : r.cards > 0 && held(`${r.cards} ${r.cards === 1 ? "card" : "cards"}`) + " in", ...r.warnings.map((w) => w.replace(/\.$/, ""))),
  });
}

export const PUBLISHED_DAY = "Players see a new day at once.";

/* ------------------------------------------------------------------ the conditions, one round at a time */

/** "Gross and net" names two results: which one the boards rank first is theirs to say (`weekBasis`). */
const BOTH_LEADS = weekBasis("both", "Stroke Play") === "net" ? "Net leads, gross beside it." : "Gross leads, net beside it.";
const BASIS_SAYS: Record<string, string> = { net: "Gross is shown beside it.", gross: "Net is shown beside it.", both: BOTH_LEADS };
export const BOTH_NOTE = BOTH_LEADS.replace(/\.$/, "");
export const STABLEFORD_NET = "Stableford is always played off handicap.";

const pointsOffHandicap = (r: Pick<CardRound, "format">) => isStablefordFormat(r.format);

export function scoringFace(r: CardRound): Face | null {
  const said = term(r, "Scoring");
  if (!said || isManualFormat(r.format)) return null;
  if (pointsOffHandicap(r)) return face({ value: "points", answer: "Points, net", detail: STABLEFORD_NET });
  const answer = said.startsWith("Stableford") ? "Points, net" : said;
  const standard = newRoundBasis(r.format);
  const shown = roundIsStroke(r.type, r.format) ? (BASIS_SAYS[r.scoringBasis] ?? "") : "";
  return face({ value: r.scoringBasis, answer, detail: shown, dflt: { value: standard, source: "standard" }, standardShort: capital(standard), standardSays: `The standard is ${capital(standard)}` });
}

/** One player against another, hole by hole, as its matches are priced: a knockout still stored on Stroke Play is one too. */
const isSingles = (r: Pick<CardRound, "format" | "type">) => isSinglesMatchRound({ format: r.format, type: r.type, scoringBasis: "", handicapAllowance: 0 });

/** Where an allowance comes from, in words: a club convention is never called a recommendation. */
export function allowanceFrom(r: Pick<CardRound, "format" | "type">): string {
  if (allowanceSource(r.format, r.type) === "usual") return "a club convention";
  const what = isSingles(r) ? "singles match play" : r.format === "Stroke Play" ? "individual stroke play" : formatSaid(r.format, false);
  return `the recommended allowance for ${what}`;
}

const isGross = (r: Pick<CardRound, "scoringBasis" | "format">) => r.scoringBasis === "gross" && !pointsOffHandicap(r);

/** "100% of course handicap. The higher handicap gets the difference.": the share, and who is given it. Who set it is the card's own mark. */
function singlesSaid(words: string): [share: string, gets: string] {
  const [share = "", gets = ""] = words.split(". ");
  return [share.split(", set by")[0], gets];
}

/** What the Allowance line reads of a round: asked by the card, and by the Publish box's Allowance line, which holds no more of a round than this. */
export type AllowanceRound = Pick<CardRound, "format" | "type" | "scoringBasis" | "terms" | "standardAllowance" | "allowance"> & {
  team: Pick<NonNullable<CardRound["team"]>, "allowanceOverridden" | "sharesOverridden"> | null;
};

/** The share of a handicap that counts. A gross round gives no strokes, so it has no line. */
export function allowanceFace(r: AllowanceRound): Face | null {
  if (isGross(r) || isManualFormat(r.format)) return null;
  const source = allowanceFrom(r);
  if (isSingles(r)) {
    const [answer, gets] = singlesSaid(term(r, "Handicap allowance"));
    const [standard] = singlesSaid(r.standardAllowance);
    if (!answer) return null;
    const short = (words: string) => words.split(" ")[0];
    return face({ value: answer, answer, detail: gets, dflt: { value: standard, source }, short: short(answer), standardShort: short(standard), standardSays: `The standard is ${standard}, ${source}.` });
  }
  if (r.allowance) {
    const { allowance, recommended } = r.allowance;
    const [answer] = term(r, "Handicap allowance").split(", set by");
    return face({ value: String(allowance), answer, dflt: { value: String(recommended), source }, short: `${allowance}%`, standardShort: `${recommended}%`, standardSays: `The standard is ${recommended}%, ${source}.` });
  }
  if (r.team) {
    const changed = r.team.allowanceOverridden || r.team.sharesOverridden;
    const answer = capital(term(r, "Handicap allowance")).replace(/\.$/, "");
    if (!answer) return null;
    return face({ value: changed ? answer : STANDARD, answer, dflt: { value: STANDARD, source }, standardShort: r.standardAllowance, standardSays: r.standardAllowance ? `The standard is ${lowered(r.standardAllowance).replace(/\.$/, "")}, ${source}.` : "" });
  }
  return null;
}

/** How many of a side's balls count on a hole, where the format counts balls at all. */
export function ballsFace(r: CardRound): Face | null {
  if (!r.team || r.team.countBest === null) return null;
  const said = term(r, "Balls counting");
  if (!said) return null;
  return face({ value: r.team.countBestOverridden ? String(r.team.countBest) : STANDARD, answer: said, short: `Best ${r.team.countBest}`, dflt: { value: STANDARD, source: `the standard for ${formatSaid(r.format, false)}` }, standardShort: "the format's own", standardSays: "The standard is the format's own number" });
}

const COUNTBACK = "Countback: ";
const SHARED = " A tie after that is shared.";

/** Level on a round of cards: the countback, as the terms print it. */
export function strokeTiesFace(r: Pick<CardRound, "terms" | "type" | "format">): Face | null {
  const said = term(r, "Ties");
  if (!roundIsStroke(r.type, r.format) || isManualFormat(r.format) || !said.startsWith(COUNTBACK)) return null;
  return face({ value: STANDARD, answer: "Countback", detail: capital(said.slice(COUNTBACK.length).replace(SHARED, "")), dflt: { value: STANDARD, source: "standard" } });
}

/** What Details opens: the method in full. The handicap fractions only where this event counts back by them (the terms say). */
export function tieDetails(r: CardRound): string[] {
  const steps = countbackSegments(r.holes).map((n, i) => (n === 1 ? "final hole" : i === 0 ? `last ${n} holes` : `last ${n}`));
  if (term(r, "Ties").includes("last round")) steps.unshift("last round");
  const [first = "card", ...rest] = steps;
  const then = rest.map((s) => `the ${s}`);
  const order = then.length > 1 ? `${then.slice(0, -1).join(", ")}, and ${then[then.length - 1]}` : then[0];
  const net = term(r, "Net countback");
  return [
    `This is the recommended method. If two scores are level, the better ${first} wins.${order ? ` Then ${order}.` : ""}`,
    ...(net ? [net.startsWith("With ") ? `For net scores, ${net.replace(/^With /, "").replace(/ off\.$/, "")} come off.` : `For net scores. ${net}`] : []),
    "A tie after that is shared.",
  ];
}

/** A LEVEL MATCH, IN THE RULES PAGES' OWN SENTENCE (`levelMatchLine`, ruling 1 of RD-08). The faces below only lay it out on a line. */
const levelSaid = (r: CardRound, clubs: readonly MatchTiebreakKey[] = []): string =>
  levelMatchLine({ type: r.type, holes: r.holes, nine: r.nine, gross: r.scoringBasis === "gross", sides: needsTeams(r.format) }, clubs).value.replace(/\.$/, "");

/** A knockout or a single match still level: extra holes from the hole it began on. Never a countback, and never the table's order. */
export function extraHolesFace(r: CardRound): Face | null {
  if ((!isKnockoutRound(r.type) && r.type !== "Single Match Stage") || isManualFormat(r.format)) return null;
  const [answer, strokes = ""] = levelSaid(r).split(". ");
  return face({ value: STANDARD, answer, detail: strokes, dflt: { value: STANDARD, source: "standard" } });
}

export function cupTieFace(r: CardRound): Face | null {
  if (!isCupSession(r)) return null;
  const [answer, each = ""] = levelSaid(r).split(": ");
  return face({ value: STANDARD, answer, detail: capital(each), dflt: { value: STANDARD, source: "standard" } });
}

/** A round robin's one match, level after the last hole. Two sides who finish level are never counted back, whatever the singles do. */
export function levelMatchFace(r: CardRound, order: readonly MatchTiebreakKey[], note: string): Face | null {
  const sides = needsTeams(r.format);
  if (r.type !== "Round Robin" || isManualFormat(r.format) || (!sides && r.format !== "Match Play")) return null;
  const steps = sides ? [] : order.filter((k) => k !== "halved");
  return face({ value: steps.length === 0 ? "halved" : steps.join(","), answer: levelSaid(r, order), detail: steps.length === 0 ? "" : note.replace(/\.$/, ""), dflt: { value: "halved", source: "standard" }, standardShort: "Stays halved", standardSays: "The standard is that it stays halved" });
}

export interface CardSettings {
  scoreApproval: ScoreApproval;
  attestBy: AttestBy;
  /** Does this kind of event have signed cards (`signsCards`)? */
  signs: boolean;
}

const SIDE_SIGNS = new Set(["Four-Ball", "Foursomes", "Greensomes"]);

/**
 * WHO VOUCHES FOR THE SCORE (ruling 4 of the RD-01 rulings). "Signed by marker and player" is the Rules' duty in stroke play; whether
 * the committee then approves is the club's choice, so only that is read from the settings. Where the app cannot say, there is no line:
 * a missing line is safe, a false one is not.
 */
export function cardsFace(r: CardRound, s: CardSettings): (Face & { label: "Cards" | "Results" }) | null {
  if (!s.signs || isKnockoutRound(r.type) || isManualFormat(r.format)) return null;
  const name = findFormat(r.format).name;
  const staff = s.scoreApproval === "staff";
  if (roundIsStroke(r.type, r.format)) {
    if (!needsTeams(r.format)) return { ...face({ value: `card|${s.scoreApproval}`, answer: "Signed by marker and player", detail: staff ? "Then approved by the committee" : "The committee does not approve each card" }), label: "Cards" };
    return SIDE_SIGNS.has(name) ? { ...face({ value: "side", answer: "Signed by the marker and one of the side" }), label: "Cards" } : null;
  }
  if (/scramble|shamble/i.test(name)) return null;
  const confirms: Record<AttestBy, string> = { marker: "One other player in the match confirms it", opponent: `${ATTEST_BY_LABEL.opponent} confirms it`, all: "Everyone in the match confirms it" };
  return { ...face({ value: `match|${s.scoreApproval}|${s.attestBy}`, answer: staff ? "The committee approves each result" : confirms[s.attestBy], detail: staff ? "" : "If nobody answers, it stands after 24 hours" }), label: "Results" };
}

/* ------------------------------------------------------------------ one line for several rounds */

export const DIFFERS = "Different by round";
/** Two faces that say the same, whatever their short forms. */
const sameFace = (a: Face, b: Face) => a.value === b.value && a.answer === b.answer && a.detail === b.detail;
const atStandard = (f: Face) => f.dflt === null || f.value === f.dflt.value;

/**
 * ONE CONDITION, ONE LINE, while every round agrees. Where they differ the line says so and names each round's; where each is at its OWN
 * standard (a four-ball and a singles session) nothing has been changed, and it says that instead. `total` is how many rounds the event
 * plays: a condition only some of them have says which.
 */
export function acrossRounds(of: readonly { label: string; face: Face }[], x: { total: number; unit: string }): Face {
  const [first] = of;
  const some = of.length < x.total ? `${of.map((o) => o.label).join(", ")} only` : "";
  if (of.every((o) => sameFace(o.face, first.face))) return { ...first.face, detail: sentences(first.face.detail.replace(/\.$/, some ? "" : "."), some) };
  const each = of.map((o) => `${o.label}: ${lowered(o.face.short).replace(/\.$/, "")}`).join(". ");
  if (of.every((o) => atStandard(o.face))) return face({ value: STANDARD, answer: `Standard for each ${x.unit.toLowerCase()}`, detail: `${each}.`, dflt: { value: STANDARD, source: "" } });
  const moved = of.filter((o) => !atStandard(o.face) && o.face.standardShort);
  return face({ value: "differs", answer: DIFFERS, detail: `${each}.`, dflt: { value: STANDARD, source: "" }, standardSays: moved.length > 0 ? `The standard: ${moved.map((o) => `${o.label} ${lowered(o.face.standardShort).replace(/\.$/, "")}`).join(", ")}.` : "" });
}

/* ------------------------------------------------------------------ the cut */

export interface CutRound {
  id: string;
  type: string;
  format: string;
  cutEnabled: boolean;
  cutMode: string;
  cutCount: number;
  cutPercent: number;
  cutScope: string;
  cutTies: string;
}

/**
 * THE ROUNDS A CUT CAN BE MADE INTO: every one that plays on from a round it can be cut on. Two stroke rounds always have the line,
 * because a question that only appears once it is answered cannot be found; a single round never does.
 */
export function cutRounds<R extends CutRound>(stages: readonly R[]): R[] {
  return stages.filter((s) => isPlayingRound(s.type) && !seededFromQualifiers(s.type) && cutFeederOf(stages, s.id) !== null && (s.cutEnabled || cutCannotBeMade(stages, s.id) === null));
}

export const CUT_TIE_SAYS: Record<CutTieRule, string> = { ties: "Everyone tied goes through", playoff: "A play-off", countback: "Countback" };
const CUT_TIE_DETAIL: Record<CutTieRule, string> = { ties: "", playoff: "A tie for the last place: a play-off.", countback: "A tie for the last place: countback." };

/** "4 of the 8 entered": the count a committee checks, under the cut's answer. Nobody entered yet: no count of nothing. */
const cutCountSays = (survivors: number, entered: number): string => (entered > 0 ? `${survivors} of the ${entered} entered` : "");

/**
 * `field`: how many are entered and in how many flights. REQUIRED: the count under the answer is the figure the cut's own control
 * works (`cutEnteredSurvivors`), asked of that function and never counted again.
 */
export function cutFace(into: readonly { label: string; round: CutRound }[], total: number, field: { entered: number; flights: number }): Face {
  const one = ({ label, round: r }: { label: string; round: CutRound }): Face => {
    const tie = cutTieRuleOf(r.cutTies);
    const cut = cutRuleOf(r);
    const rule = cutRuleWords(cut, tie === "ties");
    const off = `Everyone plays ${label}`;
    const count = cutCountSays(cutEnteredSurvivors({ ...cut, perFlight: cut.scope === "perFlight" }, field.entered, field.flights).survivors, field.entered);
    return face({ value: r.cutEnabled ? `${r.cutMode}|${cut.mode === "percent" ? r.cutPercent : r.cutCount}|${r.cutScope}|${tie}` : "off", answer: r.cutEnabled ? `${rule} play ${label}` : off, detail: r.cutEnabled ? sentences(count, CUT_TIE_DETAIL[tie]) : "", short: r.cutEnabled ? lowered(rule) : "everyone", dflt: { value: "off", source: "standard" }, standardShort: "everyone plays", standardSays: `The standard: everyone plays ${label}` });
  };
  if (into.length === 1) return one(into[0]);
  if (into.every((i) => !i.round.cutEnabled)) return face({ value: "off", answer: "Everyone plays every round", dflt: { value: "off", source: "standard" } });
  return acrossRounds(into.map((i) => ({ label: i.label, face: one(i) })), { total: Math.min(total, into.length), unit: "Round" });
}

/** THE ROUNDS POINTS CAN CARRY INTO, each with the one they come from: round robins only, as the table adds them (`carryAfterRound`). */
export function carryRounds<R extends { type: string }>(stages: readonly R[]): { from: R; into: R }[] {
  const chain = stages.filter((s) => s.type === "Round Robin");
  return chain.slice(1).map((into, i) => ({ from: chain[i], into }));
}

/* ------------------------------------------------------------------ what the whole event holds */

export function resultFace(saved: string): Face {
  const words = saved === "competition" || saved === "season" ? STANDINGS_OVER_WORDS[saved] : null;
  return face({ value: saved, answer: words ? words.label : "Not chosen yet", detail: words ? words.says.replace(/^[^:]*: /, "").replace(/^./, (c) => c.toUpperCase()) : "" });
}

export function cupFace(cup: { teams: readonly { id: string; name: string }[]; pointsToWin: number; holder: string }): Face {
  const holder = cup.teams.find((t) => t.id === cup.holder)?.name ?? "";
  return face({
    value: `${cup.pointsToWin}|${cup.holder}`,
    answer: cup.pointsToWin > 0 ? held(`${cup.pointsToWin} points`) : "More than half the points",
    detail: holder ? `${holder} hold the cup, so they keep it on a tie.` : "Nobody holds the cup, so a tied cup is shared.",
    dflt: { value: `0|${cup.holder}`, source: "standard" },
    standardSays: "The standard is more than half the points",
  });
}

/** When each knockout round must be played by: what members ask the secretary for. */
export function playByFace(rounds: readonly { label: string; iso: string }[] | null, locale: string): Face {
  if (!rounds) return face({ value: "later", answer: "Set after the draw" });
  const dated = rounds.filter((r) => r.iso);
  if (dated.length === 0) return face({ value: "none", answer: "No days set" });
  return face({ value: dated.map((r) => r.iso).join(","), answer: dated.map((r) => `${r.label} by ${held(shortDate(r.iso, locale))}`).join(", "), detail: dated.length < rounds.length ? "The other rounds have no day yet" : "" });
}

/** What a match is worth, in the words of the figures themselves ("Win 2 · Halve 1 · Loss 0"). Every club's own: it has no standard. */
export const pointsFace = (said: string): Face => face({ value: said, answer: said });

/** Level in a round robin's table: the order, as the rules pages say it. */
export function tableFace(order: readonly string[], standard: readonly string[], x: { said: string; standardSays: string; note: string }): Face {
  return face({
    value: order.join(",") || "none",
    answer: capital(x.said),
    detail: x.note.replace(/\.$/, ""),
    dflt: { value: standard.join(",") || "none", source: "standard" },
    standardSays: `The standard is ${x.standardSays}`,
  });
}

/**
 * THE SHAPE OF THE KNOCKOUT, WHO GOES IN AND HOW THEY ARE SEEDED. The standard is the arrangement every new event is made with
 * (`newEventDefaults`): One bracket. An older event on Two flights reads as changed from it, and it is.
 *
 * HOW A QUALIFIED DRAW IS SEEDED IS THE BRACKET'S OWN SENTENCE, `madeOn` (`drawMadeOn`, bracket-view.ts), never a second copy here (QA, 20
 * Dec 2026): "seeded from the standings" was said where a round scored by hand puts the players in by handicap, lowest first. The
 * same sentence is said of a first round where the field is `divided` into flights (`state.flights`; sheet t of 24 Dec 2026, 2a): the
 * Bracket said by handicap or by lot of a draw this line called the order of the field.
 */
export function drawFace(x: {
  mode: string;
  label: string;
  first: boolean;
  divided: boolean;
  qualify: { mode: string; perFlight: number; overall: number };
  madeOn: string;
}): Face {
  const who = x.qualify.mode === "overall" ? `The top ${x.qualify.overall}` : `The top ${x.qualify.perFlight} of each flight`;
  const said = x.madeOn.replace(/\.$/, "");
  const everyone = x.divided ? `Everyone goes in. ${said}` : "Everyone goes in, seeded in the order of the field";
  const detail = x.first ? everyone : `${held(who)} go through. ${said}`;
  return face({ value: x.mode, answer: x.label, detail, dflt: { value: newEventDefaults().bracketMode, source: "standard" } });
}

/** Points carried from a round into the next. Nothing asked yet says so: until it is chosen the next round starts fresh. */
export function carryFace(x: { into: string; answered: boolean; enabled: boolean; percent: number }): Face {
  const answer = x.enabled && x.percent > 0 ? (x.percent >= 100 ? `All points carry into ${x.into}` : `${x.percent}% of the points carry into ${x.into}`) : `${x.into} starts fresh`;
  return face({
    value: x.enabled && x.percent > 0 ? `carry|${x.percent}` : "fresh",
    answer,
    detail: x.answered ? "" : "Not chosen yet",
    short: x.enabled && x.percent > 0 ? `${x.percent}%` : "starts fresh",
    dflt: { value: "fresh", source: "standard" },
    standardShort: "starts fresh",
    standardSays: `The standard: ${x.into} starts fresh`,
  });
}

/* ------------------------------------------------------------------ which rounds a change reaches */

export const EVERY = "every";

/** The rounds whose Scoring or Allowance this person may change now: every one with no score, and for the organizer the rest. */
const mayChange = (rounds: readonly CardRound[], isAdmin: boolean) => rounds.filter((r) => (r.doors?.allowance ?? null) === null && (r.cards === 0 || isAdmin));

/** "Which rounds?": every round that has no score yet, then one at a time. A round with scores is a correction, so it is named alone. */
export function reachOf(rounds: readonly CardRound[], isAdmin: boolean): { value: string; says: string; note?: string }[] {
  const open = mayChange(rounds, isAdmin);
  const each = open.map((r) => ({ value: r.id, says: r.label, ...(r.cards > 0 ? { note: "It has scores" } : {}) }));
  return open.filter((r) => r.cards === 0).length > 1 ? [{ value: EVERY, says: "Every round" }, ...each] : each;
}

/** The rounds one answer changes, and the rounds it leaves because they have scores. */
export function reached(rounds: readonly CardRound[], which: string, isAdmin: boolean): { changes: CardRound[]; stays: CardRound[] } {
  if (which !== EVERY) return { changes: mayChange(rounds, isAdmin).filter((r) => r.id === which), stays: [] };
  const changes = mayChange(rounds, isAdmin).filter((r) => r.cards === 0);
  return { changes, stays: rounds.filter((r) => !changes.includes(r)) };
}

/** Is this line away from the standard? A line with nothing stored, or with no standard, never is. */
export const isChanged = (f: Face): boolean => f.value !== "" && f.dflt !== null && f.value !== f.dflt.value;

/** "Use the standard" saves at once, so it is offered only where no score would be worked out again. */
export function backAtOnce(rounds: readonly { round: CardRound; face: Face }[]): CardRound[] | null {
  const away = rounds.filter((x) => isChanged(x.face)).map((x) => x.round);
  return away.length > 0 && away.every((r) => r.cards === 0 && (r.doors?.allowance ?? null) === null) ? away : null;
}

/* ------------------------------------------------------------------ what changed */

export function changedSaid(faces: readonly Face[]): string {
  const n = faces.filter(isChanged).length;
  return n === 0 ? "All standard" : held(`${n} changed`);
}

/* ------------------------------------------------------------------ what is fixed, and why */

/**
 * The rows the "rounds" lock holds from publish, each as it is named in the note. `setStageCut` and the rest refuse the same. Who plays a
 * single match, and the play-off for third, are not here: making those matches is a press of the day, open after publishing.
 */
const FROM_PUBLISH: Readonly<Record<string, { says: string; many?: true }>> = {
  draw: { says: "the draw" },
  balls: { says: "the number of balls counting" },
  cut: { says: "the cut" },
  carry: { says: "the carried points", many: true },
  points: { says: "the points", many: true },
  level: { says: "the rule for a level match" },
  table: { says: "the order for ties in the table" },
  result: { says: "the overall result" },
  "to-win": { says: "the points to win", many: true },
  records: { says: "how scores go in" },
  "kept-by": { says: "how matches are kept" },
};

/** Lines that only read or only lead somewhere: never "Fixed", because nothing on them could be refused. */
const ALWAYS_READ: ReadonlySet<string> = new Set(["ties", "ties-extra", "ties-cup", "flights"]);

const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export interface RoundsNote {
  id: "rounds" | "scoring";
  says: string;
  wayOut: "correction" | { says: string; href: string } | null;
}

export interface RoundsLocks {
  /**
   * Why the card is locked while the tournament is live, in the machine's own words ("Locked because the tournament is live."): said
   * ONCE on the card, under its title, whether or not a line of it is fixed (UI/UX Lead, 28 Dec 2026). Null before publishing, and
   * once completed, where the one note under the lines already says the machine's reason.
   */
  because: string | null;
  notes: RoundsNote[];
  lockOf: (row: string) => "rounds" | "scoring" | null;
}

/**
 * EACH REASON ONCE, AND WHICH ROWS WEAR IT. A completed event fixes every line for one reason. Publishing fixes what the "rounds" scope
 * holds and nothing else, so a one-round medal has nothing fixed and no note at all. Scoring and Allowance follow the rounds rule: fixed
 * only where it refuses every round they speak for.
 */
export function roundsLocks(x: { locks: readonly ScopeLock[]; scoring: readonly CardRound[]; drawn: readonly string[]; isAdmin: boolean; ballsFollowAllowance: boolean }): RoundsLocks {
  const lock = x.locks[0] ?? null;
  const completed = lock?.by === "completed";
  const refusals = x.scoring.map((r) => r.doors?.allowance ?? null);
  const shut = !completed && refusals.length > 0 && refusals.every((s) => s !== null) ? refusals[0] : null;
  const lockOf: RoundsLocks["lockOf"] = (row) => {
    if (ALWAYS_READ.has(row)) return null;
    if (completed) return "rounds";
    if (row === "scoring" || row === "allowance" || (row === "balls" && x.ballsFollowAllowance)) return shut ? "scoring" : null;
    return lock && row in FROM_PUBLISH ? "rounds" : null;
  };
  const notes: RoundsNote[] = [];
  const fixedRows = x.drawn.filter((row) => lockOf(row) === "rounds");
  if (lock && fixedRows.length > 0) {
    const names = fixedRows.flatMap((row) => (FROM_PUBLISH[row] ? [FROM_PUBLISH[row]] : []));
    const many = names.length > 1 || Boolean(names[0]?.many);
    const fixed = completed ? lock.because : `${capital(listed(names.map((n) => n.says)))} ${many ? "are" : "is"} fixed. Change ${many ? "them" : "it"} only if ${many ? "they are" : "it is"} wrong. ${many ? "They were" : "It was"} fixed when you published, and a correction is kept on the record.`;
    const theirs = !x.isAdmin && wayOutIsOrganizers(lock);
    notes.push({ id: "rounds", says: theirs ? `${fixed} Only the Organizer can ${lock.correctable ? "make a committee correction" : lowered(lock.wayOut.says)}.` : fixed, wayOut: theirs ? null : lock.correctable ? "correction" : lock.wayOut });
  }
  if (shut && x.drawn.some((row) => lockOf(row) === "scoring")) notes.push({ id: "scoring", says: shut, wayOut: null });
  return { because: lock && !completed ? lock.because : null, notes, lockOf };
}

/**
 * THE ROUND "Close Round N" OPENS ON (the Principal Engineer's L4): the one the address names, only where it is a round of THIS
 * event; else the one the machine's own job is closing; else none. An id that is not one of the rounds (another event's, a round
 * since removed, a hand-made address) never opens "On the day" on the first round by default.
 */
export function closingRound(asked: { open?: string; round?: string }, rounds: readonly { id: string }[], jobRound: string | null): string | null {
  const named = asked.open === "close" && typeof asked.round === "string" && rounds.some((r) => r.id === asked.round) ? asked.round : null;
  return named ?? jobRound;
}

/**
 * WHAT PRESSING A CONDITION DOES NOW (ruling 4, change 5). Before any score it is a choice: Change. Once every round it speaks for has
 * scores it puts right a mistake: Correct, the organizer's only. Nobody is offered a press the rounds rule refuses.
 */
export function termPress(rounds: readonly CardRound[], isAdmin: boolean): "change" | "correct" | null {
  const open = rounds.filter((r) => (r.doors?.allowance ?? null) === null);
  if (open.some((r) => r.cards === 0)) return "change";
  return open.length > 0 && isAdmin ? "correct" : null;
}

/** "Round 1 stays at 95%. It has scores." */
export function staysWords(rounds: readonly { label: string; short: string }[]): string {
  return rounds.map((r) => `${r.label} stays at ${lowered(r.short)}. It has scores.`).join(" ");
}

/* ------------------------------------------------------------------ the rounds on the card */

export const FOLDS_OVER = 4;

/** More than four rounds: the one in hand, and every week that differs, needs something or was asked for. The rest are one press away. */
export function roundsShown(rounds: readonly CardRound[], x: { inHand: string | null; asked: string | null; all: boolean }): CardRound[] {
  if (x.all || rounds.length <= FOLDS_OVER) return [...rounds];
  const usual = mostCommon(rounds.map((r) => `${r.type}|${r.format}|${r.holes}`));
  const next = rounds.find((r) => r.id === x.inHand) ?? rounds.find((r) => !r.closed && !r.hasResult) ?? rounds[rounds.length - 1];
  return rounds.filter((r) => r.id === next.id || r.id === x.asked || r.dayOwed || r.warnings.length > 0 || `${r.type}|${r.format}|${r.holes}` !== usual);
}

function mostCommon(values: readonly string[]): string {
  const seen = new Map<string, number>();
  for (const v of values) seen.set(v, (seen.get(v) ?? 0) + 1);
  return [...seen.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** "Every week": what most rounds are, and which do not follow it. */
export function everyFace(rounds: readonly CardRound[], x: { weekly: boolean }): Face {
  const kinds = new Set(rounds.map((r) => `${r.format}|${r.holes}`));
  const usual = mostCommon([...rounds].map((r) => `${r.format}|${r.holes}`));
  const like = rounds.find((r) => `${r.format}|${r.holes}` === usual) ?? rounds[0];
  const unit = x.weekly ? "weeks" : "rounds";
  return face({ value: usual, answer: roundAnswer(like, x.weekly), detail: kinds.size > 1 ? `Some ${unit} differ` : held(`${rounds.length} ${unit}`) });
}

/** Which rounds "every round" may still change: not finished, no score in, and not today's once the event is published. */
export function unplayedRounds(rounds: readonly CardRound[], x: { today: string; published: boolean }): CardRound[] {
  return rounds.filter((r) => !r.closed && !r.hasResult && r.cards === 0 && !(x.published && (!r.playedOn || !x.today || r.playedOn <= x.today)));
}

/* ------------------------------------------------------------------ the band, the dock and the doors in */

/** "Set up · step 2 of 5", or what is being played: "Round 1 · cards in". */
export function roundsBand(next: EventNext | null, band: { kicker: string; state: string | null }, rounds: readonly CardRound[]): { kicker: string; state: string | null } {
  if (rounds.length === 0) return { kicker: band.kicker, state: "To do" };
  if (next?.phase === "complete") return { kicker: "Rounds · completed", state: null };
  const inHand = rounds.find((r) => !r.closed && r.cards > 0);
  if (inHand) return { kicker: `${inHand.label} · cards in`, state: null };
  // As Event details': never Done over a round that says it needs a day.
  return band.state === "Done" && rounds.some((r) => r.dayOwed) ? { ...band, state: null } : band;
}

const ROOM = "/stages";

/** THE LINE OF THIS CARD A LINK TO THIS ROOM MEANS. */
export function rowForDoor(href: string): string | null {
  const at = href.indexOf(ROOM);
  if (at < 0) return null;
  const [path, hash = ""] = href.slice(at).split("#");
  const [room, query = ""] = path.split("?");
  if (room !== ROOM) return null;
  if (hash === NEEDS_STROKES_ANCHOR) return "strokes";
  const q = new URLSearchParams(query);
  const open = rowAskedFor(q.get("open"));
  if (open) return open;
  const round = q.get("round");
  return round ? `round-${round}` : "add-round";
}

/** The line a link pressed on this very screen names. A bare link to the room names none: it is not a wish to add a round. */
export function rowNamed(to: { pathname: string; search: string; hash: string }): string | null {
  const row = rowForDoor(`${to.pathname}${to.search}${to.hash}`);
  return row === "add-round" ? null : row;
}

const ASKED: Readonly<Record<string, string>> = { allowance: "allowance", scoring: "scoring", cut: "cut", ties: "ties", result: "result", points: "points", draw: "draw", close: "on-the-day" };
export function rowAskedFor(asked: string | null | undefined): string | null {
  return asked && Object.hasOwn(ASKED, asked) ? ASKED[asked] : null;
}

/**
 * The line of this card a job is done on, or null. A bare link to the room names no line, and is a wish to add a round only from the
 * step that asks for one: a round to be drawn is drawn on "Next draw", and a week with no day is given it on its own line.
 */
function rowForJob({ key, roundId, door }: NextJob): string | null {
  const row = door.kind === "go" ? rowForDoor(door.href) : null;
  if (row !== "add-round" || key === "setup") return row;
  if (key === "draw") return "next-draw";
  return roundId ? `round-${roundId}` : row;
}

/**
 * WHAT IS NEXT, FROM THE MACHINE'S ONE JOB, as Event details draws it (`dockFor`). A job whose door is this very room opens its line: a
 * link to the page she is on would do nothing. "Add a round" is said only of the row that adds one: a set-up job on another row keeps
 * the machine's own press ("Choose Round 2’s course on Rounds & formats"). `drawHref`: where each round's draw is made; a round drawn in a room of its own is a link there.
 */
export function roundsDock(next: EventNext | null, x: { isAdmin: boolean; shut: readonly string[]; finalSays: string; drawHref: Readonly<Record<string, string>> }): EventDock<string> {
  if (!next) return { line: null, press: null };
  if (next.phase === "complete") return { line: { says: x.finalSays }, press: null };
  const { job } = next;
  if (job.action !== null && job.door.kind === "go") {
    const row = rowForJob(job);
    const drawn = row === "next-draw" ? x.drawHref[job.roundId ?? ""] : undefined;
    if (drawn !== undefined && drawn !== ROOM) return { line: { lead: "Next:", says: job.text }, press: { label: job.action, href: drawn } };
    if (row) return { line: { lead: "Next:", says: job.text }, press: { label: row === "add-round" ? "Add a round" : job.action, row } };
  }
  return dockFor(next, x);
}
export const FINAL_SAYS = "Results are final";

/* ------------------------------------------------------------------ words */

export function customiseRoundsTitle(register: GolfRegister): string {
  return `${capital(golfTermsFor(register).customize)} these rounds`;
}
export const CUSTOMISE_ROUNDS_OPENED = "Change only what you need.";

/** Under Customise, in this order. */
export const MORE_ROUND_ROWS = ["who-scores", "records", "kept-by", "single-match", "deadlines", "sign-up", "third", "next-draw", "handicaps", "on-the-day"] as const;
export type MoreRoundRow = (typeof MORE_ROUND_ROWS)[number];
const MORE_HOLDS: Record<MoreRoundRow, string> = {
  "who-scores": "who keeps score",
  records: "how scores go in",
  "kept-by": "how matches are kept",
  "single-match": "who plays the match",
  deadlines: "deadlines",
  "sign-up": "weekly sign-up",
  third: "play-off for third",
  "next-draw": "the next draw",
  handicaps: "handicaps for one round",
  "on-the-day": "closing a round",
};
/** "Who keeps score, how scores go in, deadlines": only what is really inside. */
export const customiseHolds = (rows: readonly MoreRoundRow[]): string => capital(rows.map((r) => MORE_HOLDS[r]).join(", "));

export const ROUND_WORDS = {
  addRound: "Add a round",
  addSession: "Add a session",
  conditions: "Conditions of play",
  showAll: (n: number, weekly: boolean) => `Show all ${held(`${n} ${weekly ? "weeks" : "rounds"}`)}`,
  /** A lost answer to adding a round: pressed again it could be added twice. */
  addedOrNot: "We don't know if that was added. Reload the page and look before adding it again.",
  notSaved: "That didn't save.",
  partSaved: "Only part of this was saved.",
  /** After a lost answer, where what is chosen would send nothing: the round to choose, or why it cannot be chosen. */
  doubtElsewhere: (label: string) => `${label} may not have saved. Choose ${label} under “Which rounds?”, then press Save.`,
  doubtFixed: (label: string) => `${label} may not have saved, and it can't be changed here now. Reload the page to see what is stored.`,
  doubtNotHere: "Your last change may not have saved, and it can't be sent again from here. Reload the page to see what is stored.",
  daySaved: (label: string) => `${label} saved.`,
  scoringSaved: "Scoring saved.",
  allowanceSaved: "Allowance saved.",
  cutSaved: "The cut is saved.",
  carrySaved: "Carried points saved.",
  resultSaved: "The overall result is saved.",
  added: (n: number) => (n === 1 ? "The round is added." : `${n} rounds are added.`),
  smallField: "The Rules allow 100% for a small field.",
  onlyOrganizer: "Only the organizer can change this.",
  chooseResult: "Choose one competition or a season.",
  chooseWins: "Choose what wins: net, gross, or both.",
  chooseShare: "Choose how much of the handicap counts.",
  changeAnyway: "Change it",
  ballsSaved: "The balls that count are saved.",
  tiesSaved: "Ties saved.",
  drawSaved: "The draw is saved.",
  cupSaved: "The cup is saved.",
  howMany: "How many go through? Enter a whole number, 1 or more.",
  everySaved: (weekly: boolean) => (weekly ? "Every week not yet played is saved." : "Every round not yet played is saved."),
  whatIsPlayed: "What is being played?",
  whoNeedsStrokes: "Who needs strokes?",
  resultReRanks: "A round is finished, so changing this ranks the board again. A player with no card for it gains or loses an overall place.",
  changeFor: (cards: number) => `Change it for ${held(`${cards} ${cards === 1 ? "card" : "cards"}`)}`,
} as const;
