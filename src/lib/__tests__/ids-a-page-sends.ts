import ts from "typescript";

/**
 * WHERE AN ID A PAGE SENT GOES. The reader behind `an-id-a-page-sends-is-read-as-one-id.test.ts`.
 *
 * A `"use server"` export is a public endpoint and its types are erased, so an argument declared `string` is whatever was
 * sent. This follows each argument of each action to the queries that find or change rows by comparing a field (`findFirst`,
 * `findMany`, `updateMany`, `deleteMany`, `count`, `aggregate`, `groupBy`), into the functions it is handed on to (the same
 * file, or one imported from `src/`), and says which arrive without having been made one string or checked to be one.
 *
 * What it accepts, anywhere BEFORE the filter on the same path:
 *   - made one string: `String(id)`, a template, `oneId(id)`, `id.trim()`, or `id = oneId(id) ?? "";`
 *   - checked: `if (typeof id !== "string" ...) return`, `if (id && oneId(id) === null) return`, a function whose type says
 *     `is string`, or the filter standing inside `typeof id === "string" ? ... : ...`
 *   - found in a set made from the club's own rows (`if (!field.has(playerId)) continue`)
 *   - read first by `findUnique` / `findUniqueOrThrow` on that id, here or in a function waited for (it takes one value and
 *     nothing else, so nothing after it runs for anything but one)
 *   - a list given to `in` / `notIn` / `has`, which take a list of single values and nothing else
 *   - a field of the row the database gave back (`row.id`), which a page did not send
 *
 * What it cannot see, so a reader of a new door still looks: an id that comes back out of a helper (`const id =
 * tidy(input)`), one kept on an object and read back somewhere else, and a method on a class.
 */

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
export type Files = Map<string, string>;
export interface Door {
  /** `file.ts:action` */
  door: string;
  /** The argument as the action names it: `teeId`, or `input.stageId`. */
  sent: string;
  /** Where it reaches a filter, through whom: `tee.updateMany in courses.ts:saveTee`. */
  reaches: string;
}

const FILTERED = new Set(["findFirst", "findFirstOrThrow", "findMany", "updateMany", "updateManyAndReturn", "deleteMany", "count", "aggregate", "groupBy"]);
const ONE_ROW = new Set(["findUnique", "findUniqueOrThrow", "update", "delete", "upsert"]);
const LIST_ONLY = new Set(["in", "notIn", "has", "hasSome", "hasEvery", "equals"]);
const EACH = new Set(["map", "filter", "forEach", "some", "every", "find", "flatMap", "findIndex"]);
const STILL_THE_LIST = new Set(["filter", "slice", "sort", "toSorted", "reverse", "concat", "flat", "values"]);

const isFn = (n: ts.Node): n is Fn => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n);
const bare = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isAwaitExpression(e) ? bare(e.expression) : e;
/** A value as it is named, whatever it was cast to on the way: `(input as Edit)?.id` is `input.id`. */
const textOf = (n: ts.Node): string => (ts.isPropertyAccessExpression(n) ? `${textOf(bare(n.expression))}.${n.name.text}` : n.getText().replace(/\s+/g, ""));
const isTheText = (e: ts.Expression) => (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) && e.text === "string";

/** What a condition is judged with: a function that asks "is this a string", and a list the club's own rows made. */
interface Knows {
  asksString: (name: string) => boolean;
  notThePages: (e: ts.Expression) => boolean;
}
const isNull = (e: ts.Expression) => bare(e).kind === ts.SyntaxKind.NullKeyword;
/** `oneId(key)` */
const readsAsOne = (e: ts.Expression, key: string): boolean => {
  const c = bare(e);
  return ts.isCallExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === "oneId" && c.arguments.length === 1 && textOf(bare(c.arguments[0])) === key;
};
const typeOfIsString = (c: ts.BinaryExpression, key: string) => isTheText(c.right) && ts.isTypeOfExpression(c.left) && textOf(bare(c.left.expression)) === key;

