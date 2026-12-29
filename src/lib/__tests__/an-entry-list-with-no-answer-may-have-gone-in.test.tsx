import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the club answers to each of the two presses, set by the test. */
const club = vi.hoisted(() => ({
  check: (async () => ({ ok: true, rows: [] })) as () => Promise<unknown>,
  enter: (async () => ({})) as () => Promise<unknown>,
}));
// The real module under it: what a failed press reads from it (`unstable_rethrow`) is there too.
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/registration",
  redirect: () => {},
  notFound: () => {},
}));
function actionModule() {
  return new Proxy(
    {},
    {
      // Every action is there to be called: without this the mock has "no such export" the moment one is.
      has: () => true,
      get: (_t, key) =>
        key === "previewCsvSignups"
          ? () => club.check()
          : key === "importCsvSignups"
            ? () => club.enter()
            : typeof key === "string" && key !== "then"
              ? async () => ({ ok: true })
              : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/roster", actionModule);
vi.mock("@/app/actions/messaging", actionModule);
vi.mock("@/app/actions/event", actionModule);
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import type { CsvPreviewRow } from "@/app/actions/tournament";
import { RegistrationClient } from "@/components/RegistrationClient";
import { OPEN_DOORS } from "./field-doors";
import { act, pressable } from "./pressable";

/**
 * AN ENTRY LIST WHOSE ANSWER NEVER CAME BACK MAY HAVE GONE IN (Golf Product Lead, 24 Dec 2026, eleventh sheet, 6). The screen said
 * "nothing was added", and where only the answer was lost every player was in the field. Checking the list writes nothing, so that
 * press goes on saying so. What sending the list again does is C2-2 in `entries-say-who-has-no-member.audit.test.ts`.
 */
const LOST = "We did not hear back, so it may have gone in. Import the file again: anybody already in the field is skipped.";
const NOTHING_ADDED = "nothing was added";

const row = (at: number, name: string, skip: CsvPreviewRow["skip"] = null): CsvPreviewRow => ({
  row: at, name, email: "z…@example.invalid", handicapId: "", handicapLabel: "12.4", standing: "member", check: null, rosterName: "", skip, emailDropped: false, tee: "", teeCheck: null,
});
const THREE = [row(0, "zz-Tom Hale"), row(1, "zz-Ann Moss"), row(2, "zz-Lee Reed")];

type Screen = Awaited<ReturnType<typeof pressable>>;
let open: Screen | null = null;
// The screen reads its own address for the sign-up link.
beforeEach(() => void vi.stubGlobal("location", { origin: "https://example.invalid" }));
afterEach(() => {
  open?.close();
  open = null;
  vi.unstubAllGlobals();
});

const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

/** Entries, with a file chosen and the club's answer to it shown. */
async function chosen(published = false): Promise<Screen> {
  const s = await pressable(
    <RegistrationClient
      teesDoor={null}
      doors={OPEN_DOORS}
      confirmed={[]}
      waitlist={[]}
      pendingEntries={[]}
      locked={false}
      isAdmin
      roster={[]}
      underWay={published ? ["zz-April Medal is published."] : null}
      event={{
        name: "zz-April Medal", capacity: 32, status: "draft", regDeadline: "", regOpens: "", today: "2026-06-01",
        registrationOverride: null, inviteMessage: "Come and play", organizationName: "zz-Club", dates: "", course: "", city: "",
        registrationOpen: false, registrationApproval: "auto", requirePhone: false, registrationToken: "",
      }}
    />,
  );
  open = s;
  const aFile = { size: 40, arrayBuffer: async () => new TextEncoder().encode("name\nzz-Tom Hale\nzz-Ann Moss\nzz-Lee Reed").buffer };
  await s.fire(s.find("the file box", (n) => n.nodeName === "INPUT" && n.props.type === "file"), "onChange", { target: { files: [aFile] } });
  await settle();
  return s;
}

describe("the entry list, where no answer came back", () => {
  it("C2-1 three entries made and the answer dropped: it may have gone in, and never that nothing was added", async () => {
    let made = 0;
    club.check = async () => ({ ok: true, rows: THREE });
    club.enter = async () => {
      made += THREE.length;
      throw new TypeError("Failed to fetch");
    };
    const s = await chosen();
    s.press(s.button(/Import 3 players$/));
    await settle();
    expect(made, "the import was never sent").toBe(3);
    expect(s.text()).toContain(LOST);
    expect(s.text()).not.toContain(NOTHING_ADDED);
  });

  it("control: the check of the list writes nothing, and with no answer it still says nothing was added", async () => {
    club.check = async () => Promise.reject(new TypeError("Failed to fetch"));
    const s = await chosen();
    expect(s.text()).toContain("That file didn't go through. Check your connection and try again — nothing was added.");
    expect(s.text()).not.toContain(LOST);
  });
});

describe("another file chosen after one that was checked", () => {
  it("one that cannot be read: the first file's list is gone, and there is no Import to press beside the refusal", async () => {
    club.check = async () => ({ ok: true, rows: THREE });
    const s = await chosen();
    // CONTROL: the first file is on the screen, ready to go in.
    expect(s.button(/Import 3 players$/).props.disabled).toBeFalsy();
    const notText = { size: 4, arrayBuffer: async () => Uint8Array.from([0x50, 0x4b, 0, 0]).buffer };
    await s.fire(s.find("the file box", (n) => n.nodeName === "INPUT" && n.props.type === "file"), "onChange", { target: { files: [notText] } });
    await settle();
    expect(s.text()).toContain("That file could not be read as text, so nothing was imported.");
    expect(s.text()).not.toContain("Import 3 players");
    expect(s.text()).not.toContain("zz-Tom Hale");
  });
});

describe("Check the list, for a row on another player's email", () => {
  it("says why it is left out, and it is not one of the players to import. Control: one already in the field says that", async () => {
    club.check = async () => ({ ok: true, rows: [THREE[0], row(1, "zz-Sam Hale", "email-taken"), row(2, "zz-Lee Reed", "duplicate")] });
    const s = await chosen();
    const said = (at: number) => s.find(`row ${at}`, (n) => n.nodeName === "TR" && n.props["data-row"] === at).textContent;
    expect(said(1)).toContain("Email used by another player: left out");
    expect(said(1)).not.toContain("Already in the field");
    expect(said(2)).toContain("Already in the field: skipped");
    expect(s.button(/Import 1 player$/).props.disabled).toBeFalsy();
  });
});

/** Golf, 28 Dec 2026, on the entry files' correction pass: named before Import, and never "Already in the field" of somebody who is not. */
describe("Check the list, for lines left out on a number, on a mobile or as a line written twice, and two of a name on one number", () => {
  const on = (s: Screen, at: number) => s.find(`row ${at}`, (n) => n.nodeName === "TR" && n.props["data-row"] === at).textContent;
  it("each says its own reason on its row, and the sentence names the line", async () => {
    const rows = [
      { ...row(0, "zz-Tom Hale", "duplicate"), because: "number-on-list" },
      { ...row(1, "zz-Ann Moss", "duplicate"), because: "listed-twice" },
      { ...row(2, "zz-Lee Reed", "invalid"), because: "no-mobile" },
    ];
    club.check = async () => ({
      ok: true,
      rows,
      sameNumber: { count: 1, first: [{ line: 2, name: "zz-Tom Hale", cell: "" }], on: "member number" },
      noMobile: { count: 1, first: [{ line: 4, name: "zz-Lee Reed", cell: "" }] },
    });
    const s = await chosen();
    expect([0, 1, 2].map((at) => on(s, at)).join(" ")).not.toContain("Already in the field");
    expect(on(s, 0)).toContain("Left out: same number as another line of that name");
    expect(on(s, 1)).toContain("Left out: on this list twice");
    expect(on(s, 2)).toContain("Left out: no mobile");
    expect(s.text()).toContain("1 line will be left out, because another line or entry of that name has the same member number: line 2 (zz-Tom Hale). If it is a different person, put their own email on that line and choose the file again.");
    expect(s.text()).toContain("1 line will be left out because this club asks for a mobile: line 4 (zz-Lee Reed). Add the mobile to the file, or add zz-Lee Reed on Entries.");
  });

  it("a row left out for what Members holds says so and never that he is in the field; each sentence is there once, before the import", async () => {
    const SAID = ["zz first sentence", "zz second sentence"];
    club.check = async () => ({ ok: true, rows: [{ ...row(0, "zz-Tom Hale", "duplicate"), because: "withdrawn" }, { ...row(1, "zz-Ann Moss", "left-out"), because: "nothing-tells" }, THREE[2]], leftOutSaid: SAID });
    const s = await chosen();
    expect(on(s, 0)).toContain("Left out: that player has withdrawn");
    expect(on(s, 1)).toContain("Left out: nothing tells it apart from the entry of that name");
    expect([0, 1].map((at) => on(s, at)).join(" ")).not.toContain("Already in the field");
    for (const said of SAID) expect(s.text().split(said), said).toHaveLength(2);
  });

  it("a father and a son on one member number: a Check on each row, and the sentence once", async () => {
    const SAID = "zz-Tom Hale is on this list twice with member number 101, and Members has two people of that name and number. Both will be in the field. If they are one person, remove one on Entries.";
    club.check = async () => ({ ok: true, rows: [{ ...row(0, "zz-Tom Hale"), onOneNumber: true }, { ...row(1, "zz-Tom Hale"), onOneNumber: true }, THREE[2]], oneNumber: [SAID] });
    const s = await chosen();
    expect([0, 1, 2].map((at) => on(s, at).includes("Check: same name and member number as another line"))).toEqual([true, true, false]);
    expect(s.text().split(SAID)).toHaveLength(2);
    expect(s.button(/Import 3 players$/).props.disabled).toBeFalsy();
  });
});

/** Golf, 28 Dec 2026 ("A line with an email beside an entry with none, same name"), as she reads it before Import. */
describe("Check the list, for a line with an email and somebody of that name entered with none", () => {
  it("both will be in the field, until she makes him a guest: a guest has no email, and that sentence is gone", async () => {
    club.check = async () => ({ ok: true, rows: [{ ...THREE[0], besideOne: { line: 2, name: "zz-Tom Hale", cell: "", inField: true } }, THREE[1]] });
    const s = await chosen();
    const SAID = "zz-Tom Hale is on this list with an email, and a zz-Tom Hale with no email is already in the field. Both will be in the field. If they are one person, remove one on Entries.";
    expect(s.text()).toContain(SAID);
    s.press(s.find("Make guest, on Tom's row", (n) => n.nodeName === "BUTTON" && n.props["aria-label"] === "Make guest: zz-Tom Hale"));
    await settle();
    expect(s.text()).not.toContain("Both will be in the field");
    s.press(s.find("Make member, on Tom's row", (n) => n.nodeName === "BUTTON" && n.props["aria-label"] === "Make member: zz-Tom Hale"));
    await settle();
    expect(s.text()).toContain(SAID);
  });

  it("once the tournament is published an entry is withdrawn and not removed, and the sentence says so", async () => {
    club.check = async () => ({ ok: true, rows: [{ ...THREE[0], besideOne: { line: 2, name: "zz-Tom Hale", cell: "", inField: true } }, THREE[1]] });
    const s = await chosen(true);
    expect(s.text()).toContain("Both will be in the field. If they are one person, withdraw one on Entries.");
    expect(s.text()).not.toContain("remove one on Entries");
  });

  it("made a guest he has no email, so what turned on it is gone; what turns on his ID or his number stays", async () => {
    const about = { on: "handicap ID" as const, here: 12.4, there: 20.1 };
    for (const [why, on, stays] of [["emails", "email", false], ["apart", "email", false], ["apart", "handicap ID", true], ["another's", "handicap ID", true]] as const) {
      club.check = async () => ({ ok: true, rows: [{ ...THREE[0], besideOne: { line: 2, name: "zz-Tom Hale", cell: "", inField: true, about: { ...about, why, on } } }, THREE[1]] });
      const s = await chosen();
      expect(s.text(), `${why} ${on}`).toContain("plays off 20.1");
      s.press(s.find("Make guest, on Tom's row", (n) => n.nodeName === "BUTTON" && n.props["aria-label"] === "Make guest: zz-Tom Hale"));
      await settle();
      expect(s.text().includes("plays off 20.1"), `${why} ${on}`).toBe(stays);
      s.close();
    }
  });

  it("the same handicap ID: he is left out on his row, and named with where the email goes", async () => {
    club.check = async () => ({
      ok: true,
      rows: [row(0, "zz-Tom Hale", "email-not-added"), THREE[1]],
      emailNotAdded: { count: 1, first: [{ line: 2, name: "zz-Tom Hale", cell: "" }], on: "handicap ID", inField: true, emailBox: true },
    });
    const s = await chosen();
    expect(s.text()).toContain("Already entered: left out, and the email not added");
    expect(s.text()).toContain("zz-Tom Hale is already in the field (same handicap ID). The email will not be added: add it in the Email box beside the name, on Entries.");
    expect(s.button(/Import 1 player$/).props.disabled).toBeFalsy();
  });
});
