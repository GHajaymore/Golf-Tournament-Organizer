import ts from "typescript";

/**
 * WHICH CALLS OF A SERVER ACTION HAVE NOTHING CATCHING THEM, in one client file (`a-failed-press-keeps-the-screen.test.ts`).
 *
 * Read from the syntax tree, not by a pattern: the same press is written as an awaited call, a bare arrow handed to `startTransition`, a
 * call inside `caughtUp(...)`, or a callback handed to a helper of the file's own. A call is CAUGHT when it sits
 *   - in what is handed to `inWords(...)`, or to `run(...)` from `useAction()`, or as the second argument of `press(...)` from
 *     `useSeenFigures()`, both of which go through it;
 *   - in what is handed to a function of the same file that does one of these with it;
 *   - in a `try` with a `catch`, or before a `.catch(...)`, where nothing puts it off to later (`startTransition` inside a `try` does);
 *   - in a function of the same file that is only ever called from such a place.
 *
 * What it does not see, said plainly: an action handed on as a prop or to `useActionState`, and whether a hand-written `catch` says
 * anything worth reading.
 */

/** Callbacks handed to these run later: a `try` around them catches nothing. */
const LATER = /Transition$|^(?:setTimeout|setInterval|queueMicrotask|requestAnimationFrame|useEffect|useLayoutEffect|useCallback|useMemo)$/;

type Fn = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration;
const isFn = (n: ts.Node): n is Fn => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);

/** `save` of `save(...)`, `pins.run` of `pins.run(...)`. */
function calleeName(call: ts.CallExpression): string {
  const c = call.expression;
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression)) return `${c.expression.text}.${c.name.text}`;
  return "";
}

/** The name a function is kept under in this file, or "" for one written where it is used. */
function nameOf(fn: Fn): string {
  if (ts.isFunctionDeclaration(fn)) return fn.name?.text ?? "";
  const p = fn.parent;
  return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : "";
}

/** The actions called with nothing catching them, each as `name` (one entry a call, in the order written). */
export function bareActionCalls(src: string, file = "x.tsx"): string[] {
  const tree = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const actions = new Set<string>();
  /** A function's name, and which of its arguments it catches for. */
  const catchers = new Map<string, Set<number>>([["inWords", new Set([0])]]);
  const fns: Fn[] = [];
  const named = new Map<string, ts.Identifier[]>();

  const read = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) {
      const from = (n.moduleSpecifier as ts.StringLiteral).text;
      const list = n.importClause?.namedBindings;
      if (/(?:^|\/)app\/actions\//.test(from) && !n.importClause?.isTypeOnly && list && ts.isNamedImports(list)) {
        for (const e of list.elements) if (!e.isTypeOnly) actions.add(e.name.text);
      }
      return;
    }
    // `useSeenFigures().press(what, act)` runs `act` through `inWords` (the design for #1895, section 3): its second argument is caught.
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer) && calleeName(n.initializer) === "useSeenFigures" && ts.isIdentifier(n.name)) {
      catchers.set(`${n.name.text}.press`, new Set([1]));
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer) && calleeName(n.initializer) === "useAction") {
      if (ts.isIdentifier(n.name)) catchers.set(`${n.name.text}.run`, new Set([0]));
      else if (ts.isObjectBindingPattern(n.name)) {
        for (const e of n.name.elements) {
          if (((e.propertyName ?? e.name) as ts.Identifier).text === "run") catchers.set((e.name as ts.Identifier).text, new Set([0]));
        }
      }
    }
    if (isFn(n)) fns.push(n);
    if (ts.isIdentifier(n)) named.set(n.text, [...(named.get(n.text) ?? []), n]);
    ts.forEachChild(n, read);
  };
  read(tree);

  /** Where a function's name is used, leaving out where it is declared. */
  const usesOf = (name: string) =>
    (named.get(name) ?? []).filter((id) => {
      const p = id.parent;
      const declared = (ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isParameter(p)) && p.name === id;
      const member = (ts.isPropertyAccessExpression(p) && p.name === id) || (ts.isPropertyAssignment(p) && p.name === id) || ts.isJsxAttribute(p);
      return !declared && !member;
    });

  const caught = (start: ts.Node, seen: ReadonlySet<string> = new Set()): boolean => {
    let here: ts.Node = start;
    let now = true; // nothing has put it off to later, so a `try` or `.catch` further out still holds it
    for (let up = here.parent; up; here = up, up = up.parent) {
      if (now && ts.isTryStatement(up) && up.tryBlock === here && up.catchClause) return true;
      if (now && ts.isPropertyAccessExpression(up) && up.expression === here && ts.isCallExpression(up.parent) && up.parent.expression === up) {
        if (up.name.text === "catch" || (up.name.text === "then" && up.parent.arguments.length > 1)) return true;
      }
      if (ts.isCallExpression(up) && here !== up.expression) {
        const name = calleeName(up);
        if (catchers.get(name)?.has(up.arguments.indexOf(here as ts.Expression))) return true;
        if (LATER.test(name.split(".").pop() ?? "")) now = false;
      }
      if (isFn(up)) {
        const name = nameOf(up);
        // A function of this file, not a component: caught where every place that calls it is.
        if (name && /^[a-z]/.test(name) && !seen.has(name)) {
          const uses = usesOf(name);
          if (uses.length > 0 && uses.every((u) => caught(u, new Set([...seen, name])))) return true;
        }
        const handedOver = ts.isCallExpression(up.parent) && up.parent.expression !== up;
        if (!handedOver) now = false;
      }
    }
    return false;
  };

  // A helper that catches for what it is handed, found by reading until nothing new is: one may hand it to another.
  for (let found = true; found; ) {
    found = false;
    for (const fn of fns) {
      const name = nameOf(fn);
      if (!name) continue;
      fn.parameters.forEach((p, i) => {
        if (!ts.isIdentifier(p.name) || catchers.get(name)?.has(i)) return;
        const own = usesOf(p.name.text).filter((id) => id.pos >= fn.pos && id.end <= fn.end);
        const runs = own.filter((id) => ts.isCallExpression(id.parent));
        if (runs.length === 0 || !runs.every((id) => caught(id, new Set([name])))) return;
        catchers.set(name, new Set([...(catchers.get(name) ?? []), i]));
        found = true;
      });
    }
  }

  const bare: string[] = [];
  const look = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && actions.has(n.expression.text) && !caught(n)) bare.push(n.expression.text);
    ts.forEachChild(n, look);
  };
  look(tree);
  return bare;
}
