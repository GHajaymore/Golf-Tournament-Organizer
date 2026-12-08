import { test, expect, type Page } from "./coverage";
import { seedFits, teardownFits } from "./print-kit-fits-fixture.mjs";

/**
 * EVERY CARD IS THE NORMAL SCORECARD, MEASURED AT PRINT SIZE (panel ruling of 30
 * Oct 2026, 3.5; Ajay: "any card is the card size").
 *
 * For every round of the fits fixture (`print-kit-fits-fixture.mjs` — every shape
 * a card is asked to hold, at its hardest), on US Letter and on A4, with print
 * media emulated, each `[data-card]` is measured in the browser:
 *
 *   1. its trim is 241.3 × 95.25 mm (a fold-out 241.3 × 190.5), within 0.5 px;
 *   2. every element in it sits inside the safe box (the trim less 4 mm), and none
 *      is clipped (scroll size beyond client size), and no line is shorter than
 *      its face's letters (ascent + descent: at 1.3 em Oswald's descenders were cut,
 *      and only Firefox, which counts them as overflow, said so — 31 Oct);
 *   3. no text under 7 pt; a sign's code at 40 pt or more; every QR 30 mm or more (a scorecard's corner:
 *      15 mm, clear of the grid, signatures, note and foot), and no QR module finer than 0.33 mm;
 *   4. two cards to a sheet (a fold-out one), none crossing its sheet's edge;
 *   5. a fold-out ONLY where the ruling allows one (X1 the cup mixed day, X2 a group
 *      of five as a group card) — any other would be a quiet shrink-around.
 *
 * The CONTROLS run first and must be REPORTED by the same measuring function: a
 * 200-character unbreakable name forced into a card, and a card styled at 6 pt.
 *
 * Chromium here, and WebKit in the round (`E2E_ENGINE=webkit`, `E2E_PLAIN_HTTP=1`):
 * Safari lays type out differently. WHAT IT CANNOT SEE: a real printer's scaling —
 * which is why every sheet carries the 50 mm line to measure.
 */
test.describe.configure({ mode: "serial" });

type Ev = { eventId: string; rounds: Record<string, string>; contests?: number; cookie: { session: string; event: string } };
type Fits = { orgId: string; events: Record<string, Ev> };
let f: Fits;

test.beforeAll(async () => {
  f = (await seedFits()) as unknown as Fits;
});
test.afterAll(async () => {
  await teardownFits();
});

const MM = 96 / 25.4;

async function as(page: Page, baseURL: string, key: string) {
  const c = f.events[key].cookie;
  await page.context().clearCookies();
  await page.context().addCookies([
    { name: "ng_session", value: c.session, url: baseURL },
    { name: "ng_active_event", value: c.event, url: baseURL },
  ]);
}

