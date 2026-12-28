import { afterEach, describe, expect, it, vi } from "vitest";
import { dayAsDate } from "@/lib/deadline";
import { entriesOpen, formatDeadline } from "@/lib/registration";
import {
  CLOSING_DAY_PASSED,
  NO_CLOSING_DATE,
  closeIsTheJob,
  entriesAnswer,
  entriesDetail,
  foldsAfterPublishing,
  linkStandsAbove,
  termsOffered,
  withdrawnTitle,
} from "../entries-terms";

/**
 * THE ENTRIES LINE, CUSTOMISE AND THE THREE FOLDS (S3 of K7, piece E5): the hard cases, written before the pieces were.
 *
 * Whether entries are open is `entriesOpen`'s answer and nobody else's; what is here is how the room's one line reads it, when
 * the public link stands above Customise, and which folds a published event has. The day is the CLUB's, told: no row here lets
 * the machine's clock answer.
 */

const FIRST_DAY = "2027-01-16";
const CLOSES = "2027-01-15";
const told = (today: string, over: Partial<Parameters<typeof entriesOpen>[0]> = {}) =>
  entriesOpen({ registrationOpen: true, eventStatus: "draft", deadline: CLOSES, opens: "", capacity: 60, confirmedCount: 38, override: null, now: dayAsDate(today), locale: "en-US", ...over });
const line = (today: string, over: Partial<Parameters<typeof entriesOpen>[0]> = {}) => {
  const entries = told(today, over);
  const deadline = over.deadline ?? CLOSES;
  const capacity = over.capacity ?? 60;
  return { entries, answer: entriesAnswer(entries, deadline, "en-US"), detail: entriesDetail(entries, { deadline, startOn: FIRST_DAY, capacity }), job: closeIsTheJob(entries, deadline) };
};

afterEach(() => vi.useRealTimers());

describe("the Entries line", () => {
  it("open with a closing day ahead: 'Open until' the day, its source and the field under it, and closing is not the job", () => {
    const row = line("2027-01-04");
    expect(row.answer).toBe(`Open until ${formatDeadline(CLOSES, "en-US")}`);
    expect(row.answer).toMatch(/15/);
    expect(row.detail).toBe("The day before the first day · field of 60");
    expect(row.job).toBeNull();
  });

  it("a closing day of their own has no source it never had; an open field is said in words", () => {
    expect(line("2027-01-04", { deadline: "2027-01-10" }).detail).toBe("field of 60");
    expect(line("2027-01-04", { capacity: 0 }).detail).toBe("The day before the first day · unlimited field");
  });

  it("NO CLOSING DAY: it says so, and closing them is the room's job", () => {
    const row = line("2027-01-04", { deadline: "" });
    expect(row.answer).toBe("Open, with no closing date");
    expect(row.detail).toBe("field of 60");
    expect(row.job).toBe(NO_CLOSING_DATE);
  });

  it("THE CLOSING DAY IS TODAY AT THE CLUB AND TOMORROW ON THE SERVER: entries are open, because the day is the club's", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-16T03:00:00Z"));
    const row = line(CLOSES);
    expect(row.entries.open).toBe(true);
    expect(row.answer).toBe(`Open until ${formatDeadline(CLOSES, "en-US")}`);
    expect(row.job).toBeNull();
  });

  it("(control) the day after at the club they are closed, whatever the server's clock says", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-15T03:00:00Z"));
    const row = line("2027-01-16");
    expect(row.entries.open).toBe(false);
    expect(row.answer).toBe("Closed");
    expect(row.detail).toContain("Reopen entries");
    expect(row.job).toBeNull();
  });

  it("kept open past the closing day: the line says which, and closing them is the job", () => {
    const row = line("2027-01-16", { override: false });
    expect(row.entries.open).toBe(true);
    expect(row.answer).toBe("Extended");
    expect(row.job).toBe(CLOSING_DAY_PASSED);
  });

  it("THE FIELD FULL: still open until the day, and the line says where the next entry goes", () => {
    const row = line("2027-01-04", { confirmedCount: 60 });
    expect(row.answer).toBe(`Open until ${formatDeadline(CLOSES, "en-US")}`);
    expect(row.detail).toContain("All 60 places taken; further entries join the waitlist.");
  });

  it("closed by the organizer, not yet opened, and finished are said in the rule's own words", () => {
    expect(line("2027-01-04", { override: true }).answer).toBe("Closed");
    expect(line("2027-01-04", { registrationOpen: false }).answer).toBe("Not open");
    const finished = line("2027-01-20", { eventStatus: "completed" });
    expect(finished.answer).toBe("Closed");
    expect(finished.detail).toContain("This tournament has finished.");
    expect(finished.job).toBeNull();
  });
});

