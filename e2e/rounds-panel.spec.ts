import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre, returnCard, saidBeside, scrollRefusalIntoView, dayIn } from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";

/**
 * ROUNDS & FORMATS AS A TIMELINE (`?view=timeline`, behind its switch, 2026-10-30).
 *
 * The QA & Test Lead's guards for step 1 of the rehaul, written before the switch can be turned
 * on. The open round's settings move into a side panel, inside the round's own card; this walks
 * the panel the way an organizer meets it, at every width the suite runs (320, 393, 1280):
 *
 *   the switch      off by default: no panel, the round unfolds inline as it always has
 *   the panel       a named modal; focus moves in; nothing wider than the screen; its last
 *                   control can be reached AND pressed (nothing lies over it); the page behind
 *                   does not scroll. Docked at 1280 it is a named region instead, not modal, and
 *                   the page is not locked
 *   closing         Escape closes it and gives focus back to the round; a press outside closes it
 *                   (below 1280); docked, a press on another round switches to it in one press
 *   over the panel  an alertdialog opened over it takes Escape first; the panel stays open
 *   one at a time   opening another round leaves exactly one panel showing
 *   one copy        no id is in the page twice, with the switch off or on (a round's controls
 *                   drawn twice would be)
 *   it saves        a choice made in the panel is stored and is still there after a reload
 *   a refusal       what deleting a round with a card would destroy is said beside Delete
 *
 * WHAT IT CANNOT SEE: the keyboard's Tab order inside the panel, and Safari's engine unless the
 * run asks for it (`E2E_ENGINE=webkit`). No dialog of the Rounds screen's own opens over the panel
 * (the delete confirmation is inline), so "over the panel" is walked at every width with a stand-in
 * alertdialog built of the app's own `.dialog-backdrop` / `.dialog`, placed inside the panel where a
 * component's dialog would render: it pins the panel's half of the contract (it yields Escape, it lies
 * under a dialog), not any one dialog's. The last test walks a REAL one, the console shell's Suspend
 * play confirm, docked at 1280 (H43).
 */

const markFor = (project: string) => `zz-rpanel-${project}`;

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-rpanel-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function open(page: Page, timeline: boolean, ready: ReturnType<Page["locator"]>) {
  await page.goto(`/stages?${timeline ? "view=timeline&" : ""}bust=${Date.now()}`);
  await expect(ready, "Rounds has not drawn the round the next step presses").toBeEnabled({ timeout: 20_000 });
}
const head = (page: Page, stageId: string) => page.locator(`[id="round-${stageId}"] button[aria-expanded]`).first();
// The round's panel, either way it is drawn: a modal dialog below 1280, a named region docked
// beside the list from 1280 (`SidePanel`'s `dock`, 2 Nov: docked, the list must take presses).
const visibleDialogs = (page: Page) => page.locator(".side-panel:visible");
const isDocked = (page: Page) => page.viewportSize()!.width >= 1280;
const panelRole = (page: Page) => (isDocked(page) ? "region" : "dialog");
const duplicateIds = (page: Page) =>
  page.evaluate(() => {
    const seen = new Map<string, number>();
    for (const el of document.querySelectorAll("[id]")) seen.set(el.id, (seen.get(el.id) ?? 0) + 1);
    return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
  });

