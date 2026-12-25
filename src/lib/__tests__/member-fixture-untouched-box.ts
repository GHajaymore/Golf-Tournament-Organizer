import type { PrismaClient } from "@prisma/client";

/**
 * ONE MEMBER AND THE CLUB SHE BELONGS TO, for the two member-door files of D19-UNTOUCHED-BOX
 * (`a-member-press-is-judged-against-what-it-saw*.audit.test.ts`). Invented names, `@example.invalid`, every row marked, found
 * and dropped by its mark. Held, before anybody else's change: index 12.4 typed by hand, no handicap id, no gender said, no
 * preferred tee, no notes.
 */
export const MEMBER_NAME = (mark: string) => `${mark} Leofric Dunstanville`;
export const memberEmail = (mark: string, which: string) => `${mark}-leofric-${which}@example.invalid`;
export const AS_DRAWN = { handicap: 12.4, handicapSource: "manual", ghin: "", gender: "", preferredTee: "", notes: "" };

export interface MemberClub {
  memberId: string;
  session: Record<string, string>;
}

export async function scrubMemberClub(prisma: PrismaClient, mark: string) {
  await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
}

export async function memberClub(prisma: PrismaClient, mark: string): Promise<MemberClub> {
  await scrubMemberClub(prisma, mark);
  const email = `${mark}.secretary@example.invalid`;
  const org = await prisma.organization.create({ data: { name: `${mark} club`, kind: "club", handicapPolicy: "club" } });
  const event = await prisma.event.create({
    data: { organizationId: org.id, name: `${mark} Spring Medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-${process.pid}` },
  });
  await prisma.account.create({ data: { eventId: event.id, email, name: `${mark} secretary`, role: "admin" } });
  const member = await prisma.member.create({
    data: { organizationId: org.id, name: MEMBER_NAME(mark), email: memberEmail(mark, "drawn"), ...AS_DRAWN },
  });
  return { memberId: member.id, session: { email, name: `${mark} secretary`, eventId: event.id, role: "admin" } };
}

/** Back to what the secretary's form was opened on. */
export const putBack = (prisma: PrismaClient, mark: string, memberId: string) =>
  prisma.member.update({ where: { id: memberId }, data: { email: memberEmail(mark, "drawn"), ...AS_DRAWN } });

export const memberHeld = (prisma: PrismaClient, memberId: string) =>
  prisma.member.findUniqueOrThrow({
    where: { id: memberId },
    select: { email: true, handicap: true, ghin: true, gender: true, preferredTee: true, notes: true },
  });
