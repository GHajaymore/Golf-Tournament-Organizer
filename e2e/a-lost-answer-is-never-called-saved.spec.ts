import { test, expect, type BrowserContext, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import * as rf from "./rounds-fixture";
import { savedBeforeReload, prizesCard } from "./save-settled";
import { buildBracket } from "../src/lib/domain/bracket";

/**
 * A SAVE WHOSE ANSWER NEVER CAME IS NEVER CALLED SAVED, AND NEVER CALLED NOT SAVED (the QA gate of #1850, 19 Dec 2026).
 *
 * The secretary types a figure on a poor signal. The club stores it and the answer is lost on the way back; or the figure never
 * left the building. The screen cannot tell the two apart, so it says so, keeps what was typed, and sends again when asked. The
 * unit tests stand in for the server; here the server is the real one, and the row is read from the database.
 *
 * Four screens: a prize amount, a handicap in a casual round, a knockout result, and the Entry terms form with its Save button.
 * Each is walked three ways:
 *
 *   the answer arrives    CONTROL: it says Saved, and nothing about a lost answer
 *   stored, answer lost   the club holds it. It may have gone through; opened again, the box shows it. Another figure, lost the same
 *                         way, and the first one put back: the first one IS sent, though it is what the screen opened on
 *   never reached         the club does not hold it. The same words; opened again, the box shows the old figure. Sent again, it is kept
 *
 * Every save is recorded in the order it was sent, so a figure sent that nobody typed fails too. One loss is with the signal gone
 * and the next with it back: a form and a box each say their own one sentence for both ("That may not have saved.", then what to do
 * on that screen).
 *
 * Their own club and event, invented names. Memory: light, one page. Not here: a press made with no signal at all (nothing is sent,
 * and "Not saved" is true), a winner pressed, and WebKit's own service worker.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const WALKED = ["phone", "desktop"];

/** What the screen says of a lost answer: with the signal gone, and with it back. */
const CANNOT_TELL = "we cannot tell whether this went through";
const MAY_HAVE = "this may already have gone through";
const FORM_MAY_NOT = "That may not have saved. Press Save to send it again.";

interface Screen {
  /** The path its saves are posted to. */
  path: string;
  open: () => Promise<void>;
  box: Locator;
  /** What sends it: the box is left, or Save is pressed. */
  send: () => Promise<void>;
  /** Where "Saving…" and "Saved" are drawn. */
  card: Locator;
  /** The elements that say Saved. */
  badge: string;
  /** The stored figure, as the box writes it. */
  stored: () => Promise<string>;
  /**
   * The figure as it is in the body of a save of this row; every save of it holds this. Each ends where the figure SENT ends and the
   * figure the box SAW begins (`,"saw":`), so a figure is never matched inside what the box saw: Entry terms sends `saw.capacity`.
   */
  inBody: (figure: string) => string;
  /** The figure stored first, the one typed, and another. */
  figures: readonly [string, string, string];
  words: { signalGone: string; signalBack: string };
}

/**
 * A box says its own sentence whichever way its answer was lost (the Golf Product Lead's ruling (a), 23 Dec 2026): "check in another
 * tab before you press it again" is for a press that could happen twice, and a box has nothing to press. The other failures (no
 * signal when it was left, signed out) keep `inWords`' sentence, and none of them is walked here.
 */
const BOX_MAY_NOT = "That may not have saved. Leave the box again to send it.";
const BOX_WORDS = { signalGone: BOX_MAY_NOT, signalBack: BOX_MAY_NOT };

async function prizeAmount(page: Page, club: rf.Club): Promise<{ eventId: string; screen: Screen }> {
  const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
  const category = `${club.mark} Winner`;
  const prize = await rf.prisma.prize.create({ data: { eventId: event.id, category, position: 1, amount: 50 } });
  const box = page.getByLabel(`Amount for ${category}`).locator("visible=true");
  return {
    eventId: event.id,
    screen: {
      path: "/prizes",
      open: async () => {},
      box,
      send: () => box.press("Tab"),
      card: prizesCard(page),
      badge: 'main .card span[aria-live="polite"]',
      stored: async () => String((await rf.prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).amount),
      inBody: (figure) => `"${prize.id}",{"amount":${figure},"saw":`,
      figures: ["50", "60", "75"],
      words: BOX_WORDS,
    },
  };
}

async function casualHandicap(page: Page, club: rf.Club): Promise<{ eventId: string; screen: Screen }> {
  const { event, players } = await rf.makeEvent(club, "Quick Round", { status: "live", stages: [{}], players: 3, event: { shape: "match" } });
  const player = players[0];
  const box = page.getByRole("textbox", { name: `${player.name}'s handicap` });
  const more = page.locator("main details").filter({ has: page.locator("summary", { hasText: /^More:/ }) });
  return {
    eventId: event.id,
    screen: {
      path: "/entry",
      open: () => more.locator("summary").first().click(),
      box,
      send: () => box.press("Tab"),
      card: more,
      badge: 'main details span[aria-live="polite"]',
      stored: async () => String((await rf.prisma.player.findUniqueOrThrow({ where: { id: player.id } })).handicap),
      inBody: (figure) => `"${player.id}",{"handicap":${figure},"saw":`,
      figures: ["6", "14.2", "9.1"],
      words: BOX_WORDS,
    },
  };
}

async function knockoutResult(page: Page, club: rf.Club): Promise<{ eventId: string; screen: Screen }> {
  const { event, players } = await rf.makeEvent(club, "Club Knockout", {
    status: "live",
    stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
    players: 4,
    event: { shape: "knockout", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 4 },
  });
  const draw = buildBracket("winners", players.map((p) => ({ id: p.id, name: p.name, handicap: p.handicap, seed: p.seed })), {});
  const tie = draw.rounds[0].matches[0];
  const key = tie.key;
  await rf.prisma.bracketWinner.create({ data: { eventId: event.id, key, winnerId: tie.a.playerId!, result: "3&2" } });
  const drawn = page.locator(`main [data-tie="${key}"]`);
  const box = drawn.getByRole("textbox", { name: /^Result of / });
  return {
    eventId: event.id,
    screen: {
      path: "/bracket",
      open: async () => {},
      box,
      send: () => box.press("Tab"),
      card: drawn.filter({ has: page.getByRole("textbox") }),
      badge: 'main [data-tie] [role="status"]',
      stored: async () => (await rf.prisma.bracketWinner.findFirstOrThrow({ where: { eventId: event.id, key } })).result,
      inBody: (figure) => `"${key}","${figure}"`,
      figures: ["3&2", "2&1", "4&3"],
      words: BOX_WORDS,
    },
  };
}

async function entryTerms(page: Page, club: rf.Club): Promise<{ eventId: string; screen: Screen }> {
  const { event } = await rf.makeEvent(club, "Autumn Open", { status: "draft", stages: [{}], event: { capacity: 40 } });
  const card = page.getByRole("region", { name: "Entry terms" });
  return {
    eventId: event.id,
    screen: {
      path: "/registration",
      open: async () => {},
      box: card.getByLabel("Places in the field (players)"),
      send: () => card.getByRole("button", { name: "Save entry terms" }).click(),
      card,
      badge: 'main section[aria-label="Entry terms"] button, main section[aria-label="Entry terms"] span',
      stored: async () => String((await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).capacity),
      inBody: (figure) => `"capacity":${figure},"saw":`,
      figures: ["40", "44", "48"],
      words: { signalGone: FORM_MAY_NOT, signalBack: FORM_MAY_NOT },
    },
  };
}

const SCREENS = [
  { name: "a prize amount", at: "prize", make: prizeAmount, query: "" },
  { name: "a handicap in a casual round", at: "casual", make: casualHandicap, query: "" },
  { name: "a knockout result", at: "knockout", make: knockoutResult, query: "view=draw&" },
  { name: "the Entry terms form", at: "terms", make: entryTerms, query: "" },
] as const;

/** What happens to the next saves: answered; stored and the answer lost, with the signal or without it; or never sent on. */
type Line = "answered" | "stored, then no signal" | "stored, answer lost" | "never reached the club";

/**
 * Everything the screen says from here on that a lost answer may not say: "Saved", and "Not saved". "Saved" is up for two seconds
 * and a half, so it is written down as it is drawn; a look afterwards could come too late. Gone when the page is loaded again.
 */
async function writeDownWhatIsSaid(page: Page, badge: string): Promise<void> {
  await page.evaluate((badges) => {
    const said: string[] = [];
    (window as unknown as { __zzSaid: string[] }).__zzSaid = said;
    const add = (words: string) => {
      if (!said.includes(words)) said.push(words);
    };
    const look = () => {
      for (const el of document.querySelectorAll(badges)) if (/^\s*Saved\.?\s*$/.test(el.textContent ?? "")) add("Saved");
      for (const el of document.querySelectorAll('main p[role="alert"], main [data-tie] span')) {
        if (/\bnot saved\b/i.test(el.textContent ?? "")) add((el.textContent ?? "").trim());
      }
    };
    new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }, badge);
}
const whatWasSaid = (page: Page) => page.evaluate(() => (window as unknown as { __zzSaid: string[] }).__zzSaid);

for (const { name, at, make, query } of SCREENS) {
  test.describe(name, () => {
    /** The walk's own club, the screen open on the stored figure, and the line its saves go out on. */
    const walk = async (
      { page, context, baseURL }: { page: Page; context: BrowserContext; baseURL: string | undefined },
      mark: string,
      steps: (on: {
        screen: Screen;
        sent: string[];
        line: (next: Line) => Promise<void>;
        type: (figure: string) => Promise<void>;
        again: () => Promise<void>;
        openAgain: (shows: string) => Promise<void>;
        mayHave: (shows: string, words: string) => Promise<void>;
        saved: (shows: string) => Promise<void>;
      }) => Promise<void>,
    ) => {
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const club = await rf.makeClub(mark);
      try {
        const { eventId, screen } = await make(page, club);
        const { box, badge, card, figures } = screen;
        await rf.signIn(context, baseURL!, club, eventId);

        /** Every save of this row, as the figure it carried, in the order they were sent. */
        const sent: string[] = [];
        let now: Line = "answered";
        await page.route((url) => url.pathname === screen.path, async (route) => {
          const body = route.request().method() === "POST" ? (route.request().postData() ?? "") : "";
          const figure = figures.find((f) => body.includes(screen.inBody(f)));
          if (figure === undefined) return route.fallback();
          sent.push(figure);
          if (now === "answered") return route.fallback();
          if (now !== "never reached the club") await route.fetch(); // the club runs it, and its answer goes no further
          if (now === "stored, then no signal") await context.setOffline(true);
          await route.abort("connectionfailed");
        });

        await page.goto(`${screen.path}?${query}bust=${Date.now()}`);
        await screen.open();
        await expect(box, "the screen does not open on the stored figure").toHaveValue(figures[0], { timeout: 20_000 });
        await live(box, "the box"); // left sooner, nothing would hear it

        const alert = page.locator('main p[role="alert"]').locator("visible=true");
        const mayHaveWords = alert.filter({ hasText: new RegExp(`${CANNOT_TELL}|${MAY_HAVE}|may not have saved`) });
        const badgeSaved = page.locator(badge).filter({ hasText: /^\s*Saved\.?\s*$/ }).first();

        await steps({
          screen,
          sent,
          line: async (next) => {
            now = next;
            await context.setOffline(false);
          },
          type: async (figure) => {
            await box.fill(figure);
            await writeDownWhatIsSaid(page, badge);
            await screen.send();
          },
          again: () => screen.send(),
          openAgain: async (shows) => {
            await savedBeforeReload(card);
            await page.reload();
            await screen.open();
            await expect(box, "opened again, the box does not show what the club holds").toHaveValue(shows, { timeout: 20_000 });
            await live(box, "the box");
            await expect(mayHaveWords, "opened again, the screen still speaks of a lost answer").toHaveCount(0);
          },
          mayHave: async (shows, words) => {
            await expect(alert.filter({ hasText: words }), "the lost answer is not said").toBeVisible({ timeout: 20_000 });
            await expect(box, "what was typed is gone from the box").toHaveValue(shows);
            await savedBeforeReload(card);
            expect(await whatWasSaid(page), "nobody can know whether it was saved, and the screen says it").toEqual([]);
          },
          saved: async (shows) => {
            await expect(badgeSaved, "the answer came and the screen does not say Saved").toBeVisible({ timeout: 20_000 });
            await expect(box).toHaveValue(shows);
            await expect(mayHaveWords, "the answer came and the screen still says it may not have").toHaveCount(0);
            await expect.poll(screen.stored, { timeout: 20_000, message: "the screen says Saved over a figure the club does not hold" }).toBe(shows);
          },
        });
      } finally {
        await rf.dropClub(mark);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    };

    test("CONTROL: the answer arrives, and it says Saved", async ({ page, context, baseURL }, testInfo) => {
      test.skip(!WALKED.includes(testInfo.project.name), "a phone and a desktop: the words are the same on a narrower one");
      test.setTimeout(120_000);
      await walk({ page, context, baseURL }, `zz-lost-${at}-c-${testInfo.project.name}`, async ({ screen, sent, type, saved, openAgain }) => {
        const [, typed] = screen.figures;
        await type(typed);
        await saved(typed);
        expect(await whatWasSaid(page), "CONTROL: what is said is not being written down").toEqual(["Saved"]);
        await openAgain(typed);
        expect(sent, "the figure was not sent once").toEqual([typed]);
      });
    });

    test("stored, and its answer lost: it may have gone through, and the box then shows it", async ({ page, context, baseURL }, testInfo) => {
      test.skip(!WALKED.includes(testInfo.project.name), "a phone and a desktop: the words are the same on a narrower one");
      test.setTimeout(120_000);
      await walk({ page, context, baseURL }, `zz-lost-${at}-s-${testInfo.project.name}`, async ({ screen, sent, line, type, mayHave, saved, openAgain }) => {
        const [, typed, other] = screen.figures;
        await line("stored, then no signal");
        await type(typed);
        await mayHave(typed, screen.words.signalGone);
        expect(await screen.stored(), "CONTROL: the club did not store it, so no answer was lost").toBe(typed);

        await line("stored, answer lost");
        await openAgain(typed);
        await type(other);
        await mayHave(other, screen.words.signalBack);
        expect(await screen.stored(), "CONTROL: the club did not store it, so no answer was lost").toBe(other);

        // The first one put back. It is what the screen opened on, and NOT what the club holds: it has to be sent.
        await line("answered");
        await type(typed);
        await saved(typed);
        await openAgain(typed);
        expect(sent, "a figure was sent that nobody typed, or one that was typed was not").toEqual([typed, other, typed]);
      });
    });

    test("never reached the club: the same words, and sent again it is kept", async ({ page, context, baseURL }, testInfo) => {
      test.skip(!WALKED.includes(testInfo.project.name), "a phone and a desktop: the words are the same on a narrower one");
      test.setTimeout(120_000);
      await walk({ page, context, baseURL }, `zz-lost-${at}-n-${testInfo.project.name}`, async ({ screen, sent, line, type, again, mayHave, saved, openAgain }) => {
        const [first, typed] = screen.figures;
        await line("never reached the club");
        await type(typed);
        await mayHave(typed, screen.words.signalBack);
        expect(await screen.stored(), "CONTROL: it reached the club, so this is the other case").toBe(first);
        await openAgain(first);

        await type(typed);
        await mayHave(typed, screen.words.signalBack);
        // Nothing typed this time: the box is left again, or Save is pressed again, as the words say to.
        await line("answered");
        await again();
        await saved(typed);
        await openAgain(typed);
        expect(sent, "a figure was sent that nobody typed, or one that was typed was not").toEqual([typed, typed, typed]);
      });
    });
  });
}
