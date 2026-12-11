// node scripts/test_agent_confirmed_scale_note.mjs — an agent's confirmed scale is named where quantities go out (the
// send-to-estimate toast) and where pencil shapes are accepted, the way the agent-set unconfirmed scale already is.
// Fictional sheet names. The send result's `scale_confirmed_by` maps sheet id → "person" | "agent" | "unconfirmed" | "unrecorded".
import assert from "node:assert/strict";
import { agentConfirmedSheets, agentConfirmedSheetsFor, agentConfirmedScaleNote } from "../frontend/src/lib/agentScaleNote.js";

const label = (k) => ({ "set.pdf#3": "A-103", "set.pdf#4": "A-104", "set.pdf#5": "A-105" }[k] || k);
let n = 0;

// the sheets of a send result whose scale an agent confirmed — and only those
assert.deepEqual(agentConfirmedSheets({ "set.pdf#3": "agent", "set.pdf#4": "person", "set.pdf#5": "unconfirmed", "set.pdf#6": "unrecorded", "": "agent" }),
  ["set.pdf#3"]); n++;
assert.deepEqual(agentConfirmedSheets(undefined), []); n++;
assert.deepEqual(agentConfirmedSheets({}), []); n++;

// accepting pencil shapes: the sheets of those shapes whose scale the agent confirmed (the backend's own test: confirmed
// true, via "mcp/agent" or actor "agent"), each once, in shape order
const origins = {
  "set.pdf#3": { confirmed: true, via: "mcp/agent" },
  "set.pdf#4": { confirmed: true, via: "calibration" },
  "set.pdf#5": { confirmed: false, via: "mcp/agent" },
  "set.pdf#6": { confirmed: true, actor: "agent" },
};
const scales = { "set.pdf#3": 0.1, "set.pdf#4": 0.1, "set.pdf#5": 0.1, "set.pdf#6": 0.1, "set.pdf#7": 0.1 };
const shapes = ["set.pdf#4", "set.pdf#3", "set.pdf#3", "set.pdf#5", "set.pdf#6", "set.pdf#7", "set.pdf#9"].map((sheet_id) => ({ sheet_id }));
assert.deepEqual(agentConfirmedSheetsFor(shapes, scales, origins), ["set.pdf#3", "set.pdf#6"]); n++;
assert.deepEqual(agentConfirmedSheetsFor(shapes, {}, origins), [], "a sheet with no scale has nothing to name"); n++;
assert.deepEqual(agentConfirmedSheetsFor([], scales, origins), []); n++;

// the note names each sheet
assert.equal(agentConfirmedScaleNote([], label), ""); n++;
assert.equal(agentConfirmedScaleNote(["set.pdf#3"], label),
  "The scale on A-103 was confirmed by an agent, not a person. Check it against a known dimension before the numbers go out."); n++;
assert.equal(agentConfirmedScaleNote(["set.pdf#3", "set.pdf#4", "set.pdf#5"], label),
  "The scales on A-103, A-104, A-105 were confirmed by an agent, not a person. Check them against a known dimension before the numbers go out."); n++;

console.log(`test_agent_confirmed_scale_note: ${n} assertions passed`);
