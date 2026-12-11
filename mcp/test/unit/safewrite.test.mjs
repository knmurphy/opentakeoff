// Don't silently destroy a file this server didn't write — and the write ledger keeps working across the
// realpath change: exports recorded before it, keyed by the folder path the caller typed, still re-export.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { safeWrite, isOwnExport, UnsafeWrite } from "../../app/safewrite.js";
import { tempHome } from "./helpers.mjs";

const setup = () => {
  const home = tempHome();
  const state = tempHome();   // the server's own folder: no tool path may point into it
  const dir = join(home, "job");
  mkdirSync(dir, { recursive: true });
  return { env: { HOME: home, OPENTAKEOFF_HOME: state }, dir };
};

test("a new path is written and remembered as ours", async () => {
  const { env, dir } = setup();
  const p = join(dir, "bid.xlsx");
  const r = await safeWrite(p, Buffer.from("first"), { env });
  assert.equal(r.bytes, 5);
  assert.equal(readFileSync(p, "utf8"), "first");
  assert.equal(await isOwnExport(p, env), true);
});

test("re-saving over our own export overwrites silently", async () => {
  const { env, dir } = setup();
  const p = join(dir, "bid.xlsx");
  await safeWrite(p, Buffer.from("first"), { env });
  await safeWrite(p, Buffer.from("second"), { env });
  assert.equal(readFileSync(p, "utf8"), "second");
});

test("a file this server did not write is refused, and untouched", async () => {
  const { env, dir } = setup();
  const p = join(dir, "estimate.xlsx");
  writeFileSync(p, "the estimator's own workbook");
  await assert.rejects(safeWrite(p, Buffer.from("export"), { env }), (e) => e instanceof UnsafeWrite && /overwrite: true/.test(e.message));
  assert.equal(readFileSync(p, "utf8"), "the estimator's own workbook");
});

test("our own export edited by a person afterwards is no longer ours", async () => {
  const { env, dir } = setup();
  const p = join(dir, "bid.csv");
  await safeWrite(p, Buffer.from("a,b\n"), { env });
  writeFileSync(p, "a,b\nperson's edit\n");
  await assert.rejects(safeWrite(p, Buffer.from("again"), { env }), UnsafeWrite);
});

test("overwrite: true replaces deliberately; a directory is never a file", async () => {
  const { env, dir } = setup();
  const p = join(dir, "other.pdf");
  writeFileSync(p, "unrelated");
  await safeWrite(p, Buffer.from("replaced"), { env, overwrite: true });
  assert.equal(readFileSync(p, "utf8"), "replaced");
  await assert.rejects(safeWrite(dir, Buffer.from("x"), { env }), /is a directory/);
});

test("a pre-upgrade ledger keyed by the typed path (a symlinked folder) still re-exports without overwrite", async () => {
  const base = mkdtempSync(join(tmpdir(), "otp-sw-"));
  const real = join(base, "real-jobs");
  const link = join(base, "jobs-link");
  mkdirSync(real);
  symlinkSync(real, link);
  const p = join(link, "bid.xlsx");
  writeFileSync(p, "the estimator asked for this again");
  const state = tempHome();
  // what the server before the realpath change recorded: resolve() of what the caller typed
  const sha = (await import("node:crypto")).createHash("sha256").update("the estimator asked for this again").digest("hex");
  writeFileSync(join(state, "mcp-writes.json"), JSON.stringify({ [p]: { sha256: sha, at: "2026-12-01T00:00:00Z" } }));
  const r = await safeWrite(p, Buffer.from("the estimator asked for this again"), { env: { HOME: base, OPENTAKEOFF_HOME: state } });
  assert.equal(r.bytes, 34);
  assert.equal(await isOwnExport(p, { HOME: base, OPENTAKEOFF_HOME: state }), true);
});

test("the open-source server's stamps are recognised as ours", async () => {
  const { env, dir } = setup();
  const dxf = join(dir, "a.dxf");
  writeFileSync(dxf, "999\nOpenTakeoff DXF export — fictional\n0\nEOF\n");
  assert.equal(await isOwnExport(dxf, env), true);
  const js = join(dir, "a.json");
  writeFileSync(js, '{"schema":"opentakeoff.takeoff_canvas.v1"}');
  assert.equal(await isOwnExport(js, env), true);
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.setProducer("OpenTakeoff");
  const pdf = join(dir, "marked.pdf");
  writeFileSync(pdf, await doc.save());
  assert.equal(await isOwnExport(pdf, env), true);
  const other = await PDFDocument.create();
  other.addPage();
  other.setProducer("Somebody else");
  writeFileSync(pdf, await other.save());
  assert.equal(await isOwnExport(pdf, env), false);
});
