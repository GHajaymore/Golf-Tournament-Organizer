"use server";
import { FORMAT_NAMES } from "@/lib/formats";
import { prisma } from "@/lib/db";
import { isCupSession, type CupFormatAsk } from "@/lib/domain/cup-lineup";
import { formatFitsRound } from "@/lib/domain/round-choices";
import { cleanIsoDate } from "@/lib/domain/round-dates";
import type { RoundChangeSent } from "@/lib/domain/round-draft";
import { roundShapeMismatch } from "@/lib/domain/round-shape";
import { holesPlayed } from "@/lib/domain/handicap";
import { archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { roundRefusal } from "@/lib/services/round-change";
import { parRoundWindowRefusal } from "@/lib/services/round-window";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { setStageCourse } from "@/app/actions/courses";
import { setStageFormat, setStageHoles, setStagePlayedOn } from "@/app/actions/tournament";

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
  if ((courseId !== null && !isId(courseId)) || (teeId !== undefined && teeId !== null && !isId(teeId)) || typeof nine !== "string" || !NINES.has(nine)) return null;
  return { ...out, course: { courseId, nine, ...(teeId === undefined ? {} : { teeId }) } };
}

/**
 * ONE SAVE FOR A ROUND (RD-08): its format, its holes, where it is played and its day, all or nothing.
 *
 * It decides nothing itself. Every change it holds is asked of the rounds rule FIRST (`roundRefusal`, and the plan's window for the day),
 * so a refused format leaves the day as it was; only then does it press the same actions the old screen's controls press, each of which
 * asks its own rule again. A cup session whose lineup a new format would clear is asked about before anything is written: the answer
 * comes back with `agreed`, the number of matches that were named.
 */
export async function saveRound(stageId: string, sent: RoundChangeSent, agreed?: number): Promise<SaveRoundAnswer> {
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
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { type: true, format: true, holes: true, playedOn: true } });
  if (!stage) return { ok: false, error: "That round isn’t in this tournament." };

  const format = change.format !== undefined && change.format !== stage.format ? change.format : null;
  const holes = change.holes !== undefined && change.holes !== holesPlayed(stage.holes) ? change.holes : null;
  const day = change.playedOn !== undefined && change.playedOn !== (stage.playedOn ?? "") ? change.playedOn : null;

  // ---- every door, before anything is written
  if (format !== null) {
    if (!formatFitsRound(stage.type, format)) return { ok: false, error: roundShapeMismatch(stage.type, format)?.message ?? "That format cannot be played in this kind of round." };
    const refused = await roundRefusal(eventId, stageId, { kind: "format", to: format });
    if (refused) return { ok: false, error: refused };
  }
  if (holes !== null) {
    const refused = await roundRefusal(eventId, stageId, { kind: "holes" });
    if (refused) return { ok: false, error: refused };
  }
  if (change.course) {
    const refused = await roundRefusal(eventId, stageId, { kind: "round-tees" });
    if (refused) return { ok: false, error: refused };
  }
  if (day !== null) {
    const refused = (await roundRefusal(eventId, stageId, { kind: "day" })) ?? (await parRoundWindowRefusal(eventId, [day], stageId));
    if (refused) return { ok: false, error: refused };
  }

  // ---- the same actions each control pressed
  const { course } = change;
  const setFormat = format === null ? [] : [() => setStageFormat(stageId, format, agreed !== undefined, agreed ?? 0)];
  const setHoles = holes === null ? [] : [() => setStageHoles(stageId, holes)];
  const steps: (() => Promise<SaveRoundAnswer>)[] = [
    // A cup session's lineup is asked about by the format, so that goes first; a match already conceded refuses the holes, so they go first elsewhere.
    ...(isCupSession(stage) ? [...setFormat, ...setHoles] : [...setHoles, ...setFormat]),
    ...(course ? [() => setStageCourse(stageId, course.courseId, course.nine, false, course.teeId)] : []),
    ...(day === null ? [] : [() => setStagePlayedOn(stageId, day)]),
  ];
  const said: string[] = [];
  let kept = 0;
  for (const step of steps) {
    const answer = await step();
    if (!answer.ok) return kept === 0 ? answer : { ok: false, error: `Part of this round was saved. ${answer.error ?? "The rest was not."}` };
    kept += 1;
    if (answer.said) said.push(answer.said);
  }
  return said.length > 0 ? { ok: true, said: said.join(" ") } : { ok: true };
}
