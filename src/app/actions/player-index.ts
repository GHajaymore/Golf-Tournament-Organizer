"use server";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { boardChanged } from "@/lib/services/board-refresh";
import { fieldRefusal } from "@/lib/services/field-change";
import { roundLabel } from "@/lib/domain/round-label";
import { isPlayingRound } from "@/lib/stage-types";
import { indexLabel, indexRefusal } from "@/lib/domain/handicap-label";
import { heldIsSeen, indexChangedMeanwhile, type Saw, type SeenFact } from "@/lib/domain/seen-figure";
import { seenOf } from "@/lib/services/seen-press";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { eighteenHoleFigure, indexKind, storedIndex, type IndexKind } from "@/lib/domain/stored-index";
import { handicapPolicyOf, mayEditHandicapByHand } from "@/lib/domain/handicap-policy";
import { roundHasReturnedCard } from "@/lib/services/round-handicap";
import { orgProfile } from "@/lib/domain/org-profile";
import {
  planIndexChange,
  indexDecimalRefusal,
  memberPushRefusal,
  nineHolePushRefusal,
  indexChangeDone,
  type IndexChangePlan,
  type IndexChangeRound,
} from "@/lib/domain/index-change";
import { oneId } from "@/lib/domain/one-id";

/**
 * ONE DOOR TO A PLAYER'S HANDICAP INDEX, FROM A TOURNAMENT (2026-10-16).
 *
 * Two screens offer it — a round's "Handicaps for this round" and the handicap
 * box on Entries — and both come here, so the rules below cannot
 * differ between them. Before this the field box wrote every edit through to
 * the member record without a word and without a history line; it now writes
 * the tournament's copy, and the member record only when somebody asks.
 *
 * NOT behind the setup lock: a committee cuts a handicap mid-championship,
 * which is after setup locked. A round with a card keeps what it was scored
 * off — the freeze is the lock that matters here, as for a round's own figure.
 * A COMPLETED event is the one refusal (`fieldRefusal(…, "index")`): its field is as
 * it finished, and Reopen is the way back.
 */

async function requireStaffEvent(): Promise<{ eventId: string; admin: boolean; actor: string }> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Organizer access required");
  }
  await assertEventWritable(session.eventId);
  return { eventId: session.eventId, admin: session.role === "admin", actor: session.name || "organizer" };
}

interface Facts {
  name: string;
  from: number;
  /** Which index `from` is: a nine-hole 6.8 is 13.6 over eighteen. */
  fromKind: IndexKind;
  /** The kind and the source as stored: the write is refused where the kind has changed since, and a fetched figure keeps its source. */
  stored: { handicapType: string; handicapSource: string };
  rounds: IndexChangeRound[];
  fieldStarted: boolean;
  member: { id: string; organizationId: string; handicap: number; handicapType: string } | null;
  /** Why the member record may not take the figure, or null when it may. */
  memberRefusal: string | null;
  otherEntries: { name: string; handicap: number; handicapType: string }[];
}

