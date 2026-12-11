// Build the MCP Bundle (.mcpb) — the one-click Claude Desktop install artifact.
// Stages the published-package surface (dist/ + package.json + README) with its
// production dependencies and an MCPB manifest, then packs it with the official
// CLI. The server has no native dependencies, so the bundle is platform-neutral.
//
// Run via: npm run mcpb   (stages dist/ first with scripts/build-package.mjs; output in dist-mcpb/)
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

import { manifestFor } from './mcpb-manifest.mjs'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const packageDir = resolve(scriptDir, '..')
const outDir = resolve(packageDir, 'dist-mcpb')
const staging = resolve(outDir, 'staging')

const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`\n${cmd} ${args.join(' ')} failed (exit ${r.status})`)
    process.exit(r.status ?? 1)
  }
}

const pkg = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8'))
if (!existsSync(resolve(packageDir, 'dist', 'index.js'))) {
  console.error('dist/index.js missing — run `npm run build` first (or use `npm run mcpb`).')
  process.exit(1)
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(staging, { recursive: true })

// The published-package surface, verbatim (dist/ is what npm publishes).
cpSync(resolve(packageDir, 'dist'), staging, { recursive: true })

// The MCPB manifest — version tracks package.json, always (scripts/mcpb-manifest.mjs, held to its wiring by tests).
writeFileSync(resolve(staging, 'manifest.json'), JSON.stringify(manifestFor(pkg), null, 2) + '\n')

// Production dependencies only, no native optionals, no lifecycle scripts.
run('npm', ['install', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], staging)

run('npx', ['-y', '@anthropic-ai/mcpb', 'validate', resolve(staging, 'manifest.json')], packageDir)
run('npx', ['-y', '@anthropic-ai/mcpb', 'pack', staging, resolve(outDir, `${pkg.name}.mcpb`)], packageDir)

console.log(`\nbuilt ${resolve(outDir, `${pkg.name}.mcpb`)}`)
