// Don't silently destroy a file this server didn't write (ported from the open-source server's src/safewrite.ts).
//
// The save path stays open where the work is: writing the bid sheet into the estimator's job folder IS the job.
// Two lines are drawn instead. Authorship: re-saving over our OWN earlier export overwrites silently (fix a
// condition, export again, same path); anything else is refused until the caller says overwrite: true. Location
// (app/confinement.js, the same rule the readers pass): a path can arrive in text inside a received file, so
// hidden (dot-prefixed) paths and startup folders under the home folder are refused outright, whatever
// overwrite says — unless the person set OPENTAKEOFF_MCP_ROOT, which confines every read and write to that folder.
//
// Authorship: a ledger of the SHA-256 of every file this server wrote (~/.opentakeoff/mcp-writes.json) — it
// recognises every Premium export (xlsx, docx, pdf, dxf, csv, json) without a stamp in each format — plus the
// open-source server's own stamps (a PDF whose Producer says OpenTakeoff, a DXF with the OpenTakeoff header
// comment, a JSON export whose schema is opentakeoff.*), so a file from either server is known as ours.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homeDir } from "./discovery.js";
import { assertAllowed, writeExtensionViolation } from "./confinement.js";

export const PDF_PRODUCER = "OpenTakeoff";
const LEDGER = "mcp-writes.json";
const LEDGER_MAX = 2000;

export class UnsafeWrite extends Error {}

export const OVERWRITE_DESC = "Replace the file at save_to even when it is not an OpenTakeoff export. Off by default: " +
  "re-saving over an earlier export of your own already overwrites without this, so you only need it to deliberately " +
  "replace an unrelated file. It never lifts the file-access rule: hidden and startup folders under the home folder " +
  "stay refused, and the file must still be a plan or export type (.pdf .xlsx .docx .html .csv .dxf .json .zip) " +
  "matching what is being saved.";

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

async function head(p, n) {
  const fh = await open(p, "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

async function ledger(env) {
  try {
    const rows = JSON.parse(await readFile(join(homeDir(env), LEDGER), "utf8"));
    return rows && typeof rows === "object" ? rows : {};
  } catch {
    return {};
  }
}

async function remember(path, digest, env) {
  const rows = await ledger(env);
  rows[path] = { sha256: digest, at: new Date().toISOString() };
  const keys = Object.keys(rows);
  for (const k of keys.slice(0, Math.max(0, keys.length - LEDGER_MAX))) delete rows[k];
  const p = join(homeDir(env), LEDGER);
  await mkdir(dirname(p), { recursive: true, mode: 0o700 });
  await writeFile(p, JSON.stringify(rows, null, 1) + "\n", { mode: 0o600 });
}

export async function isOwnExport(p, env = process.env, typedPath) {
  try {
    const real = await realpath(p);   // the key safeWrite remembers: the resolved path
    const bytes = await readFile(real);
    const rows = await ledger(env);
    const known = rows[real] ?? rows[typedPath ?? resolve(p)];   // then the path as typed: pre-upgrade ledgers keyed it
    if (known && known.sha256 === sha(bytes)) return true;
    const start = bytes.subarray(0, 4096).toString("latin1");
    if (/^999\r?\nOpenTakeoff DXF export/.test(start)) return true;
    if (/^\s*\{\s*"schema"\s*:\s*"opentakeoff\./.test(start)) return true;
    if (start.startsWith("%PDF-")) {
      const { PDFDocument } = await import("pdf-lib");
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      return (doc.getProducer() ?? "").includes(PDF_PRODUCER);
    }
    return false;
  } catch {
    return false;
  }
}

export async function assertWritable(outPath, overwrite, env, typedPath) {
  if (overwrite === true) return;
  let st;
  try { st = await stat(outPath); } catch { return; }
  if (st.isDirectory()) throw new UnsafeWrite(`${outPath} is a directory — pass the full file path to write, not the folder.`);
  if (await isOwnExport(outPath, env, typedPath)) return;
  throw new UnsafeWrite(`${outPath} already exists and is not an OpenTakeoff export, so writing there would destroy it. ` +
    "Save somewhere else, or pass overwrite: true if replacing that exact file is what you mean to do.");
}

/** Write `bytes` to `outPath` under the authorship rule, atomically; returns the absolute path and its hash. */
export async function safeWrite(outPath, bytes, { overwrite = false, env = process.env } = {}) {
  const typed = resolve(String(outPath));
  const abs = await assertAllowed(outPath, env);    // where, first: overwrite: true never lifts the location rule
  await assertWritable(abs, overwrite, env, typed); // then the authorship rule (a directory says so before anything else)
  const badExt = writeExtensionViolation(abs);      // then what: an export is a plan or export file, not a script
  if (badExt) throw new UnsafeWrite(badExt);
  await mkdir(dirname(abs), { recursive: true });
  const tmp = `${abs}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, abs);
  const digest = sha(bytes);
  await remember(abs, digest, env);
  return { path: abs, bytes: bytes.length, sha256: digest };
}