/** Does this condition being TRUE mean `key` is one string? */
function saysString(cond: ts.Expression, key: string, knows: Knows): boolean {
  const c = bare(cond);
  if (ts.isBinaryExpression(c)) {
    const op = c.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return saysString(c.left, key, knows) || saysString(c.right, key, knows);
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken) return typeOfIsString(c, key);
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return isNull(c.right) && readsAsOne(c.left, key);
    return false;
  }
  if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken) return saysNotString(c.operand, key, knows);
  if (ts.isCallExpression(c) && ts.isIdentifier(c.expression)) return c.arguments.length === 1 && textOf(bare(c.arguments[0])) === key && knows.asksString(c.expression.text);
  if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression)) {
    const on = c.expression.expression;
    // `ids.every((id) => typeof id === "string")`
    if (c.expression.name.text === "every" && textOf(on) === key) return /typeof\w+==="string"/.test(textOf(c));
    // `field.has(playerId)`, where `field` was made from the club's rows: only one of its own strings is in it.
    if (c.expression.name.text === "has" && c.arguments.length === 1) return textOf(bare(c.arguments[0])) === key && knows.notThePages(on);
  }
  return false;
}

/** Does this condition being FALSE mean `key` is one string (or was left out)? */
function saysNotString(cond: ts.Expression, key: string, knows: Knows): boolean {
  const c = bare(cond);
  if (ts.isBinaryExpression(c)) {
    const op = c.operatorToken.kind;
    if (op === ts.SyntaxKind.BarBarToken) return saysNotString(c.left, key, knows) || saysNotString(c.right, key, knows);
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      // `teeId && oneId(teeId) === null`: what is left was left out, or is one string.
      return [key, `${key}!==undefined`, `${key}!==null`, `${key}!=null`].includes(textOf(bare(c.left))) && saysNotString(c.right, key, knows);
    }
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return typeOfIsString(c, key);
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken) return isNull(c.right) && readsAsOne(c.left, key);
    return false;
  }
  if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken) return saysString(c.operand, key, knows);
  // `ids.some((id) => typeof id !== "string")`
  if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === "some" && textOf(c.expression.expression) === key) return /typeof\w+!=="string"/.test(textOf(c));
  return false;
}

/** Is there a `return` or a `throw` anywhere in this statement, outside a function it holds? */
function mayLeave(n: ts.Node): boolean {
  if (isFn(n)) return false;
  return ts.isReturnStatement(n) || ts.isThrowStatement(n) || !!ts.forEachChild(n, mayLeave);
}

/** Does this statement always leave the function (or the turn of the loop)? */
function leaves(s: ts.Statement): boolean {
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isContinueStatement(s)) return true;
  return ts.isBlock(s) && s.statements.length > 0 && leaves(s.statements[s.statements.length - 1]);
}

function propertyOf(e: ts.Expression | undefined, name: string): ts.Expression | undefined {
  if (!e || !ts.isObjectLiteralExpression(e)) return undefined;
  for (const p of e.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === name) return bare(p.initializer);
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
  }
  return undefined;
}

interface Origin {
  index: number;
  path: string[];
}
interface Reach extends Origin {
  reaches: string;
}

