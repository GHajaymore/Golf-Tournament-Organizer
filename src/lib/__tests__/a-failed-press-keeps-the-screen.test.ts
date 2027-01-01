import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { notFound, redirect } from "next/navigation";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { bareActionCalls } from "./bare-action-presses";
import { inWords, pressFailureWords, PRESS_CHECK, type PressFailure } from "@/lib/press-in-words";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_SCREEN_GONE_WORDS, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";

/**
 * A PRESS THAT FAILS KEEPS THE SCREEN, AND SAYS WHY (the break hunt's set-up attempts 28 to 31, 42 and 43, 18 Dec 2026).
 *
 * A server action that throws inside a transition, with nothing catching it, puts "This screen didn't load" over everything the person
 * typed: no signal, signed out in another tab, the event deleted on another device. `inWords` (`src/lib/press-in-words.ts`) is the one
 * place those become words. This file holds the words, and counts the presses that still have nothing catching them, so the class can
 * only shrink. The browser's half is `e2e/a-failed-press-keeps-the-screen.spec.ts`.
 */

// ---- what is said

const online = (yes: boolean) => vi.stubGlobal("navigator", { onLine: yes });
/** The club as it answers the question asked after a failure: two facts, or nothing at all. */
const club = (answer: { signedIn: boolean; reaches: boolean } | "down" | "fault") => {
  const ask = vi.fn(async (_url: string) => {
    if (answer === "down") throw new TypeError("Failed to fetch");
    if (answer === "fault") return new Response("no", { status: 500 });
    return Response.json(answer);
  });
  vi.stubGlobal("fetch", ask);
  return ask;
};
/** As production hands it over: the message blanked, only a digest left. */
const blanked = (digest = "1234567890") => Object.assign(new Error("An error occurred in the Server Components render."), { digest });
const lostAnswer = () => new TypeError("Failed to fetch");
const throws = (e: unknown) => async (): Promise<{ ok: boolean; error?: string }> => {
  throw e;
};

