// Where this server's tools may read and write on the person's computer: one rule for every caller-supplied
// path (mcp/README.md "Safety"). A path argument is not always the person's choice — it can come from text
// inside a received file — so the locations where a written file becomes code the person runs at the next
// sign-in are refused outright, at their PHYSICAL location as much as at their spelling:
//   - anything under a home folder with a dot-prefixed part (~/.zshenv, ~/.ssh/…), including the target of a
//     symlinked dot-entry of the home (~/.config -> ~/dotfiles/config guards ~/dotfiles/config);
//   - the startup and profile folders (~/Library/LaunchAgents, the Windows Startup and PowerShell profile
//     folders, OneDrive's copies, the Linux autostart, systemd user and D-Bus service folders, fish's vendor
//     conf and nvim's site), by prefix, wherever those folders physically sit;
//   - the shell and session startup files themselves (~/.zshenv … ~/.profile, the fish, PowerShell and nushell
//     profiles, everything in the sourced folders .bashrc.d/.zshrc.d/fish conf.d), reached however they are
//     spelled: symlink targets count whether or not they exist yet (chains and relative targets included), and
//     so does any hard link.
// The rule holds for the path as typed, as realpath-resolved and as physically located; for every home a host
// or the OS might mean (HOME, USERPROFILE, the passwd home: a host that sets HOME elsewhere must not open up
// the real home); for this server's own state folder (OPENTAKEOFF_HOME) whatever it is called; and however
// else the path is spelled (symlinks, .., relative forms). It is never lifted by overwrite.
//
// OPENTAKEOFF_MCP_ROOT is the person's opt-in to a boundary, and it only narrows: every read and write stays
// inside that folder after realpath (a spelling the filesystem does not fold — fullwidth, superscripts — is
// not inside and cannot plant a sibling folder); the home rule still applies below it (the root's own parts
// are the person's choice, except that a root inside a hidden folder — other than under ~/.local/share —
// would lift the rule and is refused); and a root that holds a whole home folder is refused with a message
// saying why. Everything else — a job folder, an iCloud or OneDrive folder — is untouched.
import { lstat, readlink, readdir, realpath, stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { homeDir } from "./discovery.js";

export const ROOT_ENV = "OPENTAKEOFF_MCP_ROOT";

/** The file extensions this server's writes actually are: an export is one of these, nothing else. */
export const WRITE_EXTENSIONS = ["pdf", "xlsx", "docx", "html", "csv", "dxf", "json"];

/** Why `p` cannot be a write target on extension grounds, or null. */
export function writeExtensionViolation(p) {
  const ext = path.extname(String(p)).slice(1).toLowerCase();
  if (WRITE_EXTENSIONS.includes(ext)) return null;
  return `${p}: this server writes plan and export files, so the file name must end in one of ` +
    WRITE_EXTENSIONS.map((e) => `.${e}`).join(" ") +
    (ext ? ` (it ends in ".${ext}")` : " (it has no extension)") +
    ". A script or config file is not something an export tool should lay down.";
}
export class ForbiddenPath extends Error {}

/** The startup and profile folders this server never touches, as paths under a home folder. */
const AUTOSTART = [
  ["Library/LaunchAgents", "the macOS LaunchAgents folder"],
  ["AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup", "the Windows Startup folder"],
  ["Documents/PowerShell", "the PowerShell profile folder"],
  ["Documents/WindowsPowerShell", "the Windows PowerShell profile folder"],
  ["OneDrive/Documents/PowerShell", "the OneDrive PowerShell profile folder"],
  ["OneDrive/Documents/WindowsPowerShell", "the OneDrive Windows PowerShell profile folder"],
  [".config/autostart", "the Linux autostart folder"],
  [".local/share/systemd/user", "the systemd user folder"],
  [".local/share/dbus-1/services", "the D-Bus services folder"],
  [".local/share/fish/vendor_conf.d", "the fish vendor conf folder"],
  [".local/share/nvim/site", "the nvim site folder (plugins included)"],
];

/** The shell and session startup files, as paths under a home folder: their targets and hard links count too. */
const STARTUP = [
  ".zshenv", ".zshrc", ".zprofile", ".zlogin", ".zlogout",                       // zsh reads these under $ZDOTDIR
  ".bashrc", ".bash_profile", ".bash_login", ".bash_logout", ".profile",
  ".kshrc", ".cshrc", ".tcshrc", ".login",
  ".xprofile", ".xsessionrc", ".xinitrc",
  ".config/fish/config.fish",
  ".config/powershell/profile.ps1", ".config/powershell/Microsoft.PowerShell_profile.ps1",
  ".config/nushell/config.nu", ".config/nushell/env.nu",
  "Documents/PowerShell/profile.ps1", "Documents/PowerShell/Microsoft.PowerShell_profile.ps1",
  "Documents/WindowsPowerShell/profile.ps1", "Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1",
  "OneDrive/Documents/PowerShell/profile.ps1", "OneDrive/Documents/PowerShell/Microsoft.PowerShell_profile.ps1",
  "OneDrive/Documents/WindowsPowerShell/profile.ps1", "OneDrive/Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1",
];
const Z_NAMES = [".zshenv", ".zshrc", ".zprofile", ".zlogin", ".zlogout"];
/** Folders whose every entry a shell sources: the folder itself is protected, new entries included. */
const SOURCED_DIRS = [".bashrc.d", ".zshrc.d", ".config/fish/conf.d"];

const optIn = (rooted) => rooted
  ? "Move the file out of that folder: the root does not lift this rule below it."
  : `The person can opt in to one area instead: set ${ROOT_ENV} to the folder this server's file tools stay inside ` +
    "(connection_status reports it).";

// macOS and Windows filesystems fold case (and lookalike code points) by default; Linux ones do not. The
// round trip catches what one pass misses: ſ folds only up (ſ→S→s), the Kelvin sign only down (K→k), and
// NFKD opens the ligatures (ﬆ→st). Folding is for the REFUSE checks only — root containment folds case alone.
const CASE_FOLD = process.platform === "darwin" || process.platform === "win32";
const foldRaw = (p) => p.normalize("NFKD").toUpperCase().toLowerCase();
const fold = (p) => (CASE_FOLD ? foldRaw(p) : p);
const foldCase = (p) => (CASE_FOLD ? p.toLowerCase() : p);

/** folded containment: holds for base "/", folds like the filesystem, does not trip on a folder named "..odd" */
const funder = (p, base) => {
  const rel = path.relative(fold(base), fold(p));
  return !(rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel));
};

