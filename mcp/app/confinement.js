// Where this server's tools may read and write on the person's computer: one rule for every caller-supplied
// path (mcp/README.md "Safety"). A path argument is not always the person's choice — it can come from text
// inside a received file — so with no root configured, the locations where a written file becomes code the
// person runs at the next sign-in are refused outright: anything under the home folder with a dot-prefixed
// part (~/.zshenv, ~/.ssh/…, ~/.config/autostart/…) and the non-hidden autostart folders (~/Library/
// LaunchAgents, the Windows Startup folder). The refusal holds however the path is spelled (symlinks, ..,
// relative forms) and is never lifted by overwrite. Everything else — a job folder, an iCloud or OneDrive
// folder — is untouched by this rule.
//
// OPENTAKEOFF_MCP_ROOT is the person's opt-in to a boundary instead: set it (or the Claude Desktop bundle's
// user-config field of the same name) and every read and write stays inside that folder after symlinks are
// resolved, replacing the hidden-folder rule inside it.
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export const ROOT_ENV = "OPENTAKEOFF_MCP_ROOT";

export class ForbiddenPath extends Error {}

/** The autostart folders this server never touches, as paths under the home folder (the dot rule already refuses the hidden ones). */
const AUTOSTART = [
  ["Library/LaunchAgents", "the macOS LaunchAgents folder"],
  ["AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup", "the Windows Startup folder"],
  [".config/autostart", "the Linux autostart folder"],
];

const OPT_IN = `The person can opt in to one area instead: set ${ROOT_ENV} to the folder this server's file tools stay inside ` +
  "(connection_status reports it).";

export const homeOf = (env) => env.HOME || env.USERPROFILE || homedir();

/** The root the person set, ~ expanded; null when none is configured. */
export function configuredRoot(env = process.env) {
  const raw = typeof env[ROOT_ENV] === "string" ? env[ROOT_ENV].trim() : "";
  if (!raw) return null;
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

const under = (p, base) => p === base || p.startsWith(base + path.sep);

/**
 * The one rule every caller-supplied path passes before this server reads or writes it. Returns the resolved
 * path to use; throws ForbiddenPath whose message says how the person opts in.
 */
export async function assertAllowed(p, env = process.env) {
  const target = await realTarget(p);
  const root = configuredRoot(env);
  if (root) {
    if (!under(target, await realTarget(root))) throw new ForbiddenPath(
      `${target} is outside ${ROOT_ENV} (${root}), the folder the person set: this server reads and writes only inside it. ` +
      "Ask them to move the file there, or to widen the root.");
    return target;
  }
  const home = await realTarget(homeOf(env));
  if (under(target, home)) {
    const hidden = path.relative(home, target).split(path.sep).find((c) => c.startsWith("."));
    if (hidden) throw new ForbiddenPath(
      `${target} is under the home folder with a hidden part ("${hidden}"), where this server neither reads nor writes: ` +
      `startup files, credentials and app state live in hidden folders, and a path can arrive in text inside a received file. ${OPT_IN}`);
    for (const [rel, label] of AUTOSTART) {
      if (under(target, path.join(home, ...rel.split("/")))) throw new ForbiddenPath(
        `${target} is in ${label}, which this server never reads or writes: a file placed there runs at the next sign-in, ` +
        `which is how injected text becomes code. ${OPT_IN}`);
    }
  }
  return target;
}
