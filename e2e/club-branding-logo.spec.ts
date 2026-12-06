import { randomBytes } from "node:crypto";
import { test, expect, closeAll, type Browser, type Page, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, sessionOf, saidBeside, NAMES, CARD_PARS, type Club } from "./rounds-fixture";
import { openSettingsTab } from "./settings-tabs";
import { markPng, asFile } from "./branding-fixture";

/**
 * THE SECRETARY GIVES THE CLUB ITS OWN LOGO, AND THE CLUB IS KNOWN BY IT (Ajay: "I have not seen any test around
 * club/league uploading their own logo and branding" — he was right: the unit tests hold the rules, and nothing in a
 * browser DID it as the person who would).
 *
 * Club settings → Name & branding, as the secretary, with throwaway clubs (`zz-brl-…`), invented names and an
 * invented mark built in memory (`branding-fixture.ts`; no real club's logo):
 *
 *   upload       a club, and a league, press "Upload an image" and choose a 640 x 320 PNG: it is shrunk to 512 x 256
 *                in the page, shown in the form, NOT on any other screen until saved, then stored and served as an
 *                image — 200, `image/png`, byte-for-byte the stored picture — and drawn (naturalWidth > 0, not a
 *                broken box) in the console (sidebar, or the phone's menu), on the public board, on the public event
 *                page, on the member's /me and on the member's card. Whose logo leads: a white-label club's own mark
 *                replaces TourneyHQ's wordmark; on a plan without it TourneyHQ leads and the club's mark sits under it.
 *   the name     short, full and both, chosen and saved: the form's preview, the console and the board each show
 *                exactly the lines the choice names, and no more.
 *   refusals     a vector with a script in it, a text file, a file that is not a picture under a picture's name, and
 *                the one no encoding can squeeze under the cap are each refused IN WORDS beside the Upload button;
 *                an http address, an address that is not one, an IP literal, localhost and the cloud's metadata name
 *                are each refused in words beside Save; after every one nothing is stored. A well-formed https
 *                address nobody can reach (`.invalid`, which never resolves) is saved WITH its warning.
 *   replace      a second picture replaces the first (a different version, different bytes, served at once); Remove
 *   and remove   and Save take it away: TourneyHQ's mark is back, the image address answers 404, the board has none.
 *   doors        a member is turned away from Club settings (a 307 that says why, and no upload on the screen they
 *                land on); a stranger is sent to sign in; a visiting event Admin who holds no seat at the club sees
 *                the settings and cannot touch the upload, the link, the name choice or Save.
 *   the card     desktop only (printing is desk work): the printed scorecard carries the club's logo where it had
 *                only the club's name.
 *
 * WHAT IT CANNOT SEE
 *   - A picture too large reaching the SERVER. The page refuses first (the same rule, run where the person is
 *     looking), so no person can send one; the server's cap is `logo-upload.test.ts`. The "too detailed" refusal is
 *     driven by stubbing the browser's encoder, because no real picture exceeds the cap once shrunk (measured: random
 *     noise at 512 px is 249 KB of the 256 KB allowed) — a control counts the stub's answers.
 *   - `/play` (the round-code screen) wearing the logo: it needs a round code and the card above is the same
 *     component. An SVG pasted as a LINK (allowed by design) is not loaded: no spec reaches an outside host.
 *   - The email's logo (`email-brand.ts`): no browser draws it.
 */

const WALKED = ["desktop", "phone"];

