import { describe, it, expect, vi } from "vitest";
import { SOURCES, functionsIn, type Fn } from "./archive-doors";
import { readSource } from "./source";
import {
  NO_EVENT_ON_PAGE,
  OTHER_EVENT_DIGEST,
  OTHER_EVENT_WORDS,
  SHOWN_EVENT_HEADER,
  isOtherEventError,
  pressFailure,
  sayingShownEvent,
} from "@/lib/domain/shown-event";
import { importCsvMembers } from "@/app/actions/roster";
import { importMembers } from "@/components/import-press";

vi.mock("@/app/actions/roster", () => ({ importCsvMembers: vi.fn() }));

/**
 * EVERY PRESS THAT WRITES SAYS WHICH EVENT ITS SCREEN WAS SHOWING (12 Dec 2026, the break hunt's group B).
 *
 * The open event is one cookie for the whole browser. With Event A on screen and Event B opened in a second tab, Launch launched B,
 * Save event renamed B to A's name and Add to field put the player in B. So every action takes its session through
 * `services/shown-event.ts`, which refuses a press from a screen showing another event.
 *
 * NO LIST OF WHO ASKS IS KEPT: every exported action is read, and one that neither asks nor is named below, with the reason it cannot
 * land on another event, fails. A new writing action therefore fails until it asks. What this does not prove is that the refusal works:
 * `a-press-lands-on-the-event-it-shows.audit.test.ts` presses them against real rows.
 */

/** What asks. `requirePotAccess` is proved below, not trusted. */
const ASKS = ["sessionOnScreen(", "sessionOrRefusal(", "requirePotAccess("];

/** Why an action may go without asking. Anything else asks. */
const REASONS = {
  person: "a person's own account, sign-in, device or message settings: no event's",
  business: "the platform owner's console",
  "names the event": "the event (or the club) is an argument, checked against the caller's own access: the cookie decides nothing",
  // Pressed, every one, on another event's row in `a-press-lands-on-the-event-it-shows.audit.test.ts`.
  "names the card": "a score, by the id of its own match or round: kept on that row's own event or refused aloud, never on the open one; asking here would refuse a card kept offline",
  "names the thread": "a message into the conversation it names, through the messaging resolver",
  entrant: "a player's own answer about their own entry in the event their phone shows, or a row it names",
  "round code or link": "a phone holding a round code or a player link, which is good for one event and is not the cookie",
  library: "a course card added to the library, from the new-round screen too, where no event is shown; it changes no event",
  reads: "changes nothing of an event's",
} as const;

const MAY_NOT_ASK: Record<string, keyof typeof REASONS> = {
  deleteMyAccount: "person", signInWithPassword: "person", claimPassword: "person", verifyEmailCode: "person",
  resendEmailCode: "person", requestPasswordReset: "person", resetPassword: "person", signUp: "person", signOutAction: "person",
  signOutEverywhereAction: "person", setPreviewAction: "person", registerInterest: "person", askToJoinNamesake: "person",
  getVapidPublicKey: "person", savePushSubscription: "person", removePushSubscription: "person", setMyMessagesOptOut: "person",

  checkAiAccount: "business", setAiBudget: "business", setAccountsOpen: "business", refreshDemoClub: "business",
  sendEarlyListCodes: "business", loadCourseCatalogue: "business", setClubPlan: "business", saveTierPrices: "business",
  saveOffers: "business", saveTierLimits: "business", createDiscountCode: "business", setDiscountCodeActive: "business",

  enterTournament: "names the event", openTournament: "names the event", switchEvent: "names the event", cloneEvent: "names the event",
  deleteEvent: "names the event", createEvent: "names the event", createEventFromAnswers: "names the event", createMatch: "names the event",
  leaveOrganization: "names the event",

  saveMatchHoles: "names the card", applyMatchResult: "names the card", keepMyMatchHoles: "names the card", keepMyMatchResult: "names the card",
  keepMyMatchCard: "names the card", clearMatch: "names the card", saveScorecard: "names the card", saveScorecards: "names the card",
  saveMatchScorecard: "names the card", saveTeamScorecard: "names the card", saveTeamScorecards: "names the card",
  certifyScorecard: "names the card", disputeScorecard: "names the card", confirmMatch: "names the card", disputeMatch: "names the card",
  setMatchCourse: "names the card", nameMatchVenue: "names the card",

  sendMessage: "names the thread", markThreadRead: "names the thread", readThread: "reads",

  setOwnAttendance: "entrant", requestContestEntry: "entrant", requestSideGameEntry: "entrant", requestSkinsEntry: "entrant",
  enterThisTournament: "entrant", withdrawMyEntry: "entrant", registerForEvent: "entrant", confirmEntryCode: "entrant",

  openCode: "round code or link", openCodeForm: "round code or link", startGuestEntry: "round code or link", registerAsGuest: "round code or link",
  guestEntryFor: "round code or link", claimPlayerSlot: "round code or link", claimPlayerSlotForm: "round code or link",
  leavePlay: "round code or link", savePlayMatchHoles: "round code or link", savePlayMatchResult: "round code or link",
  savePlayCard: "round code or link", certifyPlayCard: "round code or link", savePlayMatchCard: "round code or link",
  keepGroup: "round code or link", handOverGroup: "round code or link", confirmPlayMatch: "round code or link",
  disputePlayMatch: "round code or link", disputePlayCard: "round code or link", forgetThisPhone: "round code or link",
  choosePlayerView: "round code or link",

  importCourseFromDirectory: "library", readCourseCardPhoto: "reads", searchCourseDirectory: "reads", draftMessage: "reads",
  currentPlayStatus: "reads",
};

