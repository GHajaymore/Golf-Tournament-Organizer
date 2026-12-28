"use server";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { cleanSettings, usesAccessCodes, houseDefaultsOf, houseDefaultColumns, type TournamentSettings } from "@/lib/tournament-settings";
import { keptSentence, lookAgain, savedKeeping, type Saw, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen, sawOf } from "@/lib/services/seen-press";
import { settingAsHeld, SETTING_SUBJECT } from "@/lib/domain/settings-seen";
import { lockoutRefusal, revokesCodes } from "@/lib/domain/access-lockout";
import { oneId } from "@/lib/domain/one-id";
import { generateAccessCode } from "@/lib/codes";
import { ensureRoundCodes, revokeRoundCodes, strandedEntrantCount } from "@/lib/services/round-codes";
import { organizationAccess } from "@/lib/services/org-access";
import { refuseIfCompleted } from "@/lib/services/tournament-status";
import { acrossRoundsRefusal, acrossRoundsRefusalUnderLock } from "@/lib/services/round-change";
import { changeWithinLimit } from "@/lib/services/event-limit";
import { lockEventFirst } from "@/lib/services/round-cards";

/**
 * Tournament settings and the organization defaults new tournaments copy.
 *
 * Changing a tournament's settings is an organizer action; changing the club's
 * house defaults sits one level up and needs organization admin.
 */

export interface SettingsResult {
  ok: boolean;
  error?: string;
  /** A choice made over one another screen changed since it was seen: what the club holds now (D19-UNTOUCHED-BOX). */
  changed?: Record<string, unknown>;
  /** What another screen changed meanwhile and this press, which did not send it, left as it is. */
  said?: string;
}

/**
 * WHO MAY PLAY OTHER TEES DECIDES EVERY COURSE HANDICAP (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026, "Forms still
 * to cover", rule 2): chosen over a policy another screen changed since the person saw it (`saw.teePolicy`), the press is refused
 * once, naming the policy held.
 *
 * Every other setting is a plain choice, written as sent, FOR A SCREEN THAT SAYS NOTHING OF WHAT IT SHOWED (the old card says only the
 * policy; Share and How players get in say nothing). A screen that does say it, Event details in the new look, is answered the same way
 * as the policy: another answer chosen meanwhile is named and stays, and one it did not send is kept, and said.
 */
const SETTING_FACTS: readonly SeenFact[] = (Object.keys(SETTING_SUBJECT) as (keyof TournamentSettings)[]).map((name) => ({
  name,
  parts: [name],
  decides: true,
  clean: (_p, v) => cleanSettings({ [name]: v })[name],
}));
const SEEN_MOVED = "SEEN_MOVED";
const settingMoved = (name: keyof TournamentSettings, now: TournamentSettings) => lookAgain(SETTING_SUBJECT[name], settingAsHeld(name, now));

/**
 * Everything on this screen changed — and so did the public board.
 *
 * `revalidatePath` clears the router cache; it does NOT touch the per-event
 * board entry, which is an `unstable_cache` keyed and tagged separately.
 * Without this, a change here waits out the board's sixty-second backstop
 * before a spectator sees it.
 *
 * The event comes from the SESSION, because every action in this file
 * already operates on the caller's own tournament.
 */
async function refresh() {
  revalidatePath("/", "layout");
  const session = await getSession();
  if (session?.eventId) boardChanged(session.eventId);
}

/** Organizer of the tournament currently open. Assistants don't reshape the
 *  rules of an event — that's the same line Event setup already draws. */
async function requireOrganizer(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin") throw new Error("Organizer access required");
  await assertEventWritable(session.eventId);
  return session.eventId;
}

/**
 * Both halves of the Round Code rule live in `services/round-codes.ts` now.
 *
 * They were private to this file, which is how the rule came to be enforced
 * only here — and this file only ever runs when somebody saves the settings
 * screen. The four places that CREATE a round could not call them, so a round
 * added to a code-using tournament got no code. See that file's header.
 */
