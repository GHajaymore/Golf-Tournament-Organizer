"use server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { checkRateLimit } from "@/lib/rate-limit";
import { entitlementForEvent } from "@/lib/services/entitlements";
import { holesPlayed } from "@/lib/domain/handicap";
import { askClaude } from "@/lib/services/claude";
import {
  parseCardReading,
  extractReadingJson,
  cardReadingPrompt,
  type CardReading,
} from "@/lib/domain/card-reading";
import {
  groupCardPrompt,
  parseGroupCardReading,
  type GroupCardReading,
} from "@/lib/domain/group-card-reading";
import {
  courseCardPrompt,
  parseCourseCardReading,
  type CourseCardReading,
} from "@/lib/domain/course-card-photo";
import {
  readDataUrl,
  MAX_DATA_URL_BYTES,
} from "@/lib/domain/image-upload";
import { oneId } from "@/lib/domain/one-id";

/**
 * Read a photographed scorecard into proposed scores.
 *
 * THIS ACTION NEVER SAVES ANYTHING. It returns numbers for a human to look
 * at, correct and submit through the ordinary score-entry path, which keeps
 * every existing guard — approval, attestation, the lock — in force. A model
 * that misreads a 6 as a 5 must be caught by the person holding the card, and
 * a save here would remove the only opportunity to catch it.
 *
 * Security, in the order it is applied:
 *  - organizer or assistant only, on their own tournament
 *  - the round and the player are proven to belong to that tournament
 *  - the upload is size-capped and its type checked before anything is sent
 *  - the call is rate limited, because each one costs money
 *  - the API key is read on the server and never reaches the browser
 *  - whatever comes back is parsed as untrusted input (see card-reading.ts)
 */

export interface CardPhotoResult {
  ok: boolean;
  error?: string;
  /** Present only on success. Proposed scores — nothing is stored. */
  reading?: CardReading;
  /** False when no API key is set, so the UI can say so honestly. */
  configured?: boolean;
}

/**
 * The largest image accepted, as a base64 data URL.
 *
 * Phone cameras produce 3-6MB, and base64 adds a third. Eight covers a modern
 * photo without letting a request body become a way to exhaust the server.
 */

/** Formats a phone actually produces, and that the API accepts. */

/**
 * Organizer or assistant, on the active tournament.
 *
 * `role`, NOT `viewRole` — standardised on 2026-09-23. Four actions asked the
 * preview role and fifteen asked the real one, so an organizer previewing as a
 * player was refused by four and allowed by fifteen, with nothing on screen
 * explaining the difference. `messaging.ts` states the rule this follows:
 * "Preview is a display setting; who you are in a conversation is not."
 *
 * Neither reading was a hole — the person is an admin either way and switches
 * the toggle back in one click — which is why this was a recorded
 * inconsistency rather than a bug, and why the fix is the one that removes a
 * surprise rather than the one that adds a restriction.
 */
async function requireStaff(): Promise<{ eventId: string; who: string }> {
  const session = await sessionOnScreen();
  if (!session?.eventId) throw new Error("Not signed in");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  // Identified by the PERSON, not by their Account row on this event.
  //
  // `accountId` is a grant, not an identity, and it is empty for anyone whose
  // organizer rights come from OrganizationMember rather than an Account —
  // which is the path `accessibleEvents` exists to support. Keying on it sent
  // every such admin, at every club, into one bucket named after the hash of
  // the empty string: forty readings an hour shared by all of them, and a
  // first scan refused because a stranger elsewhere had spent it.
  //
  // The User id is set for every session, survives a change of address, and is
  // one budget per person rather than one per person per event — which is what
  // a spend limit should be, given the bill is the club's either way.
  await assertEventWritable(session.eventId);
  return { eventId: session.eventId, who: session.userId };
}