/** case-only containment for a set root: realpath has spoken for what exists; only case folds in the tails */
const underRoot = (p, base) => {
  // exact first: what exists, realpath has already said; only an as-typed tail that does not exist yet folds
  let rel = path.relative(base, p);
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
    rel = path.relative(foldCase(base), foldCase(p));
    if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return false;
  }
  return true;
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
 * Where `p` physically sits: every component is lstat'd, a symlink is readlink'd and the walk continues from
 * the target (relative targets resolve against the PHYSICAL parent), a link budget of `hops` bounds loops, and
 * the first missing component appends the rest as typed. This is the same idea realpath uses, except it also
 * reports where a partly-absent path WOULD land.
 */
async function physicalPath(p, hops = 40) {
  const abs = path.resolve(String(p));
  const root = path.parse(abs).root;
  const queue = abs.slice(root.length).split(path.sep).filter((x) => x && x !== ".");
  let cur = root;
  while (queue.length) {
    const name = queue.shift();
    if (name === "..") { cur = path.dirname(cur); continue; }        // applies to the physical parent, not the typed one
    const next = path.join(cur, name);
    let st;
    try { st = await lstat(next); } catch { return path.join(cur, name, ...queue); }   // missing: as typed from here
    if (st.isSymbolicLink()) {
      if (hops-- <= 0) return path.join(cur, name, ...queue);                          // loop or deep chain: stop here
      let to;
      try { to = await readlink(next); } catch { return path.join(cur, name, ...queue); }
      const tRoot = path.parse(to).root;
      const tParts = to.slice(tRoot.length).split(path.sep).filter((x) => x && x !== ".");
      if (tRoot) cur = tRoot;                                        // an absolute target restarts from its root
      queue.unshift(...tParts);                                      // its components (a leading .. included) continue the walk
    } else {
      cur = next;
    }
  }
  return cur;
}

/** Autostart folders that do not sit under a home: $XDG_CONFIG_HOME/autostart and a redirected OneDrive. */
function extraAutostart(env) {
  const out = [];
  if (typeof env.XDG_CONFIG_HOME === "string" && env.XDG_CONFIG_HOME.trim()) {
    out.push({ dir: path.resolve(env.XDG_CONFIG_HOME, "autostart"), label: "the XDG autostart folder" });
  }
  if (typeof env.OneDrive === "string" && env.OneDrive.trim()) {
    const docs = path.resolve(env.OneDrive, "Documents");
    out.push({ dir: path.join(docs, "PowerShell"), label: "the OneDrive PowerShell profile folder" });
    out.push({ dir: path.join(docs, "WindowsPowerShell"), label: "the OneDrive Windows PowerShell profile folder" });
  }
  return out;
}

/**
 * The protected surface, physically: startup files by folded physical path (and dev:ino for hard links),
 * protected folders by physical prefix. Built once per env and memoised for a second — the walk is a few
 * hundred lstats, and one tool call needs it once.
 */
