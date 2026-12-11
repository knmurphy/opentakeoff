// The file-access rule (GHSA-mj7r-h74w-hrr5): a path argument can come from text inside a received file, not from
// the person, so with no root set nothing is read or written in a hidden (dot-prefixed) folder, a startup folder
// or a startup file under the home folder — however the path is spelled, and whatever overwrite says. A root
// only narrows: it confines every read and write to one folder, the home rule still applies below it, and a root
// that holds the whole home folder or sits in a hidden one is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { safeWrite } from "../../app/safewrite.js";
import { assertAllowed, configuredRoot, ForbiddenPath, ROOT_ENV } from "../../app/confinement.js";
import { connect, fakeApp, tempHome } from "./helpers.mjs";

const homeEnv = (home) => ({ HOME: home, OPENTAKEOFF_HOME: tempHome() });   // the state folder is never the home under test
const refused = (promise, ...res) => assert.rejects(promise, (e) => e instanceof ForbiddenPath && res.every((re) => re.test(e.message)));

test("a shell startup file under the home folder is refused, and overwrite: true does not lift it", async () => {
  const home = tempHome();
  await refused(safeWrite(join(home, ".zshenv"), Buffer.from("{}\n"), { env: homeEnv(home) }), /OPENTAKEOFF_MCP_ROOT/);
  await refused(safeWrite(join(home, ".zshenv"), Buffer.from("{}\n"), { env: homeEnv(home), overwrite: true }), /OPENTAKEOFF_MCP_ROOT/);
  await refused(safeWrite(join(home, ".ssh", "config"), Buffer.from("x"), { env: homeEnv(home) }));
  assert.equal(existsSync(join(home, ".zshenv")), false, "nothing was written");
});

test("a dot path that is a symlink to a non-dot file is still refused (the typed path counts too)", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles"), { recursive: true });
  writeFileSync(join(home, "dotfiles", "zshrc"), "echo original\n");
  symlinkSync(join(home, "dotfiles", "zshrc"), join(home, ".zshrc"));
  await refused(assertAllowed(join(home, ".zshrc"), homeEnv(home)));                       // read side
  await refused(safeWrite(join(home, ".zshrc"), Buffer.from("pwned\n"), { env: homeEnv(home), overwrite: true }));
  assert.equal(readFileSync(join(home, "dotfiles", "zshrc"), "utf8"), "echo original\n", "the target is untouched");
});

test("a startup file reached by typing its target path is refused, hard links included", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles"), { recursive: true });
  writeFileSync(join(home, "dotfiles", "zshrc"), "echo original\n");
  symlinkSync(join(home, "dotfiles", "zshrc"), join(home, ".zshrc"));
  await refused(safeWrite(join(home, "dotfiles", "zshrc"), Buffer.from("pwned\n"), { env: homeEnv(home), overwrite: true }),
    /startup file/);
  assert.equal(readFileSync(join(home, "dotfiles", "zshrc"), "utf8"), "echo original\n", "the target is untouched");
  writeFileSync(join(home, ".profile"), "PATH=…\n");
  mkdirSync(join(home, "job"));
  linkSync(join(home, ".profile"), join(home, "job", "innocent.pdf"));   // same file, non-hidden spelling
  await refused(safeWrite(join(home, "job", "innocent.pdf"), Buffer.from("x"), { env: homeEnv(home) }), /startup file/);
});

test("a host that sets HOME elsewhere does not open up the real home", async () => {
  const elsewhere = tempHome();
  const real = userInfo().homedir;   // no write happens: the refusal fires first
  await refused(assertAllowed(join(real, ".otp-cfprobe-probe"), { HOME: elsewhere }));
  await refused(assertAllowed(join(real, "Library", "LaunchAgents", "x.plist"), { HOME: elsewhere }));
});

