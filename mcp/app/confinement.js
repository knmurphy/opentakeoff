// Where this server's tools may read and write on the person's computer: one rule for every caller-supplied
// path (mcp/README.md "Safety"). A path argument is not always the person's choice — it can come from text
// inside a received file — so the locations where a written file becomes code the person runs at the next
// sign-in are refused outright:
//   - anything under a home folder with a dot-prefixed part (~/.zshenv, ~/.ssh/…, ~/.config/autostart/…);
//   - the startup and profile folders (~/Library/LaunchAgents, the Windows Startup and PowerShell profile
//     folders), by prefix, at any spelling the filesystem folds together (case, long s, Kelvin k, ligatures);
//   - the shell and session startup files themselves (~/.zshenv … ~/.profile, the fish and PowerShell
//     profiles), reached however they are spelled: their symlink targets count, and so does any hard link.
// The rule holds for the path as typed AND as resolved, for every home a host or the OS might mean (HOME,
// USERPROFILE, the passwd home: a host that sets HOME elsewhere must not open up the real home), for this
// server's own state folder (OPENTAKEOFF_HOME) whatever it is called, and however else the path is spelled
// (symlinks, .., relative forms). It is never lifted by overwrite.
//
// OPENTAKEOFF_MCP_ROOT is the person's opt-in to a boundary, and it only narrows: every read and write stays
// inside that folder after symlinks are resolved; the home rule still applies below it (the root's own parts
// are the person's choice, except that a root inside a hidden folder — other than under ~/.local/share —
// would lift the rule and is refused); and a root that holds a whole home folder is refused with a message
// saying why. Everything else — a job folder, an iCloud or OneDrive folder — is untouched by the rule.
import { realpath, stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { homeDir } from "./discovery.js";

export const ROOT_ENV = "OPENTAKEOFF_MCP_ROOT";

export class ForbiddenPath extends Error {}

/** The startup and profile folders this server never touches, as paths under a home folder. */
const AUTOSTART = [
  ["Library/LaunchAgents", "the macOS LaunchAgents folder"],
  ["AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup", "the Windows Startup folder"],
  ["Documents/PowerShell", "the PowerShell profile folder"],
  ["Documents/WindowsPowerShell", "the Windows PowerShell profile folder"],
  [".config/autostart", "the Linux autostart folder"],
];

/** The shell and session startup files, as paths under a home folder: their targets and hard links count too. */
const STARTUP = [
  ".zshenv", ".zshrc", ".zprofile", ".zlogin", ".zlogout",
  ".bashrc", ".bash_profile", ".bash_login", ".profile",
  ".config/fish/config.fish",
  "Documents/PowerShell/profile.ps1", "Documents/PowerShell/Microsoft.PowerShell_profile.ps1",
  "Documents/WindowsPowerShell/profile.ps1", "Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1",
];

const optIn = (rooted) => rooted
  ? "Move the file out of that folder: the root does not lift this rule below it."
  : `The person can opt in to one area instead: set ${ROOT_ENV} to the folder this server's file tools stay inside ` +
    "(connection_status reports it).";

// macOS and Windows filesystems fold case (and lookalike code points) by default; Linux ones do not. The
// round trip catches what one pass misses: ſ folds only up (ſ→S→s), the Kelvin sign only down (K→k), and
// NFKD opens the ligatures (ﬆ→st).
const CASE_FOLD = process.platform === "darwin" || process.platform === "win32";
const foldRaw = (p) => p.normalize("NFKD").toUpperCase().toLowerCase();
const fold = (p) => (CASE_FOLD ? foldRaw(p) : p);

/** containment that holds for base "/", folds like the filesystem, and does not trip on a folder named "..odd" */
const funder = (p, base) => {
  const rel = path.relative(fold(base), fold(p));
  return !(rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel));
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
  try { add(homedir()); } catch { /* unavailable on this box */ }
  try { add(userInfo().homedir); } catch { /* no passwd entry */ }
  return out;
}

export const homeOf = (env) => env.HOME || env.USERPROFILE || (() => { try { return homedir(); } catch { return ""; } })();

