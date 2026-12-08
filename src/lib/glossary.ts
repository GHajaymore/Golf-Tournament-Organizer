import { PHASE_WORDS, type EventPhase } from "./domain/event-next";
import { inClubWords, type GolfWords } from "./domain/golf-terms";
import { STATUS_LABEL, type MatchStatusKey } from "./domain/match-filter";

/**
 * THE GLOSSARY: the golf words and the status words a secretary or a player meets (help-audit fix 8,
 * Ajay, 8 Dec 2026: "top notch documentations, help").
 *
 * One or two plain sentences each, true to the Rules of Golf and to what the screens do; no figure the code
 * does not compute (so no number is written here at all). Words that differ by country are TOKENS filled from
 * the club's own words (`inClubWords`, `golf-terms.ts`), the way the guide fills `{organizer}`: "Group" is a
 * foursome to a US league and a fourball to a British society.
 *
 * The status words are NOT retyped: each entry's heading is read from `PHASE_WORDS` (what the event home and
 * its chip say) and `STATUS_LABEL` (what a match's chip says), and the tables below are `Record`s over those
 * unions, so a phase added later is a type error here until it is explained.
 *
 * Shown on the guide (`/guide/steps`) and on the player's Help (`/me/help`) by `components/Glossary.tsx`.
 * Money is never described as live here: skins and pots are final only (`docs/claude/money.md`).
 */

export type GlossaryGroup = "scores" | "handicaps" | "format" | "match" | "event" | "match-status";

export interface GlossaryEntry {
  /** Anchor-safe id. */
  id: string;
  /** The word, as a screen shows it. May hold a token (`{Group}`). */
  term: string;
  /** One or two sentences. May hold tokens. */
  meaning: string;
  group: GlossaryGroup;
}

export const GLOSSARY_GROUP_TITLE: Record<GlossaryGroup, string> = {
  scores: "Scores",
  handicaps: "Handicaps",
  format: "Formats and prizes",
  match: "Match play",
  event: "What an event's status says",
  "match-status": "What a match's status says",
};

export const GLOSSARY_GROUP_ORDER: readonly GlossaryGroup[] = [
  "scores",
  "handicaps",
  "format",
  "match",
  "event",
  "match-status",
];

const e = (group: GlossaryGroup, id: string, term: string, meaning: string): GlossaryEntry => ({ group, id, term, meaning });

const GOLF: GlossaryEntry[] = [
  e("scores", "gross", "Gross", "The strokes a player actually took, with no handicap taken off. Gross is the score as written on the card."),
  e("scores", "net", "Net", "A player's gross score less the strokes their handicap gives them. Net lets players of different ability compete on one list."),
  e("scores", "stableford", "Stableford", "A way of scoring where each hole earns points from the score against par, and the most points wins. A bad hole costs only that hole's points, never more."),
  e("handicaps", "handicap-index", "Handicap index", "A player's portable measure of ability, which is turned into a handicap for the tees and course being played."),
  e("handicaps", "course-handicap", "Course handicap", "The strokes a player's index gives them on one set of tees, worked from that tee's rating and slope. It is taken before any allowance."),
  e("handicaps", "playing-handicap", "Playing handicap", "The strokes a player actually receives in a round: the course handicap after the competition's allowance, rounded once, and adjusted when the tees' par differs."),
  e("handicaps", "allowance", "Allowance", "The share of the course handicap the Rules recommend for a format, for example a lower share in a four-ball. It is applied to the exact course handicap, then rounded once."),
  e("format", "flight", "Flight", "A group of players of similar standing who compete among themselves, such as a handicap band. In a knockout each flight has its own bracket."),
  e("format", "cut", "Cut", "After a round, only the leaders play on and the rest are out. The {organizer} chooses how many go through and how a tie for the last place is settled."),
  e("format", "countback", "Countback", "A way of separating players level on score: compare the last nine holes, then the last six, then the last three, then the last hole. A tie that survives every step stays a tie."),
  e("format", "skins", "Skins", "A side game in which each hole is a prize won outright by the lowest score on it. A tied hole is not won; it carries to the next hole. Amounts are shown only when final, never mid-round."),
  e("format", "side-game", "Side game", "A game played inside the round for a prize, such as skins or a closest-to-the-pin. TourneyHQ works out and records the result; it never moves any money."),
  e("format", "group", "{Group}", "The players who go out together on the tee sheet, up to four. It is how the sheet is arranged, not a format of play."),
  e("match", "up", "Up", "A player is up when they have won more holes than their opponent. Two up means two holes ahead."),
  e("match", "down", "Down", "A player is down when they have won fewer holes than their opponent. It is the same lead seen from the other side."),
  e("match", "all-square", "All square", "The match is level: each side has won the same number of holes. It is written AS or A/S."),
  e("match", "dormie", "Dormie", "A player is dormie when they are as many holes up as there are holes left, so they cannot lose the match. They can still win it, or at worst halve it."),
  e("match", "conceded", "Conceded", "A player may give up a hole, or the whole match, at any time, and the opponent is given it. A conceded match is won, not halved, and it needs no holes played."),
  e("match", "halved", "Halved", "A hole or a match that ends level. A hole nobody wins is halved, and a match all square after the last hole is halved."),
  e("match", "result-margin", "3&2", "How a match is written when it ends before the last hole: three holes up with two to play. The match is over as soon as the lead is bigger than the holes left."),
];

