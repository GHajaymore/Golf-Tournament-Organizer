"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "@/components/RoomLink";
import dynamic from "next/dynamic";
import { PanelLoading, orNeedsSignal } from "./LazyPanel";
import { DistanceUnitProvider } from "./DistanceUnitProvider";
import { usePickedBeforeLive } from "./usePickedBeforeLive";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import type { CardBrand } from "@/components/ScorecardTable";
import { RoundApproval } from "@/components/RoundApproval";
import { cardsForReview } from "@/lib/domain/card-review";
import { RoundVenue } from "@/components/RoundVenue";
import { RoundNeedsCourse, type RoundNeedingCourse } from "@/components/entry/RoundNeedsCourse";
import { ScoresNotTakenNotice } from "@/components/entry/ScoresNotTakenNotice";
import { useOpenedOnEntry } from "@/components/entry/open-on-entry";
import { VoiceAsk } from "./VoiceAsk";
import { entryModeFor } from "@/lib/formats";
import type { ScoresNotTaken } from "@/lib/services/scores-not-taken";
import type { ScoresShown } from "@/lib/domain/clear-scores";
import { listOffersClearScores } from "@/lib/domain/clear-scores-offered";
import type { VoiceContext } from "@/lib/domain/voice-query";
import type { VenueCourse } from "./VenuePrompt";
import type { PickedCardNote } from "@/lib/domain/picked-card";
import { screenName } from "@/lib/nav";
import { Icon } from "./Icon";
import { KnockoutTies } from "./KnockoutTies";
import type { EntryTie, ThirdPlaceCard } from "@/lib/domain/knockout-ties";
import { scoreEntryAsksWhere } from "@/lib/domain/venue";
import { figuresOf, type KeptHole } from "@/lib/domain/phone-card";
import { firstHoleOf } from "@/lib/domain/hole-number";
import { blankHoleCostOf } from "@/lib/domain/blank-hole-cost";

// Behind a press, and each writes to the server: not part of the first load of a
// screen used on the course. See LazyPanel.tsx.
const ScoreImport = dynamic(() => orNeedsSignal(() => import("./ScoreImport").then((m) => m.ScoreImport)), {
  ssr: false,
  loading: () => <PanelLoading />,
});
const ClearScores = dynamic(() => orNeedsSignal(() => import("./ClearScores").then((m) => m.ClearScores)), {
  ssr: false,
  loading: () => <PanelLoading />,
});

/**
 * S5b: the width below which the tools are drawn AFTER the card. The same query as `.entry-after-card`
 * in globals.css: change one, change both.
 */
const CARD_FIRST = "(max-width: 599px)";