/** Everything wrong with the cards on the page, one line each. The function the controls prove. */
async function measure(page: Page): Promise<{ problems: string[]; cards: Array<{ key: string; format: string }>; sheets: number }> {
  return page.evaluate((MM) => {
    const problems: string[] = [];
    const cards: Array<{ key: string; format: string }> = [];
    const PT = 96 / 72;
    // The face's content area (ascent + descent), as the browser measures it: what Firefox counts as a line's overflow.
    const ctx = document.createElement("canvas").getContext("2d")!;
    const sheets = [...document.querySelectorAll<HTMLElement>("#pk-pages .pk-sheet")];
    for (const sheet of sheets) {
      const sr = sheet.getBoundingClientRect();
      const inSheet = [...sheet.querySelectorAll<HTMLElement>("[data-card]")];
      const fold = inSheet.some((c) => c.dataset.card === "fold-out");
      if (inSheet.length > (fold ? 1 : 2)) problems.push(`a sheet holds ${inSheet.length} cards`);
      for (const card of inSheet) {
        const key = card.dataset.key ?? "?";
        cards.push({ key, format: card.dataset.card ?? "" });
        const r = card.getBoundingClientRect();
        const wantH = (card.dataset.card === "fold-out" ? 190.5 : 95.25) * MM;
        if (Math.abs(r.width - 241.3 * MM) > 0.5 || Math.abs(r.height - wantH) > 0.5) problems.push(`${key}: trim ${(r.width / MM).toFixed(2)} × ${(r.height / MM).toFixed(2)} mm`);
        if (r.left < sr.left - 0.5 || r.right > sr.right + 0.5 || r.top < sr.top - 0.5 || r.bottom > sr.bottom + 0.5) problems.push(`${key}: crosses its sheet's edge`);
        const safe = { l: r.left + 4 * MM - 0.5, t: r.top + 4 * MM - 0.5, r: r.right - 4 * MM + 0.5, b: r.bottom - 4 * MM + 0.5 };
        for (const el of card.querySelectorAll<HTMLElement | SVGElement>("*")) {
          if (el.tagName === "STYLE" || el.tagName === "path" || el.tagName === "rect") continue;
          const er = el.getBoundingClientRect();
          if (er.width === 0 && er.height === 0) continue;
          const what = `${key}: <${el.tagName.toLowerCase()} class="${(el.getAttribute("class") ?? "").slice(0, 30)}"> "${(el.textContent ?? "").trim().slice(0, 30)}"`;
          if (er.left < safe.l || er.top < safe.t || er.right > safe.r || er.bottom > safe.b) problems.push(`${what} outside the safe box`);
          const h = el as HTMLElement;
          if (h.clientWidth > 0 && (h.scrollWidth > h.clientWidth + 1 || h.scrollHeight > h.clientHeight + 1)) problems.push(`${what} clipped ${h.scrollWidth}×${h.scrollHeight} in ${h.clientWidth}×${h.clientHeight}`);
          const style = getComputedStyle(el);
          const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim());
          if (ownText && Number.isFinite(parseFloat(style.lineHeight))) {
            ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const m = ctx.measureText("Hg");
            const area = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
            if (parseFloat(style.lineHeight) + 0.5 < area) problems.push(`${what}: a line of ${parseFloat(style.lineHeight).toFixed(1)} px cuts its letters (${area.toFixed(1)} px)`);
          }
          if (ownText && parseFloat(style.fontSize) < 7 * PT - 0.01) problems.push(`${what} at ${(parseFloat(style.fontSize) / PT).toFixed(1)} pt`);
          if (el.classList.contains("pk-code") && parseFloat(style.fontSize) < 40 * PT - 0.01) problems.push(`${what}: a code under 40 pt`);
          if (el.classList.contains("pk-qr")) {
            // A sign's code is 30 mm or more; the scorecard's corner (2026-11-05) is what four players leave room for: 15 mm.
            const floor = el.closest(".pk-cardcode") ? 15 : 30;
            if (Math.min(er.width, er.height) < floor * MM - 0.5) problems.push(`${key}: a QR of ${(er.width / MM).toFixed(1)} mm`);
            // And no module finer than 0.33 mm, the level-H code with the mark in it being denser than before.
            const modules = (el as unknown as SVGSVGElement).viewBox.baseVal.width;
            if (er.width / modules < 0.33 * MM - 0.01) problems.push(`${key}: a QR with modules of ${(er.width / modules / MM).toFixed(2)} mm`);
          }
        }
        // THE SCORECARD'S CORNER (2026-11-05): its QR and typed code sit clear of the grid, the signature lines, their
        // note, the foot and the fold-out's member list — the room four players leave is the room it was sized to.
        const corner = card.querySelector<HTMLElement>(".pk-cardcode");
        if (corner) {
          const cr = corner.getBoundingClientRect();
          for (const sel of [".pk-grid", ".pk-sigs", ".pk-note", ".pk-foot", ".pk-memberlist"]) {
            for (const o of card.querySelectorAll<HTMLElement>(sel)) {
              const or = o.getBoundingClientRect();
              if (or.width === 0 || or.height === 0) continue;
              if (cr.left < or.right - 0.5 && cr.right > or.left + 0.5 && cr.top < or.bottom - 0.5 && cr.bottom > or.top + 0.5) problems.push(`${key}: the QR corner overlaps ${sel}`);
            }
          }
        }
      }
    }
    return { problems, cards, sheets: sheets.length };
  }, MM);
}