export async function readScorecardPhoto(
  stageId: string,
  playerId: string,
  dataUrl: string,
): Promise<CardPhotoResult> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const { eventId, who } = await requireStaff();

  // The round and the player must both be this tournament's. Narrowed in the
  // queries themselves so a foreign id can only fail to match.
  const [stage, player] = await Promise.all([
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { holes: true } }),
    prisma.player.findFirst({ where: { id: playerId, eventId }, select: { name: true } }),
  ]);
  if (!stage) return { ok: false, error: "Round not found." };
  if (!player) return { ok: false, error: "Player not found." };

  // Checked before the rate limit, so a malformed upload does not spend
  // somebody's budget, and before the API call, so it never leaves the server.
  if (dataUrl.length > MAX_DATA_URL_BYTES) {
    return { ok: false, error: "That image is too large. Try a smaller photo." };
  }
  const image = readDataUrl(dataUrl);
  if (!image) {
    return { ok: false, error: "That doesn't look like a photo. Use a JPEG, PNG or WebP." };
  }

  // Per person: a shared budget would let one busy organizer lock out a club.
  const limit = await checkRateLimit("card-photo", who);
  if (!limit.allowed) return { ok: false, error: limit.message };

  // The plan gate comes before the key check: whether the club is entitled to
  // this is a different answer from whether the server can do it, and the
  // organizer needs the one that tells them what to do next. Checked here
  // rather than in the UI because this action spends money per call.
  const entitled = await entitlementForEvent(eventId, "cardScan");
  if (!entitled.allowed) return { ok: false, configured: false, error: entitled.reason };

  const holes = holesPlayed(stage.holes);

  const answer = await askClaude({
    // Haiku rather than Sonnet, and this is the one action where that is
    // clearly right. Reading a grid of two-digit numbers off a photograph is
    // narrow extraction, not judgement — and it is the highest-volume model
    // call in the product, one per card rather than one per round, so it
    // dominates the AI bill at any real scale. Haiku is a third of Sonnet's
    // price per token on both sides.
    //
    // The accuracy trade is bounded by the design above: this action NEVER
    // SAVES ANYTHING. Every number comes back for the person holding the card
    // to check and correct before it goes through the ordinary entry path. A
    // misread here costs a correction, not a wrong result — which is exactly
    // the shape of task where the cheaper model belongs.
    job: "cardReading",
    maxTokens: 400,
    content: [
      { type: "image", source: { type: "base64", media_type: image.media, data: image.base64 } },
      { type: "text", text: cardReadingPrompt(holes, player.name) },
    ],
  });
  if (!answer.ok) {
    if (answer.reason === "not-configured") {
      return {
        ok: false,
        configured: false,
        error: `${answer.why ?? "Reading cards from a photo is not switched on."} Enter the scores by hand.`,
      };
    }
    if (answer.reason === "unreachable") {
      return { ok: false, configured: true, error: "Could not reach the reader. Enter the scores by hand." };
    }
    if (answer.reason === "empty") {
      return { ok: false, configured: true, error: "Nothing came back from the card. Enter the scores by hand." };
    }
    // The status, never the body: an upstream error message can carry details
    // of the request, and this one contained a photograph. `askClaude` holds
    // that for every caller now; this line only chooses the words.
    return { ok: false, configured: true, error: `Could not read the card (${answer.status}).` };
  }

  // Untrusted from here: shape, length and every value are checked.
  return { ok: true, configured: true, reading: parseCardReading(extractReadingJson(answer.text), holes) };
}

export interface GroupPhotoResult {
  ok: boolean;
  error?: string;
  /** Present only on success. Proposed cards — nothing is stored. */
  reading?: GroupCardReading;
  configured?: boolean;
}

/**
 * Read EVERY player on a photographed card, in one call.
 *
 * The same guards as `readScorecardPhoto`, in the same order, and the same
 * promise: **this action never saves anything.** It proposes a card per player
 * for a human to check, and the scores then go through the ordinary entry path
 * — which lands them at `entered`, where the players certify and the committee
 * approves, exactly as a hand-typed card does.
 *
 * One call rather than four. A fourball used to photograph the same piece of
 * paper once per player, which is four uploads and four times the cost for one
 * card. It is also more accurate: the model sees every row at once, so the
 * names discriminate each other rather than being matched in isolation.
 *
 * The players are supplied from the round's own field, so the model is
 * verifying names it has been given rather than identifying strangers — and
 * `parseGroupCardReading` still refuses to attach a row whose name it cannot
 * place. See the note there on why identity is the strict half.
 */
export async function readGroupCardPhoto(
  stageId: string,
  playerIds: string[],
  dataUrl: string,
): Promise<GroupPhotoResult> {
  stageId = oneId(stageId) ?? "";
  const { eventId, who } = await requireStaff();

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { holes: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };

  // Every id narrowed to this tournament in the query itself, so a foreign one
  // can only fail to match. The GROUP is what the model is told to look for,
  // so an id from elsewhere would put a stranger's name in the prompt.
  const group = await prisma.player.findMany({
    // Deduped and capped inline rather than through a named intermediate,
    // because a variable is how an id stops visibly being narrowed by the
    // eventId beside it — which is the one thing this query is for.
    where: {
      id: {
        in: [...new Set(playerIds.filter((id) => typeof id === "string" && id.trim()))].slice(0, 8),
      },
      eventId,
    },
    select: { id: true, name: true },
  });
  if (group.length === 0) return { ok: false, error: "Nobody on that card is in this tournament." };

  if (dataUrl.length > MAX_DATA_URL_BYTES) {
    return { ok: false, error: "That image is too large. Try a smaller photo." };
  }
  const image = readDataUrl(dataUrl);
  if (!image) {
    return { ok: false, error: "That doesn't look like a photo. Use a JPEG, PNG or WebP." };
  }

  // One card is one call, so it costs one unit of the same budget however many
  // players are on it — which is the point.
  const limit = await checkRateLimit("card-photo", who);
  if (!limit.allowed) return { ok: false, error: limit.message };

  const entitled = await entitlementForEvent(eventId, "cardScan");
  if (!entitled.allowed) return { ok: false, configured: false, error: entitled.reason };

  const holes = holesPlayed(stage.holes);
  const roster = group.map((p) => ({ playerId: p.id, name: p.name }));

  const answer = await askClaude({
    // Haiku, for the reasons on readScorecardPhoto — narrow extraction rather
    // than judgement, and nothing here is saved without a person checking it.
    // The token budget rises with the number of rows.
    job: "cardReading",
    maxTokens: 250 * Math.max(1, roster.length),
    content: [
      { type: "image", source: { type: "base64", media_type: image.media, data: image.base64 } },
      { type: "text", text: groupCardPrompt(holes, roster.map((p) => p.name)) },
    ],
  });
  if (!answer.ok) {
    if (answer.reason === "not-configured") {
      return {
        ok: false,
        configured: false,
        error: `${answer.why ?? "Reading cards from a photo is not switched on."} Enter the scores by hand.`,
      };
    }
    if (answer.reason === "unreachable") {
      return { ok: false, configured: true, error: "Could not reach the reader. Enter the scores by hand." };
    }
    if (answer.reason === "empty") {
      return { ok: false, configured: true, error: "Nothing came back from the card. Enter the scores by hand." };
    }
    // The status, never the body — an upstream error can quote the request,
    // and this one contained a photograph of somebody's card. `askClaude`
    // enforces that for every caller now; this line only chooses the words.
    return { ok: false, configured: true, error: `Could not read the card (${answer.status}).` };
  }

  try {
    const reply = answer.text;
    return {
      ok: true,
      configured: true,
      // Untrusted from here: shape, every score, and every name.
      reading: parseGroupCardReading(extractReadingJson(reply), holes, roster),
    };
  } catch {
    return { ok: false, configured: true, error: "Could not reach the reader. Enter the scores by hand." };
  }
}


