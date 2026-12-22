import type { Request } from "@playwright/test";
import { test, expect, type Locator, type Page } from "./coverage";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { prizesCard, savedBeforeReload } from "./save-settled";

/**
 * THE PHONE IS TURNED WHILE A PRIZE AMOUNT IS BEING TYPED.
 *
 * Journey: set up an event (the prize list). The prize list is on the page twice, one prize a row for a phone held upright and a
 * table over 640 px, and one of them is shown. Turning the phone hides the box somebody is typing in and shows the other one. The
 * first box is hidden, not left, and browsers differ on whether the page is told, so this is asked of each engine.
 *
 * What the organizer must see afterwards, whatever the browser did: the amount they typed, in the box in front of them, either
 * stored or plainly not stored yet. Never the old amount as if nothing had been typed, and never the old amount sent when they tap
 * that box and leave it. Every prize here starts at 30, so a 30 on the screen or in a save is always the old one.
 *
 * WHAT IT CANNOT SEE: a real phone's keyboard going down and its own turning animation. A browser of the same engine is resized.
 * Its own club and event, invented names, dropped in a `finally`.
 */

// WebKit: a save the service worker sends never meets `page.route`, so nothing would be held or lost (docs/claude/e2e-traps.md).
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const OLD = 30;
const TYPED = 45;

type Held = "upright" | "sideways";
const SCREEN: Record<Held, { width: number; height: number }> = {
  upright: { width: 393, height: 851 },
  sideways: { width: 851, height: 393 },
};
const WAYS: ReadonlyArray<{ from: Held; to: Held }> = [
  { from: "upright", to: "sideways" },
  { from: "sideways", to: "upright" },
];

/** A save whose answer never came: the club may hold it or not, and the words say so. */
const NOT_KNOWN_TO_BE_SAVED = /may already have gone through|whether this went through|may not have (?:gone through|saved)/i;

class PrizeInHand {
  /** Every amount the phone sent for this prize, the oldest first, and how many of those saves are over (answered or lost). */
  readonly sent: number[] = [];
  private over = 0;

  constructor(
    readonly page: Page,
    readonly category: string,
    readonly prizeId: string,
  ) {
    page.on("request", (r) => {
      if (this.isSave(r)) this.sent.push(Number(/"amount":\s*(-?[\d.]+)/.exec(r.postData() ?? "")?.[1] ?? Number.NaN));
    });
    const done = (r: Request) => {
      if (this.isSave(r)) this.over += 1;
    };
    page.on("requestfinished", done);
    page.on("requestfailed", done);
  }

  isSave(r: Request): boolean {
    return r.method() === "POST" && (r.postData() ?? "").includes(this.prizeId);
  }

  private get main(): Locator {
    return this.page.locator("main");
  }

  /** The box in front of the person: of the two on the page, the one that is shown. */
  get box(): Locator {
    return this.main.getByLabel(`Amount for ${this.category}`).locator("visible=true");
  }

  /** The box of one layout: the phone's list, or the wide table. */
  private boxOf(held: Held): Locator {
    const layout = held === "upright" ? this.main.getByRole("list", { name: "Prizes", exact: true }) : this.main.getByRole("table");
    return layout.getByLabel(`Amount for ${this.category}`);
  }

  /** The words on the prize's own line that its amount may not be saved. A hidden layout's words are not found by role. */
  get notSavedWords(): Locator {
    return this.main.getByRole("alert").filter({ hasText: NOT_KNOWN_TO_BE_SAVED });
  }

  async open(held: Held): Promise<void> {
    await this.page.setViewportSize(SCREEN[held]);
    await this.page.goto(`/prizes?bust=${Date.now()}`);
    await this.isHeld(held);
    await expect(this.box, "the prize list does not open on the stored amount").toHaveValue(String(OLD));
    await live(this.box, "the amount box");
  }

  async turn(to: Held): Promise<void> {
    await this.page.setViewportSize(SCREEN[to]);
    await this.isHeld(to);
  }

  /** CONTROL: the phone really is held this way, and the other layout's box is really the one that is hidden. */
  private async isHeld(held: Held): Promise<void> {
    await expect.poll(() => this.page.evaluate(() => window.innerWidth > 640), { message: `CONTROL: the screen is not ${held}` }).toBe(held === "sideways");
    await expect(this.boxOf(held), `CONTROL: the ${held} layout is not the one shown`).toBeVisible({ timeout: 20_000 });
    await expect(this.boxOf(held === "upright" ? "sideways" : "upright"), "CONTROL: both layouts are shown, so nothing is hidden by a turn").toBeHidden();
  }

  /** Types an amount over what the box holds, and stays in the box. */
  async type(amount: number): Promise<void> {
    await this.box.click();
    await this.box.fill("");
    await this.box.pressSequentially(String(amount));
    await expect(this.box).toHaveValue(String(amount));
    await expect(this.box, "CONTROL: the box was left before the phone was turned").toBeFocused();
  }