export async function saveTournamentSettings(
  /** `saw`: what the screen showed of each setting it speaks for, the newest first after a lost answer. */
  input: Partial<TournamentSettings> & { saw?: Saw },
): Promise<SettingsResult> {
  const eventId = await requireOrganizer();
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) return { ok: false, error: "Tournament not found." };

  // Each setting sent, judged against what it was seen as; one sent as held is no change (rule 4).
  const judge = (now: TournamentSettings) => pressAsSeen(SETTING_FACTS, { ...now }, input);
  const judged = judge(cleanSettings(event));
  if (!judged.ok) {
    // Refused: every screen is drawn again with what the club holds (design section 3); the card keeps the choice.
    await refresh();
    return { ok: false, error: settingMoved(judged.fact as keyof TournamentSettings, cleanSettings(event)), changed: judged.changed };
  }
  const next = cleanSettings({ ...event, ...input });
  /** The settings this press is held to: the tee policy always, and any other the screen said it showed. */
  const showed = sawOf(input) ?? {};
  const heldTo = (k: string) => k === "teePolicy" || Object.prototype.hasOwnProperty.call(showed, k);
  /**
   * ONLY WHAT WAS SENT IS WRITTEN (rule 1): a setting this press did not name stays as the club holds it, whoever set it. And one it is
   * held to only when the judge says to write it (the review of 23 Dec, item 4): sent as held, it writes nothing (rule 4), so it is
   * never written unguarded over one another screen chose between this read and the write.
   */
  const sent = Object.fromEntries(
    Object.entries(next).filter(
      ([k]) =>
        k !== "saw" &&
        (!heldTo(k) || judged.write.includes(k)) &&
        Object.prototype.hasOwnProperty.call(input ?? {}, k) &&
        (input as Record<string, unknown>)[k] !== undefined,
    ),
  ) as Partial<TournamentSettings>;
  // Written only over what was judged.
  const guarded = Object.fromEntries(judged.write.filter(heldTo).map((k) => [k, (event as Record<string, unknown>)[k]])) as Partial<Pick<typeof event, keyof TournamentSettings>>;
  const wasUsingCodes = usesAccessCodes(cleanSettings(event));
  const nowUsingCodes = usesAccessCodes(next);

  /**
   * TURNING ROUND CODES OFF CAN LOCK A FIELD OUT OF ITS OWN ROUND.
   *
   * Entries may be made without an email address on a tournament that signs
   * players in by Round Code — `entryNeedsEmail` decides that, and the society
   * and charity templates ship exactly that setting. Those players are
   * perfectly well identified: `createPlaySession` signs
   * `stageId:playerId:expiry:code` and never reads an address. What they do
   * not have is an `Account`, because `syncPlayerAccount` returns early on a
   * blank address.
   *
   * So this one dropdown does three things at once: `revokeRoundCodes` below
   * blanks every stage's code, `getPlaySession` then refuses a session whose
   * stage has no code — signing out players who are out on the course — and
   * email sign-in cannot let them back in, because they have no address.
   *
   * BEFORE THE UPDATE, not after. Everything below this line is the change
   * itself; refusing afterwards would mean the settings had already been
   * written and the codes already revoked.
   *
   * Counted rather than trusted from the client: this is a `"use server"`
   * export and the count has to come from the rows. Only entrants still IN the
   * field — a withdrawn player has no card to be locked out of.
   */
  const strandedCount = revokesCodes({ wasUsingCodes, nowUsingCodes })
    ? await strandedEntrantCount(eventId)
    : 0;
  const refusal = lockoutRefusal({ wasUsingCodes, nowUsingCodes, strandedCount });
  if (refusal) return { ok: false, error: refusal };

  // Which tees a player plays off is a term of every round: once a card is scored a change of policy is refused,
  // as the tee doors in actions/courses.ts refuse (D6). The same value resent is no change, so the whole form may be resent.
  const teeRefusal = next.teePolicy !== cleanSettings(event).teePolicy ? await acrossRoundsRefusal(eventId, { kind: "field-tees" }) : null;
  if (teeRefusal) return { ok: false, error: teeRefusal };
  const policyMoves = next.teePolicy !== cleanSettings(event).teePolicy;

  // A league whose weekly sign-up is turned off, with no league table, is a tournament like any other from here: the plan's
  // limit is asked at that change, before a setting or a code is written. Any other save is never asked it.
  // A change of tee policy takes the Event lock and asks the rounds rule again behind it (F-R6, 23 Dec 2026), whatever the plan:
  // a first card that landed since the ask above is seen, and refused in the rule's words. Any other save queues behind nobody.
  // Only what was sent is written, and the policy only over the one read above: one another screen chose in between is judged again
  // from a fresh read (`SEEN_MOVED`), and what the transaction had done goes back with it.
  let saved: { ok: true; value: string | null } | { ok: false; error: string };
  try {
    saved = Object.keys(sent).length === 0 ? { ok: true, value: null } : await changeWithinLimit(eventId, { attendanceMode: next.attendanceMode }, async (tx): Promise<string | null> => {
      if (policyMoves) {
        await lockEventFirst(tx, eventId);
        const frozen = await acrossRoundsRefusalUnderLock(tx, eventId, { kind: "field-tees" });
        if (frozen) return frozen;
      }
      const wrote = await tx.event.updateMany({ where: { id: eventId, ...guarded }, data: sent });
      if (wrote.count === 0) throw new Error(SEEN_MOVED);
      return null;
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SEEN_MOVED) throw e;
    const now = await prisma.event.findUnique({ where: { id: eventId } });
    await refresh();
    const again = now ? judge(cleanSettings(now)) : null;
    if (now && again && !again.ok) return { ok: false, error: settingMoved(again.fact as keyof TournamentSettings, cleanSettings(now)), changed: again.changed };
    return { ok: false, error: "The tournament's settings were changed on another screen. Look again before saving." };
  }
  if (!saved.ok) return { ok: false, error: saved.error };
  if (saved.value) return { ok: false, error: saved.value };

  /**
   * A STATE, NOT A TRANSITION.
   *
   * This read `nowUsingCodes && !wasUsingCodes`, which is right about the
   * moment the dropdown changes and wrong about every other moment: a round
   * added later, or a tournament created with codes already on, never sees a
   * transition and so never gets a code. `ensureRoundCodes` only fills blanks,
   * so asking it unconditionally costs one query on the common path and heals
   * a tournament that has fallen behind. See its header for the measurement.
   *
   * Revocation stays a transition, and must: it BLANKS codes, so running it
   * whenever codes are off would re-revoke on every unrelated save — harmless
   * today and exactly the kind of write that stops being harmless once
   * anything else reads those rows.
   */
  if (nowUsingCodes) await ensureRoundCodes(eventId);
  if (!nowUsingCodes && wasUsingCodes) await revokeRoundCodes(eventId);

  await refresh();
  const held = cleanSettings(event);
  const said = savedKeeping(judged.kept.map((name) => keptSentence(SETTING_SUBJECT[name as keyof TournamentSettings], settingAsHeld(name as keyof TournamentSettings, held))));
  return said ? { ok: true, said } : { ok: true };
}