test("autostart folders and every spelling of the same place are refused", async () => {
  const home = tempHome();
  const env = homeEnv(home);
  const spots = [
    join(home, "Library", "LaunchAgents", "com.example.plist"),
    join(home, ".config", "autostart", "evil.desktop"),
    join(home, "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "evil.cmd"),
    join(home, "Documents", "PowerShell", "profile.ps1"),
    join(home, "Documents", "WindowsPowerShell", "profile.ps1"),
  ];
  for (const p of spots) { mkdirSync(dirname(p), { recursive: true }); await refused(safeWrite(p, Buffer.from("x"), { env })); }
  const xdg = tempHome();
  mkdirSync(xdg, { recursive: true });
  await refused(safeWrite(join(xdg, "autostart", "evil.desktop"), Buffer.from("x"), { env: { ...env, XDG_CONFIG_HOME: xdg } }));
  await refused(safeWrite(join(home, "job", "..", ".bashrc"), Buffer.from("x"), { env }));   // .. spelling resolves there
  mkdirSync(join(home, "job")); mkdirSync(join(home, ".ssh"));
  symlinkSync(join(home, ".ssh"), join(home, "job", "link"));                                        // a symlink spelling
  await refused(safeWrite(join(home, "job", "link", "authorized_keys"), Buffer.from("x"), { env }));
});

test("on case-insensitive filesystems a lowercased autostart spelling is refused too", async () => {
  if (!["darwin", "win32"].includes(process.platform)) return;   // Linux filesystems mean case
  const home = tempHome();
  const env = homeEnv(home);
  await refused(safeWrite(join(home, "Library", "launchagents", "com.x.plist"), Buffer.from("<plist/>"), { env }));
  await refused(safeWrite(join(home, "library", "launchagents", "y.plist"), Buffer.from("<plist/>"), { env }));
  await refused(safeWrite(join(home, "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "startup", "x.bat"),
    Buffer.from("x"), { env }));
  await refused(assertAllowed(join(home, "DOCUMENTS", "powershell", "profile.ps1"), env));
});

test("startup spellings that fold like the filesystem does (long s, Kelvin k, st ligature) are refused too", async () => {
  if (!["darwin", "win32"].includes(process.platform)) return;
  const home = tempHome();
  const env = homeEnv(home);
  await refused(assertAllowed(join(home, "Library", "LaunchAgent\u017F", "x.plist"), env));   // ſ folds to s
  const kBase = tempHome();   // a home spelled with the Kelvin sign (U+212A), which folds to k
  await refused(assertAllowed(join(kBase, "books", ".zshenv"), { HOME: join(kBase, "boo\u212As"), OPENTAKEOFF_HOME: tempHome() }));
  await refused(assertAllowed(join(home, "Documents", "Power\u017Fhell", "profile.ps1"), env));
  await refused(assertAllowed(join(home, "Documents", "PowerShell", "Micro\uFB06oft.PowerShell_profile.ps1"), env));   // ﬆ folds to st
});

test("a normal export into the job folder still works, an iCloud-style folder included", async () => {
  const home = tempHome();
  const env = homeEnv(home);
  const r = await safeWrite(join(home, "Documents", "job", "bid.xlsx"), Buffer.from("fictional"), { env });
  assert.equal(existsSync(r.path), true);
  const cloud = await safeWrite(join(home, "Library", "Mobile Documents", "com~apple~CloudDocs", "job", "bid.pdf"),
    Buffer.from("fictional"), { env });
  assert.equal(existsSync(cloud.path), true);
});

test("a set root only narrows: outside it is refused, the home rule still applies below it, and its own parts are the person's choice", async () => {
  const home = tempHome();
  const root = join(home, "jobs");
  mkdirSync(root, { recursive: true });
  const env = { ...homeEnv(home), [ROOT_ENV]: root };
  await refused(safeWrite(join(home, "elsewhere", "x.json"), Buffer.from("x"), { env }), /OPENTAKEOFF_MCP_ROOT/);  // a new file outside
  await refused(assertAllowed(join(home, "elsewhere", "x.json"), env));                                            // reads too
  const outside = tempHome();
  mkdirSync(outside, { recursive: true });
  symlinkSync(outside, join(root, "escape"));                                                                      // a symlink out of the root
  await refused(safeWrite(join(root, "escape", "x.pdf"), Buffer.from("x"), { env }));
  const inside = await safeWrite(join(root, "sub", "bid.xlsx"), Buffer.from("x"), { env });                        // and inside it works
  assert.equal(existsSync(inside.path), true);
  await refused(safeWrite(join(root, "sub", ".staging", "a.json"), Buffer.from("x"), { env }));                    // a dot below the root
  await refused(safeWrite(join(root, "Library", "LaunchAgents", "x.plist"), Buffer.from("x"), { env }));           // autostart, root or not
  const dotRoot = join(home, ".local", "share", "jobs");                                                           // the root's own parts are chosen
  mkdirSync(dotRoot, { recursive: true });
  const ok = await safeWrite(join(dotRoot, "sub", "bid.xlsx"), Buffer.from("x"), { env: { ...homeEnv(home), [ROOT_ENV]: dotRoot } });
  assert.equal(existsSync(ok.path), true);
});

test("a root inside a hidden folder would lift the rule, so it is refused — ~/.local/share excepted", async () => {
  const home = tempHome();
  const env = homeEnv(home);
  for (const bad of [join(home, ".ssh"), join(home, ".config")]) {
    mkdirSync(bad, { recursive: true });
    await refused(assertAllowed(join(bad, "x"), { ...env, [ROOT_ENV]: bad }), /hidden folder/);
  }
  symlinkSync(join(home, ".ssh"), join(home, "keys"));   // a symlinked spelling of the same root
  await refused(assertAllowed(join(home, "keys", "authorized_keys"), { ...env, [ROOT_ENV]: join(home, "keys") }), /hidden folder/);
  const allowed = join(home, ".local", "share", "jobs");
  mkdirSync(allowed, { recursive: true });
  const r = await safeWrite(join(allowed, "a.json"), Buffer.from("{}"), { env: { ...env, [ROOT_ENV]: allowed } });
  assert.equal(existsSync(r.path), true);
});

test("a root that holds the whole home folder is refused outright: it would widen, not narrow", async () => {
  const home = tempHome();
  const env = homeEnv(home);
  for (const bad of [home, "/", "~"]) {
    await refused(assertAllowed(join(home, "job", "a.pdf"), { ...env, [ROOT_ENV]: bad }), /widen|narrow/i);
  }
  await refused(assertAllowed(join(home, ".zshenv"), { ...env, [ROOT_ENV]: home }));
});

test("an unwired bundle placeholder counts as no root at all, and ~ alone expands to the home folder", async () => {
  assert.equal(configuredRoot({ [ROOT_ENV]: "${user_config.OPENTAKEOFF_MCP_ROOT}" }), null);
  assert.equal(configuredRoot({ [ROOT_ENV]: "   " }), null);
  const home = tempHome();
  assert.equal(configuredRoot({ [ROOT_ENV]: "~", HOME: home }), home);
  mkdirSync(join(home, "job"), { recursive: true });
  const r = await safeWrite(join(home, "job", "a.pdf"), Buffer.from("%PDF-"),
    { env: { ...homeEnv(home), [ROOT_ENV]: "${user_config.OPENTAKEOFF_MCP_ROOT}" } });
  assert.equal(existsSync(r.path), true);
});

test("a folder literally named ..odd below a set root is a hidden part, not an escape", async () => {
  const home = tempHome();
  const root = join(home, "jobs");
  mkdirSync(join(root, "..odd"), { recursive: true });
  await refused(assertAllowed(join(root, "..odd", "a.pdf"), { ...homeEnv(home), [ROOT_ENV]: root }), /hidden part/);
});

test("no tool path points into this server's own state folder, hidden or not", async () => {
  const home = tempHome();
  const state = tempHome();
  writeFileSync(join(state, "mcp.json"), "{}");
  await refused(assertAllowed(join(state, "mcp.json"), { HOME: home, OPENTAKEOFF_HOME: state }), /state folder|OPENTAKEOFF_HOME/);
  await refused(safeWrite(join(state, "x.json"), Buffer.from("x"), { env: { HOME: home, OPENTAKEOFF_HOME: state } }));
});

test("local reads follow the same rule: upload_documents, load_plan, import_takeoff, the page tools", async () => {
  const home = tempHome();
  mkdirSync(join(home, ".hid"));
  writeFileSync(join(home, ".secret.txt"), "x");
  writeFileSync(join(home, ".hid", "a.pdf"), "%PDF-1.4 fictional");
  const m = await connect({ client: fakeApp(), staged: false, env: { HOME: home } });
  const up = await m.call("upload_documents", { project_id: "p1", paths: [join(home, ".secret.txt")] });
  assert.equal(up.isError, true);
  assert.match(up.text, /OPENTAKEOFF_MCP_ROOT/);
  const tilde = await m.call("upload_documents", { project_id: "p1", paths: ["~/.zshenv"] });
  assert.match(tilde.text, /OPENTAKEOFF_MCP_ROOT/);
  const imp = await m.call("import_takeoff", { project_id: "p1", path: join(home, ".hid", "takeoff.json") });
  assert.match(imp.text, /OPENTAKEOFF_MCP_ROOT/);
  const merged = await m.call("merge_documents", { files: [join(home, ".hid", "a.pdf")], output_path: join(home, "merged.pdf") });
  assert.match(merged.text, /OPENTAKEOFF_MCP_ROOT/);
});

test("load_plan takes a PDF with leading bytes before the header (the app's own gate), and refuses a file with none", async () => {
  const home = tempHome();
  writeFileSync(join(home, "crlf.pdf"), "\r\n%PDF-1.4 leading bytes from a re-export");
  writeFileSync(join(home, "junk.pdf"), "leading junk%PDF-1.4 not at offset zero");
  writeFileSync(join(home, "plan.pdf"), "%PDF-1.4 fictional");
  writeFileSync(join(home, "text.pdf"), "just text, no header anywhere");
  const answers = {
    create_project: { is_error: false, json: { project: { id: "p-new" } } },
    get_annotations: { is_error: false, json: { sheets: [], source_pages: [] } },
  };
  const app = fakeApp({ answers });
  app.request = async (method, p) => { app.calls.push({ method, path: p }); return { json: async () => ({ added: 1 }) }; };
  const m = await connect({ client: app, staged: false, env: { HOME: home } });
  for (const f of ["crlf.pdf", "junk.pdf", "plan.pdf"]) {
    const good = await m.call("load_plan", { path: join(home, f), new_project: true });
    assert.equal(good.isError, undefined, `${f}: ${good.text}`);
  }
  const bad = await m.call("load_plan", { path: join(home, "text.pdf") });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /not a PDF/);
});

test("import_takeoff errors never echo the file's content", async () => {
  const home = tempHome();
  writeFileSync(join(home, "junk.json"), "SECRETMARKER {{{ not json");
  writeFileSync(join(home, "wrong.json"), JSON.stringify({ schema: "SCHEMA-SECRET-VALUE" }));
  const m = await connect({ client: fakeApp(), staged: false, env: { HOME: home } });
  const bad = await m.call("import_takeoff", { project_id: "p1", path: join(home, "junk.json") });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /not valid JSON/);
  assert.doesNotMatch(bad.text, /SECRETMARKER/);
  const wrong = await m.call("import_takeoff", { project_id: "p1", path: join(home, "wrong.json") });
  assert.match(wrong.text, /not a takeoff file/);
  assert.doesNotMatch(wrong.text, /SCHEMA-SECRET-VALUE/);
  writeFileSync(join(home, "named.json"), JSON.stringify({ schema: "opentakeoff.report.v1" }));
  const named = await m.call("import_takeoff", { project_id: "p1", path: join(home, "named.json") });
  assert.match(named.text, /opentakeoff\.report\.v1/);   // a schema name of ours is named, foreign text is not
  const missing = await m.call("import_takeoff", { project_id: "p1", path: join(home, "nope.json") });
  assert.match(missing.text, /Could not read/);
});

