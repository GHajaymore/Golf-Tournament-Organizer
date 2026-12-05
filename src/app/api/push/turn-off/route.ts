import { NextResponse } from "next/server";
import { getPlayerViewer } from "@/lib/player-viewer";
import { removePushSubscription } from "@/app/actions/push";
import { pushKeysHeld } from "@/lib/services/push";

/**
 * TURN OFF, ASKED SO A SILENT SERVER CAN BE LEFT AND ASKED AGAIN (B47 part 4, 2026-12-05).
 *
 * Turn off used to call the `removePushSubscription` server action. React runs a
 * client's server actions ONE AT A TIME: when the server never answered, the
 * client's own time limit gave up waiting, but the hung call still held the
 * queue, so the one retry never left the browser (measured: CI run 47500643893,
 * `e2e/turn-off-timeout.spec.ts`, "the press was not asked a second time") and
 * every later action on the page, a Turn on included, would have queued behind
 * it. A call that cannot be cancelled cannot be retried. This route is the same
 * press as a plain `fetch`, which the browser CAN cancel (`forgetThroughRoute`
 * in `push-client.ts`, an AbortController), so a silent ask is dropped and the
 * second ask really goes.
 *
 * THE DOOR is the action's, by construction: the handler refuses anybody who
 * is not a player viewer (an account or a guest's link) with a 401, refuses a
 * post from another site with a 403 (what Next checks for a server action), and
 * then calls `removePushSubscription` itself, so the rule is ONE function:
 * the caller's own row on that endpoint and nobody else's (the #1133 security
 * review F-3), budgeted per person (`push-device`, F-1). It reads no cookie of
 * its own: `ng_push_here` (B47 part 5) is what Sign out reads, and Turn off
 * never did. The middleware does not run on `/api`, so this is the whole check.
 * `turn-off-route.audit.test.ts` holds it against real rows.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** A post from this site, or one that names none (as Next lets a server action through without an Origin). */
function fromThisSite(req: Request): boolean {
  // A browser that says the post is cross-site is refused whatever its Origin; a missing header (old browsers) is allowed.
  if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  if (!fromThisSite(req)) return NextResponse.json({ ok: false, error: "Couldn't turn off alerts." }, { status: 403, headers: NO_STORE });
  const viewer = await getPlayerViewer();
  if (!viewer) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401, headers: NO_STORE });
  const text = await req.text().catch(() => "");
  let endpoint = "";
  let keys: { p256dh: string; auth: string } | undefined;
  if (text.length <= 4096) {
    try {
      const body: unknown = JSON.parse(text);
      const sent = body && typeof body === "object" ? (body as { endpoint?: unknown; keys?: unknown }) : null;
      endpoint = typeof sent?.endpoint === "string" ? sent.endpoint : "";
      // The keys of the subscription the press was made on: a late delete takes that one and never a
      // newer Turn on's (`turnOffHere`). Not two strings of the right size: none, the old rule.
      keys = pushKeysHeld(sent?.keys) ?? undefined;
    } catch {
      endpoint = "";
    }
  }
  return NextResponse.json(await removePushSubscription(endpoint, keys), { headers: NO_STORE });
}