async function open(page: Page, round: string, extra = "") {
  // On paper the page is only its sheets: the heading is looked for on screen.
  await page.emulateMedia({ media: "screen" });
  await page.goto(`/print?round=${round}&docs=cards,cup,slips,signs,spare,start${extra}&bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Print kit" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("CONTROL: the measure reports a name that overflows and type under 7 pt", async ({ page, baseURL }) => {
  await as(page, baseURL!, "individual");
  await open(page, f.events.individual.rounds.medal);
  await page.emulateMedia({ media: "print" });
  expect((await measure(page)).problems, "the clean page is not clean").toEqual([]);
  // A 200-character unbreakable name forced into the first card's first name cell.
  await page.evaluate(() => {
    const n = document.querySelector<HTMLElement>("#pk-pages [data-card] .pk-name")!;
    n.textContent = "W".repeat(200);
  });
  const long = (await measure(page)).problems;
  expect(long.some((p) => /clipped|outside the safe box/.test(p)), `the forced name was not reported: ${long.join(" | ")}`).toBe(true);
  // A card at 6 pt.
  await open(page, f.events.individual.rounds.medal);
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("#pk-pages [data-card] .pk-fig")!.style.fontSize = "6pt";
  });
  const small = (await measure(page)).problems;
  expect(small.some((p) => / at 6\.0 pt$/.test(p)), `6 pt was not reported: ${small.join(" | ")}`).toBe(true);
  // A name set at the 1.3 em that cut Oswald's descenders, in every browser.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("#pk-pages [data-card] .pk-name")!.style.lineHeight = "1.3";
  });
  const short = (await measure(page)).problems;
  expect(short.some((p) => /cuts its letters/.test(p)), `a line shorter than its letters was not reported: ${short.join(" | ")}`).toBe(true);
});

/** Which rounds, which layouts, and where the ruling allows a fold-out (X1–X3). */
const CASES: Array<{ event: string; round: string; extra?: string; foldouts: (keys: string[]) => string[] }> = [
  { event: "individual", round: "medal", foldouts: () => [] },
  // X2: as group cards, the group of five folds out — and only it.
  { event: "individual", round: "medal", extra: "&cards=group", foldouts: (k) => k.filter((x) => x === "cards:group:Group 4") },
  { event: "individual", round: "medal", extra: "&signs=group", foldouts: () => [] },
  { event: "individual", round: "stableford", foldouts: () => [] },
  { event: "individual", round: "stableford", extra: "&cards=group", foldouts: (k) => k.filter((x) => x === "cards:group:Group 4") },
  { event: "fourball", round: "fourball", foldouts: () => [] },
  // X3: the side of four long names cannot hold them on two lines; the side of short ones can.
  { event: "scramble", round: "scramble", foldouts: (k) => k.filter((x) => x.startsWith("cards:side:Wilhelmina")) },
  { event: "foursomes", round: "foursomes", foldouts: () => [] },
  { event: "singles", round: "singles", foldouts: () => [] },
  { event: "cup18", round: "fourball18", foldouts: () => [] },
  // X1: the mixed day's every cup card folds out; its signs do not.
  { event: "cupmixed", round: "fourball", foldouts: (k) => k.filter((x) => x.startsWith("cup:")) },
];

for (const paper of ["letter", "a4"] as const) {
  test(`every card on ${paper === "a4" ? "A4" : "US Letter"} is the normal scorecard, or a fold-out only where the ruling allows`, async ({ page, baseURL }) => {
    test.setTimeout(240_000);
    const seen = new Set<string>();
    for (const c of CASES) {
      await as(page, baseURL!, c.event);
      await open(page, f.events[c.event].rounds[c.round], `${c.extra ?? ""}&paper=${paper}`);
      await page.emulateMedia({ media: "print" });
      const m = await measure(page);
      const where = `${String(c.event)}/${c.round}${c.extra ?? ""}`;
      expect(m.cards.length, `${where}: nothing was measured`).toBeGreaterThan(0);
      expect(m.problems, where).toEqual([]);
      const folded = m.cards.filter((x) => x.format === "fold-out").map((x) => x.key).sort();
      expect(folded, `${where}: a fold-out the ruling does not allow, or a missing one`).toEqual(c.foldouts(m.cards.map((x) => x.key)).sort());
      for (const x of m.cards) seen.add(x.key.split(":")[0]);
      await page.emulateMedia({ media: "screen" });
    }
    // Every kind of card was measured, the fold-out among them.
    expect([...seen].sort()).toEqual(["cards", "cup", "signs", "slips", "spare"]);
  });
}

/**
 * THE FULL PAGES (8 Dec 2026): the starting sheet and the two sponsor signs are each a portrait page, `[data-page]`,
 * not a card. The starting sheet's page is `overflow: hidden`, so a row too many cut its foot off the paper and
 * nothing said so; every page is measured here the way the cards are, and a CONTROL forces an overflow first.
 *
 *   1. every element sits inside the sheet less 6 mm, and inside its own page, and nothing is clipped;
 *   2. no text under 7 pt, and nothing runs into the foot the page keeps for its stamp;
 *   3. a hole sign's number 80 mm tall (a digit's own ink, measured), its sponsor's name 15 mm and up;
 *   4. the live QR 60 mm or more, no module under 0.33 mm.
 */
async function measurePages(page: Page): Promise<{ problems: string[]; pages: Array<{ key: string; doc: string }> }> {
  return page.evaluate((MM) => {
    const problems: string[] = [];
    const pages: Array<{ key: string; doc: string }> = [];
    const PT = 96 / 72;
    const ctx = document.createElement("canvas").getContext("2d")!;
    for (const pg of document.querySelectorAll<HTMLElement>("#pk-pages [data-page]")) {
      const key = pg.dataset.key ?? "?";
      pages.push({ key, doc: pg.dataset.doc ?? "" });
      const sheet = pg.closest<HTMLElement>(".pk-sheet")!;
      const sr = sheet.getBoundingClientRect();
      const pr = pg.getBoundingClientRect();
      if (pr.height <= pr.width) problems.push(`${key}: the page is not portrait`);
      const safe = { l: sr.left + 6 * MM - 0.5, t: sr.top + 6 * MM - 0.5, r: sr.right - 6 * MM + 0.5, b: sr.bottom - 6 * MM + 0.5 };
      // Height only: the sideways reading is the shared check's (`one-320-fit-check`); a line running off the side is an element outside its page, below.
      if (pg.scrollHeight > pg.clientHeight + 1) problems.push(`${key}: the page is clipped ${pg.scrollHeight} in ${pg.clientHeight}`);
      const foot = pg.querySelector<HTMLElement>(".pk-startfoot");
      const footTop = foot ? foot.getBoundingClientRect().top : null;
      if (!foot) problems.push(`${key}: the page has no foot`);
      for (const el of pg.querySelectorAll<HTMLElement | SVGElement>("*")) {
        if (el.tagName === "STYLE" || el.tagName === "path" || el.tagName === "rect") continue;
        const er = el.getBoundingClientRect();
        if (er.width === 0 && er.height === 0) continue;
        const what = `${key}: <${el.tagName.toLowerCase()} class="${(el.getAttribute("class") ?? "").slice(0, 30)}"> "${(el.textContent ?? "").trim().slice(0, 30)}"`;
        if (er.left < safe.l || er.top < safe.t || er.right > safe.r || er.bottom > safe.b) problems.push(`${what} outside the 6 mm safe box`);
        if (er.left < pr.left - 0.5 || er.top < pr.top - 0.5 || er.right > pr.right + 0.5 || er.bottom > pr.bottom + 0.5) problems.push(`${what} outside its page`);
        if (footTop !== null && !el.closest(".pk-startfoot") && er.bottom > footTop + 0.5) problems.push(`${what} runs into the foot`);
        const h = el as HTMLElement;
        if (!(el instanceof SVGElement) && h.clientWidth > 0 && getComputedStyle(el).overflow !== "visible" && h.scrollHeight > h.clientHeight + 1) {
          problems.push(`${what} clipped ${h.scrollHeight} in ${h.clientHeight}`);
        }
        const style = getComputedStyle(el);
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim());
        if (ownText && parseFloat(style.fontSize) < 7 * PT - 0.01) problems.push(`${what} at ${(parseFloat(style.fontSize) / PT).toFixed(1)} pt`);
        if (el.classList.contains("pk-bignum")) {
          // The digit's own ink, in the face that prints: a number read from the tee.
          ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const ink = ctx.measureText((el.textContent ?? "").trim()).actualBoundingBoxAscent;
          if (ink < 80 * MM) problems.push(`${key}: the hole number is ${(ink / MM).toFixed(1)} mm tall, under 80 mm`);
        }
        if (el.hasAttribute("data-sponsor") && parseFloat(style.fontSize) < 15 * MM - 0.1) problems.push(`${key}: the sponsor's name is set at ${(parseFloat(style.fontSize) / MM).toFixed(1)} mm, under 15 mm`);
        if (el.classList.contains("pk-qr")) {
          if (Math.min(er.width, er.height) < 60 * MM - 0.5) problems.push(`${key}: a QR of ${(er.width / MM).toFixed(1)} mm, under 60 mm`);
          const modules = (el as unknown as SVGSVGElement).viewBox.baseVal.width;
          if (er.width / modules < 0.33 * MM - 0.01) problems.push(`${key}: a QR with modules of ${(er.width / modules / MM).toFixed(2)} mm`);
        }
      }
    }
    return { problems, pages };
  }, MM);
}