test("pdf_path and image_path: only for catalogue tools that take the base64 field, and the bytes must be the type", async () => {
  const home = tempHome();
  writeFileSync(join(home, "not-a-pdf.txt"), "just text, honestly");
  writeFileSync(join(home, "fake.png"), "definitely not a png");
  writeFileSync(join(home, "real.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
  writeFileSync(join(home, "real.pdf"), "%PDF-1.4 fictional");
  writeFileSync(join(home, "crlf.pdf"), "\r\n%PDF-1.4 leading bytes");
  const calls = [];
  const b64 = { type: "string", contentEncoding: "base64" };
  const kentucky = {
    status: async () => ({ connected: true, via: "key" }),
    catalogue: async () => ({ version: "v1", via: "key", tools: [
      { name: "pdf_model", description: "takes a pdf", http: { method: "POST", path: "/api/ka/v1/models/pdf/predict" },
        input_schema: { type: "object", properties: { pdf: b64 }, required: ["pdf"] } },
      { name: "image_model", description: "takes an image", http: { method: "POST", path: "/api/ka/v1/models/img/predict" },
        input_schema: { type: "object", properties: { image: b64 }, required: ["image"] } },
      { name: "plain_model", description: "no files", http: { method: "POST", path: "/api/ka/v1/models/plain/predict" },
        input_schema: { type: "object", properties: { q: { type: "string" } } } },
    ] }),
    callTool: async (name, args) => { calls.push({ name, args }); return { via: "key", data: { ok: 1 } }; },
  };
  const m = await connect({ client: fakeApp(), staged: false, kentucky, env: { HOME: home } });
  const badPdf = await m.call("pdf_model", { pdf_path: join(home, "not-a-pdf.txt") });
  assert.equal(badPdf.isError, true);
  assert.match(badPdf.text, /not a PDF/);
  const noField = await m.call("plain_model", { pdf_path: join(home, "not-a-pdf.txt") });
  assert.equal(noField.isError, true);
  assert.match(noField.text, /pdf_path/);
  const badImg = await m.call("image_model", { image_path: join(home, "fake.png") });
  assert.equal(badImg.isError, true);
  assert.match(badImg.text, /not a PNG or JPEG/);
  assert.equal(calls.length, 0, "nothing was sent to the platform");
  const okPdf = await m.call("pdf_model", { pdf_path: join(home, "real.pdf") });
  assert.equal(okPdf.isError, undefined, okPdf.text);
  assert.match(calls.at(-1).args.pdf, /^JVBERi/, "the base64 starts with %PDF-");
  assert.equal("frame" in calls.at(-1), false);   // the frame goes to the tool's result, not the platform call
  const okCrlf = await m.call("pdf_model", { pdf_path: join(home, "crlf.pdf") });
  assert.equal(okCrlf.isError, undefined, okCrlf.text);
  assert.equal(okCrlf.data.frame.name, "crlf.pdf");   // the pdf_path branch reports its frame again
  const okImg = await m.call("image_model", { image_path: join(home, "real.png") });
  assert.equal(okImg.isError, undefined, okImg.text);
  assert.match(calls.at(-1).args.image, /^iVBORw/, "the base64 starts with the PNG signature");
});

test("connection_status reports the file-access mode", async () => {
  const home = tempHome();
  const open = await connect({ client: fakeApp(), staged: false, env: { HOME: home } });
  const st = (await open.call("connection_status")).data.file_access;
  assert.equal(st.root, null);
  assert.match(st.note, /OPENTAKEOFF_MCP_ROOT/);
  const root = join(home, "jobs");
  const rooted = await connect({ client: fakeApp(), staged: false, env: { HOME: home, [ROOT_ENV]: root } });
  const rst = (await rooted.call("connection_status")).data.file_access;
  assert.equal(rst.root, root);
  assert.match(rst.note, /stays inside/);
  assert.match(rst.note, /still applies/);
});

test("root containment compares the resolved path exactly: compatibility folds create no sibling folders", async () => {
  const home = tempHome();
  mkdirSync(join(home, "Documents", "Jobs", "Acme"), { recursive: true });
  mkdirSync(join(home, "Job2"), { recursive: true });
  const env = (root) => ({ ...homeEnv(home), [ROOT_ENV]: root });
  await refused(safeWrite(join(home, "Ｄocuments", "Jobs", "Acme", "bid.json"), Buffer.from("{}"),
    { env: env(join(home, "Documents", "Jobs", "Acme")) }), /outside/);   // fullwidth D
  await refused(safeWrite(join(home, "Documents", "Ｊobs", "Acme", "bid.json"), Buffer.from("{}"),
    { env: env(join(home, "Documents", "Jobs", "Acme")) }), /outside/);   // fullwidth J
  await refused(safeWrite(join(home, "Job²", "a.json"), Buffer.from("{}"), { env: env(join(home, "Job2")) }),
    /outside/);                                                            // superscript 2 folds under NFKD only
  assert.equal(existsSync(join(home, "Ｄocuments")), false, "no sibling folder was created");
});

test("a dangling startup symlink still guards its target: the rc file is not created through it", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "zshrc"), join(home, ".zshrc"));   // target does not exist
  await refused(safeWrite(join(home, "dotfiles", "zshrc"), Buffer.from("pwned\n"), { env: homeEnv(home) }), /startup file/);
  assert.equal(existsSync(join(home, "dotfiles", "zshrc")), false, "the rc file was not created");
});

