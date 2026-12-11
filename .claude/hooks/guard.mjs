#!/usr/bin/env node
// The hard rules in CLAUDE.md, enforced before a command runs rather than remembered.
//
// Claude Code calls this as a PreToolUse hook for every Bash and PowerShell command
// (.claude/settings.json). It reads the hook's JSON on stdin and either exits 0 (the
// command runs) or exits 2 with the reason on stderr (the command is refused and the
// reason goes back to the session that tried it). It is a guard against mistakes, not
// against someone determined to get round it: text inside quotes and heredocs is never
// read as a command, so a commit message may quote the rules it is about.
//
// What it refuses, and the rule each comes from:
//   git checkout <branch> / -b, git switch, in the MAIN checkout (cwd, cd, or git -C)
//                                     Switch branches only in your own worktree (5 Dec); allowed:
//                                     git checkout -- <file>, and the main session back to main
//   git add -A / --all / . / :/       Hard rule 4 — commit with explicit paths
//   git stash (any form)              Hard rule 5 — the working tree is shared
//   prisma migrate reset, db push --force-reset / --accept-data-loss, npm run db:reset
//                                     Hard rule 6 — never drop the development database
//   git push ... main (or --all / --mirror)
//                                     Hard rule 3 — main reaches production only via a PR
//   git commit whose changes hold a real-looking email address or phone number, or a local
//   absolute path (C:\Users\<you>, /c/Users/<you>, a profile's AppData folder) that names the Windows user
//                                     Hard rule 2 — the repository is public (ledger row 10)
//   gh pr merge (or the merge API), git push to round/*, running merge.sh or chain.sh — from any
//   session but the main one (its id is in the untracked .claude/main-session of the main
//   checkout), and from any subagent
//                                     Main-session rule — the main session merges and rounds,
//                                     with a QA GO line (ledger row 17)
//   prisma generate (or npm run db:generate) in a worktree whose prisma/schema.prisma differs
//                                     from the main checkout's: every worktree shares the main
//                                     checkout's node_modules, so it replaces EVERYONE's client
//   prisma migrate deploy / resolve, migrate dev without --create-only, db push (npm run db:push) from anywhere
//   but the main checkout          Shared development database rule — a branch's migration reaches the one dev
//                                     database only after it merges (14 Nov: A045/A046 broke 56 audit files)
//   PowerShell writing a source file  "Never rewrite a source file with PowerShell"
//   gh run watch, gh pr checks --watch
//                                     Agent standard (a), .claude/agents/STANDARDS.md — never
//                                     wait on CI; the GitHub API budget is shared
//   an until/while loop that sleeps with no deadline (timeout N, a seq counter, -ge/-lt, $SECONDS)
//                                     Agent standard (p), .claude/agents/STANDARDS.md — every wait has
//                                     a deadline (5-6 Dec: 15 loops ran 2 to 12 hours)
//   on Windows only: Playwright, next dev/start/build, npm run dev/build/start/test:e2e/
//   smoke:all/electron:*              Ajay's ruling: no builds, servers or browsers on
//                                     the desktop; CI and the cloud run them.
//   on Windows only: a full local test run — vitest run / npm test with no test file named, or the whole
//   audit config                    Agent standard (q), .claude/agents/STANDARDS.md — CI is the full run
//                                     (builders running the suite at once exhausted the 16 GB desktop)
//   on Windows only: `next lint` with no --file, and any vitest/tsc/next lint while two heavy runs are going
//                                     Same standard (q); the process list is read only for a heavy command
//
// To change what it allows, edit this file; the test is
// src/lib/__tests__/claude-guard-hook.test.ts.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// No "#!" line in that module, so vitest can import it from a CRLF checkout (no-local-paths-in-the-repository.test.ts).
import { UNSCANNED_FILE, findLocalPaths } from "./local-paths.mjs";

/** Addresses on these domains are invented or our own; anything else is somebody's. */
const ALLOWED_EMAIL_DOMAIN =
  /(^|\.)(example\.(invalid|com|org|net)|example|invalid|test|localhost|tourneyhq\.club|tourneyhq\.co\.uk|resend\.dev|users\.noreply\.github\.com|anthropic\.com)$/i;

/** The ranges set aside for drama and examples: US 555-01xx, UK Ofcom, Australia ACMA. */
const FICTIONAL_PHONE_DIGITS = ["5550", "7700900", "2079460", "1632960", "1134960", "491570"];


const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|prisma|sql|ya?ml|html|txt)\b/i;

// ---------------------------------------------------------------- reading a command

/** Remove the bodies of heredocs, so text fed to a command is not read as commands. */
export function stripHeredocs(cmd) {
  const out = [];
  const lines = cmd.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out.push(line);
    const m = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line);
    if (!m) continue;
    const end = m[2];
    while (i + 1 < lines.length && lines[i + 1].trim() !== end) i++;
    i++; // the terminator line
  }
  return out.join("\n");
}

/**
 * Split a shell command into segments of words, honouring quotes. Quoted text stays one word.
 * In PowerShell a backslash is a path separator, never an escape.
 */
export function segments(cmd, powershell = false) {
  const segs = [];
  let words = [];
  let word = "";
  let inWord = false;
  let quote = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endSeg = () => {
    endWord();
    if (words.length) segs.push(words);
    words = [];
  };
  const s = stripHeredocs(cmd);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && !powershell && '$`"\\'.includes(s[i + 1] ?? "")) word += s[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
      continue;
    }
    if (c === "\\" && !powershell && i + 1 < s.length && s[i + 1] !== "\n") {
      word += s[++i];
      inWord = true;
      continue;
    }
    if (c === "&" || c === "|" || c === ";" || c === "\n" || c === "(" || c === ")") {
      endSeg();
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      endWord();
      continue;
    }
    word += c;
    inWord = true;
  }
  endSeg();
  return segs;
}

