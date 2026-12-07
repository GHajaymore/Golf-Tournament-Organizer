import { ATTENDANCE_MODES, type AttendanceMode } from "./domain/attendance";
/**
 * Per-tournament settings for how players see standings and report scores.
 *
 * These exist because there is no single right answer. A club championship
 * runs blind with the committee entering every card; a Tuesday society wants
 * players scoring live on their phones; a member-guest wants a link the whole
 * clubhouse can watch. The same community often has several organizers who
 * each run their events differently, so the tournament — not the app, and not
 * the organization — is where the choice lives.
 *
 * Organizations set house defaults that new tournaments copy. The copy is
 * deliberate: changing a default must never alter the rules of a tournament
 * that is already under way.
 *
 * Pure module — no database, no request context — so the rules can be unit
 * tested and shared by the server guards, the actions and the UI alike.
 */

import type { Role } from "./roles";

/* ── Leaderboard visibility ───────────────────────────────────────────── */

/** Cumulative: each level includes everyone in the level above it. */
export const LEADERBOARD_VISIBILITY = ["staff", "participants", "public"] as const;
export type LeaderboardVisibility = (typeof LEADERBOARD_VISIBILITY)[number];

export const LEADERBOARD_VISIBILITY_LABEL: Record<LeaderboardVisibility, string> = {
  staff: "Organizers only",
  participants: "Organizers and players",
  public: "Anyone with the link",
};

export const LEADERBOARD_VISIBILITY_HELP: Record<LeaderboardVisibility, string> = {
  // SAYS HOW. This ended "until you publish results", and there is no Publish
  // button anywhere: the standings are published by changing this setting.
  staff: "A blind event — players can't see standings until you publish them, by changing this to Organizers and players.",
  participants: "Signed-in players see live standings. Nothing is public.",
  public: "A read-only link anyone can open, no sign-in. Shows player names and scores.",
};

/* ── Tees ─────────────────────────────────────────────────────────────── */

/**
 * Which tees the competition is played from.
 *
 * This is a CONDITION OF COMPETITION, not a display preference. Rule 6.1b
 * makes playing from outside the teeing area a penalty, so "everyone off the
 * whites" is a rule the club has set, and an app that quietly honours a
 * player's stored preference instead is scoring a round nobody played.
 *
 * Handicapping needs no help either way: the Course Handicap formula is
 * index x (slope / 113) + (CR - par), and that last term already gives the
 * longer, higher-rated tee its extra strokes. Mixed tees are FAIR by
 * arithmetic — the question here is only whether they are ALLOWED.
 */
/**
 * THE ORGANIZER DECIDES THE TEES, AT THREE LEVELS (Ajay, 2026-10-13: "for any
 * tournament, it should be the organizer who should decide who is playing from
 * what tees based on the flights or some other criteria" — "if it is senior
 * championship, organizer can set the tees at the tournament level, if it is
 * club championship where mens, seniors, ladies playing, organizer can
 * set/override at the flight level" — "also organizer can change the tees at
 * player level").
 *
 *   the tournament   one set, chosen on this card
 *   a flight         may play its own, set on Flights
 *   one player       may be moved, on Registration
 *
 * Each beats the one before it. The setting below says HOW FAR DOWN that goes:
 * `one` stops at the tournament, `flight` at the flight, `own` lets all three
 * count and is the default — so an organizer who never opens this card can
 * still do everything in that list.
 *
 * Between a flight and the tournament sits a DEFAULT, not a level: where the
 * course has a ladies' set, a woman nobody has put elsewhere plays it
 * (`teeIdFor`, "use the common sense of defaulting the tees based on gender").
 * It is not consulted under `one`, which is how a committee puts a mixed field
 * on the same tees.
 *
 * A PLAYER NEVER CHOOSES. There was a fourth value, `player` — "Players choose
 * their own tees" — and three doors that wrote a tee without the organizer:
 * the Preferred tee box on the public entry form, a member entering
 * themselves, and adding a member from the roster. Each stored the set as the
 * player's own, where it beat their flight's. All four are gone. A tournament
 * stored with `player` reads as `own`, which is how it was scored already.
 *
 * "own" is kept as a stored value rather than renamed, so no tournament
 * already running needs its column rewritten to mean what it already meant.
 */
export const TEE_POLICY = ["one", "flight", "own"] as const;
export type TeePolicy = (typeof TEE_POLICY)[number];