  async leave(): Promise<void> {
    await this.box.press("Tab");
  }

  async tapAndLeave(): Promise<void> {
    await this.box.click();
    await this.leave();
  }

  /** Every save has its whole answer, and the screen has finished with it. */
  async atRest(): Promise<void> {
    await savedBeforeReload(prizesCard(this.page));
    await expect.poll(() => this.sent.length - this.over, { timeout: 20_000, message: "a save has no answer yet" }).toBe(0);
  }

  async stored(): Promise<number> {
    return (await rf.prisma.prize.findUniqueOrThrow({ where: { id: this.prizeId } })).amount;
  }

  async shows(amount: number, when: string): Promise<void> {
    await expect(this.box, `${when}: the box in front of the person does not show the ${amount} they typed`).toHaveValue(String(amount), { timeout: 20_000 });
  }

  /** The amount is in the box in front of the person, and it is stored, or still being typed there, or said not to be saved. */
  async showsAndIsTrue(amount: number, when: string): Promise<void> {
    await this.shows(amount, when);
    const SILENT = "shown, not stored, and nothing says so";
    await expect
      .poll(
        async () => {
          if ((await this.stored()) === amount) return "stored";
          if (await this.box.evaluate((el) => el.ownerDocument.activeElement === el)) return "still being typed";
          return (await this.notSavedWords.count()) > 0 ? "said not to be saved" : SILENT;
        },
        { timeout: 20_000, message: `${when}: the ${amount} is on the screen as if it were stored, and it is not` },
      )
      .not.toBe(SILENT);
  }

  /** Only what was typed may ever be sent. The old amount was never typed, so a save of it is the screen's own mistake. */
  onlySent(...typed: number[]): void {
    expect(
      this.sent.filter((amount) => !typed.includes(amount)),
      `an amount nobody typed was sent (typed ${typed.join(", ")}; sent ${this.sent.join(", ")})`,
    ).toEqual([]);
  }

  /**
   * The rest of the visit, the same every time: the box in front of the person is tapped and left as it is, the phone is turned back,
   * that box is tapped and left too, and the page is loaded again. The amount typed last is stored, and shown throughout.
   */
  async endsStored(amount: number, back: Held, ...typedBefore: number[]): Promise<void> {
    await this.tapAndLeave();
    await this.atRest();
    await this.shows(amount, "tapped and left");
    await expect.poll(() => this.stored(), { timeout: 20_000, message: `the ${amount} typed was never stored` }).toBe(amount);

    await this.turn(back);
    await this.shows(amount, "turned back");
    await this.tapAndLeave();
    await this.atRest();
    await this.shows(amount, "turned back, tapped and left");
    expect(await this.stored(), "the box the phone was turned back to stored something else").toBe(amount);
    await expect(this.notSavedWords, "the amount is stored and the line still says it may not be").toHaveCount(0);
    this.onlySent(...typedBefore, amount);

    await savedBeforeReload(prizesCard(this.page));
    await this.page.reload();
    await this.shows(amount, "loaded again");
  }

  /** Every save waits here until it is let go. */
  async holdSaves(): Promise<() => void> {
    let letGo = () => {};
    const held = new Promise<void>((done) => (letGo = done));
    await this.page.route("**/prizes**", async (route) => {
      if (this.isSave(route.request())) await held;
      await route.fallback();
    });
    return letGo;
  }

  /** The first save gets no answer; `reachesTheClub` says whether the club stored it all the same. The next ones are answered. */
  async loseFirstAnswer(reachesTheClub: boolean): Promise<void> {
    let lost = false;
    await this.page.route("**/prizes**", async (route) => {
      if (lost || !this.isSave(route.request())) return route.fallback();
      lost = true;
      if (reachesTheClub) await route.fetch();
      await route.abort("connectionreset");
    });
  }
}