describe("a press that throws is answered in words", () => {
  const watchConsole = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  let logged: ReturnType<typeof watchConsole>;
  beforeEach(() => {
    online(true);
    logged = watchConsole();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    logged.mockRestore();
  });

  it("an answer is handed back as it came, and the club is asked nothing", async () => {
    const ask = club({ signedIn: true, reaches: true });
    const refused = { ok: false, error: "The club already uses that name." };
    expect(await inWords(async () => refused)).toBe(refused);
    expect(await inWords(async () => ({ ok: true, kept: 3 }))).toEqual({ ok: true, kept: 3 });
    expect(ask).not.toHaveBeenCalled();
  });

  it("a redirect or a not-found belongs to Next and passes through, with the club asked nothing", async () => {
    const ask = club({ signedIn: true, reaches: true });
    await expect(inWords(async () => redirect("/tournaments"))).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    await expect(inWords(async () => notFound())).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    expect(ask).not.toHaveBeenCalled();
  });

  it("no signal says so, and that what was typed is still there", async () => {
    online(false);
    const ask = club("down");
    const said = await inWords(throws(lostAnswer()));
    expect(said).toMatchObject({ ok: false, failed: "no-signal", error: NO_SIGNAL_PRESS_AGAIN });
    expect(ask, "a phone with no signal is made to wait for a question it cannot send").not.toHaveBeenCalled();
  });

  const NOT_DONE = /\bNot (?:created|saved|published)/;
  it("the signal went while the press was on its way: the club may hold it, so nobody is told it was not done", async () => {
    const ask = club("down");
    const said = await inWords(
      async (): Promise<{ ok: boolean; error?: string }> => {
        online(false);
        throw lostAnswer();
      },
      { not: "Not created" },
    );
    expect(said).toMatchObject({ ok: false, failed: "no-answer" });
    expect((said as { error: string }).error).toContain("we cannot tell whether this went through");
    expect((said as { error: string }).error).not.toMatch(NOT_DONE);
    expect(ask, "a phone with no signal is made to wait for a question it cannot send").not.toHaveBeenCalled();
  });

  it("a club that cannot be reached either leaves it unknown whether the press was stored", async () => {
    club("down");
    const said = await inWords(throws(lostAnswer()), { not: "Not published" });
    expect(said).toMatchObject({ failed: "no-answer" });
    expect((said as { error: string }).error).not.toMatch(NOT_DONE);
  });

  it("a club that never answers the question is waited for six seconds, then the press ends", async () => {
    vi.useFakeTimers();
    const ask = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")))));
    vi.stubGlobal("fetch", ask);
    let said: unknown;
    void inWords(throws(lostAnswer()), { not: "Not created" }).then((r) => (said = r));
    await vi.advanceTimersByTimeAsync(5_999);
    expect(ask, "CONTROL: the club was asked").toHaveBeenCalledTimes(1);
    expect(said, "CONTROL: it was still waiting").toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(said, "the press waits for ever").toMatchObject({ ok: false, failed: "no-answer" });
  });

  it("a screen opened before the app was updated is told to copy, reload and do it again, never to press again", async () => {
    const ask = club({ signedIn: true, reaches: true });
    const said = await inWords(throws(new UnrecognizedActionError("Server Action was not found on the server.")));
    expect(said).toMatchObject({ ok: false, failed: "old-screen" });
    expect((said as { error: string }).error).toBe(
      "Not saved. TourneyHQ was updated after you opened this screen. Copy anything you need from it, then reload it and do this again.",
    );
    expect(ask).not.toHaveBeenCalled();
  });

  it("a fault of our own leaves its trace in the browser, and an ordinary reason does not", async () => {
    club({ signedIn: true, reaches: true });
    const ours = new TypeError("x is not a function");
    const other = blanked();
    expect(await inWords(throws(ours))).toMatchObject({ failed: "lost" });
    expect(await inWords(throws(other))).toMatchObject({ failed: "unknown" });
    expect(logged.mock.calls).toEqual([[ours], [other]]);
    club({ signedIn: false, reaches: false });
    expect(await inWords(throws(blanked()))).toMatchObject({ failed: "signed-out" });
    online(false);
    expect(await inWords(throws(lostAnswer()))).toMatchObject({ failed: "no-signal" });
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it("an answer lost on the way back is never called Not saved: it may have gone through", async () => {
    for (const answer of [{ signedIn: true, reaches: true }, "fault"] as const) {
      club(answer);
      const said = await inWords(throws(lostAnswer()), { not: "Not created" });
      expect(said).toMatchObject({ ok: false, failed: "lost" });
      expect((said as { error: string }).error).toContain("may already have gone through");
      expect((said as { error: string }).error).not.toMatch(NOT_DONE);
    }
  });

  it("signed out says so, and asks after the event the press named", async () => {
    const ask = club({ signedIn: false, reaches: false });
    expect(await inWords(throws(blanked()), { not: "Not deleted", event: "e 1" })).toMatchObject({
      failed: "signed-out",
      error: expect.stringMatching(/^Not deleted, because you are signed out\./),
    });
    expect(ask.mock.calls[0][0]).toBe(`${PRESS_CHECK}?event=e%201`);
  });

  it("signed out on an event's own screen: that event is opened again too, or the press is refused; Create and a row need only the sign-in", () => {
    expect(pressFailureWords("signed-out")).toBe(
      "Not saved, because you are signed out. What you entered is still on this screen. Sign in again in another tab and open this event there, then come back here and press it again.",
    );
    expect(pressFailureWords("signed-out", { not: "Not created", anyEventOpen: true })).toBe(
      "Not created, because you are signed out. What you entered is still on this screen. Sign in again in another tab, then come back here and press it again.",
    );
  });

  it("an event no longer there says so, with no Not deleted in front of it", async () => {
    club({ signedIn: true, reaches: false });
    expect(await inWords(throws(blanked()), { not: "Not deleted", nothingTyped: true, event: "e1" })).toMatchObject({
      failed: "gone",
      error: "The event has already been deleted, or you can no longer open it. Reload the screen to see what is there now.",
    });
  });

  it("a press that names no event is never told one is gone", async () => {
    club({ signedIn: true, reaches: false });
    expect(await inWords(throws(blanked()))).toMatchObject({ failed: "unknown" });
  });

  it("anything else does not pretend to know", async () => {
    for (const answer of [{ signedIn: true, reaches: true }, "fault", "down"] as const) {
      club(answer);
      expect(await inWords(throws(blanked()), { event: "e1" })).toMatchObject({ ok: false, failed: "unknown" });
    }
  });

  it("another event open in this browser keeps its own words", async () => {
    club({ signedIn: true, reaches: true });
    expect(await inWords(throws(blanked(OTHER_EVENT_DIGEST)))).toMatchObject({ failed: "other-event", error: OTHER_EVENT_WORDS });
    expect(await inWords(throws(blanked(OTHER_EVENT_DIGEST)), { event: "e1" })).toMatchObject({ failed: "other-event", error: OTHER_EVENT_WORDS });
  });

  it("another event open: a press on a screen still there is never told to reload it and try again, which drops what was typed", () => {
    expect(OTHER_EVENT_WORDS).toBe(
      "Another event is open in this browser now, so nothing was changed. Open this event again in another tab, then come back here and press it again. If you can no longer open it, copy anything you need from this screen, then reload it.",
    );
    // The app's error page has no screen left to keep: there, reload is the one way on, and its button.
    expect(OTHER_EVENT_SCREEN_GONE_WORDS).toBe("Another event is open in this browser now, so nothing was changed. Reload this screen to see the event that is open.");
    const page = readSource("src/app/error.tsx");
    expect(page).toContain("{OTHER_EVENT_SCREEN_GONE_WORDS}");
    expect(page).not.toContain("OTHER_EVENT_WORDS");
  });

  it("every reason says what to do next, and only a press with something typed says it is kept", () => {
    const all: PressFailure[] = ["no-signal", "signed-out", "gone", "old-screen", "lost", "no-answer", "unknown"];
    for (const why of all) {
      const typed = pressFailureWords(why, { not: "Not saved" });
      const bare = pressFailureWords(why, { not: "Not saved", nothingTyped: true });
      for (const words of [typed, bare]) expect(words, why).toMatch(/[Rr]eload|[Pp]ress it again/);
      expect(bare, why).not.toMatch(/you (?:entered|typed)/);
    }
    for (const why of ["no-signal", "signed-out", "lost", "no-answer", "unknown"] as const) expect(pressFailureWords(why), why).toMatch(/still (?:on this screen|here)/);
  });
});

// ---- who still says nothing

/**
 * THE PRESSES STILL TO DO: calls of a server action with nothing in their own file catching them. This list only shrinks. Wrap the
 * press in `inWords` (or use `useAction().run`), say the refusal where the screen says its others, then lower the number or take the
 * line off. A few are held by a keeper in another file (a score card's `useCardSave` catches what `write` throws): they stay counted,
 * because nothing here can see that, and counting one press too many is the safe mistake.
 *
 * EXACT, not a ceiling: a number left too high after its file was mended is room for a new bare press nobody sees. The total is pinned
 * under the list, so raising a line is a second edit somebody reads.
 */
const STILL_BARE: Record<string, number> = {
  "src/components/AbsentPair.tsx": 1,
  "src/components/AccessClient.tsx": 3,
  "src/components/AnnouncementsClient.tsx": 3,
  "src/components/BracketClient.tsx": 1,
  "src/components/BracketFlights.tsx": 6,
  "src/components/BracketModePicker.tsx": 1,
  "src/components/BracketReports.tsx": 2,
  "src/components/CardImport.tsx": 1,
  "src/components/CardPhotoReader.tsx": 2,
  "src/components/CasualRoundPanel.tsx": 4,
  "src/components/ClubCalendar.tsx": 1,
  "src/components/ClubHandicapPanel.tsx": 2,
  "src/components/CommitteeCorrection.tsx": 2,
  "src/components/ContestSponsor.tsx": 1,
  "src/components/ContestsClient.tsx": 2,
  "src/components/CourseCardCamera.tsx": 1,
  "src/components/CourseLibrary.tsx": 8,
  "src/components/CoursePicker.tsx": 3,
  "src/components/CourseSearch.tsx": 4,
  "src/components/CourseSetupPrompt.tsx": 1,
  "src/components/CreateFirstTournament.tsx": 1,
  "src/components/CupOtherPoints.tsx": 3,
  "src/components/CurrencyPicker.tsx": 1,
  "src/components/CutControl.tsx": 3,
  "src/components/CutOutOfStepCard.tsx": 1,
  "src/components/CutReadyCard.tsx": 1,
  "src/components/DeleteAccount.tsx": 1,
  "src/components/DeleteClub.tsx": 1,
  "src/components/DescribeTournament.tsx": 2,
  "src/components/DisqualifiedInDrawAdvice.tsx": 1,
  "src/components/DisqualifyPanel.tsx": 2,
  "src/components/DraftAssistant.tsx": 1,
  "src/components/DrawRound.tsx": 1,
  "src/components/EnterButton.tsx": 1,
  "src/components/FlightBoard.tsx": 4,
  "src/components/FoursomeMaker.tsx": 6,
  "src/components/GolfTermsPicker.tsx": 1,
  "src/components/GroupScoring.tsx": 1,
  "src/components/GroupingControls.tsx": 1,
  "src/components/GuestEntryStaff.tsx": 2,
  "src/components/GuestLinkControls.tsx": 2,
  "src/components/HonoursBoard.tsx": 2,
  "src/components/InterestForm.tsx": 1,
  // The same list on My card, caught the same way.
  "src/components/KeptRoundCards.tsx": 1,
  "src/components/KnockoutPlayByForm.tsx": 1,
  "src/components/LeagueDraw.tsx": 1,
  "src/components/LeaveClub.tsx": 1,
  "src/components/LocalePicker.tsx": 1,
  "src/components/LoginPanel.tsx": 6,
  "src/components/MatchTiebreakControl.tsx": 1,
  "src/components/MessagesClient.tsx": 7,
  "src/components/MobileTabBar.tsx": 2,
  "src/components/MoneyClient.tsx": 8,
  "src/components/NewMatchForm.tsx": 1,
  "src/components/OrgKindPicker.tsx": 1,
  "src/components/OrgNounPicker.tsx": 1,
  "src/components/OrganizationClient.tsx": 1,
  "src/components/OrganizerLedger.tsx": 2,
  "src/components/OwnerAccounts.tsx": 2,
  "src/components/OwnerAiBudget.tsx": 1,
  "src/components/OwnerAiCheck.tsx": 1,
  "src/components/OwnerCatalogue.tsx": 1,
  "src/components/OwnerClubPlan.tsx": 1,
  "src/components/OwnerDemoClub.tsx": 1,
  "src/components/OwnerDiscounts.tsx": 2,
  "src/components/OwnerLimits.tsx": 1,
  "src/components/OwnerOffers.tsx": 1,
  "src/components/OwnerPricing.tsx": 1,
  "src/components/PairBuilder.tsx": 2,
  "src/components/PlaceInGroup.tsx": 1,
  "src/components/PlanBilling.tsx": 2,
  "src/components/PlayCardStep.tsx": 2,
  // Three of the eight are cards sent for the list above the page's own: the queue catches what they throw (`usePendingCard`).
  "src/components/PlayClient.tsx": 8,
  "src/components/PlayMatchStep.tsx": 5,
  "src/components/PlayerCard.tsx": 1,
  "src/components/PlayerLinkOpener.tsx": 1,
  "src/components/PlayerLinkPanel.tsx": 6,
  "src/components/PlayerSignOut.tsx": 1,
  "src/components/PlayoffDecision.tsx": 1,
  "src/components/PrizesClient.tsx": 7,
  "src/components/prizes/PrizesRoom.tsx": 1, // an amount that was left: `useTypedBoxes` sends it, and catches it
  "src/components/RegisterClient.tsx": 3,
  "src/components/RegistrationClient.tsx": 12,
  "src/components/ReplacePlayer.tsx": 1,
  "src/components/ReportSettingsPanel.tsx": 1,
  "src/components/ResetPasswordForm.tsx": 1,
  "src/components/RosterClient.tsx": 2,
  "src/components/RoundAvailability.tsx": 1,
  "src/components/RoundClosedControl.tsx": 1,
  "src/components/RoundDeadlineControl.tsx": 1,
  "src/components/RoundExpiryBanner.tsx": 1,
  "src/components/RoundReadyCard.tsx": 1,
  "src/components/RoundVenue.tsx": 3,
  "src/components/ScoreImport.tsx": 2,
  "src/components/ScoringClient.tsx": 2,
  "src/components/SeasonPicker.tsx": 1,
  "src/components/SendResetLink.tsx": 1,
  "src/components/SetupQuestions.tsx": 1,
  "src/components/SideAllowanceRework.tsx": 1,
  "src/components/SideBetStart.tsx": 2,
  "src/components/Sidebar.tsx": 2,
  "src/components/SingleMatchRulePicker.tsx": 3,
  "src/components/TeamMatchesControl.tsx": 1,
  "src/components/TeamsClient.tsx": 3,
  "src/components/TeeEditor.tsx": 2,
  "src/components/ThemePicker.tsx": 1,
  "src/components/TimeZonePicker.tsx": 1,
  "src/components/TournamentClashNotice.tsx": 1,
  "src/components/TournamentFormatting.tsx": 1,
  "src/components/VenuePrompt.tsx": 1,
  "src/components/WeekField.tsx": 1,
  "src/components/WithdrawButton.tsx": 1,
  "src/components/WithdrawnList.tsx": 1,
  "src/components/create/CreateEvent.tsx": 1,
  "src/components/create/CreateLimitCard.tsx": 1,
  "src/components/create/NamesakeAsk.tsx": 1,
  "src/components/event/RoundCodes.tsx": 1,
  // Completing and reopening, lifted whole out of the status card (K7 piece H4): the same four presses, in their one place.
  "src/components/launch/useStatusMoves.tsx": 4,
  "src/components/print/PlayerLinkSlips.tsx": 2,
  "src/components/print/PrintKitClient.tsx": 1,
  "src/components/rounds/AddRoundPanel.tsx": 1,
  "src/components/rounds/NextRoundTransition.tsx": 2,
  "src/components/rounds/RemoveWarning.tsx": 1,
  "src/components/rounds/RoundDeadlineField.tsx": 1,
  "src/components/rounds/RoundDeleteButton.tsx": 1,
  "src/components/rounds/RoundScoreInput.tsx": 1,
  "src/components/rounds/RoundSignUp.tsx": 1,
  "src/components/rounds/RoundsCard.tsx": 4,
  "src/components/rounds/StandingsOverCard.tsx": 1,
  "src/components/rounds/use-round-ctx.tsx": 11,
  "src/components/shell/AccountParts.tsx": 2,
};
const STILL_BARE_IN_ALL = 268;

/**
 * Holding a screen a set-up press must never take away: none, ever. Players & scoring's three presses (Save settings through
 * `useSeenFigures().press`, the club's defaults and the event's tee through `inWords`) and Entry terms' Save (through the same press)
 * joined with #1895 (the design, sections 4.1, 4.3 and 6.2): a lost answer there took the card, and what was chosen, off the screen.
 * The cup's tile, the league's settings, an individual round's allowance and a team round's three terms joined through the same press
 * (slot 17, 24 Dec 2026).
 */
const DONE = [
  "src/components/EventSwitcher.tsx",
  "src/components/EventSetupClient.tsx",
  "src/components/launch/LaunchConfirm.tsx",
  "src/components/PlaySettings.tsx",
  "src/components/EntryTermsCard.tsx",
  "src/components/CupTile.tsx",
  "src/components/LeagueSettings.tsx",
  "src/components/RoundAllowance.tsx",
  "src/components/RoundTeamScoring.tsx",
  // The line posted to the boards, typed a word at a time on the course (the Leaderboard room, 1 Jan 2027).
  "src/components/CommentaryPanel.tsx",
];

const ROOT = process.cwd();
function clientFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" || name === "actions" ? [] : clientFiles(full);
    return /\.tsx?$/.test(name) ? [relative(ROOT, full).split("\\").join("/")] : [];
  });
}