export const TEE_POLICY_LABEL: Record<TeePolicy, string> = {
  one: "Everyone plays the tournament's tees",
  flight: "A flight may play its own tees",
  own: "A flight or a player may play their own tees",
};

export const TEE_POLICY_HELP: Record<TeePolicy, string> = {
  one: "The whole field plays the tees chosen above, men and women alike, whatever is set on a flight or a player. This is the ordinary club medal or a seniors' championship off one set, and what a condition of competition means by Rule 6.1b.",
  flight:
    "The tees above are the tournament's. Set a different set on any flight that plays its own, on Flights: a club championship off three sets — championship, seniors, ladies — is three choices. A flight you leave alone plays the tournament's, except that a woman plays the course's ladies' set where it has one. Nobody is moved one by one.",
  own: "The tees above are the tournament's. A flight may play its own, set on Flights, and you may move any one player, on Registration; each beats the one before it. Where the course has a ladies' set, a woman you have not put elsewhere plays it. Handicaps account for the difference, so a mixed field is still fair. A player does not choose their own tees.",
};

/**
 * A stored tee policy as this app reads it now.
 *
 * `player` — "Players choose their own tees" — was retired on 2026-10-13: the
 * organizer decides. It was scored exactly as `own` is, so a tournament stored
 * with it reads as `own` and nothing about its results moves.
 */
export function readTeePolicy(stored: unknown): unknown {
  return stored === "player" ? "own" : stored;
}

/**
 * Whether a PLAYER's own set can count at all — whoever puts them on it.
 *
 * The question the per-player Tees control has to ask before it is drawn, and
 * the action before it stores one. It was asked as "anything but `one`",
 * which let `flight` through: by division a player may not differ from their
 * flight, so the dropdown saved a set the scorer then stepped past
 * (`teeIdFor`). The two are pinned together on every policy in
 * `a-players-tees-are-offered-only-where-they-count.test.ts`.
 */
export function playerTeeCounts(policy: string): boolean {
  // Spelled as `teeIdFor` spells it — the two policies under which a player
  // may NOT differ — so a stored value neither recognises reads the same way
  // in both, rather than being offered here and refused there.
  return policy !== "one" && policy !== "flight";
}

/**
 * Whether a FLIGHT's set can count: everywhere but under one set for all.
 *
 * Not only "by flight". Where players are put on a set individually, anybody
 * left unassigned plays their flight's — the Tees help says so, and
 * `teeIdFor` does it. Flights & groups drew the per-flight control under "by
 * flight" alone, so a flight's set outlived a change of policy and went on
 * pricing its unassigned players with no control to see it or take it off.
 */
export function flightTeeCounts(policy: string): boolean {
  return policy !== "one";
}

/* ── Score entry ──────────────────────────────────────────────────────── */

/**
 * Who may report scores.
 *
 * Only two options, because organizers and assistants can always enter and
 * correct scores — an organizer who can't fix a wrong number can't run an
 * event. The real question is whether players may *also* enter their own.
 */
export const SCORE_ENTRY_BY = ["staff", "players"] as const;
export type ScoreEntryBy = (typeof SCORE_ENTRY_BY)[number];

export const SCORE_ENTRY_BY_LABEL: Record<ScoreEntryBy, string> = {
  staff: "Organizers and assistants only",
  players: "Players may enter their own scores",
};

export const SCORE_ENTRY_BY_HELP: Record<ScoreEntryBy, string> = {
  staff:
    "Only you and your assistants can put a score in. Use it when the committee holds the cards — a club championship, or anything where nothing goes on the board until somebody has checked it.",
  players:
    "Players enter their own as they go, and you can still correct anything. Fastest for a big social day, and it is what keeps the leaderboard live while they are out there.",
};

/**
 * When a player may submit.
 *
 * `during` saves each hole as it is played, so the leaderboard moves live.
 * `after` collects the whole card and takes it in one submission, so nothing
 * reaches the leaderboard until the player has finished the round. This is a
 * real behavioural difference, not a label — organizers who ask for
 * "scores after the round" mean they don't want a live feed of partial cards.
 */
export const SCORE_ENTRY_WINDOW = ["during", "after"] as const;
export type ScoreEntryWindow = (typeof SCORE_ENTRY_WINDOW)[number];

export const SCORE_ENTRY_WINDOW_LABEL: Record<ScoreEntryWindow, string> = {
  during: "During the round, hole by hole",
  after: "After the round, as a completed card",
};

