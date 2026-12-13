import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { isLaunched } from "../domain/lifecycle-state";
import { formattingFor } from "../domain/locale";
import { CURRENCIES } from "../domain/money-format";
import { listWords } from "../domain/final-report";

/**
 * WHERE THE CURRENCY CAN NO LONGER CHANGE (M11, 12 Dec 2026). Amounts are held in the smallest unit and the currency says
 * what that unit is, so a new one re-reads what was already paid: $7.25 became ¥725, and 0.725 dinar.
 *
 * Money is recorded once somebody has paid or put down a stake (a bill, a payment, a kitty line, a name in a priced game),
 * and, once the tournament is launched, as soon as anything is priced: the field has been told that amount. A buy-in or a
 * prize typed while the tournament is still being set up is nobody's money yet.
 */
export async function tournamentsWithMoney(where: Prisma.EventWhereInput): Promise<Array<{ id: string; name: string }>> {
  const events = await prisma.event.findMany({ where, select: { id: true, name: true, status: true }, orderBy: { createdAt: "asc" } });
  if (events.length === 0) return [];
  const ids = events.map((e) => e.id);
  const launched = events.filter((e) => isLaunched(e.status)).map((e) => e.id);
  const priced = { buyInCents: { gt: 0 }, OR: [{ eventId: { in: launched } }, { entrants: { some: {} } }], eventId: { in: ids } };
  const one = { select: { eventId: true }, distinct: ["eventId" as const] };
  const found = await Promise.all([
    prisma.expense.findMany({ where: { eventId: { in: ids } }, ...one }),
    prisma.settlement.findMany({ where: { eventId: { in: ids } }, ...one }),
    prisma.tournamentFund.findMany({ where: { eventId: { in: ids } }, ...one }),
    prisma.skinsPot.findMany({ where: priced, ...one }),
    prisma.contest.findMany({ where: priced, ...one }),
    prisma.sideGame.findMany({ where: priced, ...one }),
    prisma.prize.findMany({ where: { eventId: { in: launched }, amount: { gt: 0 } }, ...one }),
  ]);
  const held = new Set(found.flat().map((r) => r.eventId));
  return events.filter((e) => held.has(e.id)).map(({ id, name }) => ({ id, name }));
}

const inWords = (code: string) => CURRENCIES.find((c) => c.code === code)?.label ?? code;

/** Why this tournament may not be priced in `currencyOverride` ("" follows the club), or null. */
export async function eventCurrencyRefusal(eventId: string, currencyOverride: string): Promise<string | null> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { currencyOverride: true, organization: { select: { currency: true, locale: true } } },
  });
  if (!event) return null;
  const now = formattingFor(event.organization, event).currency;
  if (formattingFor(event.organization, { currencyOverride }).currency === now) return null;
  if ((await tournamentsWithMoney({ id: eventId })).length === 0) return null;
  return `This tournament already has money recorded in ${now}, so its currency stays. Another one would change every amount already paid.`;
}

/** Why the club's own currency may not become `code`, naming the tournaments whose money it would change, or null. */
export async function clubCurrencyRefusal(organizationId: string, code: string): Promise<string | null> {
  const club = await prisma.organization.findUnique({ where: { id: organizationId }, select: { currency: true, locale: true } });
  const events = await prisma.event.findMany({ where: { organizationId }, select: { id: true, currencyOverride: true } });
  const moved = events.filter((e) => formattingFor(club, e).currency !== formattingFor({ ...club, currency: code }, e).currency);
  if (moved.length === 0) return null;
  const held = await tournamentsWithMoney({ id: { in: moved.map((e) => e.id) } });
  if (held.length === 0) return null;
  const now = formattingFor(club, null).currency;
  const names = held.slice(0, 3).map((e) => e.name);
  const which = listWords(held.length > 3 ? [...names, `${held.length - 3} more`] : names);
  return `${which} already ${held.length === 1 ? "has" : "have"} money recorded in ${now}, and a new currency would change every amount. Set Currency to ${inWords(now)} on ${held.length === 1 ? "its" : "their"} Event details first, then change it here.`;
}
