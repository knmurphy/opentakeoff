// An agent's confirmed scale counts (the owner rule: set_scale confirm:true is a confirmation), and it stays visible where
// quantities leave the canvas: the send-to-estimate toast and the pencil-shape Keep name the sheets whose scale an agent
// confirmed, the way the agent-set unconfirmed scale is already named. The send result carries who confirmed each sheet:
//   scale_confirmed_by: { [sheet_id]: "person" | "agent" | "unconfirmed" | "unrecorded" }   (backend commit_canvas)
//   agentConfirmedSheets(scale_confirmed_by)            -> sheet keys an agent confirmed (the send toast)
//   agentConfirmedSheetsFor(shapes, scales, origins)    -> the same, read off the canvas for the shapes being kept
//   agentConfirmedScaleNote(keys, label)                -> the sentence, "" when there is none
import { tx } from "../i18n/index.js";

/** The backend's AGENT_CONFIRM_VIA: set_scale confirm:true records its origin under this. */
const AGENT_CONFIRM_VIA = "mcp/agent";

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
    if (scales[k] > 0 && isAgentConfirmedOrigin(origins[k])) out.push(k);
  }
  return out;
}

export function agentConfirmedScaleNote(keys, label = (k) => k) {
  if (!keys?.length) return "";
  const names = keys.map(label).join(", ");
  return keys.length === 1
    ? tx("The scale on {{sheets}} was confirmed by an agent, not a person. Check it against a known dimension before the numbers go out.", { sheets: names })
    : tx("The scales on {{sheets}} were confirmed by an agent, not a person. Check them against a known dimension before the numbers go out.", { sheets: names });
}
