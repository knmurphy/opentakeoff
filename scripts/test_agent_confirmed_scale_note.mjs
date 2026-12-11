// node scripts/test_agent_confirmed_scale_note.mjs — an agent's confirmed scale is named where quantities go out (the
// send-to-estimate toast) and where pencil shapes are accepted, the way the agent-set unconfirmed scale already is.
// Fictional sheet names. The send result's `scale_confirmed_by` maps sheet id → "person" | "agent" | "unconfirmed" | "unrecorded".
import assert from "node:assert/strict";
import { agentConfirmedSheets, agentConfirmedSheetsFor, agentConfirmedScaleNote, tellEachSheetOnce, tellSheetSetOnce, agentNoteToastOpts } from "../frontend/src/lib/agentScaleNote.js";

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

// count-only shapes carry no area or length, so their sheet is not named (the backend's send skips them too)
const mixed = [{ sheet_id: "set.pdf#3", measure_role: "count" }, { sheet_id: "set.pdf#6", measure_role: "floor_area" }, { sheet_id: "set.pdf#4" },
  { sheet_id: "set.pdf#7", measure_role: "count" }, { sheet_id: "set.pdf#7", measure_role: "count" }];
assert.deepEqual(agentConfirmedSheetsFor(mixed, scales, origins), ["set.pdf#6"], "a sheet with only counts is not named"); n++;
assert.deepEqual(agentConfirmedSheetsFor([{ sheet_id: "set.pdf#3", measure_role: "count" }, { sheet_id: "set.pdf#3", measure_role: "linear" }], scales, origins),
  ["set.pdf#3"], "a later measured shape on the same sheet still names it"); n++;

// more than eight sheets: the first eight, then how many more
const many = Array.from({ length: 11 }, (_, i) => `S-${i + 1}`);
assert.equal(agentConfirmedScaleNote(many.slice(0, 8)),
  "The scales on S-1, S-2, S-3, S-4, S-5, S-6, S-7, S-8 were confirmed by an agent, not a person. Check them against a known dimension before the numbers go out."); n++;
assert.equal(agentConfirmedScaleNote(many),
  "The scales on S-1, S-2, S-3, S-4, S-5, S-6, S-7, S-8 and 3 more were confirmed by an agent, not a person. Check them against a known dimension before the numbers go out."); n++;

// automatic sends say it once per set of sheets: the same set again is silent, a changed set is said, a cleared set resets
const ref = { current: "" };
assert.deepEqual(tellSheetSetOnce(ref, ["set.pdf#4", "set.pdf#3"]), ["set.pdf#4", "set.pdf#3"]); n++;
assert.deepEqual(tellSheetSetOnce(ref, ["set.pdf#3", "set.pdf#4"]), [], "the same set in another order is the same set"); n++;
assert.deepEqual(tellSheetSetOnce(ref, ["set.pdf#3", "set.pdf#4", "set.pdf#5"]), ["set.pdf#3", "set.pdf#4", "set.pdf#5"], "a new sheet changes the set"); n++;
assert.deepEqual(tellSheetSetOnce(ref, []), []); n++;
assert.deepEqual(tellSheetSetOnce(ref, ["set.pdf#3"]), ["set.pdf#3"], "after the set cleared, it is news again"); n++;

// the review walker says each sheet once per session
const told = new Set();
assert.deepEqual(tellEachSheetOnce(told, ["set.pdf#3", "set.pdf#4"]), ["set.pdf#3", "set.pdf#4"]); n++;
assert.deepEqual(tellEachSheetOnce(told, ["set.pdf#4"]), []); n++;
assert.deepEqual(tellEachSheetOnce(told, ["set.pdf#4", "set.pdf#5"]), ["set.pdf#5"]); n++;

// what the toast does with a send message, through the canvas's own spec: the wording check reads English only, so the
// note carries a warn tone; and it never turns a standing ⚠ warning into a fading one
import { canvasToastSpec } from "../frontend/src/lib/canvasFeedback.js";
const es = "Se envió: 2 condiciones · La escala de A-103 la confirmó un agente, no una persona. Compárela con una cota conocida antes de enviar las cantidades.";
const esSpec = canvasToastSpec(es, agentNoteToastOpts(es, ""));
assert.equal(esSpec.tone, "warn", "a non-English message with the agent note stays a warning"); n++;
assert.equal(esSpec.sticky, false, "and fades: it is not a standing warning"); n++;
const both = "Committed 2 condition(s) · ⚠ 1 sheet's scale is agent-set and unconfirmed — check a dimension and confirm before the numbers go out · The scale on A-103 was confirmed by an agent, not a person.";
const bothSpec = canvasToastSpec(both, agentNoteToastOpts(both, " · ⚠ 1 sheet's scale is agent-set and unconfirmed"));
assert.equal(bothSpec.tone, "warn"); n++;
assert.equal(bothSpec.sticky, true, "the unconfirmed-scale warning stays sticky when an agent-confirmed sheet rides in the same send"); n++;
const plain = "Committed 2 condition(s) → estimate";
assert.deepEqual(canvasToastSpec(plain, agentNoteToastOpts("", "")), canvasToastSpec(plain), "no note: the message keeps its own tone"); n++;

console.log(`test_agent_confirmed_scale_note: ${n} assertions passed`);