export interface EntryRound {
  stageId: string;
  label: string;
  /** The round's format. Decides which ways a match may be written down. */
  format: string;
  /** Whether the scheduler draws pairings for this round's type. False for a
   *  medal round, which is entered as cards and never has matches. */
  drawsPairings: boolean;
  /**
   * The knockout itself. Its matches are recorded on the Bracket — a winner
   * clicked, a result like "3&2" — so neither way of entering on this screen
   * applies: stroke cards decide nothing in a knockout, and match entry here
   * reads Match rows a bracket never files. Optional so older callers are
   * unchanged.
   */
  bracket?: boolean;
  /**
   * The knockout's ties as Score entry lists them, for staff (`scoreEntryTies`;
   * cut 3, 2026-11-14). Absent for a player, who reads the bracket.
   */
  ties?: { ties: EntryTie[]; waiting: number; thirdPlace?: ThirdPlaceCard | null };
  /**
   * A team cup session. Its matches are the captains' lineup and nothing reads
   * a stroke card in it, so it is entered match by match and offers no "Whole
   * field" or spreadsheet import — both are ways to write cards it ignores.
   */
  cup?: boolean;
  /**
   * Played in pairs or teams (`needsTeams`). Its cards are its sides', on a screen of its own (`/entry?round=`); this one, a card for
   * each player, offers the way there. REQUIRED: a round drawn here without it loses sides' cards nobody saw to Clear scores.
   */
  inSides: boolean;
  matches: EntryMatch[];
  netMode: boolean;
  /** The committee's override for how this round's scores are recorded, or ""
   *  to take the input its format declares. */
  scoreInput: string;
  /** gross | net | both | stableford — how this round is won, and so which
   *  totals its card reports. */
  scoringBasis: string;
  /**
   * The venue for this round, when one is set on the round itself. "" means it
   * inherits — the tournament's sole venue, then the event's own course.
   */
  courseId: string;
  /** The set this round is played from, or "" for the tournament’s. */
  teeId: string;
  /** The name of the set "the tournament's" resolves to here, or "". */
  inheritedTeeName?: string;
  /**
   * Why this round's course and tees cannot change now, or null — the rounds
   * rule's sentence (`roundRefusalsFor(…, "round-tees")`, the map
   * `setStageCourse` refuses from), so Tees is drawn shut, not offered and refused.
   */
  teesDoor: string | null;
  /** The round is owed its course (`courseOwedFact`): Played at's blank reads "Not set". Optional: absent is not owed. */
  courseOwed?: boolean;
  /**
   * The card this round will actually be scored against, and whether that
   * card exists.
   *
   * Resolved on the server, where the whole chain is visible: the match's
   * venue, then the round's, then the tournament's, then the event. A screen
   * that worked it out again from `courseId` would be a second reader of the
   * same rule, and the two would disagree the first time the chain changed.
   */
  venue: { name: string; courseId: string; hasCard: boolean } | null;
  /** The course, its card and its tees are all decided, so the block may sit under the card on a phone. Absent is no. */
  venueSettled?: boolean;
  /** No course has been chosen for it (`roundWithNoCourse`), or null. Before its first score a round of cards shows this and no card. */
  needsCourse?: RoundNeedingCourse | null;
  /**
   * The card THIS round is scored against, already narrowed to its holes.
   *
   * One card used to be resolved from the event and handed to every round, so
   * a nine-hole round was drawn with eighteen-hole stroke indexes and a
   * back-nine round with the front nine's pars. Rounds differ — a tournament
   * can play Saturday over eighteen and Sunday over the back nine somewhere
   * else — so the card belongs to the round, not to the screen.
   *
   * Empty arrays when no real course resolves: the card then renders hole
   * numbers only, rather than printing another course's par over it.
   */
  /** `distanceUnit` — what `yards` is measured in, for THIS round's course. */
  /** `firstHole` — the course's number for the card's first hole, 10 on a back nine. */
  card: { pars: number[]; yards: number[]; strokeIndex: number[]; distanceUnit?: string; firstHole?: number };
  stroke: {
    holes: number;
    stageId: string;
    /** Each card as stored: every hole's figure with what was said of it (`KeptHole`). */
    cardsByPlayer: Record<string, KeptHole[]>;
    /** The club's write number of each of those cards, from the same rows. */
    writeNoByPlayer?: Record<string, number>;
    /** The round is closed (`skinsRoundClosed`), so a blank hole scores as the board scores it. */
    over?: boolean;
    /** Where each returned card sits between "entered" and "approved". */
    cardStatus: Record<string, string>;
    /** This round's tee sheet — who shares a card. Empty if none is drawn. */
    teeGroups: Array<{ name: string; time: string; playerIds: string[] }>;
    /** Handicap strokes per hole, per player, allocated on the server so the
     *  dots on the card agree with how the round is actually scored. */
    shotsByPlayer: Record<string, number[]>;
    /** What each player plays off in THIS round (the round's frozen figure, whole), where they have their own ball. */
    playsOff?: Record<string, number>;
  };
}