/** The root the person set, ~ / ~/ / ~\ expanded; null when none is configured (an unsubstituted bundle placeholder counts as none). */
export function configuredRoot(env = process.env) {
  const raw = typeof env[ROOT_ENV] === "string" ? env[ROOT_ENV].trim() : "";
  if (!raw || /^\$\{user_config\./.test(raw)) return null;
  if (raw === "~") return path.resolve(homeOf(env));
  if (raw.startsWith("~/") || raw.startsWith("~\\")) return path.resolve(path.join(homeOf(env), raw.slice(2)));
  return path.resolve(raw);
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
 * Why `p` breaks the home rule, or null: a dot-prefixed part or a startup path below `roots`' own parts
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

/** The startup files under `homes`, by folded resolved path and by dev:ino of the ones that exist. */
async function startupFiles(homes) {
  const byPath = new Set();
  const byIno = new Map();
  for (const h of homes) {
    for (const rel of STARTUP) {
      const abs = path.join(h, ...rel.split("/"));
      let resolved;
      try { resolved = await realTarget(abs); } catch { continue; }
      byPath.add(fold(resolved));
      try {
        const st = await stat(abs);
        if (st.isFile()) byIno.set(`${st.dev}:${st.ino}`, abs);
      } catch { /* not there yet: its path still counts */ }
    }
  }
  return { byPath, byIno };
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
    for (const rf of roots) {
      for (const h of homes) {
        if (!funder(rf, h)) continue;
        const rel = path.relative(fold(h), fold(rf));
        const localShare = rel === ".local/share" || rel.startsWith(".local/share" + path.sep);
        if (!localShare && rel.split(path.sep).some((c) => c.startsWith("."))) throw new ForbiddenPath(
          `${ROOT_ENV} (${root}) sits in a hidden folder of its own (~/${rel}), which would lift the rule the person ` +
          "is opting into: hidden folders hold startup files, credentials and app state. Point it at an open folder, " +
          "or at one under ~/.local/share.");
      }
    }
    if (!funder(resolved, roots[roots.length - 1])) throw new ForbiddenPath(
      `${resolved} is outside ${ROOT_ENV} (${root}), the folder the person set: this server reads and writes only ` +
      "inside it. Ask them to move the file there, or to widen the root.");
  }
  const state = await realTarget(homeDir(env));
  const startup = await startupFiles(homes);
  for (const f of unique([typed, resolved])) {
    if (funder(f, state)) throw new ForbiddenPath(
      `${f} is inside this server's own state folder (${homeDir(env)}): its connection file, sign-in record and ` +
      "write ledger live there, and no tool path points into it.");
    const v = homeViolation(f, homes, roots, env);
    if (v?.kind === "hidden") throw new ForbiddenPath(
      `${f} is under a home folder with a hidden part ("${v.part}"), where this server neither reads nor writes: ` +
      `startup files, credentials and app state live in hidden folders, and a path can arrive in text inside a received file. ${optIn(!!root)}`);
    if (v?.kind === "autostart") throw new ForbiddenPath(
      `${f} is in ${v.label}, which this server never reads or writes, whatever root is set: a file placed there ` +
      `runs at the next sign-in, which is how injected text becomes code. ${optIn(!!root)}`);
    if (startup.byPath.has(fold(f))) throw new ForbiddenPath(
      `${f} is a shell or session startup file under a home folder, which this server never reads or writes, whatever ` +
      "root is set and however it is spelled (its symlink target or a hard link counts as the same file): writing one " +
      "is how injected text becomes code that runs at the next sign-in.");
  }
  try {
    const st = await stat(resolved);
    const twin = startup.byIno.get(`${st.dev}:${st.ino}`);
    if (twin) throw new ForbiddenPath(
      `${resolved} is the same file as the startup file ${twin} (a hard link): a non-hidden spelling does not make it writable.`);
  } catch (e) {
    if (e instanceof ForbiddenPath) throw e;   // a new file has nothing to match; anything else is not ours to judge
  }
  return resolved;
}