let walks = 0;
/** One organizer, one prize of 30, the phone held `from`, and then turned `to` by the body. Each runs both ways round. */
function walk(title: string, body: (prize: PrizeInHand, way: { from: Held; to: Held }) => Promise<void>) {
  for (const way of WAYS) {
    const n = ++walks;
    test(`${title}, the phone turned ${way.to}`, async ({ page, context, baseURL }, info) => {
      test.skip(info.project.name !== "phone", "a phone, turned: each test sets both of its sizes itself");
      test.setTimeout(120_000);
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const mark = `zz-turned-${n}x`;
      try {
        const club = await rf.makeClub(mark);
        const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
        const category = `${mark} Winner`;
        const { id } = await rf.prisma.prize.create({ data: { eventId: event.id, category, position: 1, amount: OLD } });
        await rf.signIn(context, baseURL!, club, event.id);
        const prize = new PrizeInHand(page, category, id);
        await prize.open(way.from);
        await body(prize, way);
      } finally {
        await rf.dropClub(mark);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
}

walk("typed and not left", async (prize, { from, to }) => {
  await prize.type(TYPED);
  expect(prize.sent, "CONTROL: the amount was sent before the phone was turned").toEqual([]);

  await prize.turn(to);
  await prize.showsAndIsTrue(TYPED, "turned while typing");
  prize.onlySent(TYPED);

  await prize.atRest();
  await prize.endsStored(TYPED, from);
});

walk("half typed, then typed on", async (prize, { from, to }) => {
  await prize.type(4);
  await prize.turn(to);
  await prize.showsAndIsTrue(4, "turned with half the amount typed");
  await prize.atRest();

  // The person taps the box now in front of them, puts the cursor after their 4, and goes on.
  await prize.box.click();
  await prize.box.press("ArrowRight");
  await prize.box.pressSequentially("5");
  await expect(prize.box, "what was typed before the turn and after it is not one amount").toHaveValue(String(TYPED));
  await prize.leave();
  await prize.atRest();
  await prize.endsStored(TYPED, from, 4);
});

walk("left, and its save still on its way", async (prize, { from, to }) => {
  const letGo = await prize.holdSaves();
  await prize.type(TYPED);
  await prize.leave();
  await expect.poll(() => prize.sent, { timeout: 20_000, message: "CONTROL: the amount was never sent, so nothing is on its way" }).toEqual([TYPED]);

  await prize.turn(to);
  expect(await prize.stored(), "CONTROL: the save was not held").toBe(OLD);
  await prize.shows(TYPED, "turned while it was saving");
  await expect(prize.page.locator("main").getByText("Saving…").locator("visible=true").first(), "nothing says the amount is still on its way").toBeVisible();
  // The old amount left in this box would be sent here, behind the new one, and would win.
  await prize.tapAndLeave();
  await prize.shows(TYPED, "tapped and left while it was saving");
  prize.onlySent(TYPED);

  letGo();
  await prize.atRest();
  await prize.showsAndIsTrue(TYPED, "saved after the turn");
  await prize.endsStored(TYPED, from);
});

walk("a second amount typed and not left, the first still on its way", async (prize, { from, to }) => {
  const letGo = await prize.holdSaves();
  await prize.type(TYPED);
  await prize.leave();
  await expect.poll(() => prize.sent, { timeout: 20_000, message: "CONTROL: the first amount was never sent, so nothing is on its way" }).toEqual([TYPED]);
  await prize.type(60);

  await prize.turn(to);
  await prize.shows(60, "turned while typing a second amount");
  expect(await prize.stored(), "CONTROL: the first save was not held").toBe(OLD);

  // The first answer arrives now, and the screen it brings says 45.
  letGo();
  await prize.atRest();
  await prize.showsAndIsTrue(60, "the first save answered after the turn");
  await prize.endsStored(60, from, TYPED);
});

/**
 * Whether the prize list has said "Saved" at any moment since this was called. The badge is drawn for 2.4
 * seconds and then taken away, so looking for it once, later, would find nothing whatever the app had said.
 */
async function watchForSaved(page: Page): Promise<() => Promise<boolean>> {
  await prizesCard(page).evaluate((card) => {
    const seen = window as unknown as { __saidSaved?: boolean };
    seen.__saidSaved = false;
    const look = () => {
      if ([...card.querySelectorAll('[aria-live="polite"]')].some((badge) => badge.textContent?.trim() === "Saved")) seen.__saidSaved = true;
    };
    look();
    new MutationObserver(look).observe(card, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { __saidSaved?: boolean }).__saidSaved === true);
}

for (const reachesTheClub of [true, false]) {
  walk(`left, and its answer lost (${reachesTheClub ? "the club stored it" : "it never reached the club"})`, async (prize, { from, to }) => {
    await prize.loseFirstAnswer(reachesTheClub);
    const saidSaved = await watchForSaved(prize.page);
    await prize.type(TYPED);
    await prize.leave();
    await expect(prize.notSavedWords, "CONTROL: the answer was not lost, or nothing said so before the turn").toBeVisible({ timeout: 25_000 });
    expect(await prize.stored(), "CONTROL: what the club holds is not what this test is about").toBe(reachesTheClub ? TYPED : OLD);
    await prize.atRest();

    await prize.turn(to);
    await prize.shows(TYPED, "turned after the answer was lost");
    await expect(prize.notSavedWords, "the phone was turned and nothing says any more that the amount may not be saved").toBeVisible();
    expect(await saidSaved(), "the list said Saved of an amount nobody can vouch for").toBe(false);

    // Tapped and left as it is, the amount is sent again, and this time it is answered.
    await prize.tapAndLeave();
    await prize.atRest();
    await expect.poll(() => prize.sent, { timeout: 20_000, message: "the amount was not sent again from the box in front of the person" }).toEqual([TYPED, TYPED]);
    // Now it is true, and the same watch sees the list say so: without this, the "false" above proves nothing.
    await expect.poll(saidSaved, { timeout: 20_000, message: "CONTROL: the amount was saved and the watch never saw the list say Saved" }).toBe(true);
    await prize.endsStored(TYPED, from);
  });
}