async function factsFor(eventId: string, playerId: string, admin: boolean): Promise<Facts | null> {
  const player = await prisma.player.findFirst({
    where: { id: playerId, eventId },
    select: { id: true, name: true, handicap: true, handicapType: true, handicapSource: true, memberId: true },
  });
  if (!player) return null;
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organizationId: true, organization: { select: { handicapPolicy: true, kind: true, country: true, communityNoun: true } } },
  });
  const stages = await prisma.stage.findMany({
    where: { eventId },
    select: { id: true, type: true, position: true },
    orderBy: { position: "asc" },
  });
  const playing = stages.filter((s) => isPlayingRound(s.type));
  const rows = await prisma.roundHandicap.findMany({
    where: { eventId, playerId },
    select: { stageId: true, override: true, frozen: true },
  });
  const byStage = new Map(rows.map((r) => [r.stageId, r]));
  const rounds: IndexChangeRound[] = [];
  let fieldStarted = false;
  for (const s of playing) {
    const row = byStage.get(s.id);
    const returned = await roundHasReturnedCard(eventId, s.id);
    if (returned) fieldStarted = true;
    rounds.push({
      label: roundLabel(stages, s.id) || s.type,
      played: returned || row?.frozen != null,
      ownFigure: row?.override ?? null,
    });
  }

  // The member record this entry is linked to, IN THIS CLUB — never an id the
  // caller supplies, and never a row of another club's roster, which nothing in
  // the schema stops `Player.memberId` pointing at.
  const member =
    player.memberId && event?.organizationId
      ? await prisma.member.findFirst({
          where: { id: player.memberId, organizationId: event.organizationId },
          select: { id: true, organizationId: true, handicap: true, ghin: true, handicapType: true },
        })
      : null;
  const policy = handicapPolicyOf(event?.organization?.handicapPolicy);
  const org = event?.organization;
  const memberRefusal = memberPushRefusal({
    noun: org ? orgProfile(org.kind, org.country, org.communityNoun).noun : "club",
    guest: !member,
    name: player.name,
    admin,
    association: member ? !mayEditHandicapByHand(policy, { ghin: member.ghin }) : false,
    nineHole: member?.handicapType === "9",
  });
  const others = member
    ? await prisma.player.findMany({
        where: { memberId: member.id, eventId: { not: eventId }, event: { status: { not: "completed" } } },
        select: { handicap: true, handicapType: true, event: { select: { name: true } } },
      })
    : [];
  return {
    name: player.name,
    from: player.handicap,
    fromKind: indexKind(player.handicapType),
    stored: { handicapType: player.handicapType, handicapSource: player.handicapSource },
    rounds,
    fieldStarted,
    member: member ? { id: member.id, organizationId: member.organizationId, handicap: member.handicap, handicapType: member.handicapType } : null,
    memberRefusal,
    otherEntries: others.map((o) => ({ name: o.event.name, handicap: o.handicap, handicapType: o.handicapType })),
  };
}

export interface IndexChangeView {
  ok: boolean;
  error?: string;
  name?: string;
  from?: number;
  fromKind?: IndexKind;
  /** `from` as the eighteen-hole index an index box asks for. */
  fromOverEighteen?: number;
  plan?: IndexChangePlan;
  fieldStarted?: boolean;
  /** What Members holds now, or null for a guest. */
  memberFrom?: number | null;
  memberRefusal?: string | null;
  otherEntries?: { name: string; handicap: number; handicapType: string }[];
}

/** What changing this player's index would move — read when the editor opens. */
export async function indexChangeFacts(playerId: string): Promise<IndexChangeView> {
  playerId = oneId(playerId) ?? "";
  const { eventId, admin } = await requireStaffEvent();
  // Narrowed here, where the id arrives, as well as inside `factsFor` — an action
  // that reads as if it trusts a caller's row id is one somebody later copies.
  const owned = await prisma.player.findFirst({ where: { id: playerId, eventId }, select: { id: true } });
  if (!owned) return { ok: false, error: "That player isn't in this tournament." };
  const f = await factsFor(eventId, playerId, admin);
  if (!f) return { ok: false, error: "That player isn't in this tournament." };
  return {
    ok: true,
    name: f.name,
    from: f.from,
    fromKind: f.fromKind,
    fromOverEighteen: eighteenHoleFigure({ handicap: f.from, handicapType: f.fromKind }),
    plan: planIndexChange(f.rounds),
    fieldStarted: f.fieldStarted,
    memberFrom: f.member?.handicap ?? null,
    memberRefusal: f.memberRefusal,
    otherEntries: f.otherEntries,
  };
}