export function reader(files: Files) {
  const parsed = new Map<string, ts.SourceFile>();
  const sourceOf = (path: string): ts.SourceFile | null => {
    const had = parsed.get(path);
    if (had) return had;
    const source = files.get(path);
    if (source === undefined) return null;
    const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    parsed.set(path, sf);
    return sf;
  };
  const resolvePath = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
    else if (spec.startsWith(".")) {
      const parts = from.split("/").slice(0, -1);
      for (const step of spec.split("/")) {
        if (step === "..") parts.pop();
        else if (step !== ".") parts.push(step);
      }
      base = parts.join("/");
    } else return null;
    return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => files.has(p)) ?? null;
  };

  /** The function a bare name stands for at the top of a file, through its imports and re-exports. */
  const functionNamed = (path: string, name: string, depth = 0): { path: string; fn: Fn } | null => {
    const sf = depth < 6 ? sourceOf(path) : null;
    if (!sf) return null;
    const onward: { path: string; name: string }[] = [];
    for (const s of sf.statements) {
      if (ts.isFunctionDeclaration(s) && s.name?.text === name && s.body) return { path, fn: s };
      if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
          let value = bare(d.initializer);
          // `const open = cache(async (id) => ...)`: the function is the wrapper's first argument.
          if (ts.isCallExpression(value) && value.arguments[0] && isFn(value.arguments[0])) value = value.arguments[0];
          if (isFn(value)) return { path, fn: value };
        }
      }
      const spec = (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : null;
      const to = spec ? resolvePath(path, spec) : null;
      if (!to) continue;
      const named = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : ts.isExportDeclaration(s) ? s.exportClause : undefined;
      if (named && (ts.isNamedImports(named) || ts.isNamedExports(named))) {
        for (const e of named.elements) if (e.name.text === name) onward.push({ path: to, name: (e.propertyName ?? e.name).text });
      } else if (ts.isExportDeclaration(s) && !s.exportClause) onward.push({ path: to, name });
    }
    for (const o of onward) {
      const found = functionNamed(o.path, o.name, depth + 1);
      if (found) return found;
    }
    return null;
  };

  /**
   * Is `key` read by `findUnique` in this statement, every time it runs? In the statement itself, or by a function it waits
   * for (`if (!(await stageInEvent(eventId, stageId))) return ...`). Nothing past that point runs for anything but one value.
   */
  const readAsOneRow = (path: string, s: ts.Statement, key: string, depth = 0): boolean => {
    let found = false;
    const walk = (n: ts.Node, waited: boolean): void => {
      if (found || isFn(n)) return;
      if (ts.isConditionalExpression(n)) return walk(n.condition, waited);
      if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) return walk(n.left, waited);
      if (ts.isCallExpression(n) && waited) {
        if (ts.isPropertyAccessExpression(n.expression) && /^findUnique(OrThrow)?$/.test(n.expression.name.text)) {
          const where = propertyOf(n.arguments[0], "where");
          if (where && ts.isObjectLiteralExpression(where)) {
            for (const p of where.properties) {
              // Only the key takes one value and nothing else: a second field beside it is compared like any other.
              if (where.properties.length > 1 && p.name?.getText() !== "id") continue;
              if (ts.isShorthandPropertyAssignment(p) && p.name.text === key) found = true;
              if (ts.isPropertyAssignment(p) && textOf(bare(p.initializer)) === key) found = true;
            }
          }
        } else if (ts.isIdentifier(n.expression) && depth < 3) {
          const at = n.arguments.findIndex((x) => textOf(bare(x)) === key);
          const to = at >= 0 ? functionNamed(path, n.expression.text) : null;
          const theirs = to?.fn.parameters[at]?.name;
          if (to?.fn.body && theirs && ts.isIdentifier(theirs)) {
            for (const inner of ts.isBlock(to.fn.body) ? to.fn.body.statements : []) {
              if (readAsOneRow(to.path, inner, theirs.text, depth + 1)) found = true;
              if (found || mayLeave(inner)) break;
            }
          }
        }
      }
      ts.forEachChild(n, (c) => walk(c, waited || ts.isAwaitExpression(n)));
    };
    if (ts.isExpressionStatement(s) || ts.isVariableStatement(s)) walk(s, false);
    // A function that ends `return prisma.stage.findUnique(...)` hands the wait to whoever called it.
    else if (ts.isReturnStatement(s) && s.expression) walk(s.expression, depth > 0);
    else if (ts.isIfStatement(s)) walk(s.expression, false);
    return found;
  };

  /** `const isId = (v: unknown): v is string => typeof v === "string" && ...`, in this file or one it imports from. */
  const asksString = (path: string, name: string): boolean => {
    const asks = (fn: Fn): boolean =>
      !!fn.type && ts.isTypePredicateNode(fn.type) && fn.type.type?.kind === ts.SyntaxKind.StringKeyword && !!fn.body && /typeof\w+==="string"/.test(textOf(fn.body));
    const top = functionNamed(path, name);
    if (top) return asks(top.fn);
    let found = false;
    const walk = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) {
        const value = bare(n.initializer);
        if (isFn(value) && asks(value)) found = true;
      }
      ts.forEachChild(n, walk);
    };
    const sf = sourceOf(path);
    if (sf) walk(sf);
    return found;
  };

  const known = new Map<Fn, Reach[]>();

  /** Every argument of this function that reaches a filter as it was sent. */
  const reachesOf = (path: string, fn: Fn, label: string): Reach[] => {
    const had = known.get(fn);
    if (had) return had;
    const out: Reach[] = [];
    known.set(fn, out);
    if (!fn.body) return out;

    const knows: Knows = { asksString: (name) => asksString(path, name), notThePages: (e) => originsOf(e).length === 0 };

    /** Is `key` one string by the time the code at `at` runs? */
    const settled = (key: string, at: ts.Node): boolean => {
      for (let n: ts.Node = at; n !== fn && n.parent; n = n.parent) {
        const up = n.parent;
        if (ts.isConditionalExpression(up)) {
          if (n === up.whenTrue && saysString(up.condition, key, knows)) return true;
          if (n === up.whenFalse && saysNotString(up.condition, key, knows)) return true;
        } else if (ts.isBinaryExpression(up) && n === up.right) {
          if (up.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && saysString(up.left, key, knows)) return true;
          if (up.operatorToken.kind === ts.SyntaxKind.BarBarToken && saysNotString(up.left, key, knows)) return true;
        } else if (ts.isIfStatement(up)) {
          if (n === up.thenStatement && saysString(up.expression, key, knows)) return true;
          if (n === up.elseStatement && saysNotString(up.expression, key, knows)) return true;
        } else if (ts.isBlock(up)) {
          for (const s of up.statements) {
            if (s === n) break;
            if (ts.isIfStatement(s) && leaves(s.thenStatement) && saysNotString(s.expression, key, knows)) return true;
            if (ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && s.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken && textOf(s.expression.left) === key && originsOf(s.expression.right).length === 0) return true;
            if (readAsOneRow(path, s, key)) return true;
          }
        }
      }
      return false;
    };

    /** What a name was given: an argument of `fn`, or the value it was declared with. */
    const declared = (name: string, at: ts.Node): Origin[] => {
      const inPattern = (pattern: ts.BindingName, from: () => Origin[]): Origin[] | null => {
        if (ts.isIdentifier(pattern)) return pattern.text === name ? from() : null;
        for (const e of pattern.elements) {
          if (!ts.isBindingElement(e)) continue;
          const step = ts.isObjectBindingPattern(pattern) && !e.dotDotDotToken ? [(e.propertyName ?? e.name).getText()] : [];
          const hit = inPattern(e.name, () => from().map((o) => ({ index: o.index, path: [...o.path, ...step] })));
          if (hit) return hit;
        }
        return null;
      };
      for (let n: ts.Node | undefined = at.parent; n; n = n.parent) {
        if (isFn(n)) {
          for (const [index, p] of n.parameters.entries()) {
            const host = n.parent;
            const hit = inPattern(p.name, () => {
              if (n === fn) return [{ index, path: [] }];
              if (index === 0 && ts.isCallExpression(host) && ts.isPropertyAccessExpression(host.expression) && EACH.has(host.expression.name.text)) return originsOf(host.expression.expression);
              return [];
            });
            if (hit) return hit;
          }
          if (n === fn) return [];
        }
        if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer)) {
          const over = n.expression;
          const hit = inPattern(n.initializer.declarations[0].name, () => originsOf(over));
          if (hit) return hit;
        }
        if (ts.isBlock(n)) {
          for (const s of n.statements) {
            if (!ts.isVariableStatement(s)) continue;
            for (const d of s.declarationList.declarations) {
              const init = d.initializer;
              const hit = inPattern(d.name, () => (init ? originsOf(init) : []));
              if (hit) return hit;
            }
          }
        }
      }
      return [];
    };

    /** Which arguments this expression may still BE, as they were sent. Empty: it is one value, or not the page's. */
    function originsOf(raw: ts.Expression): Origin[] {
      const e = bare(raw);
      if (ts.isIdentifier(e)) return settled(e.text, e) ? [] : declared(e.text, e);
      if (ts.isPropertyAccessExpression(e)) {
        if (e.name.text === "length" || e.name.text === "size" || settled(textOf(e), e)) return [];
        return originsOf(e.expression).map((o) => ({ index: o.index, path: [...o.path, e.name.text] }));
      }
      if (ts.isElementAccessExpression(e)) return originsOf(e.expression);
      if (ts.isConditionalExpression(e)) return [...originsOf(e.whenTrue), ...originsOf(e.whenFalse)];
      if (ts.isBinaryExpression(e)) {
        const op = e.operatorToken.kind;
        if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return [...originsOf(e.left), ...originsOf(e.right)];
        if (op === ts.SyntaxKind.AmpersandAmpersandToken) return originsOf(e.right);
        return [];
      }
      if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap((x) => originsOf(ts.isSpreadElement(x) ? x.expression : x));
      if (ts.isNewExpression(e) && /^(Set|Map)$/.test(e.expression.getText())) return e.arguments?.[0] ? originsOf(e.arguments[0]) : [];
      if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
        const method = e.expression.name.text;
        const on = e.expression.expression;
        if (/^(Array\.from|Object\.(entries|values))$/.test(e.expression.getText())) return e.arguments[0] ? originsOf(e.arguments[0]) : [];
        if (STILL_THE_LIST.has(method) && !(method === "filter" && /typeof\w+==="string"/.test(textOf(e)))) return originsOf(on);
      }
      return [];
    }

    const add = (origins: Origin[], reaches: string) => {
      for (const o of origins) {
        if (!out.some((had2) => had2.index === o.index && had2.path.join(".") === o.path.join("."))) out.push({ ...o, reaches });
      }
    };

    /** Every value a filter compares a field with. */
    const filter = (raw: ts.Expression, reaches: string, depth = 0): void => {
      const e = bare(raw);
      if (ts.isObjectLiteralExpression(e)) {
        for (const p of e.properties) {
          if (ts.isSpreadAssignment(p)) filter(p.expression, reaches, depth);
          else if (ts.isShorthandPropertyAssignment(p)) add(settled(p.name.text, p) ? [] : declared(p.name.text, p), reaches);
          else if (ts.isPropertyAssignment(p) && !LIST_ONLY.has(p.name.getText())) filter(p.initializer, reaches, depth);
        }
        return;
      }
      if (ts.isArrayLiteralExpression(e)) {
        for (const x of e.elements) filter(ts.isSpreadElement(x) ? x.expression : x, reaches, depth);
        return;
      }
      if (ts.isConditionalExpression(e)) {
        filter(e.whenTrue, reaches, depth);
        filter(e.whenFalse, reaches, depth);
        return;
      }
      if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return filter(e.right, reaches, depth);
      // `const where = { id: teeId }`, or the pieces of an OR built with `.map`.
      if (ts.isIdentifier(e) && depth < 4) {
        const init = valueOf(e);
        if (init && (ts.isObjectLiteralExpression(init) || ts.isConditionalExpression(init) || ts.isArrayLiteralExpression(init))) return filter(init, reaches, depth + 1);
      }
      if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && /^(map|flatMap)$/.test(e.expression.name.text)) {
        const cb = e.arguments[0];
        if (cb && isFn(cb) && cb.body && !ts.isBlock(cb.body)) return filter(cb.body, reaches, depth + 1);
      }
      add(originsOf(e), reaches);
    };

    /** What a `const` in reach was given, when it is not an argument. */
    function valueOf(id: ts.Identifier): ts.Expression | null {
      for (let n: ts.Node | undefined = id.parent; n; n = n.parent) {
        if (!ts.isBlock(n)) continue;
        for (const s of n.statements) {
          if (!ts.isVariableStatement(s)) continue;
          for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === id.text) return d.initializer ? bare(d.initializer) : null;
        }
      }
      return null;
    }

    /** Filters further down a query: a relation's own `where`, in an include, a select or a nested write. */
    const nested = (raw: ts.Expression, reaches: string): void => {
      const walk = (n: ts.Node) => {
        if (ts.isPropertyAssignment(n) && n.name.getText() === "where") return filter(n.initializer, reaches);
        ts.forEachChild(n, walk);
      };
      walk(raw);
    };

    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
        const arg = n.arguments[0];
        if (ts.isPropertyAccessExpression(callee) && (FILTERED.has(method) || ONE_ROW.has(method)) && arg && ts.isObjectLiteralExpression(bare(arg))) {
          const model = ts.isPropertyAccessExpression(callee.expression) ? callee.expression.name.text : callee.expression.getText();
          const reaches = `${model}.${method} in ${label}`;
          const query = bare(arg) as ts.ObjectLiteralExpression;
          for (const p of query.properties) {
            const name = p.name?.getText();
            if (name === "where") {
              if (!FILTERED.has(method)) continue;
              if (ts.isPropertyAssignment(p)) filter(p.initializer, reaches);
              else if (ts.isShorthandPropertyAssignment(p)) filter(p.name, reaches);
            } else if (ts.isPropertyAssignment(p)) nested(p.initializer, reaches);
          }
        } else if (ts.isIdentifier(callee)) {
          const to = functionNamed(path, callee.text);
          if (to && to.fn !== fn) {
            const theirs = reachesOf(to.path, to.fn, `${to.path.split("/").pop()}:${callee.text}`);
            for (const r of theirs) {
              const given = n.arguments[r.index];
              if (!given || ts.isSpreadElement(given)) continue;
              // `write({ stageId, holes })`: follow the piece of the object that reaches, not all of it.
              let piece: ts.Expression = bare(given);
              const left = [...r.path];
              while (left.length && ts.isObjectLiteralExpression(piece)) {
                const next = propertyOf(piece, left[0]);
                if (!next) break;
                piece = next;
                left.shift();
              }
              if (ts.isObjectLiteralExpression(piece)) continue;
              const whole = [textOf(piece), ...left].join(".");
              if (left.length && settled(whole, n)) continue;
              const from = ts.isIdentifier(piece) && ts.isShorthandPropertyAssignment(piece.parent) ? (settled(piece.text, piece) ? [] : declared(piece.text, piece)) : originsOf(piece);
              add(from.map((o) => ({ index: o.index, path: [...o.path, ...left] })), r.reaches);
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(fn.body);
    return out;
  };

  /** The exported actions of one file, whether or not anything is wrong with them. */
  const actionsIn = (path: string): { name: string; fn: Fn }[] => {
    const sf = sourceOf(path);
    if (!sf) return [];
    const out: { name: string; fn: Fn }[] = [];
    for (const s of sf.statements) {
      const exported = ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) continue;
      if (ts.isFunctionDeclaration(s) && s.name && s.body) out.push({ name: s.name.text, fn: s });
      if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) {
          const value = d.initializer ? bare(d.initializer) : null;
          if (ts.isIdentifier(d.name) && value && isFn(value)) out.push({ name: d.name.text, fn: value });
        }
      }
    }
    return out;
  };

  const doorsIn = (path: string): Door[] => {
    const file = path.split("/").pop() ?? path;
    return actionsIn(path).flatMap(({ name, fn }) =>
      reachesOf(path, fn, `${file}:${name}`).map((r) => {
        const p = fn.parameters[r.index];
        const own = ts.isIdentifier(p.name) ? [p.name.text] : [];
        return { door: `${file}:${name}`, sent: [...own, ...r.path].join("."), reaches: r.reaches };
      }),
    );
  };

  return { actionsIn: (path: string) => actionsIn(path).map((a) => a.name), doorsIn };
}

/** Is this file's first statement `"use server"`? */
export function isActionFile(source: string): boolean {
  return /^\s*["']use server["']/.test(source);
}
