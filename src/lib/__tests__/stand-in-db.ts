import { readFileSync } from "node:fs";

/**
 * A DATABASE IN MEMORY, read off `prisma/schema.prisma`: the tables, their
 * defaults and their relations, with the queries the services use. For a test that
 * presses the real actions and reads the real services one after another without a
 * database, so a whole knockout can be played in a unit test. It knows no
 * constraint or cascade: what depends on one belongs in an audit test. A transaction
 * that throws puts every row back, and knows nothing of two running at once.
 * `hooks.failing` names a write that throws ("match.update"); `hooks.onLock` runs
 * when a transaction takes a lock, which is what somebody else did while it waited, and
 * is told which lock: the statement, with "?" for each value. The one row it reads by hand is a
 * round's `closedAt` (`drawAgainIfClosed`), which takes no lock of the tournament's and so runs no `onLock`.
 * An operation it does not know throws, and says which.
 */
export function standInDb() {
  const text = readFileSync("prisma/schema.prisma", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  type F = { name: string; type: string; list: boolean; opt: boolean; def?: unknown; rel?: { from: string[]; to: string[]; name: string } | null; relName: string };
  const models: Record<string, F[]> = {};
  for (const m of text.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    models[m[1]] = m[2].split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("@@")).map((l) => {
      const [name, t] = l.split(/\s+/);
      const d = l.match(/@default\((.*?)\)(?:\s|$)/)?.[1];
      let def: unknown = t.endsWith("?") ? null : undefined;
      if (d !== undefined) def = d === "true" ? true : d === "false" ? false : d === "now()" ? new Date("2026-06-01T00:00:00Z") : d.startsWith("[") ? [] : d.startsWith("cuid") ? "cuid" : JSON.parse(d);
      if (t.endsWith("[]") && def === undefined) def = [];
      const fields = l.match(/fields: \[(.*?)\], references: \[(.*?)\]/);
      const relName = l.match(/@relation\("(\w+)"/)?.[1] ?? "";
      return { name, type: t.replace(/[?\[\]]/g, ""), list: t.endsWith("[]"), opt: t.endsWith("?"), def, rel: fields ? { from: fields[1].split(",").map((s) => s.trim()), to: fields[2].split(",").map((s) => s.trim()), name: relName } : null, relName };
    });
  }
  type Row = Record<string, unknown>;
  const db: Record<string, Row[]> = {};
  let n = 0;
  const add = (model: string, row: Row) => {
    const fs_ = models[model];
    for (const k of Object.keys(row)) if (!fs_.some((f) => f.name === k)) throw new Error(`no ${model}.${k}`);
    const full: Row = {};
    for (const f of fs_) {
      if (models[f.type]) continue;
      full[f.name] = f.name in row ? row[f.name] : f.def === "cuid" ? `${model}-${++n}` : f.name === "updatedAt" ? new Date("2026-06-01") : f.def;
      if (full[f.name] === undefined) throw new Error(`${model}.${f.name} is required`);
    }
    (db[model] ??= []).push(full);
    return full;
  };
  const related = (model: string, f: F, row: Row): Row[] => {
    if (f.rel) return (db[f.type] ?? []).filter((r) => f.rel!.from.every((k, i) => row[k] != null && r[f.rel!.to[i]] === row[k]));
    const back = models[f.type].find((b) => b.type === model && b.rel && b.relName === f.relName)!;
    if (!back) throw new Error(`relation ${model}.${f.name}`);
    return (db[f.type] ?? []).filter((r) => back.rel!.from.every((k, i) => r[k] != null && r[k] === row[back.rel!.to[i]]));
  };
  const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? +a === +b : a === b);
  const match = (model: string, row: Row, where: unknown): boolean => {
    if (!where) return true;
    return Object.entries(where as Row).every(([k, v]) => {
      if (v === undefined) return true;
      if (k === "AND") return [v].flat().every((w) => match(model, row, w));
      if (k === "OR") return (v as unknown[]).some((w) => match(model, row, w));
      if (k === "NOT") return ![v].flat().some((w) => match(model, row, w));
      const f = models[model].find((x) => x.name === k);
      if (!f) { if (v && typeof v === "object") return match(model, row, v); throw new Error(`where ${model}.${k}`); }
      if (models[f.type]) {
        const rel = related(model, f, row);
        if (v === null) return rel.length === 0;
        const o = v as Row;
        if ("some" in o) return rel.some((r) => match(f.type, r, o.some));
        if ("none" in o) return !rel.some((r) => match(f.type, r, o.none));
        if ("every" in o) return rel.every((r) => match(f.type, r, o.every));
        if ("is" in o) return o.is === null ? rel.length === 0 : rel.some((r) => match(f.type, r, o.is));
        return rel.some((r) => match(f.type, r, o));
      }
      const x = row[k] as never;
      if (v === null || typeof v !== "object" || v instanceof Date) return same(x, v);
      return Object.entries(v as Row).every(([op, w]) => {
        if (w === undefined) return true;
        switch (op) {
          case "equals": { const ci = (v as Row).mode === "insensitive"; return ci && typeof x === "string" ? (x as string).toLowerCase() === String(w).toLowerCase() : same(x, w); }
          case "mode": return true;
          case "in": return (w as unknown[]).includes(x);
          case "notIn": return !(w as unknown[]).includes(x);
          case "not": return w !== null && typeof w === "object" ? !match(model, row, { [k]: w }) : !same(x, w);
          case "gt": return x !== null && x > (w as never);
          case "gte": return x !== null && x >= (w as never);
          case "lt": return x !== null && x < (w as never);
          case "lte": return x !== null && x <= (w as never);
          case "contains": return String(x).includes(String(w));
          case "startsWith": return String(x).startsWith(String(w));
          case "endsWith": return String(x).endsWith(String(w));
          default: throw new Error(`op ${op}`);
        }
      });
    });
  };
  type Args = { where?: unknown; select?: Row; include?: Row; orderBy?: unknown; take?: number; skip?: number; distinct?: string[] };
  const shape = (model: string, row: Row, a?: Args): Row => {
    const out: Row = a?.select ? {} : { ...row };
    const ask = a?.select ?? a?.include ?? {};
    for (const [k, v] of Object.entries(ask)) {
      if (!v) continue;
      if (k === "_count") {
        out._count = Object.fromEntries(Object.entries((v as { select: Row }).select).map(([r, w]) => [r, related(model, models[model].find((x) => x.name === r)!, row).filter((x) => match(models[model].find((y) => y.name === r)!.type, x, (w as Args)?.where)).length]));
        continue;
      }
      const f = models[model].find((x) => x.name === k);
      if (!f) throw new Error(`select ${model}.${k}`);
      if (!models[f.type]) { out[k] = row[k]; continue; }
      const sub = v === true ? {} : (v as Args);
      const rows = find(f.type, sub, related(model, f, row));
      out[k] = f.list ? rows : rows[0] ?? null;
    }
    return out;
  };
  function find(model: string, a: Args = {}, from = db[model] ?? []): Row[] {
    let rows = from.filter((r) => match(model, r, a.where));
    const by = [a.orderBy ?? []].flat() as Row[];
    rows = [...rows].sort((p, q) => {
      for (const o of by) for (const [k, dir] of Object.entries(o)) {
        if (typeof dir === "object") continue;
        const [x, y] = [p[k] as never, q[k] as never];
        if (x === y) continue;
        return (x === null || x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
      }
      return 0;
    });
    if (a.distinct) rows = rows.filter((r, i) => rows.findIndex((q) => a.distinct!.every((d) => q[d] === r[d])) === i);
    if (a.skip) rows = rows.slice(a.skip);
    if (a.take != null) rows = rows.slice(0, a.take);
    return rows.map((r) => shape(model, r, a));
  }
  const hooks: { failing: string; onLock: ((sql: string) => void) | null } = { failing: "", onLock: null };
  /** Every row as it was, put back into the same objects, which a test may be holding. */
  const snapshot = () => {
    const was = Object.entries(db).map(([m, rows]) => [m, rows.map((r) => [r, { ...r }] as const)] as const);
    return () => {
      for (const m of Object.keys(db)) if (!was.some(([w]) => w === m)) db[m] = [];
      for (const [m, rows] of was) db[m] = rows.map(([r, old]) => Object.assign(r, old));
    };
  };
  const table = (model: string) => new Proxy({}, {
    get: (_, op: string) => {
      if (hooks.failing === `${model[0].toLowerCase()}${model.slice(1)}.${op}`) return async () => { throw new Error(`stand-in: ${hooks.failing} failed`); };
      if (op === "findMany") return async (a?: Args) => find(model, a);
      if (/^find(First|Unique)/.test(op)) return async (a?: Args) => find(model, a)[0] ?? null;
      if (op === "groupBy") return async (a: Args & { by: string[] }) => {
        const rows = find(model, { where: a.where });
        const keys = [...new Set(rows.map((r) => JSON.stringify(a.by.map((b) => r[b]))))];
        return keys.map((k) => {
          const mine = rows.filter((r) => JSON.stringify(a.by.map((b) => r[b])) === k);
          const all = new Proxy({}, { get: (_x, p) => (typeof p === "string" && p !== "then" ? mine.length : undefined) });
          // `_max` / `_min` over a column (a Date compares by its instant): the last score's day is read this way (`lastScoredAt`).
          const edge = (k: "_max" | "_min") => ((a as Row)[k] ? { [k]: Object.fromEntries(Object.keys((a as Row)[k] as Row).map((c) => { const v = mine.map((r) => r[c]).filter((x) => x != null) as (number | Date)[]; const at = (x: number | Date) => +x; return [c, v.length ? v.reduce((m, x) => ((k === "_max" ? at(x) > at(m) : at(x) < at(m)) ? x : m)) : null]; })) } : {});
          return { ...Object.fromEntries(a.by.map((b) => [b, mine[0][b]])), _count: (a as Row)._count === true ? mine.length : all, ...edge("_max"), ...edge("_min") };
        });
      };
      if (op === "count") return async (a?: Args) => find(model, { where: a?.where }).length;
      const hit = (a: Args) => (db[model] ?? []).filter((r) => match(model, r, (a as Row).where));
      /** `{ increment: n }` adds to what the row holds, as Prisma's does; every other value is what the column becomes. */
      const adds = (v: unknown): v is { increment: number } => v !== null && typeof v === "object" && "increment" in v;
      const put = (r: Row, data: Row) => { for (const [k, v] of Object.entries(data)) if (v !== undefined) r[k] = adds(v) ? (r[k] as number) + v.increment : v; };
      if (op === "create") return async (a: { data: Row; select?: Row }) => shape(model, add(model, a.data), a as Args);
      if (op === "createMany") return async (a: { data: Row[] }) => { [a.data].flat().forEach((d) => add(model, d)); return { count: a.data.length }; };
      if (op === "createManyAndReturn") return async (a: { data: Row[]; select?: Row }) => [a.data].flat().map((d) => shape(model, add(model, d), a as Args));
      if (op === "update") return async (a: Args & { data: Row }) => { const r = hit(a)[0]; if (!r) throw new Error("none to update"); put(r, a.data); return shape(model, r, a); };
      if (op === "updateMany") return async (a: Args & { data: Row }) => { const rs = hit(a); rs.forEach((r) => put(r, a.data)); return { count: rs.length }; };
      if (op === "delete" || op === "deleteMany") return async (a: Args) => { const rs = hit(a ?? {}); db[model] = (db[model] ?? []).filter((r) => !rs.includes(r)); return op === "delete" ? rs[0] : { count: rs.length }; };
      if (op === "upsert") return async (a: Args & { create: Row; update: Row }) => { const r = hit(a)[0]; if (r) { put(r, a.update); return r; } return add(model, a.create); };
      if (op === "aggregate") return async (a: Args & Row) => { const rs = hit(a); const o: Row = {}; for (const k of ["_max", "_min"]) if (a[k]) o[k] = Object.fromEntries(Object.keys(a[k] as Row).map((c) => { const v = rs.map((r) => Number(r[c])).filter((x) => !Number.isNaN(x)); return [c, v.length ? (k === "_max" ? Math.max(...v) : Math.min(...v)) : null]; })); return o; };
      return () => { throw new Error(`stand-in: ${model}.${op}`); };
    },
  });
  const prisma: object = new Proxy({}, {
    get: (_, p: string) => {
      if (p === "$transaction") return async (x: unknown) => {
        if (typeof x !== "function") return Promise.all(x as Promise<unknown>[]);
        const putBack = snapshot();
        try {
          return await (x as (t: unknown) => unknown)(prisma);
        } catch (e) {
          putBack();
          throw e;
        }
      };
      if (p === "$queryRaw") return async (text: TemplateStringsArray, ...values: unknown[]) => {
        const sql = Array.isArray(text) ? text.join("?") : "";
        if (sql.startsWith('SELECT "closedAt" FROM "Stage"')) return (db.Stage ?? []).filter((r) => r.id === values[0] && r.eventId === values[1]).map((r) => ({ closedAt: r.closedAt }));
        hooks.onLock?.(sql);
        return [];
      };
      if (["$executeRaw", "$executeRawUnsafe"].includes(p)) return async () => [];
      const model = Object.keys(models).find((m) => m[0].toLowerCase() + m.slice(1) === p);
      if (!model) throw new Error(`stand-in: prisma.${String(p)}`);
      return table(model);
    },
  });
  return { db, add, prisma, hooks };
}