export const SCORE_ENTRY_WINDOW_HELP: Record<ScoreEntryWindow, string> = {
  during:
    "Every hole is saved as it is played, so the board moves while the round is on. This is what the clubhouse actually wants to watch — and a card left half-finished still shows how far they have got.",
  after:
    "Nothing reaches the board until a player submits the whole card. Choose it when a part-finished score would be read as a standing, or when the course has no signal and they will fill it in at the end anyway.",
};

/* ── Score approval ───────────────────────────────────────────────────── */

/**
 * Who locks a result.
 *
 * `staff` holds every submitted card as pending review until an organizer or
 * assistant approves it. `players` keeps the two-player confirmation, where
 * the opponent agrees the result and anything left pending auto-confirms after
 * a day.
 *
 * Defaults to `staff`. The app previously auto-confirmed unreviewed scores
 * after 24 hours, which quietly locks results nobody checked — not a
 * behaviour an organizer should inherit without choosing it.
 */
export const SCORE_APPROVAL = ["staff", "players"] as const;
export type ScoreApproval = (typeof SCORE_APPROVAL)[number];

export const SCORE_APPROVAL_LABEL: Record<ScoreApproval, string> = {
  staff: "An organizer approves each card",
  players: "Players confirm between themselves",
};

export const SCORE_APPROVAL_HELP: Record<ScoreApproval, string> = {
  staff: "Submitted cards wait as pending review. Nothing counts until you approve it.",
  // BOTH HALVES SAID, because they are different (2026-10-10). This promised
  // that "anything still pending locks itself after 24 hours" — true of a
  // MATCH, which the other side confirms. A stroke-play card has no other
  // side and no pending state: it is final when its own player signs it.
  players:
    "The players agree the result between themselves. A match is confirmed by the other side, and locks itself after 24 hours if nobody answers. A stroke-play card is final once its own player has signed it.",
};

/* ── How much agreement a card needs ──────────────────────────────────── */

/**
 * When players confirm between themselves, how many of them have to.
 *
 * Only consulted when scoreApproval is "players" — with staff approval there
 * is nobody to configure. Kept as its own setting rather than folded into
 * scoreApproval because the two questions are genuinely separate: who signs
 * off, and how many of them.
 *
 * "Playing together" means the players bound into one result — see
 * scoringGroup in domain/attest.ts. In match play that is the match, not the
 * foursome, so two pairs sharing a tee time never approve each other's cards.
 */
export const ATTEST_BY = ["marker", "opponent", "all"] as const;
export type AttestBy = (typeof ATTEST_BY)[number];

export const ATTEST_BY_LABEL: Record<AttestBy, string> = {
  marker: "One playing partner",
  opponent: "Somebody from the other side",
  all: "Everyone in the match",
};

export const ATTEST_BY_HELP: Record<AttestBy, string> = {
  // About MATCH results, and said so. Two of these described stroke play —
  // "the marker system every club medal already runs on", "in stroke play…
  // this behaves as one playing partner" — and nobody but its own player
  // confirms a stroke-play card: the card has nowhere to hold a second name.
  marker: "One other player in the match confirms it. Fastest, and enough for most tournaments.",
  opponent: "The people with a reason to check it — somebody on the side that did not enter the result.",
  all: "Every other player bound into the result must confirm. Slowest, and worth it when the result will be argued about.",
};

/* ── Player sign-in ───────────────────────────────────────────────────── */

/**
 * How a player gets in.
 *
 * `code` exists because email is the wrong key for a lot of real fields: a
 * society roster is often names and nothing else, and chasing 60 people for
 * an address before anyone can score is not a workable ask.
 */
export const PLAYER_ACCESS = ["email", "code", "both"] as const;
export type PlayerAccess = (typeof PLAYER_ACCESS)[number];

export const PLAYER_ACCESS_LABEL: Record<PlayerAccess, string> = {
  email: "Email and password",
  code: "Access code on their scorecard",
  both: "Either email or access code",
};

export const PLAYER_ACCESS_HELP: Record<PlayerAccess, string> = {
  email:
    "Each player signs in with the address on their entry. Simplest when you already hold one for everybody.",
  code:
    "A short code printed on their scorecard, and no address needed. This exists because a visiting group's list is often names and nothing else, and chasing sixty people for an email before anyone can score is not a workable ask.",
  both:
    "Either gets them in. Use it when part of the field has an address on file and part does not — which is most fields, most of the time.",
};

/* ── The settings bundle ──────────────────────────────────────────────── */