export interface IndexChangeInput {
  index: number;
  /**
   * WHICH INDEX THE FIGURE IS, as the screen said beside the box. Required, because the figure alone was written over
   * whatever kind the entry held: 14.2 typed for a nine-hole entry played off 28 (H13 5). A caller that posts none is
   * giving a Handicap Index, which is an eighteen-hole figure.
   */
  kind: IndexKind;
  /**
   * WHAT THE SCREEN SHOWED: a record `{ handicap, handicapType }`, or after an answer that never came a list of them, the newest
   * first. The club holding any ONE of them, whole, is what this person saw; anything else is refused. A press that says neither
   * this nor `expectedFrom` is refused: this door never stores a figure over one nobody says they saw.
   */
  saw?: Saw;
  /** The same as one figure, for a screen that says only one — refused if somebody has changed it since. */
  expectedFrom?: number;
  /**
   * And the kind it showed. The round's box opened on 13.6 for a nine-hole 6.8; somebody then set 18h on Entries,
   * because 6.8 was the 18-hole index all along; the figure had not moved, so Save went through and stored 13.6.
   */
  expectedKind?: IndexKind;
  alsoMember: boolean;
  /** Why, for the history. Required for the member record (Rule 7.1: an adjustment is recorded). */
  reason: string;
}

/** The figure and its kind are one decision (R4): a nine-hole 12.4 is 24.8 over eighteen. */
const THE_INDEX: SeenFact = { name: "index", parts: ["handicap", "handicapType"], decides: true };
/** Both parts said, by the list or by the one figure; else nothing. */
function indexSeen(input: IndexChangeInput): ReturnType<typeof seenOf> {
  const seen = seenOf(input) ?? [{ handicap: input?.expectedFrom, handicapType: input?.expectedKind }];
  return seen[0]?.handicap == null || seen[0]?.handicapType == null ? undefined : seen;
}