async function protectedSet(env) {
  const homes = [];
  for (const h of candidateHomes(env)) {
    for (const form of [h, await realTarget(h)]) {
      if (!homes.some((x) => fold(x) === fold(form))) homes.push(form);
    }
  }
  // the key carries every home's top-level entries and the mtimes of the folders the startup surface lives in
  // (a readdir and a handful of stats each), so a new link invalidates the memo at once; anything deeper rides
  // the 1 s TTL
  const watch = [".config", "Documents", "Library", ".bashrc.d", ".zshrc.d", ".config/fish/conf.d",
    ".local/share", "OneDrive/Documents"];
  const facts = await Promise.all(homes.map(async (h) => {
    try {
      const names = (await readdir(h)).sort();
      const mtimes = await Promise.all(watch.map(async (rel) => {
        try { return (await stat(path.join(h, ...rel.split("/")))).mtimeMs; } catch { return 0; }
      }));
      const own = (await stat(h)).mtimeMs;
      return [names, [own, ...mtimes]];
    } catch { return [[], []]; }
  }));
  if (typeof env.ZDOTDIR === "string" && env.ZDOTDIR.trim()) {
    try { facts.push([[], [(await stat(env.ZDOTDIR)).mtimeMs]]); } catch { facts.push([[], [0]]); }
  }
  const key = JSON.stringify([env.HOME ?? "", env.USERPROFILE ?? "", env.ZDOTDIR ?? "", env.OneDrive ?? "",
    env.XDG_CONFIG_HOME ?? "", env.OPENTAKEOFF_HOME ?? "", CASE_FOLD, facts]);
  const now = Date.now();
  if (protectedSet.cache?.key === key && now - protectedSet.cache.at < 1000) return protectedSet.cache.value;
  const files = new Set();
  const byIno = new Map();
  const dirs = [];
  const addFile = async (abs) => {
    const phys = await physicalPath(abs);
    files.add(fold(phys));
    try {
      const st = await stat(abs, { bigint: true });
      if (st.ino !== 0n && st.nlink > 1n) byIno.set(`${st.dev}:${st.ino}`, abs);   // a real hard link, not a lone file
    } catch { /* absent: its path still counts */ }
  };
  const addDir = async (abs, label) => {
    dirs.push({ dir: await physicalPath(abs), label });
  };
  const zdirs = [...homes];
  if (typeof env.ZDOTDIR === "string" && env.ZDOTDIR.trim()) zdirs.push(path.resolve(env.ZDOTDIR));
  for (const h of homes) {
    for (const [rel, label] of AUTOSTART) await addDir(path.join(h, ...rel.split("/")), label);
    for (const extra of extraAutostart(env)) await addDir(extra.dir, extra.label);
    for (const rel of STARTUP) await addFile(path.join(h, ...rel.split("/")));
    for (const rel of SOURCED_DIRS) {
      await addDir(path.join(h, ...rel.split("/")), `the sourced folder ~/${rel}`);
      let entries = [];
      try { entries = await readdir(path.join(h, ...rel.split("/")), { withFileTypes: true }); } catch { /* absent */ }
      for (const e of entries) await addFile(path.join(h, ...rel.split("/"), e.name));   // a symlinked entry counts by its target
    }
    try {
      // the physical target of a symlinked dot-entry of the home is hidden ground wherever it sits
      for (const e of await readdir(h, { withFileTypes: true })) {
        if (!e.name.startsWith(".")) continue;
        const abs = path.join(h, e.name);
        let st;
        try { st = await lstat(abs); } catch { continue; }
        if (!st.isSymbolicLink()) continue;
        const target = await physicalPath(abs);
        let tst;
        try { tst = await stat(target, { bigint: true }); } catch { await addFile(abs); continue; }   // dangling: its path counts
        if (tst.isDirectory()) await addDir(abs, `the target of ~/${e.name}`);
        else await addFile(abs);
      }
    } catch { /* home not readable: the typed and resolved forms still carry the rule */ }
  }
  for (const z of zdirs) for (const n of Z_NAMES) await addFile(path.join(z, n));
  const value = { files, byIno, dirs, homes };
  protectedSet.cache = { key, at: now, value };
  return value;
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
  for (const extra of extraAutostart(env)) {
    if (funder(p, extra.dir)) return { kind: "autostart", label: extra.label };
  }
  return null;
}

/**
 * The one rule every caller-supplied path passes before this server reads or writes it. Returns the resolved
 * path to use; throws ForbiddenPath whose message says how the person opts in.
 */
