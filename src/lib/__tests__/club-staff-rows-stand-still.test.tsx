import { afterEach, describe, expect, it, vi } from "vitest";

/** The club's side of the screen: every door knocked on, and each answer held until the test gives it. */
const club = vi.hoisted(() => {
  const doors: unknown[][] = [];
  const held: ((answer: object) => void)[] = [];
  const door = (name: string) => (...sent: unknown[]) => {
    doors.push([name, ...sent]);
    return new Promise<object>((done) => held.push(done));
  };
  return { doors, held, door };
});

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/organization",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/organization", () => ({
  addOrganizationMember: club.door("add"),
  setOrganizationMemberRole: club.door("role"),
  removeOrganizationMember: club.door("remove"),
}));
vi.mock("@/app/actions/join", () => ({
  approveJoinRequest: club.door("approve"),
  declineJoinRequest: club.door("decline"),
  dismissNamesakeNotice: club.door("dismiss"),
}));

import { OrganizationAccess } from "@/components/OrganizationAccess";
import { OrgProfileProvider } from "@/components/OrgProfileProvider";
import { act, isShut, pressable, type Pressable } from "./pressable";

/**
 * IN THE CLUB SETTINGS ROOM A ROW THAT HAS BEEN ANSWERED KEEPS ITS PLACE (2 Jan 2027; design section 6, items 1 to 3).
 *
 * Two people asked to join. "Add them" on the first took her off the list, the second person's row came up under the thumb, and a second
 * tap on the same spot let in somebody nobody chose. The same with Decline, with Dismiss on a same-name notice, and with the roster's
 * removal. So, in the room, the row stays where it was with what was done written on it and no press, until the page is opened again.
 * With the room off the screen is today's, and the CONTROL rows say what today's does. The taps by place are
 * `e2e/club-settings-room.spec.ts`.
 */
type Given = Partial<Parameters<typeof OrganizationAccess>[0]>;
const ask = (id: string, name: string) => ({ id, name, email: `${name.slice(3).toLowerCase()}@example.invalid`, note: "" });
const ASKS = [ask("q1", "zz Ann"), ask("q2", "zz Ben")] as unknown as NonNullable<Given["asks"]>;
const NOTICES = [
  { id: "n1", words: "A club named zz Heath was set up in Leeds." },
  { id: "n2", words: "A club named zz Heath was set up in York." },
];
const person = (n: number, name: string, orgRole: string) => ({ email: `${name.slice(3).toLowerCase()}@example.invalid`, name, orgRole, memberId: `m${n}`, hasLogin: true, access: {} });
const STAFF = [person(1, "zz Cal", "admin"), person(2, "zz Dee", "admin"), person(3, "zz Eve", "owner")];
const screen = (more: Given = {}) => (
  <OrgProfileProvider kind="club">
    <OrganizationAccess
      report={{ events: [], people: STAFF } as unknown as Parameters<typeof OrganizationAccess>[0]["report"]}
      canEdit
      actorRole="owner"
      asks={[]}
      seats={3}
      clubName="zz Heath"
      room
      {...more}
    />
  </OrgProfileProvider>
);

let on: Awaited<ReturnType<typeof pressable>>;
const draw = async (page: Parameters<typeof pressable>[0]) => void (on = await pressable(page));
/** Every button that says this, from the top of the screen down: the order a thumb finds them in. */
const buttons = (says: string | RegExp): Pressable[] =>
  on.box.all().filter((n) => {
    const words = n.getAttribute("aria-label") ?? n.textContent;
    return n.nodeName === "BUTTON" && (typeof says === "string" ? words === says : says.test(words));
  });