/** A Git Bash path (/c/Users/...) as Node on Windows reads it. */
function nativePath(p, platform) {
  if (platform === "win32") {
    const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
    if (m) return `${m[1].toUpperCase()}:${m[2] ?? "/"}`;
  }
  return p;
}

/** The gh command words of a segment (after any FOO=bar prefix), or null when it is not a gh call. */
/** Words that run the command after them: `env`, `command`, `time`, `nohup`, `exec`, `builtin`. */
const WRAPPER = /^(env|command|time|nohup|exec|builtin)$/;

/**
 * Where the command itself starts in a segment: past FOO=bar assignments and wrapper words (with their flags),
 * so `env GH_TOKEN=x gh ...`, `command gh ...` and `time git ...` are read as the gh or git call they are.
 */
function commandStart(words) {
  let i = 0;
  for (;;) {
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++; // GH_TOKEN=x gh ...
    if (i < words.length && WRAPPER.test(words[i])) {
      i++;
      while (i < words.length && words[i].startsWith("-")) i++;
      continue;
    }
    return i;
  }
}

function ghCall(words) {
  const i = commandStart(words);
  if (i >= words.length || !/(^|[\\/])gh(\.exe)?$/i.test(words[i])) return null;
  return words.slice(i + 1);
}

/** A gh call's positional words: flags dropped, and the VALUE of -R/--repo with them (`gh pr -R o/r merge`). */
function ghPlain(gh) {
  const plain = [];
  for (let i = 0; i < gh.length; i++) {
    if (gh[i] === "-R" || gh[i] === "--repo") i++;
    else if (!gh[i].startsWith("-")) plain.push(gh[i]);
  }
  return plain;
}

/** `bash -c "<script>"` (or sh, zsh): the script, read as commands in its own right; otherwise null. */
function shellScript(words) {
  const i = commandStart(words);
  if (!/(^|[\\/])(ba|z|da)?sh(\.exe)?$/i.test(words[i] ?? "")) return null;
  for (let j = i + 1; j < words.length; j++) {
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[j])) return words[j + 1] ?? null;
    if (!words[j].startsWith("-")) return null;
  }
  return null;
}

/** The script a segment RUNS, by command position only: `./merge.sh`, `bash x.sh`, `sh x.sh`, `source x.sh`, `. x.sh`. */
function scriptRun(words) {
  const i = commandStart(words);
  // Only the program word, or the script handed to a shell, is read: an argument (`cat x.sh`, `-m "... x.sh"`) is
  // text. A quoted word in either place is still the program (`& "C:\Program Files\...\x.sh"`).
  const cmd = words[i] ?? "";
  if (/(^|[\\/])(ba|z|da)?sh(\.exe)?$/i.test(cmd) || cmd === "source" || cmd === ".") {
    return words.slice(i + 1).find((w) => !w.startsWith("-")) ?? null;
  }
  return cmd;
}

/** The git subcommand of a segment, its arguments, and any -C directory. */
function gitCall(words) {
  let i = commandStart(words);
  if (i >= words.length || !/(^|[\\/])git(\.exe)?$/i.test(words[i])) return null;
  i++;
  let dir = null;
  while (i < words.length && words[i].startsWith("-")) {
    if (words[i] === "-C") dir = words[++i];
    else if (words[i] === "-c") i++;
    i++;
  }
  if (i >= words.length) return null;
  return { sub: words[i], args: words.slice(i + 1), dir };
}

// ---------------------------------------------------------------- the rules

function refuse(reason) {
  return { block: true, reason };
}

const NOT_ON_DESKTOP =
  "Builds, dev servers, Playwright and browsers do not run on Ajay's desktop (his ruling). " +
  "Push a round branch and let CI run it, or run it in a cloud session.";

const NO_CI_WAIT =
  "Agent standard (a), .claude/agents/STANDARDS.md: never wait on CI and never poll GitHub — no `gh run watch`, no " +
  "`gh pr checks --watch`, no loops around gh. Every agent shares one GitHub API budget (5,000 an hour). Push, hand back, " +
  "and let the main session read CI centrally (.qa/reader.txt in the main checkout); read branches with git, not gh.";

const MAIN_SESSION_FILE = path.join(".claude", "main-session");

/** How the main session claims the file (also in .claude/agents/STANDARDS.md, j). */
const CLAIM =
  "How it is claimed: when a session becomes the main one (its start, or taking over at a handover once the previous main " +
  "session has stopped), it writes its OWN session id, one line, into .claude/main-session in the main checkout. Its id is the " +
  "folder name above its scratchpad (…/<session-id>/scratchpad) and the name of its transcript (<session-id>.jsonl).";

/**
 * Merges and round pushes belong to the main session (process ledger row 17: on 14 Nov a separate session read
 * the handover and merged #1132 with no QA GO line). The main session writes its session id into the untracked
 * `.claude/main-session` of the main checkout when it starts; the hook compares the calling session's id with it.
 * A subagent carries its parent's session id, so a call made inside one (agent_id set) is refused as well.
 */
export function mainSessionRefusal(what, dir, who = {}) {
  const rule = `Main-session rule (process ledger row 17): ${what} is the main session's job alone — it merges and pushes rounds with a QA GO line.`;
  if (who.agentId) {
    return refuse(`${rule} This command came from a subagent (${who.agentType || "agent"}). Push your claude/* branch, hand back, and the main session takes it from there.`);
  }
  const root = mainCheckout(dir) ?? mainCheckout(path.dirname(fileURLToPath(import.meta.url)));
  const file = path.join(root ?? dir, MAIN_SESSION_FILE);
  if (!existsSync(file)) {
    return refuse(
      `${rule} ${file} is missing, so the hook cannot tell which session is the main one and refuses rather than guess. ` +
        `${CLAIM} Only a session the owner or the handover has made the main one claims it; any other session hands the step back.`,
    );
  }
  // Tolerate a BOM, CRLF or a UTF-16 write (PowerShell 5.1's Out-File): the id is ASCII either way.
  const id = readFileSync(file, "utf8").replace(/[\0﻿�]/g, "").trim();
  if (!id || !who.sessionId || who.sessionId !== id) {
    return refuse(
      `${rule} This session (${who.sessionId || "no session id"}) is not the one named in ${file}. Hand the step to the main session. ` +
        "Never rewrite .claude/main-session to get past this: an id you did not write belongs to a session that may still be running, " +
        `so ask that session (or the owner) first. ${CLAIM}`,
    );
  }
  return null;
}

