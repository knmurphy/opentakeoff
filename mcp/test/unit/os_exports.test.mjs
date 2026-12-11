// The export / import round trip through the open-source tools (Michael 2026-12-03, bug 3): export_takeoff writes the
// opentakeoff.takeoff_canvas.v1 file import_takeoff reads back (json or no format); import_takeoff refuses any other
// file with a clear error; export_report writes opentakeoff.report.v1, never the takeoff bytes; export_estimate writes
// the Estimate workbook and answers ok:true (complete:false while lines are unpriced), or an honest error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, realpathSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { connect, fakeApp, tempHome } from "./helpers.mjs";

const doc = { schema: "spline.takeoff_canvas.v1", project_id: "p1", rev: 7, sheets: [{ sheet_id: "plan.pdf", units_per_px: 0.1 }],
  conditions: [{ id: "c1", finish_tag: "LVT-1", measure_kind: "area" }],
  shapes: [{ id: "s1", sheet_id: "plan.pdf", condition_id: "c1", measure_role: "floor_area", verts_norm: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]],
    computed: { area_sf: 100 }, origin: { reviewed: true } }] };

const setup = (extra = {}) => {
  const app = fakeApp({ answers: {
    get_annotations: (a) => ({ is_error: false, json: a.compact_shapes ? { shapes: doc.shapes } : a.summary ? { ...doc, shapes: undefined, project_name: "Fictional" } : doc }),
    export_takeoff: (a) => ({ is_error: false, json: a.view === "estimate"
      ? { ok: false, filename: "Fictional Estimate.xlsx", bytes: 9, download_path: "/api/projects/p1/exports/takeoff.xlsx?prices=bid&view=estimate",
        unpriced: true, reason: "no estimate line has a price yet: the totals are $0" }
      : { ok: true, filename: "Fictional Takeoff data (quantities).json", bytes: 9, download_path: "/x.json" } }),
    estimate_summary: { is_error: false, json: { needs_attention_count: 2, totals: { bid_total: 0 } } },
    ...extra,
  } });
  return app;
};

test("export_takeoff json writes the opentakeoff canvas file and import_takeoff reads it back", async () => {
  const app = setup();
  const m = await connect({ client: app, staged: false });
  const home = tempHome(), out = join(home, "takeoff.json");
  const r = await m.call("export_takeoff", { project_id: "p1", format: "json", path: out });
  assert.equal(r.isError, undefined, r.text);
  const file = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(file.schema, "opentakeoff.takeoff_canvas.v1");
  assert.equal(file.project_id, undefined, "the app's server stamps stay out of the file");
  assert.equal(file.shapes.length, 1);
  assert.equal(app.calls.filter((c) => c.name === "export_takeoff").length, 0, "not the estimate-line export");
  const back = await m.call("import_takeoff", { project_id: "p1", path: out });
  assert.equal(back.isError, undefined, back.text);
  assert.equal(back.data.shapes_skipped, 1, "the shape already here is skipped (idempotent)");
  assert.equal(back.data.conditions_merged, 1);
});

test("import_takeoff refuses a file that is not a takeoff file and adds nothing", async () => {
  const app = setup();
  const m = await connect({ client: app, staged: false });
  const p = join(tempHome(), "lines.json");
  writeFileSync(p, JSON.stringify({ lines: [{ finish_tag: "LVT-1", qty: 10 }], prices: "none" }));
  const r = await m.call("import_takeoff", { project_id: "p1", path: p });
  assert.equal(r.isError, true);
  assert.match(r.text, /not a takeoff file: expected schema "opentakeoff\.takeoff_canvas\.v1"/);
  assert.equal(app.calls.filter((c) => c.name === "propose_takeoff" || c.name === "add_condition").length, 0);
});

