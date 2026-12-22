"use server";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import { prisma } from "@/lib/db";
import { carriedForm } from "@/lib/domain/round-choices";
import { PAIRS_KNOCKOUT_REFUSAL, isPairsKnockout } from "@/lib/domain/round-shape";
import { flightDefaultFor, followFlightDefault } from "@/lib/services/flight-default";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { checkRateLimit } from "@/lib/rate-limit";
import { entitlementForEvent } from "@/lib/services/entitlements";
import { PLAYABLE_FORMAT_NAMES } from "@/lib/formats";
import { STAGE_TYPES } from "@/lib/stage-types";
import { extractReadingJson } from "@/lib/domain/card-reading";
import { parseSetupProposal, setupPrompt, type SetupProposal } from "@/lib/domain/setup-proposal";
import { refuseIfAddingARoundIsLocked } from "@/lib/services/tournament-status";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { ensureRoundCodes } from "@/lib/services/round-codes";
import { askClaude } from "@/lib/services/claude";
import { scoringForNewRound } from "@/lib/domain/round-scoring";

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

/**
 * Turn a description of a tournament into a proposed configuration.
 *
 * THIS ACTION NEVER WRITES ANYTHING. It returns a proposal for the organizer
 * to read, change or throw away; applying it goes through the ordinary
 * round-builder actions, which keep every guard they already have.
 *
 * That matters more here than for a scorecard. A wrong score is noticed on
 * the leaderboard; a wrong SETUP is briefed to a field, played for a day, and
 * discovered afterwards. So the model proposes and a person accepts.
 *
 * Security is the same shape as the card reader: staff only, rate limited
 * because each call costs money, key server-side, and everything that comes
 * back treated as untrusted — a format the model invented is dropped rather
 * than coerced into something plausible.
 */

export interface SetupSuggestResult {
  ok: boolean;
  error?: string;
  proposal?: SetupProposal;
  configured?: boolean;
  /** Refused because the rounds are locked (`refuseIfLocked`): the lock, with its reason and way out. */
  lock?: ScopeLock;
}

/** Long enough to describe a tournament, short enough not to be a payload. */
const MAX_DESCRIPTION = 600;

/**
 * Structural changes stop once the tournament is live, unless the organizer
 * has opened a correction — the rounds' add rule (`refuseIfAddingARoundIsLocked`,
 * refused only once completed), because this writes the rounds a round card would.
 */

async function requireStaff(): Promise<{ eventId: string; who: string }> {
  const session = await sessionOnScreen();
  if (!session?.eventId) throw new Error("Not signed in");
  // `role`, not `viewRole` — see the note on `requireStaff` in card-photo.ts.
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  // The person, not their Account row on this event — see card-photo.ts, where
  // the same helper explains why an empty `accountId` shared one budget.
  await assertEventWritable(session.eventId);
  return { eventId: session.eventId, who: session.userId };
}

export async function suggestSetup(description: string): Promise<SetupSuggestResult> {
  const { eventId, who } = await requireStaff();

  const text = description.trim();
  if (text.length < 8) {
    return { ok: false, error: "Describe the tournament in a sentence or two." };
  }
  if (text.length > MAX_DESCRIPTION) {
    return { ok: false, error: "That's longer than this needs. A sentence or two is plenty." };
  }

  // Shares the card-photo budget deliberately: it is one person's spend on
  // AI, not a separate allowance per feature.
  const limit = await checkRateLimit("card-photo", who);
  if (!limit.allowed) return { ok: false, error: limit.message };

  // Entitlement before capability — see entitlements.ts. Each suggestion is a
  // model call, so this is gated on the plan, not just on the server key.
  const entitled = await entitlementForEvent(eventId, "aiAssist");
  if (!entitled.allowed) return { ok: false, configured: false, error: entitled.reason };

  const answer = await askClaude({
    job: "setupSuggest",
    maxTokens: 700,
    content: setupPrompt(text, PLAYABLE_FORMAT_NAMES, STAGE_TYPES),
  });
  if (!answer.ok) {
    if (answer.reason === "not-configured") {
      return {
        ok: false,
        configured: false,
        error: `${answer.why ?? "Describing a tournament in words isn't switched on."} Build it with the controls instead.`,
      };
    }
    if (answer.reason === "unreachable") {
      return { ok: false, configured: true, error: "Couldn't reach the assistant. Build it with the controls instead." };
    }
    // An empty reply and a refusal read the same to an organizer here: there
    // is no suggestion either way, and the controls are still there.
    if (answer.reason === "empty") {
      return { ok: false, configured: true, error: "Nothing came back. Try describing it again." };
    }
    return { ok: false, configured: true, error: `Couldn't work that out (${answer.status}).` };
  }

  try {
    const reply = answer.text;
    // extractReadingJson finds the first bracketed value in a reply; the
    // object form is what this one returns, so look for braces too.
    const start = reply.indexOf("{");
    const end = reply.lastIndexOf("}");
    let raw: unknown = [];
    if (start !== -1 && end > start) {
      try {
        raw = JSON.parse(reply.slice(start, end + 1));
      } catch {
        raw = extractReadingJson(reply);
      }
    }

    const proposal = parseSetupProposal(raw, PLAYABLE_FORMAT_NAMES, STAGE_TYPES);
    return { ok: true, configured: true, proposal };
  } catch {
    return { ok: false, configured: true, error: "Couldn't reach the assistant. Build it with the controls." };
  }
}

