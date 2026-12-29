import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * EVERY STATUS PRESS SAYS WHICH TOURNAMENT ITS SCREEN SHOWS (F2, 8 Dec).
 *
 * `setEventStatus` refuses a move whose shown id is not the session's tournament
 * (`a-status-press-moves-the-shown-tournament.audit.test.ts`). That only protects
 * the organizer if the card sends the id of the tournament it DREW: a press sending
 * nothing is refused as out of date (closed, but every Complete and Reopen broken),
 * and a press sending something read at press time from the session would agree with
 * the cookie and defeat the check. So the card's every call passes its `eventId`
 * prop first, and the dashboard hands it the id of the event it rendered.
 */
describe("Complete and Reopen send the tournament on screen", () => {
  // The presses are in their one place since K7 piece H4 (`useStatusMoves`): the status card, Home's Dock and More all ask it.
  const bar = readSource("src/components/launch/useStatusMoves.tsx");
  const calls = [...bar.matchAll(/setEventStatus\(([^)]*)\)/g)].map((m) => m[1]);

  it("the card calls the status action from every dialog, and each call passes the card's own eventId first", () => {
    // The press, the unplayed-rounds question, the free plan's notice and the confirm dialog.
    expect(calls.length, "the card's status presses were not found").toBeGreaterThanOrEqual(4);
    for (const args of calls) expect(args, `setEventStatus(${args})`).toMatch(/^eventId,\s/);
  });

  it("the dashboard hands the card the id of the tournament it rendered", () => {
    const page = readSource("src/app/(app)/dashboard/page.tsx");
    const card = page.slice(page.indexOf("<LifecycleBar"), page.indexOf("/>", page.indexOf("<LifecycleBar")));
    expect(card.length).toBeGreaterThan(20);
    expect(card).toMatch(/\beventId=\{event\.id\}/);
    // ...and the status card hands the one path that id, as the new Home's Dock and More are handed it by the page.
    expect(readSource("src/components/LifecycleBar.tsx")).toContain("useStatusMoves({ eventId, name: summary.name,");
    expect(bar).toContain("const { eventId } = x;");
    expect(page).toContain("? { eventId: event.id, name: event.name,");
    for (const part of ["<HomeMore more={homeMoreSays} facts={moveFacts} />", "final={finalMove} moves={moveFacts} />"]) expect(page).toContain(part);
  });

  it("CONTROL: a call without the id, and a card without the prop, are seen", () => {
    expect("status, true".match(/^eventId,\s/)).toBeNull();
    expect("<LifecycleBar status={s} isAdmin".match(/\beventId=\{event\.id\}/)).toBeNull();
  });
});