/** What a segment does that only the main session may do, or null. */
function mainSessionOnly(words, gh, git) {
  if (gh) {
    const plain = ghPlain(gh);
    if (plain[0] === "pr" && plain[1] === "merge") return "`gh pr merge`";
    if (plain[0] === "api" && gh.some((a) => /(^|\/)pulls\/\d+\/merge$/.test(a))) {
      const put = gh.some((a, i) => /^(-X|--method)=?PUT$/i.test(a) || (/^(-X|--method)$/.test(a) && /^PUT$/i.test(gh[i + 1] ?? "")));
      if (put) return "merging a pull request through the API";
    }
  }
  if (git?.sub === "push") {
    const plain = git.args.filter((a) => !a.startsWith("-"));
    // The DESTINATION of each refspec: after the colon when there is one (`HEAD:round/x`, `:round/x`), else the
    // branch itself (`round/x`). A local round/* pushed to claude/* is not a round.
    const destination = (a) => (a.includes(":") ? a.slice(a.lastIndexOf(":") + 1) : a.replace(/^\+/, ""));
    if (plain.slice(1).some((a) => /^(?:refs\/heads\/)?round\//.test(destination(a)))) return "a push to `round/*`";
  }
  if (/(^|[\\/])(merge|chain)\.sh$/i.test(scriptRun(words) ?? "")) return "running merge.sh or chain.sh";
  return null;
}

/** The main checkout's folder, from any worktree of it; null when dir is not in a repository. */
function mainCheckout(dir) {
  try {
    const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
    return path.dirname(common);
  } catch {
    return null;
  }
}

function readSchema(root) {
  const file = path.join(root, "prisma", "schema.prisma");
  return existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null;
}

/**
 * Every worktree reaches the main checkout's node_modules (.claude/settings.json), so there is ONE generated
 * Prisma client. `prisma generate` from a branch whose schema differs from main's replaces it for every other
 * worktree: their tsc and audit tests then fail with "The column ... does not exist" (6-7 Nov, three engineers).
 */
export function sharedClientRefusal(dir, env = process.env) {
  if (env.PRISMA_SHARED_CLIENT_OK === "1") return null;
  const main = mainCheckout(dir);
  if (!main) return null;
  let top;
  try {
    top = git(dir, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return null;
  }
  if (path.resolve(top) === path.resolve(main)) return null; // regenerating from main itself is the repair
  const mine = readSchema(top);
  const theirs = readSchema(main);
  if (mine === null || theirs === null || mine === theirs) return null;
  return refuse(
    "Shared Prisma client: this worktree's prisma/schema.prisma differs from the main checkout's, and every worktree shares " +
      "the main checkout's node_modules, so `prisma generate` here would replace the client under every other engineer " +
      '(their tsc and audit tests fail with "The column ... does not exist"). Do not generate from a branch with a schema change. ' +
      "To TYPE-CHECK this branch against its own schema, run `node scripts/qa/typecheck-own-client.mjs`: it generates this " +
      "schema's client into a private folder and leaves the shared one alone. `node scripts/prisma-client-check.mjs` (read-only) " +
      "says whose schema the shared client holds; regenerating it is the main session's job after merge. If you are sure nobody else is mid-run, repeat " +
      "the command with PRISMA_SHARED_CLIENT_OK=1 in front of it. Long form: docs/claude/migrations.md.",
  );
}

/**
 * Every worktree on this machine reads ONE development database (localhost/tourneyhq_dev). On 14 Nov two branches'
 * migrations (A045, A046) were applied to it from worktrees before either was on main, and A045's CHECK broke 56 audit
 * files for every engineer running main's code. A branch's migration is proved on CI's fresh database; it reaches the
 * development database only after it merges, applied from the main checkout.
 */
export function sharedDatabaseRefusal(dir) {
  const main = mainCheckout(dir);
  let top = null;
  try {
    top = git(dir, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    // not in a repository: the hook cannot see which schema this is, so it refuses rather than guess
  }
  if (main && top && path.resolve(top) === path.resolve(main)) return null;
  return refuse(
    "Shared development database rule: applying migrations (`prisma migrate deploy`, `migrate dev` without --create-only, " +
      "`migrate resolve`, `db push`) runs only from the MAIN checkout, never from a worktree" +
      (top ? "" : " or from outside the repository") +
      ". Every worktree shares one development database: on 14 Nov two branches' migrations applied from worktrees broke 56 " +
      "audit files for every engineer on main's code. A branch's migration is proved on CI's fresh database and reaches the " +
      "development database only after it merges. Write the migration with `prisma migrate dev --create-only`, push, and say " +
      "in your report that it is not applied locally (docs/claude/migrations.md).",
  );
}

/**
 * `prisma migrate dev --create-only` still APPLIES every pending migration before it drafts the next one (Prisma 6).
 * From a worktree whose prisma/migrations holds a folder origin/main lacks, that is a branch's migration reaching the
 * shared development database (PE re-review of #1127). Refused there; draft with `prisma migrate diff` instead.
 */
export function draftAppliesPendingRefusal(dir) {
  const main = mainCheckout(dir);
  let top = null;
  try {
    top = git(dir, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return null; // outside a repository there is no branch migration to apply
  }
  if (main && path.resolve(top) === path.resolve(main)) return null;
  const folders = (root) =>
    existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  const mine = folders(path.join(top, "prisma", "migrations"));
  if (!mine.length) return null;
  let theirs = null;
  for (const ref of ["origin/main", "main"]) {
    try {
      theirs = git(top, ["ls-tree", "--name-only", `${ref}:prisma/migrations`]).split("\n").map((s) => s.trim()).filter(Boolean);
      break;
    } catch {
      // try the next reference
    }
  }
  const DRAFT =
    "Draft it without a database instead: `npx prisma migrate diff --from-schema-datamodel <the schema as of your last " +
    "migration> --to-schema-datamodel prisma/schema.prisma --script`, into prisma/migrations/A0NN_<name>/migration.sql.";
  if (theirs === null) {
    return refuse(
      "Shared development database rule: `prisma migrate dev --create-only` applies every pending migration before drafting, and " +
        "this worktree has no origin/main to compare its migrations with, so the hook refuses rather than guess. " +
        DRAFT,
    );
  }
  const ahead = mine.filter((m) => !theirs.includes(m));
  if (!ahead.length) return null;
  return refuse(
    "Shared development database rule: `prisma migrate dev --create-only` APPLIES every pending migration before it drafts, " +
      `and this worktree holds ${ahead.length === 1 ? "a migration" : "migrations"} origin/main lacks (${ahead.join(", ")}), so it ` +
      "would put a branch's migration into the one development database every worktree shares. " +
      DRAFT,
  );
}

/** True when dir is inside the MAIN checkout itself (not a linked worktree); false outside a repository. */
function inMainCheckout(dir) {
  let top;
  try {
    top = git(dir, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return false;
  }
  const main = mainCheckout(dir);
  return !!main && path.resolve(top) === path.resolve(main);
}

/**
 * The shared tree's other movers: `git branch -f/-M`, `git reset --hard` or `git reset <commit>`, and
 * `git restore --source` over the whole tree each move or rewrite what every session stands on. Refused in the main
 * checkout for everybody (the main session has no reason to reset the shared tree either). Allowed: `git reset` with
 * no commit (unstage, or paths only), `git restore <file>` / `--staged <file>` without --source, and a linked worktree.
 */
export function treeMoveRefusal(sub, args, dir) {
  if (sub !== "branch" && sub !== "reset" && sub !== "restore") return null;
  if (!inMainCheckout(dir)) return null;
  const dd = args.indexOf("--");
  const before = dd === -1 ? args : args.slice(0, dd);
  const after = dd === -1 ? [] : args.slice(dd + 1);
  let what = null;
  if (sub === "branch" && before.some((a) => /^-[a-zA-Z]*[fMm]/.test(a) && !a.startsWith("--") || /^--(force|move)$/.test(a))) {
    what = "`git branch -f/-M` moves or renames a branch under other sessions";
  }
  if (sub === "reset") {
    const positional = before.filter((a) => !a.startsWith("-"));
    if (before.includes("--hard") || before.includes("--merge") || before.includes("--keep")) {
      what = "`git reset --hard` rewrites the shared tree";
    } else if (dd === -1 && positional.length && positional.some((a) => a !== "HEAD" && !existsSync(path.resolve(dir, a)))) {
      what = "`git reset <commit>` moves the shared HEAD";
    }
  }
  if (sub === "restore") {
    const takesValue = before.findIndex((a) => a === "-s" || a === "--source");
    const hasSource = takesValue !== -1 || before.some((a) => /^--source=/.test(a) || /^-s./.test(a));
    if (hasSource) {
      const paths = [...before.filter((a, i) => !a.startsWith("-") && i !== takesValue + 1), ...after];
      const wide = !paths.length || paths.some((p) => p === "." || p === ":/" || p === "*" || p.startsWith(":(") || p.endsWith("/") || (existsSync(path.resolve(dir, p)) && statSync(path.resolve(dir, p)).isDirectory()));
      if (wide) what = "`git restore --source` over the whole tree rewrites every session's files";
    }
  }
  if (!what) return null;
  return refuse(
    `Shared tree rule: this is the MAIN checkout, shared by every session, and ${what}. Do it in a worktree of your own ` +
      "(`git worktree add <scratch dir> -b claude/<name> origin/main`). Unstaging (`git reset` or `git reset -- <file>`) and " +
      "`git restore <file>` / `--staged <file>` are still allowed here.",
  );
}

/**
 * The main checkout is shared by every session, so its branch is not anybody's to move: on 5 Dec a subagent ran
 * `git checkout -b <branch> origin/main` there and left the shared tree on a side branch. `git checkout <branch>`,
 * `-b/-B`, `--orphan`, `--detach`, `git switch` are refused when the command runs in the main checkout (cwd, a `cd`
 * into it, or `git -C`); a linked worktree is where a branch is made (`git worktree add <dir> -b <branch> origin/main`).
 * Allowed: a file restore (`git checkout -- <file>`, `git checkout <existing path>`), and the main session returning
 * the checkout to `main`.
 */
export function branchSwitchRefusal(sub, args, dir, who = {}) {
  if (sub !== "checkout" && sub !== "switch") return null;
  if (!inMainCheckout(dir)) return null; // a linked worktree (or no repository): switch freely
  const dd = args.indexOf("--");
  const beforeDashes = dd === -1 ? args : args.slice(0, dd);
  if (sub === "checkout" && dd !== -1 && !beforeDashes.some((a) => /^-[bB]$|^--(orphan|detach)$/.test(a))) return null; // `-- <file>` restore
  const makes = beforeDashes.some((a) => /^-[bBcC]$/.test(a) || /^--(orphan|detach|force-create|create)(=|$)/.test(a));
  // A lone "-" (and @{-1}) is "the previous branch", a branch word, not a flag.
  const positional = beforeDashes.filter((a) => !a.startsWith("-") || a === "-");
  if (!makes && sub === "checkout") {
    // `git checkout <path>` restores a file; only a word that is not a path is a branch or a commit.
    if (!positional.length || positional.every((a) => existsSync(path.resolve(dir, a)))) return null;
  }
  if (!makes && sub === "switch" && !positional.length) return null; // `git switch` alone, or only --help
  const target = positional[0];
  if (!makes && target === "main" && !mainSessionRefusal("returning the main checkout to main", dir, who)) return null;
  return refuse(
    "Switch branches only in your own worktree: this is the MAIN checkout, shared by every session, and moving its branch " +
      "leaves everybody else's work on a side branch (5 Dec: a subagent ran `git checkout -b <branch> origin/main` here). " +
      "Make your branch in a worktree of your own: `git worktree add <scratch dir> -b claude/<name> origin/main`, and work there. " +
      "`git checkout -- <file>` (restoring a file) is still allowed here, and the main session may return the checkout to `main`.",
  );
}

const NO_DEADLINE =
  "Agent standard (p), .claude/agents/STANDARDS.md: every wait has a deadline. An `until` or `while` loop that sleeps needs a " +
  "counter (`for i in $(seq 1 90)`, `[ $i -ge N ]`), a `$SECONDS` check, or `timeout N` around it, and on giving up prints " +
  "`TIMEOUT: <what> after <time>` and exits non-zero. Never wait on a file a dead process was writing: check the process too " +
  "(5-6 Dec: 15 deadline-less loops ran 2 to 12 hours on test runs that had died).";

/** Text with quoted words blanked, so a quoted `until ... sleep` is text and not a loop. */
function blankQuotes(s) {
  let out = "";
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) {
        quote = null;
        out += c;
      } else if (c === "\\" && quote === '"') i++;
      continue;
    }
    if (c === "\\") {
      out += " ";
      i++;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    out += c;
  }
  return out;
}

/**
 * A refusal when the script holds an `until`/`while` loop that sleeps and carries no deadline: a `timeout N` wrapping
 * it (`wrapped`, or in the text), a `for ... in $(seq ...)` or `{1..N}` counter, a numeric comparison in the loop, or $SECONDS.
 */
export function waitLoopRefusal(script, wrapped = false) {
  const text = blankQuotes(stripHeredocs(script));
  const loop = /(^|[;&|(\n{]|\bdo\b|\bthen\b)\s*(until|while)\b/g;
  let m;
  while ((m = loop.exec(text))) {
    const start = m.index + m[1].length;
    const marks = /(?:^|[;&|(\n])\s*(do|done)\b/g; // keywords at command position: "grep -q done" is an argument
    marks.lastIndex = start;
    let depth = 0;
    let end = text.length;
    let t;
    while ((t = marks.exec(text))) {
      depth += t[1] === "do" ? 1 : -1;
      if (depth <= 0) {
        end = marks.lastIndex;
        break;
      }
    }
    const body = text.slice(start, end);
    if (!/\bsleep\b/.test(body)) continue;
    const deadline =
      wrapped ||
      /\btimeout\s+(-\S+\s+)*\d/.test(text.slice(0, start)) ||
      /\bSECONDS\b/.test(text) ||
      /\bfor\s+\w+\s+in\s+(\$\(\s*seq\b|\{\d+\.\.\d+\})/.test(text) ||
      /\s-(ge|gt|le|lt)\s/.test(body);
    if (!deadline) return refuse(NO_DEADLINE);
  }
  return null;
}

const NO_FULL_LOCAL_RUN =
  "CI is the full run (Ajay's ruling, after builder agents running the whole suite at once ran his 16 GB desktop out of memory; " +
  "agent standard (q), .claude/agents/STANDARDS.md). A bare `vitest run` / `npm test`, or the whole audit config, does not run on this desktop. " +
  "Run only the test files you touched, one command at a time, with --maxWorkers=1: " +
  "`npx vitest run --maxWorkers=1 src/lib/__tests__/<file>.test.ts` (for the audit config add `--config vitest.audit.config.ts` and name the audit file). " +
  "Then `npx tsc --noEmit`. Push and let CI run everything else.";

/** Flags that take a value in a separate word, so the value is not mistaken for a test file. */
const VITEST_VALUE_FLAGS = /^(-c|-r|--config|--root|--project|--reporter|--outputFile|--pool|--shard|--environment|--maxWorkers|--max-workers|--minWorkers|--min-workers|--testTimeout|--test-timeout|--dir|--mode|--coverage\.\w+)$/;

/**
 * A full local test run: `vitest` / `vitest run` / `npm test` with no test file or path filter named (flags alone, such as
 * --maxWorkers or --shard, do not name one). Returns null when a file is named or the segment is not a vitest run.
 */
export function fullTestRunRefusal(words) {
  let i = commandStart(words);
  let args = null;
  const runners = /^(npx|pnpx|bunx|pnpm|yarn|npm|exec|dlx|node|nodejs)(\.exe|\.cmd)?$/i;
  for (; i < words.length; i++) {
    const w = words[i];
    if (/(^|[\\/])vitest(\.mjs|\.js|\.cmd)?$/i.test(w)) {
      args = words.slice(i + 1);
      break;
    }
    if (/^(test|t)$/.test(w) && /^(npm|pnpm|yarn)(\.exe|\.cmd)?$/i.test(words[i - 1] ?? "")) {
      args = words.slice(i + 1);
      break;
    }
    if (w === "run" && /^test$/.test(words[i + 1] ?? "") && /^(npm|pnpm|yarn)(\.exe|\.cmd)?$/i.test(words[i - 1] ?? "")) {
      args = words.slice(i + 2);
      break;
    }
    if (!runners.test(w) && !w.startsWith("-") && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !/(^|[\\/])node(\.exe)?$/i.test(w)) return null;
  }
  if (!args) return null;
  let config = "";
  for (let j = 0; j < args.length; j++) {
    const a = args[j];
    if (a === "--") continue;
    if (a.startsWith("-")) {
      const m = /^(?:-c|--config)(?:=(.*))?$/.exec(a);
      if (m) config = m[1] ?? args[j + 1] ?? "";
      if (!a.includes("=") && VITEST_VALUE_FLAGS.test(a)) j++;
      continue;
    }
    if (/^(run|watch|dev)$/.test(a) && !args.slice(0, j).some((x) => !x.startsWith("-") && x !== "--")) continue;
    if (/^\d+(\/\d+)?$/.test(a)) continue; // a count or a shard such as 1/3, the value of a flag
    return null; // a test file or path filter is named
  }
  const audit = /audit/i.test(config) ? " This is the whole audit config." : "";
  return refuse(`${NO_FULL_LOCAL_RUN}${audit}`);
}

const TWO_HEAVY_RUNS =
  "Two heavy runs are already going on this desktop. Wait for one to finish, then run this again. " +
  "(vitest, tsc and next lint take 1 to 2 GB each; four at once ran Ajay's 16 GB desktop out of memory; agent standard (q), .claude/agents/STANDARDS.md.)";

const NEXT_LINT_NO_FILE =
  "`next lint` with no --file lints the whole repository and takes 1 to 2 GB (agent standard (q), .claude/agents/STANDARDS.md). " +
  "Name the files you touched: `npx next lint --file <path> --file <path>`. CI lints the rest.";

/** What a segment starts, when it is a heavy run: "vitest", "tsc", "lint" or null; `files` is true when next lint names --file. */
export function heavyRunKind(words) {
  let i = commandStart(words);
  const runners = /^(npx|pnpx|bunx|pnpm|yarn|npm|exec|dlx|node|nodejs)(\.exe|\.cmd)?$/i;
  for (; i < words.length; i++) {
    const w = words[i];
    const rest = words.slice(i + 1);
    const files = rest.some((a) => /^--file(=|$)/.test(a));
    if (/(^|[\\/])vitest(\.mjs|\.js|\.cmd)?$/i.test(w)) return { kind: "vitest", files };
    if (/(^|[\\/])tsc(\.js|\.cmd)?$/i.test(w)) return { kind: "tsc", files };
    if (/(^|[\\/])eslint(\.js|\.cmd)?$/i.test(w)) return { kind: "lint", files: rest.some((a) => !a.startsWith("-")) };
    if (/(^|[\\/])next(\.js|\.cmd)?$/i.test(w) && rest[0] === "lint") return { kind: "lint", files };
    if (/^(npm|pnpm|yarn)(\.exe|\.cmd)?$/i.test(words[i - 1] ?? "")) {
      const script = w === "run" ? words[i + 1] : w;
      const after = w === "run" ? words.slice(i + 2) : rest;
      if (script === "lint") return { kind: "lint", files: after.some((a) => /^--file(=|$)/.test(a)) };
      if (script === "typecheck") return { kind: "tsc", files: false };
      if (script === "test") return { kind: "vitest", files: false };
    }
    if (!runners.test(w) && !w.startsWith("-") && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) return null;
  }
  return null;
}

/**
 * The desktop's memory guard for heavy runs: `next lint` must name files, and a heavy run is refused while two others are
 * going. The count is asked only for a heavy command; `countHeavy()` returns the number of heavy parents going (null when it
 * could not tell, which allows the command).
 */
export function heavyRunRefusal(words, countHeavy) {
  const heavy = heavyRunKind(words);
  if (!heavy) return null;
  if (heavy.kind === "lint" && !heavy.files) return refuse(NEXT_LINT_NO_FILE);
  let n = null;
  try {
    n = countHeavy();
  } catch {
    n = null;
  }
  return typeof n === "number" && n >= 2 ? refuse(TWO_HEAVY_RUNS) : null;
}

/** Heavy node parents now running (not vitest workers); null when the process list cannot be read in 5 s. */
export function countHeavyProcesses() {
  const forced = process.env.CLAUDE_GUARD_HEAVY_RUNS;
  if (forced !== undefined && forced !== "") return Number(forced);
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.CommandLine }"],
    { encoding: "utf8", timeout: 5000, windowsHide: true },
  );
  if (r.error || r.status !== 0 || typeof r.stdout !== "string") return null;
  return r.stdout.split(/\r?\n/).filter((l) => {
    const c = l.replace(/\\/g, "/");
    return /vitest\/vitest\.mjs/.test(c) || /typescript\/bin\/tsc/.test(c) || (/next\/dist\/bin\/next/.test(c) && /\blint\b/.test(c));
  }).length;
}

let heavyCounter = countHeavyProcesses;

function checkSegment(words, platform, dir, who = {}) {
  // A word holding spaces came from quotes (a message, a title): text, not part of the command.
  const joined = words.map((w) => (/\s/.test(w) ? "_" : w)).join(" ");
  const git = gitCall(words);

  // `bash -c "..."`: the quoted script is commands, so every rule reads it as such.
  const script = shellScript(words);
  if (script) {
    for (const inner of segments(script)) {
      const hit = checkSegment(inner, platform, dir, who);
      if (hit) return hit;
    }
    const shellAt = words.findIndex((w) => /(^|[\\/])(ba|z|da)?sh(\.exe)?$/i.test(w));
    const wrapped = words.slice(0, Math.max(shellAt, 0)).some((w) => /(^|[\\/])timeout(\.exe)?$/.test(w));
    const sleepy = waitLoopRefusal(script, wrapped);
    if (sleepy) return sleepy;
  }

  const gh = ghCall(words);
  if (gh) {
    const plain = ghPlain(gh);
    const watchesRun = plain[0] === "run" && plain[1] === "watch";
    const watchesChecks = plain[0] === "pr" && plain[1] === "checks" && gh.some((a) => /^--watch(=|$)/.test(a));
    if (watchesRun || watchesChecks) return refuse(NO_CI_WAIT);
  }
  if (git?.sub === "stash") {
    return refuse("Hard rule 5: never `git stash` — the working tree and its stash are shared with other sessions. Commit to a WIP branch instead.");
  }
  if (git?.sub === "checkout" || git?.sub === "switch") {
    const at = git.dir ? path.resolve(dir, nativePath(git.dir, platform)) : dir;
    const hit = branchSwitchRefusal(git.sub, git.args, at, who);
    if (hit) return hit;
  }
  if (git?.sub === "branch" || git?.sub === "reset" || git?.sub === "restore") {
    const at = git.dir ? path.resolve(dir, nativePath(git.dir, platform)) : dir;
    const hit = treeMoveRefusal(git.sub, git.args, at);
    if (hit) return hit;
  }
  if (git?.sub === "add") {
    const bad = git.args.find((a) => a === "." || a === ":/" || a === "*" || a === "--all" || a === "--no-ignore-removal" || /^-[a-zA-Z]*A/.test(a));
    if (bad) return refuse(`Hard rule 4: commit with explicit paths — \`git add ${bad}\` can sweep an untracked scratch file with real data into a public repository. Name each file.`);
  }
  if (git?.sub === "push") {
    const plain = git.args.filter((a) => !a.startsWith("-"));
    if (git.args.some((a) => a === "--all" || a === "--mirror")) {
      return refuse("Hard rule 3: `git push --all/--mirror` would push main, which deploys to production. Push the one branch you mean.");
    }
    if (plain.slice(1).some((a) => /^\+?(?:[^:]*:)?(?:refs\/heads\/)?main$/.test(a))) {
      return refuse("Hard rule 3: main auto-deploys to production and reaches it only through a pull request and the gate. Push your branch and open a PR.");
    }
  }
  const onlyMain = mainSessionOnly(words, gh, git);
  if (onlyMain) {
    const at = git?.dir ? path.resolve(dir, nativePath(git.dir, platform)) : dir;
    const hit = mainSessionRefusal(onlyMain, at, who);
    if (hit) return hit;
  }
  if (/\bprisma(@\S*)? (migrate reset|db push\b.*--(force-reset|accept-data-loss))/.test(joined) || /\bnpm (run )?db:reset\b/.test(joined)) {
    return refuse("Hard rule 6: never drop or reset the development database. If Prisma asks for a reset, fix the drift by hand (docs/claude/migrations.md).");
  }
  // `prisma@6.19.3 migrate deploy` (a versioned package spec) is the same command.
  const migrateDev = /\bprisma(@\S*)? migrate dev\b/.test(joined);
  const createOnly = migrateDev && /(^| )--create-only\b/.test(joined);
  const appliesMigrations =
    /\bprisma(@\S*)? (migrate (deploy|resolve)|db push)\b/.test(joined) ||
    (migrateDev && !createOnly) ||
    /\bnpm (run )?db:push\b/.test(joined);
  if (appliesMigrations) {
    const hit = sharedDatabaseRefusal(dir);
    if (hit) return hit;
  }
  if (createOnly) {
    const hit = draftAppliesPendingRefusal(dir);
    if (hit) return hit;
  }
  if (dir && (/\bprisma generate\b/.test(joined) || /\bnpm (run )?db:generate\b/.test(joined))) {
    const env = { ...process.env };
    for (const w of words) {
      const m = /^PRISMA_SHARED_CLIENT_OK=(.*)$/.exec(w);
      if (m) env.PRISMA_SHARED_CLIENT_OK = m[1];
      else if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) break;
    }
    const hit = sharedClientRefusal(dir, env);
    if (hit) return hit;
  }
  if (platform === "win32") {
    if (/\bplaywright (test|install|codegen|open|show-report|ui)\b/.test(joined)) return refuse(NOT_ON_DESKTOP);
    if (/\bnext (dev|start|build)\b/.test(joined)) return refuse(NOT_ON_DESKTOP);
    if (/\bnpm (run )?(dev|build|start|test:e2e(:ui)?|smoke:all|electron:\w+)\b/.test(joined)) return refuse(NOT_ON_DESKTOP);
    const fullRun = fullTestRunRefusal(words);
    if (fullRun) return fullRun;
    const heavy = heavyRunRefusal(words, heavyCounter);
    if (heavy) return heavy;
  }
  return null;
}

const POWERSHELL_WRITE = /\b(Set-Content|Add-Content|Out-File)\b|\[(System\.)?IO\.File\]::(Write|Append)/i;
const POWERSHELL_REDIRECT = /(^|[^-=])>>?\s*["']?[^\s"'|;]+\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|prisma|sql|ya?ml|html)\b/i;

function checkPowerShell(cmd) {
  if ((POWERSHELL_WRITE.test(cmd) && SOURCE_FILE.test(cmd)) || POWERSHELL_REDIRECT.test(cmd)) {
    return refuse("Never rewrite a source file with PowerShell: it adds a BOM and turns every em-dash and curly quote into mojibake, invisibly (CLAUDE.md, Shell). Use the Edit or Write tool.");
  }
  return null;
}

// ---------------------------------------------------------------- the commit scan

function git(dir, args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${dir}: ${(r.stderr || "").trim()}`);
  return r.stdout;
}

/** Lines a diff adds, with the file each belongs to. */
function addedLines(diff) {
  const out = [];
  let file = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) file = line.slice(4).replace(/^b\//, "");
    else if (line.startsWith("+") && file && file !== "/dev/null") out.push({ file, text: line.slice(1) });
  }
  return out;
}

/** Everything the commit would carry: what is staged, plus what a `git add` earlier in the same command will stage. */
function commitContent(dir, addPaths, includeWorking) {
  const lines = addedLines(git(dir, ["diff", "--cached", "-U0", "--no-color", "--no-ext-diff"]));
  if (includeWorking) lines.push(...addedLines(git(dir, ["diff", "-U0", "--no-color", "--no-ext-diff"])));
  for (const p of addPaths) {
    lines.push(...addedLines(git(dir, ["diff", "HEAD", "-U0", "--no-color", "--no-ext-diff", "--", p])));
    for (const f of git(dir, ["ls-files", "--others", "--exclude-standard", "-z", "--", p]).split("\0").filter(Boolean)) {
      const abs = path.join(dir, f);
      if (!existsSync(abs) || statSync(abs).size > 4 * 1024 * 1024) continue;
      const text = readFileSync(abs, "utf8");
      if (text.includes("\0")) continue;
      for (const t of text.split("\n")) lines.push({ file: f, text: t });
    }
  }
  return lines;
}

const EMAIL = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g;
const PHONE = /\+\d[\d ().-]{7,}\d|\(\d{3}\)\s?\d{3}[-.\s]\d{4}|\b\d{3}[-.]\d{3}[-.]\d{4}\b|\b0\d{2,4}[ .]\d{3,4}[ .]\d{3,4}\b/g;

function mask(s) {
  return s.length <= 3 ? "***" : `${s.slice(0, 2)}***${s.slice(-1)}`;
}

/** Real-looking personal data in added lines: emails off the allowed domains, phones outside the fictional ranges. */
export function findPersonalData(lines) {
  const found = [];
  for (const { file, text } of lines) {
    if (UNSCANNED_FILE.test(file)) continue;
    for (const m of text.matchAll(EMAIL)) {
      const domain = m[1];
      if (/\.(png|jpe?g|gif|svg|webp)$/i.test(domain) || ALLOWED_EMAIL_DOMAIN.test(domain)) continue;
      found.push(`${file}: email ${mask(m[0])}`);
    }
    for (const m of text.matchAll(PHONE)) {
      const digits = m[0].replace(/\D/g, "");
      if (digits.length < 9 || digits.length > 15) continue;
      if (FICTIONAL_PHONE_DIGITS.some((d) => digits.includes(d))) continue;
      found.push(`${file}: phone ${mask(m[0])}`);
    }
  }
  return found;
}

function checkCommit(dir, addPaths, args) {
  if (args.includes("--dry-run")) return null;
  const includeWorking = args.some((a) => a === "--all" || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a));
  let found;
  let paths;
  try {
    const content = commitContent(dir, addPaths, includeWorking);
    found = findPersonalData(content);
    paths = findLocalPaths(content);
  } catch (e) {
    return refuse(`The privacy check could not read what this commit carries, so it is refused rather than waved through (${e.message}). Run the commit with \`git -C <dir>\` or from the repository's folder.`);
  }
  if (!found.length && paths.length) {
    const list = [...new Set(paths)].slice(0, 10).map((f) => `  - ${f}`).join("\n");
    return refuse(
      "Hard rule 2: the repository is public, and this commit carries a local absolute path that names the Windows user " +
        `(C:\\Users\\<you>, /c/Users/<you> or a profile's AppData folder; ledger row 10):\n${list}\n` +
        "Write paths relative to the repository, or a placeholder such as `<main checkout>` or `C:\\Users\\<you>`. " +
        "src/lib/__tests__/no-local-paths-in-the-repository.test.ts sweeps every tracked file for the same.",
    );
  }
  if (!found.length) return null;
  const list = found.slice(0, 10).map((f) => `  - ${f}`).join("\n");
  const more = found.length > 10 ? `\n  …and ${found.length - 10} more` : "";
  return refuse(
    "Hard rule 2: the repository is public, and this commit carries what looks like a real person's contact details:\n" +
      `${list}${more}\n` +
      "Use invented ones: an @example.invalid address, and a phone number in a fictional range (+1 555 01xx, +44 7700 900xxx). " +
      "If an address is a business's own and must ship, add its domain to ALLOWED_EMAIL_DOMAIN in .claude/hooks/guard.mjs, in the same commit.",
  );
}

// ---------------------------------------------------------------- the verdict

/** Decide on one hook input. Returns { block, reason } or null. */
export function verdict(input, platform = process.platform, deps = {}) {
  heavyCounter = deps.countHeavy ?? countHeavyProcesses;
  const cmd = input?.tool_input?.command;
  if (typeof cmd !== "string" || !cmd.trim()) return null;
  if (input.tool_name === "PowerShell") {
    const ps = checkPowerShell(cmd);
    if (ps) return ps;
  }
  if (input.tool_name !== "PowerShell") {
    const waits = waitLoopRefusal(cmd);
    if (waits) return waits;
  }
  let dir = input.cwd || process.cwd();
  const who = { sessionId: input.session_id, agentId: input.agent_id, agentType: input.agent_type };
  const addPaths = [];
  for (const words of segments(cmd, input.tool_name === "PowerShell")) {
    if (words[0] === "cd" && words[1]) {
      const target = nativePath(words[1], platform);
      dir = path.resolve(dir, target);
      continue;
    }
    if (words[0] === "Set-Location" && words[1]) {
      dir = path.resolve(dir, words[1]);
      continue;
    }
    const hit = checkSegment(words, platform, dir, who);
    if (hit) return hit;
    const call = gitCall(words);
    if (!call) continue;
    const at = call.dir ? path.resolve(dir, nativePath(call.dir, platform)) : dir;
    if (call.sub === "add") addPaths.push(...call.args.filter((a) => !a.startsWith("-")).map((a) => path.resolve(at, nativePath(a, platform))));
    if (call.sub === "commit") {
      const hitCommit = checkCommit(at, addPaths.map((p) => path.relative(at, p) || "."), call.args);
      if (hitCommit) return hitCommit;
    }
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    let input;
    try {
      input = JSON.parse(raw);
    } catch {
      process.exit(0); // not a tool call we understand; nothing to guard
    }
    const v = verdict(input, process.env.CLAUDE_GUARD_PLATFORM || process.platform);
    if (v?.block) {
      process.stderr.write(`${v.reason}\n`);
      process.exit(2);
    }
    process.exit(0);
  });
}