export interface TournamentSettings {
  leaderboardVisibility: LeaderboardVisibility;
  scoreEntryBy: ScoreEntryBy;
  scoreEntryWindow: ScoreEntryWindow;
  voiceEntry: boolean;
  playerAccess: PlayerAccess;
  scoreApproval: ScoreApproval;
  /** How many playing partners must confirm, when players approve. */
  attestBy: AttestBy;
  /** Weekly-league sign-up: everyone | opt-out | opt-in. See domain/attendance. */
  attendanceMode: AttendanceMode;

  /** own | one - which tees the competition is played from. */
  teePolicy: TeePolicy;
}

/**
 * Defaults reproduce the behaviour the app had before these settings existed,
 * so adding them changes nothing for a tournament already running.
 */
export const DEFAULT_SETTINGS: TournamentSettings = {
  leaderboardVisibility: "participants",
  scoreEntryBy: "players",
  scoreEntryWindow: "during",
  voiceEntry: true,
  playerAccess: "email",
  // The one default that deliberately does not match prior behaviour — see
  // SCORE_APPROVAL above.
  scoreApproval: "staff",
  // One partner is what a club medal has always required, so a tournament
  // switching to player approval behaves the way its members expect.
  attestBy: "marker",
  // "everyone" is the feature switched off — exactly how every tournament
  // behaved before leagues could ask the weekly question.
  attendanceMode: "everyone",
  // "own" is the behaviour the app already had: a player tee wins, falling
  // back to the round. Adding the setting changes nothing until asked.
  teePolicy: "own",
};

/** Coerce stored strings into valid settings, falling back per field. A bad
 *  value in one column must not invalidate the rest of the tournament. */
export function cleanSettings(raw: Partial<Record<keyof TournamentSettings, unknown>>): TournamentSettings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;

  return {
    leaderboardVisibility: pick(
      raw.leaderboardVisibility,
      LEADERBOARD_VISIBILITY,
      DEFAULT_SETTINGS.leaderboardVisibility,
    ),
    scoreEntryBy: pick(raw.scoreEntryBy, SCORE_ENTRY_BY, DEFAULT_SETTINGS.scoreEntryBy),
    scoreEntryWindow: pick(raw.scoreEntryWindow, SCORE_ENTRY_WINDOW, DEFAULT_SETTINGS.scoreEntryWindow),
    voiceEntry: typeof raw.voiceEntry === "boolean" ? raw.voiceEntry : DEFAULT_SETTINGS.voiceEntry,
    playerAccess: pick(raw.playerAccess, PLAYER_ACCESS, DEFAULT_SETTINGS.playerAccess),
    scoreApproval: pick(raw.scoreApproval, SCORE_APPROVAL, DEFAULT_SETTINGS.scoreApproval),
    attestBy: pick(raw.attestBy, ATTEST_BY, DEFAULT_SETTINGS.attestBy),
    attendanceMode: pick(raw.attendanceMode, ATTENDANCE_MODES, DEFAULT_SETTINGS.attendanceMode),
    teePolicy: pick(readTeePolicy(raw.teePolicy), TEE_POLICY, DEFAULT_SETTINGS.teePolicy),
  };
}

/* ── The club's house defaults ────────────────────────────────────────── */

/**
 * THE CLUB'S COLUMN FOR EACH SETTING IT CAN SET ONCE FOR EVERY TOURNAMENT.
 *
 * The House defaults form is the tournament's settings form in another mode,
 * so it shows whatever a tournament has. Three places each kept their own
 * list of what to carry — the save, the page that draws the form and
 * `settingsForNewEvent` — and all three stopped at six. Weekly sign-up and
 * "how many playing partners must confirm" were shown, changed, sent, and
 * answered with "Saved", having been written nowhere: the old value on
 * reload, and the app's default rather than the club's on the next
 * tournament (sweep 1, a1, 2026-10-10).
 *
 * This is the one list. A setting added to `TournamentSettings` and not added
 * here fails `house-defaults-are-kept.audit.test.ts` until it is either given
 * a column or named there with the reason a club cannot set it once.
 *
 * `teePolicy` is the one deliberately absent: it is asked beside a
 * tournament's own tees, and the form hides it where there are none.
 */
export const HOUSE_DEFAULT_COLUMNS = {
  leaderboardVisibility: "defaultLeaderboardVisibility",
  scoreEntryBy: "defaultScoreEntryBy",
  scoreEntryWindow: "defaultScoreEntryWindow",
  voiceEntry: "defaultVoiceEntry",
  playerAccess: "defaultPlayerAccess",
  scoreApproval: "defaultScoreApproval",
  attestBy: "defaultAttestBy",
  attendanceMode: "defaultAttendanceMode",
} as const satisfies Partial<Record<keyof TournamentSettings, string>>;

