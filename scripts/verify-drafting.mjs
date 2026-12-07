/**
 * Prove the drafting panel reaches the announcements screen, and that the
 * screen tells the truth about what it does.
 *
 * The unit tests pin the invented-name check and prove the action has no path
 * to the mailer. Neither asks the question a club would ask: standing on the
 * announcements page, can I see what this thing is, and does it say plainly
 * that it will not send anything on my behalf?
 *
 * Everything created here is named for the mark, so the cleanup can only ever
 * remove its own rows — never the demo data and never a real event.
 */
import { runMark } from "./run-mark.mjs";
import { PrismaClient } from "@prisma/client";
import { createHmac, randomBytes } from "node:crypto";
import { signedInNow } from "./session-cookie.mjs";

/** When this run signed in: one moment, so a value signed in two places is the same value. */
const issued = Date.now();

const BASE = process.env.SMOKE_BASE_URL ?? "http://localhost:3100";
// Per worktree — a fixed mark lets one run's opening delete reach into a
// concurrent run's rows. See scripts/run-mark.mjs.
const MARK = runMark("zz-verify-drafting");
const prisma = new PrismaClient();

const made = {};
let failures = 0;

/** React splits interpolated text with HTML comments during server rendering. */
const stripComments = (html) => {
  let out = html;
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(/<!--[\s\S]*?-->/g, "");
  }
  return out;
};

function check(label, html, needle, shouldContain = true) {
  const found = stripComments(html).includes(needle);
  const ok = found === shouldContain;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}: ${shouldContain ? "contains" : "omits"} "${needle}"`);
}

async function main() {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });

    const org = await prisma.organization.create({ data: { name: `${MARK}-club`, kind: "club" } });
    made.orgId = org.id;
    const event = await prisma.event.create({
      data: {
        name: `${MARK}-event`,
        organizationId: org.id,
        // "live", not "active" — the app never writes "active", and an unknown
        // status renders with the DRAFT label. See the note in e2e/fixture.mjs.
        status: "live",
        shape: "series",
        dates: "May 1, 2026",
        course: "",
        city: "Cincinnati, OH",
        address: "",
        regDeadline: "",
        shareToken: randomBytes(12).toString("hex"),
      },
    });
    made.eventId = event.id;

    const user = await prisma.user.create({
      data: {
        email: `${MARK}@example.invalid`,
        name: "Verify Organizer",
        password: `${randomBytes(8).toString("hex")}:unusable`,
      },
    });
    made.userId = user.id;
    await prisma.account.create({
      data: { eventId: event.id, name: user.name, email: user.email, role: "admin" },
    });

    const secret = process.env.AUTH_SECRET ?? "dev-secret";
    const mac = createHmac("sha256", secret).update(signedInNow(user.id, issued)).digest("base64url");
    const cookie = `ng_session=${signedInNow(user.id, issued)}.${mac}`;

    const res = await fetch(`${BASE}/announcements`, { headers: { cookie }, redirect: "follow" });
    const html = await res.text();

    console.log(`Verifying against ${BASE}\n`);
    console.log(`Announcements — /announcements  (status ${res.status})`);
    if (res.status !== 200) failures += 1;

    // The panel is there and says what it is.
    check("panel renders", html, "Draft it from the results");

    /**
     * The panel has TWO legitimate shapes, and the plan decides which.
     *
     * `aiAssist` is dark on both tiers today — a draft costs money to
     * generate — so every club sees the LOCKED shape. This script asserted
     * only the unlocked one, so five checks failed against an app that was
     * behaving correctly, and the CI step running it had never once gone
     * green. Everything queued behind that step, the whole e2e suite
     * included, therefore never ran at all.
     *
     * A verify script pinned to a shape nobody can reach is worse than no
     * script: it reports a fault that is not there, and it hides the faults
     * that are. So check whichever shape rendered — and fail if NEITHER did,
     * which is the regression this file was written to catch.
     */
    const locked = stripComments(html).includes("AjAi writes a first draft");
    console.log(`  --    plan renders the ${locked ? "LOCKED" : "UNLOCKED"} shape`);

    if (locked) {
      // A locked feature has to say what to do instead, or it reads as broken.
      check("names the feature", html, "AjAi drafting");
      // "Coming soon" (2026-09-27), not "On the paid plan": aiAssist is off on
      // every plan, and a club already paying was told it came with theirs.
      check("says it is not switched on yet", html, "Coming soon");
      check("does not claim a plan includes it", html, "On the paid plan", false);
      // The tag names a tier now (2026-09-29), so the claim would read "On Eagle".
      check("does not claim Eagle includes it", html, "On Eagle", false);
      // "above", because that is where the composer is. This panel sits below
      // it by design, so the old "below" sent a locked-out organizer to the
      // end of the page.
      check("says what to do instead", html, "Write it yourself in the composer above and post as usual.");
      // And it must not dangle the choices it cannot honour.
      check("offers no options it cannot deliver", html, "Newsletter recap", false);
    } else {
      check("explains the limit up front", html, "Drafts only — you edit it and post it yourself");

      // Every kind an organizer can ask for is offered.
      check("results option", html, "Results announcement");
      check("recap option", html, "Newsletter recap");
      check("reminder option", html, "Reminder about the next round");
      check("thanks option", html, "Thank-you at the end");
    }

    // "Put in the message box" is deliberately NOT asserted here: it only
    // exists once a draft has come back, which needs a configured key. What
    // can be proved from a cold page is that nothing on it offers to send.
    check("no send button anywhere in the panel", html, "Draft and send", false);
    check("no auto-post", html, "Post automatically", false);

    // The organizer's own composer is still the thing that posts.
    check("composer still present", html, "Post an announcement");

    console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) FAILED.`}`);
  } finally {
    if (made.eventId) await prisma.event.deleteMany({ where: { id: made.eventId } });
    if (made.userId) await prisma.user.deleteMany({ where: { id: made.userId } });
    if (made.orgId) await prisma.organization.deleteMany({ where: { id: made.orgId } });
    await prisma.$disconnect();
    console.log("Fixtures removed.");
  }
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
