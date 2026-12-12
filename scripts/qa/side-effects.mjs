#!/usr/bin/env node
/**
 * WHICH MODULES DO SOMETHING JUST BY BEING IMPORTED (weight slice S2, 11 Dec 2026).
 *
 *     node scripts/qa/side-effects.mjs      # each one and why, and how it compares with package.json
 *
 * `sideEffects` in package.json is a promise to webpack: a module NOT on that list may be left out of a
 * screen's script when nothing it exports is used there. That is what takes dead modules off every screen,
 * and it is also how a needed one would vanish without a word: the build is clean and the types are right.
 * So the list is never written from memory. This reads every module under src and names the ones whose
 * LOADING reaches outside the module:
 *
 *   - it is imported for its effect (`import "./x"`), or it passes such an import on (dropping a module
 *     drops what it imports: webpack does not look further);
 *   - it declares a font face (`next/font`), which is a style sheet to the browser;
 *   - it runs a statement that is not a declaration as it loads;
 *   - a declaration's value reaches out while it is worked out: it writes to `window` or to another
 *     module's state, listens, logs, starts a timer, or calls a package not known to be quiet. Calls to the
 *     app's own functions are followed into their bodies, in this file or another;
 *   - it is a "use server" file handing on somebody else's function: the compiler registers the action HERE.
 *
 * `side-effects-are-listed.test.ts` holds the list to this, both ways. What it cannot see: a function
 * reached through an object's method or a parameter. Nothing in src does that at load today.
 */
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

/** Erased or answered by the compiler, never by the module: `server-only` is a build error, not an effect. */
const MARKERS = new Set(["server-only", "client-only"]);
/** Packages whose calls only make a value. A new one is added here by somebody who has read what it does. */
const QUIET_PACKAGES = new Set(["react", "next/dynamic", "node:crypto", "node:net", "node:path", "@prisma/client", "resend"]);
/** These keep the function they are handed and call it later (a loader, a cached read), not as the module loads. */
const CALLS_LATER = new Set(["react", "next/dynamic"]);
const HOSTS = new Set(["window", "document", "globalThis", "self", "top", "parent", "navigator", "localStorage", "sessionStorage", "history", "location", "process", "customElements", "caches", "console", "screen", "visualViewport"]);
const HOST_READS = new Set(["process.cwd"]);
const LOUD_GLOBALS = new Set(["addEventListener", "removeEventListener", "dispatchEvent", "setTimeout", "setInterval", "setImmediate", "queueMicrotask", "requestAnimationFrame", "requestIdleCallback", "fetch", "alert", "importScripts"]);
const WRITES_FIRST_ARGUMENT = new Set(["assign", "defineProperty", "defineProperties", "setPrototypeOf", "deleteProperty", "set"]);
const MUTATORS = new Set(["set", "add", "delete", "clear", "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "register", "on", "once", "use", "subscribe", "addEventListener"]);

/** Past casts, brackets and `!`, which are nothing at run time. */
function bare(node) {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node)) node = node.expression;
  return node;
}

/** What `a.b.c` starts from. A call's result is nobody's yet, so `make().x` starts from the call. */
function rootOf(node) {
  let n = bare(node);
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = bare(n.expression);
  return n;
}

const isFunction = (n) => ts.isFunctionLike(n) && !ts.isTypeNode(n);

/** Every name bound by a declaration's left side (`{ a, b: [c] }`). */
function namesIn(name, put) {
  if (ts.isIdentifier(name)) put(name.text);
  else for (const e of name.elements) if (ts.isBindingElement(e)) namesIn(e.name, put);
}

/** name → the function it names, or null, for every name declared inside an executed function. */
function localsOf(fn) {
  const found = new Map();
  for (const p of fn.parameters ?? []) namesIn(p.name, (x) => found.set(x, null));
  const look = (n) => {
    if (ts.isVariableDeclaration(n)) {
      const value = n.initializer && bare(n.initializer);
      namesIn(n.name, (x) => found.set(x, value && isFunction(value) ? value : null));
    } else if (ts.isFunctionDeclaration(n) && n.name) found.set(n.name.text, n);
    else if (ts.isClassDeclaration(n) && n.name) found.set(n.name.text, n);
    ts.forEachChild(n, look);
  };
  if (fn.body) look(fn.body);
  return found;
}

/**
 * @param {Map<string, string>} sources path from the repository root (posix) → text
 * @returns {Map<string, string[]>} the modules whose import has an effect → why, in words
 */
