type Row = Record<string, unknown>;
type Fake = { db: Record<string, Row[]>; add: (model: string, row: Row) => Row };

/**
 * A COURSE AND A MEDAL WITHOUT A DATABASE, over the in-memory one (`cupDb`): an invented club, a live stroke event "e" with
 * one net round "s" at 100 per cent, its courses with their cards, their sets of tees, and the players.
 */
export const PAR70 = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 4];
export const PAR71 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 4];
export const PAR73 = [4, 4, 3, 5, 4, 4, 3, 5, 5, 4, 3, 4, 5, 4, 4, 3, 5, 4];
export const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 18, 4, 2, 12, 6, 16, 10, 14];

/** A course's card as it is stored. */
export const card = (pars: number[], strokeIndex: number[] = SI) => ({ pars: JSON.stringify(pars), yards: "", strokeIndex: JSON.stringify(strokeIndex) });

/** The same card as a tournament's own copy. */
export const ownCard = (pars: number[]) => ({ customPars: JSON.stringify(pars), customStrokeIndex: JSON.stringify(SI) });

export const addRound = (fake: Fake, id: string, stage: Row) =>
  fake.add("Stage", { id, eventId: "e", type: "Stroke Play Round", format: "Stroke Play", description: `zz ${id}`, holes: 18, scoringBasis: "net", handicapAllowance: 100, ...stage });

export function setUpMedal(fake: Fake, event: Row = {}, stage: Row = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz medal", dates: "", format: "stroke", course: "", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", shape: "tournament", attendanceMode: "everyone", createdAt: new Date("2026-12-12T10:00:00Z"), ...event,
  });
  addRound(fake, "s", { position: 0, ...stage });
}

/** A course of the club's, and one of the tournament's venues. */
export function addCourse(fake: Fake, id: string, course: Row) {
  fake.add("Course", { id, organizationId: "o", name: `zz ${id}`, city: "", address: "", pars: "", yards: "", strokeIndex: "", ...course });
  fake.add("EventCourse", { eventId: "e", courseId: id });
}

export const addTee = (fake: Fake, id: string, courseId: string, tee: Row) => fake.add("Tee", { id, courseId, name: id, par: 72, ...tee });

/** A member of the club's, and in the tournament. */
export function addPlayer(fake: Fake, id: string, player: { handicap: number; gender?: string; eventId?: string; groupId?: string }) {
  const who = { name: `zz ${id}`, email: `${id}@example.invalid` };
  fake.add("Member", { id: `m${id}`, organizationId: "o", ...who, gender: player.gender ?? "", handicap: player.handicap, handicapType: "18" });
  fake.add("Player", { id, eventId: "e", memberId: `m${id}`, ...who, seed: (fake.db.Player?.length ?? 0) + 1, status: "confirmed", ...player });
}
