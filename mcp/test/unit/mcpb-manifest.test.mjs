// The release bundle's manifest must actually wire the file-access root: the user-config field only reaches the
// server because mcp_config.env carries the ${user_config…} substitution, and an empty or unsubstituted value has
// to read as "no root" (app/confinement.js configuredRoot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { manifestFor } from "../../scripts/mcpb-manifest.mjs";
import { configuredRoot, ROOT_ENV } from "../../app/confinement.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

test("the bundle's manifest wires the user-config root into the server's environment", () => {
  const m = manifestFor(pkg);
  assert.equal(m.server.mcp_config.env[ROOT_ENV], "${user_config." + ROOT_ENV + "}");
  const field = m.user_config?.[ROOT_ENV];
  assert.equal(field?.type, "directory");
  assert.equal(field?.required, false);
  assert.equal(field?.default, "");
});

test("what the bundle can deliver reads as a root only when a real path arrives", () => {
  const substituted = manifestFor(pkg).server.mcp_config.env[ROOT_ENV];
  assert.equal(configuredRoot({ [ROOT_ENV]: substituted }), null);           // a host that never substituted it
  assert.equal(configuredRoot({ [ROOT_ENV]: "" }), null);                    // the person left the field empty
  assert.equal(configuredRoot({ [ROOT_ENV]: "/tmp" }), "/tmp");              // a chosen folder
});
