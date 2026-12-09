# Installed Cline development stack

All tooling is contained in the **`mcp-stack`** folder of this repository. The existing autonomy supervisor remains installed. Both the shared Cline settings and VS Code extension settings were backed up and merged; no model provider credentials were changed.

## Ready to use

| Server | Version/transport | Purpose | Verification |
|---|---|---|---|
| Context7 | Official hosted Streamable HTTP | Current library/API docs | MCP discovery and anonymous library lookup |
| Playwright | 0.0.83, local stdio | User journeys, forms, snapshots and screenshots | Real localhost navigation, interaction, snapshot and screenshot |
| Chrome DevTools | 1.10.1, local stdio | Console/network/performance debugging | Real localhost page, JS evaluation, console/network tools and screenshot |
| Serena | 1.7.0, Python 3.13/uv, local stdio | Symbol-level code navigation/refactoring | Activated a Python fixture and resolved a function with its language server |
| GitHub | Official native 1.14.0, local stdio | Issues, PRs, repository and CI context | MCP discovery; **account login not performed** |
| Exa | Official hosted Streamable HTTP | General web search/fetch fallback | Anonymous tool discovery; no paid research |
| cline-autonomy | Existing local supervisor | Full-task persistence and async isolated workers | Existing regression suite plus worker MCP inheritance test |

**GitHub is read-only server-side.** First authenticated tool use may open GitHub's browser consent flow. Complete it yourself. Its OAuth token is held in memory by the upstream server and may require reauthorization after restart. If you prefer a narrowly scoped PAT, configure it securely in Cline or the process environment; never paste it into the coding conversation. Existing environment `GITHUB_PERSONAL_ACCESS_TOKEN`, `GITHUB_TOKEN`, or `GH_TOKEN` is recognized by the local launcher. No token was present during this installation.

Context7 and Exa work anonymously with rate limits. An API key can increase limits but is not required for the verified baseline. Their queries go to external services; do not send secrets or unrelated private code.

Both browser servers launch **headless isolated Chrome for Testing**, installed locally from Google's official channel. They do not attach to personal Chrome/Edge profiles. Chrome DevTools usage statistics, update checks and CrUX URL reporting are disabled; sensitive network headers are redacted. Redaction is not a guarantee against all sensitive page/network content. Playwright's page-registered experimental WebMCP exposure is disabled.

Chrome DevTools input/emulation categories are omitted to reduce overlap with Playwright; performance/network/diagnostic categories remain available. It is fine to disable Chrome DevTools when not debugging performance to save context and process overhead.

Serena starts in `ide` context without auto-opening its dashboard. Activate the **current absolute project/worktree** before using symbols. Additional language toolchains may be required beyond the verified Python setup. The local uv path is injected by the launcher rather than added system-wide. Serena configuration/logs also live in `%USERPROFILE%\.serena`.

## Installed but intentionally disabled

| Entry | What remains |
|---|---|
| shadcn 4.21.3 | A compatible project and explicit acceptance of the unresolved upstream security advisory below |
| Supabase | Development `project_ref`, user OAuth, project-scoped read-only connection |
| Sentry | Organization/project scope and user OAuth |
| Figma | Official client eligibility and OAuth; Cline was not listed in the supported-client catalog checked |
| Vercel | Approved-client eligibility and OAuth; not guaranteed compatible merely because Cline supports MCP |

Remote entries being present does **not** mean those accounts are connected or accessible. No project identifiers were guessed and no account permissions granted.

## Security audit caveat

The autonomy runtime's npm audit reports zero package vulnerabilities. The separate MCP package directory reports **seven high-severity package findings**, all arising from shadcn's dependency chain around the unresolved `braces` stack-exhaustion advisory:

<https://github.com/advisories/GHSA-vfj7-8cjw-p6xm>

The currently published latest `braces` version (3.0.3) remains in the affected range, so there is no confirmed safe same-package upgrade. The findings were not suppressed and no unrelated downgrade or untested forced override was applied. **shadcn stays disabled.** It was tested only for startup/tool discovery. Do not feed it untrusted registries/glob patterns or enable it casually. Reaudit and prefer an upstream-fixed version when available.

Native executables, Python dependencies, and code bundled inside published servers are not proven vulnerability-free by npm audit. GitHub's downloaded release ZIP was matched against its official SHA-256 checksum. Exact source commits for skills are recorded in `installation.json` and each skill's `CLINE-SOURCE.json`. Chrome's source/version and local hash are recorded under `browsers`.

## Skills

