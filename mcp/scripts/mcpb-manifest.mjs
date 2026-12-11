// The MCPB manifest of the release bundle (build-mcpb.mjs packs it; backend/claude_desktop.py mirrors it for the
// one-click bundle). A module so tests can hold it to its wiring: the file-access root reaches the server as an
// environment variable filled from the bundle's user-config field, and an unsubstituted placeholder must read as
// unset (app/confinement.js treats a value still containing "${" that way).
export function manifestFor(pkg) {
  return {
    manifest_version: '0.2',
    name: pkg.name,
    display_name: 'OpenTakeoff',
    version: pkg.version,
    description: pkg.description,
    long_description: 'Connect Claude Desktop to the OpenTakeoff app on this computer: every tool the in-app Assistant has, with the same guards (pencil proposals, scale gate, approvals you decide in the app), sheets as resources, exports saved into your job folder, and Kentucky AI vision models and the Plan Indexer. Runs on your own Claude plan; OpenTakeoff charges nothing for it.',
    author: { name: 'Kentucky AI', url: 'https://github.com/Kentucky-ai' },
    repository: { type: 'git', url: 'https://github.com/Kentucky-ai/opentakeoff' },
    homepage: 'https://opentakeoff.kentucky-ai.com',
    documentation: 'https://github.com/Kentucky-ai/opentakeoff/blob/main/mcp/README.md',
    license: pkg.license,
    keywords: ['construction', 'takeoff', 'estimating', 'blueprints', 'measurement'],
    server: {
      type: 'node',
      entry_point: 'index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/index.js'],
        env: { OPENTAKEOFF_MCP_ROOT: '${user_config.OPENTAKEOFF_MCP_ROOT}' },
      },
    },
    compatibility: { runtimes: { node: '>=20' } },
    // the person's file-access opt-in (app/confinement.js): the bundle asks for it by this env var's name
    user_config: {
      OPENTAKEOFF_MCP_ROOT: {
        type: 'directory',
        title: 'File access root',
        description: 'The only folder this server reads and writes plan, takeoff and export files in. Leave it empty to let it reach the job folder wherever it is: hidden (dot-prefixed) folders and startup folders under your home folder are refused either way.',
        required: false,
        default: '',
      },
    },
  };
}