describe("no new press is left with nothing catching it", () => {
  it("every client file holds exactly the bare calls it is listed with", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found: Record<string, number> = {};
    let calling = 0;
    for (const file of clientFiles(join(ROOT, "src"))) {
      const src = readSource(file);
      if (!src.includes("app/actions/") || !/^\s*["']use client["']/.test(src)) continue;
      calling += 1;
      const n = bareActionCalls(src, file).length;
      if (n > 0) found[file] = n;
    }
    expect(calling, "CONTROL: the sweep reads the screens that press actions").toBeGreaterThan(150);
    const differs = (is: (now: number, listed: number) => boolean) =>
      [...new Set([...Object.keys(found), ...Object.keys(STILL_BARE)])]
        .filter((f) => is(found[f] ?? 0, STILL_BARE[f] ?? 0))
        .map((f) => `${f}: ${found[f] ?? 0}, listed ${STILL_BARE[f] ?? 0}`);
    expect(differs((now, listed) => now > listed), "a press that throws here takes the screen and what was typed: wrap it in inWords (src/lib/press-in-words.ts)").toEqual([]);
    expect(differs((now, listed) => now < listed), "fewer than listed: lower the number, or take a file at 0 off the list, and lower the total").toEqual([]);
    expect(Object.values(STILL_BARE).reduce((sum, n) => sum + n, 0), "the total pinned under the list").toBe(STILL_BARE_IN_ALL);
    expect(DONE.filter((f) => f in found || f in STILL_BARE)).toEqual([]);
  });

  const IMPORTS = `"use client";
import { useAction } from "./useAction";
import { inWords } from "@/lib/press-in-words";
import { saveIt, dropIt, type Kept } from "@/app/actions/thing";
`;
  const bare = (body: string) => bareActionCalls(IMPORTS + body);

  it("CONTROL: each way of writing a bare press is caught", () => {
    const planted: Record<string, string> = {
      "awaited in a transition": "const a = () => startTransition(async () => { const r = await saveIt(1); if (!r.ok) setError(r.error); });",
      "a bare arrow": "const A = () => <button onClick={() => startTransition(() => saveIt(1))} />;",
      "inside caughtUp": "const a = () => startTransition(async () => { const r = caughtUp(await saveIt(1)); });",
      "a then with no second half": "const a = () => { void saveIt(1).then((r) => setIt(r)); };",
      "a try that only starts it": "const a = () => { try { startTransition(async () => { await saveIt(1); }); } catch { setError('no'); } };",
      "in the catch, not the try": "const a = async () => { try { go(); } catch { await saveIt(1); } };",
      "a helper of the file's own that does not catch": "const save = (call: () => Promise<unknown>) => startTransition(async () => { await call(); }); const A = () => <button onClick={() => save(() => saveIt(1))} />;",
      "run that is not useAction's": "const run = (f: () => void) => f(); const a = () => run(() => saveIt(1));",
      "a press that is not useSeenFigures'": "function A() { const margins = useMargins(); return <button onClick={() => margins.press({ sent: {}, shown: {} }, (saw) => saveIt(saw))} />; }",
      "the seen hook's press, its FIRST argument": "function A() { const seen = useSeenFigures(); return <button onClick={() => seen.press(saveIt(1), async () => ({ ok: true }))} />; }",
    };
    for (const [how, body] of Object.entries(planted)) expect(bare(body), how).toEqual(["saveIt"]);
    expect(bare("const a = () => startTransition(async () => { await saveIt(1); await dropIt(2); await saveIt(3); });")).toEqual(["saveIt", "dropIt", "saveIt"]);
  });

  it("CONTROL: a press that is caught is left alone", () => {
    const good: Record<string, string> = {
      "in inWords": "const a = () => startTransition(async () => { const r = await inWords(() => saveIt(1), { not: 'Not created' }); });",
      "in inWords, through caughtUp": "const a = () => startTransition(async () => { const r = await inWords(async () => caughtUp(await saveIt(1))); });",
      "in run": "function A() { const { run } = useAction(); return <button onClick={() => run(() => saveIt(1))} />; }",
      "in run under another name": "function A() { const { run: act } = useAction({ refresh: true }); return <button onClick={() => act(() => saveIt(1))} />; }",
      "in a hook kept whole": "function A() { const pins = useAction(); return <button onClick={() => pins.run(() => saveIt(1))} />; }",
      "in a try": "const a = () => startTransition(async () => { try { await saveIt(1); } catch { setError('no'); } });",
      "several at once in a try": "const a = async () => { try { await Promise.all(ids.map((i) => saveIt(i))); } catch { setError('no'); } };",
      "before a catch": "const a = () => { saveIt(1).then(done).catch(() => setError('no')); };",
      "in a helper of the file's own": "const onRow = (id: string, press: () => Promise<void>) => startTransition(async () => { await inWords(async () => { await press(); return { ok: true }; }); }); const A = () => <button onClick={() => onRow('1', () => saveIt(1))} />;",
      "in a function only called from a try": "const send = async () => saveIt(1); const a = async () => { try { await send(); } catch { setError('no'); } };",
      "a type of the same name": "const a = (k: Kept) => k;",
      "in a seen press": "function A() { const seen = useSeenFigures(); return <button onClick={() => startTransition(async () => { await seen.press({ sent: {}, shown: {} }, (saw) => saveIt(saw)); })} />; }",
      "in a seen press, awaited inside its callback": "function A() { const seen = useSeenFigures(); const a = async () => seen.press({ sent: {}, shown: {} }, async (saw) => caughtUp(await saveIt(saw))); return <button onClick={a} />; }",
    };
    for (const [how, body] of Object.entries(good)) expect(bare(body), how).toEqual([]);
  });
});