/** What each event phase means. A `Record` over `EventPhase`: a new phase must be explained here. */
const PHASE_MEANING: Record<EventPhase, { id: string; meaning: string }> = {
  "setting-up": { id: "phase-setting-up", meaning: "The event is still being built: something the {organizer} must do first is not done yet." },
  ready: { id: "phase-ready", meaning: "Everything needed is in place and the event has not been published to players yet." },
  upcoming: { id: "phase-upcoming", meaning: "Published and waiting for the day. It stays Upcoming until the club's own day arrives, whatever the server clock says." },
  live: { id: "phase-live", meaning: "The event is being played today and scores are coming in. Money still to be decided is not shown as final." },
  "between-rounds": { id: "phase-between-rounds", meaning: "A round of a multi-round event is finished and the next has not started." },
  "play-over": { id: "phase-play-over", meaning: "The golf is finished. Results can still change until they are made final." },
  "results-final": { id: "phase-results-final", meaning: "The {organizer} has made the results final. Winners and money are settled from them." },
  complete: { id: "phase-complete", meaning: "Everything is done and the event is closed out. It is an end state, not a step." },
};

/** What each match status means. A `Record` over `MatchStatusKey`. */
const MATCH_MEANING: Record<MatchStatusKey, { id: string; meaning: string }> = {
  awaiting: { id: "match-awaiting", meaning: "Every hole is decided but nobody has approved the result yet." },
  final: { id: "match-final", meaning: "The result has been confirmed, by the players or by approval, and stands." },
  disputed: { id: "match-disputed", meaning: "The players did not agree the result. It needs the {organizer}'s decision." },
  live: { id: "match-live", meaning: "At least one hole has been scored and the match is not yet over." },
  "not-started": { id: "match-not-started", meaning: "No hole has been scored yet." },
};

export const GLOSSARY: readonly GlossaryEntry[] = [
  ...GOLF,
  ...(Object.keys(PHASE_MEANING) as EventPhase[]).map((p) =>
    e("event", PHASE_MEANING[p].id, PHASE_WORDS[p], PHASE_MEANING[p].meaning),
  ),
  ...(Object.keys(MATCH_MEANING) as MatchStatusKey[]).map((k) =>
    e("match-status", MATCH_MEANING[k].id, STATUS_LABEL[k], MATCH_MEANING[k].meaning),
  ),
];

/** The glossary in one club's words, grouped in reading order and sorted within a group as written. */
export function glossaryInClubWords(words: GolfWords): { group: GlossaryGroup; title: string; entries: GlossaryEntry[] }[] {
  return GLOSSARY_GROUP_ORDER.map((group) => ({
    group,
    title: GLOSSARY_GROUP_TITLE[group],
    entries: GLOSSARY.filter((g) => g.group === group).map((g) => ({
      ...g,
      term: inClubWords(g.term, words),
      meaning: inClubWords(g.meaning, words),
    })),
  }));
}