export async function setPlayerIndex(
  playerId: string,
  input: IndexChangeInput,
): Promise<{ ok: boolean; error?: string; said?: string; plan?: IndexChangePlan; changed?: { handicap: number; handicapType: IndexKind } }> {
  playerId = oneId(playerId) ?? "";
  const { eventId, admin, actor } = await requireStaffEvent();
  // A completed event's field is as it finished (REOPEN); a live one stays open to a committee's change.
  const closed = await fieldRefusal(eventId, "index");
  if (closed) return { ok: false, error: closed };
  const index = Number(input?.index);
  const refused = indexRefusal(index);
  if (refused) return { ok: false, error: refused };
  const kind = indexKind(input?.kind);
  const reason = String(input?.reason ?? "").trim().slice(0, 200);

  const f = await factsFor(eventId, playerId, admin);
  if (!f) return { ok: false, error: "That player isn't in this tournament." };
  const plan = planIndexChange(f.rounds);
  /**
   * THE SAME FIGURE SENT AGAIN IS SAVED, NEVER REFUSED, AND WRITES NOTHING (D19-UNTOUCHED-BOX, rule 4; N1), asked BEFORE what was
   * seen: a press whose answer was lost, though the club stored it, has "seen" its own figure, and went on to write a second history
   * line, or a second committee adjustment on the member's record. It is told what is held, because it was told nothing before.
   */
  // Asked "and on Members" as well, it is Saved only when Members holds it too (review of 23 Dec, item 7): otherwise a press that saw
  // the entry's figure goes on and reaches Members, and one that did not is refused like any other. And never for somebody who may not
  // change Members: the answer says "and on Members", so that press goes on to its refusal, whatever Members holds.
  const membersHoldIt = !input?.alsoMember || (!f.memberRefusal && !!f.member && f.member.handicap === index && f.member.handicapType === kind);
  if (index === f.from && kind === f.fromKind && f.stored.handicapSource !== "none" && membersHoldIt) {
    revalidatePath("/", "layout"); // the answer that was lost would have drawn the row again
    return { ok: true, plan, said: indexChangeDone({ name: f.name, to: index, toKind: kind, plan, alsoMember: !!input?.alsoMember }) };
  }
  const seen = indexSeen(input);
  if (!seen || !heldIsSeen(THE_INDEX, { handicap: f.from, handicapType: f.fromKind }, seen)) {
    const now = indexLabel({ handicap: f.from, handicapType: f.fromKind, handicapSource: f.stored.handicapSource });
    // The row is drawn again with the figure AND the kind held (Golf, "Two more, 23 Dec", 2), and the answer carries both (N6).
    revalidatePath("/", "layout");
    return { ok: false, error: indexChangedMeanwhile(f.name, now), changed: { handicap: f.from, handicapType: f.fromKind } };
  }
  // A NEW figure has one decimal. The one already held is not being typed: 9h to 18h beside a stored 14.25 is a change
  // of kind, and refusing it left the entry on the wrong one.
  const decimals = index === f.from ? null : indexDecimalRefusal(index);
  if (decimals) return { ok: false, error: decimals };
  // And a figure nobody retyped is still the association's, whichever kind it is said to be (as `updateSignup` keeps it).
  const source = index === f.from && f.stored.handicapSource === "ghin" ? "ghin" : "manual";
  const alsoMember = !!input?.alsoMember;
  if (alsoMember) {
    if (f.memberRefusal) return { ok: false, error: f.memberRefusal };
    if (kind === "9") return { ok: false, error: nineHolePushRefusal(f.name) };
    if (!reason) return { ok: false, error: "Say why, for the member's record — for example “Committee adjustment after the club championship”." };
  }
  const memberFrom = f.member?.handicap ?? null;
  const [was, to] = [indexLabel({ handicap: f.from, handicapType: f.fromKind }), indexLabel({ handicap: index, handicapType: kind })];

  /**
   * THE EVENT FIRST, AS EVERY OTHER STAFF PRESS TAKES IT (`lockEventFirst`). The history line waits for the Event row, so this press
   * held the player and wanted the tournament while a draw held the tournament and wanted the player: both were thrown out. A
   * tournament somebody else is changing is said in words, with nothing written.
   */
  const stale = await refusedIfBusy(() => prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<boolean> => {
    await lockEventFirst(tx, eventId);
    const p = await tx.player.updateMany({
      where: { id: playerId, eventId, handicap: f.from, handicapType: f.stored.handicapType },
      data: storedIndex(index, kind, source),
    });
    if (p.count === 0) return true;
    if (alsoMember && f.member) {
      const m = await tx.member.updateMany({
        where: { id: f.member.id, organizationId: f.member.organizationId, handicap: f.member.handicap, handicapType: f.member.handicapType },
        data: storedIndex(index, kind, "manual"),
      });
      if (m.count === 0) throw new Error("STALE_MEMBER");
    }
    const what =
      `${f.name}: index ${was} → ${to} in this tournament` +
      (plan.moves.length ? ` (${plan.moves.join(", ")})` : "") +
      (alsoMember ? `, and on Members (was ${memberFrom})` : "") +
      (reason ? `. Reason: ${reason}` : "");
    await tx.auditLog.create({
      data: { eventId, actor, action: alsoMember ? "Committee adjustment (Rule 7.1)" : "Index changed", detail: what },
    });
    return false;
  }, { maxWait: 5_000, timeout: 15_000 }).catch((e: unknown) => {
    if (e instanceof Error && e.message === "STALE_MEMBER") return "member" as const;
    throw e;
  }), EVENT_BUSY_REFUSAL);
  if (typeof stale === "object") return stale;
  // Moved between the read and the write: nothing written, and the row drawn again so it shows what is held (Golf, "Two more", 2).
  if (stale === true) {
    revalidatePath("/", "layout");
    return { ok: false, error: `${f.name}'s index was changed meanwhile. Look again before saving.` };
  }
  if (stale === "member") {
    revalidatePath("/", "layout");
    return { ok: false, error: `${f.name}'s index on Members was changed meanwhile. Look again before saving.` };
  }

  revalidatePath("/", "layout");
  boardChanged(eventId);
  return { ok: true, plan, said: indexChangeDone({ name: f.name, to: index, toKind: kind, plan, alsoMember }) };
}
