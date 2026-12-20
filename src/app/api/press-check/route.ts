import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { effectiveAccess } from "@/lib/services/access";

/**
 * AM I STILL SIGNED IN, AND CAN I STILL OPEN THIS EVENT: asked by a screen whose press has just failed, and by nothing else
 * (`whyThePressFailed` in `src/lib/press-in-words.ts`). In production Next blanks the message of an action that threw, so the screen
 * cannot tell "you were signed out in another tab" from "the event was deleted on another device" without asking.
 *
 * ANYBODY MAY CALL IT, because "you are not signed in" is one of its two answers. It answers two booleans and nothing else, always
 * with a 200, and writes nothing:
 *   signedIn   this browser's own session, by the one reader of it (`getSession`: the sign-in hold, how long a sign-in lasts, a reset password)
 *   reaches    whether THAT person may open the event asked about (`effectiveAccess`). An event of another club and an id that never
 *              existed get the same `false`, so it cannot be used to find out which ids are real.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ signedIn: false, reaches: false }, { headers: NO_STORE });
  const event = new URL(request.url).searchParams.get("event") ?? "";
  const access = event ? await effectiveAccess(session.email, event) : null;
  return NextResponse.json({ signedIn: true, reaches: access !== null }, { headers: NO_STORE });
}
