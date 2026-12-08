import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import jsQR from "jsqr";
import { watchPageErrors } from "./page-errors";
import { seedPrint, teardownPrint, LONG_NAME, SPONSOR_KP, SPONSOR_LD, KP_NAME } from "./print-kit-fixture.mjs";
import { PrizesScreen } from "./console/prizes";
import { paperRefusals, staleSentence } from "../src/lib/domain/print-kit";
import { formatDayAt } from "../src/lib/domain/locale";
import { pressRadio } from "./press-radio";

/**
 * THE PRINT KIT, AS THE SECRETARY USES IT ON THE MORNING (2026-10-23; the normal
 * card of the ruling of 30 Oct 2026).
 *
 * Walked as the person who prints: open the kit for a Stableford off a shotgun
 * and for a team cup, look at the sheets, switch the paper, print, change a
 * group, reprint only what changed, reissue a round code. And the printer's
 * answers checked off the PDF the browser would hand it, not off the screen:
 *
 *   sheets                     every card the normal scorecard two to a sheet;
 *                              the PDF's page count is the sheets on the Print
 *                              button, at A4 and at US Letter
 *   a 59-character name        on its card (as its initial and surname), its
 *                              sign and the starting sheet, inside every box
 *   every QR                   read back by a decoder, WITH the TourneyHQ mark in its centre, to its
 *                              own group: /play#CODE.t<n> (a match: .m<id>); the spares to /play#CODE
 *   never on paper             no email, phone number, amount or sale word in
 *                              any text on any card (with a control)
 *   the stamp                  the press records the cards, each foot says when
 *                              on the CLUB's clock — run with E2E_TZ to put the
 *                              club and the browser somewhere the server is not
 *   reprint what changed       a moved group names its cards and its buggies'
 *                              signs; "Reprint these" prints just those
 *
 * The strict measure of every card at print size is `print-kit-fits.spec.ts`.
 * Its own fixture (`print-kit-fixture.mjs`, mark `zz-print`), so it neither
 * needs nor touches the shared one. The club is British, so its golf cars are
 * buggies — the country words on paper. Desktop only: printing is desk work.
 *
 * WHAT IT CANNOT SEE: a real printer's margins, and a phone camera reading the
 * QR off paper in sunlight — the decoder reads the drawing, not the print.
 */

test.describe.configure({ mode: "serial" });
test.skip(({ browserName }) => browserName !== "chromium", "page.pdf is Chromium's");

const prisma = new PrismaClient();
let f: Awaited<ReturnType<typeof seedPrint>>;

test.beforeAll(async () => {
  f = await seedPrint();
});
test.afterAll(async () => {
  await teardownPrint();
  await prisma.$disconnect();
});

async function as(page: Page, baseURL: string, which: "cup" | "sf") {
  const c = f.cookies[which];
  await page.context().clearCookies();
  await page.context().addCookies([
    { name: "ng_session", value: c.session, url: baseURL },
    { name: "ng_active_event", value: c.event, url: baseURL },
  ]);
  // The printer is not this test's to open: count the presses instead.
  await page.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => {
      (window as unknown as { __printed: number }).__printed += 1;
    };
  });
}

async function open(page: Page, path: string) {
  await page.emulateMedia({ media: "screen" });
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Print kit" })).toBeVisible();
}

/** The cards and pages that would be printed: keys, which document, and the sheets they make. */
async function visible(page: Page) {
  return page.evaluate(() => ({
    cards: [...document.querySelectorAll<HTMLElement>("#pk-pages [data-card], #pk-pages [data-page]")].map((p) => ({ key: p.dataset.key ?? "", doc: p.dataset.doc ?? "", format: p.dataset.card ?? "page" })),
    sheets: document.querySelectorAll("#pk-pages .pk-sheet").length,
  }));
}

/** Every card's safe box and the starting sheet's page, measured for anything running off it. */
async function overflows(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const b of document.querySelectorAll<HTMLElement>("#pk-pages .pk-safe, #pk-pages [data-page]")) {
      if (b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1) out.push(`${b.closest<HTMLElement>("[data-key]")?.dataset.key}: ${b.scrollWidth}x${b.scrollHeight} in ${b.clientWidth}x${b.clientHeight}`);
    }
    return out;
  });
}

