"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { loadEventState, computeHighlights, matchPlaces, resultView } from "@/lib/services/tournament";
import { entitlementForEvent } from "@/lib/services/entitlements";
import { askClaude } from "@/lib/services/claude";
import { aiJobOn } from "@/lib/ai-config";
import { checkRateLimit } from "@/lib/rate-limit";

async function requireStaff() {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") throw new Error("Organizer access required");
  await assertEventWritable(session.eventId);
  return session;
}

export async function postCommentary(text: string, source = "organizer") {
  const session = await requireStaff();
  const clean = text.trim();
  if (!clean) return;
  await prisma.commentary.create({
    data: {
      eventId: session.eventId,
      author: session.name,
      text: clean.slice(0, 500),
      source: source === "ai" ? "ai" : "organizer",
    },
  });
  revalidatePath("/", "layout");
}

export async function deleteCommentary(id: string) {
  const session = await requireStaff();
  await prisma.commentary.deleteMany({ where: { id, eventId: session.eventId } });
  revalidatePath("/", "layout");
}

/**
 * Draft a commentary line from live tournament data using the Claude API.
 * Requires the AI account (`src/lib/ai-config.ts`); without it, returns a clear "not configured"
 * result so the organizer can still write commentary by hand.
 */
export async function suggestCommentary(): Promise<{ text: string; configured: boolean }> {
  const session = await requireStaff();
  // Reported as "not configured" because that is exactly what the caller does
  // with it — hide the button and let the organizer write it themselves. This
  // action returns no error channel, so the plan check folds into the same
  // flag rather than inventing one. Gated because each draft costs money.
  const entitled = await entitlementForEvent(session.eventId, "aiAssist");
  if (!entitled.allowed) return { text: "", configured: false };

  // The AI budget is ONE account for every club: an unthrottled loop here would spend it for all of
  // them. Same bucket as the other staff AI actions (card photos), per user.
  const limit = await checkRateLimit("card-photo", session.userId);
  if (!limit.allowed) return { text: "", configured: true };

  const key = aiJobOn("commentary");
  const loaded = await loadEventState(session.eventId);
  if (!loaded) return { text: "", configured: !!key };
  // The table that decides the event, as the report has it.
  const state = resultView(loaded);

  const highlights = computeHighlights(state)
    .map((h) => `- ${h.title}: ${h.text}`)
    .join("\n");
  // The table's own PLACE, as `draft-facts.ts` prints it — never the row's
  // position, which numbers a shared 2nd as 2, 3, 4 (2026-11-07). Nobody who met nobody has one (`matchPlaces`).
  const places = matchPlaces(state);
  const top = state.overall
    .flatMap((r) => (places.has(r.player.id) ? [{ ...r, rank: places.get(r.player.id)! }] : []))
    .slice(0, 5)
    .map((r) => `${r.rank}. ${r.player.name} ${r.stats.wins}W ${r.stats.losses}L ${r.stats.ties}H, ${Math.round(r.stats.totalPoints * 10) / 10} pts`)
    .join("\n");

  if (!key) {
    return {
      text: `AI drafting is off on this server. Meanwhile, here's the data:\n${highlights || "No highlights yet."}`,
      configured: false,
    };
  }

  const prompt = `You are a golf tournament commentator for "${state.event.name}". Write ONE short, punchy live-update line (max 30 words), energetic but factual, no hashtags. Use this data:\n\nStandings:\n${top}\n\nHighlights:\n${highlights}`;

  const answer = await askClaude({ job: "commentary", maxTokens: 120, content: prompt });
  if (answer.ok) return { text: answer.text, configured: true };
  if (answer.reason === "unreachable") return { text: "Could not reach the Claude API.", configured: true };
  // An empty reply is not an error to show a commentator — there is simply
  // nothing to say yet, and a line reading "nothing came back" on a public
  // board is worse than no line.
  if (answer.reason === "empty") return { text: "", configured: true };
  // Off: no key (nothing to say), or this month's AI budget is spent (say so).
  if (answer.reason === "not-configured") return { text: "", configured: false };
  return { text: `Claude API error (${answer.status}). Check the key.`, configured: true };
}
