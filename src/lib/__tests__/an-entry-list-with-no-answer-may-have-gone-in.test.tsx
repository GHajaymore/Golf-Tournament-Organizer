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
async function chosen(): Promise<Screen> {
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