/** Every piece of text on the printed sheets, one string per text node, round codes left out. */
async function printedTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.getElementById("pk-pages")!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      if (el.closest("style, [data-code]")) continue;
      if (!el.closest(".pk-sheet")) continue;
      if (n.textContent?.trim()) out.push(n.textContent);
    }
    return out;
  });
}

/** The side of the square each QR is rasterised at: ~12 px a module, well above what a decoder needs. */
const QR_PX = 400;

/**
 * Each QR drawn on a sheet, rasterised in the page and read back by a decoder here — ONE AT A TIME.
 *
 * Memory is the point of the shape (CI, 2026-10-31: the worker died "JavaScript heap out of memory"
 * on the team cup). It used to return every code's pixels at once as a plain array of numbers: 22
 * codes x 400 x 400 x 4 = 14 million numbers, each one an object in Playwright's wire format, then
 * copied again into a Uint8ClampedArray. Now one code's bytes cross as a base64 string (~850 KB),
 * are viewed — not copied — as the decoder's input, and are dropped before the next is drawn.
 *
 * `damage` paints over the top-left finder pattern first: the CONTROL that a broken code does not read.
 */
async function decodeQrs(page: Page, opts: { only?: number; damage?: boolean } = {}): Promise<Array<{ drawn: string; read: string | null; doc: string; key: string }>> {
  const count = await page.locator("#pk-pages svg.pk-qr").count();
  const which = opts.only === undefined ? [...Array(count).keys()] : [opts.only];
  const out: Array<{ drawn: string; read: string | null; doc: string; key: string }> = [];
  for (const i of which) {
    const { drawn, b64, doc, key } = await page.evaluate(
      async ({ i, size, damage }) => {
        const svg = document.querySelectorAll<SVGSVGElement>("#pk-pages svg.pk-qr")[i];
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, size, size);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, size, size);
        if (damage) ctx.fillRect(0, 0, size * 0.35, size * 0.35);
        const bytes = ctx.getImageData(0, 0, size, size).data;
        let bin = "";
        for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
        const card = svg.closest<HTMLElement>("[data-card], [data-page]");
        return { drawn: svg.dataset.link ?? "", b64: btoa(bin), doc: card?.dataset.doc ?? "", key: card?.dataset.key ?? "" };
      },
      { i, size: QR_PX, damage: opts.damage ?? false },
    );
    const bytes = Buffer.from(b64, "base64");
    expect(bytes.length, "CONTROL: a whole raster crossed").toBe(QR_PX * QR_PX * 4);
    const pixels = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    out.push({ drawn, read: jsQR(pixels, QR_PX, QR_PX)?.data ?? null, doc, key });
  }
  return out;
}

/** The PDF Chromium would print, as its page sizes in points. */
async function pdfPages(page: Page): Promise<Array<{ w: number; h: number }>> {
  await page.emulateMedia({ media: "print" });
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
  await page.emulateMedia({ media: "screen" });
  return [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => ({ w: Math.round(Number(m[1])), h: Math.round(Number(m[2])) }));
}

/** The Stableford is in threes: one buggy of two and one of one per group. */
const buggiesPerGroup = 2;