export async function assertAllowed(p, env = process.env) {
  const typed = path.resolve(String(p));
  const resolved = await realTarget(p);
  const physical = await physicalPath(p);
  const homes = [];
  for (const h of candidateHomes(env)) {
    for (const form of [h, await realTarget(h)]) {
      if (!homes.some((x) => fold(x) === fold(form))) homes.push(form);
    }
  }
  const unique = (list) => list.filter((f, i, a) => a.findIndex((x) => fold(x) === fold(f)) === i);
  const root = configuredRoot(env);
  let rootPhys = null;
  let roots = [];
  if (root) {
    roots = unique([root, await realTarget(root)]);
    const held = homes.find((h) => roots.some((r) => funder(h, r)));
    if (held) throw new ForbiddenPath(
      `${ROOT_ENV} (${root}) holds the whole home folder (${held}), so it would widen what this server may touch ` +
      "instead of narrowing it. Point it at one folder inside your files — the job folder itself — not the home " +
      "folder or anything above it.");
    // a root whose physical path sits at or inside the target of a symlinked dot-entry (~/.local ->
    // ~/dotfiles/local, root ~/.local/share/app) is the person's choice too: the entry's own parts are chosen
    rootPhys = await physicalPath(root);
    let viaDotEntry = false;
    for (const h of homes) {
      if (viaDotEntry) break;
      try {
        for (const e of await readdir(h, { withFileTypes: true })) {
          if (!e.name.startsWith(".") || !e.isSymbolicLink()) continue;
          if (funder(rootPhys, await physicalPath(path.join(h, e.name)))) { viaDotEntry = true; break; }
        }
      } catch { /* home not readable here */ }
    }
    for (const rf of roots) {
      for (const h of homes) {
        if (!funder(rf, h)) continue;
        const rel = path.relative(fold(h), fold(rf));
        const localShare = rel === ".local/share" || rel.startsWith(".local/share" + path.sep);
        if (!localShare && !viaDotEntry && rel.split(path.sep).some((c) => c.startsWith("."))) throw new ForbiddenPath(
          `${ROOT_ENV} (${root}) sits in a hidden folder of its own (~/${rel}), which would lift the rule the person ` +
          "is opting into: hidden folders hold startup files, credentials and app state. Point it at an open folder, " +
          "at one under ~/.local/share, or inside a symlinked dot-entry's target.");
      }
    }
    // realpath has spoken for what exists; only case folds in the as-typed tails, so a spelling the filesystem
    // does not fold (fullwidth, superscripts) is not inside and cannot plant a sibling folder
    if (!underRoot(resolved, roots[roots.length - 1])) throw new ForbiddenPath(
      `${resolved} is outside ${ROOT_ENV} (${root}), the folder the person set: this server reads and writes only ` +
      "inside it. Ask them to move the file there, or to widen the root.");
  }
  let state = null;
  try { state = await realTarget(homeDir(env)); } catch { /* no state folder to be found: nothing to guard */ }
  const guard = await protectedSet(env);
  const forms = unique([typed, resolved, physical]);
  for (const f of forms) {
    if (state && funder(f, state)) throw new ForbiddenPath(
      `${f} is inside this server's own state folder (${homeDir(env)}): its connection file, sign-in record and ` +
      "write ledger live there, and no tool path points into it.");
    const v = homeViolation(f, homes, roots, env);
    if (v?.kind === "hidden") throw new ForbiddenPath(
      `${f} is under a home folder with a hidden part ("${v.part}"), where this server neither reads nor writes: ` +
      `startup files, credentials and app state live in hidden folders, and a path can arrive in text inside a received file. ${optIn(!!root)}`);
    if (v?.kind === "autostart") throw new ForbiddenPath(
      `${f} is in ${v.label}, which this server never reads or writes, whatever root is set: a file placed there ` +
      `runs at the next sign-in, which is how injected text becomes code. ${optIn(!!root)}`);
    if (guard.files.has(fold(f))) throw new ForbiddenPath(
      `${f} is a shell or session startup file under a home folder, which this server never reads or writes, whatever ` +
      "root is set and however it is spelled (its symlink target or a hard link counts as the same file): writing one " +
      "is how injected text becomes code that runs at the next sign-in.");
    const hit = guard.dirs.find((d) => funder(f, d.dir) && !(rootPhys && funder(rootPhys, d.dir)));   // a root inside a symlinked dot-entry opens that entry's own ground
    if (hit) throw new ForbiddenPath(
      `${f} is in ${hit.label} (${hit.dir}), which this server never reads or writes wherever it physically sits: ` +
      `a file placed there runs at the next sign-in, which is how injected text becomes code. ${optIn(!!root)}`);
  }
  try {
    const st = await stat(resolved, { bigint: true });
    if (st.ino !== 0n && st.nlink > 1n) {
      const twin = guard.byIno.get(`${st.dev}:${st.ino}`);
      if (twin) throw new ForbiddenPath(
        `${resolved} is the same file as the startup file ${twin} (a hard link): a non-hidden spelling does not make it writable.`);
    }
  } catch (e) {
    if (e instanceof ForbiddenPath) throw e;   // a new file has nothing to match; anything else is not ours to judge
  }
  return resolved;
}
