import { hasLeftTheField } from "./left-the-field";

/**
 * ONE PERSON TO THE MONEY, HOWEVER MANY ENTRIES (H6 6, 12 Dec 2026).
 *
 * A member who withdrew and entered again holds two entries on purpose: the first keeps the cards and the stakes it was
 * played with. The golf reads them apart. The money must not: what they owe is one figure, and it was two, with the money
 * page answering for whichever of the two came first.
 *
 * An entry that has LEFT is read as the same person's other one: the same address AND the same name, since a couple may
 * share an address. Two entries both in the field are two people, whatever they share.
 */
export function onePerson(
  entries: ReadonlyArray<{ id: string; name: string; email: string | null; status: string }>,
): (id: string) => string {
  const same = new Map<string, (typeof entries)[number][]>();
  for (const entry of entries) {
    const email = (entry.email ?? "").trim().toLowerCase();
    const name = entry.name.trim().toLowerCase();
    if (!email || !name) continue;
    const key = JSON.stringify([email, name]);
    same.set(key, [...(same.get(key) ?? []), entry]);
  }
  const readAs = new Map<string, string>();
  const standing = (e: { status: string }) => (e.status === "confirmed" ? 0 : hasLeftTheField(e.status) ? 2 : 1);
  for (const group of same.values()) {
    if (group.length < 2) continue;
    const [kept] = [...group].sort((a, b) => standing(a) - standing(b) || a.id.localeCompare(b.id));
    for (const e of group) if (e.id !== kept.id && hasLeftTheField(e.status)) readAs.set(e.id, kept.id);
  }
  return (id) => readAs.get(id) ?? id;
}
