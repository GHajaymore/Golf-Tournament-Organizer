import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { notFound, redirect } from "next/navigation";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { bareActionCalls } from "./bare-action-presses";
import { inWords, pressFailureWords, PRESS_CHECK, type PressFailure } from "@/lib/press-in-words";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";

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
  beforeEach(() => online(true));
  afterEach(() => vi.unstubAllGlobals());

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

  it("a club that cannot be reached either is no signal, whatever the phone believes", async () => {
    club("down");
    expect(await inWords(throws(lostAnswer()), { not: "Not created" })).toMatchObject({ failed: "no-signal", error: expect.stringMatching(/^Not created, because there is no signal\./) });
  });

  it("an answer lost on the way back is never called Not saved: it may have gone through", async () => {
    for (const answer of [{ signedIn: true, reaches: true }, "fault"] as const) {
      club(answer);
      const said = await inWords(throws(lostAnswer()), { not: "Not created" });
      expect(said).toMatchObject({ ok: false, failed: "lost" });
      expect((said as { error: string }).error).toContain("may already have gone through");
      expect((said as { error: string }).error).not.toMatch(/Not (?:created|saved)/);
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

  it("an event no longer there says so", async () => {
    club({ signedIn: true, reaches: false });
    expect(await inWords(throws(blanked()), { not: "Not opened", nothingTyped: true, event: "e1" })).toMatchObject({
      failed: "gone",
      error: expect.stringMatching(/^Not opened\. The event has been deleted, or you can no longer open it\./),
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

  it("every reason says what to do next, and only a press with something typed says it is kept", () => {
    const all: PressFailure[] = ["no-signal", "signed-out", "gone", "lost", "unknown"];
    for (const why of all) {
      const typed = pressFailureWords(why, { not: "Not saved" });
      const bare = pressFailureWords(why, { not: "Not saved", nothingTyped: true });
      for (const words of [typed, bare]) expect(words, why).toMatch(/Reload|[Pp]ress it again/);
      expect(bare, why).not.toMatch(/you (?:entered|typed)/);
    }
    for (const why of ["no-signal", "signed-out", "unknown"] as const) expect(pressFailureWords(why), why).toMatch(/still (?:on this screen|here)/);
  });
});

// ---- who still says nothing

/**
 * THE PRESSES STILL TO DO: calls of a server action with nothing in their own file catching them. This list only shrinks. Wrap the
 * press in `inWords` (or use `useAction().run`), say the refusal where the screen says its others, then lower the number or take the
 * line off. A few are held by a keeper in another file (a score card's `useCardSave` catches what `write` throws): they stay counted,
 * because nothing here can see that, and a number that is too high is the safe mistake.
 */
const STILL_BARE: Record<string, number> = {
  "src/components/AbsentPair.tsx": 1,
  "src/components/AccessClient.tsx": 3,
  "src/components/AnnouncementsClient.tsx": 3,
  "src/components/BracketClient.tsx": 2,
  "src/components/BracketFlights.tsx": 6,
  "src/components/BracketModePicker.tsx": 1,
  "src/components/BracketReports.tsx": 2,
  "src/components/CardImport.tsx": 1,
  "src/components/CardPhotoReader.tsx": 2,
  "src/components/CasualRoundPanel.tsx": 3,
  "src/components/ClearScores.tsx": 1,
  "src/components/ClubCalendar.tsx": 1,
  "src/components/ClubHandicapPanel.tsx": 2,
  "src/components/CommentaryPanel.tsx": 3,
  "src/components/CommitteeCorrection.tsx": 2,
  "src/components/ConfirmMatchResult.tsx": 1,
  "src/components/ContestSponsor.tsx": 1,
  "src/components/ContestsClient.tsx": 2,
  "src/components/CopyLastEvent.tsx": 1,
  "src/components/CourseCardCamera.tsx": 1,
  "src/components/CourseLibrary.tsx": 8,
  "src/components/CoursePicker.tsx": 3,
  "src/components/CourseSearch.tsx": 4,
  "src/components/CourseSetupPrompt.tsx": 1,
  "src/components/CreateFirstTournament.tsx": 2,
  "src/components/CupOtherPoints.tsx": 3,
  "src/components/CupTile.tsx": 1,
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
  "src/components/FlightBoard.tsx": 5,
  "src/components/FlightTeeSelect.tsx": 1,
  "src/components/FoursomeMaker.tsx": 6,
  "src/components/GolfTermsPicker.tsx": 1,
  "src/components/GroupScoring.tsx": 1,
  "src/components/GroupingControls.tsx": 1,
  "src/components/GuestEntryStaff.tsx": 2,
  "src/components/GuestLinkControls.tsx": 2,
  "src/components/HonoursBoard.tsx": 2,
  "src/components/InterestForm.tsx": 1,
  "src/components/KnockoutPlayByForm.tsx": 1,
  "src/components/LeagueDraw.tsx": 1,
  "src/components/LeagueSettings.tsx": 1,
  "src/components/LeaveClub.tsx": 1,
  "src/components/LifecycleBar.tsx": 4,
  "src/components/LocalePicker.tsx": 1,
  "src/components/LoginPanel.tsx": 6,
  "src/components/MatchTiebreakControl.tsx": 1,
  "src/components/MessagesClient.tsx": 9,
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
  "src/components/PlayClient.tsx": 5,
  "src/components/PlayMatchStep.tsx": 5,
  "src/components/PlaySettings.tsx": 3,
  "src/components/PlayerCard.tsx": 1,
  "src/components/PlayerLinkOpener.tsx": 1,
  "src/components/PlayerLinkPanel.tsx": 6,
  "src/components/PlayerSignOut.tsx": 1,
  "src/components/PlayoffDecision.tsx": 1,
  "src/components/PrizesClient.tsx": 7,
  "src/components/QualControl.tsx": 3,
  "src/components/RegisterClient.tsx": 3,
  "src/components/RegistrationClient.tsx": 13,
  "src/components/ReplacePlayer.tsx": 1,
  "src/components/ReportRecapEditor.tsx": 1,
  "src/components/ReportSettingsPanel.tsx": 1,
  "src/components/ResetPasswordForm.tsx": 1,
  "src/components/RosterClient.tsx": 2,
  "src/components/RosterPicker.tsx": 1,
  "src/components/RoundAllowance.tsx": 2,
  "src/components/RoundApproval.tsx": 4,
  "src/components/RoundAvailability.tsx": 1,
  "src/components/RoundClosedControl.tsx": 1,
  "src/components/RoundDeadlineControl.tsx": 1,
  "src/components/RoundExpiryBanner.tsx": 1,
  "src/components/RoundReadyCard.tsx": 1,
  "src/components/RoundTeamScoring.tsx": 6,
  "src/components/RoundVenue.tsx": 3,
  "src/components/ScoreEntryClient.tsx": 2,
  "src/components/ScoreImport.tsx": 2,
  "src/components/ScoringClient.tsx": 2,
  "src/components/SeasonPicker.tsx": 1,
  "src/components/SendResetLink.tsx": 1,
  "src/components/SetupQuestions.tsx": 1,
  "src/components/SideAllowanceRework.tsx": 1,
  "src/components/SideBetStart.tsx": 4,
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
  "src/components/courses/StandingTeesForm.tsx": 1,
  "src/components/create/CopyThisEvent.tsx": 1,
  "src/components/create/CreateEvent.tsx": 1,
  "src/components/create/CreateLimitCard.tsx": 1,
  "src/components/create/NamesakeAsk.tsx": 1,
  "src/components/event/RoundCodes.tsx": 1,
  "src/components/players/EntriesHowInCard.tsx": 1,
  "src/components/print/PlayerLinkSlips.tsx": 2,
  "src/components/print/PrintKitClient.tsx": 1,
  "src/components/rounds/AddRoundPanel.tsx": 1,
  "src/components/rounds/NextRoundTransition.tsx": 2,
  "src/components/rounds/RemoveWarning.tsx": 1,
  "src/components/rounds/RoundDeadlineField.tsx": 1,
  "src/components/rounds/RoundDeleteButton.tsx": 1,
  "src/components/rounds/RoundScoreInput.tsx": 1,
  "src/components/rounds/RoundSignUp.tsx": 1,
  "src/components/rounds/RoundsCard.tsx": 8,
  "src/components/rounds/StandingsOverCard.tsx": 1,
  "src/components/rounds/use-round-ctx.tsx": 11,
  "src/components/shell/AccountParts.tsx": 2,
};

/** Holding a screen a set-up press must never take away: none, ever. */
const DONE = ["src/components/EventSwitcher.tsx", "src/components/EventSetupClient.tsx", "src/components/launch/LaunchConfirm.tsx"];

const ROOT = process.cwd();
function clientFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" || name === "actions" ? [] : clientFiles(full);
    return /\.tsx?$/.test(name) ? [relative(ROOT, full).split("\\").join("/")] : [];
  });
}

describe("no new press is left with nothing catching it", () => {
  it("every client file holds at most the bare calls it is listed with", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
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
    const more = Object.entries(found).filter(([f, n]) => n > (STILL_BARE[f] ?? 0)).map(([f, n]) => `${f}: ${n}, listed ${STILL_BARE[f] ?? 0}`);
    expect(more, "a press that throws here takes the screen and what was typed: wrap it in inWords (src/lib/press-in-words.ts)").toEqual([]);
    expect(Object.keys(STILL_BARE).filter((f) => !(f in found)), "done, moved or deleted: take it off the list").toEqual([]);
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
    };
    for (const [how, body] of Object.entries(good)) expect(bare(body), how).toEqual([]);
  });
});