test("the Stableford's paper: the normal card two to a sheet, readable, nothing it must not carry, every QR to /play", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await as(page, baseURL!, "sf");
  await open(page, `/print?round=${f.sf.stageId}`);

  // The checklist: a card per player, a sign per buggy, two spares, one starting sheet.
  const n = f.sf.players.length;
  const signs = f.sf.groups * buggiesPerGroup;
  await expect(page.getByText(`one per player · ${n} cards on ${Math.ceil(n / 2)} sheets`)).toBeVisible();
  await expect(page.getByText(`one per buggy · ${signs} cards on ${Math.ceil(signs / 2)} sheets`)).toBeVisible();
  // The document is named in the club's words: a British club's golf cars are buggies.
  await expect(page.locator("fieldset.card")).toContainText("Buggy signs — one per buggy");
  const { cards, sheets } = await visible(page);
  expect(cards.filter((p) => p.doc === "cards")).toHaveLength(n);
  expect(cards.filter((p) => p.doc === "signs")).toHaveLength(signs);
  expect(cards.filter((p) => p.doc === "spare")).toHaveLength(2);
  expect(cards.filter((p) => p.doc === "start")).toHaveLength(1);
  expect(cards.filter((p) => p.format === "fold-out"), "a group of three is never a fold-out").toEqual([]);
  // The Print button says the sheets.
  await expect(page.getByRole("button", { name: new RegExp(`^Print ${sheets} sheets$`) })).toBeVisible();

  // The long name: its initial and surname on its card, in full on its sign and the starting sheet.
  const longCard = page.locator(`#pk-pages [data-card][data-doc="cards"]`).filter({ hasText: "W. Fotheringay-Pemberton-Ashcombe" });
  await expect(longCard).toHaveCount(1);
  await expect(page.locator(`#pk-pages [data-card][data-doc="signs"]`).filter({ hasText: "W. Fotheringay-Pemberton-Ashcombe" })).toHaveCount(buggiesPerGroup);
  await expect(page.locator(`#pk-pages .pk-startpage`)).toContainText(LONG_NAME);
  expect(await overflows(page)).toEqual([]);

  // A shotgun: every card says the hole it starts on, large.
  await expect(longCard.locator(".pk-start")).toContainText(/Starts: Hole \d+/);
  // A Stableford card has its points column, for the Committee.
  await expect(longCard.locator("th", { hasText: /^Pts$/ })).toHaveCount(1);
  // The member whose index nobody has claimed is "to be confirmed", never a nought.
  await expect(page.locator(`#pk-pages [data-card][data-doc="cards"]`).filter({ hasText: "Unity Unclaimed" })).toContainText("To be confirmed");

  // Never on paper, read off every text on every sheet.
  const texts = await printedTexts(page);
  expect(texts.length, "CONTROL: the sweep read no text").toBeGreaterThan(200);
  expect(paperRefusals(texts)).toEqual([]);
  // CONTROL: the same collection sees an address put on a card.
  await page.evaluate(() => {
    const s = document.createElement("span");
    s.textContent = "ann@example.invalid";
    document.querySelector("#pk-pages [data-card] .pk-safe")!.appendChild(s);
  });
  expect(paperRefusals(await printedTexts(page)).length).toBe(1);
  await page.evaluate(() => document.querySelector("#pk-pages [data-card] .pk-safe span:last-child")?.remove());

  // The TourneyHQ line goes to /play, never the front door, and only in the foot.
  const brand = page.locator("#pk-pages .pk-brand");
  expect(await brand.count()).toBe(cards.length);
  await expect(brand.first()).toHaveText(/Scored live with TourneyHQ · .+\/play$/);

  // Every QR reads back to exactly the link it was drawn from, with the TourneyHQ mark in its centre
  // (level H — the decoder reads it WITH the mark, which is the point): the round's /play#CODE on the
  // two spare signs, and its OWN GROUP's — /play#CODE.t<n>, n the group's place in the tee sheet — on
  // every buggy sign and every scorecard (2026-11-05).
  const origin = new URL(baseURL!).origin;
  const code = `${f.sf.code.slice(0, 4)}-${f.sf.code.slice(4)}`;
  const qrs = await decodeQrs(page);
  expect(qrs.length, "one per scorecard, one per buggy sign and the two spares").toBe(n + signs + 2);
  const groupOf = (key: string, doc: string) => {
    if (doc === "signs") return Number(/^signs:Group (\d+)/.exec(key)![1]) - 1;
    // Three to a group, in the order the fixture lists its players.
    const at = f.sf.players.findIndex((p) => key === `cards:${p.id}`);
    expect(at, `${key} is no player of the fixture`).toBeGreaterThanOrEqual(0);
    return Math.floor(at / 3);
  };
  for (const q of qrs) {
    expect(q.read, "a QR did not decode").toBe(q.drawn);
    const want = q.doc === "spare" ? `${origin}/play#${code}` : `${origin}/play#${code}.t${groupOf(q.key, q.doc)}`;
    expect(q.read, `${q.doc} ${q.key}: the QR does not open its own group`).toBe(want);
  }
  expect(qrs.filter((q) => q.doc === "cards"), "every scorecard carries its group's QR").toHaveLength(n);
  // The mark is drawn in each: the app's own, through the one component that draws it.
  await expect(page.locator("#pk-pages svg.pk-qr [data-qr-logo]")).toHaveCount(n + signs + 2);
  // Each QR is a link to its own address (tappable on screen, only ink on paper).
  const links = await page.locator("#pk-pages a.pk-qrlink").evaluateAll((as) => as.map((a) => [(a as HTMLAnchorElement).href, a.querySelector("svg")?.getAttribute("data-link")]));
  expect(links).toHaveLength(n + signs + 2);
  for (const [href, drawn] of links) expect(href).toBe(drawn);
  // The card's code is typed under its QR, for a phone with no camera.
  const first = page.locator(`#pk-pages [data-card][data-doc="cards"]`).first();
  await expect(first.locator(".pk-cardcode-text")).toHaveText(code);

  // The PDF: the sheets on the button, cards on their side and the starting sheet upright — at A4…
  const a4 = await pdfPages(page);
  expect(a4).toHaveLength(sheets);
  expect(a4.filter((p) => p.w === 842 && p.h === 595)).toHaveLength(sheets - 1);
  expect(a4.filter((p) => p.w === 595 && p.h === 842)).toHaveLength(1);
  // …and at US Letter.
  await pressRadio(page.getByRole("radio", { name: "US Letter" }));
  expect(await overflows(page), "something runs off a Letter card").toEqual([]);
  const letter = await pdfPages(page);
  expect(letter).toHaveLength(sheets);
  expect(letter.filter((p) => p.w === 792 && p.h === 612)).toHaveLength(sheets - 1);
  expect(letter.filter((p) => p.w === 612 && p.h === 792)).toHaveLength(1);
  await pressRadio(page.getByRole("radio", { name: "A4" }));

  expect(errors, "a screen threw").toEqual([]);
});