/**
 * Create the rounds an organizer accepted from a proposal.
 *
 * The separation matters: suggestSetup produces words, this writes rounds, and
 * only a person's click connects them. There is no path from the model
 * straight to the database.
 *
 * Everything is validated AGAIN here. The proposal went out to a browser and
 * came back, so it is untrusted input on the way in exactly as the model's
 * reply was — the client could send any format string it liked. Re-running
 * the same parser means one set of rules rather than two that can drift.
 */
export async function applySetupProposal(rounds: unknown): Promise<SetupSuggestResult> {
  const { eventId } = await requireStaff();
  // S7. `addStage` applies the lock and this creates the same rows, so a
  // description typed into a live tournament could append rounds that the
  // ordinary control refuses — the lock exists because adding a round to an
  // event already being played changes what the standings are counting.
  // RETURNED, never thrown (J10, state machine PR 5a). ONE RULE WITH `addStage`
  // (TD ruling on 5a, Q2; PR 5b): adding a round is refused only once the
  // tournament is completed — a live league adds next week's as it goes.
  const locked = await refuseIfAddingARoundIsLocked(eventId);
  if (locked) return locked;

  const checked = parseSetupProposal({ rounds }, PLAYABLE_FORMAT_NAMES, STAGE_TYPES);
  if (checked.rounds.length === 0) {
    return { ok: false, error: "Nothing there the app can run." };
  }
  // A pairs knockout is refused here as at every other door, in the same words (product ruling, 22 Dec 2026): the
  // whole proposal, so nothing is written and nothing is dropped without a word.
  if (checked.rounds.some((r) => isPairsKnockout(r.type, r.format))) return { ok: false, error: PAIRS_KNOCKOUT_REFUSAL };

  // Appended after whatever exists, never replacing it. An organizer who has
  // already built something and then tries a description should not lose it.
  const agg = await prisma.stage.aggregate({ where: { eventId }, _max: { position: true } });
  const from = (agg._max.position ?? -1) + 1;
  const flightsBefore = await flightDefaultFor(eventId);
  // Who keeps each new round's card and who checks it (`scoringForNewRound`: the event's answer).
  const eventScoringRow = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true, scoreKeeping: true } });

  await prisma.stage.createMany({
    data: checked.rounds.map((r, i) => ({
      eventId,
      position: from + i,
      type: r.type,
      holes: r.holes,
      // A Stableford round is net, and a proposal's Stroke Play on a "stableford" basis (the old
      // spelling the parser still accepts, shown to the organizer as a points round) is saved as the
      // Stableford round they accepted, never a net medal: `carriedForm` (QA MUST-FIX, #1665).
      ...carriedForm(r.type, r.format, r.scoringBasis),
      description: r.description,
      ...scoringForNewRound({ scoreKeeping: eventScoringRow?.scoreKeeping ?? null, shape: eventScoringRow?.shape }),
    })),
  });
  await followFlightDefault(eventId, flightsBefore);

  // Rounds made from a description are rounds like any other, and a
  // code-using tournament's rounds need codes. No-op when codes are off.
  await ensureRoundCodes(eventId);

  await refresh();
  return { ok: true, proposal: checked };
}