test("the timeline opens one round at a time in a named panel that fits the screen, closes on Escape or outside, and saves", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  try {
    // Three rounds, so none opens on arrival (the screen opens the first of one or two).
    const { event, stages } = await makeEvent(club, "Spring Meeting", { stages: [{}, {}, {}], players: 4 });
    await signIn(context, baseURL!, club, event.id);
    const [r1, r2] = stages;

    // ── the switch is OFF by default: today's screen, no panel ──
    await open(page, false, head(page, r1.id));
    await head(page, r1.id).click();
    await expect(head(page, r1.id)).toHaveAttribute("aria-expanded", "true");
    await expect(visibleDialogs(page), "a panel opened with the switch off").toHaveCount(0);
    await expect(page.locator(`[id="round-${r1.id}"]`).getByLabel(/^Holes for Round 1$/), "today's screen does not unfold the round inline").toBeVisible();
    expect(await duplicateIds(page), "ids on today's /stages more than once").toEqual([]);

    // ── the timeline: nothing open on arrival ──
    await open(page, true, head(page, r1.id));
    await expect(visibleDialogs(page)).toHaveCount(0);
    await centre(head(page, r1.id));
    await head(page, r1.id).click();
    const docked = isDocked(page);
    const panel = page.getByRole(panelRole(page), { name: "Round 1" });
    await expect(panel).toBeVisible();
    if (docked) await expect(panel, "the docked panel still says it is modal").not.toHaveAttribute("aria-modal", /.*/);
    else await expect(panel).toHaveAttribute("aria-modal", "true");
    await expect(visibleDialogs(page)).toHaveCount(1);
    expect(await panel.evaluate((p) => p.contains(document.activeElement)), "focus did not move into the panel").toBe(true);

    // ── it fits: nothing wider than the screen, the panel inside it, its last control reachable ──
    const fit = await page.evaluate(() => {
      const p = [...document.querySelectorAll(".side-panel")].find((d) => d.getClientRects().length > 0);
      const box = p!.getBoundingClientRect();
      return { overflow: document.documentElement.scrollWidth - innerWidth, left: box.left, right: box.right, width: innerWidth, bodyScroll: getComputedStyle(document.body).overflow };
    });
    expect(fit.overflow, "the page scrolls sideways with the panel open").toBeLessThanOrEqual(0);
    expect(fit.left, "the panel starts off the screen").toBeGreaterThanOrEqual(-0.5);
    expect(fit.right, "the panel runs off the screen").toBeLessThanOrEqual(fit.width + 0.5);
    if (docked) expect(fit.bodyScroll, "the docked panel locks the list beside it").not.toBe("hidden");
    else expect(fit.bodyScroll, "the page behind the panel still scrolls").toBe("hidden");
    // The last control a person can SEE: the panel also holds the closed "Customize this round"
    // section's controls, hidden, as the inline card always did.
    const last = panel.locator(".side-panel-body").locator("button, select, input, a[href]").filter({ visible: true }).last();
    await last.scrollIntoViewIfNeeded();
    await expect(last, "the panel's last control cannot be reached").toBeInViewport();
    // And nothing lies over it (a phone's tab bar, a header): `trial` runs the press's own
    // hit-test without pressing — the last control is Delete Round 1.
    await last.click({ trial: true, timeout: 5_000 });

    // ── one copy: no id in the page twice ──
    expect(await duplicateIds(page), "ids on the timeline more than once").toEqual([]);

    // ── an alertdialog over the panel takes Escape first, and lies over it ──
    const over = await page.evaluate(() => {
      const host = [...document.querySelectorAll(".side-panel")].find((d) => d.getClientRects().length > 0)!.querySelector(".side-panel-body")!;
      const back = document.createElement("div");
      back.className = "dialog-backdrop";
      back.dataset.standIn = "";
      const box = document.createElement("div");
      box.className = "dialog";
      box.setAttribute("role", "alertdialog");
      box.setAttribute("aria-modal", "true");
      box.setAttribute("aria-label", "Over the panel");
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn-ghost";
      cancel.textContent = "Cancel";
      box.append(cancel);
      back.append(box);
      // A dialog's own Escape: it closes itself and says so (`preventDefault`), as the app's do.
      box.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          back.remove();
        }
      });
      host.append(back);
      cancel.focus();
      const r = cancel.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { onTop: !!top && box.contains(top) };
    });
    expect(over.onTop, "a dialog opened over the panel is drawn under it").toBe(true);
    await expect(page.getByRole("alertdialog", { name: "Over the panel" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog", { name: "Over the panel" })).toHaveCount(0);
    await expect(panel, "Escape on the dialog over the panel closed the panel too").toBeVisible();
    await panel.focus();

    // ── Escape closes it and gives focus back to the round ──
    await page.keyboard.press("Escape");
    await expect(visibleDialogs(page)).toHaveCount(0);
    await expect(head(page, r1.id), "focus did not come back to the round").toBeFocused();
    expect(await page.evaluate(() => getComputedStyle(document.body).overflow), "the page stayed locked after closing").not.toBe("hidden");

    // ── a press outside closes it (where there is an outside: a phone's panel is the whole screen) ──
    await head(page, r1.id).click();
    await expect(panel).toBeVisible();
    const viewport = page.viewportSize()!;
    if (docked) {
      // Docked there is no modal "outside": the list takes the press. Another round is ONE press
      // (it used to take two: the first only closed the panel).
      await head(page, r2.id).click();
      await expect(page.getByRole("region", { name: "Round 2" }), "a press on another round did not switch the docked panel").toBeVisible();
      await expect(panel, "Round 1's panel stayed open beside Round 2's").toBeHidden();
      await expect(visibleDialogs(page)).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(visibleDialogs(page)).toHaveCount(0);
      testInfo.annotations.push({ type: "not walked", description: "press outside: docked at this width the panel is not modal, so a press on the list is a press on the list; walked as one-press switching instead" });
    } else if (viewport.width > 600) {
      await page.mouse.click(12, Math.round(viewport.height / 2));
      await expect(visibleDialogs(page), "a press outside did not close the panel").toHaveCount(0);
    } else {
      await panel.getByRole("button", { name: "Close Round 1" }).click();
      await expect(visibleDialogs(page)).toHaveCount(0);
      testInfo.annotations.push({ type: "not walked", description: "press outside: at this width the panel is the whole screen, so there is no outside; closed with its Close button instead" });
    }

    // ── one at a time ──
    await head(page, r2.id).click();
    await expect(page.getByRole(panelRole(page), { name: "Round 2" })).toBeVisible();
    await expect(visibleDialogs(page), "more than one panel showing").toHaveCount(1);
    await page.keyboard.press("Escape");

    // ── it saves: a choice made in the panel is stored and survives a reload ──
    await head(page, r1.id).click();
    const holes = panel.getByRole("radiogroup", { name: "Holes for Round 1" });
    await holes.getByText("9", { exact: true }).click();
    await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: r1.id } })).holes, { message: "nine holes was not stored" }).toBe(9);
    await open(page, true, head(page, r1.id));
    await head(page, r1.id).click();
    await expect(page.getByRole(panelRole(page), { name: "Round 1" }).getByRole("radiogroup", { name: "Holes for Round 1" }).getByRole("radio").nth(1)).toBeChecked();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("deleting a round with a card in it is refused in the panel, and the refusal is said beside Delete", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `${markFor(testInfo.project.name)}-del`;
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Autumn Medal", { stages: [{}, {}, {}], players: 4 });
    const [r1] = stages;
    await returnCard(event.id, r1.id, players[0].id);
    await signIn(context, baseURL!, club, event.id);

    await open(page, true, head(page, r1.id));
    await centre(head(page, r1.id));
    await head(page, r1.id).click();
    const panel = page.getByRole(panelRole(page), { name: "Round 1" });
    await expect(panel).toBeVisible();
    const del = panel.getByRole("button", { name: "Delete Round 1", exact: true });
    await centre(del);
    await del.click();
    // Refused outright since J12 PR 7b (section 3: a round with scores is not deleted), in the rule's words.
    const said = panel.getByRole("alert").filter({ hasText: "Round 1 has scores. Clear them on Score entry first." });
    await saidBeside(said, del, "deleting a round holding a card, on the timeline");

    // Closed: the round and its card are still there.
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    await expect(said).toHaveCount(0);
    expect(await prisma.stage.count({ where: { id: r1.id } }), "Keep it deleted the round").toBe(1);
    expect(await prisma.scorecard.count({ where: { stageId: r1.id } }), "Keep it deleted the card").toBe(1);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// H42: the OTHER Delete answer. A round holding a card is refused (above); one holding a money record is
// ASKED about, and the question opens at the foot of the panel, under every section. It must be on the
// screen and beside the press at 320 and 393 as well as at 1280.
test("deleting a round with a money record asks in the panel, and the question is said beside Delete", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `${markFor(testInfo.project.name)}-ask`;
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Winter Medal", { stages: [{}, {}, {}], players: 4 });
    const [r1] = stages;
    await prisma.expense.create({ data: { eventId: event.id, stageId: r1.id, description: "zz cart hire", amountCents: 1200, paidBy: players[0].id } });
    await signIn(context, baseURL!, club, event.id);

    await open(page, true, head(page, r1.id));
    await centre(head(page, r1.id));
    await head(page, r1.id).click();
    const panel = page.getByRole(panelRole(page), { name: "Round 1" });
    await expect(panel).toBeVisible();
    const del = panel.getByRole("button", { name: "Delete Round 1", exact: true });
    await centre(del);
    await del.click();
    const said = panel.locator("b", { hasText: "Deleting this round destroys 1 money record" });
    await saidBeside(said, del, "deleting a round holding a money record, on the timeline");
    expect(await prisma.stage.count({ where: { id: r1.id } }), "the first press deleted the round").toBe(1);

    // Read, then answered: both answers are reachable in the panel, and Keep it keeps the round.
    await scrollRefusalIntoView(said);
    const keep = panel.getByRole("button", { name: "Keep it", exact: true });
    await expect(panel.getByRole("button", { name: "Delete the round anyway", exact: true }), "the second press is out of reach").toBeInViewport();
    await keep.click();
    await expect(said).toHaveCount(0);
    expect(await prisma.stage.count({ where: { id: r1.id } }), "Keep it deleted the round").toBe(1);
    expect(await prisma.expense.count({ where: { stageId: r1.id } }), "Keep it deleted the record").toBe(1);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// H43: the panel's half of "a dialog over me takes Escape first", against a REAL dialog. The earlier walk
// uses a stand-in because no dialog of the Rounds screen's own opens over the panel; the console shell's
// "Suspend play" confirm (an alertdialog) is a real one on the same page. Docked only: below 1280 the panel
// is modal and its backdrop covers the shell, so no person could open the confirm over it.
test("a real dialog's Escape closes the dialog and leaves the docked panel open", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!isDocked(page), "walked docked (1280): below that the modal panel's backdrop covers the shell's Suspend play");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `${markFor(testInfo.project.name)}-real`;
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const { event, stages } = await makeEvent(club, "Summer Open", { status: "live", stages: [{ playedOn: dayIn("UTC") }, {}, {}], players: 4 });
    const [r1] = stages;
    await signIn(context, baseURL!, club, event.id);

    await open(page, true, head(page, r1.id));
    const suspend = page.getByRole("button", { name: "Suspend play", exact: true });
    await expect(suspend, "the console shell has not drawn Suspend play").toBeEnabled({ timeout: 20_000 });
    await suspend.click();
    const confirm = page.getByRole("alertdialog", { name: "Suspend play for the whole field?" });
    await expect(confirm).toBeVisible();

    // The panel opens beside it (docked, the list takes the press), then the dialog has the keyboard again.
    await centre(head(page, r1.id));
    await head(page, r1.id).click();
    const panel = page.getByRole("region", { name: "Round 1" });
    await expect(panel).toBeVisible();
    await confirm.focus();
    await page.keyboard.press("Escape");
    await expect(confirm, "Escape did not close the dialog it was pressed in").toHaveCount(0);
    await expect(panel, "Escape on a real dialog closed the panel as well").toBeVisible();
    expect(await prisma.event.count({ where: { id: event.id, playSuspendedAt: { not: null } } }), "play was suspended by an Escape").toBe(0);

    // And with no dialog open, the same key closes the panel: the control for the line above.
    await panel.focus();
    await page.keyboard.press("Escape");
    await expect(visibleDialogs(page)).toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// R4: the same job through the redesigned screen, deleted at R17 with the old screen.
test.describe("@redesign", () => {
  test("deleting a round with a card in it is refused beside Delete, and nothing is deleted", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `${markFor(testInfo.project.name)}-rdel`;
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Autumn Medal", { stages: [{}, {}, {}], players: 4 });
      const [r1] = stages;
      await returnCard(event.id, r1.id, players[0].id);
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      const column = screen.column("Round 1");
      const del = column.getByRole("button", { name: "Delete Round 1", exact: true });
      await centre(del);
      await del.click();
      const said = column.getByRole("alert").filter({ hasText: "Round 1 has scores. Clear them on Score entry first." });
      await saidBeside(said, del, "deleting a round holding a card, on the redesigned screen");
      expect(await prisma.stage.count({ where: { id: r1.id } }), "the refused delete deleted the round").toBe(1);
      expect(await prisma.scorecard.count({ where: { stageId: r1.id } }), "the refused delete deleted the card").toBe(1);
      // Looked at again: after a reload Round 1 is still a column and its card is still there.
      await page.reload();
      await expect(page.locator("[data-rounds-screen]")).toBeVisible();
      await expect(screen.column("Round 1"), "the round the refused delete named is gone after a reload").toBeVisible();
      expect(await prisma.stage.count({ where: { eventId: event.id } }), "a round was deleted behind the refusal").toBe(stages.length);
      expect(await prisma.scorecard.count({ where: { stageId: r1.id } }), "the card was deleted behind the refusal").toBe(1);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
