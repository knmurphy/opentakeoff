// An agent's confirmed scale counts (the owner rule: set_scale confirm:true is a confirmation), and it stays visible where
// quantities leave the canvas: the send-to-estimate toast and the pencil-shape Keep name the sheets whose scale an agent
// confirmed, the way the agent-set unconfirmed scale is already named. The send result carries who confirmed each sheet:
//   scale_confirmed_by: { [sheet_id]: "person" | "agent" | "unconfirmed" | "unrecorded" }   (backend commit_canvas)
//   agentConfirmedSheets(scale_confirmed_by)            -> sheet keys an agent confirmed (the send toast)
//   agentConfirmedSheetsFor(shapes, scales, origins)    -> the same, read off the canvas for the shapes being kept
//   agentConfirmedScaleNote(keys, label)                -> the sentence, "" when there is none (eight names, then "and N more")
//   tellSheetSetOnce(ref, keys) / tellEachSheetOnce(set, keys) -> the keys still worth saying: an automatic send says a set
//     of sheets once, the review walker says each sheet once per session (a repeat over every Keep is noise)
//   AGENT_NOTE_TOAST                                    -> the tone options for the note: the wording check reads English only
import { tx } from "../i18n/index.js";

/** The backend's AGENT_CONFIRM_VIA: set_scale confirm:true records its origin under this. */
const AGENT_CONFIRM_VIA = "mcp/agent";

const MAX_NAMED = 8;

/** Toast options for the note. An explicit tone: the canvas's wording check (lib/canvasFeedback.js) reads English only, so
 *  the note would fade as plain info in every other language; and not sticky, so it never re-fires as a standing warning. */
export const AGENT_NOTE_TOAST = { tone: "warn", sticky: false, ms: 12000 };

/** The toast options for a send message: the agent note's (warn, fading) only when it is the message's one warning; none otherwise. A message
 *  that also carries the standing "agent-set and unconfirmed" warning keeps the tone the wording check gives it (sticky). */
export function agentNoteToastOpts(agentNote, unconfirmed) {
  return agentNote && !unconfirmed ? AGENT_NOTE_TOAST : {};
}

/** A scale origin an agent confirmed (backend `_agent_confirmed`). */
export function isAgentConfirmedOrigin(origin) {
  return !!origin && typeof origin === "object" && origin.confirmed === true && (origin.via === AGENT_CONFIRM_VIA || origin.actor === "agent");
}

export function agentConfirmedSheets(confirmedBy) {
  if (!confirmedBy || typeof confirmedBy !== "object") return [];
  return Object.keys(confirmedBy).filter((k) => k && confirmedBy[k] === "agent");
}

export function agentConfirmedSheetsFor(list, scales = {}, origins = {}) {
  const out = [];
  for (const s of list || []) {
    const k = s?.sheet_id;
    if (!k || out.includes(k)) continue;
    // a count carries no area or length, and the send leaves count-only sheets out of the list too
    if ((s.measure_role || "floor_area") === "count") continue;
    if (scales[k] > 0 && isAgentConfirmedOrigin(origins[k])) out.push(k);
  }
  return out;
}

export function agentConfirmedScaleNote(keys, label = (k) => k) {
  if (!keys?.length) return "";
  const shown = keys.slice(0, MAX_NAMED).map(label).join(", ");
  const names = keys.length > MAX_NAMED ? `${shown} ${tx("and {{v1}} more", { v1: keys.length - MAX_NAMED })}` : shown;
  return keys.length === 1
    ? tx("The scale on {{sheets}} was confirmed by an agent, not a person. Check it against a known dimension before the numbers go out.", { sheets: names })
    : tx("The scales on {{sheets}} were confirmed by an agent, not a person. Check them against a known dimension before the numbers go out.", { sheets: names });
}

/** The keys to say for an automatic send: all of them when the set differs from the one last said, none when it is the same
 *  set. `ref` is a React ref ({ current }); an empty set clears it, so the set is news again when it comes back. */
export function tellSheetSetOnce(ref, keys) {
  const id = [...new Set(keys || [])].sort().join("\n");
  if (id === ref.current) return [];
  ref.current = id;
  return id ? [...keys] : [];
}

/** The keys not said yet this session; marks them said. `said` is a Set held in a ref. */
export function tellEachSheetOnce(said, keys) {
  const fresh = (keys || []).filter((k) => !said.has(k));
  for (const k of fresh) said.add(k);
  return fresh;
}