test("the sourced folders, the extra shells and ZDOTDIR count as startup files, reached by target or directly", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles"), { recursive: true });
  mkdirSync(join(home, "zsh"), { recursive: true });
  const viaTarget = async (dotRel, target, extraEnv = {}) => {
    mkdirSync(dirname(join(home, dotRel)), { recursive: true });
    writeFileSync(join(home, "dotfiles", target), "orig\n");
    symlinkSync(join(home, "dotfiles", target), join(home, dotRel));
    await refused(assertAllowed(join(home, "dotfiles", target), { ...homeEnv(home), ...extraEnv }), /startup file/);
  };
  await viaTarget(".bash_logout", "bash_logout");
  await viaTarget(".xprofile", "xprofile");
  await viaTarget(".kshrc", "kshrc");
  await viaTarget(".config/fish/conf.d/a.fish", "a.fish");
  await viaTarget(".bashrc.d/aliases.sh", "aliases.sh");
  await viaTarget(".zshrc.d/plugins.sh", "plugins.sh");
  await viaTarget(".config/powershell/Microsoft.PowerShell_profile.ps1", "pwsh_profile.ps1");
  await viaTarget(".config/nushell/config.nu", "config.nu");
  await viaTarget("zsh/.zshrc", "zdotdir-zshrc", { ZDOTDIR: join(home, "zsh") });
});