export function EntryModes({
  rounds,
  activeIndex,
  players,
  isStaff,
  defaultMode = "match",
  courseKnown = true,
  isAdmin = false,
  venues = [],
  courseName = "",
  eventDates = "",
  voice,
  openCourse = false,
  playedAtOnlyOpen,
  courseLibrary = [],
  cardScanAvailable = true,
  brand,
  venueIsHome = false,
  absentByStage = {},
  casual = false,
  setupLocked = false,
  filesHeld,
  scoresShown,
  scoresNotTaken = {},
  paymentsRecorded = 0,
  completedBecause = "",
  sessionNav = null,
  meId,
}: {
  /**
   * The person holding the phone, when they are in the round — a casual
   * round's host. The mic beside the hole hears "me" as them.
   */
  meId?: string;
  /**
   * A team cup's session links, under the heading. They replace the round
   * picker: a cup's pair sessions are a different screen, so moving between
   * sessions is navigation, not a dropdown inside this one.
   */
  sessionNav?: ReactNode;
  rounds: EntryRound[];
  activeIndex: number;
  /** False when this club's plan doesn't include reading a card from a photo.
   *  Passed down so the control renders locked rather than disappearing —
   *  a feature nobody can see is a feature nobody asks for. */
  cardScanAvailable?: boolean;
  players: Array<{
    id: string;
    name: string;
    handicap: number;
    handicapType?: string | null;
    handicapSource?: string | null;
    /** Which set this player is on, already resolved by policy and flight. */
    tee?: { name: string; rated: boolean } | null;
  }>;
  /**
   * Who a weekly league has marked OUT, per round.
   *
   * Per round rather than folded into `players`, because `players` is the
   * season roster and this screen switches between rounds without reloading
   * it. A single flag on the player would be a fact about whichever round
   * happened to be open when the page was rendered.
   *
   * Empty for every tournament that does not track attendance, which is what
   * keeps the picker below one flat list where there is no week to be out of.
   */
  absentByStage?: Record<string, string[]>;
  /**
   * This is a casual round, not a tournament.
   *
   * What it removes from this screen is the apparatus of running a FIELD:
   * importing a round from a spreadsheet, wiping a round of scores, and
   * choosing whether to type them in "match by match" or across the "whole
   * field". Two to eight people standing on the same tee have no spreadsheet
   * to import, no draw to keep while they clear it, and no field.
   */
  casual?: boolean;
  isStaff: boolean;
  defaultMode?: "match" | "stroke";
  /** Whether real par/stroke-index data backs this event. */
  courseKnown?: boolean;
  /** Organizer, not assistant — gates the Reopen control. */
  isAdmin?: boolean;
  /** Courses this tournament may be played on. */
  venues?: Array<{ id: string; name: string; cardNote?: PickedCardNote | null }>;
  /** Where and when — a scorecard without its course and date is a page of
   *  numbers with no provenance, and it's the first thing a committee checks
   *  when a card is queried. */
  courseName?: string;
  eventDates?: string;
  /** Present only for someone playing in this tournament — an organizer
   *  entering the field's cards has no handicap or opponent to ask about. */
  voice?: VoiceContext;
  /** True when the tournament has no fixed venue and each match names its own. */
  openCourse?: boolean;
  /** REQUIRED (R12): the redesigned Score entry asks "Played at" only for an open course (`scoreEntryAsksWhere`); the old screen asks as ever. */
  playedAtOnlyOpen: boolean;
  /** This club's saved courses, offered before anyone types a card by hand. */
  courseLibrary?: VenueCourse[];
  /** The club's mark, for the head of the stroke card. */
  brand?: CardBrand | null;
  /** Whether this tournament is played on the club's own course. Decides
   *  whether the club's mark heads the card or the course does. */
  venueIsHome?: boolean;
  /** Setup is locked — clearing a round's scores is refused until it is unlocked. */
  setupLocked?: boolean;
  /** Scores from a file are held for later (`scoreFilesHeld`, asked by the page): Import scores is not drawn. */
  filesHeld: boolean;
  /** The marks of each round's scores, for its Clear scores, as they stood when this screen opened: a round not named here is not cleared. */
  scoresShown: ScoresShown;
  /** Payments already recorded on this tournament: a clear leaves them, and its confirm says so when there are some. */
  paymentsRecorded?: number;
  /** The scores phones sent for players they no longer keep score for, by round (`scoresNotTakenFor`); none for a player. */
  scoresNotTaken?: Record<string, ScoresNotTaken[]>;
  /** The tournament is COMPLETED (WA-7: `completionLockFor(eventId, "rounds")`): the sentence that says why, "" while it is live. Import and Clear go; the card is read-only. */
  completedBecause?: string;
}) {
  const [importing, setImporting] = useState(false);
  const [clearing, setClearing] = useState(false);
  /**
   * THE SCORES CLEAR MAY TAKE ARE THE ONES THIS SCREEN WAS OPENED WITH (19 Dec 2026). The cards below keep the scores they opened
   * with, while a redraw (a save here, a refused clear) hands this screen the marks of scores no card shows. Handed on, those
   * let the next Clear take a score nobody here had seen. Older marks only ever refuse, and the panel then opens the page again.
   */
  const [opened] = useState(scoresShown);
  const [roundIdx, setRoundIdx] = useState(activeIndex);
  const roundPicker = usePickedBeforeLive(String(roundIdx), (i) => setRoundIdx(Number(i)), (v) => rounds.some((_, i) => String(i) === v));
  /** The player somebody chose, so that another round opens on him and not on the first of the field. */
  const lastPlayer = useRef("");
  const round = rounds[roundIdx] ?? rounds[0];
  /**
   * S5b: THE DOM FOLLOWS WHAT IS SHOWN, ONCE. CSS `order` draws the tools after the card on a phone from
   * the first paint but moves only the picture, so when the page first runs on a phone the same elements are
   * rendered after the card in the DOM too (Tab and a screen reader follow). Decided ONCE, never again on a
   * rotation or resize: moving the tools remounts them and would lose a pasted import, an open confirm or a
   * refusal. After a turn CSS keeps the picture right (`data-card-first`, globals.css).
   */
  const [cardFirst, setCardFirst] = useState(playedAtOnlyOpen && isStaff && !casual);
  useEffect(() => {
    if (window.matchMedia?.(CARD_FIRST).matches) setCardFirst(true);
  }, []);


  // Per round, not once for the screen.
  //
  // The mode was set from the active round at mount and then never revisited,
  // so switching the dropdown to a medal round left match entry on screen —
  // and match entry for a round the scheduler draws no pairings for says "No
  // matches yet: generate flights", which is a dead end. The organizer's own
  // choice still wins, but it wins for the round they made it on.
  const [modeByRound, setModeByRound] = useState<Record<number, "match" | "stroke">>({});
  const naturalMode: "match" | "stroke" = !round
    ? defaultMode
    : !round.drawsPairings
      ? "stroke"
      : entryModeFor(round.format) === "stroke"
        ? "stroke"
        : "match";
  const mode = modeByRound[roundIdx] ?? naturalMode;
  /** The card in the new look (`EntryRoom`), for the desk: the same key the page closes a round here by. The tools then stand after it at every width. */
  const inRoom = playedAtOnlyOpen && isStaff && !casual;
  const setMode = (m: "match" | "stroke") => setModeByRound((prev) => ({ ...prev, [roundIdx]: m }));
  /** The card asked for from the notice above the cards. Asked for again, it is opened again. */
  const [asked, setAsked] = useState<{ playerId: string; stageId: string; turn: number } | null>(null);
  // A line of Check cards & close. A card is opened here, in its own round. A match is opened by the list of matches: this only puts that
  // list on the screen, so the press still goes to the match's own address.
  useOpenedOnEntry(({ what, id, stageId }) => {
    const i = rounds.findIndex((r) => r.stageId === stageId);
    if (i < 0 || what === "side") return false;
    setRoundIdx(i);
    setModeByRound((prev) => ({ ...prev, [i]: what === "card" ? "stroke" : "match" }));
    if (what === "card") setAsked((was) => ({ playerId: id, stageId, turn: (was?.turn ?? 0) + 1 }));
    return what === "card";
  });
  /**
   * A KNOCKOUT ROUND IS RECORDED ON THE BRACKET, and this screen says so.
   *
   * Found 2026-09-26 running a club knockout as a newcomer: Score entry opened
   * the bracket round as a stroke card for every player — eliminated ones
   * included, on the seeded Summer Knockout — and "Match by match" said "No
   * matches yet: generate flights on the Flights screen", which no flight ever
   * does for a bracket. Two dead ends for the round that decides the winner.
   */
  const bracket = !!round?.bracket;
  const cupRound = !!round?.cup;
  /**
   * A ROUND PLAYED IN SIDES IS SCORED ON ITS OWN SCREEN (QA's gate, 19 Dec 2026). Chosen in the list it was drawn as each player's own
   * card, blank, whatever its sides had scored: a score typed here went where no board reads it, and Clear scores took the sides'
   * cards unseen. So it has one way on, as the knockout has, and nothing here writes to it. A knockout in pairs is the knockout first.
   */
  const inSides = !!round?.inSides && !bracket;
  // The button and the open panel both: left open over a knockout or a round in sides chosen in the list, the panel would take cards this
  // screen does not draw.
  const clears = listOffersClearScores({ sides: !!round?.inSides, knockout: bracket });

  /**
   * A TOURNAMENT WITH NO ROUNDS YET, WHICH IS EVERY TOURNAMENT FOR ITS FIRST
   * TEN MINUTES.
   *
   * `rounds[roundIdx] ?? rounds[0]` is `undefined` on an empty list, and this
   * screen then read `round.stroke.stageId` and threw — a 500 on Score entry,
   * which is in the sidebar from the moment a tournament is created. Found on
   * 2026-09-16 by walking the nav on a freshly made event; the smoke pass
   * cannot see it, because it walks the seeded demo and the demo has rounds.
   *
   * The component already half knew: `naturalMode` a few lines down asks
   * `!round` before using it. Everything after that line did not, which is the
   * shape a guard takes when it is added for one reader — so this refuses
   * once, at the top, where a branch written later cannot forget it.
   *
   * A HEADER OVER NOTHING IS NOT AN EMPTY STATE, and neither is a crash. Said
   * in the same words `/teams` uses for the same situation, pointing at the
   * screen that fixes it.
   */
  if (rounds.length === 0) {
    return (
      <>
        {/* THE HEADER STAYS. This component owns the screen's kicker and h1 —
            the page only renders its own on the team-entry path — so returning
            the card alone left `/entry` with no h1 at all, which
            `e2e/layout.spec.ts` asserts against on every route. Caught by
            walking the screen again rather than by the suite: the layout spec
            runs on a fixture that HAS rounds. */}
        {!casual && (
          <>
            <div className="page-kicker">Manage</div>
            <h1 className="page-title">Score entry</h1>
          </>
        )}
        <div className="card elev-sm" style={{ marginTop: casual ? 0 : 16 }}>
          <span className="card-title" style={{ fontSize: 15 }}>No rounds yet</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.6 }}>
            Scores are entered against a round, so there is nothing to enter here until this
            tournament has one. Add the first on <Link href="/stages">{screenName("/stages")}</Link>.
          </p>
        </div>
      </>
    );
  }

  /**
   * S5b: the tools and everything that is not the card, drawn above the card on a wide screen and
   * after it on a phone. Each is ONE element rendered in ONE of two places (`cardFirst`), never two
   * copies, so there is never a second radio group sharing `entrytop` or a hidden twin of a button.
   */
  const toolsRow = !casual && (
      <div className="entry-after-card" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16, minWidth: 0 }}>
            {/**
              * How the scores are TYPED IN, which is not what the round is.
              *
              * These said "Match play" and "Stroke play", which are the names
              * of two formats — so on a Match Play round the screen appeared
              * to offer changing it to Stroke Play, and on a Stroke Play round
              * the same control looked like it was already wrong. It changes
              * neither: it picks which screen you enter on, it is per round,
              * it lives in the browser, and it writes nothing.
              *
              * Named after what each one asks you for instead. A round's real
              * format is stated beside it, so the two can never be confused
              * for one another again.
              */}
            {/* NOT ON A CASUAL ROUND, where there is one right answer and no
                field. `defaultMode` reads the round's own format — a match is
                entered match by match, a medal as cards — so for two to eight
                people the toggle only ever offers the wrong one of the two,
                under a label ("Whole field") describing a field they do not
                have. */}
            {!casual && !bracket && !inSides && !cupRound && (
              <div className="seg" role="radiogroup" aria-label="How to enter the scores">
                <label className="seg-opt">
                  <input type="radio" name="entrytop" checked={mode === "match"} onChange={() => { setMode("match"); setAsked(null); }} />
                  Match by match
                </label>
                <label className="seg-opt">
                  <input type="radio" name="entrytop" checked={mode === "stroke"} onChange={() => setMode("stroke")} />
                  Whole field
                </label>
              </div>
            )}
            {/* NEITHER OF THESE ON A CASUAL ROUND.
                Importing is "bring in a whole round from a spreadsheet" — a
                club typing up Saturday's cards on Monday. Clearing is "remove
                this round's scores without touching the draw", which is a
                sentence about a draw a fourball does not have, and a
                destructive control beside the card they are filling in as
                they play. A wrong score on a quick round is fixed by typing
                over it, which is the only correction two people need. */}
            {isStaff && !casual && !filesHeld && !bracket && !inSides && !cupRound && !completedBecause && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setImporting((v) => !v)}
                title="Bring in a whole round from a spreadsheet"
              >
                <Icon name="upload-simple" /> {importing ? "Close import" : "Import scores"}
              </button>
            )}
            {/* ORGANIZER ONLY, as `clearRoundScores` is — it deletes results.
                Gated on staff, it was a button an assistant pressed to a
                refusal. */}
            {isAdmin && !casual && !clearing && clears && !completedBecause && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setClearing(true)}
                title="Remove this round's scores without touching the draw"
              >
                <Icon name="eraser" /> Clear scores
              </button>
            )}
      </div>
  );

  const extras = (
    <>
      {/* Before the cards, not buried under them: the questions this answers
          are the ones asked walking to the tee, not after the round. */}
      {voice && (
        <div className="card elev-sm entry-after-card" style={{ marginBottom: 16 }}>
          <VoiceAsk context={{ ...voice, currentRound: roundIdx + 1 }} />
        </div>
      )}

      {clearing && isAdmin && clears && (
        <div className="entry-after-card" style={{ marginBottom: 16 }}>
          <ClearScores
            key={round.stageId}
            stageId={round.stageId}
            roundLabel={round.label}
            players={players.map((p) => ({ id: p.id, name: p.name }))}
            onClose={() => setClearing(false)}
            locked={setupLocked}
            scoresShown={opened[round.stageId] ?? []}
            payments={paymentsRecorded}
            inSides={inSides}
            resultsUnder={round.matches.filter((m) => !!m.kept).map((m) => [m.aId, m.bId])}
          />
        </div>
      )}

      {importing && isStaff && !filesHeld && !bracket && !inSides && (
        <div className="entry-after-card" style={{ marginBottom: 16 }}>
          <ScoreImport
            stageId={round.stageId}
            format={round.format}
            holes={round.stroke.holes}
            field={players.map((p) => ({ id: p.id, name: p.name }))}
            onDone={() => setImporting(false)}
          />
        </div>
      )}
    </>
  );

  /* Where this round was played, and its card if the venue has none.
     Stroke mode only: match play asks the same question per match, one
     screen down, because two members of a league really do play their
     match wherever suits them. Two pickers for one answer is worse than
     none.

     ...UNLESS THERE IS NO VENUE AT ALL, in which case match play needs
     this too. The delegation above is sound while the tournament has a
     course: the per-match picker one screen down answers "did this pair
     play somewhere else", which is a different question and rightly
     asked per match. It is not sound when the answer to "where is this
     tournament" is nowhere — that is one answer for the whole field, and
     the per-match picker cannot give it. It offers only the tournament's
     venues and the club's library, both empty in exactly this state, so
     it hides itself by the same arithmetic and match play was left with
     no route to a course from score entry at all.

     Goes away again the moment a venue resolves, so the "two pickers for
     one answer is worse than none" rule holds wherever it was true. */
  // Below the card on a phone only when the page says course, card and tees are all decided (`venueSettled`);
  // otherwise it warns about scoring and stays above.
  const venueAfterCard = !!round.venueSettled;
  const venueBlock = (mode === "stroke" || !round.venue) && !bracket && (
        <div className={venueAfterCard ? "entry-after-card" : undefined} style={{ minWidth: 0, display: venueAfterCard ? undefined : "contents" }}>
        <RoundVenue
          /* `venue-` prefixed, NOT the bare stage id.
             ScoreEntryClient and StrokePlayEntry are siblings of this in the
             same fragment and are already keyed on the stage id. Two siblings
             sharing a key is undefined, and what React actually did was leave
             the previous instance mounted: switching rounds stacked one more
             copy of this card each time, so a three-round tournament showed
             three identical "no card yet" warnings. */
          key={`venue-${round.stageId}`}
          stageId={round.stroke.stageId}
          courseId={round.courseId}
          venues={venues}
          library={courseLibrary}
          venue={round.venue}
          teeId={round.teeId}
          inheritedTeeName={round.inheritedTeeName}
          teesDoor={round.teesDoor}
          courseOwed={round.courseOwed ?? false}
          // Staff, as `setStageCourse` is (Ajay, 2026-09-27) — an assistant
          // sets the course and tees; only the directory search stays the
          // organizer's, since it spends the shared lookup allowance.
          canEdit={isStaff}
          informed={isStaff}
          canSearchDirectory={isAdmin}
          pickersHere={scoreEntryAsksWhere({ onlyForOpenCourse: playedAtOnlyOpen, openCourse })}
          casual={casual}
        />
        </div>
  );

  /** Is there anything under "More for this round"? */
  const offersMore = (!bracket && !inSides && !cupRound) || (isAdmin && clears && !completedBecause) || !!voice || (venueAfterCard && !!venueBlock);

  return (
    <div className="entry-stack" data-card-first={(cardFirst && !inRoom) || undefined}>
      {/* NOT ON A CASUAL ROUND (2026-10-06). Its one screen — `CasualRoundScreen`
          — heads itself, says what is being played and where, and has no
          round to pick, no field to import and nothing to clear; every
          control in this header is already gated off for it. What was left
          was a second heading over the card. */}
      {/* S5b (WA-28 part 2): THE CARD FIRST ON A PHONE. Layout only. The head is the title and the
          round picker on ONE row, the format/course line sits under it, and the rarely used tools
          (how to enter, Import, Clear) and everything that is not the card are drawn AFTER the card
          below 600px by `.entry-after-card` (CSS `order`, globals.css), so the Player picker and the
          first hole box are on the first screen from the first paint. Once the page runs, the DOM
          follows (`cardFirst`), so Tab and a screen reader meet them in the order shown. Controls and
          presses are unchanged: nothing is hidden, so no spec and no screen reader loses a button. */}
      {!casual && (
      <div className="entry-head" style={{ marginBottom: 12 }}>
        <div className="page-kicker entry-kicker">Manage</div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, minWidth: 0 }}>
          {/* NOT renamed, though it was briefly. The sidebar calls this
              screen "Score entry" on every shape, and a heading that said
              something else would be the one-name rule broken on the page
              that has it open — see `screenName`. */}
          <h1 className="page-title" style={{ minWidth: 0 }}>Score entry</h1>
          {rounds.length > 1 && !sessionNav && (
            <select
              ref={roundPicker}
              className="input"
              style={{ width: "auto", minWidth: 0, flex: "0 1 auto", maxWidth: "70%" }}
              aria-label="Round to enter scores for"
              value={roundIdx}
              onChange={(e) => {
                setRoundIdx(parseInt(e.target.value, 10));
                setAsked(null);
              }}
            >
              {rounds.map((r, i) => (
                <option key={r.stageId} value={i}>{r.label}</option>
              ))}
            </select>
          )}
        </div>
        {!inRoom && (courseName || eventDates) && (
          /* Allowed to wrap (2026-09-26): a long course name once dragged the whole header past the edge of a phone. */
          <div className="text-muted" style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere", marginTop: 6 }}>
            <Icon name="map-pin" style={{ marginRight: 4 }} />
            {/* The round's real format leads. */}
            {[round?.format, courseName, eventDates].filter(Boolean).join(" · ")}
          </div>
        )}
      </div>
      )}

      {isStaff && !casual && round && (
        <ScoresNotTakenNotice
          key={`not-taken-${round.stageId}`}
          stageId={round.stageId}
          about={scoresNotTaken[round.stageId] ?? []}
          onOpen={(playerId) => {
            setMode("stroke");
            setAsked((was) => ({ playerId, stageId: round.stageId, turn: (was?.turn ?? 0) + 1 }));
          }}
          // Drawn below as a card of this round: not on the knockout, nor on a round in sides, nor before the round has a course.
          opens={!bracket && !inSides && !(round.needsCourse && !round.needsCourse.scored) ? players.map((p) => p.id) : []}
        />
      )}

      {/* Above the card where there is room; after it on a phone (`cardFirst`, rendered at the foot). */}
      {!cardFirst && toolsRow}

      {sessionNav}

      {!cardFirst && extras}

      <RoundNeedsCourse needs={round.needsCourse ?? null} isStaff={isStaff} />

      {/* With no course the venue block blocks scoring, so it stays above the card at every width. */}
      {!(cardFirst && venueAfterCard) && venueBlock}

      {bracket ? (
        <div className="card elev-sm" style={{ gap: 10 }}>
          <span className="card-title" style={{ fontSize: 15 }}>{round.label} is the knockout</span>
          <p
            className={isStaff && round.ties ? undefined : "text-muted"}
            // The tie list is read outdoors: full text colour at 15 px (SUNLIGHT_RATIO), not muted 13 px.
            style={isStaff && round.ties ? { fontSize: 15, margin: 0, lineHeight: 1.5, color: "var(--color-text)" } : { fontSize: 13, margin: 0, lineHeight: 1.6, maxWidth: "62ch" }}
          >
            {isStaff && round.ties
              ? "Record each tie below. Winners go through to the next round on their own."
              : isStaff
                ? "Its matches are recorded on the bracket: click the winner of each match, and add the result (3&2, 1 up) if you like. Winners go through to the next round on their own."
                : "Its results go on the bracket as each match is decided."}
          </p>
          {isStaff && round.ties && <KnockoutTies ties={round.ties.ties} waiting={round.ties.waiting} thirdPlace={round.ties.thirdPlace ?? null} />}
          <Link href="/bracket" className={isStaff && round.ties ? "btn btn-ghost" : "btn btn-primary"} style={{ alignSelf: "flex-start", minHeight: 48 }}>
            <Icon name="tree-structure" /> {isStaff && round.ties ? "See the whole draw" : `Open the ${screenName("/bracket")}`}
          </Link>
        </div>
      ) : inSides ? (
        <div className="card elev-sm" style={{ gap: 10 }}>
          <span className="card-title" style={{ fontSize: 15 }}>{round.label} is played in pairs or teams</span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6, maxWidth: "62ch" }}>
            Its scores are kept by side, on a screen of their own.
          </p>
          <Link href={`/entry?round=${encodeURIComponent(round.stageId)}`} className="btn btn-primary" style={{ alignSelf: "flex-start", minHeight: 48 }}>
            Open the scores for {round.label}
          </Link>
        </div>
      ) : mode === "match" ? (
        <DistanceUnitProvider unit={round.card.distanceUnit}>
        <ScoreEntryClient
          key={round.stageId}
          matches={round.matches}
          format={round.format}
          isStaff={isStaff}
          hideHeader
          room={inRoom}
          readOnlyBecause={completedBecause}
          pars={round.card.pars}
          yards={round.card.yards}
          strokeIndex={round.card.strokeIndex}
          firstHole={firstHoleOf(round.card)}
          netMode={round.netMode}
          scoreInput={round.scoreInput}
          courseKnown={courseKnown}
          isAdmin={isAdmin}
          // A casual round's results are never put up for review — the same
          // rule as `reviewsScores`, which is `!isMatch(shape)`, i.e. `casual`.
          reviews={!casual}
          casual={casual}
          meId={meId}
          venues={venues}
          openCourse={openCourse}
          playedAtOnlyOpen={playedAtOnlyOpen}
          courseLibrary={courseLibrary}
        />
        </DistanceUnitProvider>
      ) : round.needsCourse && !round.needsCourse.scored ? null : (
        // No card before the round has a course: every score typed into one would be refused where it is stored.
        <DistanceUnitProvider unit={round.card.distanceUnit}>
        <StrokePlayEntry
          key={round.stageId}
          cardScanAvailable={cardScanAvailable}
          photoFolded={!isStaff}
          isStaff={isStaff}
          // Decorated for THIS round, not the page. See absentByStage.
          players={players.map((p) => ({
            ...p,
            absent: (absentByStage[round.stageId] ?? []).includes(p.id),
          }))}
          pars={round.card.pars}
          yards={round.card.yards}
          strokeIndex={round.card.strokeIndex}
          firstHole={firstHoleOf(round.card)}
          holes={round.stroke.holes}
          stageId={round.stroke.stageId}
          asked={asked?.stageId === round.stageId ? asked : null}
          lastPlayer={lastPlayer}
          cardsByPlayer={round.stroke.cardsByPlayer}
          writeNoByPlayer={round.stroke.writeNoByPlayer}
          roundOver={round.stroke.over === true}
          readOnlyBecause={completedBecause}
          cardStatus={round.stroke.cardStatus}
          teeGroups={round.stroke.teeGroups}
          shotsByPlayer={round.stroke.shotsByPlayer}
          playsOff={round.stroke.playsOff}
          brand={brand}
          scoringBasis={round.scoringBasis}
          format={round.format}
          courseName={round.venue?.name || courseName}
          venueIsHome={venueIsHome}
          casual={casual}
          meId={meId}
          room={inRoom ? { kicker: [round.label, round.format].filter(Boolean).join(" · "), isAdmin } : null}
        />
        </DistanceUnitProvider>
      )}

      {/**
       * The committee's step, staff only. Sits under entry because that is
       * where the cards are, and because approving is the thing you do once
       * the group in front of you has finished.
       *
       * NOT ON A CASUAL ROUND, and the reason is a contradiction rather than
       * clutter. `createMatch` sets a quick round to player confirmation and
       * says why in its own words: "there is no committee to approve a card
       * that both players just agreed on standing on the 18th green". #281
       * made the player's own screens say exactly that — a signed card reads
       * "Certified — that's your card", toned done, and `/play` tells them
       * nobody else has to accept it.
       *
       * This panel was still telling the same person, one screen away, that
       * "only accepted cards are results". Both are shown to whoever set the
       * round up: they are staff of their own personal organization, so
       * `isStaff` is true for a fourball of two.
       *
       * Walked on 2026-09-11. Hidden rather than reworded, because there is
       * no second party here to accept anything — the card is already final
       * where it stands.
       */}
      {mode === "stroke" && isStaff && !casual && !bracket && !inSides && (
        <RoundApproval
          key={`approve-${round.stageId}`}
          stageId={round.stroke.stageId}
          isAdmin={isAdmin}
          // What a hole with no score costs is said under the name (`shortCardCost`): by the round's own scoring and the card's own numbers.
          costs={blankHoleCostOf(round.scoringBasis, round.format)}
          // Closed, or the tournament completed: the points of a blank hole are taken, so the row says so (the value the card above is handed).
          over={round.stroke.over === true}
          firstHole={firstHoleOf(round.card)}
          cards={cardsForReview(Object.fromEntries(Object.entries(round.stroke.cardsByPlayer).map(([id, card]) => [id, figuresOf(card)])), round.stroke.cardStatus, players, round.stroke.holes)}
        />
      )}

      {/* S5b: on a phone the tools come after the card in the DOM as well as on screen, so Tab and a
          screen reader meet them in the order they are shown. */}
      {inRoom ? offersMore && (
        <details className="entry-after-card" style={{ marginTop: 16 }}>
          <summary className="touch-target" style={{ cursor: "pointer", fontSize: 15, fontWeight: 600, marginBottom: 10 }}>More for this round</summary>
          {toolsRow}
          {extras}
          {venueAfterCard && venueBlock}
        </details>
      ) : cardFirst && (
        <>
          {toolsRow}
          {extras}
          {venueAfterCard && venueBlock}
        </>
      )}
    </div>
  );
}
