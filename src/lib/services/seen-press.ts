import { judgePress, PRESS_KINDS, SEEN_MOST, type PressKind, type SawRecord, type SeenFact } from "@/lib/domain/seen-figure";

/**
 * WHAT A DOOR DOES WITH A PRESS, BEFORE IT WRITES (D19-UNTOUCHED-BOX; `domain/seen-figure.ts` is the rule). Never writes.
 *
 * A `"use server"` export is a public endpoint and its types are erased, so `saw` is read here with a boundary check: a plain object
 * of at most 24 keys, arrays at most 18 long, else it is treated as absent; or a list of such records, the newest first, after a
 * lost answer (`seenOf`). It is only ever compared, never stored.
 *
 * The door's order: who may call, its lock scope, then this, then its own refusals on `whole` (what was not sent filled from what
 * is held, so a card, a tee or "closes before it opens" is still judged complete), then a write of ONLY `write`, guarded by `guard`
 * in its WHERE (or under a row lock), so that a figure landed between this read and that write is not written over unseen.
 */
export type SeenPress<H extends Record<string, unknown>> =
  | {
      ok: true;
      /** What was sent, over what is held. */
      whole: H;
      /** The parts to write; a part not here is not written. */
      write: readonly string[];
      /** The held value of every decision part this press writes, for the WHERE of the write. */
      guard: Partial<H>;
      /** Facts not sent whose figure changed since the person saw it: the door says it kept them. */
      kept: readonly string[];
    }
  | { ok: false; fact: string; changed: Partial<H> };

const MAX_KEYS = 24;
const MAX_LIST = 18;

const fits = (v: unknown, depth: number): boolean => {
  if (v === null || ["string", "number", "boolean"].includes(typeof v)) return typeof v !== "string" || v.length <= 2000;
  if (depth > 2) return false;
  if (Array.isArray(v)) return v.length <= MAX_LIST && v.every((x) => fits(x, depth + 1));
  if (typeof v === "object") {
    const inner = Object.values(v as Record<string, unknown>);
    return inner.length <= MAX_KEYS && inner.every((x) => fits(x, depth + 1));
  }
  return false;
};
/** One record of what a press saw, if it is the shape a screen sends. */
const isRecord = (saw: unknown): saw is SawRecord => {
  if (!saw || typeof saw !== "object" || Array.isArray(saw)) return false;
  const entries = Object.entries(saw as Record<string, unknown>);
  return entries.length <= MAX_KEYS && entries.every(([, v]) => fits(v, 0));
};

/**
 * EVERY RECORD a press says it saw, the newest first (R1: after a lost answer, more than one): a record is a list of one; of a list,
 * at most the first `SEEN_MOST` are read, its newest must be a record that fits or the press says nothing, and any later one that
 * is not is dropped (that can only refuse more, never write more). Anything else, an empty list among it, says nothing.
 */
export function seenOf(input: unknown): readonly SawRecord[] | undefined {
  if (!input || typeof input !== "object" || !("saw" in input)) return undefined;
  const saw = (input as { saw: unknown }).saw;
  if (!Array.isArray(saw)) return isRecord(saw) ? [saw] : undefined;
  const read: unknown[] = saw.slice(0, SEEN_MOST);
  return read.length > 0 && isRecord(read[0]) ? read.filter(isRecord) : undefined;
}

/** The newest record a press says it saw: what every sentence of a refusal is worded from. */
export function sawOf(input: unknown): Record<string, unknown> | undefined {
  return seenOf(input)?.[0];
}

/**
 * How the press was made (`by`), if it is one of the fixed kinds a screen sends (`PRESS_KINDS`): anything else, a word of the
 * browser's own included, is a press that says nothing of it. It only chooses which of the refusal's fixed sentences is said.
 */
export function pressKindOf(input: unknown): PressKind | undefined {
  if (!input || typeof input !== "object" || !("by" in input)) return undefined;
  const by = (input as { by: unknown }).by;
  return PRESS_KINDS.find((kind) => kind === by);
}

/** The facts of a press that a door judges: every part it names that the press carries. */
export function sentOf(facts: readonly SeenFact[], input: unknown): Record<string, unknown> {
  const sent: Record<string, unknown> = {};
  if (!input || typeof input !== "object") return sent;
  for (const fact of facts)
    for (const part of fact.parts) {
      const v = (input as Record<string, unknown>)[part];
      if (Object.prototype.hasOwnProperty.call(input, part) && v !== undefined) sent[part] = v;
    }
  return sent;
}

export function pressAsSeen<H extends Record<string, unknown>>(facts: readonly SeenFact[], held: H, input: unknown): SeenPress<H> {
  const sent = sentOf(facts, input);
  const judged = judgePress(facts, held, sent, seenOf(input));
  if (!judged.ok) return { ok: false, fact: judged.fact, changed: judged.changed as Partial<H> };
  const decides = new Set(facts.filter((f) => f.decides).flatMap((f) => f.parts));
  const guard: Partial<H> = {};
  for (const part of judged.write) if (decides.has(part)) (guard as Record<string, unknown>)[part] = held[part];
  return { ok: true, whole: { ...held, ...sent } as H, write: judged.write, guard, kept: judged.kept };
}

/** Not the held row any more: a write guarded by `guard` in its WHERE found no row to write (Prisma's P2025). The one detector. */
export const movedInBetween = (e: unknown): boolean => !!e && typeof e === "object" && (e as { code?: unknown }).code === "P2025";

/** Only the parts a press writes, of what it would store. */
export function onlyWritten<T extends Record<string, unknown>>(data: T, write: readonly string[]): Partial<T> {
  return Object.fromEntries(Object.entries(data).filter(([k]) => write.includes(k))) as Partial<T>;
}
