import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * THE THREE CLOCKS SPEAK THE CLUB'S LANGUAGE IN THE CLUB'S ZONE (international slice S5, F23).
 *
 * "Due in" on the pace panel, "checked at" on the guest's waiting card and "since" on the suspend-play banner each
 * used to hand `formatClock` an `undefined` locale, which is the DEVICE's language: a phone set to Arabic read
 * "1:05 م" on an English club's screen. The waiting card and the banner also drew the phone's zone.
 *
 * Worked from the clock, not from the code's route: 04:05 UTC on 11 Dec 2026 is 13:05 in Seoul (UTC+9, no
 * daylight time), 17:05 in Auckland (NZDT, UTC+13) and 23:05 on the 10th in Toronto (EST, UTC-5). A machine in any
 * of those would agree with one line, so each is asked from a club in a different place than the machine.
 *
 * Break-it (each seen red): pass `undefined` for the locale in each helper (the Korean words and German 24-hour
 * clock disappear); drop `timeZone` from the waiting stamp or the banner (the machine's zone shows); stop the
 * server halves passing the club's locale and zone down.
 */

const AT = new Date("2026-12-11T04:05:00Z");

const club = vi.hoisted(() => ({ locale: "ko-KR", zone: "Asia/Seoul" }));
vi.mock("@/lib/services/organization", () => ({ formattingForEvent: async () => ({ locale: club.locale, currency: "KRW" }) }));
vi.mock("@/lib/services/club-clock", () => ({ zoneOfEvent: async () => club.zone }));
vi.mock("@/lib/page-helpers", () => ({ requirePlayerViewer: async () => ({ name: "", eventId: "e", guest: { passId: "p", version: 1, playerId: "x", eventId: "e", status: "pending" } }) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/actions/play-status", () => ({ resumePlay: async () => {}, suspendPlay: async () => {} }));
const seen = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
// The real module with only the card swapped for a recorder, so `waitingStamp` stays the real one.
vi.mock("@/components/GuestWaitingCardView", async (original) => ({
  ...(await original<typeof import("@/components/GuestWaitingCardView")>()),
  GuestWaitingCardView: (p: Record<string, unknown>) => {
    seen.props = p;
    return null;
  },
}));

import { waitingStamp } from "@/components/GuestWaitingCardView";
import { suspendedSince } from "@/components/PlayStatusControl";
import { clock as paceClock } from "@/components/PaceOfPlay";
import { GuestWaitingCard } from "@/components/GuestWaitingCard";
import { LOCALES, formatClock } from "@/lib/domain/locale";

describe("the three clocks", () => {
  beforeEach(() => {
    seen.props = null;
    club.locale = "ko-KR";
    club.zone = "Asia/Seoul";
  });

  it("the suspend banner writes Seoul's 13:05 the Korean way, in Seoul, and Auckland's 17:05 the German way", () => {
    expect(suspendedSince(AT.toISOString(), "ko-KR", "Asia/Seoul")).toMatch(/^오후 1:05$/);
    expect(suspendedSince(AT.toISOString(), "de-DE", "Pacific/Auckland")).toBe("17:05");
    // Toronto, the evening before: the zone is the club's, whatever the machine's is.
    expect(suspendedSince(AT.toISOString(), "en-CA", "America/Toronto")).toMatch(/^11:05/);
  });

  it("the pace panel's due time is the club's wall minutes written the club's way", () => {
    const minute = 13 * 60 + 5;
    expect(paceClock(minute, "ko-KR")).toBe("오후 1:05");
    expect(paceClock(minute, "de-DE")).toBe("13:05");
    expect(paceClock(null, "de-DE"), "no time is no text (control)").toBe("");
  });

  it("the waiting card's stamp is the club's way and the club's zone", () => {
    expect(waitingStamp(AT, "ko-KR", "Asia/Seoul")).toMatch(/^오후 01:05$/);
    expect(waitingStamp(AT, "de-DE", "Pacific/Auckland")).toBe("17:05");
    // A club that has not said its zone falls back to the machine's own, as everywhere else: still a time, not a throw.
    expect(waitingStamp(AT, "de-DE", "")).toMatch(/^\d{2}:\d{2}$/);
  });

  it("the waiting card asks the platform directly, and writes what every other clock would for every language offered", () => {
    expect(LOCALES.length).toBeGreaterThan(10);
    for (const { tag } of LOCALES) expect(waitingStamp(AT, tag, "Asia/Seoul"), tag).toBe(formatClock(AT, tag, { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" }));
  });

  it("the waiting card's server half hands the club's locale and zone down", async () => {
    renderToStaticMarkup(await GuestWaitingCard({ eventName: "zz Spring Outing", dates: "" }));
    expect(seen.props).toMatchObject({ locale: "ko-KR", zone: "Asia/Seoul" });
    club.locale = "de-DE";
    club.zone = "Pacific/Auckland";
    renderToStaticMarkup(await GuestWaitingCard({ eventName: "zz Spring Outing", dates: "" }));
    expect(seen.props).toMatchObject({ locale: "de-DE", zone: "Pacific/Auckland" });
  });
});
