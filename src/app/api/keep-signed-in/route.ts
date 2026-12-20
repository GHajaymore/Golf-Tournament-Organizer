import { renewSession } from "@/lib/auth";

/**
 * A VISIT KEEPS A PLAYER SIGNED IN: asked once by the player's app when the sign-in it was drawn for is over a day old
 * (`KeepSignedIn`), and by nothing else.
 *
 * ANYBODY MAY CALL IT, and everybody gets the same answer: 204 and no words, whether a sign-in was renewed or there was none.
 * It takes nothing from the caller but their own session cookie, and the only thing it can write is that cookie again. Who is
 * renewed, how often and until when is `renewSession`'s to say.
 *
 * A POST and no other method, so a link or a picture that names this address does nothing.
 */

export const dynamic = "force-dynamic";

export async function POST() {
  await renewSession();
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
