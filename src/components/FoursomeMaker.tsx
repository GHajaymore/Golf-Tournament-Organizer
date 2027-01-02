"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { indexLabel } from "@/lib/domain/handicap-label";
import { eighteenHoleFigure, inEighteens } from "@/lib/domain/stored-index";
import FieldInfo from "./FieldInfo";
import { useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { MessagesDock as RoomDock, useMessagesDock as useRoomDock, type DockWork } from "./messages-dock";
import { LAUNCH_WORDS, publishTimesAct } from "@/lib/domain/launch-words";
import { leavesUnsaved, registersDraw, useOfferDraw, useSayUnsaved } from "./next/publish-draw";
import { formGroups } from "@/lib/domain/grouping";
import { dealSeed, seededRandom } from "@/lib/domain/seeded-random";
import type { FormationRule, Player } from "@/lib/domain/types";
import { listNames } from "@/lib/format";
import { drawReadiness } from "@/lib/domain/draw-readiness";
import { useTransition } from "react";
import { moveInTeeSheet, saveTeeSheet, setTeeSheetPublished } from "@/app/actions/tee-sheet";
import { drawTimesFrom, sameSheet, sheetOnScreen, sheetStatusLine, startStyleOf, undrawnOn, unplacedRefusal, type TeeSheetGroup } from "@/lib/domain/tee-sheet";
import { emptyGroupsFor, handEmptiesAsk, placedByHand, type ManualWorld } from "@/lib/domain/tee-sheet-manual";
import { GroupsByHand } from "./teetimes/GroupsByHand";
import { MoveTo } from "./teetimes/MoveTo";
import { applyMoves, emptiedGroups, groupsOfOne, groupStep, GROUPS_NOTE, moveKindsOf, playerMoveOptions, removalLines, shortGroupWarnings, SIDES_NOTE, type MoveMode, type MoveOption, type SheetMove } from "@/lib/domain/tee-sheet-moves";
import { Icon } from "./Icon";
import { useJustChanged } from "./room/useJustChanged";
import { inWords } from "@/lib/press-in-words";
import { ReplacePlayer } from "./ReplacePlayer";
import type { ReplaceCandidate, ReplaceWorld } from "@/lib/domain/tee-sheet-replace";
import { golfTermsFor, type GolfTerm } from "@/lib/domain/golf-terms";
import { useFormatting } from "./CurrencyProvider";
import { usesTwentyFourHourClock } from "@/lib/domain/locale";
import { honourRequests } from "@/lib/domain/pairing-requests";
import { startHoleNumber } from "@/lib/domain/hole-number";
import { bringIntoView } from "@/lib/bring-into-view";
import {
  DRAW_ORDERS,
  groupBySides,
  groupByStandings,
  orderGroups,
  positionLookup,
  sidesByStandings,
  startSlots,
  shotgunOverWarning,
  type DrawOrder,
  type Standing,
  type StartStyle,
} from "@/lib/domain/draw";

/** How the field is carved into groups. "standings" needs a round played. */
type Pairing = FormationRule | "standings" | "hand";

const ALGORITHMS: Array<{ key: Pairing; label: string; icon: string; desc: string; needsStandings?: boolean }> = [
  { key: "random", label: "Random", icon: "ph ph-shuffle", desc: "Completely random groups — shuffle and deal." },
  { key: "handicap", label: "Balanced handicap", icon: "ph ph-chart-bar", desc: "Spread handicaps so each group has a comparable mix." },
  { key: "balanced", label: "Balanced skill", icon: "ph ph-scales", desc: "Combine handicap and ranking so group strengths are even." },
  { key: "seeding", label: "Seeded", icon: "ph ph-list-numbers", desc: "Pair by tournament seed/ranking." },
  {
    key: "standings",
    label: "By position",
    icon: "ph ph-trophy",
    desc: "Group by the leaderboard — you play with the players nearest you on the board. The standard re-pairing from round two on.",
    needsStandings: true,
  },
  { key: "hand", label: "By hand", icon: "ph ph-hand-pointing", desc: "You put each player in a group yourself." },
];

const avg = (nums: number[]) =>
  nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : 0;

/** How the groups are made: today's card, or, in the room, one line that opens it. */
function DrawControls({ room, how, children }: { room: boolean; how: string; children: ReactNode }) {
  if (!room) return <div className="card elev-sm" style={{ marginBottom: 16, gap: 16 }}>{children}</div>;
  return (
    <details className="t-how">
      <summary>
        <b>How players are drawn</b> <span>{how}</span>
      </summary>
      <div>{children}</div>
    </details>
  );
}

/**
 * The tee sheet.
 *
 * Three separate decisions, and keeping them separate is the point: who plays
 * with whom, the order those groups go off, and whether it's one tee, two, or
 * a shotgun. They used to be one control, which meant a second round could be
 * grouped off the leaderboard but not *drawn* off it — the leaders came out
 * wherever the grouping happened to put them.
 */
export function FoursomeMaker({
  players,
  standings = [],
  holes = 18,
  stageId = "",
  savedAt = "",
  published = false,
  noticesOff = "",
  rounds = [],
  activeRoundId = "",
  rosterSize = 0,
  sides = [],
  savedGroups = [],
  savedByHand = [],
  savedStart = "",
  terms = golfTermsFor("us"),
  requests = [],
  firstHole = 1,
  locks = {},
  canMove = false,
  door = null,
  saveDoor = null,
  publishDoor = saveDoor,
  unpublishDoor = saveDoor,
  isRound1 = false,
  eventPublished = true,
  moveMode = "players",
  replace = null,
}: {
  /**
   * "Replace…" beside each player of a group that has not started (B43): what the panel chooses from and
   * the sentence it states. Null where nobody may be swapped (not staff, a round played as matches, a cup session).
   */
  replace?: { candidates: ReplaceCandidate[]; world: ReplaceWorld; inSides: boolean; weekly: boolean; scoringBasis: string } | null;
  /** What may move in this round (`moveModeOf`, the answer the server refuses by): players, whole sides, or only whole groups. */
  moveMode?: MoveMode;
  /** Why nobody can move anyone now (`fieldRefusal(…, "place-in-group")`), or null. The controls are not drawn while it is set. */
  door?: string | null;
  /**
   * Why the sheet cannot be saved as a draft now, or null (`teeSheetDoors`): a completed tournament; or a published sheet whose round
   * has scores, which a draft save would hide. The button is drawn shut and this is said beside it.
   */
  saveDoor?: string | null;
  /** Why it cannot be saved and published now (a completed tournament), or null. */
  publishDoor?: string | null;
  /** Why a published sheet cannot be taken back now (completed, or the round has scores), or null. */
  unpublishDoor?: string | null;
  /**
   * Round 1, and a round a tee sheet is asked of. Until the tournament is published, "Publish to players" in the strip above saves
   * what is on this screen before it publishes (`publish-draw.ts`); the screen offers its own save and nothing more.
   */
  isRound1?: boolean;
  /** The tournament has been published to players. */
  eventPublished?: boolean;
  /** Saved slots that have begun (teed off, or a card in), with why — `slotLocks`. Index to sentence. */
  locks?: Record<number, string>;
  /** Staff, on a saved sheet whose field rule allows a change: the move controls are drawn. */
  canMove?: boolean;
  /** The course's number for the first hole on the round's card — 10 on a back nine. */
  firstHole?: number;
  /**
   * Players who asked to be drawn together, as clusters of ids in this round's
   * field (`requestClusters`). Honoured after the draw where they can be.
   */
  requests?: string[][];
  /** The club's golf words — what a group of four, three and two is called. */
  terms?: Pick<Record<GolfTerm, string>, "group" | "groupOfThree" | "groupOfTwo">;
  /**
   * The SAVED sheet's groups — what the players were given. Shown whenever a
   * sheet exists and the organizer is not re-drawing; see `sheetOnScreen`.
   */
  savedGroups?: TeeSheetGroup[];
  /** Who was put in their group by hand on it. */
  savedByHand?: string[];
  /** How the saved sheet went off — tee, split or shotgun. Empty when there is none. */
  savedStart?: string;
  players: Player[];
  /**
   * The round's SIDES, player ids per side, when it is played in them.
   *
   * Partners play together — in a scramble they share one ball — so a team
   * round's groups are made from whole sides (`groupBySides`) rather than dealt
   * player by player, which split every side across two tee times. Empty for a
   * round with no sides, and the sheet is drawn exactly as before.
   */
  sides?: string[][];
  /** Current leaderboard, best first. Empty before anyone has posted a score. */
  standings?: Standing[];
  holes?: 9 | 18;
  /** The round this sheet belongs to; empty disables saving. */
  stageId?: string;
  /** When a sheet was last saved for this round, ISO. Empty = never. */
  savedAt?: string;
  published?: boolean;
  /** "N players have notices off. Tell them in person." — said beside Publish, "" when everybody can be reached (J39/J40 PR 2). */
  noticesOff?: string;
  /** Every round the field plays, so a sheet can be drawn ahead or reopened. */
  rounds?: Array<{ id: string; label: string }>;
  activeRoundId?: string;
  /**
   * The whole confirmed field, when `players` has been narrowed to a week.
   *
   * Only for the refusal below, which otherwise cannot tell an empty
   * registration list from a league round nobody has signed up for. Zero
   * means not narrowed, and the two zeros are then the same zero.
   */
  rosterSize?: number;
}) {
  const fid = useId();
  /** In the Tee times room the presses are the room's one Dock's; on today's screen they stand here, as they did. */
  const dock = useContext(RoomDock);
  /** The one group whose changes are open, in the room. */
  const [openAt, setOpenAt] = useState<number | null>(null);
  /** Groups moved so far: each move brings another group's presses under the finger, which take nothing for a second. */
  const [slid, setSlid] = useState(0);
  const sliding = useJustChanged(String(slid));
  useEffect(() => {
    if (slid > 0) document.getElementById(`group-${(openAt ?? 0) + 1}`)?.querySelector("select")?.focus({ preventScroll: true });
    // Only when a group has moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slid]);
  /** Which of the foot's two presses is at work, so only that one says so. */
  const [atWork, setAtWork] = useState<"save" | "publish">("save");
  const hasStandings = standings.length > 0;
  const [algo, setAlgo] = useState<Pairing>("random");
  const [order, setOrder] = useState<DrawOrder>("as-formed");
  const [size, setSize] = useState(4);
  // Which deal of this round's draw is on the screen: the first, and one more for every Reshuffle.
  const [deal, setDeal] = useState(1);
  // From the saved sheet, so a re-draw keeps how the field went off.
  const [startType, setStartType] = useState<StartStyle>(startStyleOf(savedStart));
  const [saveState, setSaveState] = useState<{ savedAt: string; published: boolean }>({ savedAt, published });
  // The sheet as last saved, so the status line can ask whether the draw on
  // screen IS it (`sameSheet`) rather than only whether the controls are open.
  const [savedSnapshot, setSavedSnapshot] = useState<readonly TeeSheetGroup[]>(savedGroups);
  // The server's answer wins when it changes: "Publish to players" publishes this sheet from the strip, not from here.
  const [told, setTold] = useState({ savedAt, published });
  // A save was refused, and this is the stamp of the sheet it was made over; null once another press is made.
  const [refusedOver, setRefusedOver] = useState<string | null>(null);
  if (told.savedAt !== savedAt || told.published !== published) {
    setTold({ savedAt, published });
    setSaveState({ savedAt, published });
    // A move, a replacement or another organizer changed the saved sheet: that one is the saved sheet now.
    setSavedSnapshot(savedGroups);
  }
  /**
   * Whether this round has a sheet of record yet.
   *
   * The screen has two jobs and this is what tells them apart. With no sheet
   * the job is drawing one; with a sheet the job is reading it, on the morning,
   * on a phone. Read from the saved state rather than from how many groups the
   * preview happens to hold, so a field of eight behaves the same as a field of
   * eighty.
   */
  const savedDraw = !!saveState.savedAt;
  /**
   * A group has teed off or has a card in (S4). The whole field cannot be drawn again then: `saveTeeSheet` refuses unless every
   * started group comes back exactly as it was, and a fresh draw almost never does. "Re-draw this sheet" is not offered; the groups
   * that have not started are changed one at a time with the move controls below, which already skip the ones that have.
   */
  const groupStarted = Object.keys(locks).length > 0;
  /**
   * Open while there is no sheet, because then the builder IS the screen.
   *
   * Initialised from the saved state and then owned by the organizer: pressing
   * "Re-draw this sheet" keeps the controls up for as long as they are
   * iterating, rather than snapping shut after each change.
   */
  const [showDrawControls, setShowDrawControls] = useState(!savedAt);
  // Another desk saved first. What it stored is shown in place of the draw that was refused, which is dealt again if she re-draws:
  // left on the screen it would carry the new sheet's stamp, and the next press would write it over a sheet nobody had looked at.
  if (refusedOver !== null && refusedOver !== savedAt) {
    setRefusedOver(null);
    setShowDrawControls(!savedAt);
  }
  const [saveError, setSaveError] = useState("");
  // What a change to a sheet players were already sent has said (`teeSheetWarnWords`), beside the button pressed.
  const [saveWarning, setSaveWarning] = useState("");
  const [savePending, startSaveTransition] = useTransition();
  // Publishing shows the draw to every player, so it is a two-step, deliberate
  // act rather than one blue button next to Save. The confirm follows the app's
  // pattern (see ClearScores): a control that changes what it says has to be
  // read, where a dialog gets dismissed on reflex.
  const [confirmPublish, setConfirmPublish] = useState(false);
  // Publishing the SAVED draft as it stands — no re-draw, so nothing resets.
  const [confirmPublishSaved, setConfirmPublishSaved] = useState(false);
  // From the saved sheet, so a re-draw starts at its times — `drawTimesFrom`.
  const savedTimes = drawTimesFrom(savedGroups);
  const [firstTee, setFirstTee] = useState(savedTimes.firstTee ?? "08:00");
  const [interval, setInterval] = useState(savedTimes.interval ?? 10);

  // The DRAFT of moves on the saved sheet: kept here, written once on Save changes.
  const [moves, setMoves] = useState<SheetMove[]>([]);
  const [moveError, setMoveError] = useState("");
  // What a saved set of moves said, including what a published sheet's players were told.
  const [moveSaid, setMoveSaid] = useState("");
  // What a replacement said: the player replaced is off the sheet afterwards, so the screen holds it.
  const [replaceSaid, setReplaceSaid] = useState("");
  const [movePending, startMoveTransition] = useTransition();

  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const positionOf = useMemo(() => positionLookup(standings), [standings]);

  /**
   * The sides that are playing THIS round — trimmed to the players on the
   * sheet, so a league week that narrowed `players` does not draw absentees.
   */
  const playingSides = useMemo(
    () => sides.map((s) => s.filter((id) => byId.has(id))).filter((s) => s.length > 0),
    [sides, byId],
  );
  const bySides = playingSides.length > 0;
  /** Groups made by hand: the room's, on a sheet nobody has been shown, in a round played one by one (Golf, 1 Jan 2027). */
  const handOffered = !!dock && !dock.archived && moveMode === "players" && !bySides && !saveState.published && !saveDoor;
  const byHand = algo === "hand" && handOffered;
  const requestsApply = !bySides && !byHand && algo !== "standings" && requests.length > 0;

  const drawn = useMemo(() => {
    // Made new for every deal, so the page being read again after a save deals the draw that was saved. Only Reshuffle changes it,
    // and the round it is for: Round 2 is not dealt Round 1's groups again (`dealSeed`).
    const rng = seededRandom(dealSeed(stageId, deal));
    let formed;
    if (bySides) {
      // Whole sides, never split. The rule above only decides their ORDER:
      // shuffled for Random, the board's for By position (each pair stands
      // where it finished), as drawn on the Teams screen otherwise (the
      // automatic draw has already balanced the sides by handicap).
      const onASide = new Set(playingSides.flat());
      const sideOrder = algo === "standings" ? sidesByStandings(playingSides, positionOf) : [...playingSides];
      if (algo === "random") {
        // Fisher–Yates on the sheet's own seeded generator, so "Reshuffle"
        // deals a new order and the same seed deals the same one.
        for (let i = sideOrder.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [sideOrder[i], sideOrder[j]] = [sideOrder[j], sideOrder[i]];
        }
      }
      formed = groupBySides(sideOrder, players.filter((p) => !onASide.has(p.id)).map((p) => p.id), size, (i) => `fs-${i}`);
    } else {
      formed =
        algo === "standings"
          ? groupByStandings(players, positionOf, size, (i) => `fs-${i}`)
          : formGroups(inEighteens(players), algo === "hand" ? "random" : algo, { mode: "perFlight", value: size }, (i) => `fs-${i}`, rng);
    }
    const ordered = orderGroups(formed, order, positionOf, rng);
    // PAIRING REQUESTS, after the draw has decided everything else — never on
    // a draw by position, which is competitive, and never over whole sides,
    // which already decide who plays together. See `honourRequests`.
    if (requestsApply) {
      const res = honourRequests(ordered, requests);
      return { groups: res.groups, kept: res.kept, split: res.split };
    }
    return { groups: ordered, kept: [] as string[][], split: [] as string[][] };
  }, [players, algo, order, size, stageId, deal, positionOf, bySides, playingSides, requests, requestsApply]);
  const groups = drawn.groups;

  // The club's clock — "08:10" for a club on the 24-hour clock, "8:10 AM" for
  // one on the 12-hour. The time is stored on the sheet as drawn here.
  const { locale } = useFormatting();
  const hour24 = usesTwentyFourHourClock(locale);
  const slots = useMemo(
    () => startSlots(groups, startType, { firstTee, interval, holes, hour24 }),
    [groups, startType, firstTee, interval, holes, hour24],
  );

  const shotgunWarning = shotgunOverWarning(groups.length, holes, players.length);

  /** The draw being made, in the shape a saved sheet has. */
  const world: ManualWorld = { field: new Set(byId.keys()), units: players.map((p) => ({ ids: [p.id], name: p.name })), opponents: [], size, locks };
  const previewSheet: TeeSheetGroup[] = byHand ? emptyGroupsFor(world, startType, { firstTee, interval, holes, hour24 }).groups : groups.map((g, i) => ({
    name: `Group ${i + 1}`,
    startHole: slots[i].startHole,
    half: slots[i].half,
    time: slots[i].time,
    playerIds: g.playerIds,
  }));
  const shown = sheetOnScreen(savedGroups, previewSheet, showDrawControls);

  /**
   * THE SAVED SHEET WITH THE DRAFT OF MOVES LAID OVER IT — the same function
   * the server replays (`applyMoves`). Times stay with the slots.
   */
  const fieldIds = useMemo(() => new Set(players.map((p) => p.id)), [players]);
  const moving = canMove && !door && !!savedAt && shown.source === "saved" && savedGroups.length > 0;
  // With changes not saved, the groups on the screen are neither "the sheet you saved" nor "the sheet they have".
  const unsavedMoves = moving && moves.length > 0;
  const baseSheet = useMemo(() => ({ savedAt, startType: savedStart || "tee", groups: [...savedGroups], byHand: [...savedByHand] }), [savedAt, savedStart, savedGroups, savedByHand]);
  const draft = useMemo(() => {
    const r = applyMoves(baseSheet, moves, fieldIds, locks);
    return r.ok ? r.sheet : baseSheet;
  }, [baseSheet, moves, fieldIds, locks]);
  const draftGroups: readonly TeeSheetGroup[] = moving ? draft.groups : shown.groups;
  // While the sheet may still change. Not in a round of singles matches: a player whose opponent has withdrawn does not go out.
  const ofOne = publishDoor || moveMode === "groups" ? [] : groupsOfOne({ ...baseSheet, groups: [...draftGroups] }, fieldIds, shown.source === "saved" ? locks : {});
  const addMove = (m: SheetMove) => {
    const r = applyMoves(draft, [m], fieldIds, locks);
    if (!r.ok) {
      setMoveError(r.says);
      return;
    }
    setMoveError("");
    setMoves((all) => [...all, m]);
    setConfirmPublishSaved(false);
    // Her open group goes with its changes, so a second tap never moves the other one back.
    if (dock && m.kind === "group") {
      setOpenAt(m.to);
      setSlid((n) => n + 1);
    }
  };
  const saveMoves = () => {
    setMoveError("");
    setMoveSaid("");
    startMoveTransition(async () => {
      const res = await inWords(() => moveInTeeSheet(stageId, savedAt, moves));
      if (!res.ok) {
        setMoveError(res.error ?? "Couldn’t save the changes.");
        return;
      }
      setMoveSaid(res.said ?? "");
      setMoves([]);
    });
  };
  // A number read out of a select the screen itself filled, read the one way (`readWhole`).
  const slotOf = (v: string) => figureOr(readWhole(v), -1);
  const optionText = (o: MoveOption) =>
    `${o.name} · ${o.time ? `${o.time} · ` : ""}${o.players} ${o.players === 1 ? "player" : "players"}${o.disabled ? ` — ${o.disabled}` : ""}`;

  // Composition summary, e.g. "7 foursomes · 1 twosome".
  const sizes = groups.map((g) => g.playerIds.length);
  const counts = sizes.reduce<Record<number, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});
  // In the club's golf words: "7 foursomes · 1 twosome", or "7 fourballs ·
  // 1 two-ball" for a UK club (`golf-terms.ts`).
  const sizeName: Record<number, string> = { 2: terms.groupOfTwo, 3: terms.groupOfThree, 4: terms.group };
  const summary = Object.entries(counts)
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([s, n]) => `${n} ${sizeName[Number(s)] ?? `${s}-ball`}${n > 1 ? "s" : ""}`)
    .join(" · ");

  /** The draw on the screen, as the sheet it is saved as. */
  const sheetNow = () => ({ savedAt: "", startType, groups: previewSheet, byHand: [] });

  /**
   * WHAT "PUBLISH TO PLAYERS" SAVES FIRST (S4): Round 1's groups on this screen, when they are not the saved ones. A new draw is
   * saved as a draft; changes laid over a saved sheet are saved as those changes. Both are this screen's own saves, with the
   * server's own checks, and neither tells anybody anything.
   */
  const onScreen = {
    isRound1: isRound1 && !!stageId,
    eventPublished,
    sheetPublished: saveState.published,
    drawOnScreen: draftGroups.length > 0,
    sameAsSaved: shown.source === "saved" ? moves.length === 0 : savedDraw && sameSheet(previewSheet, savedSnapshot),
    everybodyDrawn: undrawnOn({ ...baseSheet, groups: [...draftGroups] }, [...fieldIds]).length === 0,
  };
  useSayUnsaved(leavesUnsaved({ ...onScreen, sheetSaved: savedDraw }), stageId);
  // "2 players have no group" goes once fewer than that have none. Any other refusal stays, and so does one that came with the redraw.
  const owed = undrawnOn(baseSheet, [...fieldIds]).length;
  const [owedWas, setOwedWas] = useState(owed);
  if (owed !== owedWas) {
    setOwedWas(owed);
    if (owed < owedWas && saveError === unplacedRefusal(owedWas)) setSaveError("");
  }
  useOfferDraw(
    registersDraw(onScreen),
    {
      stageId,
      replaces: savedDraw,
      save: async () => {
        if (shown.source === "saved") {
          const res = await inWords(() => moveInTeeSheet(stageId, savedAt, moves));
          if (res.ok) setMoves([]);
          return res;
        }
        const sheet = sheetNow();
        setRefusedOver(null);
        const res = await inWords(() => saveTeeSheet(stageId, sheet, false, savedAt, !saveState.published));
        if (!res.ok && !("failed" in res)) setRefusedOver(savedAt);
        if (res.ok) {
          setSavedSnapshot(sheet.groups);
          // The sheet the players are sent is what she reads next, not the controls that made it.
          setShowDrawControls(false);
        }
        return res;
      },
    },
  );

  const persist = (publish: boolean) => {
    setSaveError("");
    setRefusedOver(null);
    startSaveTransition(async () => {
      const sheet = sheetNow();
      const res = await inWords(() => saveTeeSheet(stageId, sheet, publish, savedAt, !publish && !saveState.published), { not: publish ? "Not published" : "Not saved" });
      if (!res.ok) {
        setSaveError(res.error ?? "Couldn't save the sheet.");
        // With no answer there is no newer sheet to show: the draw stays, to be pressed again.
        if (!("failed" in res)) setRefusedOver(savedAt);
        return;
      }
      setSaveWarning(res.warning ?? "");
      setSavedSnapshot(sheet.groups);
      if (dock) setShowDrawControls(false);
      setSaveState({ savedAt: new Date().toISOString(), published: publish });
    });
  };

  /**
   * PUBLISH THE SHEET THAT IS SAVED, AS IT IS.
   *
   * Until 2026-10-17 the only way to publish was "Save & publish" inside the
   * draw controls, which publishes the draw ON SCREEN — and opening them resets
   * the draw to Random, 8:00 and ten minutes. So an organizer who had saved the
   * right sheet the night before had to rebuild it, by hand, to publish it: the
   * eve of the first real tournament nearly went out at 8 AM. This publishes
   * the stored sheet and sends the same tee-time notices (`setTeeSheetPublished`).
   */
  const publishSaved = () => {
    setSaveError("");
    startSaveTransition(async () => {
      const res = await inWords(() => setTeeSheetPublished(stageId, true), { not: "Not published", nothingTyped: true });
      if (!res.ok) {
        setSaveError(res.error ?? "Couldn't publish the sheet.");
        return;
      }
      // Only offered over a saved sheet, so it already has its savedAt.
      setSaveState((s) => ({ ...s, published: true }));
    });
  };

  // Pull a published sheet back without touching the draw — the survivors' cards
  // and times stay saved, players just stop seeing it on their dashboard.
  const unpublish = () => {
    setSaveError("");
    startSaveTransition(async () => {
      const res = await inWords(() => setTeeSheetPublished(stageId, false), { not: "Still published", nothingTyped: true });
      if (!res.ok) {
        setSaveError(res.error ?? "Couldn't unpublish the sheet.");
        return;
      }
      setSaveWarning(res.warning ?? "");
      setSaveState((s) => ({ savedAt: s.savedAt || new Date().toISOString(), published: false }));
    });
  };

  const active = ALGORITHMS.find((a) => a.key === algo) ?? ALGORITHMS[0];
  const activeOrder = DRAW_ORDERS.find((d) => d.key === order) ?? DRAW_ORDERS[2];
  // Which options are greyed out, named from the arrays that grey them, so the
  // sentence explaining it cannot come to list the wrong ones.
  const standingsBlocked = hasStandings ? [] : ALGORITHMS.filter((a) => a.needsStandings).map((a) => a.label);
  const orderBlocked = hasStandings ? [] : DRAW_ORDERS.filter((d) => d.needsStandings).map((d) => d.label);
  // Why the sheet cannot be saved, or null. The same rule the Flights screen
  // uses, because a tee sheet is drawn from the field exactly as flights are.
  // `locked` is false here: this screen has no lock of its own, and claiming
  // one would be a refusal the app cannot back up.
  // `rosterSize` is what separates "nobody has entered" from "nobody is in
  // this week" — see drawReadiness. It is the season's confirmed field, which
  // this screen narrows to the round's attendees before handing it over.
  const saveBlock = drawReadiness({
    fieldSize: players.length,
    locked: false,
    rosterSize,
  });

  /** THE ROOM'S PRESS: what is on the screen and not saved, or saved and not shown to players. Nothing of these, and the event's next press stands there. */
  /** A save of hers from the groups made by hand is out, or waits to be sent again: they stay, and no draw replaces them. */
  const [handWaits, setHandWaits] = useState(false);
  // Made by hand from here, each press saved: most of it was, or somebody has no group. A drawn sheet with everybody in one keeps its own changes.
  const hand = handOffered && moving && (owed > 0 || handWaits || placedByHand(baseSheet, fieldIds) * 2 > players.length);
  /** One board of groups has just taken the other's place: what came under her finger takes nothing for a second. */
  const swapped = useJustChanged(String(hand));
  // The press that comes back where Cancel stood takes nothing for a second: two taps on Cancel save no draw.
  const asking = confirmPublish || confirmPublishSaved;
  const waits = useJustChanged(asking ? "ask" : "", asking) || swapped || savePending || movePending;
  const beside = (says: string, press: () => void) => (
    <button type="button" className="r-second" aria-disabled={waits || undefined} onClick={() => !waits && press()}>
      {says}
    </button>
  );
  const newDraw = shown.source !== "saved" && groups.length > 0 && !(savedDraw && sameSheet(previewSheet, savedSnapshot));
  const toPlayers = isRound1 && !eventPublished && !!dock?.publish;
  const publishing = savePending && atWork === "publish" ? "Publishing…" : null;
  const publishes: DockWork = {
    publishes: toPlayers,
    press: toPlayers
      ? { label: LAUNCH_WORDS.act, problem: saveError || null, onPress: () => dock?.publish?.() }
      : { label: publishTimesAct(dock?.round ?? ""), busy: publishing, off: savePending && !publishing, problem: saveError || null, onPress: () => (newDraw ? setConfirmPublish(true) : setConfirmPublishSaved(true)) },
  };
  const work = (): DockWork => {
    if (unsavedMoves) {
      return {
        state: "Not saved",
        // What the change does is said here, under the groups: over them it would move the next press from under the finger.
        line: {
          says: [
            `${moves.length} ${moves.length === 1 ? "change" : "changes"} not saved yet.`,
            ...removalLines(draft, fieldIds, locks),
            ...shortGroupWarnings(draft, fieldIds, terms),
            saveState.published ? "Only the players whose time changes are told." : "",
          ].filter(Boolean).join(" "),
        },
        press: { label: "Save changes", busy: movePending ? "Saving…" : null, problem: moveError || null, onPress: saveMoves },
        second: beside("Cancel", () => { setMoves([]); setMoveError(""); }),
      };
    }
    if (publishDoor || !stageId) return {};
    if (confirmPublish || confirmPublishSaved) {
      const shut = () => { setConfirmPublish(false); setConfirmPublishSaved(false); };
      return {
        line: { says: [newDraw ? "This shows the draw to every player. Publish the tee sheet?" : "This shows the sheet to every player, as it is. Publish it?", noticesOff].filter(Boolean).join(" ") },
        press: { label: "Publish the tee sheet", onPress: () => { shut(); setAtWork("publish"); if (newDraw) persist(true); else publishSaved(); } },
        second: beside("Cancel", shut),
      };
    }
    if (saveBlock && !savedDraw) return { line: { says: saveBlock.problem }, press: saveBlock.href ? { label: saveBlock.linkLabel ?? "Open Entries", href: saveBlock.href } : undefined };
    if (newDraw) {
      const placed = placedByHand(baseSheet, fieldIds);
      const replaces = placed > 0 ? ` It replaces the ${placed} ${placed === 1 ? "player" : "players"} you placed by hand.` : "";
      // Over a sheet with players in its groups it is asked first, and the press that keeps the sheet writes nothing.
      const empties = handEmptiesAsk(baseSheet, fieldIds);
      if (byHand) return { state: "Not saved", line: { says: empties ?? "You put each player in a group yourself." }, press: { label: "Make empty groups", busy: savePending ? "Saving…" : null, problem: saveError || null, onPress: () => persist(false) }, second: empties ? beside("Keep the sheet", () => setShowDrawControls(false)) : undefined };
      return {
        ...publishes,
        state: "Not saved",
        line: { says: (saveState.published ? "Players still have the sheet you published. This draw is not saved." : "This draw is not saved, and players can’t see it yet.") + replaces },
        second: saveState.published ? beside("Keep the sheet they have", () => setShowDrawControls(false)) : saveDoor ? null : beside(savePending && !publishing ? "Saving…" : "Save sheet", () => { setAtWork("save"); persist(false); }),
      };
    }
    if (!savedDraw || saveState.published) return {};
    if (owed > 0) return { line: { says: `${owed} ${owed === 1 ? "player has" : "players have"} no tee time.` }, press: { label: "Put in a group", href: "#teeTimes" } };
    const empty = emptiedGroups(baseSheet, fieldIds, locks).length;
    return { ...publishes, line: { says: `Players see nothing until you publish.${empty ? ` ${empty} empty ${empty === 1 ? "group" : "groups"} will be removed.` : ""}${hand ? ofOne.map((l) => ` ${l}`).join("") : ""}` } };
  };
  useRoomDock(dock && !hand ? work() : null);
  const counted = byHand ? `${previewSheet.length} ${previewSheet.length === 1 ? "group" : "groups"}, nobody in them yet` : `${groups.length} ${groups.length === 1 ? "group" : "groups"}${summary ? ` · ${summary}` : ""}`;
  // Outline, not filled (console sweep, J51): another draw is a try, not the finish.
  const reshuffle = !byHand && (algo === "random" || order === "random") && (
    <button type="button" className="btn btn-secondary" onClick={() => setDeal((n) => n + 1)}>
      <Icon name="shuffle" /> Reshuffle
    </button>
  );
  const takeBack = saveState.published && (
    <button
      type="button"
      className="btn btn-secondary"
      disabled={savePending || !!unpublishDoor}
      onClick={() => { setConfirmPublish(false); unpublish(); }}
    >
      <Icon name="eye-slash" /> Unpublish
    </button>
  );

  return (
    <>
      {/* Which round's sheet this is — the one thing this screen never said.
          It read the active round and nothing else, so next week's sheet could
          not be drawn ahead, last week's could not be reopened, and the page
          quietly changed subject as the tournament advanced. */}
      {rounds.length > 1 && (
        <div
          style={{
            display: "flex",
            gap: 6,
            overflowX: "auto",
            paddingBottom: 6,
            marginBottom: 14,
            WebkitOverflowScrolling: "touch",
          }}
        >
          {rounds.map((r) => (
            <a
              key={r.id}
              href={`/foursomes?round=${r.id}`}
              className={r.id === activeRoundId ? "btn btn-primary" : "btn btn-ghost"}
              style={{ whiteSpace: "nowrap", flexShrink: 0, fontSize: 13, textDecoration: "none" }}
              aria-current={r.id === activeRoundId ? "true" : undefined}
            >
              {r.label}
            </a>
          ))}
        </div>
      )}

      {/* Shut once this round HAS a sheet, and open while it does not.
          ────────────────────────────────────────────────────────────
          Two different jobs share this screen. Before a sheet exists the job
          is building one, and the controls are the whole point. Once one has
          been saved the job is reading it — on the morning, on a phone, to
          find out who is off when — and the draw controls stand between the
          organizer and the thing they came for.

          The rule is "does a sheet exist", not "are there many groups". A
          field of eight has the same problem as a field of eighty: whatever
          the size, the builder is either the task or in the way of it, and
          which one it is depends on whether the round has been drawn. */}
      {savedDraw && !showDrawControls && !publishDoor && !groupStarted && !(hand && handWaits) && (
        <button
          type="button"
          onClick={() => setShowDrawControls(true)}
          className="card elev-sm"
          aria-expanded={false}
          style={{
            width: "100%",
            marginBottom: 16,
            textAlign: "left",
            display: "flex",
            // `.card` is a column, so without this the icon, the label and the
            // caret stack into three centred rows.
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            minHeight: 44,
            cursor: "pointer",
            color: "var(--color-text)",
            border: "1px dashed var(--color-divider)",
          }}
        >
          <Icon name="shuffle" style={{ fontSize: 16, color: "var(--color-accent-200)", flex: "none" }} />
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 14, fontWeight: 600 }}>Re-draw this sheet</span>
            <span className="text-muted" style={{ display: "block", fontSize: 13, marginTop: 2, lineHeight: 1.45 }}>
              Change who plays together, the order off the tee, group size or start times.
            </span>
          </span>
          <Icon name="caret-down" style={{ fontSize: 13, color: "var(--color-neutral-500)", marginLeft: "auto", flex: "none" }} />
        </button>
      )}

      {savedDraw && groupStarted && !publishDoor && (
        <p className="card elev-sm text-muted" data-redraw-shut style={{ marginBottom: 16, fontSize: 14, lineHeight: 1.45, border: "1px dashed var(--color-divider)" }}>
          A group has started, so this sheet cannot be drawn again. Move a group that has not started with the controls below.
        </p>
      )}

      {showDrawControls && (
      <DrawControls room={!!dock} how={[active.label, `groups of ${size}`, startType === "shotgun" ? `shotgun at ${slots[0]?.time ?? firstTee}` : `from ${slots[0]?.time ?? firstTee}, every ${interval} minutes`].join(" · ")}>
        {/* No way to shut it while the round has no sheet: there would be
            nothing underneath to shut it over. */}
        {savedDraw && (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              type="button"
              onClick={() => setShowDrawControls(false)}
              aria-expanded
              aria-label="Close the draw controls"
              className="btn btn-ghost"
              style={{ minHeight: 44, minWidth: 44 }}
            >
              <Icon name="caret-up" />
            </button>
          </div>
        )}
        {/* Nothing here works off a leaderboard until one exists, and an
            organizer setting up round one should be told that rather than
            wondering why half the options are greyed. */}
        {!hasStandings && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            <Icon name="info" /> No scores posted yet, so the leaderboard options are off. They
            switch on once a round has been played — that&apos;s when re-pairing by position and drawing
            the leaders out last start to mean something.
          </p>
        )}

        <div>
          <div className="text-muted" style={{ fontSize: 13, marginBottom: 6 }}>Who plays together</div>
          {bySides && (
            /* Said, because otherwise the rule buttons below look broken: in a
               team round they cannot break a side up, only order the sides. */
            <p style={{ fontSize: 13, margin: "0 0 8px", lineHeight: 1.5 }}>
              <Icon name="users-three" /> Partners play together, so each group is made from whole sides
              from Teams &amp; pairs — and where sides play a match, both sides of it go out together. The
              choice below only decides the order they go out in.
            </p>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {ALGORITHMS.filter((a) => a.key !== "hand" || handOffered).map((a) => {
              const on = a.key === algo;
              const off = a.needsStandings && !hasStandings;
              return (
                <button
                  key={a.key}
                  type="button"
                  disabled={off}
                  onClick={() => {
                    setAlgo(a.key);
                    // A draw by position goes out LEADERS LAST unless the
                    // organizer has chosen an order of their own (2026-10-09):
                    // walked on a 36-hole championship, "By position" put the
                    // leader in the 8:00 group, first off.
                    if (a.key === "standings" && order === "as-formed") setOrder("leaders-last");
                  }}
                  className="btn"
                  style={{
                    border: `1px solid ${on ? "var(--color-accent)" : "var(--color-divider)"}`,
                    color: on ? "var(--color-accent-200)" : "var(--color-text)",
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  <Icon name={a.icon} /> {a.label}
                </button>
              );
            })}
          </div>
          <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", maxWidth: "72ch", lineHeight: 1.5 }}>
            {active.desc}
          </p>
          {/* Why the greyed ones are greyed, on the page. Both groups here
              explained themselves with a `title` only — which never appears on
              a touch device, is not announced to a screen reader, and is the
              pattern this codebase has already rejected twice. The options are
              named from the array rather than described as "the greyed ones",
              so the sentence cannot drift from what is actually disabled. */}
          {standingsBlocked.length > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", maxWidth: "72ch", lineHeight: 1.5 }}>
              <Icon name="info" /> {listNames(standingsBlocked)}{" "}
              {standingsBlocked.length === 1 ? "needs" : "need"} the leaderboard, so{" "}
              {standingsBlocked.length === 1 ? "it is" : "they are"} available only once a round has
              been played.
            </p>
          )}
        </div>

        <div hidden={byHand}>
          <div className="text-muted" style={{ fontSize: 13, marginBottom: 6 }}>Order off the tee</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {DRAW_ORDERS.map((d) => {
              const on = d.key === order;
              const off = d.needsStandings && !hasStandings;
              return (
                <button
                  key={d.key}
                  type="button"
                  disabled={off}
                  onClick={() => setOrder(d.key)}
                  className="btn"
                  style={{
                    border: `1px solid ${on ? "var(--color-accent)" : "var(--color-divider)"}`,
                    color: on ? "var(--color-accent-200)" : "var(--color-text)",
                    opacity: off ? 0.45 : 1,
                  }}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
          <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", maxWidth: "72ch", lineHeight: 1.5 }}>
            {activeOrder.blurb}
          </p>
          {orderBlocked.length > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", maxWidth: "72ch", lineHeight: 1.5 }}>
              <Icon name="info" /> {listNames(orderBlocked)}{" "}
              {orderBlocked.length === 1 ? "needs" : "need"} the leaderboard, so{" "}
              {orderBlocked.length === 1 ? "it is" : "they are"} available only once a round has been
              played.
            </p>
          )}
        </div>

        <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="field" style={{ width: 180 }}>
            <span className="field-caption" id={`${fid}-size`}>Group size</span>
            <div className="seg" role="group" aria-labelledby={`${fid}-size`} style={{ width: "100%" }}>
              {[2, 3, 4].map((n) => (
                <label className="seg-opt" key={n} style={{ flex: 1, justifyContent: "center" }}>
                  <input type="radio" name="fssize" checked={size === n} onChange={() => setSize(n)} />{n}
                </label>
              ))}
            </div>
          </div>
          <div className="field" style={{ width: 260 }}>
            <span className="field-caption">
              Start{" "}
              <FieldInfo label="how the field goes off">
                <p>
                  <b>One tee</b> sends every group off the 1st, {interval} minutes apart. The last
                  group starts long after the first, so it suits a small field and it is what a club
                  medal normally does.
                </p>
                <p>
                  <b>Split</b> uses two tees at once — the {holes === 9 ? "1st and the 5th" : "1st and the 10th"} —
                  so the field takes half as long to get away. Everyone still plays the same holes in
                  the same order; they just begin at different points of it.
                </p>
                <p>
                  <b>Shotgun</b> puts a group on every hole and starts them together, so the whole
                  field finishes within minutes of each other. It needs roughly as many groups as
                  the course has holes, and there is no interval to set because nobody is waiting.
                </p>
                <p>
                  Only one tee makes &ldquo;leaders out last&rdquo; mean anything: with a shotgun
                  everybody is already out.
                </p>
              </FieldInfo>
            </span>
            <div className="seg" style={{ width: "100%" }}>
              <label className="seg-opt" style={{ flex: 1, justifyContent: "center" }}>
                <input type="radio" name="fsstart" checked={startType === "tee"} onChange={() => setStartType("tee")} /> One tee
              </label>
              <label className="seg-opt" style={{ flex: 1, justifyContent: "center" }}>
                <input type="radio" name="fsstart" checked={startType === "split"} onChange={() => setStartType("split")} /> Split
              </label>
              <label className="seg-opt" style={{ flex: 1, justifyContent: "center" }}>
                <input type="radio" name="fsstart" checked={startType === "shotgun"} onChange={() => setStartType("shotgun")} /> Shotgun
              </label>
            </div>
          </div>
          <div className="field" style={{ width: 120 }}>
            <label htmlFor="tee-sheet-first-tee">First tee</label>
            <input id="tee-sheet-first-tee" className="input" type="time" value={firstTee} onChange={(e) => setFirstTee(e.target.value)} />
          </div>
          {startType !== "shotgun" && (
            <div className="field" style={{ width: 130 }}>
              <label htmlFor="tee-sheet-interval">Interval (min)</label>
              <input
                id="tee-sheet-interval"
                className="input"
                type="number"
                min={1}
                max={30}
                value={interval}
                onChange={(e) => setInterval(Math.max(1, figureOr(readWhole(e.target.value), 10) || 10))}
              />
            </div>
          )}
          <div style={{ flex: 1 }} />
          {/* "1 groups · 1 foursome" — the count was hard-plural, and a
              four-player league week is exactly one group. The summary beside
              it already pluralises itself. */}
          {!dock && <span className="text-muted" style={{ fontSize: 13 }}>{counted}</span>}
          {!dock && reshuffle}
          {dock && takeBack}
          {/* Saving turns the draw on screen into the round's sheet of
              record; publishing is the separate, outward-facing act of telling
              the field. Saving a draft is the safe primary action — publishing
              is deliberate and confirmed, because a work-in-progress draw saved
              by reflex must not land on every player's dashboard. Until saved,
              this screen is a sketch that vanishes on refresh. */}
          {stageId && !dock && (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savePending || groups.length === 0 || !!saveDoor}
                onClick={() => { setConfirmPublish(false); persist(false); }}
              >
                <Icon name="floppy-disk" /> {savePending ? "Saving…" : "Save sheet"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savePending || groups.length === 0 || !!publishDoor}
                onClick={() => setConfirmPublish(true)}
              >
                <Icon name="megaphone" /> Save &amp; publish
              </button>
              {takeBack}
            </>
          )}
        </div>

        {/* B103: a shotgun over what the course usually holds is a WARNING, never a refusal — the draw goes ahead and
            the extra groups are labelled C, D … `shotgunOverWarning` is the one place the words and the count live. */}
        {startType === "shotgun" && shotgunWarning && (
          <p role="status" data-testid="shotgun-over-warning" className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
            <Icon name="warning" /> {shotgunWarning}
          </p>
        )}

        {/* What the draw did with the pairing requests — kept, not kept, or
            deliberately not applied — so nobody has to check the groups by
            eye to find out whether Ann got her game with Bea. */}
        {requests.length > 0 && (
          <p role="status" className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
            <Icon name="users-three" />{" "}
            {!requestsApply
              ? bySides
                ? "Pairing requests don't apply here: partners already play together, side by side."
                : "Pairing requests aren't applied to a draw by position — it's a competitive re-pairing."
              : drawn.split.length === 0
                ? `${drawn.kept.length} pairing ${drawn.kept.length === 1 ? "request" : "requests"} kept together.`
                : `${drawn.kept.length} kept together. Could not fit in one group: ${drawn.split
                    .map((c) => listNames(c.map((id) => byId.get(id)?.name ?? ""), 6))
                    .join("; ")}.`}
          </p>
        )}

        {/* Why "Save sheet" is dead, when it is.
            Both save buttons carried `groups.length === 0` and said nothing, so
            on the ordinary first-day state — a round with no field yet — an
            organizer got two grey buttons and no way to tell whether the app
            was broken, they lacked permission, or something was missing.

            `drawReadiness` rather than a second rule: a tee sheet is drawn from
            the FIELD exactly as the flights are, so this is the same refusal
            GroupingControls already renders, with the same link to the same
            screen. A second copy would eventually disagree about what an empty
            field means. */}
        {stageId && saveDoor && (
          <p role="status" className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
            <Icon name="info" /> {saveDoor}
          </p>
        )}
        {stageId && saveBlock && !dock && (
          <p
            style={{
              fontSize: 13,
              margin: "10px 0 0",
              lineHeight: 1.5,
              display: "flex",
              gap: 8,
              alignItems: "flex-start",
              padding: "9px 11px",
              borderRadius: 9,
              background: "color-mix(in srgb, var(--color-text) 5%, transparent)",
            }}
          >
            <Icon name="info" style={{ fontSize: 14, marginTop: 1, flex: "none" }} />
            <span>
              {saveBlock.problem}
              {/* No link when the remedy is the panel above this screen's
                  heading — pointing somewhere else would be sending an
                  organizer away from the control that fixes it. */}
              {saveBlock.href && (
                <>
                  {" "}
                  <a href={saveBlock.href} style={{ color: "var(--color-accent-200)" }}>
                    {saveBlock.linkLabel}
                  </a>
                </>
              )}
            </span>
          </p>
        )}

        {/* The confirmation lives here, below the toolbar, so the sentence and
            the button that acts on it are read together. */}
        {confirmPublish && !dock && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              fontSize: 13,
              padding: "10px 12px",
              borderRadius: 8,
              background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
              border: "1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)",
            }}
          >
            <span style={{ flex: 1, minWidth: 220 }}>
              <Icon name="megaphone" style={{ marginRight: 6 }} />
              This shows the draw to every player. Publish the tee sheet?
              {noticesOff && (
                <span data-testid="notices-off" className="text-muted" style={{ display: "block", fontSize: 13, marginTop: 4 }}>
                  {noticesOff}
                </span>
              )}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={savePending || groups.length === 0}
              onClick={() => { setConfirmPublish(false); persist(true); }}
            >
              {savePending ? "Publishing…" : "Publish the tee sheet"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={savePending}
              onClick={() => setConfirmPublish(false)}
            >
              Cancel
            </button>
          </div>
        )}
      </DrawControls>
      )}

      {/* Save, publish or take back refused: said under the buttons, read out, and kept on the screen while the page settles. */}
      {saveError && (!dock || saveState.published || (!newDraw && owed > 0)) && (
        <p className="form-error" role="alert" style={{ margin: "0 0 10px" }} ref={bringIntoView}>
          <Icon name="warning-circle" /> {saveError}
        </p>
      )}
      {saveState.savedAt && !saveError && !dock && (
        <p style={{ fontSize: 13, margin: "0 0 10px", color: "var(--color-neutral-500)" }}>
          <Icon name={saveState.published ? "ph ph-megaphone" : "ph ph-floppy-disk"} />{" "}
          {sheetStatusLine({
            published: saveState.published,
            onScreenIsSaved: !unsavedMoves && (shown.source === "saved" || sameSheet(previewSheet, savedSnapshot)),
          })}
          {shown.source === "saved" && !unsavedMoves && !groupStarted && !publishDoor ? " Re-draw it to change it." : ""}
        </p>
      )}
      {saveWarning && !saveError && (
        <p role="status" style={{ fontSize: 13, margin: "0 0 10px" }}>
          <Icon name="megaphone" /> {saveWarning}
        </p>
      )}

      {/* A saved draft is published as it stands — see `publishSaved`. Only
          while the saved sheet is what is on screen, so what is published is
          what the organizer is reading. */}
      {stageId && savedDraw && !saveState.published && shown.source === "saved" && !unsavedMoves && !dock && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", margin: "0 0 14px" }}>
          {!confirmPublishSaved ? (
            <button type="button" className="btn btn-primary" disabled={savePending || !!publishDoor} onClick={() => setConfirmPublishSaved(true)}>
              <Icon name="megaphone" /> Publish this sheet
            </button>
          ) : (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                fontSize: 13,
                padding: "10px 12px",
                borderRadius: 8,
                background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
                border: "1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)",
              }}
            >
              <span style={{ flex: 1, minWidth: 220 }}>
                <Icon name="megaphone" style={{ marginRight: 6 }} />
                This shows the sheet below to every player, as it is. Publish it?
                {noticesOff && (
                  <span data-testid="notices-off" className="text-muted" style={{ display: "block", fontSize: 13, marginTop: 4 }}>
                    {noticesOff}
                  </span>
                )}
              </span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savePending}
                onClick={() => { setConfirmPublishSaved(false); publishSaved(); }}
              >
                {savePending ? "Publishing…" : "Publish the tee sheet"}
              </button>
              <button type="button" className="btn btn-secondary" disabled={savePending} onClick={() => setConfirmPublishSaved(false)}>
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {canMove && door && shown.source === "saved" && (
        <p role="note" className="text-muted" style={{ margin: "0 0 12px", fontSize: 13 }}>{door}</p>
      )}
      {moving && !hand && (
        <div role="region" aria-label="Move players and groups" style={{ display: "flex", flexDirection: "column", gap: 8, margin: "0 0 12px" }}>
          <p className="text-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
            {moveMode === "sides" ? SIDES_NOTE : moveMode === "groups" ? GROUPS_NOTE : "Move a player to another group, or a group earlier or later. The times stay with the slots."} Nothing is saved until you press Save changes.
          </p>
          {moves.length > 0 && !dock && (
            <div className="card elev-sm" style={{ display: "flex", flexDirection: "column", gap: 8, borderLeft: "3px solid var(--color-accent)" }}>
              <span role="status" style={{ fontSize: 14, fontWeight: 600 }}>
                {moves.length} {moves.length === 1 ? "change" : "changes"} not saved yet.
              </span>
              {[...removalLines(draft, fieldIds, locks), ...shortGroupWarnings(draft, fieldIds, terms)].map((w) => (
                <p key={w} className="text-muted" role="note" style={{ margin: 0, fontSize: 13 }}>
                  <Icon name="warning-circle" /> {w}
                </p>
              ))}
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary" style={{ minHeight: 44 }} disabled={movePending} onClick={saveMoves}>
                  <Icon name="floppy-disk" /> {movePending ? "Saving…" : "Save changes"}
                </button>
                <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} disabled={movePending} onClick={() => { setMoves([]); setMoveError(""); }}>
                  Cancel
                </button>
              </div>
              {saveState.published && (
                <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
                  The sheet stays published. Only the players whose time changes are told.
                </p>
              )}
            </div>
          )}
          {moveError && !(dock && unsavedMoves) && (
            <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
              {moveError}
            </p>
          )}
        </div>
      )}

      {moveSaid && (
        <p role="status" className="card elev-sm" style={{ margin: "0 0 12px", fontSize: 14 }}>
          {moveSaid}
        </p>
      )}

      {replaceSaid && (
        <p role="status" className="card elev-sm" style={{ margin: "0 0 12px", fontSize: 14 }}>
          {replaceSaid}
        </p>
      )}
      {/* While she moves players, this is said at the foot: over the groups it would move the next press. */}
      {!hand && !(dock && unsavedMoves) && ofOne.map((line, i) => (
        <p key={i} role="note" className="text-muted" style={{ margin: "0 0 10px", fontSize: 13 }}>
          <Icon name="warning-circle" /> {line}
        </p>
      ))}
      {dock && newDraw && (
        <div className="t-count">
          <span>{counted}</span>
          {reshuffle}
        </div>
      )}
      {hand ? (
        <GroupsByHand stageId={stageId} stored={baseSheet} players={players} requests={requests} holes={holes} locks={locks} firstHole={firstHole} publishes={toPlayers ? LAUNCH_WORDS.act : publishTimesAct(dock?.round ?? "")} done={work} told={setSaveError} waits={setHandWaits} />
      ) : (
      <div className={dock ? "t-groups" : undefined} style={dock ? undefined : { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 12 }}>
        {draftGroups.map((g, i) => {
          // A player who has left the field since the sheet was saved has no
          // row to show; the drift banner above says who and what to do.
          const gp = g.playerIds.map((id) => byId.get(id)!).filter(Boolean);
          // In the room a group's changes stand behind its own press, one group at a time.
          const opened = moving && (!dock || openAt === i);
          return (
            <div key={`${shown.source}-${i}`} id={`group-${i + 1}`} className={dock ? "t-group" : "card elev-sm"} style={{ gap: 6, minWidth: 0, scrollMarginTop: 80 }}>
              <div className={dock ? "t-head" : undefined} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{g.name || `Group ${i + 1}`}</span>
                {gp.length > 0 && <span className="text-muted" style={{ fontSize: 13 }}>avg {avg(gp.map((p) => eighteenHoleFigure(p)))}</span>}
                {dock && moving && !locks[i] && (
                  <button type="button" className="t-change" aria-expanded={opened} aria-label={`Change ${g.name || `Group ${i + 1}`}`} onClick={() => setOpenAt(opened ? null : i)}>
                    {opened ? "Done" : "Change"}
                  </button>
                )}
              </div>
              {dock ? (
                <div className="t-at">
                  <b>{g.time}</b> {`Hole ${startHoleNumber(g.startHole, firstHole)}${g.half ?? ""}`}
                </div>
              ) : (
              <div className="tag tag-accent" style={{ alignSelf: "flex-start", fontSize: 13 }}>
                <Icon name="clock" style={{ marginRight: 4 }} />
                {`Hole ${startHoleNumber(g.startHole, firstHole)}${g.half ?? ""} · ${g.time}`}
              </div>
              )}
              {opened && (
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                  {(() => {
                    const earlier = groupStep(draft, locks, i, -1);
                    const later = groupStep(draft, locks, i, 1);
                    const label = g.name || `Group ${i + 1}`;
                    return (
                      <>
                        <button type="button" className="btn btn-secondary" style={{ minWidth: 44, minHeight: 44 }} aria-label={`Move ${label} earlier`} disabled={movePending || earlier === null} aria-disabled={(dock && (sliding || swapped)) || undefined} onClick={() => earlier !== null && !(dock && (sliding || swapped)) && addMove({ kind: "group", from: i, to: earlier })}>
                          <Icon name="arrow-up" />
                        </button>
                        <button type="button" className="btn btn-secondary" style={{ minWidth: 44, minHeight: 44 }} aria-label={`Move ${label} later`} disabled={movePending || later === null} aria-disabled={(dock && (sliding || swapped)) || undefined} onClick={() => later !== null && !(dock && (sliding || swapped)) && addMove({ kind: "group", from: i, to: later })}>
                          <Icon name="arrow-down" />
                        </button>
                        <select
                          aria-label={`Move ${label} to position`}
                          className="input"
                          style={{ flex: "1 1 120px", minWidth: 0, minHeight: 44 }}
                          value=""
                          disabled={movePending || !!locks[i]}
                          onChange={(e) => e.target.value !== "" && addMove({ kind: "group", from: i, to: slotOf(e.target.value) })}
                        >
                          <option value="">Move to position…</option>
                          {draft.groups.map((_, k) =>
                            k === i ? null : (
                              <option key={k} value={String(k)} disabled={!!locks[k]}>
                                {k + 1}{locks[k] ? ` — ${locks[k]}` : ""}
                              </option>
                            ),
                          )}
                        </select>
                      </>
                    );
                  })()}
                </div>
              )}
              {moving && emptiedGroups(draft, fieldIds, locks).includes(i) && (
                <p role="note" className="text-muted" style={{ margin: 0, fontSize: 13 }}>
                  No players left. It is removed when you save changes; move a later group up into it to take its time.
                </p>
              )}
              {moving && locks[i] && (
                <p role="note" className="text-muted" style={{ margin: 0, fontSize: 13 }}>
                  <Icon name="lock-simple" /> {locks[i]} It cannot be changed here.
                </p>
              )}
              {gp.map((p) => {
                const pos = positionOf(p.id);
                const ranked = hasStandings && pos !== Number.MAX_SAFE_INTEGER;
                return (
                  <div key={p.id} style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: dock ? 15 : 13, padding: "3px 0", borderBottom: dock ? undefined : "1px solid var(--color-divider)" }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {ranked && (
                        <span className="text-muted" style={{ fontVariantNumeric: "tabular-nums", marginRight: 6 }}>
                          {pos}
                        </span>
                      )}
                      {p.name}
                    </span>
                    <span className="text-muted" style={{ fontVariantNumeric: "tabular-nums" }}>{indexLabel(p)}</span>
                  </div>
                  {opened && moveKindsOf(moveMode).player && !locks[i] && (dock ? (
                    <MoveTo player={p} sheet={draft} field={fieldIds} locks={locks} nameOf={(id) => byId.get(id)?.name ?? ""} shut={movePending} onMove={addMove} />
                  ) : (
                    <select
                      aria-label={`Move ${p.name} to`}
                      className="input"
                      style={{ minWidth: 0, minHeight: 44, margin: "4px 0" }}
                      value=""
                      disabled={movePending}
                      onChange={(e) => e.target.value !== "" && addMove({ kind: "player", playerId: p.id, toGroup: slotOf(e.target.value) })}
                    >
                      <option value="">{`Move ${p.name} to…`}</option>
                      {playerMoveOptions(draft, p.id, fieldIds, locks).map((o) => (
                        <option key={o.index} value={String(o.index)} disabled={!!o.disabled}>
                          {optionText(o)}
                        </option>
                      ))}
                    </select>
                  ))}
                  {opened && replace && !locks[i] && (
                    // Not while a draft of moves is open: the slot numbers it shows are not yet the saved sheet's.
                    moves.length === 0 ? (
                      <ReplacePlayer
                        stageId={stageId}
                        savedAt={savedAt}
                        player={{ id: p.id, name: p.name }}
                        group={{ name: g.name || `Group ${i + 1}`, time: g.time }}
                        candidates={replace.candidates}
                        world={replace.world}
                        inSides={replace.inSides}
                        weekly={replace.weekly}
                        scoringBasis={replace.scoringBasis}
                        disabled={movePending}
                        door={door}
                        onSaid={setReplaceSaid}
                      />
                    ) : null
                  )}
                  </div>
                );
              })}
              {opened && moveKindsOf(moveMode).side && !locks[i] &&
                playingSides
                  .filter((side) => side.every((id) => g.playerIds.includes(id)))
                  .map((side) => {
                    const names = side.map((id) => byId.get(id)?.name ?? "").filter(Boolean);
                    const label = names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}` : names[0] ?? "";
                    return (
                      <select
                        key={side.join("|")}
                        aria-label={`Move ${label} to`}
                        className="input"
                        style={{ minWidth: 0, minHeight: 44, margin: "4px 0" }}
                        value=""
                        disabled={movePending}
                        onChange={(e) => e.target.value !== "" && addMove({ kind: "side", playerIds: side, toGroup: slotOf(e.target.value) })}
                      >
                        <option value="">{`Move ${label} to…`}</option>
                        {draft.groups.map((dg, k) => {
                          if (k === i) return null;
                          const here = dg.playerIds.filter((id) => fieldIds.has(id)).length;
                          const name = dg.name || `Group ${k + 1}`;
                          const why = locks[k] ? locks[k] : here + side.length > 4 ? `${name} has no room for ${side.length}.` : "";
                          return (
                            <option key={k} value={String(k)} disabled={!!why}>
                              {optionText({ index: k, name, time: dg.time, players: here, ...(why ? { disabled: why } : {}) })}
                            </option>
                          );
                        })}
                      </select>
                    );
                  })}
            </div>
          );
        })}
      </div>
      )}
    </>
  );
}