type HouseDefaultKey = keyof typeof HOUSE_DEFAULT_COLUMNS;
type HouseDefaultColumn = (typeof HOUSE_DEFAULT_COLUMNS)[HouseDefaultKey];
const HOUSE_DEFAULTS = Object.entries(HOUSE_DEFAULT_COLUMNS) as [HouseDefaultKey, HouseDefaultColumn][];

/** A club's stored defaults, as settings. Anything missing takes the app's default. */
export function houseDefaultsOf(org: Partial<Record<HouseDefaultColumn, unknown>> | null | undefined): TournamentSettings {
  const raw: Partial<Record<keyof TournamentSettings, unknown>> = {};
  for (const [key, column] of HOUSE_DEFAULTS) raw[key] = org?.[column];
  return cleanSettings(raw);
}

/** The club's columns to write for a set of settings — every house default, and nothing else. */
export function houseDefaultColumns(
  settings: TournamentSettings,
): { defaultVoiceEntry: boolean } & Record<Exclude<HouseDefaultColumn, "defaultVoiceEntry">, string> {
  return Object.fromEntries(HOUSE_DEFAULTS.map(([key, column]) => [column, settings[key]])) as ReturnType<typeof houseDefaultColumns>;
}

/* ── Rules ────────────────────────────────────────────────────────────── */

const IS_STAFF: Record<Role, boolean> = { admin: true, assistant: true, player: false };

/** Whether a signed-in role may open the leaderboard for this tournament. */
export function canSeeLeaderboard(settings: TournamentSettings, role: Role): boolean {
  if (IS_STAFF[role]) return true;
  return settings.leaderboardVisibility !== "staff";
}

/**
 * WHETHER SOMEBODY HOLDING A ROUND CODE MAY OPEN THE BOARD (2026-11-05).
 *
 * A code holder is a participant with no account: they scored on a phone from
 * a printed sign. "Participants" visibility is exactly for them (the board is
 * for the people playing), "public" includes them, "staff" does not. Their
 * board is `/play/board`, behind the play session. It is NOT `/live/<token>`,
 * whose 404 for a board that is not public is the privacy line, and stays.
 * The one rule: the page, the link on `/play` and the tests all ask this.
 */
export function mayOpenBoard(settings: TournamentSettings, reader: "code-holder"): boolean {
  switch (reader) {
    case "code-holder":
      return settings.leaderboardVisibility !== "staff";
  }
}

/** Whether the public share link should resolve at all. */
export function isLeaderboardPublic(settings: TournamentSettings): boolean {
  return settings.leaderboardVisibility === "public";
}

/** Whether a signed-in role may report scores. Staff always may. */
export function canEnterScores(settings: TournamentSettings, role: Role): boolean {
  if (IS_STAFF[role]) return true;
  return settings.scoreEntryBy === "players";
}

/**
 * Whether a *player* may save a partially filled card.
 *
 * Staff are never restricted this way — they enter scores as groups come in.
 * A player in `after` mode must submit a complete round in one go.
 */
export function canPlayerSavePartial(settings: TournamentSettings): boolean {
  return settings.scoreEntryWindow === "during";
}

/**
 * Whether THIS person, in this tournament, may send a half-filled card.
 *
 * The rule above is only the window. The whole rule is the window plus the
 * role, and it was written out by hand at every place that needed it —
 * `session.role === "player" && !canPlayerSavePartial(settings)`, four times in
 * the actions and nowhere a screen could reach it.
 *
 * That is why `/me/card` did not have it. The card auto-saves every hole, which
 * is right under `during` and is a request the server is certain to refuse
 * under `after`. The refusal is not a network error, so the screen showed
 * "This card wouldn't save. Show it to the committee before you sign." — from
 * the first hole, for the whole round, on the one line this app has taught
 * players to trust about whether their holes are safe. Then it retried every
 * fifteen seconds until they finished.
 *
 * A screen cannot ask "may I save yet" if the question only exists spelled out
 * inside four server actions. It exists here now.
 */
export function mayReportPartialCard(settings: TournamentSettings, role: Role): boolean {
  // Staff are never restricted this way — they enter scores as groups come in.
  if (IS_STAFF[role]) return true;
  return canPlayerSavePartial(settings);
}

/**
 * Whether a result may lock without a staff member looking at it.
 *
 * Under `staff` approval nothing auto-confirms: a card sits pending until an
 * organizer approves it, however long that takes.
 */