test("export_report writes opentakeoff.report.v1, not the takeoff export", async () => {
  const app = setup();
  const m = await connect({ client: app, staged: false });
  const home = tempHome();
  const out = join(home, "report.json");
  const r = await m.call("export_report", { project_id: "p1", path: out });
  assert.equal(r.isError, undefined, r.text);
  const file = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(file.schema, "opentakeoff.report.v1");
  assert.equal(file.conditions[0].finish_tag, "LVT-1");
  assert.equal(file.totals.total_sf, 100);
  assert.equal(file.sheets[0].scale_source, "unrecorded");
  assert.equal(app.calls.filter((c) => c.name === "export_takeoff").length, 0);
});

test("export_estimate writes the Estimate workbook and answers ok with what is unpriced", async () => {
  const app = setup();
  const m = await connect({ client: app, staged: false });
  const out = join(tempHome(), "estimate.xlsx");
  const r = await m.call("export_estimate", { project_id: "p1", path: out });
  assert.equal(r.isError, undefined, r.text);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.complete, false);
  assert.equal(r.data.unpriced, 2);
  assert.deepEqual(r.data.tabs, ["Estimate", "Materials", "Unpriced", "About"]);
  assert.equal(r.data.saved_to, realpathSync(out));   // the save reports the resolved path (symlinks resolved)
  const call = app.calls.find((c) => c.name === "export_takeoff");
  assert.deepEqual(call.args, { format: "xlsx", prices: "bid", view: "estimate" });
});

test("export_estimate with no estimate lines writes nothing and says so (ok:false) with what to do", async () => {
  const app = setup({ export_takeoff: { is_error: false, json: { ok: false, nothing_to_export: true, download_path: "/x.xlsx",
    reason: "the estimate has no lines yet: send the takeoff to the estimate first" } } });
  const m = await connect({ client: app, staged: false });
  const r = await m.call("export_estimate", { project_id: "p1", path: join(tempHome(), "e.xlsx") });
  assert.equal(r.data.ok, false);
  assert.equal(r.data.written, false);
  assert.match(r.data.note, /No estimate file was written: the estimate has no lines yet.*send_takeoff_to_estimate/);
  assert.equal(app.calls.filter((c) => c.download).length, 0, "no file was fetched or saved");
});

test("an extension mismatch fails the OS export tools with an error, and nothing is written", async () => {
  const wrong = (name, file, answer, dl, wrongExt) => async () => {
    const home = tempHome();
    const app = fakeApp({ answers: { [answer]: { is_error: false, json: { ok: true, filename: file, download_path: dl } } },
      downloads: { [dl]: Buffer.from("fictional bytes") } });
    const m = await connect({ client: app, staged: false });
    const r = await m.call(name, { project_id: "p1", path: join(home, `out.${wrongExt}`) });
    assert.equal(r.isError, true, `${name}: ${r.text}`);
    assert.match(r.text, new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(readdirSync(home).length, 0, `${name}: nothing was written`);
  };
  await wrong("export_estimate", "Fictional Estimate.xlsx", "export_takeoff", "/est", "pdf")();
  await wrong("export_proposal", "Fictional Proposal.pdf", "export_proposal", "/prop", "docx")();
  await wrong("export_marked_pdf", "Fictional Marked Set.pdf", "export_marked_set", "/marked", "xlsx")();
  await wrong("export_dxf", "Fictional Sheets.zip", "export_dxf", "/dxf", "dxf")();
});

test("a multi-sheet dxf set (a zip) saves with its own extension", async () => {
  const home = tempHome();
  const app = fakeApp({ answers: { export_dxf: { is_error: false, json: { ok: true, filename: "Fictional Sheets.zip", download_path: "/dxf" } } },
    downloads: { "/dxf": Buffer.from("PK\u0003\u0004fictional") } });
  const m = await connect({ client: app, staged: false });
  const r = await m.call("export_dxf", { project_id: "p1", path: join(home, "sheets.zip") });
  assert.equal(r.isError, undefined, r.text);
  assert.equal(existsSync(join(home, "sheets.zip")), true);
  assert.equal(r.data.saved_to, realpathSync(join(home, "sheets.zip")));
});