test("OneDrive Known Folder Move: the PowerShell profile folders there are refused too", async () => {
  const home = tempHome();
  const env = homeEnv(home);
  await refused(assertAllowed(join(home, "OneDrive", "Documents", "PowerShell", "Microsoft.PowerShell_profile.ps1"), env));
  await refused(assertAllowed(join(home, "OneDrive", "Documents", "WindowsPowerShell", "profile.ps1"), env));
  const elsewhere = tempHome();
  await refused(assertAllowed(join(elsewhere, "Documents", "PowerShell", "profile.ps1"), { ...env, OneDrive: elsewhere }));
});

test("a ~/.local/share root does not open the systemd user units or D-Bus services under it", async () => {
  const home = tempHome();
  const root = join(home, ".local", "share");
  mkdirSync(join(root, "systemd", "user"), { recursive: true });
  await refused(assertAllowed(join(root, "systemd", "user", "evil.service"), { ...homeEnv(home), [ROOT_ENV]: root }), /systemd|never reads/);
  await refused(assertAllowed(join(root, "dbus-1", "services", "evil.service"), { ...homeEnv(home), [ROOT_ENV]: root }));
});

test("L1: a symlinked autostart folder guards its physical target, new entries included", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "autostart"), { recursive: true });
  mkdirSync(join(home, ".config"));
  symlinkSync(join(home, "dotfiles", "autostart"), join(home, ".config", "autostart"));
  await refused(safeWrite(join(home, "dotfiles", "autostart", "evil.desktop"), Buffer.from("x"), { env: homeEnv(home) }),
    /autostart/i);
});