const called = (body: string, names: Iterable<string>) => [...names].some((n) => body.includes(n));

/** The actions in a file, each with whether it asks: itself, or through a helper of its file that does. */
function asking(file: string, src: string): Array<Fn & { asks: boolean }> {
  const text = "\n" + src;
  const helpers = [...functionsIn(file, text, "\nasync function "), ...functionsIn(file, text, "\nfunction ")];
  const names = new Set(ASKS);
  // Three passes: a gate that answers in words wraps another that throws, and a wrapper may wrap that.
  for (let pass = 0; pass < 3; pass += 1) for (const h of helpers) if (called(h.body, names)) names.add(`${h.name}(`);
  return functionsIn(file, text, "\nexport async function ").map((a) => ({ ...a, asks: called(a.body, names) }));
}

const ACTIONS = SOURCES.flatMap(({ file, src }) => asking(file, src));
const silent = ACTIONS.filter((a) => !a.asks);

describe("every press says which event its screen was showing", () => {
  it("an action that does not ask is named, with why it cannot land on another event", () => {
    const unnamed = silent.filter((a) => !(a.name in MAY_NOT_ASK)).map((a) => `${a.file}: ${a.name}`);
    expect(
      unnamed,
      "take the session from `sessionOnScreen()` or `sessionOrRefusal()` (src/lib/services/shown-event.ts), not `getSession()`",
    ).toEqual([]);
  });

  it("and the names hold nothing that has gone, or that asks now", () => {
    const now = new Set(silent.map((a) => a.name));
    expect(Object.keys(MAY_NOT_ASK).filter((n) => !now.has(n))).toEqual([]);
    const used = new Set<string>(Object.values(MAY_NOT_ASK));
    expect(Object.keys(REASONS).filter((r) => !used.has(r)), "a reason nothing gives any more").toEqual([]);
  });

  it("no action asks and then takes a bare session for the same press", () => {
    // `getSession` after the gate is fine for a name to write down; BEFORE it, the role or the event would be read unasked.
    const before = ACTIONS.filter((a) => a.asks).filter((a) => {
      const bare = a.body.indexOf("getSession(");
      const gate = Math.min(...["sessionOnScreen(", "sessionOrRefusal(", "OrRefusal(", "require", "current", "adminForPress("].map((n) => a.body.indexOf(n)).filter((i) => i >= 0), Infinity);
      return bare >= 0 && bare < gate;
    });
    expect(before.map((a) => `${a.file}: ${a.name}`)).toEqual([]);
  });

  it("the pots' gate, outside the action files, asks too", () => {
    const src = readSource("src/lib/services/game-access.ts");
    expect(src.slice(src.indexOf("export async function requirePotAccess"))).toContain("sessionOrRefusal(");
    expect(src, "a bare session in the gate").not.toContain("getSession(");
  });

  it("CONTROL: the actions are read, and an action that does not ask is seen", () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(300);
    expect(ACTIONS.length - silent.length).toBeGreaterThanOrEqual(240);
    for (const n of ["openCorrection", "saveEvent", "setTournamentDates", "addSignup", "addStage", "saveTeeSheet", "addExpense", "saveSkinsPot"]) {
      expect(ACTIONS.find((a) => a.name === n)?.asks, n).toBe(true);
    }
    const planted = asking(
      "x.ts",
      [
        "async function gate() {",
        "  const session = await sessionOnScreen();",
        "  return session;",
        "}",
        "async function words() {",
        "  return gate();",
        "}",
        "export async function good() {",
        "  await words();",
        "}",
        "export async function bad() {",
        "  const session = await getSession();",
        "  await prisma.event.update({});",
        "}",
        "",
      ].join("\n"),
    );
    expect(planted.map((a) => [a.name, a.asks])).toEqual([["good", true], ["bad", false]]);
  });
});

