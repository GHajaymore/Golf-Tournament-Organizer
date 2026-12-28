"use server";
import { revalidatePath } from "next/cache";
import { FORMAT_NAMES } from "@/lib/formats";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { roundAsFormat } from "@/lib/round-allowance";
import { isCupSession, type CupFormatAsk } from "@/lib/domain/cup-lineup";
import { formatFitsRound } from "@/lib/domain/round-choices";
import { filesMatches, redrawWords, SCHEDULES_WORDS, type RoundChangeAsk } from "@/lib/domain/round-change";
import { cleanIsoDate } from "@/lib/domain/round-dates";
import type { RoundChangeSent } from "@/lib/domain/round-draft";
import { roundShapeMismatch } from "@/lib/domain/round-shape";
import { holesPlayed } from "@/lib/domain/handicap";
import { oneId } from "@/lib/domain/one-id";
import { logAudit, roundWordsFor } from "@/lib/services/action-shared";
import { boardChanged } from "@/lib/services/board-refresh";
import { archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { cupFormatOn, logLineupCleared, roundHolesOn } from "@/lib/services/cup-lineup";
import { allowanceOfEvent, longEventRefusal } from "@/lib/services/event-limit";
import { flightDefaultFor, followFlightDefault } from "@/lib/services/flight-default";
import { roundChangedMeanwhile } from "@/lib/services/round-as-read";
import { cardStopsTheChange } from "@/lib/services/round-card-lines";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { roundJudgeFor, roundRefusal } from "@/lib/services/round-change";
import { onlyItsTeesOrNine, recordMovedRound, roundMayMove, type RoundMayMove } from "@/lib/services/round-course-saved";
import { SIDE_WRITE_TRANSACTION } from "@/lib/services/round-handicap";
import { notifyRoundsMoved } from "@/lib/services/round-moved-notify";
import { venueAsked, writeRoundVenue } from "@/lib/services/round-venue";
import { parRoundWindowRefusal } from "@/lib/services/round-window";
import { sessionOnScreen } from "@/lib/services/shown-event";

async function requireStaffEvent(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") throw new Error("Only an organizer or assistant can do that");
  await assertEventWritable(session.eventId);
  return session.eventId;
}

type SaveRoundAnswer = { ok: boolean; error?: string; said?: string; needsConfirm?: boolean; matches?: number } & Partial<CupFormatAsk>;

const UNREAD = "That change could not be read. Try it again.";
const NINES = new Set(["front", "back", "full"]);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

/** The payload, read at the boundary: a `"use server"` export is a public endpoint and its types are gone by the time it runs. */
function read(sent: unknown): RoundChangeSent | null {
  if (typeof sent !== "object" || sent === null) return null;
  const { format, holes, playedOn, course } = sent as Record<string, unknown>;
  if (format !== undefined && (typeof format !== "string" || !FORMAT_NAMES.includes(format))) return null;
  if (holes !== undefined && holes !== 9 && holes !== 18) return null;
  if (playedOn !== undefined && (typeof playedOn !== "string" || (playedOn !== "" && !cleanIsoDate(playedOn)))) return null;
  const out: RoundChangeSent = {
    ...(format !== undefined ? { format } : {}),
    ...(holes !== undefined ? { holes } : {}),
    ...(playedOn !== undefined ? { playedOn } : {}),
  };
  if (course === undefined) return out;
  if (typeof course !== "object" || course === null) return null;
  const { courseId, nine, teeId } = course as Record<string, unknown>;
  // Tees are named with the course they are on, and a part left out is not changed.
  if (courseId === undefined && (nine === undefined || teeId !== undefined)) return null;
  if (courseId !== undefined && courseId !== null && !isId(courseId)) return null;
  if (teeId !== undefined && teeId !== null && !isId(teeId)) return null;
  if (nine !== undefined && (typeof nine !== "string" || !NINES.has(nine))) return null;
  return { ...out, course: { ...(courseId === undefined ? {} : { courseId }), ...(nine === undefined ? {} : { nine }), ...(teeId === undefined ? {} : { teeId }) } };
}

/** Thrown inside the one transaction when a part is refused, so that every part already written goes back with it. "ask-again": the
 * round was closed, or the tournament completed, while it was being pressed, and the rounds rule has the words for it. */
class NotSaved extends Error {
  constructor(readonly answer: SaveRoundAnswer | "ask-again") {
    super("The round was not saved.");
  }
}

/**
 * ONE SAVE FOR A ROUND (RD-08): its format, its holes, where it is played and its day, ALL OR NOTHING.
 *
 * It holds no rule of its own. Each part is asked of the rule its own control asks (the rounds rule, the plan's window, the club's
 * library) before the transaction opens; the round's results, a cup's lineup, its Skins games and the plan's limit are asked under the
 * event's lock, where a score tapped meanwhile is seen, and so is everything that stops its course being moved (`roundMayMove`); and
 * every part is written in that one transaction by the writer its own control uses. A part refused there, or a write that fails, puts back all of them. A cup session whose lineup the new format would clear comes
 * back as a question, with nothing written: `agreed` is the number of matches the yes was for.
 */
export async function saveRound(stageId: string, sent: RoundChangeSent, agreed?: number): Promise<SaveRoundAnswer> {
  stageId = oneId(stageId) ?? "";
  let eventId: string;
  try {
    eventId = await requireStaffEvent();
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { ok: false, error: refused };
    throw e;
  }
  const change = read(sent);
  if (!isId(stageId) || change === null || (agreed !== undefined && typeof agreed !== "number")) return { ok: false, error: UNREAD };
  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: {
      type: true, format: true, holes: true, playedOn: true, scoringBasis: true, handicapAllowance: true, allowanceWeights: true,
      courseId: true, teeId: true, nine: true, event: { select: { organizationId: true } },
    },
  });
  const judge = stage ? await roundJudgeFor(eventId, stageId) : null;
  if (!stage || !judge) return { ok: false, error: "That round isn’t in this tournament." };

  const format = change.format !== undefined && change.format !== stage.format ? change.format : null;
  const holes = change.holes !== undefined && change.holes !== holesPlayed(stage.holes) ? change.holes : null;
  const day = change.playedOn !== undefined && change.playedOn !== (stage.playedOn ?? "") ? change.playedOn : null;

  // ---- every rule, before anything is written
  const no = (ask: RoundChangeAsk): string | null => {
    const verdict = judge.on(ask);
    return verdict.ok ? null : verdict.says;
  };
  if (format !== null && !formatFitsRound(stage.type, format)) {
    return { ok: false, error: roundShapeMismatch(stage.type, format)?.message ?? "That format cannot be played in this kind of round." };
  }
  const { course } = change;
  // Asked of the round as this save leaves it: a gross round made net in the same press needs a stroke index where it is going.
  const round = { ...stage, id: stageId, ...(format === null ? {} : roundAsFormat(stage, format)) };
  const asked = course
    ? await venueAsked(prisma, { eventId, organizationId: stage.event.organizationId }, round, { ...course, courseId: course.courseId === undefined ? stage.courseId : course.courseId })
    : null;
  if (asked && !asked.ok) return asked;
  const venue = asked?.changed ? asked : null;
  const refused =
    (format === null ? null : no({ kind: "format", to: format })) ??
    (holes === null ? null : no({ kind: "holes" })) ??
    (venue === null ? null : no({ kind: "round-tees" })) ??
    (day === null ? null : (no({ kind: "day" }) ?? (await parRoundWindowRefusal(eventId, [day], stageId))));
  if (refused) return { ok: false, error: refused };

  // ---- one transaction: every part, or none
  const flightsBefore = await flightDefaultFor(eventId);
  const session = await getSession();
  const actor = session?.name || "system";
  const pressed = { assistant: session?.role === "assistant", otherChanges: format !== null || holes !== null || day !== null, only: venue && onlyItsTeesOrNine(venue) };
  const going = venue?.to.courseId ? await prisma.course.findFirst({ where: { id: venue.to.courseId, organizationId: stage.event.organizationId }, select: { id: true, name: true } }) : null;
  const allowance = day === null ? null : await allowanceOfEvent(eventId);
  const nineChosen = venue?.nineChosen ? venue.to.nine : null;
  let cleared = 0;
  // What a Skins game on the round plays now (ruling 10). Kept here and said once, after the transaction has been kept.
  let holesSaid = "";
  let busy: { ok: false; error: string } | null;
  try {
    busy = await refusedIfBusy(
      () =>
        prisma.$transaction(async (tx) => {
          await lockEventFirst(tx, eventId);
          if (day !== null) {
            // A weekly sign-up whose rounds are brought inside one week is no longer a long event (`setStagePlayedOn` asks it too).
            const over = await longEventRefusal(tx, allowance, eventId, { rounds: (now) => now.map((r) => (r.id === stageId ? { ...r, playedOn: day } : r)) });
            if (over) throw new NotSaved({ ok: false, error: over });
          }
          // A new format is worked out on the round as it was read above, and a new course was asked for the card that round needs. So a
          // round another desk has changed since is not written over. A new day, or another number of holes, is worked out on neither.
          if (format !== null || venue !== null) {
            const moved = await roundChangedMeanwhile(tx, { eventId, stageId }, stage);
            if (moved) throw new NotSaved({ ok: false, error: moved });
          }
          // Before any part is written: a new format would change what a score on the round is.
          let from: RoundMayMove["from"] = null;
          if (venue !== null) {
            const may = await roundMayMove(tx, eventId, stageId, going, { round, courseId: venue.to.courseId }, pressed);
            if (may === "ask-again" || !may.ok) throw new NotSaved(may);
            from = may.from;
          }
          if (format !== null) {
            const data = roundAsFormat(stage, format);
            // Asked of the course this same save gives the round, where it gives one.
            const at = { courseId: venue === null ? undefined : venue.to.courseId, asksAnOrganizer: pressed.assistant };
            if (isCupSession(stage)) {
              // Not a number is no answer: the question is asked again.
              const done = await cupFormatOn(tx, eventId, stageId, format, data, agreed === undefined ? null : agreed || 0, at);
              if (!done.ok) throw new NotSaved(done);
              cleared = done.cleared;
            } else {
              const to = { format, scoringBasis: data.scoringBasis ?? stage.scoringBasis, courseId: at.courseId };
              const cardless = await cardStopsTheChange(tx, { eventId, stageId, to, asksAnOrganizer: at.asksAnOrganizer });
              if (cardless) throw new NotSaved({ ok: false, error: cardless });
              await tx.stage.updateMany({ where: { id: stageId, eventId }, data });
            }
            await followFlightDefault(eventId, flightsBefore, tx);
          }
          if (holes !== null) {
            const held = await roundHolesOn(tx, eventId, stageId, holes, actor, nineChosen);
            if (held && !held.ok) throw new NotSaved(held);
            holesSaid = held?.said ?? "";
          }
          if (venue !== null) {
            const off = await writeRoundVenue(tx, eventId, stageId, venue);
            if (off) throw new NotSaved(off);
            await recordMovedRound(tx, eventId, stageId, from, actor);
          }
          if (day !== null) await tx.stage.updateMany({ where: { id: stageId, eventId }, data: { playedOn: day } });
          return null;
        }, SIDE_WRITE_TRANSACTION),
      EVENT_BUSY_REFUSAL,
    );
  } catch (e) {
    if (!(e instanceof NotSaved)) throw e;
    if (e.answer !== "ask-again") return e.answer;
    return { ok: false, error: (await roundRefusal(eventId, stageId, { kind: "round-tees" })) ?? EVENT_BUSY_REFUSAL };
  }
  if (busy) return busy;

  // ---- it is saved: Recent changes, the field told of a new day, and what is left to do, said where the press was
  const said: string[] = [];
  await logLineupCleared(eventId, cleared);
  if (format !== null) {
    const verdict = judge.on({ kind: "format", to: format });
    if (verdict.step !== "before-draw") await logAudit(eventId, "round.format", `${await roundWordsFor(eventId, stageId)}: format ${stage.format} → ${format}`);
    if (verdict.ok && verdict.warn === "redraw") said.push(redrawWords(judge.round.label, filesMatches({ type: stage.type, format })));
  }
  if (holesSaid) said.push(holesSaid);
  if (day !== null) {
    const verdict = judge.on({ kind: "day" });
    if (verdict.ok && verdict.warn === "schedules") said.push(SCHEDULES_WORDS);
    said.push(await notifyRoundsMoved(eventId, [{ stageId, before: stage.playedOn ?? "", after: day }]));
  }
  revalidatePath("/", "layout");
  boardChanged(eventId);
  const words = said.filter(Boolean).join(" ");
  return words ? { ok: true, said: words } : { ok: true };
}