async function openPages(page: Page, round: string, paper: "a4" | "letter" = "letter") {
  await page.emulateMedia({ media: "screen" });
  await page.goto(`/print?round=${round}&docs=contest,live,start&paper=${paper}&bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Print kit" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("CONTROL: the page measure reports a starting sheet with a row too many, and a hole number set too small", async ({ page, baseURL }) => {
  await as(page, baseURL!, "individual");
  await openPages(page, f.events.individual.rounds.medal);
  await page.emulateMedia({ media: "print" });
  const clean = await measurePages(page);
  expect(clean.pages.filter((p) => p.doc === "start").length, "no starting sheet was measured").toBeGreaterThan(0);
  expect(clean.problems, "the clean page is not clean").toEqual([]);
  // Twenty rows more than the page holds: the foot is pushed off the paper, as it was, silently, before this measure.
  await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>("#pk-pages .pk-startpage tbody")!;
    const row = body.querySelector("tr")!;
    for (let i = 0; i < 20; i++) body.appendChild(row.cloneNode(true));
  });
  const over = (await measurePages(page)).problems;
  expect(over.some((p) => /clipped|outside its page|runs into the foot/.test(p)), `the forced overflow was not reported: ${over.join(" | ")}`).toBe(true);
});

test("CONTROL: a sign's number under 80 mm, a sponsor under 15 mm and a QR under 60 mm are reported", async ({ page, baseURL }) => {
  await as(page, baseURL!, "sponsored");
  await openPages(page, f.events.sponsored.rounds.medal);
  await page.emulateMedia({ media: "print" });
  // Whatever the clean pages say (the next test holds them to none), the floors below are not among it.
  const before = (await measurePages(page)).problems;
  expect(before.filter((p) => /under (80|15|60) mm/.test(p)), "a floor was already broken before the control").toEqual([]);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("#pk-pages .pk-bignum")!.style.fontSize = "120pt";
    document.querySelector<HTMLElement>("#pk-pages [data-sponsor]")!.style.fontSize = "10mm";
    document.querySelector<HTMLElement>("#pk-pages svg.pk-qr")!.style.width = "40mm";
  });
  const small = (await measurePages(page)).problems;
  expect(small.some((p) => /hole number is .* under 80 mm/.test(p)), `a small hole number was not reported: ${small.join(" | ")}`).toBe(true);
  expect(small.some((p) => /sponsor's name is set at .* under 15 mm/.test(p)), `a small sponsor was not reported: ${small.join(" | ")}`).toBe(true);
  expect(small.some((p) => /a QR of .* under 60 mm/.test(p)), `a small QR was not reported: ${small.join(" | ")}`).toBe(true);
});

for (const paper of ["letter", "a4"] as const) {
  test(`${paper === "a4" ? "A4" : "US Letter"}: the full starting sheet of twenty-six players, and the sponsor signs with six 60-character sponsors, fit their pages`, async ({ page, baseURL }) => {
    test.setTimeout(240_000);
    // Twenty-six players and no sponsor: a FULL page, the most `startRowsFor` lets on US Letter.
    await as(page, baseURL!, "full");
    await openPages(page, f.events.full.rounds.medal, paper);
    await page.emulateMedia({ media: "print" });
    const full = await measurePages(page);
    expect(full.pages.filter((p) => p.doc === "start"), "twenty-six rows are one page").toHaveLength(1);
    expect(full.problems, `${paper}: the twenty-six-row starting sheet`).toEqual([]);
    await page.emulateMedia({ media: "screen" });

    // Six contests, each with a sponsor of the longest length, and the same thirty players.
    await as(page, baseURL!, "sponsored");
    await openPages(page, f.events.sponsored.rounds.medal, paper);
    await page.emulateMedia({ media: "print" });
    const m = await measurePages(page);
    expect(m.pages.filter((p) => p.doc === "contest"), "a hole sign per contest that has a hole, and one that has none").toHaveLength(f.events.sponsored.contests!);
    expect(m.pages.filter((p) => p.doc === "live")).toHaveLength(1);
    expect(m.pages.filter((p) => p.doc === "start").length, "six long sponsors take rows from the page").toBeGreaterThanOrEqual(2);
    expect(m.problems, `${paper}: the sponsor pages`).toEqual([]);
    // Every sponsor is named on the starting sheet's foot, whole.
    const foot = await page.locator("#pk-pages .pk-startpage .pk-sponsors").first().innerText();
    expect(foot.startsWith("Thank you to our sponsors: ")).toBe(true);
    expect(foot.split(" · ")).toHaveLength(6);
    await page.emulateMedia({ media: "screen" });
  });
}

test("the sheet count on the button is the sheets laid out", async ({ page, baseURL, browserName }) => {
  test.skip(browserName !== "chromium", "page.pdf is Chromium's");
  await as(page, baseURL!, "individual");
  await open(page, f.events.individual.rounds.medal);
  const m = await measure(page);
  await expect(page.getByRole("button", { name: new RegExp(`^Print ${m.sheets} sheets$`) })).toBeVisible();
  // And the PDF Chromium would print has that many pages.
  await page.emulateMedia({ media: "print" });
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
  expect([...pdf.matchAll(/\/Type\s*\/Page[^s]/g)].length).toBe(m.sheets);
});