export function allowsAutoConfirm(settings: TournamentSettings): boolean {
  return settings.scoreApproval === "players";
}

/**
 * WHO SIGNS OFF A RESULT IS A TERM OF THE DAY, AND IS SHUT ONCE PLAY IS UNDER WAY (Golf Product Lead, 7 Dec 2026).
 *
 * The server's refusal (`saveTournamentSettings`) and the screen's shut control (`PlaySettings`) both speak from these, so
 * the two cannot differ. No "attest", "marker" or "pending" on screen.
 */
export const SIGN_OFF_CARDS_IN_REFUSAL =
  "Cards are already in for this round, so who signs off a result cannot change now. Close the round first, or change it before the next round starts.";

/** The count of results still waiting, said in the same words the screen shows beside the shut control. */
export function signOffWaitingRefusal(waiting: number): string {
  const n = Math.max(1, Math.floor(waiting));
  return `${n} ${n === 1 ? "result is" : "results are"} still waiting to be signed off. Settle them first, then change who signs off.`;
}

/** Why who signs off a result is shut, and the sentence the press would be refused with. */
export interface SignOffDoor {
  why: "completed" | "cards" | "waiting";
  says: string;
}

/** The one line under "Who signs off a result" while a round has cards in it. */
export const SIGN_OFF_FIXED_NOTE = "Fixed for this round. Cards are already in.";

/** Under the saved control between rounds, once the change is allowed. */
export const SIGN_OFF_NEXT_CARD_NOTE = "Applies from the next card. Cards already signed off stay as they are.";

/** Whether a signed-in role may approve a submitted card. */
export function canApproveScores(settings: TournamentSettings, role: Role): boolean {
  if (IS_STAFF[role]) return true;
  // Under player confirmation the opponent agrees the result — but only for
  // their own match, which the action checks separately; this answers the
  // narrower "is this role ever allowed to approve" question.
  return settings.scoreApproval === "players";
}

/** Whether access codes are in use — the only case where they get generated. */
export function usesAccessCodes(settings: TournamentSettings): boolean {
  return settings.playerAccess === "code" || settings.playerAccess === "both";
}

/** Whether a player may sign in with an email and password. */
export function usesEmailSignIn(settings: TournamentSettings): boolean {
  return settings.playerAccess === "email" || settings.playerAccess === "both";
}

/**
 * WHETHER AN ENTRY NEEDS AN EMAIL ADDRESS — asked of the tournament, not
 * assumed of the world.
 *
 * Every organizer path into a field refused a blank address, with the reason
 * "it's how this player signs in". For a tournament signing players in by
 * email that is exactly right. For one using Round Codes it is not true, and
 * the product says so in its own words two screens away: `/event` explains the
 * access code "exists because a society roster is often names and nothing
 * else, and chasing sixty people for an email before anyone can score is not a
 * workable ask", and the society, league, member-guest and charity templates
 * all ship `playerAccess: "both"` or `"code"` for that reason.
 *
 * So the app told a society it did not need addresses and then demanded one
 * from every entrant. A club with two hundred names and no emails could not
 * enter its own members. Walked 2026-09-11.
 *
 * EMAIL IS A CREDENTIAL HERE, NOT AN IDENTITY. The identity is `Member.id`
 * inside an organization and `Player.id` inside an event, which is what the
 * scoring path already uses: `createPlaySession` signs
 * `stageId:playerId:expiry:code` and never reads an address. `handicap`, the
 * draw, the leaderboard and the money are all keyed the same way. So a player
 * with no email can already play and be scored; what they cannot do is sign in
 * with an address they do not have.
 *
 * WHICH MEANS THIS IS THE WHOLE RULE: an address is required exactly when it
 * is the only way in. `usesAccessCodes` is the same predicate that decides
 * whether codes are generated at all, so a tournament cannot be in a state
 * where this asks for an address and no code exists.
 *
 * NOT APPLIED TO OPEN REGISTRATION, deliberately, and the difference is not
 * about identity. The public form is a stranger on a shared link: the entry
 * rate limit is keyed on their address (`checkRateLimit("register-email", …)`),
 * de-duplication has nothing else to match a stranger on, and the form sends
 * them a confirmation. An organizer typing in a name is none of those things —
 * they are holding the list, and they are already authenticated.
 */
export function entryNeedsEmail(settings: TournamentSettings): boolean {
  return !usesAccessCodes(settings);
}