test.describe.configure({ timeout: 240_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-brl-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

type Fx = {
  club: Club;
  eventId: string;
  stageId: string;
  playerIds: string[];
  token: string;
  clubName: string;
  memberSession: string;
  mark: string;
};

async function withClub(
  project: string,
  what: string,
  opts: { plan: string; league?: boolean; shortName?: string },
  body: (fx: Fx) => Promise<void>,
) {
  const mark = `zz-brl-${what}-${project}`;
  try {
    const club = await makeClub(mark, { plan: opts.plan });
    if (opts.league) await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "community", country: "US" } });
    if (opts.shortName) await prisma.organization.update({ where: { id: club.orgId }, data: { shortName: opts.shortName } });
    const { event, stages, players } = await makeEvent(club, "Spring Medal", {
      status: "live",
      stages: [{}],
      players: 4,
      event: { leaderboardVisibility: "public" },
    });
    const member = await memberSession(event.id, `${mark}-p0@example.invalid`, NAMES[0]);
    await body({
      club,
      eventId: event.id,
      stageId: stages[0].id,
      playerIds: players.map((p) => p.id),
      token: event.shareToken,
      clubName: `${mark} Golf Society`,
      memberSession: member.session,
      mark,
    });
  } finally {
    await dropClub(mark);
    // The printed-card test's own course, once its tournament is gone.
    const courses = await prisma.course.findMany({ where: { name: { startsWith: mark } }, select: { id: true } });
    await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
    await prisma.course.deleteMany({ where: { name: { startsWith: mark } } });
  }
}

const logoStored = async (orgId: string) => (await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { logoUrl: true } })).logoUrl;

/** The picture inside a stored `data:` address, decoded. */
const pictureOf = (stored: string) => Buffer.from(stored.split(",")[1] ?? "", "base64");

async function openBranding(page: Page, heading: RegExp): Promise<Locator> {
  await page.goto(`/organization?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: heading }), "Club settings has not drawn its heading").toBeVisible();
  expect(new URL(page.url()).pathname, "sent away from Club settings — not signed in?").toBe("/organization");
  return openSettingsTab(page, "Name & branding");
}

const uploadButton = (panel: Locator) => panel.getByRole("button", { name: /Upload an image|Replace image/ });
const saveButton = (panel: Locator) => panel.getByRole("button", { name: /Save changes|Saving|Saved/ });
const linkBox = (panel: Locator) => panel.getByPlaceholder("https://example.com/logo.png");
const previewOf = (page: Page, panel: Locator) => panel.locator(".card").filter({ has: page.locator(".card-title", { hasText: /^Preview$/ }) });

/**
 * PRESS "Upload an image" AND CHOOSE A FILE, as a person does: the press opens the chooser, the chooser gets the
 * file. Retried until the press lands — a button pressed before its script arrived opens nothing.
 */
async function choose(page: Page, button: Locator, file: ReturnType<typeof asFile>) {
  await expect(async () => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 3_000 }), button.click()]);
    await chooser.setFiles(file);
  }).toPass({ timeout: 20_000 });
}

/** The console's own brand: the sidebar where there is one, the phone's menu (opened) where there is not. */
async function consoleBrand(page: Page): Promise<Locator> {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  // `:visible`: on a phone the sidebar is in the page and hidden, and the plain locator resolved to it first.
  const aside = page.locator("aside.app-sidebar:visible");
  const opener = page.getByRole("button", { name: "Open menu" });
  await expect(aside.or(opener).first(), "the console drew neither its sidebar nor its menu button").toBeVisible();
  if (await aside.isVisible()) return aside;
  const drawer = page.locator(".m-drawer");
  await expect(async () => {
    if (!(await drawer.isVisible())) await opener.click();
    await expect(drawer).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
  return drawer;
}

/**
 * THE CLUB'S LOGO, SEEN: on the screen, drawn by the browser (not a broken box), and answered by the server as a
 * picture. Returns the address it was drawn from and the bytes the server sent for it.
 */
async function seenLogo(page: Page, scope: Locator | Page, orgId: string, where: string) {
  const img = scope.locator(`img[src^="/api/logo/${orgId}?v="]:visible`).first();
  await expect(img, `${where}: the club's logo is not on the screen`).toBeVisible();
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), {
      message: `${where}: the logo is a broken image`,
      timeout: 15_000,
    })
    .toBe(true);
  const src = (await img.getAttribute("src")) ?? "";
  const res = await page.request.get(src);
  expect(res.status(), `${where}: ${src} did not answer 200`).toBe(200);
  expect(res.headers()["content-type"], `${where}: the logo is not served as a PNG`).toBe("image/png");
  const bytes = await res.body();
  expect(bytes.subarray(1, 4).toString("ascii"), `${where}: what the logo address sent is not a PNG`).toBe("PNG");
  return { src, bytes };
}