/** The club answers the press that has waited longest. */
const answer = (a: object) =>
  act(async () => {
    club.held.shift()!(a);
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
const chooser = (name: string) => on.find(`the role for ${name}`, (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === `Role for ${name}`);
/** A finger (or, with 0, a key) on a control, as the page hears it: down through what stands round it, then the control's own press. */
function tap(n: Pressable, detail = 1): boolean {
  let stopped = false;
  const e = { detail, currentTarget: n, preventDefault: () => {}, stopPropagation: () => void (stopped = true) };
  const round: Pressable[] = [];
  for (let at: Pressable | null = n; at; at = at.parentNode) round.unshift(at);
  for (const at of round) if (!stopped) act(() => void (at.props.onClickCapture as ((e: unknown) => void) | undefined)?.(e));
  if (!stopped) act(() => void n.props.onClick?.(e));
  return !stopped;
}
/** The second press of "Add as Admin": the question's own, and only where the question is put. */
const yes = () => buttons(/Yes, add as Admin$/);

afterEach(async () => {
  // A press left unanswered is left unfinished in every later row.
  while (club.held.length > 0) await answer({ ok: true });
  on?.close();
  club.doors.length = 0;
});

describe("somebody asked to join, in the room", () => {
  it("Add on the first of two: her row stays, says what was done, and takes no second press", async () => {
    await draw(screen({ asks: ASKS }));
    expect(buttons("Add as Admin")).toHaveLength(2);
    on.press(buttons("Add as Admin")[0]);
    expect(club.doors, "Admin was given by one press").toEqual([]);
    on.press(yes()[0]);
    expect(club.doors).toEqual([["approve", "q1", "admin"]]);
    expect(buttons(/^Add as |^Decline$/).every(isShut), "a press is open while the club answers").toBe(true);

    await answer({ ok: true });
    expect(on.text(), "before the list has come back").toContain("zz Ann: added as Admin.");
    on.show(screen({ asks: [ASKS[1]] }));
    expect(on.text(), "once the list has come back without her").toContain("zz Ann: added as Admin.");
    expect(on.text()).toContain("Asked to join (1)");

    const [hers, his] = buttons("Add as Admin");
    expect(isShut(hers), "the first row's press is open again").toBe(true);
    expect(() => on.press(hers)).toThrow(/disabled/);
    expect(isShut(buttons("Decline")[0])).toBe(true);
    expect(club.doors, "the second tap reached the club").toHaveLength(1);
    expect(yes(), "her question still takes a press").toHaveLength(0);

    // The second person is still there to be answered, by presses meant for him.
    expect(isShut(his)).toBe(false);
    on.press(his);
    expect(club.doors, "Admin was given by one press").toHaveLength(1);
    on.press(yes()[0]);
    expect(club.doors.at(-1)).toEqual(["approve", "q2", "admin"]);
  });

  it("Admin asks first, by the address, under the row's presses; two taps on one spot send nothing", async () => {
    await draw(screen({ asks: ASKS }));
    expect(on.text()).not.toContain("as Admin?");
    on.press(buttons("Add as Admin")[0]);
    on.press(buttons("Add as Admin")[0]);
    expect(club.doors, "the press that asks also answered").toEqual([]);
    expect(on.text()).toContain("Add zz Ann (ann@example.invalid) as Admin?");
    expect(on.text()).toContain("zz Ann becomes an organizer on every tournament this club runs.");
    expect(on.text(), "the other person was asked about too").not.toContain("Add zz Ben");
    // From the top down: her Decline, her question, his Decline. The question is not among the row's own presses.
    expect(buttons(/^Decline$|Yes, add as Admin$/).map((b) => b.textContent.trim())).toEqual(["Decline", "Yes, add as Admin", "Decline"]);

    on.press(buttons("Cancel")[0]);
    expect(yes(), "Cancel left the question standing").toHaveLength(0);
    expect(club.doors).toEqual([]);
    expect(buttons("Add as Admin").map(isShut)).toEqual([false, false]);

    on.press(buttons("Add as Admin")[0]);
    on.press(yes()[0]);
    expect(club.doors).toEqual([["approve", "q1", "admin"]]);
    await answer({ ok: true });
    expect(on.text()).toContain("zz Ann: added as Admin.");
  });

  it("a question that opens moves the rows under it: for 0.6 s no row there takes a finger, a key is taken, and one withdrawn or put again holds nothing", async () => {
    vi.useFakeTimers();
    try {
      await draw(screen({ asks: ASKS }));
      const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
      expect(tap(buttons("Add as Admin")[0]), "the first press of a row that had not moved").toBe(true);
      expect(yes(), "CONTROL: the question never opened").toHaveLength(1);
      later(250);
      // Whatever came to stand where his press stood: her Yes, her Cancel, or his own row moved down.
      for (const under of [yes()[0], buttons("Cancel")[0], buttons("Add as Admin")[1], buttons("Decline")[1]]) {
        expect(tap(under), `${under.textContent.trim()} took a tap 250 ms after the rows moved`).toBe(false);
      }
      expect(club.doors, "a tap 250 ms after the rows moved reached the club").toEqual([]);
      expect(yes(), "a held tap withdrew her question").toHaveLength(1);
      expect(tap(buttons("Cancel")[0], 0), "a key chose Cancel by its name, and was held").toBe(true);
      expect(yes()).toHaveLength(0);

      // A second later it is somebody choosing what they see. A question withdrawn keeps its place and comes back into it: no row moves, so none is held.
      later(1000);
      expect(tap(buttons("Add as Admin")[0])).toBe(true);
      expect(yes()).toHaveLength(1);
      expect(tap(buttons("Cancel")[0]), "the question came back into its own place, and was held").toBe(true);
      expect(tap(buttons("Decline")[1]), "a question withdrawn moved no row, and his press was held").toBe(true);
      expect(club.doors).toEqual([["decline", "q2"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Member and Guest are one press, and choosing one withdraws the question", async () => {
    await draw(screen({ asks: ASKS }));
    on.press(buttons("Add as Admin")[0]);
    expect(yes()).toHaveLength(1);
    on.fire(chooser("zz Ann"), "onChange", { target: { value: "member" } });
    expect(yes(), "the question for Admin stands over a Member").toHaveLength(0);
    on.press(buttons("Add as Member")[0]);
    expect(club.doors).toEqual([["approve", "q1", "member"]]);
    await answer({ ok: true });

    on.fire(chooser("zz Ben"), "onChange", { target: { value: "guest" } });
    on.press(buttons("Add as Guest")[0]);
    expect(club.doors.at(-1)).toEqual(["approve", "q2", "guest"]);
    expect(on.text()).not.toContain("Add zz Ben");
  });

  it("the press says what it gives, and follows the chooser beside it", async () => {
    await draw(screen({ asks: ASKS }));
    on.fire(chooser("zz Ann"), "onChange", { target: { value: "member" } });
    expect(buttons("Add as Member")).toHaveLength(1);
    expect(buttons("Add as Admin"), "the other row changed with it").toHaveLength(1);
    on.press(buttons("Add as Member")[0]);
    expect(club.doors).toEqual([["approve", "q1", "member"]]);
    await answer({ ok: true });
    expect(on.text()).toContain("zz Ann: added as Member.");
  });

  it("it is not the screen's filled press", async () => {
    await draw(screen({ asks: ASKS }));
    for (const add of buttons("Add as Admin")) expect(add.getAttribute("class")).toBe("btn btn-secondary");
  });

  it("Decline on the first of two: the same", async () => {
    await draw(screen({ asks: ASKS }));
    on.press(buttons("Decline")[0]);
    expect(club.doors).toEqual([["decline", "q1"]]);
    await answer({ ok: true });
    on.show(screen({ asks: [ASKS[1]] }));
    expect(on.text()).toContain("zz Ann: declined.");
    expect(buttons("Decline").map(isShut)).toEqual([true, false]);
    expect(buttons("Add as Admin").map(isShut)).toEqual([true, false]);
  });

  it("the last one answered leaves the card where it was", async () => {
    await draw(screen({ asks: [ASKS[0]] }));
    on.press(buttons("Add as Admin")[0]);
    on.press(yes()[0]);
    await answer({ ok: true });
    on.show(screen({ asks: [] }));
    expect(on.text()).toContain("Asked to join (0)");
    expect(on.text()).toContain("zz Ann: added as Admin.");
  });

  it("a refusal holds nothing: it is said in her row, and she can still be answered", async () => {
    await draw(screen({ asks: ASKS }));
    on.press(buttons("Add as Admin")[0]);
    on.press(yes()[0]);
    await answer({ ok: false, error: "That request is no longer waiting for an answer." });
    expect(on.text()).toContain("That request is no longer waiting for an answer.");
    expect(on.text()).not.toContain("added as");
    expect(buttons("Add as Admin").map(isShut)).toEqual([false, false]);
  });

  it("CONTROL, the room off: today's words, today's filled press, and the row goes as the list comes back", async () => {
    await draw(screen({ asks: ASKS, room: false }));
    expect(buttons(/^Add as /)).toHaveLength(0);
    expect(buttons("Add them").map((b) => b.getAttribute("class"))).toEqual(["btn btn-primary", "btn btn-primary"]);
    on.press(buttons("Add them")[0]);
    expect(club.doors, "today's look asks nothing").toEqual([["approve", "q1", "admin"]]);
    await answer({ ok: true });
    on.show(screen({ asks: [ASKS[1]], room: false }));
    expect(on.text()).not.toContain("added as");
    expect(on.text()).not.toContain("zz Ann");
    expect(buttons("Add them")).toHaveLength(1);
  });
});

describe("a club of the same name, in the room", () => {
  it("Dismiss on the first of two: its row stays, says Dismissed, and takes no second press", async () => {
    await draw(screen({ namesakes: NOTICES }));
    on.press(buttons("Dismiss")[0]);
    expect(club.doors).toEqual([["dismiss", "n1"]]);
    await answer({ ok: true });
    on.show(screen({ namesakes: [NOTICES[1]] }));
    expect(on.text()).toContain("Dismissed.");
    expect(on.text()).toContain("Same name nearby (1)");
    const [first, second] = buttons("Dismiss");
    expect(isShut(first)).toBe(true);
    expect(() => on.press(first)).toThrow(/disabled/);
    on.press(second);
    expect(club.doors).toEqual([["dismiss", "n1"], ["dismiss", "n2"]]);
  });

  it("CONTROL, the room off: the row goes as the list comes back", async () => {
    await draw(screen({ namesakes: NOTICES, room: false }));
    on.press(buttons("Dismiss")[0]);
    await answer({ ok: true });
    on.show(screen({ namesakes: [NOTICES[1]], room: false }));
    expect(on.text()).not.toContain("Dismissed.");
    expect(buttons("Dismiss")).toHaveLength(1);
  });
});

describe("the roster, in the room", () => {
  const without = (email: string) => ({ events: [], people: STAFF.filter((p) => p.email !== email) }) as unknown as Parameters<typeof OrganizationAccess>[0]["report"];
  const rows = () => on.box.all().filter((n) => n.nodeName === "TR" && n.parentNode?.nodeName === "TBODY" && n.parentNode.parentNode?.getAttribute("class")?.includes("people-staff"));

  it("the first of three removed: the row stays and says Removed, its presses are gone, and the next one's are its own", async () => {
    await draw(screen());
    expect(rows()).toHaveLength(3);
    on.press(buttons("Remove from organization")[0]);
    // The question is asked in her own row, not over the next.
    expect(rows()[0].textContent).toContain("Remove them");
    expect(rows()[1].textContent).not.toContain("Remove them");
    on.press(buttons(/Remove them$/)[0]);
    expect(club.doors).toEqual([["remove", "m1"]]);
    await answer({ ok: true });
    on.show(screen({ report: without(STAFF[0].email) }));

    expect(rows(), "the row removed did not keep its place").toHaveLength(3);
    expect(rows()[0].textContent).toContain("zz Cal");
    // With its full stop, as "Dismissed." and "declined." end.
    expect(rows()[0].textContent).toContain("Removed.");
    expect(rows()[0].all().filter((n) => n.nodeName === "SELECT"), "a removed row still offers a role").toHaveLength(0);
    const [hers, next] = buttons("Remove from organization");
    expect(isShut(hers)).toBe(true);
    expect(() => on.press(hers)).toThrow(/disabled/);
    expect(club.doors, "the second tap reached the club").toHaveLength(1);

    on.press(next);
    expect(rows()[1].textContent).toContain("Remove them");
    on.press(buttons(/Remove them$/)[0]);
    expect(club.doors.at(-1)).toEqual(["remove", "m2"]);
  });

  it("CONTROL, the room off: the row goes as the list comes back", async () => {
    await draw(screen({ room: false }));
    on.press(buttons("Remove from organization")[0]);
    on.press(buttons(/Remove them$/)[0]);
    await answer({ ok: true });
    on.show(screen({ room: false, report: without(STAFF[0].email) }));
    expect(rows()).toHaveLength(2);
    expect(rows()[0].textContent).not.toContain("zz Cal");
  });
});