export function sideEffectModules(sources) {
  const read = new Map();
  const why = new Map();
  const say = (file, reason) => {
    const said = why.get(file) ?? [];
    if (!said.includes(reason)) why.set(file, [...said, reason]);
  };

  const fileFor = (spec, from) => {
    const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? posix.join(posix.dirname(from), spec) : null;
    if (!base) return null;
    return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((f) => sources.has(f)) ?? null;
  };

  /** A module's own names, imports and re-exports, read once. */
  const moduleOf = (file) => {
    if (read.has(file)) return read.get(file);
    const tree = ts.createSourceFile(file, sources.get(file), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const m = { tree, names: new Map(), imports: new Map(), handsOn: [], serverActions: false };
    for (const s of tree.statements) {
      if (ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === "use server") m.serverActions = true;
      if (ts.isImportDeclaration(s) && s.importClause && !s.importClause.isTypeOnly) {
        const from = s.moduleSpecifier.text;
        const { name, namedBindings } = s.importClause;
        if (name) m.imports.set(name.text, { from, name: "default" });
        if (namedBindings && ts.isNamespaceImport(namedBindings)) m.imports.set(namedBindings.name.text, { from, name: "*" });
        else if (namedBindings) for (const e of namedBindings.elements) m.imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
      } else if (ts.isExportDeclaration(s) && !s.isTypeOnly) m.handsOn.push(s);
      else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) namesIn(d.name, (x) => m.names.set(x, d.initializer ? bare(d.initializer) : null));
      else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) m.names.set(s.name.text, s);
      else if (ts.isEnumDeclaration(s)) m.names.set(s.name.text, null);
    }
    read.set(file, m);
    return m;
  };

  /** Where an exported name is really written: `{ file, node }`, through any number of re-exports. */
  const written = (file, name, seen = new Set()) => {
    if (seen.has(file)) return null;
    seen.add(file);
    const m = moduleOf(file);
    if (m.names.has(name)) return { file, node: m.names.get(name) };
    if (m.imports.has(name)) {
      const i = m.imports.get(name);
      const to = fileFor(i.from, file);
      return to ? written(to, i.name, seen) : null;
    }
    for (const s of m.handsOn) {
      const to = s.moduleSpecifier && fileFor(s.moduleSpecifier.text, file);
      if (!to) continue;
      if (!s.exportClause) {
        const found = written(to, name, seen);
        if (found) return found;
      } else if (ts.isNamedExports(s.exportClause)) {
        const e = s.exportClause.elements.find((x) => x.name.text === name);
        if (e) return written(to, (e.propertyName ?? e.name).text, seen);
      }
    }
    return null;
  };

  for (const file of sources.keys()) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const home = moduleOf(file);
    const followed = new Set();

    /** Is this name the page's, the process's or another module's, rather than this module's own? */
    const outside = (root, env) => {
      if (!ts.isIdentifier(root)) return false;
      const name = root.text;
      if (env.locals.has(name)) return false;
      const m = moduleOf(env.file);
      if (m.imports.has(name)) return true;
      if (m.names.has(name)) {
        // `const g = globalThis as …` is globalThis by another name.
        const value = m.names.get(name);
        if (value && (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) && rootOf(value).text !== name && outside(rootOf(value), { file: env.file, locals: new Map() })) return true;
        return env.file !== file;
      }
      return true;
    };

    function follow(node, inFile, env) {
      if (!node || followed.has(node)) return;
      if (ts.isClassLike(node)) {
        followed.add(node);
        for (const part of node.members) {
          if (ts.isConstructorDeclaration(part)) run(part, inFile, env);
          else if (ts.isPropertyDeclaration(part) && part.initializer) walk(part.initializer, env);
        }
      } else if (isFunction(node)) {
        followed.add(node);
        run(node, inFile, env);
      }
    }
    function run(fn, inFile, env) {
      const inner = { file: inFile, locals: new Map([...(env?.file === inFile ? env.locals : []), ...localsOf(fn)]) };
      for (const p of fn.parameters) if (p.initializer) walk(p.initializer, inner);
      if (fn.body) walk(fn.body, inner);
    }

    function tell(what, node, env) {
      const line = moduleOf(env.file).tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const text = node.getText().replace(/\s+/g, " ");
      say(file, `${what}${env.file === file ? "" : ` (through ${env.file})`}, line ${line}: ${text.length > 70 ? `${text.slice(0, 70)}…` : text}`);
    }

    function called(n, env) {
      const callee = bare(n.expression);
      const root = rootOf(callee);
      const m = moduleOf(env.file);
      let later = false;
      if (isFunction(callee)) run(callee, env.file, env);
      else if (ts.isIdentifier(root)) {
        const name = root.text;
        const method = callee === root ? null : ts.isPropertyAccessExpression(callee) ? callee.name.text : "?";
        const i = !env.locals.has(name) && m.imports.get(name);
        if (env.locals.has(name)) {
          if (!method) follow(env.locals.get(name), env.file, env);
        } else if (i) {
          const to = fileFor(i.from, env.file);
          if (!to) {
            later = CALLS_LATER.has(i.from);
            // A font's call is named by its own rule, once.
            if (!QUIET_PACKAGES.has(i.from) && !i.from.startsWith("next/font")) tell(`calls the package ${i.from}`, n, env);
          } else if (!method || i.name === "*") {
            const it = written(to, method ?? i.name);
            if (it?.node && (isFunction(it.node) || ts.isClassLike(it.node))) follow(it.node, it.file, env.file === it.file ? env : { file: it.file, locals: new Map() });
            else tell("calls what this scan cannot read", n, env);
          } else if (MUTATORS.has(method)) tell("changes another module's state", n, env);
        } else if (m.names.has(name) && !outside(root, env)) {
          if (!method) follow(m.names.get(name), env.file, env);
        } else if (m.names.has(name)) {
          if (method === null) follow(m.names.get(name), env.file, env);
          else if (MUTATORS.has(method) || HOSTS.has(rootOf(m.names.get(name) ?? root).text)) tell("reaches outside", n, env);
        } else if (HOSTS.has(name)) {
          if (!HOST_READS.has(callee.getText())) tell("calls the page or the process", n, env);
        } else if (!method && LOUD_GLOBALS.has(name)) tell("calls the page or the process", n, env);
        else if ((name === "Object" || name === "Reflect") && WRITES_FIRST_ARGUMENT.has(method) && n.arguments?.[0] && outside(rootOf(n.arguments[0]), env)) tell("writes outside itself", n, env);
      }
      // A function handed over is taken to be called now (`.map(fn)`), unless it is known to be kept for later.
      if (!later)
        for (const a of n.arguments ?? []) {
          const value = bare(a);
          if (isFunction(value)) run(value, env.file, env);
          else if (ts.isIdentifier(value) && !env.locals.has(value.text)) follow(m.names.get(value.text), env.file, env);
        }
    }

    /** Everything that runs when `node` is evaluated. A function's body is not, until somebody calls it. */
    function walk(node, env) {
      if (isFunction(node) || ts.isTypeNode(node)) return;
      if (ts.isPropertyDeclaration(node) && !node.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)) return;
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) called(node, env);
      const writes =
        ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
          ? node.left
          : ts.isDeleteExpression(node)
            ? node.expression
            : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
              ? node.operand
              : null;
      if (writes && outside(rootOf(writes), env)) tell("writes outside itself", node, env);
      ts.forEachChild(node, (c) => walk(c, env));
    }

    const top = { file, locals: new Map() };
    for (const s of home.tree.statements) {
      if (ts.isImportDeclaration(s)) {
        const spec = s.moduleSpecifier.text;
        if (!s.importClause && !MARKERS.has(spec)) {
          say(file, `passes on the effect of "${spec}"`);
          const to = fileFor(spec, file);
          if (to && !to.endsWith(".css")) say(to, `imported for its effect by ${file}`);
        } else if (spec.startsWith("next/font") && !s.importClause?.isTypeOnly) say(file, `declares a font face (${spec})`);
      } else if (ts.isExportDeclaration(s)) {
        if (home.serverActions && !s.isTypeOnly && (s.moduleSpecifier || (s.exportClause && ts.isNamedExports(s.exportClause) && s.exportClause.elements.some((e) => home.imports.has((e.propertyName ?? e.name).text)))))
          say(file, "registers another module's function as a server action");
      } else if (s.modifiers?.some((x) => x.kind === ts.SyntaxKind.DeclareKeyword)) continue;
      else if (ts.isFunctionDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s) || ts.isEmptyStatement(s)) continue;
      else if (ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)) continue;
      else if (ts.isVariableStatement(s) || ts.isClassDeclaration(s) || ts.isExportAssignment(s)) walk(s, top);
      else tell("runs a statement as it loads", s, top);
    }
  }
  return why;
}

/** Every module and style sheet under src, tests left out. */
export function readTree(root) {
  const sources = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(posix.join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "__tests__") walk(path);
      } else if (e.name.endsWith(".css")) sources.set(path, "");
      else if (/\.[cm]?[jt]sx?$/.test(e.name) && !/\.(test|d)\.[cm]?[jt]sx?$/.test(e.name)) sources.set(path, readFileSync(posix.join(root, path), "utf8"));
    }
  };
  walk("src");
  return sources;
}

/** Every style sheet is kept, by one line: a sheet exports nothing, so an unlisted one is always "unused". */
export const STYLE_SHEETS = "*.css";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL("../..", import.meta.url)).split("\\").join("/");
  const found = sideEffectModules(readTree(root));
  const listed = JSON.parse(readFileSync(posix.join(root, "package.json"), "utf8")).sideEffects ?? [];
  for (const file of [...found.keys()].sort()) console.log(`${listed.includes(file) ? "listed  " : "MISSING "} ${file}\n${found.get(file).map((r) => `            ${r}`).join("\n")}`);
  for (const file of listed) if (file !== STYLE_SHEETS && !found.has(file)) console.log(`STALE     ${file} (listed, and nothing here needs it)`);
}
