"use server";
import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { dismissKnowAnotherClubFor } from "@/lib/services/know-another-club";

/**
 * The person presses Dismiss on the "Know another club?" card (2026-12-06). It is THEIR dismissal: the session
 * names whose, never an argument (a "use server" export is a public endpoint), and it is kept on the person,
 * so the card never returns on any event or device.
 */
export async function dismissKnowAnotherClub(): Promise<{ ok: boolean; error?: string }> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Sign in first." };
  await dismissKnowAnotherClubFor(session.userId, new Date());
  revalidatePath("/", "layout");
  return { ok: true };
}