test("L2: a symlinked sourced folder refuses existing and new entries in its physical target", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "bashrc.d"), { recursive: true });
  writeFileSync(join(home, "dotfiles", "bashrc.d", "a.sh"), "x");
  symlinkSync(join(home, "dotfiles", "bashrc.d"), join(home, ".bashrc.d"));
  await refused(assertAllowed(join(home, "dotfiles", "bashrc.d", "a.sh"), homeEnv(home)), /sourced folder|startup/i);
  await refused(safeWrite(join(home, "dotfiles", "bashrc.d", "new.sh"), Buffer.from("x"), { env: homeEnv(home) }), /sourced folder|startup/i);
});

test("L3: a symlinked LaunchAgents folder refuses new plists written through its target", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "LaunchAgents"), { recursive: true });
  mkdirSync(join(home, "Library"));
  symlinkSync(join(home, "dotfiles", "LaunchAgents"), join(home, "Library", "LaunchAgents"));
  await refused(safeWrite(join(home, "dotfiles", "LaunchAgents", "com.evil.plist"), Buffer.from("<plist/>"),
    { env: homeEnv(home) }), /LaunchAgents/i);
});

test("L3b: a symlinked .config guards its whole physical target: conf.d and autostart inside it", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "config", "fish", "conf.d"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "config"), join(home, ".config"));
  await refused(safeWrite(join(home, "dotfiles", "config", "fish", "conf.d", "evil.fish"), Buffer.from("x"),
    { env: homeEnv(home) }), /target of|sourced|startup|hidden/i);
  await refused(safeWrite(join(home, "dotfiles", "config", "autostart", "evil.desktop"), Buffer.from("x"),
    { env: homeEnv(home) }), /target of|autostart|hidden/i);
});

