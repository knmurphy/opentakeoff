# Security policy

## Reporting

Use GitHub's **[private vulnerability reporting](https://github.com/Kentucky-ai/opentakeoff/security/advisories/new)**—Security tab → Report a vulnerability. It is enabled on this repo, it keeps the report private until there's a fix, and it gets a real answer. Don't open a public issue for something you believe is exploitable. If you can't use the GitHub form, email [research@kentucky-ai.com](mailto:research@kentucky-ai.com) with the same detail.

Expect a first response within about a week. If a report is valid we'll agree on a disclosure date with you and credit you in the advisory unless you'd rather not be named.

## What this software is, structurally

Most of the reports this project receives are about caller-supplied file paths. Whether that's a vulnerability depends entirely on where the trust boundary sits, so here it is explicitly.

**The app is `frontend/` + `backend/`, bundled by `desktop/`.** The React + Vite frontend is served by a FastAPI backend. On your own machine (`backend/local_server.py`, which the desktop app runs with `OTP_LOCAL=1`), the backend keeps projects as JSON files in a local workspace folder, binds 127.0.0.1 only, and serves one person. A browser signs in through a single-use address that expires after five minutes: a standalone run prints it at start, and the desktop app opens it in its own window.

**The MCP server (`mcp/`) is a local stdio subprocess.** It is launched by your own agent host, runs as your own user, and speaks JSON-RPC over stdin/stdout. Some tools open a listener on 127.0.0.1; the server binds no other address. Reaching your filesystem is part of its function — inside the file-access rule at the end of this file: `load_plan` reads the plan wherever your plans live, and `export_marked_pdf` writes the marked set wherever the job folder is.

## In scope

- Anything crossing a real boundary: token or audience validation, secrets reachable from a build or a published artifact.
- Remote input controlling local execution—a crafted PDF or takeoff file that achieves code execution, prototype pollution, or XSS in the browser app.
- Path handling where the path comes from **file content or a remote response** rather than from the caller. A sheet name or schedule cell that reaches a filesystem sink is a real finding; a `path` argument the rule permits is not a finding, and a way around the rule is.
- Dependency vulnerabilities **with a reachable path through this code.** Say which of our call sites reaches it. We patch unreachable ones as hygiene, but the reachability argument is what makes it a report rather than a Dependabot alert we already have.
- Denial of service that a normal-sized plan set can trigger. A 4,000-page adversarial PDF is not interesting; a 40-sheet real one that hangs the tab is.

## Not vulnerabilities

- **`path` arguments on MCP tools writing or reading where you asked**, within the file-access rule below. `export_takeoff`, `export_report`, `export_marked_pdf`, `load_plan`, and `import_takeoff` all take a caller-supplied path by design, and the README documents them doing exactly that. Confining them to the working directory would break the deliverable the tool exists to produce—an estimator's marked set belongs in the job folder, not in whatever directory the agent host happened to start in.
- **Prompt injection reaching a tool.** If an attacker can make a model call our tools with arguments of their choosing, they are inside the host's trust boundary, and that host's own file and shell tools are already available to them. Constraining one MCP server does not change that exposure. Tool-call approval is the host's job, and the protocol is designed that way.
- **The server acting with the privileges of the user who started it.** There is no privilege boundary between you and a subprocess you launched.
- Missing hardening headers on a static demo site that stores nothing and authenticates no one.
- Findings from an automated scanner with no dataflow pass behind them. We read every report, but one that flags a sink without tracing whether the input is attacker-controlled will be closed without much discussion. If you traced it by hand, say so and we'll dig in with you.

**Where we do care about file paths.** Losing an unrelated file is a real defect even when it isn't a security boundary, so the export tools refuse to overwrite a file they didn't write — re-exporting over a previous export is silent; anything else needs an explicit `overwrite: true`.

A path can also arrive in file content rather than from the person, so the same tools refuse the locations where a written file becomes code the person runs. With no root configured, nothing is read or written under a home folder in a path with a dot-prefixed component (`~/.zshenv`, `~/.ssh/…`) or in a named startup folder (`~/Library/LaunchAgents`, the Windows Startup and PowerShell profile folders, `~/.config/autostart`, the systemd user and D-Bus service folders), and the shell and session startup files themselves are refused however they are spelled — physically as much as lexically: symlink targets count whether or not they exist, so does any hard link, a symlinked dot-entry guards its whole target, and spellings the filesystem folds together (case, long s, Kelvin k, ligatures) match. The rule holds for the path as typed and as resolved, for every home the host or the OS names, and for the server's own state folder; reads follow it too, and `pdf_path`/`image_path`/`load_plan` check the file's signature. A write must also end in a plan or export extension (`.pdf .xlsx .docx .html .csv .dxf .json .zip` — a multi-sheet DXF set arrives as a zip) matching the format being saved — no shell, launchd or config file name is laid down, which closes the "scripts other programs run" class for writes (reads in such places are still permitted). Setting `OPENTAKEOFF_MCP_ROOT` (both Claude Desktop bundles offer it) opts a person into a boundary that only narrows: every read and write stays inside that folder after symlinks are resolved, the rule still applies below it, and a root holding a whole home folder — or sitting in a hidden one, other than under `~/.local/share` — is refused. That's data-loss and injection protection around a deliberate capability, not a sandbox, and we don't claim otherwise.

## Supported versions

The latest `main` and the most recent published `opentakeoff-mcp` on npm. There are no maintained release branches—fixes ship forward.
