/**
 * A MEDAL OF TWELVE IN THREE FLIGHTS, over the database in memory, for the tests of who is first (worked by hand). Par 72,
 * every hole par 4, a handicap is the strokes received. Net: b1 66; b2 and a1 68; c1 and c2 71; b3 and b4 72; a2 73; a3 74;
 * a4 75; c3 76; c4 78. c1 beats c2 on the last nine (44 less 10 against 47 less 11).
 */
export type Row = Record<string, unknown>;
export type Fake = { db: Record<string, Row[]>; add: (m: string, r: Row) => Row };
export const FLAT = Array(9).fill(4) as number[];
/** Nine holes adding to `n`: the extra strokes one at a time from the hole named. */
export const nine = (n: number, from = 0) => { const c = [...FLAT]; for (let i = 0; i < Math.abs(n - 36); i++) c[(from + i) % 9] += Math.sign(n - 36); return c; };
export const FIELD: [string, string, number, number, number, number][] = [
  // id, flight, start hole, handicap, 1-9, 10-18
  ["a1", "A", 10, 2, 33, 37], ["a2", "A", 1, 4, 39, 38], ["a3", "A", 1, 6, 40, 40], ["a4", "A", 1, 8, 42, 41],
  ["b1", "B", 1, 12, 39, 39], ["b2", "B", 1, 14, 42, 40], ["b3", "B", 1, 16, 44, 44], ["b4", "B", 1, 16, 44, 44],
  ["c1", "C", 1, 20, 47, 44], ["c2", "C", 1, 22, 46, 47], ["c3", "C", 1, 24, 50, 50], ["c4", "C", 1, 26, 52, 52],
];
export function seed(fake: Fake, o: { event?: Row; stage?: Row; field?: typeof FIELD; flights?: string[]; order?: string[] } = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz medal", dates: "12 December 2026", format: "stroke", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-12-11T08:00:00Z"), createdAt: new Date("2026-12-10T10:00:00Z"),
    customPars: JSON.stringify(Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), ...o.event,
  });
  (o.flights ?? ["A", "B", "C"]).forEach((f, i) => fake.add("Group", { id: f, eventId: "e", name: f, position: i }));
  fake.add("Stage", { id: "s0", eventId: "e", position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, closedAt: new Date("2026-12-12T18:00:00Z"), ...o.stage });
  const field = o.field ?? FIELD;
  const order = o.order ?? field.map((f) => f[0]);
  order.forEach((id, i) => {
    const [pid, flight, , h, out, back] = field.find((f) => f[0] === id)!;
    fake.add("Player", { id: pid, eventId: "e", name: `zz ${pid}`, handicap: h, seed: i + 1, email: `${pid}@example.invalid`, memberId: `m-${pid}`, status: "confirmed", groupId: (o.flights ?? ["A", "B", "C"]).includes(flight) ? flight : null });
    if (out) fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: pid, strokes: JSON.stringify([...nine(out), ...nine(back)]), status: "approved" });
  });
}
