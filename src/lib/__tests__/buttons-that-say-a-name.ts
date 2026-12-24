import ts from "typescript";

/**
 * WHICH BUTTONS SAY A NAME, AND WHETHER THEY CAN WRAP, in one source (`a-button-that-says-a-name-wraps.test.ts`).
 *
 * Read from the syntax tree, not by a pattern: the same button is a `<button>`, an `<a>`, a `<Link>` or the `<label>` of a tick
 * box, its class is a string, a template or a choice of two, and its name sits inside a sentence, a `.map` or a `.split`.
 *
 * A NAME is a property called `name`, anything ending in `Name`, or the answer of a question (`.yes`, `.no`, `.question`): as long
 * as the course, the player or the tournament in it. What a choice is ASKED (`p.name ? …`) is not said, and is not one.
 *
 * What it does not see, said plainly: a name that arrives under another word (`o.label`), a class handed in as a prop, and a style
 * imported from another file.
 */

const TAGS = new Set(["button", "a", "Link", "label"]);
const NAMES = /^(?:name|yes|no|question)$|^[a-z]\w*Name$/;

export type Cure = "btn-name" | "btn-block" | "both" | "own style" | "none";
export type NamedButton = { file: string; line: number; tag: string; says: string; cure: Cure };

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement;
const openingOf = (n: Jsx) => (ts.isJsxElement(n) ? n.openingElement : n);

/** An attribute of an element, or undefined. */
function attr(n: Jsx, name: string): ts.JsxAttribute | undefined {
  return openingOf(n).attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
}

/** What an attribute holds, as an expression (`x="a"` is the string itself). */
function valueOf(a: ts.JsxAttribute | undefined): ts.Expression | undefined {
  const init = a?.initializer;
  if (!init) return undefined;
  return ts.isJsxExpression(init) ? init.expression : (init as ts.StringLiteral);
}

/** The constants of a file by name, for a class or a style kept in one. */
function constantsOf(tree: ts.SourceFile): Map<string, ts.Expression> {
  const out = new Map<string, ts.Expression>();
  const look = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) out.set(n.name.text, n.initializer);
    ts.forEachChild(n, look);
  };
  look(tree);
  return out;
}

/** Every string an expression can come to: each side of a choice, each word of a template. A part that cannot be read is "?". */
function strings(e: ts.Expression, known: Map<string, ts.Expression>, depth = 0): string[] {
  if (depth > 6) return ["?"];
  const again = (x: ts.Expression) => strings(x, known, depth + 1);
  const pairs = (a: string[], b: string[]) => a.flatMap((x) => b.map((y) => x + y));
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return again(e.expression);
  if (ts.isConditionalExpression(e)) return [...again(e.whenTrue), ...again(e.whenFalse)];
  if (ts.isTemplateExpression(e)) return e.templateSpans.reduce((said, s) => pairs(pairs(said, again(s.expression)), [s.literal.text]), [e.head.text]);
  if (ts.isBinaryExpression(e)) {
    const kind = e.operatorToken.kind;
    if (kind === ts.SyntaxKind.PlusToken) return pairs(again(e.left), again(e.right));
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return ["", ...again(e.right)];
    if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) return [...again(e.left), ...again(e.right)];
  }
  if (ts.isIdentifier(e) && known.has(e.text)) return again(known.get(e.text)!);
  // `["btn", on && "btn-primary"].filter(Boolean).join(" ")`: every string written in it, side by side.
  if (ts.isCallExpression(e)) {
    const said: string[] = [];
    const look = (n: ts.Node) => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) said.push(n.text);
      ts.forEachChild(n, look);
    };
    look(e);
    return [said.join(" ") || "?"];
  }
  return ["?"];
}

const classesIn = (s: string) => s.split(/\s+/).filter(Boolean);

/** Whether an expression says a name, and does not only ask about one. `also` adds words that count as a name in this place. */
export function saysAName(n: ts.Node, also: RegExp = /(?!)/): boolean {
  if (ts.isJsxAttributes(n)) return false;
  if (ts.isConditionalExpression(n)) return saysAName(n.whenTrue, also) || saysAName(n.whenFalse, also);
  if (ts.isBinaryExpression(n)) {
    const kind = n.operatorToken.kind;
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return saysAName(n.right, also);
    if (kind !== ts.SyntaxKind.PlusToken && kind !== ts.SyntaxKind.BarBarToken && kind !== ts.SyntaxKind.QuestionQuestionToken) return false;
  }
  // `screenName("/rules")` is the app's own word for a screen: what is handed to it is looked at, and not what it is called.
  if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) return n.arguments.some((a) => saysAName(a, also));
  if (ts.isPropertyAccessExpression(n) && (NAMES.test(n.name.text) || also.test(n.name.text))) return true;
  if (ts.isIdentifier(n) && /^[a-z]\w*Name$/.test(n.text)) return true;
  return ts.forEachChild(n, (c) => saysAName(c, also) || undefined) ?? false;
}

/** Everything written in a style, its own and that of the constants spread into it. */
function styleText(e: ts.Expression | undefined, known: Map<string, ts.Expression>, depth = 0): string {
  if (!e || depth > 4) return "";
  const more: string[] = [];
  const look = (n: ts.Node) => {
    const name = ts.isSpreadAssignment(n) && ts.isIdentifier(n.expression) ? n.expression.text : ts.isIdentifier(n) && n === e ? n.text : "";
    if (known.has(name)) more.push(styleText(known.get(name), known, depth + 1));
    ts.forEachChild(n, look);
  };
  look(e);
  return [e.getText(), ...more].join(" ");
}

const WRAPS_ITSELF = /whiteSpace:\s*"(?:normal|pre-wrap|pre-line)"|textOverflow:\s*"ellipsis"/;