describe("the press carries it, from every screen", () => {
  it("a server action's request gets the event on screen; anything else is sent as it was", async () => {
    const sent: Array<[unknown, RequestInit | undefined]> = [];
    const send = vi.fn(async (input: unknown, init?: RequestInit) => {
      sent.push([input, init]);
      return new Response("");
    }) as unknown as typeof fetch;
    const says = sayingShownEvent(send, () => "event-a");

    await says("/event", { method: "POST", headers: { "Next-Action": "abc", accept: "text/x-component" }, body: "[]" });
    const headers = new Headers(sent[0][1]?.headers);
    expect(headers.get(SHOWN_EVENT_HEADER)).toBe("event-a");
    expect(headers.get("next-action")).toBe("abc");
    expect(headers.get("accept")).toBe("text/x-component");
    expect(sent[0][1]?.body).toBe("[]");

    const plain = { method: "POST", body: "x" };
    await says("/api/x", plain);
    expect(sent[1][1], "a request that is no action was rewritten").toBe(plain);

    // Said out loud: silence is what a tab opened before the rule sends, and that one is let through (`screenShows`).
    await sayingShownEvent(send, () => null)("/new", { method: "POST", headers: { "next-action": "abc" } });
    expect(new Headers(sent[2][1]?.headers).get(SHOWN_EVENT_HEADER), "a page with no event on it did not say so").toBe(NO_EVENT_ON_PAGE);
    expect(NO_EVENT_ON_PAGE, "the same as a shell with no event open, which is a match").not.toBe("");
  });

  it("the page's script adds it, and both shells say what they show and start afresh on another event", () => {
    const script = readSource("src/instrumentation-client.ts");
    expect(script).toContain("window.fetch = sayingShownEvent(");
    expect(script.lastIndexOf("window.fetch = "), "something wraps the sender after it, and could send without it").toBe(
      script.indexOf("window.fetch = sayingShownEvent("),
    );
    for (const shell of ["src/app/(app)/layout.tsx", "src/app/(player)/layout.tsx"]) {
      const src = readSource(shell);
      expect(src, shell).toContain("[SHOWN_EVENT_ATTRIBUTE]: session.eventId");
      // ONE element of that key in a shell: two siblings sharing it are kept and drawn again on every change (five Launch buttons, 12 Dec).
      expect(src.split("key={session.eventId}").length - 1, shell).toBe(1);
    }
  });

  it("the refusal is known by its digest, which is all a production build sends", () => {
    expect(isOtherEventError(Object.assign(new Error("blanked"), { digest: OTHER_EVENT_DIGEST }))).toBe(true);
    expect(isOtherEventError(Object.assign(new Error("blanked"), { digest: `${OTHER_EVENT_DIGEST}@E123` }))).toBe(true);
    expect(isOtherEventError(Object.assign(new Error("x"), { digest: "1234567" }))).toBe(false);
    expect(isOtherEventError(new Error(OTHER_EVENT_WORDS))).toBe(false);
    expect(isOtherEventError(null)).toBe(false);
  });

  it("a screen with a catch of its own says it too, and its own words for anything else", () => {
    expect(pressFailure(Object.assign(new Error("blanked"), { digest: OTHER_EVENT_DIGEST }), "Check the connection.")).toBe(OTHER_EVENT_WORDS);
    expect(pressFailure(new TypeError("Failed to fetch"), "Check the connection.")).toBe("Check the connection.");
    for (const file of ["CasualRoundPanel", "EntryTermsCard", "GuestEntryStaff", "ThirdPlaceControl", "home/ShareCard", "SeasonDates"]) {
      const src = readSource(`src/components/${file}.tsx`);
      expect(src, file).toContain("pressFailure(e, ");
      expect(src, `${file}: a catch that cannot tell a refusal from an outage`).not.toMatch(/catch \{\s*(set\w+\([^"]*\);\s*)?set(Error|Result)\(/);
      expect(src, `${file}: a thrown message, which a production build blanks`).not.toContain("e.message");
    }
  });

  it("the two Import CSV buttons have no catch: they go through one press, which says it too", async () => {
    // 20 Dec 2026: each had a catch here. What replaces it is held: neither screen can reach the action round the press.
    // 22 Dec 2026: both screens' imports, with the questions the import now asks, are one hook (ImportQuestions), and the
    // press is there: so each screen goes through the hook, and the hook through the press.
    expect(readSource("src/components/ImportQuestions.tsx"), "ImportQuestions").toContain("await importMembers(text, answers)");
    for (const file of ["RosterClient", "ImportMembers", "ImportQuestions"]) {
      const src = readSource(`src/components/${file}.tsx`);
      if (file !== "ImportQuestions") expect(src, file).toContain("useMemberImport(");
      expect(src, `${file}: the import called round its press, with nothing to answer a refusal`).not.toContain("importCsvMembers");
      expect(src, `${file}: a catch of its own, so it belongs in the list above`).not.toMatch(/\bcatch\b/);
    }
    vi.mocked(importCsvMembers).mockRejectedValueOnce(Object.assign(new Error("blanked"), { digest: OTHER_EVENT_DIGEST }));
    expect(await importMembers("name")).toEqual({ error: OTHER_EVENT_WORDS });
  });
});