describe("who is offered Change", () => {
  const open = told("2027-01-04");
  const finished = told("2027-01-20", { eventStatus: "completed" });
  it("an Organizer, while anything inside can be pressed", () => {
    expect(termsOffered({ entries: open, locked: false, isAdmin: true, archived: false })).toBe(true);
    expect(termsOffered({ entries: open, locked: true, isAdmin: true, archived: false })).toBe(true);
    expect(termsOffered({ entries: finished, locked: false, isAdmin: true, archived: false })).toBe(true);
  });
  it("A HELPER may still close and open entries, so she keeps it while that press exists, and not after", () => {
    expect(termsOffered({ entries: open, locked: false, isAdmin: false, archived: false })).toBe(true);
    expect(termsOffered({ entries: finished, locked: false, isAdmin: false, archived: false })).toBe(false);
  });
  it("A FINISHED TOURNAMENT whose field is fixed, and an archived one, offer nothing", () => {
    expect(termsOffered({ entries: finished, locked: true, isAdmin: true, archived: false })).toBe(false);
    expect(termsOffered({ entries: open, locked: false, isAdmin: true, archived: true })).toBe(false);
  });
});

describe("the public link's place", () => {
  const open = told("2027-01-04");
  it("NOBODY IN AND ENTRIES OPEN: above Customise, so no journey gains a press", () => {
    expect(linkStandsAbove({ nobodyIn: true, entries: open, link: "/register/zz" })).toBe(true);
  });
  it("(controls) never above with somebody in, with entries closed, or with no link to show", () => {
    expect(linkStandsAbove({ nobodyIn: false, entries: open, link: "/register/zz" })).toBe(false);
    expect(linkStandsAbove({ nobodyIn: true, entries: told("2027-01-04", { override: true }), link: "/register/zz" })).toBe(false);
    expect(linkStandsAbove({ nobodyIn: true, entries: told("2027-01-04", { registrationOpen: false }), link: "" })).toBe(false);
  });
});

describe("the folds after publishing", () => {
  it("BEFORE PUBLISHING there are none", () => {
    expect(foldsAfterPublishing({ published: false, withdrawn: 2, withdrawnOpen: false })).toEqual([]);
  });
  it("NOBODY WITHDRAWN: no empty fold", () => {
    expect(foldsAfterPublishing({ published: true, withdrawn: 0, withdrawnOpen: false })).toEqual(["ruling", "changes"]);
  });
  it("one and several withdrawn: the fold says how many", () => {
    expect(foldsAfterPublishing({ published: true, withdrawn: 1, withdrawnOpen: false })).toEqual(["withdrawn", "ruling", "changes"]);
    expect(withdrawnTitle(1)).toBe("Withdrawn (1)");
    expect(withdrawnTitle(2)).toBe("Withdrawn (2)");
  });
  it("the last one put back while the fold is open: it stays, so what Put back did is still said", () => {
    expect(foldsAfterPublishing({ published: true, withdrawn: 0, withdrawnOpen: true })).toEqual(["withdrawn", "ruling", "changes"]);
  });
});