function cureOf(classes: string[], style: string): Cure {
  const dressed = classes.map(classesIn).filter((c) => c.includes("btn"));
  if (dressed.some((c) => c.includes("btn-name") && c.includes("btn-block"))) return "both";
  if (dressed.every((c) => c.includes("btn-name"))) return "btn-name";
  if (dressed.every((c) => c.includes("btn-name") || c.includes("btn-block"))) return "btn-block";
  return WRAPS_ITSELF.test(style) ? "own style" : "none";
}

/** A label in more than one piece: words beside an element that is neither an icon nor the box of a tick. */
function inPieces(n: Jsx): boolean {
  if (!ts.isJsxElement(n)) return false;
  let words = false;
  let pieces = 0;
  for (const c of n.children) {
    if (ts.isJsxText(c)) words = words || c.text.trim() !== "";
    else if (ts.isJsxExpression(c) && c.expression) {
      // `{on && <span>…</span>}` is an element; `{" "}` between two is nothing said.
      let element = false;
      const look = (x: ts.Node) => {
        if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x)) element = element || openingOf(x).tagName.getText() !== "Icon";
        else ts.forEachChild(x, look);
      };
      look(c.expression);
      if (element) pieces++;
      else if (!(ts.isStringLiteral(c.expression) && c.expression.text.trim() === "")) words = true;
    } else if ((ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)) && !["Icon", "input"].includes(openingOf(c).tagName.getText())) pieces++;
  }
  return pieces > 1 || (pieces === 1 && words);
}

export type Sweep = {
  /** How many `.btn` buttons, links and labels the source holds. */
  seen: number;
  /** Those of them that say a name. */
  named: NamedButton[];
  /** Those that say an `x.label`, which may be a name and may not: only the test's own list can tell. */
  labelled: NamedButton[];
  /** A `.btn-name` that breaks one of the class's own rules, as a sentence. */
  broken: string[];
  /** Every `ConfirmButton`, and those that say a name and do not ask to wrap. */
  confirms: number;
  unasked: string[];
};

export function sweep(file: string, src: string): Sweep {
  const tree = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const known = constantsOf(tree);
  const out: Sweep = { seen: 0, named: [], labelled: [], broken: [], confirms: 0, unasked: [] };
  const lineOf = (n: ts.Node) => tree.getLineAndCharacterOfPosition(n.getStart()).line + 1;

  /** A button's own style, and that of anything inside it: a name cut short in a <span> of the button is not past the edge. */
  const styles = (n: Jsx): string => {
    const all: string[] = [];
    const look = (x: ts.Node) => {
      if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x)) all.push(styleText(valueOf(attr(x, "style")), known));
      ts.forEachChild(x, look);
    };
    look(n);
    return all.join(" ");
  };

  const button = (n: Jsx, tag: string) => {
    const className = valueOf(attr(n, "className"));
    const classes = className ? strings(className, known) : [];
    if (!classes.some((c) => classesIn(c).includes("btn"))) return;
    out.seen++;
    const says = ts.isJsxElement(n) ? n.children.map((c) => c.getText()).join("").replace(/\s+/g, " ").trim().slice(0, 90) : "";
    const cure = cureOf(classes, styles(n));
    if (classes.some((c) => classesIn(c).includes("btn-name"))) {
      const at = `${file}:${lineOf(n)} <${tag}> "${says}"`;
      if (cure === "both") out.broken.push(`${at} has btn-name and btn-block; it takes one`);
      if (inPieces(n)) out.broken.push(`${at} is words beside another element, which wrap as two columns; put them in one <span>`);
      const own = /minHeight:\s*(\d+)/.exec(styleText(valueOf(attr(n, "style")), known));
      if (own && Number(own[1]) < 48) out.broken.push(`${at} writes minHeight ${own[1]}, which beats the class's 48 under a finger`);
    }
    if (!ts.isJsxElement(n)) return;
    const found: NamedButton = { file, line: lineOf(n), tag, says, cure };
    if (n.children.some((c) => saysAName(c))) out.named.push(found);
    else if (n.children.some((c) => saysAName(c, /^label$/))) out.labelled.push(found);
  };

  const confirm = (n: Jsx) => {
    out.confirms++;
    const asks = attr(n, "saysAName");
    const asked = !!asks && valueOf(asks)?.kind !== ts.SyntaxKind.FalseKeyword;
    for (const prop of ["label", "confirmLabel"]) {
      const words = valueOf(attr(n, prop));
      // `.label` counts here: a side's and a cup point's name both arrive under it.
      if (words && !asked && saysAName(words, /^label$/)) out.unasked.push(`${file}:${lineOf(n)} ${prop}=${words.getText()}`);
    }
  };

  const look = (n: ts.Node) => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = openingOf(n).tagName.getText();
      if (TAGS.has(tag)) button(n, tag);
      if (tag === "ConfirmButton") confirm(n);
    }
    ts.forEachChild(n, look);
  };
  look(tree);
  return out;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/** What a stylesheet (its comments out) says for one selector, wherever that selector stands in a list; the later rule wins. Null when no rule has it. */
export function saidFor(css: string, selector: string): Record<string, string> | null {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").map(tidy).includes(selector));
  if (rules.length === 0) return null;
  const said: Record<string, string> = {};
  for (const d of rules.flatMap((m) => m[2].split(";"))) {
    const colon = d.indexOf(":");
    if (colon > 0) said[tidy(d.slice(0, colon))] = tidy(d.slice(colon + 1));
  }
  return said;
}

/** Only the rules a stylesheet keeps for a finger. */
export function underAFinger(css: string): string {
  return [...css.matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)].map((m) => m[1]).join("\n");
}