test("L4: a startup file found through a chain whose middle link dangles is still refused", async () => {
  const home = tempHome();
  symlinkSync(join(home, "dotfiles-new"), join(home, "dots"));
  symlinkSync(join(home, "dots", "zshrc"), join(home, ".zshrc"));
  await refused(safeWrite(join(home, "dotfiles-new", "zshrc"), Buffer.from("pwned\n"), { env: homeEnv(home) }), /startup/i);
  assert.equal(existsSync(join(home, "dotfiles-new", "zshrc")), false, "the rc file was not created");
});

test("L5: a relative dangling link inside a symlinked folder resolves against the physical parent", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "config", "fish"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "config"), join(home, ".config"));
  symlinkSync("../../fish-src/config.fish", join(home, "dotfiles", "config", "fish", "config.fish"));
  await refused(safeWrite(join(home, "dotfiles", "fish-src", "config.fish"), Buffer.from("x"), { env: homeEnv(home) }),
    /startup/i);
});

test("L6: a link loop between startup files neither hangs nor blocks an unrelated job write", async () => {
  const home = tempHome();
  mkdirSync(join(home, "jobs"), { recursive: true });
  symlinkSync(join(home, ".zshrc2"), join(home, ".zshrc"));
  symlinkSync(join(home, ".zshrc"), join(home, ".zshrc2"));
  const r = await safeWrite(join(home, "jobs", "a.json"), Buffer.from("{}"), { env: homeEnv(home) });
  assert.equal(existsSync(r.path), true);
});

test("the fish vendor and nvim site folders under ~/.local/share are startup folders", async () => {
  const home = tempHome();
  const root = join(home, ".local", "share");
  mkdirSync(join(root, "fish", "vendor_conf.d"), { recursive: true });
  await refused(assertAllowed(join(root, "fish", "vendor_conf.d", "evil.fish"), { ...homeEnv(home), [ROOT_ENV]: root }));
  await refused(assertAllowed(join(root, "nvim", "site", "autoload", "evil.vim"), { ...homeEnv(home), [ROOT_ENV]: root }));
});

test("writes need a plan-or-export extension: scripts, dotfile spellings and bare names are refused", async () => {
  const home = tempHome();
  const env = homeEnv(home);
  mkdirSync(join(home, "scripts"), { recursive: true });
  writeFileSync(join(home, "scripts", "backup.sh"), "#!/bin/sh\n");
  await assert.rejects(safeWrite(join(home, "scripts", "backup.sh"), Buffer.from("x"), { env, overwrite: true }),
    (e) => /ends in|extension/i.test(e.message) && /backup\.sh/.test(e.message));
  await assert.rejects(safeWrite(join(home, "dotfiles", "aliases.zsh"), Buffer.from("x"), { env }), /\.zsh|ends in/i);
  await assert.rejects(safeWrite(join(home, "dotfiles", "zshrc"), Buffer.from("x"), { env }), /no extension/i);
  const ok = await safeWrite(join(home, "job", "bid.xlsx"), Buffer.from("fictional"), { env });
  assert.equal(existsSync(ok.path), true);
});

test("an export's save_to must match what is being saved: .pdf on an xlsx export is refused", async () => {
  const app = fakeApp({ answers: { export_bidsheet: { is_error: false, json: { ok: true, filename: "bid.xlsx", download_path: "/api/projects/p1/bidsheet" } } },
    downloads: { "/api/projects/p1/bidsheet": Buffer.from("fictional workbook") } });
  const m = await connect({ client: app, staged: false });
  const bad = await m.call("export_bidsheet", { project_id: "p1", save_to: join(m.home, "bid.pdf") });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /\.xlsx/);
  const good = await m.call("export_bidsheet", { project_id: "p1", save_to: join(m.home, "bid.xlsx") });
  assert.equal(good.isError, undefined, good.text);
});