async function anybody(browser: Browser, baseURL: string | undefined, device: object) {
  return browser.newContext({ ...device, baseURL, storageState: { cookies: [], origins: [] } });
}

for (const kind of ["club", "league"] as const) {
  test(`${kind}: the secretary uploads a logo, and it is on every screen that wears the ${kind}'s mark`, async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
    const errors: string[] = [];
    const club = kind === "club";
    // A club is on Albatross ("enterprise"), the only white-label plan, so its mark LEADS; a league is on Eagle ("club"),
    // which is not, so TourneyHQ still leads WITH the league's logo uploaded and the league's mark is the small one beneath. Both rules, each walked once.
    await withClub(testInfo.project.name, `up-${kind}`, { plan: club ? "enterprise" : "club", league: !club }, async (fx) => {
      const device = testInfo.project.use;
      const deskContext = await browser.newContext({ ...device, baseURL });
      const memberContext = await browser.newContext({ ...device, baseURL });
      const publicContext = await anybody(browser, baseURL, device);
      try {
        await signIn(deskContext, baseURL!, fx.club, fx.eventId);
        await signInWith(memberContext, baseURL!, fx.memberSession, fx.eventId);
        const desk = await deskContext.newPage();
        const phone = await memberContext.newPage();
        const world = await publicContext.newPage();
        watchPageErrors(desk, errors, "secretary");
        watchPageErrors(phone, errors, "member");
        watchPageErrors(world, errors, "public");

        const panel = await openBranding(desk, club ? /^Club settings$/ : /^League settings$/);
        await expect(uploadButton(panel), "CONTROL: a club with no logo is offered Replace").toHaveText(/Upload an image/);
        expect(await logoStored(fx.club.orgId), "CONTROL: the fixture club already has a logo").toBe("");
        await expect(previewOf(desk, panel).locator("img"), "CONTROL: the preview shows a picture before one was chosen").toHaveCount(0);

        await test.step("choose a picture: it is shrunk and shown in the form, and it is nowhere else yet", async () => {
          await choose(desk, uploadButton(panel), asFile("zz-mark.png", "image/png", markPng(640, 320, [200, 60, 40])));
          await expect(panel.getByText("Uploaded image"), "the chosen picture was not taken").toBeVisible();
          await expect(uploadButton(panel)).toHaveText(/Replace image/);
          const shown = previewOf(desk, panel).locator("img");
          await expect(shown, "the preview does not show the chosen picture").toBeVisible();
          await expect.poll(() => shown.evaluate((el) => (el as HTMLImageElement).naturalWidth), { message: "the preview's picture is a broken image" }).toBe(512);
          expect(await logoStored(fx.club.orgId), "choosing a picture stored it before Save").toBe("");

          await world.goto(`/live/${fx.token}?bust=${Date.now()}`);
          await expect(world.getByText(fx.clubName, { exact: true }).first(), "CONTROL: the public board did not draw the club's name").toBeVisible();
          await expect(world.locator('img[src^="/api/logo/"]'), "an unsaved logo is already on the public board").toHaveCount(0);
        });

        await test.step("save it: stored small, as a PNG, under the cap", async () => {
          const save = saveButton(panel);
          await expect(save).toBeEnabled();
          await save.click();
          await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the logo was not stored" }).toMatch(/^data:image\/png;base64,/);
          await expect(saveButton(panel)).toHaveText(/Saved/);
        });
        const stored = await logoStored(fx.club.orgId);
        const picture = pictureOf(stored);
        expect(stored.length, "the stored picture is over the 256 KB cap").toBeLessThanOrEqual(256 * 1024);
        expect([picture.readUInt32BE(16), picture.readUInt32BE(20)], "a 640 x 320 mark was not downscaled to 512 x 256 with its shape").toEqual([512, 256]);

        const versions = new Set<string>();
        const seenOn = async (where: string, page: Page, scope: Locator | Page) => {
          const { src, bytes } = await seenLogo(page, scope, fx.club.orgId, where);
          expect(Buffer.compare(bytes, picture), `${where}: the picture served is not the picture that was stored`).toBe(0);
          versions.add(new URL(src, "http://x.invalid").searchParams.get("v") ?? "");
        };

        await test.step("the console: sidebar or phone menu, and whose mark leads", async () => {
          const brand = await consoleBrand(desk);
          await seenOn("the console", desk, brand);
          const wordmark = brand.locator("[data-brand]");
          if (club) await expect(wordmark, "a white-label club's own logo is shown with TourneyHQ's wordmark beside it").toHaveCount(0);
          else await expect(wordmark, "on a plan without white-label TourneyHQ's wordmark must lead").toHaveCount(1);
          await expect(brand.getByText(fx.clubName, { exact: true }).first(), "the club's name is not beside its logo").toBeVisible();
        });

        await test.step("the public board and the event page, to a stranger", async () => {
          await world.goto(`/live/${fx.token}?bust=${Date.now()}`);
          await seenOn("the public board", world, world);
          await world.goto(`/live/${fx.token}/event?bust=${Date.now()}`);
          await seenOn("the public event page", world, world);
        });

        await test.step("the member's phone: /me, and their card", async () => {
          await phone.goto(`/me?bust=${Date.now()}`);
          await seenOn("the member's /me", phone, phone);
          await phone.goto(`/me/card?bust=${Date.now()}`);
          await seenOn("the member's card", phone, phone);
        });

        expect(versions.size, `the screens were not given one version of the logo: ${[...versions].join(", ")}`).toBe(1);
      } finally {
        await closeAll(deskContext, memberContext, publicContext);
      }
    });
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

test("the name beside the logo: short, full and both are each shown as chosen", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  const SHORT = "Brookside";
  await withClub(testInfo.project.name, "mode", { plan: "enterprise" }, async (fx) => {
    const device = testInfo.project.use;
    const deskContext = await browser.newContext({ ...device, baseURL });
    const publicContext = await anybody(browser, baseURL, device);
    try {
      await signIn(deskContext, baseURL!, fx.club, fx.eventId);
      const desk = await deskContext.newPage();
      const world = await publicContext.newPage();
      watchPageErrors(desk, errors, "secretary");
      watchPageErrors(world, errors, "public");

      const panel = await openBranding(desk, /^Club settings$/);
      await panel.getByLabel(/^Short name/).fill(SHORT);
      await saveButton(panel).click();
      await expect.poll(async () => (await prisma.organization.findUniqueOrThrow({ where: { id: fx.club.orgId } })).shortName, { timeout: 20_000, message: "the short name was not stored" }).toBe(SHORT);
      // A club that gives a logo is the club whose name is drawn beside it.
      await choose(desk, uploadButton(panel), asFile("zz-mark.png", "image/png", markPng(200, 100, [30, 90, 160])));
      await expect(panel.getByText("Uploaded image")).toBeVisible();
      await saveButton(panel).click();
      await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the logo was not stored" }).toMatch(/^data:image\/png/);

      const FULL = fx.clubName;
      const modes: { button: string; key: string; lines: string[]; not: string[] }[] = [
        { button: "Full name", key: "full", lines: [FULL], not: [SHORT] },
        { button: "Both", key: "both", lines: [SHORT, FULL], not: [] },
        { button: "Short name", key: "short", lines: [SHORT], not: [FULL] },
      ];
      for (const m of modes) {
        await test.step(`${m.button}: the form's preview, the console and the board show ${m.lines.join(" over ")}`, async () => {
          const form = await openBranding(desk, /^Club settings$/);
          await form.getByRole("button", { name: m.button, exact: true }).click();
          const preview = previewOf(desk, form);
          for (const line of m.lines) await expect(preview, `the preview does not show "${line}" for ${m.button}`).toContainText(line);
          for (const line of m.not) await expect(preview, `the preview shows "${line}" for ${m.button}`).not.toContainText(line);
          await saveButton(form).click();
          await expect
            .poll(async () => (await prisma.organization.findUniqueOrThrow({ where: { id: fx.club.orgId } })).brandDisplay, { timeout: 20_000, message: `${m.button} was not stored` })
            .toBe(m.key);

          const brand = await consoleBrand(desk);
          await seenLogo(desk, brand, fx.club.orgId, `the console under ${m.button}`);
          for (const line of m.lines) await expect(brand.getByText(line, { exact: true }).first(), `the console does not show "${line}" for ${m.button}`).toBeVisible();
          for (const line of m.not) await expect(brand.getByText(line, { exact: true }), `the console shows "${line}" for ${m.button}`).toHaveCount(0);

          await world.goto(`/live/${fx.token}?bust=${Date.now()}`);
          await seenLogo(world, world, fx.club.orgId, `the board under ${m.button}`);
          for (const line of m.lines) await expect(world.getByText(line, { exact: true }).first(), `the board does not show "${line}" for ${m.button}`).toBeVisible();
        });
      }
    } finally {
      await closeAll(deskContext, publicContext);
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a logo that cannot be taken is refused in words where it was pressed, and nothing is stored", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  await withClub(testInfo.project.name, "refuse", { plan: "society" }, async (fx) => {
    const device = testInfo.project.use;
    const deskContext = await browser.newContext({ ...device, baseURL });
    try {
      await signIn(deskContext, baseURL!, fx.club, fx.eventId);
      const desk = await deskContext.newPage();
      watchPageErrors(desk, errors, "secretary");
      const none = async (why: string) => expect(await logoStored(fx.club.orgId), `${why}: something was stored`).toBe("");

      const files: { what: string; file: ReturnType<typeof asFile>; says: string }[] = [
        {
          what: "a vector with a script in it",
          file: asFile("zz-mark.svg", "image/svg+xml", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script><rect width="40" height="40"/></svg>')),
          says: "That file is not a PNG, JPG or WebP image.",
        },
        { what: "a text file", file: asFile("zz-notes.txt", "text/plain", Buffer.from("not a picture")), says: "That file is not a PNG, JPG or WebP image." },
        {
          what: "a text file named like a picture",
          file: asFile("zz-notes.png", "image/png", Buffer.from("this is words, not pixels")),
          says: "That file could not be read as an image.",
        },
      ];
      for (const f of files) {
        await test.step(`${f.what}: refused beside the Upload button`, async () => {
          const panel = await openBranding(desk, /^Club settings$/);
          const button = uploadButton(panel);
          await choose(desk, button, f.file);
          const said = panel.locator("p").filter({ hasText: f.says });
          await expect(said, `${f.what} was not refused in words`).toBeVisible();
          await saidBeside(said, button, f.what);
          await expect(panel.getByText("Uploaded image"), `${f.what} was taken as a logo`).toHaveCount(0);
          await expect(saveButton(panel), `${f.what} left something to save`).toBeDisabled();
          await none(f.what);
        });
      }

      await test.step("a picture no encoding can squeeze under the cap: refused, and said what to do", async () => {
        // The encoder is stubbed, honestly: no real picture is too big once it is shrunk. The stub's answers are counted.
        const page = await deskContext.newPage();
        watchPageErrors(page, errors, "secretary (big encoder)");
        await page.addInitScript(() => {
          const w = window as unknown as { __zzEncoded: number };
          w.__zzEncoded = 0;
          HTMLCanvasElement.prototype.toDataURL = function () {
            w.__zzEncoded += 1;
            return "data:image/png;base64," + "A".repeat(300 * 1024);
          };
        });
        const panel = await openBranding(page, /^Club settings$/);
        const button = uploadButton(panel);
        await choose(page, button, asFile("zz-mark.png", "image/png", markPng(64, 64, [10, 120, 90])));
        const said = panel.locator("p").filter({ hasText: "too detailed to store inline" });
        await expect(said, "an image too big for the cap was not refused in words").toBeVisible();
        await expect(said).toContainText("paste an https:// link");
        await saidBeside(said, button, "a picture over the cap");
        expect(await page.evaluate(() => (window as unknown as { __zzEncoded: number }).__zzEncoded), "CONTROL: the stubbed encoder was never asked").toBeGreaterThan(0);
        await expect(saveButton(panel)).toBeDisabled();
        await none("the oversized picture");
        await page.close();
      });

      const links: { what: string; url: string; says: RegExp }[] = [
        { what: "an http address", url: "http://logo.zz-branding.example.invalid/mark.png", says: /Logo URL must start with https:\/\// },
        { what: "something that is not an address", url: "logo.png", says: /Enter a full image URL, starting with https:\/\// },
        { what: "an IP address (a private one)", url: "https://127.0.0.1/mark.png", says: /That address isn.t allowed/ },
        { what: "the cloud's metadata address", url: "https://169.254.169.254/latest/meta-data/", says: /That address isn.t allowed/ },
        { what: "localhost", url: "https://localhost/mark.png", says: /That address isn.t allowed/ },
        { what: "the metadata name", url: "https://metadata.google.internal/computeMetadata/v1/", says: /That address isn.t allowed/ },
      ];
      for (const l of links) {
        await test.step(`${l.what}: refused beside Save, and not stored`, async () => {
          const panel = await openBranding(desk, /^Club settings$/);
          const box = linkBox(panel);
          await box.fill(l.url);
          const save = saveButton(panel);
          await save.click();
          const said = panel.locator('p[role="alert"]').filter({ hasText: l.says });
          await expect(said, `${l.what} was not refused in words`).toBeVisible();
          await saidBeside(said, save, l.what);
          await none(l.what);
        });
      }

      await test.step("a well-formed address nobody can reach is saved, with its warning", async () => {
        const panel = await openBranding(desk, /^Club settings$/);
        const url = "https://logo.zz-branding.example.invalid/mark.png";
        await linkBox(panel).fill(url);
        await saveButton(panel).click();
        await expect.poll(() => logoStored(fx.club.orgId), { timeout: 30_000, message: "the unreachable link was not saved" }).toBe(url);
        await expect(panel.locator("p").filter({ hasText: /load that image from our server/ }), "the club was not warned the link may not load").toBeVisible();
        // And clearing the box takes it away: clearing a logo is always allowed.
        await linkBox(panel).fill("");
        await saveButton(panel).click();
        await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the link was not cleared" }).toBe("");
      });
    } finally {
      await closeAll(deskContext);
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a second picture replaces the first, and removing it brings TourneyHQ's mark back", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  await withClub(testInfo.project.name, "swap", { plan: "enterprise" }, async (fx) => {
    const device = testInfo.project.use;
    const deskContext = await browser.newContext({ ...device, baseURL });
    const publicContext = await anybody(browser, baseURL, device);
    try {
      await signIn(deskContext, baseURL!, fx.club, fx.eventId);
      const desk = await deskContext.newPage();
      const world = await publicContext.newPage();
      watchPageErrors(desk, errors, "secretary");
      watchPageErrors(world, errors, "public");

      const panel = await openBranding(desk, /^Club settings$/);
      await choose(desk, uploadButton(panel), asFile("zz-red.png", "image/png", markPng(300, 150, [200, 60, 40])));
      await expect(panel.getByText("Uploaded image")).toBeVisible();
      await saveButton(panel).click();
      await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the first logo was not stored" }).toMatch(/^data:image\/png/);
      const first = await logoStored(fx.club.orgId);

      const brand = await consoleBrand(desk);
      const one = await seenLogo(desk, brand, fx.club.orgId, "the console with the first logo");
      await expect(brand.locator("[data-brand]"), "the club leads on its own plan, so TourneyHQ's wordmark is not drawn").toHaveCount(0);

      await test.step("replace: a different picture, a different version, served at once", async () => {
        const again = await openBranding(desk, /^Club settings$/);
        await expect(uploadButton(again)).toHaveText(/Replace image/);
        await choose(desk, uploadButton(again), asFile("zz-blue.png", "image/png", markPng(300, 150, [30, 90, 200])));
        await expect(saveButton(again), "a replacement picture left nothing to save").toBeEnabled();
        await saveButton(again).click();
        await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the replacement was not stored" }).not.toBe(first);
        const second = await logoStored(fx.club.orgId);
        expect(second).toMatch(/^data:image\/png/);

        const brand2 = await consoleBrand(desk);
        const two = await seenLogo(desk, brand2, fx.club.orgId, "the console with the replacement");
        expect(two.src, "the version in the address did not change, so a browser would keep the old picture").not.toBe(one.src);
        expect(Buffer.compare(two.bytes, one.bytes), "the replacement serves the first picture's bytes").not.toBe(0);
        expect(Buffer.compare(two.bytes, pictureOf(second)), "the replacement serves something other than what was stored").toBe(0);
        await world.goto(`/live/${fx.token}?bust=${Date.now()}`);
        const board = await seenLogo(world, world, fx.club.orgId, "the board with the replacement");
        expect(board.src).toBe(two.src);
      });

      await test.step("remove: the logo is gone everywhere and TourneyHQ's mark is back", async () => {
        const last = await openBranding(desk, /^Club settings$/);
        await last.getByRole("button", { name: /Remove/ }).click();
        await expect(last.getByText("Uploaded image"), "Remove left the picture in the form").toHaveCount(0);
        await expect(uploadButton(last)).toHaveText(/Upload an image/);
        await expect(previewOf(desk, last).locator("img"), "the preview still shows the removed logo").toHaveCount(0);
        expect(await logoStored(fx.club.orgId), "Remove stored the removal before Save").not.toBe("");
        await saveButton(last).click();
        await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the removal was not stored" }).toBe("");

        const brand3 = await consoleBrand(desk);
        await expect(brand3.locator("[data-brand]"), "TourneyHQ's mark did not come back when the logo went").toHaveCount(1);
        await expect(brand3.locator('img[src^="/api/logo/"]'), "the removed logo is still in the console").toHaveCount(0);
        await expect(brand3.getByText(fx.clubName, { exact: true }).first(), "the club's name went with its logo").toBeVisible();

        await world.goto(`/live/${fx.token}?bust=${Date.now()}`);
        await expect(world.getByText(fx.clubName, { exact: true }).first()).toBeVisible();
        await expect(world.locator('img[src^="/api/logo/"]'), "the removed logo is still on the public board").toHaveCount(0);
        const gone = await world.request.get(one.src.split("?")[0]);
        expect(gone.status(), "the image address still answers after the logo was removed").toBe(404);
      });
    } finally {
      await closeAll(deskContext, publicContext);
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});

test("who may change the club's branding: the secretary; not a member, not a stranger, not a visiting event Admin", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  await withClub(testInfo.project.name, "doors", { plan: "enterprise" }, async (fx) => {
    const device = testInfo.project.use;
    const memberContext = await browser.newContext({ ...device, baseURL });
    const strangerContext = await anybody(browser, baseURL, device);
    const adminContext = await browser.newContext({ ...device, baseURL });
    try {
      await signInWith(memberContext, baseURL!, fx.memberSession, fx.eventId);
      const adminUser = await prisma.user.create({
        data: { email: `${fx.mark}-admin@example.invalid`, name: "Quinn Eventadmin", password: "x:unusable", emailVerifiedAt: new Date() },
      });
      await prisma.account.create({ data: { eventId: fx.eventId, email: adminUser.email, name: adminUser.name, role: "admin" } });
      expect(await prisma.organizationMember.count({ where: { userId: adminUser.id } }), "CONTROL: the event Admin holds a seat at the club").toBe(0);
      await signInWith(adminContext, baseURL!, sessionOf(adminUser.id), fx.eventId);

      await test.step("a member is turned away, and told why, and has no upload on the screen they land on", async () => {
        const res = await memberContext.request.get("/organization", { maxRedirects: 0 });
        expect([302, 303, 307, 308], `a member asking for Club settings was answered ${res.status()}, not turned away`).toContain(res.status());
        expect(res.headers()["location"] ?? "", "the refusal does not say which screen was refused").toMatch(/denied=organization/);
        const page = await memberContext.newPage();
        watchPageErrors(page, errors, "member");
        await page.goto(`/organization?bust=${Date.now()}`);
        await expect(page.getByText(fx.clubName, { exact: true }).first(), "the member was sent nowhere that names their club").toBeVisible();
        expect(new URL(page.url()).pathname, "a member is on Club settings").not.toBe("/organization");
        await expect(page.getByRole("button", { name: /Upload an image|Replace image/ }), "a member was offered the upload").toHaveCount(0);
      });

      await test.step("a stranger is sent to sign in", async () => {
        const res = await strangerContext.request.get("/organization", { maxRedirects: 0 });
        expect([302, 303, 307, 308], `a stranger asking for Club settings was answered ${res.status()}`).toContain(res.status());
        const where = new URL(res.headers()["location"] ?? "/", baseURL).pathname;
        expect(where, "a stranger is sent back to Club settings").not.toBe("/organization");
      });

      await test.step("a visiting event Admin sees the settings and cannot touch the logo, the name or Save", async () => {
        const page = await adminContext.newPage();
        watchPageErrors(page, errors, "event admin");
        const panel = await openBranding(page, /^Club settings$/);
        await expect(panel.getByText("Only a Commissioner or Admin can change these settings."), "the screen does not say who may change it").toBeVisible();
        await expect(uploadButton(panel), "the upload is open to somebody who may not change the branding").toBeDisabled();
        await expect(linkBox(panel)).toBeDisabled();
        for (const name of ["Short name", "Full name", "Both"]) await expect(panel.getByRole("button", { name, exact: true })).toBeDisabled();
        await expect(saveButton(panel), "Save is offered to somebody who may not change the branding").toHaveCount(0);
        expect(await logoStored(fx.club.orgId)).toBe("");
      });
    } finally {
      await closeAll(memberContext, strangerContext, adminContext);
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the printed scorecard carries the club's logo", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "printing is desk work");
  const errors: string[] = [];
  await withClub(testInfo.project.name, "card", { plan: "enterprise" }, async (fx) => {
    const device = testInfo.project.use;
    const deskContext = await browser.newContext({ ...device, baseURL });
    try {
      // A round with a course, a published tee sheet and a code: what the kit prints cards from.
      const pars = CARD_PARS;
      const course = await prisma.course.create({
        data: {
          organizationId: fx.club.orgId,
          name: `${fx.mark} Hollins Moss`,
          city: "",
          pars: JSON.stringify(pars),
          yards: JSON.stringify(pars.map((p) => p * 100 + 20)),
          strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
        },
      });
      const par = pars.reduce((a, b) => a + b, 0);
      const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", courseRating: 71.3, slopeRating: 128, par, position: 0 } });
      await prisma.event.update({ where: { id: fx.eventId }, data: { courseId: course.id, defaultTeeId: white.id } });
      await prisma.eventCourse.create({ data: { eventId: fx.eventId, courseId: course.id } });
      await prisma.stage.update({
        where: { id: fx.stageId },
        data: {
          courseId: course.id,
          accessCode: randomBytes(4).toString("hex").toUpperCase(),
          teeSheetPublished: true,
          teeSheet: JSON.stringify({
            savedAt: new Date().toISOString(),
            startType: "tee",
            groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: fx.playerIds }],
          }),
        },
      });
      await signIn(deskContext, baseURL!, fx.club, fx.eventId);
      const desk = await deskContext.newPage();
      watchPageErrors(desk, errors, "secretary");

      const panel = await openBranding(desk, /^Club settings$/);
      await choose(desk, uploadButton(panel), asFile("zz-mark.png", "image/png", markPng(240, 120, [60, 120, 70])));
      await expect(panel.getByText("Uploaded image")).toBeVisible();
      await saveButton(panel).click();
      await expect.poll(() => logoStored(fx.club.orgId), { timeout: 20_000, message: "the logo was not stored" }).toMatch(/^data:image\/png/);

      await desk.goto(`/print?docs=cards&bust=${Date.now()}`);
      await expect(desk.getByRole("heading", { level: 1, name: "Print kit" }), "the print kit did not draw").toBeVisible();
      const card = desk.locator("#pk-pages [data-card]").first();
      await expect(card, "the kit printed no scorecard for a published tee sheet").toBeAttached();
      const logo = card.locator("img.pk-logo").first();
      await expect(logo, "the printed scorecard has no logo for a club that gave one").toBeAttached();
      await expect.poll(() => logo.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), { message: "the printed scorecard's logo is a broken image" }).toBe(true);
      expect(await logo.getAttribute("src"), "the printed card does not draw the logo from the club's image address").toMatch(new RegExp(`^/api/logo/${fx.club.orgId}\\?v=`));
      expect(await logo.getAttribute("alt"), "the logo on the printed card does not name the club").toBe(fx.clubName);
    } finally {
      await closeAll(deskContext);
    }
  });
  expect(errors, errors.join("\n")).toEqual([]);
});
