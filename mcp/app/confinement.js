// Where this server's tools may read and write on the person's computer: one rule for every caller-supplied
// path (mcp/README.md "Safety"). A path argument is not always the person's choice — it can come from text
// inside a received file — so the locations where a written file becomes code the person runs at the next
// sign-in are refused outright: anything under a home folder with a dot-prefixed part (~/.zshenv, ~/.ssh/…,
// ~/.config/autostart/…) and the autostart and profile folders (~/Library/LaunchAgents, the Windows Startup
// and PowerShell profile folders). The rule holds for the path as typed AND as resolved (a dotfile symlinked
// to a non-dot file is still a dotfile), for every home a host or the OS might mean (HOME, USERPROFILE, the
// passwd home: a host that sets HOME elsewhere must not open up the real home), and however else it is spelled
// (symlinks, .., relative forms). It is never lifted by overwrite.
//
// OPENTAKEOFF_MCP_ROOT is the person's opt-in to a boundary, and it only narrows: every read and write stays
// inside that folder after symlinks are resolved, the home rule still applies below it (the root's own parts —
// a root like ~/.local/share/jobs — are the person's choice), and a root that holds a whole home folder is
// refused with a message saying why. Everything else — a job folder, an iCloud or OneDrive folder — is
// untouched by the rule.
import { realpath } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";

export const ROOT_ENV = "OPENTAKEOFF_MCP_ROOT";

export class ForbiddenPath extends Error {}

/** The autostart and profile folders this server never touches, as paths under a home folder. */
const AUTOSTART = [
  ["Library/LaunchAgents", "the macOS LaunchAgents folder"],
  ["AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup", "the Windows Startup folder"],
  ["Documents/PowerShell", "the PowerShell profile folder"],
  ["Documents/WindowsPowerShell", "the Windows PowerShell profile folder"],
  [".config/autostart", "the Linux autostart folder"],
];

const optIn = (rooted) => rooted
  ? "Move the file out of that folder: the root does not lift this rule below it."
  : `The person can opt in to one area instead: set ${ROOT_ENV} to the folder this server's file tools stay inside ` +
    "(connection_status reports it).";

// macOS and Windows filesystems fold case by default; Linux ones do not.
const CASE_FOLD = process.platform === "darwin" || process.platform === "win32";
const fold = (p) => (CASE_FOLD ? p.toLowerCase() : p);
/** containment that holds for base "/" and folds case where the filesystem does */
const funder = (p, base) => {
  const rel = path.relative(fold(base), fold(p));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Every home a host or the OS might mean, deduplicated: the rule applies under any of them. */
function candidateHomes(env) {
  const out = [];
  const add = (h) => {
    if (typeof h !== "string" || !h.trim()) return;
    const r = path.resolve(h);
    if (!out.some((x) => fold(x) === fold(r))) out.push(r);
  };
  add(env.HOME);
  add(env.USERPROFILE);
  add(homedir());
  try { add(userInfo().homedir); } catch { /* no passwd entry on this box */ }
  return out;
}

export const homeOf = (env) => env.HOME || env.USERPROFILE || homedir();

/** The root the person set, ~ expanded; null when none is configured (an unsubstituted bundle placeholder counts as none). */
export function configuredRoot(env = process.env) {
  const raw = typeof env[ROOT_ENV] === "string" ? env[ROOT_ENV].trim() : "";
  if (!raw || raw.includes("${")) return null;
  return path.resolve(raw.startsWith("~/") ? path.join(homeOf(env), raw.slice(2)) : raw);
}

/** realpath of `p`, resolving the nearest existing ancestor when the path itself is new: its folder decides. */
async function realTarget(p) {
  let cur = path.resolve(String(p));
  const tail = [];
  for (;;) {
    try {
      const real = await realpath(cur);
      return tail.length ? path.join(real, ...tail) : real;
    } catch { /* not there: walk up */ }
    const parent = path.dirname(cur);
    if (parent === cur) return path.join(cur, ...tail);   // the filesystem root
    tail.unshift(path.basename(cur));
    cur = parent;
  }
}

/**
 * Why `p` breaks the home rule, or null: a dot-prefixed part or an autostart path below `roots`' own parts
 * (the suffix below the root the person chose; with no root, the whole path under the home folder).
 */
function homeViolation(p, homes, roots, env) {
  const sep = path.sep;
  const starts = (r, ar) => { const a = fold(ar.split("/").join(sep)); return r === a || r.startsWith(a + sep); };
  for (const h of homes) {
    if (!funder(p, h)) continue;
    const rel = path.relative(fold(h), fold(p));
    const chosen = roots.find((r) => {
      if (!funder(r, h)) return false;
      const rootRel = path.relative(fold(h), fold(r));
      return rootRel !== "" && (rel === rootRel || rel.startsWith(rootRel + sep));
    });
    const suffix = chosen ? rel.slice(path.relative(fold(h), fold(chosen)).length + 1) : rel;
    const dot = suffix.split(sep).find((c) => c.startsWith("."));
    if (dot) return { kind: "hidden", part: dot };
    for (const [ar, label] of AUTOSTART) {
      if (starts(rel, ar) || starts(suffix, ar)) return { kind: "autostart", label };
    }
  }
  const xdg = typeof env.XDG_CONFIG_HOME === "string" && env.XDG_CONFIG_HOME.trim()
    ? path.resolve(env.XDG_CONFIG_HOME, "autostart") : null;
  if (xdg && funder(p, xdg)) return { kind: "autostart", label: "the XDG autostart folder" };
  return null;
}

/**
 * The one rule every caller-supplied path passes before this server reads or writes it. Returns the resolved
 * path to use; throws ForbiddenPath whose message says how the person opts in.
 */
export async function assertAllowed(p, env = process.env) {
  const typed = path.resolve(String(p));
  const resolved = await realTarget(p);
  const homes = [];
  for (const h of candidateHomes(env)) {
    for (const form of [h, await realTarget(h)]) {
      if (!homes.some((x) => fold(x) === fold(form))) homes.push(form);
    }
  }
  const unique = (list) => list.filter((f, i, a) => a.findIndex((x) => fold(x) === fold(f)) === i);
  const root = configuredRoot(env);
  let roots = [];
  if (root) {
    roots = unique([root, await realTarget(root)]);
    const held = homes.find((h) => roots.some((r) => funder(h, r)));
    if (held) throw new ForbiddenPath(
      `${ROOT_ENV} (${root}) holds the whole home folder (${held}), so it would widen what this server may touch ` +
      "instead of narrowing it. Point it at one folder inside your files — the job folder itself — not the home " +
      "folder or anything above it.");
    if (!funder(resolved, roots[roots.length - 1])) throw new ForbiddenPath(
      `${resolved} is outside ${ROOT_ENV} (${root}), the folder the person set: this server reads and writes only ` +
      "inside it. Ask them to move the file there, or to widen the root.");
  }
  for (const f of unique([typed, resolved])) {
    const v = homeViolation(f, homes, roots, env);
    if (v?.kind === "hidden") throw new ForbiddenPath(
      `${f} is under a home folder with a hidden part ("${v.part}"), where this server neither reads nor writes: ` +
      `startup files, credentials and app state live in hidden folders, and a path can arrive in text inside a received file. ${optIn(!!root)}`);
    if (v?.kind === "autostart") throw new ForbiddenPath(
      `${f} is in ${v.label}, which this server never reads or writes, whatever root is set: a file placed there ` +
      `runs at the next sign-in, which is how injected text becomes code. ${optIn(!!root)}`);
  }
  return resolved;
}