/**
 * Replace one round's code.
 *
 * Wanted when a code leaks beyond the field, or for a league that prefers a
 * fresh code each week — reissuing immediately kills the old one.
 */
export async function regenerateRoundCode(stageId: string): Promise<SettingsResult> {
  stageId = oneId(stageId) ?? "";
  const eventId = await requireOrganizer();
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId } });
  if (!stage) return { ok: false, error: "Round not found." };
  // A completed tournament reissues no round code: its rounds are final, and Reopen is the way out (WA-37).
  const completed = await refuseIfCompleted(eventId, "rounds", "reissue a round code");
  if (completed) return { ok: false, error: completed.error };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateAccessCode();
    if ((await prisma.stage.count({ where: { accessCode: code } })) > 0) continue;
    // Never a string a sign-up code already holds (J39 PR 3B, C1.5).
    if ((await prisma.event.count({ where: { registrationCode: code } })) > 0) continue;
    await prisma.stage.update({ where: { id: stageId }, data: { accessCode: code } });
    await refresh();
    return { ok: true };
  }
  return { ok: false, error: "Couldn't generate a new code. Try again." };
}

/**
 * The club's house defaults for future tournaments.
 *
 * Explicitly does not touch existing tournaments: an organizer part-way
 * through a season must not find the rules changed under them because someone
 * adjusted a club preference.
 */
export async function saveOrganizationDefaults(input: Partial<TournamentSettings>): Promise<SettingsResult> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");

  // House defaults belong to the club, so this is the club's rule — the same
  // one the organization actions use, from one place. The copy that used to
  // live here ended `|| (session.role === "admin" && !membership)`, which
  // handed every guest organizer of a single event the keys to the tenant.
  const access = await organizationAccess(session);
  if (!access) return { ok: false, error: "No organization found." };
  if (!access.canEdit) {
    return { ok: false, error: "Only a Commissioner or Admin can change house defaults." };
  }
  const event = { organizationId: access.organizationId };

  const org = await prisma.organization.findUnique({ where: { id: event.organizationId } });
  if (!org) return { ok: false, error: "No organization found." };

  // Every house default there is, read and written through the one list —
  // this named six by hand, and the form sends eight. See HOUSE_DEFAULT_COLUMNS.
  const next = cleanSettings({ ...houseDefaultsOf(org), ...input });

  await prisma.organization.update({
    where: { id: event.organizationId },
    data: houseDefaultColumns(next),
  });

  await refresh();
  return { ok: true };
}