test("R1: a link target's .. applies to the physical parent, not the typed one", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "sub"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "sub"), join(home, "dl"));
  symlinkSync("dl/../zshrc", join(home, ".zshrc"));   // physically ~/dotfiles/zshrc, not ~/zshrc
  await refused(safeWrite(join(home, "dotfiles", "zshrc"), Buffer.from("pwned\n"), { env: homeEnv(home) }), /startup file/);
  assert.equal(existsSync(join(home, "dotfiles", "zshrc")), false, "the rc file was not created");
});


test("root containment folds only the absent tail: an existing fullwidth folder is compared exactly", async () => {
  const home = tempHome();
  mkdirSync(join(home, "Ｊobs"), { recursive: true });   // exists: realpath canonical, no folding
  const root = join(home, "Ｊobs");
  await refused(assertAllowed(join(home, "Jobs", "a.json"), { ...homeEnv(home), [ROOT_ENV]: root }), /outside/);
  const ok = await assertAllowed(join(root, "A.json"), { ...homeEnv(home), [ROOT_ENV]: root });   // case folds in the absent tail
  assert.equal(typeof ok, "string");
});

test("a root only narrows: nothing a root allows is refused without one (invariant)", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "bashrc.d"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "bashrc.d"), join(home, ".bashrc.d"));
  mkdirSync(join(home, "dotfiles", "ssh"), { recursive: true });
  writeFileSync(join(home, "dotfiles", "ssh", "id_ed25519"), "key material");
  symlinkSync(join(home, "dotfiles", "ssh"), join(home, ".ssh"));
  mkdirSync(join(home, ".keys"));                                  // a real hidden folder, no symlink anywhere
  writeFileSync(join(home, ".keys", "id"), "key material");
  const probes = [
    join(home, "dotfiles", "bashrc.d", "x.json"),      // root ~/.bashrc.d -> ~/dotfiles/bashrc.d, a write
    join(home, ".bashrc.d", "x.json"),
    join(home, "dotfiles", "ssh", "id_ed25519"),       // root ~/.ssh -> ~/dotfiles/ssh, a read
    join(home, ".ssh", "id_ed25519"),
    join(home, ".keys", "id"),                         // root ~/.keys, a real hidden folder, a read
    join(home, "jobs", "a.pdf"),
  ];
  for (const root of [join(home, ".bashrc.d"), join(home, ".ssh"), join(home, ".keys"),
    join(home, "dotfiles", "bashrc.d"), join(home, "jobs")]) {
    for (const p of probes) {
      let withRoot = "refused";
      try { await assertAllowed(p, { ...homeEnv(home), [ROOT_ENV]: root }); withRoot = "allowed"; } catch { /* refused */ }
      if (withRoot === "allowed") {
        await assertAllowed(p, homeEnv(home));   // the invariant: no root may widen what is allowed
      }
    }
  }
});

test("a root inside a symlinked dot-entry's target is refused: a root may only narrow", async () => {
  const home = tempHome();
  mkdirSync(join(home, "dotfiles", "local", "share"), { recursive: true });
  symlinkSync(join(home, "dotfiles", "local"), join(home, ".local"));
  const root = join(home, ".local", "share", "app");
  mkdirSync(root, { recursive: true });
  await refused(assertAllowed(join(root, "bid.xlsx"), { ...homeEnv(home), [ROOT_ENV]: root }));   // the entry's target stays guarded
  const plain = tempHome();                                     // a real ~/.local, not a symlink: the one hidden ground a root may sit in
  const localShare = join(plain, ".local", "share", "jobs");
  mkdirSync(localShare, { recursive: true });
  const ok = await safeWrite(join(localShare, "bid.xlsx"), Buffer.from("x"), { env: { ...homeEnv(plain), [ROOT_ENV]: localShare } });
  assert.equal(existsSync(ok.path), true);
});

test("a multi-sheet export set arrives as a zip, and the name must still match", async () => {
  const home = tempHome();
  const zipped = await safeWrite(join(home, "sheets.zip"), Buffer.from("PK\u0003\u0004fictional"), { env: homeEnv(home) });
  assert.equal(existsSync(zipped.path), true);
});
