/**
 * Give every ownerless organization an owner.
 *
 * S1 of the 2026-08-12 audit. Organization administration used to fall back to
 * "is an admin of some event here and holds no membership row", which handed a
 * guest organizer of ONE event the whole club. That fallback is now narrowed to
 * organizations NOBODY RUNS — no Commissioner and no Admin, `clubHasNoOwner` in
 * domain/membership-rule.ts, the one reading the hatch in services/org-access.ts
 * asks too — which is safe but leaves those tenants administered by a weaker
 * rule than everyone else. This closes the gap: after it runs, every
 * organization has a real owner and the narrowed fallback stops applying to
 * anything. A club whose only staff are Members or Guests is ownerless by that
 * reading (it was skipped, and stranded, until 5 Dec 2026).
 *
 * Who becomes the owner: the earliest event admin the club has. Their Account
 * row already grants them organizer rights over that event, and on an
 * ownerless club they are the person who has been administering it — the
 * backfill records that rather than inventing it. A User is created if that
 * email has never signed in, exactly as inviting staff does; they claim it
 * with a password on first login.
 *
 * Nobody else is given anything: a club whose events hold no admin (only
 * players, only assistants) is left ownerless for a human, and a club that
 * already has a Commissioner or an Admin is not touched at all. Its Members and
 * Guests keep their seats as they are; if the picked admin is one of them, that
 * seat becomes the Commissioner's. The demo club (`isDemo`) is left out, as
 * everything that counts clubs leaves it out.
 *
 * Reports and changes NOTHING by default. Read the report, then re-run with
 * --apply. Idempotent: an organization that gains an owner is skipped on every
 * later run. Proved on real rows by `org-owner-backfill.audit.test.ts` (J42).
 *
 *   npx tsx scripts/backfill-org-owners.ts --dry-run   counts only, no names or emails
 *   npx tsx scripts/backfill-org-owners.ts --report    the named report (no flag is the same): real
 *                                                      people's addresses, read on screen, NEVER copied
 *                                                      or pasted anywhere
 *   npx tsx scripts/backfill-org-owners.ts --apply     writes; only on the owner's explicit word
 *
 * `scripts/run-backfill.cmd` runs --dry-run when given no argument.
 *
 * The escape hatch in org-access.ts is deleted only after a --dry-run against
 * production answers `organizations nobody runs (...): 0`.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { clubHasNoOwner } from "../src/lib/domain/membership-rule";

/**
 * Run by Admins alone: at least one Admin and no Commissioner. Only legacy rows (every club made since
 * 12 Nov 2026 is made with a Commissioner). Not ownerless — somebody runs it, so `clubHasNoOwner` is
 * false and nothing here plans or writes it — but its last Admin is the one `mayChangeMembership` keeps
 * (F-1464-2). Asked only by this script's --dry-run, so the number in production is known before
 * sign-ins open (security gate on #1472, owed item 4).
 */
export function clubRunByAdminsAlone(memberRoles: readonly string[]): boolean {
  return memberRoles.includes("admin") && !memberRoles.includes("owner");
}

export interface Plan {
  organizationId: string;
  organizationName: string;
  events: number;
  /** Seats already on the staff (Members, Guests): above 0 is a STRANDED club. */
  members: number;
  /** The email that will own it, or "" when the club has no admin to promote. */
  ownerEmail: string;
  ownerName: string;
  userExists: boolean;
}

/**
 * THE PICK, one place: the admin of the club's oldest event that has one; among
 * that event's admins, the first by email. Only an Account with role "admin" can
 * be picked — a player or assistant holds no claim to the club.
 */
