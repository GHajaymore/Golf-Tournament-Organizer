import { describe, it, expect } from "vitest";
import { paceOfPlay, playedOnClubToday, clubMinuteAsWallClock } from "@/lib/domain/pace";
import { readSource } from "./source";

/**
 * PACE OF PLAY ASKS THE CLUB'S CLOCK (2026-12-08). The panel used to take "today" and
 * "now" from the viewer's device, so a secretary, a county official or the owner
 * watching from another time zone saw it vanish, or every group hours behind.
 *
 * Worked by hand, not by the code's route: Pacific/Auckland is UTC+13 in December
 * (NZDT), Pacific/Honolulu is UTC-10. The instant 2026-12-08T20:50Z is 09:50 on the
 * 9th at Auckland and 10:50 on the 8th at Honolulu; a device on UTC reads 20:50 on the 8th.
 */
const GROUP = (time: string, thru = 0) => [{ name: "G1", time, size: 4, thru }];
const run = (playedOn: string, zone: string, now: Date, time: string, thru = 0) =>
  paceOfPlay({ playedOn, holes: 18, paceMinutes: 0, groups: GROUP(time, thru), zone, now })[0];

describe("pace of play is the club's day and the club's minutes", () => {
  it("Auckland, device a day behind: the round is today, and a group off at 9:10 is 40 minutes out", () => {
    const now = new Date("2026-12-08T20:50:00Z"); // 09:50 on the 9th at the club; the 8th on a UTC device
    expect(playedOnClubToday("2026-12-09", "Pacific/Auckland", now)).toBe(true);
    expect(playedOnClubToday("2026-12-08", "Pacific/Auckland", now)).toBe(false);
    // 40 minutes out, 14.17 a hole: thru 2 is on pace (three holes' time is 42.5), not "not started" or hours behind.
    expect(run("2026-12-09", "Pacific/Auckland", now, "9:10 AM", 2).state).toBe("on-pace");
    // Thru 0 at 40 minutes (inside three holes' time, so still measured): 40 - 14.17 = 25 behind.
    expect(run("2026-12-09", "Pacific/Auckland", now, "9:10 AM", 0)).toMatchObject({ state: "out-of-position", behind: 25 });
    // Off 8:30, 80 minutes out, thru 2: 80 - 42.5 = 37 behind.
    expect(run("2026-12-09", "Pacific/Auckland", now, "8:30 AM", 2)).toMatchObject({ state: "out-of-position", behind: 37 });
  });

  it("Honolulu, device a day ahead: the round is today, and 8:10 is 160 minutes out at 10:50", () => {
    const now = new Date("2026-12-08T20:50:00Z"); // 10:50 on the 8th at the club; a device in Auckland reads the 9th
    expect(playedOnClubToday("2026-12-08", "Pacific/Honolulu", now)).toBe(true);
    expect(playedOnClubToday("2026-12-09", "Pacific/Honolulu", now)).toBe(false);
    expect(run("2026-12-08", "Pacific/Honolulu", now, "8:10 AM", 18).state).toBe("finished");
    // Thru 11 at 160 minutes: twelve holes' time is 170, so on pace (a device in Auckland would say not started or overdue).
    expect(run("2026-12-08", "Pacific/Honolulu", now, "8:10 AM", 11).state).toBe("on-pace");
  });

  it("the same group is not-started before the club's tee time even when the device's hour is later", () => {
    // 20:50Z is 09:50 at Auckland: a 10:30 group has not gone, though 20:50 on a UTC device is long past 10:30.
    expect(run("2026-12-09", "Pacific/Auckland", new Date("2026-12-08T20:50:00Z"), "10:30 AM").state).toBe("not-started");
  });

  it("due in is the club's wall clock: tee 9:10 plus 255 minutes is 13:25 at the club", () => {
    const r = run("2026-12-09", "Pacific/Auckland", new Date("2026-12-08T20:50:00Z"), "9:10 AM", 2);
    const due = clubMinuteAsWallClock(r.dueMinute as number);
    expect([due.getUTCHours(), due.getUTCMinutes()]).toEqual([13, 25]);
  });

  it("a club with no zone keeps the machine's own wall clock, as clubWallClock does", () => {
    const now = new Date(2026, 11, 8, 9, 50);
    expect(playedOnClubToday("2026-12-08", "", now)).toBe(true);
    expect(run("2026-12-08", "", now, "9:10 AM", 2).state).toBe("on-pace");
  });
});

describe("neither the rule nor the panel reads the device's date or hour", () => {
  const bad = /\.(getFullYear|getMonth|getDate|getDay|getHours|getMinutes)\s*\(|new Date\(\s*\d/;
  for (const file of ["src/lib/domain/pace.ts", "src/components/PaceOfPlay.tsx"]) {
    it(`${file}`, () => {
      const src = readSource(file);
      const hits = src.split("\n").filter((l) => bad.test(l));
      // The one allowed line is the panel's "does the device read a different clock" comparison.
      const allowed = file.endsWith("PaceOfPlay.tsx") ? hits.filter((l) => !/now\.getHours\(\) \* 60 \+ now\.getMinutes\(\)/.test(l)) : hits;
      expect(allowed).toEqual([]);
    });
  }

  it("CONTROL: the pattern does see a device-local date", () => {
    expect(bad.test("const d = `${now.getFullYear()}`")).toBe(true);
    expect(bad.test("now.getHours()")).toBe(true);
  });

  it("the panel and the service hand the club's zone through", () => {
    expect(readSource("src/components/PaceOfPlay.tsx")).toMatch(/playedOnClubToday\(r\.playedOn, r\.zone, now\)/);
    expect(readSource("src/lib/services/pace.ts")).toMatch(/zoneOfEvent\(eventId\)/);
  });
});