test("printing stamps the cards; a moved group and a reissued code ask for just those again", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await as(page, baseURL!, "sf");
  await open(page, `/print?round=${f.sf.stageId}`);
  const ticked = (await visible(page)).cards.length;

  // The press records what went to the printer, and each foot says when — on the club's clock.
  const before = new Date();
  await page.getByRole("button", { name: /^Print \d+ sheets$/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  const after = new Date();
  const zone = f.zone;
  const days = new Set([formatDayAt(before, "en-US", zone), formatDayAt(after, "en-US", zone)]);
  const stamp = (await page.locator("#pk-pages .pk-stamp").first().innerText()).trim();
  expect(stamp).toMatch(/^Printed \d{1,2}:\d{2}( [AP]M)?, .+ · v1 · groups as of /);
  expect([...days].some((d) => stamp.includes(`, ${d} ·`)), `"${stamp}" is not today at the club (${[...days].join(" or ")}, ${zone})`).toBe(true);

  await open(page, `/print?round=${f.sf.stageId}`);
  await expect(page.locator("#pk-pages .pk-stamp").first(), "the printed cards' stamp is not on the reopened kit").toBeAttached();
  await expect(page.getByText("Not printed yet")).toHaveCount(0);
  // The warning, not the screen's own explanation of it (which uses the same words).
  await expect(page.getByRole("status").filter({ hasText: "out of date" })).toHaveCount(0);

  // Two players change groups.
  const stage = await prisma.stage.findUniqueOrThrow({ where: { id: f.sf.stageId } });
  const sheet = JSON.parse(stage.teeSheet);
  const [a, b] = [sheet.groups[0].playerIds[1], sheet.groups[1].playerIds[1]];
  sheet.groups[0].playerIds[1] = b;
  sheet.groups[1].playerIds[1] = a;
  await prisma.stage.update({ where: { id: f.sf.stageId }, data: { teeSheet: JSON.stringify(sheet) } });

  await open(page, `/print?round=${f.sf.stageId}`);
  // Their two cards, both groups' buggy signs (every sign names its whole group), and the starting sheet.
  const banner = page.getByRole("status").filter({ hasText: "out of date" });
  await expect(banner).toContainText(staleSentence(2 + 2 * buggiesPerGroup + 1));
  await expect(banner).toContainText("Group 1 — Buggy 1A sign");
  await expect(banner).toContainText("Group 2 — Buggy 2B sign");
  // The Tee sheet says so too.
  await page.goto(`/foursomes?round=${f.sf.stageId}&bust=${Date.now()}`);
  await expect(page.getByRole("status").filter({ hasText: staleSentence(2 + 2 * buggiesPerGroup + 1) })).toBeVisible();
  await page.getByRole("link", { name: /Reprint them in the Print kit/ }).click();

  // "Reprint these" lays out those and nothing else: 2 cards on 1 sheet, 4 signs on 2, the starting sheet.
  await page.getByRole("button", { name: "Reprint these" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  const reprinted = await visible(page);
  expect(reprinted.cards).toHaveLength(2 + 2 * buggiesPerGroup + 1);
  expect(reprinted.sheets).toBe(1 + 2 + 1);
  expect((await pdfPages(page)).length).toBe(reprinted.sheets);
  await expect(page.locator(`#pk-pages [data-card][data-key="signs:Group 1:A"] .pk-stamp`)).toContainText("v2");

  await open(page, `/print?round=${f.sf.stageId}`);
  await expect(page.locator("#pk-pages .pk-stamp").first(), "the reprinted cards' stamp is not on the reopened kit").toBeAttached();
  await expect(page.getByRole("status").filter({ hasText: "out of date" })).toHaveCount(0);
  expect((await visible(page)).cards.length).toBe(ticked);

  // A reissued code: every sheet carrying it is flagged — each buggy's sign, both spares and, since 2026-11-05, every scorecard (each carries its group's QR).
  await prisma.stage.update({ where: { id: f.sf.stageId }, data: { accessCode: "ZZPW2346" } });
  try {
    await open(page, `/print?round=${f.sf.stageId}`);
    await expect(page.getByRole("status").filter({ hasText: "out of date" })).toContainText(staleSentence(f.sf.groups * buggiesPerGroup + 2 + f.sf.players.length));
    // The banner names twelve sheets and then "and N more", and the scorecards come first, so the
    // spares are in the count above, not in the names; the audit test pins which docs go stale.
    await expect(page.getByRole("status").filter({ hasText: "out of date" })).toContainText("scorecard");
  } finally {
    await prisma.stage.update({ where: { id: f.sf.stageId }, data: { accessCode: f.sf.code } });
  }
  expect(errors, "a screen threw").toEqual([]);
});

test("the team cup: one fold-out card per match with both nines on it, and a sign per buggy carrying both codes", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await as(page, baseURL!, "cup");

  // From the Team cup screen's own door.
  await page.goto(`/cup?bust=${Date.now()}`);
  await page.getByRole("link", { name: "Print…" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Print kit" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("round")).toBe(f.cup.fourball);

  const { cards } = await visible(page);
  const cupCards = cards.filter((p) => p.doc === "cup");
  expect(cupCards).toHaveLength(5);
  // X1: both formats on one card is the one cup card that folds out — and says why.
  expect(cupCards.every((p) => p.format === "fold-out")).toBe(true);
  await expect(page.getByRole("note")).toContainText("because both formats of the day are on one card");
  expect(cards.filter((p) => p.doc === "signs")).toHaveLength(10);
  const first = page.locator(`#pk-pages [data-card][data-doc="cup"]`).first();
  await expect(first).toContainText("holes 10–18");
  await expect(first).toContainText("holes 1–9");
  await expect(first).toContainText("better ball");
  expect(await overflows(page)).toEqual([]);

  // Both codes on every sign, each QR read back to its own round.
  const origin = new URL(baseURL!).origin;
  const plain = new Set(f.cup.codes.map((c) => `${origin}/play#${c.slice(0, 4)}-${c.slice(4)}`));
  const qrs = await decodeQrs(page);
  expect(qrs.length).toBe(10 * 2 + 2);
  // A sign's code names the MATCH in the round it opens (2026-11-05): /play#CODE.m<match id>, the
  // match belonging to the round whose code it is. A code with no single match to name (the singles
  // round has two matches inside one four-ball) opens the round's list, plain.
  const withMatch: string[] = [];
  for (const q of qrs) {
    expect(q.read, "a QR did not decode, with the mark in its centre").toBe(q.drawn);
    const m = /^(.*\/play#[A-Z0-9]{4}-[A-Z0-9]{4})(?:\.m([A-Za-z0-9_-]+))?$/.exec(q.read ?? "");
    expect(m, `${q.read} is not a link to one of the cup's rounds`).not.toBeNull();
    expect(plain.has(m![1]), `${q.read} is not one of the cup's rounds`).toBe(true);
    if (m![2]) {
      const match = await prisma.match.findUniqueOrThrow({ where: { id: m![2] }, select: { stageId: true, stage: { select: { accessCode: true } } } });
      expect(`${m![1].split("#")[1]}`.replace("-", ""), `${q.read}: the match is in another round`).toBe(match.stage.accessCode);
      withMatch.push(q.read!);
    }
  }
  expect(withMatch.length, "no sign's QR opens its match").toBeGreaterThanOrEqual(10);
  // CONTROL: the same decoder, handed a code with a finder pattern painted out, reads nothing it should.
  const [broken] = await decodeQrs(page, { only: 0, damage: true });
  expect(broken.read === broken.drawn, "a damaged QR still decoded: the decoder is not reading the drawing").toBe(false);
  expect(paperRefusals(await printedTexts(page))).toEqual([]);
  expect((await pdfPages(page)).length).toBe((await visible(page)).sheets);

  // The singles session says its card is printed with the four-balls.
  await open(page, `/print?round=${f.cup.singles}`);
  await expect(page.getByText(/Printed with Four-balls — back nine/).first()).toBeVisible();
  expect(errors, "a screen threw").toEqual([]);
});

/**
 * THE SPONSOR SIGNS, AS THE SECRETARY PRINTS THEM AHEAD OF THE DAY (8 Dec 2026): a hole sign per announced
 * contest carrying today's contest sponsor, a QR sign for the live board, and the sponsors thanked at the
 * foot of the starting sheet. None is ticked to start, so the address asks for them. Last in the file: it
 * changes a sponsor and the board's visibility, and puts both back.
 */
test("the sponsor signs: a hole sign per contest, the live-scores QR and the sponsors on the starting sheet, stale when a sponsor changes", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const { kp, ld, poker } = f.sf.contests;
  const NEW_SPONSOR = `${SPONSOR_KP} and Sons`;
  const docs = "contest,live,start";
  await as(page, baseURL!, "sf");
  try {
    await open(page, `/print?round=${f.sf.stageId}&docs=${docs}`);

    // The checklist offers them, one hole sign per announced contest on this round and one live sign; the poker school has none.
    await expect(page.locator("#pk-contest-status")).toBeAttached();
    await expect(page.getByText("one per closest to the pin, long drive or straightest drive on this round's holes · 2 pages")).toBeVisible();
    await expect(page.getByText("one for the event, for the clubhouse, the bar, the halfway house · 1 page")).toBeVisible();
    const shown = await visible(page);
    expect(shown.cards.filter((p) => p.doc === "contest").map((p) => p.key).sort()).toEqual([`contest:${kp.id}`, `contest:${ld.id}`].sort());
    expect(shown.cards.some((p) => p.key === `contest:${poker}`), "a poker school got a hole sign").toBe(false);
    expect(shown.cards.filter((p) => p.doc === "live")).toHaveLength(1);
    expect(shown.cards.filter((p) => p.doc === "start")).toHaveLength(1);
    expect(shown.cards.every((p) => p.format === "page"), "a sponsor sign that is not a full page").toBe(true);
    expect(await overflows(page), "something runs off a sponsor page").toEqual([]);

    // Each hole sign: the contest, the hole, its par from this fixture's card, and the sponsor as text. No prize, no yardage.
    for (const [c, sponsor] of [[kp, SPONSOR_KP], [ld, SPONSOR_LD]] as const) {
      const sign = page.locator(`#pk-pages [data-page][data-key="contest:${c.id}"]`);
      await expect(sign.locator(".pk-bignum")).toHaveText(String(c.hole));
      await expect(sign.locator(".pk-bigpar")).toHaveText(`Par ${c.par}`);
      await expect(sign.locator(".pk-bigsponsor")).toContainText("Sponsored by");
      await expect(sign.locator("[data-sponsor]")).toHaveText(sponsor);
      await expect(sign, "a prize, a rule or a yardage on a hole sign").not.toContainText(/prize|yards|\byd\b|\$|£/i);
    }
    // The starting sheet thanks both sponsors, in the order their contests were made.
    await expect(page.locator("#pk-pages .pk-startpage .pk-sponsors")).toHaveText(`Thank you to our sponsors: ${SPONSOR_KP} · ${SPONSOR_LD}`);

    // The live sign's QR reads back to the public board's address, and a damaged one does not (CONTROL).
    const origin = new URL(baseURL!).origin;
    const qrs = await decodeQrs(page);
    expect(qrs).toHaveLength(1);
    expect(qrs[0].doc).toBe("live");
    expect(qrs[0].read, "the live QR did not decode").toBe(qrs[0].drawn);
    expect(qrs[0].read).toBe(`${origin}/live/${f.sf.shareToken}`);
    const [broken] = await decodeQrs(page, { only: 0, damage: true });
    expect(broken.read === broken.drawn, "a damaged QR still decoded: the decoder is not reading the drawing").toBe(false);
    await expect(page.locator("#pk-pages [data-doc='live'] [data-code]")).toContainText(`/live/${f.sf.shareToken}`);

    // Nothing on them paper must not carry (an email, a phone number, an amount, a word of a sale).
    const texts = await printedTexts(page);
    expect(texts.length, "CONTROL: the sweep read no text").toBeGreaterThan(20);
    expect(paperRefusals(texts)).toEqual([]);

    // Print: four pages (two hole signs, the live sign, the starting sheet), each stamped.
    await page.getByRole("button", { name: /^Print 4 sheets$/ }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
    await expect(page.locator(`#pk-pages [data-key="live:board"] .pk-stamp`)).toContainText("v1");
    await expect(page.locator(`#pk-pages [data-key="contest:${kp.id}"] .pk-stamp`)).toContainText("v1");
    expect((await pdfPages(page)).filter((p) => p.w === 595 || p.w === 612).length, "each sponsor page is one portrait sheet").toBe(4);

    await open(page, `/print?round=${f.sf.stageId}&docs=${docs}`);
    await expect(page.locator("#pk-contest-status")).toContainText("Printed · version 1");
    await expect(page.locator("#pk-live-status")).toContainText("Printed · version 1");
    await expect(page.getByRole("status").filter({ hasText: "out of date" })).toHaveCount(0);

    // The organizer changes the sponsor on Prizes & side games, where the sponsor is named.
    await new PrizesScreen(page).open(f.sf.stageId);
    const card = page.locator("div", { hasText: KP_NAME }).filter({ has: page.getByRole("button", { name: /^Remove (this game|the game)$/ }) }).last();
    await expect(card, "the contest is not on the organizer's screen").toBeVisible({ timeout: 20_000 });
    await card.getByRole("button", { name: "Change sponsor" }).click();
    await card.getByLabel("Sponsored by").fill(NEW_SPONSOR);
    await card.getByRole("button", { name: "Save sponsor" }).click();
    await expect(card.getByText(NEW_SPONSOR)).toBeVisible({ timeout: 20_000 });

    // That hole sign and the starting sheet now read out of date; the other hole sign and the live sign do not.
    await open(page, `/print?round=${f.sf.stageId}&docs=${docs}`);
    await expect(page.getByRole("status").filter({ hasText: "out of date" })).toContainText(staleSentence(2));
    await expect(page.locator("#pk-contest-status")).toHaveText("1 out of date");
    await expect(page.locator("#pk-start-status")).toHaveText("1 out of date");
    await expect(page.locator("#pk-live-status"), "a sponsor change marked the live sign out of date").toContainText("Printed · version 1");
    await page.getByRole("button", { name: "Reprint these" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
    await expect(page.locator(`#pk-pages [data-key="contest:${kp.id}"] .pk-stamp`)).toContainText("v2");
    await expect(page.locator(`#pk-pages [data-key="contest:${kp.id}"] [data-sponsor]`)).toHaveText(NEW_SPONSOR);
    await expect(page.locator(`#pk-pages [data-key="live:board"]`), "the live sign was reprinted though nothing on it changed").toHaveCount(0);

    // The board goes private: there is no address to print, and the live sign says why.
    await prisma.event.update({ where: { id: f.sf.eventId }, data: { leaderboardVisibility: "participants" } });
    await open(page, `/print?round=${f.sf.stageId}&docs=${docs}`);
    await expect(page.getByText("The leaderboard is not public, so there is no live-scores address to print")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /Live scores sign/ })).toBeDisabled();
    await expect(page.locator(`#pk-pages [data-doc="live"]`)).toHaveCount(0);
  } finally {
    await prisma.event.update({ where: { id: f.sf.eventId }, data: { leaderboardVisibility: "public" } });
    await prisma.contest.update({ where: { id: kp.id }, data: { sponsorName: SPONSOR_KP } });
  }
  expect(errors, "a screen threw").toEqual([]);
});