export interface CourseCardPhotoResult {
  ok: boolean;
  error?: string;
  /** Present only on success. Proposed rows — nothing is stored. */
  reading?: CourseCardReading;
  configured?: boolean;
}

/**
 * Read a CLUB'S OWN CARD — the blank one — from a photograph.
 *
 * The third reader in this file and the one with the most at stake. A played
 * card is one round, certified by the player who played it. A club's card is
 * entered once and then scores every round played at that course forever, and
 * a stroke index off by one hole never looks wrong afterwards — it just gives
 * shots to the wrong holes, in every match, for years.
 *
 * Which is why this does even less than the others. It fills the boxes on the
 * card review screen and stops. That screen already validates as you type,
 * names the hole that is wrong, and refuses to save a card that does not
 * reconcile — the same check a pasted or typed card goes through. Nothing here
 * decides whether a card is any good; see course-card-photo.ts.
 *
 * Organizer only, not staff. The save this feeds (importClubCourseCard) is
 * admin-only, so reading must be too — otherwise an assistant can spend the
 * club's money on a screen they cannot submit from.
 */
export async function readCourseCardPhoto(
  dataUrl: string,
  holeCount: number,
): Promise<CourseCardPhotoResult> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Not signed in." };
  if (session.role !== "admin") return { ok: false, error: "Organizer access required." };

  // Checked before the rate limit, so a malformed upload does not spend
  // somebody's budget, and before the API call, so it never leaves the server.
  if (dataUrl.length > MAX_DATA_URL_BYTES) {
    return { ok: false, error: "That image is too large. Try a smaller photo." };
  }
  const image = readDataUrl(dataUrl);
  if (!image) {
    return { ok: false, error: "That doesn't look like a photo. Use a JPEG, PNG or WebP." };
  }

  const limit = await checkRateLimit("card-photo", session.userId);
  if (!limit.allowed) return { ok: false, error: limit.message };

  // The club's plan, reached through the event the organizer is signed in to —
  // entitlementForEvent resolves the owning organization, which is whose plan this is.
  const entitled = await entitlementForEvent(session.eventId, "cardScan");
  if (!entitled.allowed) return { ok: false, configured: false, error: entitled.reason };

  const holes = holesPlayed(holeCount);

  const answer = await askClaude({
    // Haiku, as everywhere in this file. Lower volume than the other two — a
    // course is read once, not once a round — and the review screen in front
    // of it is stricter than either.
    job: "cardReading",
    // Three rows rather than one, and yardages are three digits.
    maxTokens: 700,
    content: [
      { type: "image", source: { type: "base64", media_type: image.media, data: image.base64 } },
      { type: "text", text: courseCardPrompt(holes) },
    ],
  });
  if (!answer.ok) {
    if (answer.reason === "not-configured") {
      return {
        ok: false,
        configured: false,
        error: `${answer.why ?? "Reading cards from a photo is not switched on."} Type the card in below.`,
      };
    }
    if (answer.reason === "unreachable") {
      return { ok: false, configured: true, error: "Could not reach the reader. Type the card in below." };
    }
    if (answer.reason === "empty") {
      return { ok: false, configured: true, error: "Nothing came back from the card. Type it in below." };
    }
    // The status, never the body.
    return { ok: false, configured: true, error: `Could not read the card (${answer.status}).` };
  }

  try {
    const reply = answer.text;
    // Untrusted from here: shape and every value are checked, and whether the
    // card is fit to save is decided afterwards by validateCard.
    return { ok: true, configured: true, reading: parseCourseCardReading(extractReadingJson(reply), holes) };
  } catch {
    return { ok: false, configured: true, error: "Could not reach the reader. Type the card in below." };
  }
}