Installed globally in **`%USERPROFILE%\.cline\skills`**, each under its exact frontmatter name:

- `frontend-design` (Anthropic)
- `vercel-react-best-practices`
- `vercel-composition-patterns`
- `web-design-guidelines`
- `systematic-debugging`
- `verification-before-completion`
- `test-driven-development`
- The previously installed `cline-autonomy`

Supporting references/scripts and available license/notices were copied, not just the main instruction file. Source revision metadata is preserved. Cline compatibility notes clarify tool names, Windows commands, existing design/stack preservation, and continuing through internal phases. Unsafe credential-value debugging examples were redacted. The TDD skill was adapted to preserve existing user work instead of directing destructive rewrites merely to satisfy methodology.

These are portable skills, **not the entire Claude Code/Superpowers plugin framework**. No Claude-specific stop hook, hidden swarm, deployment plugin or subscription integration was silently installed.

Global routing guidance is at **`%USERPROFILE%\.cline\rules\development-mcp-stack.md`**. It tells Cline to select relevant tools, not use everything on every edit. Small edits can remain direct; larger code navigation uses Serena; UI work uses Playwright; runtime diagnosis uses DevTools; version-sensitive API work uses Context7.

## Normal use

Reload Cline's MCP servers or reload VS Code once if the new tools do not appear. You can then chat normally in the actual project workspace. Example:

> Build the complete feature we described. Use Context7 when APIs are version-sensitive, Serena for substantial code navigation, and Playwright to verify the user flow. Preserve the existing stack and design system. Use cline-autonomy for long-running parallel implementation and continue through integration and acceptance checks.

Tool selection is model-driven and not guaranteed. You can explicitly name a skill/server when needed. All new tools have `autoApprove: []`; normal Cline approval settings apply. YOLO/worker auto-approval can bypass prompts, so use development credentials and suitable isolation. Installing servers does not make retrieved content trustworthy.

Workers copy the enabled/disabled shared MCP entries, excluding autonomy itself to prevent recursion. Each worker starts its own browser/Serena process; activate that worker's own worktree. Remote MCP OAuth sessions are client-specific and may not carry from VS Code to CLI workers; do not assume authenticated service access until verified.

## Manage the stack

Run these PowerShell commands:

```powershell
Set-Location 'C:\path\to\cline-autonomy'
node .\mcp-stack\manage.mjs list
node .\mcp-stack\manage.mjs disable chrome-devtools
node .\mcp-stack\manage.mjs enable chrome-devtools
```

Scoped optional connections:

```powershell
node .\mcp-stack\manage.mjs enable supabase --project-ref YOUR_DEVELOPMENT_PROJECT_REF
node .\mcp-stack\manage.mjs enable sentry --organization YOUR_ORG --project YOUR_PROJECT
```

Those commands register a scoped endpoint but **do not authenticate**. Complete Cline's browser OAuth yourself. Supabase remains read-only with restricted feature groups. Do not use account-wide access or production writes just to avoid a scope/auth error.

Figma/Vercel require explicitly confirming client compatibility; shadcn requires explicitly accepting the documented upstream risk:

```powershell
node .\mcp-stack\manage.mjs enable figma --confirm-client-support
node .\mcp-stack\manage.mjs enable vercel --confirm-client-support
node .\mcp-stack\manage.mjs enable shadcn --accept-upstream-risk
```

Use those only after checking eligibility/risk and actual project need. For shadcn, Cline must launch it in the compatible project context (`components.json`); enabling it alone does not configure a component library.

If you edit a stack entry in the VS Code MCP UI, synchronize its configuration to the shared worker settings:

```powershell
node .\mcp-stack\manage.mjs sync-vscode
```

This copies configuration only, not Cline's internally managed OAuth state. It preserves unrelated MCP servers.

Validation/removal:

```powershell
npm run stack:verify -- --installed
npm run check
npm test
node .\mcp-stack\manage.mjs remove
```

Removal preserves cline-autonomy, its jobs, tooling binaries, and unrelated configuration. Settings are backed up before every change. Tooling can be re-registered with `npm run stack:install`; it preserves existing toggles/auth headers on owned entries.

## Deliberately not duplicated

Task Master and PAL were conditional alternatives, not core requirements. Your installed supervisor already supplies persistent tasks, a completion gate and async workers without another AI provider. Generic filesystem/terminal/Git/memory/Sequential Thinking MCPs duplicate capabilities or add ceremony. Firecrawl duplicates the basic Exa retrieval layer and needs its own account for hosted scraping. Add specialized tools later only when their concrete capabilities are needed.