async function planFor(c: PrismaClient, org: { id: string; name: string; members: number }): Promise<Plan> {
  // Oldest event first: the club's first tournament is the one whose organizer
  // has the strongest claim to having set the club up. `id` settles two events
  // made in the same instant, so the order is total.
  const events = await c.event.findMany({
    where: { organizationId: org.id },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  // Account has no createdAt, so "earliest" is taken from the event and then
  // settled by email — arbitrary, but STABLE, which is what matters: a dry run
  // and the apply that follows it must name the same person.
  let admin: { email: string; name: string } | null = null;
  for (const e of events) {
    admin = await c.account.findFirst({
      where: { eventId: e.id, role: "admin" },
      orderBy: [{ email: "asc" }],
      select: { email: true, name: true },
    });
    if (admin) break;
  }

  const user = admin ? await c.user.findUnique({ where: { email: admin.email } }) : null;

  return {
    organizationId: org.id,
    organizationName: org.name,
    events: events.length,
    members: org.members,
    ownerEmail: admin?.email ?? "",
    ownerName: user?.name || admin?.name || "",
    userExists: !!user,
  };
}

/**
 * Every organization nobody runs (`clubHasNoOwner`), and who would own it.
 * `organizationIds` narrows the question to those clubs (the audit test's own
 * fixtures); the command line never passes it.
 */
export async function planOwnerBackfill(
  c: PrismaClient,
  scope: { organizationIds?: string[] } = {},
): Promise<Plan[]> {
  const orgs = await c.organization.findMany({
    where: {
      isDemo: false,
      ...(scope.organizationIds ? { id: { in: scope.organizationIds } } : {}),
    },
    // Every seat's role, so the ONE reading decides, not a query of its own.
    select: { id: true, name: true, members: { select: { role: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const plans: Plan[] = [];
  for (const org of orgs) {
    if (!clubHasNoOwner(org.members.map((m) => m.role))) continue;
    plans.push(await planFor(c, { id: org.id, name: org.name, members: org.members.length }));
  }
  return plans;
}

export interface BackfillCounts {
  /** Nobody runs them: no Commissioner, no Admin. */
  ownerless: number;
  /** Of those, the ones with Members or Guests on the staff: stranded before 5 Dec 2026. */
  stranded: number;
  /** Would be given an owner by --apply. */
  actionable: number;
  /** Of those, the owner has never signed in and a User would be created. */
  usersToCreate: number;
  /** No admin on any event: left alone, needs a human. */
  stuck: number;
  /**
   * NOT ownerless, counted apart: run by Admins alone, no Commissioner (legacy rows). Never planned or
   * written; its last Admin is kept by the membership rule (F-1464-2). Counted so the figure in
   * production is known before sign-ins open (security gate on #1472, owed item 4).
   */
  adminRunNoCommissioner: number;
}

/**
 * How many clubs are run by Admins alone (`clubRunByAdminsAlone`, the one reading). A count, never a
 * name. `organizationIds` narrows it as `planOwnerBackfill` does.
 */
export async function countAdminRunNoCommissioner(
  c: PrismaClient,
  scope: { organizationIds?: string[] } = {},
): Promise<number> {
  const orgs = await c.organization.findMany({
    where: { isDemo: false, ...(scope.organizationIds ? { id: { in: scope.organizationIds } } : {}) },
    select: { members: { select: { role: true } } },
  });
  return orgs.filter((o) => clubRunByAdminsAlone(o.members.map((m) => m.role))).length;
}

/** What --dry-run prints: numbers only, never a name or an address. */
export function countsOf(plans: Plan[], adminRunNoCommissioner: number): BackfillCounts {
  const actionable = plans.filter((p) => p.ownerEmail);
  return {
    ownerless: plans.length,
    stranded: plans.filter((p) => p.members > 0).length,
    actionable: actionable.length,
    usersToCreate: actionable.filter((p) => !p.userExists).length,
    stuck: plans.length - actionable.length,
    adminRunNoCommissioner,
  };
}

/**
 * Write the plan: the picked person becomes the club's owner, and nobody else
 * gains anything. Returns how many clubs were given an owner by THIS call.
 */
export async function applyOwnerBackfill(c: PrismaClient, plans: Plan[]): Promise<number> {
  let created = 0;
  for (const p of plans) {
    if (!p.ownerEmail) continue;
    // Re-asked at write time, by the one reading: a club that gained a
    // Commissioner or an Admin since the plan was read (another run, somebody
    // adding staff) is not given a second one.
    const seats = await c.organizationMember.findMany({ where: { organizationId: p.organizationId }, select: { role: true } });
    if (!clubHasNoOwner(seats.map((s) => s.role))) continue;
    const user = await c.user.upsert({
      where: { email: p.ownerEmail },
      update: {},
      create: { email: p.ownerEmail, name: p.ownerName || p.ownerEmail },
    });
    // Guarded rather than blind: another run, or someone signing up in the
    // meantime, must not turn this into a duplicate or an error. When the
    // picked admin already holds a Member or Guest seat here, that seat becomes
    // the Commissioner's (nobody runs the club, so it can be nothing higher).
    await c.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: p.organizationId, userId: user.id } },
      update: { role: "owner" },
      create: { organizationId: p.organizationId, userId: user.id, role: "owner" },
    });
    created += 1;
  }
  return created;
}

/**
 * Everything --dry-run prints. It is handed the COUNTS and nothing else, so it
 * has no name or address it could print.
 */
export function dryRunLines(n: BackfillCounts): string[] {
  return [
    `organizations nobody runs (no Commissioner, no Admin; demo club left out): ${n.ownerless}`,
    `  of which have Members or Guests but nobody in charge (stranded): ${n.stranded}`,
    `would be given an owner: ${n.actionable}`,
    `  of which the owner has never signed in (a user would be created): ${n.usersToCreate}`,
    `no event admin to promote (left alone, needs a human): ${n.stuck}`,
    `run by Admins alone, no Commissioner (not ownerless; never written; demo club left out): ${n.adminRunNoCommissioner}`,
    `Dry run. Nothing was written.`,
  ];
}

export function parseArgs(argv: string[]): { mode: "dry-run" | "report" | "apply"; error?: string } {
  const apply = argv.includes("--apply");
  const dry = argv.includes("--dry-run");
  const report = argv.includes("--report");
  if ([apply, dry, report].filter(Boolean).length > 1) {
    return { mode: "dry-run", error: "Choose one of --dry-run, --report or --apply." };
  }
  return { mode: apply ? "apply" : dry ? "dry-run" : "report" };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(args.error);
    process.exitCode = 2;
    return;
  }
  const c = new PrismaClient();
  try {
    const plans = await planOwnerBackfill(c);
    const n = countsOf(plans, await countAdminRunNoCommissioner(c));

    if (args.mode === "dry-run") {
      for (const line of dryRunLines(n)) console.log(line);
      return;
    }

    if (n.ownerless === 0) {
      console.log("Every organization has a Commissioner or an Admin. Nothing to do.");
      return;
    }

    const actionable = plans.filter((p) => p.ownerEmail);
    const stuck = plans.filter((p) => !p.ownerEmail);
    console.log(`${n.ownerless} organization(s) nobody runs (${n.stranded} with Members or Guests only).\n`);
    for (const p of actionable) {
      console.log(
        `  ${p.organizationName}  (${p.events} event${p.events === 1 ? "" : "s"})\n` +
          `    owner -> ${p.ownerEmail}${p.userExists ? "" : "  [user will be created]"}`,
      );
    }
    if (stuck.length) {
      // Deliberately not invented. An organization with no admin on any of its
      // events has nobody with a claim to it, and picking someone would be
      // handing a club to a person the data never named.
      console.log(`\n  ${stuck.length} with no event admin to promote — left alone, needs a human:`);
      for (const p of stuck) console.log(`    ${p.organizationName} (${p.events} events)`);
    }

    if (args.mode !== "apply") {
      console.log(`\nReport only. Nothing was written. Re-run with --apply to make these changes.`);
      return;
    }

    const created = await applyOwnerBackfill(c, plans);
    const remaining = (await planOwnerBackfill(c)).length;
    console.log(`\n${created} organization(s) given an owner. ${remaining} still ownerless.`);
  } finally {
    await c.$disconnect();
  }
}

// Run only as a command, never when the audit test imports the functions above.
if (/backfill-org-owners\.(ts|js|mjs|cjs)$/.test(process.argv[1] ?? "")) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
